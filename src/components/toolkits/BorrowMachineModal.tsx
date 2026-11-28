import React, { useState, useEffect, useRef, useMemo } from 'react';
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
import { LocationItem, ToolMachine, UserProfile } from '../../types';
import {
  borrowSharedMachineTransaction,
  createDraftLoanId,
  MAX_MACHINE_PHOTOS_PER_PHASE,
  saveMachinePhotosMetadata,
  uploadMachinePhotoToDrive,
} from '../../services/toolMachineService';
import { getTodayHoChiMinhDate } from '../../services/toolKitService';
import {
  ChecklistImageProcessResult,
  processChecklistImage,
} from '../../utils/imageCompressor';
import { getFriendlyErrorMessage } from '../../utils/formatters';

interface PendingPhotoItem {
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

interface BorrowMachineModalProps {
  machine: ToolMachine | null;
  locations: LocationItem[];
  currentUser: UserProfile;
  onClose: () => void;
  onBorrowed: (machineName: string) => void;
  onError: (msg: string) => void;
}

let borrowPhotoCounter = 0;

export const BorrowMachineModal: React.FC<BorrowMachineModalProps> = ({
  machine,
  locations,
  currentUser,
  onClose,
  onBorrowed,
  onError,
}) => {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);

  const isFirestoreStorage = PHOTO_STORAGE === 'firestore';

  const [draftLoanId, setDraftLoanId] = useState<string>(() => createDraftLoanId());
  const [siteId, setSiteId] = useState('');
  const [expectedReturnDate, setExpectedReturnDate] = useState(getTodayHoChiMinhDate());
  const [conditionBefore, setConditionBefore] = useState('');
  const [photos, setPhotos] = useState<PendingPhotoItem[]>([]);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStatusText, setSubmitStatusText] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  // Chỉ dùng ở chế độ 'drive' nếu transaction thành công mà lưu metadata toolPhotos bị gián đoạn
  const [committedLoanId, setCommittedLoanId] = useState<string | null>(null);

  const sessionLoanIdRef = useRef<string>(draftLoanId);
  const photosRef = useRef<PendingPhotoItem[]>([]);
  const uploadQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  const sortedLocations = useMemo(() => {
    return [...locations].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }, [locations]);

  const today = useMemo(() => getTodayHoChiMinhDate(), []);

  useEffect(() => {
    if (!machine) return;
    const nextDraftId = createDraftLoanId();
    sessionLoanIdRef.current = nextDraftId;
    uploadQueueRef.current = Promise.resolve();
    setDraftLoanId(nextDraftId);
    setSiteId('');
    setExpectedReturnDate(getTodayHoChiMinhDate());
    setConditionBefore('');
    setPhotos([]);
    photosRef.current = [];
    setIsCompressing(false);
    setIsSubmitting(false);
    setSubmitStatusText(null);
    setErrorMsg(null);
    setCommittedLoanId(null);
  }, [machine?.id]);

  useEffect(() => {
    return () => {
      sessionLoanIdRef.current = '';
    };
  }, []);

  if (!machine) return null;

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
  const allPhotosReady =
    photos.length >= 1 &&
    photos.length <= MAX_MACHINE_PHOTOS_PER_PHASE &&
    readyPhotos.length === photos.length &&
    busyPhotoCount === 0 &&
    failedCount === 0;
  const canSubmit = !isCompressing && !isSubmitting && allPhotosReady;

  const updatePhotoById = (
    photoId: string,
    updater: (item: PendingPhotoItem) => PendingPhotoItem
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
    targetLoanId: string
  ) => {
    updatePhotoById(photoId, (item) => ({
      ...item,
      status: 'uploading',
      progress: 5,
      error: undefined,
    }));

    uploadQueueRef.current = uploadQueueRef.current.then(async () => {
      if (sessionLoanIdRef.current !== targetLoanId) return;
      if (!photosRef.current.some((p) => p.id === photoId)) return;

      try {
        const result = await uploadMachinePhotoToDrive({
          machineId: targetMachineId,
          loanId: targetLoanId,
          phase: 'before',
          processed,
          onProgress: (percent) => {
            if (sessionLoanIdRef.current !== targetLoanId) return;
            updatePhotoById(photoId, (item) =>
              item.status === 'uploading' ? { ...item, progress: percent } : item
            );
          },
        });

        if (sessionLoanIdRef.current !== targetLoanId) return;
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
        if (sessionLoanIdRef.current !== targetLoanId) return;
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
    targetDraftId: string
  ) => {
    try {
      const processed = await processChecklistImage(file, PHOTO_STORAGE);
      if (sessionLoanIdRef.current !== targetDraftId) return;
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
        enqueueDriveUpload(photoId, processed, targetMachineId, targetDraftId);
      }
    } catch (err) {
      if (sessionLoanIdRef.current !== targetDraftId) return;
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
    if (selectedFiles.length === 0 || committedLoanId) return;

    const remaining = MAX_MACHINE_PHOTOS_PER_PHASE - photosRef.current.length;
    if (remaining <= 0) {
      setErrorMsg(`Chỉ được chọn tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh Trước.`);
      return;
    }

    const chosen = selectedFiles.slice(0, remaining);
    const limitWarning =
      selectedFiles.length > remaining
        ? `Chỉ thêm được tối đa ${remaining} ảnh nữa (tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh).`
        : null;

    setErrorMsg(limitWarning);
    setIsCompressing(true);

    const currentMachineId = machine.id;
    const currentDraftId = draftLoanId;

    try {
      for (const file of chosen) {
        if (sessionLoanIdRef.current !== currentDraftId) return;
        if (file.type && !file.type.startsWith('image/')) {
          setErrorMsg(`Tệp "${file.name}" không phải định dạng ảnh hợp lệ.`);
          continue;
        }

        borrowPhotoCounter += 1;
        const photoId = `bphoto_${Date.now()}_${borrowPhotoCounter}`;
        const pendingItem: PendingPhotoItem = {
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

        await compressIntoSlot(photoId, file, currentMachineId, currentDraftId);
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
    if (committedLoanId || isSubmitting) return;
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
    if (isSubmitting || committedLoanId) return;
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
        await compressIntoSlot(photoId, target.file, machine.id, draftLoanId);
      } finally {
        setIsCompressing(false);
      }
      return;
    }

    if (!isFirestoreStorage && target.processed) {
      enqueueDriveUpload(target.id, target.processed, machine.id, draftLoanId);
    }
  };

  const handleRetryAllFailed = async () => {
    if (isSubmitting || isCompressing) return;
    if (committedLoanId) {
      await persistBorrowRecord();
      return;
    }
    const failedItems = photosRef.current.filter((p) => p.status === 'error');
    if (failedItems.length === 0) return;
    setErrorMsg(null);
    for (const item of failedItems) {
      await handleRetrySinglePhoto(item.id);
    }
  };

  const persistBorrowRecord = async () => {
    setErrorMsg(null);

    if (!allPhotosReady) {
      if (busyPhotoCount > 0 || isCompressing) {
        setErrorMsg('Vui lòng đợi xử lý xong toàn bộ ảnh Trước khi mượn.');
      } else if (failedCount > 0) {
        setErrorMsg('Có ảnh bị lỗi. Vui lòng bấm "Thử lại" hoặc xóa ảnh lỗi.');
      } else {
        setErrorMsg(
          `Vui lòng chụp hoặc chọn tối thiểu 1 và tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh Trước khi mượn.`
        );
      }
      return;
    }

    const selectedSite = sortedLocations.find((l) => l.id === siteId);
    if (!committedLoanId) {
      if (!selectedSite) {
        setErrorMsg('Vui lòng chọn cơ sở nơi sử dụng máy.');
        return;
      }
      if (!expectedReturnDate || expectedReturnDate < today) {
        setErrorMsg('Ngày dự kiến trả không được trước ngày hôm nay.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      if (isFirestoreStorage) {
        setSubmitStatusText('Đang lưu phiếu mượn & ảnh...');
        await borrowSharedMachineTransaction({
          loanId: draftLoanId,
          machineId: machine.id,
          borrowerId: currentUser.uid,
          borrowerName: currentUser.displayName || currentUser.email || currentUser.uid,
          siteId: selectedSite!.id,
          siteName: selectedSite!.name,
          expectedReturnDate,
          conditionBefore,
          photoCountBefore: readyPhotos.length,
          firestorePhotos: readyPhotos.map((p) => ({
            imageData: p.processed!.mainDataUrl,
            thumb: p.processed!.thumbDataUrl,
            takenAt: p.takenAt,
          })),
        });
      } else {
        let activeLoanId = committedLoanId;
        if (!activeLoanId) {
          setSubmitStatusText('Đang ghi nhận lượt mượn máy...');
          const txResult = await borrowSharedMachineTransaction({
            loanId: draftLoanId,
            machineId: machine.id,
            borrowerId: currentUser.uid,
            borrowerName: currentUser.displayName || currentUser.email || currentUser.uid,
            siteId: selectedSite!.id,
            siteName: selectedSite!.name,
            expectedReturnDate,
            conditionBefore,
            photoCountBefore: readyPhotos.length,
          });
          activeLoanId = txResult.loanId;
          setCommittedLoanId(activeLoanId);
        }

        const unsavedPhotos = photosRef.current.filter(
          (p) => p.status === 'uploaded' && Boolean(p.driveFileId) && !p.metadataSaved
        );
        if (unsavedPhotos.length > 0) {
          setSubmitStatusText('Đang lưu danh sách ảnh mượn máy...');
          for (const p of unsavedPhotos) {
            await saveMachinePhotosMetadata({
              machineId: machine.id,
              loanId: activeLoanId,
              phase: 'before',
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
      }

      setSubmitStatusText(null);
      onBorrowed(machine.name);
      onClose();
    } catch (err) {
      setSubmitStatusText(null);
      const msg = getFriendlyErrorMessage(err, 'Không thể mượn máy. Vui lòng thử lại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await persistBorrowRecord();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-slate-900 truncate">
              Mượn máy dùng chung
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
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span className="break-words">{errorMsg}</span>
              </div>
              {(Boolean(committedLoanId) || failedCount > 0) && (
                <button
                  type="button"
                  onClick={handleRetryAllFailed}
                  disabled={isSubmitting || isCompressing}
                  className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Thử lại</span>
                </button>
              )}
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Cơ sở nơi dùng <span className="text-rose-500">*</span>
            </label>
            <select
              value={siteId}
              onChange={(e) => setSiteId(e.target.value)}
              disabled={Boolean(committedLoanId) || isSubmitting}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none disabled:bg-slate-100"
              required
            >
              <option value="">-- Chọn cơ sở --</option>
              {sortedLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ngày dự kiến trả <span className="text-rose-500">*</span>
            </label>
            <input
              type="date"
              min={today}
              value={expectedReturnDate}
              onChange={(e) => setExpectedReturnDate(e.target.value)}
              disabled={Boolean(committedLoanId) || isSubmitting}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none disabled:bg-slate-100"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Tình trạng máy lúc mượn (không bắt buộc)
            </label>
            <textarea
              rows={2}
              value={conditionBefore}
              onChange={(e) => setConditionBefore(e.target.value)}
              disabled={Boolean(committedLoanId) || isSubmitting}
              placeholder="Ví dụ: Máy hoạt động bình thường, kèm dây nguồn và hộp đựng..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none disabled:bg-slate-100"
            />
          </div>

          {/* Ảnh Trước (tối thiểu 1, tối đa 4) */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-xs font-bold text-slate-700">
                Ảnh Trước khi mượn ({readyPhotos.length}/{MAX_MACHINE_PHOTOS_PER_PHASE}){' '}
                <span className="text-rose-500">*</span>
              </label>
              <span className="text-[11px] text-slate-500">Tối thiểu 1, tối đa 4 ảnh</span>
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

            {!committedLoanId && photos.length < MAX_MACHINE_PHOTOS_PER_PHASE && (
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
                        alt="Ảnh trước khi mượn"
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

                    {!committedLoanId && !isSubmitting && (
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
                Cần thử lại hoặc xóa ảnh bị lỗi trước khi xác nhận mượn máy.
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
              Đóng
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : committedLoanId ? (
                <RefreshCw className="w-4 h-4" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>
                {isSubmitting
                  ? 'Đang xử lý...'
                  : committedLoanId
                  ? 'Thử lại lưu ảnh'
                  : isCompressing
                  ? 'Đang xử lý ảnh...'
                  : !isFirestoreStorage && busyPhotoCount > 0
                  ? 'Đang tải ảnh...'
                  : 'Xác nhận mượn'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
