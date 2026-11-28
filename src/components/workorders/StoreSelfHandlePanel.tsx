import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Image as ImageIcon,
  Upload,
  Trash2,
  Eye,
  CheckCircle2,
  AlertCircle,
  Loader2,
  X,
  Wrench,
  Clock,
  User,
  Lock,
} from 'lucide-react';
import { WorkOrder, WorkOrderPhoto } from '../../types';
import {
  collection,
  query,
  where,
  onSnapshot,
  addDoc,
  deleteDoc,
  doc,
  updateDoc,
} from 'firebase/firestore';
import { db } from '../../services/firebase';
import { useAuth } from '../../context/AuthContext';
import { compressImage } from '../../utils/imageCompressor';
import { formatDateTime, formatRelativeTime, getFriendlyErrorMessage } from '../../utils/formatters';

const MAX_SELF_HANDLE_PHOTOS = 3;

interface StoreSelfHandlePanelProps {
  workOrder: WorkOrder;
  /** Nếu truyền từ modal cha thì dùng trực tiếp, nếu không thì tự subscribe workOrderPhotos */
  externalPhotos?: WorkOrderPhoto[];
  /** Chỉ true cho CHT của cơ sở đó khi trạng thái là 'Cửa hàng tự xử lý' */
  canEdit: boolean;
  isDbLocked?: boolean;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
  onCompleted?: () => void;
  compact?: boolean;
}

export const StoreSelfHandlePanel: React.FC<StoreSelfHandlePanelProps> = ({
  workOrder,
  externalPhotos,
  canEdit,
  isDbLocked = false,
  onSuccessToast,
  onErrorToast,
  onCompleted,
  compact = false,
}) => {
  const { userProfile } = useAuth();
  const [internalPhotos, setInternalPhotos] = useState<WorkOrderPhoto[]>([]);
  const [selfHandleNote, setSelfHandleNote] = useState(workOrder.selfHandleNote || '');
  const [isUploading, setIsUploading] = useState(false);
  const [activePhase, setActivePhase] = useState<'before' | 'after'>('before');
  const [isCompleting, setIsCompleting] = useState(false);
  const [showCompleteConfirm, setShowCompleteConfirm] = useState(false);
  const [previewPhoto, setPreviewPhoto] = useState<WorkOrderPhoto | null>(null);
  const [photoToDelete, setPhotoToDelete] = useState<WorkOrderPhoto | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const libraryInputRef = useRef<HTMLInputElement>(null);

  const isDone = workOrder.status === 'Cửa hàng đã xử lý';
  const isEditable =
    !isDone &&
    (workOrder.status === 'Cửa hàng tự xử lý' ||
      (workOrder.status as string) === 'Cửa hàng đang tự xử lý') &&
    canEdit &&
    !isDbLocked;

  useEffect(() => {
    setSelfHandleNote(workOrder.selfHandleNote || '');
  }, [workOrder.id, workOrder.selfHandleNote]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const isTouch =
        'ontouchstart' in window ||
        (navigator.maxTouchPoints && navigator.maxTouchPoints > 0) ||
        /iphone|ipad|ipod|android/i.test(navigator.userAgent);
      setIsMobile(isTouch);
    }
  }, []);

  // Tự subscribe workOrderPhotos nếu không truyền từ ngoài
  useEffect(() => {
    if (externalPhotos !== undefined) return;
    const q = query(collection(db, 'workOrderPhotos'), where('workOrderId', '==', workOrder.id));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as WorkOrderPhoto))
          .filter((p) => p.kind !== 'checklist');
        list.sort((a, b) => (a.takenAt || '').localeCompare(b.takenAt || ''));
        setInternalPhotos(list);
      },
      (err) => {
        console.warn('[StoreSelfHandlePanel] Photos listener note:', err);
      }
    );
    return () => unsub();
  }, [workOrder.id, externalPhotos]);

  const allPhotos = externalPhotos !== undefined ? externalPhotos : internalPhotos;

  const beforePhotos = allPhotos.filter(
    (p) => p.kind !== 'checklist' && (p.kind === 'before' || (!p.kind && p.phase === 'before'))
  );
  const afterPhotos = allPhotos.filter(
    (p) => p.kind !== 'checklist' && (p.kind === 'after' || (!p.kind && p.phase === 'after'))
  );

  const canMarkDone = beforePhotos.length >= 1 && afterPhotos.length >= 1;

  const triggerUpload = (phase: 'before' | 'after', mode: 'camera' | 'library') => {
    if (!isEditable || isUploading) return;
    const currentCount = phase === 'before' ? beforePhotos.length : afterPhotos.length;
    if (currentCount >= MAX_SELF_HANDLE_PHOTOS) {
      onErrorToast(
        `Ảnh ${phase === 'before' ? 'TRƯỚC' : 'SAU'} đã đạt tối đa ${MAX_SELF_HANDLE_PHOTOS} ảnh.`
      );
      return;
    }
    setActivePhase(phase);
    const ref = mode === 'camera' ? cameraInputRef : libraryInputRef;
    if (ref.current) {
      ref.current.value = '';
      ref.current.click();
    }
  };

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFiles = e.target.files;
    if (!rawFiles || rawFiles.length === 0 || !isEditable || !userProfile) return;

    const currentPhotos = activePhase === 'before' ? beforePhotos : afterPhotos;
    const remaining = MAX_SELF_HANDLE_PHOTOS - currentPhotos.length;
    if (remaining <= 0) {
      onErrorToast(
        `Khu vực ảnh ${activePhase === 'before' ? 'TRƯỚC' : 'SAU'} đã đủ tối đa ${MAX_SELF_HANDLE_PHOTOS} ảnh.`
      );
      return;
    }

    const fileList = Array.from(rawFiles);
    const filesToProcess = fileList.slice(0, remaining);
    if (fileList.length > remaining) {
      onErrorToast(
        `Chỉ thêm tối đa ${remaining} ảnh nữa (tối đa ${MAX_SELF_HANDLE_PHOTOS} ảnh ${activePhase === 'before' ? 'TRƯỚC' : 'SAU'}).`
      );
    }

    setIsUploading(true);
    let added = 0;
    try {
      for (const file of filesToProcess) {
        const compressed = await compressImage(file);
        await addDoc(collection(db, 'workOrderPhotos'), {
          workOrderId: workOrder.id,
          kind: activePhase,
          phase: activePhase,
          dataUrl: compressed.dataUrl,
          takenBy: userProfile.uid,
          takenByName: userProfile.displayName || 'Cửa hàng trưởng',
          takenAt: new Date().toISOString(),
        });
        added++;
      }

      if (added > 0) {
        try {
          await addDoc(collection(db, 'workOrderHistory'), {
            workOrderId: workOrder.id,
            actorId: userProfile.uid,
            actorName: userProfile.displayName || 'Cửa hàng trưởng',
            action:
              activePhase === 'before'
                ? 'Thêm ảnh trước (tự xử lý)'
                : 'Thêm ảnh sau (tự xử lý)',
            details: `Cửa hàng đã thêm ${added} ảnh ${activePhase === 'before' ? 'trước' : 'sau'} khi tự xử lý`,
            timestamp: new Date().toISOString(),
          });
        } catch {
          // ignore history errors
        }
        onSuccessToast(
          `Đã lưu ${added} ảnh ${activePhase === 'before' ? 'TRƯỚC' : 'SAU'}.`
        );
      }
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể tải ảnh lên. Vui lòng thử lại.'));
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeletePhoto = async (photo: WorkOrderPhoto) => {
    if (!isEditable || !userProfile || photo.takenBy !== userProfile.uid) return;
    try {
      await deleteDoc(doc(db, 'workOrderPhotos', photo.id));
      if (previewPhoto?.id === photo.id) setPreviewPhoto(null);
      onSuccessToast('Đã xóa ảnh.');
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể xóa ảnh.'));
    }
  };

  const handleCompleteSelfHandle = async () => {
    if (!isEditable || !userProfile || !canMarkDone) return;
    setIsCompleting(true);
    try {
      const nowIso = new Date().toISOString();
      const actorName = userProfile.displayName || userProfile.email || 'Cửa hàng trưởng';
      const trimmedNote = selfHandleNote.trim();

      // CHỈ ghi đúng các trường được phép trong Firestore Rules cho requester
      await updateDoc(doc(db, 'workOrders', workOrder.id), {
        status: 'Cửa hàng đã xử lý',
        selfHandleNote: trimmedNote,
        selfHandledAt: nowIso,
        selfHandledBy: userProfile.uid,
        selfHandledByName: actorName,
        updatedAt: nowIso,
      });

      try {
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId: workOrder.id,
          actorId: userProfile.uid,
          actorName,
          action: 'Cửa hàng đã tự xử lý xong',
          details: trimmedNote
            ? `Cửa hàng tự xử lý hoàn tất (${beforePhotos.length} ảnh trước, ${afterPhotos.length} ảnh sau). Ghi chú: ${trimmedNote}`
            : `Cửa hàng tự xử lý hoàn tất (${beforePhotos.length} ảnh trước, ${afterPhotos.length} ảnh sau).`,
          timestamp: nowIso,
        });
      } catch {
        // ignore history error
      }

      setShowCompleteConfirm(false);
      onSuccessToast(`Đã xác nhận "${workOrder.code}" - Cửa hàng đã xử lý.`);
      onCompleted?.();
    } catch (err) {
      onErrorToast(
        getFriendlyErrorMessage(err, 'Không thể hoàn tất tự xử lý. Vui lòng thử lại.')
      );
    } finally {
      setIsCompleting(false);
    }
  };

  const renderPhotoGrid = (
    phase: 'before' | 'after',
    list: WorkOrderPhoto[],
    title: string,
    accent: 'amber' | 'emerald'
  ) => {
    const isFull = list.length >= MAX_SELF_HANDLE_PHOTOS;
    const isOk = list.length >= 1;
    const boxStyle =
      accent === 'amber'
        ? 'bg-amber-50/40 border-amber-200'
        : 'bg-emerald-50/40 border-emerald-200';
    const dotStyle = accent === 'amber' ? 'bg-amber-500' : 'bg-emerald-500';
    const btnStyle =
      accent === 'amber'
        ? 'bg-amber-600 hover:bg-amber-700 text-white'
        : 'bg-emerald-600 hover:bg-emerald-700 text-white';

    return (
      <div className={`p-3.5 rounded-2xl border ${boxStyle} space-y-2.5`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className={`w-2 h-2 rounded-full ${dotStyle}`} />
            <span className="text-xs font-black uppercase tracking-wide text-slate-800">
              {title}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                isOk
                  ? 'bg-emerald-100 text-emerald-800'
                  : 'bg-amber-100 text-amber-800'
              }`}
            >
              {list.length}/{MAX_SELF_HANDLE_PHOTOS} {isOk ? '(Đủ)' : '(Cần tối thiểu 1)'}
            </span>
          </div>

          {isEditable && (
            <div className="flex items-center gap-1.5">
              {isMobile ? (
                <>
                  <button
                    type="button"
                    onClick={() => triggerUpload(phase, 'camera')}
                    disabled={isUploading || isFull}
                    className={`min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1 shadow-xs disabled:opacity-40 cursor-pointer ${btnStyle}`}
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>Chụp ảnh</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerUpload(phase, 'library')}
                    disabled={isUploading || isFull}
                    className="min-h-[36px] px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 flex items-center gap-1 disabled:opacity-40 cursor-pointer"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Chọn ảnh</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => triggerUpload(phase, 'library')}
                  disabled={isUploading || isFull}
                  className={`min-h-[34px] px-3 py-1.5 rounded-xl text-[11px] font-bold flex items-center gap-1.5 shadow-xs disabled:opacity-40 cursor-pointer ${btnStyle}`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Thêm ảnh ({list.length}/{MAX_SELF_HANDLE_PHOTOS})</span>
                </button>
              )}
            </div>
          )}
        </div>

        {phase === 'before' && isEditable && list.length > 0 && (
          <p className="text-[11px] text-slate-500">
            Ảnh hiện trạng nhân viên đã gửi sẵn được dùng lại tự động. Có thể bổ sung thêm tối đa {MAX_SELF_HANDLE_PHOTOS} ảnh.
          </p>
        )}

        {list.length === 0 ? (
          <div className="py-5 px-3 rounded-xl border border-dashed border-slate-300 bg-white/60 text-center text-[11px] text-slate-500">
            {isEditable
              ? `Chưa có ảnh ${phase === 'before' ? 'TRƯỚC' : 'SAU'}. Bắt buộc tối thiểu 1 ảnh (tối đa ${MAX_SELF_HANDLE_PHOTOS} ảnh).`
              : `Không có ảnh ${phase === 'before' ? 'TRƯỚC' : 'SAU'}.`}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-2.5">
            {list.map((photo) => {
              const src = photo.dataUrl || photo.thumb || '';
              const canDeleteThis = isEditable && photo.takenBy === userProfile?.uid;
              return (
                <div
                  key={photo.id}
                  onClick={() => setPreviewPhoto(photo)}
                  className="group relative rounded-xl overflow-hidden border border-slate-200 bg-slate-900 aspect-4/3 cursor-pointer"
                >
                  {src && (
                    <img
                      src={src}
                      alt={title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      loading="lazy"
                    />
                  )}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent p-1.5 text-white pointer-events-none">
                    <div className="text-[10px] font-bold truncate">{photo.takenByName}</div>
                  </div>
                  <div
                    className="absolute top-1 right-1 flex items-center gap-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      onClick={() => setPreviewPhoto(photo)}
                      className="w-7 h-7 rounded-lg bg-black/60 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
                      title="Xem ảnh lớn"
                    >
                      <Eye className="w-3.5 h-3.5" />
                    </button>
                    {canDeleteThis && (
                      <button
                        type="button"
                        onClick={() => setPhotoToDelete(photo)}
                        className="w-7 h-7 rounded-lg bg-rose-600/90 hover:bg-rose-700 text-white flex items-center justify-center cursor-pointer"
                        title="Xóa ảnh"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className={`rounded-2xl border ${
        isDone
          ? 'bg-teal-50/40 border-teal-200'
          : 'bg-cyan-50/40 border-cyan-200'
      } ${compact ? 'p-3.5' : 'p-4'} space-y-3.5`}
    >
      {/* Hidden inputs (chỉ ảnh, KHÔNG có video) */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleFilesSelected}
        className="hidden"
        disabled={!isEditable || isUploading}
      />
      <input
        ref={libraryInputRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handleFilesSelected}
        className="hidden"
        disabled={!isEditable || isUploading}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            className={`w-8 h-8 rounded-xl flex items-center justify-center ${
              isDone ? 'bg-teal-100 text-teal-700' : 'bg-cyan-100 text-cyan-700'
            }`}
          >
            {isDone ? <CheckCircle2 className="w-4 h-4" /> : <Wrench className="w-4 h-4" />}
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-black text-slate-900">
              {isDone ? 'Kết quả cửa hàng tự xử lý' : 'Xử lý tại cửa hàng'}
            </h4>
            <p className="text-[11px] text-slate-500">
              {isDone
                ? 'Đã hoàn tất (chỉ xem, không thể thêm hoặc xóa ảnh)'
                : 'Chụp/chọn tối thiểu 1 ảnh TRƯỚC và 1 ảnh SAU (tối đa 3 ảnh mỗi loại)'}
            </p>
          </div>
        </div>
        {isDone && (
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-teal-100 text-teal-800 border border-teal-300">
            <Lock className="w-3 h-3" />
            Chỉ xem
          </span>
        )}
      </div>

      {/* Metadata khi đã hoàn tất */}
      {isDone && (workOrder.selfHandledByName || workOrder.selfHandledAt) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs bg-white/80 border border-teal-200/80 rounded-xl px-3 py-2 text-slate-700">
          {workOrder.selfHandledByName && (
            <span className="inline-flex items-center gap-1.5">
              <User className="w-3.5 h-3.5 text-teal-600" />
              <span>
                Người xử lý: <strong className="text-slate-900">{workOrder.selfHandledByName}</strong>
              </span>
            </span>
          )}
          {workOrder.selfHandledAt && (
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-teal-600" />
              <span>
                Hoàn tất lúc:{' '}
                <strong className="text-slate-900">{formatDateTime(workOrder.selfHandledAt)}</strong>
              </span>
            </span>
          )}
        </div>
      )}

      {/* Upload indicator */}
      {isUploading && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Đang nén và tải ảnh lên...</span>
        </div>
      )}

      {/* 1. Ảnh TRƯỚC */}
      {renderPhotoGrid('before', beforePhotos, 'Ảnh TRƯỚC xử lý', 'amber')}

      {/* 2. Ghi chú xử lý */}
      <div className="space-y-1.5">
        <label className="block text-xs font-black uppercase tracking-wide text-slate-700">
          Ghi chú xử lý tại cửa hàng
        </label>
        {isEditable ? (
          <textarea
            value={selfHandleNote}
            onChange={(e) => setSelfHandleNote(e.target.value)}
            rows={2}
            placeholder="Mô tả cách cửa hàng đã khắc phục (ví dụ: đã siết lại ống nước, thay bóng đèn mới...)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 focus:border-cyan-500 focus:ring-2 focus:ring-cyan-100 outline-none text-xs sm:text-sm text-slate-800"
          />
        ) : (
          <div className="p-3 rounded-xl bg-white/90 border border-slate-200 text-xs sm:text-sm text-slate-800 whitespace-pre-wrap">
            {workOrder.selfHandleNote?.trim() || (
              <span className="text-slate-400 italic">Không có ghi chú xử lý.</span>
            )}
          </div>
        )}
      </div>

      {/* 3. Ảnh SAU */}
      {renderPhotoGrid('after', afterPhotos, 'Ảnh SAU xử lý', 'emerald')}

      {/* 4. Nút "Đã xử lý xong" (chỉ khi đang tự xử lý và có quyền sửa) */}
      {isEditable && (
        <div className="pt-1 space-y-2.5">
          {!canMarkDone && (
            <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-900">
              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
              <span>
                Cần đủ tối thiểu <strong>1 ảnh TRƯỚC</strong> ({beforePhotos.length}/1) và{' '}
                <strong>1 ảnh SAU</strong> ({afterPhotos.length}/1) để xác nhận xử lý xong.
              </span>
            </div>
          )}

          {showCompleteConfirm ? (
            <div className="p-3 rounded-xl bg-teal-50 border border-teal-300 space-y-2.5">
              <p className="text-xs font-bold text-teal-950">
                Xác nhận đã xử lý xong tại cửa hàng? Sau khi xác nhận sẽ chuyển sang trạng thái
                &ldquo;Cửa hàng đã xử lý&rdquo; và không thể thêm/xóa ảnh.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCompleteConfirm(false)}
                  disabled={isCompleting}
                  className="flex-1 min-h-[40px] rounded-xl border border-slate-300 bg-white text-slate-700 font-bold text-xs hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleCompleteSelfHandle}
                  disabled={isCompleting || !canMarkDone}
                  className="flex-1 min-h-[40px] rounded-xl bg-teal-600 hover:bg-teal-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {isCompleting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>Xác nhận hoàn tất</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              disabled={!canMarkDone || isUploading || isCompleting}
              onClick={() => setShowCompleteConfirm(true)}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 disabled:text-slate-500 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer disabled:cursor-not-allowed"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Đã xử lý xong</span>
            </button>
          )}
        </div>
      )}

      {/* Lightbox phóng to ảnh */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-60 bg-black/90 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-in fade-in"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="relative max-w-3xl w-full flex flex-col max-h-[90vh] bg-slate-900 rounded-3xl overflow-hidden border border-slate-700 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-3 bg-slate-800 border-b border-slate-700 flex items-center justify-between text-white text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full ${
                    previewPhoto.kind === 'before' || previewPhoto.phase === 'before'
                      ? 'bg-amber-400'
                      : 'bg-emerald-400'
                  }`}
                />
                <span className="font-black">
                  {previewPhoto.kind === 'before' || previewPhoto.phase === 'before'
                    ? 'ẢNH TRƯỚC XỬ LÝ'
                    : 'ẢNH SAU XỬ LÝ'}
                </span>
                <span className="text-slate-400 hidden sm:inline">
                  • {previewPhoto.takenByName} • {formatRelativeTime(previewPhoto.takenAt)}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="w-8 h-8 rounded-xl hover:bg-slate-700 flex items-center justify-center text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 bg-black flex items-center justify-center p-2 overflow-hidden">
              <img
                src={previewPhoto.dataUrl || previewPhoto.thumb}
                alt="Ảnh chi tiết"
                className="max-h-[75vh] w-auto object-contain"
              />
            </div>
          </div>
        </div>
      )}

      {/* Xác nhận xóa ảnh inline */}
      {photoToDelete && (
        <div className="fixed inset-0 z-60 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white max-w-sm w-full rounded-2xl p-5 shadow-2xl border border-rose-200 space-y-3.5">
            <h4 className="text-sm font-black text-slate-900">Xác nhận xóa ảnh?</h4>
            <p className="text-xs text-slate-600">
              Ảnh này sẽ bị xóa khỏi phiếu tự xử lý tại cửa hàng.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPhotoToDelete(null)}
                className="flex-1 min-h-[40px] rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = photoToDelete;
                  setPhotoToDelete(null);
                  await handleDeletePhoto(target);
                }}
                className="flex-1 min-h-[40px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs cursor-pointer"
              >
                Xóa ảnh
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
