import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  runTransaction,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { PHOTO_STORAGE } from '../config/photoStorage';
import {
  ToolLoanConditionAfter,
  ToolMachine,
  ToolMachineStatus,
} from '../types';
import { getTodayHoChiMinhDate } from './toolKitService';
import { ChecklistImageProcessResult } from '../utils/imageCompressor';
import { triggerMachineIssuePushNotification } from './pushNotificationService';

export const DEFAULT_STORAGE_LOCATION = 'Phòng kỹ thuật';
export const MAX_MACHINE_PHOTOS_PER_PHASE = 4;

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
 * Máy 'Đang mượn' bị coi là quá hạn khi hôm nay (Asia/Ho_Chi_Minh) >= ngày dự kiến trả + 1 ngày.
 * Trả về số ngày quá hạn (>= 1), hoặc 0 nếu chưa quá hạn / không ở trạng thái Đang mượn.
 */
export function getMachineOverdueDays(
  status?: string,
  expectedReturnDate?: string
): number {
  if (status !== 'Đang mượn' || !expectedReturnDate) return 0;
  const todayDay = parseYmdToUtcDayNumber(getTodayHoChiMinhDate());
  const dueDay = parseYmdToUtcDayNumber(expectedReturnDate);
  if (todayDay === null || dueDay === null) return 0;
  const diff = todayDay - dueDay;
  return diff >= 1 ? diff : 0;
}

/**
 * Admin: Thêm mới máy móc dùng chung (toolMachines + toolMachineValues cùng id)
 */
export async function createSharedMachine(params: {
  name: string;
  assetCode: string;
  purchaseDate: string;
  storageLocation: string;
  value: number;
  statusNote: string;
}): Promise<string> {
  const name = params.name.replace(/\s+/g, ' ').trim();
  if (!name) {
    throw new Error('Vui lòng nhập tên máy móc.');
  }

  const assetCode = params.assetCode.replace(/\s+/g, ' ').trim();
  const purchaseDate = (params.purchaseDate || '').trim();
  if (purchaseDate && !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
    throw new Error('Ngày mua không hợp lệ (định dạng yyyy-mm-dd).');
  }

  const storageLocation =
    params.storageLocation.replace(/\s+/g, ' ').trim() || DEFAULT_STORAGE_LOCATION;
  const valueNum = Math.max(0, Math.round(Number(params.value) || 0));
  const statusNote = (params.statusNote || '').trim();
  const nowIso = new Date().toISOString();

  const machineRef = doc(collection(db, 'toolMachines'));
  const machineId = machineRef.id;

  const machinePayload = {
    name,
    assetCode,
    purchaseDate,
    storageLocation,
    status: 'Còn dùng' as ToolMachineStatus,
    statusNote,
    currentLoanId: '',
    currentHolderId: '',
    currentHolderName: '',
    currentSiteName: '',
    expectedReturnDate: '',
    lastBorrowedAt: '',
    lastReturnedAt: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  try {
    await setDoc(machineRef, machinePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `toolMachines/${machineId}`);
    throw err;
  }

  try {
    await setDoc(doc(db, 'toolMachineValues', machineId), {
      value: valueNum,
      updatedAt: nowIso,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `toolMachineValues/${machineId}`);
    throw err;
  }

  return machineId;
}

/**
 * Admin: Cập nhật thông tin máy (toolMachines + toolMachineValues)
 */
export async function updateSharedMachine(params: {
  machineId: string;
  name: string;
  assetCode: string;
  purchaseDate: string;
  storageLocation: string;
  value: number;
  statusNote: string;
}): Promise<void> {
  const { machineId } = params;
  const name = params.name.replace(/\s+/g, ' ').trim();
  if (!name) {
    throw new Error('Vui lòng nhập tên máy móc.');
  }

  const assetCode = params.assetCode.replace(/\s+/g, ' ').trim();
  const purchaseDate = (params.purchaseDate || '').trim();
  if (purchaseDate && !/^\d{4}-\d{2}-\d{2}$/.test(purchaseDate)) {
    throw new Error('Ngày mua không hợp lệ (định dạng yyyy-mm-dd).');
  }

  const storageLocation =
    params.storageLocation.replace(/\s+/g, ' ').trim() || DEFAULT_STORAGE_LOCATION;
  const valueNum = Math.max(0, Math.round(Number(params.value) || 0));
  const statusNote = (params.statusNote || '').trim();
  const nowIso = new Date().toISOString();

  try {
    await updateDoc(doc(db, 'toolMachines', machineId), {
      name,
      assetCode,
      purchaseDate,
      storageLocation,
      statusNote,
      updatedAt: nowIso,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolMachines/${machineId}`);
    throw err;
  }

  try {
    await setDoc(doc(db, 'toolMachineValues', machineId), {
      value: valueNum,
      updatedAt: nowIso,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `toolMachineValues/${machineId}`);
    throw err;
  }
}

/**
 * Admin: Xóa máy (không xóa nếu đang mượn)
 */
export async function deleteSharedMachine(machine: ToolMachine): Promise<void> {
  if (machine.status === 'Đang mượn') {
    throw new Error('Không thể xóa máy đang được mượn. Vui lòng thu hồi hoặc trả máy trước.');
  }

  try {
    await deleteDoc(doc(db, 'toolMachines', machine.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `toolMachines/${machine.id}`);
    throw err;
  }

  try {
    await deleteDoc(doc(db, 'toolMachineValues', machine.id));
  } catch (err) {
    // Không chặn nếu chưa có bản ghi giá trị
    console.warn('Could not delete toolMachineValues:', err);
  }
}

/**
 * Admin: Đổi tình trạng thủ công ('Còn dùng' | 'Đang sửa' | 'Hỏng' | 'Mất').
 * Không áp dụng cho máy đang 'Đang mượn' (phải dùng Thu hồi về).
 */
export async function changeMachineStatusManual(params: {
  machine: ToolMachine;
  nextStatus: 'Còn dùng' | 'Đang sửa' | 'Hỏng' | 'Mất';
  statusNote: string;
}): Promise<void> {
  const { machine, nextStatus, statusNote } = params;
  if (machine.status === 'Đang mượn') {
    throw new Error('Máy đang được mượn, không thể đổi tình trạng thủ công. Hãy dùng "Thu hồi về".');
  }

  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'toolMachines', machine.id), {
      status: nextStatus,
      statusNote: statusNote.trim(),
      updatedAt: nowIso,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolMachines/${machine.id}`);
    throw err;
  }
}

/**
 * Admin: Thu hồi máy đang mượn về trạng thái 'Còn dùng', xóa người giữ và đóng phiếu mượn hiện tại.
 */
export async function recallSharedMachine(params: {
  machine: ToolMachine;
  note?: string;
}): Promise<void> {
  const { machine, note = '' } = params;
  if (machine.status !== 'Đang mượn') {
    throw new Error('Chỉ có thể thu hồi máy đang ở trạng thái "Đang mượn".');
  }

  const nowIso = new Date().toISOString();
  const trimmedNote = note.trim();

  try {
    await runTransaction(db, async (transaction) => {
      const machineRef = doc(db, 'toolMachines', machine.id);
      const machineSnap = await transaction.get(machineRef);
      if (!machineSnap.exists()) {
        throw new Error('Máy không còn tồn tại.');
      }
      const mData = machineSnap.data();
      if (mData.status !== 'Đang mượn') {
        throw new Error('Trạng thái máy vừa thay đổi, không còn ở trạng thái "Đang mượn".');
      }

      const activeLoanId = String(mData.currentLoanId || '').trim();
      if (activeLoanId) {
        const loanRef = doc(db, 'toolLoans', activeLoanId);
        const loanSnap = await transaction.get(loanRef);
        if (loanSnap.exists() && loanSnap.data().status === 'Đang mượn') {
          transaction.update(loanRef, {
            status: 'Đã trả',
            returnedAt: nowIso,
            conditionAfter: 'Tốt',
            noteAfter: trimmedNote || 'Quản trị viên thu hồi về',
            photoCountAfter: loanSnap.data().photoCountAfter || 0,
            updatedAt: nowIso,
          });
        }
      }

      transaction.update(machineRef, {
        status: 'Còn dùng',
        currentLoanId: '',
        currentHolderId: '',
        currentHolderName: '',
        currentSiteName: '',
        expectedReturnDate: '',
        lastReturnedAt: nowIso,
        updatedAt: nowIso,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolMachines/${machine.id}`);
    throw err;
  }
}

/**
 * Admin: Gia hạn ngày dự kiến trả cho máy đang mượn (cập nhật cả toolMachines và toolLoans tương ứng).
 */
export async function extendMachineLoanDueDate(params: {
  machine: ToolMachine;
  newExpectedReturnDate: string;
}): Promise<void> {
  const { machine, newExpectedReturnDate } = params;
  if (machine.status !== 'Đang mượn') {
    throw new Error('Chỉ gia hạn được cho máy đang ở trạng thái "Đang mượn".');
  }
  const cleanDate = (newExpectedReturnDate || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    throw new Error('Ngày dự kiến trả không hợp lệ.');
  }

  const nowIso = new Date().toISOString();

  try {
    await runTransaction(db, async (transaction) => {
      const machineRef = doc(db, 'toolMachines', machine.id);
      const machineSnap = await transaction.get(machineRef);
      if (!machineSnap.exists()) {
        throw new Error('Không tìm thấy thông tin máy.');
      }
      const mData = machineSnap.data();
      if (mData.status !== 'Đang mượn') {
        throw new Error('Máy không còn ở trạng thái "Đang mượn".');
      }

      const loanId = String(mData.currentLoanId || '').trim();
      if (loanId) {
        const loanRef = doc(db, 'toolLoans', loanId);
        const loanSnap = await transaction.get(loanRef);
        if (loanSnap.exists()) {
          transaction.update(loanRef, {
            expectedReturnDate: cleanDate,
            updatedAt: nowIso,
          });
        }
      }

      transaction.update(machineRef, {
        expectedReturnDate: cleanDate,
        updatedAt: nowIso,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `toolMachines/${machine.id}`);
    throw err;
  }
}

/**
 * Sinh sẵn mã loanId trên client (chưa ghi vào Firestore cho tới khi toàn bộ ảnh đã tải xong lên Drive).
 */
export function createDraftLoanId(): string {
  return doc(collection(db, 'toolLoans')).id;
}

/**
 * Tải ảnh Trước / Sau lên Google Drive theo cơ chế Resumable Upload (JSON session -> PUT trực tiếp lên Drive, giống luồng video).
 * Trả về driveFileId trên Google Drive; KHÔNG ghi toolPhotos hay toolLoans ở bước này.
 */
export async function uploadMachinePhotoToDrive(params: {
  machineId: string;
  loanId: string;
  phase: 'before' | 'after';
  processed: ChecklistImageProcessResult;
  onProgress?: (percent: number) => void;
}): Promise<{ driveFileId: string; folderPath?: string; fileName?: string }> {
  const { machineId, loanId, phase, processed, onProgress } = params;

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  onProgress?.(10);
  const idToken = await currentUser.getIdToken();

  // Bước 1: Gọi endpoint JSON để lấy phiên Resumable Upload trên Google Drive
  const sessionRes = await fetch('/api/machine-photos/upload-session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      machineId,
      loanId,
      phase,
      size: processed.mainBlob.size,
    }),
  });

  const sessionText = await sessionRes.text();
  let sessionData: any = {};
  try {
    sessionData = JSON.parse(sessionText || '{}');
  } catch {
    sessionData = {};
  }

  if (!sessionRes.ok) {
    throw new Error(
      sessionData?.error ||
        `Không thể khởi tạo phiên tải ảnh lên Drive (HTTP ${sessionRes.status}).`
    );
  }

  const sessionUri = String(sessionData?.sessionUri || '').trim();
  if (!sessionUri) {
    throw new Error('Máy chủ không trả về địa chỉ phiên tải ảnh Google Drive.');
  }

  onProgress?.(25);

  // Bước 2: Trình duyệt PUT trực tiếp JPEG lên Google Drive Resumable URI (không đi qua proxy ứng dụng)
  const driveFileId = await new Promise<string>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', sessionUri, true);
    xhr.timeout = 60000;
    xhr.setRequestHeader('Content-Type', 'image/jpeg');

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const pct = Math.min(95, Math.max(25, Math.round(25 + (evt.loaded / evt.total) * 70)));
        onProgress?.(pct);
      }
    };

    xhr.onload = () => {
      let driveData: any = {};
      try {
        driveData = JSON.parse(xhr.responseText || '{}');
      } catch {
        driveData = {};
      }
      if ((xhr.status === 200 || xhr.status === 201) && driveData?.id) {
        onProgress?.(100);
        resolve(String(driveData.id));
        return;
      }
      const driveErr = driveData?.error?.message || `HTTP ${xhr.status}`;
      reject(new Error(`Google Drive từ chối tải ảnh (${driveErr}).`));
    };

    xhr.onerror = () => {
      reject(new Error('Mất kết nối mạng hoặc bị chặn CORS khi gửi ảnh lên Google Drive.'));
    };

    xhr.ontimeout = () => {
      reject(new Error('Quá thời gian tải ảnh lên Google Drive (timeout).'));
    };

    xhr.send(processed.mainBlob);
  });

  return {
    driveFileId,
    folderPath: sessionData?.folderPath,
    fileName: sessionData?.fileName,
  };
}

/**
 * Lưu metadata các ảnh đã tải lên Drive vào collection toolPhotos (đúng 8 trường).
 */
export async function saveMachinePhotosMetadata(params: {
  machineId: string;
  loanId: string;
  phase: 'before' | 'after';
  takenBy: string;
  photos: Array<{
    driveFileId: string;
    thumb: string;
    takenAt?: string;
  }>;
}): Promise<void> {
  const { machineId, loanId, phase, takenBy, photos } = params;
  for (const photo of photos) {
    try {
      await addDoc(collection(db, 'toolPhotos'), {
        kind: 'machine',
        loanId,
        machineId,
        phase,
        driveFileId: photo.driveFileId,
        thumb: photo.thumb,
        takenBy,
        takenAt: photo.takenAt || new Date().toISOString(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'toolPhotos');
      throw err;
    }
  }
}

/**
 * Tải ảnh gốc từ Google Drive qua server proxy (kind=machine)
 */
export async function fetchOriginalMachinePhotoUrl(
  driveFileId: string,
  loanId: string,
  signal?: AbortSignal
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch(
    `/api/checklist-photos/file/${encodeURIComponent(driveFileId)}?kind=machine&loanId=${encodeURIComponent(loanId)}`,
    {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal,
    }
  );

  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(errJson?.error || `Không thể tải ảnh gốc (HTTP ${res.status}).`);
  }

  const blob = await res.blob();
  return URL.createObjectURL(blob);
}

export interface FirestoreMachinePhotoInput {
  imageData: string;
  thumb: string;
  takenAt?: string;
}

/**
 * Kỹ thuật viên: Mượn máy dùng chung bằng transaction (ghi 1 lần nguyên tử: toolLoans + toolMachines + toolPhotos nếu lưu Firestore).
 */
export async function borrowSharedMachineTransaction(params: {
  loanId?: string;
  machineId: string;
  borrowerId: string;
  borrowerName: string;
  siteId: string;
  siteName: string;
  expectedReturnDate: string;
  conditionBefore: string;
  photoCountBefore: number;
  firestorePhotos?: FirestoreMachinePhotoInput[];
}): Promise<{ loanId: string; machineName: string }> {
  const {
    loanId: providedLoanId,
    machineId,
    borrowerId,
    borrowerName,
    siteId,
    siteName,
    expectedReturnDate,
    conditionBefore,
    photoCountBefore,
    firestorePhotos,
  } = params;

  const today = getTodayHoChiMinhDate();
  if (!siteId || !siteName) {
    throw new Error('Vui lòng chọn cơ sở nơi sử dụng máy.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expectedReturnDate)) {
    throw new Error('Vui lòng chọn ngày dự kiến trả hợp lệ.');
  }
  if (expectedReturnDate < today) {
    throw new Error('Ngày dự kiến trả không được trước ngày hôm nay.');
  }
  if (photoCountBefore < 1 || photoCountBefore > MAX_MACHINE_PHOTOS_PER_PHASE) {
    throw new Error(`Cần tối thiểu 1 và tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh Trước khi mượn.`);
  }
  if (PHOTO_STORAGE === 'firestore') {
    if (!firestorePhotos || firestorePhotos.length < 1 || firestorePhotos.length !== photoCountBefore) {
      throw new Error('Dữ liệu ảnh Trước khi mượn chưa sẵn sàng. Vui lòng thử lại.');
    }
    if (firestorePhotos.some((p) => !p.imageData || !p.thumb)) {
      throw new Error('Có ảnh Trước khi mượn chưa được nén hợp lệ.');
    }
  }

  const nowIso = new Date().toISOString();
  const loanRef = providedLoanId
    ? doc(db, 'toolLoans', providedLoanId)
    : doc(collection(db, 'toolLoans'));
  const loanId = loanRef.id;
  let resolvedMachineName = '';

  try {
    await runTransaction(db, async (transaction) => {
      const machineRef = doc(db, 'toolMachines', machineId);
      const machineSnap = await transaction.get(machineRef);
      if (!machineSnap.exists()) {
        throw new Error('Máy này không còn tồn tại trong hệ thống.');
      }

      const machineData = machineSnap.data();
      if (machineData.status !== 'Còn dùng') {
        const holder = machineData.currentHolderName ? ` (${machineData.currentHolderName})` : '';
        throw new Error(
          `Máy hiện đang ở trạng thái "${machineData.status}"${holder}, không thể mượn.`
        );
      }

      resolvedMachineName = String(machineData.name || '');

      transaction.set(loanRef, {
        machineId,
        machineName: resolvedMachineName,
        borrowerId,
        borrowerName,
        siteId,
        siteName,
        borrowedAt: nowIso,
        expectedReturnDate,
        status: 'Đang mượn',
        conditionBefore: conditionBefore.trim(),
        photoCountBefore,
        returnedAt: '',
        conditionAfter: '',
        noteAfter: '',
        photoCountAfter: 0,
        updatedAt: nowIso,
      });

      transaction.update(machineRef, {
        status: 'Đang mượn',
        currentLoanId: loanId,
        currentHolderId: borrowerId,
        currentHolderName: borrowerName,
        currentSiteName: siteName,
        expectedReturnDate,
        lastBorrowedAt: nowIso,
        updatedAt: nowIso,
      });

      if (firestorePhotos && firestorePhotos.length > 0) {
        for (const photo of firestorePhotos) {
          const photoRef = doc(collection(db, 'toolPhotos'));
          transaction.set(photoRef, {
            kind: 'machine',
            loanId,
            machineId,
            phase: 'before',
            storage: 'firestore',
            imageData: photo.imageData,
            thumb: photo.thumb,
            takenBy: borrowerId,
            takenAt: photo.takenAt || nowIso,
          });
        }
      }
    });
  } catch (err) {
    // Nếu là lỗi nghiệp vụ do máy đã được người khác mượn -> báo trực tiếp không khóa DB
    const msg = err instanceof Error ? err.message : '';
    if (
      msg.includes('không còn tồn tại') ||
      msg.includes('không thể mượn')
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `toolMachines/${machineId}`);
    throw err;
  }

  return { loanId, machineName: resolvedMachineName };
}

/**
 * Kỹ thuật viên: Trả máy dùng chung bằng transaction (ghi 1 lần nguyên tử: toolLoans + toolMachines + toolPhotos nếu lưu Firestore).
 * Nếu Hỏng hoặc Mất -> gửi thông báo đẩy cho Admin.
 */
export async function returnSharedMachineTransaction(params: {
  machine: ToolMachine;
  loanId: string;
  conditionAfter: ToolLoanConditionAfter;
  noteAfter: string;
  photoCountAfter: number;
  actorName: string;
  takenBy?: string;
  firestorePhotos?: FirestoreMachinePhotoInput[];
}): Promise<void> {
  const {
    machine,
    loanId,
    conditionAfter,
    noteAfter,
    photoCountAfter,
    actorName,
    takenBy,
    firestorePhotos,
  } = params;

  if (conditionAfter !== 'Mất' && (photoCountAfter < 1 || photoCountAfter > MAX_MACHINE_PHOTOS_PER_PHASE)) {
    throw new Error(`Cần chụp tối thiểu 1 và tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh Sau khi trả máy.`);
  }
  if (PHOTO_STORAGE === 'firestore' && photoCountAfter > 0) {
    if (!firestorePhotos || firestorePhotos.length !== photoCountAfter) {
      throw new Error('Dữ liệu ảnh Sau khi trả máy chưa sẵn sàng. Vui lòng thử lại.');
    }
    if (firestorePhotos.some((p) => !p.imageData || !p.thumb)) {
      throw new Error('Có ảnh Sau khi trả máy chưa được nén hợp lệ.');
    }
  }

  const nextMachineStatus: ToolMachineStatus =
    conditionAfter === 'Tốt'
      ? 'Còn dùng'
      : conditionAfter === 'Hỏng'
      ? 'Hỏng'
      : 'Mất';

  const nowIso = new Date().toISOString();
  const cleanNoteAfter = noteAfter.trim();
  const resolvedTakenBy = takenBy || auth.currentUser?.uid || '';

  try {
    await runTransaction(db, async (transaction) => {
      const machineRef = doc(db, 'toolMachines', machine.id);
      const loanRef = doc(db, 'toolLoans', loanId);

      const machineSnap = await transaction.get(machineRef);
      const loanSnap = await transaction.get(loanRef);

      if (!machineSnap.exists()) {
        throw new Error('Không tìm thấy máy này.');
      }
      if (!loanSnap.exists()) {
        throw new Error('Không tìm thấy phiếu mượn máy.');
      }
      if (loanSnap.data().status !== 'Đang mượn') {
        throw new Error('Phiếu mượn này đã được trả trước đó.');
      }

      transaction.update(loanRef, {
        status: 'Đã trả',
        returnedAt: nowIso,
        conditionAfter,
        noteAfter: cleanNoteAfter,
        photoCountAfter,
        updatedAt: nowIso,
      });

      transaction.update(machineRef, {
        status: nextMachineStatus,
        currentLoanId: '',
        currentHolderId: '',
        currentHolderName: '',
        currentSiteName: '',
        expectedReturnDate: '',
        lastReturnedAt: nowIso,
        updatedAt: nowIso,
      });

      if (firestorePhotos && firestorePhotos.length > 0) {
        for (const photo of firestorePhotos) {
          const photoRef = doc(collection(db, 'toolPhotos'));
          transaction.set(photoRef, {
            kind: 'machine',
            loanId,
            machineId: machine.id,
            phase: 'after',
            storage: 'firestore',
            imageData: photo.imageData,
            thumb: photo.thumb,
            takenBy: resolvedTakenBy,
            takenAt: photo.takenAt || nowIso,
          });
        }
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('đã được trả') || msg.includes('Không tìm thấy')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `toolLoans/${loanId}`);
    throw err;
  }

  if (conditionAfter === 'Hỏng' || conditionAfter === 'Mất') {
    triggerMachineIssuePushNotification({
      machineId: machine.id,
      machineName: machine.name,
      assetCode: machine.assetCode,
      conditionAfter,
      noteAfter: cleanNoteAfter,
      actorName,
    });
  }
}
