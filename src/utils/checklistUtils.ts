import {
  ChecklistResultItem,
  MaintenancePlanType,
  PpmTemplateItem,
  SAFETY_SEVERITY_LEVELS,
  TemplateChecklistResultEntry,
  WorkOrder,
  isWorkOrderCompleted,
} from '../types';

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
export type PlanCycleDisplayStatus = 'Chưa làm' | 'Đang làm' | 'Chờ duyệt' | 'Đã duyệt';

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
      label: 'Đã duyệt',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      workOrderCode: latest.code,
      hasKC: stats.hasKC,
    };
  }

  if (latest.status === 'Chờ duyệt') {
    return {
      label: 'Chờ duyệt',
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
