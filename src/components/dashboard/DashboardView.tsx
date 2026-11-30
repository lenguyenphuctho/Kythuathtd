import React, { useMemo, useState } from 'react';
import {
  CheckSquare,
  Clock,
  AlertTriangle,
  CheckCircle2,
  Users,
  Wrench,
  Plus,
  ArrowRight,
  TrendingUp,
  MapPin,
  Calendar,
  DollarSign,
  ShieldAlert,
  BarChart3,
  Package,
  UserCheck,
  Inbox,
  Zap,
  Sparkles,
  ChevronDown,
  ClipboardCheck,
} from 'lucide-react';
import {
  WorkOrder,
  LocationItem,
  EquipmentItem,
  UserProfile,
  InventoryItem,
  CostEntry,
  MaintenancePlan,
  WorkOrderMaterial,
  ElectricalAsset,
  isWorkOrderCompleted,
  canUserApproveWorkOrder,
  isStoreNonTechStatus,
  isStoreTerminalStatus,
  isWorkOrderAssignedTo,
  getWorkOrderAssigneeDisplay,
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { PriorityBadge, StatusBadge } from '../common/Badge';
import { formatDateOnly, formatCurrency } from '../../utils/formatters';
import {
  getTodayHoChiMinh,
  isWorkOrderOverdue,
  getJobStartDate,
  isScheduledJob,
  toHoChiMinhYmdFromRaw,
} from '../../utils/maintenanceUtils';
import { getRequesterWorkOrderSummary } from '../../utils/checklistUtils';

interface DashboardViewProps {
  workOrders: WorkOrder[];
  locations?: LocationItem[];
  equipmentList: EquipmentItem[];
  technicians: UserProfile[];
  inventoryItems?: InventoryItem[];
  costEntries?: CostEntry[];
  maintenancePlans?: MaintenancePlan[];
  workOrderMaterials?: WorkOrderMaterial[];
  electricalAssets?: ElectricalAsset[];
  isLoading?: boolean;
  onOpenCreate: (source: 'request' | 'internal', mode?: 'quick' | 'standard') => void;
  onOpenQuickAssign?: () => void;
  onSelectWorkOrder: (wo: WorkOrder) => void;
  onNavigateToWorkOrders: (statusFilter?: string) => void;
  onNavigateToInventory?: (filter?: string) => void;
  onNavigateToCosts?: () => void;
  onNavigateToMaintenance?: () => void;
  onNavigateToEquipment?: () => void;
  onNavigateToElectrical?: () => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  workOrders,
  locations = [],
  equipmentList,
  technicians,
  inventoryItems = [],
  costEntries = [],
  maintenancePlans = [],
  workOrderMaterials = [],
  electricalAssets = [],
  isLoading = false,
  onOpenCreate,
  onOpenQuickAssign,
  onSelectWorkOrder,
  onNavigateToWorkOrders,
  onNavigateToInventory,
  onNavigateToCosts,
  onNavigateToMaintenance,
  onNavigateToEquipment,
  onNavigateToElectrical,
}) => {
  const { userProfile, isAdmin, isTechnician, isRequester, userLocationIds } = useAuth();
  const [showAllRequesterLocations, setShowAllRequesterLocations] = useState(false);

  // Overdue calculation (theo ngày Asia/Ho_Chi_Minh, loại trừ Chờ duyệt, Hẹn trước & Hoàn thành/Đã đóng)
  const now = Date.now();
  const todayHcm = getTodayHoChiMinh();

  // Basic Metrics calculation (loại trừ việc hẹn trước khỏi các số đếm đang hoạt động)
  const total = workOrders.filter((w) => !isScheduledJob(w, todayHcm)).length;
  const newOrders = workOrders.filter((w) => w.status === 'Mới' && !isScheduledJob(w, todayHcm));
  const inProgress = workOrders.filter((w) => w.status === 'Đang xử lý' && !isScheduledJob(w, todayHcm));
  const waitingMaterial = workOrders.filter((w) => w.status === 'Chờ vật tư' && !isScheduledJob(w, todayHcm));
  const completed = workOrders.filter((w) => isWorkOrderCompleted(w));
  const lowStockItems = inventoryItems.filter((i) => i.active && i.qty <= i.minQty);

  const myApprovalOrders = useMemo(() => {
    return workOrders.filter(
      (w) => w.status === 'Chờ duyệt' && canUserApproveWorkOrder(w, userProfile)
    );
  }, [workOrders, userProfile]);

  const overdueOrders = workOrders.filter((w) => isWorkOrderOverdue(w, todayHcm));

  // Urgent tasks
  const urgentOrders = workOrders.filter(
    (w) =>
      w.priority === 'khan_cap' &&
      !isWorkOrderCompleted(w) &&
      !isStoreTerminalStatus(w.status) &&
      !isScheduledJob(w, todayHcm)
  );

  // Requester specific metrics: dùng CHUNG MỘT hàm đếm getRequesterWorkOrderSummary
  // với trang Công việc & thanh menu để mọi số liệu luôn khớp tuyệt đối
  const requesterLocations = useMemo(() => {
    if (!userLocationIds || userLocationIds.length === 0) return [];
    const locMap = new Map(locations.map((l) => [l.id, l]));
    return userLocationIds
      .map((id) => locMap.get(id))
      .filter((loc): loc is LocationItem => Boolean(loc));
  }, [locations, userLocationIds]);

  const requesterSummary = useMemo(
    () =>
      isRequester
        ? getRequesterWorkOrderSummary({
            workOrders,
            userProfile,
            userLocationIds: userLocationIds || [],
            todayHcm,
            nowMs: now,
          })
        : null,
    [isRequester, workOrders, userProfile, userLocationIds, todayHcm, now]
  );

  const requesterScopedOrders = requesterSummary?.scopedOrders || [];
  const requesterPendingCht = requesterSummary?.tabs.pending_cht || [];
  const requesterHasPendingChtOver24h = requesterSummary?.hasPendingChtOver24h || false;
  const requesterMyApproval = requesterSummary?.tabs.my_approval || [];
  const requesterInProgress = requesterSummary?.tabs.in_progress || [];
  const requesterOverdue = requesterSummary?.overdueOrders || [];
  const requesterCompletedThisMonth = requesterSummary?.completedThisMonthOrders || [];

  const requesterRecentOrders = useMemo(() => {
    return [...requesterScopedOrders]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 5);
  }, [requesterScopedOrders]);

  // Unassigned new tasks (Việc mới chưa giao, loại trừ việc hẹn trước)
  const unassignedNewOrders = useMemo(() => {
    return workOrders.filter(
      (w) =>
        !w.assigneeId &&
        w.assigneeType !== 'team' &&
        (!w.assigneeIds || w.assigneeIds.length === 0) &&
        w.status === 'Mới' &&
        !isScheduledJob(w, todayHcm)
    );
  }, [workOrders, todayHcm]);

  // Unacknowledged assigned tasks (Việc giao chưa được nhận - Requirement 4, loại trừ việc hẹn trước)
  const unacknowledgedOrders = useMemo(() => {
    return workOrders.filter(
      (w) =>
        (w.assigneeId || w.assigneeType === 'team' || (w.assigneeIds && w.assigneeIds.length > 0)) &&
        w.acknowledged === false &&
        !isWorkOrderCompleted(w) &&
        !isScheduledJob(w, todayHcm)
    );
  }, [workOrders, todayHcm]);

  // Overdue acknowledgment (> 4 hours)
  const overdueUnacknowledgedCount = useMemo(() => {
    return unacknowledgedOrders.filter((w) => {
      if (!w.assignedAt) return false;
      return now - new Date(w.assignedAt).getTime() > 4 * 60 * 60 * 1000;
    }).length;
  }, [unacknowledgedOrders, now]);

  // Combined High-Priority list (Urgent & Overdue) - to show at TOP
  const highPriorityOrders = useMemo(() => {
    const list: WorkOrder[] = [];
    const seen = new Set<string>();

    urgentOrders.forEach((wo) => {
      seen.add(wo.id);
      list.push(wo);
    });

    overdueOrders.forEach((wo) => {
      if (!seen.has(wo.id)) {
        seen.add(wo.id);
        list.push(wo);
      }
    });

    return list;
  }, [urgentOrders, overdueOrders]);

  // Materials cost mapping
  const materialsByOrder = useMemo(() => {
    const map = new Map<string, number>();
    workOrderMaterials.forEach((m) => {
      const cur = map.get(m.workOrderId) || 0;
      map.set(m.workOrderId, cur + m.qty * m.unitCost);
    });
    return map;
  }, [workOrderMaterials]);

  // === DATES & COSTS ===
  const thisMonthKey = useMemo(() => {
    return todayHcm.slice(0, 7);
  }, [todayHcm]);

  const lastMonthKey = useMemo(() => {
    const [y, m] = todayHcm.split('-').map(Number);
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    return `${prevY}-${String(prevM).padStart(2, '0')}`;
  }, [todayHcm]);

  // Hoàn thành trong tháng
  const completedThisMonth = useMemo(() => {
    return workOrders.filter((w) => {
      if (!isWorkOrderCompleted(w)) return false;
      const dateYmd = (w.completedAt ? toHoChiMinhYmdFromRaw(w.completedAt) : '') || getJobStartDate(w);
      return dateYmd.startsWith(thisMonthKey);
    });
  }, [workOrders, thisMonthKey]);

  // Việc KTV tự tạo trong tháng
  const selfCreatedThisMonth = useMemo(() => {
    return workOrders.filter((w) => w.selfCreated && getJobStartDate(w).startsWith(thisMonthKey));
  }, [workOrders, thisMonthKey]);

  // Tổng chi phí tháng này
  const thisMonthCost = useMemo(() => {
    let cost = 0;
    costEntries.forEach((c) => {
      if (c.date.startsWith(thisMonthKey)) cost += c.amount;
    });
    workOrders.forEach((wo) => {
      const dateKey = ((wo.completedAt ? toHoChiMinhYmdFromRaw(wo.completedAt) : '') || getJobStartDate(wo)).substring(0, 7);
      if (dateKey === thisMonthKey) {
        const mat = materialsByOrder.get(wo.id) || 0;
        cost += mat + (wo.laborCost || 0) + (wo.externalCost || 0);
      }
    });
    return cost;
  }, [costEntries, workOrders, thisMonthKey, materialsByOrder]);

  // Tổng chi phí tháng trước
  const lastMonthCost = useMemo(() => {
    let cost = 0;
    costEntries.forEach((c) => {
      if (c.date.startsWith(lastMonthKey)) cost += c.amount;
    });
    workOrders.forEach((wo) => {
      const dateKey = ((wo.completedAt ? toHoChiMinhYmdFromRaw(wo.completedAt) : '') || getJobStartDate(wo)).substring(0, 7);
      if (dateKey === lastMonthKey) {
        const mat = materialsByOrder.get(wo.id) || 0;
        cost += mat + (wo.laborCost || 0) + (wo.externalCost || 0);
      }
    });
    return cost;
  }, [costEntries, workOrders, lastMonthKey, materialsByOrder]);

  const costDiffPercent = useMemo(() => {
    if (lastMonthCost === 0) return thisMonthCost > 0 ? 100 : 0;
    return Math.round(((thisMonthCost - lastMonthCost) / lastMonthCost) * 100);
  }, [thisMonthCost, lastMonthCost]);

  // 6-Month Cost Trend for SVG Chart
  const monthlyTrends = useMemo(() => {
    const months: { label: string; key: string; total: number }[] = [];
    const [curY, curM] = todayHcm.split('-').map(Number);

    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(curY, curM - 1 - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      const label = `T${d.getUTCMonth() + 1}`;
      months.push({ label, key, total: 0 });
    }

    costEntries.forEach((c) => {
      const mKey = c.date.substring(0, 7);
      const m = months.find((item) => item.key === mKey);
      if (m) m.total += c.amount;
    });

    workOrders.forEach((wo) => {
      const mKey = ((wo.completedAt ? toHoChiMinhYmdFromRaw(wo.completedAt) : '') || getJobStartDate(wo)).substring(0, 7);
      const m = months.find((item) => item.key === mKey);
      if (m) {
        const mat = materialsByOrder.get(wo.id) || 0;
        m.total += mat + (wo.laborCost || 0) + (wo.externalCost || 0);
      }
    });

    return months;
  }, [costEntries, workOrders, materialsByOrder, todayHcm]);

  const maxTrendValue = Math.max(...monthlyTrends.map((m) => m.total), 1000000);

  // Workload by technician (for Admin)
  const techWorkload = technicians.map((tech) => {
    const assigned = workOrders.filter((w) => w.assigneeId === tech.uid && !isScheduledJob(w, todayHcm));
    const active = assigned.filter((w) => !isWorkOrderCompleted(w));
    const done = assigned.filter((w) => isWorkOrderCompleted(w));
    return {
      tech,
      totalCount: assigned.length,
      activeCount: active.length,
      doneCount: done.length,
    };
  });

  // Technician personal work orders (loại trừ toàn bộ việc thuộc phạm vi cửa hàng & việc hẹn trước)
  const myWorkOrders = useMemo(() => {
    if (!userProfile) return [];
    return workOrders.filter(
      (w) =>
        !isStoreNonTechStatus(w.status) &&
        !isScheduledJob(w, todayHcm) &&
        isWorkOrderAssignedTo(w, userProfile.uid)
    );
  }, [workOrders, userProfile, todayHcm]);

  const myInProgress = myWorkOrders.filter((w) => w.status === 'Đang xử lý');
  const myDone = myWorkOrders.filter((w) => isWorkOrderCompleted(w));
  const myOverdue = myWorkOrders.filter((w) => isWorkOrderOverdue(w, todayHcm));
  const unassignedAll = workOrders.filter(
    (w) =>
      !w.assigneeId &&
      w.assigneeType !== 'team' &&
      (!w.assigneeIds || w.assigneeIds.length === 0) &&
      !isWorkOrderCompleted(w) &&
      !isStoreNonTechStatus(w.status) &&
      !isScheduledJob(w, todayHcm)
  );

  return (
    <div className="space-y-5 sm:space-y-6 max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-4 sm:py-6">
      {/* Welcome Banner (Admin, Technician, Viewer - giữ nguyên; Requester dùng khối đầu trang gọn riêng bên dưới) */}
      {!isRequester && (
      <div className="relative overflow-hidden bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 rounded-3xl p-5 sm:p-7 text-white shadow-xl">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 text-blue-100 text-xs font-semibold backdrop-blur-md mb-2">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              Hệ thống Kỹ thuật & Cơ sở vật chất sẵn sàng
            </div>
            <h1 className="text-xl sm:text-2xl lg:text-3xl font-black tracking-tight">
              Xin chào, {userProfile?.displayName}!
            </h1>
            <p className="text-blue-100 text-xs sm:text-sm mt-1 max-w-xl leading-relaxed">
              {isAdmin
                ? 'Trung tâm giám sát vận hành: quản lý sự cố, kế hoạch bảo dưỡng định kỳ và chi phí toàn hệ thống.'
                : isTechnician
                ? 'Khu vực làm việc kỹ thuật viên: kiểm tra các công việc được giao và tiếp nhận yêu cầu mới.'
                : 'Bạn có thể gửi yêu cầu kiểm tra hoặc sửa chữa thiết bị, cơ sở vật chất tòa nhà tại đây.'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && onOpenQuickAssign && (
              <button
                onClick={onOpenQuickAssign}
                className="px-4 py-3 rounded-xl bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 active:scale-95 text-white font-bold text-xs sm:text-sm shadow-md transition-all flex items-center gap-2 cursor-pointer"
                title="Tạo nhanh và giao việc ngay cho kỹ thuật viên"
              >
                <Zap className="w-4 h-4 text-amber-200" />
                <span>Tạo việc nhanh</span>
              </button>
            )}
            <button
              onClick={() => onOpenCreate('request', 'standard')}
              className="px-5 py-3 rounded-xl bg-white text-blue-700 hover:bg-blue-50 active:scale-95 font-bold text-xs sm:text-sm shadow-md transition-all flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4 text-blue-700" />
              <span>Gửi yêu cầu sửa chữa</span>
            </button>
            {(isAdmin || isTechnician) && (
              <button
                onClick={() => onOpenCreate('internal')}
                className="px-4 py-3 rounded-xl bg-blue-900/60 hover:bg-blue-900 text-white active:scale-95 font-bold text-xs sm:text-sm border border-blue-400/30 transition-all flex items-center gap-2 cursor-pointer"
              >
                <Wrench className="w-4 h-4 text-blue-300" />
                <span>Việc nội bộ</span>
              </button>
            )}
          </div>
        </div>
      </div>
      )}

      {/* === TOP SECTION: HIGH-PRIORITY URGENT & OVERDUE WORK ORDERS WITH RED BORDER === */}
      {highPriorityOrders.length > 0 && !isRequester && (
        <div className="rounded-3xl border-2 border-rose-500 bg-rose-50/40 p-4 sm:p-5 shadow-sm space-y-3 animate-in fade-in">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="p-2 bg-rose-600 text-white rounded-xl shadow-xs">
                <ShieldAlert className="w-5 h-5 animate-pulse" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-black text-rose-950 flex items-center gap-2">
                  <span>CÔNG VIỆC KHẨN CẤP & QUÁ HẠN ({highPriorityOrders.length})</span>
                  <span className="text-[10px] font-bold bg-rose-200 text-rose-800 px-2 py-0.5 rounded-full uppercase tracking-wider">
                    Ưu tiên xử lý ngay
                  </span>
                </h3>
                <p className="text-xs text-rose-700">
                  Cần kỹ thuật viên vào giải quyết ngay để không làm gián đoạn vận hành tòa nhà.
                </p>
              </div>
            </div>
            <button
              onClick={() => onNavigateToWorkOrders('overdue')}
              className="hidden sm:inline-flex items-center gap-1 text-xs font-bold text-rose-700 hover:text-rose-900 bg-white border border-rose-200 px-3 py-1.5 rounded-xl shadow-2xs hover:bg-rose-50 transition-all"
            >
              <span>Xem danh sách</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {highPriorityOrders.slice(0, 6).map((wo) => {
              const isOverdue =
                wo.dueDate &&
                !isWorkOrderCompleted(wo) &&
                new Date(wo.dueDate).getTime() < now;

              return (
                <div
                  key={wo.id}
                  onClick={() => onSelectWorkOrder(wo)}
                  className="bg-white p-3.5 rounded-2xl border border-rose-200 hover:border-rose-400 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between gap-1.5 mb-1.5">
                      <span className="font-mono text-xs font-bold text-rose-700 bg-rose-100/70 px-2 py-0.5 rounded-lg">
                        {wo.code}
                      </span>
                      <div className="flex items-center gap-1">
                        <PriorityBadge priority={wo.priority} />
                        {isOverdue && (
                          <span className="text-[10px] bg-rose-600 text-white font-bold px-1.5 py-0.5 rounded-md animate-pulse">
                            Quá hạn
                          </span>
                        )}
                      </div>
                    </div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-1 mb-1">
                      {wo.title}
                    </h4>
                    <p className="text-[11px] text-slate-500 line-clamp-1">
                      KTV: <strong>{getWorkOrderAssigneeDisplay(wo) || 'Chưa giao'}</strong> • Hạn:{' '}
                      {wo.dueDate ? formatDateOnly(wo.dueDate) : 'Chưa đặt'}
                    </p>
                  </div>
                  <div className="flex items-center justify-between pt-2 mt-2 border-t border-slate-100 text-[11px]">
                    <StatusBadge status={wo.status} workOrder={wo} />
                    <span className="text-blue-600 font-semibold flex items-center gap-0.5">
                      Chi tiết <ArrowRight className="w-3 h-3" />
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* === DASHBOARD TECHNICIAN: CHỈ HIỂN THỊ VIỆC CỦA CHÍNH HỌ === */}
      {isTechnician && !isAdmin && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-blue-600" />
              <span>Bảng công việc của tôi ({userProfile?.displayName})</span>
            </h2>
            <span className="text-xs text-slate-500">
              Tổng số việc được giao: <strong>{myWorkOrders.length}</strong>
            </span>
          </div>

          {/* Technician personal stat cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div
              onClick={() => onNavigateToWorkOrders('Đang xử lý')}
              className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs hover:border-amber-300 transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-1">
                <span className="text-xs font-semibold">Đang xử lý</span>
                <Wrench className="w-4 h-4 text-amber-500" />
              </div>
              <div className="text-2xl font-black text-amber-600">{myInProgress.length}</div>
              <div className="text-[11px] text-slate-400 mt-1">Việc của tôi đang làm</div>
            </div>

            <div
              onClick={() => onNavigateToWorkOrders('Mới')}
              className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs hover:border-blue-300 transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-1">
                <span className="text-xs font-semibold">Chưa ai nhận</span>
                <Inbox className="w-4 h-4 text-blue-500" />
              </div>
              <div className="text-2xl font-black text-blue-600">{unassignedAll.length}</div>
              <div className="text-[11px] text-slate-400 mt-1">Bấm để nhận việc ngay</div>
            </div>

            <div
              onClick={() => onNavigateToWorkOrders('overdue')}
              className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs hover:border-rose-300 transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-1">
                <span className="text-xs font-semibold">Quá hạn của tôi</span>
                <AlertTriangle className="w-4 h-4 text-rose-500" />
              </div>
              <div className="text-2xl font-black text-rose-600">{myOverdue.length}</div>
              <div className="text-[11px] text-slate-400 mt-1">Cần hoàn thành gấp</div>
            </div>

            <div
              onClick={() => onNavigateToWorkOrders('Hoàn thành')}
              className="bg-white p-4 rounded-2xl border border-slate-200 shadow-xs hover:border-emerald-300 transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-1">
                <span className="text-xs font-semibold">Đã hoàn thành</span>
                <CheckCircle2 className="w-4 h-4 text-emerald-500" />
              </div>
              <div className="text-2xl font-black text-emerald-600">{myDone.length}</div>
              <div className="text-[11px] text-slate-400 mt-1">Tổng việc tôi đã xong</div>
            </div>
          </div>

          {/* Technician Task List */}
          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-3">
            <h3 className="text-sm font-bold text-slate-900">
              Danh sách công việc đang giao cho tôi ({myWorkOrders.filter((w) => !isWorkOrderCompleted(w)).length})
            </h3>
            {myWorkOrders.filter((w) => !isWorkOrderCompleted(w)).length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 border border-dashed rounded-2xl">
                Bạn hiện không có công việc nào đang dang dở. Hãy xem mục "Chưa ai nhận" để nhận thêm việc.
              </div>
            ) : (
              <div className="space-y-2">
                {myWorkOrders
                  .filter((w) => !isWorkOrderCompleted(w))
                  .map((wo) => (
                    <div
                      key={wo.id}
                      onClick={() => onSelectWorkOrder(wo)}
                      className="p-3.5 rounded-2xl border border-slate-200 hover:border-blue-300 hover:bg-blue-50/20 transition-all cursor-pointer flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <span className="font-mono font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded">
                            {wo.code}
                          </span>
                          <PriorityBadge priority={wo.priority} />
                          <StatusBadge status={wo.status} workOrder={wo} />
                        </div>
                        <div className="font-bold text-slate-900">{wo.title}</div>
                        <div className="text-slate-400 text-[11px] mt-0.5">
                          Hạn: {wo.dueDate ? formatDateOnly(wo.dueDate) : 'Không đặt'}
                        </div>
                      </div>
                      <ArrowRight className="w-4 h-4 text-slate-400" />
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* === DASHBOARD REQUESTER (CỬA HÀNG TRƯỞNG): GỌN GÀNG, ƯU TIÊN ĐIỆN THOẠI === */}
      {isRequester && (
        <div className="space-y-4 pb-24 sm:pb-8 animate-in fade-in">
          {isLoading ? (
            /* Skeleton Loading State */
            <div className="space-y-4 animate-pulse">
              <div className="h-32 bg-slate-100 rounded-3xl" />
              <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="h-28 bg-slate-100 rounded-2xl" />
                <div className="h-28 bg-slate-100 rounded-2xl" />
                <div className="h-28 bg-slate-100 rounded-2xl" />
                <div className="h-28 bg-slate-100 rounded-2xl" />
                <div className="h-28 bg-slate-100 rounded-2xl col-span-2 lg:col-span-1" />
              </div>
              <div className="h-56 bg-slate-100 rounded-3xl" />
            </div>
          ) : !userLocationIds || userLocationIds.length === 0 ? (
            <>
              <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 rounded-3xl p-4 sm:p-5 text-white shadow-md">
                <h1 className="text-lg sm:text-2xl font-black tracking-tight break-words">
                  Xin chào, {userProfile?.displayName || 'bạn'}
                </h1>
              </div>
              <div className="p-4 sm:p-5 bg-amber-50 border-2 border-amber-300 rounded-3xl flex items-start gap-3 shadow-sm">
                <div className="p-2 bg-amber-100 text-amber-700 rounded-2xl shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div className="space-y-1 min-w-0">
                  <h3 className="text-sm sm:text-base font-bold text-amber-950">
                    Tài khoản chưa được gán cơ sở
                  </h3>
                  <p className="text-xs text-amber-800 leading-relaxed">
                    Vui lòng liên hệ quản trị viên để được gán cơ sở quản lý trước khi gửi yêu cầu sửa chữa.
                  </p>
                </div>
              </div>
            </>
          ) : (
            <>
              {/* 1. KHỐI ĐẦU TRANG GỌN: Lời chào + Cơ sở + 1 nút Gửi yêu cầu sửa chữa */}
              <div className="bg-gradient-to-r from-blue-700 via-indigo-700 to-blue-800 rounded-3xl p-4 sm:p-5 text-white shadow-lg">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                  <div className="min-w-0 space-y-1.5">
                    <h1 className="text-lg sm:text-2xl font-black tracking-tight leading-snug break-words">
                      Xin chào, {userProfile?.displayName || 'bạn'}
                    </h1>

                    {/* Dòng cơ sở phụ trách */}
                    {requesterLocations.length === 1 ? (
                      <div className="flex items-start gap-1.5 text-xs sm:text-sm text-blue-100 font-medium">
                        <MapPin className="w-3.5 h-3.5 text-blue-200 shrink-0 mt-0.5" />
                        <span className="break-words leading-snug">{requesterLocations[0].name}</span>
                      </div>
                    ) : requesterLocations.length > 1 ? (
                      <div className="space-y-1.5">
                        <div className="flex items-center flex-wrap gap-x-2 gap-y-1 text-xs sm:text-sm text-blue-100 font-medium">
                          <span className="inline-flex items-center gap-1.5">
                            <MapPin className="w-3.5 h-3.5 text-blue-200 shrink-0" />
                            <span>Quản lý {requesterLocations.length} cơ sở</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowAllRequesterLocations((prev) => !prev)}
                            className="inline-flex items-center gap-0.5 text-[11px] font-bold text-white/95 bg-white/15 hover:bg-white/25 px-2 py-0.5 rounded-lg transition-colors cursor-pointer touch-manipulation"
                          >
                            <span>{showAllRequesterLocations ? 'Thu gọn' : 'Xem danh sách'}</span>
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform ${
                                showAllRequesterLocations ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        </div>

                        {showAllRequesterLocations ? (
                          <ul className="space-y-1 pl-5 text-[11px] sm:text-xs text-blue-100/95 list-disc">
                            {requesterLocations.map((loc) => (
                              <li key={loc.id} className="break-words leading-snug">
                                {loc.name}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-[11px] text-blue-100/85 truncate pl-5">
                            {requesterLocations.map((l) => l.name).join(' • ')}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div className="flex items-center gap-1.5 text-xs sm:text-sm text-blue-100 font-medium">
                        <MapPin className="w-3.5 h-3.5 text-blue-200 shrink-0" />
                        <span>
                          {userLocationIds.length === 1
                            ? 'Quản lý 1 cơ sở'
                            : `Quản lý ${userLocationIds.length} cơ sở`}
                        </span>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenCreate('request', 'standard')}
                    className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-white text-blue-700 hover:bg-blue-50 active:scale-98 font-bold text-xs sm:text-sm shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer touch-manipulation shrink-0"
                  >
                    <Plus className="w-4 h-4 text-blue-700 stroke-[2.5]" />
                    <span>Gửi yêu cầu sửa chữa</span>
                  </button>
                </div>
              </div>

              {/* 2. 5 Ô THỐNG KÊ XẾP THEO VIỆC CẦN LÀM TRƯỚC (2 cột điện thoại; ô đầu chiếm cả hàng khi > 0) */}
              <div
                className={`grid grid-cols-2 gap-2.5 sm:gap-3.5 ${
                  requesterPendingCht.length > 0 ? 'lg:grid-cols-3' : 'lg:grid-cols-5'
                }`}
              >
                {/* Ô A: Chờ tôi xác nhận */}
                <button
                  type="button"
                  onClick={() => onNavigateToWorkOrders('Chờ CHT xác nhận')}
                  className={`text-left p-3.5 sm:p-4 rounded-2xl border-2 shadow-xs transition-all cursor-pointer group active:scale-98 touch-manipulation min-w-0 flex flex-col justify-between ${
                    requesterPendingCht.length > 0
                      ? 'col-span-2 lg:col-span-2 bg-rose-50/90 border-rose-400 hover:border-rose-500 hover:shadow-md'
                      : 'bg-white border-slate-200 hover:border-blue-300 hover:shadow-md'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <span
                      className={`text-xs font-black leading-snug ${
                        requesterPendingCht.length > 0 ? 'text-rose-900' : 'text-slate-700'
                      }`}
                    >
                      Chờ tôi xác nhận
                    </span>
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        requesterPendingCht.length > 0
                          ? 'bg-rose-100 text-rose-600'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      <ClipboardCheck className="w-4 h-4" />
                    </div>
                  </div>

                  <div className="flex items-center flex-wrap gap-2">
                    <span
                      className={`text-2xl sm:text-3xl font-black font-mono leading-none ${
                        requesterPendingCht.length > 0 ? 'text-rose-600' : 'text-slate-600'
                      }`}
                    >
                      {requesterPendingCht.length}
                    </span>
                    {requesterPendingCht.length > 0 && requesterHasPendingChtOver24h && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-600 text-white text-[10px] font-bold">
                        <Clock className="w-3 h-3 shrink-0" />
                        <span>Có việc chờ quá 24 giờ</span>
                      </span>
                    )}
                  </div>

                  <div
                    className={`text-[11px] mt-2 flex items-center justify-between gap-1 leading-snug ${
                      requesterPendingCht.length > 0
                        ? 'text-rose-800 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    <span className="min-w-0">
                      {requesterPendingCht.length > 0
                        ? 'Nhân viên báo, bấm để xác nhận'
                        : 'Không có việc chờ'}
                    </span>
                    <ArrowRight
                      className={`w-3.5 h-3.5 shrink-0 ${
                        requesterPendingCht.length > 0 ? 'text-rose-600' : 'text-slate-400'
                      }`}
                    />
                  </div>
                </button>

                {/* Ô B: Chờ tôi nghiệm thu */}
                <button
                  type="button"
                  onClick={() => onNavigateToWorkOrders('my_approval')}
                  className={`text-left p-3.5 sm:p-4 rounded-2xl border-2 shadow-xs transition-all cursor-pointer group active:scale-98 touch-manipulation min-w-0 flex flex-col justify-between ${
                    requesterMyApproval.length > 0
                      ? 'bg-teal-50/85 border-teal-400 hover:border-teal-500 hover:shadow-md'
                      : 'bg-white border-slate-200 hover:border-teal-300 hover:shadow-md'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5 mb-2">
                    <span
                      className={`text-xs font-black leading-snug ${
                        requesterMyApproval.length > 0 ? 'text-teal-900' : 'text-slate-700'
                      }`}
                    >
                      Chờ tôi nghiệm thu
                    </span>
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        requesterMyApproval.length > 0
                          ? 'bg-teal-100 text-teal-700'
                          : 'bg-teal-50 text-teal-600'
                      }`}
                    >
                      <CheckSquare className="w-4 h-4" />
                    </div>
                  </div>

                  <div
                    className={`text-2xl sm:text-3xl font-black font-mono leading-none ${
                      requesterMyApproval.length > 0 ? 'text-teal-700' : 'text-slate-600'
                    }`}
                  >
                    {requesterMyApproval.length}
                  </div>

                  <div className="text-[11px] mt-2 flex items-center justify-between gap-1 leading-snug">
                    <span
                      className={
                        requesterMyApproval.length > 0
                          ? 'text-teal-800 font-semibold'
                          : 'text-slate-400'
                      }
                    >
                      {requesterMyApproval.length > 0 ? 'Bấm để nghiệm thu' : 'Không có việc chờ'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                  </div>
                </button>

                {/* Ô C: Đang xử lý */}
                <button
                  type="button"
                  onClick={() => onNavigateToWorkOrders('requester_in_progress')}
                  className="text-left bg-white p-3.5 sm:p-4 rounded-2xl border-2 border-slate-200 shadow-xs hover:border-amber-400 hover:shadow-md transition-all cursor-pointer group active:scale-98 touch-manipulation min-w-0 flex flex-col justify-between"
                >
                  <div className="flex items-start justify-between gap-1.5 mb-2">
                    <span className="text-xs font-black text-slate-700 leading-snug">
                      Đang xử lý
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                      <Wrench className="w-4 h-4" />
                    </div>
                  </div>

                  <div className="text-2xl sm:text-3xl font-black text-amber-600 font-mono leading-none">
                    {requesterInProgress.length}
                  </div>

                  <div className="text-[11px] text-slate-500 mt-2 flex items-end justify-between gap-1 leading-snug">
                    <span>Đã gửi kỹ thuật hoặc đang tự xử lý</span>
                    <ArrowRight className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                  </div>
                </button>

                {/* Ô D: Trễ hạn */}
                <button
                  type="button"
                  onClick={() => onNavigateToWorkOrders('overdue')}
                  className={`text-left p-3.5 sm:p-4 rounded-2xl border-2 shadow-xs transition-all cursor-pointer group active:scale-98 touch-manipulation min-w-0 flex flex-col justify-between ${
                    requesterOverdue.length > 0
                      ? 'bg-rose-50/75 border-rose-400 hover:border-rose-500 hover:shadow-md'
                      : 'bg-white border-slate-200 hover:border-emerald-400 hover:shadow-md'
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5 mb-2">
                    <span
                      className={`text-xs font-black leading-snug ${
                        requesterOverdue.length > 0 ? 'text-rose-900' : 'text-slate-700'
                      }`}
                    >
                      Trễ hạn
                    </span>
                    <div
                      className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                        requesterOverdue.length > 0
                          ? 'bg-rose-100 text-rose-600'
                          : 'bg-emerald-50 text-emerald-600'
                      }`}
                    >
                      {requesterOverdue.length > 0 ? (
                        <AlertTriangle className="w-4 h-4" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                    </div>
                  </div>

                  <div
                    className={`text-2xl sm:text-3xl font-black font-mono leading-none ${
                      requesterOverdue.length > 0 ? 'text-rose-600' : 'text-emerald-600'
                    }`}
                  >
                    {requesterOverdue.length}
                  </div>

                  <div
                    className={`text-[11px] mt-2 flex items-end justify-between gap-1 leading-snug ${
                      requesterOverdue.length > 0
                        ? 'text-rose-700 font-semibold'
                        : 'text-emerald-700 font-medium'
                    }`}
                  >
                    <span>
                      {requesterOverdue.length > 0 ? 'Đã qua hạn, chưa xong' : 'Đúng tiến độ'}
                    </span>
                    <ArrowRight
                      className={`w-3.5 h-3.5 shrink-0 ${
                        requesterOverdue.length > 0 ? 'text-rose-600' : 'text-emerald-500'
                      }`}
                    />
                  </div>
                </button>

                {/* Ô E: Đã hoàn thành tháng này */}
                <button
                  type="button"
                  onClick={() => onNavigateToWorkOrders('requester_done_this_month')}
                  className={`text-left bg-white p-3.5 sm:p-4 rounded-2xl border-2 border-slate-200 shadow-xs hover:border-emerald-400 hover:shadow-md transition-all cursor-pointer group active:scale-98 touch-manipulation min-w-0 flex flex-col justify-between ${
                    requesterPendingCht.length === 0 ? 'col-span-2 lg:col-span-1' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-1.5 mb-2">
                    <span className="text-xs font-black text-slate-700 leading-snug">
                      Đã hoàn thành tháng này
                    </span>
                    <div className="w-8 h-8 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                      <CheckCircle2 className="w-4 h-4" />
                    </div>
                  </div>

                  <div className="text-2xl sm:text-3xl font-black text-emerald-600 font-mono leading-none">
                    {requesterCompletedThisMonth.length}
                  </div>

                  <div className="text-[11px] text-slate-500 mt-2 flex items-end justify-between gap-1 leading-snug">
                    <span>Đã nghiệm thu hoặc cửa hàng đã xử lý</span>
                    <ArrowRight className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  </div>
                </button>
              </div>

              {/* 3. Danh sách 5 việc gần đây */}
              <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200 shadow-xs space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900">
                    Yêu cầu gần đây
                  </h3>
                  <button
                    type="button"
                    onClick={() => onNavigateToWorkOrders('all')}
                    className="text-xs font-bold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer py-1 px-2 rounded-lg hover:bg-blue-50 transition-colors shrink-0"
                  >
                    <span>Xem tất cả</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                {requesterRecentOrders.length === 0 ? (
                  <div className="py-8 px-4 text-center rounded-2xl border-2 border-dashed border-slate-200 space-y-2.5 bg-slate-50/50">
                    <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                      <Inbox className="w-5 h-5" />
                    </div>
                    <h4 className="text-sm font-bold text-slate-800">Chưa có yêu cầu sửa chữa nào</h4>
                    <button
                      type="button"
                      onClick={() => onOpenCreate('request', 'quick')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Gửi yêu cầu đầu tiên</span>
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {requesterRecentOrders.map((wo) => {
                      const isOverdue = isWorkOrderOverdue(wo, todayHcm);

                      return (
                        <div
                          key={wo.id}
                          onClick={() => onSelectWorkOrder(wo)}
                          className="p-3 sm:p-3.5 rounded-2xl border border-slate-200 hover:border-blue-400 hover:bg-blue-50/30 transition-all cursor-pointer flex items-center justify-between gap-2.5 text-xs active:scale-99 touch-manipulation group min-w-0"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 mb-1 flex-wrap">
                              <span className="font-mono text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-100">
                                {wo.code}
                              </span>
                              <StatusBadge status={wo.status} workOrder={wo} />
                              {isOverdue && (
                                <span className="text-[10px] bg-rose-600 text-white font-bold px-1.5 py-0.5 rounded-md">
                                  Trễ hạn
                                </span>
                              )}
                            </div>
                            <div className="font-bold text-slate-900 truncate text-xs sm:text-sm">
                              {wo.title}
                            </div>
                            <div className="text-slate-400 text-[11px] mt-1 flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                              <span>
                                Hạn:{' '}
                                <strong className={isOverdue ? 'text-rose-600' : 'text-slate-600'}>
                                  {wo.dueDate ? formatDateOnly(wo.dueDate) : 'Chưa đặt'}
                                </strong>
                              </span>
                              <span>•</span>
                              <span>Ngày tạo: {formatDateOnly(wo.createdAt)}</span>
                            </div>
                          </div>
                          <ArrowRight className="w-4 h-4 text-slate-400 group-hover:text-blue-600 group-hover:translate-x-0.5 transition-all shrink-0" />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* FLOATING ACTION BUTTON (FAB "+") ở góc dưới bên phải - giữ nguyên */}
              <div className="fixed bottom-20 sm:bottom-8 right-4 sm:right-6 z-40 mb-[env(safe-area-inset-bottom)]">
                <button
                  type="button"
                  onClick={() => onOpenCreate('request', 'quick')}
                  className="group flex items-center gap-2 px-4 py-3.5 rounded-full bg-gradient-to-tr from-blue-600 to-indigo-600 text-white shadow-xl shadow-blue-600/40 hover:shadow-2xl hover:scale-105 active:scale-95 transition-all cursor-pointer touch-manipulation border-2 border-white/30"
                  aria-label="Tạo việc nhanh"
                  title="Tạo việc nhanh (form rút gọn)"
                >
                  <Plus className="w-5 h-5 stroke-[2.5]" />
                  <span className="text-xs font-black pr-1 hidden xs:inline sm:inline">
                    Tạo việc nhanh
                  </span>
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {/* === DASHBOARD ADMIN: ĐẦY ĐỦ CÁC CHỈ SỐ TOÀN HỆ THỐNG === */}
      {isAdmin && (
        <>
          {/* Low Stock Warning Banner for Admin */}
          {lowStockItems.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start justify-between gap-3 animate-in fade-in">
              <div className="flex items-start gap-3">
                <div className="p-2 bg-amber-100 text-amber-700 rounded-xl shrink-0 mt-0.5">
                  <Package className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-amber-900">
                    Có {lowStockItems.length} vật tư trong kho sắp hết hàng (tồn kho &le; mức tối thiểu)!
                  </h4>
                  <p className="text-xs text-amber-700 mt-0.5">
                    Các mặt hàng: {lowStockItems.slice(0, 3).map((i) => `${i.name} (${i.qty} ${i.unit})`).join(', ')}
                    {lowStockItems.length > 3 ? ` và ${lowStockItems.length - 3} mặt hàng khác...` : '.'}
                  </p>
                </div>
              </div>
              {onNavigateToInventory && (
                <button
                  onClick={() => onNavigateToInventory('low')}
                  className="shrink-0 text-xs font-bold text-amber-800 bg-amber-100 hover:bg-amber-200 px-3 py-1.5 rounded-xl transition-colors"
                >
                  Kiểm tra kho
                </button>
              )}
            </div>
          )}

          {/* 8 Admin Required Cards in Prompt (B) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            {/* 1. Việc mới chưa giao */}
            <div
              onClick={() => onNavigateToWorkOrders('Mới')}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-sky-300 hover:shadow-md transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider">Việc chưa giao</span>
                <div className="p-2 rounded-xl bg-sky-50 text-sky-600">
                  <Inbox className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-sky-600 font-mono">
                {unassignedNewOrders.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Cần phân công kỹ thuật viên</div>
            </div>

            {/* 1b. Việc giao chưa được nhận (Requirement 4) */}
            <div
              onClick={() => onNavigateToWorkOrders('unacknowledged')}
              className={`p-4 sm:p-5 rounded-2xl border shadow-xs transition-all cursor-pointer ${
                unacknowledgedOrders.length > 0
                  ? overdueUnacknowledgedCount > 0
                    ? 'bg-rose-50/60 border-rose-300 hover:border-rose-400 hover:shadow-md'
                    : 'bg-amber-50/60 border-amber-300 hover:border-amber-400 hover:shadow-md'
                  : 'bg-white border-slate-200 hover:border-slate-300 hover:shadow-md'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className={`text-xs font-bold uppercase tracking-wider ${
                  overdueUnacknowledgedCount > 0 ? 'text-rose-700' : unacknowledgedOrders.length > 0 ? 'text-amber-800' : 'text-slate-500'
                }`}>
                  Giao chưa nhận
                </span>
                <div className={`p-2 rounded-xl ${
                  overdueUnacknowledgedCount > 0
                    ? 'bg-rose-100 text-rose-700 animate-pulse'
                    : unacknowledgedOrders.length > 0
                    ? 'bg-amber-100 text-amber-700'
                    : 'bg-slate-100 text-slate-600'
                }`}>
                  <UserCheck className="w-4 h-4" />
                </div>
              </div>
              <div className={`text-2xl sm:text-3xl font-black font-mono ${
                overdueUnacknowledgedCount > 0 ? 'text-rose-600' : unacknowledgedOrders.length > 0 ? 'text-amber-600' : 'text-slate-800'
              }`}>
                {unacknowledgedOrders.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {overdueUnacknowledgedCount > 0 ? (
                  <span className="text-rose-600 font-bold">Có {overdueUnacknowledgedCount} việc quá 4 giờ!</span>
                ) : unacknowledgedOrders.length > 0 ? (
                  <span className="text-amber-700 font-medium">Bấm xem để đôn đốc</span>
                ) : (
                  'KTV đã nhận đủ việc'
                )}
              </div>
            </div>

            {/* 1c. Việc chờ tôi duyệt */}
            <div
              onClick={() => onNavigateToWorkOrders('my_approval')}
              className={`p-4 sm:p-5 rounded-2xl border shadow-xs transition-all cursor-pointer ${
                myApprovalOrders.length > 0
                  ? 'bg-teal-50/70 border-teal-300 hover:border-teal-400 hover:shadow-md'
                  : 'bg-white border-slate-200 hover:border-teal-300 hover:shadow-md'
              }`}
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className={`text-xs font-bold uppercase tracking-wider ${
                  myApprovalOrders.length > 0 ? 'text-teal-800' : 'text-slate-500'
                }`}>
                  Việc chờ tôi nghiệm thu
                </span>
                <div className={`p-2 rounded-xl ${
                  myApprovalOrders.length > 0
                    ? 'bg-teal-100 text-teal-700 animate-pulse'
                    : 'bg-teal-50 text-teal-600'
                }`}>
                  <CheckSquare className="w-4 h-4" />
                </div>
              </div>
              <div className={`text-2xl sm:text-3xl font-black font-mono ${
                myApprovalOrders.length > 0 ? 'text-teal-700' : 'text-slate-700'
              }`}>
                {myApprovalOrders.length}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {myApprovalOrders.length > 0 ? (
                  <span className="text-teal-700 font-bold">Bấm xem để nghiệm thu hoàn thành</span>
                ) : (
                  'Không có việc chờ nghiệm thu'
                )}
              </div>
            </div>

            {/* 2. Việc quá hạn */}
            <div
              onClick={() => onNavigateToWorkOrders('overdue')}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-rose-300 hover:shadow-md transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider">Việc quá hạn</span>
                <div className="p-2 rounded-xl bg-rose-50 text-rose-600">
                  <AlertTriangle className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-rose-600 font-mono">
                {overdueOrders.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Cần đôn đốc hoàn thành</div>
            </div>

            {/* 5. Hoàn thành trong tháng */}
            <div
              onClick={() => onNavigateToWorkOrders('Hoàn thành')}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-emerald-300 hover:shadow-md transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider">Xong trong tháng</span>
                <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
                  <CheckCircle2 className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-emerald-600 font-mono">
                {completedThisMonth.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Đã có ảnh nghiệm thu</div>
            </div>

            {/* 6. Chi phí tháng này so với tháng trước */}
            <div
              onClick={onNavigateToCosts}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-emerald-300 hover:shadow-md transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider">Chi phí tháng này</span>
                <div className="p-2 rounded-xl bg-emerald-50 text-emerald-600">
                  <DollarSign className="w-4 h-4" />
                </div>
              </div>
              <div className="text-xl sm:text-2xl font-black text-emerald-700 font-mono">
                {formatCurrency(thisMonthCost)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 flex items-center gap-1">
                {costDiffPercent >= 0 ? (
                  <span className="text-rose-600 font-bold">+{costDiffPercent}%</span>
                ) : (
                  <span className="text-emerald-600 font-bold">{costDiffPercent}%</span>
                )}
                <span>so với tháng trước ({formatCurrency(lastMonthCost)})</span>
              </div>
            </div>

            {/* 7. Vật tư sắp hết */}
            <div
              onClick={() => onNavigateToInventory?.('low_stock')}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-amber-300 hover:shadow-md transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider">Vật tư sắp hết</span>
                <div className="p-2 rounded-xl bg-amber-50 text-amber-600">
                  <Package className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-amber-600 font-mono">
                {lowStockItems.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">Dưới mức tồn kho an toàn</div>
            </div>

            {/* 8. Việc KTV tự tạo trong tháng */}
            <div
              onClick={() => onNavigateToWorkOrders('self_created')}
              className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200 shadow-xs hover:border-purple-300 hover:shadow-md transition-all cursor-pointer"
            >
              <div className="flex items-center justify-between text-slate-500 mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-purple-900">
                  KTV tự tạo tháng này
                </span>
                <div className="p-2 rounded-xl bg-purple-50 text-purple-600">
                  <Sparkles className="w-4 h-4" />
                </div>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-purple-600 font-mono">
                {selfCreatedThisMonth.length}
              </div>
              <div className="text-[11px] text-slate-400 mt-1">
                Phát sinh tại hiện trường
              </div>
            </div>
          </div>

          {/* SVG 6-Month Cost Trend Chart */}
          <div className="bg-white p-5 sm:p-6 rounded-3xl border border-slate-200 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-900">
                  Xu hướng chi phí kỹ thuật & bảo trì 6 tháng gần nhất
                </h3>
              </div>
              {onNavigateToCosts && (
                <button
                  onClick={onNavigateToCosts}
                  className="text-xs font-bold text-emerald-700 hover:underline flex items-center gap-1"
                >
                  <span>Mở trang chi phí</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="w-full h-44 sm:h-52">
              <svg className="w-full h-full overflow-visible" viewBox="0 0 600 160">
                {[0, 0.5, 1].map((r, i) => {
                  const y = 130 - r * 100;
                  const val = Math.round((maxTrendValue * r) / 1000000);
                  return (
                    <g key={i}>
                      <line x1="45" y1={y} x2="570" y2={y} stroke="#f1f5f9" strokeWidth="1" strokeDasharray="3 3" />
                      <text x="40" y={y + 4} textAnchor="end" fontSize="10" fill="#94a3b8" fontFamily="monospace">
                        {val > 0 ? `${val}tr` : '0'}
                      </text>
                    </g>
                  );
                })}

                {monthlyTrends.map((m, idx) => {
                  const barWidth = 38;
                  const x = 75 + idx * 85;
                  const barHeight = (m.total / maxTrendValue) * 100;
                  const y = 130 - barHeight;

                  return (
                    <g key={m.key}>
                      <rect
                        x={x}
                        y="30"
                        width={barWidth}
                        height="100"
                        rx="6"
                        fill="#f8fafc"
                      />
                      {m.total > 0 && (
                        <rect
                          x={x}
                          y={y}
                          width={barWidth}
                          height={barHeight}
                          rx="6"
                          fill="#059669"
                        />
                      )}
                      {m.total > 0 && (
                        <text
                          x={x + barWidth / 2}
                          y={y - 5}
                          textAnchor="middle"
                          fontSize="9"
                          fontWeight="bold"
                          fill="#065f46"
                          fontFamily="monospace"
                        >
                          {m.total >= 1000000 ? `${(m.total / 1000000).toFixed(1)}tr` : `${Math.round(m.total / 1000)}k`}
                        </text>
                      )}
                      <text
                        x={x + barWidth / 2}
                        y="148"
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="bold"
                        fill="#64748b"
                      >
                        {m.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Technician Workload Grid (Việc theo từng kỹ thuật viên) */}
          <div className="bg-white p-5 rounded-3xl border border-slate-200 shadow-xs space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600" />
                <span>Việc theo từng kỹ thuật viên</span>
              </h3>
              <span className="text-xs text-slate-400">
                {technicians.length} nhân sự kỹ thuật
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {techWorkload.map(({ tech, totalCount, activeCount, doneCount }) => (
                <div
                  key={tech.uid}
                  className="p-3.5 rounded-2xl border border-slate-100 bg-slate-50/60 flex items-center justify-between text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-700 font-bold flex items-center justify-center shrink-0">
                      {(tech.displayName || tech.email || 'K').charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="font-bold text-slate-900">{tech.displayName || tech.email || 'Kỹ thuật viên'}</div>
                      <div className="text-slate-400 text-[11px]">{tech.email}</div>
                    </div>
                  </div>

                  <div className="text-right">
                    <div className="font-bold text-slate-800">
                      <span className="text-amber-600">{activeCount} đang xử lý</span> / {totalCount}
                    </div>
                    <div className="text-[10px] text-emerald-600 font-medium">
                      {doneCount} hoàn thành
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
};
