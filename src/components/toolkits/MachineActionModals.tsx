import React, { useState, useEffect } from 'react';
import {
  X,
  AlertCircle,
  Loader2,
  CheckCircle2,
  CalendarClock,
  RotateCcw,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { ToolMachine } from '../../types';
import {
  changeMachineStatusManual,
  deleteSharedMachine,
  extendMachineLoanDueDate,
  recallSharedMachine,
} from '../../services/toolMachineService';
import { formatDate, getFriendlyErrorMessage } from '../../utils/formatters';

interface ChangeStatusModalProps {
  machine: ToolMachine | null;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}

const MANUAL_STATUS_OPTIONS: Array<'Còn dùng' | 'Đang sửa' | 'Hỏng' | 'Mất'> = [
  'Còn dùng',
  'Đang sửa',
  'Hỏng',
  'Mất',
];

export const ChangeMachineStatusModal: React.FC<ChangeStatusModalProps> = ({
  machine,
  onClose,
  onDone,
  onError,
}) => {
  const [nextStatus, setNextStatus] = useState<'Còn dùng' | 'Đang sửa' | 'Hỏng' | 'Mất'>('Còn dùng');
  const [statusNote, setStatusNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!machine) return;
    setErrorMsg(null);
    const current = machine.status;
    if (current === 'Đang sửa' || current === 'Hỏng' || current === 'Mất' || current === 'Còn dùng') {
      setNextStatus(current);
    } else {
      setNextStatus('Còn dùng');
    }
    setStatusNote(machine.statusNote || '');
  }, [machine]);

  if (!machine) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      await changeMachineStatusManual({
        machine,
        nextStatus,
        statusNote,
      });
      onDone(`Đã cập nhật tình trạng "${machine.name}" sang "${nextStatus}".`);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Đổi tình trạng máy thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md sm:rounded-2xl rounded-t-3xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw className="w-5 h-5 text-blue-600 shrink-0" />
            <h2 className="text-base font-bold text-slate-900 truncate">
              Đổi tình trạng máy
            </h2>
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
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <div className="font-bold text-slate-900">{machine.name}</div>
            {machine.assetCode && (
              <div className="text-slate-500 mt-0.5">Mã tài sản: {machine.assetCode}</div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Tình trạng mới <span className="text-rose-500">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              {MANUAL_STATUS_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setNextStatus(opt)}
                  className={`py-2 px-3 rounded-xl border text-xs font-semibold transition-all ${
                    nextStatus === opt
                      ? 'border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú tình trạng
            </label>
            <textarea
              rows={3}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder="Ghi rõ lý do đổi tình trạng hoặc tình trạng hiện tại..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>Xác nhận đổi</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface ExtendDueDateModalProps {
  machine: ToolMachine | null;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}

export const ExtendDueDateModal: React.FC<ExtendDueDateModalProps> = ({
  machine,
  onClose,
  onDone,
  onError,
}) => {
  const [newDate, setNewDate] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!machine) return;
    setErrorMsg(null);
    setNewDate(machine.expectedReturnDate || '');
  }, [machine]);

  if (!machine) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!newDate.trim()) {
      setErrorMsg('Vui lòng chọn ngày dự kiến trả mới.');
      return;
    }

    setIsSubmitting(true);
    try {
      await extendMachineLoanDueDate({
        machine,
        newExpectedReturnDate: newDate.trim(),
      });
      onDone(
        `Đã gia hạn ngày dự kiến trả máy "${machine.name}" đến ${formatDate(newDate.trim())}.`
      );
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Gia hạn ngày trả thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md sm:rounded-2xl rounded-t-3xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <CalendarClock className="w-5 h-5 text-blue-600 shrink-0" />
            <h2 className="text-base font-bold text-slate-900 truncate">
              Gia hạn ngày dự kiến trả
            </h2>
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
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
            <div className="font-bold text-slate-900">{machine.name}</div>
            <div className="text-slate-600">
              Người giữ: <strong>{machine.currentHolderName || '-'}</strong> •{' '}
              {machine.currentSiteName || '-'}
            </div>
            <div className="text-slate-500">
              Hạn hiện tại: <strong>{formatDate(machine.expectedReturnDate)}</strong>
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ngày dự kiến trả mới <span className="text-rose-500">*</span>
            </label>
            <input
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>Lưu gia hạn</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

interface RecallMachineModalProps {
  machine: ToolMachine | null;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}

export const RecallMachineModal: React.FC<RecallMachineModalProps> = ({
  machine,
  onClose,
  onDone,
  onError,
}) => {
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!machine) return;
    setErrorMsg(null);
    setNote('');
  }, [machine]);

  if (!machine) return null;

  const handleConfirm = async () => {
    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      await recallSharedMachine({ machine, note });
      onDone(`Đã thu hồi máy "${machine.name}" về trạng thái "Còn dùng".`);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Thu hồi máy thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md sm:rounded-2xl rounded-t-3xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <RotateCcw className="w-5 h-5 text-amber-600 shrink-0" />
            <h2 className="text-base font-bold text-slate-900 truncate">
              Thu hồi máy về kho
            </h2>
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

        <div className="p-5 space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
            <div className="font-bold">{machine.name}</div>
            <div>
              Đang được giữ bởi: <strong>{machine.currentHolderName || '-'}</strong> (
              {machine.currentSiteName || '-'})
            </div>
            <div>
              Thao tác này sẽ xóa người giữ, đóng lượt mượn hiện tại và đưa máy về trạng thái{' '}
              <strong>"Còn dùng"</strong>.
            </div>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú thu hồi (không bắt buộc)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: Đã nhận lại trực tiếp tại phòng kỹ thuật..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={isSubmitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs sm:text-sm font-semibold disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <RotateCcw className="w-4 h-4" />
              )}
              <span>Xác nhận thu hồi về</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface DeleteMachineModalProps {
  machine: ToolMachine | null;
  onClose: () => void;
  onDone: (msg: string) => void;
  onError: (msg: string) => void;
}

export const DeleteMachineModal: React.FC<DeleteMachineModalProps> = ({
  machine,
  onClose,
  onDone,
  onError,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
  }, [machine]);

  if (!machine) return null;

  const handleDelete = async () => {
    setErrorMsg(null);
    setIsDeleting(true);
    try {
      await deleteSharedMachine(machine);
      onDone(`Đã xóa máy "${machine.name}".`);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Xóa máy thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md sm:rounded-2xl rounded-t-3xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Trash2 className="w-5 h-5 text-rose-600 shrink-0" />
            <h2 className="text-base font-bold text-slate-900 truncate">
              Xác nhận xóa máy
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <p className="text-sm text-slate-700">
            Bạn có chắc chắn muốn xóa máy <strong>{machine.name}</strong>
            {machine.assetCode ? ` (${machine.assetCode})` : ''}? Thao tác này không thể hoàn tác.
          </p>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isDeleting}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleDelete}
              disabled={isDeleting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold disabled:opacity-50"
            >
              {isDeleting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Trash2 className="w-4 h-4" />
              )}
              <span>Xóa máy</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
