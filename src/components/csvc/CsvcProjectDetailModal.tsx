import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  X,
  FolderKanban,
  MapPin,
  Calendar,
  Users,
  Edit3,
  FileText,
  Plus,
  ArrowUp,
  ArrowDown,
  Trash2,
  CheckCircle2,
  Clock,
  AlertTriangle,
  Camera,
  Link2,
  History,
  Loader2,
  Lock,
  ExternalLink,
  Upload,
  Check,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../services/firebase';
import {
  CompanySettings,
  CsvcLog,
  CsvcLogType,
  CsvcMilestone,
  CsvcMilestoneStatus,
  CsvcPhoto,
  CsvcPhotoPhase,
  CsvcProject,
  CsvcProjectStatus,
  ToolKitPhoto,
  UserProfile,
  WorkOrder,
} from '../../types';
import {
  addCsvcMilestonePhotos,
  changeCsvcProjectStatus,
  computeCsvcProgress,
  createCsvcMilestone,
  CSVC_MILESTONE_STATUSES,
  deleteCsvcMilestone,
  deleteCsvcPhoto,
  getAllowedNextProjectStatuses,
  isCsvcMilestoneOverdue,
  isCsvcProjectEditableByTech,
  isCsvcProjectOverdue,
  MAX_CSVC_PHOTOS_PER_PHASE,
  swapCsvcMilestoneOrder,
  updateCsvcMilestoneAdmin,
  updateCsvcMilestoneByTech,
  updateCsvcProjectLinkedOrders,
} from '../../services/csvcService';
import { exportCsvcProjectPdf } from '../../utils/csvcPdfExport';
import { formatDate, formatDateTime, getFriendlyErrorMessage } from '../../utils/formatters';
import { getTodayHoChiMinhDate } from '../../services/toolKitService';
import {
  KitPhotoPickerField,
  LocalKitPhotoSlot,
} from '../toolkits/KitPhotoPickerField';
import { KitPhotoLightbox } from '../toolkits/KitPhotoLightbox';

interface CsvcProjectDetailModalProps {
  project: CsvcProject;
  milestones: CsvcMilestone[];
  workOrders: WorkOrder[];
  currentUser: UserProfile;
  isAdminMode: boolean;
  isTechMode: boolean;
  isRequesterMode: boolean;
  onClose: () => void;
  onEditProject: (project: CsvcProject) => void;
  onOpenWorkOrder: (wo: WorkOrder) => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

export function getCsvcProjectStatusBadgeClass(status: CsvcProjectStatus): string {
  switch (status) {
    case 'Lập kế hoạch':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'Đang thực hiện':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'Tạm dừng':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Hoàn thành':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Đã hủy':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export function getCsvcMilestoneStatusBadgeClass(status: CsvcMilestoneStatus): string {
  switch (status) {
    case 'Chưa làm':
      return 'bg-slate-100 text-slate-700 border-slate-200';
    case 'Đang làm':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'Hoàn thành':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

function getLogTypeBadgeMeta(type: CsvcLogType): { label: string; cls: string } {
  switch (type) {
    case 'tạo':
      return { label: 'Khởi tạo', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
    case 'đổi thông tin':
      return { label: 'Cập nhật', cls: 'bg-sky-50 text-sky-700 border-sky-200' };
    case 'đổi trạng thái':
      return { label: 'Trạng thái', cls: 'bg-purple-50 text-purple-700 border-purple-200' };
    case 'mốc':
      return { label: 'Mốc CV', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    case 'ảnh':
      return { label: 'Hình ảnh', cls: 'bg-amber-50 text-amber-800 border-amber-200' };
    case 'liên kết':
      return { label: 'Liên kết CV', cls: 'bg-teal-50 text-teal-700 border-teal-200' };
    default:
      return { label: type, cls: 'bg-slate-100 text-slate-700 border-slate-200' };
  }
}

function mapCsvcPhotoToLightboxPhoto(
  photo: CsvcPhoto,
  milestoneId: string
): ToolKitPhoto {
  return {
    id: photo.id,
    kind: 'kit',
    ownerId: milestoneId,
    kitId: photo.projectId,
    refType: 'report',
    refId: milestoneId,
    phase: photo.phase === 'before' ? 'old' : 'new',
    storage: 'firestore',
    imageData: photo.imageData,
    thumb: photo.thumb,
    takenBy: photo.takenBy,
    takenAt: photo.takenAt,
  };
}

export const CsvcProjectDetailModal: React.FC<CsvcProjectDetailModalProps> = ({
  project,
  milestones,
  workOrders,
  currentUser,
  isAdminMode,
  isTechMode,
  isRequesterMode,
  onClose,
  onEditProject,
  onOpenWorkOrder,
  onSuccessToast,
  onErrorToast,
}) => {
  const [photos, setPhotos] = useState<CsvcPhoto[]>([]);
  const [logs, setLogs] = useState<CsvcLog[]>([]);
  const [companyProfile, setCompanyProfile] = useState<CompanySettings | null>(null);
  const [isExportingPdf, setIsExportingPdf] = useState(false);

  // Lightbox phóng to ảnh (tái sử dụng KitPhotoLightbox)
  const [previewPhoto, setPreviewPhoto] = useState<ToolKitPhoto | null>(null);

  // Chuyển trạng thái dự án (Admin)
  const [pendingStatusChange, setPendingStatusChange] = useState<CsvcProjectStatus | null>(null);
  const [isChangingStatus, setIsChangingStatus] = useState(false);

  // Thêm mốc (Admin)
  const [isAddMilestoneOpen, setIsAddMilestoneOpen] = useState(false);
  const [newMilestoneTitle, setNewMilestoneTitle] = useState('');
  const [newMilestoneDueDate, setNewMilestoneDueDate] = useState(
    project.plannedEnd || getTodayHoChiMinhDate()
  );
  const [isSavingMilestone, setIsSavingMilestone] = useState(false);

  // Sửa mốc (Admin)
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [editMilestoneTitle, setEditMilestoneTitle] = useState('');
  const [editMilestoneDueDate, setEditMilestoneDueDate] = useState('');
  const [editMilestoneStatus, setEditMilestoneStatus] =
    useState<CsvcMilestoneStatus>('Chưa làm');
  const [editMilestoneNote, setEditMilestoneNote] = useState('');

  // Xóa mốc confirm
  const [confirmDeleteMilestoneId, setConfirmDeleteMilestoneId] = useState<string | null>(null);

  // Kỹ thuật viên cập nhật mốc
  const [techMilestoneDrafts, setTechMilestoneDrafts] = useState<
    Record<string, { status: CsvcMilestoneStatus; note: string }>
  >({});
  const [savingTechMilestoneId, setSavingTechMilestoneId] = useState<string | null>(null);

  // Chọn ảnh Trước / Sau theo từng mốc (key: `${milestoneId}_${phase}`)
  const [pendingPhotoSlots, setPendingPhotoSlots] = useState<
    Record<string, LocalKitPhotoSlot[]>
  >({});
  const [activePhotoPickerKey, setActivePhotoPickerKey] = useState<string | null>(null);
  const [uploadingPhotoKey, setUploadingPhotoKey] = useState<string | null>(null);
  const [deletingPhotoId, setDeletingPhotoId] = useState<string | null>(null);

  // Liên kết công việc (Admin)
  const [isOrderPickerOpen, setIsOrderPickerOpen] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');
  const [savingLinkedOrders, setSavingLinkedOrders] = useState(false);

  // Subscribe ảnh của dự án
  useEffect(() => {
    const qPhotos = query(
      collection(db, 'csvcPhotos'),
      where('projectId', '==', project.id)
    );
    const unsub = onSnapshot(
      qPhotos,
      (snap) => {
        const items = snap.docs.map(
          (d) => ({ id: d.id, ...d.data() } as CsvcPhoto)
        );
        items.sort((a, b) => (a.takenAt || '').localeCompare(b.takenAt || ''));
        setPhotos(items);
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'csvcPhotos');
      }
    );
    return () => unsub();
  }, [project.id]);

  // Subscribe nhật ký dự án — KHÔNG truy vấn nếu là Cửa hàng trưởng (isRequesterMode)
  useEffect(() => {
    if (isRequesterMode) {
      setLogs([]);
      return;
    }
    const qLogs = query(
      collection(db, 'csvcLog'),
      where('projectId', '==', project.id)
    );
    const unsub = onSnapshot(
      qLogs,
      (snap) => {
        const items = snap.docs.map(
          (d) => ({ id: d.id, ...d.data() } as CsvcLog)
        );
        items.sort((a, b) => (b.at || '').localeCompare(a.at || ''));
        setLogs(items);
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, 'csvcLog');
      }
    );
    return () => unsub();
  }, [project.id, isRequesterMode]);

  // Subscribe thông tin doanh nghiệp để xuất PDF (chỉ Admin cần xuất PDF)
  useEffect(() => {
    if (!isAdminMode) return;
    const unsub = onSnapshot(
      doc(db, 'systemSettings', 'companyProfile'),
      (snap) => {
        if (snap.exists()) {
          setCompanyProfile(snap.data() as CompanySettings);
        }
      },
      () => {
        // Bỏ qua nếu không đọc được logo công ty
      }
    );
    return () => unsub();
  }, [isAdminMode]);

  const sortedMilestones = useMemo(() => {
    return [...milestones].sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order;
      return (a.createdAt || '').localeCompare(b.createdAt || '');
    });
  }, [milestones]);

  // Đồng bộ draft cho kỹ thuật viên
  useEffect(() => {
    setTechMilestoneDrafts((prev) => {
      const next = { ...prev };
      for (const m of sortedMilestones) {
        if (!next[m.id]) {
          next[m.id] = { status: m.status, note: m.note || '' };
        }
      }
      return next;
    });
  }, [sortedMilestones]);

  const progress = useMemo(
    () => computeCsvcProgress(sortedMilestones),
    [sortedMilestones]
  );

  const todayYmd = getTodayHoChiMinhDate();
  const projectOverdue = isCsvcProjectOverdue(project, todayYmd);
  const canTechEdit = isTechMode && isCsvcProjectEditableByTech(project.status);
  const canAddPhotos =
    (isAdminMode || isTechMode) && isCsvcProjectEditableByTech(project.status);

  const linkedOrders = useMemo(() => {
    const idSet = new Set(project.linkedOrderIds || []);
    return workOrders.filter((wo) => idSet.has(wo.id));
  }, [workOrders, project.linkedOrderIds]);

  const candidateOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    const linkedSet = new Set(project.linkedOrderIds || []);
    const list = workOrders.filter((wo) => {
      if (q) {
        const hay = `${wo.code} ${wo.title} ${wo.requestingStoreName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    // Ưu tiên việc đã gắn hoặc cùng cửa hàng lên trước
    return [...list]
      .sort((a, b) => {
        const aLinked = linkedSet.has(a.id) ? 0 : 1;
        const bLinked = linkedSet.has(b.id) ? 0 : 1;
        if (aLinked !== bLinked) return aLinked - bLinked;
        const aSameLoc = a.locationId === project.locationId ? 0 : 1;
        const bSameLoc = b.locationId === project.locationId ? 0 : 1;
        if (aSameLoc !== bSameLoc) return aSameLoc - bSameLoc;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      })
      .slice(0, 60);
  }, [workOrders, orderSearch, project.linkedOrderIds, project.locationId]);

  const allowedNextStatuses = isAdminMode
    ? getAllowedNextProjectStatuses(project.status)
    : [];

  const handleConfirmStatusChange = async (nextStatus: CsvcProjectStatus) => {
    try {
      setIsChangingStatus(true);
      await changeCsvcProjectStatus({
        project,
        nextStatus,
        actor: currentUser,
      });
      setPendingStatusChange(null);
      onSuccessToast(`Đã chuyển dự án sang trạng thái "${nextStatus}"`);
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể đổi trạng thái dự án.'));
    } finally {
      setIsChangingStatus(false);
    }
  };

  const handleAddMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSavingMilestone(true);
      const maxOrder = sortedMilestones.reduce(
        (acc, m) => Math.max(acc, m.order || 0),
        0
      );
      await createCsvcMilestone({
        projectId: project.id,
        title: newMilestoneTitle,
        dueDate: newMilestoneDueDate,
        order: maxOrder + 1,
        actor: currentUser,
      });
      setNewMilestoneTitle('');
      setIsAddMilestoneOpen(false);
      onSuccessToast('Đã thêm mốc công việc');
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể thêm mốc công việc.'));
    } finally {
      setIsSavingMilestone(false);
    }
  };

  const startEditMilestone = (m: CsvcMilestone) => {
    setEditingMilestoneId(m.id);
    setEditMilestoneTitle(m.title);
    setEditMilestoneDueDate(m.dueDate);
    setEditMilestoneStatus(m.status);
    setEditMilestoneNote(m.note || '');
  };

  const handleSaveEditMilestone = async (m: CsvcMilestone) => {
    try {
      setIsSavingMilestone(true);
      await updateCsvcMilestoneAdmin({
        milestone: m,
        title: editMilestoneTitle,
        dueDate: editMilestoneDueDate,
        status: editMilestoneStatus,
        note: editMilestoneNote,
        actor: currentUser,
      });
      setEditingMilestoneId(null);
      onSuccessToast('Đã cập nhật mốc công việc');
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể cập nhật mốc công việc.'));
    } finally {
      setIsSavingMilestone(false);
    }
  };

  const handleMoveMilestone = async (idx: number, direction: 'up' | 'down') => {
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= sortedMilestones.length) return;
    const first = sortedMilestones[idx];
    const second = sortedMilestones[targetIdx];
    try {
      await swapCsvcMilestoneOrder({
        projectId: project.id,
        first,
        second,
        actor: currentUser,
      });
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể đổi thứ tự mốc công việc.'));
    }
  };

  const handleDeleteMilestone = async (m: CsvcMilestone) => {
    try {
      setIsSavingMilestone(true);
      const milestonePhotoIds = photos
        .filter((p) => p.milestoneId === m.id)
        .map((p) => p.id);
      await deleteCsvcMilestone({
        milestone: m,
        photoIds: milestonePhotoIds,
        actor: currentUser,
      });
      setConfirmDeleteMilestoneId(null);
      onSuccessToast(`Đã xóa mốc "${m.title}"`);
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể xóa mốc công việc.'));
    } finally {
      setIsSavingMilestone(false);
    }
  };

  const handleSaveTechMilestone = async (m: CsvcMilestone) => {
    const draft = techMilestoneDrafts[m.id] || { status: m.status, note: m.note || '' };
    const afterCount = photos.filter(
      (p) => p.milestoneId === m.id && p.phase === 'after'
    ).length;

    try {
      setSavingTechMilestoneId(m.id);
      await updateCsvcMilestoneByTech({
        project,
        milestone: m,
        status: draft.status,
        note: draft.note,
        afterPhotoCount: afterCount,
        actor: currentUser,
      });
      onSuccessToast(`Đã cập nhật mốc "${m.title}"`);
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể cập nhật tiến độ mốc.'));
    } finally {
      setSavingTechMilestoneId(null);
    }
  };

  const getPickerSlotsUpdater = (
    key: string
  ): React.Dispatch<React.SetStateAction<LocalKitPhotoSlot[]>> => {
    return (action) => {
      setPendingPhotoSlots((prev) => {
        const curr = prev[key] || [];
        const nextVal = typeof action === 'function' ? action(curr) : action;
        return { ...prev, [key]: nextVal };
      });
    };
  };

  const handleUploadPhasePhotos = async (
    milestone: CsvcMilestone,
    phase: CsvcPhotoPhase
  ) => {
    const key = `${milestone.id}_${phase}`;
    const slots = pendingPhotoSlots[key] || [];
    if (slots.some((s) => s.status === 'compressing')) {
      onErrorToast('Vui lòng đợi ảnh nén xong.');
      return;
    }
    const readySlots = slots.filter(
      (s) => s.status === 'ready' && s.processed?.mainDataUrl && s.processed?.thumbDataUrl
    );
    if (readySlots.length === 0) {
      onErrorToast('Vui lòng chọn ít nhất 1 ảnh hợp lệ để lưu.');
      return;
    }

    const existingCount = photos.filter(
      (p) => p.milestoneId === milestone.id && p.phase === phase
    ).length;

    try {
      setUploadingPhotoKey(key);
      await addCsvcMilestonePhotos({
        project,
        milestone,
        phase,
        existingPhaseCount: existingCount,
        photos: readySlots.map((s) => ({
          imageData: s.processed!.mainDataUrl!,
          thumb: s.processed!.thumbDataUrl!,
          takenAt: s.takenAt,
        })),
        actor: currentUser,
      });
      setPendingPhotoSlots((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setActivePhotoPickerKey(null);
      onSuccessToast(
        `Đã lưu ${readySlots.length} ảnh ${phase === 'before' ? 'Trước' : 'Sau'} cho mốc "${milestone.title}"`
      );
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể tải ảnh lên.'));
    } finally {
      setUploadingPhotoKey(null);
    }
  };

  const handleDeletePhoto = async (
    photo: CsvcPhoto,
    milestoneTitle: string
  ) => {
    try {
      setDeletingPhotoId(photo.id);
      await deleteCsvcPhoto({
        photoId: photo.id,
        projectId: project.id,
        milestoneTitle,
        phase: photo.phase,
        actor: currentUser,
      });
      onSuccessToast('Đã xóa ảnh');
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể xóa ảnh.'));
    } finally {
      setDeletingPhotoId(null);
    }
  };

  const handleToggleLinkedOrder = async (wo: WorkOrder) => {
    const curr = project.linkedOrderIds || [];
    const exists = curr.includes(wo.id);
    const nextIds = exists
      ? curr.filter((id) => id !== wo.id)
      : [...curr, wo.id];
    const actionDescription = exists
      ? `Gỡ liên kết công việc ${wo.code || wo.id}`
      : `Gắn công việc liên quan ${wo.code || wo.id} (${wo.title})`;

    try {
      setSavingLinkedOrders(true);
      await updateCsvcProjectLinkedOrders({
        project,
        nextLinkedOrderIds: nextIds,
        actionDescription,
        actor: currentUser,
      });
      onSuccessToast(exists ? `Đã gỡ ${wo.code}` : `Đã gắn công việc ${wo.code}`);
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể cập nhật công việc liên quan.'));
    } finally {
      setSavingLinkedOrders(false);
    }
  };

  const handleExportPdf = async () => {
    try {
      setIsExportingPdf(true);
      const res = await exportCsvcProjectPdf({
        project,
        milestones: sortedMilestones,
        photos,
        linkedOrders,
        companyProfile,
      });
      if (res === 'downloaded') {
        onSuccessToast('Đã tải xuống báo cáo PDF dự án CSVC');
      } else if (res === 'shared') {
        onSuccessToast('Đã mở chia sẻ báo cáo PDF dự án CSVC');
      }
    } catch (err) {
      onErrorToast(getFriendlyErrorMessage(err, 'Không thể xuất báo cáo PDF dự án CSVC.'));
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
        <div className="w-full sm:max-w-4xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[94vh]">
          {/* Header */}
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span
                  className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getCsvcProjectStatusBadgeClass(
                    project.status
                  )}`}
                >
                  {project.status}
                </span>
                {projectOverdue && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-black bg-rose-600 text-white">
                    <AlertTriangle className="w-3 h-3" />
                    Trễ tiến độ
                  </span>
                )}
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-600">
                  <MapPin className="w-3.5 h-3.5 text-slate-400" />
                  {project.locationName}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-black text-slate-900 mt-1.5 leading-snug">
                {project.title}
              </h2>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isAdminMode && (
                <>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    disabled={isExportingPdf}
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    title="Xuất báo cáo PDF dự án"
                  >
                    {isExportingPdf ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileText className="w-4 h-4 text-rose-600" />
                    )}
                    <span className="hidden sm:inline">Xuất PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onEditProject(project)}
                    className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Sửa dự án</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onClose}
                className="w-9 h-9 rounded-full bg-slate-200/80 hover:bg-slate-300 flex items-center justify-center text-slate-700 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="p-4 sm:p-6 overflow-y-auto space-y-6 flex-1">
            {/* Role / Status Banners */}
            {isRequesterMode && (
              <div className="p-3 rounded-2xl bg-slate-100 border border-slate-200 text-slate-700 text-xs flex items-center gap-2">
                <Lock className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  Bạn đang xem ở chế độ Cửa hàng trưởng (chỉ xem tiến độ và hình ảnh dự án).
                </span>
              </div>
            )}

            {isTechMode && !isCsvcProjectEditableByTech(project.status) && (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2.5">
                <Lock className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  Dự án đang ở trạng thái <strong>{project.status}</strong>, chưa thể cập nhật
                </span>
              </div>
            )}

            {/* Admin status transitions */}
            {isAdminMode && allowedNextStatuses.length > 0 && (
              <div className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200 space-y-2.5">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-bold text-blue-950">
                    Chuyển trạng thái dự án:
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {allowedNextStatuses.map((nextSt) => {
                      const btnCls =
                        nextSt === 'Hoàn thành'
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : nextSt === 'Đang thực hiện'
                          ? 'bg-blue-600 hover:bg-blue-700 text-white'
                          : nextSt === 'Đã hủy'
                          ? 'bg-rose-600 hover:bg-rose-700 text-white'
                          : 'bg-amber-500 hover:bg-amber-600 text-white';
                      return (
                        <button
                          key={nextSt}
                          type="button"
                          onClick={() => setPendingStatusChange(nextSt)}
                          className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${btnCls}`}
                        >
                          {nextSt === 'Đang thực hiện' && project.status === 'Lập kế hoạch'
                            ? 'Bắt đầu thực hiện'
                            : nextSt === 'Đang thực hiện' && project.status === 'Tạm dừng'
                            ? 'Tiếp tục thực hiện'
                            : nextSt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {pendingStatusChange && (
                  <div className="p-3 rounded-xl bg-white border border-blue-200 flex items-center justify-between gap-3 flex-wrap">
                    <span className="text-xs text-slate-700">
                      Xác nhận chuyển dự án từ{' '}
                      <strong>{project.status}</strong> sang{' '}
                      <strong>{pendingStatusChange}</strong>?
                      {pendingStatusChange === 'Hoàn thành' &&
                        ' Hệ thống sẽ ghi nhận ngày kết thúc thực tế là hôm nay.'}
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPendingStatusChange(null)}
                        disabled={isChangingStatus}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={isChangingStatus}
                        onClick={() => handleConfirmStatusChange(pendingStatusChange)}
                        className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        {isChangingStatus && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Xác nhận</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Overview + Progress */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2 p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                <div className="flex items-center gap-2 text-slate-700">
                  <Calendar className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    Thời gian dự kiến:{' '}
                    <strong className="text-slate-900">
                      {formatDate(project.plannedStart)} → {formatDate(project.plannedEnd)}
                    </strong>
                    {project.actualEnd && (
                      <span className="ml-2 text-emerald-700 font-bold">
                        (Xong thực tế: {formatDate(project.actualEnd)})
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex items-start gap-2 text-slate-700">
                  <Users className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  <div>
                    <span>Phụ trách: </span>
                    <strong className="text-slate-900">
                      {project.assigneeNames && project.assigneeNames.length > 0
                        ? project.assigneeNames.join(', ')
                        : 'Chưa phân công'}
                    </strong>
                  </div>
                </div>
                {project.description && (
                  <p className="text-slate-600 leading-relaxed pt-1 border-t border-slate-200/70 whitespace-pre-line">
                    {project.description}
                  </p>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-white border border-slate-200 flex flex-col justify-center">
                <div className="flex items-center justify-between text-xs font-bold text-slate-600 mb-2">
                  <span>Tiến độ hoàn thành</span>
                  <span className="text-slate-900">
                    {progress.percent === null
                      ? 'Chưa có mốc'
                      : `${progress.percent}% (${progress.completed}/${progress.total})`}
                  </span>
                </div>
                <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      progress.percent === 100
                        ? 'bg-emerald-500'
                        : projectOverdue
                        ? 'bg-rose-500'
                        : 'bg-blue-600'
                    }`}
                    style={{ width: `${progress.percent ?? 0}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Milestones */}
            <section className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <FolderKanban className="w-4 h-4 text-blue-600" />
                  <span>Mốc công việc ({sortedMilestones.length})</span>
                </h3>
                {isAdminMode && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddMilestoneOpen((v) => !v);
                      setNewMilestoneDueDate(
                        project.plannedEnd || getTodayHoChiMinhDate()
                      );
                    }}
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Thêm mốc</span>
                  </button>
                )}
              </div>

              {/* Admin add milestone form */}
              {isAdminMode && isAddMilestoneOpen && (
                <form
                  onSubmit={handleAddMilestone}
                  className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200 grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end"
                >
                  <div className="sm:col-span-6">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Tên mốc công việc *
                    </label>
                    <input
                      type="text"
                      value={newMilestoneTitle}
                      onChange={(e) => setNewMilestoneTitle(e.target.value)}
                      placeholder="VD: Tháo dỡ & đi lại đường nước"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                      required
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-bold text-slate-700 mb-1">
                      Hạn hoàn thành *
                    </label>
                    <input
                      type="date"
                      value={newMilestoneDueDate}
                      onChange={(e) => setNewMilestoneDueDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                      required
                    />
                  </div>
                  <div className="sm:col-span-3 flex items-center gap-2">
                    <button
                      type="submit"
                      disabled={isSavingMilestone}
                      className="flex-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      {isSavingMilestone && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>Lưu mốc</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsAddMilestoneOpen(false)}
                      className="px-3 py-2 rounded-xl border border-slate-200 bg-white text-slate-600 text-xs font-bold cursor-pointer"
                    >
                      Đóng
                    </button>
                  </div>
                </form>
              )}

              {sortedMilestones.length === 0 ? (
                <div className="p-6 rounded-2xl border border-dashed border-slate-200 text-center text-xs text-slate-500">
                  Chưa có mốc công việc nào cho dự án này.
                </div>
              ) : (
                <div className="space-y-3">
                  {sortedMilestones.map((m, idx) => {
                    const mOverdue = isCsvcMilestoneOverdue(m, todayYmd);
                    const mPhotos = photos.filter((p) => p.milestoneId === m.id);
                    const beforePhotos = mPhotos.filter((p) => p.phase === 'before');
                    const afterPhotos = mPhotos.filter((p) => p.phase === 'after');
                    const isEditingThis = isAdminMode && editingMilestoneId === m.id;
                    const techDraft = techMilestoneDrafts[m.id] || {
                      status: m.status,
                      note: m.note || '',
                    };

                    return (
                      <div
                        key={m.id}
                        className={`p-4 rounded-2xl border space-y-3 ${
                          mOverdue
                            ? 'border-rose-200 bg-rose-50/30'
                            : m.status === 'Hoàn thành'
                            ? 'border-emerald-200 bg-emerald-50/20'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        {/* Milestone Header */}
                        <div className="flex items-start justify-between gap-3 flex-wrap">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="w-6 h-6 rounded-lg bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center">
                                {idx + 1}
                              </span>
                              <h4 className="text-sm font-bold text-slate-900">
                                {m.title}
                              </h4>
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${getCsvcMilestoneStatusBadgeClass(
                                  m.status
                                )}`}
                              >
                                {m.status}
                              </span>
                              {mOverdue && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-600 text-white">
                                  Trễ
                                </span>
                              )}
                            </div>

                            <div className="flex items-center gap-3 flex-wrap mt-1.5 text-[11px] text-slate-500">
                              <span className="flex items-center gap-1">
                                <Clock className="w-3 h-3" />
                                Hạn: <strong>{formatDate(m.dueDate)}</strong>
                              </span>
                              {m.status === 'Hoàn thành' && m.doneAt && (
                                <span className="text-emerald-700 font-semibold flex items-center gap-1">
                                  <CheckCircle2 className="w-3 h-3" />
                                  Hoàn thành {formatDateTime(m.doneAt)}
                                  {m.doneByName ? ` (${m.doneByName})` : ''}
                                </span>
                              )}
                            </div>

                            {m.note && !isEditingThis && !canTechEdit && (
                              <p className="mt-1.5 text-xs text-slate-600 bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-100">
                                Ghi chú: {m.note}
                              </p>
                            )}
                          </div>

                          {/* Admin Milestone Controls */}
                          {isAdminMode && !isEditingThis && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={idx === 0}
                                onClick={() => handleMoveMilestone(idx, 'up')}
                                title="Di chuyển lên"
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowUp className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={idx === sortedMilestones.length - 1}
                                onClick={() => handleMoveMilestone(idx, 'down')}
                                title="Di chuyển xuống"
                                className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100 disabled:opacity-30 cursor-pointer"
                              >
                                <ArrowDown className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => startEditMilestone(m)}
                                title="Sửa mốc"
                                className="p-1.5 rounded-lg border border-slate-200 text-blue-600 hover:bg-blue-50 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDeleteMilestoneId((curr) =>
                                    curr === m.id ? null : m.id
                                  )
                                }
                                title="Xóa mốc"
                                className="p-1.5 rounded-lg border border-slate-200 text-rose-600 hover:bg-rose-50 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        {/* Admin Delete Confirm */}
                        {isAdminMode && confirmDeleteMilestoneId === m.id && (
                          <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 flex items-center justify-between gap-2 text-xs">
                            <span className="text-rose-900 font-semibold">
                              Xóa mốc "{m.title}" và toàn bộ ảnh thuộc mốc này?
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteMilestoneId(null)}
                                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-bold text-slate-600 cursor-pointer"
                              >
                                Hủy
                              </button>
                              <button
                                type="button"
                                disabled={isSavingMilestone}
                                onClick={() => handleDeleteMilestone(m)}
                                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer"
                              >
                                Xác nhận xóa
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Admin Edit Milestone Form */}
                        {isEditingThis && (
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  Tên mốc
                                </label>
                                <input
                                  type="text"
                                  value={editMilestoneTitle}
                                  onChange={(e) => setEditMilestoneTitle(e.target.value)}
                                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                                />
                              </div>
                              <div>
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  Hạn hoàn thành
                                </label>
                                <input
                                  type="date"
                                  value={editMilestoneDueDate}
                                  onChange={(e) => setEditMilestoneDueDate(e.target.value)}
                                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                                />
                              </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                              <div>
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  Trạng thái
                                </label>
                                <select
                                  value={editMilestoneStatus}
                                  onChange={(e) =>
                                    setEditMilestoneStatus(
                                      e.target.value as CsvcMilestoneStatus
                                    )
                                  }
                                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                                >
                                  {CSVC_MILESTONE_STATUSES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  Ghi chú
                                </label>
                                <input
                                  type="text"
                                  value={editMilestoneNote}
                                  onChange={(e) => setEditMilestoneNote(e.target.value)}
                                  placeholder="Ghi chú..."
                                  className="w-full px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs"
                                />
                              </div>
                            </div>
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingMilestoneId(null)}
                                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-600 cursor-pointer"
                              >
                                Hủy
                              </button>
                              <button
                                type="button"
                                disabled={isSavingMilestone}
                                onClick={() => handleSaveEditMilestone(m)}
                                className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                              >
                                Lưu mốc
                              </button>
                            </div>
                          </div>
                        )}

                        {/* Technician Milestone Update Controls */}
                        {canTechEdit && (
                          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                              <div className="sm:col-span-4">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  Cập nhật trạng thái
                                </label>
                                <select
                                  value={techDraft.status}
                                  onChange={(e) =>
                                    setTechMilestoneDrafts((prev) => ({
                                      ...prev,
                                      [m.id]: {
                                        ...techDraft,
                                        status: e.target.value as CsvcMilestoneStatus,
                                      },
                                    }))
                                  }
                                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold"
                                >
                                  {CSVC_MILESTONE_STATUSES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <div className="sm:col-span-5">
                                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                                  Ghi chú thực hiện
                                </label>
                                <input
                                  type="text"
                                  value={techDraft.note}
                                  onChange={(e) =>
                                    setTechMilestoneDrafts((prev) => ({
                                      ...prev,
                                      [m.id]: {
                                        ...techDraft,
                                        note: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder="Ghi chú tiến độ, phát sinh..."
                                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                                />
                              </div>
                              <div className="sm:col-span-3">
                                <button
                                  type="button"
                                  disabled={savingTechMilestoneId === m.id}
                                  onClick={() => handleSaveTechMilestone(m)}
                                  className="w-full px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                                >
                                  {savingTechMilestoneId === m.id && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  )}
                                  <span>Lưu cập nhật</span>
                                </button>
                              </div>
                            </div>
                            {techDraft.status === 'Hoàn thành' && afterPhotos.length === 0 && (
                              <div className="text-[11px] text-amber-800 font-semibold">
                                Lưu ý: Cần có ít nhất 1 ảnh Sau của mốc mới có thể chuyển sang Hoàn thành.
                              </div>
                            )}
                          </div>
                        )}

                        {/* Before / After Photos per Milestone */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                          {(['before', 'after'] as CsvcPhotoPhase[]).map((phase) => {
                            const phasePhotos =
                              phase === 'before' ? beforePhotos : afterPhotos;
                            const phaseLabel =
                              phase === 'before' ? 'Ảnh Trước' : 'Ảnh Sau';
                            const key = `${m.id}_${phase}`;
                            const isPickerOpen = activePhotoPickerKey === key;
                            const slots = pendingPhotoSlots[key] || [];
                            const remainingCount = Math.max(
                              0,
                              MAX_CSVC_PHOTOS_PER_PHASE - phasePhotos.length
                            );

                            return (
                              <div
                                key={phase}
                                className="p-3 rounded-xl bg-slate-50/70 border border-slate-200/80 space-y-2"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                                    <Camera className="w-3.5 h-3.5 text-slate-500" />
                                    <span>
                                      {phaseLabel} ({phasePhotos.length}/
                                      {MAX_CSVC_PHOTOS_PER_PHASE})
                                    </span>
                                  </span>
                                  {canAddPhotos && remainingCount > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setActivePhotoPickerKey((curr) =>
                                          curr === key ? null : key
                                        )
                                      }
                                      className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 hover:border-blue-400 text-blue-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                                    >
                                      <Plus className="w-3 h-3" />
                                      <span>{isPickerOpen ? 'Đóng' : 'Thêm ảnh'}</span>
                                    </button>
                                  )}
                                </div>

                                {phasePhotos.length === 0 ? (
                                  <div className="text-[11px] text-slate-400 italic py-1">
                                    Chưa có {phaseLabel.toLowerCase()}
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-4 gap-2">
                                    {phasePhotos.map((p) => {
                                      const canDeleteThisPhoto =
                                        isAdminMode ||
                                        (p.takenBy === currentUser.uid &&
                                          isCsvcProjectEditableByTech(project.status));
                                      return (
                                        <div
                                          key={p.id}
                                          className="relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-white group"
                                        >
                                          <img
                                            src={p.thumb || p.imageData}
                                            alt={phaseLabel}
                                            onClick={() =>
                                              setPreviewPhoto(
                                                mapCsvcPhotoToLightboxPhoto(p, m.id)
                                              )
                                            }
                                            className="w-full h-full object-cover cursor-pointer hover:opacity-90 transition-opacity"
                                          />
                                          {canDeleteThisPhoto && (
                                            <button
                                              type="button"
                                              disabled={deletingPhotoId === p.id}
                                              onClick={() =>
                                                handleDeletePhoto(p, m.title)
                                              }
                                              title="Xóa ảnh"
                                              className="absolute top-1 right-1 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600 cursor-pointer"
                                            >
                                              {deletingPhotoId === p.id ? (
                                                <Loader2 className="w-3 h-3 animate-spin" />
                                              ) : (
                                                <Trash2 className="w-3 h-3" />
                                              )}
                                            </button>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}

                                {canAddPhotos && isPickerOpen && remainingCount > 0 && (
                                  <div className="pt-2 border-t border-slate-200 space-y-2">
                                    <KitPhotoPickerField
                                      label={`Chọn ${phaseLabel.toLowerCase()} (tối đa ${remainingCount} ảnh nữa)`}
                                      maxCount={remainingCount}
                                      photos={slots}
                                      onChange={getPickerSlotsUpdater(key)}
                                      disabled={uploadingPhotoKey === key}
                                    />
                                    {slots.length > 0 && (
                                      <button
                                        type="button"
                                        disabled={
                                          uploadingPhotoKey === key ||
                                          slots.some((s) => s.status === 'compressing')
                                        }
                                        onClick={() =>
                                          handleUploadPhasePhotos(m, phase)
                                        }
                                        className="w-full py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                                      >
                                        {uploadingPhotoKey === key ? (
                                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                        ) : (
                                          <Upload className="w-3.5 h-3.5" />
                                        )}
                                        <span>Lưu {slots.length} ảnh lên dự án</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Linked Work Orders — Ẩn với Cửa hàng trưởng */}
            {!isRequesterMode && (
              <section className="space-y-3 pt-2 border-t border-slate-100">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-teal-600" />
                    <span>Công việc liên quan ({linkedOrders.length})</span>
                  </h3>
                  {isAdminMode && (
                    <button
                      type="button"
                      onClick={() => setIsOrderPickerOpen((v) => !v)}
                      className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>
                        {isOrderPickerOpen ? 'Đóng chọn việc' : 'Gắn / gỡ công việc'}
                      </span>
                    </button>
                  )}
                </div>

                {isAdminMode && isOrderPickerOpen && (
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <input
                      type="text"
                      value={orderSearch}
                      onChange={(e) => setOrderSearch(e.target.value)}
                      placeholder="Tìm theo mã CV, tiêu đề hoặc cửa hàng..."
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs"
                    />
                    <div className="max-h-52 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
                      {candidateOrders.length === 0 ? (
                        <div className="p-3 text-xs text-slate-400 text-center">
                          Không có công việc phù hợp
                        </div>
                      ) : (
                        candidateOrders.map((wo) => {
                          const isLinked = (project.linkedOrderIds || []).includes(wo.id);
                          return (
                            <button
                              key={wo.id}
                              type="button"
                              disabled={savingLinkedOrders}
                              onClick={() => handleToggleLinkedOrder(wo)}
                              className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                                isLinked ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                              }`}
                            >
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span className="font-mono font-bold text-blue-700">
                                    {wo.code || wo.id}
                                  </span>
                                  <span className="text-[11px] text-slate-500">
                                    {wo.status}
                                  </span>
                                </div>
                                <div className="font-semibold text-slate-800 truncate">
                                  {wo.title}
                                </div>
                              </div>
                              <div
                                className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                                  isLinked
                                    ? 'bg-teal-600 border-teal-600 text-white'
                                    : 'border-slate-300 bg-white'
                                }`}
                              >
                                {isLinked && <Check className="w-3.5 h-3.5" />}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                )}

                {linkedOrders.length === 0 ? (
                  <div className="p-4 rounded-2xl border border-dashed border-slate-200 text-xs text-slate-400 text-center">
                    Chưa gắn công việc phát sinh nào.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {linkedOrders.map((wo) => (
                      <div
                        key={wo.id}
                        className="p-3 rounded-2xl border border-slate-200 bg-white hover:border-blue-300 transition-all flex items-center justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => onOpenWorkOrder(wo)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-lg border border-blue-100">
                              {wo.code || wo.id}
                            </span>
                            <span className="text-[11px] font-semibold text-slate-600">
                              {wo.status}
                            </span>
                          </div>
                          <div className="text-xs font-bold text-slate-900 mt-1 truncate flex items-center gap-1">
                            <span className="truncate">{wo.title}</span>
                            <ExternalLink className="w-3 h-3 text-slate-400 shrink-0" />
                          </div>
                        </button>
                        {isAdminMode && (
                          <button
                            type="button"
                            disabled={savingLinkedOrders}
                            onClick={() => handleToggleLinkedOrder(wo)}
                            title="Gỡ liên kết"
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer shrink-0"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Internal Project Log — TUYỆT ĐỐI KHÔNG truy vấn hoặc hiển thị cho Cửa hàng trưởng */}
            {!isRequesterMode && (
              <section className="space-y-3 pt-2 border-t border-slate-100">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <History className="w-4 h-4 text-slate-600" />
                  <span>Nhật ký dự án ({logs.length})</span>
                </h3>
                {logs.length === 0 ? (
                  <div className="text-xs text-slate-400">Chưa có nhật ký hoạt động.</div>
                ) : (
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {logs.map((log) => {
                      const badge = getLogTypeBadgeMeta(log.type);
                      return (
                        <div
                          key={log.id}
                          className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-xs flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}
                              >
                                {badge.label}
                              </span>
                              <span className="font-bold text-slate-800">
                                {log.actorName}
                              </span>
                              <span className="text-[11px] text-slate-400">
                                {formatDateTime(log.at)}
                              </span>
                            </div>
                            <div className="text-slate-700 mt-1">{log.text}</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            )}
          </div>
        </div>
      </div>

      {/* Lightbox phóng to ảnh */}
      <KitPhotoLightbox
        photo={previewPhoto}
        onClose={() => setPreviewPhoto(null)}
      />
    </>
  );
};
