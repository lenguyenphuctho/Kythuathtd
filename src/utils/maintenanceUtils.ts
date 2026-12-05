import {
  MaintenancePlan,
  MaintenancePlanType,
  FrequencyType,
  PpmTemplate,
  WorkOrder,
  UserProfile,
  LocationItem,
  getPlanType,
  getPlanChecklistMode,
  getPlanCompletionDays,
  isWorkOrderCompleted,
  isStoreTerminalStatus,
  getWorkOrderStatusLabel,
} from '../types';
import { collection, addDoc, updateDoc, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { db } from '../services/firebase';
import { triggerPushNotification, triggerPpmScheduledPush } from '../services/pushNotificationService';
import {
  generateNextWorkOrderCode,
  WorkOrderCodeGenerationError,
  WORK_ORDER_CODE_ERROR_MESSAGE,
} from '../services/workOrderCodeService';

interface YmdParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

function parseYmd(ymd?: string | null): YmdParts | null {
  if (!ymd) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Ngày hiện tại theo múi giờ Việt Nam (Asia/Ho_Chi_Minh), định dạng YYYY-MM-DD.
 */
export function getTodayHoChiMinh(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());

  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;

  if (y && m && d) {
    return `${y}-${m}-${d}`;
  }
  // Fallback cộng 7 giờ UTC
  const hcmNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return formatYmd(hcmNow.getUTCFullYear(), hcmNow.getUTCMonth() + 1, hcmNow.getUTCDate());
}

/**
 * Cộng/trừ số ngày trên chuỗi YYYY-MM-DD thuần lịch (không lệch múi giờ).
 */
export function addDaysYmd(ymd: string, days: number): string {
  const p = parseYmd(ymd) || parseYmd(getTodayHoChiMinh())!;
  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/**
 * Tính hạn hoàn thành công việc từ ngày kế hoạch và số ngày hoàn thành (1..13, mặc định 3).
 * Công thức: hạn hoàn thành = ngày kế hoạch + (completionDays - 1) ngày (tính theo lịch Asia/Ho_Chi_Minh).
 */
export function calculateWorkOrderDueYmd(planDueYmd: string, completionDays?: number | null): string {
  const baseYmd = parseYmd(planDueYmd) ? planDueYmd.trim().slice(0, 10) : getTodayHoChiMinh();
  const days = getPlanCompletionDays({ completionDays });
  return addDaysYmd(baseYmd, days - 1);
}

/**
 * Trả về [thứ Hai tuần 2, thứ Hai tuần 4] của tháng (month: 1..12) dạng YYYY-MM-DD.
 * Ví dụ: tháng 11/2026 -> ['2026-11-09', '2026-11-23']
 *        tháng 12/2026 -> ['2026-12-14', '2026-12-28']
 */
export function getSecondAndFourthMondaysOfMonth(year: number, month: number): [string, string] {
  const firstDayOfWeek = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=CN, 1=T2..6=T7
  const offsetToFirstMonday = (1 - firstDayOfWeek + 7) % 7;
  const firstMondayDay = 1 + offsetToFirstMonday;
  const secondMondayDay = firstMondayDay + 7;
  const fourthMondayDay = firstMondayDay + 21;

  return [
    formatYmd(year, month, secondMondayDay),
    formatYmd(year, month, fourthMondayDay),
  ];
}

/**
 * Tìm thứ Hai tuần 2 hoặc tuần 4 kế tiếp tính từ fromYmd (theo lịch Asia/Ho_Chi_Minh).
 * @param inclusive true: gợi ý hạn gần nhất >= fromYmd; false: hạn tiếp theo strictly > fromYmd
 */
export function getNextBiweeklyMondayDue(fromYmd: string, inclusive = false): string {
  const baseYmd = parseYmd(fromYmd) ? fromYmd.slice(0, 10) : getTodayHoChiMinh();
  const p = parseYmd(baseYmd)!;
  const [mon2, mon4] = getSecondAndFourthMondaysOfMonth(p.year, p.month);

  if (inclusive ? mon2 >= baseYmd : mon2 > baseYmd) return mon2;
  if (inclusive ? mon4 >= baseYmd : mon4 > baseYmd) return mon4;

  const nextMonth = p.month === 12 ? 1 : p.month + 1;
  const nextYear = p.month === 12 ? p.year + 1 : p.year;
  const [nextMon2] = getSecondAndFourthMondaysOfMonth(nextYear, nextMonth);
  return nextMon2;
}

/**
 * Trích xuất ngày YYYY-MM-DD từ dueDate của WorkOrder (giữ nguyên ngày theo Asia/Ho_Chi_Minh).
 */
export function getWorkOrderDueYmd(dueDate?: string): string {
  if (!dueDate) return '';
  const trimmed = dueDate.trim();
  // Nếu đã lưu dạng YYYY-MM-DD hoặc YYYY-MM-DDTHH:mm:ss...
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(trimmed);
  if (match) {
    return match[1];
  }
  const dt = new Date(trimmed);
  if (isNaN(dt.getTime())) return '';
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
 * Chuẩn hóa chuỗi ngày / ISO timestamp thành YYYY-MM-DD theo múi giờ Asia/Ho_Chi_Minh.
 */
export function toHoChiMinhYmdFromRaw(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = raw.trim();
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
 * Hàm dùng chung duy nhất lấy ngày bắt đầu của công việc (YYYY-MM-DD theo Asia/Ho_Chi_Minh).
 * Ưu tiên job.startDate nếu có; ngược lại lấy ngày của job.createdAt.
 */
export function getJobStartDate(
  job?: Pick<WorkOrder, 'startDate' | 'createdAt'> | null
): string {
  if (!job) return '';
  if (job.startDate) {
    const p = parseYmd(job.startDate);
    if (p) return formatYmd(p.year, p.month, p.day);
  }
  return toHoChiMinhYmdFromRaw(job.createdAt);
}

/**
 * Hàm dùng chung duy nhất xác định công việc đang ở trạng thái "Hẹn trước".
 * Chỉ tính theo ngày hiện tại (không ghi Firestore):
 * đúng khi có startDate hợp lệ, startDate > hôm nay (Asia/Ho_Chi_Minh), và việc chưa kết thúc.
 */
export function isScheduledJob(
  job?: Pick<WorkOrder, 'startDate' | 'status'> | null,
  todayYmd: string = getTodayHoChiMinh()
): boolean {
  if (!job || !job.startDate) return false;
  if (isWorkOrderCompleted(job) || isStoreTerminalStatus(job.status)) {
    return false;
  }
  const p = parseYmd(job.startDate);
  if (!p) return false;
  const startYmd = formatYmd(p.year, p.month, p.day);
  return startYmd > todayYmd;
}

/**
 * Định dạng chuỗi YYYY-MM-DD thành dd/mm để hiển thị nhãn hẹn trước.
 */
export function formatYmdDdMm(ymd?: string | null): string {
  const p = parseYmd(ymd);
  if (!p) return '';
  return `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}`;
}

/**
 * Kiểm tra công việc có quá hạn hay không dựa trên dueDate (ngày lịch Asia/Ho_Chi_Minh).
 * Công việc đang 'Chờ duyệt', đang 'Hẹn trước', hoặc đã 'Hoàn thành' / 'Đã đóng' KHÔNG bị tính là quá hạn.
 */
export function isWorkOrderOverdue(
  wo?: Pick<WorkOrder, 'dueDate' | 'status' | 'startDate'> | null,
  todayYmd: string = getTodayHoChiMinh()
): boolean {
  if (!wo || !wo.dueDate) return false;
  if (isScheduledJob(wo, todayYmd)) return false;
  if (isWorkOrderCompleted(wo) || isStoreTerminalStatus(wo.status) || wo.status === 'Chờ duyệt') {
    return false;
  }
  const dueYmd = getWorkOrderDueYmd(wo.dueDate);
  if (!dueYmd) return false;
  return dueYmd < todayYmd;
}

export function calculateNextDueDate(
  fromIsoDateString: string,
  type: FrequencyType,
  value: number
): string {
  if (type === 'biweekly_mon_2_4') {
    return getNextBiweeklyMondayDue(fromIsoDateString, false);
  }

  const p = parseYmd(fromIsoDateString) || parseYmd(getTodayHoChiMinh())!;
  const val = Math.max(1, value || 1);
  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day));

  switch (type) {
    case 'ngay':
      dt.setUTCDate(dt.getUTCDate() + val);
      break;
    case 'tuan':
      dt.setUTCDate(dt.getUTCDate() + val * 7);
      break;
    case 'thang':
      dt.setUTCMonth(dt.getUTCMonth() + val);
      break;
    case 'quy':
      dt.setUTCMonth(dt.getUTCMonth() + val * 3);
      break;
    case 'nam':
      dt.setUTCFullYear(dt.getUTCFullYear() + val);
      break;
  }

  return formatYmd(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function getMaintenanceDueStatus(
  nextDueStr: string,
  todayYmd: string = getTodayHoChiMinh()
): {
  status: 'overdue' | 'due_soon' | 'upcoming';
  label: string;
  badgeClass: string;
} {
  const todayParts = parseYmd(todayYmd)!;
  const dueParts = parseYmd(nextDueStr) || todayParts;

  const todayMs = Date.UTC(todayParts.year, todayParts.month - 1, todayParts.day);
  const dueMs = Date.UTC(dueParts.year, dueParts.month - 1, dueParts.day);
  const diffDays = Math.round((dueMs - todayMs) / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    return {
      status: 'overdue',
      label: `Quá hạn ${Math.abs(diffDays)} ngày`,
      badgeClass: 'bg-rose-100 text-rose-800 border-rose-300 font-bold',
    };
  } else if (diffDays <= 7) {
    return {
      status: 'due_soon',
      label: diffDays === 0 ? 'Đến hạn hôm nay' : `Đến hạn trong ${diffDays} ngày`,
      badgeClass: 'bg-amber-100 text-amber-800 border-amber-300 font-bold',
    };
  } else {
    return {
      status: 'upcoming',
      label: `Còn ${diffDays} ngày`,
      badgeClass: 'bg-emerald-100 text-emerald-800 border-emerald-300',
    };
  }
}

/**
 * Đánh giá trạng thái thực hiện của một kế hoạch dựa theo công việc sinh ra (dueDate, Chờ duyệt)
 * hoặc hạn hoàn thành kỳ kế tiếp nếu chưa có công việc mở.
 */
export function getPlanExecutionStatus(
  plan: MaintenancePlan,
  workOrders: WorkOrder[],
  todayYmd: string = getTodayHoChiMinh()
): {
  status: 'overdue' | 'due_soon' | 'upcoming' | 'pending_approval';
  label: string;
  badgeClass: string;
} {
  const openOrders = workOrders.filter(
    (wo) => wo.planId === plan.id && !isWorkOrderCompleted(wo)
  );

  if (openOrders.length > 0) {
    // Công việc quá hạn (loại trừ 'Chờ duyệt' và việc đã hoàn thành)
    const overdueOrders = openOrders
      .filter((wo) => isWorkOrderOverdue(wo, todayYmd))
      .sort((a, b) =>
        (getWorkOrderDueYmd(a.dueDate) || '9999-12-31').localeCompare(
          getWorkOrderDueYmd(b.dueDate) || '9999-12-31'
        )
      );

    if (overdueOrders.length > 0) {
      return getMaintenanceDueStatus(
        getWorkOrderDueYmd(overdueOrders[0].dueDate),
        todayYmd
      );
    }

    // Nếu mọi việc mở của kế hoạch đều đang 'Chờ duyệt' -> không tính quá hạn
    const activeNonPending = openOrders
      .filter((wo) => wo.status !== 'Chờ duyệt')
      .sort((a, b) =>
        (getWorkOrderDueYmd(a.dueDate) || '9999-12-31').localeCompare(
          getWorkOrderDueYmd(b.dueDate) || '9999-12-31'
        )
      );

    if (activeNonPending.length === 0) {
      return {
        status: 'pending_approval',
        label: getWorkOrderStatusLabel('Chờ duyệt'),
        badgeClass: 'bg-orange-100 text-orange-800 border-orange-300 font-bold',
      };
    }

    const activeDueYmd = getWorkOrderDueYmd(activeNonPending[0].dueDate);
    if (activeDueYmd) {
      return getMaintenanceDueStatus(activeDueYmd, todayYmd);
    }
  }

  // Chưa có công việc mở (đợi đến hạn hoặc chưa sinh việc): tính theo hạn hoàn thành kỳ kế tiếp
  const planCompletionDueYmd = calculateWorkOrderDueYmd(plan.nextDue, plan.completionDays);
  return getMaintenanceDueStatus(planCompletionDueYmd, todayYmd);
}

export function getFrequencyLabel(type: FrequencyType, value: number): string {
  if (type === 'biweekly_mon_2_4') {
    return '2 lần/tháng (T2 tuần 2 & 4)';
  }
  const valStr = value > 1 ? `${value} ` : '';
  switch (type) {
    case 'ngay':
      return `${valStr}ngày/lần`;
    case 'tuan':
      return `${valStr}tuần/lần`;
    case 'thang':
      return `${valStr}tháng/lần`;
    case 'quy':
      return `${valStr}quý/lần`;
    case 'nam':
      return `${valStr}năm/lần`;
  }
}

export function getPlanTypeLabel(planType?: MaintenancePlanType): string {
  return planType === 'safety' ? 'An toàn' : 'Bảo dưỡng';
}

// Mutex + bộ nhớ đệm ngắn hạn để chống tạo trùng khi bấm quét nhiều lần liên tiếp
let activeScanPromise: Promise<number> | null = null;
const recentlyGeneratedKeys = new Map<string, number>();

/**
 * Quét tất cả kế hoạch Bảo dưỡng & An toàn đang kích hoạt và tự động sinh công việc
 * nếu nextDue <= hôm nay + 3 ngày (múi giờ Asia/Ho_Chi_Minh), chống trùng tuyệt đối.
 */
export async function checkAndGenerateMaintenanceWorkOrders(
  plans: MaintenancePlan[],
  workOrders: WorkOrder[],
  currentUser: UserProfile,
  ppmTemplates: Partial<Record<MaintenancePlanType, PpmTemplate>> = {},
  options?: { onCodeError?: (msg: string) => void; locations?: LocationItem[] }
): Promise<number> {
  if (activeScanPromise) {
    return activeScanPromise;
  }

  activeScanPromise = (async () => {
    const todayHcm = getTodayHoChiMinh();
    const thresholdStr = addDaysYmd(todayHcm, 3);
    const locationNameMap = new Map(
      (options?.locations || []).map((loc) => [loc.id, loc.name])
    );

    // Cache tạm mẫu chung trong 1 lượt quét để tránh gọi Firestore lặp lại
    const resolvedTemplates: Partial<Record<MaintenancePlanType, PpmTemplate | null>> = {
      ...ppmTemplates,
    };
    const getTemplateForType = async (type: MaintenancePlanType): Promise<PpmTemplate | null> => {
      if (Object.prototype.hasOwnProperty.call(resolvedTemplates, type)) {
        return resolvedTemplates[type] || null;
      }
      try {
        const snap = await getDoc(doc(db, 'ppmTemplates', type));
        const tpl = snap.exists() ? (snap.data() as PpmTemplate) : null;
        resolvedTemplates[type] = tpl;
        return tpl;
      } catch (err) {
        console.warn(`Không thể đọc mẫu ppmTemplates/${type}:`, err);
        resolvedTemplates[type] = null;
        return null;
      }
    };

    // Dọn cache tạm quá 60 giây
    const nowMs = Date.now();
    for (const [k, ts] of recentlyGeneratedKeys.entries()) {
      if (nowMs - ts > 60_000) {
        recentlyGeneratedKeys.delete(k);
      }
    }

    let generatedCount = 0;

    for (const plan of plans) {
      if (!plan.active || !plan.nextDue) continue;

      const targetDue = plan.nextDue.slice(0, 10);
      if (targetDue > thresholdStr) continue;

      const effectivePlanType = getPlanType(plan);
      const completionDays = getPlanCompletionDays(plan);
      const workOrderDueYmd = calculateWorkOrderDueYmd(targetDue, completionDays);
      const dedupeKey = `${plan.id}::${targetDue}`;

      // 1. Kiểm tra cache tạm tránh click đúp trong lúc snapshot chưa kịp về
      if (recentlyGeneratedKeys.has(dedupeKey)) {
        continue;
      }

      // 2. Kiểm tra danh sách công việc đang có trong state
      const matchExistingInList = (orders: Array<Partial<WorkOrder>>) =>
        orders.some((wo) => {
          if (wo.planId !== plan.id) return false;
          const woDueYmd = getWorkOrderDueYmd(wo.dueDate);
          if (woDueYmd === workOrderDueYmd || woDueYmd === targetDue) return true;
          // Với kế hoạch bảo dưỡng chu kỳ thường (không phải 2 lần/tháng), giữ hành vi cũ: đang có việc mở thì không tạo thêm
          if (plan.frequencyType !== 'biweekly_mon_2_4' && !isWorkOrderCompleted(wo)) {
            return true;
          }
          return false;
        });

      let existing = matchExistingInList(workOrders);

      // 3. Với Admin, đối chiếu trực tiếp thêm từ Firestore để chống trùng tuyệt đối giữa các lần quét liên tiếp
      if (!existing && currentUser.role === 'admin') {
        try {
          const snap = await getDocs(
            query(collection(db, 'workOrders'), where('planId', '==', plan.id))
          );
          const dbOrders = snap.docs.map((d) => d.data() as Partial<WorkOrder>);
          existing = matchExistingInList(dbOrders);
        } catch (qErr) {
          console.warn(`Không thể đối chiếu Firestore cho kế hoạch ${plan.id}:`, qErr);
        }
      }

      if (existing) {
        // Nếu là chu kỳ 2 lần/tháng mà việc cho targetDue đã tồn tại nhưng nextDue vẫn dừng ở targetDue -> đẩy sang kỳ tiếp theo
        if (plan.frequencyType === 'biweekly_mon_2_4') {
          const nextScheduled = getNextBiweeklyMondayDue(targetDue, false);
          if (nextScheduled > targetDue) {
            await updateDoc(doc(db, 'maintenancePlans', plan.id), {
              nextDue: nextScheduled,
            }).catch((err) => console.warn('Không thể cập nhật nextDue kỳ tiếp theo:', err));
          }
        }
        continue;
      }

      // 4. Chuẩn bị dữ liệu công việc mới với tiền tố [Bảo dưỡng] hoặc [An toàn], lưu planId và planType
      const codePrefix = effectivePlanType === 'safety' ? 'AT' : 'BD';
      const now = new Date().toISOString();

      const titlePrefix = effectivePlanType === 'safety' ? '[An toàn]' : '[Bảo dưỡng]';
      const generatedTitle = plan.title.trim().startsWith(titlePrefix)
        ? plan.title.trim()
        : `${titlePrefix} ${plan.title.trim()}`;

      const planChecklistMode = getPlanChecklistMode(plan);
      const sharedTemplate =
        planChecklistMode === 'template' ? await getTemplateForType(effectivePlanType) : null;
      const useTemplateSnapshot =
        planChecklistMode === 'template' &&
        Boolean(sharedTemplate && Array.isArray(sharedTemplate.items) && sharedTemplate.items.length > 0);

      const checklistSnapshot = useTemplateSnapshot && sharedTemplate
        ? sharedTemplate.items.map((item) => ({
            no: item.no || '',
            name: item.name || '',
            criteria: item.criteria || '',
            templateNote: item.templateNote || '',
            isKey: Boolean(item.isKey),
            sectionCode: item.sectionCode || '',
            sectionTitle: item.sectionTitle || '',
          }))
        : undefined;

      const checklistItems = useTemplateSnapshot
        ? undefined
        : (plan.checklist || []).map((text) => ({
            text,
            done: false,
            note: '',
          }));

      const typeDescLabel =
        effectivePlanType === 'safety' ? 'kiểm tra an toàn' : 'bảo dưỡng định kỳ';

      try {
        recentlyGeneratedKeys.set(dedupeKey, Date.now());
        // Sinh mã BD/AT theo NGÀY KẾ HOẠCH của kỳ (targetDue), không theo ngày tạo phiếu
        const code = await generateNextWorkOrderCode(codePrefix, targetDue);

        const newOrder: Record<string, any> = {
          code,
          source: 'internal',
          orderType: 'maintenance',
          planType: effectivePlanType,
          title: generatedTitle,
          description: `Công việc ${typeDescLabel} tự động theo kế hoạch: ${plan.title}. Chu kỳ: ${getFrequencyLabel(plan.frequencyType, plan.frequencyValue)}.`,
          priority: 'trung_binh',
          status: 'Mới',
          locationId: plan.locationId,
          requesterId: currentUser.uid,
          requesterName:
            effectivePlanType === 'safety'
              ? 'Hệ thống (Checklist an toàn)'
              : 'Hệ thống (Bảo dưỡng định kỳ)',
          requesterEmail: currentUser.email,
          // 10:00Z = 17:00 Asia/Ho_Chi_Minh, đảm bảo đúng ngày ở mọi múi giờ
          dueDate: `${workOrderDueYmd}T10:00:00.000Z`,
          createdAt: now,
          planId: plan.id,
          checklistResults: useTemplateSnapshot ? {} : checklistItems,
        };

        if (useTemplateSnapshot && checklistSnapshot && sharedTemplate) {
          newOrder.checklistSnapshot = checklistSnapshot;
          newOrder.templateVersion = Number(sharedTemplate.version) || 1;
        }

        if (plan.equipmentId) newOrder.equipmentId = plan.equipmentId;
        if (plan.electricalAssetId) newOrder.electricalAssetId = plan.electricalAssetId;
        if (plan.assigneeId) newOrder.assigneeId = plan.assigneeId;
        if (plan.assigneeName) newOrder.assigneeName = plan.assigneeName;

        const docRef = await addDoc(collection(db, 'workOrders'), newOrder);

        // Nếu chu kỳ là 2 lần/tháng (thứ Hai tuần 2 và tuần 4): tự chuyển nextDue sang hạn kế tiếp
        if (plan.frequencyType === 'biweekly_mon_2_4') {
          const nextScheduled = getNextBiweeklyMondayDue(targetDue, false);
          await updateDoc(doc(db, 'maintenancePlans', plan.id), {
            nextDue: nextScheduled,
          }).catch((err) => console.warn('Lỗi cập nhật nextDue sau khi sinh việc:', err));
        }

        // Ghi lịch sử
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId: docRef.id,
          actorId: currentUser.uid,
          actorName: 'Hệ thống',
          action:
            effectivePlanType === 'safety'
              ? 'Tự động tạo phiếu checklist an toàn'
              : 'Tự động tạo phiếu bảo dưỡng',
          details: `Tạo từ kế hoạch "${plan.title}" (Kỳ: ${targetDue}, hạn hoàn thành: ${workOrderDueYmd})`,
          timestamp: now,
        });

        const resolvedLocationName =
          locationNameMap.get(plan.locationId) || newOrder.locationName || '';

        // Push notification non-blocking
        triggerPushNotification('new_request', docRef.id, {
          actorName: effectivePlanType === 'safety' ? 'Hệ thống an toàn' : 'Hệ thống bảo dưỡng',
          workOrderCode: newOrder.code,
          workOrderTitle: newOrder.title,
          locationName: resolvedLocationName,
          priority: newOrder.priority || 'trung_binh',
          changes: `tự động tạo từ kế hoạch ${typeDescLabel} "${plan.title}"`,
        });

        // Push notification tới Cửa hàng trưởng của cơ sở về lịch bảo dưỡng / an toàn mới
        triggerPpmScheduledPush({
          workOrderId: docRef.id,
          workOrderCode: newOrder.code,
          workOrderTitle: newOrder.title,
          locationId: plan.locationId,
          locationName: resolvedLocationName,
          planType: effectivePlanType,
          dueDate: workOrderDueYmd,
          actorName: effectivePlanType === 'safety' ? 'Hệ thống an toàn' : 'Hệ thống bảo dưỡng',
        });

        generatedCount++;
      } catch (e) {
        recentlyGeneratedKeys.delete(dedupeKey);
        if (e instanceof WorkOrderCodeGenerationError) {
          options?.onCodeError?.(WORK_ORDER_CODE_ERROR_MESSAGE);
        }
        console.error('Error generating maintenance/safety workOrder:', e);
      }
    }

    return generatedCount;
  })();

  try {
    return await activeScanPromise;
  } finally {
    activeScanPromise = null;
  }
}
