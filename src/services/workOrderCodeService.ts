import { collection, doc, getDocs, query, runTransaction, where } from 'firebase/firestore';
import { db } from './firebase';

export type WorkOrderCodeType = 'CV' | 'BD' | 'AT' | 'SC-DIEN';

export const WORK_ORDER_CODE_TYPES: WorkOrderCodeType[] = ['CV', 'BD', 'AT', 'SC-DIEN'];

export const WORK_ORDER_CODE_PATTERN = /^(CV|BD|AT|SC-DIEN)-(\d{4})-(\d{2})-(\d+)$/;

export interface ParsedWorkOrderCode {
  type: WorkOrderCodeType;
  year: string;
  month: string;
  seq: number;
}

export interface RecalcWorkOrderCounterResult {
  type: WorkOrderCodeType;
  year: string;
  month: string;
  counterDocId: string;
  exists: boolean;
  previousSeq: number | null;
  newSeq: number | null;
  maxRemainingSeq: number;
  updated: boolean;
}

export function parseWorkOrderCode(code?: string | null): ParsedWorkOrderCode | null {
  if (!code || typeof code !== 'string') return null;
  const match = WORK_ORDER_CODE_PATTERN.exec(code.trim());
  if (!match) return null;
  const seq = Number.parseInt(match[4], 10);
  if (!Number.isInteger(seq) || seq < 0) return null;
  return {
    type: match[1] as WorkOrderCodeType,
    year: match[2],
    month: match[3],
    seq,
  };
}

export const WORK_ORDER_CODE_ERROR_MESSAGE = 'Không tạo được mã, thử lại';

export class WorkOrderCodeGenerationError extends Error {
  readonly cause?: unknown;

  constructor(message: string = WORK_ORDER_CODE_ERROR_MESSAGE, cause?: unknown) {
    super(message);
    this.name = 'WorkOrderCodeGenerationError';
    this.cause = cause;
  }
}

function formatDateToYearMonthHoChiMinh(date: Date): { year: string; month: string } {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);

  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  if (year && month) {
    return { year, month };
  }

  // Fallback cộng 7 giờ UTC
  const hcm = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return {
    year: String(hcm.getUTCFullYear()),
    month: String(hcm.getUTCMonth() + 1).padStart(2, '0'),
  };
}

/**
 * Xác định năm và tháng (2 chữ số) theo múi giờ Asia/Ho_Chi_Minh.
 * Nếu refDate là chuỗi YYYY-MM-DD (ngày kế hoạch), giữ nguyên năm-tháng trực tiếp để tránh lệch múi giờ.
 */
export function resolveYearMonthHoChiMinh(refDate?: Date | string): { year: string; month: string } {
  if (typeof refDate === 'string') {
    const trimmed = refDate.trim();
    const ymdMatch = /^(\d{4})-(\d{2})-\d{2}$/.exec(trimmed);
    if (ymdMatch) {
      return { year: ymdMatch[1], month: ymdMatch[2] };
    }
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return formatDateToYearMonthHoChiMinh(parsed);
    }
  } else if (refDate instanceof Date && !Number.isNaN(refDate.getTime())) {
    return formatDateToYearMonthHoChiMinh(refDate);
  }
  return formatDateToYearMonthHoChiMinh(new Date());
}

export function buildWorkOrderCounterDocId(
  type: WorkOrderCodeType,
  year: string,
  month: string
): string {
  return `${type}_${year}-${month}`;
}

export function formatWorkOrderCode(
  type: WorkOrderCodeType,
  year: string,
  month: string,
  seq: number
): string {
  const paddedSeq = String(seq).padStart(3, '0');
  return `${type}-${year}-${month}-${paddedSeq}`;
}

/**
 * Sinh mã công việc tăng dần theo từng loại và từng tháng (múi giờ Asia/Ho_Chi_Minh)
 * bằng Firestore runTransaction trên tài liệu `workOrderCounters/<loại>_<năm>-<tháng>`.
 *
 * - CV, SC-DIEN: truyền ngày tạo (mặc định new Date()).
 * - BD, AT: truyền ngày kế hoạch của kỳ (YYYY-MM-DD).
 * - Định dạng: <loại>-<năm>-<tháng 2 chữ số>-<số thứ tự tối thiểu 3 chữ số> (vượt 999 tự dài ra 1000, 1001...).
 */
export async function generateNextWorkOrderCode(
  type: WorkOrderCodeType,
  refDate?: Date | string
): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new WorkOrderCodeGenerationError(WORK_ORDER_CODE_ERROR_MESSAGE);
  }

  const { year, month } = resolveYearMonthHoChiMinh(refDate);
  const counterDocId = buildWorkOrderCounterDocId(type, year, month);
  const counterRef = doc(db, 'workOrderCounters', counterDocId);

  try {
    const nextSeq = await runTransaction(db, async (tx) => {
      const snap = await tx.get(counterRef);
      const now = new Date().toISOString();

      if (!snap.exists()) {
        tx.set(counterRef, {
          seq: 1,
          updatedAt: now,
        });
        return 1;
      }

      const rawSeq = snap.data()?.seq;
      const currentSeq = typeof rawSeq === 'number' ? rawSeq : Number(rawSeq);
      if (!Number.isInteger(currentSeq) || currentSeq < 0) {
        throw new Error(`Giá trị bộ đếm không hợp lệ tại workOrderCounters/${counterDocId}`);
      }

      const incremented = currentSeq + 1;
      tx.update(counterRef, {
        seq: incremented,
        updatedAt: now,
      });
      return incremented;
    });

    return formatWorkOrderCode(type, year, month, nextSeq);
  } catch (err) {
    console.error(`[WorkOrderCode] Lỗi giao dịch sinh mã ${counterDocId}:`, err);
    throw new WorkOrderCodeGenerationError(WORK_ORDER_CODE_ERROR_MESSAGE, err);
  }
}

/**
 * Tính lại và chỉ GIẢM bộ đếm mã công việc `workOrderCounters/<LOẠI>_<YYYY>-<MM>`
 * về số thứ tự lớn nhất còn tồn tại trong collection `workOrders` (hoặc 0 nếu không còn việc nào).
 *
 * - Chỉ cập nhật khi tài liệu bộ đếm tồn tại và `seq` hiện tại > `maxRemainingSeq`.
 * - Không bao giờ tăng `seq`; chỉ giữ nguyên hai trường `seq` và `updatedAt`.
 * - Chỉ dành cho Admin (theo Firestore Rules).
 */
export async function recalcCounterAfterDelete(
  type: WorkOrderCodeType,
  year: string,
  month: string
): Promise<RecalcWorkOrderCounterResult> {
  const normalizedYear = String(year).trim();
  const normalizedMonth = String(month).trim().padStart(2, '0');
  const prefix = `${type}-${normalizedYear}-${normalizedMonth}-`;

  const ordersQuery = query(
    collection(db, 'workOrders'),
    where('code', '>=', prefix),
    where('code', '<', `${prefix}\uf8ff`)
  );
  const ordersSnap = await getDocs(ordersQuery);

  let maxRemainingSeq = 0;
  ordersSnap.forEach((orderDoc) => {
    const rawCode = orderDoc.data()?.code;
    const parsed = parseWorkOrderCode(rawCode);
    if (
      parsed &&
      parsed.type === type &&
      parsed.year === normalizedYear &&
      parsed.month === normalizedMonth &&
      parsed.seq > maxRemainingSeq
    ) {
      maxRemainingSeq = parsed.seq;
    }
  });

  const counterDocId = buildWorkOrderCounterDocId(type, normalizedYear, normalizedMonth);
  const counterRef = doc(db, 'workOrderCounters', counterDocId);

  const txResult = await runTransaction(db, async (tx) => {
    const snap = await tx.get(counterRef);
    if (!snap.exists()) {
      return {
        exists: false,
        previousSeq: null as number | null,
        newSeq: null as number | null,
        updated: false,
      };
    }

    const rawSeq = snap.data()?.seq;
    const currentSeq = typeof rawSeq === 'number' ? rawSeq : Number(rawSeq);
    if (!Number.isInteger(currentSeq) || currentSeq < 0) {
      throw new Error(`Giá trị bộ đếm không hợp lệ tại workOrderCounters/${counterDocId}`);
    }

    if (currentSeq > maxRemainingSeq) {
      const targetSeq = Math.max(0, maxRemainingSeq);
      tx.update(counterRef, {
        seq: targetSeq,
        updatedAt: new Date().toISOString(),
      });
      return {
        exists: true,
        previousSeq: currentSeq,
        newSeq: targetSeq,
        updated: true,
      };
    }

    return {
      exists: true,
      previousSeq: currentSeq,
      newSeq: currentSeq,
      updated: false,
    };
  });

  return {
    type,
    year: normalizedYear,
    month: normalizedMonth,
    counterDocId,
    exists: txResult.exists,
    previousSeq: txResult.previousSeq,
    newSeq: txResult.newSeq,
    maxRemainingSeq,
    updated: txResult.updated,
  };
}
