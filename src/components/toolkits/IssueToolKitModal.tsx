import React, { useState, useEffect, useMemo } from 'react';
import { X, Wrench, AlertCircle, Loader2, CheckCircle2 } from 'lucide-react';
import { ToolKit, ToolKitTemplate, UserProfile } from '../../types';
import {
  getTodayHoChiMinhDate,
  issuePersonalToolKit,
} from '../../services/toolKitService';
import { formatVND, getFriendlyErrorMessage } from '../../utils/formatters';

interface IssueToolKitModalProps {
  isOpen: boolean;
  onClose: () => void;
  technicians: UserProfile[];
  existingKits: ToolKit[];
  template: ToolKitTemplate | null;
  currentAdmin: UserProfile;
  onIssued: (techName: string) => void;
  onError: (msg: string) => void;
}

export const IssueToolKitModal: React.FC<IssueToolKitModalProps> = ({
  isOpen,
  onClose,
  technicians,
  existingKits,
  template,
  currentAdmin,
  onIssued,
  onError,
}) => {
  const [selectedTechUid, setSelectedTechUid] = useState('');
  const [issuedAt, setIssuedAt] = useState(getTodayHoChiMinhDate());
  const [issuedByName, setIssuedByName] = useState('');
  const [note, setNote] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const activeHolderIds = useMemo(() => {
    const set = new Set<string>();
    for (const k of existingKits) {
      if (k.status === 'Đang giữ' && k.technicianId) {
        set.add(k.technicianId);
      }
    }
    return set;
  }, [existingKits]);

  const sortedTechnicians = useMemo(() => {
    return [...technicians]
      .filter((t) => !t.disabled && t.role === 'technician')
      .sort((a, b) =>
        (a.displayName || a.email || '').localeCompare(
          b.displayName || b.email || '',
          'vi'
        )
      );
  }, [technicians]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setIssuedAt(getTodayHoChiMinhDate());
    setIssuedByName(currentAdmin.displayName || currentAdmin.email || '');
    setNote('');
    const firstAvailable = sortedTechnicians.find((t) => !activeHolderIds.has(t.uid));
    setSelectedTechUid(firstAvailable ? firstAvailable.uid : '');
  }, [isOpen, currentAdmin, sortedTechnicians, activeHolderIds]);

  const templateStats = useMemo(() => {
    if (!template?.items) return { count: 0, totalQty: 0, totalValue: 0 };
    return template.items.reduce(
      (acc, item) => ({
        count: acc.count + 1,
        totalQty: acc.totalQty + (item.qty || 0),
        totalValue: acc.totalValue + (item.qty || 0) * (item.unitPrice || 0),
      }),
      { count: 0, totalQty: 0, totalValue: 0 }
    );
  }, [template]);

  if (!isOpen) return null;

  const selectedTech = sortedTechnicians.find((t) => t.uid === selectedTechUid) || null;
  const selectedAlreadyHolds = selectedTech ? activeHolderIds.has(selectedTech.uid) : false;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!template || !template.items || template.items.length === 0) {
      setErrorMsg('Chưa có mẫu bộ đồ nghề chuẩn. Vui lòng tạo mẫu trước khi cấp.');
      return;
    }
    if (!selectedTech) {
      setErrorMsg('Vui lòng chọn kỹ thuật viên nhận bộ đồ nghề.');
      return;
    }
    if (selectedAlreadyHolds) {
      setErrorMsg(
        `Kỹ thuật viên "${selectedTech.displayName || selectedTech.email}" hiện đang giữ 1 bộ đồ nghề. Mỗi kỹ thuật viên chỉ được giữ tối đa 1 bộ đang hoạt động.`
      );
      return;
    }
    if (!issuedAt.trim()) {
      setErrorMsg('Vui lòng chọn ngày nhận bộ đồ nghề.');
      return;
    }
    if (!issuedByName.trim()) {
      setErrorMsg('Vui lòng nhập tên người bàn giao.');
      return;
    }

    setIsSubmitting(true);
    try {
      await issuePersonalToolKit({
        technician: selectedTech,
        issuedAt: issuedAt.trim(),
        issuedByName: issuedByName.trim(),
        note: note.trim(),
        template,
        actorId: currentAdmin.uid,
        actorName: currentAdmin.displayName || currentAdmin.email || issuedByName.trim(),
        existingKits,
      });
      onIssued(selectedTech.displayName || selectedTech.email || 'Kỹ thuật viên');
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Cấp bộ đồ nghề thất bại.');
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
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Wrench className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-slate-900 truncate">
                Cấp bộ đồ nghề cá nhân
              </h2>
              <p className="text-xs text-slate-500">
                Cấp theo mẫu chuẩn v{template?.version || 1}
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
          {/* Template summary */}
          {template && (
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-semibold text-slate-800">
                  Mẫu bộ đồ nghề chuẩn (v{template.version})
                </div>
                <div className="text-slate-500 mt-0.5">
                  {templateStats.count} món • Tổng SL: {templateStats.totalQty}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[11px] text-slate-500">Giá trị bộ</div>
                <div className="font-bold text-blue-700 text-sm">
                  {formatVND(templateStats.totalValue)}
                </div>
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Technician Select */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Kỹ thuật viên nhận <span className="text-rose-500">*</span>
            </label>
            <select
              value={selectedTechUid}
              onChange={(e) => {
                setSelectedTechUid(e.target.value);
                setErrorMsg(null);
              }}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              required
            >
              <option value="">-- Chọn kỹ thuật viên --</option>
              {sortedTechnicians.map((tech) => {
                const holds = activeHolderIds.has(tech.uid);
                return (
                  <option key={tech.uid} value={tech.uid} disabled={holds}>
                    {tech.displayName || tech.email}
                    {holds ? ' (Đang giữ 1 bộ)' : ''}
                  </option>
                );
              })}
            </select>
            {sortedTechnicians.length === 0 ? (
              <p className="text-xs text-amber-700 mt-1">
                Chưa có tài khoản nào mang vai trò Kỹ thuật viên.
              </p>
            ) : (
              sortedTechnicians.every((t) => activeHolderIds.has(t.uid)) && (
                <p className="text-xs text-amber-700 mt-1">
                  Tất cả kỹ thuật viên hiện đều đang giữ 1 bộ đồ nghề.
                </p>
              )
            )}
          </div>

          {/* Issue date */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ngày nhận bàn giao <span className="text-rose-500">*</span>
            </label>
            <input
              type="date"
              value={issuedAt}
              onChange={(e) => setIssuedAt(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              required
            />
            <p className="text-[11px] text-slate-500 mt-1">
              Mặc định hôm nay, có thể chọn ngày quá khứ cho các bộ đã bàn giao trước đó.
            </p>
          </div>

          {/* Issuer name */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Người bàn giao <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={issuedByName}
              onChange={(e) => setIssuedByName(e.target.value)}
              placeholder="Nhập họ tên người bàn giao..."
              className="w-full px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          {/* Note */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Ghi chú (không bắt buộc)
            </label>
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Ví dụ: Bàn giao mới khi nhận việc, đã kiểm đủ phụ kiện..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
            />
          </div>

          {/* Footer actions */}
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
              disabled={isSubmitting || !selectedTech || selectedAlreadyHolds}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs transition-colors disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CheckCircle2 className="w-4 h-4" />
              )}
              <span>{isSubmitting ? 'Đang cấp...' : 'Xác nhận cấp bộ'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
