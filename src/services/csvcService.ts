import {
  collection,
  doc,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { PHOTO_STORAGE } from '../config/photoStorage';
import { getTodayHoChiMinhDate } from './toolKitService';
import {
  triggerCsvcMilestoneCompletedPush,
  triggerCsvcProjectAssignedPush,
} from './pushNotificationService';
import {
  CsvcLogType,
  CsvcMilestone,
  CsvcMilestoneStatus,
  CsvcPhotoPhase,
  CsvcProject,
  CsvcProjectStatus,
  UserProfile,
} from '../types';

export const MAX_CSVC_PHOTOS_PER_PHASE = 4;

export const CSVC_PROJECT_STATUSES: CsvcProjectStatus[] = [
  'Lập kế hoạch',
  'Đang thực hiện',
  'Tạm dừng',
  'Hoàn thành',
  'Đã hủy',
];

export const CSVC_MILESTONE_STATUSES: CsvcMilestoneStatus[] = [
  'Chưa làm',
  'Đang làm',
  'Hoàn thành',
];

export interface CsvcPhotoUploadInput {
  imageData: string;
  thumb: string;
  takenAt?: string;
}

export interface CsvcProgressSummary {
  completed: number;
  total: number;
  percent: number | null;
}

export function isCsvcProjectFinished(status: CsvcProjectStatus): boolean {
  return status === 'Hoàn thành' || status === 'Đã hủy';
}

export function isCsvcProjectEditableByTech(status: CsvcProjectStatus): boolean {
  return status === 'Đang thực hiện';
}

/**
 * Tiến độ % = Math.round((số mốc Hoàn thành / tổng số mốc) * 100), tính phía client.
 * Nếu dự án có 0 mốc, percent trả về null để giao diện hiện "Chưa có mốc".
 */
export function computeCsvcProgress(
  milestones: Array<Pick<CsvcMilestone, 'status'>>
): CsvcProgressSummary {
  const total = milestones.length;
  if (total === 0) {
    return { completed: 0, total: 0, percent: null };
  }
  const completed = milestones.filter((m) => m.status === 'Hoàn thành').length;
  return {
    completed,
    total,
    percent: Math.round((completed / total) * 100),
  };
}

/**
 * Huy hiệu "Trễ tiến độ" khi hôm nay (Asia/Ho_Chi_Minh) > plannedEnd
 * và dự án chưa Hoàn thành hoặc Đã hủy.
 */
export function isCsvcProjectOverdue(
  project: Pick<CsvcProject, 'plannedEnd' | 'status'>,
  todayYmd: string = getTodayHoChiMinhDate()
): boolean {
  if (!project.plannedEnd || isCsvcProjectFinished(project.status)) {
    return false;
  }
  return todayYmd > project.plannedEnd;
}

/**
 * Huy hiệu "Trễ" trên mốc khi hôm nay > dueDate và mốc chưa Hoàn thành.
 */
export function isCsvcMilestoneOverdue(
  milestone: Pick<CsvcMilestone, 'dueDate' | 'status'>,
  todayYmd: string = getTodayHoChiMinhDate()
): boolean {
  if (!milestone.dueDate || milestone.status === 'Hoàn thành') {
    return false;
  }
  return todayYmd > milestone.dueDate;
}

export function getAllowedNextProjectStatuses(
  currentStatus: CsvcProjectStatus
): CsvcProjectStatus[] {
  switch (currentStatus) {
    case 'Lập kế hoạch':
      return ['Đang thực hiện', 'Tạm dừng', 'Đã hủy'];
    case 'Đang thực hiện':
      return ['Tạm dừng', 'Hoàn thành', 'Đã hủy'];
    case 'Tạm dừng':
      return ['Đang thực hiện', 'Hoàn thành', 'Đã hủy'];
    case 'Hoàn thành':
    case 'Đã hủy':
    default:
      return [];
  }
}

function buildLogPayload(params: {
  projectId: string;
  type: CsvcLogType;
  text: string;
  actor: Pick<UserProfile, 'uid' | 'displayName' | 'email'>;
  at: string;
}) {
  return {
    projectId: params.projectId,
    type: params.type,
    text: params.text,
    actorId: params.actor.uid,
    actorName: params.actor.displayName || params.actor.email || 'Thành viên',
    at: params.at,
  };
}

/**
 * Admin tạo dự án CSVC mới (kèm log 'tạo' nguyên tử) và gửi thông báo đẩy cho KTV được phân công.
 */
export async function createCsvcProject(params: {
  title: string;
  locationId: string;
  locationName: string;
  description: string;
  plannedStart: string;
  plannedEnd: string;
  assigneeIds: string[];
  assigneeNames: string[];
  actor: UserProfile;
}): Promise<string> {
  const title = params.title.trim();
  if (!title) throw new Error('Vui lòng nhập tên dự án.');
  if (!params.locationId) throw new Error('Vui lòng chọn cửa hàng / cơ sở.');
  if (!params.plannedStart || !params.plannedEnd) {
    throw new Error('Vui lòng chọn ngày bắt đầu và ngày kết thúc dự kiến.');
  }
  if (params.plannedEnd < params.plannedStart) {
    throw new Error('Ngày kết thúc dự kiến không thể nhỏ hơn ngày bắt đầu.');
  }

  const nowIso = new Date().toISOString();
  const actorName = params.actor.displayName || params.actor.email || 'Admin';
  const projectRef = doc(collection(db, 'csvcProjects'));
  const logRef = doc(collection(db, 'csvcLog'));

  const projectData: Omit<CsvcProject, 'id'> = {
    title,
    locationId: params.locationId,
    locationName: params.locationName,
    description: params.description.trim(),
    status: 'Lập kế hoạch',
    plannedStart: params.plannedStart,
    plannedEnd: params.plannedEnd,
    actualEnd: '',
    assigneeIds: params.assigneeIds,
    assigneeNames: params.assigneeNames,
    linkedOrderIds: [],
    createdBy: params.actor.uid,
    createdByName: actorName,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  try {
    const batch = writeBatch(db);
    batch.set(projectRef, projectData);
    batch.set(
      logRef,
      buildLogPayload({
        projectId: projectRef.id,
        type: 'tạo',
        text: `Tạo dự án CSVC "${title}" tại ${params.locationName}`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `csvcProjects/${projectRef.id}`);
    throw err;
  }

  if (params.assigneeIds.length > 0) {
    triggerCsvcProjectAssignedPush({
      projectId: projectRef.id,
      projectTitle: title,
      locationName: params.locationName,
      plannedEnd: params.plannedEnd,
      recipientUids: params.assigneeIds,
      actorName,
    });
  }

  return projectRef.id;
}

/**
 * Admin sửa thông tin chung & phân công kỹ thuật viên của dự án.
 * Chỉ đẩy thông báo cho các kỹ thuật viên mới được thêm vào.
 */
export async function updateCsvcProject(params: {
  project: CsvcProject;
  title: string;
  locationId: string;
  locationName: string;
  description: string;
  plannedStart: string;
  plannedEnd: string;
  assigneeIds: string[];
  assigneeNames: string[];
  actor: UserProfile;
}): Promise<void> {
  const title = params.title.trim();
  if (!title) throw new Error('Vui lòng nhập tên dự án.');
  if (!params.locationId) throw new Error('Vui lòng chọn cửa hàng / cơ sở.');
  if (!params.plannedStart || !params.plannedEnd) {
    throw new Error('Vui lòng chọn ngày bắt đầu và ngày kết thúc dự kiến.');
  }
  if (params.plannedEnd < params.plannedStart) {
    throw new Error('Ngày kết thúc dự kiến không thể nhỏ hơn ngày bắt đầu.');
  }

  const nowIso = new Date().toISOString();
  const prevAssignees = new Set(params.project.assigneeIds || []);
  const newlyAssignedIds = params.assigneeIds.filter((uid) => !prevAssignees.has(uid));

  const projectRef = doc(db, 'csvcProjects', params.project.id);
  const logRef = doc(collection(db, 'csvcLog'));

  try {
    const batch = writeBatch(db);
    batch.update(projectRef, {
      title,
      locationId: params.locationId,
      locationName: params.locationName,
      description: params.description.trim(),
      plannedStart: params.plannedStart,
      plannedEnd: params.plannedEnd,
      assigneeIds: params.assigneeIds,
      assigneeNames: params.assigneeNames,
      updatedAt: nowIso,
    });
    batch.set(
      logRef,
      buildLogPayload({
        projectId: params.project.id,
        type: 'đổi thông tin',
        text: `Cập nhật thông tin dự án "${title}"`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `csvcProjects/${params.project.id}`);
    throw err;
  }

  if (newlyAssignedIds.length > 0) {
    triggerCsvcProjectAssignedPush({
      projectId: params.project.id,
      projectTitle: title,
      locationName: params.locationName,
      plannedEnd: params.plannedEnd,
      recipientUids: newlyAssignedIds,
      actorName: params.actor.displayName || params.actor.email,
    });
  }
}

/**
 * Admin chuyển trạng thái dự án (ghi actualEnd khi chuyển Hoàn thành + append csvcLog).
 */
export async function changeCsvcProjectStatus(params: {
  project: CsvcProject;
  nextStatus: CsvcProjectStatus;
  actor: UserProfile;
}): Promise<void> {
  const { project, nextStatus, actor } = params;
  const allowed = getAllowedNextProjectStatuses(project.status);
  if (!allowed.includes(nextStatus)) {
    throw new Error(
      `Không thể chuyển trạng thái từ "${project.status}" sang "${nextStatus}".`
    );
  }

  const nowIso = new Date().toISOString();
  const projectRef = doc(db, 'csvcProjects', project.id);
  const logRef = doc(collection(db, 'csvcLog'));
  const actualEnd =
    nextStatus === 'Hoàn thành' ? getTodayHoChiMinhDate() : project.actualEnd || '';

  try {
    const batch = writeBatch(db);
    batch.update(projectRef, {
      status: nextStatus,
      actualEnd,
      updatedAt: nowIso,
    });
    batch.set(
      logRef,
      buildLogPayload({
        projectId: project.id,
        type: 'đổi trạng thái',
        text: `Đổi trạng thái dự án: ${project.status} → ${nextStatus}`,
        actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `csvcProjects/${project.id}`);
    throw err;
  }
}

/**
 * Admin gắn hoặc gỡ danh sách ID workOrders liên quan trên dự án CSVC.
 * TUYỆT ĐỐI KHÔNG sửa collection workOrders.
 */
export async function updateCsvcProjectLinkedOrders(params: {
  project: CsvcProject;
  nextLinkedOrderIds: string[];
  actionDescription: string;
  actor: UserProfile;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const projectRef = doc(db, 'csvcProjects', params.project.id);
  const logRef = doc(collection(db, 'csvcLog'));

  try {
    const batch = writeBatch(db);
    batch.update(projectRef, {
      linkedOrderIds: params.nextLinkedOrderIds,
      updatedAt: nowIso,
    });
    batch.set(
      logRef,
      buildLogPayload({
        projectId: params.project.id,
        type: 'liên kết',
        text: params.actionDescription,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `csvcProjects/${params.project.id}`);
    throw err;
  }
}

/**
 * Admin thêm mốc công việc mới.
 */
export async function createCsvcMilestone(params: {
  projectId: string;
  title: string;
  dueDate: string;
  order: number;
  actor: UserProfile;
}): Promise<string> {
  const title = params.title.trim();
  if (!title) throw new Error('Vui lòng nhập tên mốc công việc.');
  if (!params.dueDate) throw new Error('Vui lòng chọn hạn hoàn thành cho mốc.');

  const nowIso = new Date().toISOString();
  const milestoneRef = doc(collection(db, 'csvcMilestones'));
  const logRef = doc(collection(db, 'csvcLog'));

  const milestoneData: Omit<CsvcMilestone, 'id'> = {
    projectId: params.projectId,
    title,
    dueDate: params.dueDate,
    order: params.order,
    status: 'Chưa làm',
    note: '',
    doneAt: '',
    doneBy: '',
    doneByName: '',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  try {
    const batch = writeBatch(db);
    batch.set(milestoneRef, milestoneData);
    batch.set(
      logRef,
      buildLogPayload({
        projectId: params.projectId,
        type: 'mốc',
        text: `Thêm mốc công việc: "${title}" (hạn ${params.dueDate})`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `csvcMilestones/${milestoneRef.id}`);
    throw err;
  }

  return milestoneRef.id;
}

/**
 * Admin sửa mốc công việc (tên, hạn, trạng thái, ghi chú).
 */
export async function updateCsvcMilestoneAdmin(params: {
  milestone: CsvcMilestone;
  title: string;
  dueDate: string;
  status: CsvcMilestoneStatus;
  note: string;
  actor: UserProfile;
}): Promise<void> {
  const title = params.title.trim();
  if (!title) throw new Error('Vui lòng nhập tên mốc công việc.');
  if (!params.dueDate) throw new Error('Vui lòng chọn hạn hoàn thành cho mốc.');

  const nowIso = new Date().toISOString();
  const actorName = params.actor.displayName || params.actor.email || 'Admin';
  const wasDone = params.milestone.status === 'Hoàn thành';
  const isNowDone = params.status === 'Hoàn thành';

  const doneAt = isNowDone
    ? wasDone && params.milestone.doneAt
      ? params.milestone.doneAt
      : nowIso
    : '';
  const doneBy = isNowDone
    ? wasDone && params.milestone.doneBy
      ? params.milestone.doneBy
      : params.actor.uid
    : '';
  const doneByName = isNowDone
    ? wasDone && params.milestone.doneByName
      ? params.milestone.doneByName
      : actorName
    : '';

  const milestoneRef = doc(db, 'csvcMilestones', params.milestone.id);
  const logRef = doc(collection(db, 'csvcLog'));

  try {
    const batch = writeBatch(db);
    batch.update(milestoneRef, {
      title,
      dueDate: params.dueDate,
      status: params.status,
      note: params.note.trim(),
      doneAt,
      doneBy,
      doneByName,
      updatedAt: nowIso,
    });
    batch.set(
      logRef,
      buildLogPayload({
        projectId: params.milestone.projectId,
        type: 'mốc',
        text: `Cập nhật mốc "${title}" (${params.status})`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `csvcMilestones/${params.milestone.id}`);
    throw err;
  }
}

/**
 * Admin sắp xếp lại thứ tự mốc (đổi chỗ order giữa 2 mốc liền kề).
 */
export async function swapCsvcMilestoneOrder(params: {
  projectId: string;
  first: CsvcMilestone;
  second: CsvcMilestone;
  actor: UserProfile;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const firstRef = doc(db, 'csvcMilestones', params.first.id);
  const secondRef = doc(db, 'csvcMilestones', params.second.id);
  const logRef = doc(collection(db, 'csvcLog'));

  const firstNewOrder = params.second.order;
  const secondNewOrder = params.first.order;

  try {
    const batch = writeBatch(db);
    batch.update(firstRef, { order: firstNewOrder, updatedAt: nowIso });
    batch.update(secondRef, { order: secondNewOrder, updatedAt: nowIso });
    batch.set(
      logRef,
      buildLogPayload({
        projectId: params.projectId,
        type: 'mốc',
        text: `Đổi thứ tự mốc "${params.first.title}"`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `csvcMilestones/${params.first.id}`);
    throw err;
  }
}

/**
 * Admin xóa mốc công việc (kèm xóa ảnh thuộc mốc đó và ghi log).
 */
export async function deleteCsvcMilestone(params: {
  milestone: CsvcMilestone;
  photoIds: string[];
  actor: UserProfile;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const milestoneRef = doc(db, 'csvcMilestones', params.milestone.id);
  const logRef = doc(collection(db, 'csvcLog'));

  try {
    const batch = writeBatch(db);
    batch.delete(milestoneRef);
    for (const photoId of params.photoIds) {
      batch.delete(doc(db, 'csvcPhotos', photoId));
    }
    batch.set(
      logRef,
      buildLogPayload({
        projectId: params.milestone.projectId,
        type: 'mốc',
        text: `Xóa mốc công việc "${params.milestone.title}"`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `csvcMilestones/${params.milestone.id}`);
    throw err;
  }
}

/**
 * Kỹ thuật viên cập nhật tiến độ mốc công việc.
 * CHỈ cập nhật đúng 6 trường được phép: status, note, doneAt, doneBy, doneByName, updatedAt
 * và CHỈ khi dự án đang ở trạng thái 'Đang thực hiện'.
 * Bắt buộc có ít nhất 1 ảnh Sau ('after') trước khi chuyển sang 'Hoàn thành'.
 */
export async function updateCsvcMilestoneByTech(params: {
  project: CsvcProject;
  milestone: CsvcMilestone;
  status: CsvcMilestoneStatus;
  note: string;
  afterPhotoCount: number;
  actor: UserProfile;
}): Promise<void> {
  const { project, milestone, status, note, afterPhotoCount, actor } = params;

  if (!isCsvcProjectEditableByTech(project.status)) {
    throw new Error(
      `Dự án đang ở trạng thái "${project.status}", chưa thể cập nhật.`
    );
  }
  if (status === 'Hoàn thành' && afterPhotoCount < 1) {
    throw new Error(
      'Cần tải lên ít nhất 1 ảnh Sau (nghiệm thu) của mốc trước khi chuyển sang Hoàn thành.'
    );
  }

  const nowIso = new Date().toISOString();
  const actorName = actor.displayName || actor.email || 'Kỹ thuật viên';
  const wasDone = milestone.status === 'Hoàn thành';
  const isNowDone = status === 'Hoàn thành';

  const doneAt = isNowDone
    ? wasDone && milestone.doneAt
      ? milestone.doneAt
      : nowIso
    : '';
  const doneBy = isNowDone
    ? wasDone && milestone.doneBy
      ? milestone.doneBy
      : actor.uid
    : '';
  const doneByName = isNowDone
    ? wasDone && milestone.doneByName
      ? milestone.doneByName
      : actorName
    : '';

  const milestoneRef = doc(db, 'csvcMilestones', milestone.id);
  const logRef = doc(collection(db, 'csvcLog'));

  try {
    const batch = writeBatch(db);
    batch.update(milestoneRef, {
      status,
      note: note.trim(),
      doneAt,
      doneBy,
      doneByName,
      updatedAt: nowIso,
    });
    batch.set(
      logRef,
      buildLogPayload({
        projectId: project.id,
        type: 'mốc',
        text: `Cập nhật mốc "${milestone.title}": ${milestone.status} → ${status}${
          note.trim() ? ` (${note.trim()})` : ''
        }`,
        actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `csvcMilestones/${milestone.id}`);
    throw err;
  }

  if (isNowDone && !wasDone) {
    triggerCsvcMilestoneCompletedPush({
      projectId: project.id,
      projectTitle: project.title,
      milestoneTitle: milestone.title,
      locationName: project.locationName,
      actorName,
    });
  }
}

/**
 * Lưu ảnh Trước / Sau cho một mốc của dự án CSVC theo công tắc PHOTO_STORAGE.
 * Chỉ tạo được khi dự án ở trạng thái 'Đang thực hiện'. Tối đa 4 ảnh / pha / mốc.
 */
export async function addCsvcMilestonePhotos(params: {
  project: CsvcProject;
  milestone: CsvcMilestone;
  phase: CsvcPhotoPhase;
  existingPhaseCount: number;
  photos: CsvcPhotoUploadInput[];
  actor: UserProfile;
}): Promise<void> {
  if (PHOTO_STORAGE !== 'firestore') {
    throw new Error(
      'Chế độ lưu ảnh Drive cho dự án CSVC chưa hỗ trợ — vui lòng giữ PHOTO_STORAGE = "firestore".'
    );
  }
  if (!isCsvcProjectEditableByTech(params.project.status)) {
    throw new Error(
      `Dự án đang ở trạng thái "${params.project.status}", chưa thể tải ảnh lên.`
    );
  }
  if (params.photos.length === 0) return;

  if (params.existingPhaseCount + params.photos.length > MAX_CSVC_PHOTOS_PER_PHASE) {
    throw new Error(
      `Mỗi pha (Trước / Sau) của một mốc chỉ được tối đa ${MAX_CSVC_PHOTOS_PER_PHASE} ảnh.`
    );
  }

  const nowIso = new Date().toISOString();
  const phaseLabel = params.phase === 'before' ? 'Trước' : 'Sau';

  try {
    const batch = writeBatch(db);
    for (const p of params.photos) {
      const photoRef = doc(collection(db, 'csvcPhotos'));
      batch.set(photoRef, {
        projectId: params.project.id,
        milestoneId: params.milestone.id,
        phase: params.phase,
        imageData: p.imageData,
        thumb: p.thumb,
        takenBy: params.actor.uid,
        takenAt: p.takenAt || nowIso,
      });
    }
    const logRef = doc(collection(db, 'csvcLog'));
    batch.set(
      logRef,
      buildLogPayload({
        projectId: params.project.id,
        type: 'ảnh',
        text: `Thêm ${params.photos.length} ảnh ${phaseLabel} cho mốc "${params.milestone.title}"`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'csvcPhotos');
    throw err;
  }
}

/**
 * Xóa một ảnh CSVC (cho phép bởi takenBy khi dự án đang thực hiện, hoặc Admin).
 */
export async function deleteCsvcPhoto(params: {
  photoId: string;
  projectId: string;
  milestoneTitle: string;
  phase: CsvcPhotoPhase;
  actor: UserProfile;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const phaseLabel = params.phase === 'before' ? 'Trước' : 'Sau';

  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'csvcPhotos', params.photoId));
    batch.set(
      doc(collection(db, 'csvcLog')),
      buildLogPayload({
        projectId: params.projectId,
        type: 'ảnh',
        text: `Xóa 1 ảnh ${phaseLabel} của mốc "${params.milestoneTitle}"`,
        actor: params.actor,
        at: nowIso,
      })
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `csvcPhotos/${params.photoId}`);
    throw err;
  }
}
