import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  FolderKanban,
  Plus,
  Search,
  MapPin,
  Calendar,
  Users,
  AlertTriangle,
  Loader2,
  CheckCircle2,
  ChevronRight,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../services/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  CsvcMilestone,
  CsvcProject,
  CsvcProjectStatus,
  LocationItem,
  UserProfile,
  WorkOrder,
} from '../../types';
import {
  computeCsvcProgress,
  isCsvcProjectFinished,
  isCsvcProjectOverdue,
} from '../../services/csvcService';
import { getTodayHoChiMinhDate } from '../../services/toolKitService';
import { formatDate } from '../../utils/formatters';
import { CsvcProjectFormModal } from './CsvcProjectFormModal';
import {
  CsvcProjectDetailModal,
  getCsvcProjectStatusBadgeClass,
} from './CsvcProjectDetailModal';

interface CsvcProjectsViewProps {
  locations: LocationItem[];
  technicians: UserProfile[];
  workOrders: WorkOrder[];
  adminViewAsTech?: boolean;
  onOpenWorkOrder: (wo: WorkOrder) => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

type ListBucket = 'active' | 'finished';

const ACTIVE_STATUS_OPTIONS: CsvcProjectStatus[] = [
  'Lập kế hoạch',
  'Đang thực hiện',
  'Tạm dừng',
];

const FINISHED_STATUS_OPTIONS: CsvcProjectStatus[] = ['Hoàn thành', 'Đã hủy'];

export const CsvcProjectsView: React.FC<CsvcProjectsViewProps> = ({
  locations,
  technicians,
  workOrders,
  adminViewAsTech = false,
  onOpenWorkOrder,
  onSuccessToast,
  onErrorToast,
}) => {
  const {
    currentUser,
    userProfile,
    isAdmin,
    isTechnician,
    isRequester,
    userLocationIds,
  } = useAuth();

  const isAdminMode = isAdmin && !adminViewAsTech;
  const isTechMode = !isAdminMode && isTechnician;
  const isRequesterMode = !isAdminMode && !isTechMode && isRequester;
  const canAccess = isAdmin || isTechnician || isRequester;

  const [projects, setProjects] = useState<CsvcProject[]>([]);
  const [milestonesById, setMilestonesById] = useState<
    Record<string, CsvcMilestone>
  >({});
  const [isLoading, setIsLoading] = useState(true);

  const [bucket, setBucket] = useState<ListBucket>('active');
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [locationFilter, setLocationFilter] = useState<string>('all');

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<CsvcProject | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const userLocationsKey = useMemo(
    () => (userLocationIds ? [...userLocationIds].sort().join(',') : ''),
    [userLocationIds]
  );

  // 1. Subscribe danh sách dự án theo đúng vai trò
  useEffect(() => {
    if (!currentUser || !canAccess) {
      setProjects([]);
      setIsLoading(false);
      return;
    }

    setIsLoading(true);
    const unsubs: Array<() => void> = [];

    if (isAdminMode) {
      unsubs.push(
        onSnapshot(
          collection(db, 'csvcProjects'),
          (snap) => {
            const list = snap.docs.map(
              (d) => ({ id: d.id, ...d.data() } as CsvcProject)
            );
            list.sort((a, b) =>
              (b.createdAt || '').localeCompare(a.createdAt || '')
            );
            setProjects(list);
            setIsLoading(false);
          },
          (err) => {
            handleFirestoreError(err, OperationType.GET, 'csvcProjects');
            setIsLoading(false);
          }
        )
      );
    } else if (isTechMode) {
      const qTech = query(
        collection(db, 'csvcProjects'),
        where('assigneeIds', 'array-contains', currentUser.uid)
      );
      unsubs.push(
        onSnapshot(
          qTech,
          (snap) => {
            const list = snap.docs.map(
              (d) => ({ id: d.id, ...d.data() } as CsvcProject)
            );
            list.sort((a, b) =>
              (b.createdAt || '').localeCompare(a.createdAt || '')
            );
            setProjects(list);
            setIsLoading(false);
          },
          (err) => {
            handleFirestoreError(err, OperationType.GET, 'csvcProjects');
            setIsLoading(false);
          }
        )
      );
    } else if (isRequesterMode) {
      const locIds = userLocationsKey ? userLocationsKey.split(',').filter(Boolean) : [];
      if (locIds.length === 0) {
        setProjects([]);
        setIsLoading(false);
        return;
      }

      const chunkMap: Record<string, Map<string, CsvcProject>> = {};
      const recompute = () => {
        const merged = new Map<string, CsvcProject>();
        Object.values(chunkMap).forEach((m) => {
          m.forEach((v, k) => merged.set(k, v));
        });
        const list = Array.from(merged.values()).sort((a, b) =>
          (b.createdAt || '').localeCompare(a.createdAt || '')
        );
        setProjects(list);
        setIsLoading(false);
      };

      const chunkSize = 10;
      for (let i = 0; i < locIds.length; i += chunkSize) {
        const chunk = locIds.slice(i, i + chunkSize);
        const key = `loc_${i}`;
        chunkMap[key] = new Map();
        const qLoc = query(
          collection(db, 'csvcProjects'),
          chunk.length === 1
            ? where('locationId', '==', chunk[0])
            : where('locationId', 'in', chunk)
        );
        unsubs.push(
          onSnapshot(
            qLoc,
            (snap) => {
              chunkMap[key].clear();
              snap.docs.forEach((d) =>
                chunkMap[key].set(d.id, { id: d.id, ...d.data() } as CsvcProject)
              );
              recompute();
            },
            (err) => {
              handleFirestoreError(err, OperationType.GET, 'csvcProjects');
              setIsLoading(false);
            }
          )
        );
      }
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [
    currentUser?.uid,
    canAccess,
    isAdminMode,
    isTechMode,
    isRequesterMode,
    userLocationsKey,
  ]);

  // 2. Subscribe mốc công việc theo các dự án đang hiển thị (để tính % tiến độ)
  const visibleProjectIdsKey = useMemo(
    () =>
      projects
        .map((p) => p.id)
        .sort()
        .join(','),
    [projects]
  );

  useEffect(() => {
    const projectIds = visibleProjectIdsKey
      ? visibleProjectIdsKey.split(',').filter(Boolean)
      : [];
    if (projectIds.length === 0) {
      setMilestonesById({});
      return;
    }

    const chunkMap: Record<string, Map<string, CsvcMilestone>> = {};
    const unsubs: Array<() => void> = [];

    const recompute = () => {
      const next: Record<string, CsvcMilestone> = {};
      Object.values(chunkMap).forEach((m) => {
        m.forEach((v, k) => {
          next[k] = v;
        });
      });
      setMilestonesById(next);
    };

    const chunkSize = 10;
    for (let i = 0; i < projectIds.length; i += chunkSize) {
      const chunk = projectIds.slice(i, i + chunkSize);
      const key = `m_${i}`;
      chunkMap[key] = new Map();
      const qMilestones = query(
        collection(db, 'csvcMilestones'),
        chunk.length === 1
          ? where('projectId', '==', chunk[0])
          : where('projectId', 'in', chunk)
      );
      unsubs.push(
        onSnapshot(
          qMilestones,
          (snap) => {
            chunkMap[key].clear();
            snap.docs.forEach((d) =>
              chunkMap[key].set(d.id, { id: d.id, ...d.data() } as CsvcMilestone)
            );
            recompute();
          },
          (err) => {
            handleFirestoreError(err, OperationType.GET, 'csvcMilestones');
          }
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [visibleProjectIdsKey]);

  const milestonesByProject = useMemo(() => {
    const map: Record<string, CsvcMilestone[]> = {};
    Object.values(milestonesById).forEach((m) => {
      if (!map[m.projectId]) map[m.projectId] = [];
      map[m.projectId].push(m);
    });
    return map;
  }, [milestonesById]);

  const todayYmd = getTodayHoChiMinhDate();

  const activeCount = useMemo(
    () => projects.filter((p) => !isCsvcProjectFinished(p.status)).length,
    [projects]
  );
  const finishedCount = useMemo(
    () => projects.filter((p) => isCsvcProjectFinished(p.status)).length,
    [projects]
  );

  // Reset status filter khi đổi tab nếu status cũ không thuộc nhóm hiện tại
  useEffect(() => {
    if (statusFilter === 'all') return;
    const allowed =
      bucket === 'active' ? ACTIVE_STATUS_OPTIONS : FINISHED_STATUS_OPTIONS;
    if (!allowed.includes(statusFilter as CsvcProjectStatus)) {
      setStatusFilter('all');
    }
  }, [bucket, statusFilter]);

  const availableLocationsForFilter = useMemo(() => {
    if (isRequesterMode) {
      const idSet = new Set(userLocationIds || []);
      return locations.filter((l) => idSet.has(l.id));
    }
    return [...locations].sort((a, b) =>
      (a.name || '').localeCompare(b.name || '', 'vi')
    );
  }, [locations, isRequesterMode, userLocationIds]);

  const filteredProjects = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return projects.filter((p) => {
      const finished = isCsvcProjectFinished(p.status);
      if (bucket === 'active' && finished) return false;
      if (bucket === 'finished' && !finished) return false;
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (locationFilter !== 'all' && p.locationId !== locationFilter) return false;
      if (q) {
        const hay = `${p.title} ${p.locationName} ${(p.assigneeNames || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [projects, bucket, statusFilter, locationFilter, searchTerm]);

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) || null,
    [projects, selectedProjectId]
  );

  const selectedProjectMilestones = useMemo(() => {
    if (!selectedProject) return [];
    return milestonesByProject[selectedProject.id] || [];
  }, [milestonesByProject, selectedProject]);

  if (!canAccess || !userProfile) {
    return null;
  }

  const statusOptions =
    bucket === 'active' ? ACTIVE_STATUS_OPTIONS : FINISHED_STATUS_OPTIONS;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto space-y-5 pb-24">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-black text-slate-900 flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shadow-sm">
              <FolderKanban className="w-5 h-5" />
            </span>
            <span>Dự án CSVC</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            {isAdminMode
              ? 'Quản lý các dự án cải tạo, sửa chữa cơ sở vật chất và tiến độ từng mốc'
              : isTechMode
              ? 'Các dự án cơ sở vật chất bạn được phân công thực hiện'
              : 'Theo dõi tiến độ và hình ảnh các dự án CSVC tại cửa hàng của bạn'}
          </p>
        </div>

        {isAdminMode && (
          <button
            type="button"
            onClick={() => {
              setEditingProject(null);
              setIsFormOpen(true);
            }}
            className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo dự án</span>
          </button>
        )}
      </div>

      {/* Bucket Tabs + Filters */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 sm:p-4 space-y-3 shadow-2xs">
        <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
          <button
            type="button"
            onClick={() => setBucket('active')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              bucket === 'active'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Đang triển khai ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setBucket('finished')}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              bucket === 'finished'
                ? 'bg-slate-800 text-white shadow-xs'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            }`}
          >
            Đã kết thúc ({finishedCount})
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-5 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm tên dự án, cửa hàng, kỹ thuật viên..."
              className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div className="sm:col-span-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tất cả trạng thái</option>
              {statusOptions.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-4">
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white"
            >
              <option value="all">Tất cả cửa hàng</option>
              {availableLocationsForFilter.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Project List */}
      {isLoading ? (
        <div className="p-12 bg-white rounded-2xl border border-slate-200 flex flex-col items-center justify-center text-slate-400 gap-2">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600" />
          <span className="text-xs font-medium">Đang tải danh sách dự án CSVC...</span>
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="p-12 bg-white rounded-2xl border border-dashed border-slate-200 text-center space-y-2">
          <CheckCircle2 className="w-9 h-9 mx-auto text-slate-300" />
          <div className="text-sm font-bold text-slate-700">
            {bucket === 'active'
              ? 'Không có dự án đang triển khai phù hợp'
              : 'Chưa có dự án nào đã kết thúc'}
          </div>
          <p className="text-xs text-slate-400">
            {isAdminMode && bucket === 'active'
              ? 'Bấm "Tạo dự án" để khởi tạo dự án CSVC mới.'
              : 'Thử thay đổi bộ lọc hoặc từ khóa tìm kiếm.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredProjects.map((project) => {
            const pMilestones = milestonesByProject[project.id] || [];
            const progress = computeCsvcProgress(pMilestones);
            const overdue = isCsvcProjectOverdue(project, todayYmd);

            return (
              <button
                key={project.id}
                type="button"
                onClick={() => setSelectedProjectId(project.id)}
                className={`text-left p-4 sm:p-5 rounded-2xl border transition-all hover:shadow-md active:scale-[0.99] cursor-pointer space-y-3 bg-white ${
                  overdue
                    ? 'border-rose-300 ring-1 ring-rose-100'
                    : 'border-slate-200 hover:border-blue-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${getCsvcProjectStatusBadgeClass(
                          project.status
                        )}`}
                      >
                        {project.status}
                      </span>
                      {overdue && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-600 text-white">
                          <AlertTriangle className="w-3 h-3" />
                          Trễ tiến độ
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm sm:text-base font-black text-slate-900 mt-2 line-clamp-2">
                      {project.title}
                    </h3>
                  </div>
                  <ChevronRight className="w-5 h-5 text-slate-400 shrink-0 mt-1" />
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-600">
                  <span className="inline-flex items-center gap-1 font-semibold">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {project.locationName}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    Hạn: <strong>{formatDate(project.plannedEnd)}</strong>
                  </span>
                </div>

                {/* Progress bar */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-500 font-medium">Tiến độ mốc</span>
                    <span className="font-bold text-slate-800">
                      {progress.percent === null
                        ? 'Chưa có mốc'
                        : `${progress.percent}% (${progress.completed}/${progress.total})`}
                    </span>
                  </div>
                  <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        progress.percent === 100
                          ? 'bg-emerald-500'
                          : overdue
                          ? 'bg-rose-500'
                          : 'bg-blue-600'
                      }`}
                      style={{ width: `${progress.percent ?? 0}%` }}
                    />
                  </div>
                </div>

                {/* Assignees */}
                <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Users className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">
                      {project.assigneeNames && project.assigneeNames.length > 0
                        ? project.assigneeNames.join(', ')
                        : 'Chưa phân công KTV'}
                    </span>
                  </span>
                  {project.actualEnd && (
                    <span className="text-emerald-700 font-semibold shrink-0">
                      Xong: {formatDate(project.actualEnd)}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Modal tạo / sửa dự án (Admin) */}
      {isAdminMode && (
        <CsvcProjectFormModal
          isOpen={isFormOpen}
          onClose={() => {
            setIsFormOpen(false);
            setEditingProject(null);
          }}
          editingProject={editingProject}
          locations={locations}
          technicians={technicians}
          currentAdmin={userProfile}
          onSaved={(msg) => onSuccessToast(msg)}
          onError={(msg) => onErrorToast(msg)}
        />
      )}

      {/* Modal chi tiết dự án */}
      {selectedProject && (
        <CsvcProjectDetailModal
          project={selectedProject}
          milestones={selectedProjectMilestones}
          workOrders={workOrders}
          currentUser={userProfile}
          isAdminMode={isAdminMode}
          isTechMode={isTechMode}
          isRequesterMode={isRequesterMode}
          onClose={() => setSelectedProjectId(null)}
          onEditProject={(proj) => {
            setEditingProject(proj);
            setIsFormOpen(true);
          }}
          onOpenWorkOrder={onOpenWorkOrder}
          onSuccessToast={onSuccessToast}
          onErrorToast={onErrorToast}
        />
      )}
    </div>
  );
};
