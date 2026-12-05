import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import * as webpushModule from 'web-push';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';
import {
  initializeApp as initializeAdminApp,
  applicationDefault,
  getApps as getAdminApps,
  App as AdminApp,
} from 'firebase-admin/app';
import {
  getFirestore as getAdminFirestore,
  Firestore as AdminFirestore,
} from 'firebase-admin/firestore';

const webpush: any = (webpushModule as any).default || webpushModule;

dotenv.config();

const app = express();
app.use(express.json());

// Configuration & Constants
export const PROJECT_ID = 'essential-celerity-vvr20';
export const FIRESTORE_DATABASE_ID = 'ai-studio-aedcfd46-36e6-4dd9-acca-0bc7e1b4637a';
export const ROOT_ADMIN_EMAIL = 'lenguyenphuctho@gmail.com';

export const VAPID_PUBLIC_KEY =
  process.env.VAPID_PUBLIC_KEY ||
  'BIBFp_9-vJjW03Km299epOIHSMPrLqIUVm2tYBQJObkpbm76W_Y5jRm6I64xSilA4LqNS9UbULBBwiBmUccjlXk';

export const VAPID_PRIVATE_KEY =
  process.env.VAPID_PRIVATE_KEY ||
  'IldCeKSUwCqKAjhqrPki0wpk5KJHCVFmBucVXfiCa4A';

export const VAPID_SUBJECT =
  process.env.VAPID_SUBJECT ||
  'mailto:lenguyenphuctho@gmail.com';

// Configure web-push
webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);

const FIRESTORE_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents`;

// Helper: Parse Firestore REST API document into a plain JS object
function parseFirestoreValue(val: any): any {
  if (!val || typeof val !== 'object') return val;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return parseInt(val.integerValue, 10);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('mapValue' in val) {
    const res: Record<string, any> = {};
    const fields = val.mapValue?.fields || {};
    for (const [k, v] of Object.entries(fields)) {
      res[k] = parseFirestoreValue(v);
    }
    return res;
  }
  if ('arrayValue' in val) {
    const vals = val.arrayValue?.values || [];
    return vals.map(parseFirestoreValue);
  }
  return null;
}

function parseFirestoreDoc(doc: any): any {
  if (!doc || !doc.fields) return null;
  const id = doc.name ? doc.name.split('/').pop() : '';
  const data: Record<string, any> = { id };
  for (const [k, v] of Object.entries(doc.fields)) {
    data[k] = parseFirestoreValue(v);
  }
  return data;
}

// Helper: Decode and validate Firebase ID token without requiring service account keys
interface DecodedToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
}

function decodeAndValidateIdToken(authHeader: string | undefined): DecodedToken | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.substring(7).trim();
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));

    // Check standard Firebase claims
    if (payload.aud !== PROJECT_ID) {
      console.warn('[Push Auth] Token audience mismatch:', payload.aud);
      return null;
    }
    const expectedIss = `https://securetoken.google.com/${PROJECT_ID}`;
    if (payload.iss !== expectedIss) {
      console.warn('[Push Auth] Token issuer mismatch:', payload.iss);
      return null;
    }
    const now = Math.floor(Date.now() / 1000);
    if (payload.exp && payload.exp < now) {
      console.warn('[Push Auth] Token has expired');
      return null;
    }

    const uid = payload.sub || payload.user_id;
    if (!uid) return null;

    return {
      uid,
      email: payload.email,
      email_verified: payload.email_verified,
    };
  } catch (err) {
    console.warn('[Push Auth] Token parse error:', err);
    return null;
  }
}

// Helper: Fetch a single work order document via Firestore REST API
async function fetchWorkOrder(workOrderId: string, idToken: string) {
  const url = `${FIRESTORE_BASE}/workOrders/${encodeURIComponent(workOrderId)}`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    console.warn(`[Firestore REST] Fetch work order ${workOrderId} failed (${res.status}):`, errText);
    return null;
  }
  const json = await res.json();
  return parseFirestoreDoc(json);
}

// Helper: Fetch users to determine active technicians and admins
async function fetchActiveStaff(idToken: string) {
  const url = `${FIRESTORE_BASE}/users?pageSize=100`;
  const res = await fetch(url, {
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    console.warn('[Firestore REST] Fetch users failed:', errText);
    return [];
  }
  const json = await res.json();
  const docs = json.documents || [];
  return docs
    .map(parseFirestoreDoc)
    .filter((u: any) => u && u.disabled !== true && (u.role === 'admin' || u.role === 'technician'));
}

const FIRESTORE_RUN_QUERY_URL = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents:runQuery`;

interface QueryResult {
  docs: any[];
  error?: string;
  statusCode?: number;
}

// Helper: Format client platform string cleanly for reporting
function formatPlatform(platform?: string, userAgent?: string): string {
  const p = (platform || '').toLowerCase();
  const ua = (userAgent || '').toLowerCase();

  if (p.includes('android') || ua.includes('android')) return 'Android';
  if (p.includes('iphone') || ua.includes('iphone')) return 'iPhone (iOS)';
  if (p.includes('ipad') || ua.includes('ipad')) return 'iPad (iPadOS)';
  if (p.includes('win') || ua.includes('windows')) return 'Windows PC';
  if (p.includes('mac') || ua.includes('macintosh')) return 'macOS';
  if (p.includes('linux') || ua.includes('linux')) return 'Linux';

  if (platform && platform.trim()) return platform.trim();
  return 'Thiết bị Web';
}

// Helper: Execute Firestore REST structuredQuery (never swallow errors)
async function runStructuredQuery(structuredQuery: any, idToken: string): Promise<QueryResult> {
  try {
    const res = await fetch(FIRESTORE_RUN_QUERY_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ structuredQuery }),
    });

    const text = await res.text();
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      return {
        docs: [],
        error: `HTTP ${res.status}: ${text.slice(0, 150)}`,
        statusCode: res.status,
      };
    }

    if (!res.ok) {
      const errMsg = data?.error?.message || data?.error?.status || text.slice(0, 150);
      return {
        docs: [],
        error: `HTTP ${res.status}: ${errMsg}`,
        statusCode: res.status,
      };
    }

    if (Array.isArray(data)) {
      const docs: any[] = [];
      for (const item of data) {
        if (item.error) {
          return {
            docs,
            error: `Lỗi Firestore [${item.error.code || res.status}]: ${item.error.message || item.error.status}`,
            statusCode: item.error.code || res.status,
          };
        }
        if (item.document) {
          const parsed = parseFirestoreDoc(item.document);
          if (parsed) docs.push(parsed);
        }
      }
      return { docs };
    }

    if (data?.error) {
      return {
        docs: [],
        error: `HTTP ${res.status}: ${data.error.message || data.error.status}`,
        statusCode: res.status,
      };
    }

    return { docs: [] };
  } catch (err: any) {
    return {
      docs: [],
      error: `Lỗi kết nối Firestore: ${err.message || String(err)}`,
      statusCode: 500,
    };
  }
}

// Helper: Fetch push subscriptions using runStructuredQuery
async function fetchPushSubscriptions(idToken: string): Promise<{ docs: any[]; error?: string }> {
  const result = await runStructuredQuery({ from: [{ collectionId: 'pushSubscriptions' }] }, idToken);
  if (result.error && result.docs.length === 0) {
    // If runQuery failed, also attempt GET as fallback
    try {
      const url = `${FIRESTORE_BASE}/pushSubscriptions?pageSize=300`;
      const res = await fetch(url, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (res.ok) {
        const json = await res.json();
        const docs = (json.documents || []).map(parseFirestoreDoc).filter(Boolean);
        return { docs };
      }
    } catch {
      // Non-fatal fallback
    }
    return { docs: [], error: result.error };
  }
  return { docs: result.docs, error: result.error };
}

// Helper: Delete dead subscription (404/410) with exact status response
async function deleteDeadSubscription(subId: string, idToken: string): Promise<{ success: boolean; statusCode?: number; error?: string }> {
  try {
    const url = `${FIRESTORE_BASE}/pushSubscriptions/${encodeURIComponent(subId)}`;
    const res = await fetch(url, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (res.ok || res.status === 200 || res.status === 204) {
      console.log(`[Push] Cleaned up dead subscription: ${subId}`);
      return { success: true, statusCode: res.status };
    }
    if (res.status === 403) {
      console.log(`[Push] Queued dead subscription ${subId} for Admin cleanup (403 caller restriction).`);
      return { success: false, statusCode: 403, error: 'Cần quyền Admin để xóa đăng ký của người khác' };
    }
    const errText = await res.text();
    console.warn(`[Push] Failed to delete dead subscription ${subId} (${res.status}):`, errText);
    return { success: false, statusCode: res.status, error: errText };
  } catch (e: any) {
    console.warn(`[Push] Error deleting dead subscription ${subId}:`, e);
    return { success: false, statusCode: 500, error: e?.message || String(e) };
  }
}

// In-memory tracking of expired subscriptions needing Admin cleanup
interface ExpiredSubscriptionItem {
  id: string;
  uid?: string;
  email: string;
  role: string;
  platform: string;
  endpoint?: string;
  statusCode: number;
  detectedAt: string;
  detectedByEvent?: string;
}

let pendingExpiredSubscriptions: ExpiredSubscriptionItem[] = [];

function markSubscriptionAsExpired(item: ExpiredSubscriptionItem) {
  if (!pendingExpiredSubscriptions.some((p) => p.id === item.id)) {
    pendingExpiredSubscriptions.push(item);
  }
}

function removePendingExpiredSubscriptions(ids: string[]) {
  const set = new Set(ids);
  pendingExpiredSubscriptions = pendingExpiredSubscriptions.filter((p) => !set.has(p.id));
}

// Helper: Fetch all active admin UIDs using ONLY 'users' and 'pushSubscriptions' (strictly no allowedUsers)
async function fetchAdminUids(idToken: string): Promise<Set<string>> {
  const adminUids = new Set<string>();

  // 1. Fetch from 'users' collection (allowed by isAuthorizedUser)
  try {
    const res = await fetch(`${FIRESTORE_BASE}/users?pageSize=100`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (res.ok) {
      const json = await res.json();
      const docs = json.documents || [];
      for (const d of docs) {
        const u = parseFirestoreDoc(d);
        if (!u) continue;
        const isAdm =
          u.role === 'admin' ||
          (u.email && u.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase());
        if (isAdm && u.disabled !== true) {
          adminUids.add(u.id);
        }
      }
    }
  } catch (err) {
    console.warn('[Push] Error fetching users for admin lookup:', err);
  }

  // 2. Also check 'pushSubscriptions' collection (allowed by isAuthorizedUser)
  try {
    const res = await fetch(`${FIRESTORE_BASE}/pushSubscriptions?pageSize=300`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (res.ok) {
      const json = await res.json();
      const docs = json.documents || [];
      for (const d of docs) {
        const s = parseFirestoreDoc(d);
        if (!s) continue;
        const isAdm =
          s.role === 'admin' ||
          (s.email && s.email.toLowerCase() === ROOT_ADMIN_EMAIL.toLowerCase());
        if (isAdm && s.uid) {
          adminUids.add(s.uid);
        }
      }
    }
  } catch (err) {
    console.warn('[Push] Error fetching pushSubscriptions for admin lookup:', err);
  }

  return adminUids;
}

// Helper: Deterministic subscription doc ID matching client logic
function getSubscriptionDocId(uid: string, endpoint: string): string {
  let hash = 0;
  for (let i = 0; i < endpoint.length; i++) {
    hash = ((hash << 5) - hash + endpoint.charCodeAt(i)) | 0;
  }
  const cleanHash = Math.abs(hash).toString(36);
  return `sub_${uid}_${cleanHash}`;
}

// Helper: Fetch a single push subscription document directly
async function fetchSingleSubscription(subId: string, idToken: string) {
  try {
    const url = `${FIRESTORE_BASE}/pushSubscriptions/${encodeURIComponent(subId)}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (!res.ok) {
      if (res.status === 404) return null;
      const errText = await res.text();
      console.warn(`[Firestore REST] Fetch subscription ${subId} failed (${res.status}):`, errText);
      return null;
    }
    const json = await res.json();
    return parseFirestoreDoc(json);
  } catch (e) {
    console.warn(`[Firestore REST] Error fetching subscription ${subId}:`, e);
    return null;
  }
}

// -------------------------------------------------------------
// API ROUTES
// -------------------------------------------------------------

// 1. Get VAPID Public Key
app.get('/api/push/public-key', (_req: Request, res: Response) => {
  res.json({ publicKey: VAPID_PUBLIC_KEY });
});

// 2. Send Test Notification to caller's registered device(s)
app.post('/api/push/test', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const callerUid = decoded.uid;
  const { endpoint } = req.body || {};

  try {
    const candidateSubs: any[] = [];
    const seenIds = new Set<string>();

    // 1. Direct document lookup if endpoint provided (exact ID matching how client saves it)
    let expectedDocId = '';
    if (endpoint && typeof endpoint === 'string') {
      expectedDocId = getSubscriptionDocId(callerUid, endpoint);
      const directDoc = await fetchSingleSubscription(expectedDocId, idToken);
      if (directDoc && directDoc.subscription) {
        candidateSubs.push(directDoc);
        seenIds.add(directDoc.id);
      }
    }

    // 2. Collection scan for subscriptions belonging to this caller or matching endpoint
    const subResult = await fetchPushSubscriptions(idToken);
    for (const s of subResult.docs) {
      if (!s) continue;
      const matchesUid = s.uid === callerUid;
      const matchesEndpoint = endpoint && s.endpoint === endpoint;
      if ((matchesUid || matchesEndpoint) && !seenIds.has(s.id)) {
        candidateSubs.push(s);
        seenIds.add(s.id);
      }
    }

    if (candidateSubs.length === 0) {
      const errMsg = subResult.error
        ? `Lỗi tra cứu Firestore (${subResult.error}). Không thể đọc danh sách subscription.`
        : `Chưa tìm thấy đăng ký thông báo đẩy cho thiết bị này trên cơ sở dữ liệu Firestore (ID kiểm tra: ${expectedDocId || 'N/A'}). Vui lòng bấm "Đồng bộ / Thử lại" hoặc "Bật thông báo" để lưu thiết bị.`;
      res.status(404).json({
        error: errMsg,
        docId: expectedDocId,
        uid: callerUid,
      });
      return;
    }

    const payload = JSON.stringify({
      title: '🔔 Kiểm tra thông báo thành công!',
      body: 'Thiết bị của bạn đã được kết nối với Hệ thống Quản lý KT & CSVC. Bạn sẽ nhận được thông báo công việc ngay cả khi đóng app.',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      url: '/',
      tag: `test-push-${Date.now()}`,
    });

    let sentCount = 0;
    let failedCount = 0;

    await Promise.all(
      candidateSubs.map(async (subDoc: any) => {
        try {
          const parsedSub = typeof subDoc.subscription === 'string'
            ? JSON.parse(subDoc.subscription)
            : subDoc.subscription;
          await webpush.sendNotification(parsedSub, payload);
          sentCount++;
        } catch (err: any) {
          failedCount++;
          console.warn('[Push Test] Send error:', err?.statusCode || err?.message);
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            await deleteDeadSubscription(subDoc.id, idToken);
          }
        }
      })
    );

    res.json({
      success: true,
      message: `Đã gửi thông báo thử thành công tới ${sentCount} thiết bị.`,
      sentCount,
      failedCount,
    });
  } catch (err: any) {
    console.error('[Push Test] Internal error:', err);
    res.status(500).json({ error: err.message || 'Lỗi gửi thông báo thử' });
  }
});

// Push Dispatch Log Interface & in-memory history
interface PushDispatchLog {
  id: string;
  timestamp: string;
  timeFormatted: string;
  event: string;
  eventLabel: string;
  workOrderId: string;
  workOrderCode?: string;
  workOrderTitle?: string;
  locationName?: string;
  callerUid: string;
  callerEmail?: string;
  callerName?: string;
  totalSubscriptionsEvaluated: number;
  matchedRecipientsCount: number;
  sentCount: number;
  failedCount: number;
  deviceResults: Array<{
    id?: string;
    uid?: string;
    email: string;
    role: string;
    platform: string;
    endpointHash?: string;
    status: 'sent' | 'failed' | 'skipped';
    resultMessage?: string;
    reason?: string;
    error?: string;
    isExpired?: boolean;
    isCleaned?: boolean;
  }>;
  skippedList: Array<{
    email: string;
    role: string;
    platform?: string;
    reason: string;
  }>;
  targetList: Array<{
    email: string;
    role: string;
    platform?: string;
    uid: string;
    id: string;
    reason: string;
  }>;
  error?: string;
  queryError?: string;
  pendingExpiredCount?: number;
  pendingExpiredList?: ExpiredSubscriptionItem[];
}

let latestPushDispatch: PushDispatchLog | null = null;
let pushDispatchHistory: PushDispatchLog[] = [];

const PUSH_STATUS_LABELS: Record<string, string> = {
  'Mới': 'Mới',
  'Đang xử lý': 'Đang xử lý',
  'Chờ vật tư': 'Chờ vật tư',
  'Chờ duyệt': 'Chờ nghiệm thu',
  'Hoàn thành': 'Hoàn thành',
  'Đã hủy': 'Đã hủy',
  'Chờ CHT xác nhận': 'Chờ CHT xác nhận',
  'Cửa hàng tự xử lý': 'Cửa hàng tự xử lý',
  'Cửa hàng đã xử lý': 'Cửa hàng đã xử lý',
  'Cửa hàng từ chối': 'Cửa hàng từ chối',
  'Đã duyệt': 'Đã duyệt',
  'Cửa hàng đang tự xử lý': 'Cửa hàng tự xử lý',
  'Bị từ chối': 'Cửa hàng từ chối',
};

function getPushStatusLabel(status?: string): string {
  if (!status) return '';
  return PUSH_STATUS_LABELS[status] ?? String(status);
}

function getEventLabel(event: string): string {
  switch (event) {
    case 'new_request':
      return 'Yêu cầu sửa chữa mới';
    case 'assigned':
      return 'Phân công / Giao việc';
    case 'status_changed':
      return 'Đổi trạng thái công việc';
    case 'pending_approval':
      return 'Gửi chờ nghiệm thu';
    case 'rework_requested':
      return 'Yêu cầu làm lại';
    case 'approved':
      return 'Đã nghiệm thu hoàn thành';
    case 'comment':
      return 'Bình luận / Trao đổi';
    case 'photo_added':
      return 'Thêm ảnh mới';
    case 'material_added':
      return 'Xuất vật tư mới';
    case 'order_updated':
      return 'Cập nhật thông tin việc';
    case 'store_staff_pending':
      return 'NV cửa hàng tạo yêu cầu chờ CHT xác nhận';
    case 'store_staff_urgent':
      return 'NV cửa hàng báo sự cố KHẨN CẤP';
    case 'machine_issue_reported':
      return 'Báo hỏng / mất máy móc dùng chung';
    case 'toolkit_report_created':
      return 'KTV gửi báo cáo đồ nghề cá nhân';
    case 'toolkit_report_handled':
      return 'Admin xử lý báo cáo đồ nghề cá nhân';
    case 'toolkit_check_opened':
      return 'Mở đợt kiểm kê đồ nghề cá nhân';
    case 'toolkit_check_submitted':
      return 'KTV nộp phiếu kiểm kê đồ nghề';
    case 'toolkit_check_rework':
      return 'Yêu cầu làm lại kiểm kê đồ nghề';
    case 'csvc_project_assigned':
      return 'Phân công dự án CSVC';
    case 'csvc_milestone_completed':
      return 'Hoàn thành mốc dự án CSVC';
    case 'scheduled_job_started':
      return 'Việc hẹn trước bắt đầu hôm nay';
    case 'ppm_scheduled':
      return 'Lịch bảo dưỡng / an toàn mới cho cửa hàng';
    case 'ppm_started':
      return 'Kỹ thuật bắt đầu bảo dưỡng / an toàn';
    case 'ppm_done':
      return 'Hoàn thành bảo dưỡng / an toàn';
    case 'ppm_upcoming':
      return 'Nhắc trước lịch bảo dưỡng / an toàn (3 ngày)';
    default:
      return event;
  }
}

// 3. Dispatch Push Notification for Work Order Events
app.post('/api/push', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const callerUid = decoded.uid;
  const callerEmail = (decoded.email || '').toLowerCase();
  const { event, workOrderId, extra } = req.body || {};

  if (!event || !workOrderId) {
    res.status(400).json({ error: 'Thiếu tham số bắt buộc: event và workOrderId.' });
    return;
  }

  const callerName = extra?.actorName || callerEmail.split('@')[0] || 'Thành viên';

  try {
    const isMachineIssueEvent = event === 'machine_issue_reported';
    const isToolKitReportCreated = event === 'toolkit_report_created';
    const isToolKitReportHandled = event === 'toolkit_report_handled';
    const isToolKitCheckOpened = event === 'toolkit_check_opened';
    const isToolKitCheckSubmitted = event === 'toolkit_check_submitted';
    const isToolKitCheckRework = event === 'toolkit_check_rework';
    const isCsvcProjectAssigned = event === 'csvc_project_assigned';
    const isCsvcMilestoneCompleted = event === 'csvc_milestone_completed';
    const isScheduledJobStarted = event === 'scheduled_job_started';
    const isPpmScheduled = event === 'ppm_scheduled';
    const isPpmStarted = event === 'ppm_started';
    const isPpmDone = event === 'ppm_done';
    const isPpmUpcoming = event === 'ppm_upcoming';
    const isPpmChtEvent = isPpmScheduled || isPpmStarted || isPpmDone || isPpmUpcoming;
    const isNonWorkOrderEvent =
      isMachineIssueEvent ||
      isToolKitReportCreated ||
      isToolKitReportHandled ||
      isToolKitCheckOpened ||
      isToolKitCheckSubmitted ||
      isToolKitCheckRework ||
      isCsvcProjectAssigned ||
      isCsvcMilestoneCompleted ||
      isPpmUpcoming;

    // 1. Fetch work order details via Firestore REST API (with robust fallback to extra)
    const fetchedWorkOrder = isNonWorkOrderEvent ? null : await fetchWorkOrder(workOrderId, idToken);
    const workOrder = fetchedWorkOrder || {
      id: workOrderId,
      code: extra?.workOrderCode || '',
      title: extra?.workOrderTitle || 'Công việc',
      locationName: extra?.locationName || 'Vị trí',
      priority: extra?.priority || 'trung_binh',
      status: extra?.status || (event === 'new_request' ? 'Mới' : ''),
      requesterId: callerUid,
      assigneeId: extra?.assigneeId,
      assigneeName: extra?.assigneeName,
      assigneeType: extra?.assigneeType,
      assigneeIds: extra?.assigneeIds,
      requestOrigin: extra?.requestOrigin,
      selfCreated: extra?.selfCreated,
    };

    // 2. Fetch pushSubscriptions using structured queries via caller's idToken (runQuery POST)
    const docsMap = new Map<string, any>();
    const queryErrors: string[] = [];

    // Query 1: Admin documents (role == 'admin') - Admin receives all events on all work orders
    const adminQuery = {
      from: [{ collectionId: 'pushSubscriptions' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'role' },
          op: 'EQUAL',
          value: { stringValue: 'admin' },
        },
      },
    };
    const adminRes = await runStructuredQuery(adminQuery, idToken);
    if (adminRes.error) queryErrors.push(`Admin: ${adminRes.error}`);
    for (const d of adminRes.docs) {
      if (d && d.id) docsMap.set(d.id, d);
    }

    // Query 2: Root Admin document (email == ROOT_ADMIN_EMAIL)
    const rootAdminQuery = {
      from: [{ collectionId: 'pushSubscriptions' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'email' },
          op: 'EQUAL',
          value: { stringValue: ROOT_ADMIN_EMAIL.toLowerCase() },
        },
      },
    };
    const rootAdminRes = await runStructuredQuery(rootAdminQuery, idToken);
    if (rootAdminRes.error) queryErrors.push(`Root Admin: ${rootAdminRes.error}`);
    for (const d of rootAdminRes.docs) {
      if (d && d.id) docsMap.set(d.id, d);
    }

    // Query 3: Technicians (role == 'technician') when event === 'new_request' or workOrder.assigneeType === 'team'
    if (event === 'new_request' || workOrder.assigneeType === 'team') {
      const techQuery = {
        from: [{ collectionId: 'pushSubscriptions' }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'role' },
            op: 'EQUAL',
            value: { stringValue: 'technician' },
          },
        },
      };
      const techRes = await runStructuredQuery(techQuery, idToken);
      if (techRes.error) queryErrors.push(`Technician: ${techRes.error}`);
      for (const d of techRes.docs) {
        if (d && d.id) docsMap.set(d.id, d);
      }
    }

    // Query 4: Related UIDs (requesterId, createdBy, assigneeId, assigneeIds, toolkit technicianId)
    const relatedUids = new Set<string>();
    if (workOrder.requesterId) relatedUids.add(workOrder.requesterId);
    if (workOrder.createdBy) relatedUids.add(workOrder.createdBy);
    if (workOrder.assigneeId) relatedUids.add(workOrder.assigneeId);
    if (extra?.technicianId) relatedUids.add(String(extra.technicianId));
    if (Array.isArray(extra?.recipientUids)) {
      for (const u of extra.recipientUids) {
        if (u) relatedUids.add(String(u));
      }
    }
    if (Array.isArray(workOrder.assigneeIds)) {
      for (const u of workOrder.assigneeIds) {
        if (u) relatedUids.add(u);
      }
    }
    // Caller is excluded from recipients
    relatedUids.delete(callerUid);

    if (relatedUids.size > 0) {
      const uidsArray = Array.from(relatedUids);
      if (uidsArray.length === 1) {
        const uidQuery = {
          from: [{ collectionId: 'pushSubscriptions' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'uid' },
              op: 'EQUAL',
              value: { stringValue: uidsArray[0] },
            },
          },
        };
        const uidRes = await runStructuredQuery(uidQuery, idToken);
        if (uidRes.error) queryErrors.push(`Related UID: ${uidRes.error}`);
        for (const d of uidRes.docs) {
          if (d && d.id) docsMap.set(d.id, d);
        }
      } else {
        const uidsQuery = {
          from: [{ collectionId: 'pushSubscriptions' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'uid' },
              op: 'IN',
              value: {
                arrayValue: {
                  values: uidsArray.slice(0, 10).map((u) => ({ stringValue: u })),
                },
              },
            },
          },
        };
        const uidsRes = await runStructuredQuery(uidsQuery, idToken);
        if (uidsRes.error) queryErrors.push(`Related UIDs: ${uidsRes.error}`);
        for (const d of uidsRes.docs) {
          if (d && d.id) docsMap.set(d.id, d);
        }
      }
    }

    // Query 5: Full collection query (allows complete evaluation of all registered devices)
    const allQuery = { from: [{ collectionId: 'pushSubscriptions' }] };
    const allRes = await runStructuredQuery(allQuery, idToken);
    if (allRes.error) {
      queryErrors.push(`All subscriptions query: ${allRes.error}`);
    } else {
      for (const d of allRes.docs) {
        if (d && d.id) docsMap.set(d.id, d);
      }
    }

    const allSubscriptions = Array.from(docsMap.values());

    // For store staff & PPM CHT events, also read users collection (authorized users can read users)
    // to resolve Cửa hàng trưởng (role === 'requester' with matching locationIds)
    const usersByUid = new Map<string, any>();
    const isStoreStaffEvent = event === 'store_staff_pending' || event === 'store_staff_urgent';
    const targetLocationId = String(workOrder.locationId || extra?.locationId || '').trim();
    if (isStoreStaffEvent || isPpmChtEvent) {
      const usersRes = await runStructuredQuery({ from: [{ collectionId: 'users' }] }, idToken);
      if (usersRes.error) {
        queryErrors.push(`Users query (CHT lookup): ${usersRes.error}`);
      } else {
        for (const u of usersRes.docs) {
          const uidKey = u?.uid || u?.id;
          if (uidKey) usersByUid.set(uidKey, u);
        }
      }
    }

    // 3. Evaluate target recipients strictly from pushSubscriptions
    const targetSubs: any[] = [];
    const skippedList: Array<{ email: string; role: string; platform?: string; reason: string }> = [];
    const targetList: Array<{ email: string; role: string; platform?: string; uid: string; id: string; reason: string }> = [];
    const deviceResults: PushDispatchLog['deviceResults'] = [];

    for (const subDoc of allSubscriptions) {
      if (!subDoc || !subDoc.subscription) continue;

      const subUid = subDoc.uid;
      const subEmail = (subDoc.email || subDoc.uid || '').toLowerCase();
      const subRole = subDoc.role || 'technician';
      const subPlatform = formatPlatform(subDoc.platform, subDoc.userAgent);

      // Rule: Loại người vừa thao tác (Caller is excluded)
      if (subUid === callerUid) {
        const reason = 'Người vừa trực tiếp thao tác (Caller)';
        skippedList.push({
          email: subEmail,
          role: subRole,
          platform: subPlatform,
          reason,
        });
        deviceResults.push({
          id: subDoc.id,
          uid: subUid,
          email: subEmail,
          role: subRole,
          platform: subPlatform,
          endpointHash: subDoc.id,
          status: 'skipped',
          resultMessage: 'Bỏ qua (Người vừa thao tác)',
          reason,
        });
        continue;
      }

      // Special routing for storeStaff events (giữ nguyên hoàn toàn các sự kiện cũ bên dưới)
      if (isStoreStaffEvent) {
        const matchedUserDoc = usersByUid.get(subUid);
        const effectiveRole = matchedUserDoc?.role || subRole;
        const isDisabledUser = matchedUserDoc?.disabled === true;
        const userLocs: string[] = Array.isArray(matchedUserDoc?.locationIds) ? matchedUserDoc.locationIds : [];
        const subLocs: string[] = Array.isArray(subDoc.locationIds) ? subDoc.locationIds : [];
        const mergedLocIds = new Set<string>([...userLocs, ...subLocs]);

        const isAdminSub =
          effectiveRole === 'admin' || subEmail === ROOT_ADMIN_EMAIL.toLowerCase();
        const isTechSub = effectiveRole === 'technician' && !isAdminSub;
        const isStoreManagerForLocation =
          !isDisabledUser &&
          effectiveRole === 'requester' &&
          Boolean(targetLocationId) &&
          mergedLocIds.has(targetLocationId);

        let shouldSendStoreEvent = false;
        let storeEventReason = '';

        if (event === 'store_staff_pending') {
          if (isStoreManagerForLocation) {
            shouldSendStoreEvent = true;
            storeEventReason = 'Cửa hàng trưởng của cơ sở (Yêu cầu mới chờ xác nhận)';
          } else {
            const skipReason = 'Yêu cầu chờ CHT xác nhận chỉ gửi cho Cửa hàng trưởng của cơ sở';
            skippedList.push({ email: subEmail, role: effectiveRole, platform: subPlatform, reason: skipReason });
            deviceResults.push({
              id: subDoc.id,
              uid: subUid,
              email: subEmail,
              role: effectiveRole,
              platform: subPlatform,
              endpointHash: subDoc.id,
              status: 'skipped',
              resultMessage: `Bỏ qua (${skipReason})`,
              reason: skipReason,
            });
          }
        } else if (event === 'store_staff_urgent') {
          if (isAdminSub && !isDisabledUser) {
            shouldSendStoreEvent = true;
            storeEventReason = 'Admin hệ thống (Sự cố khẩn cấp từ cửa hàng)';
          } else if (isTechSub && !isDisabledUser) {
            shouldSendStoreEvent = true;
            storeEventReason = 'Kỹ thuật viên (Sự cố khẩn cấp từ cửa hàng)';
          } else if (isStoreManagerForLocation) {
            shouldSendStoreEvent = true;
            storeEventReason = 'Cửa hàng trưởng của cơ sở (Sự cố khẩn cấp)';
          } else {
            const skipReason = 'Không thuộc kỹ thuật hoặc Cửa hàng trưởng cơ sở này';
            skippedList.push({ email: subEmail, role: effectiveRole, platform: subPlatform, reason: skipReason });
            deviceResults.push({
              id: subDoc.id,
              uid: subUid,
              email: subEmail,
              role: effectiveRole,
              platform: subPlatform,
              endpointHash: subDoc.id,
              status: 'skipped',
              resultMessage: `Bỏ qua (${skipReason})`,
              reason: skipReason,
            });
          }
        }

        if (shouldSendStoreEvent) {
          targetSubs.push(subDoc);
          targetList.push({
            email: subEmail,
            role: effectiveRole,
            platform: subPlatform,
            uid: subUid,
            id: subDoc.id,
            reason: storeEventReason,
          });
        }
        continue;
      }

      // Special routing for periodic maintenance/safety notifications to Cửa hàng trưởng (requester của cơ sở)
      if (isPpmChtEvent) {
        const matchedUserDoc = usersByUid.get(subUid);
        const effectiveRole = matchedUserDoc?.role || subRole;
        const isDisabledUser = matchedUserDoc?.disabled === true;
        const userLocs: string[] = Array.isArray(matchedUserDoc?.locationIds) ? matchedUserDoc.locationIds : [];
        const subLocs: string[] = Array.isArray(subDoc.locationIds) ? subDoc.locationIds : [];
        const mergedLocIds = new Set<string>([...userLocs, ...subLocs]);

        const isStoreManagerForLocation =
          !isDisabledUser &&
          effectiveRole === 'requester' &&
          Boolean(targetLocationId) &&
          mergedLocIds.has(targetLocationId);

        if (isStoreManagerForLocation) {
          targetSubs.push(subDoc);
          targetList.push({
            email: subEmail,
            role: effectiveRole,
            platform: subPlatform,
            uid: subUid,
            id: subDoc.id,
            reason: 'Cửa hàng trưởng của cơ sở (Thông báo Bảo dưỡng & An toàn)',
          });
        } else {
          const skipReason = 'Thông báo Bảo dưỡng & An toàn chỉ gửi cho Cửa hàng trưởng của cơ sở';
          skippedList.push({ email: subEmail, role: effectiveRole, platform: subPlatform, reason: skipReason });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: effectiveRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: `Bỏ qua (${skipReason})`,
            reason: skipReason,
          });
        }
        continue;
      }

      // Determine Admin vs Technician
      const isAdmin =
        subRole === 'admin' ||
        subEmail === ROOT_ADMIN_EMAIL.toLowerCase();
      const isTechnician = subRole === 'technician' && !isAdmin;

      let shouldSend = false;
      let reason = '';

      const isTechSelfCreated =
        workOrder.requestOrigin === 'KTV tự tạo' || workOrder.selfCreated === true;

      if (isScheduledJobStarted) {
        const assigneeIdList: string[] = Array.isArray(workOrder.assigneeIds)
          ? workOrder.assigneeIds.map((u: any) => String(u))
          : [];
        const isAssignedDirect =
          Boolean(workOrder.assigneeId && subUid === String(workOrder.assigneeId)) ||
          assigneeIdList.includes(subUid);
        const isTeamTech = workOrder.assigneeType === 'team' && isTechnician;

        if (isAssignedDirect || isTeamTech) {
          shouldSend = true;
          reason = isTeamTech
            ? 'Kỹ thuật viên trong phòng kỹ thuật (Việc hẹn trước bắt đầu hôm nay)'
            : 'Người phụ trách công việc (Việc hẹn trước bắt đầu hôm nay)';
        } else {
          const skipReason = 'Thông báo việc bắt đầu hôm nay chỉ gửi cho người phụ trách';
          skippedList.push({
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            reason: skipReason,
          });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: `Bỏ qua (${skipReason})`,
            reason: skipReason,
          });
        }
      } else if (isToolKitCheckOpened || isCsvcProjectAssigned) {
        const recipientSet = new Set<string>(
          Array.isArray(extra?.recipientUids) ? extra.recipientUids.map((u: any) => String(u)) : []
        );
        if (recipientSet.has(subUid)) {
          shouldSend = true;
          reason = isCsvcProjectAssigned
            ? 'Kỹ thuật viên được phân công dự án CSVC'
            : 'Kỹ thuật viên được giao phiếu kiểm kê mới';
        } else {
          const skipReason = isCsvcProjectAssigned
            ? 'Thông báo phân công dự án CSVC chỉ gửi cho kỹ thuật viên được giao'
            : 'Thông báo mở đợt kiểm kê chỉ gửi cho kỹ thuật viên có phiếu mới';
          skippedList.push({
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            reason: skipReason,
          });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: `Bỏ qua (${skipReason})`,
            reason: skipReason,
          });
        }
      } else if (isToolKitCheckRework) {
        const targetTechId = String(extra?.technicianId || '').trim();
        if (targetTechId && subUid === targetTechId) {
          shouldSend = true;
          reason = 'Kỹ thuật viên nhận yêu cầu làm lại kiểm kê đồ nghề';
        } else {
          const skipReason = 'Yêu cầu làm lại kiểm kê chỉ gửi cho kỹ thuật viên của phiếu';
          skippedList.push({
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            reason: skipReason,
          });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: `Bỏ qua (${skipReason})`,
            reason: skipReason,
          });
        }
      } else if (isToolKitReportHandled) {
        const targetTechId = String(extra?.technicianId || '').trim();
        if (targetTechId && subUid === targetTechId) {
          shouldSend = true;
          reason = 'Kỹ thuật viên nhận kết quả xử lý báo cáo đồ nghề';
        } else {
          const skipReason = 'Kết quả xử lý báo cáo đồ nghề chỉ gửi cho kỹ thuật viên gửi báo cáo';
          skippedList.push({
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            reason: skipReason,
          });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: `Bỏ qua (${skipReason})`,
            reason: skipReason,
          });
        }
      } else if (isAdmin) {
        // Admin nhận mọi sự kiện của mọi việc (bao gồm pending_approval, rework_requested, approved, machine_issue_reported, toolkit_report_created, toolkit_check_submitted, csvc_milestone_completed)
        shouldSend = true;
        reason = isMachineIssueEvent
          ? 'Admin hệ thống (Cảnh báo máy móc hỏng/mất)'
          : isToolKitReportCreated
          ? 'Admin hệ thống (Báo cáo đồ nghề cá nhân mới)'
          : isToolKitCheckSubmitted
          ? 'Admin hệ thống (Phiếu kiểm kê đồ nghề chờ xác nhận)'
          : isCsvcMilestoneCompleted
          ? 'Admin hệ thống (KTV hoàn thành mốc dự án CSVC)'
          : 'Admin hệ thống (Nhận tất cả sự kiện)';
      } else if (
        isMachineIssueEvent ||
        isToolKitReportCreated ||
        isToolKitCheckSubmitted ||
        isCsvcMilestoneCompleted
      ) {
        const skipReason = isCsvcMilestoneCompleted
          ? 'Thông báo hoàn thành mốc dự án CSVC chỉ gửi cho Admin'
          : isToolKitCheckSubmitted
          ? 'Phiếu kiểm kê nộp chờ xác nhận chỉ gửi cho Admin'
          : isToolKitReportCreated
          ? 'Báo cáo đồ nghề cá nhân chỉ gửi cho Admin'
          : 'Cảnh báo máy móc hỏng/mất chỉ gửi cho Admin';
        skippedList.push({
          email: subEmail,
          role: subRole,
          platform: subPlatform,
          reason: skipReason,
        });
        deviceResults.push({
          id: subDoc.id,
          uid: subUid,
          email: subEmail,
          role: subRole,
          platform: subPlatform,
          endpointHash: subDoc.id,
          status: 'skipped',
          resultMessage: `Bỏ qua (${skipReason})`,
          reason: skipReason,
        });
      } else if (isTechnician) {
        if (event === 'pending_approval') {
          // Chờ duyệt chỉ gửi cho người duyệt (admin hoặc người tạo) + admin
          const skipReason = 'Kỹ thuật viên không thuộc đối tượng duyệt công việc';
          skippedList.push({
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            reason: skipReason,
          });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: 'Bỏ qua (KTV không duyệt việc)',
            reason: skipReason,
          });
        } else if (event === 'new_request') {
          shouldSend = true;
          reason = 'Kỹ thuật viên (Yêu cầu mới phát sinh)';
        } else {
          const isAssigned =
            workOrder.assigneeType === 'team' ||
            workOrder.assigneeId === subUid ||
            (Array.isArray(workOrder.assigneeIds) && workOrder.assigneeIds.includes(subUid));

          if (isAssigned) {
            shouldSend = true;
            reason = `Kỹ thuật viên phụ trách việc (${workOrder.assigneeType === 'team' ? 'Cả đội' : 'Được giao việc'})`;
          } else {
            const skipReason = 'Kỹ thuật viên không được phân công việc này';
            skippedList.push({
              email: subEmail,
              role: subRole,
              platform: subPlatform,
              reason: skipReason,
            });
            deviceResults.push({
              id: subDoc.id,
              uid: subUid,
              email: subEmail,
              role: subRole,
              platform: subPlatform,
              endpointHash: subDoc.id,
              status: 'skipped',
              resultMessage: 'Bỏ qua (KTV không được giao việc)',
              reason: skipReason,
            });
          }
        }
      } else {
        // Requester hoặc vai trò khác
        const isOwner =
          (workOrder.requesterId && workOrder.requesterId === subUid) ||
          (workOrder.createdBy && workOrder.createdBy === subUid);

        if (event === 'pending_approval') {
          if (isOwner && !isTechSelfCreated) {
            shouldSend = true;
            reason = 'Người tạo việc (Cần duyệt nghiệm thu)';
          } else {
            const skipReason = isTechSelfCreated
              ? 'Việc KTV tự tạo do Admin duyệt'
              : 'Không phải người tạo việc này';
            skippedList.push({
              email: subEmail,
              role: subRole,
              platform: subPlatform,
              reason: skipReason,
            });
            deviceResults.push({
              id: subDoc.id,
              uid: subUid,
              email: subEmail,
              role: subRole,
              platform: subPlatform,
              endpointHash: subDoc.id,
              status: 'skipped',
              resultMessage: `Bỏ qua (${skipReason})`,
              reason: skipReason,
            });
          }
        } else if (event === 'rework_requested') {
          const skipReason = 'Yêu cầu làm lại chỉ gửi cho KTV phụ trách và Admin';
          skippedList.push({
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            reason: skipReason,
          });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: `Bỏ qua (${skipReason})`,
            reason: skipReason,
          });
        } else if (isOwner && event !== 'new_request') {
          shouldSend = true;
          reason = 'Người tạo / Người yêu cầu công việc';
        } else {
          const skipReason = event === 'new_request'
            ? 'Người yêu cầu không nhận việc mới của cơ sở khác'
            : 'Không liên quan đến công việc này';
          skippedList.push({
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            reason: skipReason,
          });
          deviceResults.push({
            id: subDoc.id,
            uid: subUid,
            email: subEmail,
            role: subRole,
            platform: subPlatform,
            endpointHash: subDoc.id,
            status: 'skipped',
            resultMessage: `Bỏ qua (${skipReason})`,
            reason: skipReason,
          });
        }
      }

      if (shouldSend) {
        targetSubs.push(subDoc);
        targetList.push({
          email: subEmail,
          role: subRole,
          platform: subPlatform,
          uid: subUid,
          id: subDoc.id,
          reason,
        });
      }
    }

    // Prepare push payload
    const code = workOrder.code || extra?.workOrderCode || '';
    const woTitle = workOrder.title || extra?.workOrderTitle || 'Công việc';
    const location = workOrder.locationName || workOrder.requestingStoreName || extra?.locationName || 'Vị trí';

    const priorityRaw = String(workOrder.priority || extra?.priority || '').toLowerCase();
    const isUrgent =
      priorityRaw === 'cao' ||
      priorityRaw === 'khan_cap' ||
      priorityRaw.includes('cao') ||
      priorityRaw.includes('khan');

    const prefix = isUrgent ? '🚨 KHẨN - ' : '';

    let title = 'Hệ thống Quản lý KT & CSVC';
    let body = `${callerName} cập nhật việc ${code ? `${code}: ` : ''}${woTitle} tại ${location}`;

    switch (event) {
      case 'new_request':
        title = `${prefix}🔔 Việc mới: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} tạo việc mới: ${woTitle} tại ${location}`;
        break;

      case 'assigned':
        title = `${prefix}📋 Phân công: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} ${extra?.changes || `giao việc ${code} cho ${workOrder.assigneeName || 'kỹ thuật viên'}`} tại ${location}`;
        break;

      case 'scheduled_job_started':
        title = `Việc bắt đầu hôm nay: ${woTitle}`;
        body = `${code ? `[${code}] ` : ''}Tại ${location}${workOrder.dueDate ? ` · Hạn ${String(workOrder.dueDate).slice(0, 10)}` : ''}`;
        break;

      case 'status_changed': {
        const displayNextStatus = getPushStatusLabel(extra?.newStatus || workOrder.status);
        title = `${prefix}🔄 Đổi trạng thái: ${code ? `${code} - ` : ''}${displayNextStatus}`;
        body = `${callerName} chuyển ${code} sang "${displayNextStatus}" tại ${location}${extra?.changes ? ` (${extra.changes})` : ''}`;
        break;
      }

      case 'pending_approval':
        title = `${prefix}⏳ Chờ nghiệm thu: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} báo hoàn thành ${code}, gửi chờ nghiệm thu tại ${location}`;
        break;

      case 'rework_requested': {
        const reworkReason = extra?.reason || extra?.comment || extra?.changes || 'Cần kiểm tra xử lý lại';
        title = `${prefix}↩️ Yêu cầu làm lại: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} yêu cầu làm lại ${code}: "${String(reworkReason).slice(0, 100)}" (${location})`;
        break;
      }

      case 'approved':
        title = `${prefix}✅ Đã nghiệm thu hoàn thành: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} đã nghiệm thu hoàn thành ${code} tại ${location}`;
        break;

      case 'comment':
        title = `${prefix}💬 Bình luận: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} bình luận tại ${code}: "${(extra?.comment || 'Có phản hồi mới').slice(0, 80)}" (${location})`;
        break;

      case 'photo_added':
        title = `${prefix}📷 Thêm ảnh: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} ${extra?.changes || 'đã thêm ảnh mới'} cho ${code} tại ${location}`;
        break;

      case 'material_added':
        title = `${prefix}📦 Thêm vật tư: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} ${extra?.changes || 'đã xuất vật tư mới'} cho ${code} tại ${location}`;
        break;

      case 'order_updated':
        title = `${prefix}✏️ Sửa việc: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${callerName} ${extra?.changes || 'sửa thông tin'} việc ${code} tại ${location}`;
        break;

      case 'store_staff_pending': {
        const reporterName = String(workOrder.reportedByName || extra?.reportedByName || callerName).trim();
        title = `⏳ Yêu cầu mới chờ xác nhận`;
        body = `Yêu cầu mới chờ xác nhận từ ${reporterName} - ${location}`;
        break;
      }

      case 'store_staff_urgent': {
        const reporterName = String(workOrder.reportedByName || extra?.reportedByName || callerName).trim();
        title = `🚨 KHẨN - 🔔 Việc mới: ${code ? `${code} - ` : ''}${woTitle}`;
        body = `${reporterName} báo sự cố KHẨN CẤP: ${woTitle} tại ${location}`;
        break;
      }

      case 'machine_issue_reported': {
        const conditionAfter = String(extra?.conditionAfter || 'Hỏng').trim();
        const machineName = String(extra?.machineName || 'Máy móc dùng chung').trim();
        const assetCode = String(extra?.assetCode || '').trim();
        const noteAfter = String(extra?.noteAfter || '').trim();
        const isLost = conditionAfter === 'Mất';
        title = `${isLost ? '🚨 Báo MẤT máy' : '⚠️ Báo HỎNG máy'}: ${machineName}${assetCode ? ` (${assetCode})` : ''}`;
        body = `${callerName} trả máy với tình trạng "${conditionAfter}"${noteAfter ? `: ${noteAfter.slice(0, 100)}` : ''}`;
        break;
      }

      case 'toolkit_report_created': {
        const reportKind = String(extra?.kind || 'hỏng').trim();
        const itemName = String(extra?.itemName || 'Đồ nghề').trim();
        const note = String(extra?.note || '').trim();
        const iconPrefix =
          reportKind === 'mất'
            ? '🚨 Báo mất đồ nghề'
            : reportKind === 'đã mua bổ sung'
            ? '🛒 Đã mua bổ sung đồ nghề'
            : '⚠️ Báo hỏng đồ nghề';
        title = `${iconPrefix}: ${itemName}`;
        body = `${callerName} gửi báo cáo "${itemName}"${note ? `: ${note.slice(0, 100)}` : ''}`;
        break;
      }

      case 'toolkit_report_handled': {
        const reportKind = String(extra?.kind || 'hỏng').trim();
        const decision = String(extra?.decision || 'Đã xử lý').trim();
        const itemName = String(extra?.itemName || 'Đồ nghề').trim();
        const adminNote = String(extra?.adminNote || '').trim();
        const kindLabel =
          reportKind === 'mất'
            ? 'báo mất'
            : reportKind === 'đã mua bổ sung'
            ? 'đã mua bổ sung'
            : 'báo hỏng';
        title =
          decision === 'Từ chối'
            ? `❌ Từ chối báo cáo đồ nghề: ${itemName}`
            : `✅ Đã xử lý báo cáo đồ nghề: ${itemName}`;
        body = `${callerName} ${decision === 'Từ chối' ? 'từ chối' : 'đã xử lý'} ${kindLabel} "${itemName}"${adminNote ? `: ${adminNote.slice(0, 100)}` : ''}`;
        break;
      }

      case 'toolkit_check_opened': {
        const periodLabel = String(extra?.periodLabel || 'Kỳ kiểm kê').trim();
        const windowEnd = String(extra?.windowEnd || '').trim();
        title = `📋 Mở đợt kiểm kê đồ nghề: ${periodLabel}`;
        body = `${callerName} mở đợt kiểm kê "${periodLabel}"${windowEnd ? ` (hạn ${windowEnd})` : ''}. Vui lòng kiểm kê bộ đồ nghề của bạn.`;
        break;
      }

      case 'toolkit_check_submitted': {
        const periodLabel = String(extra?.periodLabel || 'Kỳ kiểm kê').trim();
        const techName = String(extra?.technicianName || callerName).trim();
        title = `📝 Nộp kiểm kê đồ nghề: ${techName}`;
        body = `${techName} vừa nộp phiếu kiểm kê "${periodLabel}", đang chờ Admin xác nhận.`;
        break;
      }

      case 'toolkit_check_rework': {
        const periodLabel = String(extra?.periodLabel || 'Kỳ kiểm kê').trim();
        const adminNote = String(extra?.adminNote || '').trim();
        title = `↩️ Yêu cầu làm lại kiểm kê: ${periodLabel}`;
        body = `${callerName} yêu cầu làm lại kiểm kê "${periodLabel}"${adminNote ? `: ${adminNote.slice(0, 100)}` : ''}`;
        break;
      }

      case 'csvc_project_assigned': {
        const projectTitle = String(extra?.projectTitle || 'Dự án CSVC').trim();
        const locName = String(extra?.locationName || '').trim();
        const plannedEnd = String(extra?.plannedEnd || '').trim();
        title = `🏗️ Dự án CSVC mới: ${projectTitle}`;
        body = `${callerName} phân công bạn tham gia dự án "${projectTitle}"${locName ? ` tại ${locName}` : ''}${plannedEnd ? ` (hạn ${plannedEnd})` : ''}`;
        break;
      }

      case 'csvc_milestone_completed': {
        const projectTitle = String(extra?.projectTitle || 'Dự án CSVC').trim();
        const milestoneTitle = String(extra?.milestoneTitle || 'Mốc công việc').trim();
        const locName = String(extra?.locationName || '').trim();
        title = `✅ Hoàn thành mốc dự án CSVC`;
        body = `${callerName} đã hoàn thành mốc "${milestoneTitle}" của dự án "${projectTitle}"${locName ? ` (${locName})` : ''}`;
        break;
      }

      case 'ppm_scheduled': {
        const ppmType = String(extra?.planType || workOrder?.planType || '').trim() === 'safety' ? 'an toàn' : 'bảo dưỡng';
        const ppmLoc = String(extra?.locationName || workOrder?.locationName || 'cơ sở').trim() || 'cơ sở';
        const rawDue = String(extra?.dueDate || workOrder?.dueDate || '').trim();
        const mDue = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawDue);
        const dueDisplay = mDue ? `${mDue[3]}/${mDue[2]}/${mDue[1]}` : rawDue;
        title = ppmType === 'an toàn' ? '📅 Lịch an toàn mới' : '📅 Lịch bảo dưỡng mới';
        body = `Có lịch ${ppmType} mới tại ${ppmLoc}${dueDisplay ? `, hạn ${dueDisplay}` : ''}`;
        break;
      }

      case 'ppm_started': {
        const ppmType = String(extra?.planType || workOrder?.planType || '').trim() === 'safety' ? 'an toàn' : 'bảo dưỡng';
        const ppmLoc = String(extra?.locationName || workOrder?.locationName || 'cơ sở').trim() || 'cơ sở';
        title = ppmType === 'an toàn' ? '🛡️ Bắt đầu kiểm tra an toàn' : '🔧 Bắt đầu bảo dưỡng';
        body = `Kỹ thuật ${callerName} bắt đầu ${ppmType} tại ${ppmLoc}, vui lòng phối hợp`;
        break;
      }

      case 'ppm_done': {
        const ppmType = String(extra?.planType || workOrder?.planType || '').trim() === 'safety' ? 'an toàn' : 'bảo dưỡng';
        const ppmLoc = String(extra?.locationName || workOrder?.locationName || 'cơ sở').trim() || 'cơ sở';
        const summaryFromOrder = workOrder?.checklistSummary;
        const hasSummary =
          typeof extra?.hasChecklistSummary === 'boolean'
            ? extra.hasChecklistSummary
            : Boolean(summaryFromOrder);
        const failCount =
          typeof extra?.failCount === 'number'
            ? extra.failCount
            : typeof summaryFromOrder?.failCount === 'number'
            ? summaryFromOrder.failCount
            : 0;
        const resultLabel = hasSummary
          ? failCount === 0
            ? 'Đạt'
            : `Có ${failCount} mục chưa đạt`
          : 'Hoàn thành';
        title = ppmType === 'an toàn' ? '✅ Hoàn thành kiểm tra an toàn' : '✅ Hoàn thành bảo dưỡng';
        body = `Đã xong ${ppmType} tại ${ppmLoc}: ${resultLabel}`;
        break;
      }

      case 'ppm_upcoming': {
        const ppmType = String(extra?.planType || '').trim() === 'safety' ? 'an toàn' : 'bảo dưỡng';
        const ppmLoc = String(extra?.locationName || 'cơ sở').trim() || 'cơ sở';
        const rawNextDue = String(extra?.nextDue || '').trim();
        const mDue = /^(\d{4})-(\d{2})-(\d{2})/.exec(rawNextDue);
        const dueDisplay = mDue ? `${mDue[3]}/${mDue[2]}/${mDue[1]}` : rawNextDue;
        const planTitle = String(extra?.planTitle || '').trim();
        title = ppmType === 'an toàn' ? '⏰ Sắp đến lịch an toàn' : '⏰ Sắp đến lịch bảo dưỡng';
        body = `Sắp đến lịch ${ppmType}${planTitle ? ` (${planTitle})` : ''} tại ${ppmLoc}${dueDisplay ? `, ngày ${dueDisplay}` : ''}`;
        break;
      }

      default:
        res.status(400).json({ error: `Sự kiện không hỗ trợ: ${event}` });
        return;
    }

    const payload = JSON.stringify({
      title,
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      url:
        isPpmChtEvent
          ? '/?tab=storeMaintenance'
          : isCsvcProjectAssigned || isCsvcMilestoneCompleted
          ? '/?tab=csvcProjects'
          : event === 'machine_issue_reported'
          ? '/?tab=toolkits&sub=shared'
          : isToolKitCheckSubmitted
          ? '/?tab=toolkits&sub=checks'
          : isToolKitReportCreated || isToolKitReportHandled || isToolKitCheckOpened || isToolKitCheckRework
          ? '/?tab=toolkits&sub=personal'
          : code
          ? `/?cv=${encodeURIComponent(code)}`
          : `/?orderId=${encodeURIComponent(workOrderId)}`,
      workOrderId,
      code,
      tag:
        isPpmChtEvent
          ? `ppm-${event}-${workOrderId}`
          : isCsvcProjectAssigned || isCsvcMilestoneCompleted
          ? `csvc-${workOrderId}`
          : event === 'machine_issue_reported'
          ? `machine-${workOrderId}`
          : isToolKitCheckOpened || isToolKitCheckSubmitted || isToolKitCheckRework
          ? `toolkit-check-${workOrderId}`
          : isToolKitReportCreated || isToolKitReportHandled
          ? `toolkit-report-${workOrderId}`
          : `wo-${workOrderId}`,
    });

    // 4. Send to matched devices & track results
    let sentCount = 0;
    let failedCount = 0;

    const callerIsAdmin =
      callerEmail === ROOT_ADMIN_EMAIL.toLowerCase() ||
      allSubscriptions.some((s: any) => s.uid === callerUid && s.role === 'admin');

    if (targetSubs.length > 0) {
      await Promise.all(
        targetSubs.map(async (subDoc: any) => {
          const subEmail = subDoc.email || subDoc.uid;
          const subRole = subDoc.role || 'technician';
          const subPlatform = formatPlatform(subDoc.platform, subDoc.userAgent);
          const endpointHash = subDoc.id || 'N/A';
          const targetInfo = targetList.find((t) => t.id === subDoc.id);

          try {
            const parsedSub =
              typeof subDoc.subscription === 'string'
                ? JSON.parse(subDoc.subscription)
                : subDoc.subscription;

            await webpush.sendNotification(parsedSub, payload);
            sentCount++;
            deviceResults.push({
              id: subDoc.id,
              uid: subDoc.uid,
              email: subEmail,
              role: subRole,
              platform: subPlatform,
              endpointHash,
              status: 'sent',
              resultMessage: 'Thành công',
              reason: targetInfo?.reason || 'Người nhận phù hợp',
            });
          } catch (err: any) {
            failedCount++;
            const isDead = err?.statusCode === 404 || err?.statusCode === 410;
            const errMsg = err?.statusCode ? `HTTP ${err.statusCode}: ${err.message}` : (err?.message || 'Lỗi gửi webpush');
            let resultMessage = `Lỗi: ${errMsg}`;
            let isCleaned = false;

            if (isDead) {
              const canDeleteDirectly = subDoc.uid === callerUid || callerIsAdmin;
              const delRes = canDeleteDirectly
                ? await deleteDeadSubscription(subDoc.id, idToken)
                : { success: false, statusCode: 403 };
              if (delRes.success) {
                isCleaned = true;
                resultMessage = 'đã dọn đăng ký hết hạn';
                removePendingExpiredSubscriptions([subDoc.id]);
              } else {
                // If caller could not delete (Rules restricted caller from deleting other's doc)
                // Mark for admin to clean via "Dọn đăng ký hết hạn"
                markSubscriptionAsExpired({
                  id: subDoc.id,
                  uid: subDoc.uid,
                  email: subEmail,
                  role: subRole,
                  platform: subPlatform,
                  endpoint: subDoc.endpoint,
                  statusCode: err.statusCode,
                  detectedAt: new Date().toISOString(),
                  detectedByEvent: event,
                });
                resultMessage = `Đăng ký hết hạn (HTTP ${err.statusCode}) - Cần dọn (chờ Admin)`;
              }
            }

            deviceResults.push({
              id: subDoc.id,
              uid: subDoc.uid,
              email: subEmail,
              role: subRole,
              platform: subPlatform,
              endpointHash,
              status: 'failed',
              resultMessage,
              error: errMsg,
              reason: targetInfo?.reason || 'Người nhận phù hợp',
              isExpired: isDead,
              isCleaned,
            });
          }
        })
      );
    }

    // 5. Construct & record dispatch log
    let finalError: string | undefined = undefined;
    if (allSubscriptions.length === 0) {
      if (queryErrors.length > 0) {
        finalError = `Lỗi đọc subscription: ${queryErrors.join(' | ')}`;
      } else {
        finalError = 'Không tìm thấy đăng ký nào trong cơ sở dữ liệu (chưa thiết bị nào bật thông báo)';
      }
    } else if (targetSubs.length === 0) {
      finalError = 'Không tìm thấy thiết bị người nhận phù hợp (hoặc chưa bật thông báo)';
    }

    const dispatchLog: PushDispatchLog = {
      id: `push_log_${Date.now()}`,
      timestamp: new Date().toISOString(),
      timeFormatted: new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }),
      event,
      eventLabel: getEventLabel(event),
      workOrderId,
      workOrderCode: code,
      workOrderTitle: woTitle,
      locationName: location,
      callerUid,
      callerEmail,
      callerName,
      totalSubscriptionsEvaluated: allSubscriptions.length,
      matchedRecipientsCount: targetSubs.length,
      sentCount,
      failedCount,
      deviceResults,
      skippedList,
      targetList,
      error: finalError,
      queryError: queryErrors.length > 0 ? queryErrors.join(' | ') : undefined,
      pendingExpiredCount: pendingExpiredSubscriptions.length,
      pendingExpiredList: [...pendingExpiredSubscriptions],
    };

    latestPushDispatch = dispatchLog;
    pushDispatchHistory = [dispatchLog, ...pushDispatchHistory.slice(0, 19)];

    // 6. Detailed server console logging (Requirement 3)
    console.log(`\n=================== [PUSH DISPATCH LOG] ===================`);
    console.log(`[Push] Thời gian: ${dispatchLog.timeFormatted}`);
    console.log(`[Push] Sự kiện: "${event}" (${dispatchLog.eventLabel}) | WorkOrder: ${workOrderId} [${code || 'N/A'}]`);
    console.log(`[Push] Người gọi (Caller): ${callerName} <${callerEmail}> (UID: ${callerUid})`);
    console.log(`[Push] Tổng số subscriptions trong DB: ${allSubscriptions.length}`);
    console.log(`[Push] Số người nhận tìm được: ${targetSubs.length}`);
    if (targetList.length > 0) {
      console.log(`[Push] Danh sách nhận:`);
      targetList.forEach((t, i) => {
        console.log(`   ${i + 1}. ${t.email} (${t.role}) -> ${t.reason}`);
      });
    }
    if (skippedList.length > 0) {
      console.log(`[Push] Danh sách bỏ qua (${skippedList.length}):`);
      skippedList.forEach((s, i) => {
        console.log(`   ${i + 1}. ${s.email} (${s.role}) -> ${s.reason}`);
      });
    }
    console.log(`[Push] Kết quả gửi: Thành công ${sentCount} / Thất bại ${failedCount}`);
    console.log(`===========================================================\n`);

    res.json({
      success: true,
      sentCount,
      failedCount,
      recipientCount: targetSubs.length,
      log: dispatchLog,
    });
  } catch (err: any) {
    console.error('[Push Dispatch] Internal error:', err);
    res.status(500).json({ error: err.message || 'Lỗi xử lý gửi thông báo đẩy' });
  }
});

// 4. Get Latest Push Dispatch Log (For Admin in Notification Settings Modal)
app.get('/api/push/last-dispatch', (_req: Request, res: Response) => {
  res.json({
    latest: latestPushDispatch ? {
      ...latestPushDispatch,
      pendingExpiredCount: pendingExpiredSubscriptions.length,
      pendingExpiredList: pendingExpiredSubscriptions,
    } : null,
    recent: pushDispatchHistory.slice(0, 10),
    pendingExpiredCount: pendingExpiredSubscriptions.length,
    pendingExpiredSubscriptions,
  });
});

// 5. Clean Expired Subscriptions (Admin only, runs with admin privileges)
app.post('/api/push/clean-expired', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const callerEmail = (decoded.email || '').toLowerCase();

  // Admin verification: root admin or allowlisted admin
  const isRootAdm = callerEmail === ROOT_ADMIN_EMAIL.toLowerCase();
  let isAdminCaller = isRootAdm;

  if (!isAdminCaller) {
    try {
      const uRes = await fetch(`${FIRESTORE_BASE}/users/${encodeURIComponent(decoded.uid)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (uRes.ok) {
        const uDoc = parseFirestoreDoc(await uRes.json());
        if (uDoc && uDoc.role === 'admin') isAdminCaller = true;
      }
    } catch {
      // Fallback
    }
  }

  if (!isAdminCaller) {
    res.status(403).json({ error: 'Chỉ Quản trị viên (Admin) mới có quyền dọn dẹp các đăng ký hết hạn của hệ thống.' });
    return;
  }

  const { subIds } = req.body || {};
  let targetIds: string[] = [];

  if (Array.isArray(subIds) && subIds.length > 0) {
    targetIds = subIds;
  } else {
    targetIds = pendingExpiredSubscriptions.map((p) => p.id);
  }

  if (targetIds.length === 0) {
    res.json({
      success: true,
      cleanedCount: 0,
      cleanedList: [],
      message: 'Không có đăng ký hết hạn nào cần dọn dẹp.',
    });
    return;
  }

  const cleanedList: string[] = [];
  const failedList: Array<{ id: string; error?: string }> = [];

  for (const subId of targetIds) {
    const delRes = await deleteDeadSubscription(subId, idToken);
    if (delRes.success) {
      cleanedList.push(subId);
    } else {
      failedList.push({ id: subId, error: delRes.error });
    }
  }

  removePendingExpiredSubscriptions(cleanedList);

  // Update latestPushDispatch deviceResults in memory if any matched
  if (latestPushDispatch && latestPushDispatch.deviceResults) {
    latestPushDispatch.deviceResults = latestPushDispatch.deviceResults.map((dev) => {
      if (dev.id && cleanedList.includes(dev.id)) {
        return {
          ...dev,
          isCleaned: true,
          resultMessage: 'đã dọn đăng ký hết hạn (Admin đã dọn)',
        };
      }
      return dev;
    });
    latestPushDispatch.pendingExpiredCount = pendingExpiredSubscriptions.length;
    latestPushDispatch.pendingExpiredList = pendingExpiredSubscriptions;
  }

  console.log(`[Push Clean] Admin ${callerEmail} dọn dẹp: Thành công ${cleanedList.length}, Thất bại ${failedList.length}`);

  res.json({
    success: true,
    cleanedCount: cleanedList.length,
    cleanedList,
    failedCount: failedList.length,
    failedList,
    remainingCount: pendingExpiredSubscriptions.length,
    message: `Đã dọn dẹp thành công ${cleanedList.length} đăng ký hết hạn khỏi hệ thống.`,
  });
});

// -------------------------------------------------------------
// GOOGLE DRIVE RESUMABLE VIDEO UPLOAD (0 VND DIRECT BROWSER PUT)
// -------------------------------------------------------------

const MAX_VIDEO_SIZE_BYTES = 300 * 1024 * 1024; // 300MB
const MAX_VIDEOS_PER_PHASE = 3;
const VIDEO_ROOT_FOLDER_NAME = 'KT-CSVC-Video';

type VideoPhase = 'before' | 'after';

function parseVideoPhase(val: unknown): VideoPhase | null {
  if (val === 'before' || val === 'after') return val;
  return null;
}

function getPhaseSubfolderName(phase: VideoPhase): string {
  return phase === 'before' ? 'Truoc' : 'Sau';
}

function getPhaseDisplayLabel(phase: VideoPhase): string {
  return phase === 'before' ? 'Trước khi làm' : 'Sau khi làm';
}

function getAllowedDriveOrigins(): Set<string> {
  const origins = new Set<string>([
    'https://kythuathtd.ai.studio',
    'https://ais-dev-dykxi5q6uvygtz237axudv-748751659390.asia-northeast1.run.app',
    'https://ais-pre-dykxi5q6uvygtz237axudv-748751659390.asia-northeast1.run.app',
  ]);
  if (process.env.APP_URL) {
    try {
      origins.add(new URL(process.env.APP_URL).origin);
    } catch {
      // Ignore malformed APP_URL
    }
  }
  if (process.env.NODE_ENV !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
  }
  return origins;
}

function extractValidatedOrigin(req: Request): string | null {
  const rawOriginHeader = req.get('origin');
  const rawRefererHeader = req.get('referer');
  let candidateOrigin = '';

  if (rawOriginHeader) {
    try {
      candidateOrigin = new URL(rawOriginHeader).origin;
    } catch {
      return null;
    }
  } else if (rawRefererHeader) {
    try {
      candidateOrigin = new URL(rawRefererHeader).origin;
    } catch {
      return null;
    }
  }

  if (!candidateOrigin) return null;
  const allowed = getAllowedDriveOrigins();
  return allowed.has(candidateOrigin) ? candidateOrigin : null;
}

interface VerifiedCallerInfo {
  approved: boolean;
  isCallerAdmin: boolean;
  role: string;
  displayName: string;
  errorStatus?: number;
  errorMessage?: string;
}

async function verifyApprovedDriveCaller(decoded: DecodedToken, idToken: string): Promise<VerifiedCallerInfo> {
  if (!decoded.email || decoded.email_verified !== true) {
    return {
      approved: false,
      isCallerAdmin: false,
      role: 'unknown',
      displayName: decoded.email || decoded.uid,
      errorStatus: 403,
      errorMessage: 'Tài khoản chưa xác minh email, không thể thực hiện thao tác này.',
    };
  }

  const callerEmail = decoded.email.toLowerCase().trim();
  const isRootAdmin = callerEmail === ROOT_ADMIN_EMAIL.toLowerCase();

  let role = isRootAdmin ? 'admin' : '';
  let displayName = callerEmail;
  let active = isRootAdmin;

  if (!isRootAdmin) {
    try {
      const allowRes = await fetch(`${FIRESTORE_BASE}/allowedUsers/${encodeURIComponent(callerEmail)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!allowRes.ok) {
        return {
          approved: false,
          isCallerAdmin: false,
          role: 'unknown',
          displayName: callerEmail,
          errorStatus: 403,
          errorMessage: 'Tài khoản chưa được cấp quyền truy cập hệ thống.',
        };
      }
      const allowDoc = parseFirestoreDoc(await allowRes.json());
      if (!allowDoc || allowDoc.active !== true) {
        return {
          approved: false,
          isCallerAdmin: false,
          role: allowDoc?.role || 'unknown',
          displayName: allowDoc?.name || callerEmail,
          errorStatus: 403,
          errorMessage: 'Tài khoản hiện đang bị khóa hoặc chưa được duyệt.',
        };
      }
      role = allowDoc.role || '';
      displayName = allowDoc.name || callerEmail;
      active = true;
    } catch {
      return {
        approved: false,
        isCallerAdmin: false,
        role: 'unknown',
        displayName: callerEmail,
        errorStatus: 500,
        errorMessage: 'Không thể kiểm tra quyền truy cập của tài khoản.',
      };
    }
  }

  // Check users/{uid} for displayName and disabled status
  try {
    const userRes = await fetch(`${FIRESTORE_BASE}/users/${encodeURIComponent(decoded.uid)}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (userRes.ok) {
      const userDoc = parseFirestoreDoc(await userRes.json());
      if (userDoc) {
        if (userDoc.disabled === true && !isRootAdmin) {
          return {
            approved: false,
            isCallerAdmin: false,
            role,
            displayName: userDoc.displayName || displayName,
            errorStatus: 403,
            errorMessage: 'Tài khoản đã bị vô hiệu hóa.',
          };
        }
        if (userDoc.displayName) {
          displayName = userDoc.displayName;
        }
      }
    }
  } catch {
    // Non-fatal: fallback to email/allowlist name
  }

  if (!active || role === 'viewer') {
    return {
      approved: false,
      isCallerAdmin: false,
      role,
      displayName,
      errorStatus: 403,
      errorMessage: role === 'viewer' ? 'Tài khoản Chỉ xem không có quyền tải video lên.' : 'Tài khoản chưa được duyệt.',
    };
  }

  return {
    approved: true,
    isCallerAdmin: isRootAdmin || role === 'admin',
    role,
    displayName,
  };
}

function escapeDriveQueryValue(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function getAdminDriveAccessToken(): Promise<{ accessToken?: string; errorStatus?: number; errorMessage?: string }> {
  const clientId = process.env.DRIVE_CLIENT_ID?.trim();
  const clientSecret = process.env.DRIVE_CLIENT_SECRET?.trim();
  const refreshToken = process.env.DRIVE_REFRESH_TOKEN?.trim();

  if (
    !clientId ||
    !clientSecret ||
    !refreshToken ||
    clientId.startsWith('MY_') ||
    clientSecret.startsWith('MY_') ||
    refreshToken.startsWith('MY_')
  ) {
    return {
      errorStatus: 503,
      errorMessage: 'Chưa cấu hình Secrets Google Drive (DRIVE_CLIENT_ID, DRIVE_CLIENT_SECRET, DRIVE_REFRESH_TOKEN) trên máy chủ.',
    };
  }

  try {
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    });

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    const tokenJson: any = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenJson?.access_token) {
      const reason = tokenJson?.error_description || tokenJson?.error || `HTTP ${tokenRes.status}`;
      console.warn('[Drive OAuth] Token exchange failed:', tokenJson?.error || tokenRes.status);
      return {
        errorStatus: 502,
        errorMessage: `Không thể làm mới token Google Drive (${reason}). Kiểm tra lại DRIVE_REFRESH_TOKEN trong Secrets.`,
      };
    }

    return { accessToken: tokenJson.access_token };
  } catch (err: any) {
    console.warn('[Drive OAuth] Network error during token exchange:', err?.message || String(err));
    return {
      errorStatus: 502,
      errorMessage: 'Lỗi kết nối máy chủ xác thực Google OAuth.',
    };
  }
}

async function findOrCreateDriveFolder(accessToken: string, folderName: string, parentId?: string): Promise<string> {
  const escaped = escapeDriveQueryValue(folderName);
  const parentClause = parentId ? ` and '${escapeDriveQueryValue(parentId)}' in parents` : ` and 'root' in parents`;
  const q = `trashed = false and mimeType = 'application/vnd.google-apps.folder' and name = '${escaped}'${parentClause}`;

  const searchUrl = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=5`;
  const searchRes = await fetch(searchUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!searchRes.ok) {
    const errJson: any = await searchRes.json().catch(() => ({}));
    throw new Error(errJson?.error?.message || `Tìm thư mục Drive thất bại (${searchRes.status})`);
  }

  const searchJson: any = await searchRes.json();
  if (Array.isArray(searchJson?.files) && searchJson.files.length > 0 && searchJson.files[0]?.id) {
    return searchJson.files[0].id;
  }

  const createPayload: Record<string, any> = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) {
    createPayload.parents = [parentId];
  }

  const createRes = await fetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(createPayload),
  });

  if (!createRes.ok) {
    const errJson: any = await createRes.json().catch(() => ({}));
    throw new Error(errJson?.error?.message || `Tạo thư mục Drive "${folderName}" thất bại (${createRes.status})`);
  }

  const created: any = await createRes.json();
  if (!created?.id) {
    throw new Error(`Google Drive không trả về ID thư mục "${folderName}".`);
  }
  return created.id;
}

async function ensureWorkOrderVideoFolder(
  accessToken: string,
  workOrder: any,
  phase: VideoPhase
): Promise<{ folderId: string; folderPath: string }> {
  const createdDate = workOrder?.createdAt ? new Date(workOrder.createdAt) : new Date();
  const refDate = isNaN(createdDate.getTime()) ? new Date() : createdDate;
  const yearStr = String(refDate.getFullYear());
  const monthStr = String(refDate.getMonth() + 1).padStart(2, '0');
  const codeStr = String(workOrder?.code || workOrder?.id || 'UNKNOWN').trim().replace(/[/\\]/g, '-');
  const phaseFolderName = getPhaseSubfolderName(phase);

  const rootFolderId = await findOrCreateDriveFolder(accessToken, VIDEO_ROOT_FOLDER_NAME);
  const yearFolderId = await findOrCreateDriveFolder(accessToken, yearStr, rootFolderId);
  const monthFolderId = await findOrCreateDriveFolder(accessToken, monthStr, yearFolderId);
  const orderFolderId = await findOrCreateDriveFolder(accessToken, codeStr, monthFolderId);
  const phaseFolderId = await findOrCreateDriveFolder(accessToken, phaseFolderName, orderFolderId);

  return {
    folderId: phaseFolderId,
    folderPath: `${VIDEO_ROOT_FOLDER_NAME}/${yearStr}/${monthStr}/${codeStr}/${phaseFolderName}`,
  };
}

async function fetchWorkOrderVideos(workOrderId: string, idToken: string): Promise<QueryResult> {
  return runStructuredQuery(
    {
      from: [{ collectionId: 'workOrderVideos' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'workOrderId' },
          op: 'EQUAL',
          value: { stringValue: workOrderId },
        },
      },
    },
    idToken
  );
}

// 6. Drive Resumable Upload Session Initiation
app.post('/api/drive/upload-session', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const validatedOrigin = extractValidatedOrigin(req);
  if (!validatedOrigin) {
    res.status(403).json({ error: 'Nguồn gửi yêu cầu (Origin) không nằm trong danh sách tên miền hợp lệ.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const caller = await verifyApprovedDriveCaller(decoded, idToken);
  if (!caller.approved) {
    res.status(caller.errorStatus || 403).json({ error: caller.errorMessage || 'Không có quyền tải video.' });
    return;
  }

  const { workOrderId, fileName, mimeType, size, phase: rawPhase } = req.body || {};
  if (!workOrderId || typeof workOrderId !== 'string') {
    res.status(400).json({ error: 'Thiếu mã công việc (workOrderId).' });
    return;
  }
  const phase = parseVideoPhase(rawPhase);
  if (!phase) {
    res.status(400).json({ error: 'Thiếu hoặc sai nhóm video (phase phải là "before" hoặc "after").' });
    return;
  }
  if (!mimeType || typeof mimeType !== 'string' || !mimeType.toLowerCase().startsWith('video/')) {
    res.status(400).json({ error: 'Chỉ chấp nhận tệp định dạng video (video/*).' });
    return;
  }
  const numericSize = Number(size);
  if (!Number.isFinite(numericSize) || numericSize <= 0) {
    res.status(400).json({ error: 'Kích thước video không hợp lệ.' });
    return;
  }
  if (numericSize > MAX_VIDEO_SIZE_BYTES) {
    res.status(400).json({ error: 'Dung lượng mỗi video không được vượt quá 300MB.' });
    return;
  }

  // Verify caller can read this work order via Firestore REST under caller's own token
  const workOrder = await fetchWorkOrder(workOrderId, idToken);
  if (!workOrder) {
    res.status(403).json({ error: 'Không tìm thấy công việc hoặc bạn không có quyền đọc công việc này.' });
    return;
  }

  const isFinished = workOrder.status === 'Hoàn thành' || workOrder.status === 'Đã đóng';
  if (isFinished && !caller.isCallerAdmin) {
    res.status(403).json({ error: 'Công việc đã Hoàn thành, chỉ Quản trị viên mới được phép tải thêm video.' });
    return;
  }

  // Enforce max 3 videos per phase per work order
  const existingVideos = await fetchWorkOrderVideos(workOrderId, idToken);
  if (existingVideos.error) {
    res.status(existingVideos.statusCode || 500).json({
      error: `Không thể kiểm tra danh sách video hiện có (${existingVideos.error}).`,
    });
    return;
  }
  const phaseVideos = existingVideos.docs.filter((v: any) => v.phase === phase);
  if (phaseVideos.length >= MAX_VIDEOS_PER_PHASE) {
    res.status(400).json({
      error: `Nhóm video "${getPhaseDisplayLabel(phase)}" đã đạt tối đa ${MAX_VIDEOS_PER_PHASE} video cho công việc này.`,
    });
    return;
  }

  const tokenResult = await getAdminDriveAccessToken();
  if (!tokenResult.accessToken) {
    res.status(tokenResult.errorStatus || 503).json({ error: tokenResult.errorMessage });
    return;
  }

  try {
    const { folderId, folderPath } = await ensureWorkOrderVideoFolder(tokenResult.accessToken, workOrder, phase);
    const cleanName = String(fileName || `video_${Date.now()}.mp4`)
      .replace(/[/\\?%*:|"<>]/g, '_')
      .trim()
      .slice(0, 180) || `video_${Date.now()}.mp4`;

    const initRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType,webViewLink', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenResult.accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        Origin: validatedOrigin,
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(Math.round(numericSize)),
      },
      body: JSON.stringify({
        name: cleanName,
        parents: [folderId],
        mimeType,
      }),
    });

    if (!initRes.ok) {
      const errJson: any = await initRes.json().catch(() => ({}));
      const msg = errJson?.error?.message || `HTTP ${initRes.status}`;
      console.warn('[Drive Session] Resumable session init failed:', initRes.status, msg);
      res.status(502).json({ error: `Không thể khởi tạo phiên tải lên Google Drive: ${msg}` });
      return;
    }

    const sessionUri = initRes.headers.get('location');
    if (!sessionUri) {
      res.status(502).json({ error: 'Google Drive không trả về địa chỉ phiên tải lên (Location).' });
      return;
    }

    console.log(`[Drive Video] Khởi tạo session cho ${workOrder.code || workOrderId} -> ${folderPath} (${Math.round(numericSize / 1024 / 1024)}MB) bởi ${caller.displayName}`);

    res.json({
      sessionUri,
      folderId,
      folderPath,
      maxSizeBytes: MAX_VIDEO_SIZE_BYTES,
    });
  } catch (err: any) {
    console.warn('[Drive Session] Folder/session error:', err?.message || String(err));
    res.status(502).json({ error: err?.message || 'Lỗi tạo thư mục hoặc phiên tải Google Drive.' });
  }
});

// 7. Finalize Video Upload -> Set Read-only Sharing & Write workOrderVideos Metadata
app.post('/api/drive/finalize', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const caller = await verifyApprovedDriveCaller(decoded, idToken);
  if (!caller.approved) {
    res.status(caller.errorStatus || 403).json({ error: caller.errorMessage || 'Không có quyền hoàn tất tải video.' });
    return;
  }

  const { workOrderId, fileId, phase: rawPhase } = req.body || {};
  if (!workOrderId || typeof workOrderId !== 'string' || !fileId || typeof fileId !== 'string') {
    res.status(400).json({ error: 'Thiếu workOrderId hoặc fileId.' });
    return;
  }
  const phase = parseVideoPhase(rawPhase);
  if (!phase) {
    res.status(400).json({ error: 'Thiếu hoặc sai nhóm video (phase phải là "before" hoặc "after").' });
    return;
  }

  const workOrder = await fetchWorkOrder(workOrderId, idToken);
  if (!workOrder) {
    res.status(403).json({ error: 'Không tìm thấy công việc hoặc bạn không có quyền truy cập công việc này.' });
    return;
  }

  const isFinished = workOrder.status === 'Hoàn thành' || workOrder.status === 'Đã đóng';
  if (isFinished && !caller.isCallerAdmin) {
    res.status(403).json({ error: 'Công việc đã Hoàn thành, chỉ Quản trị viên mới được phép lưu thêm video.' });
    return;
  }

  const existingVideos = await fetchWorkOrderVideos(workOrderId, idToken);
  if (existingVideos.error) {
    res.status(existingVideos.statusCode || 500).json({
      error: `Không thể kiểm tra danh sách video hiện có (${existingVideos.error}).`,
    });
    return;
  }

  // Idempotent return if this fileId was already finalized for this workOrder
  const alreadySaved = existingVideos.docs.find((v: any) => v.driveFileId === fileId);
  if (alreadySaved) {
    res.json({ video: alreadySaved, webViewLink: alreadySaved.webViewLink });
    return;
  }

  const phaseVideos = existingVideos.docs.filter((v: any) => v.phase === phase);
  if (phaseVideos.length >= MAX_VIDEOS_PER_PHASE) {
    res.status(400).json({
      error: `Nhóm video "${getPhaseDisplayLabel(phase)}" đã đạt tối đa ${MAX_VIDEOS_PER_PHASE} video cho công việc này.`,
    });
    return;
  }

  const tokenResult = await getAdminDriveAccessToken();
  if (!tokenResult.accessToken) {
    res.status(tokenResult.errorStatus || 503).json({ error: tokenResult.errorMessage });
    return;
  }

  const accessToken = tokenResult.accessToken;

  try {
    // 1. Resolve expected work order phase folder to verify file belongs in KT-CSVC-Video/<Year>/<Month>/<code>/<Truoc|Sau>
    const { folderId } = await ensureWorkOrderVideoFolder(accessToken, workOrder, phase);

    // 2. Verify Drive file metadata
    const metaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,size,mimeType,parents,webViewLink,trashed`;
    const metaRes = await fetch(metaUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (!metaRes.ok) {
      const errJson: any = await metaRes.json().catch(() => ({}));
      res.status(400).json({
        error: `Không thể xác minh tệp video trên Google Drive (${errJson?.error?.message || metaRes.status}).`,
      });
      return;
    }

    const fileMeta: any = await metaRes.json();
    if (!fileMeta?.id || fileMeta.trashed === true) {
      res.status(400).json({ error: 'Tệp video không tồn tại hoặc đã bị xóa trên Google Drive.' });
      return;
    }
    if (!fileMeta.mimeType || !String(fileMeta.mimeType).toLowerCase().startsWith('video/')) {
      res.status(400).json({ error: 'Tệp đã tải lên không phải là định dạng video hợp lệ.' });
      return;
    }

    const verifiedSize = Number(fileMeta.size || 0);
    if (!Number.isFinite(verifiedSize) || verifiedSize <= 0 || verifiedSize > MAX_VIDEO_SIZE_BYTES) {
      res.status(400).json({ error: 'Kích thước tệp video trên Drive không hợp lệ hoặc vượt quá 300MB.' });
      return;
    }

    if (!Array.isArray(fileMeta.parents) || !fileMeta.parents.includes(folderId)) {
      res.status(403).json({ error: 'Tệp video không nằm đúng trong thư mục lưu trữ của công việc này.' });
      return;
    }

    // 3. Set permission: anyone with link -> reader (read-only)
    const permRes = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    });

    if (!permRes.ok) {
      const permErr: any = await permRes.json().catch(() => ({}));
      console.warn('[Drive Finalize] Permission share warning:', permRes.status, permErr?.error?.message);
      res.status(502).json({
        error: `Không thể bật quyền xem cho video trên Google Drive (${permErr?.error?.message || permRes.status}).`,
      });
      return;
    }

    // Fetch updated webViewLink if missing
    let webViewLink: string = fileMeta.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(fileId)}/view`;
    if (!fileMeta.webViewLink) {
      const linkRes = await fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=webViewLink`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (linkRes.ok) {
        const linkJson: any = await linkRes.json().catch(() => ({}));
        if (linkJson?.webViewLink) webViewLink = linkJson.webViewLink;
      }
    }

    const uploadedAt = new Date().toISOString();
    const safeFileName = String(fileMeta.name || 'video.mp4');

    // 4. Write metadata to Firestore collection workOrderVideos using caller's idToken
    const firestorePayload = {
      fields: {
        workOrderId: { stringValue: workOrderId },
        phase: { stringValue: phase },
        driveFileId: { stringValue: fileId },
        fileName: { stringValue: safeFileName },
        size: { integerValue: String(Math.round(verifiedSize)) },
        uploadedBy: { stringValue: decoded.uid },
        uploadedByName: { stringValue: caller.displayName },
        uploadedAt: { stringValue: uploadedAt },
        webViewLink: { stringValue: webViewLink },
      },
    };

    const writeRes = await fetch(`${FIRESTORE_BASE}/workOrderVideos`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(firestorePayload),
    });

    const writeText = await writeRes.text();
    let writeJson: any = {};
    try {
      writeJson = JSON.parse(writeText);
    } catch {
      // ignore
    }

    if (!writeRes.ok) {
      const fsErr = writeJson?.error?.message || writeText.slice(0, 180);
      res.status(writeRes.status === 403 ? 403 : 500).json({
        error: `Lưu thông tin video vào Firestore thất bại (${writeRes.status}): ${fsErr}`,
      });
      return;
    }

    const savedDoc = parseFirestoreDoc(writeJson);
    console.log(`[Drive Video] Đã hoàn tất lưu video "${safeFileName}" (${Math.round(verifiedSize / 1024 / 1024)}MB) vào ${workOrder.code || workOrderId} bởi ${caller.displayName}`);

    res.json({
      video: savedDoc,
      webViewLink,
    });
  } catch (err: any) {
    console.warn('[Drive Finalize] Error:', err?.message || String(err));
    res.status(500).json({ error: err?.message || 'Lỗi hoàn tất lưu video.' });
  }
});

// -------------------------------------------------------------
// 7B. CHECKLIST ITEM PHOTOS (BEFORE/AFTER -> GOOGLE DRIVE + THUMB IN FIRESTORE)
// -------------------------------------------------------------

const MAX_CHECKLIST_PHOTOS_PER_PHASE = 2;
const MAX_CHECKLIST_PHOTO_BYTES = 2 * 1024 * 1024; // 2MB
const MAX_CHECKLIST_THUMB_CHARS = 80_000;
const CHECKLIST_LOCKED_STATUSES = new Set(['Chờ duyệt', 'Hoàn thành', 'Đã đóng']);

function isChecklistOrderLockedServer(workOrder: any): boolean {
  return Boolean(workOrder && CHECKLIST_LOCKED_STATUSES.has(workOrder.status));
}

function isWorkOrderAssignedServer(workOrder: any, uid: string): boolean {
  if (!workOrder || !uid) return false;
  if (workOrder.assigneeType === 'team') return true;
  if (Array.isArray(workOrder.assigneeIds) && workOrder.assigneeIds.includes(uid)) return true;
  if (workOrder.assigneeId === uid) return true;
  return false;
}

function sanitizeDriveFolderSegment(raw: string, fallback = 'Khac'): string {
  const cleaned = String(raw || '')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100);
  return cleaned || fallback;
}

async function verifyAuthorizedReadCaller(
  decoded: DecodedToken,
  idToken: string
): Promise<{ approved: boolean; role: string; errorStatus?: number; errorMessage?: string }> {
  if (!decoded.email || decoded.email_verified !== true) {
    return {
      approved: false,
      role: 'unknown',
      errorStatus: 403,
      errorMessage: 'Tài khoản chưa xác minh email.',
    };
  }

  const callerEmail = decoded.email.toLowerCase().trim();
  const isRootAdmin = callerEmail === ROOT_ADMIN_EMAIL.toLowerCase();
  let role = isRootAdmin ? 'admin' : '';
  let active = isRootAdmin;

  if (!isRootAdmin) {
    try {
      const allowRes = await fetch(`${FIRESTORE_BASE}/allowedUsers/${encodeURIComponent(callerEmail)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!allowRes.ok) {
        return {
          approved: false,
          role: 'unknown',
          errorStatus: 403,
          errorMessage: 'Tài khoản chưa được cấp quyền truy cập hệ thống.',
        };
      }
      const allowDoc = parseFirestoreDoc(await allowRes.json());
      if (!allowDoc || allowDoc.active !== true) {
        return {
          approved: false,
          role: allowDoc?.role || 'unknown',
          errorStatus: 403,
          errorMessage: 'Tài khoản hiện đang bị khóa hoặc chưa được duyệt.',
        };
      }
      role = allowDoc.role || '';
      active = true;
    } catch {
      return {
        approved: false,
        role: 'unknown',
        errorStatus: 500,
        errorMessage: 'Không thể kiểm tra quyền tài khoản.',
      };
    }
  }

  try {
    const userRes = await fetch(`${FIRESTORE_BASE}/users/${encodeURIComponent(decoded.uid)}`, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (userRes.ok) {
      const userDoc = parseFirestoreDoc(await userRes.json());
      if (userDoc?.disabled === true && !isRootAdmin) {
        return {
          approved: false,
          role,
          errorStatus: 403,
          errorMessage: 'Tài khoản đã bị vô hiệu hóa.',
        };
      }
    }
  } catch {
    // Non-fatal
  }

  if (!active) {
    return {
      approved: false,
      role,
      errorStatus: 403,
      errorMessage: 'Tài khoản chưa được duyệt.',
    };
  }

  return { approved: true, role };
}

async function fetchWorkOrderPhotosServer(workOrderId: string, idToken: string): Promise<QueryResult> {
  return runStructuredQuery(
    {
      from: [{ collectionId: 'workOrderPhotos' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'workOrderId' },
          op: 'EQUAL',
          value: { stringValue: workOrderId },
        },
      },
    },
    idToken
  );
}

async function fetchSinglePhotoServer(photoId: string, idToken: string): Promise<any | null> {
  const res = await fetch(`${FIRESTORE_BASE}/workOrderPhotos/${encodeURIComponent(photoId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) return null;
  return parseFirestoreDoc(await res.json());
}

async function resolveWorkOrderLocationName(workOrder: any, idToken: string): Promise<string> {
  if (workOrder?.locationId) {
    try {
      const locRes = await fetch(
        `${FIRESTORE_BASE}/locations/${encodeURIComponent(String(workOrder.locationId))}`,
        { headers: { Authorization: `Bearer ${idToken}` } }
      );
      if (locRes.ok) {
        const locDoc = parseFirestoreDoc(await locRes.json());
        if (locDoc?.name) return String(locDoc.name);
      }
    } catch {
      // Fallback below
    }
  }
  if (workOrder?.requestingStoreName) return String(workOrder.requestingStoreName);
  return 'Chung';
}

async function ensureChecklistPhotoOrderFolder(
  accessToken: string,
  workOrder: any,
  locationName: string
): Promise<{ folderId: string; folderPath: string }> {
  const createdDate = workOrder?.createdAt ? new Date(workOrder.createdAt) : new Date();
  const refDate = isNaN(createdDate.getTime()) ? new Date() : createdDate;
  const yearStr = String(refDate.getFullYear());
  const monthStr = String(refDate.getMonth() + 1).padStart(2, '0');
  const siteStr = sanitizeDriveFolderSegment(locationName, 'Chung');
  const codeStr = sanitizeDriveFolderSegment(workOrder?.code || workOrder?.id || 'UNKNOWN', 'UNKNOWN');

  const rootFolderId = await findOrCreateDriveFolder(accessToken, VIDEO_ROOT_FOLDER_NAME);
  const checklistRootId = await findOrCreateDriveFolder(accessToken, 'Ảnh checklist', rootFolderId);
  const siteFolderId = await findOrCreateDriveFolder(accessToken, siteStr, checklistRootId);
  const yearFolderId = await findOrCreateDriveFolder(accessToken, yearStr, siteFolderId);
  const monthFolderId = await findOrCreateDriveFolder(accessToken, monthStr, yearFolderId);
  const orderFolderId = await findOrCreateDriveFolder(accessToken, codeStr, monthFolderId);

  return {
    folderId: orderFolderId,
    folderPath: `${VIDEO_ROOT_FOLDER_NAME}/Ảnh checklist/${siteStr}/${yearStr}/${monthStr}/${codeStr}`,
  };
}

const MAX_MACHINE_PHOTOS_PER_PHASE = 4;

async function fetchToolMachineServer(machineId: string, idToken: string): Promise<any | null> {
  const res = await fetch(`${FIRESTORE_BASE}/toolMachines/${encodeURIComponent(machineId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) return null;
  return parseFirestoreDoc(await res.json());
}

async function fetchToolLoanServer(loanId: string, idToken: string): Promise<any | null> {
  const res = await fetch(`${FIRESTORE_BASE}/toolLoans/${encodeURIComponent(loanId)}`, {
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (!res.ok) return null;
  return parseFirestoreDoc(await res.json());
}

async function fetchMachinePhotosByLoanServer(loanId: string, idToken: string): Promise<QueryResult> {
  return runStructuredQuery(
    {
      from: [{ collectionId: 'toolPhotos' }],
      where: {
        fieldFilter: {
          field: { fieldPath: 'loanId' },
          op: 'EQUAL',
          value: { stringValue: loanId },
        },
      },
    },
    idToken
  );
}

async function ensureMachinePhotoFolder(
  accessToken: string,
  machineName: string,
  loanId: string,
  refDateInput?: string
): Promise<{ folderId: string; folderPath: string }> {
  const parsedDate = refDateInput ? new Date(refDateInput) : new Date();
  const refDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  const vnParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(refDate);
  const yearStr = vnParts.find((p) => p.type === 'year')?.value || String(refDate.getUTCFullYear());
  const monthStr =
    vnParts.find((p) => p.type === 'month')?.value || String(refDate.getUTCMonth() + 1).padStart(2, '0');
  const yearMonthStr = `${yearStr}-${monthStr}`;
  const machineSegment = sanitizeDriveFolderSegment(machineName, 'May_moc');
  const loanSegment = sanitizeDriveFolderSegment(loanId, 'UNKNOWN');

  const rootFolderId = await findOrCreateDriveFolder(accessToken, VIDEO_ROOT_FOLDER_NAME);
  const machinesRootId = await findOrCreateDriveFolder(accessToken, 'Máy móc', rootFolderId);
  const machineFolderId = await findOrCreateDriveFolder(accessToken, machineSegment, machinesRootId);
  const yearMonthFolderId = await findOrCreateDriveFolder(accessToken, yearMonthStr, machineFolderId);
  const loanFolderId = await findOrCreateDriveFolder(accessToken, loanSegment, yearMonthFolderId);

  return {
    folderId: loanFolderId,
    folderPath: `${VIDEO_ROOT_FOLDER_NAME}/Máy móc/${machineSegment}/${yearMonthStr}/${loanSegment}`,
  };
}

async function listDriveFolderFileNames(accessToken: string, folderId: string): Promise<Set<string>> {
  const q = `trashed = false and '${escapeDriveQueryValue(folderId)}' in parents`;
  const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(name)&pageSize=200`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return new Set();
  const json: any = await res.json().catch(() => ({}));
  const names = new Set<string>();
  if (Array.isArray(json?.files)) {
    for (const f of json.files) {
      if (f?.name) names.add(String(f.name));
    }
  }
  return names;
}

async function uploadJpegBufferToDrive(
  accessToken: string,
  folderId: string,
  fileName: string,
  jpegBuffer: Buffer
): Promise<{ id: string; name: string }> {
  const boundary = `ktcsvc_photo_${crypto.randomBytes(12).toString('hex')}`;
  const metadataPart = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({
      name: fileName,
      parents: [folderId],
      mimeType: 'image/jpeg',
    })}\r\n--${boundary}\r\nContent-Type: image/jpeg\r\n\r\n`,
    'utf8'
  );
  const closingPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  const body = Buffer.concat([metadataPart, jpegBuffer, closingPart]);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,mimeType',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(body.length),
      },
      body,
    }
  );

  if (!res.ok) {
    const errJson: any = await res.json().catch(() => ({}));
    throw new Error(errJson?.error?.message || `Tải ảnh lên Google Drive thất bại (${res.status})`);
  }

  const uploaded: any = await res.json();
  if (!uploaded?.id) {
    throw new Error('Google Drive không trả về ID tệp ảnh.');
  }
  return { id: String(uploaded.id), name: String(uploaded.name || fileName) };
}

async function setDriveFileTrashed(
  accessToken: string,
  driveFileId: string,
  trashed: boolean
): Promise<{ ok: boolean; notFound?: boolean; error?: string }> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}`,
    {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ trashed }),
    }
  );

  if (res.status === 404) {
    return { ok: true, notFound: true };
  }
  if (!res.ok) {
    const errJson: any = await res.json().catch(() => ({}));
    return {
      ok: false,
      error: errJson?.error?.message || `Google Drive HTTP ${res.status}`,
    };
  }
  return { ok: true };
}

// Khởi tạo phiên tải ảnh máy móc dùng chung trực tiếp lên Google Drive (JSON Resumable Upload, giống cơ chế video)
app.post('/api/machine-photos/upload-session', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const validatedOrigin = extractValidatedOrigin(req);
  if (!validatedOrigin) {
    res.status(403).json({
      error: 'Nguồn gửi yêu cầu (Origin) không nằm trong danh sách tên miền hợp lệ.',
    });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const caller = await verifyApprovedDriveCaller(decoded, idToken);
  if (!caller.approved) {
    res.status(caller.errorStatus || 403).json({
      error: caller.errorMessage || 'Không có quyền tải ảnh máy móc dùng chung.',
    });
    return;
  }

  if (!caller.isCallerAdmin && caller.role !== 'technician') {
    res.status(403).json({
      error: 'Chỉ Quản trị viên hoặc Kỹ thuật viên mới được tải ảnh máy móc dùng chung.',
    });
    return;
  }

  const { machineId, loanId, phase: rawPhase, size } = req.body || {};
  if (
    !machineId ||
    typeof machineId !== 'string' ||
    !loanId ||
    typeof loanId !== 'string' ||
    !/^[A-Za-z0-9_-]{4,128}$/.test(loanId)
  ) {
    res.status(400).json({ error: 'Thiếu hoặc sai mã máy (machineId) / mã lượt mượn (loanId).' });
    return;
  }

  const phase = parseVideoPhase(rawPhase);
  if (!phase) {
    res.status(400).json({ error: 'Nhóm ảnh (phase) phải là "before" hoặc "after".' });
    return;
  }

  const numericSize = Math.round(Number(size));
  if (!Number.isFinite(numericSize) || numericSize <= 0 || numericSize > MAX_CHECKLIST_PHOTO_BYTES) {
    res.status(400).json({ error: 'Dung lượng ảnh đã xử lý không hợp lệ (tối đa 2MB).' });
    return;
  }

  const machineDoc = await fetchToolMachineServer(machineId, idToken);
  if (!machineDoc) {
    res.status(403).json({ error: 'Không tìm thấy máy móc hoặc bạn không có quyền truy cập.' });
    return;
  }

  let refBorrowedAt: string | undefined;
  if (phase === 'after') {
    const loanDoc = await fetchToolLoanServer(loanId, idToken);
    if (!loanDoc) {
      res.status(403).json({ error: 'Không tìm thấy phiếu mượn máy hoặc bạn không có quyền truy cập.' });
      return;
    }
    if (loanDoc.machineId !== machineId) {
      res.status(400).json({ error: 'Thông tin máy và phiếu mượn không khớp.' });
      return;
    }
    if (!caller.isCallerAdmin && loanDoc.borrowerId !== decoded.uid) {
      res.status(403).json({ error: 'Chỉ người mượn máy này hoặc Quản trị viên mới được tải ảnh lên.' });
      return;
    }
    refBorrowedAt = loanDoc.borrowedAt;
  } else {
    // Với ảnh Trước khi mượn: phiếu toolLoans chưa được tạo cho tới khi ảnh tải xong.
    // Kiểm tra máy vẫn đang ở trạng thái 'Còn dùng' (hoặc người gọi là người đang giữ phiếu này).
    if (machineDoc.status !== 'Còn dùng') {
      const existingLoan = await fetchToolLoanServer(loanId, idToken);
      const isSameOwnerRetry =
        existingLoan &&
        existingLoan.machineId === machineId &&
        (caller.isCallerAdmin || existingLoan.borrowerId === decoded.uid);
      if (!isSameOwnerRetry) {
        res.status(409).json({
          error: `Máy hiện đang ở trạng thái "${machineDoc.status}", không thể tải ảnh mượn mới.`,
        });
        return;
      }
      refBorrowedAt = existingLoan.borrowedAt;
    }
  }

  const tokenResult = await getAdminDriveAccessToken();
  if (!tokenResult.accessToken) {
    res.status(tokenResult.errorStatus || 503).json({ error: tokenResult.errorMessage });
    return;
  }
  const accessToken = tokenResult.accessToken;

  try {
    const machineName = String(machineDoc.name || machineId);
    const { folderId, folderPath } = await ensureMachinePhotoFolder(
      accessToken,
      machineName,
      loanId,
      refBorrowedAt
    );

    const existingDriveNames = await listDriveFolderFileNames(accessToken, folderId);
    const phaseToken = phase === 'before' ? 'truoc' : 'sau';
    let seq = 1;
    let targetFileName = `${phaseToken}_${seq}.jpg`;
    while (existingDriveNames.has(targetFileName)) {
      seq++;
      targetFileName = `${phaseToken}_${seq}.jpg`;
    }

    const initRes = await fetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,size,mimeType',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json; charset=UTF-8',
          Origin: validatedOrigin,
          'X-Upload-Content-Type': 'image/jpeg',
          'X-Upload-Content-Length': String(numericSize),
        },
        body: JSON.stringify({
          name: targetFileName,
          parents: [folderId],
          mimeType: 'image/jpeg',
        }),
      }
    );

    if (!initRes.ok) {
      const errJson: any = await initRes.json().catch(() => ({}));
      const driveMsg = errJson?.error?.message || `HTTP ${initRes.status}`;
      console.warn('[Drive Machine Photo] Resumable session init failed:', initRes.status, driveMsg);
      res.status(502).json({
        error: `Google Drive từ chối khởi tạo phiên tải ảnh (${initRes.status}): ${driveMsg}`,
      });
      return;
    }

    const sessionUri = initRes.headers.get('location');
    if (!sessionUri) {
      res.status(502).json({ error: 'Google Drive không trả về địa chỉ phiên tải ảnh (Location).' });
      return;
    }

    console.log(
      `[Drive Machine Photo] Khởi tạo phiên tải ${targetFileName} (${Math.round(
        numericSize / 1024
      )}KB) -> ${folderPath} bởi ${caller.displayName}`
    );

    res.json({
      sessionUri,
      folderId,
      folderPath,
      fileName: targetFileName,
    });
  } catch (err: any) {
    console.warn('[Drive Machine Photo] Session error:', err?.message || String(err));
    res.status(502).json({
      error: err?.message || 'Lỗi tạo thư mục hoặc khởi tạo phiên tải ảnh trên Google Drive.',
    });
  }
});

app.post(
  '/api/checklist-photos/upload',
  express.raw({ type: 'application/octet-stream', limit: '3mb' }),
  async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization;
    const decoded = decodeAndValidateIdToken(authHeader);
    if (!decoded) {
      res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
      return;
    }

    const idToken = authHeader!.substring(7).trim();
    const caller = await verifyApprovedDriveCaller(decoded, idToken);
    if (!caller.approved) {
      res.status(caller.errorStatus || 403).json({
        error: caller.errorMessage || 'Không có quyền tải ảnh checklist.',
      });
      return;
    }

    const rawBody = req.body;
    if (!Buffer.isBuffer(rawBody) || rawBody.length < 16) {
      res.status(400).json({ error: 'Dữ liệu ảnh gửi lên không hợp lệ.' });
      return;
    }

    const metaLen = rawBody.readUInt32BE(0);
    if (metaLen <= 0 || metaLen > 128 * 1024 || 4 + metaLen >= rawBody.length) {
      res.status(400).json({ error: 'Định dạng gói dữ liệu ảnh không hợp lệ.' });
      return;
    }

    let meta: any;
    try {
      meta = JSON.parse(rawBody.subarray(4, 4 + metaLen).toString('utf8'));
    } catch {
      res.status(400).json({ error: 'Không đọc được thông tin metadata của ảnh.' });
      return;
    }

    const jpegBuffer = rawBody.subarray(4 + metaLen);
    if (jpegBuffer.length === 0 || jpegBuffer.length > MAX_CHECKLIST_PHOTO_BYTES) {
      res.status(400).json({ error: 'Dung lượng ảnh đã xử lý không hợp lệ (tối đa 2MB).' });
      return;
    }
    if (jpegBuffer.length < 4 || jpegBuffer[0] !== 0xff || jpegBuffer[1] !== 0xd8 || jpegBuffer[2] !== 0xff) {
      res.status(400).json({ error: 'Chỉ chấp nhận tệp ảnh JPEG hợp lệ.' });
      return;
    }

    const { kind: rawKind, workOrderId, itemNo, machineId, loanId, phase: rawPhase, width, height, thumb } = meta || {};
    const photoKind = rawKind === 'machine' ? 'machine' : 'checklist';

    if (photoKind === 'checklist') {
      if (!workOrderId || typeof workOrderId !== 'string') {
        res.status(400).json({ error: 'Thiếu mã công việc (workOrderId).' });
        return;
      }
      if (!itemNo || typeof itemNo !== 'string' || itemNo.trim().length === 0) {
        res.status(400).json({ error: 'Thiếu mã hạng mục checklist (itemNo).' });
        return;
      }
    } else {
      if (!machineId || typeof machineId !== 'string' || !loanId || typeof loanId !== 'string') {
        res.status(400).json({ error: 'Thiếu mã máy (machineId) hoặc mã lượt mượn (loanId).' });
        return;
      }
    }
    const phase = parseVideoPhase(rawPhase);
    if (!phase) {
      res.status(400).json({ error: 'Nhóm ảnh (phase) phải là "before" hoặc "after".' });
      return;
    }

    const numWidth = Math.round(Number(width));
    const numHeight = Math.round(Number(height));
    if (!Number.isFinite(numWidth) || numWidth <= 0 || numWidth > 4000 || !Number.isFinite(numHeight) || numHeight <= 0 || numHeight > 4000) {
      res.status(400).json({ error: 'Kích thước ảnh (width/height) không hợp lệ.' });
      return;
    }
    if (
      typeof thumb !== 'string' ||
      !thumb.startsWith('data:image/jpeg;base64,') ||
      thumb.length > MAX_CHECKLIST_THUMB_CHARS
    ) {
      res.status(400).json({ error: 'Ảnh thu nhỏ (thumb) không hợp lệ hoặc vượt quá giới hạn.' });
      return;
    }

    if (photoKind === 'machine') {
      if (!caller.isCallerAdmin && caller.role !== 'technician') {
        res.status(403).json({
          error: 'Chỉ Quản trị viên hoặc Kỹ thuật viên mới được tải ảnh máy móc dùng chung.',
        });
        return;
      }

      const loanDoc = await fetchToolLoanServer(loanId, idToken);
      if (!loanDoc) {
        res.status(403).json({ error: 'Không tìm thấy phiếu mượn máy hoặc bạn không có quyền truy cập.' });
        return;
      }
      if (loanDoc.machineId !== machineId) {
        res.status(400).json({ error: 'Thông tin máy và phiếu mượn không khớp.' });
        return;
      }
      if (!caller.isCallerAdmin && loanDoc.borrowerId !== decoded.uid) {
        res.status(403).json({ error: 'Chỉ người mượn máy này hoặc Quản trị viên mới được tải ảnh lên.' });
        return;
      }

      const existingRes = await fetchMachinePhotosByLoanServer(loanId, idToken);
      if (existingRes.error) {
        res.status(existingRes.statusCode || 500).json({
          error: `Không thể kiểm tra ảnh hiện có của lượt mượn (${existingRes.error}).`,
        });
        return;
      }

      const samePhasePhotos = existingRes.docs.filter(
        (p: any) => p.kind === 'machine' && p.phase === phase
      );
      if (samePhasePhotos.length >= MAX_MACHINE_PHOTOS_PER_PHASE) {
        res.status(400).json({
          error: `Ảnh ${phase === 'before' ? 'Trước' : 'Sau'} đã đạt tối đa ${MAX_MACHINE_PHOTOS_PER_PHASE} ảnh.`,
        });
        return;
      }

      const tokenResult = await getAdminDriveAccessToken();
      if (!tokenResult.accessToken) {
        res.status(tokenResult.errorStatus || 503).json({ error: tokenResult.errorMessage });
        return;
      }
      const accessToken = tokenResult.accessToken;

      let uploadedDriveId = '';
      try {
        const machineDoc = await fetchToolMachineServer(machineId, idToken);
        const machineName = String(machineDoc?.name || loanDoc.machineName || machineId);
        const { folderId, folderPath } = await ensureMachinePhotoFolder(
          accessToken,
          machineName,
          loanId,
          loanDoc.borrowedAt
        );

        const existingDriveNames = await listDriveFolderFileNames(accessToken, folderId);
        const phaseToken = phase === 'before' ? 'truoc' : 'sau';
        let seq = samePhasePhotos.length + 1;
        let targetFileName = `${phaseToken}_${seq}.jpg`;
        while (existingDriveNames.has(targetFileName)) {
          seq++;
          targetFileName = `${phaseToken}_${seq}.jpg`;
        }

        const uploadedFile = await uploadJpegBufferToDrive(
          accessToken,
          folderId,
          targetFileName,
          jpegBuffer
        );
        uploadedDriveId = uploadedFile.id;

        const takenAt = new Date().toISOString();
        const firestorePayload = {
          fields: {
            kind: { stringValue: 'machine' },
            loanId: { stringValue: loanId },
            machineId: { stringValue: machineId },
            phase: { stringValue: phase },
            driveFileId: { stringValue: uploadedFile.id },
            thumb: { stringValue: thumb },
            takenBy: { stringValue: decoded.uid },
            takenAt: { stringValue: takenAt },
          },
        };

        const writeRes = await fetch(`${FIRESTORE_BASE}/toolPhotos`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(firestorePayload),
        });

        const writeText = await writeRes.text();
        let writeJson: any = {};
        try {
          writeJson = JSON.parse(writeText);
        } catch {
          // ignore
        }

        if (!writeRes.ok) {
          await setDriveFileTrashed(accessToken, uploadedFile.id, true).catch(() => {});
          const fsErr = writeJson?.error?.message || writeText.slice(0, 180);
          res.status(writeRes.status === 403 ? 403 : 500).json({
            error: `Lưu metadata ảnh máy móc vào Firestore thất bại (${writeRes.status}): ${fsErr}`,
          });
          return;
        }

        const savedDoc = parseFirestoreDoc(writeJson);
        console.log(
          `[Drive Machine Photo] ${machineName} (${loanId}) | ${targetFileName} (${Math.round(
            jpegBuffer.length / 1024
          )}KB) -> ${folderPath} bởi ${caller.displayName}`
        );

        res.json({
          photo: savedDoc,
          folderPath,
        });
      } catch (err: any) {
        if (uploadedDriveId) {
          await setDriveFileTrashed(accessToken, uploadedDriveId, true).catch(() => {});
        }
        console.warn('[Drive Machine Photo] Upload error:', err?.message || String(err));
        res.status(502).json({ error: err?.message || 'Lỗi tải ảnh máy móc lên Google Drive.' });
      }
      return;
    }

    // Verify workOrder exists & is a checklist order & is unlocked & caller is Admin or assigned Tech
    const workOrder = await fetchWorkOrder(workOrderId, idToken);
    if (!workOrder) {
      res.status(403).json({ error: 'Không tìm thấy công việc hoặc bạn không có quyền truy cập.' });
      return;
    }
    if (!Array.isArray(workOrder.checklistSnapshot) || workOrder.checklistSnapshot.length === 0) {
      res.status(400).json({ error: 'Công việc này không phải là phiếu checklist chuẩn hóa.' });
      return;
    }
    if (isChecklistOrderLockedServer(workOrder)) {
      res.status(403).json({
        error: `Phiếu đang ở trạng thái "${workOrder.status}", chỉ xem ảnh, không thể tải thêm.`,
      });
      return;
    }
    if (!caller.isCallerAdmin && !(caller.role === 'technician' && isWorkOrderAssignedServer(workOrder, decoded.uid))) {
      res.status(403).json({
        error: 'Chỉ Quản trị viên hoặc Kỹ thuật viên được giao công việc mới được phép thêm ảnh checklist.',
      });
      return;
    }

    // Enforce max 2 photos per phase per itemNo
    const existingRes = await fetchWorkOrderPhotosServer(workOrderId, idToken);
    if (existingRes.error) {
      res.status(existingRes.statusCode || 500).json({
        error: `Không thể kiểm tra danh sách ảnh hiện có (${existingRes.error}).`,
      });
      return;
    }

    const cleanItemNo = itemNo.trim();
    const sameSlotPhotos = existingRes.docs.filter(
      (p: any) => p.kind === 'checklist' && p.itemNo === cleanItemNo && p.phase === phase
    );
    if (sameSlotPhotos.length >= MAX_CHECKLIST_PHOTOS_PER_PHASE) {
      res.status(400).json({
        error: `Mục #${cleanItemNo} (${phase === 'before' ? 'Trước' : 'Sau'}) đã đủ tối đa ${MAX_CHECKLIST_PHOTOS_PER_PHASE} ảnh.`,
      });
      return;
    }

    const tokenResult = await getAdminDriveAccessToken();
    if (!tokenResult.accessToken) {
      res.status(tokenResult.errorStatus || 503).json({ error: tokenResult.errorMessage });
      return;
    }
    const accessToken = tokenResult.accessToken;

    let uploadedDriveId = '';
    try {
      const locationName = await resolveWorkOrderLocationName(workOrder, idToken);
      const { folderId, folderPath } = await ensureChecklistPhotoOrderFolder(
        accessToken,
        workOrder,
        locationName
      );

      const existingDriveNames = await listDriveFolderFileNames(accessToken, folderId);
      const existingDbNames = new Set(
        sameSlotPhotos.map((p: any) => String(p.fileName || '')).filter(Boolean)
      );

      const safeFileItemNo = cleanItemNo.replace(/[^a-zA-Z0-9_-]/g, '_') || '1';
      const phaseToken = phase === 'before' ? 'truoc' : 'sau';
      let seq = 1;
      let targetFileName = `muc${safeFileItemNo}_${phaseToken}_${seq}.jpg`;
      while (existingDriveNames.has(targetFileName) || existingDbNames.has(targetFileName)) {
        seq++;
        targetFileName = `muc${safeFileItemNo}_${phaseToken}_${seq}.jpg`;
      }

      const uploadedFile = await uploadJpegBufferToDrive(
        accessToken,
        folderId,
        targetFileName,
        jpegBuffer
      );
      uploadedDriveId = uploadedFile.id;

      const uploadedAt = new Date().toISOString();
      const firestorePayload = {
        fields: {
          workOrderId: { stringValue: workOrderId },
          kind: { stringValue: 'checklist' },
          itemNo: { stringValue: cleanItemNo },
          phase: { stringValue: phase },
          storage: { stringValue: 'drive' },
          driveFileId: { stringValue: uploadedFile.id },
          fileName: { stringValue: targetFileName },
          thumb: { stringValue: thumb },
          width: { integerValue: String(numWidth) },
          height: { integerValue: String(numHeight) },
          uploadedBy: { stringValue: decoded.uid },
          uploadedByName: { stringValue: caller.displayName },
          uploadedAt: { stringValue: uploadedAt },
          takenBy: { stringValue: decoded.uid },
          takenByName: { stringValue: caller.displayName },
          takenAt: { stringValue: uploadedAt },
        },
      };

      const writeRes = await fetch(`${FIRESTORE_BASE}/workOrderPhotos`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(firestorePayload),
      });

      const writeText = await writeRes.text();
      let writeJson: any = {};
      try {
        writeJson = JSON.parse(writeText);
      } catch {
        // ignore
      }

      if (!writeRes.ok) {
        await setDriveFileTrashed(accessToken, uploadedFile.id, true).catch(() => {});
        const fsErr = writeJson?.error?.message || writeText.slice(0, 180);
        res.status(writeRes.status === 403 ? 403 : 500).json({
          error: `Lưu metadata ảnh vào Firestore thất bại (${writeRes.status}): ${fsErr}`,
        });
        return;
      }

      const savedDoc = parseFirestoreDoc(writeJson);
      console.log(
        `[Drive Checklist Photo] ${workOrder.code || workOrderId} | ${targetFileName} (${Math.round(
          jpegBuffer.length / 1024
        )}KB) -> ${folderPath} bởi ${caller.displayName}`
      );

      res.json({
        photo: savedDoc,
        folderPath,
      });
    } catch (err: any) {
      if (uploadedDriveId) {
        await setDriveFileTrashed(accessToken, uploadedDriveId, true).catch(() => {});
      }
      console.warn('[Drive Checklist Photo] Upload error:', err?.message || String(err));
      res.status(502).json({ error: err?.message || 'Lỗi tải ảnh checklist lên Google Drive.' });
    }
  }
);

app.get('/api/checklist-photos/file/:driveFileId', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const caller = await verifyAuthorizedReadCaller(decoded, idToken);
  if (!caller.approved) {
    res.status(caller.errorStatus || 403).json({ error: caller.errorMessage || 'Không có quyền xem ảnh.' });
    return;
  }

  const driveFileId = String(req.params.driveFileId || '').trim();
  const kind = String(req.query.kind || 'checklist').trim();
  const workOrderId = String(req.query.workOrderId || '').trim();
  const loanId = String(req.query.loanId || '').trim();

  if (kind === 'machine') {
    if (caller.role !== 'admin' && caller.role !== 'technician') {
      res.status(403).json({ error: 'Chỉ Quản trị viên hoặc Kỹ thuật viên mới được xem ảnh máy móc.' });
      return;
    }
    if (!driveFileId || !loanId) {
      res.status(400).json({ error: 'Thiếu driveFileId hoặc loanId.' });
      return;
    }
    const photosRes = await fetchMachinePhotosByLoanServer(loanId, idToken);
    if (photosRes.error) {
      res.status(photosRes.statusCode || 500).json({ error: `Không thể xác minh ảnh máy móc (${photosRes.error}).` });
      return;
    }
    const matchedMachinePhoto = photosRes.docs.find(
      (p: any) => p.kind === 'machine' && p.driveFileId === driveFileId
    );
    if (!matchedMachinePhoto) {
      res.status(404).json({ error: 'Không tìm thấy ảnh thuộc lượt mượn máy này.' });
      return;
    }
  } else {
    if (!driveFileId || !workOrderId) {
      res.status(400).json({ error: 'Thiếu driveFileId hoặc workOrderId.' });
      return;
    }

    // Verify caller can read this work order and that driveFileId belongs to it
    const workOrder = await fetchWorkOrder(workOrderId, idToken);
    if (!workOrder) {
      res.status(403).json({ error: 'Bạn không có quyền xem ảnh của công việc này.' });
      return;
    }

    const photosRes = await fetchWorkOrderPhotosServer(workOrderId, idToken);
    if (photosRes.error) {
      res.status(photosRes.statusCode || 500).json({ error: `Không thể xác minh ảnh (${photosRes.error}).` });
      return;
    }

    const matchedPhoto = photosRes.docs.find(
      (p: any) => p.storage === 'drive' && p.driveFileId === driveFileId
    );
    if (!matchedPhoto) {
      res.status(404).json({ error: 'Không tìm thấy ảnh thuộc công việc này.' });
      return;
    }
  }

  const tokenResult = await getAdminDriveAccessToken();
  if (!tokenResult.accessToken) {
    res.status(tokenResult.errorStatus || 503).json({ error: tokenResult.errorMessage });
    return;
  }

  try {
    const driveRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(driveFileId)}?alt=media`,
      {
        headers: { Authorization: `Bearer ${tokenResult.accessToken}` },
      }
    );

    if (!driveRes.ok) {
      res.status(driveRes.status === 404 ? 404 : 502).json({
        error:
          driveRes.status === 404
            ? 'Ảnh gốc không còn tồn tại trên Google Drive.'
            : `Không thể tải ảnh gốc từ Google Drive (HTTP ${driveRes.status}).`,
      });
      return;
    }

    const contentType = driveRes.headers.get('content-type') || 'image/jpeg';
    const arrayBuffer = await driveRes.arrayBuffer();
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(Buffer.from(arrayBuffer));
  } catch (err: any) {
    console.warn('[Drive Checklist Photo] Proxy error:', err?.message || String(err));
    res.status(502).json({ error: 'Lỗi tải ảnh gốc từ Google Drive.' });
  }
});

app.delete('/api/checklist-photos/:photoId', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const caller = await verifyApprovedDriveCaller(decoded, idToken);
  if (!caller.approved) {
    res.status(caller.errorStatus || 403).json({ error: caller.errorMessage || 'Không có quyền xóa ảnh.' });
    return;
  }

  const photoId = String(req.params.photoId || '').trim();
  const workOrderId = String(req.query.workOrderId || req.body?.workOrderId || '').trim();
  if (!photoId || !workOrderId) {
    res.status(400).json({ error: 'Thiếu photoId hoặc workOrderId.' });
    return;
  }

  const workOrder = await fetchWorkOrder(workOrderId, idToken);
  if (!workOrder) {
    res.status(403).json({ error: 'Không tìm thấy công việc hoặc bạn không có quyền truy cập.' });
    return;
  }
  if (isChecklistOrderLockedServer(workOrder)) {
    res.status(403).json({
      error: `Phiếu đang ở trạng thái "${workOrder.status}", chỉ xem ảnh, không thể xóa.`,
    });
    return;
  }
  if (!caller.isCallerAdmin && !(caller.role === 'technician' && isWorkOrderAssignedServer(workOrder, decoded.uid))) {
    res.status(403).json({
      error: 'Chỉ Quản trị viên hoặc Kỹ thuật viên được giao công việc mới được phép xóa ảnh.',
    });
    return;
  }

  const photoDoc = await fetchSinglePhotoServer(photoId, idToken);
  if (!photoDoc || photoDoc.workOrderId !== workOrderId) {
    res.status(404).json({ error: 'Không tìm thấy bản ghi ảnh trong công việc này.' });
    return;
  }

  if (!caller.isCallerAdmin && photoDoc.takenBy !== decoded.uid && photoDoc.uploadedBy !== decoded.uid) {
    res.status(403).json({
      error: 'Chỉ Quản trị viên hoặc người đã tải ảnh này mới có quyền xóa.',
    });
    return;
  }

  let accessToken = '';
  const hasDriveFile = photoDoc.storage === 'drive' && Boolean(photoDoc.driveFileId);
  let trashedDriveId = '';

  if (hasDriveFile) {
    const tokenResult = await getAdminDriveAccessToken();
    if (!tokenResult.accessToken) {
      res.status(tokenResult.errorStatus || 503).json({ error: tokenResult.errorMessage });
      return;
    }
    accessToken = tokenResult.accessToken;

    const trashRes = await setDriveFileTrashed(accessToken, String(photoDoc.driveFileId), true);
    if (!trashRes.ok) {
      res.status(502).json({
        error: `Không thể chuyển ảnh vào thùng rác Google Drive (${trashRes.error}).`,
      });
      return;
    }
    if (!trashRes.notFound) {
      trashedDriveId = String(photoDoc.driveFileId);
    }
  }

  const fsDeleteRes = await fetch(`${FIRESTORE_BASE}/workOrderPhotos/${encodeURIComponent(photoId)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (!fsDeleteRes.ok) {
    if (trashedDriveId && accessToken) {
      await setDriveFileTrashed(accessToken, trashedDriveId, false).catch(() => {});
    }
    const errText = await fsDeleteRes.text().catch(() => '');
    res.status(fsDeleteRes.status === 403 ? 403 : 500).json({
      error: `Xóa dữ liệu ảnh trong Firestore thất bại (${fsDeleteRes.status}): ${errText.slice(0, 150)}`,
    });
    return;
  }

  res.json({ success: true });
});

// -------------------------------------------------------------
// 8. DIAGNOSTIC: SERVER FIRESTORE ACCESS VIA ADC (ADMIN ONLY)
// -------------------------------------------------------------
function sanitizeDiagError(err: any): string {
  const raw =
    typeof err === 'string'
      ? err
      : err?.message || err?.code || String(err || 'Lỗi không xác định');
  return String(raw)
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/-----BEGIN[^-]+-----[\s\S]*?-----END[^-]+-----/g, '[PRIVATE_KEY_REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

async function verifyDiagAdminCaller(
  decoded: DecodedToken,
  idToken: string
): Promise<{ isAdmin: boolean; status?: number; error?: string }> {
  if (!decoded.email || decoded.email_verified !== true) {
    return {
      isAdmin: false,
      status: 403,
      error: 'Chỉ Quản trị viên (email đã xác minh) mới có quyền kiểm tra chẩn đoán máy chủ.',
    };
  }

  const callerEmail = decoded.email.toLowerCase().trim();
  const isRootAdmin = callerEmail === ROOT_ADMIN_EMAIL.toLowerCase();
  if (isRootAdmin) {
    return { isAdmin: true };
  }

  try {
    const allowRes = await fetch(
      `${FIRESTORE_BASE}/allowedUsers/${encodeURIComponent(callerEmail)}`,
      { headers: { Authorization: `Bearer ${idToken}` } }
    );
    if (!allowRes.ok) {
      return {
        isAdmin: false,
        status: 403,
        error: 'Chỉ Quản trị viên mới được phép thực hiện kiểm tra này.',
      };
    }
    const allowDoc = parseFirestoreDoc(await allowRes.json());
    if (!allowDoc || allowDoc.active !== true || allowDoc.role !== 'admin') {
      return {
        isAdmin: false,
        status: 403,
        error: 'Tài khoản không có quyền Quản trị viên đang hoạt động.',
      };
    }
  } catch {
    return {
      isAdmin: false,
      status: 403,
      error: 'Không thể xác minh quyền Quản trị viên.',
    };
  }

  return { isAdmin: true };
}

interface DiagStepResult {
  step: 'a' | 'b' | 'c' | 'd';
  title: string;
  status: 'success' | 'error' | 'info';
  message: string;
  details?: Record<string, any>;
}

app.post('/api/diag/server-firestore', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  const decoded = decodeAndValidateIdToken(authHeader);
  if (!decoded) {
    res.status(401).json({ error: 'Xác thực không hợp lệ. Vui lòng đăng nhập lại.' });
    return;
  }

  const idToken = authHeader!.substring(7).trim();
  const adminCheck = await verifyDiagAdminCaller(decoded, idToken);
  if (!adminCheck.isAdmin) {
    res.status(adminCheck.status || 403).json({ error: adminCheck.error || 'Không có quyền truy cập.' });
    return;
  }

  const steps: DiagStepResult[] = [];
  let adminDb: AdminFirestore | null = null;
  let stepAOk = false;
  let stepBOk = false;
  let stepCOk = false;

  // Bước a: Khởi tạo Firebase Admin SDK với ADC (không khóa thủ công) + đúng database ID có tên
  const DIAG_APP_NAME = 'diag-server-firestore';
  try {
    const existingApp: AdminApp | undefined = getAdminApps().find(
      (a) => a.name === DIAG_APP_NAME
    );
    const adminApp =
      existingApp ||
      initializeAdminApp(
        {
          credential: applicationDefault(),
          projectId: PROJECT_ID,
        },
        DIAG_APP_NAME
      );
    adminDb = getAdminFirestore(adminApp, FIRESTORE_DATABASE_ID);
    stepAOk = true;
    steps.push({
      step: 'a',
      title: 'Khởi tạo Firebase Admin SDK (ADC) & chọn Database có tên',
      status: 'success',
      message: `Đã khởi tạo Admin SDK (Application Default Credentials) cho project "${PROJECT_ID}" và database "${FIRESTORE_DATABASE_ID}".`,
    });
  } catch (err: any) {
    steps.push({
      step: 'a',
      title: 'Khởi tạo Firebase Admin SDK (ADC) & chọn Database có tên',
      status: 'error',
      message: `Lỗi khởi tạo Admin SDK: ${sanitizeDiagError(err)}`,
    });
  }

  // Bước b: Đếm số tài liệu trong collection workOrders bằng count aggregation
  if (!adminDb) {
    steps.push({
      step: 'b',
      title: 'Đếm số tài liệu trong collection workOrders',
      status: 'error',
      message: 'Không thực hiện được do bước (a) khởi tạo thất bại.',
    });
  } else {
    try {
      const countSnapshot = await adminDb.collection('workOrders').count().get();
      const workOrdersCount = Number(countSnapshot.data().count || 0);
      stepBOk = true;
      steps.push({
        step: 'b',
        title: 'Đếm số tài liệu trong collection workOrders',
        status: 'success',
        message: `Đếm thành công bằng quyền máy chủ: ${workOrdersCount} tài liệu trong workOrders.`,
        details: { workOrdersCount },
      });
    } catch (err: any) {
      steps.push({
        step: 'b',
        title: 'Đếm số tài liệu trong collection workOrders',
        status: 'error',
        message: `Lỗi đọc/đếm workOrders bằng quyền máy chủ: ${sanitizeDiagError(err)}`,
      });
    }
  }

  // Bước c: Đọc 1 tài liệu bất kỳ của collection locations, chỉ trả về số lượng trường
  if (!adminDb) {
    steps.push({
      step: 'c',
      title: 'Đọc 1 tài liệu từ collection locations (chỉ trả số lượng trường)',
      status: 'error',
      message: 'Không thực hiện được do bước (a) khởi tạo thất bại.',
    });
  } else {
    try {
      const locSnap = await adminDb.collection('locations').limit(1).get();
      stepCOk = true;
      if (locSnap.empty) {
        steps.push({
          step: 'c',
          title: 'Đọc 1 tài liệu từ collection locations (chỉ trả số lượng trường)',
          status: 'success',
          message: 'Truy vấn thành công nhưng collection locations hiện chưa có tài liệu (0 trường).',
          details: { docFound: false, fieldCount: 0 },
        });
      } else {
        const docData = locSnap.docs[0].data() || {};
        const fieldCount = Object.keys(docData).length;
        steps.push({
          step: 'c',
          title: 'Đọc 1 tài liệu từ collection locations (chỉ trả số lượng trường)',
          status: 'success',
          message: `Đọc thành công 1 tài liệu locations (số lượng trường: ${fieldCount}).`,
          details: { docFound: true, fieldCount },
        });
      }
    } catch (err: any) {
      steps.push({
        step: 'c',
        title: 'Đọc 1 tài liệu từ collection locations (chỉ trả số lượng trường)',
        status: 'error',
        message: `Lỗi đọc locations bằng quyền máy chủ: ${sanitizeDiagError(err)}`,
      });
    }
  }

  // Bước d: Nếu a hoặc b (hoặc c) lỗi, kiểm tra sự tồn tại biến môi trường (có/không) & kết nối Metadata Server
  if (!stepAOk || !stepBOk || !stepCOk) {
    const envNames = [
      'GOOGLE_APPLICATION_CREDENTIALS',
      'GOOGLE_CLOUD_PROJECT',
      'GCLOUD_PROJECT',
      'FIREBASE_CONFIG',
      'K_SERVICE',
      'K_REVISION',
      'CLOUD_RUN_JOB',
    ];
    const envVarsPresence: Record<string, 'có' | 'không'> = {};
    for (const name of envNames) {
      envVarsPresence[name] =
        typeof process.env[name] === 'string' && process.env[name]!.trim().length > 0
          ? 'có'
          : 'không';
    }

    let metadataReachable = false;
    let metadataStatusText = 'Không kết nối được';
    let serviceAccountExposed = 'không rõ';

    try {
      const metaRes = await fetch(
        'http://metadata.google.internal/computeMetadata/v1/project/project-id',
        {
          headers: { 'Metadata-Flavor': 'Google' },
          signal: AbortSignal.timeout(2000),
        }
      );
      metadataReachable = metaRes.ok;
      metadataStatusText = metaRes.ok
        ? `Kết nối được (HTTP ${metaRes.status})`
        : `Phản hồi HTTP ${metaRes.status}`;

      if (metaRes.ok) {
        try {
          const saRes = await fetch(
            'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/scopes',
            {
              headers: { 'Metadata-Flavor': 'Google' },
              signal: AbortSignal.timeout(1500),
            }
          );
          serviceAccountExposed = saRes.ok
            ? `có (HTTP ${saRes.status})`
            : `không (HTTP ${saRes.status})`;
        } catch (saErr: any) {
          serviceAccountExposed = `lỗi kiểm tra (${sanitizeDiagError(saErr)})`;
        }
      }
    } catch (metaErr: any) {
      metadataReachable = false;
      metadataStatusText = `Không kết nối được (${sanitizeDiagError(metaErr)})`;
    }

    steps.push({
      step: 'd',
      title: 'Kiểm tra biến môi trường & kết nối Metadata Server của Google',
      status: 'info',
      message: metadataReachable
        ? 'Máy chủ kết nối được Google Metadata Server; xem chi tiết biến môi trường (có/không) bên dưới.'
        : 'Máy chủ không kết nối được Google Metadata Server và thiếu chứng chỉ ADC.',
      details: {
        envVarsPresence,
        metadataServerReachable: metadataReachable,
        metadataServerStatus: metadataStatusText,
        defaultServiceAccountAvailable: serviceAccountExposed,
      },
    });
  }

  res.json({
    ok: stepAOk && stepBOk && stepCOk,
    projectId: PROJECT_ID,
    databaseId: FIRESTORE_DATABASE_ID,
    checkedAt: new Date().toISOString(),
    steps,
  });
});

// -------------------------------------------------------------
// VHMN READ-ONLY SUMMARY ENDPOINT (Google Apps Script / External Server)
// -------------------------------------------------------------
const VHMN_SUMMARY_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes
let vhmnSummaryCache: {
  docKeyHash: string;
  expiresAt: number;
  payload: { at: string; sites: any[] };
} | null = null;

function sanitizePlanStatusForVhmn(raw: any) {
  if (!raw || typeof raw !== 'object') return null;
  if (!raw.tenKeHoach && !raw.trangThaiKy) return null;
  return {
    tenKeHoach: String(raw.tenKeHoach || ''),
    hanKeTiep: String(raw.hanKeTiep || ''),
    trangThaiKy: String(raw.trangThaiKy || ''),
    tienDo: raw.tienDo === null || raw.tienDo === undefined ? null : String(raw.tienDo),
    soMucKhongDat: Number(raw.soMucKhongDat ?? 0) || 0,
    coMucKhanCap: Boolean(raw.coMucKhanCap),
  };
}

function sanitizeViecItemForVhmn(raw: any) {
  return {
    id: String(raw?.id || ''),
    ma: String(raw?.ma || ''),
    tieuDe: String(raw?.tieuDe || ''),
    uuTien: String(raw?.uuTien || 'trung bình'),
    trangThai: String(raw?.trangThai || ''),
    nguoiPhuTrach: String(raw?.nguoiPhuTrach || ''),
    ngayTao: String(raw?.ngayTao || ''),
    han: raw?.han ? String(raw.han) : null,
    ngayXong: raw?.ngayXong ? String(raw.ngayXong) : null,
  };
}

app.all('/api/vhmn/summary', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const expectedApiKey = (process.env.KT_API_KEY || '').trim();
  const summaryDocId = (process.env.KT_SUMMARY_DOC_ID || '').trim();

  if (!expectedApiKey || !summaryDocId) {
    return res.status(503).json({ error: 'not_configured' });
  }

  const rawHeader = req.headers['x-api-key'];
  const providedKey = typeof rawHeader === 'string' ? rawHeader : '';
  const expectedBuf = Buffer.from(expectedApiKey, 'utf8');
  const providedBuf = Buffer.from(providedKey, 'utf8');

  const isKeyValid =
    expectedBuf.length > 0 &&
    providedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(providedBuf, expectedBuf);

  if (!isKeyValid) {
    return res.status(401).json({ error: 'unauthorized' });
  }

  // Reject unsafe docId characters without logging the value
  if (!/^[A-Za-z0-9_-]{8,128}$/.test(summaryDocId)) {
    return res.status(502).json({ error: 'upstream' });
  }

  const docKeyHash = crypto.createHash('sha256').update(summaryDocId).digest('hex');
  const now = Date.now();
  if (
    vhmnSummaryCache &&
    vhmnSummaryCache.docKeyHash === docKeyHash &&
    now < vhmnSummaryCache.expiresAt
  ) {
    return res.status(200).json(vhmnSummaryCache.payload);
  }

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000);
    let fsRes: globalThis.Response;
    try {
      const firestoreDocUrl = `${FIRESTORE_BASE}/kyThuatTongHop/${encodeURIComponent(summaryDocId)}`;
      fsRes = await fetch(firestoreDocUrl, {
        method: 'GET',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!fsRes.ok) {
      console.error(`[VHMN Summary] Upstream HTTP status: ${fsRes.status}`);
      return res.status(502).json({ error: 'upstream' });
    }

    const rawJson = await fsRes.json();
    const parsedDoc = parseFirestoreDoc(rawJson);

    if (!parsedDoc || !parsedDoc.sites || typeof parsedDoc.sites !== 'object') {
      console.error('[VHMN Summary] Upstream document missing sites payload');
      return res.status(502).json({ error: 'upstream' });
    }

    const sites: any[] = [];
    for (const [siteKey, rawSiteVal] of Object.entries(parsedDoc.sites as Record<string, any>)) {
      if (!rawSiteVal || typeof rawSiteVal !== 'object') continue;
      const khuVuc = String(rawSiteVal.siteCode ?? siteKey ?? '').trim();
      if (!/^\d+$/.test(khuVuc)) continue;

      const rawViec = Array.isArray(rawSiteVal.viec) ? rawSiteVal.viec : [];
      const counts = rawSiteVal.counts && typeof rawSiteVal.counts === 'object' ? rawSiteVal.counts : {};

      // Fallback cho anToan nếu doc chưa sync lại sang schemaVersion 2
      let anToan = sanitizePlanStatusForVhmn(rawSiteVal.anToan);
      if (!anToan && rawSiteVal.ppm && typeof rawSiteVal.ppm === 'object') {
        const ppm = rawSiteVal.ppm;
        if (ppm.safetyPlanTitle || ppm.safetyState) {
          anToan = {
            tenKeHoach: String(ppm.safetyPlanTitle || ''),
            hanKeTiep: String(ppm.safetyNextDue || ''),
            trangThaiKy: String(ppm.safetyState || ''),
            tienDo: null,
            soMucKhongDat: Number(ppm.safetyFailCount ?? 0) || 0,
            coMucKhanCap: Boolean(ppm.safetyHasKC),
          };
        }
      }

      sites.push({
        khuVuc,
        tenKhuVuc: String(rawSiteVal.locationName || ''),
        dangMo:
          typeof rawSiteVal.dangMo === 'number'
            ? rawSiteVal.dangMo
            : Number(counts.dangMo ?? 0) || 0,
        quaHan:
          typeof rawSiteVal.quaHan === 'number'
            ? rawSiteVal.quaHan
            : Number(counts.quaHan ?? 0) || 0,
        choVatTu:
          typeof rawSiteVal.choVatTu === 'number'
            ? rawSiteVal.choVatTu
            : Number(counts.choVatTu ?? 0) || 0,
        choDuyet:
          typeof rawSiteVal.choDuyet === 'number'
            ? rawSiteVal.choDuyet
            : Number(counts.choDuyet ?? 0) || 0,
        xongTrongThang:
          typeof rawSiteVal.xongTrongThang === 'number' ? rawSiteVal.xongTrongThang : 0,
        viec: rawViec.map(sanitizeViecItemForVhmn),
        baoDuong: sanitizePlanStatusForVhmn(rawSiteVal.baoDuong),
        anToan,
      });
    }

    sites.sort((a, b) => Number(a.khuVuc) - Number(b.khuVuc));

    const payload = {
      at: String(parsedDoc.dataAt || parsedDoc.generatedAt || new Date().toISOString()),
      sites,
    };

    vhmnSummaryCache = {
      docKeyHash,
      expiresAt: now + VHMN_SUMMARY_CACHE_TTL_MS,
      payload,
    };

    return res.status(200).json(payload);
  } catch (err: any) {
    console.error('[VHMN Summary] Upstream fetch exception:', err?.name || 'Error');
    return res.status(502).json({ error: 'upstream' });
  }
});

// -------------------------------------------------------------
// VITE DEV SERVER / STATIC CLIENT SERVING
// -------------------------------------------------------------

async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';
  const port = 3000;

  if (isProduction) {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    // Mount Vite middleware in development
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`[Server] KT & CSVC server running at http://0.0.0.0:${port} (mode: ${isProduction ? 'prod' : 'dev'})`);
  });
}

startServer().catch((err) => {
  console.error('[Server] Fatal startup error:', err);
  process.exit(1);
});
