import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Camera,
  ImagePlus,
  Trash2,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { PHOTO_STORAGE } from '../../config/photoStorage';
import { ToolLoanConditionAfter, ToolMachine, UserProfile } from '../../types';
import {
  MAX_MACHINE_PHOTOS_PER_PHASE,
  returnSharedMachineTransaction,
  saveMachinePhotosMetadata,
  uploadMachinePhotoToDrive,
} from '../../services/toolMachineService';
import {
  ChecklistImageProcessResult,
  processChecklistImage,
} from '../../utils/imageCompressor';
import { formatDate, getFriendlyErrorMessage } from '../../utils/formatters';

interface PendingReturnPhoto {
  id: string;
  file?: File;
  processed?: ChecklistImageProcessResult;
  status: 'compressing' | 'uploading' | 'uploaded' | 'error';
  progress: number;
  driveFileId?: string;
  takenAt?: string;
  error?: string;
  metadataSaved?: boolean;
}

interface ReturnMachineModalProps {
  machine: ToolMachine | null;
  currentUser: UserProfile;
  onClose: () => void;
  onReturned: (machineName: string, conditionAfter: ToolLoanConditionAfter) => void;
  onError: (msg: string) => void;
}

const CONDITION_AFTER_OPTIONS: ToolLoanConditionAfter[] = ['Tốt', 'Hỏng', 'Mất'];
let returnPhotoCounter = 0;

export const ReturnMachineModal: React.FC<ReturnMachineModalProps> = ({
  machine,
  currentUser,
  onClose,
  onReturned,
  onError,
}) => {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);

  const isFirestoreStorage = PHOTO_STORAGE === 'firestore';

  const [conditionAfter, setConditionAfter] = useState<ToolLoanConditionAfter>('Tốt');
  const [noteAfter, setNoteAfter] = useState('');
  const [photos, setPhotos] = useState<PendingReturnPhoto[]>([]);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatusText, setSubmitStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sessionKeyRef = useRef<string>('');
  const photosRef = useRef<PendingReturnPhoto[]>([]);
  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  useEffect(() => {
    if (!machine) return;
    const nextSessionKey = `${machine.id}:${machine.currentLoanId || ''}:${Date.now()}`;
    sessionKeyRef.current = nextSessionKey;
    uploadQueueRef.current = Promise.resolve();
    setConditionAfter('Tốt');
    setNoteAfter('');
    setPhotos([]);
    photosRef.current = [];
    setIsCompressing(false);
    setIsSubmitting(false);
    setSubmitStatusText(null);
    setErrorMsg(null);
  }, [machine?.id, machine?.currentLoanId]);

  useEffect(() => {
    return () => {
      sessionKeyRef.current = '';
    };
  }, []);

  if (!machine) return null;

  const isPhotoRequired = conditionAfter !== 'Mất';
  const busyPhotoCount = photos.filter(
    (p) => p.status === 'compressing' || p.status === 'uploading'
  ).length;
  const failedCount = photos.filter((p) => p.status === 'error').length;
  const readyPhotos = photos.filter(
    (p) =>
      p.status === 'uploaded' &&
      Boolean(p.processed) &&
      (isFirestoreStorage ? Boolean(p.processed?.mainDataUrl) : Boolean(p.driveFileId))
  );
  const allSelectedReady =
    readyPhotos.length === photos.length &&
    busyPhotoCount === 0 &&
    failedCount === 0;
  const meetsMinPhotos = isPhotoRequired
    ? readyPhotos.length >= 1 && readyPhotos.length <= MAX_MACHINE_PHOTOS_PER_PHASE
    : readyPhotos.length <= MAX_MACHINE_PHOTOS_PER_PHASE;
  const canSubmit =
    Boolean(machine.currentLoanId) &&
    !isCompressing &&
    !isSubmitting &&
    allSelectedReady &&
    meetsMinPhotos;

  const updatePhotoById = (
    photoId: string,
    updater: (item: PendingReturnPhoto) => PendingReturnPhoto
  ) => {
    setPhotos((prev) => {
      const next = prev.map((item) => (item.id === photoId ? updater(item) : item));
      photosRef.current = next;
      return next;
    });
  };

  const enqueueDriveUpload = (
    photoId: string,
    processed: ChecklistImageProcessResult,
    targetMachineId: string,
    targetLoanId: string,
    targetSessionKey: string
  ) => {
    updatePhotoById(photoId, (item) => ({
      ...item,
      status: 'uploading',
      progress: 5,
      error: undefined,
    }));

    uploadQueueRef.current = uploadQueueRef.current.then(async () => {
      if (sessionKeyRef.current !== targetSessionKey) return;
      if (!photosRef.current.some((p) => p.id === photoId)) return;

      try {
        const result = await uploadMachinePhotoToDrive({
          machineId: targetMachineId,
          loanId: targetLoanId,
          phase: 'after',
          processed,
          onProgress: (percent) => {
            if (sessionKeyRef.current !== targetSessionKey) return;
            updatePhotoById(photoId, (item) =>
              item.status === 'uploading' ? { ...item, progress: percent } : item
            );
          },
        });

        if (sessionKeyRef.current !== targetSessionKey) return;
        if (!photosRef.current.some((p) => p.id === photoId)) return;

        updatePhotoById(photoId, (item) => ({
          ...item,
          status: 'uploaded',
          progress: 100,
          driveFileId: result.driveFileId,
          takenAt: new Date().toISOString(),
          error: undefined,
        }));
      } catch (err) {
        if (sessionKeyRef.current !== targetSessionKey) return;
        if (!photosRef.current.some((p) => p.id === photoId)) return;

        const msg =
          err instanceof Error ? err.message : 'Lỗi tải ảnh lên Google Drive.';
        updatePhotoById(photoId, (item) => ({
          ...item,
          status: 'error',
          progress: 0,
          error: msg,
        }));
        setErrorMsg(`Tải ảnh lên Google Drive thất bại: ${msg}`);
      }
    });
  };

  const compressIntoSlot = async (
    photoId: string,
    file: File,
    targetMachineId: string,
    targetLoanId: string,
    activeSessionKey: string
  ) => {
    try {
      const processed = await processChecklistImage(file, PHOTO_STORAGE);
      if (sessionKeyRef.current !== activeSessionKey) return;
      if (!photosRef.current.some((p) => p.id === photoId)) return;

      if (isFirestoreStorage) {
        updatePhotoById(photoId, (item) => ({
          ...item,
          processed,
          status: 'uploaded',
          progress: 100,
          takenAt: new Date().toISOString(),
          error: undefined,
        }));
      } else {
        updatePhotoById(photoId, (item) => ({
          ...item,
          processed,
          status: 'uploading',
          progress: 5,
          error: undefined,
        }));
        enqueueDriveUpload(
          photoId,
          processed,
          targetMachineId,
          targetLoanId,
          activeSessionKey
        );
      }
    } catch (err) {
      if (sessionKeyRef.current !== activeSessionKey) return;
      if (!photosRef.current.some((p) => p.id === photoId)) return;
      const detail =
        err instanceof Error ? err.message : 'Không thể xử lý tệp ảnh đã chọn.';
      updatePhotoById(photoId, (item) => ({
        ...item,
        status: 'error',
        progress: 0,
        error: detail,
      }));
      setErrorMsg(detail);
    }
  };

  const processSelectedFiles = async (selectedFiles: File[]) => {
    if (selectedFiles.length === 0) return;

    if (!machine.currentLoanId) {
      setErrorMsg('Không tìm thấy mã lượt mượn hiện tại của máy.');
      return;
    }

    const remaining = MAX_MACHINE_PHOTOS_PER_PHASE - photosRef.current.length;
    if (remaining <= 0) {
      setErrorMsg(`Chỉ được chọn tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh Sau.`);
      return;
    }

    const chosen = selectedFiles.slice(0, remaining);
    const limitWarning =
      selectedFiles.length > remaining
        ? `Chỉ thêm được tối đa ${remaining} ảnh nữa (tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh).`
        : null;

    setErrorMsg(limitWarning);
    setIsCompressing(true);

    const targetMachineId = machine.id;
    const targetLoanId = machine.currentLoanId;
    const activeSessionKey = sessionKeyRef.current;

    try {
      for (const file of chosen) {
        if (sessionKeyRef.current !== activeSessionKey) return;
        if (file.type && !file.type.startsWith('image/')) {
          setErrorMsg(`Tệp "${file.name}" không phải định dạng ảnh hợp lệ.`);
          continue;
        }

        returnPhotoCounter += 1;
        const photoId = `rphoto_${Date.now()}_${returnPhotoCounter}`;
        const pendingItem: PendingReturnPhoto = {
          id: photoId,
          file,
          status: 'compressing',
          progress: 0,
        };
        setPhotos((prev) => {
          if (prev.length >= MAX_MACHINE_PHOTOS_PER_PHASE) return prev;
          const next = [...prev, pendingItem];
          photosRef.current = next;
          return next;
        });

        await compressIntoSlot(
          photoId,
          file,
          targetMachineId,
          targetLoanId,
          activeSessionKey
        );
      }
    } finally {
      setIsCompressing(false);
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    // QUAN TRỌNG: Phải sao chép FileList sang mảng TRƯỚC khi đặt e.target.value = '',
    // vì FileList là danh sách sống (live) gắn với input — xóa value trước sẽ làm FileList rỗng ngay lập tức.
    const selectedFiles = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selectedFiles.length === 0) return;
    await processSelectedFiles(selectedFiles);
  };

  const handleRemovePhoto = (photoId: string) => {
    if (isSubmitting) return;
    const target = photosRef.current.find((p) => p.id === photoId);
    if (target?.metadataSaved) return;
    setPhotos((prev) => {
      const next = prev.filter((p) => p.id !== photoId);
      photosRef.current = next;
      return next;
    });
    setErrorMsg((prev) => {
      if (!prev) return null;
      const stillHasError = photosRef.current.some((p) => p.status === 'error');
      return stillHasError ? prev : null;
    });
  };

  const handleRetrySinglePhoto = async (photoId: string) => {
    if (isSubmitting || !machine.currentLoanId) return;
    const target = photosRef.current.find((p) => p.id === photoId);
    if (!target || target.status !== 'error') return;
    setErrorMsg(null);

    if (!target.processed && target.file) {
      updatePhotoById(photoId, (item) => ({
        ...item,
        status: 'compressing',
        progress: 0,
        error: undefined,
      }));
      setIsCompressing(true);
      try {
        await compressIntoSlot(
          photoId,
          target.file,
          machine.id,
          machine.currentLoanId,
          sessionKeyRef.current
        );
      } finally {
        setIsCompressing(false);
      }
      return;
    }

    if (!isFirestoreStorage && target.processed) {
      enqueueDriveUpload(
        target.id,
        target.processed,
        machine.id,
        machine.currentLoanId,
        sessionKeyRef.current
      );
    }
  };

  const handleRetryError = async () => {
    if (isSubmitting || isCompressing || !machine.currentLoanId) return;
    const failedItems = photosRef.current.filter((p) => p.status === 'error');
    if (failedItems.length === 0) return;
    setErrorMsg(null);
    for (const item of failedItems) {
      await handleRetrySinglePhoto(item.id);
    }
  };

  const executeReturnSubmit = async () => {
    setErrorMsg(null);

    if (!machine.currentLoanId) {
      setErrorMsg('Không tìm thấy mã lượt mượn hiện tại của máy.');
      return;
    }

    if (busyPhotoCount > 0 || isCompressing) {
      setErrorMsg('Vui lòng đợi xử lý xong toàn bộ ảnh Sau khi trả.');
      return;
    }

    if (failedCount > 0) {
      setErrorMsg('Có ảnh bị lỗi. Vui lòng bấm "Thử lại" hoặc xóa ảnh lỗi.');
      return;
    }

    if (isPhotoRequired && readyPhotos.length < 1) {
      setErrorMsg('Vui lòng chụp hoặc chọn tối thiểu 1 ảnh Sau khi trả máy.');
      return;
    }

    setIsSubmitting(true);
    try {
      if (isFirestoreStorage) {
        setSubmitStatusText('Đang lưu phiếu trả & ảnh...');
        await returnSharedMachineTransaction({
          machine,
          loanId: machine.currentLoanId,
          conditionAfter,
          noteAfter,
          photoCountAfter: readyPhotos.length,
          actorName: currentUser.displayName || currentUser.email || 'Kỹ thuật viên',
          takenBy: currentUser.uid,
          firestorePhotos: readyPhotos.map((p) => ({
            imageData: p.processed!.mainDataUrl,
            thumb: p.processed!.thumbDataUrl,
            takenAt: p.takenAt,
          })),
        });
      } else {
        const unsavedPhotos = photosRef.current.filter(
          (p) => p.status === 'uploaded' && Boolean(p.driveFileId) && !p.metadataSaved
        );
        if (unsavedPhotos.length > 0) {
          setSubmitStatusText('Đang lưu danh sách ảnh trả máy...');
          for (const p of unsavedPhotos) {
            await saveMachinePhotosMetadata({
              machineId: machine.id,
              loanId: machine.currentLoanId,
              phase: 'after',
              takenBy: currentUser.uid,
              photos: [
                {
                  driveFileId: p.driveFileId!,
                  thumb: p.processed!.thumbDataUrl,
                  takenAt: p.takenAt,
                },
              ],
            });
            updatePhotoById(p.id, (item) => ({ ...item, metadataSaved: true }));
          }
        }

        setSubmitStatusText('Đang cập nhật trạng thái trả máy...');
        await returnSharedMachineTransaction({
          machine,
          loanId: machine.currentLoanId,
          conditionAfter,
          noteAfter,
          photoCountAfter: readyPhotos.length,
          actorName: currentUser.displayName || currentUser.email || 'Kỹ thuật viên',
        });
      }

      setSubmitStatusText(null);
      onReturned(machine.name, conditionAfter);
      onClose();
    } catch (err) {
      setSubmitStatusText(null);
      const msg = getFriendlyErrorMessage(err, 'Trả máy thất bại. Vui lòng thử lại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeReturnSubmit();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              Trả máy dùng chung
            </h2>
            <p className="text-xs text-slate-500 truncate mt-0.5">
              {machine.name} {machine.assetCode ? `(${machine.assetCode})` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
            <div>
              Đang dùng tại: <strong>{machine.currentSiteName || '-'}</strong>
            </div>
            <div className="text-slate-500">
              Ngày dự kiến trả: <strong>{formatDate(machine.expectedReturnDate)}</strong>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span className="break-words">{errorMsg}</span>
              </div>
              {failedCount > 0 && (
                <button
                  type="button"
                  onClick={handleRetryError}
                  disabled={isSubmitting || isCompressing}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Thử lại</span>
                </button>
              )}
            </div>
          )}

          {/* Tình trạng khi trả */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Tình trạng khi trả <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-3 gap-2">
              {CONDITION_AFTER_OPTIONS.map((opt) => {
                const selected = conditionAfter === opt;
                const activeStyle =
                  opt === 'Tốt'
                    ? 'border-emerald-600 bg-emerald-50 text-emerald-800 ring-1 ring-emerald-600'
                    : opt === 'Hỏng'
                    ? 'border-orange-600 bg-orange-50 text-orange-800 ring-1 ring-orange-600'
                    : 'border-rose-600 bg-rose-50 text-rose-800 ring-1 ring-rose-600';
                return (
                  <button
                    key={opt}
                    type="button"
                    disabled={isSubmitting}
                    onClick={() => setConditionAfter(opt)}
                    className={`py-2.5 px-3 rounded-xl border text-xs font-bold transition-all ${
                      selected
                        ? activeStyle
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {opt}
                  </button>
                );
              })}
            </div>
            {(conditionAfter === 'Hỏng' || conditionAfter === 'Mất') && (
              <p className="text-[11px] text-amber-800 mt-1.5 font-medium">
                Hệ thống sẽ tự động gửi thông báo đẩy cho Quản trị viên khi bạn xác nhận trả máy với tình trạng "{conditionAfter}".
              </p>
            )}
          </div>

          {/* Ghi chú */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú khi trả
            </label>
            <textarea
              rows={2}
              value={noteAfter}
              onChange={(e) => setNoteAfter(e.target.value)}
              disabled={isSubmitting}
              placeholder="Ghi chú tình trạng máy, nơi đã cất lại hoặc mô tả hư hỏng/mất..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
          </div>

          {/* Ảnh Sau */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-slate-700">
                Ảnh Sau khi trả ({readyPhotos.length}/{MAX_MACHINE_PHOTOS_PER_PHASE}){' '}
                {isPhotoRequired ? (
                  <span className="text-rose-500">*</span>
                ) : (
                  <span className="text-slate-400 font-normal">(Không bắt buộc khi Mất)</span>
                )}
              </label>
            </div>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFilesSelected}
              className="sr-only"
            />
            <input
              ref={libraryInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFilesSelected}
              className="sr-only"
            />

            {photos.length < MAX_MACHINE_PHOTOS_PER_PHASE && (
              <div className="flex flex-wrap gap-2 mb-3">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  disabled={isCompressing || isSubmitting}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold disabled:opacity-50"
                >
                  <Camera className="w-4 h-4" />
                  <span>Chụp ảnh</span>
                </button>
                <button
                  type="button"
                  onClick={() => libraryInputRef.current?.click()}
                  disabled={isCompressing || isSubmitting}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold disabled:opacity-50"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>Chọn từ thư viện</span>
                </button>
              </div>
            )}

            {isCompressing && (
              <div className="flex items-center gap-2 text-xs text-blue-600 mb-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Đang xử lý ảnh...</span>
              </div>
            )}

            {!isFirestoreStorage &&
              photos.some((p) => p.status === 'uploading') &&
              !submitStatusText && (
                <div className="flex items-center gap-2 text-xs text-blue-700 font-medium mb-2">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    Đang tải {photos.filter((p) => p.status === 'uploading').length} ảnh lên Google Drive...
                  </span>
                </div>
              )}

            {submitStatusText && (
              <div className="flex items-center gap-2 text-xs text-blue-700 font-medium mb-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{submitStatusText}</span>
              </div>
            )}

            {photos.length > 0 && (
              <div className="grid grid-cols-4 gap-2">
                {photos.map((p) => (
                  <div
                    key={p.id}
                    className={`relative aspect-square rounded-xl overflow-hidden border bg-slate-100 ${
                      p.status === 'error'
                        ? 'border-rose-400 ring-1 ring-rose-300'
                        : p.status === 'uploaded'
                        ? 'border-emerald-300'
                        : 'border-slate-200'
                    }`}
                  >
                    {p.processed?.thumbDataUrl ? (
                      <img
                        src={p.processed.thumbDataUrl}
                        alt="Ảnh sau khi trả"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center bg-slate-100 text-slate-400 text-[10px] px-1 text-center">
                        {p.status === 'compressing' ? 'Đang nén...' : 'Ảnh lỗi'}
                      </div>
                    )}

                    {p.status === 'compressing' && (
                      <div className="absolute inset-0 bg-slate-900/45 flex items-center justify-center text-white">
                        <Loader2 className="w-4 h-4 animate-spin" />
                      </div>
                    )}

                    {!isFirestoreStorage && p.status === 'uploading' && (
                      <div className="absolute inset-0 bg-slate-900/55 flex flex-col items-center justify-center text-white px-1">
                        <Loader2 className="w-4 h-4 animate-spin mb-1" />
                        <span className="text-[10px] font-semibold">
                          {p.progress > 0 ? `${p.progress}%` : 'Đang tải'}
                        </span>
                      </div>
                    )}

                    {p.status === 'uploaded' && (
                      <span className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-emerald-600/90 text-white text-[10px] font-bold">
                        OK
                      </span>
                    )}

                    {p.status === 'error' && (
                      <div className="absolute inset-0 bg-rose-950/65 flex flex-col items-center justify-center gap-1 p-1 text-center">
                        <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                          Lỗi
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRetrySinglePhoto(p.id)}
                          disabled={isSubmitting || isCompressing}
                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white text-rose-700 hover:bg-rose-50 text-[10px] font-bold shadow-xs"
                        >
                          <RefreshCw className="w-2.5 h-2.5" />
                          <span>Thử lại</span>
                        </button>
                      </div>
                    )}

                    {!p.metadataSaved && !isSubmitting && (
                      <button
                        type="button"
                        onClick={() => handleRemovePhoto(p.id)}
                        className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600"
                        title="Xóa ảnh"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {failedCount > 0 && (
              <p className="text-[11px] text-rose-700 font-medium mt-1.5">
                Cần thử lại hoặc xóa ảnh bị lỗi trước khi xác nhận trả máy.
              </p>
            )}
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>
                {isSubmitting
                  ? 'Đang trả máy...'
                  : isCompressing
                  ? 'Đang xử lý ảnh...'
                  : !isFirestoreStorage && busyPhotoCount > 0
                  ? 'Đang tải ảnh...'
                  : 'Xác nhận trả máy'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
