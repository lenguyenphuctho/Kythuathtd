import {
  ChecklistResultItem,
  LocationItem,
  MaintenancePlan,
  MaintenancePlanType,
  PpmTemplateItem,
  SAFETY_SEVERITY_LEVELS,
  TemplateChecklistResultEntry,
  UserProfile,
  WorkOrder,
  getPlanType,
  getWorkOrderAssigneeDisplay,
  isWorkOrderCompleted,
  getWorkOrderStatusLabel,
  canUserApproveWorkOrder,
} from '../types';
import {
  addDaysYmd,
  calculateWorkOrderDueYmd,
  getTodayHoChiMinh,
  getWorkOrderDueYmd,
  isWorkOrderOverdue,
  isScheduledJob,
} from './maintenanceUtils';

/**
 * Công việc dạng checklist chuẩn hóa (sinh từ mẫu Bảo dưỡng hoặc An toàn):
 * có `checklistSnapshot` và `planType` ('maintenance' | 'safety').
 */
export function isTemplateChecklistOrder(wo?: WorkOrder | null): boolean {
  if (!wo) return false;
  return Boolean(
    Array.isArray(wo.checklistSnapshot) &&
      wo.checklistSnapshot.length > 0 &&
      (wo.planType === 'maintenance' || wo.planType === 'safety')
  );
}

/**
 * Tạo key an toàn cho Firestore field-path `checklistResults.<key>`
 * - Không chứa dấu chấm (.) hay ký tự đặc biệt Firestore path (~ * / [ ]).
 * - Ưu tiên giữ nguyên số thứ tự hạng mục (ví dụ "5") nếu hợp lệ và duy nhất.
 */
export function getChecklistItemKeys(items: PpmTemplateItem[]): string[] {
  const usedKeys = new Set<string>();
  return items.map((item, idx) => {
    const rawNo = (item.no || '').trim();
    let baseKey = rawNo
      ? rawNo.replace(/[./~*[\]]+/g, '_').replace(/^_+|_+$/g, '')
      : String(idx + 1);
    if (!baseKey) {
      baseKey = String(idx + 1);
    }
    let key = baseKey;
    if (usedKeys.has(key)) {
      key = `${baseKey}_${idx + 1}`;
      let suffix = 2;
      while (usedKeys.has(key)) {
        key = `${baseKey}_${idx + 1}_${suffix++}`;
      }
    }
    usedKeys.add(key);
    return key;
  });
}

/**
 * Đọc `checklistResults` dưới dạng Map an toàn (bỏ qua nếu dữ liệu cũ là Array).
 */
export function getTemplateChecklistMap(
  wo?: WorkOrder | null
): Record<string, TemplateChecklistResultEntry> {
  if (!wo || !wo.checklistResults || Array.isArray(wo.checklistResults)) {
    return {};
  }
  if (typeof wo.checklistResults !== 'object') {
    return {};
  }
  return wo.checklistResults as Record<string, TemplateChecklistResultEntry>;
}

export interface ChecklistItemValidation {
  evaluated: boolean;
  result?: 'pass' | 'fail';
  missingInfo: boolean;
  missingReason?: string;
}

export function validateChecklistEntry(
  entry: TemplateChecklistResultEntry | undefined,
  planType: MaintenancePlanType
): ChecklistItemValidation {
  if (!entry || (entry.result !== 'pass' && entry.result !== 'fail')) {
    return { evaluated: false, missingInfo: false };
  }

  if (entry.result === 'pass') {
    return { evaluated: true, result: 'pass', missingInfo: false };
  }

  // entry.result === 'fail'
  if (planType === 'safety') {
    const validSeverity =
      entry.severity === 'KC' || entry.severity === 'NT' || entry.severity === 'TD';
    if (!validSeverity) {
      return {
        evaluated: true,
        result: 'fail',
        missingInfo: true,
        missingReason: 'Chưa chọn mức độ KC / NT / TD',
      };
    }
    return { evaluated: true, result: 'fail', missingInfo: false };
  }

  // planType === 'maintenance'
  if (!entry.reason || !entry.reason.trim()) {
    return {
      evaluated: true,
      result: 'fail',
      missingInfo: true,
      missingReason: 'Chưa nhập lý do không đạt',
    };
  }

  return { evaluated: true, result: 'fail', missingInfo: false };
}

export interface TemplateChecklistStats {
  total: number;
  evaluatedCount: number;
  passCount: number;
  failCount: number;
  missingInfoCount: number;
  hasKC: boolean;
  allValid: boolean;
  firstIncompleteKey: string | null;
}

export function computeTemplateChecklistStats(
  wo?: WorkOrder | null,
  overrideMap?: Record<string, TemplateChecklistResultEntry>
): TemplateChecklistStats {
  const snapshot = Array.isArray(wo?.checklistSnapshot) ? wo!.checklistSnapshot : [];
  const planType: MaintenancePlanType = wo?.planType === 'safety' ? 'safety' : 'maintenance';
  const keys = getChecklistItemKeys(snapshot);
  const map = overrideMap || getTemplateChecklistMap(wo);

  let evaluatedCount = 0;
  let passCount = 0;
  let failCount = 0;
  let missingInfoCount = 0;
  let hasKC = Boolean(wo?.checklistSummary?.hasKC);
  let firstIncompleteKey: string | null = null;

  snapshot.forEach((_, idx) => {
    const key = keys[idx];
    const entry = map[key];
    const validation = validateChecklistEntry(entry, planType);

    if (validation.evaluated) {
      evaluatedCount++;
      if (validation.result === 'pass') {
        passCount++;
      } else if (validation.result === 'fail') {
        failCount++;
        if (entry?.severity === 'KC') {
          hasKC = true;
        }
        if (validation.missingInfo) {
          missingInfoCount++;
          if (!firstIncompleteKey) {
            firstIncompleteKey = key;
          }
        }
      }
    } else if (!firstIncompleteKey) {
      firstIncompleteKey = key;
    }
  });

  // Nếu map đang có item KC trực tiếp (live) thì dùng giá trị live chính xác nhất
  if (overrideMap || Object.keys(map).length > 0) {
    hasKC = snapshot.some((_, idx) => {
      const entry = map[keys[idx]];
      return entry?.result === 'fail' && entry?.severity === 'KC';
    });
  }

  const total = snapshot.length;
  const allValid = total > 0 && evaluatedCount === total && missingInfoCount === 0;

  return {
    total,
    evaluatedCount,
    passCount,
    failCount,
    missingInfoCount,
    hasKC,
    allValid,
    firstIncompleteKey,
  };
}

export interface UnifiedChecklistBadgeInfo {
  hasChecklist: boolean;
  isTemplate: boolean;
  doneCount: number;
  totalCount: number;
  failCount: number;
  hasKC: boolean;
}

/**
 * Thống kê tiến độ checklist dùng chung cho danh sách công việc (hỗ trợ cả mẫu mới và việc cũ).
 */
export function getUnifiedChecklistBadgeInfo(wo?: WorkOrder | null): UnifiedChecklistBadgeInfo {
  if (!wo) {
    return {
      hasChecklist: false,
      isTemplate: false,
      doneCount: 0,
      totalCount: 0,
      failCount: 0,
      hasKC: false,
    };
  }

  if (isTemplateChecklistOrder(wo)) {
    const stats = computeTemplateChecklistStats(wo);
    return {
      hasChecklist: stats.total > 0,
      isTemplate: true,
      doneCount: stats.evaluatedCount,
      totalCount: stats.total,
      failCount: stats.failCount,
      hasKC: stats.hasKC,
    };
  }

  if (Array.isArray(wo.checklistResults) && wo.checklistResults.length > 0) {
    const legacy = wo.checklistResults;
    return {
      hasChecklist: true,
      isTemplate: false,
      doneCount: legacy.filter((c) => c.done).length,
      totalCount: legacy.length,
      failCount: 0,
      hasKC: false,
    };
  }

  return {
    hasChecklist: false,
    isTemplate: false,
    doneCount: 0,
    totalCount: 0,
    failCount: 0,
    hasKC: false,
  };
}

/**
 * Chuyển đổi kết quả checklist mẫu sang danh sách tương thích ChecklistResultItem[]
 * phục vụ xuất PDF phiếu công việc, lưu Drive và ghi maintenanceLogs.
 */
export function toPrintableChecklistItems(
  wo?: WorkOrder | null,
  overrideMap?: Record<string, TemplateChecklistResultEntry>
): ChecklistResultItem[] {
  if (!wo) return [];
  if (!isTemplateChecklistOrder(wo)) {
    return Array.isArray(wo.checklistResults) ? wo.checklistResults : [];
  }

  const snapshot = wo.checklistSnapshot || [];
  const keys = getChecklistItemKeys(snapshot);
  const map = overrideMap || getTemplateChecklistMap(wo);

  return snapshot.map((item, idx) => {
    const key = keys[idx];
    const entry = map[key];
    const prefix = item.no ? `[${item.no}] ` : '';
    const title = item.sectionTitle
      ? `${prefix}${item.sectionTitle}: ${item.name}`
      : `${prefix}${item.name}`;

    const noteParts: string[] = [];
    if (entry?.result === 'fail') {
      if (entry.severity) {
        const def = SAFETY_SEVERITY_LEVELS[entry.severity];
        noteParts.push(`Mức ${entry.severity} (${def.label})`);
      }
      if (entry.reason?.trim()) {
        noteParts.push(`Lý do: ${entry.reason.trim()}`);
      }
    }
    const reading = (entry?.value || entry?.note || '').trim();
    if (reading) {
      noteParts.push(`Ghi nhận: ${reading}`);
    }
    if (!entry?.result) {
      noteParts.push('Chưa đánh giá');
    }

    return {
      text: title,
      done: entry?.result === 'pass',
      note: noteParts.join(' • '),
    };
  });
}

// ============================================================================
// OFFLINE DRAFT QUEUE (localStorage)
// ============================================================================
const DRAFT_PREFIX = 'checklist_draft_v1_';

export interface OfflineChecklistDraft {
  pendingKeys: Record<string, TemplateChecklistResultEntry>;
  updatedAt: number;
}

export function loadOfflineChecklistDraft(workOrderId: string): OfflineChecklistDraft {
  if (typeof window === 'undefined' || !workOrderId) {
    return { pendingKeys: {}, updatedAt: 0 };
  }
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}${workOrderId}`);
    if (!raw) return { pendingKeys: {}, updatedAt: 0 };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.pendingKeys !== 'object') {
      return { pendingKeys: {}, updatedAt: 0 };
    }
    return {
      pendingKeys: parsed.pendingKeys || {},
      updatedAt: Number(parsed.updatedAt) || 0,
    };
  } catch {
    return { pendingKeys: {}, updatedAt: 0 };
  }
}

export function saveOfflineChecklistDraft(
  workOrderId: string,
  pendingKeys: Record<string, TemplateChecklistResultEntry>
): void {
  if (typeof window === 'undefined' || !workOrderId) return;
  try {
    const keys = Object.keys(pendingKeys);
    if (keys.length === 0) {
      window.localStorage.removeItem(`${DRAFT_PREFIX}${workOrderId}`);
      return;
    }
    const payload: OfflineChecklistDraft = {
      pendingKeys,
      updatedAt: Date.now(),
    };
    window.localStorage.setItem(`${DRAFT_PREFIX}${workOrderId}`, JSON.stringify(payload));
  } catch (err) {
    console.warn('Không thể lưu nháp checklist offline:', err);
  }
}

// ============================================================================
// TRẠNG THÁI CHU KỲ GẦN NHẤT CHO THẺ KẾ HOẠCH
// ============================================================================
export type PlanCycleDisplayStatus = 'Chưa làm' | 'Đang làm' | 'Chờ nghiệm thu' | 'Đã nghiệm thu';

export interface PlanCycleStatusInfo {
  label: PlanCycleDisplayStatus;
  badgeClass: string;
  workOrderCode: string;
  hasKC: boolean;
}

export function getLatestPlanCycleStatus(
  planId: string,
  workOrders: WorkOrder[]
): PlanCycleStatusInfo | null {
  const related = workOrders.filter((w) => w.planId === planId);
  if (related.length === 0) return null;

  // Sắp xếp theo thời gian tạo / hạn mới nhất
  const sorted = [...related].sort((a, b) => {
    const timeA = new Date(a.createdAt || a.dueDate || 0).getTime();
    const timeB = new Date(b.createdAt || b.dueDate || 0).getTime();
    return timeB - timeA;
  });

  const latest = sorted[0];
  const stats = getUnifiedChecklistBadgeInfo(latest);

  if (isWorkOrderCompleted(latest)) {
    return {
      label: 'Đã nghiệm thu',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      workOrderCode: latest.code,
      hasKC: stats.hasKC,
    };
  }

  if (latest.status === 'Chờ duyệt') {
    return {
      label: getWorkOrderStatusLabel('Chờ duyệt') as PlanCycleDisplayStatus,
      badgeClass: 'bg-orange-50 text-orange-700 border-orange-200',
      workOrderCode: latest.code,
      hasKC: stats.hasKC,
    };
  }

  if (
    latest.status === 'Đang xử lý' ||
    latest.status === 'Chờ vật tư' ||
    stats.doneCount > 0
  ) {
    return {
      label: 'Đang làm',
      badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      workOrderCode: latest.code,
      hasKC: stats.hasKC,
    };
  }

  return {
    label: 'Chưa làm',
    badgeClass: 'bg-slate-100 text-slate-700 border-slate-200',
    workOrderCode: latest.code,
    hasKC: stats.hasKC,
  };
}

// ============================================================================
// NHẬN DIỆN PHIẾU ĐỊNH KỲ, BẢNG "KỲ NÀY" & "LỊCH SỬ" (BẢO DƯỠNG & AN TOÀN)
// ============================================================================
const CHILD_ITEM_TASK_REGEX = /_item\d+/i;

/**
 * Việc con phát sinh từ hạng mục không đạt (id hoặc code dạng <mã>_item<n>)
 * KHÔNG được coi là phiếu định kỳ.
 */
export function isFailedChecklistChildOrder(
  wo?: Pick<WorkOrder, 'id' | 'code'> | null
): boolean {
  if (!wo) return false;
  const idStr = (wo.id || '').trim();
  const codeStr = (wo.code || '').trim();
  return CHILD_ITEM_TASK_REGEX.test(idStr) || CHILD_ITEM_TASK_REGEX.test(codeStr);
}

/**
 * Nhận biết phiếu định kỳ Bảo dưỡng / An toàn:
 * có checklistSnapshot (mảng không rỗng) hoặc planType là 'maintenance' / 'safety',
 * loại trừ việc con tạo từ hạng mục không đạt (<mã>_item<n>).
 */
export function isPeriodicMaintenanceOrder(wo?: WorkOrder | null): boolean {
  if (!wo) return false;
  if (isFailedChecklistChildOrder(wo)) return false;
  const hasSnapshot =
    Array.isArray(wo.checklistSnapshot) && wo.checklistSnapshot.length > 0;
  const hasPeriodicPlanType =
    wo.planType === 'maintenance' || wo.planType === 'safety';
  return hasSnapshot || hasPeriodicPlanType;
}

/**
 * Đếm số công việc chuẩn (KHÔNG tính phiếu bảo dưỡng & an toàn định kỳ;
 * việc con tạo từ hạng mục không đạt <mã>_item<n> vẫn được tính).
 * Dùng chung giữa số badge trên menu "Quản lý công việc" và dòng "x việc" cạnh tiêu đề trang.
 */
export function countStandardWorkOrders(
  workOrders: WorkOrder[],
  todayHcm: string = getTodayHoChiMinh()
): number {
  return workOrders.filter(
    (wo) => !isPeriodicMaintenanceOrder(wo) && !isScheduledJob(wo, todayHcm)
  ).length;
}

/**
 * Việc đang trong quá trình xử lý trên góc nhìn Cửa hàng trưởng (requester):
 * gồm 'Mới', 'Đang xử lý', 'Chờ vật tư', 'Cửa hàng tự xử lý' (và tên cũ 'Cửa hàng đang tự xử lý').
 */
export function isRequesterInProgressOrder(wo?: WorkOrder | null): boolean {
  if (!wo) return false;
  const st = wo.status as string;
  return (
    st === 'Mới' ||
    st === 'Đang xử lý' ||
    st === 'Chờ vật tư' ||
    st === 'Cửa hàng tự xử lý' ||
    st === 'Cửa hàng đang tự xử lý'
  );
}

/**
 * Kiểm tra việc đã hoàn thành ('Hoàn thành'/'Đã đóng' hoặc 'Cửa hàng đã xử lý')
 * có ngày hoàn thành nằm trong tháng monthYm (YYYY-MM) theo múi giờ Asia/Ho_Chi_Minh.
 */
export function isOrderCompletedInMonthHcm(
  wo?: WorkOrder | null,
  monthYm: string = getTodayHoChiMinh().slice(0, 7)
): boolean {
  if (!wo) return false;
  const isStoreDone = wo.status === 'Cửa hàng đã xử lý';
  if (!isWorkOrderCompleted(wo) && !isStoreDone) return false;
  const completedRaw = isStoreDone
    ? wo.selfHandledAt || wo.completedAt || wo.updatedAt
    : wo.completedAt || wo.approvedAt || wo.updatedAt;
  const completedYmd = toHoChiMinhYmd(completedRaw);
  return Boolean(completedYmd && completedYmd.slice(0, 7) === monthYm);
}

/**
 * Việc thuộc nhóm "Đã xong" trên góc nhìn Cửa hàng trưởng (requester):
 * gồm 'Hoàn thành' (và trạng thái cũ 'Đã đóng'), 'Cửa hàng đã xử lý',
 * 'Cửa hàng từ chối' (và 'Bị từ chối'), 'Đã hủy'.
 */
export function isRequesterDoneOrder(wo?: WorkOrder | null): boolean {
  if (!wo) return false;
  const st = wo.status as string;
  return (
    isWorkOrderCompleted(wo) ||
    st === 'Cửa hàng đã xử lý' ||
    st === 'Cửa hàng từ chối' ||
    st === 'Bị từ chối' ||
    st === 'Đã hủy'
  );
}

export type RequesterWorkOrderTabKey =
  | 'pending_cht'
  | 'in_progress'
  | 'my_approval'
  | 'done';

export interface RequesterWorkOrderSummary {
  /** Toàn bộ việc sửa chữa thuộc cơ sở được gán (loại trừ phiếu bảo dưỡng/an toàn định kỳ) */
  scopedOrders: WorkOrder[];
  /** 4 nhóm việc đôi một rời nhau cho 4 tab trên trang Công việc */
  tabs: Record<RequesterWorkOrderTabKey, WorkOrder[]>;
  /** Số đếm của từng tab */
  counts: Record<RequesterWorkOrderTabKey, number>;
  /** Tổng số việc thuộc 4 tab = pending_cht + in_progress + my_approval + done */
  totalInTabs: number;
  /** Số việc cần CHT xử lý = (Chờ tôi xác nhận) + (Chờ nghiệm thu) -> hiển thị trên thanh menu */
  actionNeededCount: number;
  /** Việc quá hạn trong phạm vi cơ sở của requester (dùng cho ô "Trễ hạn" trên Tổng quan) */
  overdueOrders: WorkOrder[];
  /** Việc đã hoàn thành trong tháng hiện tại theo giờ HCM (dùng cho ô "Đã hoàn thành tháng này") */
  completedThisMonthOrders: WorkOrder[];
  /** Có ít nhất 1 việc "Chờ tôi xác nhận" đã chờ quá 24 giờ */
  hasPendingChtOver24h: boolean;
}

/**
 * HÀM ĐẾM & PHÂN NHÓM DÙNG CHUNG DUY NHẤT CHO VAI TRÒ REQUESTER (CỬA HÀNG TRƯỞNG):
 * Dùng thống nhất cho 4 tab trang Công việc, số "x việc" cạnh tiêu đề, badge trên thanh menu,
 * và các ô thống kê trên trang Tổng quan.
 * - KHÔNG tính phiếu bảo dưỡng & an toàn định kỳ (checklistSnapshot / planType 'maintenance'|'safety').
 * - Việc con tạo từ hạng mục không đạt (<mã>_item<n>) vẫn được tính như việc sửa chữa thường.
 * - Chỉ tính việc thuộc các cơ sở được gán (userLocationIds).
 */
export function getRequesterWorkOrderSummary(params: {
  workOrders: WorkOrder[];
  userProfile: UserProfile | null;
  userLocationIds: string[];
  todayHcm?: string;
  nowMs?: number;
}): RequesterWorkOrderSummary {
  const {
    workOrders,
    userProfile,
    userLocationIds,
    todayHcm = getTodayHoChiMinh(),
    nowMs = Date.now(),
  } = params;

  const locSet = new Set(userLocationIds || []);
  const scopedOrders =
    locSet.size === 0
      ? []
      : workOrders.filter(
          (w) =>
            !isPeriodicMaintenanceOrder(w) &&
            Boolean(
              (w.locationId && locSet.has(w.locationId)) ||
                (w.requestingStoreId && locSet.has(w.requestingStoreId))
            )
        );

  const pendingCht: WorkOrder[] = [];
  const inProgress: WorkOrder[] = [];
  const myApproval: WorkOrder[] = [];
  const done: WorkOrder[] = [];
  const overdueOrders: WorkOrder[] = [];
  const completedThisMonthOrders: WorkOrder[] = [];

  const currentMonthHcm = todayHcm.slice(0, 7);
  const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
  let hasPendingChtOver24h = false;

  for (const w of scopedOrders) {
    if (w.status === 'Chờ CHT xác nhận') {
      pendingCht.push(w);
      if (!hasPendingChtOver24h) {
        const createdMs = new Date(w.createdAt || 0).getTime();
        if (!Number.isNaN(createdMs) && createdMs > 0 && nowMs - createdMs > TWENTY_FOUR_HOURS_MS) {
          hasPendingChtOver24h = true;
        }
      }
    } else if (isRequesterInProgressOrder(w)) {
      inProgress.push(w);
    } else if (w.status === 'Chờ duyệt' && canUserApproveWorkOrder(w, userProfile)) {
      myApproval.push(w);
    } else if (isRequesterDoneOrder(w)) {
      done.push(w);
    }

    if (isWorkOrderOverdue(w, todayHcm)) {
      overdueOrders.push(w);
    }
    if (isOrderCompletedInMonthHcm(w, currentMonthHcm)) {
      completedThisMonthOrders.push(w);
    }
  }

  const counts: Record<RequesterWorkOrderTabKey, number> = {
    pending_cht: pendingCht.length,
    in_progress: inProgress.length,
    my_approval: myApproval.length,
    done: done.length,
  };

  return {
    scopedOrders,
    tabs: {
      pending_cht: pendingCht,
      in_progress: inProgress,
      my_approval: myApproval,
      done,
    },
    counts,
    totalInTabs: counts.pending_cht + counts.in_progress + counts.my_approval + counts.done,
    actionNeededCount: counts.pending_cht + counts.my_approval,
    overdueOrders,
    completedThisMonthOrders,
    hasPendingChtOver24h,
  };
}

export function getPeriodicOrderType(wo?: WorkOrder | null): MaintenancePlanType {
  if (wo?.planType === 'safety') return 'safety';
  if (wo?.planType === 'maintenance') return 'maintenance';
  if ((wo?.code || '').trim().toUpperCase().startsWith('AT-')) {
    return 'safety';
  }
  return 'maintenance';
}

export function toHoChiMinhYmd(ts?: string | null): string {
  if (!ts) return '';
  const trimmed = ts.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
    return match ? match[1] : '';
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return y && m && d ? `${y}-${m}-${d}` : '';
}

/**
 * Ngày kế hoạch (kỳ) của phiếu định kỳ: dùng planDate/planDueDate nếu có,
 * nếu app chưa lưu ngày kế hoạch trên phiếu thì dùng ngày tạo (Asia/Ho_Chi_Minh).
 */
export function getPeriodicOrderCycleYmd(wo: WorkOrder): string {
  const withOptionalPlanDate = wo as WorkOrder & {
    planDate?: string;
    planDueDate?: string;
  };
  const explicit = withOptionalPlanDate.planDate || withOptionalPlanDate.planDueDate;
  if (explicit) {
    const ymd = toHoChiMinhYmd(explicit);
    if (ymd) return ymd;
  }
  return toHoChiMinhYmd(wo.createdAt) || getWorkOrderDueYmd(wo.dueDate) || '';
}

export function getPeriodicOrderPerformer(
  wo: WorkOrder,
  technicians?: UserProfile[]
): string {
  const submitted = wo.submittedByName?.trim();
  if (submitted) return submitted;
  return getWorkOrderAssigneeDisplay(wo, technicians);
}

export type PeriodicDisplayStatus =
  | 'Chưa tạo phiếu'
  | 'Chưa làm'
  | 'Đang làm'
  | 'Chờ nghiệm thu'
  | 'Cần làm lại'
  | 'Đã nghiệm thu'
  | 'Quá hạn';

export interface PeriodicOrderStatusMeta {
  status: PeriodicDisplayStatus;
  badgeClass: string;
  dotClass: string;
  doneCount: number;
  totalCount: number;
  failCount: number;
  hasKC: boolean;
  progressText: string | null;
  statusWithProgress: string;
}

export function getPeriodicOrderDisplayStatus(
  wo: WorkOrder,
  todayHcm: string = getTodayHoChiMinh()
): PeriodicOrderStatusMeta {
  const badge = getUnifiedChecklistBadgeInfo(wo);
  const hasProgress = badge.hasChecklist && badge.totalCount > 0;
  const progressText = hasProgress ? `${badge.doneCount}/${badge.totalCount}` : null;

  let status: PeriodicDisplayStatus;
  let badgeClass: string;
  let dotClass: string;

  if (isWorkOrderCompleted(wo)) {
    status = 'Đã nghiệm thu';
    badgeClass = 'bg-emerald-50 text-emerald-700 border-emerald-200';
    dotClass = 'bg-emerald-500';
  } else if (wo.status === 'Chờ duyệt') {
    status = getWorkOrderStatusLabel('Chờ duyệt') as PeriodicDisplayStatus;
    badgeClass = 'bg-orange-50 text-orange-700 border-orange-200';
    dotClass = 'bg-orange-500';
  } else if (isWorkOrderOverdue(wo, todayHcm)) {
    status = 'Quá hạn';
    badgeClass = 'bg-rose-50 text-rose-700 border-rose-200';
    dotClass = 'bg-rose-500';
  } else if (wo.status === 'Đang xử lý' && Boolean(wo.approvalNote?.trim())) {
    status = 'Cần làm lại';
    badgeClass = 'bg-amber-50 text-amber-800 border-amber-300';
    dotClass = 'bg-amber-500';
  } else if (
    wo.status === 'Đang xử lý' ||
    wo.status === 'Chờ vật tư' ||
    badge.doneCount > 0
  ) {
    status = 'Đang làm';
    badgeClass = 'bg-sky-50 text-sky-700 border-sky-200';
    dotClass = 'bg-sky-500';
  } else {
    status = 'Chưa làm';
    badgeClass = 'bg-slate-100 text-slate-700 border-slate-300';
    dotClass = 'bg-slate-400';
  }

  const statusWithProgress =
    progressText && status !== 'Chưa làm' ? `${status} ${progressText}` : status;

  return {
    status,
    badgeClass,
    dotClass,
    doneCount: badge.doneCount,
    totalCount: badge.totalCount,
    failCount: badge.failCount,
    hasKC: badge.hasKC,
    progressText,
    statusWithProgress,
  };
}

export interface PeriodicSiteCycleCell {
  planType: MaintenancePlanType;
  hasPlan: boolean;
  workOrder: WorkOrder | null;
  status: PeriodicDisplayStatus | 'Chưa có kế hoạch';
  statusLabel: string;
  badgeClass: string;
  dueDateYmd: string;
  cycleYmd: string;
  performerName: string;
  doneCount: number;
  totalCount: number;
  failCount: number;
  hasKC: boolean;
  isReworkOverdueHint?: boolean;
}

export interface PeriodicSiteCycleRow {
  locationId: string;
  locationName: string;
  maintenance: PeriodicSiteCycleCell;
  safety: PeriodicSiteCycleCell;
}

/**
 * Xây dựng bảng trạng thái "Kỳ này" theo từng cơ sở có kế hoạch (gồm cả cơ sở 55)
 * với 2 cột: Bảo dưỡng và An toàn.
 */
export function buildPeriodicCurrentCycleRows(params: {
  plans: MaintenancePlan[];
  workOrders: WorkOrder[];
  locations: LocationItem[];
  technicians?: UserProfile[];
  todayHcm?: string;
}): PeriodicSiteCycleRow[] {
  const {
    plans,
    workOrders,
    locations,
    technicians = [],
    todayHcm = getTodayHoChiMinh(),
  } = params;
  const maxCycleYmd = addDaysYmd(todayHcm, 3);

  const locationMap = new Map<string, LocationItem>();
  locations.forEach((l) => locationMap.set(l.id, l));

  const planById = new Map<string, MaintenancePlan>();
  plans.forEach((p) => planById.set(p.id, p));

  const periodicOrders = workOrders.filter(isPeriodicMaintenanceOrder);

  // Tập hợp mọi cơ sở có kế hoạch (ưu tiên giữ đủ kể cả kế hoạch đang tạm dừng hoặc phiếu đang có)
  const siteIdSet = new Set<string>();
  plans.forEach((p) => {
    if (p.locationId) siteIdSet.add(p.locationId);
  });
  periodicOrders.forEach((wo) => {
    const cycleYmd = getPeriodicOrderCycleYmd(wo);
    if (wo.locationId && (!cycleYmd || cycleYmd <= maxCycleYmd)) {
      siteIdSet.add(wo.locationId);
    }
  });

  const buildCell = (
    siteId: string,
    planType: MaintenancePlanType
  ): PeriodicSiteCycleCell => {
    const sitePlans = plans.filter(
      (p) => p.locationId === siteId && getPlanType(p) === planType
    );
    const activeSitePlans = sitePlans.filter((p) => p.active);
    const preferredPlans = activeSitePlans.length > 0 ? activeSitePlans : sitePlans;
    const sortedPlans = [...preferredPlans].sort((a, b) =>
      (a.nextDue || '9999-99-99').localeCompare(b.nextDue || '9999-99-99')
    );
    const primaryPlan = sortedPlans[0];

    const matchingOrders = periodicOrders.filter((wo) => {
      if (getPeriodicOrderType(wo) !== planType) return false;
      const woSiteId =
        wo.locationId ||
        (wo.planId ? planById.get(wo.planId)?.locationId : '') ||
        '';
      if (woSiteId !== siteId) return false;
      const cycleYmd = getPeriodicOrderCycleYmd(wo);
      if (cycleYmd && cycleYmd > maxCycleYmd) return false;
      return true;
    });

    if (matchingOrders.length > 0) {
      matchingOrders.sort((a, b) => {
        const cycleA = getPeriodicOrderCycleYmd(a);
        const cycleB = getPeriodicOrderCycleYmd(b);
        if (cycleA !== cycleB) return cycleB.localeCompare(cycleA);
        const msA = new Date(a.createdAt || a.dueDate || 0).getTime() || 0;
        const msB = new Date(b.createdAt || b.dueDate || 0).getTime() || 0;
        return msB - msA;
      });

      const latestWo = matchingOrders[0];
      const meta = getPeriodicOrderDisplayStatus(latestWo, todayHcm);

      return {
        planType,
        hasPlan: true,
        workOrder: latestWo,
        status: meta.status,
        statusLabel: meta.statusWithProgress,
        badgeClass: meta.badgeClass,
        dueDateYmd: getWorkOrderDueYmd(latestWo.dueDate),
        cycleYmd: getPeriodicOrderCycleYmd(latestWo),
        performerName: getPeriodicOrderPerformer(latestWo, technicians),
        doneCount: meta.doneCount,
        totalCount: meta.totalCount,
        failCount: meta.failCount,
        hasKC: planType === 'safety' ? meta.hasKC : false,
        isReworkOverdueHint:
          meta.status === 'Quá hạn' && Boolean(latestWo.approvalNote?.trim()),
      };
    }

    if (primaryPlan) {
      const plannedDueYmd = primaryPlan.nextDue
        ? calculateWorkOrderDueYmd(primaryPlan.nextDue, primaryPlan.completionDays)
        : '';
      return {
        planType,
        hasPlan: true,
        workOrder: null,
        status: 'Chưa tạo phiếu',
        statusLabel: 'Chưa tạo phiếu',
        badgeClass: 'bg-slate-100 text-slate-600 border-slate-200',
        dueDateYmd: plannedDueYmd,
        cycleYmd: primaryPlan.nextDue ? primaryPlan.nextDue.slice(0, 10) : '',
        performerName: primaryPlan.assigneeName || 'Chưa gán',
        doneCount: 0,
        totalCount: 0,
        failCount: 0,
        hasKC: false,
      };
    }

    return {
      planType,
      hasPlan: false,
      workOrder: null,
      status: 'Chưa có kế hoạch',
      statusLabel: 'Chưa có kế hoạch',
      badgeClass: 'bg-slate-50 text-slate-400 border-slate-200/70',
      dueDateYmd: '',
      cycleYmd: '',
      performerName: '',
      doneCount: 0,
      totalCount: 0,
      failCount: 0,
      hasKC: false,
    };
  };

  const rows: PeriodicSiteCycleRow[] = Array.from(siteIdSet).map((siteId) => {
    const loc = locationMap.get(siteId);
    const locationName = loc?.name || `Cơ sở (${siteId})`;
    return {
      locationId: siteId,
      locationName,
      maintenance: buildCell(siteId, 'maintenance'),
      safety: buildCell(siteId, 'safety'),
    };
  });

  rows.sort((a, b) =>
    a.locationName.localeCompare(b.locationName, 'vi', { numeric: true })
  );

  return rows;
}
