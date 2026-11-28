import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  ChevronRight,
  Clock,
  Filter,
  History,
  MapPin,
  ShieldCheck,
  User,
} from 'lucide-react';
import {
  LocationItem,
  MaintenancePlan,
  MaintenancePlanType,
  UserProfile,
  WorkOrder,
  isWorkOrderCompleted,
} from '../../types';
import {
  PeriodicSiteCycleCell,
  buildPeriodicCurrentCycleRows,
  getPeriodicOrderCycleYmd,
  getPeriodicOrderDisplayStatus,
  getPeriodicOrderPerformer,
  getPeriodicOrderType,
  isPeriodicMaintenanceOrder,
} from '../../utils/checklistUtils';
import { formatDate, formatDateTime } from '../../utils/formatters';
import { getTodayHoChiMinh } from '../../utils/maintenanceUtils';

interface PeriodicStatusAndHistorySectionProps {
  plans: MaintenancePlan[];
  workOrders: WorkOrder[];
  locations: LocationItem[];
  technicians?: UserProfile[];
  onSelectWorkOrder?: (wo: WorkOrder) => void;
  compact?: boolean;
}

type HistoryStatusFilter = 'all' | 'in_progress' | 'pending' | 'approved' | 'overdue';

function formatMonthLabel(ym: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(ym);
  if (!m) return ym;
  return `Tháng ${m[2]}/${m[1]}`;
}

export const PeriodicStatusAndHistorySection: React.FC<PeriodicStatusAndHistorySectionProps> = ({
  plans,
  workOrders,
  locations,
  technicians = [],
  onSelectWorkOrder,
  compact = false,
}) => {
  const todayHcm = getTodayHoChiMinh();
  const currentMonthYm = todayHcm.slice(0, 7);

  const locationMap = useMemo(() => {
    const map = new Map<string, LocationItem>();
    locations.forEach((loc) => map.set(loc.id, loc));
    return map;
  }, [locations]);

  // ============================================================================
  // KHỐI 1: KỲ NÀY
  // ============================================================================
  const currentCycleRows = useMemo(
    () =>
      buildPeriodicCurrentCycleRows({
        plans,
        workOrders,
        locations,
        technicians,
        todayHcm,
      }),
    [plans, workOrders, locations, technicians, todayHcm]
  );

  // ============================================================================
  // KHỐI 2: LỊCH SỬ
  // ============================================================================
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | MaintenancePlanType>('all');
  const [historySiteFilter, setHistorySiteFilter] = useState<string>('all');
  const [historyMonthFilter, setHistoryMonthFilter] = useState<string>(currentMonthYm);
  const [historyStatusFilter, setHistoryStatusFilter] = useState<HistoryStatusFilter>('all');
  const [visibleCount, setVisibleCount] = useState<number>(20);

  // Reset pagination to 20 when filters change
  useEffect(() => {
    setVisibleCount(20);
  }, [historyTypeFilter, historySiteFilter, historyMonthFilter, historyStatusFilter]);

  const allPeriodicOrders = useMemo(() => {
    const list = workOrders.filter(isPeriodicMaintenanceOrder);
    return [...list].sort((a, b) => {
      const cycleA = getPeriodicOrderCycleYmd(a);
      const cycleB = getPeriodicOrderCycleYmd(b);
      if (cycleA !== cycleB) return cycleB.localeCompare(cycleA);
      const msA = new Date(a.createdAt || a.dueDate || 0).getTime() || 0;
      const msB = new Date(b.createdAt || b.dueDate || 0).getTime() || 0;
      return msB - msA;
    });
  }, [workOrders]);

  const historySiteOptions = useMemo(() => {
    const ids = new Set<string>();
    plans.forEach((p) => {
      if (p.locationId) ids.add(p.locationId);
    });
    allPeriodicOrders.forEach((wo) => {
      if (wo.locationId) ids.add(wo.locationId);
    });
    return Array.from(ids)
      .map((id) => ({
        id,
        name: locationMap.get(id)?.name || `Cơ sở (${id})`,
      }))
      .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }));
  }, [plans, allPeriodicOrders, locationMap]);

  const historyMonthOptions = useMemo(() => {
    const ymSet = new Set<string>([currentMonthYm]);
    allPeriodicOrders.forEach((wo) => {
      const cycleYmd = getPeriodicOrderCycleYmd(wo);
      if (cycleYmd && cycleYmd.length >= 7) {
        ymSet.add(cycleYmd.slice(0, 7));
      }
    });
    return Array.from(ymSet).sort((a, b) => b.localeCompare(a));
  }, [allPeriodicOrders, currentMonthYm]);

  const enrichedHistory = useMemo(() => {
    return allPeriodicOrders.map((wo) => {
      const planType = getPeriodicOrderType(wo);
      const cycleYmd = getPeriodicOrderCycleYmd(wo);
      const meta = getPeriodicOrderDisplayStatus(wo, todayHcm);
      const performerName = getPeriodicOrderPerformer(wo, technicians);
      const locationName = locationMap.get(wo.locationId)?.name || 'Vị trí chung';
      const submittedAt = wo.submittedAt || wo.checklistSummary?.submittedAt || '';
      const approvedAt =
        wo.approvedAt || (isWorkOrderCompleted(wo) ? wo.completedAt || wo.closedAt || '' : '');
      return {
        wo,
        planType,
        cycleYmd,
        cycleYm: cycleYmd.slice(0, 7),
        meta,
        performerName,
        locationName,
        submittedAt,
        approvedAt,
      };
    });
  }, [allPeriodicOrders, todayHcm, technicians, locationMap]);

  const filteredHistory = useMemo(() => {
    return enrichedHistory.filter((item) => {
      if (historyTypeFilter !== 'all' && item.planType !== historyTypeFilter) {
        return false;
      }
      if (historySiteFilter !== 'all' && item.wo.locationId !== historySiteFilter) {
        return false;
      }
      if (historyMonthFilter !== 'all' && item.cycleYm !== historyMonthFilter) {
        return false;
      }
      if (historyStatusFilter !== 'all') {
        const s = item.meta.status;
        if (historyStatusFilter === 'approved' && s !== 'Đã nghiệm thu') return false;
        if (historyStatusFilter === 'pending' && s !== 'Chờ nghiệm thu') return false;
        if (historyStatusFilter === 'overdue' && s !== 'Quá hạn') return false;
        if (
          historyStatusFilter === 'in_progress' &&
          s !== 'Đang làm' &&
          s !== 'Chưa làm' &&
          s !== 'Cần làm lại'
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    enrichedHistory,
    historyTypeFilter,
    historySiteFilter,
    historyMonthFilter,
    historyStatusFilter,
  ]);

  const historySummary = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let overdue = 0;
    filteredHistory.forEach((item) => {
      if (item.meta.status === 'Đã nghiệm thu') approved += 1;
      else if (item.meta.status === 'Chờ nghiệm thu') pending += 1;
      else if (item.meta.status === 'Quá hạn') overdue += 1;
    });
    return {
      total: filteredHistory.length,
      approved,
      pending,
      overdue,
    };
  }, [filteredHistory]);

  const visibleHistory = useMemo(
    () => filteredHistory.slice(0, visibleCount),
    [filteredHistory, visibleCount]
  );

  const renderCycleCellContent = (cell: PeriodicSiteCycleCell) => {
    if (!cell.hasPlan && !cell.workOrder) {
      return (
        <div className="text-xs text-slate-400 italic py-1">
          Chưa có kế hoạch
        </div>
      );
    }

    const canClick = Boolean(cell.workOrder && onSelectWorkOrder);
    const dueDisplay = cell.dueDateYmd ? formatDate(cell.dueDateYmd) : '-';

    return (
      <div
        onClick={() => {
          if (cell.workOrder && onSelectWorkOrder) {
            onSelectWorkOrder(cell.workOrder);
          }
        }}
        role={canClick ? 'button' : undefined}
        tabIndex={canClick ? 0 : undefined}
        onKeyDown={(e) => {
          if (canClick && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onSelectWorkOrder!(cell.workOrder!);
          }
        }}
        className={`rounded-xl border p-2.5 transition-colors space-y-1.5 ${
          canClick
            ? 'bg-white border-slate-200 hover:border-blue-300 hover:bg-blue-50/30 cursor-pointer active:scale-[0.99]'
            : 'bg-slate-50/70 border-slate-200/80'
        }`}
      >
        {/* Status badge + KC + code */}
        <div className="flex items-center justify-between gap-1.5 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border tabular-nums ${cell.badgeClass}`}
            >
              {cell.statusLabel}
            </span>
            {cell.isReworkOverdueHint && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                Làm lại
              </span>
            )}
            {cell.planType === 'safety' && cell.hasKC && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-black bg-rose-600 text-white">
                KC
              </span>
            )}
          </div>

          {cell.workOrder && (
            <span className="font-mono text-[11px] font-semibold text-slate-500 flex items-center gap-0.5">
              <span>{cell.workOrder.code}</span>
              {canClick && <ChevronRight className="w-3.5 h-3.5 text-slate-400" />}
            </span>
          )}
        </div>

        {/* Due date & performer */}
        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 flex-wrap">
          <span className="inline-flex items-center gap-1 tabular-nums">
            <Clock className="w-3 h-3 text-slate-400 shrink-0" />
            <span>
              {cell.workOrder ? 'Hạn:' : 'Hạn dự kiến:'}{' '}
              <strong className="text-slate-800">{dueDisplay}</strong>
            </span>
          </span>
          <span className="inline-flex items-center gap-1 truncate max-w-[170px]">
            <User className="w-3 h-3 text-slate-400 shrink-0" />
            <span className="truncate">{cell.performerName || 'Chưa gán'}</span>
          </span>
        </div>

        {/* Fail count line */}
        {cell.failCount > 0 && (
          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-rose-700">
            <span className="w-2 h-2 rounded-full bg-rose-600 shrink-0" />
            <span className="tabular-nums">{cell.failCount} không đạt</span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6 pt-2">
      {/* ==================================================================== */}
      {/* KHỐI 1: KỲ NÀY                                                      */}
      {/* ==================================================================== */}
      <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <CalendarCheck className="w-4 h-4 text-blue-600 shrink-0" />
              <span>Kỳ này</span>
              <span className="text-xs font-bold text-slate-500 tabular-nums">
                ({currentCycleRows.length} cơ sở)
              </span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tổng hợp phiếu kỳ gần nhất (ngày kế hoạch đến hôm nay + 3 ngày) theo từng cơ sở. Chạm vào ô để mở phiếu.
            </p>
          </div>
        </div>

        {currentCycleRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            Chưa có cơ sở nào được gắn kế hoạch Bảo dưỡng hoặc An toàn.
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            {!compact && (
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-4 w-[24%]">Cơ sở</th>
                      <th className="py-2.5 px-4 w-[38%]">
                        <span className="inline-flex items-center gap-1.5 text-indigo-700">
                          <CalendarCheck className="w-3.5 h-3.5" />
                          Bảo dưỡng
                        </span>
                      </th>
                      <th className="py-2.5 px-4 w-[38%]">
                        <span className="inline-flex items-center gap-1.5 text-emerald-700">
                          <ShieldCheck className="w-3.5 h-3.5" />
                          An toàn
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {currentCycleRows.map((row) => (
                      <tr key={row.locationId} className="hover:bg-slate-50/40 align-top">
                        <td className="py-3 px-4 font-bold text-slate-900">
                          <div className="flex items-start gap-1.5 pt-1">
                            <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            <span>{row.locationName}</span>
                          </div>
                        </td>
                        <td className="py-2.5 px-3">{renderCycleCellContent(row.maintenance)}</td>
                        <td className="py-2.5 px-3">{renderCycleCellContent(row.safety)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Mobile / Compact Site Cards */}
            <div className={`${compact ? 'block' : 'md:hidden'} divide-y divide-slate-200`}>
              {currentCycleRows.map((row) => (
                <div key={`m-${row.locationId}`} className="p-3.5 space-y-2.5">
                  <div className="flex items-center gap-1.5 font-bold text-sm text-slate-900">
                    <MapPin className="w-4 h-4 text-slate-400 shrink-0" />
                    <span>{row.locationName}</span>
                  </div>

                  <div className="space-y-2">
                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-indigo-700 mb-1 flex items-center gap-1">
                        <CalendarCheck className="w-3 h-3" />
                        <span>Bảo dưỡng</span>
                      </div>
                      {renderCycleCellContent(row.maintenance)}
                    </div>

                    <div>
                      <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 mb-1 flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        <span>An toàn</span>
                      </div>
                      {renderCycleCellContent(row.safety)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </section>

      {/* ==================================================================== */}
      {/* KHỐI 2: LỊCH SỬ                                                      */}
      {/* ==================================================================== */}
      <section className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3.5 sm:px-5 border-b border-slate-200 space-y-3">
          <div>
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <History className="w-4 h-4 text-slate-700 shrink-0" />
              <span>Lịch sử</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Danh sách toàn bộ phiếu Bảo dưỡng &amp; An toàn định kỳ, mới nhất lên trước.
            </p>
          </div>

          {/* Filter Bar */}
          <div className={`grid gap-2 text-xs ${compact ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4'}`}>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Loại
              </label>
              <select
                value={historyTypeFilter}
                onChange={(e) =>
                  setHistoryTypeFilter(e.target.value as 'all' | MaintenancePlanType)
                }
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Tất cả</option>
                <option value="maintenance">Bảo dưỡng</option>
                <option value="safety">An toàn</option>
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Cơ sở
              </label>
              <select
                value={historySiteFilter}
                onChange={(e) => setHistorySiteFilter(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Tất cả cơ sở</option>
                {historySiteOptions.map((site) => (
                  <option key={site.id} value={site.id}>
                    {site.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Tháng
              </label>
              <select
                value={historyMonthFilter}
                onChange={(e) => setHistoryMonthFilter(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Tất cả các tháng</option>
                {historyMonthOptions.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatMonthLabel(ym)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Trạng thái
              </label>
              <select
                value={historyStatusFilter}
                onChange={(e) =>
                  setHistoryStatusFilter(e.target.value as HistoryStatusFilter)
                }
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-medium focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Tất cả</option>
                <option value="in_progress">Đang làm</option>
                <option value="pending">Chờ nghiệm thu</option>
                <option value="approved">Đã nghiệm thu</option>
                <option value="overdue">Quá hạn</option>
              </select>
            </div>
          </div>

          {/* Summary line computed from filtered list */}
          <div className="flex items-center gap-3 sm:gap-5 flex-wrap pt-2 border-t border-slate-100 text-xs tabular-nums">
            <div className="flex items-center gap-1.5 text-slate-600">
              <span>Tổng số phiếu:</span>
              <strong className="text-slate-900 font-bold">{historySummary.total}</strong>
            </div>
            <div className="flex items-center gap-1.5 text-emerald-700">
              <span>Đã nghiệm thu:</span>
              <strong className="font-bold">{historySummary.approved}</strong>
            </div>
            <div className="flex items-center gap-1.5 text-orange-700">
              <span>Chờ nghiệm thu:</span>
              <strong className="font-bold">{historySummary.pending}</strong>
            </div>
            <div className="flex items-center gap-1.5 text-rose-700">
              <span>Quá hạn:</span>
              <strong className="font-bold">{historySummary.overdue}</strong>
            </div>
          </div>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <Filter className="w-7 h-7 text-slate-300 mx-auto" />
            <p className="text-xs text-slate-500">
              Không có phiếu định kỳ nào khớp bộ lọc hiện tại.
            </p>
            {(historyTypeFilter !== 'all' ||
              historySiteFilter !== 'all' ||
              historyMonthFilter !== 'all' ||
              historyStatusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setHistoryTypeFilter('all');
                  setHistorySiteFilter('all');
                  setHistoryMonthFilter('all');
                  setHistoryStatusFilter('all');
                }}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Xem tất cả các tháng
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            {!compact && (
              <div className="hidden lg:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-2.5 px-3.5">Mã phiếu</th>
                      <th className="py-2.5 px-3">Loại</th>
                      <th className="py-2.5 px-3">Cơ sở</th>
                      <th className="py-2.5 px-3">Kỳ</th>
                      <th className="py-2.5 px-3">Người thực hiện</th>
                      <th className="py-2.5 px-3 text-right">Tiến độ</th>
                      <th className="py-2.5 px-3 text-right">Không đạt</th>
                      <th className="py-2.5 px-3 text-center">KC</th>
                      <th className="py-2.5 px-3">Ngày gửi nghiệm thu</th>
                      <th className="py-2.5 px-3">Ngày nghiệm thu</th>
                      <th className="py-2.5 px-3.5">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {visibleHistory.map((item) => {
                      const isSafety = item.planType === 'safety';
                      const canOpen = Boolean(onSelectWorkOrder);
                      return (
                        <tr
                          key={item.wo.id}
                          onClick={() => onSelectWorkOrder?.(item.wo)}
                          className={
                            canOpen
                              ? 'hover:bg-blue-50/40 cursor-pointer transition-colors'
                              : undefined
                          }
                        >
                          <td className="py-2.5 px-3.5 font-mono font-bold text-blue-700 whitespace-nowrap">
                            {item.wo.code}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                                isSafety
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              }`}
                            >
                              {isSafety ? 'An toàn' : 'Bảo dưỡng'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-800 font-medium max-w-[180px] truncate">
                            {item.locationName}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-slate-700">
                            {item.cycleYmd ? formatDate(item.cycleYmd) : '-'}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 max-w-[150px] truncate">
                            {item.performerName}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                            {item.meta.progressText || '-'}
                          </td>
                          <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap">
                            {item.meta.failCount > 0 ? (
                              <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                                <span className="w-2 h-2 rounded-full bg-rose-600" />
                                {item.meta.failCount}
                              </span>
                            ) : (
                              <span className="text-slate-400">0</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                            {isSafety && item.meta.hasKC ? (
                              <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                                KC
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-slate-600">
                            {item.submittedAt ? formatDateTime(item.submittedAt) : 'Chưa gửi'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap tabular-nums text-slate-600">
                            {item.approvedAt ? formatDateTime(item.approvedAt) : '—'}
                          </td>
                          <td className="py-2.5 px-3.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold border ${item.meta.badgeClass}`}
                            >
                              {item.meta.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Mobile / Compact Card List */}
            <div className={`${compact ? 'block' : 'lg:hidden'} divide-y divide-slate-200`}>
              {visibleHistory.map((item) => {
                const isSafety = item.planType === 'safety';
                const canOpen = Boolean(onSelectWorkOrder);
                return (
                  <div
                    key={`hm-${item.wo.id}`}
                    onClick={() => onSelectWorkOrder?.(item.wo)}
                    className={`p-3.5 space-y-2 ${
                      canOpen ? 'hover:bg-slate-50 active:bg-slate-100 cursor-pointer' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-xs font-bold text-blue-700">
                          {item.wo.code}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${
                            isSafety
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                          }`}
                        >
                          {isSafety ? 'An toàn' : 'Bảo dưỡng'}
                        </span>
                        {isSafety && item.meta.hasKC && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-black">
                            KC
                          </span>
                        )}
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[11px] font-bold border shrink-0 ${item.meta.badgeClass}`}
                      >
                        {item.meta.status}
                      </span>
                    </div>

                    <div className="text-xs font-bold text-slate-900">{item.locationName}</div>

                    <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                      <div>
                        Kỳ: <strong className="text-slate-800">{item.cycleYmd ? formatDate(item.cycleYmd) : '-'}</strong>
                      </div>
                      <div>
                        Thực hiện: <strong className="text-slate-800">{item.performerName}</strong>
                      </div>
                      <div>
                        Tiến độ: <strong className="font-mono text-slate-800">{item.meta.progressText || '-'}</strong>
                      </div>
                      <div>
                        Không đạt:{' '}
                        {item.meta.failCount > 0 ? (
                          <span className="inline-flex items-center gap-1 font-bold text-rose-700">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
                            {item.meta.failCount} mục
                          </span>
                        ) : (
                          <strong className="text-slate-700">0</strong>
                        )}
                      </div>
                      <div className="col-span-2">
                        Gửi nghiệm thu:{' '}
                        <strong className="text-slate-800">
                          {item.submittedAt ? formatDateTime(item.submittedAt) : 'Chưa gửi'}
                        </strong>
                        {item.approvedAt && (
                          <>
                            {' • '}Nghiệm thu:{' '}
                            <strong className="text-emerald-700">
                              {formatDateTime(item.approvedAt)}
                            </strong>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Pagination: Xem thêm */}
            {filteredHistory.length > visibleCount && (
              <div className="p-3.5 border-t border-slate-200 flex justify-center bg-slate-50/50">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + 20)}
                  className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition-colors cursor-pointer tabular-nums"
                >
                  Xem thêm (còn {filteredHistory.length - visibleCount} phiếu)
                </button>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  );
};
