import { addDoc, collection } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { PHOTO_STORAGE } from '../config/photoStorage';
import { WorkOrderPhoto, WorkOrderPhotoPhase } from '../types';
import { ChecklistImageProcessResult } from '../utils/imageCompressor';

export const MAX_CHECKLIST_PHOTOS_PER_PHASE = 2;

export interface ChecklistPhotoUploadProgress {
  percent: number;
  statusText: string;
}

function packUploadPayload(
  meta: {
    workOrderId: string;
    itemNo: string;
    phase: WorkOrderPhotoPhase;
    width: number;
    height: number;
    thumb: string;
  },
  mainBlob: Blob
): Blob {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const header = new ArrayBuffer(4);
  new DataView(header).setUint32(0, metaBytes.byteLength, false);
  return new Blob([header, metaBytes, mainBlob], { type: 'application/octet-stream' });
}

export async function uploadChecklistPhoto(params: {
  workOrderId: string;
  itemNo: string;
  phase: WorkOrderPhotoPhase;
  processed: ChecklistImageProcessResult;
  takenByName?: string;
  onProgress?: (progress: ChecklistPhotoUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<{ photo: WorkOrderPhoto; folderPath?: string }> {
  const { workOrderId, itemNo, phase, processed, takenByName, onProgress, signal } = params;

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  if (PHOTO_STORAGE === 'firestore') {
    if (!processed.mainDataUrl || !processed.thumbDataUrl) {
      throw new Error('Dữ liệu ảnh sau nén không hợp lệ.');
    }

    onProgress?.({
      percent: 60,
      statusText: 'Đang lưu ảnh...',
    });

    const nowIso = new Date().toISOString();
    const resolvedName =
      (takenByName || '').trim() ||
      currentUser.displayName ||
      currentUser.email ||
      'Kỹ thuật viên';

    const payload: Omit<WorkOrderPhoto, 'id'> = {
      workOrderId,
      kind: 'checklist',
      itemNo,
      phase,
      storage: 'firestore',
      imageData: processed.mainDataUrl,
      thumb: processed.thumbDataUrl,
      width: processed.width,
      height: processed.height,
      uploadedBy: currentUser.uid,
      uploadedByName: resolvedName,
      uploadedAt: nowIso,
      takenBy: currentUser.uid,
      takenByName: resolvedName,
      takenAt: nowIso,
    };

    try {
      const docRef = await addDoc(collection(db, 'workOrderPhotos'), payload);
      onProgress?.({
        percent: 100,
        statusText: 'Đã lưu ảnh thành công!',
      });
      return {
        photo: {
          id: docRef.id,
          ...payload,
        },
      };
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'workOrderPhotos');
      throw err;
    }
  }

  onProgress?.({
    percent: 10,
    statusText: 'Đang chuẩn bị xác thực & đóng gói ảnh...',
  });

  const idToken = await currentUser.getIdToken();
  const payload = packUploadPayload(
    {
      workOrderId,
      itemNo,
      phase,
      width: processed.width,
      height: processed.height,
      thumb: processed.thumbDataUrl,
    },
    processed.mainBlob
  );

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/checklist-photos/upload', true);
    xhr.timeout = 60000;
    xhr.setRequestHeader('Authorization', `Bearer ${idToken}`);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');

    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) {
        const ratio = evt.loaded / evt.total;
        const pct = Math.min(85, Math.max(15, Math.round(15 + ratio * 70)));
        onProgress?.({
          percent: pct,
          statusText:
            ratio >= 0.99
              ? 'Đang lưu ảnh gốc lên Google Drive...'
              : `Đang tải ảnh lên máy chủ (${pct}%)...`,
        });
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      let data: any = {};
      try {
        data = JSON.parse(xhr.responseText || '{}');
      } catch {
        data = {};
      }

      if (xhr.status >= 200 && xhr.status < 300 && data?.photo) {
        onProgress?.({
          percent: 100,
          statusText: 'Đã lưu ảnh thành công!',
        });
        resolve({
          photo: data.photo as WorkOrderPhoto,
          folderPath: data.folderPath,
        });
        return;
      }

      reject(new Error(data?.error || `Tải ảnh lên thất bại (HTTP ${xhr.status}).`));
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Mất kết nối mạng khi tải ảnh lên. Bấm "Thử lại" để gửi lại ảnh vừa chụp.'));
    };

    xhr.ontimeout = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Quá thời gian tải ảnh lên (timeout). Bấm "Thử lại" khi mạng ổn định hơn.'));
    };

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('Đã hủy tải ảnh', 'AbortError'));
    };

    xhr.send(payload);
  });
}

export async function fetchOriginalChecklistPhotoUrl(
  driveFileId: string,
  workOrderId: string,
  signal?: AbortSignal
): Promise<string> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch(
    `/api/checklist-photos/file/${encodeURIComponent(driveFileId)}?workOrderId=${encodeURIComponent(workOrderId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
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

export async function deleteChecklistDrivePhoto(photoId: string, workOrderId: string): Promise<void> {
  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  const idToken = await currentUser.getIdToken();
  const res = await fetch(
    `/api/checklist-photos/${encodeURIComponent(photoId)}?workOrderId=${encodeURIComponent(workOrderId)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    }
  );

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Không thể xóa ảnh (HTTP ${res.status}).`);
  }
}
