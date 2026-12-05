import React, { useState, useMemo } from 'react';
import {
  Search,
  Filter,
  Plus,
  Wrench,
  FileText,
  User,
  SlidersHorizontal,
  X,
  RefreshCw,
  FolderOpen,
  Bell,
  Share2,
  FileCheck2,
  XCircle,
  CheckCircle2,
  Zap,
} from 'lucide-react';
import {
  WorkOrder,
  WorkOrderStatus,
  WorkOrderPriority,
  WorkOrderSource,
  LocationItem,
  EquipmentItem,
  UserProfile,
  AllowedUser,
  InventoryItem,
  getWorkOrderOrigin,
  isWorkOrderAssignedTo,
  isWorkOrderUnassigned,
  getWorkOrderAssigneeDisplay,
  isWorkOrderCompleted,
  canUserApproveWorkOrder,
  isStoreNonTechStatus,
  isStoreTerminalStatus,
  getWorkOrderStatusLabel,
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { WorkOrderCard } from './WorkOrderCard';
import { CreateWorkOrderModal } from './CreateWorkOrderModal';
import { WorkOrderDetailModal } from './WorkOrderDetailModal';
import { ZaloShareModal } from './ZaloShareModal';
import { AdminQuickAssignModal } from './AdminQuickAssignModal';
import { StoreTriageSection, PendingTriageCard } from './StoreTriageSection';
import { normalizeVietnamese } from '../../utils/formatters';
import {
  isWorkOrderOverdue,
  getTodayHoChiMinh,
  addDaysYmd,
  getWorkOrderDueYmd,
  isScheduledJob,
} from '../../utils/maintenanceUtils';
import {
  isPeriodicMaintenanceOrder,
  getPeriodicOrderType,
  isFailedChecklistChildOrder,
  countStandardWorkOrders,
  isRequesterInProgressOrder,
  isOrderCompletedInMonthHcm,
  getRequesterWorkOrderSummary,
  RequesterWorkOrderTabKey,
} from '../../utils/checklistUtils';
import {
  AdminWorkOrderFilterBar,
  AdminFilterState,
  AdminQueueKey,
  AdminOrderTypeKey,
  DEFAULT_ADMIN_FILTER_STATE,
  hasAnyNonDefaultAdminFilter,
} from './AdminWorkOrderFilterBar';
import { doc, updateDoc, addDoc, collection } from 'firebase/firestore';
import { db } from '../../services/firebase';
import { triggerPushNotification, triggerPpmDonePush } from '../../services/pushNotificationService';

const ADMIN_OPEN_EXCLUDED_STATUSES: string[] = [
  'Hoàn thành',
  'Đã đóng',
  'Cửa hàng đã xử lý',
  'Cửa hàng từ chối',
  'Bị từ chối',
  'Đã hủy',
];

const ADMIN_DONE_STATUSES: string[] = [
  'Hoàn thành',
  'Đã đóng',
  'Cửa hàng đã xử lý',
];

const ADMIN_PRIORITY_RANK: Record<string, number> = {
  khan_cap: 0,
  cao: 1,
  trung_binh: 2,
  thap: 3,
};

function getAdminOrderType(wo: WorkOrder): AdminOrderTypeKey {
  if (!isPeriodicMaintenanceOrder(wo)) return 'repair';
  return getPeriodicOrderType(wo) === 'safety' ? 'safety' : 'maintenance';
}

function matchesAdminQueue(
  wo: WorkOrder,
  queue: AdminQueueKey,
  userProfile: UserProfile | null,
  todayHcm: string
): boolean {
  const scheduled = isScheduledJob(wo, todayHcm);
  switch (queue) {
    case 'open':
      return !ADMIN_OPEN_EXCLUDED_STATUSES.includes(wo.status as string) && !scheduled;
    case 'my_approval':
      return wo.status === 'Chờ duyệt' && canUserApproveWorkOrder(wo, userProfile);
    case 'pending_cht':
      return wo.status === 'Chờ CHT xác nhận';
    case 'unassigned':
      return (
        !scheduled &&
        isWorkOrderUnassigned(wo) &&
        !isWorkOrderCompleted(wo) &&
        !isStoreNonTechStatus(wo.status)
      );
    case 'unacknowledged':
      return (
        !scheduled &&
        !isWorkOrderUnassigned(wo) &&
        wo.acknowledged === false &&
        !isWorkOrderCompleted(wo) &&
        !isStoreTerminalStatus(wo.status)
      );
    case 'overdue':
      return isWorkOrderOverdue(wo, todayHcm);
    case 'scheduled':
      return scheduled;
    case 'done':
      return ADMIN_DONE_STATUSES.includes(wo.status as string);
    default:
      return true;
  }
}

function matchesAdminStatusList(wo: WorkOrder, selectedStatuses: WorkOrderStatus[]): boolean {
  if (selectedStatuses.length === 0) return true;
  return selectedStatuses.some((st) => {
    if (st === 'Hoàn thành') return isWorkOrderCompleted(wo);
    if (st === 'Cửa hàng tự xử lý') {
      return (
        wo.status === 'Cửa hàng tự xử lý' ||
        (wo.status as string) === 'Cửa hàng đang tự xử lý'
      );
    }
    if (st === 'Cửa hàng từ chối') {
      return (
        wo.status === 'Cửa hàng từ chối' ||
        (wo.status as string) === 'Bị từ chối'
      );
    }
    return wo.status === st;
  });
}

function getHcmWeekRange(todayHcm: string): { mondayYmd: string; sundayYmd: string } {
  const [y, m, d] = todayHcm.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=CN, 1=T2..6=T7
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  const mondayYmd = addDaysYmd(todayHcm, diffToMonday);
  const sundayYmd = addDaysYmd(mondayYmd, 6);
  return { mondayYmd, sundayYmd };
}

function buildInitialAdminFilterState(initialStatusFilter?: string): AdminFilterState {
  const base: AdminFilterState = {
    ...DEFAULT_ADMIN_FILTER_STATE,
    statuses: [],
    orderTypes: [...DEFAULT_ADMIN_FILTER_STATE.orderTypes],
  };
  if (!initialStatusFilter || initialStatusFilter === 'all') return base;
  switch (initialStatusFilter) {
    case 'overdue':
      return { ...base, queue: 'overdue' };
    case 'scheduled':
      return { ...base, queue: 'scheduled' };
    case 'unassigned':
      return { ...base, queue: 'unassigned' };
    case 'unacknowledged':
      return { ...base, queue: 'unacknowledged' };
    case 'my_approval':
      return { ...base, queue: 'my_approval' };
    case 'Chờ CHT xác nhận':
      return { ...base, queue: 'pending_cht' };
    case 'Hoàn thành':
      return { ...base, queue: 'done', sortBy: 'completed_desc' };
    case 'self_created':
      return { ...base, queue: 'open', source: 'ktv_self' };
    case 'Mới':
    case 'Đã duyệt':
    case 'Đang xử lý':
    case 'Chờ vật tư':
    case 'Chờ duyệt':
    case 'Cửa hàng tự xử lý':
      return { ...base, queue: 'open', statuses: [initialStatusFilter as WorkOrderStatus] };
    default:
      return base;
  }
}

function toTimestampMs(val?: unknown): number {
  if (!val) return 0;
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'object' && val !== null) {
    const maybeTs = val as { toDate?: () => Date; seconds?: number };
    if (typeof maybeTs.toDate === 'function') {
      const ms = maybeTs.toDate().getTime();
      return Number.isNaN(ms) ? 0 : ms;
    }
    if (typeof maybeTs.seconds === 'number') {
      return maybeTs.seconds * 1000;
    }
  }
  if (typeof val === 'string') {
    const ms = new Date(val).getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  if (typeof val === 'number') {
    return Number.isNaN(val) ? 0 : val;
  }
  return 0;
}

/**
 * Chuẩn hóa ngày hạn theo lịch Asia/Ho_Chi_Minh thành số UTC-midnight (ms) để so sánh tăng dần chính xác;
 * việc không có hạn trả về Infinity để luôn xếp cuối.
 */
function getDueDayMs(dueDate?: unknown): number {
  if (!dueDate) return Infinity;
  if (typeof dueDate === 'string') {
    const trimmed = dueDate.trim();
    if (!trimmed) return Infinity;
    const plainYmd = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(trimmed);
    if (plainYmd) {
      return Date.UTC(Number(plainYmd[1]), Number(plainYmd[2]) - 1, Number(plainYmd[3]));
    }
    const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
    if (dmy) {
      return Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
    }
  }
  const rawMs = toTimestampMs(dueDate);
  if (!rawMs) return Infinity;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(rawMs));
  const y = Number(parts.find((p) => p.type === 'year')?.value);
  const m = Number(parts.find((p) => p.type === 'month')?.value);
  const d = Number(parts.find((p) => p.type === 'day')?.value);
  if (!y || !m || !d) return Infinity;
  return Date.UTC(y, m - 1, d);
}

function compareWorkOrdersDueAsc(a: WorkOrder, b: WorkOrder): number {
  const dueA = getDueDayMs(a.dueDate);
  const dueB = getDueDayMs(b.dueDate);
  if (dueA !== dueB) {
    if (dueA === Infinity) return 1;
    if (dueB === Infinity) return -1;
    return dueA - dueB;
  }
  const createdDiff = toTimestampMs(a.createdAt) - toTimestampMs(b.createdAt);
  if (createdDiff !== 0) return createdDiff;
  return (a.code || a.id).localeCompare(b.code || b.id);
}

function getRequesterDoneTimestampMs(wo: WorkOrder): number {
  const st = wo.status as string;
  if (st === 'Cửa hàng đã xử lý') {
    return toTimestampMs(wo.selfHandledAt || wo.completedAt || wo.updatedAt || wo.createdAt);
  }
  if (st === 'Cửa hàng từ chối' || st === 'Bị từ chối') {
    return toTimestampMs(wo.triageAt || wo.completedAt || wo.updatedAt || wo.createdAt);
  }
  if (st === 'Hoàn thành' || st === 'Đã đóng') {
    return toTimestampMs(wo.completedAt || wo.approvedAt || wo.closedAt || wo.updatedAt || wo.createdAt);
  }
  return toTimestampMs(wo.completedAt || wo.updatedAt || wo.createdAt);
}

function compareRequesterDoneDesc(a: WorkOrder, b: WorkOrder): number {
  const doneDiff = getRequesterDoneTimestampMs(b) - getRequesterDoneTimestampMs(a);
  if (doneDiff !== 0) return doneDiff;
  const createdDiff = toTimestampMs(b.createdAt) - toTimestampMs(a.createdAt);
  if (createdDiff !== 0) return createdDiff;
  return (a.code || a.id).localeCompare(b.code || b.id);
}

function mapInitialFilterToRequester(initialStatusFilter?: string): {
  tab: RequesterWorkOrderTabKey | null;
  subFilter: 'overdue' | 'done_this_month' | null;
} {
  if (!initialStatusFilter || initialStatusFilter === 'all') {
    return { tab: null, subFilter: null };
  }
  switch (initialStatusFilter) {
    case 'Chờ CHT xác nhận':
      return { tab: 'pending_cht', subFilter: null };
    case 'my_approval':
    case 'Chờ duyệt':
      return { tab: 'my_approval', subFilter: null };
    case 'requester_in_progress':
    case 'Mới':
    case 'Đang xử lý':
    case 'Chờ vật tư':
    case 'Cửa hàng tự xử lý':
      return { tab: 'in_progress', subFilter: null };
    case 'overdue':
      return { tab: 'in_progress', subFilter: 'overdue' };
    case 'requester_done_this_month':
      return { tab: 'done', subFilter: 'done_this_month' };
    case 'Hoàn thành':
    case 'Cửa hàng đã xử lý':
    case 'Cửa hàng từ chối':
    case 'Đã hủy':
      return { tab: 'done', subFilter: null };
    default:
      return { tab: null, subFilter: null };
  }
}

interface WorkOrderListProps {
  workOrders: WorkOrder[];
  locations: LocationItem[];
  equipmentList: EquipmentItem[];
  technicians: UserProfile[];
  allUsers?: UserProfile[];
  allowedUsers?: AllowedUser[];
  inventoryItems?: InventoryItem[];
  initialStatusFilter?: string;
  isLoading: boolean;
  onRefresh: () => void;
  onError: (msg: string) => void;
  onSuccessToast: (msg: string) => void;
}

export const WorkOrderList: React.FC<WorkOrderListProps> = ({
  workOrders,
  locations,
  equipmentList,
  technicians,
  allUsers,
  allowedUsers = [],
  inventoryItems = [],
  initialStatusFilter,
  isLoading,
  onRefresh,
  onError,
  onSuccessToast,
}) => {
  const { userProfile, isAdmin, isTechnician, isRequester, isViewer, userLocationIds } = useAuth();

  // Search and filter states
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(
    initialStatusFilter === 'unacknowledged' ||
      initialStatusFilter === 'pending' ||
      initialStatusFilter === 'overdue' ||
      initialStatusFilter === 'requester_in_progress' ||
      initialStatusFilter === 'requester_done_this_month'
      ? 'all'
      : (initialStatusFilter || 'all')
  );
  const [ackFilter, setAckFilter] = useState<string>(
    initialStatusFilter === 'unacknowledged' ? 'unacknowledged' : 'all'
  );
  const [priorityFilter, setPriorityFilter] = useState<string>('all');
  const [sourceFilter, setSourceFilter] = useState<string>('all');
  const [storeFilter, setStoreFilter] = useState<string>('all');
  const [assigneeFilter, setAssigneeFilter] = useState<string>('all');
  const [showPeriodicOrders, setShowPeriodicOrders] = useState<boolean>(false);
  const [showFiltersMobile, setShowFiltersMobile] = useState(false);

  // Admin filter state (không lưu localStorage/sessionStorage, mở trang là về mặc định)
  const [adminFilters, setAdminFilters] = useState<AdminFilterState>(() =>
    buildInitialAdminFilterState(initialStatusFilter)
  );

  // Requester (CHT) 4-tab state (null = tự chọn tab mặc định theo dữ liệu thực tế)
  const [requesterSelectedTab, setRequesterSelectedTab] =
    useState<RequesterWorkOrderTabKey | null>(
      () => mapInitialFilterToRequester(initialStatusFilter).tab
    );
  const [requesterSubFilter, setRequesterSubFilter] = useState<
    'overdue' | 'done_this_month' | null
  >(() => mapInitialFilterToRequester(initialStatusFilter).subFilter);
  const [requesterRecentSentOrder, setRequesterRecentSentOrder] =
    useState<WorkOrder | null>(null);

  // Sync status filter if navigated with filter from dashboard
  const [activeChip, setActiveChip] = useState<string>(() => initialStatusFilter || 'all');
  const [targetAssignOrder, setTargetAssignOrder] = useState<WorkOrder | null>(null);
  const [isQuickAssignOpen, setIsQuickAssignOpen] = useState(false);
  const [rejectingOrder, setRejectingOrder] = useState<WorkOrder | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [isRejecting, setIsRejecting] = useState(false);
  const [approvingOrderId, setApprovingOrderId] = useState<string | null>(null);

  React.useEffect(() => {
    const mapped = mapInitialFilterToRequester(initialStatusFilter);
    setRequesterSelectedTab(mapped.tab);
    setRequesterSubFilter(mapped.subFilter);

    if (initialStatusFilter) {
      setActiveChip(initialStatusFilter);
      if (initialStatusFilter === 'unacknowledged') {
        setAckFilter('unacknowledged');
        setStatusFilter('all');
      } else if (
        initialStatusFilter === 'pending' ||
        initialStatusFilter === 'overdue' ||
        initialStatusFilter === 'requester_in_progress' ||
        initialStatusFilter === 'requester_done_this_month'
      ) {
        setStatusFilter('all');
      } else {
        setStatusFilter(initialStatusFilter);
      }
      if (initialStatusFilter !== 'all') {
        setAdminFilters(buildInitialAdminFilterState(initialStatusFilter));
      }
    }
  }, [initialStatusFilter]);

  // Modals state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [createSource, setCreateSource] = useState<WorkOrderSource>('request');
  const [selectedWorkOrder, setSelectedWorkOrder] = useState<WorkOrder | null>(null);

  // Zalo Notification Modal state
  const [zaloTargetWorkOrder, setZaloTargetWorkOrder] = useState<WorkOrder | null>(null);
  const [zaloModalType, setZaloModalType] = useState<'assign' | 'remind'>('remind');

  // Location map for fast lookup
  const locationMap = useMemo(() => {
    const map = new Map<string, LocationItem>();
    locations.forEach((loc) => map.set(loc.id, loc));
    return map;
  }, [locations]);

  // Equipment map for fast lookup
  const equipmentMap = useMemo(() => {
    const map = new Map<string, EquipmentItem>();
    equipmentList.forEach((eq) => map.set(eq.id, eq));
    return map;
  }, [equipmentList]);

  const todayHcm = getTodayHoChiMinh();

  // Admin: Tập công việc trong phạm vi "Loại việc" đang chọn (để tính số đếm hàng đợi & tổng y)
  const adminTypeScopedOrders = useMemo(() => {
    if (!isAdmin) return [];
    if (adminFilters.orderTypes.length === 0) return [];
    return workOrders.filter((wo) => adminFilters.orderTypes.includes(getAdminOrderType(wo)));
  }, [isAdmin, workOrders, adminFilters.orderTypes]);

  // Admin: Số đếm cho từng mục hàng đợi (tính trên tập việc cùng Loại việc đang chọn, độc lập hàng đợi đang bấm)
  const adminQueueCounts = useMemo<Record<AdminQueueKey, number>>(() => {
    const counts: Record<AdminQueueKey, number> = {
      open: 0,
      my_approval: 0,
      pending_cht: 0,
      unassigned: 0,
      unacknowledged: 0,
      overdue: 0,
      scheduled: 0,
      done: 0,
    };
    if (!isAdmin) return counts;
    const keys: AdminQueueKey[] = [
      'open',
      'my_approval',
      'pending_cht',
      'unassigned',
      'unacknowledged',
      'overdue',
      'scheduled',
      'done',
    ];
    for (const wo of adminTypeScopedOrders) {
      for (const k of keys) {
        if (matchesAdminQueue(wo, k, userProfile, todayHcm)) {
          counts[k]++;
        }
      }
    }
    return counts;
  }, [isAdmin, adminTypeScopedOrders, userProfile, todayHcm]);

  // Requester: Dùng CHUNG MỘT hàm đếm getRequesterWorkOrderSummary cho 4 tab, "x việc", Tổng quan & menu
  const requesterSummary = useMemo(
    () =>
      isRequester
        ? getRequesterWorkOrderSummary({
            workOrders,
            userProfile,
            userLocationIds: userLocationIds || [],
            todayHcm,
          })
        : null,
    [isRequester, workOrders, userProfile, userLocationIds, todayHcm]
  );

  // Tab mặc định khi mở trang của requester:
  // "Chờ tôi xác nhận" nếu có việc -> "Chờ nghiệm thu" nếu có việc -> "Đang xử lý"
  const activeRequesterTab: RequesterWorkOrderTabKey = useMemo(() => {
    if (requesterSelectedTab) return requesterSelectedTab;
    if (!requesterSummary) return 'in_progress';
    if (requesterSummary.counts.pending_cht > 0) return 'pending_cht';
    if (requesterSummary.counts.my_approval > 0) return 'my_approval';
    return 'in_progress';
  }, [requesterSelectedTab, requesterSummary]);

  // Filtered work orders according to user role and active filters
  const filteredWorkOrders = useMemo(() => {
    // =========================================================================
    // LUỒNG LỌC & SẮP XẾP DÀNH RIÊNG CHO ADMIN
    // =========================================================================
    if (isAdmin) {
      const { mondayYmd, sundayYmd } = getHcmWeekRange(todayHcm);
      const currentMonthPrefix = todayHcm.slice(0, 7);
      const queryNorm = adminFilters.searchTerm.trim()
        ? normalizeVietnamese(adminFilters.searchTerm)
        : '';
      const explicitlySelectedExcludedStatus = adminFilters.statuses.some(
        (st) => st === 'Cửa hàng từ chối' || st === 'Đã hủy'
      );

      const matched = adminTypeScopedOrders.filter((wo) => {
        // 1. Hàng đợi (nếu admin chủ động tick 'Cửa hàng từ chối' hoặc 'Đã hủy' ở bộ lọc Trạng thái
        // khi đang đứng ở hàng đợi 'Đang mở' / 'Đã xong' thì cho phép đi qua để xem được các việc này)
        const inQueue = matchesAdminQueue(wo, adminFilters.queue, userProfile, todayHcm);
        if (!inQueue) {
          const allowExplicitExcluded =
            explicitlySelectedExcludedStatus &&
            (adminFilters.queue === 'open' || adminFilters.queue === 'done') &&
            matchesAdminStatusList(wo, adminFilters.statuses) &&
            (wo.status === 'Cửa hàng từ chối' ||
              (wo.status as string) === 'Bị từ chối' ||
              wo.status === 'Đã hủy');
          if (!allowExplicitExcluded) return false;
        }

        // 2. Trạng thái (chọn nhiều)
        if (!matchesAdminStatusList(wo, adminFilters.statuses)) {
          return false;
        }

        // 3. Cơ sở (tương đương ô "Cửa hàng yêu cầu" cũ: khớp locationId hoặc requestingStoreId)
        if (adminFilters.locationId !== 'all') {
          if (
            wo.locationId !== adminFilters.locationId &&
            wo.requestingStoreId !== adminFilters.locationId
          ) {
            return false;
          }
        }

        // 4. Nguồn
        if (adminFilters.source !== 'all') {
          if (adminFilters.source === 'store_request') {
            if (!(wo.source === 'request' && wo.createdByRole !== 'storeStaff')) return false;
          } else if (adminFilters.source === 'store_staff') {
            if (wo.createdByRole !== 'storeStaff') return false;
          } else if (adminFilters.source === 'ktv_self') {
            if (!wo.selfCreated) return false;
          } else if (adminFilters.source === 'system') {
            const isSystem =
              isPeriodicMaintenanceOrder(wo) ||
              (Boolean(wo.planId) && !isFailedChecklistChildOrder(wo));
            if (!isSystem) return false;
          }
        }

        // 5. Ưu tiên
        if (adminFilters.priority !== 'all' && wo.priority !== adminFilters.priority) {
          return false;
        }

        // 6. Người phụ trách (giữ nguyên các lựa chọn hiện có)
        if (adminFilters.assignee === 'unassigned') {
          if (!isWorkOrderUnassigned(wo)) {
            return false;
          }
        } else if (adminFilters.assignee === 'my_tasks') {
          if (!isWorkOrderAssignedTo(wo, userProfile?.uid)) return false;
        } else if (adminFilters.assignee === 'team') {
          if (wo.assigneeType !== 'team') return false;
        } else if (adminFilters.assignee === 'multiple') {
          if (wo.assigneeType !== 'multiple') return false;
        } else if (adminFilters.assignee !== 'all') {
          if (
            !isWorkOrderAssignedTo(wo, adminFilters.assignee) &&
            wo.assigneeId !== adminFilters.assignee
          ) {
            return false;
          }
        }

        // 7. Thời gian (theo HẠN hoàn thành, múi giờ Asia/Ho_Chi_Minh; việc không có hạn KHÔNG hiện khi bật lọc)
        if (adminFilters.timeFilter !== 'all') {
          const dueYmd = getWorkOrderDueYmd(wo.dueDate);
          if (!dueYmd) return false;
          if (adminFilters.timeFilter === 'today') {
            if (dueYmd !== todayHcm) return false;
          } else if (adminFilters.timeFilter === 'this_week') {
            if (dueYmd < mondayYmd || dueYmd > sundayYmd) return false;
          } else if (adminFilters.timeFilter === 'this_month') {
            if (dueYmd.slice(0, 7) !== currentMonthPrefix) return false;
          } else if (adminFilters.timeFilter === 'overdue') {
            if (!isWorkOrderOverdue(wo, todayHcm)) return false;
          } else if (adminFilters.timeFilter === 'custom') {
            if (adminFilters.dateFrom && dueYmd < adminFilters.dateFrom) return false;
            if (adminFilters.dateTo && dueYmd > adminFilters.dateTo) return false;
          }
        }

        // 8. Tìm kiếm (giữ nguyên: mã, tên sự cố, mô tả, thiết bị, vị trí, cửa hàng)
        if (queryNorm) {
          const codeMatch = normalizeVietnamese(wo.code).includes(queryNorm);
          const titleMatch = normalizeVietnamese(wo.title).includes(queryNorm);
          const descMatch = normalizeVietnamese(wo.description).includes(queryNorm);
          const loc = locationMap.get(wo.locationId);
          const locMatch = loc ? normalizeVietnamese(loc.name).includes(queryNorm) : false;
          const storeMatch = wo.requestingStoreName
            ? normalizeVietnamese(wo.requestingStoreName).includes(queryNorm)
            : false;
          const originMatch = normalizeVietnamese(getWorkOrderOrigin(wo)).includes(queryNorm);
          const eq = wo.equipmentId ? equipmentMap.get(wo.equipmentId) : null;
          const eqMatch = eq
            ? normalizeVietnamese(eq.name).includes(queryNorm) ||
              normalizeVietnamese(eq.code).includes(queryNorm)
            : false;
          if (
            !(
              codeMatch ||
              titleMatch ||
              descMatch ||
              locMatch ||
              storeMatch ||
              originMatch ||
              eqMatch
            )
          ) {
            return false;
          }
        }

        return true;
      });

      // Sắp xếp cho Admin
      const sorted = [...matched];

      const toTimestampMs = (val?: unknown): number => {
        if (!val) return 0;
        if (val instanceof Date) {
          const ms = val.getTime();
          return Number.isNaN(ms) ? 0 : ms;
        }
        if (typeof val === 'object' && val !== null) {
          const maybeTs = val as { toDate?: () => Date; seconds?: number };
          if (typeof maybeTs.toDate === 'function') {
            const ms = maybeTs.toDate().getTime();
            return Number.isNaN(ms) ? 0 : ms;
          }
          if (typeof maybeTs.seconds === 'number') {
            return maybeTs.seconds * 1000;
          }
        }
        if (typeof val === 'string') {
          const ms = new Date(val).getTime();
          return Number.isNaN(ms) ? 0 : ms;
        }
        if (typeof val === 'number') {
          return Number.isNaN(val) ? 0 : val;
        }
        return 0;
      };

      // Chuẩn hóa ngày hạn theo lịch Asia/Ho_Chi_Minh thành số UTC-midnight (ms) để so sánh tăng dần chính xác;
      // việc không có hạn trả về Infinity để luôn xếp cuối.
      const getDueDayMs = (dueDate?: unknown): number => {
        if (!dueDate) return Infinity;
        if (typeof dueDate === 'string') {
          const trimmed = dueDate.trim();
          if (!trimmed) return Infinity;
          // YYYY-MM-DD hoặc YYYY-MM-DDTHH:mm(:ss) không kèm Z/offset -> lấy đúng ngày lịch
          const plainYmd = /^(\d{4})-(\d{2})-(\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?$/.exec(trimmed);
          if (plainYmd) {
            return Date.UTC(Number(plainYmd[1]), Number(plainYmd[2]) - 1, Number(plainYmd[3]));
          }
          // DD/MM/YYYY
          const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
          if (dmy) {
            return Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
          }
        }
        const rawMs = toTimestampMs(dueDate);
        if (!rawMs) return Infinity;
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Asia/Ho_Chi_Minh',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(new Date(rawMs));
        const y = Number(parts.find((p) => p.type === 'year')?.value);
        const m = Number(parts.find((p) => p.type === 'month')?.value);
        const d = Number(parts.find((p) => p.type === 'day')?.value);
        if (!y || !m || !d) return Infinity;
        return Date.UTC(y, m - 1, d);
      };

      const getCreatedMs = (wo: WorkOrder) => toTimestampMs(wo.createdAt);

      const getCompletedMs = (wo: WorkOrder) => {
        const isStoreSelfDone = wo.status === 'Cửa hàng đã xử lý';
        const raw = isStoreSelfDone
          ? wo.selfHandledAt || wo.completedAt || wo.updatedAt || wo.createdAt
          : wo.completedAt || wo.selfHandledAt || wo.updatedAt || wo.createdAt;
        return toTimestampMs(raw);
      };

      // Hạn gần nhất: hạn tăng dần (hạn sớm nhất/quá hạn lên trên cùng, hạn xa nhất ở dưới, không hạn xếp cuối).
      // Cùng hạn (hoặc cùng không hạn): việc tạo trước đứng trước.
      const compareDueAsc = (a: WorkOrder, b: WorkOrder) => {
        const dueA = getDueDayMs(a.dueDate);
        const dueB = getDueDayMs(b.dueDate);
        if (dueA !== dueB) {
          if (dueA === Infinity) return 1;
          if (dueB === Infinity) return -1;
          return dueA - dueB;
        }
        const createdDiff = getCreatedMs(a) - getCreatedMs(b);
        if (createdDiff !== 0) return createdDiff;
        return (a.code || a.id).localeCompare(b.code || b.id);
      };

      // Xong gần nhất (mặc định của hàng đợi "Đã xong"): ngày hoàn thành mới nhất lên trước.
      const compareCompletedDesc = (a: WorkOrder, b: WorkOrder) => {
        const doneDiff = getCompletedMs(b) - getCompletedMs(a);
        if (doneDiff !== 0) return doneDiff;
        const createdDiff = getCreatedMs(b) - getCreatedMs(a);
        if (createdDiff !== 0) return createdDiff;
        return (a.code || a.id).localeCompare(b.code || b.id);
      };

      const effectiveSortBy =
        adminFilters.queue === 'done' && adminFilters.sortBy === 'due_asc'
          ? 'completed_desc'
          : adminFilters.queue !== 'done' && adminFilters.sortBy === 'completed_desc'
          ? 'due_asc'
          : adminFilters.sortBy;

      if (effectiveSortBy === 'completed_desc') {
        sorted.sort(compareCompletedDesc);
      } else if (effectiveSortBy === 'due_asc') {
        sorted.sort(compareDueAsc);
      } else if (effectiveSortBy === 'created_desc') {
        sorted.sort((a, b) => getCreatedMs(b) - getCreatedMs(a));
      } else if (effectiveSortBy === 'priority') {
        sorted.sort((a, b) => {
          const rankA = ADMIN_PRIORITY_RANK[a.priority] ?? 4;
          const rankB = ADMIN_PRIORITY_RANK[b.priority] ?? 4;
          if (rankA !== rankB) return rankA - rankB;
          return adminFilters.queue === 'done'
            ? compareCompletedDesc(a, b)
            : compareDueAsc(a, b);
        });
      }

      return sorted;
    }

    // =========================================================================
    // LUỒNG LỌC & SẮP XẾP DÀNH RIÊNG CHO REQUESTER (CỬA HÀNG TRƯỞNG) — 4 TAB
    // =========================================================================
    if (isRequester && requesterSummary) {
      const currentMonthHcm = todayHcm.slice(0, 7);
      const queryNorm = searchTerm.trim() ? normalizeVietnamese(searchTerm) : '';

      const baseList = requesterSummary.tabs[activeRequesterTab] || [];
      const matched = baseList.filter((wo) => {
        if (requesterSubFilter === 'overdue' && !isWorkOrderOverdue(wo, todayHcm)) {
          return false;
        }
        if (
          requesterSubFilter === 'done_this_month' &&
          !isOrderCompletedInMonthHcm(wo, currentMonthHcm)
        ) {
          return false;
        }

        if (queryNorm) {
          const codeMatch = normalizeVietnamese(wo.code).includes(queryNorm);
          const titleMatch = normalizeVietnamese(wo.title).includes(queryNorm);
          const descMatch = normalizeVietnamese(wo.description).includes(queryNorm);
          const loc = locationMap.get(wo.locationId);
          const locMatch = loc ? normalizeVietnamese(loc.name).includes(queryNorm) : false;
          const storeMatch = wo.requestingStoreName
            ? normalizeVietnamese(wo.requestingStoreName).includes(queryNorm)
            : false;
          const originMatch = normalizeVietnamese(getWorkOrderOrigin(wo)).includes(queryNorm);
          const eq = wo.equipmentId ? equipmentMap.get(wo.equipmentId) : null;
          const eqMatch = eq
            ? normalizeVietnamese(eq.name).includes(queryNorm) ||
              normalizeVietnamese(eq.code).includes(queryNorm)
            : false;
          if (
            !(
              codeMatch ||
              titleMatch ||
              descMatch ||
              locMatch ||
              storeMatch ||
              originMatch ||
              eqMatch
            )
          ) {
            return false;
          }
        }

        return true;
      });

      const sorted = [...matched];
      if (activeRequesterTab === 'done') {
        sorted.sort(compareRequesterDoneDesc);
      } else {
        sorted.sort(compareWorkOrdersDueAsc);
      }
      return sorted;
    }

    // =========================================================================
    // LUỒNG LỌC GIỮ NGUYÊN 100% CHO CÁC VAI TRÒ KHÁC (KTV, VIEWER)
    // =========================================================================
    return workOrders.filter((wo) => {
      // 1. Role-based view constraint: Requesters see their own requests OR requests for their assigned locations
      if (isRequester) {
        const isAuthor = wo.requesterId === userProfile?.uid;
        const isAssignedLoc = Boolean(
          userLocationIds &&
          ((wo.locationId && userLocationIds.includes(wo.locationId)) ||
           (wo.requestingStoreId && userLocationIds.includes(wo.requestingStoreId)))
        );
        if (!isAuthor && !isAssignedLoc) {
          return false;
        }
      }

      // 1-tech. Kỹ thuật viên không nhìn thấy các việc thuộc trạng thái cửa hàng / đã dừng
      if (isTechnician && !isAdmin && isStoreNonTechStatus(wo.status)) {
        return false;
      }

      // 1a. Mặc định ẩn phiếu định kỳ Bảo dưỡng & An toàn (việc con <mã>_item<n> vẫn hiện như việc thường)
      if (!showPeriodicOrders && isPeriodicMaintenanceOrder(wo)) {
        return false;
      }

      // 1a-scheduled. Việc hẹn trước KHÔNG hiện trong danh sách mặc định; chỉ hiện khi chọn bộ lọc "Sắp tới"
      const scheduled = isScheduledJob(wo, todayHcm);
      const isViewingUpcoming = activeChip === 'upcoming' || statusFilter === 'upcoming';
      if (isViewingUpcoming) {
        if (!scheduled) return false;
      } else if (scheduled) {
        return false;
      }

      // 1b. Mobile Quick Chip Filter & Status shortcuts
      if (
        (activeChip === 'pending' || statusFilter === 'pending') &&
        (isWorkOrderCompleted(wo) || isStoreTerminalStatus(wo.status))
      ) {
        return false;
      }
      if (activeChip === 'my_approval' || statusFilter === 'my_approval') {
        if (!(wo.status === 'Chờ duyệt' && canUserApproveWorkOrder(wo, userProfile))) return false;
      }
      if (activeChip === 'Chờ CHT xác nhận' && wo.status !== 'Chờ CHT xác nhận') return false;
      if (
        activeChip === 'Cửa hàng tự xử lý' &&
        wo.status !== 'Cửa hàng tự xử lý' &&
        (wo.status as string) !== 'Cửa hàng đang tự xử lý'
      ) {
        return false;
      }
      if (activeChip === 'Mới' && wo.status !== 'Mới') return false;
      if (
        activeChip === 'unassigned' &&
        (!isWorkOrderUnassigned(wo) ||
          isWorkOrderCompleted(wo) ||
          isStoreNonTechStatus(wo.status))
      ) {
        return false;
      }
      if (
        activeChip === 'unacknowledged' &&
        (isWorkOrderUnassigned(wo) ||
          wo.acknowledged !== false ||
          isWorkOrderCompleted(wo) ||
          isStoreTerminalStatus(wo.status))
      ) {
        return false;
      }
      if (activeChip === 'Đang xử lý' && wo.status !== 'Đang xử lý') return false;
      if (activeChip === 'requester_in_progress' && !isRequesterInProgressOrder(wo)) return false;
      if (activeChip === 'Chờ duyệt' && wo.status !== 'Chờ duyệt') return false;
      if (activeChip === 'Hoàn thành' && !isWorkOrderCompleted(wo)) return false;
      if (
        activeChip === 'requester_done_this_month' &&
        !isOrderCompletedInMonthHcm(wo, todayHcm.slice(0, 7))
      ) {
        return false;
      }
      if (activeChip === 'self_created' && getWorkOrderOrigin(wo) !== 'KTV tự tạo') return false;
      if (activeChip === 'overdue' || statusFilter === 'overdue') {
        if (!isWorkOrderOverdue(wo, todayHcm)) return false;
      }

      // 2. Status filter
      if (
        statusFilter !== 'all' &&
        statusFilter !== 'pending' &&
        statusFilter !== 'overdue' &&
        statusFilter !== 'upcoming' &&
        statusFilter !== 'my_approval'
      ) {
        if (statusFilter === 'Hoàn thành') {
          if (!isWorkOrderCompleted(wo)) return false;
        } else if (statusFilter === 'Cửa hàng tự xử lý') {
          if (
            wo.status !== 'Cửa hàng tự xử lý' &&
            (wo.status as string) !== 'Cửa hàng đang tự xử lý'
          ) {
            return false;
          }
        } else if (statusFilter === 'Cửa hàng từ chối') {
          if (
            wo.status !== 'Cửa hàng từ chối' &&
            (wo.status as string) !== 'Bị từ chối'
          ) {
            return false;
          }
        } else if (wo.status !== statusFilter) {
          return false;
        }
      }

      // 3. Priority filter
      if (priorityFilter !== 'all' && wo.priority !== priorityFilter) {
        return false;
      }

      // 4. Source / Request Origin filter
      if (sourceFilter !== 'all') {
        const origin = getWorkOrderOrigin(wo);
        if (sourceFilter === 'KTV tự tạo' && origin !== 'KTV tự tạo') return false;
        if (sourceFilter === 'Cửa hàng yêu cầu' && origin !== 'Cửa hàng yêu cầu') return false;
        if (sourceFilter === 'Chưa phân loại' && origin !== 'Chưa phân loại') return false;
        if (sourceFilter === 'self_created' && !wo.selfCreated) return false;
      }

      // 4b. Store filter
      if (storeFilter !== 'all') {
        if (wo.requestingStoreId !== storeFilter && wo.locationId !== storeFilter) {
          return false;
        }
      }

      // 5. Assignee filter
      if (assigneeFilter === 'unassigned') {
        if (!isWorkOrderUnassigned(wo)) return false;
      } else if (assigneeFilter === 'my_tasks') {
        if (!isWorkOrderAssignedTo(wo, userProfile?.uid)) return false;
      } else if (assigneeFilter === 'team') {
        if (wo.assigneeType !== 'team') return false;
      } else if (assigneeFilter === 'multiple') {
        if (wo.assigneeType !== 'multiple') return false;
      } else if (assigneeFilter !== 'all') {
        if (!isWorkOrderAssignedTo(wo, assigneeFilter) && wo.assigneeId !== assigneeFilter) return false;
      }

      // 5b. Acknowledgment filter
      if (ackFilter === 'unacknowledged') {
        if (isWorkOrderUnassigned(wo) || wo.acknowledged !== false) return false;
      } else if (ackFilter === 'acknowledged') {
        if (isWorkOrderUnassigned(wo) || wo.acknowledged === false) return false;
      }

      // 6. Search term filter with Vietnamese diacritics tolerance
      if (searchTerm.trim()) {
        const queryNorm = normalizeVietnamese(searchTerm);
        const codeMatch = normalizeVietnamese(wo.code).includes(queryNorm);
        const titleMatch = normalizeVietnamese(wo.title).includes(queryNorm);
        const descMatch = normalizeVietnamese(wo.description).includes(queryNorm);
        const loc = locationMap.get(wo.locationId);
        const locMatch = loc ? normalizeVietnamese(loc.name).includes(queryNorm) : false;
        const storeMatch = wo.requestingStoreName ? normalizeVietnamese(wo.requestingStoreName).includes(queryNorm) : false;
        const originMatch = normalizeVietnamese(getWorkOrderOrigin(wo)).includes(queryNorm);
        const eq = wo.equipmentId ? equipmentMap.get(wo.equipmentId) : null;
        const eqMatch = eq
          ? normalizeVietnamese(eq.name).includes(queryNorm) || normalizeVietnamese(eq.code).includes(queryNorm)
          : false;

        return codeMatch || titleMatch || descMatch || locMatch || storeMatch || originMatch || eqMatch;
      }

      return true;
    });
  }, [
    isAdmin,
    adminTypeScopedOrders,
    adminFilters,
    todayHcm,
    workOrders,
    isRequester,
    requesterSummary,
    activeRequesterTab,
    requesterSubFilter,
    isTechnician,
    userLocationIds,
    userProfile,
    activeChip,
    statusFilter,
    ackFilter,
    priorityFilter,
    sourceFilter,
    storeFilter,
    assigneeFilter,
    showPeriodicOrders,
    searchTerm,
    locationMap,
    equipmentMap,
  ]);

  // Pagination for high performance with 1,000+ work orders
  const [currentPage, setCurrentPage] = useState(1);
  const pageSize = 12;

  // Reset page when filters change
  React.useEffect(() => {
    setCurrentPage(1);
  }, [
    adminFilters,
    activeRequesterTab,
    requesterSubFilter,
    searchTerm,
    activeChip,
    statusFilter,
    ackFilter,
    priorityFilter,
    sourceFilter,
    storeFilter,
    assigneeFilter,
    showPeriodicOrders,
  ]);

  const totalPages = Math.ceil(filteredWorkOrders.length / pageSize) || 1;
  const paginatedWorkOrders = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredWorkOrders.slice(start, start + pageSize);
  }, [filteredWorkOrders, currentPage]);

  const openCreateRequest = () => {
    setCreateSource('request');
    setIsCreateModalOpen(true);
  };

  const openCreateInternal = () => {
    setCreateSource('internal');
    setIsCreateModalOpen(true);
  };

  const resetFilters = () => {
    if (isAdmin) {
      setAdminFilters({
        ...DEFAULT_ADMIN_FILTER_STATE,
        statuses: [],
        orderTypes: [...DEFAULT_ADMIN_FILTER_STATE.orderTypes],
      });
      return;
    }
    if (isRequester) {
      setSearchTerm('');
      setRequesterSubFilter(null);
      return;
    }
    setActiveChip('all');
    setStatusFilter('all');
    setAckFilter('all');
    setPriorityFilter('all');
    setSourceFilter('all');
    setStoreFilter('all');
    setAssigneeFilter('all');
    setShowPeriodicOrders(false);
    setSearchTerm('');
  };

  const handleQuickApproveCompleted = async (e: React.MouseEvent, wo: WorkOrder) => {
    e.stopPropagation();
    if (!userProfile || !canUserApproveWorkOrder(wo, userProfile)) return;
    try {
      setApprovingOrderId(wo.id);
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'workOrders', wo.id), {
        status: 'Hoàn thành',
        approvedBy: userProfile.uid,
        approvedByName: userProfile.displayName,
        approvedAt: now,
        completedAt: now,
        updatedAt: now,
      });
      await addDoc(collection(db, 'workOrderHistory'), {
        workOrderId: wo.id,
        actorId: userProfile.uid,
        actorName: userProfile.displayName,
        action: 'Nghiệm thu hoàn thành công việc',
        details: `${userProfile.displayName} đã nghiệm thu hoàn thành công việc`,
        timestamp: now,
      });
      triggerPushNotification('approved', wo.id, {
        actorName: userProfile.displayName,
        changes: 'đã nghiệm thu hoàn thành công việc',
      });
      if ((wo.planId || wo.planType) && wo.locationId) {
        const locName = locations.find((l) => l.id === wo.locationId)?.name || '';
        triggerPpmDonePush({
          workOrderId: wo.id,
          workOrderCode: wo.code,
          workOrderTitle: wo.title,
          locationId: wo.locationId,
          locationName: locName,
          planType: wo.planType === 'safety' ? 'safety' : 'maintenance',
          hasChecklistSummary: Boolean(wo.checklistSummary),
          failCount: wo.checklistSummary?.failCount ?? 0,
          actorName: userProfile.displayName,
        });
      }
      onSuccessToast(`Đã nghiệm thu hoàn thành công việc ${wo.code}`);
      onRefresh();
    } catch (err) {
      console.error(err);
      onError('Không thể nghiệm thu công việc');
    } finally {
      setApprovingOrderId(null);
    }
  };

  const handleConfirmReject = async () => {
    if (!rejectingOrder || !userProfile) return;
    if (!rejectReason.trim()) {
      onError('Vui lòng nhập lý do từ chối yêu cầu');
      return;
    }

    try {
      setIsRejecting(true);
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'workOrders', rejectingOrder.id), {
        status: 'Hoàn thành',
        completedAt: now,
        updatedAt: now,
        canceledReason: rejectReason.trim(),
        costNote: `[TỪ CHỐI]: ${rejectReason.trim()}`,
      });

      await addDoc(collection(db, 'workOrderHistory'), {
        workOrderId: rejectingOrder.id,
        actorId: userProfile.uid,
        actorName: userProfile.displayName,
        action: 'Từ chối yêu cầu',
        details: `Lý do: ${rejectReason.trim()}`,
        timestamp: now,
      });
      triggerPushNotification('status_changed', rejectingOrder.id, {
        actorName: userProfile.displayName,
        newStatus: 'Hoàn thành',
        changes: `từ chối yêu cầu: ${rejectReason.trim()}`,
      });

      onSuccessToast(`Đã từ chối yêu cầu ${rejectingOrder.code}`);
      setRejectingOrder(null);
      setRejectReason('');
      onRefresh();
    } catch (err) {
      console.error(err);
      onError('Lỗi khi từ chối yêu cầu');
    } finally {
      setIsRejecting(false);
    }
  };

  const hasActiveFilters = isAdmin
    ? hasAnyNonDefaultAdminFilter(adminFilters)
    : isRequester
    ? Boolean(searchTerm.trim() || requesterSubFilter)
    : statusFilter !== 'all' ||
      ackFilter !== 'all' ||
      priorityFilter !== 'all' ||
      sourceFilter !== 'all' ||
      storeFilter !== 'all' ||
      assigneeFilter !== 'all' ||
      searchTerm !== '';

  return (
    <div
      className={`space-y-4 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 ${
        isRequester ? 'pb-24 md:pb-8 overflow-x-hidden' : ''
      }`}
    >
      {/* Top Action Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight flex items-center gap-2 flex-wrap">
            <span>Danh sách công việc</span>
            <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-blue-100 text-blue-800">
              {isAdmin
                ? countStandardWorkOrders(workOrders)
                : isRequester && requesterSummary
                ? requesterSummary.totalInTabs
                : filteredWorkOrders.length}{' '}
              việc
            </span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {isRequester
              ? 'Theo dõi và quản lý các yêu cầu sửa chữa cơ sở vật chất của bạn'
              : 'Điều phối, thực hiện bảo trì và cập nhật trạng thái sự cố kỹ thuật'}
          </p>
        </div>

        {/* Action Buttons: Big & Touch Friendly */}
        <div className="flex items-center gap-2 flex-wrap">
          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setTargetAssignOrder(null);
                setIsQuickAssignOpen(true);
              }}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 active:scale-95 text-white rounded-xl text-sm font-bold shadow-md shadow-amber-500/20 transition-all touch-manipulation cursor-pointer"
              title="Tạo việc nhanh và giao việc ngay cho kỹ thuật viên"
            >
              <Zap className="w-5 h-5 text-amber-200" />
              <span>Tạo việc nhanh</span>
            </button>
          )}

          {!isViewer && (
            <button
              type="button"
              onClick={openCreateRequest}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white rounded-xl text-sm font-bold shadow-md shadow-blue-500/20 active:scale-95 transition-all touch-manipulation"
            >
              <Plus className="w-5 h-5" />
              <span>Gửi yêu cầu sửa chữa</span>
            </button>
          )}

          {(isAdmin || isTechnician) && (
            <button
              type="button"
              onClick={openCreateInternal}
              className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-3 bg-slate-900 hover:bg-slate-800 active:bg-slate-950 text-white rounded-xl text-sm font-bold shadow-sm active:scale-95 transition-all touch-manipulation"
            >
              <Wrench className="w-4 h-4 text-blue-400" />
              <span>Tạo việc nội bộ</span>
            </button>
          )}

          <button
            onClick={onRefresh}
            title="Tải lại dữ liệu"
            className="p-3 text-slate-600 bg-white hover:bg-slate-100 rounded-xl border border-slate-200 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin text-blue-600' : ''}`} />
          </button>
        </div>
      </div>

      {/* Khối xử lý việc nhân viên cửa hàng báo (CHỈ hiển thị riêng cho Admin; CHT dùng tab "Chờ tôi xác nhận") */}
      {isAdmin && (
        <StoreTriageSection
          workOrders={workOrders}
          locations={locations}
          equipment={equipmentList}
          isAdmin={isAdmin}
          isRequester={false}
          userLocationIds={userLocationIds || []}
          onSelectOrder={(wo) => setSelectedWorkOrder(wo)}
          onSuccessToast={onSuccessToast}
          onErrorToast={onError}
        />
      )}

      {/* Banner nhắc Gửi qua Zalo ngay sau khi CHT bấm "Gửi kỹ thuật" trong tab Chờ tôi xác nhận */}
      {isRequester && requesterRecentSentOrder && (
        <div className="p-3.5 sm:p-4 rounded-2xl bg-blue-50 border-2 border-blue-300 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-start gap-2.5 min-w-0">
            <CheckCircle2 className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-black text-blue-950">
                Đã gửi phiếu <span className="font-mono">{requesterRecentSentOrder.code}</span> sang phòng kỹ thuật!
              </div>
              <p className="text-[11px] text-blue-800 mt-0.5">
                Thông báo đẩy đã được gửi. Bạn có thể gửi nhanh tin nhắn qua Zalo để kỹ thuật nắm thông tin ngay.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setZaloTargetWorkOrder(requesterRecentSentOrder);
                setZaloModalType('assign');
              }}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Gửi qua Zalo</span>
            </button>
            <button
              type="button"
              onClick={() => setRequesterRecentSentOrder(null)}
              className="min-h-[40px] px-2.5 py-2 rounded-xl bg-white border border-blue-200 text-slate-500 hover:text-slate-700 text-xs font-bold cursor-pointer"
              title="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Search & Filter Bar */}
      {isAdmin ? (
        <AdminWorkOrderFilterBar
          filters={adminFilters}
          onChange={setAdminFilters}
          onReset={resetFilters}
          queueCounts={adminQueueCounts}
          shownCount={filteredWorkOrders.length}
          scopedTotalCount={adminTypeScopedOrders.length}
          locations={locations}
          technicians={technicians}
        />
      ) : isRequester && requesterSummary ? (
        <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
          {/* Ô tìm kiếm */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm theo mã CV, tên sự cố, thiết bị, vị trí..."
              className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-slate-50/50"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="Xóa tìm kiếm"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* 4 TAB có số đếm (2x2 trên điện thoại 360-430px để không tràn ngang, 4 cột trên desktop) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" role="tablist">
            {(
              [
                {
                  key: 'pending_cht' as RequesterWorkOrderTabKey,
                  label: 'Chờ tôi xác nhận',
                  count: requesterSummary.counts.pending_cht,
                  accent: 'rose',
                },
                {
                  key: 'in_progress' as RequesterWorkOrderTabKey,
                  label: 'Đang xử lý',
                  count: requesterSummary.counts.in_progress,
                  accent: 'blue',
                },
                {
                  key: 'my_approval' as RequesterWorkOrderTabKey,
                  label: 'Chờ nghiệm thu',
                  count: requesterSummary.counts.my_approval,
                  accent: 'orange',
                },
                {
                  key: 'done' as RequesterWorkOrderTabKey,
                  label: 'Đã xong',
                  count: requesterSummary.counts.done,
                  accent: 'slate',
                },
              ] as const
            ).map((tab) => {
              const isSelected = activeRequesterTab === tab.key;
              const badgeClasses = isSelected
                ? 'bg-white/20 text-white'
                : tab.count > 0 && tab.accent === 'rose'
                ? 'bg-rose-600 text-white'
                : tab.count > 0 && tab.accent === 'orange'
                ? 'bg-orange-500 text-white'
                : 'bg-slate-200/80 text-slate-700';

              const buttonClasses = isSelected
                ? tab.accent === 'rose' && tab.count > 0
                  ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                  : 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : tab.accent === 'rose' && tab.count > 0
                ? 'bg-rose-50/70 text-rose-900 border-rose-200 hover:bg-rose-100/70'
                : 'bg-slate-50/80 text-slate-700 border-slate-200 hover:bg-slate-100';

              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => {
                    setRequesterSelectedTab(tab.key);
                    setRequesterSubFilter(null);
                  }}
                  className={`min-h-[44px] px-2.5 sm:px-3 py-2 rounded-xl border text-xs font-bold flex items-center justify-between gap-1.5 transition-all touch-manipulation cursor-pointer min-w-0 ${buttonClasses}`}
                >
                  <span className="truncate text-left leading-tight">{tab.label}</span>
                  <span
                    className={`shrink-0 px-1.5 py-0.5 min-w-[22px] text-center rounded-full text-[11px] font-black leading-none ${badgeClasses}`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Ghi chú lọc nhanh khi đi từ ô Trễ hạn / Hoàn thành tháng này trên trang Tổng quan */}
          {requesterSubFilter && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <span className="font-semibold truncate">
                {requesterSubFilter === 'overdue'
                  ? 'Đang xem riêng các việc trễ hạn'
                  : 'Đang xem riêng việc đã hoàn thành trong tháng này'}
              </span>
              <button
                type="button"
                onClick={() => setRequesterSubFilter(null)}
                className="shrink-0 font-bold text-blue-700 hover:underline cursor-pointer"
              >
                Xem cả tab
              </button>
            </div>
          )}
        </div>
      ) : (
      <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm theo mã CV, tên sự cố, thiết bị, vị trí..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-slate-50/50"
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <button
            onClick={() => setShowFiltersMobile(!showFiltersMobile)}
            className={`sm:hidden p-2.5 rounded-xl border transition-colors flex items-center gap-1.5 text-xs font-semibold ${
              hasActiveFilters
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Bộ lọc</span>
          </button>
        </div>

        {/* Quick Filter Chips */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pt-1 text-xs">
          {[
            { id: 'all', label: 'Tất cả' },
            ...(isRequester && activeChip === 'requester_in_progress'
              ? [{ id: 'requester_in_progress', label: 'Đang xử lý (KT / tự xử lý)' }]
              : []),
            ...(isRequester && activeChip === 'requester_done_this_month'
              ? [{ id: 'requester_done_this_month', label: 'Hoàn thành tháng này' }]
              : []),
            ...(isAdmin || isRequester ? [{ id: 'my_approval', label: 'Chờ tôi nghiệm thu' }] : []),
            ...(isAdmin || isRequester
              ? [
                  { id: 'Chờ CHT xác nhận', label: getWorkOrderStatusLabel('Chờ CHT xác nhận') },
                  { id: 'Cửa hàng tự xử lý', label: getWorkOrderStatusLabel('Cửa hàng tự xử lý') },
                ]
              : []),
            { id: 'pending', label: 'Chưa xong' },
            { id: 'Mới', label: getWorkOrderStatusLabel('Mới') },
            { id: 'unassigned', label: 'Chưa giao' },
            { id: 'unacknowledged', label: 'Chưa nhận' },
            { id: 'Đang xử lý', label: getWorkOrderStatusLabel('Đang xử lý') },
            { id: 'Chờ duyệt', label: getWorkOrderStatusLabel('Chờ duyệt') },
            { id: 'self_created', label: 'KTV tự tạo' },
            { id: 'overdue', label: 'Quá hạn' },
            { id: 'upcoming', label: 'Sắp tới' },
            { id: 'Hoàn thành', label: getWorkOrderStatusLabel('Hoàn thành') },
          ].map((chip) => {
            const isSelected = activeChip === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  setActiveChip(chip.id);
                  setStatusFilter('all');
                  setAckFilter('all');
                  setAssigneeFilter('all');
                }}
                className={`min-h-[40px] px-3.5 py-1.5 rounded-full font-bold whitespace-nowrap transition-all touch-manipulation text-xs ${
                  isSelected
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70 border border-slate-200/60'
                }`}
              >
                {chip.label}
              </button>
            );
          })}
        </div>

        {/* Toggle hiện cả phiếu bảo dưỡng & an toàn (mặc định tắt) */}
        <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
          <button
            type="button"
            role="switch"
            aria-checked={showPeriodicOrders}
            onClick={() => setShowPeriodicOrders((prev) => !prev)}
            className="inline-flex items-center gap-2.5 min-h-[36px] px-1 py-1 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer touch-manipulation"
          >
            <span
              className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                showPeriodicOrders ? 'bg-blue-600' : 'bg-slate-300'
              }`}
            >
              <span
                className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition-transform ${
                  showPeriodicOrders ? 'translate-x-4' : 'translate-x-1'
                }`}
              />
            </span>
            <span className="text-xs font-semibold text-slate-700 select-none">
              Hiện cả phiếu bảo dưỡng &amp; an toàn
            </span>
          </button>
        </div>

        {/* Filter Dropdowns (Visible on desktop or when toggled on mobile) */}
        <div
          className={`grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-100 ${
            showFiltersMobile ? 'block' : 'hidden sm:grid'
          }`}
        >
          {/* Status filter */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Trạng thái
            </label>
            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                if (
                  e.target.value === 'pending' ||
                  e.target.value === 'overdue' ||
                  e.target.value === 'upcoming' ||
                  e.target.value === 'my_approval'
                ) {
                  setActiveChip(e.target.value);
                } else {
                  setActiveChip('all');
                }
              }}
              className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium bg-white focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">Tất cả trạng thái</option>
              {(isAdmin || isRequester) && <option value="my_approval">Việc chờ tôi nghiệm thu</option>}
              {(!isTechnician || isAdmin) && (
                <>
                  <option value="Chờ CHT xác nhận">{getWorkOrderStatusLabel('Chờ CHT xác nhận')}</option>
                  <option value="Cửa hàng tự xử lý">{getWorkOrderStatusLabel('Cửa hàng tự xử lý')}</option>
                  <option value="Cửa hàng đã xử lý">{getWorkOrderStatusLabel('Cửa hàng đã xử lý')}</option>
                  <option value="Cửa hàng từ chối">{getWorkOrderStatusLabel('Cửa hàng từ chối')}</option>
                  <option value="Đã hủy">{getWorkOrderStatusLabel('Đã hủy')}</option>
                </>
              )}
              <option value="pending">Chưa hoàn thành</option>
              <option value="overdue">Quá hạn</option>
              <option value="upcoming">Sắp tới (Hẹn trước)</option>
              <option value="Mới">{getWorkOrderStatusLabel('Mới')}</option>
              <option value="Đã duyệt">{getWorkOrderStatusLabel('Đã duyệt')}</option>
              <option value="Đang xử lý">{getWorkOrderStatusLabel('Đang xử lý')}</option>
              <option value="Chờ vật tư">{getWorkOrderStatusLabel('Chờ vật tư')}</option>
              <option value="Chờ duyệt">{getWorkOrderStatusLabel('Chờ duyệt')}</option>
              <option value="Hoàn thành">{getWorkOrderStatusLabel('Hoàn thành')}</option>
            </select>
          </div>

          {/* Nguồn yêu cầu */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Nguồn yêu cầu
            </label>
            <select
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium bg-white focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">Tất cả nguồn</option>
              <option value="Cửa hàng yêu cầu">Cửa hàng yêu cầu</option>
              <option value="KTV tự tạo">KTV tự tạo</option>
              <option value="Chưa phân loại">Chưa phân loại</option>
            </select>
          </div>

          {/* Cửa hàng yêu cầu */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Cửa hàng yêu cầu
            </label>
            <select
              value={storeFilter}
              onChange={(e) => setStoreFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium bg-white focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">Tất cả cửa hàng</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>

          {/* Độ ưu tiên */}
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              Độ ưu tiên
            </label>
            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium bg-white focus:ring-2 focus:ring-blue-500"
            >
              <option value="all">Tất cả ưu tiên</option>
              <option value="khan_cap">Khẩn cấp</option>
              <option value="cao">Cao</option>
              <option value="trung_binh">Trung bình</option>
              <option value="thap">Thấp</option>
            </select>
          </div>

          {/* Người phụ trách (Admin & Tech) */}
          {!isRequester && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Người phụ trách
              </label>
              <select
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium bg-white focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Tất cả phụ trách</option>
                <option value="my_tasks">Việc của tôi</option>
                <option value="unassigned">Chưa phân công</option>
                <option value="multiple">Nhiều người</option>
                <option value="team">Phòng kỹ thuật</option>
                {technicians.map((t) => (
                  <option key={t.uid} value={t.uid}>
                    {t.displayName}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Tiếp nhận việc */}
          {!isRequester && (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                Tiếp nhận việc
              </label>
              <select
                value={ackFilter}
                onChange={(e) => setAckFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-medium bg-white focus:ring-2 focus:ring-blue-500"
              >
                <option value="all">Tất cả</option>
                <option value="unacknowledged">Chưa nhận việc</option>
                <option value="acknowledged">Đã nhận việc</option>
              </select>
            </div>
          )}
        </div>

        {/* Clear filters pill */}
        {hasActiveFilters && (
          <div className="flex items-center justify-between text-xs pt-1 text-slate-500">
            <span>Đang lọc theo các điều kiện</span>
            <button
              onClick={resetFilters}
              className="text-blue-600 font-semibold hover:underline flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" />
              Đặt lại bộ lọc
            </button>
          </div>
        )}
      </div>
      )}

      {/* Work Orders List Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 animate-pulse">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-44 bg-white rounded-2xl border border-slate-200 p-4" />
          ))}
        </div>
      ) : filteredWorkOrders.length === 0 ? (
        <div className="p-8 sm:p-12 text-center bg-white rounded-3xl border border-slate-200">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mb-4">
            <FolderOpen className="w-7 h-7" />
          </div>
          <h3 className="text-base font-bold text-slate-800">Không tìm thấy công việc nào</h3>
          <p className="text-xs text-slate-500 mt-1 max-w-sm mx-auto">
            {hasActiveFilters
              ? 'Thử thay đổi hoặc xóa tiêu chí tìm kiếm của bạn.'
              : isRequester
              ? activeRequesterTab === 'pending_cht'
                ? 'Hiện không có yêu cầu nào chờ bạn xác nhận.'
                : activeRequesterTab === 'my_approval'
                ? 'Hiện không có công việc nào chờ bạn nghiệm thu.'
                : activeRequesterTab === 'in_progress'
                ? 'Hiện không có công việc nào đang xử lý.'
                : 'Chưa có công việc nào đã xong.'
              : 'Chưa có công việc nào trong hệ thống. Hãy gửi yêu cầu đầu tiên ngay.'}
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            {hasActiveFilters ? (
              <button
                onClick={resetFilters}
                className="px-4 py-2 bg-slate-100 hover:bg-slate-200 rounded-xl text-xs font-semibold text-slate-700"
              >
                Xóa bộ lọc
              </button>
            ) : !isViewer ? (
              <button
                onClick={openCreateRequest}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-sm"
              >
                Gửi yêu cầu sửa chữa
              </button>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          {isRequester && activeRequesterTab === 'pending_cht' ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
              {paginatedWorkOrders.map((wo) => (
                <PendingTriageCard
                  key={wo.id}
                  workOrder={wo}
                  location={locationMap.get(wo.locationId) || null}
                  equipment={wo.equipmentId ? equipmentMap.get(wo.equipmentId) || null : null}
                  onSelectOrder={(order) => setSelectedWorkOrder(order)}
                  onSuccessToast={onSuccessToast}
                  onErrorToast={onError}
                  onSentToTech={(updated) => setRequesterRecentSentOrder(updated)}
                />
              ))}
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            {paginatedWorkOrders.map((wo) => {
              const isOverdue = isWorkOrderOverdue(wo);
              const isUnacknowledged = wo.acknowledged === false;

              return (
                <div key={wo.id} className="relative group">
                  <WorkOrderCard
                    workOrder={wo}
                    location={locationMap.get(wo.locationId)}
                    equipment={wo.equipmentId ? equipmentMap.get(wo.equipmentId) : undefined}
                    technicians={technicians}
                    allUsers={allUsers}
                    allowedUsers={allowedUsers}
                    onClick={() => setSelectedWorkOrder(wo)}
                  />

                  {/* Admin Quick Action Button: Gửi thông báo / Nhắc việc (Admin Only) */}
                  {isAdmin && !isWorkOrderUnassigned(wo) && (
                    <div
                      className="absolute top-3.5 right-3.5 flex items-center gap-1 z-10"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setZaloTargetWorkOrder(wo);
                          setZaloModalType(isUnacknowledged || isOverdue ? 'remind' : 'assign');
                        }}
                        className={`px-2 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 shadow-2xs transition-all active:scale-95 ${
                          isUnacknowledged
                            ? 'bg-amber-500 hover:bg-amber-600 text-white'
                            : isOverdue
                            ? 'bg-rose-600 hover:bg-rose-700 text-white animate-pulse'
                            : 'bg-white hover:bg-blue-50 text-blue-700 border border-slate-200'
                        }`}
                        title={
                          isUnacknowledged
                            ? 'Nhắc kỹ thuật viên xác nhận nhận việc qua Zalo'
                            : isOverdue
                            ? 'Nhắc việc quá hạn qua Zalo'
                            : 'Gửi thông báo công việc qua Zalo'
                        }
                      >
                        <Bell className="w-3 h-3" />
                        <span className="hidden sm:inline">
                          {isUnacknowledged ? 'Nhắc nhận việc' : isOverdue ? 'Đôn đốc gấp' : 'Gửi Zalo'}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Requirement 6: Quick Admin Actions for New Requests (Duyệt & Giao / Từ chối) */}
                  {isAdmin &&
                    wo.source === 'request' &&
                    !isStoreNonTechStatus(wo.status) &&
                    !isWorkOrderCompleted(wo) &&
                    isWorkOrderUnassigned(wo) &&
                    wo.status === 'Mới' && (
                    <div
                      className="mt-2.5 pt-2.5 border-t border-slate-100 flex items-center gap-2"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setTargetAssignOrder(wo)}
                        className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 touch-manipulation"
                      >
                        <FileCheck2 className="w-4 h-4" />
                        <span>Duyệt & Giao</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setRejectingOrder(wo)}
                        className="min-h-[44px] px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center justify-center gap-1 active:scale-95 touch-manipulation"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Từ chối</span>
                      </button>
                    </div>
                  )}

                  {/* Quick Approve for Orders pending approval (Chờ duyệt) */}
                  {canUserApproveWorkOrder(wo, userProfile) && wo.status === 'Chờ duyệt' && (
                    <div
                      className="mt-2.5 pt-2.5 border-t border-slate-100"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={approvingOrderId === wo.id}
                        onClick={(e) => handleQuickApproveCompleted(e, wo)}
                        className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs flex items-center justify-center gap-1.5 shadow-sm active:scale-95 touch-manipulation"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{approvingOrderId === wo.id ? 'Đang nghiệm thu...' : 'Nghiệm thu hoàn thành'}</span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          )}

          {/* Pagination Controls for Large Lists (1.000+ items) */}
          {filteredWorkOrders.length > pageSize && (
            <div className="mt-6 flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-3.5 sm:px-5 rounded-2xl border border-slate-200 text-xs shadow-2xs">
              <span className="text-slate-500">
                Hiển thị <strong className="text-slate-800">{(currentPage - 1) * pageSize + 1} - {Math.min(currentPage * pageSize, filteredWorkOrders.length)}</strong> trong tổng số <strong className="text-slate-800">{filteredWorkOrders.length}</strong> công việc
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  disabled={currentPage === 1}
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 transition-colors"
                >
                  ← Trước
                </button>
                <span className="px-3 py-1.5 font-bold text-slate-700">
                  Trang {currentPage} / {totalPages}
                </span>
                <button
                  disabled={currentPage >= totalPages}
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 font-semibold disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50 transition-colors"
                >
                  Sau →
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Create Work Order Modal */}
      <CreateWorkOrderModal
        isOpen={isCreateModalOpen}
        defaultSource={createSource}
        locations={locations}
        equipmentList={equipmentList}
        technicians={technicians}
        allUsers={allUsers}
        allowedUsers={allowedUsers}
        onClose={() => setIsCreateModalOpen(false)}
        onSuccess={(newWo) => {
          onSuccessToast(`Đã tạo thành công công việc ${newWo.code}`);
          setSelectedWorkOrder(newWo);
        }}
        onError={onError}
      />

      {/* Work Order Detail Modal */}
      <WorkOrderDetailModal
        workOrder={
          selectedWorkOrder
            ? workOrders.find((w) => w.id === selectedWorkOrder.id) || selectedWorkOrder
            : null
        }
        locations={locations}
        equipmentList={equipmentList}
        technicians={technicians}
        allUsers={allUsers}
        allowedUsers={allowedUsers}
        inventoryItems={inventoryItems}
        onClose={() => setSelectedWorkOrder(null)}
        onWorkOrderUpdated={() => {
          if (selectedWorkOrder) {
            const updated = workOrders.find((w) => w.id === selectedWorkOrder.id);
            if (updated) setSelectedWorkOrder(updated);
          }
        }}
        onWorkOrderDeleted={() => setSelectedWorkOrder(null)}
        onError={onError}
        onSuccessToast={onSuccessToast}
      />

      {/* Admin Zalo Share / Reminder Modal */}
      {zaloTargetWorkOrder && (
        <ZaloShareModal
          isOpen={Boolean(zaloTargetWorkOrder)}
          onClose={() => setZaloTargetWorkOrder(null)}
          workOrder={zaloTargetWorkOrder}
          technician={(allUsers || technicians).find((t) => t.uid === zaloTargetWorkOrder.assigneeId) || null}
          location={locationMap.get(zaloTargetWorkOrder.locationId) || null}
          equipment={zaloTargetWorkOrder.equipmentId ? equipmentMap.get(zaloTargetWorkOrder.equipmentId) || null : null}
          type={zaloModalType}
          onSuccessToast={onSuccessToast}
          onErrorToast={onError}
          onWorkOrderUpdated={onRefresh}
        />
      )}

      {/* Admin Quick Assign Modal ("Tạo việc nhanh" hoặc "Duyệt & giao việc") */}
      {(targetAssignOrder || isQuickAssignOpen) && (
        <AdminQuickAssignModal
          isOpen={Boolean(targetAssignOrder) || isQuickAssignOpen}
          onClose={() => {
            setTargetAssignOrder(null);
            setIsQuickAssignOpen(false);
          }}
          locations={locations}
          equipmentList={equipmentList}
          technicians={technicians}
          allUsers={allUsers}
          allowedUsers={allowedUsers}
          workOrders={workOrders}
          targetWorkOrder={targetAssignOrder}
          onSuccess={(updatedOrder, tech) => {
            const techName = tech ? tech.displayName : (updatedOrder.assigneeType === 'team' ? 'Phòng kỹ thuật' : 'kỹ thuật viên');
            onSuccessToast(`Đã ${targetAssignOrder ? 'duyệt và giao' : 'tạo'} việc ${updatedOrder.code} cho ${techName}`);
            setZaloTargetWorkOrder(updatedOrder);
            setZaloModalType('assign');
            onRefresh();
          }}
          onError={onError}
        />
      )}

      {/* Reject Modal with Mandatory Reason (Requirement 6) */}
      {rejectingOrder && (
        <div className="fixed inset-0 z-60 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white max-w-sm w-full rounded-3xl p-5 shadow-2xl border border-rose-200 space-y-4 animate-in zoom-in-95 duration-150">
            <div className="flex items-center gap-2.5 text-rose-600">
              <div className="w-10 h-10 rounded-xl bg-rose-100 flex items-center justify-center">
                <XCircle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">Từ chối yêu cầu</h3>
                <p className="text-[11px] text-slate-500">Mã {rejectingOrder.code}</p>
              </div>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Bạn đang từ chối yêu cầu <strong>"{rejectingOrder.title}"</strong>. Vui lòng nhập lý do để người gửi được biết:
            </p>

            <textarea
              rows={3}
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="VD: Không thuộc phạm vi bảo trì / Thiết bị đã có lịch thay mới..."
              className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs focus:ring-2 focus:ring-rose-500"
            />

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setRejectingOrder(null);
                  setRejectReason('');
                }}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-200 text-slate-700 font-bold text-xs hover:bg-slate-50"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                disabled={isRejecting || !rejectReason.trim()}
                onClick={handleConfirmReject}
                className="flex-1 min-h-[44px] rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-black text-xs disabled:opacity-50 shadow-md shadow-rose-600/20"
              >
                {isRejecting ? 'Đang lưu...' : 'Xác nhận từ chối'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
