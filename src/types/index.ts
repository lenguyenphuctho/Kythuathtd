export type UserRole = 'admin' | 'technician' | 'requester' | 'viewer' | 'storeStaff';

export const ROOT_ADMIN_EMAIL = 'lenguyenphuctho@gmail.com';
export const ALLOWED_COMPANY_DOMAIN = '@goathgame.com.vn';

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccessRequest {
  id: string; // lowercase email
  email: string;
  name: string;
  photoURL?: string | null;
  requestedAt: string;
  status: AccessRequestStatus;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  assignedRole?: UserRole | null;
}

export interface AllowedUser {
  email: string;
  name: string;
  role: UserRole;
  active: boolean;
  addedBy: string;
  addedAt: string;
  lastLoginAt: string | null;
  locationIds?: string[];
  staffLocationId?: string;
}

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  role: UserRole;
  disabled?: boolean;
  createdAt: string;
  locationIds?: string[];
  staffLocationId?: string;
}

export interface LocationItem {
  id: string;
  name: string;
  parentId?: string | null;
  description?: string;
  createdAt: string;
}

export type EquipmentStatus = 'active' | 'maintenance' | 'broken' | 'retired';

export interface EquipmentItem {
  id: string;
  code: string;
  name: string;
  category: string;
  locationId: string;
  status: EquipmentStatus;
  purchaseDate?: string;
  notes?: string;
  createdAt: string;
}

export type WorkOrderPriority = 'thap' | 'trung_binh' | 'cao' | 'khan_cap';

export type WorkOrderStatus =
  | 'Chờ CHT xác nhận'
  | 'Mới'
  | 'Đã duyệt'
  | 'Đang xử lý'
  | 'Chờ vật tư'
  | 'Chờ duyệt'
  | 'Hoàn thành'
  | 'Đã đóng'
  | 'Cửa hàng tự xử lý'
  | 'Cửa hàng đã xử lý'
  | 'Cửa hàng từ chối'
  | 'Đã hủy';

export type WorkOrderSource = 'request' | 'internal';
export type WorkOrderType =
  | 'repair'
  | 'planned_repair'
  | 'maintenance'
  | 'electrical'
  | 'inspection'
  | 'installation';

export function isRepairWorkOrderType(orderType?: WorkOrderType | string): boolean {
  return orderType === 'repair' || orderType === 'planned_repair';
}

export function getWorkOrderTypeLabel(orderType?: WorkOrderType | string): string {
  switch (orderType) {
    case 'planned_repair':
      return 'Sửa chữa thường (Có kế hoạch)';
    case 'maintenance':
      return 'Bảo dưỡng định kỳ';
    case 'electrical':
      return 'Sự cố hệ thống điện';
    case 'inspection':
      return 'Kiểm tra / Giám định';
    case 'installation':
      return 'Lắp đặt mới';
    case 'repair':
    default:
      return 'Sửa chữa sự cố';
  }
}

export interface ChecklistResultItem {
  text: string;
  done: boolean;
  note?: string;
}

export interface TemplateChecklistResultEntry {
  result?: 'pass' | 'fail';
  severity?: SafetySeverityCode;
  reason?: string;
  value?: string;
  note?: string;
  updatedAt?: string;
}

export interface TemplateChecklistSummary {
  passCount: number;
  failCount: number;
  hasKC: boolean;
  submittedAt: string;
}

export interface WorkOrderNotificationRecord {
  id: string;
  sentAt: string;
  sentBy: string;
  sentByName: string;
  type:
    | 'assign'
    | 'remind'
    | 'pending_approval'
    | 'rework_requested'
    | 'approved'
    | 'store_staff_pending'
    | 'store_staff_urgent';
  recipientName: string;
}

export type WorkOrderRequestOrigin = 'KTV tự tạo' | 'Cửa hàng yêu cầu' | 'Chưa phân loại';
export type WorkOrderAssigneeType = 'single' | 'multiple' | 'team';

export interface WorkOrder {
  id: string;
  code: string; // e.g. CV-2026-0001
  source: WorkOrderSource;
  orderType?: WorkOrderType;
  title: string;
  description: string;
  priority: WorkOrderPriority;
  status: WorkOrderStatus;
  equipmentId?: string;
  electricalAssetId?: string;
  locationId: string;
  requesterId: string;
  requesterName: string;
  requesterEmail?: string;
  assigneeId?: string;
  assigneeName?: string;
  assignedAt?: string | null;
  acknowledged?: boolean;
  acknowledgedAt?: string | null;
  acknowledgedBy?: string | null;
  acknowledgedByName?: string | null;
  notificationHistory?: WorkOrderNotificationRecord[];
  startDate?: string; // yyyy-mm-dd (Asia/Ho_Chi_Minh), dùng cho việc hẹn trước / xếp tháng
  startNotifiedAt?: string; // ISO timestamp khi đã gửi thông báo đẩy vào ngày bắt đầu
  dueDate?: string;
  createdAt: string;
  completedAt?: string;
  closedAt?: string;
  laborCost?: number;
  externalCost?: number;
  costNote?: string;
  planId?: string; // For preventive maintenance or safety checklist
  planType?: MaintenancePlanType;
  checklistResults?: ChecklistResultItem[] | Record<string, TemplateChecklistResultEntry>;
  checklistSnapshot?: PpmTemplateItem[];
  checklistSummary?: TemplateChecklistSummary;
  templateVersion?: number;
  selfCreated?: boolean;
  createdBy?: string;
  canceledReason?: string;
  driveFolderUrl?: string;
  driveSavedAt?: string;
  driveSavedBy?: string;

  // New optional fields for Request Origin & Multi-assignee
  requestOrigin?: WorkOrderRequestOrigin;
  requestingStoreId?: string;
  requestingStoreName?: string;
  requesterNote?: string;
  assigneeType?: WorkOrderAssigneeType;
  assigneeIds?: string[];

  // Optional fields for Store Staff & CHT Triage / Self-handle flow
  createdByRole?: UserRole;
  reportedByName?: string;
  isUrgent?: boolean;
  triageBy?: string;
  triageByName?: string;
  triageAt?: string;
  triageNote?: string;
  selfHandleNote?: string;
  selfHandledAt?: string;
  selfHandledBy?: string;
  selfHandledByName?: string;

  // Optional fields for Submission & Approval workflow
  submittedAt?: string;
  submittedBy?: string;
  submittedByName?: string;
  approvedBy?: string;
  approvedByName?: string;
  approvedAt?: string;
  approvalNote?: string;
  updatedAt?: string;
}

/**
 * Kiểm tra công việc đã hoàn thành hay chưa (bao gồm cả trạng thái cũ 'Đã đóng')
 */
export function isWorkOrderCompleted(woOrStatus?: { status?: string } | string | null): boolean {
  if (!woOrStatus) return false;
  const status = typeof woOrStatus === 'string' ? woOrStatus : woOrStatus.status;
  return status === 'Hoàn thành' || status === 'Đã đóng';
}

/**
 * Chuẩn hóa trạng thái hiển thị cũ (GIỮ NGUYÊN cho ktSummaryService / web VHMN).
 */
export function getDisplayStatus(status?: WorkOrderStatus | string | null): WorkOrderStatus {
  if (!status) return 'Mới';
  if (status === 'Đã đóng') return 'Hoàn thành';
  if (status === 'Cửa hàng đang tự xử lý') return 'Cửa hàng tự xử lý';
  if (status === 'Bị từ chối') return 'Cửa hàng từ chối';
  return status as WorkOrderStatus;
}

/**
 * BẢNG TÊN HIỂN THỊ DÙNG CHUNG (giá trị lưu Firestore -> chữ hiển thị trên giao diện / PDF / thông báo).
 * KHÔNG đổi giá trị lưu Firestore hay JSON gửi web VHMN.
 */
export const WORK_ORDER_STATUS_LABELS: Record<string, string> = {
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
  // Trạng thái cũ / tương thích ngược (giữ nguyên tên hoặc ánh xạ chuẩn, không sửa dữ liệu cũ)
  'Đã duyệt': 'Đã duyệt',
  'Cửa hàng đang tự xử lý': 'Cửa hàng tự xử lý',
  'Bị từ chối': 'Cửa hàng từ chối',
};

/**
 * Lấy chữ hiển thị thống nhất từ bảng dùng chung.
 * Trạng thái nào chưa có trong bảng (ví dụ 'Đã đóng' hoặc giá trị lạ) -> trả nguyên giá trị lưu, không lỗi.
 */
export function getWorkOrderStatusLabel(status?: WorkOrderStatus | string | null): string {
  if (!status) return '';
  return WORK_ORDER_STATUS_LABELS[status] ?? String(status);
}

/**
 * Các trạng thái thuộc phạm vi cửa hàng / đã dừng, KHÔNG hiển thị cho Kỹ thuật viên
 */
export const STORE_NON_TECH_STATUSES: readonly string[] = [
  'Chờ CHT xác nhận',
  'Cửa hàng tự xử lý',
  'Cửa hàng đã xử lý',
  'Cửa hàng từ chối',
  'Đã hủy',
  // Tương thích dữ liệu cũ nếu có
  'Cửa hàng đang tự xử lý',
  'Bị từ chối',
];

export function isStoreNonTechStatus(status?: string | null): boolean {
  if (!status) return false;
  return STORE_NON_TECH_STATUSES.includes(status);
}

/**
 * Các trạng thái kết thúc tại cửa hàng (không còn mở, không tính quá hạn)
 */
export const STORE_TERMINAL_STATUSES: readonly string[] = [
  'Cửa hàng đã xử lý',
  'Cửa hàng từ chối',
  'Đã hủy',
  'Bị từ chối',
];

export function isStoreTerminalStatus(status?: string | null): boolean {
  if (!status) return false;
  return STORE_TERMINAL_STATUSES.includes(status);
}

/**
 * Xử lý nguồn công việc cho cả công việc mới và công việc cũ:
 * - Nếu có requestOrigin: trả về giá trị đó
 * - Nếu việc cũ: selfCreated = true -> 'KTV tự tạo'; source = 'request' -> 'Cửa hàng yêu cầu'; còn lại 'Chưa phân loại'
 */
export function getWorkOrderOrigin(wo: WorkOrder): WorkOrderRequestOrigin {
  if (wo.requestOrigin === 'KTV tự tạo' || wo.requestOrigin === 'Cửa hàng yêu cầu') {
    return wo.requestOrigin;
  }
  if (wo.selfCreated) {
    return 'KTV tự tạo';
  }
  if (wo.source === 'request') {
    return 'Cửa hàng yêu cầu';
  }
  return 'Chưa phân loại';
}

/**
 * Xác định thông tin người có thẩm quyền duyệt công việc khi ở trạng thái 'Chờ duyệt'
 */
export function getWorkOrderApproverInfo(wo: WorkOrder): {
  type: 'admin' | 'requester';
  label: string;
  badgeText: string;
} {
  const origin = getWorkOrderOrigin(wo);
  if (origin === 'KTV tự tạo' || wo.selfCreated) {
    return {
      type: 'admin',
      label: 'Trưởng nhóm / Admin',
      badgeText: 'Chờ Trưởng nhóm / Admin nghiệm thu',
    };
  }
  const requesterLabel = wo.requesterName?.trim() || 'Người yêu cầu';
  return {
    type: 'requester',
    label: requesterLabel,
    badgeText: `Chờ ${requesterLabel} nghiệm thu`,
  };
}

/**
 * Kiểm tra người dùng hiện tại có quyền duyệt / yêu cầu làm lại công việc hay không:
 * - Admin luôn có quyền duyệt mọi công việc
 * - Việc không phải 'KTV tự tạo' (cửa hàng yêu cầu / người tạo khác): người tạo (requesterId) có quyền duyệt
 */
export function canUserApproveWorkOrder(
  wo: WorkOrder,
  user?: { uid?: string; role?: UserRole } | null
): boolean {
  if (!user?.uid) return false;
  if (user.role === 'admin') return true;
  const origin = getWorkOrderOrigin(wo);
  if (origin === 'KTV tự tạo' || wo.selfCreated) return false;
  return Boolean(wo.requesterId && wo.requesterId === user.uid);
}

export interface AssignableStaff {
  uid?: string;
  email: string;
  displayName: string;
  photoURL?: string | null;
  role: UserRole;
  hasLoggedIn: boolean;
}

/**
 * Trả về vai trò hiệu lực của một user dựa trên allowedUsers (nguồn chuẩn) nếu có, ngược lại lấy từ users.
 */
export function getEffectiveUserRole(
  user: UserProfile,
  allowedUsers?: AllowedUser[]
): UserRole {
  const emailLower = user.email.toLowerCase().trim();
  if (emailLower === ROOT_ADMIN_EMAIL.toLowerCase()) {
    return 'admin';
  }
  if (allowedUsers && allowedUsers.length > 0) {
    const allowed = allowedUsers.find((a) => a.email.toLowerCase().trim() === emailLower);
    if (allowed) {
      return allowed.role;
    }
  }
  return user.role;
}

/**
 * Lọc danh sách nhân sự kỹ thuật/admin còn hoạt động, ưu tiên nguồn chuẩn allowedUsers nếu có.
 */
export function getEffectiveTechnicians(
  users: UserProfile[],
  allowedUsers?: AllowedUser[]
): UserProfile[] {
  const rootEmailLower = ROOT_ADMIN_EMAIL.toLowerCase();

  if (allowedUsers && allowedUsers.length > 0) {
    const allowedMap = new Map<string, AllowedUser>();
    allowedUsers.forEach((a) => {
      allowedMap.set(a.email.toLowerCase().trim(), a);
    });

    return users
      .filter((u) => {
        const emailLower = u.email.toLowerCase().trim();
        if (emailLower === rootEmailLower) return true;
        const allowed = allowedMap.get(emailLower);
        if (!allowed) return false;
        return allowed.active !== false && (allowed.role === 'technician' || allowed.role === 'admin');
      })
      .map((u) => {
        const emailLower = u.email.toLowerCase().trim();
        const allowed = allowedMap.get(emailLower);
        const effectiveRole: UserRole =
          emailLower === rootEmailLower ? 'admin' : allowed?.role || u.role;
        return {
          ...u,
          role: effectiveRole,
          disabled: emailLower === rootEmailLower ? false : allowed ? allowed.active === false : u.disabled,
        };
      });
  }

  return users.filter(
    (u) =>
      !u.disabled &&
      (u.role === 'technician' ||
        u.role === 'admin' ||
        u.email.toLowerCase().trim() === rootEmailLower)
  );
}

/**
 * Kiểm tra công việc có đang giao cho người hiện mang vai trò viewer hoặc requester không.
 * Giữ nguyên dữ liệu cũ, dùng để hiển thị cảnh báo "Người này không còn vai trò kỹ thuật".
 */
export function hasNonTechnicalAssignee(
  wo: WorkOrder,
  users?: UserProfile[],
  allowedUsers?: AllowedUser[]
): boolean {
  if (!wo || wo.assigneeType === 'team' || !users || users.length === 0) {
    return false;
  }

  const assignedIds =
    wo.assigneeType === 'multiple' && wo.assigneeIds && wo.assigneeIds.length > 0
      ? wo.assigneeIds
      : wo.assigneeId
      ? [wo.assigneeId]
      : [];

  if (assignedIds.length === 0) return false;

  return assignedIds.some((uid) => {
    const matchedUser = users.find((u) => u.uid === uid);
    if (!matchedUser) return false;
    const effectiveRole = getEffectiveUserRole(matchedUser, allowedUsers);
    return effectiveRole === 'viewer' || effectiveRole === 'requester' || effectiveRole === 'storeStaff';
  });
}

/**
 * Danh sách người có thể giao việc: Lấy vai trò từ allowedUsers (nguồn chuẩn), không từ users.
 * Chỉ hiện người có active == true và vai trò là technician hoặc admin (admin cũng làm kỹ thuật).
 * Không hiện viewer và requester.
 */
export function getAssignableStaffList(
  users: UserProfile[],
  allowedUsers?: AllowedUser[]
): AssignableStaff[] {
  const result: AssignableStaff[] = [];
  const processedEmails = new Set<string>();
  const rootEmailLower = ROOT_ADMIN_EMAIL.toLowerCase();

  if (allowedUsers && allowedUsers.length > 0) {
    const allowedMap = new Map<string, AllowedUser>();
    for (const a of allowedUsers) {
      allowedMap.set(a.email.toLowerCase().trim(), a);
    }

    for (const allowed of allowedUsers) {
      const emailLower = allowed.email.toLowerCase().trim();
      const effectiveRole: UserRole = emailLower === rootEmailLower ? 'admin' : allowed.role;
      const isActive = emailLower === rootEmailLower ? true : allowed.active === true;

      if (!isActive || (effectiveRole !== 'technician' && effectiveRole !== 'admin')) {
        continue;
      }

      processedEmails.add(emailLower);
      const matchedUser =
        users.find((u) => u.email.toLowerCase().trim() === emailLower && !u.disabled) ||
        users.find((u) => u.email.toLowerCase().trim() === emailLower);

      if (matchedUser) {
        result.push({
          uid: matchedUser.uid,
          email: matchedUser.email,
          displayName: matchedUser.displayName || allowed.name || matchedUser.email,
          photoURL: matchedUser.photoURL,
          role: effectiveRole,
          hasLoggedIn: true,
        });
      } else {
        result.push({
          uid: undefined,
          email: allowed.email,
          displayName: allowed.name || allowed.email,
          photoURL: undefined,
          role: effectiveRole,
          hasLoggedIn: false,
        });
      }
    }

    // Đảm bảo ngoại lệ Admin gốc luôn có mặt kể cả khi chưa có bản ghi trong allowedUsers
    if (!allowedMap.has(rootEmailLower)) {
      const rootUser = users.find((u) => u.email.toLowerCase().trim() === rootEmailLower && !u.disabled);
      if (rootUser) {
        processedEmails.add(rootEmailLower);
        result.push({
          uid: rootUser.uid,
          email: rootUser.email,
          displayName: rootUser.displayName || rootUser.email,
          photoURL: rootUser.photoURL,
          role: 'admin',
          hasLoggedIn: true,
        });
      }
    }
  } else {
    // Fallback khi gọi từ tài khoản không phải admin (không đọc được toàn bộ allowedUsers)
    for (const user of users) {
      const emailLower = user.email.toLowerCase().trim();
      const isRoot = emailLower === rootEmailLower;
      if (!processedEmails.has(emailLower) && !user.disabled && (isRoot || user.role === 'technician' || user.role === 'admin')) {
        processedEmails.add(emailLower);
        result.push({
          uid: user.uid,
          email: user.email,
          displayName: user.displayName || user.email,
          photoURL: user.photoURL,
          role: isRoot ? 'admin' : user.role,
          hasLoggedIn: true,
        });
      }
    }
  }

  // Sắp xếp: người đã đăng nhập lên trước, sau đó theo tên alphabet tiếng Việt
  return result.sort((a, b) => {
    if (a.hasLoggedIn !== b.hasLoggedIn) {
      return a.hasLoggedIn ? -1 : 1;
    }
    return a.displayName.localeCompare(b.displayName, 'vi');
  });
}

/**
 * Hiển thị tên người phụ trách cho mọi trường hợp (đơn lẻ, nhiều người, cả phòng kỹ thuật)
 */
export function getWorkOrderAssigneeDisplay(wo: WorkOrder, technicians?: UserProfile[]): string {
  if (wo.assigneeType === 'team') {
    return 'Phòng kỹ thuật';
  }
  if (wo.assigneeType === 'multiple') {
    if (technicians && technicians.length > 0 && wo.assigneeIds && wo.assigneeIds.length > 0) {
      const names = wo.assigneeIds
        .map((id) => technicians.find((t) => t.uid === id)?.displayName || '')
        .filter(Boolean);
      if (names.length > 0) {
        return names.join(', ');
      }
    }
    if (wo.assigneeName) {
      // Legacy "Sơn + Minh" hoặc "A + B" -> chuẩn hóa thành "A, B"
      return wo.assigneeName.replace(/\s*\+\s*/g, ', ');
    }
    return 'Nhiều người';
  }
  if (technicians && technicians.length > 0 && wo.assigneeId) {
    const tech = technicians.find((t) => t.uid === wo.assigneeId);
    if (tech?.displayName) return tech.displayName;
  }
  return wo.assigneeName || (wo.assigneeId ? 'Kỹ thuật viên' : 'Chưa phân công');
}

/**
 * Kiểm tra xem công việc có thuộc phân công của một kỹ thuật viên hay không
 */
export function isWorkOrderAssignedTo(wo: WorkOrder, uid?: string | null): boolean {
  if (!uid) return false;
  if (wo.assigneeType === 'team') return true;
  if (wo.assigneeIds && wo.assigneeIds.includes(uid)) return true;
  if (wo.assigneeId === uid) return true;
  return false;
}

/**
 * Kiểm tra xem công việc chưa được giao cho ai/nhóm nào hay chưa
 * (Giao "Cả phòng" assigneeType === 'team' hoặc "Nhiều người" assigneeIds được coi là đã giao)
 */
export function isWorkOrderUnassigned(
  wo: { assigneeId?: string; assigneeType?: string; assigneeIds?: string[] }
): boolean {
  return (
    wo.assigneeType !== 'team' &&
    !(wo.assigneeIds && wo.assigneeIds.length > 0) &&
    !wo.assigneeId
  );
}


export type WorkOrderPhotoPhase = 'before' | 'after';
export type WorkOrderPhotoStorage = 'drive' | 'firestore';

export interface WorkOrderPhoto {
  id: string;
  workOrderId: string;
  kind: 'before' | 'after' | 'checklist';
  itemNo?: string;
  phase?: WorkOrderPhotoPhase;
  storage?: WorkOrderPhotoStorage;
  driveFileId?: string;
  fileName?: string;
  thumb?: string; // JPEG data URL max width 240px, quality 0.6 (~10KB)
  width?: number;
  height?: number;
  uploadedBy?: string;
  uploadedByName?: string;
  uploadedAt?: string;
  imageData?: string; // compressed JPEG data URL (~<=180KB when storage === 'firestore')
  dataUrl?: string; // legacy compressed base64 JPEG < 150KB
  takenBy: string;
  takenByName: string;
  takenAt: string;
}

export type WorkOrderVideoPhase = 'before' | 'after';

export interface WorkOrderVideo {
  id: string;
  workOrderId: string;
  phase?: WorkOrderVideoPhase;
  driveFileId: string;
  fileName: string;
  size: number;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  webViewLink: string;
}

export interface WorkOrderComment {
  id: string;
  workOrderId: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  content: string;
  createdAt: string;
}

export interface WorkOrderHistory {
  id: string;
  workOrderId: string;
  actorId: string;
  actorName: string;
  action: string;
  details: string;
  timestamp: string;
}

export interface InventoryItem {
  id: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  qty: number;
  minQty: number;
  unitCost: number;
  location: string;
  active: boolean;
  createdAt: string;
}

export interface InventoryTransaction {
  id: string;
  itemId: string;
  itemName?: string;
  type: 'in' | 'out';
  qty: number;
  unitCost: number;
  workOrderId?: string;
  workOrderCode?: string;
  note?: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

export interface WorkOrderMaterial {
  id: string;
  workOrderId: string;
  itemId: string;
  itemName?: string;
  unit?: string;
  qty: number;
  unitCost: number;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

// === MODULE (A): BẢO DƯỠNG & AN TOÀN ===
export type MaintenancePlanType = 'maintenance' | 'safety';
export type FrequencyType = 'ngay' | 'tuan' | 'thang' | 'quy' | 'nam' | 'biweekly_mon_2_4';
export type PlanChecklistMode = 'template' | 'manual';

export interface PpmTemplateItem {
  no: string;
  name: string;
  criteria: string;
  templateNote: string;
  isKey: boolean;
  sectionCode: string;
  sectionTitle: string;
}

export interface PpmTemplate {
  id: MaintenancePlanType;
  type: MaintenancePlanType;
  version: number;
  fileName: string;
  items: PpmTemplateItem[];
  updatedBy: string;
  updatedByName: string;
  updatedAt: string;
}

export interface PpmTemplateVersion extends PpmTemplate {
  versionId: string;
  archivedAt?: string;
}

export type SafetySeverityCode = 'KC' | 'NT' | 'TD';

export interface SafetySeverityDef {
  code: SafetySeverityCode;
  label: string;
  description: string;
  badgeClass: string;
}

export const SAFETY_SEVERITY_LEVELS: Record<SafetySeverityCode, SafetySeverityDef> = {
  KC: {
    code: 'KC',
    label: 'Khẩn cấp',
    description: 'Ngừng thiết bị, xử lý ngay',
    badgeClass: 'bg-rose-100 text-rose-800 border-rose-300',
  },
  NT: {
    code: 'NT',
    label: 'Nghiêm trọng',
    description: 'Xử lý trong 24h',
    badgeClass: 'bg-amber-100 text-amber-800 border-amber-300',
  },
  TD: {
    code: 'TD',
    label: 'Theo dõi',
    description: 'Xử lý trước kỳ kiểm tra sau',
    badgeClass: 'bg-sky-100 text-sky-800 border-sky-300',
  },
};

export const SAFETY_FAIL_SEVERITY_RULE =
  'Bất kỳ hạng mục nào bị đánh Không đạt phải được xếp mức độ';

export const DEFAULT_PLAN_COMPLETION_DAYS = 3;
export const MIN_PLAN_COMPLETION_DAYS = 1;
export const MAX_PLAN_COMPLETION_DAYS = 13;

export interface MaintenancePlan {
  id: string;
  planType?: MaintenancePlanType; // Mặc định 'maintenance' cho mọi kế hoạch cũ
  title: string;
  equipmentId?: string;
  electricalAssetId?: string;
  locationId: string;
  frequencyType: FrequencyType;
  frequencyValue: number;
  completionDays?: number; // Số ngày hoàn thành (1..13, mặc định 3) tính cả ngày kế hoạch
  nextDue: string; // YYYY-MM-DD (Asia/Ho_Chi_Minh)
  lastDone?: string; // YYYY-MM-DD
  assigneeId?: string;
  assigneeName?: string;
  checklistMode?: PlanChecklistMode; // Kế hoạch cũ không có trường này được coi là 'manual'
  checklist: string[];
  active: boolean;
  /** Ngày nextDue (YYYY-MM-DD) đã gửi thông báo đẩy sắp đến hạn (3 ngày trước) cho Cửa hàng trưởng */
  upcomingNotifiedFor?: string;
  createdAt: string;
}

export function getPlanCompletionDays(
  plan?: { completionDays?: number | null } | null
): number {
  const raw = plan?.completionDays;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_PLAN_COMPLETION_DAYS;
  }
  const rounded = Math.round(raw);
  if (rounded < MIN_PLAN_COMPLETION_DAYS) return MIN_PLAN_COMPLETION_DAYS;
  if (rounded > MAX_PLAN_COMPLETION_DAYS) return MAX_PLAN_COMPLETION_DAYS;
  return rounded;
}

export function getPlanType(plan?: { planType?: MaintenancePlanType } | null): MaintenancePlanType {
  return plan?.planType === 'safety' ? 'safety' : 'maintenance';
}

export function getPlanChecklistMode(plan?: { checklistMode?: PlanChecklistMode; checklist?: string[] } | null): PlanChecklistMode {
  if (plan?.checklistMode === 'template' || plan?.checklistMode === 'manual') {
    return plan.checklistMode;
  }
  return 'manual';
}

export interface MaintenanceLog {
  id: string;
  planId: string;
  planTitle?: string;
  workOrderId: string;
  workOrderCode?: string;
  equipmentId?: string;
  electricalAssetId?: string;
  doneAt: string; // ISO
  doneBy: string;
  doneByName?: string;
  checklistResult: ChecklistResultItem[];
  result: 'dat' | 'khong_dat' | 'can_theo_doi';
  createdAt: string;
}

// === MODULE (B): CHI PHÍ ===
export type CostCategory = 'vat_tu' | 'nhan_cong' | 'thue_ngoai' | 'dien_nuoc' | 'khac';

export interface CostEntry {
  id: string;
  date: string; // YYYY-MM-DD
  category: CostCategory;
  amount: number;
  equipmentId?: string;
  description: string;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
}

// === MODULE (C): HỆ THỐNG ĐIỆN ===
export type ElectricalAssetType = 'tu_dien' | 'aptomat' | 'cong_to' | 'den' | 'o_cam' | 'khac';
export type ElectricalAssetStatus = 'hoat_dong' | 'can_kiem_tra' | 'hong';

export interface ElectricalAsset {
  id: string;
  code: string;
  name: string;
  type: ElectricalAssetType;
  parentId?: string | null;
  locationId: string;
  rating?: string;
  phase?: string;
  status: ElectricalAssetStatus;
  lastCheckAt?: string;
  notes?: string;
  createdAt: string;
}

export interface MeterReading {
  id: string;
  assetId: string;
  assetCode?: string;
  assetName?: string;
  date: string; // YYYY-MM-DD
  value: number; // kWh
  recordedBy: string;
  recordedByName?: string;
  note?: string;
  photo?: string; // base64
  createdAt: string;
}

export interface ElectricalCheckItem {
  item: string;
  passed: boolean;
  note?: string;
}

export interface ElectricalCheck {
  id: string;
  assetId: string;
  assetCode?: string;
  assetName?: string;
  date: string; // YYYY-MM-DD
  checklist: ElectricalCheckItem[];
  result: 'dat' | 'khong_dat';
  nextCheckDue?: string;
  checkedBy: string;
  checkedByName?: string;
  notes?: string;
  workOrderId?: string;
  createdAt: string;
}

// === MODULE (D): CÀI ĐẶT DOANH NGHIỆP ===
export const DEFAULT_PUBLIC_BASE_URL = 'https://ais-pre-dykxi5q6uvygtz237axudv-748751659390.asia-northeast1.run.app';

export interface CompanySettings {
  companyName: string;
  logoUrl?: string | null; // base64
  address?: string;
  phone?: string;
  email?: string;
  taxCode?: string;
  publicBaseUrl?: string; // Địa chỉ chính thức của ứng dụng cho link chia sẻ
}

// === ĐỒNG BỘ TỔNG HỢP SANG WEB KT-CSVC ===
export type KtSummaryMetricKey =
  | 'dangMo'
  | 'quaHan'
  | 'choDuyet'
  | 'khan'
  | 'hoanThanh30Ngay'
  | 'taoMoi7Ngay'
  | 'baoDuongKyNay'
  | 'anToanKyNay'
  | 'openJobs';

export type KtSummaryMetricsConfig = Record<KtSummaryMetricKey, boolean>;

export const DEFAULT_KT_SUMMARY_METRICS: KtSummaryMetricsConfig = {
  dangMo: true,
  quaHan: true,
  choDuyet: true,
  khan: true,
  hoanThanh30Ngay: true,
  taoMoi7Ngay: true,
  baoDuongKyNay: true,
  anToanKyNay: true,
  openJobs: true,
};

export const KT_SUMMARY_METRIC_ITEMS: Array<{
  key: KtSummaryMetricKey;
  label: string;
  description: string;
}> = [
  { key: 'dangMo', label: 'Việc đang mở', description: 'Tổng việc chưa Hoàn thành / Đã đóng' },
  { key: 'quaHan', label: 'Quá hạn', description: 'Việc đang mở có hạn trước hôm nay' },
  { key: 'choDuyet', label: 'Chờ duyệt', description: 'Việc đang chờ duyệt nghiệm thu' },
  { key: 'khan', label: 'Khẩn', description: 'Việc ưu tiên Khẩn cấp đang mở' },
  { key: 'hoanThanh30Ngay', label: 'Hoàn thành 30 ngày', description: 'Số việc hoàn thành trong 30 ngày qua' },
  { key: 'taoMoi7Ngay', label: 'Việc mới 7 ngày', description: 'Số việc tạo mới trong 7 ngày qua' },
  { key: 'baoDuongKyNay', label: 'Bảo dưỡng kỳ này', description: 'Trạng thái & tiến độ bảo dưỡng định kỳ' },
  { key: 'anToanKyNay', label: 'An toàn kỳ này', description: 'Trạng thái & cảnh báo an toàn định kỳ' },
  { key: 'openJobs', label: 'Danh sách việc đang mở', description: 'Tối đa 10 việc đang mở mới nhất của cơ sở' },
];

export interface AdminKtSummaryConfig {
  summaryDocId?: string;
  enabledMetrics?: Partial<KtSummaryMetricsConfig>;
  lastSyncedAt?: string;
  lastSyncedAtText?: string;
  lastContentHash?: string;
  updatedAt?: string;
}

export type KtSummaryCardTone = 'ok' | 'warn' | 'bad' | 'neutral';

export interface KtSummaryCard {
  key: string;
  label: string;
  value: number | string;
  tone: KtSummaryCardTone;
}

export interface KtSummaryCounts {
  moi: number;
  dangXuLy: number;
  choVatTu: number;
  choDuyet: number;
  hoanThanh: number;
  daDong: number;
  dangMo: number;
  quaHan: number;
  khan: number;
  hoanThanh30Ngay: number;
  taoMoi7Ngay: number;
}

export type KtPpmCycleState =
  | 'Chưa sinh việc'
  | 'Đang làm'
  | 'Chờ duyệt'
  | 'Đã duyệt'
  | 'Quá hạn';

export interface KtPpmUnifiedStatus {
  tenKeHoach: string;
  hanKeTiep: string;
  trangThaiKy: KtPpmCycleState;
  tienDo: string | null;
  soMucKhongDat: number;
  coMucKhanCap: boolean;
}

export type KtPpmMaintenanceStatus = KtPpmUnifiedStatus;
export type KtPpmSafetyStatus = KtPpmUnifiedStatus;

export interface KtOpenJobItem {
  id: string;
  title: string;
  status: string;
  priority: WorkOrderPriority;
  dueDate: string | null;
  overdue: boolean;
}

export interface KtSummaryViecItem {
  id: string;
  ma: string;
  tieuDe: string;
  uuTien: 'khẩn cấp' | 'cao' | 'trung bình' | 'thấp';
  trangThai: string;
  nguoiPhuTrach: string;
  ngayTao: string;
  han: string | null;
  ngayXong: string | null;
}

export interface KtSiteSummary {
  siteCode: string;
  locationId: string;
  locationName: string;
  // Trường v1 giữ nguyên
  counts: KtSummaryCounts;
  ppm: {
    baoDuong: KtPpmUnifiedStatus | null;
    anToan: KtPpmUnifiedStatus | null;
  };
  cards: KtSummaryCard[];
  openJobs: KtOpenJobItem[];
  // Trường mở rộng v2 cho VHMN
  dangMo: number;
  quaHan: number;
  choVatTu: number;
  choDuyet: number;
  xongTrongThang: number;
  viec: KtSummaryViecItem[];
  baoDuong: KtPpmUnifiedStatus | null;
  anToan: KtPpmUnifiedStatus | null;
}

export interface KtPpmStatusCounters {
  chuaSinhViec: number;
  dangLam: number;
  choDuyet: number;
  daDuyet: number;
  quaHan: number;
  tongSite: number;
}

export interface KtSummaryDocument {
  schemaVersion: 2;
  dataAt: string;
  generatedAt: string;
  generatedAtText: string;
  sites: Record<string, KtSiteSummary>;
  total: {
    counts: KtSummaryCounts;
    ppm: {
      baoDuong: KtPpmStatusCounters;
      anToan: KtPpmStatusCounters & {
        soMucKhongDat: number;
        soSiteCoMucKhanCap: number;
      };
    };
    cards: KtSummaryCard[];
  };
}

// ============================================================
// Đồ nghề & Thiết bị — Bộ đồ nghề cá nhân
// ============================================================

export interface ToolKitTemplateItem {
  no: number;
  name: string;
  qty: number;
  unitPrice: number;
}

export interface ToolKitTemplate {
  items: ToolKitTemplateItem[];
  version: number;
  updatedAt: string;
  updatedBy: string;
}

export type ToolKitStatus = 'Đang giữ' | 'Đã thu hồi' | string;
export type ToolKitItemStatus = 'Đủ' | 'Chờ mua bổ sung' | 'Hỏng' | 'Mất' | string;

export interface ToolKitItem {
  no: number;
  name: string;
  qty: number;
  status: ToolKitItemStatus;
  replaceDeadline?: string; // yyyy-mm-dd, chỉ khi status === 'Chờ mua bổ sung'
  note?: string;
}

export interface ToolKit {
  id: string;
  technicianId: string;
  technicianName: string;
  issuedAt: string; // yyyy-mm-dd
  issuedByName: string;
  status: ToolKitStatus;
  templateVersion: number;
  items: ToolKitItem[];
  returnedAt?: string; // yyyy-mm-dd
  returnedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToolKitValueItem {
  no: number;
  unitPrice: number;
}

export interface ToolKitValue {
  id: string;
  items: ToolKitValueItem[];
  total: number;
  updatedAt: string;
}

export type ToolKitEventType = 'giao' | 'đổi mới' | 'mất' | 'bổ sung' | 'thu hồi' | string;

export interface ToolKitEvent {
  id: string;
  kitId: string;
  technicianId: string;
  technicianName: string;
  type: ToolKitEventType;
  itemNo?: number;
  itemName?: string;
  qty?: number;
  note: string;
  actorId: string;
  actorName: string;
  at: string;
}

export type ToolKitReportKind = 'hỏng' | 'mất' | 'đã mua bổ sung';
export type ToolKitReportStatus = 'Chờ xử lý' | 'Đã xử lý' | 'Từ chối';

export interface ToolKitReport {
  id: string;
  kitId: string;
  reporterId: string;
  reporterName: string;
  technicianId: string;
  itemNo: number;
  itemName: string;
  kind: ToolKitReportKind;
  note: string;
  photoCount: number;
  status: ToolKitReportStatus;
  adminNote: string;
  handledBy: string;
  handledAt: string;
  createdAt: string;
}

export type ToolKitPhotoPhase = 'report' | 'old' | 'new' | 'overall' | 'item';

export interface ToolKitPhoto {
  id: string;
  kind: 'kit';
  ownerId: string;
  kitId: string;
  refType: 'report' | 'event' | 'check';
  refId: string;
  phase: ToolKitPhotoPhase;
  itemNo?: number;
  storage?: WorkOrderPhotoStorage;
  imageData?: string;
  driveFileId?: string;
  thumb: string;
  takenBy: string;
  takenAt: string;
}

export type ToolKitCheckStatus =
  | 'Chưa kiểm'
  | 'Cần làm lại'
  | 'Chờ xác nhận'
  | 'Đã xác nhận';

export type ToolKitCheckItemState = 'Đủ' | 'Hỏng' | 'Mất';

export interface ToolKitCheckItemResult {
  no: number;
  name: string;
  qty: number;
  state: ToolKitCheckItemState;
  note: string;
  photoCount: number;
}

export interface ToolKitCheck {
  id: string;
  periodId: string;
  periodLabel: string;
  isTrial: boolean;
  windowStart: string; // yyyy-mm-dd
  windowEnd: string; // yyyy-mm-dd
  kitId: string;
  technicianId: string;
  technicianName: string;
  createdAt: string;
  createdBy: string;
  status: ToolKitCheckStatus;
  results: ToolKitCheckItemResult[];
  overallNote: string;
  submittedAt: string;
  submittedBy: string;
  submittedByName: string;
  updatedAt: string;
  confirmedAt?: string;
  confirmedBy?: string;
  confirmedByName?: string;
  adminNote?: string;
}

// ============================================================
// Đồ nghề & Thiết bị — Máy móc dùng chung
// ============================================================

export type ToolMachineStatus = 'Còn dùng' | 'Đang mượn' | 'Đang sửa' | 'Hỏng' | 'Mất';

export interface ToolMachine {
  id: string;
  name: string;
  assetCode: string;
  purchaseDate: string; // yyyy-mm-dd
  storageLocation: string;
  status: ToolMachineStatus;
  statusNote: string;
  currentLoanId: string;
  currentHolderId: string;
  currentHolderName: string;
  currentSiteName: string;
  expectedReturnDate: string; // yyyy-mm-dd
  lastBorrowedAt: string;
  lastReturnedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface ToolMachineValue {
  id: string;
  value: number;
  updatedAt: string;
}

export type ToolLoanStatus = 'Đang mượn' | 'Đã trả';
export type ToolLoanConditionAfter = 'Tốt' | 'Hỏng' | 'Mất';

export interface ToolLoan {
  id: string;
  machineId: string;
  machineName: string;
  borrowerId: string;
  borrowerName: string;
  siteId: string;
  siteName: string;
  borrowedAt: string;
  expectedReturnDate: string; // yyyy-mm-dd
  status: ToolLoanStatus;
  conditionBefore: string;
  photoCountBefore: number;
  returnedAt: string;
  conditionAfter: ToolLoanConditionAfter | '';
  noteAfter: string;
  photoCountAfter: number;
  updatedAt: string;
}

export interface ToolPhoto {
  id: string;
  kind: 'machine';
  loanId: string;
  machineId: string;
  phase: 'before' | 'after';
  storage?: WorkOrderPhotoStorage;
  imageData?: string;
  driveFileId?: string;
  thumb: string;
  takenBy: string;
  takenAt: string;
}

// ============================================================
// Dự án CSVC (Cơ sở vật chất)
// ============================================================

export type CsvcProjectStatus =
  | 'Lập kế hoạch'
  | 'Đang thực hiện'
  | 'Tạm dừng'
  | 'Hoàn thành'
  | 'Đã hủy';

export interface CsvcProject {
  id: string;
  title: string;
  locationId: string;
  locationName: string;
  description: string;
  status: CsvcProjectStatus;
  plannedStart: string; // yyyy-mm-dd
  plannedEnd: string; // yyyy-mm-dd
  actualEnd: string; // yyyy-mm-dd hoặc ''
  assigneeIds: string[];
  assigneeNames: string[];
  linkedOrderIds: string[];
  createdBy: string;
  createdByName: string;
  createdAt: string; // ISO
  updatedAt: string; // ISO
}

export type CsvcMilestoneStatus = 'Chưa làm' | 'Đang làm' | 'Hoàn thành';

export interface CsvcMilestone {
  id: string;
  projectId: string;
  title: string;
  dueDate: string; // yyyy-mm-dd
  order: number;
  status: CsvcMilestoneStatus;
  note: string;
  doneAt: string;
  doneBy: string;
  doneByName: string;
  createdAt: string;
  updatedAt: string;
}

export type CsvcPhotoPhase = 'before' | 'after';

export interface CsvcPhoto {
  id: string;
  projectId: string;
  milestoneId: string;
  phase: CsvcPhotoPhase;
  imageData: string;
  thumb: string;
  takenBy: string;
  takenAt: string;
}

export type CsvcLogType = 'tạo' | 'đổi thông tin' | 'đổi trạng thái' | 'mốc' | 'ảnh' | 'liên kết';

export interface CsvcLog {
  id: string;
  projectId: string;
  type: CsvcLogType;
  text: string;
  actorId: string;
  actorName: string;
  at: string; // ISO
}

