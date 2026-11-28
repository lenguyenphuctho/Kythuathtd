import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  Clock,
  User,
  MapPin,
  Wrench,
  Camera,
  Video,
  Share2,
  Edit3,
  Trash2,
  Check,
  AlertTriangle,
  Loader2,
  ExternalLink,
  Ban,
  Image as ImageIcon,
  Upload,
} from 'lucide-react';
import {
  WorkOrder,
  LocationItem,
  EquipmentItem,
  WorkOrderPhoto,
  WorkOrderVideo,
} from '../../types';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  updateDoc,
  addDoc,
  deleteDoc,
  deleteField,
} from 'firebase/firestore';
import { db } from '../../services/firebase';
import { compressImage } from '../../utils/imageCompressor';
import {
  uploadWorkOrderVideo,
  formatVideoSize,
  MAX_VIDEOS_PER_PHASE,
  VideoUploadProgress,
} from '../../services/videoUploadService';
import { formatDate, formatDateTime, getFriendlyErrorMessage } from '../../utils/formatters';
import { ZaloShareModal } from './ZaloShareModal';

export function getStoreStaffStatusDisplay(status?: string): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'Chờ CHT xác nhận':
      return {
        label: 'Chờ CHT xác nhận',
        badgeClass: 'bg-amber-100 text-amber-900 border-amber-300',
      };
    case 'Mới':
    case 'Đã duyệt':
    case 'Đang xử lý':
    case 'Chờ vật tư':
    case 'Chờ duyệt':
      return {
        label: 'Đã gửi kỹ thuật',
        badgeClass: 'bg-blue-100 text-blue-800 border-blue-300',
      };
    case 'Hoàn thành':
    case 'Đã đóng':
      return {
        label: 'Hoàn thành',
        badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
      };
    case 'Cửa hàng tự xử lý':
    case 'Cửa hàng đang tự xử lý':
      return {
        label: 'Cửa hàng tự xử lý',
        badgeClass: 'bg-cyan-100 text-cyan-800 border-cyan-300',
      };
    case 'Cửa hàng đã xử lý':
      return {
        label: 'Cửa hàng đã xử lý',
        badgeClass: 'bg-teal-100 text-teal-800 border-teal-300',
      };
    case 'Cửa hàng từ chối':
    case 'Bị từ chối':
      return {
        label: 'Cửa hàng từ chối',
        badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
      };
    case 'Đã hủy':
      return {
        label: 'Đã hủy',
        badgeClass: 'bg-slate-200 text-slate-700 border-slate-300',
      };
    default:
      return {
        label: status || 'Đang xử lý',
        badgeClass: 'bg-slate-100 text-slate-700 border-slate-300',
      };
  }
}

interface StoreStaffOrderDetailModalProps {
  workOrder: WorkOrder;
  currentUid: string;
  location?: LocationItem | null;
  storeEquipment: EquipmentItem[];
  isDbLocked?: boolean;
  onClose: () => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

export const StoreStaffOrderDetailModal: React.FC<StoreStaffOrderDetailModalProps> = ({
  workOrder,
  currentUid,
  location,
  storeEquipment,
  isDbLocked = false,
  onClose,
  onSuccessToast,
  onErrorToast,
}) => {
  const [photos, setPhotos] = useState<WorkOrderPhoto[]>([]);
  const [videos, setVideos] = useState<WorkOrderVideo[]>([]);
  const [zoomPhotoUrl, setZoomPhotoUrl] = useState<string | null>(null);
  const [isZaloOpen, setIsZaloOpen] = useState(false);

  // Edit mode (only when status === 'Chờ CHT xác nhận')
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState(workOrder.title);
  const [editDescription, setEditDescription] = useState(workOrder.description || '');
  const [editReportedByName, setEditReportedByName] = useState(
    workOrder.reportedByName || workOrder.requesterName || ''
  );
  const [editEquipmentId, setEditEquipmentId] = useState(workOrder.equipmentId || '');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Cancel confirmation (inline, never window.confirm)
  const [showCancelConfirm, setShowCancelConfirm] = useState(false);
  const [isCancelling, setIsCancelling] = useState(false);

  // Media upload while pending CHT confirmation
  const [isAddingPhoto, setIsAddingPhoto] = useState(false);
  const [videoProgress, setVideoProgress] = useState<VideoUploadProgress | null>(null);
  const [isUploadingVideo, setIsUploadingVideo] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const canModify =
    workOrder.status === 'Chờ CHT xác nhận' &&
    workOrder.requesterId === currentUid &&
    !isDbLocked;

  useEffect(() => {
    setEditTitle(workOrder.title);
    setEditDescription(workOrder.description || '');
    setEditReportedByName(workOrder.reportedByName || workOrder.requesterName || '');
    setEditEquipmentId(workOrder.equipmentId || '');
    if (workOrder.status !== 'Chờ CHT xác nhận') {
      setIsEditing(false);
      setShowCancelConfirm(false);
    }
  }, [workOrder]);

  // Subscribe ONLY to photos & videos of this work order (never materials, costs, history)
  useEffect(() => {
    const qPhotos = query(
      collection(db, 'workOrderPhotos'),
      where('workOrderId', '==', workOrder.id)
    );
    const unsubPhotos = onSnapshot(
      qPhotos,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as WorkOrderPhoto))
          .filter((p) => p.kind !== 'checklist');
        list.sort((a, b) => (a.takenAt || '').localeCompare(b.takenAt || ''));
        setPhotos(list);
      },
      (err) => {
        console.warn('[StoreStaffDetail] Photos listener note:', err);
      }
    );

    const qVideos = query(
      collection(db, 'workOrderVideos'),
      where('workOrderId', '==', workOrder.id)
    );
    const unsubVideos = onSnapshot(
      qVideos,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as WorkOrderVideo));
        list.sort((a, b) => (a.uploadedAt || '').localeCompare(b.uploadedAt || ''));
        setVideos(list);
      },
      (err) => {
        console.warn('[StoreStaffDetail] Videos listener note:', err);
      }
    );

    return () => {
      unsubPhotos();
      unsubVideos();
    };
  }, [workOrder.id]);

  const statusMeta = getStoreStaffStatusDisplay(workOrder.status);
  const equipment = storeEquipment.find((e) => e.id === workOrder.equipmentId) || null;
  const reporterDisplay = workOrder.reportedByName || workOrder.requesterName || 'Nhân viên cửa hàng';

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canModify) return;

    const titleTrimmed = editTitle.trim();
    const reporterTrimmed = editReportedByName.trim();
    const descTrimmed = editDescription.trim();

    if (reporterTrimmed.length < 2 || reporterTrimmed.length > 60) {
      onErrorToast('Tên người báo phải từ 2 đến 60 ký tự.');
      return;
    }
    if (!titleTrimmed) {
      onErrorToast('Vui lòng nhập tiêu đề sự cố / yêu cầu.');
      return;
    }

    try {
      setIsSavingEdit(true);
      const updatePayload: Record<string, any> = {
        title: titleTrimmed,
        description: descTrimmed,
        reportedByName: reporterTrimmed,
        requesterName: reporterTrimmed,
        updatedAt: new Date().toISOString(),
      };
      if (editEquipmentId) {
        updatePayload.equipmentId = editEquipmentId;
      } else {
        updatePayload.equipmentId = deleteField();
      }
      await updateDoc(doc(db, 'workOrders', workOrder.id), updatePayload);
      onSuccessToast('Đã cập nhật nội dung yêu cầu.');
      setIsEditing(false);
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể cập nhật yêu cầu. Vui lòng thử lại.'));
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!canModify) return;
    try {
      setIsCancelling(true);
      await updateDoc(doc(db, 'workOrders', workOrder.id), {
        status: 'Đã hủy',
        updatedAt: new Date().toISOString(),
      });
      onSuccessToast(`Đã hủy yêu cầu ${workOrder.code}.`);
      setShowCancelConfirm(false);
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể hủy yêu cầu. Vui lòng thử lại.'));
    } finally {
      setIsCancelling(false);
    }
  };

  const handleAddPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0 || !canModify) return;
    setIsAddingPhoto(true);
    try {
      let added = 0;
      for (const file of Array.from(files)) {
        const compressed = await compressImage(file);
        await addDoc(collection(db, 'workOrderPhotos'), {
          workOrderId: workOrder.id,
          kind: 'before',
          dataUrl: compressed.dataUrl,
          takenBy: currentUid,
          takenByName: reporterDisplay,
          takenAt: new Date().toISOString(),
        });
        added++;
      }
      if (added > 0) {
        onSuccessToast(`Đã thêm ${added} ảnh đính kèm.`);
      }
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể tải ảnh lên. Vui lòng thử lại.'));
    } finally {
      setIsAddingPhoto(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleDeletePhoto = async (photo: WorkOrderPhoto) => {
    if (!canModify || photo.takenBy !== currentUid) return;
    try {
      await deleteDoc(doc(db, 'workOrderPhotos', photo.id));
      onSuccessToast('Đã xóa ảnh.');
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể xóa ảnh.'));
    }
  };

  const handleAddVideo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !canModify) return;
    const beforeCount = videos.filter((v) => !v.phase || v.phase === 'before').length;
    if (beforeCount >= MAX_VIDEOS_PER_PHASE) {
      onErrorToast(`Tối đa ${MAX_VIDEOS_PER_PHASE} video trước khi xử lý cho mỗi yêu cầu.`);
      if (videoInputRef.current) videoInputRef.current.value = '';
      return;
    }

    setIsUploadingVideo(true);
    try {
      await uploadWorkOrderVideo({
        workOrderId: workOrder.id,
        phase: 'before',
        file,
        onProgress: (prog) => setVideoProgress(prog),
      });
      onSuccessToast('Đã tải video lên thành công.');
    } catch (err) {
      onErrorToast(err instanceof Error ? err.message : 'Không thể tải video lên.');
    } finally {
      setIsUploadingVideo(false);
      setVideoProgress(null);
      if (videoInputRef.current) videoInputRef.current.value = '';
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto animate-in fade-in">
      <div className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-mono text-xs font-black px-2 py-0.5 rounded-lg bg-slate-200/80 text-slate-800">
                {workOrder.code}
              </span>
              <span
                className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${statusMeta.badgeClass}`}
              >
                {statusMeta.label}
              </span>
              {workOrder.isUrgent && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black bg-rose-100 text-rose-700 border border-rose-300">
                  <AlertTriangle className="w-3 h-3" />
                  Khẩn cấp
                </span>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-black text-slate-900 leading-snug">
              {workOrder.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4">
          {/* Rejection note if Cửa hàng từ chối */}
          {(workOrder.status === 'Cửa hàng từ chối' || (workOrder.status as string) === 'Bị từ chối') && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
              <div className="text-xs font-black flex items-center gap-1.5 text-rose-800">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>Lý do từ chối</span>
              </div>
              <p className="text-xs leading-relaxed text-rose-800">
                {workOrder.triageNote?.trim() || 'Yêu cầu đã bị Cửa hàng trưởng từ chối.'}
              </p>
            </div>
          )}

          {/* Metadata summary (ONLY reporter, store, created date, optional equipment — NO tech, NO cost) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs bg-slate-50 p-3.5 rounded-2xl border border-slate-200/80">
            <div className="flex items-center gap-2 text-slate-700">
              <User className="w-4 h-4 text-teal-600 shrink-0" />
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Người báo</span>
                <span className="font-bold text-slate-900">{reporterDisplay}</span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-slate-700">
              <Clock className="w-4 h-4 text-blue-600 shrink-0" />
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Ngày tạo</span>
                <span className="font-semibold text-slate-800">{formatDateTime(workOrder.createdAt)}</span>
              </div>
            </div>

            <div className="flex items-center gap-2 text-slate-700">
              <MapPin className="w-4 h-4 text-emerald-600 shrink-0" />
              <div>
                <span className="text-slate-400 block text-[10px] font-bold uppercase">Cơ sở</span>
                <span className="font-semibold text-slate-800">
                  {location?.name || workOrder.requestingStoreName || 'Cửa hàng của bạn'}
                </span>
              </div>
            </div>

            {equipment && (
              <div className="flex items-center gap-2 text-slate-700">
                <Wrench className="w-4 h-4 text-indigo-600 shrink-0" />
                <div className="min-w-0">
                  <span className="text-slate-400 block text-[10px] font-bold uppercase">Thiết bị</span>
                  <span className="font-semibold text-slate-800 truncate block">
                    [{equipment.code}] {equipment.name}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Inline Edit Form (only when Chờ CHT xác nhận) */}
          {isEditing && canModify ? (
            <form onSubmit={handleSaveEdit} className="space-y-3 p-4 rounded-2xl border-2 border-teal-200 bg-teal-50/40">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-teal-900 uppercase tracking-wider">
                  Chỉnh sửa nội dung yêu cầu
                </span>
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Hủy sửa
                </button>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tên người báo <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={editReportedByName}
                  onChange={(e) => setEditReportedByName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tiêu đề sự cố <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Mô tả chi tiết</label>
                <textarea
                  rows={3}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs focus:ring-2 focus:ring-teal-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Thiết bị (tùy chọn)</label>
                <select
                  value={editEquipmentId}
                  onChange={(e) => setEditEquipmentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs focus:ring-2 focus:ring-teal-500"
                >
                  <option value="">-- Không chọn thiết bị --</option>
                  {storeEquipment.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      [{eq.code}] {eq.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-200/70 cursor-pointer"
                >
                  Đóng
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="px-4 py-2 rounded-xl text-xs font-bold bg-teal-600 hover:bg-teal-700 text-white inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isSavingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  <span>Lưu thay đổi</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-1.5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Mô tả chi tiết</h4>
              <div className="p-3.5 rounded-2xl bg-white border border-slate-200 text-xs sm:text-sm text-slate-800 whitespace-pre-wrap leading-relaxed min-h-[56px]">
                {workOrder.description?.trim() || 'Không có mô tả chi tiết.'}
              </div>
              {workOrder.dueDate && (
                <p className="text-[11px] text-slate-500">
                  Hạn mong muốn: <strong className="text-slate-700">{formatDate(workOrder.dueDate)}</strong>
                </p>
              )}
            </div>
          )}

          {/* Photos section */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                <ImageIcon className="w-4 h-4 text-teal-600" />
                <span>Hình ảnh đính kèm ({photos.length})</span>
              </h4>
              {canModify && (
                <>
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    onChange={handleAddPhotos}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={isAddingPhoto}
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {isAddingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                    <span>Thêm ảnh</span>
                  </button>
                </>
              )}
            </div>

            {photos.length === 0 ? (
              <div className="p-4 rounded-2xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                Chưa có hình ảnh đính kèm
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {photos.map((photo) => {
                  const src = photo.dataUrl || photo.thumb || '';
                  return (
                    <div
                      key={photo.id}
                      className="relative group rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 aspect-square"
                    >
                      {src && (
                        <img
                          src={src}
                          alt="Ảnh yêu cầu"
                          onClick={() => setZoomPhotoUrl(src)}
                          className="w-full h-full object-cover cursor-zoom-in"
                        />
                      )}
                      {canModify && photo.takenBy === currentUid && (
                        <button
                          type="button"
                          onClick={() => handleDeletePhoto(photo)}
                          title="Xóa ảnh"
                          className="absolute top-1.5 right-1.5 p-1.5 rounded-full bg-slate-900/70 hover:bg-rose-600 text-white transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Videos section */}
          {(videos.length > 0 || canModify) && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Video className="w-4 h-4 text-indigo-600" />
                  <span>Video đính kèm ({videos.length})</span>
                </h4>
                {canModify && (
                  <>
                    <input
                      ref={videoInputRef}
                      type="file"
                      accept="video/*"
                      onChange={handleAddVideo}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={isUploadingVideo}
                      onClick={() => videoInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      {isUploadingVideo ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                      <span>Tải video</span>
                    </button>
                  </>
                )}
              </div>

              {isUploadingVideo && videoProgress && (
                <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-indigo-900">
                    <span>{videoProgress.statusText}</span>
                    <span>{videoProgress.percent}%</span>
                  </div>
                  <div className="w-full h-2 bg-indigo-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-600 transition-all"
                      style={{ width: `${videoProgress.percent}%` }}
                    />
                  </div>
                </div>
              )}

              {videos.length > 0 && (
                <div className="space-y-2">
                  {videos.map((vid) => (
                    <a
                      key={vid.id}
                      href={vid.webViewLink}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between gap-2 p-3 rounded-2xl border border-slate-200 bg-slate-50 hover:bg-indigo-50/50 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                          <Video className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">{vid.fileName}</div>
                          <div className="text-[11px] text-slate-500">
                            {formatVideoSize(vid.size)} • {formatDateTime(vid.uploadedAt)}
                          </div>
                        </div>
                      </div>
                      <ExternalLink className="w-4 h-4 text-indigo-600 shrink-0" />
                    </a>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Inline Cancel Confirmation */}
          {showCancelConfirm && canModify && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 space-y-2.5">
              <p className="text-xs font-bold text-rose-900">
                Bạn chắc chắn muốn hủy yêu cầu {workOrder.code}? Trạng thái sẽ chuyển thành "Đã hủy".
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCancelConfirm(false)}
                  disabled={isCancelling}
                  className="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
                >
                  Không, giữ lại
                </button>
                <button
                  type="button"
                  onClick={handleCancelOrder}
                  disabled={isCancelling}
                  className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isCancelling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Ban className="w-3.5 h-3.5" />}
                  <span>Xác nhận hủy yêu cầu</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {canModify && !isEditing && (
              <>
                <button
                  type="button"
                  onClick={() => setIsEditing(true)}
                  className="px-3.5 py-2 rounded-xl border border-teal-300 bg-teal-50 hover:bg-teal-100 text-teal-900 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                  <span>Sửa nội dung</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowCancelConfirm(true)}
                  className="px-3.5 py-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Hủy yêu cầu</span>
                </button>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 ml-auto">
            {(workOrder.status === 'Chờ CHT xác nhận' || workOrder.status === 'Mới') && (
              <button
                type="button"
                onClick={() => setIsZaloOpen(true)}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Gửi qua Zalo</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Đóng
            </button>
          </div>
        </div>
      </div>

      {/* Photo Zoom Lightbox */}
      {zoomPhotoUrl && (
        <div
          onClick={() => setZoomPhotoUrl(null)}
          className="fixed inset-0 z-[60] bg-slate-950/90 flex items-center justify-center p-4 cursor-zoom-out"
        >
          <img
            src={zoomPhotoUrl}
            alt="Xem ảnh lớn"
            className="max-w-full max-h-[88vh] rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}

      {/* Zalo Share Modal */}
      <ZaloShareModal
        isOpen={isZaloOpen}
        onClose={() => setIsZaloOpen(false)}
        workOrder={workOrder}
        location={location}
        equipment={equipment}
        type={workOrder.isUrgent ? 'store_staff_urgent' : 'store_staff_pending'}
        onSuccessToast={onSuccessToast}
        onErrorToast={onErrorToast}
      />
    </div>
  );
};
