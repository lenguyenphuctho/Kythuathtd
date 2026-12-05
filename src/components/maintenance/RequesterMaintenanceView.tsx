import React, { useMemo, useState } from 'react';
import {
  CalendarCheck,
  ShieldCheck,
  Wrench,
  Clock,
  CheckCircle2,
  AlertTriangle,
  History,
  Calendar,
  MapPin,
  User,
  Filter,
} from 'lucide-react';
import {
  MaintenancePlan,
  MaintenancePlanType,
  WorkOrder,
  LocationItem,
  UserProfile,
  getPlanType,
  getWorkOrderAssigneeDisplay,
  isWorkOrderCompleted,
} from '../../types';
import {
  addDaysYmd,
  getFrequencyLabel,
  getTodayHoChiMinh,
} from '../../utils/maintenanceUtils';

interface RequesterMaintenanceViewProps {
  plans: MaintenancePlan[];
  workOrders: WorkOrder[];
  locations: LocationItem[];
  staffUsers: UserProfile[];
  userLocationIds: string[];
}

function toYmd(raw?: string): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function formatDateVi(raw?: string): string {
  const ymd = toYmd(raw);
  if (!ymd) return '—';
  const [y, m, d] = ymd.split('-');
  return `${d}/${m}/${y}`;
}

function diffDaysYmd(fromYmd: string, toDateYmd: string): number {
  const [y1, m1, d1] = fromYmd.split('-').map(Number);
  const [y2, m2, d2] = toDateYmd.split('-').map(Number);
  if (!y1 || !m1 || !d1 || !y2 || !m2 || !d2) return 0;
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((ms2 - ms1) / 86_400_000);
}

function getMonthKey(raw?: string): string {
  const ymd = toYmd(raw);
  return ymd ? ymd.slice(0, 7) : '';
}

function formatMonthLabel(ym: string): string {
  const [y, m] = ym.split('-');
  if (!y || !m) return ym;
  return `Tháng ${m}/${y}`;
}

function getOrderPeriodicType(wo: WorkOrder): MaintenancePlanType {
  if (wo.planType === 'safety') return 'safety';
  if (wo.code?.toUpperCase().startsWith('AT-')) return 'safety';
  return 'maintenance';
}

function isPeriodicWorkOrder(wo: WorkOrder): boolean {
  return Boolean(wo.planId || wo.planType);
}

const IN_PROGRESS_STATUSES = new Set(['Đang xử lý', 'Chờ vật tư', 'Chờ duyệt']);

export const RequesterMaintenanceView: React.FC<RequesterMaintenanceViewProps> = ({
  plans,
  workOrders,
  locations,
  staffUsers,
  userLocationIds,
}) => {
  const [historyMonthFilter, setHistoryMonthFilter] = useState<string>('all');
  const [historyTypeFilter, setHistoryTypeFilter] = useState<'all' | MaintenancePlanType>('all');

  const todayHcm = useMemo(() => getTodayHoChiMinh(), []);
  const next30DaysYmd = useMemo(() => addDaysYmd(todayHcm, 30), [todayHcm]);

  const allowedLocationSet = useMemo(() => new Set(userLocationIds), [userLocationIds]);
  const locationMap = useMemo(() => new Map(locations.map((l) => [l.id, l.name])), [locations]);
  const showStoreBadge = userLocationIds.length > 1;

  // Chỉ lấy công việc định kỳ thuộc cơ sở của Cửa hàng trưởng
  const storePeriodicOrders = useMemo(() => {
    if (allowedLocationSet.size === 0) return [];
    return workOrders.filter(
      (wo) => isPeriodicWorkOrder(wo) && allowedLocationSet.has(wo.locationId)
    );
  }, [workOrders, allowedLocationSet]);

  // 1. Đang thực hiện
  const inProgressOrders = useMemo(() => {
    return storePeriodicOrders
      .filter((wo) => IN_PROGRESS_STATUSES.has(wo.status))
      .sort((a, b) => {
        const dueA = toYmd(a.dueDate) || '9999-12-31';
        const dueB = toYmd(b.dueDate) || '9999-12-31';
        if (dueA !== dueB) return dueA.localeCompare(dueB);
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [storePeriodicOrders]);

  // 2. Sắp tới (trong 30 ngày tới + quá hạn)
  const upcomingPlans = useMemo(() => {
    if (allowedLocationSet.size === 0) return [];
    return plans
      .filter((plan) => {
        if (!plan.active || !plan.nextDue) return false;
        if (!allowedLocationSet.has(plan.locationId)) return false;
        const dueYmd = toYmd(plan.nextDue);
        if (!dueYmd) return false;
        return dueYmd <= next30DaysYmd;
      })
      .sort((a, b) => {
        const dueA = toYmd(a.nextDue) || '9999-12-31';
        const dueB = toYmd(b.nextDue) || '9999-12-31';
        return dueA.localeCompare(dueB);
      });
  }, [plans, allowedLocationSet, next30DaysYmd]);

  // 3. Lịch sử (đã hoàn thành, mới nhất trước)
  const completedOrders = useMemo(() => {
    return storePeriodicOrders
      .filter((wo) => isWorkOrderCompleted(wo))
      .sort((a, b) => {
        const timeA = a.completedAt || a.closedAt || a.updatedAt || a.createdAt || '';
        const timeB = b.completedAt || b.closedAt || b.updatedAt || b.createdAt || '';
        return timeB.localeCompare(timeA);
      });
  }, [storePeriodicOrders]);

  const availableMonths = useMemo(() => {
    const months = new Set<string>();
    completedOrders.forEach((wo) => {
      const mk = getMonthKey(wo.completedAt || wo.closedAt || wo.updatedAt || wo.createdAt);
      if (mk) months.add(mk);
    });
    return Array.from(months).sort((a, b) => b.localeCompare(a));
  }, [completedOrders]);

  const filteredHistoryOrders = useMemo(() => {
    return completedOrders.filter((wo) => {
      if (historyTypeFilter !== 'all' && getOrderPeriodicType(wo) !== historyTypeFilter) {
        return false;
      }
      if (historyMonthFilter !== 'all') {
        const mk = getMonthKey(wo.completedAt || wo.closedAt || wo.updatedAt || wo.createdAt);
        if (mk !== historyMonthFilter) return false;
      }
      return true;
    });
  }, [completedOrders, historyTypeFilter, historyMonthFilter]);

  const renderTypeBadge = (type: MaintenancePlanType) => {
    if (type === 'safety') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-200/80">
          <ShieldCheck className="w-3 h-3 text-amber-600" />
          An toàn
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-blue-50 text-blue-800 border border-blue-200/80">
        <Wrench className="w-3 h-3 text-blue-600" />
        Bảo dưỡng
      </span>
    );
  };

  const storeSubtitle = useMemo(() => {
    if (userLocationIds.length === 0) return 'Chưa được gán cơ sở phụ trách';
    const names = userLocationIds
      .map((id) => locationMap.get(id))
      .filter((name): name is string => Boolean(name));
    if (names.length === 0) return 'Lịch bảo dưỡng & kiểm tra an toàn định kỳ tại cơ sở';
    return names.join(' • ');
  }, [userLocationIds, locationMap]);

  return (
    <div className="space-y-5 pb-6">
      {/* Header */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-2xs">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center shrink-0">
              <CalendarCheck className="w-5 h-5 text-blue-600" />
            </div>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight truncate">
                Bảo dưỡng &amp; An toàn
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 flex items-center gap-1.5 mt-0.5 truncate">
                <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="truncate">{storeSubtitle}</span>
              </p>
            </div>
          </div>
          <span className="shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-600 border border-slate-200/70">
            Chỉ xem
          </span>
        </div>

        {/* Tóm tắt nhanh 3 chỉ số */}
        <div className="grid grid-cols-3 gap-2.5 mt-4 pt-4 border-t border-slate-100">
          <div className="rounded-xl bg-blue-50/70 border border-blue-100 px-3 py-2.5">
            <div className="text-[11px] font-semibold text-blue-700">Đang thực hiện</div>
            <div className="text-xl font-black text-blue-900 mt-0.5">{inProgressOrders.length}</div>
          </div>
          <div className="rounded-xl bg-amber-50/70 border border-amber-100 px-3 py-2.5">
            <div className="text-[11px] font-semibold text-amber-700">Sắp tới (30 ngày)</div>
            <div className="text-xl font-black text-amber-900 mt-0.5">{upcomingPlans.length}</div>
          </div>
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-100 px-3 py-2.5">
            <div className="text-[11px] font-semibold text-emerald-700">Đã hoàn thành</div>
            <div className="text-xl font-black text-emerald-900 mt-0.5">{completedOrders.length}</div>
          </div>
        </div>
      </div>

      {/* Phần 1: Đang thực hiện */}
      <section className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-blue-600" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">Đang thực hiện</h2>
          </div>
          <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-blue-100/80 text-blue-800">
            {inProgressOrders.length}
          </span>
        </div>

        {inProgressOrders.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-slate-500">
            Hiện không có việc đang thực hiện
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {inProgressOrders.map((wo) => {
              const type = getOrderPeriodicType(wo);
              const assigneeDisplay = getWorkOrderAssigneeDisplay(wo, staffUsers);
              const startText = formatDateVi(wo.startDate || wo.createdAt);
              const dueText = formatDateVi(wo.dueDate);
              const storeName = locationMap.get(wo.locationId);

              return (
                <div key={wo.id} className="p-4 sm:px-5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        {renderTypeBadge(type)}
                        <span className="text-[11px] font-mono font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                          {wo.code}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                          {wo.status}
                        </span>
                        {showStoreBadge && storeName && (
                          <span className="text-[11px] text-slate-500 font-medium">
                            • {storeName}
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold text-slate-900 leading-snug">
                        {wo.title}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:gap-3 text-xs text-slate-600 pt-1">
                    <div className="flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Người thực hiện:</span>
                      <span className="font-semibold text-slate-800 truncate">{assigneeDisplay}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Bắt đầu:</span>
                      <span className="font-semibold text-slate-800">{startText}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Hạn:</span>
                      <span className="font-semibold text-slate-800">{dueText}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Phần 2: Sắp tới (trong 30 ngày tới + quá hạn) */}
      <section className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 bg-slate-50/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-amber-600" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">Sắp tới</h2>
            <span className="text-xs text-slate-500 hidden sm:inline">(trong 30 ngày tới &amp; quá hạn)</span>
          </div>
          <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-amber-100/80 text-amber-800">
            {upcomingPlans.length}
          </span>
        </div>

        {upcomingPlans.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-slate-500">
            Không có lịch bảo dưỡng hay kiểm tra an toàn nào trong 30 ngày tới
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {upcomingPlans.map((plan) => {
              const type = getPlanType(plan);
              const dueYmd = toYmd(plan.nextDue);
              const diffDays = dueYmd ? diffDaysYmd(todayHcm, dueYmd) : 0;
              const isOverdue = diffDays < 0;
              const overdueDays = Math.abs(diffDays);
              const storeName = locationMap.get(plan.locationId);

              return (
                <div
                  key={plan.id}
                  className={`p-4 sm:px-5 space-y-2 ${
                    isOverdue ? 'bg-red-50/50 border-l-4 border-l-red-500' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        {renderTypeBadge(type)}
                        {isOverdue ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-red-100 text-red-700 border border-red-200">
                            <AlertTriangle className="w-3 h-3" />
                            Quá hạn {overdueDays} ngày
                          </span>
                        ) : diffDays === 0 ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                            Đến hạn hôm nay
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-slate-700">
                            Còn {diffDays} ngày
                          </span>
                        )}
                        {showStoreBadge && storeName && (
                          <span className="text-[11px] text-slate-500 font-medium">
                            • {storeName}
                          </span>
                        )}
                      </div>
                      <div
                        className={`text-sm font-bold leading-snug ${
                          isOverdue ? 'text-red-900' : 'text-slate-900'
                        }`}
                      >
                        {plan.title}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 sm:gap-3 text-xs text-slate-600 pt-1">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Hạn kế tiếp:</span>
                      <span
                        className={`font-bold ${
                          isOverdue ? 'text-red-700' : 'text-slate-800'
                        }`}
                      >
                        {formatDateVi(plan.nextDue)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Tần suất:</span>
                      <span className="font-semibold text-slate-800">
                        {getFrequencyLabel(plan.frequencyType, plan.frequencyValue)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Làm gần nhất:</span>
                      <span className="font-semibold text-slate-800">
                        {plan.lastDone ? formatDateVi(plan.lastDone) : 'Chưa thực hiện'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Phần 3: Lịch sử */}
      <section className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden shadow-2xs">
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-100 bg-slate-50/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-emerald-600" />
            <h2 className="text-sm sm:text-base font-bold text-slate-900">Lịch sử</h2>
            <span className="text-xs font-bold px-2 py-0.5 rounded-md bg-emerald-100/80 text-emerald-800">
              {filteredHistoryOrders.length}
            </span>
          </div>

          {/* Bộ lọc tháng & loại */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              <select
                value={historyMonthFilter}
                onChange={(e) => setHistoryMonthFilter(e.target.value)}
                aria-label="Lọc theo tháng"
                className="text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
              >
                <option value="all">Tất cả các tháng</option>
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {formatMonthLabel(ym)}
                  </option>
                ))}
              </select>
            </div>

            <select
              value={historyTypeFilter}
              onChange={(e) => setHistoryTypeFilter(e.target.value as 'all' | MaintenancePlanType)}
              aria-label="Lọc theo loại"
              className="text-xs font-semibold text-slate-700 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-400"
            >
              <option value="all">Tất cả loại</option>
              <option value="maintenance">Bảo dưỡng</option>
              <option value="safety">An toàn</option>
            </select>
          </div>
        </div>

        {filteredHistoryOrders.length === 0 ? (
          <div className="px-4 py-8 text-center text-sm text-slate-500">
            Chưa có lịch sử bảo dưỡng / an toàn phù hợp bộ lọc
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredHistoryOrders.map((wo) => {
              const type = getOrderPeriodicType(wo);
              const completedDateText = formatDateVi(
                wo.completedAt || wo.closedAt || wo.updatedAt || wo.createdAt
              );
              const assigneeDisplay = getWorkOrderAssigneeDisplay(wo, staffUsers);
              const summary = wo.checklistSummary;
              const storeName = locationMap.get(wo.locationId);

              return (
                <div key={wo.id} className="p-4 sm:px-5 space-y-2">
                  <div className="flex items-start justify-between gap-2 flex-wrap">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        {renderTypeBadge(type)}
                        <span className="text-[11px] font-mono font-bold text-slate-600 bg-slate-100 px-1.5 py-0.5 rounded">
                          {wo.code}
                        </span>
                        {showStoreBadge && storeName && (
                          <span className="text-[11px] text-slate-500 font-medium">
                            • {storeName}
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-bold text-slate-900 leading-snug">
                        {wo.title}
                      </div>
                    </div>

                    {/* Kết quả tổng hợp từ checklistSummary */}
                    <div className="flex items-center gap-1.5 flex-wrap shrink-0">
                      {summary ? (
                        <>
                          {summary.failCount === 0 ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Đạt
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                              Có {summary.failCount} mục chưa đạt
                            </span>
                          )}
                          {summary.hasKC === true && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-red-100 text-red-700 border border-red-200">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              Có mục khẩn cấp
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Hoàn thành
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 sm:gap-3 text-xs text-slate-600 pt-1">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Ngày hoàn thành:</span>
                      <span className="font-semibold text-slate-800">{completedDateText}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="text-slate-500">Người thực hiện:</span>
                      <span className="font-semibold text-slate-800 truncate">{assigneeDisplay}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
