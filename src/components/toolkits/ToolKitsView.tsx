import React, { useState, useEffect, useMemo } from 'react';
import {
  collection,
  doc,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  Wrench,
  FileSpreadsheet,
  Plus,
  Search,
  FileText,
  Clock,
  CheckCircle2,
  Calendar,
  UserCheck,
  Loader2,
  Package,
  ShieldAlert,
  AlertTriangle,
  HelpCircle,
  ShoppingBag,
  RefreshCw,
  XCircle,
  RotateCcw,
  BellRing,
  Image as ImageIcon,
  Check,
  ClipboardCheck,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../services/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  CompanySettings,
  LocationItem,
  ToolKit,
  ToolKitCheck,
  ToolKitEvent,
  ToolKitItem,
  ToolKitPhoto,
  ToolKitReport,
  ToolKitReportKind,
  ToolKitTemplate,
  ToolKitValue,
  UserProfile,
} from '../../types';
import {
  getKitItemSupplementOverdueDays,
  getToolKitCheckOverdueDays,
  kitHasOverdueSupplement,
  STANDARD_TOOLKIT_TEMPLATE_DOC_ID,
} from '../../services/toolKitService';
import {
  formatDate,
  formatDateTime,
  formatVND,
  normalizeVietnamese,
} from '../../utils/formatters';
import {
  exportToolKitHandoverPdf,
  exportToolKitRecallPdf,
} from '../../utils/toolKitPdfExport';
import { ToolKitTemplateModal } from './ToolKitTemplateModal';
import { IssueToolKitModal } from './IssueToolKitModal';
import {
  getKitEventTypeLabel,
  getKitItemStatusBadgeClass,
  ToolKitDetailModal,
} from './ToolKitDetailModal';
import { SharedMachinesTab } from './SharedMachinesTab';
import { ToolKitReportModal } from './ToolKitReportModal';
import {
  ToolKitConfirmSupplementModal,
  ToolKitMarkLostModal,
  ToolKitRecallModal,
  ToolKitRejectReportModal,
  ToolKitReplaceModal,
} from './ToolKitAdminActionModals';
import { KitPhotoLightbox } from './KitPhotoLightbox';
import { AdminChecksTab } from './AdminChecksTab';
import { TechToolKitCheckModal } from './TechToolKitCheckModal';

interface ToolKitsViewProps {
  technicians: UserProfile[];
  locations: LocationItem[];
  adminViewAsTech?: boolean;
  initialSubTab?: 'personal' | 'shared' | 'checks';
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

type ToolKitsSubTab = 'personal' | 'shared' | 'checks';
type AdminKitListTab = 'holding' | 'recalled';

function getReportKindMeta(kind: ToolKitReportKind): {
  label: string;
  badgeClass: string;
} {
  switch (kind) {
    case 'hỏng':
      return {
        label: 'Báo hỏng',
        badgeClass: 'bg-orange-50 text-orange-800 border-orange-200',
      };
    case 'mất':
      return {
        label: 'Báo mất',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'đã mua bổ sung':
      return {
        label: 'Đã mua bổ sung',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
  }
}

function getReportStatusMeta(status: ToolKitReport['status']): {
  label: string;
  badgeClass: string;
} {
  switch (status) {
    case 'Đã xử lý':
      return {
        label: 'Đã xử lý',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      };
    case 'Từ chối':
      return {
        label: 'Từ chối',
        badgeClass: 'bg-rose-50 text-rose-700 border-rose-200',
      };
    case 'Chờ xử lý':
    default:
      return {
        label: 'Chờ xử lý',
        badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
      };
  }
}

export const ToolKitsView: React.FC<ToolKitsViewProps> = ({
  technicians,
  locations,
  adminViewAsTech = false,
  initialSubTab,
  onSuccessToast,
  onErrorToast,
}) => {
  const { currentUser, userProfile, isAdmin, isTechnician } = useAuth();
  const [subTab, setSubTab] = useState<ToolKitsSubTab>(initialSubTab || 'personal');

  const isAdminMode = isAdmin && !adminViewAsTech;
  const canAccess = isAdmin || isTechnician;

  useEffect(() => {
    if (initialSubTab) {
      if (initialSubTab === 'checks' && !isAdminMode) {
        setSubTab('personal');
      } else {
        setSubTab(initialSubTab);
      }
    }
  }, [initialSubTab, isAdminMode]);

  useEffect(() => {
    if (subTab === 'checks' && !isAdminMode) {
      setSubTab('personal');
    }
  }, [subTab, isAdminMode]);

  // Dữ liệu Firestore
  const [template, setTemplate] = useState<ToolKitTemplate | null>(null);
  const [kits, setKits] = useState<ToolKit[]>([]);
  const [valuesMap, setValuesMap] = useState<Record<string, ToolKitValue>>({});
  const [events, setEvents] = useState<ToolKitEvent[]>([]);
  const [reports, setReports] = useState<ToolKitReport[]>([]);
  const [checks, setChecks] = useState<ToolKitCheck[]>([]);
  const [kitPhotos, setKitPhotos] = useState<ToolKitPhoto[]>([]);
  const [companyProfile, setCompanyProfile] = useState<CompanySettings | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  // State giao diện Admin
  const [searchTerm, setSearchTerm] = useState('');
  const [adminKitTab, setAdminKitTab] = useState<AdminKitListTab>('holding');
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [isIssueModalOpen, setIsIssueModalOpen] = useState(false);
  const [selectedKitId, setSelectedKitId] = useState<string | null>(null);
  const [exportingKitId, setExportingKitId] = useState<string | null>(null);
  const [recallTargetKit, setRecallTargetKit] = useState<ToolKit | null>(null);

  // Admin xử lý báo cáo chờ
  const [adminReportAction, setAdminReportAction] = useState<{
    action: 'replace' | 'mark_lost' | 'restock' | 'reject';
    report: ToolKitReport;
    kit: ToolKit | null;
    item: ToolKitItem | null;
  } | null>(null);

  // Admin xử lý ngay món Hỏng / Mất từ phiếu kiểm kê đã xác nhận
  const [adminCheckKitAction, setAdminCheckKitAction] = useState<{
    action: 'replace' | 'mark_lost';
    kit: ToolKit;
    item: ToolKitItem;
  } | null>(null);

  // State Kỹ thuật viên gửi báo cáo / kiểm kê
  const [techReportTarget, setTechReportTarget] = useState<{
    kit: ToolKit;
    item: ToolKitItem;
    kind: ToolKitReportKind;
  } | null>(null);
  const [activeTechCheckId, setActiveTechCheckId] = useState<string | null>(null);

  // Lightbox phóng to ảnh
  const [previewPhoto, setPreviewPhoto] = useState<ToolKitPhoto | null>(null);

  useEffect(() => {
    if (!currentUser || !canAccess) return;

    setIsLoading(true);
    const unsubs: Array<() => void> = [];

    if (isAdminMode) {
      // Admin đọc: toolKitTemplates/standard, toolKits, toolKitValues, toolKitEvents, toolKitReports, toolPhotos (kind='kit'), companyProfile
      unsubs.push(
        onSnapshot(
          doc(db, 'toolKitTemplates', STANDARD_TOOLKIT_TEMPLATE_DOC_ID),
          (snap) => {
            if (snap.exists()) {
              setTemplate(snap.data() as ToolKitTemplate);
            } else {
              setTemplate(null);
            }
          },
          (err) => {
            handleFirestoreError(
              err,
              OperationType.GET,
              `toolKitTemplates/${STANDARD_TOOLKIT_TEMPLATE_DOC_ID}`
            );
          }
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'toolKits'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKit, 'id'>),
              id: d.id,
            }));
            setKits(list);
            setIsLoading(false);
          },
          (err) => {
            setIsLoading(false);
            handleFirestoreError(err, OperationType.LIST, 'toolKits');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'toolKitValues'),
          (snap) => {
            const map: Record<string, ToolKitValue> = {};
            snap.docs.forEach((d) => {
              map[d.id] = {
                ...(d.data() as Omit<ToolKitValue, 'id'>),
                id: d.id,
              };
            });
            setValuesMap(map);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolKitValues');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'toolKitEvents'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitEvent, 'id'>),
              id: d.id,
            }));
            setEvents(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolKitEvents');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'toolKitReports'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitReport, 'id'>),
              id: d.id,
            }));
            setReports(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolKitReports');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'toolPhotos'), where('kind', '==', 'kit')),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitPhoto, 'id'>),
              id: d.id,
            }));
            setKitPhotos(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolPhotos');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          collection(db, 'toolKitChecks'),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitCheck, 'id'>),
              id: d.id,
            }));
            setChecks(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolKitChecks');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          doc(db, 'systemSettings', 'companyProfile'),
          (snap) => {
            if (snap.exists()) {
              setCompanyProfile(snap.data() as CompanySettings);
            }
          },
          () => {
            // Không chặn màn hình nếu chưa cấu hình companyProfile
          }
        )
      );
    } else {
      // Kỹ thuật viên CHỈ đọc toolKits/toolKitEvents (where technicianId == uid),
      // toolKitReports (BẮT BUỘC where reporterId == uid), toolPhotos (where kind == 'kit' && ownerId == uid)
      // TUYỆT ĐỐI không đọc toolKitTemplates hay toolKitValues
      setTemplate(null);
      setValuesMap({});
      setCompanyProfile(null);

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'toolKits'),
            where('technicianId', '==', currentUser.uid)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKit, 'id'>),
              id: d.id,
            }));
            setKits(list);
            setIsLoading(false);
          },
          (err) => {
            setIsLoading(false);
            handleFirestoreError(err, OperationType.LIST, 'toolKits');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'toolKitEvents'),
            where('technicianId', '==', currentUser.uid)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitEvent, 'id'>),
              id: d.id,
            }));
            setEvents(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolKitEvents');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'toolKitReports'),
            where('reporterId', '==', currentUser.uid)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitReport, 'id'>),
              id: d.id,
            }));
            setReports(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolKitReports');
          }
        )
      );

      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'toolPhotos'),
            where('kind', '==', 'kit'),
            where('ownerId', '==', currentUser.uid)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitPhoto, 'id'>),
              id: d.id,
            }));
            setKitPhotos(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolPhotos');
          }
        )
      );

      // Kỹ thuật viên CHỈ truy vấn toolKitChecks với where('technicianId', '==', uid)
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'toolKitChecks'),
            where('technicianId', '==', currentUser.uid)
          ),
          (snap) => {
            const list = snap.docs.map((d) => ({
              ...(d.data() as Omit<ToolKitCheck, 'id'>),
              id: d.id,
            }));
            setChecks(list);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolKitChecks');
          }
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [currentUser, canAccess, isAdminMode]);

  const templateSummary = useMemo(() => {
    if (!template?.items) return { itemCount: 0, totalQty: 0, totalValue: 0 };
    return template.items.reduce(
      (acc, item) => ({
        itemCount: acc.itemCount + 1,
        totalQty: acc.totalQty + (item.qty || 0),
        totalValue: acc.totalValue + (item.qty || 0) * (item.unitPrice || 0),
      }),
      { itemCount: 0, totalQty: 0, totalValue: 0 }
    );
  }, [template]);

  const holdingKitsCount = useMemo(
    () => kits.filter((k) => k.status === 'Đang giữ').length,
    [kits]
  );
  const recalledKitsCount = useMemo(
    () => kits.filter((k) => k.status === 'Đã thu hồi').length,
    [kits]
  );

  const sortedFilteredKits = useMemo(() => {
    const q = normalizeVietnamese(searchTerm);
    const list = kits.filter((k) => {
      const matchesTab =
        adminKitTab === 'recalled'
          ? k.status === 'Đã thu hồi'
          : k.status !== 'Đã thu hồi';
      if (!matchesTab) return false;
      if (!q) return true;
      return (
        normalizeVietnamese(k.technicianName).includes(q) ||
        normalizeVietnamese(k.issuedByName).includes(q) ||
        normalizeVietnamese(k.returnedByName).includes(q) ||
        normalizeVietnamese(k.status).includes(q)
      );
    });
    return list.sort((a, b) => {
      const dateA = adminKitTab === 'recalled' ? a.returnedAt || a.issuedAt : a.issuedAt;
      const dateB = adminKitTab === 'recalled' ? b.returnedAt || b.issuedAt : b.issuedAt;
      const dateCmp = (dateB || '').localeCompare(dateA || '');
      if (dateCmp !== 0) return dateCmp;
      return (b.createdAt || '').localeCompare(a.createdAt || '');
    });
  }, [kits, searchTerm, adminKitTab]);

  const selectedKit = useMemo(
    () => kits.find((k) => k.id === selectedKitId) || null,
    [kits, selectedKitId]
  );

  const selectedKitEvents = useMemo(() => {
    if (!selectedKit) return [];
    return events.filter((e) => e.kitId === selectedKit.id);
  }, [events, selectedKit]);

  const selectedKitPhotos = useMemo(() => {
    if (!selectedKit) return [];
    return kitPhotos.filter((p) => p.kitId === selectedKit.id);
  }, [kitPhotos, selectedKit]);

  const kitByIdMap = useMemo(() => {
    const map = new Map<string, ToolKit>();
    for (const k of kits) {
      map.set(k.id, k);
    }
    return map;
  }, [kits]);

  const photosByRefMap = useMemo(() => {
    const map = new Map<string, ToolKitPhoto[]>();
    for (const p of kitPhotos) {
      if (p.refType && p.refId) {
        const key = `${p.refType}:${p.refId}`;
        const list = map.get(key) || [];
        list.push(p);
        map.set(key, list);
      }
    }
    return map;
  }, [kitPhotos]);

  const pendingReports = useMemo(() => {
    return reports
      .filter((r) => r.status === 'Chờ xử lý')
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [reports]);

  // Bộ đồ nghề hiện tại của kỹ thuật viên (ưu tiên bộ 'Đang giữ')
  const myKit = useMemo(() => {
    if (kits.length === 0) return null;
    const active = kits.find((k) => k.status === 'Đang giữ');
    if (active) return active;
    return [...kits].sort((a, b) => (b.issuedAt || '').localeCompare(a.issuedAt || ''))[0];
  }, [kits]);

  const mySortedEvents = useMemo(() => {
    return [...events].sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  }, [events]);

  const mySortedReports = useMemo(() => {
    return [...reports].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  }, [reports]);

  const myPendingReportByItemNo = useMemo(() => {
    const map = new Map<number, ToolKitReport>();
    if (!myKit) return map;
    for (const r of reports) {
      if (r.kitId === myKit.id && r.status === 'Chờ xử lý') {
        map.set(Number(r.itemNo), r);
      }
    }
    return map;
  }, [reports, myKit]);

  const checkPhotos = useMemo(
    () => kitPhotos.filter((p) => p.refType === 'check'),
    [kitPhotos]
  );

  const pendingCheckConfirmCount = useMemo(
    () => checks.filter((c) => c.status === 'Chờ xác nhận').length,
    [checks]
  );

  const mySortedChecks = useMemo(() => {
    return [...checks].sort((a, b) => {
      const cmp = (b.createdAt || '').localeCompare(a.createdAt || '');
      if (cmp !== 0) return cmp;
      return (b.windowStart || '').localeCompare(a.windowStart || '');
    });
  }, [checks]);

  const myDueChecks = useMemo(
    () =>
      mySortedChecks.filter(
        (c) => c.status === 'Chưa kiểm' || c.status === 'Cần làm lại'
      ),
    [mySortedChecks]
  );

  const activeTechCheck = useMemo(
    () => checks.find((c) => c.id === activeTechCheckId) || null,
    [checks, activeTechCheckId]
  );

  const activeTechCheckPhotos = useMemo(() => {
    if (!activeTechCheck) return [];
    return checkPhotos.filter((p) => p.refId === activeTechCheck.id);
  }, [checkPhotos, activeTechCheck]);

  if (!canAccess) {
    return (
      <div className="p-6 max-w-xl mx-auto mt-8 bg-white rounded-2xl border border-slate-200 text-center space-y-2">
        <ShieldAlert className="w-10 h-10 text-rose-500 mx-auto" />
        <h2 className="text-base font-bold text-slate-900">Không có quyền truy cập</h2>
        <p className="text-sm text-slate-500">
          Chức năng Đồ nghề & Thiết bị chỉ dành cho Quản trị viên và Kỹ thuật viên.
        </p>
      </div>
    );
  }

  const handleQuickExportPdf = async (
    kit: ToolKit,
    mode: 'handover' | 'recall',
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    setExportingKitId(kit.id);
    try {
      const recallEv = events.find((ev) => ev.kitId === kit.id && ev.type === 'thu hồi');
      const result =
        mode === 'recall'
          ? await exportToolKitRecallPdf({
              kit,
              receiverName: kit.returnedByName || recallEv?.actorName || '',
              companyProfile,
            })
          : await exportToolKitHandoverPdf({ kit, companyProfile });
      if (result === 'downloaded') {
        onSuccessToast(
          mode === 'recall'
            ? 'Đã tải xuống biên bản thu hồi PDF.'
            : 'Đã tải xuống biên bản bàn giao PDF.'
        );
      } else if (result === 'shared') {
        onSuccessToast(
          mode === 'recall'
            ? 'Đã mở chia sẻ biên bản thu hồi PDF.'
            : 'Đã mở chia sẻ biên bản bàn giao PDF.'
        );
      }
    } catch (err) {
      console.error('Quick export PDF error:', err);
      onErrorToast('Xuất biên bản PDF thất bại.');
    } finally {
      setExportingKitId(null);
    }
  };

  const openReportAction = (
    action: 'replace' | 'mark_lost' | 'restock' | 'reject',
    report: ToolKitReport
  ) => {
    const kit = kitByIdMap.get(report.kitId) || null;
    const item =
      kit?.items?.find((it) => Number(it.no) === Number(report.itemNo)) ||
      ({
        no: report.itemNo,
        name: report.itemName,
        qty: 1,
        status: 'Đủ',
      } as ToolKitItem);
    if (action !== 'reject' && !kit) {
      onErrorToast('Không tìm thấy thông tin bộ đồ nghề tương ứng.');
      return;
    }
    setAdminReportAction({ action, report, kit, item });
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-5">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex items-center gap-2.5">
            <Wrench className="w-6 h-6 text-blue-600" />
            <span>Đồ nghề & Thiết bị</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            {isAdminMode
              ? 'Quản lý mẫu bộ đồ nghề cá nhân, xử lý báo cáo hỏng/mất/bổ sung, thu hồi và xuất biên bản PDF'
              : 'Theo dõi bộ đồ nghề cá nhân và báo cáo tình trạng dụng cụ'}
          </p>
        </div>

        {/* Tabs */}
        <div className="inline-flex flex-wrap bg-white p-1 rounded-xl border border-slate-200 shadow-2xs self-start gap-1">
          <button
            type="button"
            onClick={() => setSubTab('personal')}
            className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
              subTab === 'personal'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <span>Bộ đồ nghề cá nhân</span>
            {!isAdminMode && myDueChecks.length > 0 && (
              <span
                className="w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white"
                aria-label="Đến hạn kiểm kê"
              />
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('shared')}
            className={`px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
              subTab === 'shared'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            Máy móc dùng chung
          </button>
          {isAdminMode && (
            <button
              type="button"
              onClick={() => setSubTab('checks')}
              className={`relative inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-semibold transition-all ${
                subTab === 'checks'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <span>Kiểm kê</span>
              {pendingCheckConfirmCount > 0 && (
                <span
                  className="w-2 h-2 rounded-full bg-rose-500 ring-2 ring-white"
                  aria-label="Có phiếu kiểm kê chờ xác nhận"
                />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Tab 2: Máy móc dùng chung */}
      {subTab === 'shared' ? (
        <SharedMachinesTab
          isAdminMode={isAdminMode}
          locations={locations}
          onSuccessToast={onSuccessToast}
          onErrorToast={onErrorToast}
        />
      ) : subTab === 'checks' && isAdminMode && userProfile ? (
        <AdminChecksTab
          checks={checks}
          kits={kits}
          checkPhotos={checkPhotos}
          companyProfile={companyProfile}
          currentAdmin={userProfile}
          onOpenReplaceModal={(kit, item) =>
            setAdminCheckKitAction({ action: 'replace', kit, item })
          }
          onOpenMarkLostModal={(kit, item) =>
            setAdminCheckKitAction({ action: 'mark_lost', kit, item })
          }
          onPreviewPhoto={(ph) => setPreviewPhoto(ph)}
          onSuccessToast={onSuccessToast}
          onErrorToast={onErrorToast}
        />
      ) : isAdminMode ? (
        /* ==================== ADMIN VIEW ==================== */
        <div className="space-y-5">
          {/* Standard Template Card */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-2xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Mẫu bộ đồ nghề chuẩn
                </h2>
                {template ? (
                  <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                    Phiên bản v{template.version}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md text-xs font-semibold bg-amber-50 text-amber-800 border border-amber-200">
                    Chưa thiết lập
                  </span>
                )}
              </div>
              {template ? (
                <div className="text-xs sm:text-sm text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span>
                    Số món: <strong className="text-slate-900">{templateSummary.itemCount}</strong>
                  </span>
                  <span>
                    Tổng SL: <strong className="text-slate-900">{templateSummary.totalQty}</strong>
                  </span>
                  <span>
                    Tổng giá trị:{' '}
                    <strong className="text-blue-700">
                      {formatVND(templateSummary.totalValue)}
                    </strong>
                  </span>
                  <span className="text-slate-400">
                    Cập nhật: {formatDateTime(template.updatedAt)}
                  </span>
                </div>
              ) : (
                <p className="text-xs sm:text-sm text-slate-500">
                  Tải lên file Excel (.xlsx) danh mục đồ nghề chuẩn để bắt đầu cấp bộ cho kỹ thuật viên.
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsTemplateModalOpen(true)}
                className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-xl bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs sm:text-sm font-semibold transition-colors"
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                <span>{template ? 'Xem / Sửa mẫu Excel' : 'Tải mẫu Excel (.xlsx)'}</span>
              </button>
              <button
                type="button"
                onClick={() => setIsIssueModalOpen(true)}
                disabled={!template || !template.items || template.items.length === 0}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors disabled:opacity-50"
                title={
                  !template
                    ? 'Vui lòng tải lên mẫu bộ đồ nghề trước khi cấp'
                    : 'Cấp bộ đồ nghề cho kỹ thuật viên'
                }
              >
                <Plus className="w-4 h-4" />
                <span>Cấp bộ đồ nghề</span>
              </button>
            </div>
          </div>

          {/* Pending Reports Block (Admin) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2 bg-amber-50/40">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-amber-600" />
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Báo cáo chờ xử lý
                </h2>
                <span
                  className={`px-2 py-0.5 rounded-md text-xs font-bold ${
                    pendingReports.length > 0
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {pendingReports.length}
                </span>
              </div>
            </div>

            {pendingReports.length === 0 ? (
              <div className="p-6 text-center text-xs sm:text-sm text-slate-500">
                Hiện không có báo cáo hỏng, mất hay bổ sung nào đang chờ xử lý.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {pendingReports.map((report) => {
                  const kindMeta = getReportKindMeta(report.kind);
                  const reportPhotos = photosByRefMap.get(`report:${report.id}`) || [];
                  return (
                    <div
                      key={report.id}
                      className="p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3.5"
                    >
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded-md text-xs font-bold border ${kindMeta.badgeClass}`}
                          >
                            {kindMeta.label}
                          </span>
                          <span className="text-xs sm:text-sm font-bold text-slate-900">
                            {report.reporterName}
                          </span>
                          <span className="text-xs text-slate-400">•</span>
                          <span className="text-xs text-slate-500">
                            {formatDateTime(report.createdAt)}
                          </span>
                        </div>

                        <div className="text-xs sm:text-sm text-slate-800 font-semibold">
                          Món #{report.itemNo}: {report.itemName}
                        </div>

                        {report.note && (
                          <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                            {report.note}
                          </div>
                        )}

                        {reportPhotos.length > 0 && (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {reportPhotos.map((ph) => {
                              const thumbSrc = ph.thumb || ph.imageData;
                              return (
                                <button
                                  key={ph.id}
                                  type="button"
                                  onClick={() => setPreviewPhoto(ph)}
                                  className="w-14 h-14 rounded-lg overflow-hidden border border-slate-300 bg-slate-100 hover:ring-2 hover:ring-blue-500 transition-all"
                                  title="Bấm để phóng to"
                                >
                                  {thumbSrc ? (
                                    <img
                                      src={thumbSrc}
                                      alt="Ảnh báo cáo"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                                      <ImageIcon className="w-4 h-4" />
                                    </div>
                                  )}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {/* Admin action buttons per report kind */}
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {report.kind === 'hỏng' && (
                          <button
                            type="button"
                            onClick={() => openReportAction('replace', report)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-2xs"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Đổi mới</span>
                          </button>
                        )}
                        {report.kind === 'mất' && (
                          <button
                            type="button"
                            onClick={() => openReportAction('mark_lost', report)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold shadow-2xs"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Xác nhận mất</span>
                          </button>
                        )}
                        {report.kind === 'đã mua bổ sung' && (
                          <button
                            type="button"
                            onClick={() => openReportAction('restock', report)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-2xs"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Xác nhận đủ</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openReportAction('reject', report)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Từ chối</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Issued Kits List (Đang giữ / Đã thu hồi) */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-sm sm:text-base font-bold text-slate-900">
                  Danh sách bộ đồ nghề
                </h2>
                <div className="inline-flex bg-slate-100 p-1 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setAdminKitTab('holding')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      adminKitTab === 'holding'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Đang giữ ({holdingKitsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setAdminKitTab('recalled')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      adminKitTab === 'recalled'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Đã thu hồi ({recalledKitsCount})
                  </button>
                </div>
              </div>

              <div className="relative w-full lg:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Tìm kỹ thuật viên, người giao/thu hồi..."
                  className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>

            {isLoading ? (
              <div className="p-10 flex items-center justify-center gap-2 text-slate-500 text-sm">
                <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                <span>Đang tải danh sách bộ đồ nghề...</span>
              </div>
            ) : sortedFilteredKits.length === 0 ? (
              <div className="p-10 text-center">
                <Package className="w-10 h-10 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-semibold text-slate-700">
                  {adminKitTab === 'recalled'
                    ? 'Chưa có bộ đồ nghề nào đã thu hồi'
                    : kits.length === 0
                    ? 'Chưa có bộ đồ nghề nào được cấp'
                    : 'Không tìm thấy bộ đồ nghề phù hợp'}
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                        <th className="py-3 px-4">Kỹ thuật viên</th>
                        <th className="py-3 px-4">
                          {adminKitTab === 'recalled' ? 'Ngày thu hồi' : 'Ngày nhận'}
                        </th>
                        <th className="py-3 px-4">
                          {adminKitTab === 'recalled' ? 'Người thu hồi' : 'Người bàn giao'}
                        </th>
                        <th className="py-3 px-4 text-center">Số món</th>
                        <th className="py-3 px-4 text-right">Tổng giá trị</th>
                        <th className="py-3 px-4 text-center">Trạng thái</th>
                        <th className="py-3 px-4 text-right">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {sortedFilteredKits.map((kit) => {
                        const valDoc = valuesMap[kit.id];
                        const totalVal = valDoc?.total ?? 0;
                        const isExportingThis = exportingKitId === kit.id;
                        const isRecalled = kit.status === 'Đã thu hồi';
                        const hasOverdue = kitHasOverdueSupplement(kit);
                        const recallEv = events.find(
                          (e) => e.kitId === kit.id && e.type === 'thu hồi'
                        );
                        const handlerName = isRecalled
                          ? kit.returnedByName || recallEv?.actorName || kit.issuedByName
                          : kit.issuedByName;

                        return (
                          <tr
                            key={kit.id}
                            onClick={() => setSelectedKitId(kit.id)}
                            className="hover:bg-blue-50/40 cursor-pointer transition-colors"
                          >
                            <td className="py-3 px-4">
                              <div className="font-bold text-slate-900">
                                {kit.technicianName}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Mẫu v{kit.templateVersion || 1}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                              {isRecalled && kit.returnedAt
                                ? formatDate(kit.returnedAt)
                                : formatDate(kit.issuedAt)}
                            </td>
                            <td className="py-3 px-4 text-slate-700">{handlerName}</td>
                            <td className="py-3 px-4 text-center font-semibold text-slate-800">
                              {kit.items?.length || 0}
                            </td>
                            <td className="py-3 px-4 text-right font-bold text-blue-700 whitespace-nowrap">
                              {formatVND(totalVal)}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <div className="inline-flex flex-col items-center gap-1">
                                <span
                                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                                    isRecalled
                                      ? 'bg-slate-100 text-slate-700 border-slate-300'
                                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                  }`}
                                >
                                  {kit.status}
                                </span>
                                {hasOverdue && (
                                  <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-600 text-white">
                                    Quá hạn bổ sung
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {!isRecalled && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setRecallTargetKit(kit);
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-semibold transition-colors"
                                  >
                                    <RotateCcw className="w-3.5 h-3.5" />
                                    <span>Thu hồi bộ</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) =>
                                    handleQuickExportPdf(
                                      kit,
                                      isRecalled ? 'recall' : 'handover',
                                      e
                                    )
                                  }
                                  disabled={isExportingThis}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-600 hover:text-white text-slate-700 text-xs font-semibold transition-colors disabled:opacity-50"
                                >
                                  {isExportingThis ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <FileText className="w-3.5 h-3.5" />
                                  )}
                                  <span>
                                    {isRecalled ? 'Biên bản thu hồi PDF' : 'Biên bản PDF'}
                                  </span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-slate-100">
                  {sortedFilteredKits.map((kit) => {
                    const valDoc = valuesMap[kit.id];
                    const totalVal = valDoc?.total ?? 0;
                    const isExportingThis = exportingKitId === kit.id;
                    const isRecalled = kit.status === 'Đã thu hồi';
                    const hasOverdue = kitHasOverdueSupplement(kit);

                    return (
                      <div
                        key={kit.id}
                        onClick={() => setSelectedKitId(kit.id)}
                        className="p-4 active:bg-slate-50 cursor-pointer space-y-2.5"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-bold text-slate-900">
                              {kit.technicianName}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5">
                              {isRecalled && kit.returnedAt
                                ? `Thu hồi ${formatDate(kit.returnedAt)}`
                                : `Nhận ngày ${formatDate(kit.issuedAt)}`}{' '}
                              • {kit.items?.length || 0} món
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-1 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${
                                isRecalled
                                  ? 'bg-slate-100 text-slate-700 border-slate-300'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {kit.status}
                            </span>
                            {hasOverdue && (
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-600 text-white">
                                Quá hạn bổ sung
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <div>
                            <div className="text-[11px] text-slate-500">Tổng giá trị</div>
                            <div className="text-sm font-extrabold text-blue-700">
                              {formatVND(totalVal)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5">
                            {!isRecalled && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setRecallTargetKit(kit);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Thu hồi</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={(e) =>
                                handleQuickExportPdf(
                                  kit,
                                  isRecalled ? 'recall' : 'handover',
                                  e
                                )
                              }
                              disabled={isExportingThis}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 text-blue-700 text-xs font-semibold"
                            >
                              {isExportingThis ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <FileText className="w-3.5 h-3.5" />
                              )}
                              <span>{isRecalled ? 'Biên bản thu hồi' : 'Biên bản PDF'}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* ==================== TECHNICIAN VIEW (KHÔNG HIỂN THỊ GIÁ TIỀN) ==================== */
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              Bộ đồ nghề của tôi
            </h2>
            {myKit && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                  myKit.status === 'Đã thu hồi'
                    ? 'bg-slate-100 text-slate-700 border-slate-300'
                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                }`}
              >
                {myKit.status === 'Đã thu hồi' ? (
                  <RotateCcw className="w-3.5 h-3.5" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                {myKit.status}
              </span>
            )}
          </div>

          {/* Banner đến hạn kiểm kê (khi có phiếu 'Chưa kiểm' hoặc 'Cần làm lại') */}
          {myDueChecks.length > 0 && (
            <div className="space-y-2.5">
              {myDueChecks.map((dueCheck) => {
                const overdueDays = getToolKitCheckOverdueDays(dueCheck);
                const isRework = dueCheck.status === 'Cần làm lại';
                return (
                  <div
                    key={dueCheck.id}
                    className={`rounded-2xl border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 shadow-2xs ${
                      isRework || overdueDays >= 1
                        ? 'bg-rose-50 border-rose-200'
                        : 'bg-amber-50 border-amber-200'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-600 shrink-0" />
                        <span className="text-xs sm:text-sm font-bold text-slate-900">
                          Đến hạn kiểm kê: {dueCheck.periodLabel}, hạn{' '}
                          {formatDate(dueCheck.windowEnd)}
                        </span>
                        {dueCheck.isTrial && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-purple-100 text-purple-800 border border-purple-200">
                            Chạy thử
                          </span>
                        )}
                        {isRework && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-600 text-white">
                            Cần làm lại
                          </span>
                        )}
                        {overdueDays >= 1 && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-700 text-white">
                            Quá hạn kiểm kê
                          </span>
                        )}
                      </div>
                      {isRework && dueCheck.adminNote && (
                        <p className="text-xs text-rose-800 pl-4">
                          Lý do: <strong>{dueCheck.adminNote}</strong>
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => setActiveTechCheckId(dueCheck.id)}
                      className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold shadow-xs shrink-0 self-start sm:self-center"
                    >
                      <ClipboardCheck className="w-4 h-4" />
                      <span>{isRework ? 'Làm lại kiểm kê' : 'Kiểm kê ngay'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {isLoading ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-slate-500 text-sm">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              <span>Đang tải bộ đồ nghề của bạn...</span>
            </div>
          ) : !myKit ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center space-y-2">
              <Package className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-700">
                Bạn chưa được cấp bộ đồ nghề cá nhân
              </p>
              <p className="text-xs text-slate-500">
                Khi quản trị viên bàn giao bộ đồ nghề, danh sách đầy đủ sẽ hiển thị tại đây.
              </p>
            </div>
          ) : (
            <>
              {/* Thông tin bàn giao (không có giá tiền) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>
                      {myKit.status === 'Đã thu hồi' && myKit.returnedAt
                        ? 'Ngày thu hồi / nhận'
                        : 'Ngày nhận'}
                    </span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1">
                    {myKit.status === 'Đã thu hồi' && myKit.returnedAt
                      ? `${formatDate(myKit.returnedAt)} (nhận ${formatDate(myKit.issuedAt)})`
                      : formatDate(myKit.issuedAt)}
                  </div>
                </div>
                <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Người bàn giao</span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1">
                    {myKit.issuedByName}
                  </div>
                </div>
                <div className="bg-white p-3.5 rounded-xl border border-slate-200">
                  <div className="flex items-center gap-1.5 text-xs text-slate-500">
                    <Wrench className="w-3.5 h-3.5" />
                    <span>Tổng số món</span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1">
                    {myKit.items?.length || 0} món
                  </div>
                </div>
              </div>

              {/* Danh sách đồ nghề (CHỈ STT, Tên thiết bị, SL, Tình trạng, Thao tác — TUYỆT ĐỐI KHÔNG GIÁ) */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                <div className="px-4 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">
                    Danh sách đồ nghề được bàn giao
                  </h3>
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                        <th className="py-2.5 px-3 w-12 text-center">STT</th>
                        <th className="py-2.5 px-3">Tên thiết bị</th>
                        <th className="py-2.5 px-3 w-16 text-center">SL</th>
                        <th className="py-2.5 px-3 w-44 text-center">Tình trạng</th>
                        {myKit.status === 'Đang giữ' && (
                          <th className="py-2.5 px-3 w-64 text-right">Báo cáo / Bổ sung</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {[...(myKit.items || [])]
                        .sort((a, b) => (a.no || 0) - (b.no || 0))
                        .map((item, idx) => {
                          const pendingReport = myPendingReportByItemNo.get(
                            Number(item.no)
                          );
                          const overdueDays = getKitItemSupplementOverdueDays(item);
                          const isWaitingSupplement =
                            item.status === 'Chờ mua bổ sung';

                          return (
                            <tr key={`${item.no}_${idx}`}>
                              <td className="py-2.5 px-3 text-center text-xs font-semibold text-slate-500">
                                {item.no || idx + 1}
                              </td>
                              <td className="py-2.5 px-3">
                                <div className="text-sm font-medium text-slate-900">
                                  {item.name}
                                </div>
                                {item.note && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    Ghi chú: {item.note}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-center text-sm font-bold text-slate-800">
                                {item.qty}
                              </td>
                              <td className="py-2.5 px-3 text-center">
                                <div className="inline-flex flex-col items-center gap-1">
                                  <span
                                    className={`inline-block px-2 py-0.5 rounded-md text-xs font-semibold border ${getKitItemStatusBadgeClass(
                                      item.status
                                    )}`}
                                  >
                                    {item.status || 'Đủ'}
                                  </span>
                                  {isWaitingSupplement && item.replaceDeadline && (
                                    <span className="text-[11px] text-slate-600">
                                      Hạn bổ sung: {formatDate(item.replaceDeadline)}
                                    </span>
                                  )}
                                  {overdueDays >= 1 && (
                                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                                      Quá hạn bổ sung
                                    </span>
                                  )}
                                </div>
                              </td>
                              {myKit.status === 'Đang giữ' && (
                                <td className="py-2.5 px-3 text-right">
                                  {pendingReport ? (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
                                      <Clock className="w-3.5 h-3.5" />
                                      <span>Đã báo, chờ xử lý</span>
                                    </span>
                                  ) : isWaitingSupplement ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTechReportTarget({
                                          kit: myKit,
                                          item,
                                          kind: 'đã mua bổ sung',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold"
                                    >
                                      <ShoppingBag className="w-3.5 h-3.5" />
                                      <span>Đã mua bổ sung</span>
                                    </button>
                                  ) : item.status === 'Mất' ? (
                                    <span className="text-xs text-slate-400">-</span>
                                  ) : (
                                    <div className="inline-flex items-center justify-end gap-1.5">
                                      {item.status !== 'Hỏng' && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setTechReportTarget({
                                              kit: myKit,
                                              item,
                                              kind: 'hỏng',
                                            })
                                          }
                                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white border border-amber-200 text-xs font-semibold transition-colors"
                                        >
                                          <AlertTriangle className="w-3.5 h-3.5" />
                                          <span>Báo hỏng</span>
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setTechReportTarget({
                                            kit: myKit,
                                            item,
                                            kind: 'mất',
                                          })
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-semibold transition-colors"
                                      >
                                        <HelpCircle className="w-3.5 h-3.5" />
                                        <span>Báo mất</span>
                                      </button>
                                    </div>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Cards for Technician */}
                <div className="md:hidden divide-y divide-slate-100">
                  {[...(myKit.items || [])]
                    .sort((a, b) => (a.no || 0) - (b.no || 0))
                    .map((item, idx) => {
                      const pendingReport = myPendingReportByItemNo.get(Number(item.no));
                      const overdueDays = getKitItemSupplementOverdueDays(item);
                      const isWaitingSupplement = item.status === 'Chờ mua bổ sung';

                      return (
                        <div key={`${item.no}_${idx}`} className="p-3.5 space-y-2">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-slate-900">
                                #{item.no || idx + 1} {item.name}
                              </div>
                              <div className="text-xs text-slate-500 mt-0.5">
                                Số lượng: <strong>{item.qty}</strong>
                              </div>
                              {item.note && (
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  Ghi chú: {item.note}
                                </div>
                              )}
                            </div>

                            <div className="flex flex-col items-end gap-1 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${getKitItemStatusBadgeClass(
                                  item.status
                                )}`}
                              >
                                {item.status || 'Đủ'}
                              </span>
                              {overdueDays >= 1 && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                                  Quá hạn bổ sung
                                </span>
                              )}
                            </div>
                          </div>

                          {isWaitingSupplement && item.replaceDeadline && (
                            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                              Hạn mua bổ sung: <strong>{formatDate(item.replaceDeadline)}</strong>
                            </div>
                          )}

                          {myKit.status === 'Đang giữ' && (
                            <div className="pt-1 flex flex-wrap items-center gap-2">
                              {pendingReport ? (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold">
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>Đã báo, chờ xử lý</span>
                                </span>
                              ) : isWaitingSupplement ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setTechReportTarget({
                                      kit: myKit,
                                      item,
                                      kind: 'đã mua bổ sung',
                                    })
                                  }
                                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
                                >
                                  <ShoppingBag className="w-3.5 h-3.5" />
                                  <span>Đã mua bổ sung</span>
                                </button>
                              ) : item.status === 'Mất' ? null : (
                                <>
                                  {item.status !== 'Hỏng' && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setTechReportTarget({
                                          kit: myKit,
                                          item,
                                          kind: 'hỏng',
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-amber-50 text-amber-800 border border-amber-200 text-xs font-semibold"
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5" />
                                      <span>Báo hỏng</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setTechReportTarget({
                                        kit: myKit,
                                        item,
                                        kind: 'mất',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-semibold"
                                  >
                                    <HelpCircle className="w-3.5 h-3.5" />
                                    <span>Báo mất</span>
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* Khối "Báo cáo của tôi" (truy vấn BẮT BUỘC lọc reporterId == uid) */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                <div className="px-4 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">
                    Báo cáo của tôi ({mySortedReports.length})
                  </h3>
                </div>
                <div className="p-4">
                  {mySortedReports.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Bạn chưa gửi báo cáo hỏng, mất hay bổ sung nào.
                    </p>
                  ) : (
                    <div className="space-y-2.5">
                      {mySortedReports.map((rep) => {
                        const kindMeta = getReportKindMeta(rep.kind);
                        const statusMeta = getReportStatusMeta(rep.status);
                        const repPhotos = photosByRefMap.get(`report:${rep.id}`) || [];
                        return (
                          <div
                            key={rep.id}
                            className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${kindMeta.badgeClass}`}
                                >
                                  {kindMeta.label}
                                </span>
                                <span className="text-xs font-bold text-slate-900">
                                  #{rep.itemNo} {rep.itemName}
                                </span>
                              </div>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusMeta.badgeClass}`}
                              >
                                {statusMeta.label}
                              </span>
                            </div>

                            {rep.note && (
                              <div className="text-xs text-slate-700">
                                Mô tả: {rep.note}
                              </div>
                            )}

                            {rep.adminNote && (
                              <div
                                className={`text-xs rounded-lg px-2.5 py-1.5 border ${
                                  rep.status === 'Từ chối'
                                    ? 'bg-rose-50 text-rose-800 border-rose-200'
                                    : 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                }`}
                              >
                                Phản hồi của Admin ({rep.handledBy || 'Admin'}):{' '}
                                <strong>{rep.adminNote}</strong>
                              </div>
                            )}

                            {repPhotos.length > 0 && (
                              <div className="flex flex-wrap items-center gap-2">
                                {repPhotos.map((ph) => (
                                  <button
                                    key={ph.id}
                                    type="button"
                                    onClick={() => setPreviewPhoto(ph)}
                                    className="w-12 h-12 rounded-lg overflow-hidden border border-slate-300 bg-white"
                                  >
                                    {ph.thumb || ph.imageData ? (
                                      <img
                                        src={ph.thumb || ph.imageData}
                                        alt="Ảnh báo cáo"
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <ImageIcon className="w-4 h-4 text-slate-400 m-auto" />
                                    )}
                                  </button>
                                ))}
                              </div>
                            )}

                            <div className="text-[11px] text-slate-500 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              <span>Gửi lúc {formatDateTime(rep.createdAt)}</span>
                              {rep.handledAt && (
                                <span>• Xử lý lúc {formatDateTime(rep.handledAt)}</span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              {/* Khối "Lịch sử kiểm kê của tôi" */}
              {mySortedChecks.length > 0 && (
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                  <div className="px-4 py-3 border-b border-slate-200">
                    <h3 className="text-sm font-bold text-slate-900">
                      Phiếu kiểm kê định kỳ ({mySortedChecks.length})
                    </h3>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {mySortedChecks.map((ck) => {
                      const overdueDays = getToolKitCheckOverdueDays(ck);
                      const statusClass =
                        ck.status === 'Đã xác nhận'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : ck.status === 'Chờ xác nhận'
                          ? 'bg-blue-50 text-blue-700 border-blue-200'
                          : ck.status === 'Cần làm lại'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200';
                      const canEditThis =
                        ck.status === 'Chưa kiểm' || ck.status === 'Cần làm lại';
                      return (
                        <div
                          key={ck.id}
                          onClick={() => setActiveTechCheckId(ck.id)}
                          className="p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 hover:bg-slate-50 cursor-pointer"
                        >
                          <div className="space-y-1 min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs sm:text-sm font-bold text-slate-900">
                                {ck.periodLabel}
                              </span>
                              {ck.isTrial && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                                  Chạy thử
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusClass}`}
                              >
                                {ck.status}
                              </span>
                              {overdueDays >= 1 && (
                                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                                  Quá hạn kiểm kê
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Hạn: {formatDate(ck.windowEnd)}
                              {ck.submittedAt
                                ? ` • Đã nộp lúc ${formatDateTime(ck.submittedAt)}`
                                : ''}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setActiveTechCheckId(ck.id);
                            }}
                            className={`px-3 py-1.5 rounded-lg text-xs font-semibold self-start sm:self-center ${
                              canEditThis
                                ? 'bg-blue-600 text-white'
                                : 'bg-slate-100 text-slate-700'
                            }`}
                          >
                            {canEditThis ? 'Thực hiện kiểm kê' : 'Xem phiếu'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Nhật ký sự kiện */}
              <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs">
                <div className="px-4 py-3 border-b border-slate-200">
                  <h3 className="text-sm font-bold text-slate-900">
                    Nhật ký bàn giao & cập nhật ({mySortedEvents.length})
                  </h3>
                </div>
                <div className="p-4">
                  {mySortedEvents.length === 0 ? (
                    <p className="text-xs text-slate-500">Chưa có sự kiện nào.</p>
                  ) : (
                    <div className="space-y-2.5">
                      {mySortedEvents.map((ev) => {
                        const evPhotos = photosByRefMap.get(`event:${ev.id}`) || [];
                        return (
                          <div
                            key={ev.id}
                            className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5">
                              <div>
                                <div className="text-xs font-bold text-slate-900">
                                  {getKitEventTypeLabel(ev)}
                                  {ev.itemName
                                    ? ` — #${ev.itemNo || ''} ${ev.itemName}${
                                        ev.qty ? ` (SL: ${ev.qty})` : ''
                                      }`
                                    : ''}
                                </div>
                                <div className="text-xs text-slate-600 mt-0.5">
                                  Người thực hiện:{' '}
                                  <span className="font-medium">{ev.actorName || '-'}</span>
                                  {ev.note ? ` • Ghi chú: ${ev.note}` : ''}
                                </div>
                              </div>
                              <div className="flex items-center gap-1 text-[11px] text-slate-500 shrink-0">
                                <Clock className="w-3.5 h-3.5" />
                                <span>{formatDateTime(ev.at)}</span>
                              </div>
                            </div>

                            {evPhotos.length > 0 && (
                              <div className="flex flex-wrap items-center gap-2">
                                {evPhotos.map((ph) => (
                                  <button
                                    key={ph.id}
                                    type="button"
                                    onClick={() => setPreviewPhoto(ph)}
                                    className="relative w-12 h-12 rounded-lg overflow-hidden border border-slate-300 bg-white"
                                  >
                                    {ph.thumb || ph.imageData ? (
                                      <img
                                        src={ph.thumb || ph.imageData}
                                        alt="Ảnh sự kiện"
                                        className="w-full h-full object-cover"
                                      />
                                    ) : (
                                      <ImageIcon className="w-4 h-4 text-slate-400 m-auto" />
                                    )}
                                    <span className="absolute bottom-0 inset-x-0 bg-slate-900/70 text-[9px] text-white text-center">
                                      {ph.phase === 'new'
                                        ? 'Mới'
                                        : ph.phase === 'old'
                                        ? 'Cũ'
                                        : 'Ảnh'}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Admin-only Modals */}
      {isAdminMode && currentUser && userProfile && (
        <>
          <ToolKitTemplateModal
            isOpen={isTemplateModalOpen}
            onClose={() => setIsTemplateModalOpen(false)}
            existingTemplate={template}
            currentUserUid={currentUser.uid}
            onSaved={(saved) =>
              onSuccessToast(
                `Đã lưu mẫu bộ đồ nghề chuẩn (v${saved.version}, ${saved.items.length} món).`
              )
            }
            onError={onErrorToast}
          />

          <IssueToolKitModal
            isOpen={isIssueModalOpen}
            onClose={() => setIsIssueModalOpen(false)}
            technicians={technicians}
            existingKits={kits}
            template={template}
            currentAdmin={userProfile}
            onIssued={(techName) =>
              onSuccessToast(`Đã cấp bộ đồ nghề cá nhân cho ${techName}.`)
            }
            onError={onErrorToast}
          />

          <ToolKitDetailModal
            kit={selectedKit}
            valueDoc={selectedKit ? valuesMap[selectedKit.id] || null : null}
            events={selectedKitEvents}
            kitPhotos={selectedKitPhotos}
            currentAdmin={userProfile}
            companyProfile={companyProfile}
            onClose={() => setSelectedKitId(null)}
            onRequestRecall={(k) => setRecallTargetKit(k)}
            onPreviewPhoto={(ph) => setPreviewPhoto(ph)}
            onSuccessToast={onSuccessToast}
            onErrorToast={onErrorToast}
          />

          <ToolKitRecallModal
            kit={recallTargetKit}
            currentAdmin={userProfile}
            onClose={() => setRecallTargetKit(null)}
            onRecalled={(returnedKit) => {
              onSuccessToast(
                `Đã thu hồi bộ đồ nghề của ${returnedKit.technicianName}.`
              );
              setSelectedKitId(null);
            }}
            onError={onErrorToast}
          />

          <ToolKitReplaceModal
            isOpen={
              adminReportAction?.action === 'replace' ||
              adminCheckKitAction?.action === 'replace'
            }
            kit={adminReportAction?.kit || adminCheckKitAction?.kit || null}
            item={adminReportAction?.item || adminCheckKitAction?.item || null}
            report={adminReportAction?.report || null}
            currentAdmin={userProfile}
            onClose={() => {
              setAdminReportAction(null);
              setAdminCheckKitAction(null);
            }}
            onSuccess={onSuccessToast}
            onError={onErrorToast}
          />

          <ToolKitMarkLostModal
            isOpen={
              adminReportAction?.action === 'mark_lost' ||
              adminCheckKitAction?.action === 'mark_lost'
            }
            kit={adminReportAction?.kit || adminCheckKitAction?.kit || null}
            item={adminReportAction?.item || adminCheckKitAction?.item || null}
            report={adminReportAction?.report || null}
            currentAdmin={userProfile}
            onClose={() => {
              setAdminReportAction(null);
              setAdminCheckKitAction(null);
            }}
            onSuccess={onSuccessToast}
            onError={onErrorToast}
          />

          <ToolKitConfirmSupplementModal
            isOpen={adminReportAction?.action === 'restock'}
            kit={adminReportAction?.kit || null}
            item={adminReportAction?.item || null}
            report={adminReportAction?.report || null}
            currentAdmin={userProfile}
            onClose={() => setAdminReportAction(null)}
            onSuccess={onSuccessToast}
            onError={onErrorToast}
          />

          <ToolKitRejectReportModal
            report={
              adminReportAction?.action === 'reject'
                ? adminReportAction.report
                : null
            }
            currentAdmin={userProfile}
            onClose={() => setAdminReportAction(null)}
            onSuccess={onSuccessToast}
            onError={onErrorToast}
          />
        </>
      )}

      {/* Technician Report & Check Modals */}
      {!isAdminMode && userProfile && (
        <>
          <ToolKitReportModal
            isOpen={Boolean(techReportTarget)}
            kit={techReportTarget?.kit || null}
            item={techReportTarget?.item || null}
            kind={techReportTarget?.kind || 'hỏng'}
            currentUser={userProfile}
            onClose={() => setTechReportTarget(null)}
            onSubmitted={onSuccessToast}
            onError={onErrorToast}
          />

          <TechToolKitCheckModal
            check={activeTechCheck}
            checkPhotos={activeTechCheckPhotos}
            currentUser={userProfile}
            onClose={() => setActiveTechCheckId(null)}
            onSubmitted={onSuccessToast}
            onError={onErrorToast}
            onPreviewPhoto={(ph) => setPreviewPhoto(ph)}
          />
        </>
      )}

      {/* Photo Zoom Lightbox */}
      <KitPhotoLightbox
        photo={previewPhoto}
        onClose={() => setPreviewPhoto(null)}
      />
    </div>
  );
};
