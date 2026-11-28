import React, { useRef } from 'react';
import {
  Camera,
  ImagePlus,
  Trash2,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { PHOTO_STORAGE } from '../../config/photoStorage';
import {
  ChecklistImageProcessResult,
  processChecklistImage,
} from '../../utils/imageCompressor';

export interface LocalKitPhotoSlot {
  id: string;
  file?: File;
  processed?: ChecklistImageProcessResult;
  status: 'compressing' | 'ready' | 'error';
  takenAt?: string;
  error?: string;
}

interface KitPhotoPickerFieldProps {
  label: string;
  hint?: string;
  minCount?: number;
  maxCount?: number;
  photos: LocalKitPhotoSlot[];
  onChange: React.Dispatch<React.SetStateAction<LocalKitPhotoSlot[]>>;
  disabled?: boolean;
}

let kitPhotoSlotCounter = 0;

export const KitPhotoPickerField: React.FC<KitPhotoPickerFieldProps> = ({
  label,
  hint,
  minCount = 0,
  maxCount = 2,
  photos,
  onChange,
  disabled = false,
}) => {
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const libraryInputRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const updateSlot = (
    slotId: string,
    updater: (prev: LocalKitPhotoSlot) => LocalKitPhotoSlot
  ) => {
    onChange((prev) => prev.map((s) => (s.id === slotId ? updater(s) : s)));
  };

  const compressSlot = async (slotId: string, file: File) => {
    try {
      const processed = await processChecklistImage(file, PHOTO_STORAGE);
      if (!mountedRef.current) return;
      updateSlot(slotId, (prev) => ({
        ...prev,
        processed,
        status: 'ready',
        takenAt: new Date().toISOString(),
        error: undefined,
      }));
    } catch (err) {
      if (!mountedRef.current) return;
      const msg =
        err instanceof Error ? err.message : 'Không thể xử lý ảnh đã chọn.';
      updateSlot(slotId, (prev) => ({
        ...prev,
        status: 'error',
        error: msg,
      }));
    }
  };

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    // BẮT BUỘC sao chép FileList trước khi reset e.target.value
    const selected = fileList ? Array.from(fileList) : [];
    e.target.value = '';
    if (selected.length === 0 || disabled) return;

    const remaining = Math.max(0, maxCount - photos.length);
    const toAdd = selected.slice(0, remaining);
    if (toAdd.length === 0) return;

    const newSlots: LocalKitPhotoSlot[] = toAdd.map((file) => {
      kitPhotoSlotCounter += 1;
      return {
        id: `kit_photo_${Date.now()}_${kitPhotoSlotCounter}`,
        file,
        status: 'compressing',
      };
    });

    onChange((prev) => [...prev, ...newSlots]);

    for (const slot of newSlots) {
      if (slot.file) {
        void compressSlot(slot.id, slot.file);
      }
    }
  };

  const handleRetry = (slot: LocalKitPhotoSlot) => {
    if (!slot.file || disabled) return;
    updateSlot(slot.id, (prev) => ({
      ...prev,
      status: 'compressing',
      error: undefined,
    }));
    void compressSlot(slot.id, slot.file);
  };

  const handleRemove = (slotId: string) => {
    if (disabled) return;
    onChange((prev) => prev.filter((s) => s.id !== slotId));
  };

  const isCompressingAny = photos.some((p) => p.status === 'compressing');
  const canAddMore = !disabled && photos.length < maxCount;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <label className="text-xs font-bold text-slate-700">
          {label}{' '}
          {minCount > 0 ? (
            <span className="text-rose-500">*</span>
          ) : (
            <span className="text-slate-400 font-normal">(không bắt buộc)</span>
          )}
        </label>
        <span className="text-[11px] font-semibold text-slate-500">
          {photos.length}/{maxCount}
        </span>
      </div>

      {hint && <p className="text-[11px] text-slate-500">{hint}</p>}

      {isCompressingAny && (
        <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-lg">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Đang xử lý ảnh...</span>
        </div>
      )}

      {photos.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {photos.map((slot) => (
            <div
              key={slot.id}
              className="relative aspect-square rounded-xl border border-slate-200 bg-slate-100 overflow-hidden"
            >
              {slot.processed?.thumbDataUrl ? (
                <img
                  src={slot.processed.thumbDataUrl}
                  alt="Ảnh đính kèm"
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center">
                  {slot.status === 'compressing' ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin text-blue-600 mb-1" />
                      <span className="text-[10px] text-slate-600 font-medium">
                        Đang nén...
                      </span>
                    </>
                  ) : (
                    <span className="text-[10px] text-rose-700 font-semibold">
                      Lỗi xử lý ảnh
                    </span>
                  )}
                </div>
              )}

              {slot.status === 'error' && (
                <div className="absolute inset-0 bg-slate-900/70 flex flex-col items-center justify-center p-2 gap-1.5 text-center">
                  <span className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold">
                    Lỗi
                  </span>
                  {slot.file && (
                    <button
                      type="button"
                      onClick={() => handleRetry(slot)}
                      disabled={disabled}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white text-slate-900 text-[10px] font-bold hover:bg-slate-100"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Thử lại</span>
                    </button>
                  )}
                </div>
              )}

              {!disabled && (
                <button
                  type="button"
                  onClick={() => handleRemove(slot.id)}
                  className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600 transition-colors"
                  title="Xóa ảnh"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {canAddMore && (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => cameraInputRef.current?.click()}
            disabled={disabled}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
          >
            <Camera className="w-3.5 h-3.5 text-blue-600" />
            <span>Chụp ảnh</span>
          </button>
          <button
            type="button"
            onClick={() => libraryInputRef.current?.click()}
            disabled={disabled}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
          >
            <ImagePlus className="w-3.5 h-3.5 text-emerald-600" />
            <span>Chọn từ thư viện</span>
          </button>
        </div>
      )}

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
        multiple={maxCount > 1}
        onChange={handleFilesSelected}
        className="sr-only"
      />
    </div>
  );
};
