import React, { useState, useEffect } from 'react';
import {
  X,
  AlertTriangle,
  HelpCircle,
  ShoppingBag,
  Loader2,
  Send,
  AlertCircle,
} from 'lucide-react';
import { ToolKit, ToolKitItem, ToolKitReportKind, UserProfile } from '../../types';
import {
  createToolKitReport,
  MAX_KIT_PHOTOS_PER_GROUP,
} from '../../services/toolKitService';
import { getFriendlyErrorMessage } from '../../utils/formatters';
import { KitPhotoPickerField, LocalKitPhotoSlot } from './KitPhotoPickerField';

interface ToolKitReportModalProps {
  isOpen: boolean;
  kit: ToolKit | null;
  item: ToolKitItem | null;
  kind: ToolKitReportKind;
  currentUser: UserProfile;
  onClose: () => void;
  onSubmitted: (msg: string) => void;
  onError: (msg: string) => void;
}

export const ToolKitReportModal: React.FC<ToolKitReportModalProps> = ({
  isOpen,
  kit,
  item,
  kind,
  currentUser,
  onClose,
  onSubmitted,
  onError,
}) => {
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<LocalKitPhotoSlot[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setNote('');
    setPhotos([]);
    setIsSubmitting(false);
    setErrorMsg(null);
  }, [isOpen, kit?.id, item?.no, kind]);

  if (!isOpen || !kit || !item) return null;

  const isDamaged = kind === 'hỏng';
  const isLost = kind === 'mất';
  const isRestocked = kind === 'đã mua bổ sung';

  const noteRequired = isDamaged || isLost;
  const minPhotos = isDamaged || isRestocked ? 1 : 0;

  const busyCount = photos.filter((p) => p.status === 'compressing').length;
  const errorCount = photos.filter((p) => p.status === 'error').length;
  const readyPhotos = photos.filter(
    (p) => p.status === 'ready' && Boolean(p.processed?.mainDataUrl) && Boolean(p.processed?.thumbDataUrl)
  );

  const canSubmit =
    !isSubmitting &&
    busyCount === 0 &&
    errorCount === 0 &&
    (!noteRequired || note.trim().length > 0) &&
    readyPhotos.length >= minPhotos &&
    readyPhotos.length <= MAX_KIT_PHOTOS_PER_GROUP;

  const title = isDamaged
    ? 'Báo hỏng đồ nghề'
    : isLost
    ? 'Báo mất đồ nghề'
    : 'Báo đã mua bổ sung';

  const HeaderIcon = isDamaged
    ? AlertTriangle
    : isLost
    ? HelpCircle
    : ShoppingBag;

  const iconWrapClass = isDamaged
    ? 'bg-amber-50 text-amber-600'
    : isLost
    ? 'bg-rose-50 text-rose-600'
    : 'bg-emerald-50 text-emerald-600';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (noteRequired && !note.trim()) {
      setErrorMsg('Vui lòng nhập ghi chú mô tả chi tiết.');
      return;
    }
    if (busyCount > 0) {
      setErrorMsg('Đang nén ảnh, vui lòng đợi trong giây lát.');
      return;
    }
    if (errorCount > 0) {
      setErrorMsg('Có ảnh bị lỗi, vui lòng xóa hoặc bấm "Thử lại".');
      return;
    }
    if (readyPhotos.length < minPhotos) {
      setErrorMsg(
        isRestocked
          ? 'Vui lòng chụp ít nhất 1 ảnh món mới đã mua bổ sung.'
          : 'Vui lòng đính kèm ít nhất 1 ảnh chụp tình trạng hỏng.'
      );
      return;
    }

    setIsSubmitting(true);
    try {
      await createToolKitReport({
        kit,
        item,
        kind,
        note: note.trim(),
        photos: readyPhotos.map((p) => ({
          imageData: p.processed!.mainDataUrl,
          thumb: p.processed!.thumbDataUrl,
          takenAt: p.takenAt,
        })),
        reporterUid: currentUser.uid,
        reporterName: currentUser.displayName || currentUser.email || currentUser.uid,
      });

      onSubmitted(
        isDamaged
          ? `Đã gửi báo hỏng "${item.name}" tới Quản trị viên.`
          : isLost
          ? `Đã gửi báo mất "${item.name}" tới Quản trị viên.`
          : `Đã gửi báo đã mua bổ sung "${item.name}" chờ Admin xác nhận.`
      );
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Gửi báo cáo thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconWrapClass}`}
            >
              <HeaderIcon className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">{title}</h2>
              <p className="text-xs text-slate-500 truncate">
                Món #{item.no}: {item.name} (SL: {item.qty})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú{' '}
              {noteRequired ? (
                <span className="text-rose-500">*</span>
              ) : (
                <span className="text-slate-400 font-normal">(không bắt buộc)</span>
              )}
            </label>
            <textarea
              rows={3}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                isDamaged
                  ? 'Mô tả tình trạng hư hỏng, nguyên nhân...'
                  : isLost
                  ? 'Mô tả thời điểm, vị trí hoặc lý do thất lạc...'
                  : 'Ví dụ: Đã mua lại đúng chủng loại tại cửa hàng...'
              }
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
              required={noteRequired}
            />
          </div>

          <KitPhotoPickerField
            label={
              isRestocked
                ? 'Ảnh chụp món mới đã mua'
                : isDamaged
                ? 'Ảnh tình trạng hỏng'
                : 'Ảnh đính kèm'
            }
            hint={
              isDamaged
                ? `Bắt buộc từ 1 đến ${MAX_KIT_PHOTOS_PER_GROUP} ảnh.`
                : isRestocked
                ? `Bắt buộc ít nhất 1 ảnh chụp món mới (tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh).`
                : `Tùy chọn (tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh).`
            }
            minCount={minPhotos}
            maxCount={MAX_KIT_PHOTOS_PER_GROUP}
            photos={photos}
            onChange={setPhotos}
            disabled={isSubmitting}
          />

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Đang gửi...' : 'Gửi báo cáo'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
