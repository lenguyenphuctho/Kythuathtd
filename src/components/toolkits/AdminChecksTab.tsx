import React, { useEffect, useMemo, useState } from 'react';
import {
  ClipboardCheck,
  Plus,
  Trash2,
  FileText,
  CheckCircle2,
  RotateCcw,
  Calendar,
  Search,
  Loader2,
  AlertTriangle,
  Info,
  X,
  Image as ImageIcon,
  Wrench,
  RefreshCw,
  AlertCircle,
} from 'lucide-react';
import {
  CompanySettings,
  ToolKit,
  ToolKitCheck,
  ToolKitCheckStatus,
  ToolKitItem,
  ToolKitPhoto,
  UserProfile,
} from '../../types';
import {
  confirmToolKitCheck,
  deleteTrialToolKitCheckPeriod,
  getTodayHoChiMinhDate,
  getToolKitCheckOverdueDays,
  openToolKitCheckPeriod,
  requestReworkToolKitCheck,
} from '../../services/toolKitService';
import { exportToolKitCheckPdf } from '../../utils/toolKitPdfExport';
import {
  formatDate,
  formatDateTime,
  getFriendlyErrorMessage,
  normalizeVietnamese,
} from '../../utils/formatters';

interface AdminChecksTabProps {
  checks: ToolKitCheck[];
  kits: ToolKit[];
  checkPhotos: ToolKitPhoto[];
  companyProfile: CompanySettings | null;
  currentAdmin: UserProfile;
  onOpenReplaceModal: (kit: ToolKit, item: ToolKitItem) => void;
  onOpenMarkLostModal: (kit: ToolKit, item: ToolKitItem) => void;
  onPreviewPhoto: (photo: ToolKitPhoto) => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

interface PeriodSummary {
  periodId: string;
  periodLabel: string;
  isTrial: boolean;
  windowStart: string;
  windowEnd: string;
  createdAt: string;
  total: number;
  unsubmitted: number;
  rework: number;
  pendingConfirm: number;
  confirmed: number;
}

function getSuggestedPeriodDefaults(isTrial: boolean): {
  periodId: string;
  periodLabel: string;
  windowStart: string;
  windowEnd: string;
} {
  const today = getTodayHoChiMinhDate();
  const year = Number(today.slice(0, 4)) || 2026;
  const month = Number(today.slice(5, 7)) || 12;

  if (isTrial) {
    // Gợi ý chạy thử tháng 12/2026 nếu đang trong 2026, ngược lại dùng tháng hiện tại
    const targetYear = year <= 2026 ? 2026 : year;
    const targetMonth = year <= 2026 ? 12 : month;
    const mm = String(targetMonth).padStart(2, '0');
    return {
      periodId: `${targetYear}-${mm}`,
      periodLabel: `Chạy thử tháng ${targetMonth}/${targetYear}`,
      windowStart: `${targetYear}-${mm}-01`,
      windowEnd: `${targetYear}-${mm}-07`,
    };
  }

  // Chính thức theo quý: tháng 1, 4, 7, 10 (kỳ đầu tiên gợi ý 1/2027)
  if (year < 2027) {
    return {
      periodId: '2027-Q1',
      periodLabel: 'Quý 1/2027',
      windowStart: '2027-01-01',
      windowEnd: '2027-01-07',
    };
  }
  const quarter = Math.floor((month - 1) / 3) + 1;
  const startMonth = String((quarter - 1) * 3 + 1).padStart(2, '0');
  return {
    periodId: `${year}-Q${quarter}`,
    periodLabel: `Quý ${quarter}/${year}`,
    windowStart: `${year}-${startMonth}-01`,
    windowEnd: `${year}-${startMonth}-07`,
  };
}

function getCheckStatusMeta(status: ToolKitCheckStatus): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'Đã xác nhận':
      return {
        label: 'Đã xác nhận',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'Chờ xác nhận':
      return {
        label: 'Chờ xác nhận',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
      };
    case 'Cần làm lại':
      return {
        label: 'Cần làm lại',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'Chưa kiểm':
    default:
      return {
        label: 'Chưa kiểm',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
  }
}

export const AdminChecksTab: React.FC<AdminChecksTabProps> = ({
  checks,
  kits,
  checkPhotos,
  companyProfile,
  currentAdmin,
  onOpenReplaceModal,
  onOpenMarkLostModal,
  onPreviewPhoto,
  onSuccessToast,
  onErrorToast,
}) => {
  const [selectedPeriodId, setSelectedPeriodId] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | ToolKitCheckStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal Mở đợt kiểm kê
  const [isOpenPeriodModal, setIsOpenPeriodModal] = useState(false);
  const [formIsTrial, setFormIsTrial] = useState(true);
  const [formPeriodId, setFormPeriodId] = useState('');
  const [formPeriodLabel, setFormPeriodLabel] = useState('');
  const [formWindowStart, setFormWindowStart] = useState('');
  const [formWindowEnd, setFormWindowEnd] = useState('');
  const [isOpeningPeriod, setIsOpeningPeriod] = useState(false);
  const [openPeriodError, setOpenPeriodError] = useState<string | null>(null);

  // Modal Xác nhận xóa đợt chạy thử
  const [deleteConfirmPeriod, setDeleteConfirmPeriod] = useState<PeriodSummary | null>(
    null
  );
  const [isDeletingPeriod, setIsDeletingPeriod] = useState(false);

  // Modal Duyệt / Xem phiếu kiểm kê
  const [activeCheckId, setActiveCheckId] = useState<string | null>(null);
  const [adminReviewNote, setAdminReviewNote] = useState('');
  const [isReviewSubmitting, setIsReviewSubmitting] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [exportingCheckId, setExportingCheckId] = useState<string | null>(null);

  const holdingKitsCount = useMemo(
    () => kits.filter((k) => k.status === 'Đang giữ').length,
    [kits]
  );

  // Nhóm các đợt kiểm kê
  const periods = useMemo<PeriodSummary[]>(() => {
    const map = new Map<string, PeriodSummary>();
    for (const c of checks) {
      const existing = map.get(c.periodId);
      if (!existing) {
        map.set(c.periodId, {
          periodId: c.periodId,
          periodLabel: c.periodLabel || c.periodId,
          isTrial: Boolean(c.isTrial),
          windowStart: c.windowStart,
          windowEnd: c.windowEnd,
          createdAt: c.createdAt || '',
          total: 1,
          unsubmitted: c.status === 'Chưa kiểm' ? 1 : 0,
          rework: c.status === 'Cần làm lại' ? 1 : 0,
          pendingConfirm: c.status === 'Chờ xác nhận' ? 1 : 0,
          confirmed: c.status === 'Đã xác nhận' ? 1 : 0,
        });
      } else {
        existing.total += 1;
        if (c.status === 'Chưa kiểm') existing.unsubmitted += 1;
        else if (c.status === 'Cần làm lại') existing.rework += 1;
        else if (c.status === 'Chờ xác nhận') existing.pendingConfirm += 1;
        else if (c.status === 'Đã xác nhận') existing.confirmed += 1;
        if ((c.createdAt || '') > existing.createdAt) {
          existing.createdAt = c.createdAt || '';
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      const cmp = (b.createdAt || '').localeCompare(a.createdAt || '');
      if (cmp !== 0) return cmp;
      return b.periodId.localeCompare(a.periodId);
    });
  }, [checks]);

  // Tự động chọn đợt ưu tiên đợt có phiếu 'Chờ xác nhận' hoặc đợt mới nhất
  useEffect(() => {
    if (periods.length === 0) {
      if (selectedPeriodId) setSelectedPeriodId('');
      return;
    }
    if (selectedPeriodId && periods.some((p) => p.periodId === selectedPeriodId)) {
      return;
    }
    const pendingPeriod = periods.find((p) => p.pendingConfirm > 0);
    setSelectedPeriodId((pendingPeriod || periods[0]).periodId);
  }, [periods, selectedPeriodId]);

  const selectedPeriod = useMemo(
    () => periods.find((p) => p.periodId === selectedPeriodId) || null,
    [periods, selectedPeriodId]
  );

  const filteredPeriodChecks = useMemo(() => {
    if (!selectedPeriodId) return [];
    const q = normalizeVietnamese(searchTerm);
    return checks
      .filter((c) => {
        if (c.periodId !== selectedPeriodId) return false;
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        if (!q) return true;
        return normalizeVietnamese(c.technicianName).includes(q);
      })
      .sort((a, b) => {
        const order: Record<ToolKitCheckStatus, number> = {
          'Chờ xác nhận': 0,
          'Cần làm lại': 1,
          'Chưa kiểm': 2,
          'Đã xác nhận': 3,
        };
        const diff = (order[a.status] ?? 9) - (order[b.status] ?? 9);
        if (diff !== 0) return diff;
        return a.technicianName.localeCompare(b.technicianName, 'vi');
      });
  }, [checks, selectedPeriodId, statusFilter, searchTerm]);

  const activeCheck = useMemo(
    () => checks.find((c) => c.id === activeCheckId) || null,
    [checks, activeCheckId]
  );

  const activeCheckPhotos = useMemo(() => {
    if (!activeCheck) return [];
    return checkPhotos.filter(
      (p) => p.refType === 'check' && p.refId === activeCheck.id
    );
  }, [checkPhotos, activeCheck]);

  const activeOverallPhotos = useMemo(
    () => activeCheckPhotos.filter((p) => p.phase === 'overall'),
    [activeCheckPhotos]
  );

  const activeItemPhotosByNo = useMemo(() => {
    const map = new Map<number, ToolKitPhoto[]>();
    for (const p of activeCheckPhotos) {
      if (p.phase === 'item' && p.itemNo !== undefined) {
        const no = Number(p.itemNo);
        const list = map.get(no) || [];
        list.push(p);
        map.set(no, list);
      }
    }
    return map;
  }, [activeCheckPhotos]);

  const activeKit = useMemo(
    () =>
      activeCheck ? kits.find((k) => k.id === activeCheck.kitId) || null : null,
    [kits, activeCheck]
  );

  const openNewPeriodModal = () => {
    const suggested = getSuggestedPeriodDefaults(true);
    setFormIsTrial(true);
    setFormPeriodId(suggested.periodId);
    setFormPeriodLabel(suggested.periodLabel);
    setFormWindowStart(suggested.windowStart);
    setFormWindowEnd(suggested.windowEnd);
    setOpenPeriodError(null);
    setIsOpenPeriodModal(true);
  };

  const handleToggleFormType = (trial: boolean) => {
    setFormIsTrial(trial);
    const suggested = getSuggestedPeriodDefaults(trial);
    setFormPeriodId(suggested.periodId);
    setFormPeriodLabel(suggested.periodLabel);
    setFormWindowStart(suggested.windowStart);
    setFormWindowEnd(suggested.windowEnd);
    setOpenPeriodError(null);
  };

  const handleCreatePeriod = async (e: React.FormEvent) => {
    e.preventDefault();
    setOpenPeriodError(null);
    setIsOpeningPeriod(true);
    try {
      const { createdCount, skippedCount } = await openToolKitCheckPeriod({
        isTrial: formIsTrial,
        periodId: formPeriodId,
        periodLabel: formPeriodLabel,
        windowStart: formWindowStart,
        windowEnd: formWindowEnd,
        kits,
        existingChecks: checks,
        actorId: currentAdmin.uid,
        actorName:
          currentAdmin.displayName || currentAdmin.email || currentAdmin.uid,
      });
      setSelectedPeriodId(formPeriodId.trim());
      setIsOpenPeriodModal(false);
      onSuccessToast(
        `Đã mở đợt kiểm kê "${formPeriodLabel.trim()}" cho ${createdCount} kỹ thuật viên${
          skippedCount > 0 ? ` (bỏ qua ${skippedCount} bộ đã có phiếu)` : ''
        }.`
      );
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Mở đợt kiểm kê thất bại.');
      setOpenPeriodError(msg);
      onErrorToast(msg);
    } finally {
      setIsOpeningPeriod(false);
    }
  };

  const handleConfirmDeleteTrial = async () => {
    if (!deleteConfirmPeriod || !deleteConfirmPeriod.isTrial) return;
    setIsDeletingPeriod(true);
    try {
      const { deletedChecks, deletedPhotos } =
        await deleteTrialToolKitCheckPeriod({
          periodId: deleteConfirmPeriod.periodId,
          checks,
          photos: checkPhotos,
        });
      onSuccessToast(
        `Đã xóa đợt chạy thử "${deleteConfirmPeriod.periodLabel}" (${deletedChecks} phiếu, ${deletedPhotos} ảnh).`
      );
      setDeleteConfirmPeriod(null);
    } catch (err) {
      onErrorToast(
        getFriendlyErrorMessage(err, 'Xóa đợt chạy thử thất bại.')
      );
    } finally {
      setIsDeletingPeriod(false);
    }
  };

  const openCheckDetail = (check: ToolKitCheck) => {
    setActiveCheckId(check.id);
    setAdminReviewNote(check.adminNote || '');
    setReviewError(null);
  };

  const handleConfirmCheck = async () => {
    if (!activeCheck) return;
    setReviewError(null);
    setIsReviewSubmitting(true);
    try {
      await confirmToolKitCheck({
        check: activeCheck,
        adminNote: adminReviewNote,
        actorUid: currentAdmin.uid,
        actorName:
          currentAdmin.displayName || currentAdmin.email || currentAdmin.uid,
      });
      onSuccessToast(
        `Đã xác nhận phiếu kiểm kê của ${activeCheck.technicianName}.`
      );
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Xác nhận phiếu thất bại.');
      setReviewError(msg);
      onErrorToast(msg);
    } finally {
      setIsReviewSubmitting(false);
    }
  };

  const handleRequestRework = async () => {
    if (!activeCheck) return;
    setReviewError(null);
    if (!adminReviewNote.trim()) {
      setReviewError('Vui lòng nhập lý do yêu cầu làm lại trước khi gửi.');
      return;
    }
    setIsReviewSubmitting(true);
    try {
      await requestReworkToolKitCheck({
        check: activeCheck,
        adminNote: adminReviewNote,
        actorUid: currentAdmin.uid,
        actorName:
          currentAdmin.displayName || currentAdmin.email || currentAdmin.uid,
      });
      onSuccessToast(
        `Đã gửi yêu cầu làm lại kiểm kê cho ${activeCheck.technicianName}.`
      );
      setActiveCheckId(null);
    } catch (err) {
      const msg = getFriendlyErrorMessage(
        err,
        'Gửi yêu cầu làm lại thất bại.'
      );
      setReviewError(msg);
      onErrorToast(msg);
    } finally {
      setIsReviewSubmitting(false);
    }
  };

  const handleExportCheckPdf = async (
    check: ToolKitCheck,
    e?: React.MouseEvent
  ) => {
    if (e) e.stopPropagation();
    if (check.status !== 'Đã xác nhận') return;
    setExportingCheckId(check.id);
    try {
      const res = await exportToolKitCheckPdf({ check, companyProfile });
      if (res === 'downloaded') {
        onSuccessToast('Đã tải xuống biên bản kiểm kê PDF.');
      } else if (res === 'shared') {
        onSuccessToast('Đã mở chia sẻ biên bản kiểm kê PDF.');
      }
    } catch (err) {
      console.error('Export toolkit check PDF error:', err);
      onErrorToast('Xuất biên bản kiểm kê PDF thất bại.');
    } finally {
      setExportingCheckId(null);
    }
  };

  const issueResultsInActiveCheck = useMemo(() => {
    if (!activeCheck) return [];
    return (activeCheck.results || []).filter(
      (r) => r.state === 'Hỏng' || r.state === 'Mất'
    );
  }, [activeCheck]);

  return (
    <div className="space-y-5">
      {/* Header + Schedule Hint + Open Period Button */}
      <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Kiểm kê bộ đồ nghề hằng quý
            </h2>
            <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-slate-100 text-slate-700">
              {holdingKitsCount} bộ đang giữ
            </span>
          </div>
          <div className="flex items-start gap-2 text-xs text-slate-600 bg-blue-50/70 border border-blue-100 rounded-xl px-3 py-2">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>
              <strong>Gợi ý lịch:</strong> Chạy thử tháng 12/2026; Chính thức
              đầu tiên tháng 1/2027, các kỳ sau vào tháng 4, 7, 10 (mỗi kỳ từ
              ngày 1 đến ngày 7). Hệ thống không tự tạo — Admin chủ động bấm mở
              đợt.
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={openNewPeriodModal}
          disabled={holdingKitsCount === 0}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors disabled:opacity-50 shrink-0 self-start lg:self-center"
        >
          <Plus className="w-4 h-4" />
          <span>Mở đợt kiểm kê</span>
        </button>
      </div>

      {/* Period Selector & Summary */}
      {periods.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
          <ClipboardCheck className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="text-sm font-semibold text-slate-700">
            Chưa có đợt kiểm kê nào
          </p>
          <p className="text-xs text-slate-500">
            Bấm "Mở đợt kiểm kê" để tạo phiếu kiểm kê cho các kỹ thuật viên đang
            giữ bộ đồ nghề.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
          {/* Period header bar */}
          <div className="p-4 border-b border-slate-200 space-y-3 bg-slate-50/60">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <label className="text-xs font-bold text-slate-600">
                  Đợt kiểm kê:
                </label>
                <select
                  value={selectedPeriodId}
                  onChange={(e) => setSelectedPeriodId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs sm:text-sm font-semibold text-slate-900 focus:border-blue-500 outline-none"
                >
                  {periods.map((p) => (
                    <option key={p.periodId} value={p.periodId}>
                      {p.periodLabel} ({p.periodId})
                      {p.isTrial ? ' [Chạy thử]' : ''}
                      {p.pendingConfirm > 0
                        ? ` — ${p.pendingConfirm} chờ xác nhận`
                        : ''}
                    </option>
                  ))}
                </select>

                {selectedPeriod?.isTrial && (
                  <span className="px-2.5 py-1 rounded-md text-xs font-bold bg-purple-50 text-purple-700 border border-purple-200">
                    Chạy thử
                  </span>
                )}

                {selectedPeriod && (
                  <span className="text-xs text-slate-500 inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5" />
                    {formatDate(selectedPeriod.windowStart)} –{' '}
                    {formatDate(selectedPeriod.windowEnd)}
                  </span>
                )}
              </div>

              {selectedPeriod?.isTrial && (
                <button
                  type="button"
                  onClick={() => setDeleteConfirmPeriod(selectedPeriod)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-semibold transition-colors self-start lg:self-auto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Xóa đợt chạy thử</span>
                </button>
              )}
            </div>

            {/* Filters & Stats */}
            {selectedPeriod && (
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      {
                        key: 'all' as const,
                        label: `Tất cả (${selectedPeriod.total})`,
                      },
                      {
                        key: 'Chờ xác nhận' as const,
                        label: `Chờ xác nhận (${selectedPeriod.pendingConfirm})`,
                        alert: selectedPeriod.pendingConfirm > 0,
                      },
                      {
                        key: 'Cần làm lại' as const,
                        label: `Cần làm lại (${selectedPeriod.rework})`,
                      },
                      {
                        key: 'Chưa kiểm' as const,
                        label: `Chưa kiểm (${selectedPeriod.unsubmitted})`,
                      },
                      {
                        key: 'Đã xác nhận' as const,
                        label: `Đã xác nhận (${selectedPeriod.confirmed})`,
                      },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setStatusFilter(f.key)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                        statusFilter === f.key
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <span>{f.label}</span>
                      {'alert' in f && f.alert && (
                        <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />
                      )}
                    </button>
                  ))}
                </div>

                <div className="relative w-full lg:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Tìm tên kỹ thuật viên..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs sm:text-sm rounded-xl border border-slate-300 bg-white focus:border-blue-500 outline-none"
                  />
                </div>
              </div>
            )}
          </div>

          {/* Checks list */}
          {filteredPeriodChecks.length === 0 ? (
            <div className="p-8 text-center text-xs sm:text-sm text-slate-500">
              Không có phiếu kiểm kê nào khớp bộ lọc hiện tại.
            </div>
          ) : (
            <>
              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                      <th className="py-3 px-4">Kỹ thuật viên</th>
                      <th className="py-3 px-4 text-center">Trạng thái</th>
                      <th className="py-3 px-4">Thời gian nộp</th>
                      <th className="py-3 px-4">Kết quả tóm tắt</th>
                      <th className="py-3 px-4 text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredPeriodChecks.map((check) => {
                      const statusMeta = getCheckStatusMeta(check.status);
                      const overdueDays = getToolKitCheckOverdueDays(check);
                      const damagedCount = (check.results || []).filter(
                        (r) => r.state === 'Hỏng'
                      ).length;
                      const lostCount = (check.results || []).filter(
                        (r) => r.state === 'Mất'
                      ).length;
                      const isExporting = exportingCheckId === check.id;

                      return (
                        <tr
                          key={check.id}
                          onClick={() => openCheckDetail(check)}
                          className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                        >
                          <td className="py-3 px-4 font-bold text-slate-900">
                            {check.technicianName}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <div className="inline-flex flex-col items-center gap-1">
                              <span
                                className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                              {overdueDays >= 1 && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                                  Quá hạn {overdueDays} ngày
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {check.submittedAt
                              ? formatDateTime(check.submittedAt)
                              : 'Chưa nộp'}
                          </td>
                          <td className="py-3 px-4 text-xs">
                            {!check.submittedAt ? (
                              <span className="text-slate-400">—</span>
                            ) : damagedCount === 0 && lostCount === 0 ? (
                              <span className="text-emerald-700 font-semibold">
                                Đủ ({check.results?.length || 0} món)
                              </span>
                            ) : (
                              <span className="text-rose-700 font-semibold">
                                {[
                                  damagedCount > 0 ? `${damagedCount} hỏng` : '',
                                  lostCount > 0 ? `${lostCount} mất` : '',
                                ]
                                  .filter(Boolean)
                                  .join(', ')}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {check.status === 'Đã xác nhận' && (
                                <button
                                  type="button"
                                  onClick={(e) => handleExportCheckPdf(check, e)}
                                  disabled={isExporting}
                                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white text-xs font-semibold transition-colors disabled:opacity-50"
                                >
                                  {isExporting ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <FileText className="w-3.5 h-3.5" />
                                  )}
                                  <span>Biên bản PDF</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openCheckDetail(check);
                                }}
                                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                                  check.status === 'Chờ xác nhận'
                                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                                    : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                                }`}
                              >
                                {check.status === 'Chờ xác nhận'
                                  ? 'Duyệt phiếu'
                                  : 'Xem chi tiết'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Cards */}
              <div className="md:hidden divide-y divide-slate-100">
                {filteredPeriodChecks.map((check) => {
                  const statusMeta = getCheckStatusMeta(check.status);
                  const overdueDays = getToolKitCheckOverdueDays(check);
                  const damagedCount = (check.results || []).filter(
                    (r) => r.state === 'Hỏng'
                  ).length;
                  const lostCount = (check.results || []).filter(
                    (r) => r.state === 'Mất'
                  ).length;
                  const isExporting = exportingCheckId === check.id;

                  return (
                    <div
                      key={check.id}
                      onClick={() => openCheckDetail(check)}
                      className="p-4 space-y-2.5 active:bg-slate-50 cursor-pointer"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            {check.technicianName}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5">
                            {check.submittedAt
                              ? `Nộp: ${formatDateTime(check.submittedAt)}`
                              : 'Chưa nộp'}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                          {overdueDays >= 1 && (
                            <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                              Quá hạn {overdueDays} ngày
                            </span>
                          )}
                        </div>
                      </div>

                      {check.submittedAt && (
                        <div className="text-xs">
                          {damagedCount === 0 && lostCount === 0 ? (
                            <span className="text-emerald-700 font-semibold">
                              Đủ ({check.results?.length || 0} món)
                            </span>
                          ) : (
                            <span className="text-rose-700 font-semibold">
                              Phát hiện:{' '}
                              {[
                                damagedCount > 0 ? `${damagedCount} hỏng` : '',
                                lostCount > 0 ? `${lostCount} mất` : '',
                              ]
                                .filter(Boolean)
                                .join(', ')}
                            </span>
                          )}
                        </div>
                      )}

                      <div className="flex items-center justify-end gap-2 pt-1">
                        {check.status === 'Đã xác nhận' && (
                          <button
                            type="button"
                            onClick={(e) => handleExportCheckPdf(check, e)}
                            disabled={isExporting}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold"
                          >
                            {isExporting ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FileText className="w-3.5 h-3.5" />
                            )}
                            <span>Biên bản PDF</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openCheckDetail(check);
                          }}
                          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold ${
                            check.status === 'Chờ xác nhận'
                              ? 'bg-blue-600 text-white'
                              : 'bg-blue-50 text-blue-700'
                          }`}
                        >
                          {check.status === 'Chờ xác nhận'
                            ? 'Duyệt phiếu'
                            : 'Xem chi tiết'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== MODAL 1: MỞ ĐỢT KIỂM KÊ ==================== */}
      {isOpenPeriodModal && (
        <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-lg max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Mở đợt kiểm kê mới
                  </h3>
                  <p className="text-xs text-slate-500">
                    Tạo phiếu cho {holdingKitsCount} bộ đồ nghề đang giữ
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsOpenPeriodModal(false)}
                disabled={isOpeningPeriod}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreatePeriod} className="p-5 space-y-4 overflow-y-auto">
              {openPeriodError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{openPeriodError}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  Loại đợt kiểm kê
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleFormType(true)}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                      formIsTrial
                        ? 'bg-purple-50 border-purple-400 text-purple-800 ring-1 ring-purple-400'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Chạy thử (có thể xóa)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleFormType(false)}
                    className={`px-3 py-2.5 rounded-xl border text-xs font-semibold transition-all ${
                      !formIsTrial
                        ? 'bg-blue-50 border-blue-500 text-blue-800 ring-1 ring-blue-500'
                        : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    Chính thức theo quý
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Mã đợt (periodId) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formPeriodId}
                    onChange={(e) => setFormPeriodId(e.target.value)}
                    placeholder="2026-12 hoặc 2027-Q1"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:border-blue-500 outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Nhãn hiển thị <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={formPeriodLabel}
                    onChange={(e) => setFormPeriodLabel(e.target.value)}
                    placeholder="Ví dụ: Quý 1/2027"
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:border-blue-500 outline-none"
                    required
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Từ ngày <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={formWindowStart}
                    onChange={(e) => setFormWindowStart(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:border-blue-500 outline-none"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Hạn nộp (đến ngày) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={formWindowEnd}
                    onChange={(e) => setFormWindowEnd(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm text-slate-900 focus:border-blue-500 outline-none"
                    required
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                Gợi ý lịch: Chạy thử tháng 12/2026; Chính thức đầu tiên tháng
                1/2027, các kỳ sau vào tháng 4, 7, 10 (mỗi kỳ từ ngày 1 đến ngày
                7).
              </div>

              <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setIsOpenPeriodModal(false)}
                  disabled={isOpeningPeriod}
                  className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={isOpeningPeriod || holdingKitsCount === 0}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50"
                >
                  {isOpeningPeriod ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  <span>{isOpeningPeriod ? 'Đang tạo...' : 'Mở đợt kiểm kê'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL 2: XÁC NHẬN XÓA ĐỢT CHẠY THỬ ==================== */}
      {deleteConfirmPeriod && (
        <div className="fixed inset-0 z-[70] bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Xóa đợt chạy thử?
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Hành động này sẽ xóa vĩnh viễn toàn bộ{' '}
                  <strong>{deleteConfirmPeriod.total} phiếu kiểm kê</strong> và
                  các ảnh kiểm kê liên quan của đợt{' '}
                  <strong>"{deleteConfirmPeriod.periodLabel}"</strong>.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setDeleteConfirmPeriod(null)}
                disabled={isDeletingPeriod}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteTrial}
                disabled={isDeletingPeriod}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs sm:text-sm font-semibold disabled:opacity-50"
              >
                {isDeletingPeriod ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Trash2 className="w-4 h-4" />
                )}
                <span>{isDeletingPeriod ? 'Đang xóa...' : 'Xóa đợt chạy thử'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL 3: DUYỆT / XEM CHI TIẾT PHIẾU ==================== */}
      {activeCheck && (
        <div className="fixed inset-0 z-[55] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-white w-full sm:max-w-3xl max-h-[94vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold text-slate-900 truncate">
                    Phiếu kiểm kê — {activeCheck.technicianName}
                  </h3>
                  {activeCheck.isTrial && (
                    <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                      Chạy thử
                    </span>
                  )}
                  <span
                    className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                      getCheckStatusMeta(activeCheck.status).badgeClass
                    }`}
                  >
                    {activeCheck.status}
                  </span>
                </div>
                <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span>
                    Kỳ: <strong>{activeCheck.periodLabel}</strong> (
                    {formatDate(activeCheck.windowStart)} –{' '}
                    {formatDate(activeCheck.windowEnd)})
                  </span>
                  {activeCheck.submittedAt && (
                    <span>Nộp lúc: {formatDateTime(activeCheck.submittedAt)}</span>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveCheckId(null)}
                disabled={isReviewSubmitting}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {reviewError && (
                <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                  <span>{reviewError}</span>
                </div>
              )}

              {/* Gợi ý "Xử lý ngay" nếu đã xác nhận và có món Hỏng hoặc Mất */}
              {activeCheck.status === 'Đã xác nhận' &&
                issueResultsInActiveCheck.length > 0 && (
                  <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 space-y-2.5">
                    <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-amber-900">
                      <Wrench className="w-4 h-4 text-amber-700" />
                      <span>
                        Phát hiện {issueResultsInActiveCheck.length} món Hỏng / Mất —
                        Xử lý ngay trên bộ đồ nghề:
                      </span>
                    </div>
                    {!activeKit || activeKit.status !== 'Đang giữ' ? (
                      <p className="text-xs text-amber-800">
                        Bộ đồ nghề này hiện không còn ở trạng thái "Đang giữ" nên
                        không thể mở thao tác đổi mới / báo mất.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {issueResultsInActiveCheck.map((issue) => {
                          const kitItem =
                            activeKit.items?.find(
                              (it) => Number(it.no) === Number(issue.no)
                            ) ||
                            ({
                              no: issue.no,
                              name: issue.name,
                              qty: issue.qty,
                              status: issue.state,
                            } as ToolKitItem);

                          return (
                            <div
                              key={issue.no}
                              className="p-2.5 rounded-xl bg-white border border-amber-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                            >
                              <div className="text-xs">
                                <span className="font-bold text-slate-900">
                                  #{issue.no} {issue.name}
                                </span>{' '}
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    issue.state === 'Hỏng'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-rose-100 text-rose-700'
                                  }`}
                                >
                                  Kiểm kê: {issue.state}
                                </span>
                                <span className="text-slate-500 ml-2">
                                  (Trạng thái bộ hiện tại: {kitItem.status || 'Đủ'})
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {issue.state === 'Hỏng' ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenReplaceModal(activeKit, kitItem)
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                                  >
                                    <RefreshCw className="w-3.5 h-3.5" />
                                    <span>Xử lý ngay: Đổi mới</span>
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenMarkLostModal(activeKit, kitItem)
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                                  >
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                    <span>Xử lý ngay: Báo mất</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

              {/* Ảnh tổng thể */}
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="text-xs font-bold text-slate-800">
                  Ảnh tổng thể bộ đồ nghề ({activeOverallPhotos.length})
                </div>
                {activeOverallPhotos.length === 0 ? (
                  <p className="text-xs text-slate-500">Chưa có ảnh tổng thể.</p>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {activeOverallPhotos.map((ph) => (
                      <button
                        key={ph.id}
                        type="button"
                        onClick={() => onPreviewPhoto(ph)}
                        className="aspect-square rounded-xl overflow-hidden border border-slate-300 bg-white hover:ring-2 hover:ring-blue-500 transition-all"
                        title="Bấm để phóng to"
                      >
                        {ph.thumb || ph.imageData ? (
                          <img
                            src={ph.thumb || ph.imageData}
                            alt="Ảnh tổng thể kiểm kê"
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-slate-400 m-auto" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Ghi chú chung của KTV */}
              {activeCheck.submittedAt && (
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                  <span className="font-bold text-slate-700">
                    Ghi chú chung của kỹ thuật viên:{' '}
                  </span>
                  <span className="text-slate-700">
                    {activeCheck.overallNote || 'Không có'}
                  </span>
                </div>
              )}

              {/* Bảng kết quả từng món */}
              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 text-xs font-bold text-slate-700">
                  Chi tiết từng món ({activeCheck.results?.length || 0} món)
                </div>
                <div className="divide-y divide-slate-100">
                  {[...(activeCheck.results || [])]
                    .sort((a, b) => (a.no || 0) - (b.no || 0))
                    .map((r) => {
                      const itemPhotos = activeItemPhotosByNo.get(Number(r.no)) || [];
                      return (
                        <div key={r.no} className="p-3.5 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="text-xs sm:text-sm font-semibold text-slate-900">
                              #{r.no} {r.name}{' '}
                              <span className="text-slate-500 font-normal">
                                (SL: {r.qty})
                              </span>
                            </div>
                            <span
                              className={`px-2 py-0.5 rounded-md text-xs font-semibold border shrink-0 ${
                                r.state === 'Đủ'
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : r.state === 'Hỏng'
                                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                                  : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {r.state}
                            </span>
                          </div>
                          {r.note && (
                            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                              {r.note}
                            </div>
                          )}
                          {itemPhotos.length > 0 && (
                            <div className="flex flex-wrap items-center gap-2">
                              {itemPhotos.map((ph) => (
                                <button
                                  key={ph.id}
                                  type="button"
                                  onClick={() => onPreviewPhoto(ph)}
                                  className="w-14 h-14 rounded-lg overflow-hidden border border-slate-300 bg-white hover:ring-2 hover:ring-blue-500"
                                  title="Bấm để phóng to"
                                >
                                  {ph.thumb || ph.imageData ? (
                                    <img
                                      src={ph.thumb || ph.imageData}
                                      alt={`Ảnh món #${r.no}`}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <ImageIcon className="w-4 h-4 text-slate-400 m-auto" />
                                  )}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Phản hồi / Ghi chú của Admin */}
              {activeCheck.status === 'Chờ xác nhận' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">
                    Ghi chú của Admin (bắt buộc nếu Yêu cầu làm lại)
                  </label>
                  <textarea
                    rows={2}
                    value={adminReviewNote}
                    onChange={(e) => setAdminReviewNote(e.target.value)}
                    disabled={isReviewSubmitting}
                    placeholder="Nhập nhận xét hoặc lý do yêu cầu kiểm kê lại..."
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 outline-none resize-none"
                  />
                </div>
              ) : (
                activeCheck.adminNote && (
                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                    <strong>Phản hồi của Admin: </strong>
                    {activeCheck.adminNote}
                  </div>
                )
              )}
            </div>

            {/* Footer */}
            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-end gap-2 shrink-0">
              {activeCheck.status === 'Đã xác nhận' && (
                <button
                  type="button"
                  onClick={() => handleExportCheckPdf(activeCheck)}
                  disabled={exportingCheckId === activeCheck.id}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold shadow-xs disabled:opacity-50"
                >
                  {exportingCheckId === activeCheck.id ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileText className="w-4 h-4" />
                  )}
                  <span>Biên bản kiểm kê PDF</span>
                </button>
              )}

              {activeCheck.status === 'Chờ xác nhận' && (
                <>
                  <button
                    type="button"
                    onClick={handleRequestRework}
                    disabled={isReviewSubmitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs sm:text-sm font-semibold disabled:opacity-50"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Yêu cầu làm lại</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmCheck}
                    disabled={isReviewSubmitting}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-xs disabled:opacity-50"
                  >
                    {isReviewSubmitting ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4" />
                    )}
                    <span>Xác nhận</span>
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => setActiveCheckId(null)}
                disabled={isReviewSubmitting}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold"
              >
                Đóng
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
