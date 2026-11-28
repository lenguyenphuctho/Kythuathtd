import React from 'react';
import { X, AlertCircle } from 'lucide-react';
import { ToolKitPhoto } from '../../types';
import { formatDateTime } from '../../utils/formatters';

interface KitPhotoLightboxProps {
  photo: ToolKitPhoto | null;
  onClose: () => void;
}

export const KitPhotoLightbox: React.FC<KitPhotoLightboxProps> = ({
  photo,
  onClose,
}) => {
  if (!photo) return null;

  const phaseLabel =
    photo.phase === 'new'
      ? 'Ảnh món mới'
      : photo.phase === 'old'
      ? 'Ảnh món hỏng thu hồi'
      : photo.phase === 'overall'
      ? 'Ảnh tổng thể kiểm kê'
      : photo.phase === 'item'
      ? `Ảnh kiểm kê${photo.itemNo ? ` (Món #${photo.itemNo})` : ''}`
      : 'Ảnh báo cáo';

  const imgSrc = photo.imageData || photo.thumb || '';
  const isDriveOnly = !photo.imageData && Boolean(photo.driveFileId);

  return (
    <div
      className="fixed inset-0 z-[80] bg-slate-950/90 flex flex-col items-center justify-center p-4"
      onClick={onClose}
    >
      <button
        type="button"
        onClick={onClose}
        className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
        aria-label="Đóng ảnh"
      >
        <X className="w-5 h-5" />
      </button>

      <div
        className="max-w-3xl w-full flex flex-col items-center gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 text-xs text-slate-200">
          <span className="px-2.5 py-1 rounded-md bg-white/10 font-semibold">
            {phaseLabel}
          </span>
          {photo.takenAt && (
            <span className="text-slate-300">{formatDateTime(photo.takenAt)}</span>
          )}
        </div>

        {imgSrc ? (
          <img
            src={imgSrc}
            alt={phaseLabel}
            className="max-h-[78vh] max-w-full rounded-xl object-contain bg-slate-900 shadow-2xl"
          />
        ) : (
          <div className="p-6 rounded-xl bg-slate-900 border border-slate-700 text-slate-200 text-sm text-center">
            Không có dữ liệu ảnh để hiển thị.
          </div>
        )}

        {isDriveOnly && (
          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Ảnh lưu ở Drive</span>
          </div>
        )}
      </div>
    </div>
  );
};
