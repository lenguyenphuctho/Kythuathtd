import React, { useState, useEffect } from 'react';
import { X, Wrench, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { ToolMachine } from '../../types';
import {
  createSharedMachine,
  DEFAULT_STORAGE_LOCATION,
  updateSharedMachine,
} from '../../services/toolMachineService';
import { getTodayHoChiMinhDate } from '../../services/toolKitService';
import { getFriendlyErrorMessage } from '../../utils/formatters';

interface MachineFormModalProps {
  isOpen: boolean;
  editingMachine: ToolMachine | null;
  editingValue: number;
  onClose: () => void;
  onSaved: (mode: 'create' | 'edit', name: string) => void;
  onError: (msg: string) => void;
}

export const MachineFormModal: React.FC<MachineFormModalProps> = ({
  isOpen,
  editingMachine,
  editingValue,
  onClose,
  onSaved,
  onError,
}) => {
  const [name, setName] = useState('');
  const [assetCode, setAssetCode] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [storageLocation, setStorageLocation] = useState(DEFAULT_STORAGE_LOCATION);
  const [valueText, setValueText] = useState('');
  const [statusNote, setStatusNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    if (editingMachine) {
      setName(editingMachine.name || '');
      setAssetCode(editingMachine.assetCode || '');
      setPurchaseDate(editingMachine.purchaseDate || '');
      setStorageLocation(editingMachine.storageLocation || DEFAULT_STORAGE_LOCATION);
      setValueText(editingValue > 0 ? String(Math.round(editingValue)) : '0');
      setStatusNote(editingMachine.statusNote || '');
    } else {
      setName('');
      setAssetCode('');
      setPurchaseDate(getTodayHoChiMinhDate());
      setStorageLocation(DEFAULT_STORAGE_LOCATION);
      setValueText('');
      setStatusNote('');
    }
  }, [isOpen, editingMachine, editingValue]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedName = name.replace(/\s+/g, ' ').trim();
    if (!trimmedName) {
      setErrorMsg('Vui lòng nhập tên máy.');
      return;
    }

    const numericValue = valueText.trim() === '' ? 0 : Number(valueText);
    if (!Number.isFinite(numericValue) || numericValue < 0) {
      setErrorMsg('Giá trị máy phải là số lớn hơn hoặc bằng 0.');
      return;
    }

    setIsSaving(true);
    try {
      if (editingMachine) {
        await updateSharedMachine({
          machineId: editingMachine.id,
          name: trimmedName,
          assetCode,
          purchaseDate,
          storageLocation,
          value: Math.round(numericValue),
          statusNote,
        });
        onSaved('edit', trimmedName);
      } else {
        await createSharedMachine({
          name: trimmedName,
          assetCode,
          purchaseDate,
          storageLocation,
          value: Math.round(numericValue),
          statusNote,
        });
        onSaved('create', trimmedName);
      }
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(
        err,
        editingMachine ? 'Cập nhật thông tin máy thất bại.' : 'Thêm máy mới thất bại.'
      );
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-lg max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                {editingMachine ? 'Sửa thông tin máy' : 'Thêm máy móc dùng chung'}
              </h2>
              <p className="text-xs text-slate-500">
                Thông tin giá trị chỉ hiển thị cho Quản trị viên
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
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
              Tên máy <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ví dụ: Máy khoan bê tông Bosch GBH 2-26"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Mã tài sản
              </label>
              <input
                type="text"
                value={assetCode}
                onChange={(e) => setAssetCode(e.target.value)}
                placeholder="Ví dụ: MM-001"
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Ngày mua
              </label>
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Nơi cất
              </label>
              <input
                type="text"
                value={storageLocation}
                onChange={(e) => setStorageLocation(e.target.value)}
                placeholder={DEFAULT_STORAGE_LOCATION}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Giá trị máy (VNĐ)
              </label>
              <input
                type="number"
                min={0}
                step={1000}
                value={valueText}
                onChange={(e) => setValueText(e.target.value)}
                placeholder="0"
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú
            </label>
            <textarea
              rows={2}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
              placeholder="Ghi chú về tình trạng hoặc phụ kiện đi kèm..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
          </div>

          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold transition-colors"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{isSaving ? 'Đang lưu...' : editingMachine ? 'Lưu thay đổi' : 'Thêm máy'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
