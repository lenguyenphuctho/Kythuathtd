import { doc, setDoc, deleteDoc, getDoc } from 'firebase/firestore';
import { db, auth, FIRESTORE_DATABASE_ID } from './firebase';

export const VAPID_PUBLIC_KEY = 'BIBFp_9-vJjW03Km299epOIHSMPrLqIUVm2tYBQJObkpbm76W_Y5jRm6I64xSilA4LqNS9UbULBBwiBmUccjlXk';

export interface PushStatus {
  isSupported: boolean;
  permission: NotificationPermission;
  isSubscribed: boolean;
  isIOS: boolean;
  isStandalone: boolean;
  needsIOSInstall: boolean;
  endpoint?: string;
  hasBrowserSubWithoutFirestore?: boolean;
  firestoreVerified?: boolean;
  firestoreError?: string;
  docId?: string;
}

/**
 * Convert a base64 string to a Uint8Array for Web Push applicationServerKey
 */
export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isIOS(): boolean {
  if (typeof window === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || 
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(display-mode: standalone)').matches || 
    Boolean((navigator as any).standalone);
}

export function isPushSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

/**
 * Generate a deterministic ID for a subscription endpoint
 */
export function getSubscriptionDocId(uid: string, endpoint: string): string {
  let hash = 0;
  for (let i = 0; i < endpoint.length; i++) {
    hash = ((hash << 5) - hash + endpoint.charCodeAt(i)) | 0;
  }
  const cleanHash = Math.abs(hash).toString(36);
  return `sub_${uid}_${cleanHash}`;
}

/**
 * Check the current Web Push subscription status of the device.
 * Trạng thái isSubscribed CHỈ ĐƯỢC TRUE khi subscription đã lưu thành công trên Firestore.
 */
export async function getPushSubscriptionStatus(user?: { uid: string }): Promise<PushStatus> {
  const supported = isPushSupported();
  const ios = isIOS();
  const standalone = isStandalone();
  const needsIOSInstall = ios && !standalone;

  if (!supported) {
    return {
      isSupported: false,
      permission: typeof Notification !== 'undefined' ? Notification.permission : 'default',
      isSubscribed: false,
      isIOS: ios,
      isStandalone: standalone,
      needsIOSInstall,
    };
  }

  const permission = Notification.permission;
  let isSubscribed = false;
  let endpoint: string | undefined;
  let hasBrowserSubWithoutFirestore = false;
  let firestoreVerified = false;
  let firestoreError: string | undefined;
  let docId: string | undefined;

  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (sub) {
      endpoint = sub.endpoint;
      const uid = user?.uid || auth.currentUser?.uid;

      if (uid) {
        docId = getSubscriptionDocId(uid, endpoint);
        try {
          const docSnap = await getDoc(doc(db, 'pushSubscriptions', docId));
          if (docSnap.exists()) {
            isSubscribed = true;
            firestoreVerified = true;
          } else {
            // Browser has subscription, but Firestore document is missing
            isSubscribed = false;
            hasBrowserSubWithoutFirestore = true;
          }
        } catch (fErr: any) {
          console.warn('[Push] Firestore check error:', fErr);
          firestoreError = fErr?.code === 'permission-denied'
            ? 'Bị từ chối quyền truy cập (permission-denied) trên Firestore.'
            : (fErr.message || 'Lỗi kiểm tra dữ liệu trên Firestore.');
          isSubscribed = false;
        }
      } else {
        // Not logged in yet
        isSubscribed = false;
      }
    }
  } catch (err: any) {
    console.warn('[Push] Error checking subscription:', err);
  }

  return {
    isSupported: true,
    permission,
    isSubscribed,
    isIOS: ios,
    isStandalone: standalone,
    needsIOSInstall,
    endpoint,
    hasBrowserSubWithoutFirestore,
    firestoreVerified,
    firestoreError,
    docId,
  };
}

/**
 * Subscribe the current device to Web Push and save to Firestore
 */
export async function subscribeDeviceToPush(user: {
  uid: string;
  email?: string | null;
  role?: string;
  locationIds?: string[];
}): Promise<{ success: boolean; error?: string; docId?: string }> {
  try {
    if (!isPushSupported()) {
      if (isIOS() && !isStandalone()) {
        return {
          success: false,
          error: 'Trên iPhone/iPad, bạn cần cài đặt ứng dụng vào Màn hình chính (Bấm nút Chia sẻ ⎋ > Thêm vào MH chính) để nhận thông báo.',
        };
      }
      return { success: false, error: 'Trình duyệt hiện tại không hỗ trợ Web Push Notification.' };
    }

    const currentAuthUser = auth.currentUser;
    if (!currentAuthUser) {
      return {
        success: false,
        error: 'Chưa xác thực người dùng. Vui lòng đăng nhập lại trước khi bật thông báo.',
      };
    }

    const effectiveUid = currentAuthUser.uid;
    const effectiveEmail = (currentAuthUser.email || user.email || '').toLowerCase();

    // 1. Request notification permission
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      return {
        success: false,
        error: 'Quyền thông báo chưa được cấp. Vui lòng cho phép quyền thông báo trong cài đặt trình duyệt của bạn.',
      };
    }

    // 2. Ensure Service Worker is ready
    const reg = await navigator.serviceWorker.ready;

    // 3. Subscribe or retrieve existing subscription
    let subscription = await reg.pushManager.getSubscription();
    if (!subscription) {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) as unknown as BufferSource,
      });
    }

    if (!subscription) {
      return { success: false, error: 'Không thể khởi tạo đăng ký Web Push trên thiết bị.' };
    }

    // 4. Save subscription metadata to Firestore pushSubscriptions collection
    const subJson = subscription.toJSON();
    const docId = getSubscriptionDocId(effectiveUid, subscription.endpoint);

    try {
      const subPayload: Record<string, any> = {
        id: docId,
        uid: effectiveUid,
        email: effectiveEmail,
        role: user.role || 'technician',
        endpoint: subscription.endpoint,
        subscription: JSON.stringify(subJson),
        userAgent: navigator.userAgent,
        platform: navigator.platform || '',
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      if (Array.isArray(user.locationIds)) {
        subPayload.locationIds = user.locationIds;
      }
      await setDoc(doc(db, 'pushSubscriptions', docId), subPayload, { merge: true });
    } catch (writeErr: any) {
      console.error('[Push] Firestore setDoc failed:', writeErr);
      if (writeErr?.code === 'permission-denied' || String(writeErr).includes('permission-denied')) {
        return {
          success: false,
          error: `Bị từ chối quyền ghi (permission-denied) vào collection pushSubscriptions trên database "${FIRESTORE_DATABASE_ID}". Vui lòng kiểm tra quyền đăng nhập hoặc Security Rules.`,
        };
      }
      return {
        success: false,
        error: `Lỗi ghi Firestore: ${writeErr?.message || 'Không thể lưu đăng ký'}`,
      };
    }

    // 5. Verification read-back
    try {
      const verifySnap = await getDoc(doc(db, 'pushSubscriptions', docId));
      if (!verifySnap.exists()) {
        return {
          success: false,
          error: 'Bản ghi đăng ký không thể xác minh trên Firestore sau khi lưu. Vui lòng bấm Thử lại.',
        };
      }
    } catch (readErr: any) {
      console.warn('[Push] Verification read-back error:', readErr);
    }

    return { success: true, docId };
  } catch (err: any) {
    console.error('[Push] Subscribe error:', err);
    let errMsg = err.message || 'Lỗi khi kích hoạt thông báo đẩy.';
    if (err?.code === 'permission-denied') {
      errMsg = `Bị từ chối quyền (permission-denied) vào cơ sở dữ liệu Firestore pushSubscriptions.`;
    }
    return { success: false, error: errMsg };
  }
}

/**
 * Unsubscribe the current device from Web Push
 */
export async function unsubscribeDeviceFromPush(user: { uid: string }): Promise<{ success: boolean; error?: string }> {
  try {
    if (!isPushSupported()) return { success: true };

    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.getSubscription();
    if (subscription) {
      const docId = getSubscriptionDocId(user.uid, subscription.endpoint);
      await subscription.unsubscribe();
      try {
        await deleteDoc(doc(db, 'pushSubscriptions', docId));
      } catch (e) {
        console.warn('[Push] Could not delete subscription doc:', e);
      }
    }
    return { success: true };
  } catch (err: any) {
    console.error('[Push] Unsubscribe error:', err);
    return { success: false, error: err.message || 'Lỗi khi hủy thông báo đẩy.' };
  }
}

/**
 * Non-blocking metadata sync (role / locationIds) for an existing device push subscription
 */
export async function syncPushSubscriptionMetadata(
  uid: string,
  meta: { role?: string; locationIds?: string[] }
): Promise<void> {
  try {
    if (!uid || !isPushSupported()) return;
    const reg = await navigator.serviceWorker.ready;
    const subscription = await reg.pushManager.getSubscription();
    if (!subscription) return;
    const docId = getSubscriptionDocId(uid, subscription.endpoint);
    const snap = await getDoc(doc(db, 'pushSubscriptions', docId));
    if (!snap.exists()) return;
    const updatePayload: Record<string, any> = {
      updatedAt: new Date().toISOString(),
    };
    if (meta.role) updatePayload.role = meta.role;
    if (Array.isArray(meta.locationIds)) updatePayload.locationIds = meta.locationIds;
    await setDoc(doc(db, 'pushSubscriptions', docId), updatePayload, { merge: true });
  } catch (err) {
    console.warn('[Push] Non-fatal subscription metadata sync note:', err);
  }
}

/**
 * Send a test push notification to this user's registered devices
 */
export async function sendTestPushNotification(currentEndpoint?: string): Promise<{ success: boolean; message?: string }> {
  try {
    const user = auth.currentUser;
    if (!user) {
      return { success: false, message: 'Bạn cần đăng nhập để gửi thông báo thử.' };
    }

    let endpoint = currentEndpoint;
    if (!endpoint && isPushSupported()) {
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          endpoint = sub.endpoint;
        }
      } catch (e) {
        // ignore
      }
    }

    const token = await user.getIdToken();
    const res = await fetch('/api/push/test', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ endpoint }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { success: false, message: data.error || 'Gửi thông báo thử thất bại.' };
    }

    return { success: true, message: data.message || `Đã gửi thông báo thử đến ${data.sentCount || 1} thiết bị.` };
  } catch (err: any) {
    return { success: false, message: err.message || 'Lỗi kết nối khi gửi thông báo thử.' };
  }
}

export type PushEventType =
  | 'new_request'
  | 'assigned'
  | 'status_changed'
  | 'comment'
  | 'pending_approval'
  | 'rework_requested'
  | 'approved'
  | 'photo_added'
  | 'material_added'
  | 'order_updated'
  | 'store_staff_pending'
  | 'store_staff_urgent'
  | 'machine_issue_reported'
  | 'toolkit_report_created'
  | 'toolkit_report_handled'
  | 'toolkit_check_opened'
  | 'toolkit_check_submitted'
  | 'toolkit_check_rework'
  | 'csvc_project_assigned'
  | 'csvc_milestone_completed'
  | 'scheduled_job_started'
  | 'ppm_scheduled'
  | 'ppm_started'
  | 'ppm_done'
  | 'ppm_upcoming';

/**
 * Dispatch a push event after a Firestore mutation succeeds.
 * Non-blocking: failures will never interfere with the primary user flow.
 */
export function triggerPushNotification(
  event: PushEventType,
  workOrderId: string,
  extra?: {
    actorName?: string;
    comment?: string;
    reason?: string;
    newStatus?: string;
    changes?: string;
    materialName?: string;
    [key: string]: any;
  }
): void {
  // Run asynchronously without awaiting in callers
  (async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();

      const mergedExtra = {
        actorName: user.displayName || user.email?.split('@')[0] || 'Thành viên',
        ...extra,
      };

      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);

      const res = await fetch('/api/push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          event,
          workOrderId,
          extra: mergedExtra,
        }),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!res.ok) {
        const errorText = await res.text().catch(() => '');
        console.warn(`[Push] Event "${event}" dispatch warning (status ${res.status}):`, errorText);
      }
    } catch (err) {
      // Non-fatal, log as warning
      console.warn(`[Push] Non-blocking push event "${event}" failed:`, err);
    }
  })();
}

/**
 * Gửi thông báo đẩy tới Admin khi kỹ thuật viên trả máy dùng chung với tình trạng Hỏng hoặc Mất.
 */
export function triggerMachineIssuePushNotification(params: {
  machineId: string;
  machineName: string;
  assetCode?: string;
  conditionAfter: 'Hỏng' | 'Mất';
  noteAfter?: string;
  actorName?: string;
}): void {
  triggerPushNotification('machine_issue_reported', params.machineId, {
    actorName: params.actorName,
    machineName: params.machineName,
    assetCode: params.assetCode || '',
    conditionAfter: params.conditionAfter,
    noteAfter: params.noteAfter || '',
  });
}

/**
 * Gửi thông báo đẩy tới Admin khi kỹ thuật viên gửi báo cáo bộ đồ nghề cá nhân.
 */
export function triggerToolKitReportCreatedPush(params: {
  reportId: string;
  kitId: string;
  itemNo: number;
  itemName: string;
  kind: 'hỏng' | 'mất' | 'đã mua bổ sung';
  note?: string;
  actorName?: string;
}): void {
  triggerPushNotification('toolkit_report_created', params.reportId, {
    actorName: params.actorName,
    kitId: params.kitId,
    itemNo: params.itemNo,
    itemName: params.itemName,
    kind: params.kind,
    note: params.note || '',
  });
}

/**
 * Gửi thông báo đẩy tới Kỹ thuật viên khi Admin xử lý hoặc từ chối báo cáo đồ nghề.
 */
export function triggerToolKitReportHandledPush(params: {
  reportId: string;
  kitId: string;
  technicianId: string;
  itemNo: number;
  itemName: string;
  kind: 'hỏng' | 'mất' | 'đã mua bổ sung';
  decision: 'Đã xử lý' | 'Từ chối';
  adminNote?: string;
  actorName?: string;
}): void {
  triggerPushNotification('toolkit_report_handled', params.reportId, {
    actorName: params.actorName,
    kitId: params.kitId,
    technicianId: params.technicianId,
    itemNo: params.itemNo,
    itemName: params.itemName,
    kind: params.kind,
    decision: params.decision,
    adminNote: params.adminNote || '',
  });
}

/**
 * Gửi thông báo đẩy tới các kỹ thuật viên được tạo phiếu kiểm kê mới khi Admin mở đợt kiểm kê.
 */
export function triggerToolKitCheckOpenedPush(params: {
  periodId: string;
  periodLabel: string;
  windowEnd: string;
  recipientUids: string[];
  actorName?: string;
}): void {
  if (!params.recipientUids || params.recipientUids.length === 0) return;
  triggerPushNotification('toolkit_check_opened', params.periodId, {
    actorName: params.actorName,
    periodId: params.periodId,
    periodLabel: params.periodLabel,
    windowEnd: params.windowEnd,
    recipientUids: params.recipientUids,
  });
}

/**
 * Gửi thông báo đẩy tới Admin khi kỹ thuật viên nộp phiếu kiểm kê.
 */
export function triggerToolKitCheckSubmittedPush(params: {
  checkId: string;
  periodLabel: string;
  technicianName: string;
  actorName?: string;
}): void {
  triggerPushNotification('toolkit_check_submitted', params.checkId, {
    actorName: params.actorName,
    periodLabel: params.periodLabel,
    technicianName: params.technicianName,
  });
}

/**
 * Gửi thông báo đẩy tới Kỹ thuật viên khi Admin yêu cầu làm lại phiếu kiểm kê.
 */
export function triggerToolKitCheckReworkPush(params: {
  checkId: string;
  periodLabel: string;
  technicianId: string;
  adminNote: string;
  actorName?: string;
}): void {
  triggerPushNotification('toolkit_check_rework', params.checkId, {
    actorName: params.actorName,
    periodLabel: params.periodLabel,
    technicianId: params.technicianId,
    adminNote: params.adminNote,
  });
}

/**
 * Gửi thông báo đẩy tới các kỹ thuật viên được phân công dự án CSVC.
 */
export function triggerCsvcProjectAssignedPush(params: {
  projectId: string;
  projectTitle: string;
  locationName: string;
  plannedEnd?: string;
  recipientUids: string[];
  actorName?: string;
}): void {
  if (!params.recipientUids || params.recipientUids.length === 0) return;
  triggerPushNotification('csvc_project_assigned', params.projectId, {
    actorName: params.actorName,
    projectTitle: params.projectTitle,
    locationName: params.locationName,
    plannedEnd: params.plannedEnd || '',
    recipientUids: params.recipientUids,
  });
}

/**
 * Gửi thông báo đẩy tới Admin khi kỹ thuật viên hoàn thành một mốc của dự án CSVC.
 */
export function triggerCsvcMilestoneCompletedPush(params: {
  projectId: string;
  projectTitle: string;
  milestoneTitle: string;
  locationName?: string;
  actorName?: string;
}): void {
  triggerPushNotification('csvc_milestone_completed', params.projectId, {
    actorName: params.actorName,
    projectTitle: params.projectTitle,
    milestoneTitle: params.milestoneTitle,
    locationName: params.locationName || '',
  });
}

/**
 * Gửi thông báo đẩy best-effort cho người phụ trách khi việc hẹn trước đến ngày bắt đầu.
 * Trả về true nếu gọi API thành công (để đánh dấu startNotifiedAt), false nếu lỗi mạng/xác thực.
 */
export async function sendScheduledJobStartedPush(params: {
  workOrderId: string;
  workOrderCode?: string;
  workOrderTitle: string;
  locationName?: string;
  priority?: string;
  assigneeId?: string;
  assigneeName?: string;
  assigneeType?: string;
  assigneeIds?: string[];
  actorName?: string;
}): Promise<boolean> {
  try {
    const user = auth.currentUser;
    if (!user) return false;
    const token = await user.getIdToken();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const res = await fetch('/api/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        event: 'scheduled_job_started',
        workOrderId: params.workOrderId,
        extra: {
          actorName: params.actorName || user.displayName || user.email?.split('@')[0] || 'Quản trị',
          workOrderCode: params.workOrderCode || '',
          workOrderTitle: params.workOrderTitle,
          locationName: params.locationName || '',
          priority: params.priority || 'trung_binh',
          assigneeId: params.assigneeId || '',
          assigneeName: params.assigneeName || '',
          assigneeType: params.assigneeType || '',
          assigneeIds: params.assigneeIds || [],
        },
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    if (!res.ok) {
      console.warn(`[Push] scheduled_job_started warning (status ${res.status})`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[Push] scheduled_job_started failed:', err);
    return false;
  }
}

/**
 * Gửi thông báo đẩy tới Cửa hàng trưởng khi có lịch bảo dưỡng / an toàn định kỳ mới được lập cho cơ sở.
 */
export function triggerPpmScheduledPush(params: {
  workOrderId: string;
  workOrderCode?: string;
  workOrderTitle?: string;
  locationId: string;
  locationName?: string;
  planType?: 'maintenance' | 'safety';
  dueDate?: string;
  actorName?: string;
}): void {
  if (!params.locationId) return;
  triggerPushNotification('ppm_scheduled', params.workOrderId, {
    actorName: params.actorName,
    workOrderCode: params.workOrderCode || '',
    workOrderTitle: params.workOrderTitle || '',
    locationId: params.locationId,
    locationName: params.locationName || '',
    planType: params.planType === 'safety' ? 'safety' : 'maintenance',
    dueDate: params.dueDate || '',
  });
}

/**
 * Gửi thông báo đẩy tới Cửa hàng trưởng khi kỹ thuật bắt đầu thực hiện việc bảo dưỡng / an toàn định kỳ.
 */
export function triggerPpmStartedPush(params: {
  workOrderId: string;
  workOrderCode?: string;
  workOrderTitle?: string;
  locationId: string;
  locationName?: string;
  planType?: 'maintenance' | 'safety';
  actorName?: string;
}): void {
  if (!params.locationId) return;
  triggerPushNotification('ppm_started', params.workOrderId, {
    actorName: params.actorName,
    workOrderCode: params.workOrderCode || '',
    workOrderTitle: params.workOrderTitle || '',
    locationId: params.locationId,
    locationName: params.locationName || '',
    planType: params.planType === 'safety' ? 'safety' : 'maintenance',
  });
}

/**
 * Gửi thông báo đẩy tới Cửa hàng trưởng khi việc bảo dưỡng / an toàn định kỳ hoàn thành.
 */
export function triggerPpmDonePush(params: {
  workOrderId: string;
  workOrderCode?: string;
  workOrderTitle?: string;
  locationId: string;
  locationName?: string;
  planType?: 'maintenance' | 'safety';
  hasChecklistSummary?: boolean;
  failCount?: number;
  actorName?: string;
}): void {
  if (!params.locationId) return;
  triggerPushNotification('ppm_done', params.workOrderId, {
    actorName: params.actorName,
    workOrderCode: params.workOrderCode || '',
    workOrderTitle: params.workOrderTitle || '',
    locationId: params.locationId,
    locationName: params.locationName || '',
    planType: params.planType === 'safety' ? 'safety' : 'maintenance',
    hasChecklistSummary: Boolean(params.hasChecklistSummary),
    failCount: typeof params.failCount === 'number' ? params.failCount : 0,
  });
}

/**
 * Gửi thông báo đẩy best-effort (chạy từ trình duyệt Admin) tới Cửa hàng trưởng
 * khi kế hoạch bảo dưỡng / an toàn sắp đến hạn trong 3 ngày tới.
 * Trả về true nếu gọi /api/push thành công (để đánh dấu upcomingNotifiedFor).
 */
export async function sendPpmUpcomingPush(params: {
  planId: string;
  planTitle: string;
  locationId: string;
  locationName?: string;
  planType?: 'maintenance' | 'safety';
  nextDue: string;
  actorName?: string;
}): Promise<boolean> {
  if (!params.locationId || !params.planId) return false;
  try {
    const user = auth.currentUser;
    if (!user) return false;
    const token = await user.getIdToken();

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const res = await fetch('/api/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        event: 'ppm_upcoming',
        workOrderId: params.planId,
        extra: {
          actorName: params.actorName || user.displayName || user.email?.split('@')[0] || 'Hệ thống',
          planTitle: params.planTitle,
          locationId: params.locationId,
          locationName: params.locationName || '',
          planType: params.planType === 'safety' ? 'safety' : 'maintenance',
          nextDue: params.nextDue,
        },
      }),
      signal: controller.signal,
    });

    clearTimeout(timeoutId);
    if (!res.ok) {
      console.warn(`[Push] ppm_upcoming warning (status ${res.status})`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('[Push] ppm_upcoming failed:', err);
    return false;
  }
}

