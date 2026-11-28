import {
  addDoc,
  collection,
  doc,
  getDoc,
  runTransaction,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { PHOTO_STORAGE } from '../config/photoStorage';
import {
  ToolKit,
  ToolKitCheck,
  ToolKitCheckItemResult,
  ToolKitItem,
  ToolKitItemStatus,
  ToolKitPhoto,
  ToolKitReport,
  ToolKitReportKind,
  ToolKitTemplate,
  ToolKitTemplateItem,
  UserProfile,
} from '../types';
import {
  triggerToolKitCheckOpenedPush,
  triggerToolKitCheckReworkPush,
  triggerToolKitCheckSubmittedPush,
  triggerToolKitReportCreatedPush,
  triggerToolKitReportHandledPush,
} from './pushNotificationService';

export const STANDARD_TOOLKIT_TEMPLATE_DOC_ID = 'standard';
export const DEFAULT_SUPPLEMENT_DAYS = 14;
export const MAX_KIT_PHOTOS_PER_GROUP = 2;
export const MIN_CHECK_OVERALL_PHOTOS = 2;
export const MAX_CHECK_OVERALL_PHOTOS = 4;
export const MAX_CHECK_ITEM_PHOTOS = 3;

export interface FirestoreKitPhotoInput {
  imageData: string;
  thumb: string;
  takenAt?: string;
}

/**
 * Lấy ngày hôm nay theo múi giờ Asia/Ho_Chi_Minh định dạng yyyy-mm-dd
 */
export function getTodayHoChiMinhDate(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // Fallback below
  }
  const hcm = new Date(Date.now() + 7 * 60 * 60 * 1000);
  const y = hcm.getUTCFullYear();
  const m = String(hcm.getUTCMonth() + 1).padStart(2, '0');
  const d = String(hcm.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseYmdToUtcDayNumber(ymd?: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

/**
 * Cộng thêm số ngày lịch vào chuỗi yyyy-mm-dd.
 */
export function addDaysToYmd(ymd: string, days: number): string {
  const dayNum = parseYmdToUtcDayNumber(ymd) ?? parseYmdToUtcDayNumber(getTodayHoChiMinhDate())!;
  const target = new Date((dayNum + days) * 86400000);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Kiểm tra món 'Chờ mua bổ sung' có quá hạn chưa (> replaceDeadline).
 * Trả về số ngày quá hạn (>= 1) hoặc 0 nếu chưa quá hạn.
 */
export function getKitItemSupplementOverdueDays(item: Pick<ToolKitItem, 'status' | 'replaceDeadline'>): number {
  if (item.status !== 'Chờ mua bổ sung' || !item.replaceDeadline) return 0;
  const todayDay = parseYmdToUtcDayNumber(getTodayHoChiMinhDate());
  const dueDay = parseYmdToUtcDayNumber(item.replaceDeadline);
  if (todayDay === null || dueDay === null) return 0;
  const diff = todayDay - dueDay;
  return diff >= 1 ? diff : 0;
}

/**
 * Bộ đang giữ có ít nhất 1 món quá hạn bổ sung.
 */
export function kitHasOverdueSupplement(kit: Pick<ToolKit, 'status' | 'items'>): boolean {
  if (kit.status !== 'Đang giữ' || !Array.isArray(kit.items)) return false;
  return kit.items.some((item) => getKitItemSupplementOverdueDays(item) >= 1);
}

function buildEventIsoForDate(ymd?: string): string {
  const clean = (ymd || '').trim();
  const today = getTodayHoChiMinhDate();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean) || clean === today) {
    return new Date().toISOString();
  }
  const d = new Date(`${clean}T09:00:00+07:00`);
  if (Number.isNaN(d.getTime())) return new Date().toISOString();
  return d.toISOString();
}

function sanitizeToolKitItem(item: ToolKitItem): ToolKitItem {
  const cleaned: ToolKitItem = {
    no: Number(item.no),
    name: String(item.name || '').trim(),
    qty: Math.max(1, Math.round(Number(item.qty) || 1)),
    status: (item.status || 'Đủ') as ToolKitItemStatus,
    note: typeof item.note === 'string' ? item.note : '',
  };
  if (cleaned.status === 'Chờ mua bổ sung' && item.replaceDeadline) {
    cleaned.replaceDeadline = String(item.replaceDeadline).trim();
  }
  return cleaned;
}

/**
 * Chuẩn hóa danh sách món của mẫu bộ đồ nghề:
 * - Đánh lại STT liên tục từ 1
 * - Làm sạch tên món
 * - Số lượng nguyên >= 1
 * - Đơn giá số >= 0
 */
export function normalizeTemplateItems(
  rawItems: Array<{ no?: number; name: string; qty: number; unitPrice: number }>
): ToolKitTemplateItem[] {
  return rawItems
    .map((item) => ({
      name: String(item.name || '').replace(/\s+/g, ' ').trim(),
      qty: Math.max(1, Math.round(Number(item.qty) || 1)),
      unitPrice: Math.max(0, Math.round(Number(item.unitPrice) || 0)),
    }))
    .filter((item) => item.name.length > 0)
    .map((item, idx) => ({
      no: idx + 1,
      name: item.name,
      qty: item.qty,
      unitPrice: item.unitPrice,
    }));
}

/**
 * Lưu mẫu bộ đồ nghề chuẩn tại toolKitTemplates/standard (chỉ admin).
 * Tăng version lên 1 mỗi lần lưu. Giữ đúng 4 trường: items, version, updatedAt, updatedBy.
 */
export async function saveStandardToolKitTemplate(params: {
  items: ToolKitTemplateItem[];
  updatedByUid: string;
}): Promise<ToolKitTemplate> {
  const { updatedByUid } = params;
  const cleanedItems = normalizeTemplateItems(params.items);
  if (cleanedItems.length === 0) {
    throw new Error('Mẫu bộ đồ nghề phải có ít nhất 1 món đồ nghề hợp lệ.');
  }

  const templateRef = doc(db, 'toolKitTemplates', STANDARD_TOOLKIT_TEMPLATE_DOC_ID);
  const path = `toolKitTemplates/${STANDARD_TOOLKIT_TEMPLATE_DOC_ID}`;

  let nextVersion = 1;
  try {
    const snap = await getDoc(templateRef);
    if (snap.exists()) {
      const prevVersion = Number(snap.data()?.version);
      if (Number.isInteger(prevVersion) && prevVersion >= 1) {
        nextVersion = prevVersion + 1;
      } else {
        nextVersion = 1;
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }

  const payload: ToolKitTemplate = {
    items: cleanedItems,
    version: nextVersion,
    updatedAt: new Date().toISOString(),
    updatedBy: updatedByUid,
  };

  try {
    await setDoc(templateRef, payload);
    return payload;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
    throw err;
  }
}

/**
 * Cấp bộ đồ nghề cho kỹ thuật viên (chỉ admin).
 * Ghi tuần tự 3 document:
 * 1) toolKits/{kitId} (KHÔNG chứa giá tiền)
 * 2) toolKitValues/{kitId} (cùng kitId, chứa đơn giá và tổng giá trị)
 * 3) toolKitEvents/{autoId} (nhật ký sự kiện 'giao')
 */
export async function issuePersonalToolKit(params: {
  technician: UserProfile;
  issuedAt: string; // yyyy-mm-dd
  issuedByName: string;
  note?: string;
  template: ToolKitTemplate;
  actorId: string;
  actorName: string;
  existingKits: ToolKit[];
}): Promise<{ kitId: string }> {
  const {
    technician,
    issuedAt,
    issuedByName,
    note = '',
    template,
    actorId,
    actorName,
    existingKits,
  } = params;

  if (!technician?.uid) {
    throw new Error('Vui lòng chọn kỹ thuật viên nhận bộ đồ nghề.');
  }

  const trimmedIssuedAt = (issuedAt || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmedIssuedAt)) {
    throw new Error('Ngày nhận không hợp lệ (định dạng yyyy-mm-dd).');
  }

  const trimmedIssuer = (issuedByName || '').trim();
  if (!trimmedIssuer) {
    throw new Error('Vui lòng nhập tên người bàn giao.');
  }

  if (!template?.items || template.items.length === 0) {
    throw new Error('Chưa có mẫu bộ đồ nghề chuẩn. Vui lòng tải lên mẫu trước khi cấp.');
  }

  const alreadyHolding = existingKits.some(
    (k) => k.technicianId === technician.uid && k.status === 'Đang giữ'
  );
  if (alreadyHolding) {
    throw new Error(
      `Kỹ thuật viên "${technician.displayName || technician.email}" hiện đang giữ một bộ đồ nghề (trạng thái "Đang giữ"). Mỗi kỹ thuật viên chỉ được giữ tối đa 1 bộ.`
    );
  }

  const nowIso = new Date().toISOString();
  const technicianName = (technician.displayName || technician.email || technician.uid).trim();
  const normalizedItems = normalizeTemplateItems(template.items);

  const kitRef = doc(collection(db, 'toolKits'));
  const kitId = kitRef.id;

  // 1) toolKits/{kitId} — tuyệt đối KHÔNG lưu unitPrice / total
  const kitPayload = {
    technicianId: technician.uid,
    technicianName,
    issuedAt: trimmedIssuedAt,
    issuedByName: trimmedIssuer,
    status: 'Đang giữ',
    templateVersion: Number.isInteger(template.version) ? template.version : 1,
    items: normalizedItems.map((item) => ({
      no: item.no,
      name: item.name,
      qty: item.qty,
      status: 'Đủ',
    })),
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  try {
    await setDoc(kitRef, kitPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `toolKits/${kitId}`);
    throw err;
  }

  // 2) toolKitValues/{kitId} — lưu riêng đơn giá & tổng tiền (chỉ admin đọc/ghi)
  const valueItems = normalizedItems.map((item) => ({
    no: item.no,
    unitPrice: item.unitPrice,
  }));
  const totalValue = normalizedItems.reduce(
    (sum, item) => sum + item.qty * item.unitPrice,
    0
  );
  const valuePayload = {
    items: valueItems,
    total: Math.round(totalValue),
    updatedAt: nowIso,
  };

  try {
    await setDoc(doc(db, 'toolKitValues', kitId), valuePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `toolKitValues/${kitId}`);
    throw err;
  }

  // 3) toolKitEvents/{autoId} — ghi nhật ký giao bộ
  const eventPayload = {
    kitId,
    technicianId: technician.uid,
    technicianName,
    type: 'giao',
    note: note.trim(),
    actorId,
    actorName: (actorName || trimmedIssuer).trim(),
    at: nowIso,
  };

  try {
    await addDoc(collection(db, 'toolKitEvents'), eventPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'toolKitEvents');
    throw err;
  }

  return { kitId };
}

/**
 * Kỹ thuật viên gửi báo cáo (hỏng / mất / đã mua bổ sung) cho một món trong bộ đang giữ.
 * Ghi nguyên tử toolKitReports + toolPhotos (khi PHOTO_STORAGE === 'firestore').
 */
export async function createToolKitReport(params: {
  kit: ToolKit;
  item: ToolKitItem;
  kind: ToolKitReportKind;
  note: string;
  photos: FirestoreKitPhotoInput[];
  reporterUid: string;
  reporterName: string;
}): Promise<{ reportId: string }> {
  const { kit, item, kind, note, photos, reporterUid, reporterName } = params;

  if (kit.status !== 'Đang giữ') {
    throw new Error('Chỉ có thể gửi báo cáo cho bộ đồ nghề đang giữ.');
  }

  const cleanNote = note.trim();
  if ((kind === 'hỏng' || kind === 'mất') && !cleanNote) {
    throw new Error('Vui lòng nhập ghi chú mô tả tình trạng.');
  }

  if (kind === 'hỏng' && (photos.length < 1 || photos.length > MAX_KIT_PHOTOS_PER_GROUP)) {
    throw new Error(`Báo hỏng cần tối thiểu 1 và tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh.`);
  }
  if (kind === 'đã mua bổ sung' && (photos.length < 1 || photos.length > MAX_KIT_PHOTOS_PER_GROUP)) {
    throw new Error(`Báo đã mua bổ sung cần tối thiểu 1 và tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh chụp món mới.`);
  }
  if (kind === 'mất' && photos.length > MAX_KIT_PHOTOS_PER_GROUP) {
    throw new Error(`Chỉ được chọn tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh.`);
  }

  if (photos.length > 0) {
    if (PHOTO_STORAGE !== 'firestore') {
      throw new Error('Chế độ lưu ảnh Drive cho bộ đồ nghề cá nhân chưa hỗ trợ — vui lòng giữ PHOTO_STORAGE = "firestore".');
    }
    if (photos.some((p) => !p.imageData || !p.thumb)) {
      throw new Error('Có ảnh chưa được xử lý nén hợp lệ. Vui lòng kiểm tra lại.');
    }
  }

  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  const reportRef = doc(collection(db, 'toolKitReports'));
  const reportId = reportRef.id;

  batch.set(reportRef, {
    kitId: kit.id,
    reporterId: reporterUid,
    reporterName: reporterName.trim(),
    technicianId: kit.technicianId,
    itemNo: item.no,
    itemName: item.name,
    kind,
    note: cleanNote,
    photoCount: photos.length,
    status: 'Chờ xử lý',
    adminNote: '',
    handledBy: '',
    handledAt: '',
    createdAt: nowIso,
  });

  for (const photo of photos) {
    const photoRef = doc(collection(db, 'toolPhotos'));
    batch.set(photoRef, {
      kind: 'kit',
      ownerId: kit.technicianId,
      kitId: kit.id,
      refType: 'report',
      refId: reportId,
      phase: 'report',
      storage: 'firestore',
      imageData: photo.imageData,
      thumb: photo.thumb,
      takenBy: reporterUid,
      takenAt: photo.takenAt || nowIso,
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'toolKitReports');
    throw err;
  }

  triggerToolKitReportCreatedPush({
    reportId,
    kitId: kit.id,
    itemNo: item.no,
    itemName: item.name,
    kind,
    note: cleanNote,
    actorName: reporterName.trim(),
  });

  return { reportId };
}

/**
 * Admin từ chối một báo cáo đang 'Chờ xử lý'.
 * Món đồ nghề giữ nguyên trạng thái hiện tại.
 */
export async function rejectToolKitReport(params: {
  report: ToolKitReport;
  adminNote: string;
  actorName: string;
}): Promise<void> {
  const { report, adminNote, actorName } = params;
  const cleanAdminNote = adminNote.trim();
  if (!cleanAdminNote) {
    throw new Error('Vui lòng nhập lý do từ chối.');
  }

  const nowIso = new Date().toISOString();
  const reportRef = doc(db, 'toolKitReports', report.id);

  try {
    await updateDoc(reportRef, {
      status: 'Từ chối',
      adminNote: cleanAdminNote,
      handledBy: actorName.trim(),
      handledAt: nowIso,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolKitReports/${report.id}`);
    throw err;
  }

  triggerToolKitReportHandledPush({
    reportId: report.id,
    kitId: report.kitId,
    technicianId: report.technicianId,
    itemNo: report.itemNo,
    itemName: report.itemName,
    kind: report.kind,
    decision: 'Từ chối',
    adminNote: cleanAdminNote,
    actorName: actorName.trim(),
  });
}

/**
 * Admin: Đổi mới một món (từ báo cáo 'hỏng' hoặc thao tác trực tiếp trên bộ).
 * Đặt item.status = 'Đủ', xóa replaceDeadline, ghi event 'đổi mới', lưu ảnh 'old'/'new' (nếu có),
 * và đánh dấu báo cáo 'Đã xử lý' nếu có.
 */
export async function replaceToolKitItem(params: {
  kit: ToolKit;
  itemNo: number;
  actionDate: string; // yyyy-mm-dd
  note: string;
  newPhotos?: FirestoreKitPhotoInput[];
  oldPhotos?: FirestoreKitPhotoInput[];
  actorId: string;
  actorName: string;
  report?: ToolKitReport;
}): Promise<{ eventId: string }> {
  const {
    kit,
    itemNo,
    actionDate,
    note,
    newPhotos = [],
    oldPhotos = [],
    actorId,
    actorName,
    report,
  } = params;

  if (newPhotos.length > MAX_KIT_PHOTOS_PER_GROUP || oldPhotos.length > MAX_KIT_PHOTOS_PER_GROUP) {
    throw new Error(`Mỗi loại ảnh chỉ được tối đa ${MAX_KIT_PHOTOS_PER_GROUP} ảnh.`);
  }
  const allPhotos = [...newPhotos, ...oldPhotos];
  if (allPhotos.length > 0) {
    if (PHOTO_STORAGE !== 'firestore') {
      throw new Error('Chế độ lưu ảnh Drive cho bộ đồ nghề cá nhân chưa hỗ trợ — vui lòng giữ PHOTO_STORAGE = "firestore".');
    }
    if (allPhotos.some((p) => !p.imageData || !p.thumb)) {
      throw new Error('Có ảnh chưa được nén hợp lệ. Vui lòng kiểm tra lại.');
    }
  }

  const cleanDate = (actionDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Ngày đổi mới không hợp lệ (định dạng yyyy-mm-dd).');
  }

  const cleanNote = note.trim();
  const nowIso = new Date().toISOString();
  const eventAtIso = buildEventIsoForDate(cleanDate);
  const eventRef = doc(collection(db, 'toolKitEvents'));
  const eventId = eventRef.id;

  let targetItemName = '';
  let targetQty = 1;

  try {
    await runTransaction(db, async (transaction) => {
      const kitRef = doc(db, 'toolKits', kit.id);
      const kitSnap = await transaction.get(kitRef);
      if (!kitSnap.exists()) {
        throw new Error('Bộ đồ nghề không còn tồn tại.');
      }
      const kitData = kitSnap.data() as Omit<ToolKit, 'id'>;
      if (kitData.status !== 'Đang giữ') {
        throw new Error('Chỉ có thể thao tác trên bộ đồ nghề đang ở trạng thái "Đang giữ".');
      }

      const items = Array.isArray(kitData.items) ? kitData.items : [];
      const foundIdx = items.findIndex((i) => Number(i.no) === Number(itemNo));
      if (foundIdx < 0) {
        throw new Error(`Không tìm thấy món số ${itemNo} trong bộ đồ nghề.`);
      }

      if (report) {
        const reportRef = doc(db, 'toolKitReports', report.id);
        const reportSnap = await transaction.get(reportRef);
        if (!reportSnap.exists()) {
          throw new Error('Báo cáo không còn tồn tại.');
        }
        if (reportSnap.data().status !== 'Chờ xử lý') {
          throw new Error('Báo cáo này đã được xử lý trước đó.');
        }
      }

      targetItemName = items[foundIdx].name;
      targetQty = items[foundIdx].qty || 1;

      const updatedItems = items.map((it, idx) =>
        sanitizeToolKitItem(
          idx === foundIdx
            ? { ...it, status: 'Đủ', replaceDeadline: undefined, note: cleanNote }
            : it
        )
      );

      transaction.update(kitRef, {
        items: updatedItems,
        updatedAt: nowIso,
      });

      transaction.set(eventRef, {
        kitId: kit.id,
        technicianId: kitData.technicianId,
        technicianName: kitData.technicianName,
        type: 'đổi mới',
        itemNo: Number(itemNo),
        itemName: targetItemName,
        qty: targetQty,
        note: cleanNote,
        actorId,
        actorName: actorName.trim(),
        at: eventAtIso,
      });

      for (const p of newPhotos) {
        const photoRef = doc(collection(db, 'toolPhotos'));
        transaction.set(photoRef, {
          kind: 'kit',
          ownerId: kitData.technicianId,
          kitId: kit.id,
          refType: 'event',
          refId: eventId,
          phase: 'new',
          storage: 'firestore',
          imageData: p.imageData,
          thumb: p.thumb,
          takenBy: actorId,
          takenAt: p.takenAt || nowIso,
        });
      }

      for (const p of oldPhotos) {
        const photoRef = doc(collection(db, 'toolPhotos'));
        transaction.set(photoRef, {
          kind: 'kit',
          ownerId: kitData.technicianId,
          kitId: kit.id,
          refType: 'event',
          refId: eventId,
          phase: 'old',
          storage: 'firestore',
          imageData: p.imageData,
          thumb: p.thumb,
          takenBy: actorId,
          takenAt: p.takenAt || nowIso,
        });
      }

      if (report) {
        transaction.update(doc(db, 'toolKitReports', report.id), {
          status: 'Đã xử lý',
          adminNote: cleanNote || 'Đã đổi mới',
          handledBy: actorName.trim(),
          handledAt: nowIso,
        });
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('không còn tồn tại') ||
      msg.includes('đã được xử lý') ||
      msg.includes('Không tìm thấy') ||
      msg.includes('Đang giữ')
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `toolKits/${kit.id}`);
    throw err;
  }

  if (report) {
    triggerToolKitReportHandledPush({
      reportId: report.id,
      kitId: kit.id,
      technicianId: kit.technicianId,
      itemNo: report.itemNo,
      itemName: report.itemName,
      kind: report.kind,
      decision: 'Đã xử lý',
      adminNote: cleanNote || 'Đã đổi mới',
      actorName: actorName.trim(),
    });
  }

  return { eventId };
}

/**
 * Admin: Xác nhận mất món (từ báo cáo 'mất' hoặc thao tác trực tiếp trên bộ).
 * Đặt item.status = 'Chờ mua bổ sung', replaceDeadline = yyyy-mm-dd (mặc định +14 ngày),
 * ghi event 'mất', và đánh dấu báo cáo 'Đã xử lý' nếu có.
 */
export async function confirmToolKitItemLost(params: {
  kit: ToolKit;
  itemNo: number;
  replaceDeadline: string; // yyyy-mm-dd
  note: string;
  actorId: string;
  actorName: string;
  report?: ToolKitReport;
}): Promise<{ eventId: string }> {
  const { kit, itemNo, replaceDeadline, note, actorId, actorName, report } = params;

  const cleanDeadline = (replaceDeadline || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDeadline)) {
    throw new Error('Hạn mua bổ sung không hợp lệ (định dạng yyyy-mm-dd).');
  }

  const cleanNote = note.trim();
  const nowIso = new Date().toISOString();
  const eventRef = doc(collection(db, 'toolKitEvents'));
  const eventId = eventRef.id;

  try {
    await runTransaction(db, async (transaction) => {
      const kitRef = doc(db, 'toolKits', kit.id);
      const kitSnap = await transaction.get(kitRef);
      if (!kitSnap.exists()) {
        throw new Error('Bộ đồ nghề không còn tồn tại.');
      }
      const kitData = kitSnap.data() as Omit<ToolKit, 'id'>;
      if (kitData.status !== 'Đang giữ') {
        throw new Error('Chỉ có thể thao tác trên bộ đồ nghề đang ở trạng thái "Đang giữ".');
      }

      const items = Array.isArray(kitData.items) ? kitData.items : [];
      const foundIdx = items.findIndex((i) => Number(i.no) === Number(itemNo));
      if (foundIdx < 0) {
        throw new Error(`Không tìm thấy món số ${itemNo} trong bộ đồ nghề.`);
      }

      if (report) {
        const reportRef = doc(db, 'toolKitReports', report.id);
        const reportSnap = await transaction.get(reportRef);
        if (!reportSnap.exists()) {
          throw new Error('Báo cáo không còn tồn tại.');
        }
        if (reportSnap.data().status !== 'Chờ xử lý') {
          throw new Error('Báo cáo này đã được xử lý trước đó.');
        }
      }

      const targetItem = items[foundIdx];
      const updatedItems = items.map((it, idx) =>
        sanitizeToolKitItem(
          idx === foundIdx
            ? {
                ...it,
                status: 'Chờ mua bổ sung',
                replaceDeadline: cleanDeadline,
                note: cleanNote,
              }
            : it
        )
      );

      transaction.update(kitRef, {
        items: updatedItems,
        updatedAt: nowIso,
      });

      transaction.set(eventRef, {
        kitId: kit.id,
        technicianId: kitData.technicianId,
        technicianName: kitData.technicianName,
        type: 'mất',
        itemNo: Number(itemNo),
        itemName: targetItem.name,
        qty: targetItem.qty || 1,
        note: cleanNote,
        actorId,
        actorName: actorName.trim(),
        at: nowIso,
      });

      if (report) {
        transaction.update(doc(db, 'toolKitReports', report.id), {
          status: 'Đã xử lý',
          adminNote: cleanNote || `Chờ mua bổ sung đến ${cleanDeadline}`,
          handledBy: actorName.trim(),
          handledAt: nowIso,
        });
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('không còn tồn tại') ||
      msg.includes('đã được xử lý') ||
      msg.includes('Không tìm thấy') ||
      msg.includes('Đang giữ')
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `toolKits/${kit.id}`);
    throw err;
  }

  if (report) {
    triggerToolKitReportHandledPush({
      reportId: report.id,
      kitId: kit.id,
      technicianId: kit.technicianId,
      itemNo: report.itemNo,
      itemName: report.itemName,
      kind: report.kind,
      decision: 'Đã xử lý',
      adminNote: cleanNote || `Xác nhận mất — hạn bổ sung ${cleanDeadline}`,
      actorName: actorName.trim(),
    });
  }

  return { eventId };
}

/**
 * Admin: Xác nhận đã mua bổ sung đủ (từ báo cáo 'đã mua bổ sung' hoặc thao tác trực tiếp).
 * Đặt item.status = 'Đủ', xóa replaceDeadline, ghi event 'bổ sung',
 * và đánh dấu báo cáo 'Đã xử lý' nếu có.
 */
export async function confirmToolKitItemRestocked(params: {
  kit: ToolKit;
  itemNo: number;
  note: string;
  actorId: string;
  actorName: string;
  report?: ToolKitReport;
}): Promise<{ eventId: string }> {
  const { kit, itemNo, note, actorId, actorName, report } = params;

  const cleanNote = note.trim();
  const nowIso = new Date().toISOString();
  const eventRef = doc(collection(db, 'toolKitEvents'));
  const eventId = eventRef.id;

  try {
    await runTransaction(db, async (transaction) => {
      const kitRef = doc(db, 'toolKits', kit.id);
      const kitSnap = await transaction.get(kitRef);
      if (!kitSnap.exists()) {
        throw new Error('Bộ đồ nghề không còn tồn tại.');
      }
      const kitData = kitSnap.data() as Omit<ToolKit, 'id'>;
      if (kitData.status !== 'Đang giữ') {
        throw new Error('Chỉ có thể thao tác trên bộ đồ nghề đang ở trạng thái "Đang giữ".');
      }

      const items = Array.isArray(kitData.items) ? kitData.items : [];
      const foundIdx = items.findIndex((i) => Number(i.no) === Number(itemNo));
      if (foundIdx < 0) {
        throw new Error(`Không tìm thấy món số ${itemNo} trong bộ đồ nghề.`);
      }

      if (report) {
        const reportRef = doc(db, 'toolKitReports', report.id);
        const reportSnap = await transaction.get(reportRef);
        if (!reportSnap.exists()) {
          throw new Error('Báo cáo không còn tồn tại.');
        }
        if (reportSnap.data().status !== 'Chờ xử lý') {
          throw new Error('Báo cáo này đã được xử lý trước đó.');
        }
      }

      const targetItem = items[foundIdx];
      const updatedItems = items.map((it, idx) =>
        sanitizeToolKitItem(
          idx === foundIdx
            ? {
                ...it,
                status: 'Đủ',
                replaceDeadline: undefined,
                note: cleanNote,
              }
            : it
        )
      );

      transaction.update(kitRef, {
        items: updatedItems,
        updatedAt: nowIso,
      });

      transaction.set(eventRef, {
        kitId: kit.id,
        technicianId: kitData.technicianId,
        technicianName: kitData.technicianName,
        type: 'bổ sung',
        itemNo: Number(itemNo),
        itemName: targetItem.name,
        qty: targetItem.qty || 1,
        note: cleanNote,
        actorId,
        actorName: actorName.trim(),
        at: nowIso,
      });

      if (report) {
        transaction.update(doc(db, 'toolKitReports', report.id), {
          status: 'Đã xử lý',
          adminNote: cleanNote || 'Đã xác nhận bổ sung đủ',
          handledBy: actorName.trim(),
          handledAt: nowIso,
        });
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('không còn tồn tại') ||
      msg.includes('đã được xử lý') ||
      msg.includes('Không tìm thấy') ||
      msg.includes('Đang giữ')
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `toolKits/${kit.id}`);
    throw err;
  }

  if (report) {
    triggerToolKitReportHandledPush({
      reportId: report.id,
      kitId: kit.id,
      technicianId: kit.technicianId,
      itemNo: report.itemNo,
      itemName: report.itemName,
      kind: report.kind,
      decision: 'Đã xử lý',
      adminNote: cleanNote || 'Đã xác nhận bổ sung đủ',
      actorName: actorName.trim(),
    });
  }

  return { eventId };
}

/**
 * Admin: Thu hồi bộ đồ nghề cá nhân đang 'Đang giữ'.
 * Cập nhật status = 'Đã thu hồi', returnedAt, items trạng thái cuối ('Đủ' | 'Hỏng' | 'Mất' + note),
 * ghi event type 'thu hồi'.
 */
export async function recallPersonalToolKit(params: {
  kit: ToolKit;
  returnedAt: string; // yyyy-mm-dd
  receiverName: string;
  generalNote?: string;
  itemResults: Array<{ no: number; status: 'Đủ' | 'Hỏng' | 'Mất'; note: string }>;
  actorId: string;
}): Promise<{ returnedKit: ToolKit }> {
  const { kit, returnedAt, receiverName, generalNote = '', itemResults, actorId } = params;

  const cleanDate = (returnedAt || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Ngày thu hồi không hợp lệ (định dạng yyyy-mm-dd).');
  }
  const cleanReceiver = receiverName.trim();
  if (!cleanReceiver) {
    throw new Error('Vui lòng nhập tên người nhận lại bộ đồ nghề.');
  }

  const nowIso = new Date().toISOString();
  const eventAtIso = buildEventIsoForDate(cleanDate);
  const resultMap = new Map(itemResults.map((r) => [Number(r.no), r]));
  let updatedKitPayload: ToolKit | null = null;

  try {
    await runTransaction(db, async (transaction) => {
      const kitRef = doc(db, 'toolKits', kit.id);
      const kitSnap = await transaction.get(kitRef);
      if (!kitSnap.exists()) {
        throw new Error('Bộ đồ nghề không còn tồn tại.');
      }
      const kitData = kitSnap.data() as Omit<ToolKit, 'id'>;
      if (kitData.status !== 'Đang giữ') {
        throw new Error('Bộ đồ nghề này không còn ở trạng thái "Đang giữ".');
      }

      const items = Array.isArray(kitData.items) ? kitData.items : [];
      const finalItems: ToolKitItem[] = items.map((it) => {
        const res = resultMap.get(Number(it.no));
        const finalStatus = res?.status || 'Đủ';
        const finalNote = res ? res.note.trim() : (it.note || '');
        return sanitizeToolKitItem({
          ...it,
          status: finalStatus,
          replaceDeadline: undefined,
          note: finalNote,
        });
      });

      const damagedCount = finalItems.filter((i) => i.status === 'Hỏng').length;
      const lostCount = finalItems.filter((i) => i.status === 'Mất').length;
      const detailParts: string[] = [];
      if (generalNote.trim()) detailParts.push(generalNote.trim());
      if (damagedCount > 0 || lostCount > 0) {
        const issueSegs: string[] = [];
        if (damagedCount > 0) issueSegs.push(`${damagedCount} món hỏng`);
        if (lostCount > 0) issueSegs.push(`${lostCount} món mất`);
        detailParts.push(`Tình trạng thu hồi: ${issueSegs.join(', ')}`);
      }
      const summaryNote = detailParts.join(' • ');

      transaction.update(kitRef, {
        status: 'Đã thu hồi',
        returnedAt: cleanDate,
        returnedByName: cleanReceiver,
        items: finalItems,
        updatedAt: nowIso,
      });

      const eventRef = doc(collection(db, 'toolKitEvents'));
      transaction.set(eventRef, {
        kitId: kit.id,
        technicianId: kitData.technicianId,
        technicianName: kitData.technicianName,
        type: 'thu hồi',
        note: summaryNote,
        actorId,
        actorName: cleanReceiver,
        at: eventAtIso,
      });

      updatedKitPayload = {
        ...kitData,
        id: kit.id,
        status: 'Đã thu hồi',
        returnedAt: cleanDate,
        returnedByName: cleanReceiver,
        items: finalItems,
        updatedAt: nowIso,
      };
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('không còn tồn tại') ||
      msg.includes('Đang giữ')
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `toolKits/${kit.id}`);
    throw err;
  }

  return {
    returnedKit:
      updatedKitPayload || {
        ...kit,
        status: 'Đã thu hồi',
        returnedAt: cleanDate,
        returnedByName: cleanReceiver,
        updatedAt: nowIso,
      },
  };
}

// ============================================================
// KIỂM KÊ BỘ ĐỒ NGHỀ HẰNG QUÝ
// ============================================================

/**
 * Kiểm tra phiếu kiểm kê đã quá hạn windowEnd hay chưa.
 * Chỉ tính quá hạn khi phiếu đang ở trạng thái 'Chưa kiểm' hoặc 'Cần làm lại' và hôm nay > windowEnd.
 */
export function getToolKitCheckOverdueDays(
  check: Pick<ToolKitCheck, 'status' | 'windowEnd'>
): number {
  if (check.status !== 'Chưa kiểm' && check.status !== 'Cần làm lại') return 0;
  const todayDay = parseYmdToUtcDayNumber(getTodayHoChiMinhDate());
  const endDay = parseYmdToUtcDayNumber(check.windowEnd);
  if (todayDay === null || endDay === null) return 0;
  const diff = todayDay - endDay;
  return diff >= 1 ? diff : 0;
}

/**
 * Admin: Mở đợt kiểm kê cho tất cả kỹ thuật viên đang giữ bộ đồ nghề ('Đang giữ').
 * Ngăn trùng periodId cho cùng 1 bộ; chỉ gửi push cho những KTV được tạo phiếu mới.
 */
export async function openToolKitCheckPeriod(params: {
  isTrial: boolean;
  periodId: string;
  periodLabel: string;
  windowStart: string; // yyyy-mm-dd
  windowEnd: string; // yyyy-mm-dd
  kits: ToolKit[];
  existingChecks: ToolKitCheck[];
  actorId: string;
  actorName: string;
}): Promise<{ createdCount: number; skippedCount: number }> {
  const {
    isTrial,
    periodId,
    periodLabel,
    windowStart,
    windowEnd,
    kits,
    existingChecks,
    actorId,
    actorName,
  } = params;

  const cleanPeriodId = periodId.trim();
  const cleanLabel = periodLabel.trim();
  const cleanStart = windowStart.trim();
  const cleanEnd = windowEnd.trim();

  if (!cleanPeriodId) {
    throw new Error('Vui lòng nhập mã đợt kiểm kê (ví dụ: 2026-12 hoặc 2027-Q1).');
  }
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(cleanPeriodId)) {
    throw new Error('Mã đợt kiểm kê chỉ được gồm chữ, số, dấu "-" hoặc "_" (3–32 ký tự).');
  }
  if (!cleanLabel) {
    throw new Error('Vui lòng nhập tên nhãn đợt kiểm kê.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanStart) || !/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) {
    throw new Error('Ngày bắt đầu và hạn kiểm kê phải theo định dạng yyyy-mm-dd.');
  }
  if (cleanStart > cleanEnd) {
    throw new Error('Hạn kết thúc kiểm kê không được nhỏ hơn ngày bắt đầu.');
  }

  const samePeriodChecks = existingChecks.filter((c) => c.periodId === cleanPeriodId);
  if (samePeriodChecks.some((c) => Boolean(c.isTrial) !== Boolean(isTrial))) {
    throw new Error(
      `Mã đợt "${cleanPeriodId}" đã tồn tại ở loại khác (${
        isTrial ? 'Chính thức' : 'Chạy thử'
      }). Vui lòng chọn mã đợt khác.`
    );
  }

  const holdingKits = kits.filter((k) => k.status === 'Đang giữ');
  if (holdingKits.length === 0) {
    throw new Error('Hiện chưa có kỹ thuật viên nào đang giữ bộ đồ nghề để mở đợt kiểm kê.');
  }

  const existingKitIdsForPeriod = new Set(samePeriodChecks.map((c) => c.kitId));
  const targetKits = holdingKits.filter((k) => !existingKitIdsForPeriod.has(k.id));
  const skippedCount = holdingKits.length - targetKits.length;

  if (targetKits.length === 0) {
    throw new Error(
      `Đợt kiểm kê "${cleanPeriodId}" đã được tạo cho tất cả bộ đồ nghề đang giữ.`
    );
  }

  const nowIso = new Date().toISOString();
  const CHUNK_SIZE = 400;

  try {
    for (let i = 0; i < targetKits.length; i += CHUNK_SIZE) {
      const chunk = targetKits.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const kit of chunk) {
        const checkRef = doc(collection(db, 'toolKitChecks'));
        const sortedItems = [...(kit.items || [])].sort(
          (a, b) => (a.no || 0) - (b.no || 0)
        );
        const initialResults: ToolKitCheckItemResult[] = sortedItems.map((it) => ({
          no: Number(it.no),
          name: it.name,
          qty: Math.max(1, Math.round(Number(it.qty) || 1)),
          state: 'Đủ',
          note: '',
          photoCount: 0,
        }));

        batch.set(checkRef, {
          periodId: cleanPeriodId,
          periodLabel: cleanLabel,
          isTrial: Boolean(isTrial),
          windowStart: cleanStart,
          windowEnd: cleanEnd,
          kitId: kit.id,
          technicianId: kit.technicianId,
          technicianName: kit.technicianName,
          createdAt: nowIso,
          createdBy: actorId,
          status: 'Chưa kiểm',
          results: initialResults,
          overallNote: '',
          submittedAt: '',
          submittedBy: '',
          submittedByName: '',
          updatedAt: nowIso,
        });
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'toolKitChecks');
    throw err;
  }

  const recipientUids = Array.from(
    new Set(targetKits.map((k) => k.technicianId).filter(Boolean))
  );
  triggerToolKitCheckOpenedPush({
    periodId: cleanPeriodId,
    periodLabel: cleanLabel,
    windowEnd: cleanEnd,
    recipientUids,
    actorName: actorName.trim(),
  });

  return {
    createdCount: targetKits.length,
    skippedCount,
  };
}

/**
 * Admin: Xóa toàn bộ phiếu kiểm kê và ảnh liên quan của một đợt CHẠY THỬ (isTrial === true).
 * Tuyệt đối từ chối nếu đợt không phải chạy thử.
 */
export async function deleteTrialToolKitCheckPeriod(params: {
  periodId: string;
  checks: ToolKitCheck[];
  photos: ToolKitPhoto[];
}): Promise<{ deletedChecks: number; deletedPhotos: number }> {
  const { periodId, checks, photos } = params;
  const periodChecks = checks.filter((c) => c.periodId === periodId);
  if (periodChecks.length === 0) {
    throw new Error('Không tìm thấy phiếu kiểm kê nào trong đợt này.');
  }
  if (periodChecks.some((c) => c.isTrial !== true)) {
    throw new Error('Chỉ được phép xóa đợt kiểm kê chạy thử. Đợt chính thức không thể xóa.');
  }

  const checkIds = new Set(periodChecks.map((c) => c.id));
  const relatedPhotos = photos.filter(
    (p) => p.refType === 'check' && checkIds.has(p.refId)
  );

  const refsToDelete = [
    ...relatedPhotos.map((p) => doc(db, 'toolPhotos', p.id)),
    ...periodChecks.map((c) => doc(db, 'toolKitChecks', c.id)),
  ];

  const CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < refsToDelete.length; i += CHUNK_SIZE) {
      const chunk = refsToDelete.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const ref of chunk) {
        batch.delete(ref);
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, 'toolKitChecks');
    throw err;
  }

  return {
    deletedChecks: periodChecks.length,
    deletedPhotos: relatedPhotos.length,
  };
}

/**
 * Kỹ thuật viên: Nộp (hoặc nộp lại khi 'Cần làm lại') phiếu kiểm kê bộ đồ nghề cá nhân.
 * LƯU Ý FIRESTORE RULES: updateDoc trên toolKitChecks CHỈ ĐƯỢC PHÉP sửa đúng 7 trường:
 * status, results, overallNote, submittedAt, submittedBy, submittedByName, updatedAt.
 */
export async function submitToolKitCheck(params: {
  check: ToolKitCheck;
  results: ToolKitCheckItemResult[];
  overallNote: string;
  keptOverallPhotoCount: number;
  newOverallPhotos: FirestoreKitPhotoInput[];
  keptItemPhotoCountByNo: Record<number, number>;
  newItemPhotosByNo: Record<number, FirestoreKitPhotoInput[]>;
  deletedPhotoIds: string[];
  currentUserUid: string;
  currentUserName: string;
}): Promise<void> {
  const {
    check,
    results,
    overallNote,
    keptOverallPhotoCount,
    newOverallPhotos,
    keptItemPhotoCountByNo,
    newItemPhotosByNo,
    deletedPhotoIds,
    currentUserUid,
    currentUserName,
  } = params;

  if (check.status !== 'Chưa kiểm' && check.status !== 'Cần làm lại') {
    throw new Error('Chỉ có thể nộp phiếu khi đang ở trạng thái "Chưa kiểm" hoặc "Cần làm lại".');
  }

  const totalOverallPhotos = keptOverallPhotoCount + newOverallPhotos.length;
  if (
    totalOverallPhotos < MIN_CHECK_OVERALL_PHOTOS ||
    totalOverallPhotos > MAX_CHECK_OVERALL_PHOTOS
  ) {
    throw new Error(
      `Cần tối thiểu ${MIN_CHECK_OVERALL_PHOTOS} và tối đa ${MAX_CHECK_OVERALL_PHOTOS} ảnh tổng thể bộ đồ nghề.`
    );
  }

  const allNewPhotos: FirestoreKitPhotoInput[] = [...newOverallPhotos];
  for (const list of Object.values(newItemPhotosByNo)) {
    allNewPhotos.push(...list);
  }

  if (allNewPhotos.length > 0) {
    if (PHOTO_STORAGE !== 'firestore') {
      throw new Error(
        'Chế độ lưu ảnh Drive cho kiểm kê bộ đồ nghề chưa hỗ trợ — vui lòng giữ PHOTO_STORAGE = "firestore".'
      );
    }
    if (allNewPhotos.some((p) => !p.imageData || !p.thumb)) {
      throw new Error('Có ảnh chưa được nén hợp lệ. Vui lòng kiểm tra lại.');
    }
  }

  const sanitizedResults: ToolKitCheckItemResult[] = results.map((r) => {
    const itemNo = Number(r.no);
    const keptCount = Math.max(0, Number(keptItemPhotoCountByNo[itemNo] || 0));
    const addedCount = (newItemPhotosByNo[itemNo] || []).length;
    const totalItemPhotos = keptCount + addedCount;
    const cleanNote = (r.note || '').trim();

    if (r.state === 'Hỏng' || r.state === 'Mất') {
      if (!cleanNote) {
        throw new Error(`Món #${itemNo} (${r.name}) bị ${r.state.toLowerCase()} cần nhập ghi chú.`);
      }
      if (totalItemPhotos < 1) {
        throw new Error(
          `Món #${itemNo} (${r.name}) bị ${r.state.toLowerCase()} cần tối thiểu 1 ảnh.`
        );
      }
    }

    if (totalItemPhotos > MAX_CHECK_ITEM_PHOTOS) {
      throw new Error(
        `Món #${itemNo} (${r.name}) chỉ được đính kèm tối đa ${MAX_CHECK_ITEM_PHOTOS} ảnh.`
      );
    }

    return {
      no: itemNo,
      name: String(r.name || '').trim(),
      qty: Math.max(1, Math.round(Number(r.qty) || 1)),
      state: r.state,
      note: cleanNote,
      photoCount: totalItemPhotos,
    };
  });

  const nowIso = new Date().toISOString();

  // 1) Cập nhật toolPhotos (xóa ảnh bị gỡ khi làm lại + thêm ảnh mới)
  const photoOps: Array<
    | { type: 'delete'; id: string }
    | { type: 'set'; payload: Record<string, unknown> }
  > = [];

  for (const photoId of deletedPhotoIds) {
    photoOps.push({ type: 'delete', id: photoId });
  }

  for (const p of newOverallPhotos) {
    photoOps.push({
      type: 'set',
      payload: {
        kind: 'kit',
        ownerId: check.technicianId,
        kitId: check.kitId,
        refType: 'check',
        refId: check.id,
        phase: 'overall',
        storage: 'firestore',
        imageData: p.imageData,
        thumb: p.thumb,
        takenBy: currentUserUid,
        takenAt: p.takenAt || nowIso,
      },
    });
  }

  for (const [noKey, list] of Object.entries(newItemPhotosByNo)) {
    const itemNo = Number(noKey);
    for (const p of list) {
      photoOps.push({
        type: 'set',
        payload: {
          kind: 'kit',
          ownerId: check.technicianId,
          kitId: check.kitId,
          refType: 'check',
          refId: check.id,
          phase: 'item',
          itemNo,
          storage: 'firestore',
          imageData: p.imageData,
          thumb: p.thumb,
          takenBy: currentUserUid,
          takenAt: p.takenAt || nowIso,
        },
      });
    }
  }

  const CHUNK_SIZE = 400;
  try {
    for (let i = 0; i < photoOps.length; i += CHUNK_SIZE) {
      const chunk = photoOps.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.type === 'delete') {
          batch.delete(doc(db, 'toolPhotos', op.id));
        } else {
          batch.set(doc(collection(db, 'toolPhotos')), op.payload);
        }
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'toolPhotos');
    throw err;
  }

  // 2) Cập nhật toolKitChecks/{checkId} — TUYỆT ĐỐI CHỈ GHI ĐÚNG 7 TRƯỜNG ĐƯỢC PHÉP
  const allowedUpdatePayload = {
    status: 'Chờ xác nhận' as const,
    results: sanitizedResults,
    overallNote: overallNote.trim(),
    submittedAt: nowIso,
    submittedBy: currentUserUid,
    submittedByName: currentUserName.trim(),
    updatedAt: nowIso,
  };

  try {
    await updateDoc(doc(db, 'toolKitChecks', check.id), allowedUpdatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolKitChecks/${check.id}`);
    throw err;
  }

  triggerToolKitCheckSubmittedPush({
    checkId: check.id,
    periodLabel: check.periodLabel,
    technicianName: check.technicianName || currentUserName.trim(),
    actorName: currentUserName.trim(),
  });
}

/**
 * Admin: Xác nhận phiếu kiểm kê 'Chờ xác nhận' -> 'Đã xác nhận'.
 * Không tự động sửa toolKits.items.
 */
export async function confirmToolKitCheck(params: {
  check: ToolKitCheck;
  adminNote?: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const { check, adminNote = '', actorUid, actorName } = params;
  if (check.status !== 'Chờ xác nhận') {
    throw new Error('Chỉ có thể xác nhận phiếu đang ở trạng thái "Chờ xác nhận".');
  }

  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'toolKitChecks', check.id), {
      status: 'Đã xác nhận',
      confirmedAt: nowIso,
      confirmedBy: actorUid,
      confirmedByName: actorName.trim(),
      adminNote: adminNote.trim(),
      updatedAt: nowIso,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolKitChecks/${check.id}`);
    throw err;
  }
}

/**
 * Admin: Yêu cầu kỹ thuật viên làm lại phiếu kiểm kê ('Cần làm lại', bắt buộc nhập adminNote).
 */
export async function requestReworkToolKitCheck(params: {
  check: ToolKitCheck;
  adminNote: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const { check, adminNote, actorUid, actorName } = params;
  if (check.status !== 'Chờ xác nhận') {
    throw new Error('Chỉ có thể yêu cầu làm lại đối với phiếu đang "Chờ xác nhận".');
  }

  const cleanNote = adminNote.trim();
  if (!cleanNote) {
    throw new Error('Vui lòng nhập lý do yêu cầu kỹ thuật viên kiểm kê lại.');
  }

  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'toolKitChecks', check.id), {
      status: 'Cần làm lại',
      adminNote: cleanNote,
      confirmedAt: nowIso,
      confirmedBy: actorUid,
      confirmedByName: actorName.trim(),
      updatedAt: nowIso,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolKitChecks/${check.id}`);
    throw err;
  }

  triggerToolKitCheckReworkPush({
    checkId: check.id,
    periodLabel: check.periodLabel,
    technicianId: check.technicianId,
    adminNote: cleanNote,
    actorName: actorName.trim(),
  });
}


