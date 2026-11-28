import React, { useState, useEffect } from 'react';
import {
  X,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  RotateCcw,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { ToolKit, ToolKitItem, ToolKitReport, UserProfile } from '../../types';
import {
  addDaysToYmd,
  confirmToolKitItemLost,
  confirmToolKitItemRestocked,
  DEFAULT_SUPPLEMENT_DAYS,
  getTodayHoChiMinhDate,
  MAX_KIT_PHOTOS_PER_GROUP,
  recallPersonalToolKit,
  rejectToolKitReport,
  replaceToolKitItem,
} from '../../services/toolKitService';
import { getFriendlyErrorMessage } from '../../utils/formatters';
import { KitPhotoPickerField, LocalKitPhotoSlot } from './KitPhotoPickerField';

/* =====================================================================
 * 1. ĐỔI MỚI MÓN ĐỒ NGHỀ (Admin: từ báo cáo 'hỏng' hoặc trực tiếp trên bộ)
 * ===================================================================== */
interface ToolKitReplaceModalProps {
  isOpen: boolean;
  kit: ToolKit | null;
  item: ToolKitItem | null;
  report?: ToolKitReport | null;
  currentAdmin: UserProfile;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export const ToolKitReplaceModal: React.FC<ToolKitReplaceModalProps> = ({
  isOpen,
  kit,
  item,
  report,
  currentAdmin,
  onClose,
  onSuccess,
  onError,
}) => {
  const [actionDate, setActionDate] = useState(getTodayHoChiMinhDate());
  const [note, setNote] = useState('');
  const [newPhotos, setNewPhotos] = useState<LocalKitPhotoSlot[]>([]);
  const [oldPhotos, setOldPhotos] = useState<LocalKitPhotoSlot[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActionDate(getTodayHoChiMinhDate());
    setNote('');
    setNewPhotos([]);
    setOldPhotos([]);
    setIsSubmitting(false);
    setErrorMsg(null);
  }, [isOpen, kit?.id, item?.no, report?.id]);

  if (!isOpen || !kit || !item) return null;

  const busyCount = [...newPhotos, ...oldPhotos].filter(
    (p) => p.status === 'compressing'
  ).length;
  const errorCount = [...newPhotos, ...oldPhotos].filter(
    (p) => p.status === 'error'
  ).length;

  const canSubmit = !isSubmitting && busyCount === 0 && errorCount === 0 && Boolean(actionDate);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (busyCount > 0) {
      setErrorMsg('Đang nén ảnh, vui lòng đợi trong giây lát.');
      return;
    }
    if (errorCount > 0) {
      setErrorMsg('Có ảnh bị lỗi, vui lòng xóa hoặc thử lại.');
      return;
    }

    setIsSubmitting(true);
    try {
      await replaceToolKitItem({
        kit,
        itemNo: item.no,
        actionDate,
        note: note.trim(),
        newPhotos: newPhotos
          .filter((p) => p.status === 'ready' && p.processed)
          .map((p) => ({
            imageData: p.processed!.mainDataUrl,
            thumb: p.processed!.thumbDataUrl,
            takenAt: p.takenAt,
          })),
        oldPhotos: oldPhotos
          .filter((p) => p.status === 'ready' && p.processed)
          .map((p) => ({
            imageData: p.processed!.mainDataUrl,
            thumb: p.processed!.thumbDataUrl,
            takenAt: p.takenAt,
          })),
        actorId: currentAdmin.uid,
        actorName: currentAdmin.displayName || currentAdmin.email || currentAdmin.uid,
        report: report || undefined,
      });
      onSuccess(`Đã đổi mới món "${item.name}" và đặt lại trạng thái "Đủ".`);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Đổi mới đồ nghề thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <RefreshCw className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Đổi mới đồ nghề
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {kit.technicianName} • #{item.no} {item.name} (SL: {item.qty})
              </p>
            </div>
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
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ngày đổi mới <span className="text-rose-500">*</span>
            </label>
            <input
              type="date"
              value={actionDate}
              onChange={(e) => setActionDate(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú đổi mới
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: Đã đổi kìm mới và thu hồi kìm hỏng..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
          </div>

          <KitPhotoPickerField
            label="Ảnh món mới cấp đổi"
            hint={`Tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh (không bắt buộc).`}
            minCount={0}
            maxCount={MAX_KIT_PHOTOS_PER_GROUP}
            photos={newPhotos}
            onChange={setNewPhotos}
            disabled={isSubmitting}
          />

          <KitPhotoPickerField
            label="Ảnh món hỏng thu hồi"
            hint={`Tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh (không bắt buộc).`}
            minCount={0}
            maxCount={MAX_KIT_PHOTOS_PER_GROUP}
            photos={oldPhotos}
            onChange={setOldPhotos}
            disabled={isSubmitting}
          />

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
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Đang lưu...' : 'Xác nhận đổi mới'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* =====================================================================
 * 2. XÁC NHẬN MẤT / CHỜ MUA BỔ SUNG (Admin)
 * ===================================================================== */
interface ToolKitMarkLostModalProps {
  isOpen: boolean;
  kit: ToolKit | null;
  item: ToolKitItem | null;
  report?: ToolKitReport | null;
  currentAdmin: UserProfile;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export const ToolKitMarkLostModal: React.FC<ToolKitMarkLostModalProps> = ({
  isOpen,
  kit,
  item,
  report,
  currentAdmin,
  onClose,
  onSuccess,
  onError,
}) => {
  const [replaceDeadline, setReplaceDeadline] = useState('');
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setReplaceDeadline(addDaysToYmd(getTodayHoChiMinhDate(), DEFAULT_SUPPLEMENT_DAYS));
    setNote('');
    setIsSubmitting(false);
    setErrorMsg(null);
  }, [isOpen, kit?.id, item?.no, report?.id]);

  if (!isOpen || !kit || !item) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!replaceDeadline) {
      setErrorMsg('Vui lòng chọn hạn mua bổ sung.');
      return;
    }

    setIsSubmitting(true);
    try {
      await confirmToolKitItemLost({
        kit,
        itemNo: item.no,
        replaceDeadline,
        note: note.trim(),
        actorId: currentAdmin.uid,
        actorName: currentAdmin.displayName || currentAdmin.email || currentAdmin.uid,
        report: report || undefined,
      });
      onSuccess(
        `Đã xác nhận mất "${item.name}" và đặt trạng thái "Chờ mua bổ sung".`
      );
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Xác nhận mất thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md max-h-[90vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {report ? 'Xác nhận mất đồ nghề' : 'Báo mất & Chờ mua bổ sung'}
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {kit.technicianName} • #{item.no} {item.name}
              </p>
            </div>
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Hạn mua bổ sung (mặc định +14 ngày) <span className="text-rose-500">*</span>
            </label>
            <input
              type="date"
              value={replaceDeadline}
              onChange={(e) => setReplaceDeadline(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ghi chú yêu cầu mua bổ sung đúng chủng loại..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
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
              disabled={isSubmitting || !replaceDeadline}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Đang xử lý...' : 'Xác nhận mất'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* =====================================================================
 * 3. XÁC NHẬN ĐỦ / ĐÃ MUA BỔ SUNG (Admin)
 * ===================================================================== */
interface ToolKitConfirmSupplementModalProps {
  isOpen: boolean;
  kit: ToolKit | null;
  item: ToolKitItem | null;
  report?: ToolKitReport | null;
  currentAdmin: UserProfile;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export const ToolKitConfirmSupplementModal: React.FC<ToolKitConfirmSupplementModalProps> = ({
  isOpen,
  kit,
  item,
  report,
  currentAdmin,
  onClose,
  onSuccess,
  onError,
}) => {
  const [note, setNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setNote('');
    setIsSubmitting(false);
    setErrorMsg(null);
  }, [isOpen, kit?.id, item?.no, report?.id]);

  if (!isOpen || !kit || !item) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      await confirmToolKitItemRestocked({
        kit,
        itemNo: item.no,
        note: note.trim(),
        actorId: currentAdmin.uid,
        actorName: currentAdmin.displayName || currentAdmin.email || currentAdmin.uid,
        report: report || undefined,
      });
      onSuccess(`Đã xác nhận bổ sung đủ món "${item.name}".`);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Xác nhận bổ sung thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md max-h-[90vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Xác nhận đã mua bổ sung đủ
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {kit.technicianName} • #{item.no} {item.name}
              </p>
            </div>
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <p className="text-xs text-slate-600">
            Món đồ nghề sẽ chuyển về trạng thái <strong>Đủ</strong> và xóa hạn mua bổ sung.
          </p>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú xác nhận (không bắt buộc)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: Đã kiểm tra đúng chủng loại, đủ số lượng..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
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
              disabled={isSubmitting}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Đang lưu...' : 'Xác nhận đủ'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* =====================================================================
 * 4. TỪ CHỐI BÁO CÁO (Admin)
 * ===================================================================== */
interface ToolKitRejectReportModalProps {
  report: ToolKitReport | null;
  currentAdmin: UserProfile;
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export const ToolKitRejectReportModal: React.FC<ToolKitRejectReportModalProps> = ({
  report,
  currentAdmin,
  onClose,
  onSuccess,
  onError,
}) => {
  const [adminNote, setAdminNote] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!report) return;
    setAdminNote('');
    setIsSubmitting(false);
    setErrorMsg(null);
  }, [report?.id]);

  if (!report) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!adminNote.trim()) {
      setErrorMsg('Vui lòng nhập lý do từ chối.');
      return;
    }

    setIsSubmitting(true);
    try {
      await rejectToolKitReport({
        report,
        adminNote: adminNote.trim(),
        actorName: currentAdmin.displayName || currentAdmin.email || currentAdmin.uid,
      });
      onSuccess(`Đã từ chối báo cáo món "${report.itemName}".`);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Từ chối báo cáo thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md max-h-[90vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <XCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Từ chối báo cáo
              </h2>
              <p className="text-xs text-slate-500 truncate">
                {report.reporterName} • #{report.itemNo} {report.itemName}
              </p>
            </div>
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

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Lý do / Ghi chú phản hồi cho kỹ thuật viên{' '}
              <span className="text-rose-500">*</span>
            </label>
            <textarea
              rows={3}
              value={adminNote}
              onChange={(e) => setAdminNote(e.target.value)}
              placeholder={
                report.kind === 'đã mua bổ sung'
                  ? 'Ví dụ: Mua sai chủng loại / thông số kỹ thuật, vui lòng mua lại đúng loại...'
                  : 'Nhập lý do từ chối báo cáo...'
              }
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-rose-500 focus:ring-1 focus:ring-rose-500 outline-none resize-none"
              required
            />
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
              disabled={isSubmitting || !adminNote.trim()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <XCircle className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Đang gửi...' : 'Xác nhận từ chối'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

/* =====================================================================
 * 5. THU HỒI BỘ ĐỒ NGHỀ (Admin)
 * ===================================================================== */
interface ToolKitRecallModalProps {
  kit: ToolKit | null;
  currentAdmin: UserProfile;
  onClose: () => void;
  onRecalled: (returnedKit: ToolKit) => void;
  onError: (msg: string) => void;
}

interface RecallItemDraft {
  no: number;
  name: string;
  qty: number;
  status: 'Đủ' | 'Hỏng' | 'Mất';
  note: string;
}

export const ToolKitRecallModal: React.FC<ToolKitRecallModalProps> = ({
  kit,
  currentAdmin,
  onClose,
  onRecalled,
  onError,
}) => {
  const [returnedAt, setReturnedAt] = useState(getTodayHoChiMinhDate());
  const [receiverName, setReceiverName] = useState('');
  const [generalNote, setGeneralNote] = useState('');
  const [itemDrafts, setItemDrafts] = useState<RecallItemDraft[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!kit) return;
    setReturnedAt(getTodayHoChiMinhDate());
    setReceiverName(currentAdmin.displayName || currentAdmin.email || '');
    setGeneralNote('');
    setIsSubmitting(false);
    setErrorMsg(null);

    const sorted = [...(kit.items || [])].sort((a, b) => (a.no || 0) - (b.no || 0));
    setItemDrafts(
      sorted.map((it) => {
        const defaultStatus: 'Đủ' | 'Hỏng' | 'Mất' =
          it.status === 'Hỏng'
            ? 'Hỏng'
            : it.status === 'Mất' || it.status === 'Chờ mua bổ sung'
            ? 'Mất'
            : 'Đủ';
        return {
          no: it.no,
          name: it.name,
          qty: it.qty,
          status: defaultStatus,
          note: it.note || '',
        };
      })
    );
  }, [kit?.id, currentAdmin]);

  if (!kit) return null;

  const updateItemDraft = (
    no: number,
    patch: Partial<Pick<RecallItemDraft, 'status' | 'note'>>
  ) => {
    setItemDrafts((prev) =>
      prev.map((d) => (d.no === no ? { ...d, ...patch } : d))
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!returnedAt) {
      setErrorMsg('Vui lòng chọn ngày thu hồi.');
      return;
    }
    if (!receiverName.trim()) {
      setErrorMsg('Vui lòng nhập tên người nhận lại.');
      return;
    }

    setIsSubmitting(true);
    try {
      const { returnedKit } = await recallPersonalToolKit({
        kit,
        returnedAt,
        receiverName: receiverName.trim(),
        generalNote: generalNote.trim(),
        itemResults: itemDrafts.map((d) => ({
          no: d.no,
          status: d.status,
          note: d.note.trim(),
        })),
        actorId: currentAdmin.uid,
      });
      onRecalled(returnedKit);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Thu hồi bộ đồ nghề thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-3xl max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <RotateCcw className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Thu hồi bộ đồ nghề — {kit.technicianName}
              </h2>
              <p className="text-xs text-slate-500">
                Kiểm tra tình trạng từng món khi thu hồi về ({itemDrafts.length} món)
              </p>
            </div>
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
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Ngày thu hồi <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={returnedAt}
                onChange={(e) => setReturnedAt(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Người nhận lại <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                value={receiverName}
                onChange={(e) => setReceiverName(e.target.value)}
                placeholder="Nhập họ tên người nhận lại..."
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú thu hồi chung (không bắt buộc)
            </label>
            <input
              type="text"
              value={generalNote}
              onChange={(e) => setGeneralNote(e.target.value)}
              placeholder="Ví dụ: Thu hồi khi kỹ thuật viên nghỉ việc / chuyển bộ phận..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
            />
          </div>

          <div className="border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
              Kiểm đếm từng món đồ nghề
            </div>
            <div className="divide-y divide-slate-100">
              {itemDrafts.map((item) => (
                <div
                  key={item.no}
                  className="p-3 flex flex-col sm:flex-row sm:items-center gap-2.5"
                >
                  <div className="flex-1 min-w-0">
                    <div className="text-xs sm:text-sm font-semibold text-slate-900">
                      #{item.no} {item.name}{' '}
                      <span className="text-slate-500 font-normal">(SL: {item.qty})</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                    <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 shrink-0">
                      {(['Đủ', 'Hỏng', 'Mất'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() => updateItemDraft(item.no, { status: st })}
                          className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors ${
                            item.status === st
                              ? st === 'Đủ'
                                ? 'bg-emerald-600 text-white'
                                : st === 'Hỏng'
                                ? 'bg-amber-600 text-white'
                                : 'bg-rose-600 text-white'
                              : 'text-slate-600 hover:bg-white'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      value={item.note}
                      onChange={(e) =>
                        updateItemDraft(item.no, { note: e.target.value })
                      }
                      placeholder="Ghi chú món..."
                      className="w-full sm:w-44 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-900 focus:border-blue-500 outline-none"
                    />
                  </div>
                </div>
              ))}
            </div>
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
              disabled={isSubmitting || !receiverName.trim() || !returnedAt}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RotateCcw className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Đang thu hồi...' : 'Xác nhận thu hồi bộ'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
