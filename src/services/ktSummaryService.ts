import {
  doc,
  getDoc,
  setDoc,
  deleteDoc,
  onSnapshot,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  AdminKtSummaryConfig,
  DEFAULT_KT_SUMMARY_METRICS,
  KtOpenJobItem,
  KtPpmCycleState,
  KtPpmUnifiedStatus,
  KtPpmStatusCounters,
  KtSiteSummary,
  KtSummaryCard,
  KtSummaryCardTone,
  KtSummaryCounts,
  KtSummaryDocument,
  KtSummaryMetricsConfig,
  KtSummaryViecItem,
  LocationItem,
  MaintenancePlan,
  UserProfile,
  WorkOrder,
  WorkOrderPriority,
  getDisplayStatus,
  getPlanType,
  isWorkOrderCompleted,
} from '../types';
import { getUnifiedChecklistBadgeInfo } from '../utils/checklistUtils';
import {
  calculateWorkOrderDueYmd,
  getTodayHoChiMinh,
  getWorkOrderDueYmd,
  isWorkOrderOverdue,
} from '../utils/maintenanceUtils';

export const ADMIN_ONLY_COLLECTION = 'adminOnly';
export const KT_SUMMARY_CONFIG_DOC_ID = 'ktSummary';
export const KT_SUMMARY_COLLECTION = 'kyThuatTongHop';
export const KT_SUMMARY_THROTTLE_MS = 10 * 60 * 1000; // Tối đa 1 lần / 10 phút

const ALPHANUMERIC_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

let lastAutoAttemptMs = 0;
let activeSyncPromise: Promise<{ written: boolean; reason: string }> | null = null;

/**
 * Tạo chuỗi ngẫu nhiên 32 ký tự chữ-số bằng crypto.getRandomValues (không lệch phân phối).
 */
export function generateSummaryDocId(): string {
  const cryptoObj =
    typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Trình duyệt không hỗ trợ crypto.getRandomValues.');
  }

  const length = 32;
  const maxValidByte = 256 - (256 % ALPHANUMERIC_CHARS.length); // 248
  const chars: string[] = [];
  const buf = new Uint8Array(64);

  while (chars.length < length) {
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < buf.length && chars.length < length; i++) {
      if (buf[i] < maxValidByte) {
        chars.push(ALPHANUMERIC_CHARS[buf[i] % ALPHANUMERIC_CHARS.length]);
      }
    }
  }

  return chars.join('');
}

export function resolveEnabledMetrics(
  partial?: Partial<KtSummaryMetricsConfig> | null
): KtSummaryMetricsConfig {
  return {
    ...DEFAULT_KT_SUMMARY_METRICS,
    ...(partial || {}),
  };
}

/**
 * Tách mã site từ số đứng đầu tên cơ sở (VD: "55. Wolfoo World - VCR..." -> "55").
 * Nếu không có số đứng đầu thì dùng locationId.
 */
export function extractSiteCode(locationName: string, locationId: string): string {
  const match = /^\s*(\d+)(?=[\s.\-:)]|$)/.exec(locationName || '');
  if (match && match[1]) {
    return match[1];
  }
  return locationId;
}

/**
 * Định dạng thời gian hiện tại theo múi giờ Asia/Ho_Chi_Minh:
 * - iso: YYYY-MM-DDTHH:mm:ss+07:00
 * - text: DD/MM/YYYY HH:mm
 */
export function formatHoChiMinhDateTime(date: Date = new Date()): {
  iso: string;
  text: string;
} {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);

  const getPart = (type: string) =>
    parts.find((p) => p.type === type)?.value || '00';

  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  const hour = getPart('hour');
  const minute = getPart('minute');
  const second = getPart('second');

  return {
    iso: `${year}-${month}-${day}T${hour}:${minute}:${second}+07:00`,
    text: `${day}/${month}/${year} ${hour}:${minute}`,
  };
}

function createEmptyCounts(): KtSummaryCounts {
  return {
    moi: 0,
    dangXuLy: 0,
    choVatTu: 0,
    choDuyet: 0,
    hoanThanh: 0,
    daDong: 0,
    dangMo: 0,
    quaHan: 0,
    khan: 0,
    hoanThanh30Ngay: 0,
    taoMoi7Ngay: 0,
  };
}

function createEmptyPpmCounters(): KtPpmStatusCounters {
  return {
    chuaSinhViec: 0,
    dangLam: 0,
    choDuyet: 0,
    daDuyet: 0,
    quaHan: 0,
    tongSite: 0,
  };
}

function incrementPpmCounter(
  counters: KtPpmStatusCounters,
  state: KtPpmCycleState
): void {
  counters.tongSite += 1;
  switch (state) {
    case 'Chưa sinh việc':
      counters.chuaSinhViec += 1;
      break;
    case 'Đang làm':
      counters.dangLam += 1;
      break;
    case 'Chờ duyệt':
      counters.choDuyet += 1;
      break;
    case 'Đã duyệt':
      counters.daDuyet += 1;
      break;
    case 'Quá hạn':
      counters.quaHan += 1;
      break;
  }
}

function getPpmCycleTone(
  state: KtPpmCycleState,
  hasUrgent = false
): KtSummaryCardTone {
  if (hasUrgent || state === 'Quá hạn') return 'bad';
  if (state === 'Đã duyệt') return 'ok';
  if (state === 'Đang làm' || state === 'Chờ duyệt') return 'warn';
  return 'neutral';
}

function parseTimestampMs(isoOrYmd?: string | null): number {
  if (!isoOrYmd) return 0;
  const ms = new Date(isoOrYmd).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * Chuyển chuỗi ngày/ISO về YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh.
 */
function toHoChiMinhYmd(ts?: string | null): string | null {
  if (!ts) return null;
  const trimmed = ts.trim();
  // Nếu là ngày thuần YYYY-MM-DD (không có phần giờ) thì giữ nguyên ngày lịch
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const dt = new Date(trimmed);
  if (Number.isNaN(dt.getTime())) {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
    return match ? match[1] : null;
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
  return y && m && d ? `${y}-${m}-${d}` : null;
}

function mapPriorityLabel(
  priority?: WorkOrderPriority | string
): 'khẩn cấp' | 'cao' | 'trung bình' | 'thấp' {
  switch (priority) {
    case 'khan_cap':
      return 'khẩn cấp';
    case 'cao':
      return 'cao';
    case 'thap':
      return 'thấp';
    case 'trung_binh':
    default:
      return 'trung bình';
  }
}

function sanitizeDisplayName(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes('@')) return '';
  return trimmed;
}

/**
 * Lấy tên hiển thị người phụ trách (KHÔNG email, nhóm -> "Cả nhóm", chưa giao -> "").
 */
function formatAssigneeNamesNoEmail(
  wo: WorkOrder,
  userNameByUid: Map<string, string>
): string {
  if (wo.assigneeType === 'team') {
    return 'Cả nhóm';
  }

  if (
    wo.assigneeType === 'multiple' ||
    (Array.isArray(wo.assigneeIds) && wo.assigneeIds.length > 0)
  ) {
    const ids = Array.isArray(wo.assigneeIds) ? wo.assigneeIds : [];
    const resolvedNames: string[] = [];
    const seen = new Set<string>();

    for (const uid of ids) {
      const name = sanitizeDisplayName(userNameByUid.get(uid));
      if (name && !seen.has(name)) {
        seen.add(name);
        resolvedNames.push(name);
      }
    }

    if (resolvedNames.length > 0) {
      return resolvedNames.join(', ');
    }

    if (wo.assigneeName) {
      const fallbackNames = wo.assigneeName
        .split(/\s*[+,]\s*/)
        .map((s) => sanitizeDisplayName(s))
        .filter(Boolean);
      if (fallbackNames.length > 0) {
        return Array.from(new Set(fallbackNames)).join(', ');
      }
    }
    return '';
  }

  if (wo.assigneeId) {
    return (
      sanitizeDisplayName(userNameByUid.get(wo.assigneeId)) ||
      sanitizeDisplayName(wo.assigneeName) ||
      ''
    );
  }

  return '';
}

function getUtf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
}

const MAX_SUMMARY_BYTES = 800 * 1024; // 800KB

function enforceMaxSummarySize(docPayload: KtSummaryDocument): KtSummaryDocument {
  if (getUtf8ByteLength(JSON.stringify(docPayload)) < MAX_SUMMARY_BYTES) {
    return docPayload;
  }

  const siteKeys = Object.keys(docPayload.sites);
  // Thử giảm dần số việc hoàn thành rồi đến số việc đang mở nếu kích thước vượt 800KB
  const limits: Array<{ maxOpen: number; maxDone: number; maxOpenJobs: number }> = [
    { maxOpen: 30, maxDone: 2, maxOpenJobs: 10 },
    { maxOpen: 20, maxDone: 2, maxOpenJobs: 10 },
    { maxOpen: 15, maxDone: 0, maxOpenJobs: 10 },
    { maxOpen: 10, maxDone: 0, maxOpenJobs: 5 },
    { maxOpen: 5, maxDone: 0, maxOpenJobs: 5 },
    { maxOpen: 3, maxDone: 0, maxOpenJobs: 3 },
    { maxOpen: 1, maxDone: 0, maxOpenJobs: 0 },
    { maxOpen: 0, maxDone: 0, maxOpenJobs: 0 },
  ];

  for (const lim of limits) {
    for (const key of siteKeys) {
      const site = docPayload.sites[key];
      const openItems = site.viec.filter((v) => v.ngayXong === null);
      const doneItems = site.viec.filter((v) => v.ngayXong !== null);
      site.viec = [
        ...openItems.slice(0, lim.maxOpen),
        ...doneItems.slice(0, lim.maxDone),
      ];
      site.openJobs = site.openJobs.slice(0, lim.maxOpenJobs);
    }
    if (getUtf8ByteLength(JSON.stringify(docPayload)) < MAX_SUMMARY_BYTES) {
      return docPayload;
    }
  }

  return docPayload;
}

function computePlanStatusForSite(
  plans: MaintenancePlan[],
  workOrdersByPlanId: Map<string, WorkOrder[]>,
  todayHcm: string
): {
  baoDuong: KtPpmUnifiedStatus | null;
  anToan: KtPpmUnifiedStatus | null;
} {
  const resolveSingleType = (
    planType: 'maintenance' | 'safety'
  ): KtPpmUnifiedStatus | null => {
    const activePlans = plans.filter(
      (p) => p.active && getPlanType(p) === planType
    );
    if (activePlans.length === 0) return null;

    const evaluated = activePlans.map((plan) => {
      const related = workOrdersByPlanId.get(plan.id) || [];
      const sortedRelated = [...related].sort((a, b) => {
        const ta = parseTimestampMs(a.createdAt || a.dueDate);
        const tb = parseTimestampMs(b.createdAt || b.dueDate);
        return tb - ta;
      });
      const latestWo = sortedRelated[0];
      const planDueYmd = (plan.nextDue || '').slice(0, 10);

      let trangThaiKy: KtPpmCycleState = 'Chưa sinh việc';
      let tienDo: string | null = null;
      let soMucKhongDat = 0;
      let coMucKhanCap = false;

      if (!latestWo) {
        const planCompletionDue = planDueYmd
          ? calculateWorkOrderDueYmd(planDueYmd, plan.completionDays)
          : '';
        trangThaiKy =
          planCompletionDue && planCompletionDue < todayHcm ? 'Quá hạn' : 'Chưa sinh việc';
      } else if (!isWorkOrderCompleted(latestWo)) {
        const badge = getUnifiedChecklistBadgeInfo(latestWo);
        const woDueYmd = getWorkOrderDueYmd(latestWo.dueDate);
        if (latestWo.status === 'Chờ duyệt') {
          trangThaiKy = 'Chờ duyệt';
        } else if (woDueYmd && woDueYmd < todayHcm) {
          trangThaiKy = 'Quá hạn';
        } else {
          trangThaiKy = 'Đang làm';
        }
        tienDo =
          badge.hasChecklist && badge.totalCount > 0
            ? `${badge.doneCount}/${badge.totalCount}`
            : null;
        soMucKhongDat = badge.failCount;
        coMucKhanCap = badge.hasKC;
      } else {
        const latestWoDueYmd = getWorkOrderDueYmd(latestWo.dueDate);
        const planCompletionDue = planDueYmd
          ? calculateWorkOrderDueYmd(planDueYmd, plan.completionDays)
          : '';
        if (planCompletionDue && planCompletionDue < todayHcm && latestWoDueYmd < planDueYmd) {
          trangThaiKy = 'Quá hạn';
        } else if (planDueYmd === todayHcm && latestWoDueYmd < planDueYmd) {
          trangThaiKy = 'Chưa sinh việc';
        } else {
          const badge = getUnifiedChecklistBadgeInfo(latestWo);
          trangThaiKy = 'Đã duyệt';
          tienDo =
            badge.hasChecklist && badge.totalCount > 0
              ? `${badge.doneCount}/${badge.totalCount}`
              : null;
          soMucKhongDat = badge.failCount;
          coMucKhanCap = badge.hasKC;
        }
      }

      const priorityRank =
        trangThaiKy === 'Quá hạn'
          ? 0
          : trangThaiKy === 'Chờ duyệt'
          ? 1
          : trangThaiKy === 'Đang làm'
          ? 2
          : trangThaiKy === 'Chưa sinh việc'
          ? 3
          : 4;

      return {
        planDueYmd,
        priorityRank,
        status: {
          tenKeHoach: plan.title,
          hanKeTiep: planDueYmd,
          trangThaiKy,
          tienDo,
          soMucKhongDat,
          coMucKhanCap,
        },
      };
    });

    evaluated.sort((a, b) => {
      if (a.priorityRank !== b.priorityRank) {
        return a.priorityRank - b.priorityRank;
      }
      return a.planDueYmd.localeCompare(b.planDueYmd);
    });

    return evaluated[0].status;
  };

  return {
    baoDuong: resolveSingleType('maintenance'),
    anToan: resolveSingleType('safety'),
  };
}

function buildSiteCards(
  counts: KtSummaryCounts,
  ppm: KtSiteSummary['ppm'],
  metrics: KtSummaryMetricsConfig
): KtSummaryCard[] {
  const cards: KtSummaryCard[] = [];

  if (metrics.dangMo) {
    cards.push({
      key: 'dangMo',
      label: 'Việc đang mở',
      value: counts.dangMo,
      tone: counts.dangMo > 0 ? 'neutral' : 'ok',
    });
  }
  if (metrics.quaHan) {
    cards.push({
      key: 'quaHan',
      label: 'Quá hạn',
      value: counts.quaHan,
      tone: counts.quaHan > 0 ? 'bad' : 'ok',
    });
  }
  if (metrics.choDuyet) {
    cards.push({
      key: 'choDuyet',
      label: 'Chờ duyệt',
      value: counts.choDuyet,
      tone: counts.choDuyet > 0 ? 'warn' : 'ok',
    });
  }
  if (metrics.khan) {
    cards.push({
      key: 'khan',
      label: 'Khẩn',
      value: counts.khan,
      tone: counts.khan > 0 ? 'bad' : 'ok',
    });
  }
  if (metrics.hoanThanh30Ngay) {
    cards.push({
      key: 'hoanThanh30Ngay',
      label: 'Hoàn thành 30 ngày',
      value: counts.hoanThanh30Ngay,
      tone: 'ok',
    });
  }
  if (metrics.taoMoi7Ngay) {
    cards.push({
      key: 'taoMoi7Ngay',
      label: 'Việc mới 7 ngày',
      value: counts.taoMoi7Ngay,
      tone: 'neutral',
    });
  }
  if (metrics.baoDuongKyNay) {
    const bd = ppm.baoDuong;
    cards.push({
      key: 'baoDuongKyNay',
      label: 'Bảo dưỡng kỳ này',
      value: bd
        ? `${bd.trangThaiKy}${bd.tienDo ? ` (${bd.tienDo})` : ''}`
        : 'Chưa có kế hoạch',
      tone: bd ? getPpmCycleTone(bd.trangThaiKy) : 'neutral',
    });
  }
  if (metrics.anToanKyNay) {
    const at = ppm.anToan;
    let valueText = 'Chưa có kế hoạch';
    if (at) {
      const parts: string[] = [at.trangThaiKy];
      if (at.tienDo) parts.push(`(${at.tienDo})`);
      if (at.coMucKhanCap) parts.push('Có khẩn cấp');
      else if (at.soMucKhongDat > 0) parts.push(`${at.soMucKhongDat} không đạt`);
      valueText = parts.join(' • ');
    }
    cards.push({
      key: 'anToanKyNay',
      label: 'An toàn kỳ này',
      value: valueText,
      tone: at ? getPpmCycleTone(at.trangThaiKy, at.coMucKhanCap) : 'neutral',
    });
  }

  return cards;
}

function buildTotalCards(
  counts: KtSummaryCounts,
  ppmTotal: KtSummaryDocument['total']['ppm'],
  metrics: KtSummaryMetricsConfig
): KtSummaryCard[] {
  const cards: KtSummaryCard[] = [];

  if (metrics.dangMo) {
    cards.push({
      key: 'dangMo',
      label: 'Việc đang mở',
      value: counts.dangMo,
      tone: counts.dangMo > 0 ? 'neutral' : 'ok',
    });
  }
  if (metrics.quaHan) {
    cards.push({
      key: 'quaHan',
      label: 'Quá hạn',
      value: counts.quaHan,
      tone: counts.quaHan > 0 ? 'bad' : 'ok',
    });
  }
  if (metrics.choDuyet) {
    cards.push({
      key: 'choDuyet',
      label: 'Chờ duyệt',
      value: counts.choDuyet,
      tone: counts.choDuyet > 0 ? 'warn' : 'ok',
    });
  }
  if (metrics.khan) {
    cards.push({
      key: 'khan',
      label: 'Khẩn',
      value: counts.khan,
      tone: counts.khan > 0 ? 'bad' : 'ok',
    });
  }
  if (metrics.hoanThanh30Ngay) {
    cards.push({
      key: 'hoanThanh30Ngay',
      label: 'Hoàn thành 30 ngày',
      value: counts.hoanThanh30Ngay,
      tone: 'ok',
    });
  }
  if (metrics.taoMoi7Ngay) {
    cards.push({
      key: 'taoMoi7Ngay',
      label: 'Việc mới 7 ngày',
      value: counts.taoMoi7Ngay,
      tone: 'neutral',
    });
  }
  if (metrics.baoDuongKyNay) {
    const bd = ppmTotal.baoDuong;
    const tone: KtSummaryCardTone =
      bd.tongSite === 0
        ? 'neutral'
        : bd.quaHan > 0
        ? 'bad'
        : bd.daDuyet === bd.tongSite
        ? 'ok'
        : 'warn';
    cards.push({
      key: 'baoDuongKyNay',
      label: 'Bảo dưỡng kỳ này',
      value:
        bd.tongSite > 0
          ? `${bd.daDuyet}/${bd.tongSite} cơ sở đạt`
          : 'Chưa có kế hoạch',
      tone,
    });
  }
  if (metrics.anToanKyNay) {
    const at = ppmTotal.anToan;
    const tone: KtSummaryCardTone =
      at.tongSite === 0
        ? 'neutral'
        : at.soSiteCoMucKhanCap > 0 || at.quaHan > 0
        ? 'bad'
        : at.daDuyet === at.tongSite && at.soMucKhongDat === 0
        ? 'ok'
        : 'warn';
    cards.push({
      key: 'anToanKyNay',
      label: 'An toàn kỳ này',
      value:
        at.tongSite > 0
          ? `${at.daDuyet}/${at.tongSite} cơ sở đạt${
              at.soSiteCoMucKhanCap > 0 ? ` (${at.soSiteCoMucKhanCap} KC)` : ''
            }`
          : 'Chưa có kế hoạch',
      tone,
    });
  }

  return cards;
}

/**
 * Tính toán toàn bộ nội dung tài liệu tổng hợp (schemaVersion 2) từ dữ liệu đã có sẵn trong state của Admin.
 * TUYỆT ĐỐI KHÔNG chứa: mô tả công việc, ảnh, video, chi phí, vật tư, email, ghi chú/tên người yêu cầu.
 */
export function buildKtSummaryPayload(params: {
  workOrders: WorkOrder[];
  locations: LocationItem[];
  maintenancePlans: MaintenancePlan[];
  users?: UserProfile[];
  enabledMetrics?: Partial<KtSummaryMetricsConfig> | null;
  now?: Date;
}): KtSummaryDocument {
  const { workOrders, locations, maintenancePlans, users = [] } = params;
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const cutoff30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;
  const cutoff7dMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const todayHcm = getTodayHoChiMinh();
  const currentMonthYm = todayHcm.slice(0, 7); // YYYY-MM (Asia/Ho_Chi_Minh)
  const metrics = resolveEnabledMetrics(params.enabledMetrics);
  const { iso: generatedAt, text: generatedAtText } =
    formatHoChiMinhDateTime(now);

  // Map uid -> displayName (tuyệt đối không lưu email)
  const userNameByUid = new Map<string, string>();
  for (const u of users) {
    if (u?.uid) {
      const safe = sanitizeDisplayName(u.displayName);
      if (safe) userNameByUid.set(u.uid, safe);
    }
  }

  // Gom nhóm workOrders theo locationId và theo planId
  const ordersByLocation = new Map<string, WorkOrder[]>();
  const ordersByPlan = new Map<string, WorkOrder[]>();

  for (const wo of workOrders) {
    const locId = wo.locationId || '__unknown__';
    if (!ordersByLocation.has(locId)) ordersByLocation.set(locId, []);
    ordersByLocation.get(locId)!.push(wo);

    if (wo.planId) {
      if (!ordersByPlan.has(wo.planId)) ordersByPlan.set(wo.planId, []);
      ordersByPlan.get(wo.planId)!.push(wo);
    }
  }

  // Gom nhóm plans theo locationId
  const plansByLocation = new Map<string, MaintenancePlan[]>();
  for (const plan of maintenancePlans) {
    const locId = plan.locationId || '__unknown__';
    if (!plansByLocation.has(locId)) plansByLocation.set(locId, []);
    plansByLocation.get(locId)!.push(plan);
  }

  // Tập các site từ danh sách locations hiện có + fallback nếu có workOrder trỏ tới locationId chưa có trong danh mục
  const locationEntries: Array<{ id: string; name: string }> = locations.map(
    (loc) => ({ id: loc.id, name: loc.name })
  );
  const knownLocationIds = new Set(locationEntries.map((l) => l.id));

  for (const locId of ordersByLocation.keys()) {
    if (!knownLocationIds.has(locId)) {
      const sampleOrder = ordersByLocation.get(locId)?.[0];
      locationEntries.push({
        id: locId,
        name:
          sampleOrder?.requestingStoreName ||
          (locId === '__unknown__' ? 'Cơ sở khác' : locId),
      });
      knownLocationIds.add(locId);
    }
  }

  const sites: Record<string, KtSiteSummary> = {};
  const totalCounts = createEmptyCounts();
  const totalPpmBd = createEmptyPpmCounters();
  const totalPpmAt = {
    ...createEmptyPpmCounters(),
    soMucKhongDat: 0,
    soSiteCoMucKhanCap: 0,
  };

  for (const loc of locationEntries) {
    let siteCode = extractSiteCode(loc.name, loc.id);
    if (sites[siteCode]) {
      siteCode = loc.id;
    }

    const siteOrders = ordersByLocation.get(loc.id) || [];
    const sitePlans = plansByLocation.get(loc.id) || [];
    const counts = createEmptyCounts();
    let xongTrongThang = 0;

    const openCandidates: Array<{ job: KtOpenJobItem; createdMs: number }> = [];
    const openViecCandidates: Array<{
      item: KtSummaryViecItem;
      overdue: boolean;
      han: string | null;
      createdMs: number;
    }> = [];
    const doneViecCandidates: Array<{
      item: KtSummaryViecItem;
      doneMs: number;
    }> = [];

    for (const wo of siteOrders) {
      // 'Cửa hàng từ chối' (hoặc 'Bị từ chối' cũ) và 'Đã hủy': KHÔNG tính vào số liệu, KHÔNG đưa vào openJobs/viec
      if (
        wo.status === 'Cửa hàng từ chối' ||
        (wo.status as string) === 'Bị từ chối' ||
        wo.status === 'Đã hủy'
      ) {
        continue;
      }

      const isStoreSelfHandledDone = wo.status === 'Cửa hàng đã xử lý';
      const completed = isWorkOrderCompleted(wo) || isStoreSelfHandledDone;
      const dueYmd = getWorkOrderDueYmd(wo.dueDate) || null;
      const isOverdue = isWorkOrderOverdue(wo, todayHcm);
      const createdMs = parseTimestampMs(wo.createdAt);
      const ngayTao = toHoChiMinhYmd(wo.createdAt) || todayHcm;
      const nguoiPhuTrach = formatAssigneeNamesNoEmail(wo, userNameByUid);
      const displayStatus = getDisplayStatus(wo.status);

      // Map tên trạng thái hiển thị cho VHMN (giữ nguyên cấu trúc JSON)
      const vhmnStatusLabel =
        wo.status === 'Chờ CHT xác nhận'
          ? 'Chờ cửa hàng trưởng xác nhận'
          : wo.status === 'Cửa hàng tự xử lý' || (wo.status as string) === 'Cửa hàng đang tự xử lý'
          ? 'Cửa hàng đang tự xử lý'
          : displayStatus;

      if (wo.status === 'Mới') counts.moi += 1;
      else if (wo.status === 'Đang xử lý' || wo.status === 'Đã duyệt')
        counts.dangXuLy += 1;
      else if (wo.status === 'Chờ vật tư') counts.choVatTu += 1;
      else if (wo.status === 'Chờ duyệt') counts.choDuyet += 1;
      else if (wo.status === 'Hoàn thành') counts.hoanThanh += 1;
      else if (wo.status === 'Đã đóng') counts.daDong += 1;

      if (!completed) {
        counts.dangMo += 1;
        if (isOverdue) counts.quaHan += 1;
        if (wo.priority === 'khan_cap') counts.khan += 1;

        if (metrics.openJobs) {
          openCandidates.push({
            createdMs,
            job: {
              id: wo.id,
              title: wo.title || '',
              status: vhmnStatusLabel,
              priority: wo.priority,
              dueDate: dueYmd,
              overdue: isOverdue,
            },
          });
        }

        openViecCandidates.push({
          overdue: isOverdue,
          han: dueYmd,
          createdMs,
          item: {
            id: wo.id,
            ma: wo.code || wo.id,
            tieuDe: wo.title || '',
            uuTien: mapPriorityLabel(wo.priority),
            trangThai: vhmnStatusLabel,
            nguoiPhuTrach,
            ngayTao,
            han: dueYmd,
            ngayXong: null,
          },
        });
      } else {
        const doneIso = isStoreSelfHandledDone
          ? wo.selfHandledAt || wo.updatedAt || wo.createdAt
          : wo.completedAt ||
            wo.approvedAt ||
            wo.closedAt ||
            wo.updatedAt ||
            wo.createdAt;
        const doneMs = parseTimestampMs(doneIso);
        const ngayXong = toHoChiMinhYmd(doneIso);

        if (doneMs >= cutoff30dMs) {
          counts.hoanThanh30Ngay += 1;
        }
        if (ngayXong && ngayXong.slice(0, 7) === currentMonthYm) {
          xongTrongThang += 1;
        }

        doneViecCandidates.push({
          doneMs,
          item: {
            id: wo.id,
            ma: wo.code || wo.id,
            tieuDe: wo.title || '',
            uuTien: mapPriorityLabel(wo.priority),
            trangThai: vhmnStatusLabel,
            nguoiPhuTrach,
            ngayTao,
            han: dueYmd,
            ngayXong: ngayXong || ngayTao,
          },
        });
      }

      if (createdMs >= cutoff7dMs) {
        counts.taoMoi7Ngay += 1;
      }
    }

    openCandidates.sort((a, b) => b.createdMs - a.createdMs);
    const openJobs: KtOpenJobItem[] = metrics.openJobs
      ? openCandidates.slice(0, 10).map((item) => item.job)
      : [];

    // Việc đang mở (tối đa 30): ưu tiên quá hạn trước, rồi hạn gần nhất, sau đó mới nhất
    openViecCandidates.sort((a, b) => {
      if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
      if (a.han && b.han && a.han !== b.han) return a.han.localeCompare(b.han);
      if (a.han && !b.han) return -1;
      if (!a.han && b.han) return 1;
      return b.createdMs - a.createdMs;
    });

    // Tối đa 5 việc đã hoàn thành gần nhất
    doneViecCandidates.sort((a, b) => b.doneMs - a.doneMs);

    const viec: KtSummaryViecItem[] = [
      ...openViecCandidates.slice(0, 30).map((c) => c.item),
      ...doneViecCandidates.slice(0, 5).map((c) => c.item),
    ];

    const ppm = computePlanStatusForSite(sitePlans, ordersByPlan, todayHcm);
    const cards = buildSiteCards(counts, ppm, metrics);

    sites[siteCode] = {
      siteCode,
      locationId: loc.id,
      locationName: loc.name,
      // Trường v1 giữ nguyên
      counts,
      ppm,
      cards,
      openJobs,
      // Trường mở rộng v2
      dangMo: counts.dangMo,
      quaHan: counts.quaHan,
      choVatTu: counts.choVatTu,
      choDuyet: counts.choDuyet,
      xongTrongThang,
      viec,
      baoDuong: ppm.baoDuong,
      anToan: ppm.anToan,
    };

    // Cộng dồn vào total
    totalCounts.moi += counts.moi;
    totalCounts.dangXuLy += counts.dangXuLy;
    totalCounts.choVatTu += counts.choVatTu;
    totalCounts.choDuyet += counts.choDuyet;
    totalCounts.hoanThanh += counts.hoanThanh;
    totalCounts.daDong += counts.daDong;
    totalCounts.dangMo += counts.dangMo;
    totalCounts.quaHan += counts.quaHan;
    totalCounts.khan += counts.khan;
    totalCounts.hoanThanh30Ngay += counts.hoanThanh30Ngay;
    totalCounts.taoMoi7Ngay += counts.taoMoi7Ngay;

    if (ppm.baoDuong) {
      incrementPpmCounter(totalPpmBd, ppm.baoDuong.trangThaiKy);
    }
    if (ppm.anToan) {
      incrementPpmCounter(totalPpmAt, ppm.anToan.trangThaiKy);
      totalPpmAt.soMucKhongDat += ppm.anToan.soMucKhongDat;
      if (ppm.anToan.coMucKhanCap) {
        totalPpmAt.soSiteCoMucKhanCap += 1;
      }
    }
  }

  const totalPpm = {
    baoDuong: totalPpmBd,
    anToan: totalPpmAt,
  };

  const rawPayload: KtSummaryDocument = {
    schemaVersion: 2,
    dataAt: generatedAt,
    generatedAt,
    generatedAtText,
    sites,
    total: {
      counts: totalCounts,
      ppm: totalPpm,
      cards: buildTotalCards(totalCounts, totalPpm, metrics),
    },
  };

  return enforceMaxSummarySize(rawPayload);
}

/**
 * Tạo bản băm nội dung tài liệu (bỏ qua generatedAt và generatedAtText)
 * để tránh ghi Firestore khi số liệu không thay đổi.
 */
export async function computeKtSummaryHash(
  docPayload: KtSummaryDocument
): Promise<string> {
  const sortedSiteKeys = Object.keys(docPayload.sites).sort();
  const normalizedSites: Record<string, KtSiteSummary> = {};
  for (const key of sortedSiteKeys) {
    normalizedSites[key] = docPayload.sites[key];
  }

  const stableJson = JSON.stringify({
    schemaVersion: docPayload.schemaVersion,
    sites: normalizedSites,
    total: docPayload.total,
  });

  const cryptoObj =
    typeof globalThis !== 'undefined' ? globalThis.crypto : undefined;
  if (cryptoObj?.subtle && typeof TextEncoder !== 'undefined') {
    const bytes = new TextEncoder().encode(stableJson);
    const digest = await cryptoObj.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  // Fallback FNV-1a nếu chạy trong ngữ cảnh không hỗ trợ subtle
  let hash = 2166136261;
  for (let i = 0; i < stableJson.length; i++) {
    hash ^= stableJson.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv_${(hash >>> 0).toString(16)}`;
}

export function subscribeAdminKtSummaryConfig(
  onUpdate: (config: AdminKtSummaryConfig | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const ref = doc(db, ADMIN_ONLY_COLLECTION, KT_SUMMARY_CONFIG_DOC_ID);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
      } else {
        onUpdate(snap.data() as AdminKtSummaryConfig);
      }
    },
    (err) => {
      if (onError) onError(err);
    }
  );
}

async function readAdminConfigDirect(): Promise<AdminKtSummaryConfig | null> {
  const snap = await getDoc(
    doc(db, ADMIN_ONLY_COLLECTION, KT_SUMMARY_CONFIG_DOC_ID)
  );
  return snap.exists() ? (snap.data() as AdminKtSummaryConfig) : null;
}

/**
 * Admin bấm "Khởi tạo" lần đầu: tạo ID 32 ký tự, lưu adminOnly/ktSummary và ghi tài liệu tổng hợp đầu tiên.
 */
export async function initializeKtSummary(params: {
  workOrders: WorkOrder[];
  locations: LocationItem[];
  maintenancePlans: MaintenancePlan[];
  users?: UserProfile[];
  enabledMetrics?: Partial<KtSummaryMetricsConfig> | null;
}): Promise<{ docId: string; syncedAtText: string }> {
  const existing = await readAdminConfigDirect();
  if (existing?.summaryDocId) {
    // Nếu đã có mã từ trước (tránh ghi đè do double-click), đồng bộ vào mã sẵn có
    const res = await forceSyncKtSummaryNow({
      ...params,
      configOverride: existing,
    });
    return { docId: existing.summaryDocId, syncedAtText: res.syncedAtText };
  }

  const newDocId = generateSummaryDocId();
  const resolvedMetrics = resolveEnabledMetrics(
    params.enabledMetrics || existing?.enabledMetrics
  );
  const now = new Date();
  const payload = buildKtSummaryPayload({
    workOrders: params.workOrders,
    locations: params.locations,
    maintenancePlans: params.maintenancePlans,
    users: params.users,
    enabledMetrics: resolvedMetrics,
    now,
  });
  const contentHash = await computeKtSummaryHash(payload);

  await setDoc(doc(db, KT_SUMMARY_COLLECTION, newDocId), payload);
  await setDoc(
    doc(db, ADMIN_ONLY_COLLECTION, KT_SUMMARY_CONFIG_DOC_ID),
    {
      summaryDocId: newDocId,
      enabledMetrics: resolvedMetrics,
      lastSyncedAt: payload.generatedAt,
      lastSyncedAtText: payload.generatedAtText,
      lastContentHash: contentHash,
      updatedAt: payload.generatedAt,
    } satisfies AdminKtSummaryConfig,
    { merge: true }
  );

  lastAutoAttemptMs = now.getTime();
  return { docId: newDocId, syncedAtText: payload.generatedAtText };
}

/**
 * Admin bấm "Cập nhật ngay": bỏ qua giới hạn 10 phút và ghi ngay tài liệu tổng hợp mới nhất.
 */
export async function forceSyncKtSummaryNow(params: {
  workOrders: WorkOrder[];
  locations: LocationItem[];
  maintenancePlans: MaintenancePlan[];
  users?: UserProfile[];
  enabledMetrics?: Partial<KtSummaryMetricsConfig> | null;
  configOverride?: AdminKtSummaryConfig | null;
}): Promise<{ syncedAtText: string; hashChanged: boolean }> {
  const config = params.configOverride ?? (await readAdminConfigDirect());
  if (!config?.summaryDocId) {
    throw new Error('Chưa khởi tạo mã tài liệu tổng hợp.');
  }

  const resolvedMetrics = resolveEnabledMetrics(
    params.enabledMetrics ?? config.enabledMetrics
  );
  const now = new Date();
  const payload = buildKtSummaryPayload({
    workOrders: params.workOrders,
    locations: params.locations,
    maintenancePlans: params.maintenancePlans,
    users: params.users,
    enabledMetrics: resolvedMetrics,
    now,
  });
  const contentHash = await computeKtSummaryHash(payload);
  const hashChanged = contentHash !== config.lastContentHash;

  await setDoc(doc(db, KT_SUMMARY_COLLECTION, config.summaryDocId), payload);
  await setDoc(
    doc(db, ADMIN_ONLY_COLLECTION, KT_SUMMARY_CONFIG_DOC_ID),
    {
      enabledMetrics: resolvedMetrics,
      lastSyncedAt: payload.generatedAt,
      lastSyncedAtText: payload.generatedAtText,
      lastContentHash: contentHash,
      updatedAt: payload.generatedAt,
    } satisfies Partial<AdminKtSummaryConfig>,
    { merge: true }
  );

  lastAutoAttemptMs = now.getTime();
  return { syncedAtText: payload.generatedAtText, hashChanged };
}

/**
 * Admin bấm "Tạo lại mã": sinh ID 32 ký tự mới, xóa tài liệu cũ, lưu ID mới và ghi số liệu vào ID mới.
 */
export async function regenerateKtSummaryDocId(params: {
  workOrders: WorkOrder[];
  locations: LocationItem[];
  maintenancePlans: MaintenancePlan[];
  users?: UserProfile[];
}): Promise<{ newDocId: string; syncedAtText: string }> {
  const config = await readAdminConfigDirect();
  const oldDocId = config?.summaryDocId;
  const newDocId = generateSummaryDocId();
  const resolvedMetrics = resolveEnabledMetrics(config?.enabledMetrics);
  const now = new Date();

  const payload = buildKtSummaryPayload({
    workOrders: params.workOrders,
    locations: params.locations,
    maintenancePlans: params.maintenancePlans,
    users: params.users,
    enabledMetrics: resolvedMetrics,
    now,
  });
  const contentHash = await computeKtSummaryHash(payload);

  // Ghi tài liệu mới trước, rồi xóa tài liệu cũ
  await setDoc(doc(db, KT_SUMMARY_COLLECTION, newDocId), payload);
  await setDoc(
    doc(db, ADMIN_ONLY_COLLECTION, KT_SUMMARY_CONFIG_DOC_ID),
    {
      summaryDocId: newDocId,
      enabledMetrics: resolvedMetrics,
      lastSyncedAt: payload.generatedAt,
      lastSyncedAtText: payload.generatedAtText,
      lastContentHash: contentHash,
      updatedAt: payload.generatedAt,
    } satisfies AdminKtSummaryConfig,
    { merge: true }
  );

  if (oldDocId && oldDocId !== newDocId) {
    try {
      await deleteDoc(doc(db, KT_SUMMARY_COLLECTION, oldDocId));
    } catch (delErr) {
      console.warn('Không thể xóa tài liệu tổng hợp cũ (có thể đã bị xóa):', delErr);
    }
  }

  lastAutoAttemptMs = now.getTime();
  return { newDocId, syncedAtText: payload.generatedAtText };
}

/**
 * Lưu cấu hình bật/tắt chỉ số hiển thị trong thẻ (áp dụng cho lần cập nhật kế tiếp).
 */
export async function saveKtSummaryEnabledMetrics(
  enabledMetrics: KtSummaryMetricsConfig
): Promise<void> {
  await setDoc(
    doc(db, ADMIN_ONLY_COLLECTION, KT_SUMMARY_CONFIG_DOC_ID),
    {
      enabledMetrics,
      updatedAt: formatHoChiMinhDateTime().iso,
    } satisfies Partial<AdminKtSummaryConfig>,
    { merge: true }
  );
}

/**
 * Tự động đồng bộ dành riêng cho ADMIN:
 * - Chỉ chạy khi đã có summaryDocId (đã khởi tạo).
 * - Tối đa 1 lần mỗi 10 phút (kiểm tra cả bộ nhớ tạm lẫn lastSyncedAt lưu trong adminOnly/ktSummary).
 * - Chỉ ghi khi bản băm nội dung khác lần trước.
 */
export async function syncKtSummaryIfNeeded(params: {
  isAdmin: boolean;
  config: AdminKtSummaryConfig | null;
  workOrders: WorkOrder[];
  locations: LocationItem[];
  maintenancePlans: MaintenancePlan[];
  users?: UserProfile[];
}): Promise<{ written: boolean; reason: string }> {
  if (!params.isAdmin) {
    return { written: false, reason: 'not-admin' };
  }
  const config = params.config;
  if (!config?.summaryDocId) {
    return { written: false, reason: 'not-initialized' };
  }

  const nowMs = Date.now();
  const lastPersistedMs = parseTimestampMs(config.lastSyncedAt);
  const effectiveLastMs = Math.max(lastAutoAttemptMs, lastPersistedMs);

  if (effectiveLastMs > 0 && nowMs - effectiveLastMs < KT_SUMMARY_THROTTLE_MS) {
    return { written: false, reason: 'throttled' };
  }

  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    try {
      const now = new Date();
      const resolvedMetrics = resolveEnabledMetrics(config.enabledMetrics);
      const payload = buildKtSummaryPayload({
        workOrders: params.workOrders,
        locations: params.locations,
        maintenancePlans: params.maintenancePlans,
        users: params.users,
        enabledMetrics: resolvedMetrics,
        now,
      });

      const contentHash = await computeKtSummaryHash(payload);
      if (config.lastContentHash && contentHash === config.lastContentHash) {
        return { written: false, reason: 'unchanged' };
      }

      lastAutoAttemptMs = now.getTime();
      await setDoc(doc(db, KT_SUMMARY_COLLECTION, config.summaryDocId!), payload);
      await setDoc(
        doc(db, ADMIN_ONLY_COLLECTION, KT_SUMMARY_CONFIG_DOC_ID),
        {
          lastSyncedAt: payload.generatedAt,
          lastSyncedAtText: payload.generatedAtText,
          lastContentHash: contentHash,
          updatedAt: payload.generatedAt,
        } satisfies Partial<AdminKtSummaryConfig>,
        { merge: true }
      );

      return { written: true, reason: 'updated' };
    } catch (err) {
      console.warn('Tự động đồng bộ KT-CSVC không thành công:', err);
      return { written: false, reason: 'error' };
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}
