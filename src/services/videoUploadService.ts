import { auth } from './firebase';
import { WorkOrderVideo, WorkOrderVideoPhase } from '../types';

export const MAX_VIDEO_SIZE_BYTES = 300 * 1024 * 1024; // 300MB
export const MAX_VIDEOS_PER_PHASE = 3;
export const MAX_VIDEOS_PER_ORDER = 6;
// Drive resumable uploads require chunk size (except the final chunk) to be a multiple of 256 KiB (262144 bytes).
export const VIDEO_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MiB

const SESSION_STORAGE_PREFIX = 'kt_csvc_video_session_';
const SESSION_TTL_MS = 5 * 24 * 60 * 60 * 1000; // Drive resumable sessions last ~7 days; keep safely 5 days

export interface VideoUploadProgress {
  phase: 'session' | 'uploading' | 'finalizing';
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
  attempt?: number;
  statusText: string;
}

interface CachedUploadSession {
  sessionUri: string;
  folderPath?: string;
  createdAt: number;
}

function getSessionCacheKey(workOrderId: string, phase: WorkOrderVideoPhase, file: File): string {
  return `${SESSION_STORAGE_PREFIX}${workOrderId}_${phase}_${file.name}_${file.size}_${file.lastModified}`;
}

function readCachedSession(key: string): CachedUploadSession | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedUploadSession;
    if (!parsed?.sessionUri || Date.now() - (parsed.createdAt || 0) > SESSION_TTL_MS) {
      localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeCachedSession(key: string, session: CachedUploadSession) {
  try {
    localStorage.setItem(key, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

function clearCachedSession(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

export function resolveVideoMimeType(file: File): string {
  if (file.type && file.type.toLowerCase().startsWith('video/')) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.3gp')) return 'video/3gpp';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.avi')) return 'video/x-msvideo';
  return '';
}

export function formatVideoSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(1)} MB`;
  const kb = bytes / 1024;
  return `${Math.round(kb)} KB`;
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Đã hủy tải video', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Đã hủy tải video', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function queryDriveUploadOffset(
  sessionUri: string,
  totalSize: number,
  signal?: AbortSignal
): Promise<{ status: 'resume'; nextByte: number } | { status: 'complete'; fileId: string } | { status: 'expired' }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', sessionUri, true);
    xhr.setRequestHeader('Content-Range', `bytes */${totalSize}`);

    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);
      if (xhr.status === 200 || xhr.status === 201) {
        try {
          const json = JSON.parse(xhr.responseText || '{}');
          if (json?.id) {
            resolve({ status: 'complete', fileId: json.id });
            return;
          }
        } catch {
          // Fall through
        }
        resolve({ status: 'expired' });
        return;
      }
      if (xhr.status === 308) {
        let rangeHeader = '';
        try {
          rangeHeader = xhr.getResponseHeader('Range') || '';
        } catch {
          rangeHeader = '';
        }
        const match = rangeHeader.match(/bytes=0-(\d+)/i);
        if (match && match[1]) {
          const lastCommitted = parseInt(match[1], 10);
          resolve({ status: 'resume', nextByte: Number.isFinite(lastCommitted) ? lastCommitted + 1 : 0 });
        } else {
          resolve({ status: 'resume', nextByte: 0 });
        }
        return;
      }
      if (xhr.status === 404 || xhr.status === 410) {
        resolve({ status: 'expired' });
        return;
      }
      reject(new Error(`Kiểm tra tiến trình thất bại (HTTP ${xhr.status})`));
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new Error('Lỗi kết nối mạng khi kiểm tra tiến trình tải video.'));
    };

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('Đã hủy tải video', 'AbortError'));
    };

    xhr.send();
  });
}

function uploadChunkPut(
  sessionUri: string,
  chunk: Blob,
  startByte: number,
  totalSize: number,
  mimeType: string,
  onChunkProgress: (loadedInChunk: number) => void,
  signal?: AbortSignal
): Promise<
  | { status: 'continue'; nextByte: number }
  | { status: 'complete'; fileId: string }
  | { status: 'retry'; retryableError: string; statusCode?: number }
  | { status: 'expired' }
> {
  return new Promise((resolve, reject) => {
    const endByte = startByte + chunk.size - 1;
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', sessionUri, true);
    xhr.setRequestHeader('Content-Type', mimeType);
    xhr.setRequestHeader('Content-Range', `bytes ${startByte}-${endByte}/${totalSize}`);

    const onAbort = () => xhr.abort();
    signal?.addEventListener('abort', onAbort, { once: true });

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable) {
        onChunkProgress(Math.min(evt.loaded, chunk.size));
      }
    };

    xhr.onload = () => {
      signal?.removeEventListener('abort', onAbort);

      if (xhr.status === 200 || xhr.status === 201) {
        try {
          const json = JSON.parse(xhr.responseText || '{}');
          if (json?.id) {
            resolve({ status: 'complete', fileId: json.id });
            return;
          }
        } catch {
          // Fall through
        }
        reject(new Error('Google Drive đã nhận video nhưng không trả về ID tệp.'));
        return;
      }

      if (xhr.status === 308) {
        let rangeHeader = '';
        try {
          rangeHeader = xhr.getResponseHeader('Range') || '';
        } catch {
          rangeHeader = '';
        }
        const match = rangeHeader.match(/bytes=0-(\d+)/i);
        if (match && match[1]) {
          const committedEnd = parseInt(match[1], 10);
          resolve({ status: 'continue', nextByte: committedEnd + 1 });
        } else {
          resolve({ status: 'continue', nextByte: startByte + chunk.size });
        }
        return;
      }

      if (xhr.status === 404 || xhr.status === 410) {
        resolve({ status: 'expired' });
        return;
      }

      if (xhr.status === 429 || xhr.status >= 500) {
        resolve({
          status: 'retry',
          statusCode: xhr.status,
          retryableError: `Máy chủ Google Drive phản hồi HTTP ${xhr.status}`,
        });
        return;
      }

      let driveErr = `HTTP ${xhr.status}`;
      try {
        const parsed = JSON.parse(xhr.responseText || '{}');
        if (parsed?.error?.message) driveErr = parsed.error.message;
      } catch {
        // ignore
      }
      reject(new Error(`Tải video lên Google Drive thất bại (${driveErr}).`));
    };

    xhr.onerror = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve({
        status: 'retry',
        retryableError: 'Mất kết nối mạng hoặc bị chặn CORS khi gửi phần video lên Drive.',
      });
    };

    xhr.onabort = () => {
      signal?.removeEventListener('abort', onAbort);
      reject(new DOMException('Đã hủy tải video', 'AbortError'));
    };

    xhr.send(chunk);
  });
}

async function createDriveUploadSession(
  idToken: string,
  workOrderId: string,
  phase: WorkOrderVideoPhase,
  file: File,
  mimeType: string
): Promise<{ sessionUri: string; folderPath?: string }> {
  const res = await fetch('/api/drive/upload-session', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      workOrderId,
      phase,
      fileName: file.name,
      mimeType,
      size: file.size,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Không thể khởi tạo phiên tải video (HTTP ${res.status}).`);
  }
  if (!data?.sessionUri) {
    throw new Error('Máy chủ không trả về địa chỉ phiên tải lên.');
  }
  return { sessionUri: data.sessionUri, folderPath: data.folderPath };
}

async function finalizeDriveVideoUpload(
  idToken: string,
  workOrderId: string,
  fileId: string,
  phase: WorkOrderVideoPhase
): Promise<{ video: WorkOrderVideo; webViewLink: string }> {
  const res = await fetch('/api/drive/finalize', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      workOrderId,
      fileId,
      phase,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error || `Không thể hoàn tất lưu video (HTTP ${res.status}).`);
  }
  if (!data?.video) {
    throw new Error('Máy chủ không trả về thông tin video đã lưu.');
  }
  return data;
}

export async function uploadWorkOrderVideo(params: {
  workOrderId: string;
  phase: WorkOrderVideoPhase;
  file: File;
  onProgress: (progress: VideoUploadProgress) => void;
  signal?: AbortSignal;
}): Promise<WorkOrderVideo> {
  const { workOrderId, phase, file, onProgress, signal } = params;

  const currentUser = auth.currentUser;
  if (!currentUser) {
    throw new Error('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
  }

  const mimeType = resolveVideoMimeType(file);
  if (!mimeType) {
    throw new Error('Chỉ hỗ trợ tải lên tệp định dạng video (MP4, MOV, WebM...).');
  }
  if (file.size <= 0) {
    throw new Error('Tệp video rỗng, không thể tải lên.');
  }
  if (file.size > MAX_VIDEO_SIZE_BYTES) {
    throw new Error(`Dung lượng video (${formatVideoSize(file.size)}) vượt quá giới hạn tối đa 300MB.`);
  }

  const cacheKey = getSessionCacheKey(workOrderId, phase, file);
  let idToken = await currentUser.getIdToken();

  onProgress({
    phase: 'session',
    uploadedBytes: 0,
    totalBytes: file.size,
    percent: 0,
    statusText: 'Đang chuẩn bị phiên tải lên Google Drive...',
  });

  let sessionUri = '';
  let offset = 0;
  let completedFileId = '';

  const cached = readCachedSession(cacheKey);
  if (cached) {
    try {
      const check = await queryDriveUploadOffset(cached.sessionUri, file.size, signal);
      if (check.status === 'complete') {
        completedFileId = check.fileId;
        sessionUri = cached.sessionUri;
      } else if (check.status === 'resume') {
        sessionUri = cached.sessionUri;
        offset = Math.min(check.nextByte, file.size);
      } else {
        clearCachedSession(cacheKey);
      }
    } catch {
      clearCachedSession(cacheKey);
    }
  }

  if (!sessionUri) {
    const created = await createDriveUploadSession(idToken, workOrderId, phase, file, mimeType);
    sessionUri = created.sessionUri;
    writeCachedSession(cacheKey, {
      sessionUri,
      folderPath: created.folderPath,
      createdAt: Date.now(),
    });
  }

  const maxRetriesPerChunk = 4;
  let retryCount = 0;

  while (!completedFileId && offset < file.size) {
    if (signal?.aborted) {
      throw new DOMException('Đã hủy tải video', 'AbortError');
    }

    const chunkEnd = Math.min(offset + VIDEO_CHUNK_SIZE, file.size);
    const chunk = file.slice(offset, chunkEnd);

    const startOffset = offset;
    onProgress({
      phase: 'uploading',
      uploadedBytes: startOffset,
      totalBytes: file.size,
      percent: Math.min(98, Math.round((startOffset / file.size) * 100)),
      attempt: retryCount > 0 ? retryCount + 1 : undefined,
      statusText:
        retryCount > 0
          ? `Đang thử tải lại phần video (${formatVideoSize(startOffset)} / ${formatVideoSize(file.size)})...`
          : `Đang tải trực tiếp lên Drive (${formatVideoSize(startOffset)} / ${formatVideoSize(file.size)})...`,
    });

    const putRes = await uploadChunkPut(
      sessionUri,
      chunk,
      startOffset,
      file.size,
      mimeType,
      (loadedInChunk) => {
        const currentUploaded = Math.min(startOffset + loadedInChunk, file.size);
        onProgress({
          phase: 'uploading',
          uploadedBytes: currentUploaded,
          totalBytes: file.size,
          percent: Math.min(98, Math.round((currentUploaded / file.size) * 100)),
          statusText: `Đang tải trực tiếp lên Drive (${formatVideoSize(currentUploaded)} / ${formatVideoSize(file.size)})...`,
        });
      },
      signal
    );

    if (putRes.status === 'complete') {
      completedFileId = putRes.fileId;
      retryCount = 0;
      break;
    }

    if (putRes.status === 'continue') {
      offset = putRes.nextByte;
      retryCount = 0;
      continue;
    }

    if (putRes.status === 'expired') {
      // Phiên hết hạn -> tạo lại từ đầu 1 lần
      clearCachedSession(cacheKey);
      idToken = await currentUser.getIdToken(true);
      const fresh = await createDriveUploadSession(idToken, workOrderId, phase, file, mimeType);
      sessionUri = fresh.sessionUri;
      writeCachedSession(cacheKey, {
        sessionUri,
        folderPath: fresh.folderPath,
        createdAt: Date.now(),
      });
      offset = 0;
      retryCount = 0;
      continue;
    }

    // Retryable failure (network/429/5xx)
    retryCount++;
    if (retryCount > maxRetriesPerChunk) {
      throw new Error(`${putRes.retryableError} Bạn có thể bấm "Thử lại" để tiếp tục từ ${formatVideoSize(offset)}.`);
    }

    const backoffMs = Math.min(12000, 1500 * Math.pow(2, retryCount - 1));
    onProgress({
      phase: 'uploading',
      uploadedBytes: offset,
      totalBytes: file.size,
      percent: Math.min(98, Math.round((offset / file.size) * 100)),
      attempt: retryCount,
      statusText: `Kết nối gián đoạn, sẽ thử lại sau ${Math.round(backoffMs / 1000)} giây...`,
    });

    await sleepWithAbort(backoffMs, signal);

    // Check exact committed offset on Drive before retrying chunk
    try {
      const check = await queryDriveUploadOffset(sessionUri, file.size, signal);
      if (check.status === 'complete') {
        completedFileId = check.fileId;
        break;
      }
      if (check.status === 'resume') {
        offset = Math.min(check.nextByte, file.size);
      } else if (check.status === 'expired') {
        clearCachedSession(cacheKey);
        idToken = await currentUser.getIdToken(true);
        const fresh = await createDriveUploadSession(idToken, workOrderId, phase, file, mimeType);
        sessionUri = fresh.sessionUri;
        writeCachedSession(cacheKey, {
          sessionUri,
          folderPath: fresh.folderPath,
          createdAt: Date.now(),
        });
        offset = 0;
      }
    } catch {
      // Keep current offset and try again
    }
  }

  if (!completedFileId) {
    throw new Error('Không nhận được mã tệp video từ Google Drive sau khi tải lên.');
  }

  onProgress({
    phase: 'finalizing',
    uploadedBytes: file.size,
    totalBytes: file.size,
    percent: 99,
    statusText: 'Đang xác minh và bật quyền xem video trên hệ thống...',
  });

  // Refresh token if upload took a long time (> 45 min)
  idToken = await currentUser.getIdToken();
  const finalized = await finalizeDriveVideoUpload(idToken, workOrderId, completedFileId, phase);
  clearCachedSession(cacheKey);

  onProgress({
    phase: 'finalizing',
    uploadedBytes: file.size,
    totalBytes: file.size,
    percent: 100,
    statusText: 'Đã tải và lưu video thành công!',
  });

  return finalized.video;
}
