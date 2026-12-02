import React, { useState, useMemo, useEffect } from 'react';
import {
  FileText,
  FileSpreadsheet,
  Download,
  Calendar,
  Filter,
  Search,
  Lock,
  Building2,
  CheckCircle2,
  AlertTriangle,
  Layers,
  Wrench,
  DollarSign,
  Package,
  CalendarCheck,
  Info,
  Printer,
  Database,
  Cpu,
  CloudUpload,
  ExternalLink,
  Store,
  Clock,
  Briefcase,
  Users,
  X,
} from 'lucide-react';
import {
  WorkOrder,
  WorkOrderPhoto,
  CostEntry,
  InventoryItem,
  InventoryTransaction,
  MaintenancePlan,
  MaintenanceLog,
  EquipmentItem,
  ElectricalAsset,
  MeterReading,
  ElectricalCheck,
  LocationItem,
  UserProfile,
  WorkOrderMaterial,
  CompanySettings,
  ToolKit,
  ToolKitReport,
  ToolKitEvent,
  ToolKitCheck,
  ToolMachine,
  ToolLoan,
  CsvcProject,
  CsvcMilestone,
  getWorkOrderOrigin,
  getWorkOrderAssigneeDisplay,
  isWorkOrderUnassigned,
  isWorkOrderAssignedTo,
  getWorkOrderStatusLabel,
  getPlanType,
  isWorkOrderCompleted,
  isStoreNonTechStatus,
  WorkOrderRequestOrigin,
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { formatVND, formatDate, formatDateTime } from '../../utils/formatters';
import {
  getFrequencyLabel,
  getPlanTypeLabel,
  getTodayHoChiMinh,
  getWorkOrderDueYmd,
  isWorkOrderOverdue,
  getJobStartDate,
  toHoChiMinhYmdFromRaw,
} from '../../utils/maintenanceUtils';
import { isPeriodicMaintenanceOrder } from '../../utils/checklistUtils';
import {
  exportToExcel,
  exportToPdf,
  generateReportPdfBlob,
  exportFullBackupExcel,
  ExportReportSection,
  ExportReportSummaryCard,
} from '../../utils/exportUtils';
import { uploadReportToDrive } from '../../services/googleDriveService';
import { getKitItemSupplementOverdueDays } from '../../services/toolKitService';
import { getMachineOverdueDays } from '../../services/toolMachineService';
import { getKitEventTypeLabel } from '../toolkits/ToolKitDetailModal';
import { collection, doc, getDoc, onSnapshot, query, where } from 'firebase/firestore';
import { db, reportDatabaseError } from '../../services/firebase';

interface ReportsViewProps {
  workOrders: WorkOrder[];
  costEntries: CostEntry[];
  inventoryItems: InventoryItem[];
  inventoryTransactions: InventoryTransaction[];
  maintenancePlans: MaintenancePlan[];
  maintenanceLogs: MaintenanceLog[];
  equipmentList?: EquipmentItem[];
  electricalAssets: ElectricalAsset[];
  meterReadings: MeterReading[];
  electricalChecks: ElectricalCheck[];
  locations: LocationItem[];
  technicians: UserProfile[];
  workOrderMaterials?: WorkOrderMaterial[];
  onSuccessToast: (msg: string) => void;
  onError: (msg: string) => void;
}

type ReportType =
  | 'workorders'
  | 'costs'
  | 'inventory'
  | 'maintenance'
  | 'equipment'
  | 'toolkits'
  | 'techPerformance';

type ReportOriginBucket =
  | 'Nhân viên cửa hàng gửi'
  | 'Cửa hàng trưởng yêu cầu'
  | 'KTV tự tạo'
  | 'Chưa phân loại';

const REPORT_ORIGIN_BUCKETS: readonly ReportOriginBucket[] = [
  'Nhân viên cửa hàng gửi',
  'Cửa hàng trưởng yêu cầu',
  'KTV tự tạo',
  'Chưa phân loại',
];

function getReportOriginBucket(wo: WorkOrder): ReportOriginBucket {
  if (wo.createdByRole === 'storeStaff') {
    return 'Nhân viên cửa hàng gửi';
  }
  const origin = getWorkOrderOrigin(wo);
  if (origin === 'Cửa hàng yêu cầu') {
    return 'Cửa hàng trưởng yêu cầu';
  }
  if (origin === 'KTV tự tạo') {
    return 'KTV tự tạo';
  }
  return 'Chưa phân loại';
}

function getWorkOrderCompletionDateRaw(wo: WorkOrder): string | undefined {
  if (wo.status === 'Cửa hàng đã xử lý') {
    return wo.selfHandledAt || wo.completedAt || undefined;
  }
  if (isWorkOrderCompleted(wo)) {
    return wo.completedAt || wo.closedAt || undefined;
  }
  return wo.completedAt || undefined;
}

function isWorkOrderSelfHandled(wo: WorkOrder): boolean {
  const st = wo.status as string;
  return (
    st === 'Cửa hàng đã xử lý' ||
    st === 'Cửa hàng tự xử lý' ||
    st === 'Cửa hàng đang tự xử lý'
  );
}

function toHoChiMinhYmd(raw?: string): string {
  const clean = (raw || '').trim();
  if (!clean) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  const dt = new Date(clean);
  if (Number.isNaN(dt.getTime())) {
    const match = /^(\d{4}-\d{2}-\d{2})/.exec(clean);
    return match ? match[1] : '';
  }
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Ho_Chi_Minh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dt);
    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {
    // fallback below
  }
  return clean.slice(0, 10);
}

function isYmdInRange(ymd: string, start: string, end: string): boolean {
  if (!ymd) return false;
  if (start && ymd < start) return false;
  if (end && ymd > end) return false;
  return true;
}

function parseYmdUtcDay(ymd?: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec((ymd || '').trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

function getToolKitReportKindLabel(kind?: string): string {
  switch (kind) {
    case 'hỏng':
      return 'Báo hỏng';
    case 'mất':
      return 'Báo mất';
    case 'đã mua bổ sung':
      return 'Đã mua bổ sung';
    default:
      return kind || '-';
  }
}

function resolvePersonName(
  technicians: UserProfile[],
  uid?: string,
  rawName?: string
): string {
  if (uid) {
    const found = technicians.find((t) => t.uid === uid);
    if (found?.displayName && !found.displayName.includes('@')) {
      return found.displayName.trim();
    }
  }
  const trimmed = (rawName || '').trim();
  if (!trimmed) return 'Chưa rõ tên';
  if (trimmed.includes('@')) {
    const byEmail = technicians.find(
      (t) => (t.email || '').trim().toLowerCase() === trimmed.toLowerCase()
    );
    if (byEmail?.displayName && !byEmail.displayName.includes('@')) {
      return byEmail.displayName.trim();
    }
    const localPart = trimmed.split('@')[0]?.trim();
    return localPart || 'Chưa rõ tên';
  }
  return trimmed;
}

function getSafeAssigneeLabel(wo: WorkOrder, technicians: UserProfile[]): string {
  if (wo.assigneeType === 'team') {
    return 'Phòng kỹ thuật';
  }
  if (wo.assigneeType === 'multiple' && Array.isArray(wo.assigneeIds) && wo.assigneeIds.length > 0) {
    const names = wo.assigneeIds
      .map((uid) => resolvePersonName(technicians, uid))
      .filter((n) => Boolean(n) && n !== 'Chưa rõ tên');
    if (names.length > 0) return names.join(', ');
  }
  if (wo.assigneeId) {
    return resolvePersonName(technicians, wo.assigneeId, wo.assigneeName);
  }
  const display = getWorkOrderAssigneeDisplay(wo, technicians);
  if (display.includes('@')) {
    return display
      .split(',')
      .map((part) => resolvePersonName(technicians, undefined, part))
      .join(', ');
  }
  return display;
}

export const ReportsView: React.FC<ReportsViewProps> = ({
  workOrders,
  costEntries,
  inventoryItems,
  inventoryTransactions,
  maintenancePlans,
  maintenanceLogs,
  equipmentList = [],
  electricalAssets,
  meterReadings,
  electricalChecks,
  locations,
  technicians,
  workOrderMaterials = [],
  onSuccessToast,
  onError,
}) => {
  const { currentUser, isAdmin, isTechnician } = useAuth();
  const canViewToolKitsReport = isAdmin || isTechnician;

  const [activeReport, setActiveReport] = useState<ReportType>('workorders');
  const [datePreset, setDatePreset] = useState<'this_month' | 'last_month' | 'this_quarter' | 'this_year' | 'all'>('this_month');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedLocationId, setSelectedLocationId] = useState('all');
  const [selectedOrigin, setSelectedOrigin] = useState<'all' | WorkOrderRequestOrigin>('all');
  const [selectedTechId, setSelectedTechId] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [isExportingExcel, setIsExportingExcel] = useState(false);
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [isExportingBackup, setIsExportingBackup] = useState(false);

  // Read-only state for Tab 5 (Đồ nghề & Thiết bị) & Tab 6 (Hiệu suất kỹ thuật viên)
  // NEVER reads toolKitValues / toolMachineValues
  const [toolKitsData, setToolKitsData] = useState<ToolKit[]>([]);
  const [toolKitEventsData, setToolKitEventsData] = useState<ToolKitEvent[]>([]);
  const [toolKitReportsData, setToolKitReportsData] = useState<ToolKitReport[]>([]);
  const [toolKitChecksData, setToolKitChecksData] = useState<ToolKitCheck[]>([]);
  const [toolMachinesData, setToolMachinesData] = useState<ToolMachine[]>([]);
  const [toolLoansData, setToolLoansData] = useState<ToolLoan[]>([]);
  const [isLoadingToolKitsReport, setIsLoadingToolKitsReport] = useState(false);

  // Read-only state for Tab 6: Hiệu suất kỹ thuật viên (Admin only)
  const [workOrderPhotosData, setWorkOrderPhotosData] = useState<WorkOrderPhoto[]>([]);
  const [csvcProjectsData, setCsvcProjectsData] = useState<CsvcProject[]>([]);
  const [csvcMilestonesData, setCsvcMilestonesData] = useState<CsvcMilestone[]>([]);
  const [isLoadingTechPerformance, setIsLoadingTechPerformance] = useState(false);
  const [selectedTechDetailUid, setSelectedTechDetailUid] = useState<string | null>(null);

  // Google Drive state (Admin only)
  const [isSavingReportToDrive, setIsSavingReportToDrive] = useState(false);
  const [driveProgressMessage, setDriveProgressMessage] = useState('');
  const [driveProgressPercent, setDriveProgressPercent] = useState(0);
  const [driveFolderNotice, setDriveFolderNotice] = useState<string | null>(null);
  const [lastSavedDriveUrl, setLastSavedDriveUrl] = useState<string | null>(null);

  // Company Profile loaded for PDF export header with realtime sync and offline resilience
  const [companyProfile, setCompanyProfile] = useState<CompanySettings | undefined>(undefined);

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'systemSettings', 'companyProfile'),
      (snap) => {
        if (snap.exists()) {
          setCompanyProfile(snap.data() as CompanySettings);
        }
      },
      (err) => {
        reportDatabaseError(err, 'Tải hồ sơ doanh nghiệp (Reports)');
      }
    );
    return () => unsub();
  }, []);

  // Lazy read-only Firestore listeners for Tab 6 (Đồ nghề & Thiết bị)
  useEffect(() => {
    if (activeReport !== 'toolkits' || !currentUser || !canViewToolKitsReport) {
      return;
    }

    setIsLoadingToolKitsReport(true);
    const unsubs: (() => void)[] = [];
    let settled = 0;
    const markSettled = () => {
      settled += 1;
      if (settled >= 6) {
        setIsLoadingToolKitsReport(false);
      }
    };

    const kitsQ = isAdmin
      ? collection(db, 'toolKits')
      : query(collection(db, 'toolKits'), where('technicianId', '==', currentUser.uid));
    unsubs.push(
      onSnapshot(
        kitsQ,
        (snap) => {
          setToolKitsData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolKit, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải báo cáo bộ đồ nghề');
          markSettled();
        }
      )
    );

    const eventsQ = isAdmin
      ? collection(db, 'toolKitEvents')
      : query(collection(db, 'toolKitEvents'), where('technicianId', '==', currentUser.uid));
    unsubs.push(
      onSnapshot(
        eventsQ,
        (snap) => {
          setToolKitEventsData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolKitEvent, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải nhật ký đồ nghề');
          markSettled();
        }
      )
    );

    const reportsQ = isAdmin
      ? collection(db, 'toolKitReports')
      : query(collection(db, 'toolKitReports'), where('reporterId', '==', currentUser.uid));
    unsubs.push(
      onSnapshot(
        reportsQ,
        (snap) => {
          setToolKitReportsData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolKitReport, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải báo cáo đồ nghề của KTV');
          markSettled();
        }
      )
    );

    const checksQ = isAdmin
      ? collection(db, 'toolKitChecks')
      : query(collection(db, 'toolKitChecks'), where('technicianId', '==', currentUser.uid));
    unsubs.push(
      onSnapshot(
        checksQ,
        (snap) => {
          setToolKitChecksData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolKitCheck, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải danh sách kiểm kê đồ nghề');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'toolMachines'),
        (snap) => {
          setToolMachinesData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolMachine, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải danh sách máy móc dùng chung');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'toolLoans'),
        (snap) => {
          setToolLoansData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolLoan, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải lịch sử mượn trả máy');
          markSettled();
        }
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [activeReport, currentUser, isAdmin, canViewToolKitsReport]);

  // Lazy read-only Firestore listeners for Tab 6 (Hiệu suất kỹ thuật viên — Admin only)
  // NEVER reads toolKitValues / toolMachineValues
  useEffect(() => {
    if (activeReport !== 'techPerformance' || !currentUser || !isAdmin) {
      return;
    }

    setIsLoadingTechPerformance(true);
    const unsubs: (() => void)[] = [];
    let settled = 0;
    const markSettled = () => {
      settled += 1;
      if (settled >= 7) {
        setIsLoadingTechPerformance(false);
      }
    };

    unsubs.push(
      onSnapshot(
        collection(db, 'workOrderPhotos'),
        (snap) => {
          setWorkOrderPhotosData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<WorkOrderPhoto, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải ảnh bằng chứng công việc (Hiệu suất KTV)');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'toolKits'),
        (snap) => {
          setToolKitsData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolKit, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải bộ đồ nghề (Hiệu suất KTV)');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'toolKitReports'),
        (snap) => {
          setToolKitReportsData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolKitReport, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải báo cáo đồ nghề (Hiệu suất KTV)');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'toolKitChecks'),
        (snap) => {
          setToolKitChecksData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolKitCheck, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải kiểm kê đồ nghề (Hiệu suất KTV)');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'toolLoans'),
        (snap) => {
          setToolLoansData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<ToolLoan, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải mượn trả máy (Hiệu suất KTV)');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'csvcProjects'),
        (snap) => {
          setCsvcProjectsData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<CsvcProject, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải dự án CSVC (Hiệu suất KTV)');
          markSettled();
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'csvcMilestones'),
        (snap) => {
          setCsvcMilestonesData(
            snap.docs.map((d) => ({ ...(d.data() as Omit<CsvcMilestone, 'id'>), id: d.id }))
          );
          markSettled();
        },
        (err) => {
          reportDatabaseError(err, 'Tải mốc CSVC (Hiệu suất KTV)');
          markSettled();
        }
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [activeReport, currentUser, isAdmin]);

  // Set date ranges according to preset
  useEffect(() => {
    const now = new Date();
    const year = now.getFullYear();
    const month = now.getMonth();

    const toStr = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };

    if (datePreset === 'this_month') {
      setStartDate(toStr(new Date(year, month, 1)));
      setEndDate(toStr(new Date(year, month + 1, 0)));
    } else if (datePreset === 'last_month') {
      setStartDate(toStr(new Date(year, month - 1, 1)));
      setEndDate(toStr(new Date(year, month, 0)));
    } else if (datePreset === 'this_quarter') {
      const q = Math.floor(month / 3);
      setStartDate(toStr(new Date(year, q * 3, 1)));
      setEndDate(toStr(new Date(year, (q + 1) * 3, 0)));
    } else if (datePreset === 'this_year') {
      setStartDate(toStr(new Date(year, 0, 1)));
      setEndDate(toStr(new Date(year, 11, 31)));
    } else if (datePreset === 'all') {
      setStartDate('2020-01-01');
      setEndDate('2030-12-31');
    }
  }, [datePreset]);

  // Maps
  const locationMap = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const materialsByOrder = useMemo(() => {
    const map = new Map<string, number>();
    workOrderMaterials.forEach((m) => {
      const cur = map.get(m.workOrderId) || 0;
      map.set(m.workOrderId, cur + m.qty * m.unitCost);
    });
    return map;
  }, [workOrderMaterials]);

  // ==========================================
  // 1. WORK ORDERS REPORT
  // ==========================================
  const filteredWorkOrders = useMemo(() => {
    const filtered = workOrders.filter((wo) => {
      const completedRaw = getWorkOrderCompletionDateRaw(wo);
      const date = (completedRaw ? toHoChiMinhYmdFromRaw(completedRaw) : '') || getJobStartDate(wo);
      if (startDate && date < startDate) return false;
      if (endDate && date > endDate) return false;
      if (selectedLocationId !== 'all' && wo.locationId !== selectedLocationId) return false;

      // Filter by origin
      const origin = getWorkOrderOrigin(wo);
      if (selectedOrigin !== 'all' && origin !== selectedOrigin) return false;

      // Filter by assignee
      if (selectedTechId !== 'all') {
        if (selectedTechId === 'multiple') {
          if (wo.assigneeType !== 'multiple') return false;
        } else if (selectedTechId === 'team') {
          if (wo.assigneeType !== 'team') return false;
        } else {
          if (!isWorkOrderAssignedTo(wo, selectedTechId)) return false;
        }
      }

      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const store = (wo.requestingStoreName || '').toLowerCase();
        const assigneeDisp = getWorkOrderAssigneeDisplay(wo, technicians).toLowerCase();
        const reportOrigin = getReportOriginBucket(wo).toLowerCase();
        return (
          wo.code.toLowerCase().includes(q) ||
          wo.title.toLowerCase().includes(q) ||
          assigneeDisp.includes(q) ||
          store.includes(q) ||
          origin.toLowerCase().includes(q) ||
          reportOrigin.includes(q)
        );
      }
      return true;
    });
    return filtered;
  }, [workOrders, startDate, endDate, selectedLocationId, selectedOrigin, selectedTechId, searchTerm, technicians]);

  // Shared table builder used identically by both on-screen detail table and Excel/PDF exports
  const workOrdersData = useMemo(() => {
    const filtered = filteredWorkOrders;

    const headers = [
      'Mã CV',
      'Tiêu đề công việc',
      'Nguồn yêu cầu',
      'Cửa hàng yêu cầu',
      'Độ ưu tiên',
      'Trạng thái',
      'Vị trí',
      'Người phụ trách',
      'Người yêu cầu',
      'Ngày tạo',
      'Ngày hoàn thành',
      'Tự xử lý (Có/Không)',
      'Tổng chi phí (VNĐ)',
    ];

    let totalCostSum = 0;
    const rows = filtered.map((wo) => {
      const mat = materialsByOrder.get(wo.id) || 0;
      const labor = wo.laborCost || 0;
      const ext = wo.externalCost || 0;
      const totalCost = mat + labor + ext;
      totalCostSum += totalCost;

      const loc = locationMap.get(wo.locationId);
      const priorityLabel =
        wo.priority === 'khan_cap'
          ? 'Khẩn cấp'
          : wo.priority === 'cao'
          ? 'Cao'
          : wo.priority === 'trung_binh'
          ? 'Trung bình'
          : 'Thấp';

      const baseOrigin = getWorkOrderOrigin(wo);
      const originLabel = getReportOriginBucket(wo);
      const storeDisplay = wo.requestingStoreName || (baseOrigin === 'Cửa hàng yêu cầu' && loc?.name ? loc.name : '-');
      const assigneeDisplay = getWorkOrderAssigneeDisplay(wo, technicians);
      const completionRaw = getWorkOrderCompletionDateRaw(wo);

      return [
        wo.code,
        wo.title,
        originLabel,
        storeDisplay,
        priorityLabel,
        getWorkOrderStatusLabel(wo.status),
        loc?.name || 'Chưa gán',
        assigneeDisplay,
        wo.requesterName || '-',
        formatDate(wo.createdAt),
        completionRaw ? formatDate(completionRaw) : '-',
        isWorkOrderSelfHandled(wo) ? 'Có' : 'Không',
        totalCost > 0 ? formatVND(totalCost) : '0 ₫',
      ];
    });

    const summaryRow = [
      'TỔNG CỘNG',
      `${filtered.length} công việc`,
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      '',
      'TỔNG CHI PHÍ:',
      formatVND(totalCostSum),
    ];

    return {
      headers,
      rows,
      summaryRow,
      count: filtered.length,
      totalCost: totalCostSum,
      currencyColIndices: [12],
      dateColIndices: [9, 10],
    };
  }, [filteredWorkOrders, locationMap, materialsByOrder, technicians]);

  // Shared breakdown aggregator: 1. By Origin, Store-handling summary, 2. By Store, 3. By Assignee (Tech only, single bucket)
  const workOrderBreakdowns = useMemo(() => {
    const todayHcm = getTodayHoChiMinh();

    // 1. By Origin (4 fixed rows matching totalOrders)
    const originMap = new Map<ReportOriginBucket, { count: number; cost: number }>();
    REPORT_ORIGIN_BUCKETS.forEach((k) => {
      originMap.set(k, { count: 0, cost: 0 });
    });

    // Store-handling & non-tech counters
    let storeSelfHandledCount = 0; // status 'Cửa hàng đã xử lý'
    let storeRejectedCount = 0; // status 'Cửa hàng từ chối' (+ legacy 'Bị từ chối')
    let canceledCount = 0; // status 'Đã hủy'
    let pendingChtCount = 0; // status 'Chờ CHT xác nhận'
    let storeInProgressSelfCount = 0; // status 'Cửa hàng tự xử lý' (+ legacy)
    let techOrdersCount = 0;

    // 2. By Store
    const storeMap = new Map<
      string,
      {
        count: number;
        cost: number;
        overdueCount: number;
        durationSumDays: number;
        durationValidCount: number;
        durationMissingCount: number;
      }
    >();
    let missingCompletionCount = 0;

    // 3. By Assignee (Technical work orders only)
    const assigneeMap = new Map<string, { count: number; cost: number }>();
    technicians.forEach((t) => {
      assigneeMap.set(t.displayName, { count: 0, cost: 0 });
    });
    assigneeMap.set('Nhiều người', { count: 0, cost: 0 });
    assigneeMap.set('Phòng kỹ thuật', { count: 0, cost: 0 });
    assigneeMap.set('Chưa phân công', { count: 0, cost: 0 });

    let grandTotalCost = 0;

    filteredWorkOrders.forEach((wo) => {
      const mat = materialsByOrder.get(wo.id) || 0;
      const labor = wo.laborCost || 0;
      const ext = wo.externalCost || 0;
      const total = mat + labor + ext;
      grandTotalCost += total;

      // 1. Origin
      const reportOrigin = getReportOriginBucket(wo);
      const o = originMap.get(reportOrigin) || { count: 0, cost: 0 };
      originMap.set(reportOrigin, { count: o.count + 1, cost: o.cost + total });

      // Store-side status counters
      const st = wo.status as string;
      if (st === 'Cửa hàng đã xử lý') {
        storeSelfHandledCount += 1;
      } else if (st === 'Cửa hàng từ chối' || st === 'Bị từ chối') {
        storeRejectedCount += 1;
      } else if (st === 'Đã hủy') {
        canceledCount += 1;
      } else if (st === 'Chờ CHT xác nhận') {
        pendingChtCount += 1;
      } else if (st === 'Cửa hàng tự xử lý' || st === 'Cửa hàng đang tự xử lý') {
        storeInProgressSelfCount += 1;
      }

      // 2. Store
      const baseOrigin = getWorkOrderOrigin(wo);
      const loc = locationMap.get(wo.locationId);
      const storeName =
        wo.requestingStoreName ||
        (baseOrigin === 'Cửa hàng yêu cầu' && loc?.name ? loc.name : loc?.name || 'Vị trí khác / Chưa gán');
      const s = storeMap.get(storeName) || {
        count: 0,
        cost: 0,
        overdueCount: 0,
        durationSumDays: 0,
        durationValidCount: 0,
        durationMissingCount: 0,
      };
      s.count += 1;
      s.cost += total;

      if (isWorkOrderOverdue(wo, todayHcm)) {
        s.overdueCount += 1;
      }

      // Avg processing days for completed orders ('Hoàn thành', 'Đã đóng', 'Cửa hàng đã xử lý')
      const isDoneForAvg = isWorkOrderCompleted(wo) || st === 'Cửa hàng đã xử lý';
      if (isDoneForAvg) {
        const completionRaw = getWorkOrderCompletionDateRaw(wo);
        const createdMs = wo.createdAt ? new Date(wo.createdAt).getTime() : NaN;
        const completedMs = completionRaw ? new Date(completionRaw).getTime() : NaN;
        if (!completionRaw || Number.isNaN(createdMs) || Number.isNaN(completedMs)) {
          s.durationMissingCount += 1;
          missingCompletionCount += 1;
        } else {
          const diffDays = Math.max(0, (completedMs - createdMs) / (1000 * 60 * 60 * 24));
          s.durationSumDays += diffDays;
          s.durationValidCount += 1;
        }
      }
      storeMap.set(storeName, s);

      // 3. Assignee (Technical work orders only — exclude store-side & cancelled statuses)
      if (!isStoreNonTechStatus(wo.status)) {
        techOrdersCount += 1;
        let assigneeBucket = 'Chưa phân công';
        if (!isWorkOrderUnassigned(wo)) {
          if (wo.assigneeType === 'team') {
            assigneeBucket = 'Phòng kỹ thuật';
          } else if (wo.assigneeType === 'multiple' || (wo.assigneeIds && wo.assigneeIds.length > 1)) {
            assigneeBucket = 'Nhiều người';
          } else {
            const tech = technicians.find((t) => t.uid === (wo.assigneeIds?.[0] || wo.assigneeId));
            assigneeBucket = tech?.displayName || wo.assigneeName || 'Kỹ thuật viên';
          }
        }
        const a = assigneeMap.get(assigneeBucket) || { count: 0, cost: 0 };
        assigneeMap.set(assigneeBucket, { count: a.count + 1, cost: a.cost + total });
      }
    });

    const totalOrders = filteredWorkOrders.length;

    return {
      totalOrders,
      techOrdersCount,
      grandTotalCost,
      missingCompletionCount,
      storeSummary: {
        storeSelfHandledCount,
        storeRejectedCount,
        canceledCount,
        pendingChtCount,
        storeInProgressSelfCount,
      },
      originList: REPORT_ORIGIN_BUCKETS.map((name) => {
        const data = originMap.get(name) || { count: 0, cost: 0 };
        return {
          name,
          count: data.count,
          percent: totalOrders > 0 ? (data.count / totalOrders) * 100 : 0,
          cost: data.cost,
        };
      }),
      storeList: Array.from(storeMap.entries())
        .filter(([_, d]) => d.count > 0)
        .sort((a, b) => b[1].count - a[1].count)
        .map(([name, data]) => ({
          name,
          count: data.count,
          percent: totalOrders > 0 ? (data.count / totalOrders) * 100 : 0,
          overdueCount: data.overdueCount,
          avgDays:
            data.durationValidCount > 0
              ? (data.durationSumDays / data.durationValidCount).toFixed(1)
              : null,
          durationMissingCount: data.durationMissingCount,
          cost: data.cost,
        })),
      assigneeList: Array.from(assigneeMap.entries())
        .filter(([_, d]) => d.count > 0)
        .sort((a, b) => b[1].count - a[1].count)
        .map(([name, data]) => ({
          name,
          count: data.count,
          percent: techOrdersCount > 0 ? (data.count / techOrdersCount) * 100 : 0,
          cost: data.cost,
        })),
    };
  }, [filteredWorkOrders, materialsByOrder, locationMap, technicians]);

  // ==========================================
  // 2. COSTS REPORT
  // ==========================================
  const costsData = useMemo(() => {
    const list: {
      date: string;
      title: string;
      category: string;
      equipment: string;
      amount: number;
    }[] = [];

    // From completed work orders
    workOrders.forEach((wo) => {
      const date = (wo.completedAt ? toHoChiMinhYmdFromRaw(wo.completedAt) : '') || getJobStartDate(wo);
      if (startDate && date < startDate) return;
      if (endDate && date > endDate) return;
      if (selectedLocationId !== 'all' && wo.locationId !== selectedLocationId) return;

      const mat = materialsByOrder.get(wo.id) || 0;
      const labor = wo.laborCost || 0;
      const ext = wo.externalCost || 0;
      const total = mat + labor + ext;

      if (total > 0) {
        list.push({
          date,
          title: `[${wo.code}] ${wo.title}`,
          category:
            wo.orderType === 'maintenance'
              ? 'Bảo dưỡng định kỳ'
              : wo.orderType === 'planned_repair'
              ? 'Sửa chữa thường (Có kế hoạch)'
              : 'Sửa chữa sự cố',
          equipment: wo.equipmentId || wo.electricalAssetId ? 'Thiết bị' : 'Chung tòa nhà',
          amount: total,
        });
      }
    });

    // From costEntries
    costEntries.forEach((c) => {
      if (startDate && c.date < startDate) return;
      if (endDate && c.date > endDate) return;

      const catLabel =
        c.category === 'vat_tu'
          ? 'Vật tư kho'
          : c.category === 'nhan_cong'
          ? 'Nhân công'
          : c.category === 'thue_ngoai'
          ? 'Thuê ngoài'
          : c.category === 'dien_nuoc'
          ? 'Điện nước'
          : 'Chi phí khác';

      list.push({
        date: c.date,
        title: c.description,
        category: catLabel,
        equipment: c.equipmentId ? 'Thiết bị' : 'Phát sinh chung',
        amount: c.amount,
      });
    });

    list.sort((a, b) => b.date.localeCompare(a.date));

    const headers = ['Ngày phát sinh', 'Nội dung chi phí', 'Phân loại', 'Hạng mục / Thiết bị', 'Số tiền (VNĐ)'];
    let grandTotal = 0;

    const rows = list.map((item) => {
      grandTotal += item.amount;
      return [
        formatDate(item.date),
        item.title,
        item.category,
        item.equipment,
        formatVND(item.amount),
      ];
    });

    const summaryRow = ['TỔNG CỘNG', `${list.length} khoản chi phí`, '', 'TỔNG CHI PHÍ KỲ NÀY:', formatVND(grandTotal)];

    return {
      headers,
      rows,
      summaryRow,
      count: list.length,
      grandTotal,
      currencyColIndices: [4],
      dateColIndices: [0],
    };
  }, [workOrders, costEntries, startDate, endDate, selectedLocationId, materialsByOrder]);

  // ==========================================
  // 3. INVENTORY REPORT
  // ==========================================
  const inventoryData = useMemo(() => {
    const headers = [
      'Mã SKU',
      'Tên vật tư',
      'Phân loại',
      'ĐVT',
      'Tồn kho',
      'Tồn an toàn',
      'Cảnh báo kho',
      'Đơn giá (VNĐ)',
      'Giá trị tồn kho (VNĐ)',
      'Nhập trong kỳ',
      'Xuất trong kỳ',
    ];

    let totalStockValue = 0;
    let totalLowStockCount = 0;

    const rows = inventoryItems.map((item) => {
      const isLow = item.qty <= item.minQty;
      if (isLow) totalLowStockCount += 1;
      const stockVal = item.qty * item.unitCost;
      totalStockValue += stockVal;

      // Calculate transactions in period
      const inQty = inventoryTransactions
        .filter((t) => t.itemId === item.id && t.type === 'in' && t.createdAt.split('T')[0] >= (startDate || '2000-01-01') && t.createdAt.split('T')[0] <= (endDate || '2099-12-31'))
        .reduce((acc, t) => acc + t.qty, 0);

      const outQty = inventoryTransactions
        .filter((t) => t.itemId === item.id && t.type === 'out' && t.createdAt.split('T')[0] >= (startDate || '2000-01-01') && t.createdAt.split('T')[0] <= (endDate || '2099-12-31'))
        .reduce((acc, t) => acc + t.qty, 0);

      return [
        item.sku,
        item.name,
        item.category,
        item.unit,
        item.qty,
        item.minQty,
        isLow ? 'SẮP HẾT' : 'An toàn',
        formatVND(item.unitCost),
        formatVND(stockVal),
        `${inQty} ${item.unit}`,
        `${outQty} ${item.unit}`,
      ];
    });

    const summaryRow = [
      'TỔNG CỘNG',
      `${inventoryItems.length} mặt hàng`,
      '',
      '',
      '',
      '',
      `Cảnh báo: ${totalLowStockCount} mã`,
      'TỔNG GIÁ TRỊ TỒN KHO:',
      formatVND(totalStockValue),
      '',
      '',
    ];

    return {
      headers,
      rows,
      summaryRow,
      count: inventoryItems.length,
      totalStockValue,
      totalLowStockCount,
      currencyColIndices: [7, 8],
      dateColIndices: [],
    };
  }, [inventoryItems, inventoryTransactions, startDate, endDate]);

  // ==========================================
  // 4. MAINTENANCE REPORT
  // ==========================================
  const maintenanceData = useMemo(() => {
    const headers = [
      'Kế hoạch bảo dưỡng',
      'Chu kỳ',
      'Vị trí',
      'Hạn kế tiếp',
      'Trạng thái kế hoạch',
      'Số lần đã làm',
      'Tỷ lệ đúng hạn (%)',
      'Kiểm tra gần nhất',
    ];

    let totalDoneCount = 0;

    const rows = maintenancePlans.map((p) => {
      const logs = maintenanceLogs.filter((l) => l.planId === p.id);
      totalDoneCount += logs.length;
      const lastLog = logs[0];
      const loc = locationMap.get(p.locationId);

      const onTimeRatio = logs.length > 0 ? 100 : 0;

      return [
        `[${getPlanTypeLabel(getPlanType(p))}] ${p.title}`,
        getFrequencyLabel(p.frequencyType, p.frequencyValue),
        loc?.name || 'Chưa gán',
        formatDate(p.nextDue),
        p.active ? 'Đang thực hiện' : 'Tạm dừng',
        `${logs.length} lượt`,
        `${onTimeRatio}%`,
        lastLog ? `${formatDate(lastLog.doneAt)} (${lastLog.result === 'dat' ? 'Đạt' : 'Cần theo dõi'})` : 'Chưa thực hiện',
      ];
    });

    const summaryRow = [
      'TỔNG HỢP',
      `${maintenancePlans.length} kế hoạch`,
      '',
      '',
      '',
      `Tổng lượt làm: ${totalDoneCount}`,
      'ĐÚNG HẠN: 100%',
      '',
    ];

    return {
      headers,
      rows,
      summaryRow,
      count: maintenancePlans.length,
      totalDoneCount,
      currencyColIndices: [],
      dateColIndices: [3],
    };
  }, [maintenancePlans, maintenanceLogs, locationMap]);

  // ==========================================
  // 5. EQUIPMENT & ASSET REPORT (5th Report)
  // ==========================================
  const equipmentData = useMemo(() => {
    const headers = [
      'Mã thiết bị',
      'Tên thiết bị',
      'Phân loại',
      'Vị trí',
      'Tình trạng',
      'Ngày mua / đưa vào SD',
      'Ghi chú thông số',
      'Số lần bảo trì / SC',
      'Tổng chi phí SC (VNĐ)',
    ];

    let totalRepairCost = 0;

    const rows = equipmentList.map((eq) => {
      const loc = locationMap.get(eq.locationId);

      const relatedWo = workOrders.filter((w) => w.equipmentId === eq.id);
      let eqCost = 0;
      relatedWo.forEach((w) => {
        const mat = materialsByOrder.get(w.id) || 0;
        const labor = w.laborCost || 0;
        const ext = w.externalCost || 0;
        eqCost += mat + labor + ext;
      });
      totalRepairCost += eqCost;

      const statusLabel =
        eq.status === 'active'
          ? 'Đang hoạt động'
          : eq.status === 'maintenance'
          ? 'Đang bảo trì'
          : eq.status === 'broken'
          ? 'HỎNG HÓC'
          : 'Ngừng sử dụng';

      return [
        eq.code,
        eq.name,
        eq.category || 'Thiết bị kỹ thuật',
        loc?.name || 'Chưa gán',
        statusLabel,
        eq.purchaseDate ? formatDate(eq.purchaseDate) : '-',
        eq.notes || '-',
        `${relatedWo.length} lần`,
        eqCost > 0 ? formatVND(eqCost) : '0 ₫',
      ];
    });

    const summaryRow = [
      'TỔNG CỘNG',
      `${equipmentList.length} thiết bị`,
      '',
      '',
      '',
      '',
      '',
      'TỔNG CHI PHÍ SC:',
      formatVND(totalRepairCost),
    ];

    return {
      headers,
      rows,
      summaryRow,
      count: equipmentList.length,
      currencyColIndices: [8],
      dateColIndices: [5],
    };
  }, [equipmentList, locationMap, workOrders, materialsByOrder]);


  // ==========================================
  // 5. TOOL KITS & SHARED MACHINES REPORT (NO PRICES, NO EMAILS)
  // ==========================================
  const toolKitsReportData = useMemo(() => {
    const resolveName = (uid?: string, rawName?: string) =>
      resolvePersonName(technicians, uid, rawName);

    const holdingKits = toolKitsData.filter((k) => k.status === 'Đang giữ');

    let brokenItemsCount = 0;
    let waitingSupplementCount = 0;
    let overdueSupplementCount = 0;

    holdingKits.forEach((kit) => {
      (kit.items || []).forEach((item) => {
        if (item.status === 'Hỏng') brokenItemsCount += 1;
        if (item.status === 'Chờ mua bổ sung') waitingSupplementCount += 1;
        if (getKitItemSupplementOverdueDays(item) >= 1) overdueSupplementCount += 1;
      });
    });

    const borrowedMachinesCount = toolMachinesData.filter((m) => m.status === 'Đang mượn').length;
    const overdueMachinesCount = toolMachinesData.filter(
      (m) => getMachineOverdueDays(m.status, m.expectedReturnDate) >= 1
    ).length;

    const summaryCards: ExportReportSummaryCard[] = [
      { label: 'Số bộ đang giữ', value: holdingKits.length, scope: 'Hiện tại' },
      { label: 'Số món Hỏng', value: brokenItemsCount, scope: 'Hiện tại (bộ đang giữ)' },
      { label: 'Số món Chờ mua bổ sung', value: waitingSupplementCount, scope: 'Hiện tại (bộ đang giữ)' },
      { label: 'Số món Quá hạn bổ sung', value: overdueSupplementCount, scope: 'Hiện tại (quá replaceDeadline)' },
      { label: 'Số máy đang được mượn', value: borrowedMachinesCount, scope: 'Hiện tại' },
      { label: 'Số máy Quá hạn trả', value: overdueMachinesCount, scope: 'Hiện tại (quá dự kiến trả)' },
    ];

    // Map kiểm kê gần nhất theo technicianId / kitId
    const latestCheckByTech = new Map<string, ToolKitCheck>();
    const sortedAllChecks = [...toolKitChecksData].sort((a, b) => {
      const timeA = a.submittedAt || a.updatedAt || a.createdAt || '';
      const timeB = b.submittedAt || b.updatedAt || b.createdAt || '';
      return timeB.localeCompare(timeA);
    });
    sortedAllChecks.forEach((chk) => {
      if (chk.technicianId && !latestCheckByTech.has(chk.technicianId)) {
        latestCheckByTech.set(chk.technicianId, chk);
      }
    });

    // Bảng 2: Theo kỹ thuật viên (bộ đang giữ — hiện tại)
    const techHeaders = [
      'Kỹ thuật viên',
      'Ngày giao',
      'Món Đủ',
      'Món Hỏng',
      'Món Mất',
      'Chờ mua bổ sung',
      'Quá hạn bổ sung',
      'Kiểm kê gần nhất',
    ];
    const techRows = [...holdingKits]
      .sort((a, b) =>
        resolveName(a.technicianId, a.technicianName).localeCompare(
          resolveName(b.technicianId, b.technicianName),
          'vi'
        )
      )
      .map((kit) => {
        const items = kit.items || [];
        const duCount = items.filter((i) => i.status === 'Đủ').length;
        const hongCount = items.filter((i) => i.status === 'Hỏng').length;
        const matCount = items.filter((i) => i.status === 'Mất').length;
        const choBoSungCount = items.filter((i) => i.status === 'Chờ mua bổ sung').length;
        const quaHanBoSungCount = items.filter((i) => getKitItemSupplementOverdueDays(i) >= 1).length;
        const latestCheck = latestCheckByTech.get(kit.technicianId);
        const latestCheckText = latestCheck
          ? `${latestCheck.periodLabel || latestCheck.periodId}${latestCheck.isTrial ? ' (Chạy thử)' : ''} - ${latestCheck.status}`
          : 'Chưa kiểm kê';

        return [
          resolveName(kit.technicianId, kit.technicianName),
          kit.issuedAt ? formatDate(kit.issuedAt) : '-',
          duCount,
          hongCount,
          matCount,
          choBoSungCount,
          quaHanBoSungCount,
          latestCheckText,
        ];
      });

    // Bảng 3: Nhật ký trong khoảng thời gian (toolKitEvents)
    const filteredEvents = toolKitEventsData
      .filter((ev) => isYmdInRange(toHoChiMinhYmd(ev.at), startDate, endDate))
      .sort((a, b) => (b.at || '').localeCompare(a.at || ''));
    const eventHeaders = ['Ngày', 'Loại', 'Kỹ thuật viên', 'Món', 'Ghi chú'];
    const eventRows = filteredEvents.map((ev) => [
      ev.at ? formatDate(ev.at) : '-',
      getKitEventTypeLabel(ev),
      resolveName(ev.technicianId, ev.technicianName),
      ev.itemName ? (ev.itemNo ? `#${ev.itemNo} - ${ev.itemName}` : ev.itemName) : '-',
      ev.note?.trim() || '-',
    ]);

    // Bảng 4: Báo cáo của kỹ thuật viên (toolKitReports trong khoảng thời gian)
    const filteredReports = toolKitReportsData
      .filter((r) => isYmdInRange(toHoChiMinhYmd(r.createdAt), startDate, endDate))
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
    const reportHeaders = ['Ngày', 'Người báo', 'Món', 'Loại', 'Trạng thái', 'Ghi chú admin'];
    const reportRows = filteredReports.map((r) => [
      r.createdAt ? formatDate(r.createdAt) : '-',
      resolveName(r.reporterId, r.reporterName),
      r.itemName ? (r.itemNo ? `#${r.itemNo} - ${r.itemName}` : r.itemName) : '-',
      getToolKitReportKindLabel(r.kind),
      r.status || 'Chờ xử lý',
      r.adminNote?.trim() || '-',
    ]);

    // Bảng 5: Máy móc dùng chung (hiện tại — không phụ thuộc bộ lọc thời gian)
    const machineHeaders = [
      'Tên máy',
      'Tình trạng',
      'Người đang giữ',
      'Ngày mượn',
      'Ngày dự kiến trả',
      'Quá hạn',
    ];
    const machineRows = [...toolMachinesData]
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'vi'))
      .map((m) => {
        const isBorrowed = m.status === 'Đang mượn';
        const isOverdue = getMachineOverdueDays(m.status, m.expectedReturnDate) >= 1;
        return [
          m.assetCode ? `${m.name} (${m.assetCode})` : m.name || '-',
          m.status || '-',
          isBorrowed ? resolveName(m.currentHolderId, m.currentHolderName) : '-',
          isBorrowed && m.lastBorrowedAt ? formatDate(m.lastBorrowedAt) : '-',
          isBorrowed && m.expectedReturnDate ? formatDate(m.expectedReturnDate) : '-',
          isOverdue ? 'Có' : 'Không',
        ];
      });

    // Bảng 6: Lịch sử mượn trả (toolLoans trong khoảng thời gian)
    const filteredLoans = toolLoansData
      .filter((loan) => {
        const borrowYmd = toHoChiMinhYmd(loan.borrowedAt);
        const returnYmd = toHoChiMinhYmd(loan.returnedAt);
        return (
          isYmdInRange(borrowYmd, startDate, endDate) ||
          (Boolean(returnYmd) && isYmdInRange(returnYmd, startDate, endDate))
        );
      })
      .sort((a, b) => (b.borrowedAt || '').localeCompare(a.borrowedAt || ''));
    const loanHeaders = ['Máy', 'Người mượn', 'Ngày mượn', 'Ngày trả thực tế', 'Đúng hạn / Trễ hạn'];
    const loanRows = filteredLoans.map((loan) => {
      const expectedDay = parseYmdUtcDay(loan.expectedReturnDate);
      let timeliness = 'Đang mượn';
      if (loan.returnedAt) {
        const returnedDay = parseYmdUtcDay(toHoChiMinhYmd(loan.returnedAt));
        if (expectedDay !== null && returnedDay !== null) {
          const lateDays = returnedDay - expectedDay;
          timeliness = lateDays > 0 ? `Trễ ${lateDays} ngày` : 'Đúng hạn';
        } else {
          timeliness = 'Đã trả';
        }
      } else if (loan.status === 'Đang mượn') {
        const overdueDays = getMachineOverdueDays('Đang mượn', loan.expectedReturnDate);
        timeliness = overdueDays >= 1 ? `Đang trễ ${overdueDays} ngày` : 'Đang mượn (chưa tới hạn)';
      }

      return [
        loan.machineName || '-',
        resolveName(loan.borrowerId, loan.borrowerName),
        loan.borrowedAt ? formatDate(loan.borrowedAt) : '-',
        loan.returnedAt ? formatDate(loan.returnedAt) : 'Đang mượn',
        timeliness,
      ];
    });

    // Bảng 7: Kiểm kê (toolKitChecks theo kỳ trong khoảng thời gian)
    const filteredChecks = toolKitChecksData
      .filter((chk) => {
        const wStart = (chk.windowStart || '').trim();
        const wEnd = (chk.windowEnd || '').trim();
        const subYmd = toHoChiMinhYmd(chk.submittedAt);
        const createdYmd = toHoChiMinhYmd(chk.createdAt);
        const windowOverlaps =
          Boolean(wStart && wEnd) &&
          (!endDate || wStart <= endDate) &&
          (!startDate || wEnd >= startDate);
        const submittedInRange = Boolean(subYmd) && isYmdInRange(subYmd, startDate, endDate);
        const createdInRange = !wStart && isYmdInRange(createdYmd, startDate, endDate);
        return windowOverlaps || submittedInRange || createdInRange;
      })
      .sort((a, b) => {
        const periodCmp = (b.windowStart || b.periodId || '').localeCompare(
          a.windowStart || a.periodId || ''
        );
        if (periodCmp !== 0) return periodCmp;
        return resolveName(a.technicianId, a.technicianName).localeCompare(
          resolveName(b.technicianId, b.technicianName),
          'vi'
        );
      });
    const checkHeaders = ['Kỳ kiểm kê', 'Kỹ thuật viên', 'Trạng thái', 'Ngày nộp'];
    const checkRows = filteredChecks.map((chk) => [
      `${chk.periodLabel || chk.periodId || '-'}${chk.isTrial ? ' (Chạy thử)' : ''}`,
      resolveName(chk.technicianId, chk.technicianName),
      chk.status || 'Chưa kiểm',
      chk.submittedAt ? formatDate(chk.submittedAt) : 'Chưa nộp',
    ]);

    const periodDesc =
      startDate && endDate
        ? `Trong khoảng ${formatDate(startDate)} – ${formatDate(endDate)}`
        : 'Toàn bộ dữ liệu';

    const sections: ExportReportSection[] = [
      {
        title: '2. Theo kỹ thuật viên (Bộ đồ nghề đang giữ — Hiện tại)',
        sheetName: 'Theo KTV',
        subtitle: 'Số liệu hiện tại (không phụ thuộc bộ lọc thời gian)',
        headers: techHeaders,
        rows: techRows,
      },
      {
        title: '3. Nhật ký trong khoảng thời gian',
        sheetName: 'Nhật ký đồ nghề',
        subtitle: periodDesc,
        headers: eventHeaders,
        rows: eventRows,
      },
      {
        title: '4. Báo cáo của kỹ thuật viên',
        sheetName: 'Báo cáo KTV',
        subtitle: periodDesc,
        headers: reportHeaders,
        rows: reportRows,
      },
      {
        title: '5. Máy móc dùng chung (Hiện tại)',
        sheetName: 'Máy dùng chung',
        subtitle: 'Số liệu hiện tại (không phụ thuộc bộ lọc thời gian)',
        headers: machineHeaders,
        rows: machineRows,
      },
      {
        title: '6. Lịch sử mượn trả máy',
        sheetName: 'Lịch sử mượn trả',
        subtitle: periodDesc,
        headers: loanHeaders,
        rows: loanRows,
      },
      {
        title: '7. Kiểm kê bộ đồ nghề',
        sheetName: 'Kiểm kê định kỳ',
        subtitle: periodDesc,
        headers: checkHeaders,
        rows: checkRows,
      },
    ];

    const totalRecordCount = sections.reduce((sum, s) => sum + s.rows.length, 0);

    return {
      summaryCards,
      sections,
      headers: techHeaders,
      rows: techRows,
      summaryRow: undefined,
      count: totalRecordCount,
      currencyColIndices: [] as number[],
      dateColIndices: [] as number[],
    };
  }, [
    toolKitsData,
    toolKitEventsData,
    toolKitReportsData,
    toolKitChecksData,
    toolMachinesData,
    toolLoansData,
    technicians,
    startDate,
    endDate,
  ]);

  // ==========================================
  // 6. TECHNICIAN PERFORMANCE REPORT (ADMIN ONLY — NO PRICES, NO EMAILS)
  // ==========================================
  const techPerformanceData = useMemo(() => {
    const todayHcm = getTodayHoChiMinh();

    // Chỉ lấy tài khoản vai trò technician (không gồm admin, 'Phòng kỹ thuật', 'Nhiều người')
    const techUsers = [...technicians]
      .filter((t) => t.role === 'technician')
      .sort((a, b) =>
        resolvePersonName(technicians, a.uid, a.displayName).localeCompare(
          resolvePersonName(technicians, b.uid, b.displayName),
          'vi'
        )
      );

    // Map ảnh trước/sau theo workOrderId (hỗ trợ cả phase và kind cũ)
    const photoMap = new Map<string, { before: boolean; after: boolean }>();
    workOrderPhotosData.forEach((p) => {
      if (!p.workOrderId) return;
      const cur = photoMap.get(p.workOrderId) || { before: false, after: false };
      if (p.phase === 'before' || p.kind === 'before') cur.before = true;
      if (p.phase === 'after' || p.kind === 'after') cur.after = true;
      photoMap.set(p.workOrderId, cur);
    });

    // Lọc công việc kỹ thuật trong khoảng thời gian theo quy tắc ngày của màn Báo cáo
    const periodTechWorkOrders = workOrders.filter((wo) => {
      if (isStoreNonTechStatus(wo.status)) return false;
      const completedRaw = getWorkOrderCompletionDateRaw(wo);
      const dateYmd = (completedRaw ? toHoChiMinhYmdFromRaw(completedRaw) : '') || getJobStartDate(wo);
      return isYmdInRange(dateYmd, startDate, endDate);
    });

    // Kiểm kê gần nhất theo technicianId
    const latestCheckByTech = new Map<string, ToolKitCheck>();
    const sortedAllChecks = [...toolKitChecksData].sort((a, b) => {
      const timeA = a.submittedAt || a.updatedAt || a.createdAt || '';
      const timeB = b.submittedAt || b.updatedAt || b.createdAt || '';
      return timeB.localeCompare(timeA);
    });
    sortedAllChecks.forEach((chk) => {
      if (chk.technicianId && !latestCheckByTech.has(chk.technicianId)) {
        latestCheckByTech.set(chk.technicianId, chk);
      }
    });

    // Bộ đồ nghề đang giữ theo technicianId
    const holdingKitByTech = new Map<string, ToolKit>();
    toolKitsData.forEach((kit) => {
      if (kit.status === 'Đang giữ' && kit.technicianId && !holdingKitByTech.has(kit.technicianId)) {
        holdingKitByTech.set(kit.technicianId, kit);
      }
    });

    const headers = [
      'Kỹ thuật viên',
      'Số việc được giao',
      'Đã hoàn thành',
      'Đang xử lý',
      'Trễ hạn',
      'Xử lý TB (ngày)',
      '% đủ ảnh trước & sau',
      'Thiếu ảnh sau',
      'Phiếu BD/AT được giao',
      'BD/AT đúng hạn',
      'Bộ đồ nghề hiện tại',
      'Kiểm kê gần nhất',
      'Lượt mượn máy',
      'Trễ trả máy',
      'Dự án CSVC đang làm',
      'Mốc CSVC hoàn thành',
    ];

    let totalAssigned = 0;
    let totalCompleted = 0;
    let totalInProgress = 0;
    let totalOverdue = 0;
    let totalMissingAfter = 0;
    let totalPeriodicAssigned = 0;
    let totalPeriodicOnTime = 0;
    let totalLoans = 0;
    let totalLateLoans = 0;
    let totalActiveProjects = 0;
    let totalDoneMilestones = 0;

    type DrilldownOrderRow = {
      id: string;
      code: string;
      title: string;
      statusLabel: string;
      dueText: string;
      completedText: string;
      hasFullPhotos: boolean;
    };

    const detailByTechMap = new Map<
      string,
      { techName: string; orders: DrilldownOrderRow[] }
    >();

    const techRowMeta: {
      uid: string;
      techName: string;
      row: (string | number)[];
      kitAlert: boolean;
      checkOverdue: boolean;
      lateLoans: number;
      overdueCount: number;
    }[] = [];

    techUsers.forEach((tech) => {
      const techName = resolvePersonName(technicians, tech.uid, tech.displayName);

      // Giao nhiều người: tính cho từng người liên quan; không tính việc 'team' ('Phòng kỹ thuật') vào dòng cá nhân
      const assignedOrders = periodTechWorkOrders.filter(
        (wo) => wo.assigneeType !== 'team' && isWorkOrderAssignedTo(wo, tech.uid)
      );

      let completedCount = 0;
      let inProgressCount = 0;
      let overdueCount = 0;
      let durationSumDays = 0;
      let durationValidCount = 0;
      let bothPhotosCount = 0;
      let missingAfterCount = 0;
      let periodicAssignedCount = 0;
      let periodicOnTimeCount = 0;

      const drilldownOrders: DrilldownOrderRow[] = assignedOrders
        .slice()
        .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        .map((wo) => {
          const completed = isWorkOrderCompleted(wo);
          if (completed) {
            completedCount += 1;
          } else {
            inProgressCount += 1;
          }
          if (isWorkOrderOverdue(wo, todayHcm)) {
            overdueCount += 1;
          }

          const completionRaw = getWorkOrderCompletionDateRaw(wo);
          if (completed && completionRaw && wo.createdAt) {
            const createdMs = new Date(wo.createdAt).getTime();
            const completedMs = new Date(completionRaw).getTime();
            if (!Number.isNaN(createdMs) && !Number.isNaN(completedMs)) {
              durationSumDays += Math.max(0, (completedMs - createdMs) / 86400000);
              durationValidCount += 1;
            }
          }

          const ph = photoMap.get(wo.id);
          const hasBefore = Boolean(ph?.before);
          const hasAfter = Boolean(ph?.after);
          if (completed) {
            if (hasBefore && hasAfter) {
              bothPhotosCount += 1;
            }
            if (!hasAfter) {
              missingAfterCount += 1;
            }
          }

          const dueYmd = getWorkOrderDueYmd(wo.dueDate);
          if (isPeriodicMaintenanceOrder(wo)) {
            periodicAssignedCount += 1;
            if (completed) {
              const compYmd = toHoChiMinhYmd(completionRaw);
              if (dueYmd && compYmd && compYmd <= dueYmd) {
                periodicOnTimeCount += 1;
              }
            }
          }

          return {
            id: wo.id,
            code: wo.code,
            title: wo.title,
            statusLabel: getWorkOrderStatusLabel(wo.status),
            dueText: dueYmd ? formatDate(dueYmd) : '-',
            completedText: completionRaw ? formatDate(completionRaw) : '-',
            hasFullPhotos: hasBefore && hasAfter,
          };
        });

      const avgDaysText =
        durationValidCount > 0 ? (durationSumDays / durationValidCount).toFixed(1) : '-';
      const evidencePctText =
        completedCount > 0
          ? `${Math.round((bothPhotosCount / completedCount) * 100)}%`
          : '-';

      // Đồ nghề hiện tại
      const kit = holdingKitByTech.get(tech.uid);
      let kitSummary = 'Chưa giao bộ';
      let kitAlert = false;
      if (kit) {
        const items = kit.items || [];
        const duCount = items.filter((i) => i.status === 'Đủ').length;
        const hongCount = items.filter((i) => i.status === 'Hỏng').length;
        const matCount = items.filter((i) => i.status === 'Mất').length;
        const choCount = items.filter((i) => i.status === 'Chờ mua bổ sung').length;
        kitAlert = hongCount > 0 || matCount > 0 || choCount > 0;
        kitSummary = `Đủ ${duCount} / Hỏng ${hongCount} / Mất ${matCount} / Chờ mua ${choCount}`;
      }

      // Kiểm kê gần nhất
      const latestCheck = latestCheckByTech.get(tech.uid);
      let checkOverdue = false;
      let latestCheckText = 'Chưa kiểm kê';
      if (latestCheck) {
        checkOverdue = Boolean(
          (latestCheck.status === 'Chưa kiểm' || latestCheck.status === 'Cần làm lại') &&
            latestCheck.windowEnd &&
            latestCheck.windowEnd < todayHcm
        );
        latestCheckText = `${latestCheck.periodLabel || latestCheck.periodId}${
          latestCheck.isTrial ? ' (Thử)' : ''
        } - ${latestCheck.status}${checkOverdue ? ' (Quá hạn)' : ''}`;
      }

      // Máy móc (toolLoans trong khoảng thời gian)
      const techLoansInRange = toolLoansData.filter(
        (loan) =>
          loan.borrowerId === tech.uid &&
          isYmdInRange(toHoChiMinhYmd(loan.borrowedAt), startDate, endDate)
      );
      const loanCount = techLoansInRange.length;
      const loanLateCount = techLoansInRange.filter((loan) => {
        if (loan.returnedAt) {
          const expectedDay = parseYmdUtcDay(loan.expectedReturnDate);
          const returnedDay = parseYmdUtcDay(toHoChiMinhYmd(loan.returnedAt));
          return expectedDay !== null && returnedDay !== null && returnedDay > expectedDay;
        }
        return (
          loan.status === 'Đang mượn' &&
          getMachineOverdueDays('Đang mượn', loan.expectedReturnDate) >= 1
        );
      }).length;

      // Dự án CSVC & Mốc hoàn thành trong kỳ
      const activeProjectCount = csvcProjectsData.filter(
        (p) =>
          p.status === 'Đang thực hiện' &&
          Array.isArray(p.assigneeIds) &&
          p.assigneeIds.includes(tech.uid)
      ).length;
      const doneMilestoneCount = csvcMilestonesData.filter(
        (m) =>
          m.status === 'Hoàn thành' &&
          m.doneBy === tech.uid &&
          isYmdInRange(toHoChiMinhYmd(m.doneAt), startDate, endDate)
      ).length;

      totalAssigned += assignedOrders.length;
      totalCompleted += completedCount;
      totalInProgress += inProgressCount;
      totalOverdue += overdueCount;
      totalMissingAfter += missingAfterCount;
      totalPeriodicAssigned += periodicAssignedCount;
      totalPeriodicOnTime += periodicOnTimeCount;
      totalLoans += loanCount;
      totalLateLoans += loanLateCount;
      totalActiveProjects += activeProjectCount;
      totalDoneMilestones += doneMilestoneCount;

      const row: (string | number)[] = [
        techName,
        assignedOrders.length,
        completedCount,
        inProgressCount,
        overdueCount,
        avgDaysText,
        evidencePctText,
        missingAfterCount,
        periodicAssignedCount,
        periodicOnTimeCount,
        kitSummary,
        latestCheckText,
        loanCount,
        loanLateCount,
        activeProjectCount,
        doneMilestoneCount,
      ];

      techRowMeta.push({
        uid: tech.uid,
        techName,
        row,
        kitAlert,
        checkOverdue,
        lateLoans: loanLateCount,
        overdueCount,
      });
      detailByTechMap.set(tech.uid, { techName, orders: drilldownOrders });
    });

    const rows = techRowMeta.map((m) => m.row);

    // Dòng Tổng: chỉ cộng các cột số lượng; cột % / trung bình / chữ để trống
    const summaryRow: (string | number)[] = [
      'Tổng',
      totalAssigned,
      totalCompleted,
      totalInProgress,
      totalOverdue,
      '',
      '',
      totalMissingAfter,
      totalPeriodicAssigned,
      totalPeriodicOnTime,
      '',
      '',
      totalLoans,
      totalLateLoans,
      totalActiveProjects,
      totalDoneMilestones,
    ];

    // Sheet 2 (Excel only): Chi tiết việc (không giá, không email)
    const detailHeaders = [
      'Mã CV',
      'Tiêu đề',
      'Người phụ trách',
      'Trạng thái',
      'Hạn',
      'Ngày hoàn thành',
      'Đủ ảnh trước/sau',
    ];
    const detailRows = [...periodTechWorkOrders]
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .map((wo) => {
        const dueYmd = getWorkOrderDueYmd(wo.dueDate);
        const completionRaw = getWorkOrderCompletionDateRaw(wo);
        const ph = photoMap.get(wo.id);
        const hasFullPhotos = Boolean(ph?.before && ph?.after);
        return [
          wo.code,
          wo.title,
          getSafeAssigneeLabel(wo, technicians),
          getWorkOrderStatusLabel(wo.status),
          dueYmd ? formatDate(dueYmd) : '-',
          completionRaw ? formatDate(completionRaw) : '-',
          hasFullPhotos ? 'Có' : 'Không',
        ];
      });

    const periodDesc =
      startDate && endDate
        ? `Khoảng thời gian: ${formatDate(startDate)} – ${formatDate(endDate)}`
        : 'Toàn bộ dữ liệu';

    const excelSections: ExportReportSection[] = [
      {
        title: 'Báo cáo Hiệu suất Kỹ thuật viên',
        sheetName: 'Hiệu suất KTV',
        subtitle: `${periodDesc} • Lưu ý: Việc giao nhiều người được tính cho từng người.`,
        headers,
        rows,
        summaryRow,
      },
      {
        title: 'Danh sách chi tiết công việc trong kỳ',
        sheetName: 'Chi tiết việc',
        subtitle: periodDesc,
        headers: detailHeaders,
        rows: detailRows,
      },
    ];

    return {
      headers,
      rows,
      summaryRow,
      techRowMeta,
      detailByTechMap,
      excelSections,
      count: rows.length,
      currencyColIndices: [] as number[],
      dateColIndices: [] as number[],
    };
  }, [
    technicians,
    workOrders,
    workOrderPhotosData,
    toolKitsData,
    toolKitChecksData,
    toolLoansData,
    csvcProjectsData,
    csvcMilestonesData,
    startDate,
    endDate,
  ]);

  // Active Report Package selection
  const currentReport = useMemo<{
    title: string;
    fileName: string;
    headers: string[];
    rows: (string | number | Date | null | undefined)[][];
    summaryRow?: (string | number | null | undefined)[];
    count: number;
    currencyColIndices: number[];
    dateColIndices: number[];
    sections?: ExportReportSection[];
    excelSections?: ExportReportSection[];
    summaryCards?: ExportReportSummaryCard[];
  }>(() => {
    switch (activeReport) {
      case 'workorders':
        return {
          title: 'Báo cáo Tổng hợp Quản lý Công việc & Sự cố',
          fileName: `Bao_cao_Cong_viec_${new Date().toISOString().split('T')[0]}`,
          ...workOrdersData,
        };
      case 'costs':
        return {
          title: 'Báo cáo Tổng hợp Chi phí Kỹ thuật & Bảo trì',
          fileName: `Bao_cao_Chi_phi_${new Date().toISOString().split('T')[0]}`,
          ...costsData,
        };
      case 'inventory':
        return {
          title: 'Báo cáo Tồn kho & Biến động Vật tư',
          fileName: `Bao_cao_Kho_vat_tu_${new Date().toISOString().split('T')[0]}`,
          ...inventoryData,
        };
      case 'maintenance':
        return {
          title: 'Báo cáo Kế hoạch Bảo dưỡng Định kỳ & Checklist',
          fileName: `Bao_cao_Bao_duong_${new Date().toISOString().split('T')[0]}`,
          ...maintenanceData,
        };
      case 'equipment':
        return {
          title: 'Báo cáo Hồ sơ Thiết bị & Tài sản Kỹ thuật',
          fileName: `Bao_cao_Thiet_bi_${new Date().toISOString().split('T')[0]}`,
          ...equipmentData,
        };
      case 'toolkits':
        return {
          title: 'Báo cáo Đồ nghề & Thiết bị (Bộ cá nhân & Máy dùng chung)',
          fileName: `Bao_cao_Do_nghe_Thiet_bi_${new Date().toISOString().split('T')[0]}`,
          ...toolKitsReportData,
        };
      case 'techPerformance':
        return {
          title: 'Báo cáo Hiệu suất Kỹ thuật viên',
          fileName: `Bao_cao_Hieu_suat_KTV_${new Date().toISOString().split('T')[0]}`,
          headers: techPerformanceData.headers,
          rows: techPerformanceData.rows,
          summaryRow: techPerformanceData.summaryRow,
          count: techPerformanceData.count,
          currencyColIndices: techPerformanceData.currencyColIndices,
          dateColIndices: techPerformanceData.dateColIndices,
          excelSections: techPerformanceData.excelSections,
        };
    }
  }, [
    activeReport,
    workOrdersData,
    costsData,
    inventoryData,
    maintenanceData,
    equipmentData,
    toolKitsReportData,
    techPerformanceData,
  ]);

  // Handle Export Excel
  const handleExportExcel = async () => {
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới được xuất báo cáo Excel.');
      return;
    }

    try {
      setIsExportingExcel(true);
      await exportToExcel({
        fileName: currentReport.fileName,
        reportTitle: currentReport.title,
        startDate,
        endDate,
        companyProfile,
        headers: currentReport.headers,
        rows: currentReport.rows,
        summaryRow: currentReport.summaryRow,
        currencyColIndices: currentReport.currencyColIndices,
        dateColIndices: currentReport.dateColIndices,
        sections: currentReport.excelSections ?? currentReport.sections,
        summaryCards: currentReport.summaryCards,
      });
      onSuccessToast(`Đã xuất file Excel: ${currentReport.fileName}.xlsx`);
    } catch (err) {
      console.error('Error exporting Excel:', err);
      onError('Không thể xuất file Excel. Vui lòng thử lại.');
    } finally {
      setIsExportingExcel(false);
    }
  };

  // Handle Export PDF
  const handleExportPdf = async () => {
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới được xuất báo cáo PDF.');
      return;
    }

    try {
      setIsExportingPdf(true);
      await exportToPdf({
        fileName: currentReport.fileName,
        reportTitle: currentReport.title,
        startDate,
        endDate,
        companyProfile,
        headers: currentReport.headers,
        rows: currentReport.rows,
        summaryRow: currentReport.summaryRow,
        currencyColIndices: currentReport.currencyColIndices,
        dateColIndices: currentReport.dateColIndices,
        sections: currentReport.sections,
        summaryCards: currentReport.summaryCards,
      });
      onSuccessToast(`Đã xuất file PDF: ${currentReport.fileName}.pdf`);
    } catch (err) {
      console.error('Error exporting PDF:', err);
      onError('Không thể xuất file PDF. Vui lòng thử lại.');
    } finally {
      setIsExportingPdf(false);
    }
  };

  // Handle Save Report to Google Drive (Admin Only)
  const handleSaveReportToDrive = async () => {
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới được lưu báo cáo vào Google Drive.');
      return;
    }

    try {
      setIsSavingReportToDrive(true);
      setDriveProgressMessage('Đang kết nối Google Drive...');
      setDriveProgressPercent(10);
      setDriveFolderNotice(null);

      const pdfBlob = await generateReportPdfBlob({
        fileName: currentReport.fileName,
        reportTitle: currentReport.title,
        startDate,
        endDate,
        companyProfile,
        headers: currentReport.headers,
        rows: currentReport.rows,
        summaryRow: currentReport.summaryRow,
        currencyColIndices: currentReport.currencyColIndices,
        dateColIndices: currentReport.dateColIndices,
        sections: currentReport.sections,
        summaryCards: currentReport.summaryCards,
      });

      const result = await uploadReportToDrive({
        reportTitle: currentReport.title,
        fileName: currentReport.fileName,
        pdfBlob,
        onProgress: (msg, percent) => {
          setDriveProgressMessage(msg);
          setDriveProgressPercent(percent);
        },
        onFolderRecreated: (msg) => {
          setDriveFolderNotice(msg);
        },
      });

      setLastSavedDriveUrl(result.folderUrl);
      onSuccessToast(`Đã lưu tệp báo cáo "${currentReport.fileName}.pdf" vào Google Drive!`);
    } catch (err: any) {
      console.error('Error saving report to Google Drive:', err);
      onError(err.message || 'Lỗi khi lưu báo cáo vào Google Drive');
    } finally {
      setIsSavingReportToDrive(false);
    }
  };

  // Handle Export Full Backup Excel
  const handleExportFullBackup = async () => {
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới được xuất sao lưu toàn bộ dữ liệu.');
      return;
    }

    try {
      setIsExportingBackup(true);
      await exportFullBackupExcel({
        companyProfile,
        workOrders,
        costEntries,
        inventoryItems,
        inventoryTransactions,
        maintenancePlans,
        maintenanceLogs,
        equipmentList,
        electricalAssets,
        meterReadings,
        electricalChecks,
        locations,
        technicians,
        workOrderMaterials,
      });
      onSuccessToast('Đã xuất file sao lưu toàn bộ dữ liệu hệ thống (.xlsx)');
    } catch (err) {
      console.error('Error exporting full backup:', err);
      onError('Không thể xuất sao lưu dữ liệu. Vui lòng thử lại.');
    } finally {
      setIsExportingBackup(false);
    }
  };

  // Handle Print A4
  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 print-container">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2.5 bg-blue-600 text-white rounded-2xl shadow-sm">
              <FileText className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
                Báo cáo & Xuất file Dữ liệu
              </h1>
              <p className="text-xs sm:text-sm text-slate-500">
                Định dạng chuẩn tiếng Việt (Be Vietnam Pro TTF), Excel định dạng ô, và sao lưu toàn bộ hệ thống
              </p>
            </div>
          </div>
        </div>

        {/* Export Buttons: Enabled for Admin, Disabled with tooltip for Viewer/Tech */}
        <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
          {/* Print A4 Button */}
          <button
            onClick={handlePrint}
            className="min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-2 bg-slate-800 hover:bg-slate-900 active:scale-95 text-white touch-manipulation cursor-pointer"
            title="In khổ giấy A4 hoặc Lưu thành PDF từ trình duyệt"
          >
            <Printer className="w-4 h-4" />
            <span>In A4</span>
          </button>

          {/* Full Backup Excel Button */}
          <button
            onClick={handleExportFullBackup}
            disabled={!isAdmin || isExportingBackup}
            className={`min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-2 touch-manipulation cursor-pointer ${
              isAdmin
                ? 'bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
            title="Sao lưu toàn bộ dữ liệu 9 danh mục sang file Excel (.xlsx)"
          >
            <Database className="w-4 h-4" />
            <span>{isExportingBackup ? 'Đang xuất...' : 'Sao lưu toàn bộ (.xlsx)'}</span>
            {!isAdmin && <Lock className="w-3.5 h-3.5 text-slate-400" />}
          </button>

          {/* Export Excel Button */}
          <div className="relative group">
            <button
              onClick={handleExportExcel}
              disabled={!isAdmin || isExportingExcel}
              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-2 touch-manipulation cursor-pointer ${
                isAdmin
                  ? 'bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>{isExportingExcel ? 'Đang xuất...' : 'Xuất Excel'}</span>
              {!isAdmin && <Lock className="w-3.5 h-3.5 text-slate-400" />}
            </button>
            {!isAdmin && (
              <div className="absolute right-0 top-full mt-1.5 hidden group-hover:block z-20 w-48 p-2 bg-slate-900 text-white text-[11px] rounded-xl shadow-lg text-center">
                Chỉ Quản trị viên được xuất báo cáo
              </div>
            )}
          </div>

          {/* Export PDF Button */}
          <div className="relative group">
            <button
              onClick={handleExportPdf}
              disabled={!isAdmin || isExportingPdf}
              className={`min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-2 touch-manipulation cursor-pointer ${
                isAdmin
                  ? 'bg-rose-600 hover:bg-rose-700 active:scale-95 text-white'
                  : 'bg-slate-200 text-slate-400 cursor-not-allowed'
              }`}
            >
              <Download className="w-4 h-4" />
              <span>{isExportingPdf ? 'Đang tạo...' : 'Tải PDF'}</span>
              {!isAdmin && <Lock className="w-3.5 h-3.5 text-slate-400" />}
            </button>
            {!isAdmin && (
              <div className="absolute right-0 top-full mt-1.5 hidden group-hover:block z-20 w-48 p-2 bg-slate-900 text-white text-[11px] rounded-xl shadow-lg text-center">
                Chỉ Quản trị viên được xuất báo cáo
              </div>
            )}
          </div>

          {/* Save to Google Drive Button (Admin Only) */}
          {isAdmin && (
            <div className="relative group">
              <button
                type="button"
                onClick={handleSaveReportToDrive}
                disabled={isSavingReportToDrive}
                className="min-h-[44px] px-3.5 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-2 touch-manipulation cursor-pointer bg-blue-600 hover:bg-blue-700 active:scale-95 text-white disabled:opacity-50"
                title="Lưu file PDF báo cáo này vào Google Drive (KT-CSVC/Báo cáo/Năm/Tháng)"
              >
                <CloudUpload className="w-4 h-4" />
                <span>
                  {isSavingReportToDrive ? `${driveProgressPercent}%` : 'Xuất và lưu vào Drive'}
                </span>
              </button>
            </div>
          )}

          {/* Direct link to Google Drive folder if saved */}
          {isAdmin && lastSavedDriveUrl && (
            <a
              href={lastSavedDriveUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="min-h-[44px] px-3 py-2.5 rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-1.5 touch-manipulation cursor-pointer bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200"
              title="Mở thư mục Báo cáo trên Google Drive"
            >
              <span>Thư mục Drive</span>
              <ExternalLink className="w-3.5 h-3.5 text-emerald-600" />
            </a>
          )}
        </div>
      </div>

      {/* 5 Report Types Tabs */}
      <div className="flex border-b border-slate-200 text-xs font-bold overflow-x-auto gap-1 sm:gap-2">
        <button
          onClick={() => setActiveReport('workorders')}
          className={`pb-3 px-3 sm:px-4 border-b-2 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
            activeReport === 'workorders'
              ? 'border-blue-600 text-blue-700 font-black'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Wrench className="w-4 h-4" />
          <span>1. Báo cáo Công việc</span>
        </button>

        <button
          onClick={() => setActiveReport('costs')}
          className={`pb-3 px-3 sm:px-4 border-b-2 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
            activeReport === 'costs'
              ? 'border-blue-600 text-blue-700 font-black'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <DollarSign className="w-4 h-4" />
          <span>2. Báo cáo Chi phí</span>
        </button>

        <button
          onClick={() => setActiveReport('inventory')}
          className={`pb-3 px-3 sm:px-4 border-b-2 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
            activeReport === 'inventory'
              ? 'border-blue-600 text-blue-700 font-black'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>3. Báo cáo Kho vật tư</span>
        </button>

        <button
          onClick={() => setActiveReport('maintenance')}
          className={`pb-3 px-3 sm:px-4 border-b-2 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
            activeReport === 'maintenance'
              ? 'border-blue-600 text-blue-700 font-black'
              : 'border-transparent text-slate-500 hover:text-slate-800'
          }`}
        >
          <CalendarCheck className="w-4 h-4" />
          <span>4. Bảo dưỡng &amp; An toàn</span>
        </button>

        {canViewToolKitsReport && (
          <button
            onClick={() => setActiveReport('toolkits')}
            className={`pb-3 px-3 sm:px-4 border-b-2 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
              activeReport === 'toolkits'
                ? 'border-blue-600 text-blue-700 font-black'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Briefcase className="w-4 h-4" />
            <span>5. Đồ nghề &amp; Thiết bị</span>
          </button>
        )}

        {isAdmin && (
          <button
            onClick={() => setActiveReport('techPerformance')}
            className={`pb-3 px-3 sm:px-4 border-b-2 transition-all flex items-center gap-1.5 shrink-0 cursor-pointer ${
              activeReport === 'techPerformance'
                ? 'border-blue-600 text-blue-700 font-black'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>6. Hiệu suất kỹ thuật viên</span>
          </button>
        )}
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3 text-xs">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-slate-600 flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-blue-600" />
              <span>Khoảng thời gian:</span>
            </span>

            <select
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as any)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-semibold focus:ring-2 focus:ring-blue-500 cursor-pointer"
            >
              <option value="this_month">Tháng này</option>
              <option value="last_month">Tháng trước</option>
              <option value="this_quarter">Quý này</option>
              <option value="this_year">Năm nay</option>
              <option value="all">Toàn bộ thời gian</option>
            </select>

            <div className="flex items-center gap-1">
              <input
                type="date"
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setDatePreset('all');
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-mono"
              />
              <span className="text-slate-400">đến</span>
              <input
                type="date"
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setDatePreset('all');
                }}
                className="px-2.5 py-1.5 rounded-xl border border-slate-200 text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {locations.length > 0 && activeReport !== 'toolkits' && activeReport !== 'techPerformance' && (
              <select
                value={selectedLocationId}
                onChange={(e) => setSelectedLocationId(e.target.value)}
                className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-medium focus:ring-2 focus:ring-blue-500 cursor-pointer"
              >
                <option value="all">Tất cả vị trí / khu vực</option>
                {locations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            )}

            {activeReport === 'toolkits' && (
              <span className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl">
                Thẻ tổng, bảng Theo kỹ thuật viên &amp; Máy móc dùng chung hiển thị số liệu hiện tại; các bảng nhật ký, báo cáo, mượn trả &amp; kiểm kê lọc theo khoảng thời gian.
              </span>
            )}

            {activeReport === 'techPerformance' && (
              <span className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200 px-2.5 py-1.5 rounded-xl">
                Bấm vào tên kỹ thuật viên để xem danh sách công việc chi tiết trong kỳ.
              </span>
            )}

            {activeReport === 'workorders' && (
              <>
                <select
                  value={selectedOrigin}
                  onChange={(e) => setSelectedOrigin(e.target.value as any)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-medium focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="all">Tất cả nguồn yêu cầu</option>
                  <option value="Cửa hàng yêu cầu">Cửa hàng yêu cầu</option>
                  <option value="KTV tự tạo">KTV tự tạo</option>
                  <option value="Chưa phân loại">Chưa phân loại</option>
                </select>

                <select
                  value={selectedTechId}
                  onChange={(e) => setSelectedTechId(e.target.value)}
                  className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-medium focus:ring-2 focus:ring-blue-500 cursor-pointer"
                >
                  <option value="all">Tất cả người phụ trách</option>
                  <option value="multiple">Nhiều người</option>
                  <option value="team">Phòng kỹ thuật</option>
                  {technicians.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {t.displayName}
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        </div>

        {/* Company Header Notice in Preview */}
        {companyProfile?.companyName && (
          <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
            <span className="flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-blue-600" />
              <span>Tiêu đề doanh nghiệp trên PDF: <strong>{companyProfile.companyName}</strong></span>
            </span>
            <span>{companyProfile.phone ? `Hotline: ${companyProfile.phone}` : ''}</span>
          </div>
        )}
      </div>

      {/* Work Orders Monthly Aggregated Breakdown Cards (Origin, Store-handling, Store, Assignee) */}
      {activeReport === 'workorders' && (
        <div className="space-y-3">
          {/* Row 1: 1. Theo nguồn yêu cầu + Khối Xử lý ở cửa hàng */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Table 1: Summary by Request Origin */}
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-blue-600" />
                  <span>1. Theo nguồn yêu cầu</span>
                </span>
                <span className="text-[11px] font-mono text-slate-600 font-bold">
                  Tổng: {workOrderBreakdowns.totalOrders} việc
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[10px] text-slate-400 font-bold uppercase border-b border-slate-100">
                      <th className="pb-1.5">Nguồn</th>
                      <th className="pb-1.5 text-right">Số việc</th>
                      <th className="pb-1.5 text-right">Tỉ lệ</th>
                      <th className="pb-1.5 text-right">Chi phí</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {workOrderBreakdowns.originList.map((item, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        <td className="py-1.5 font-medium text-slate-700">{item.name}</td>
                        <td className="py-1.5 text-right font-bold text-slate-800">{item.count}</td>
                        <td className="py-1.5 text-right text-slate-500 text-[11px] font-mono">
                          {item.percent.toFixed(0)}%
                        </td>
                        <td className="py-1.5 text-right font-mono text-slate-700">
                          {item.cost > 0 ? formatVND(item.cost) : '0 ₫'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 font-bold text-slate-800 bg-slate-50/70">
                      <td className="py-1.5">Tổng cộng</td>
                      <td className="py-1.5 text-right">
                        {workOrderBreakdowns.originList.reduce((acc, i) => acc + i.count, 0)}
                      </td>
                      <td className="py-1.5 text-right text-[11px] font-mono">
                        {workOrderBreakdowns.totalOrders > 0 ? '100%' : '0%'}
                      </td>
                      <td className="py-1.5 text-right font-mono">
                        {workOrderBreakdowns.grandTotalCost > 0
                          ? formatVND(workOrderBreakdowns.grandTotalCost)
                          : '0 ₫'}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Store Handling & Pending CHT Block */}
            <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Store className="w-3.5 h-3.5 text-teal-600" />
                  <span>Xử lý ở cửa hàng</span>
                </span>
                <span className="text-[11px] bg-blue-50 text-blue-700 px-2.5 py-0.5 rounded-full font-bold">
                  Việc kỹ thuật xử lý: {workOrderBreakdowns.techOrdersCount} việc
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 space-y-1">
                  <div className="text-[11px] font-semibold text-teal-800 leading-tight">
                    Cửa hàng tự xử lý
                  </div>
                  <div className="text-xl font-black text-teal-900 font-mono">
                    {workOrderBreakdowns.storeSummary.storeSelfHandledCount}
                  </div>
                  <div className="text-[10px] text-teal-700">Cửa hàng đã xử lý</div>
                </div>

                <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200 space-y-1">
                  <div className="text-[11px] font-semibold text-rose-800 leading-tight">
                    Cửa hàng từ chối
                  </div>
                  <div className="text-xl font-black text-rose-900 font-mono">
                    {workOrderBreakdowns.storeSummary.storeRejectedCount}
                  </div>
                  <div className="text-[10px] text-rose-700">Từ chối ở cửa hàng</div>
                </div>

                <div className="p-3 rounded-xl bg-slate-100/80 border border-slate-200 space-y-1">
                  <div className="text-[11px] font-semibold text-slate-700 leading-tight">
                    Đã hủy
                  </div>
                  <div className="text-xl font-black text-slate-900 font-mono">
                    {workOrderBreakdowns.storeSummary.canceledCount}
                  </div>
                  <div className="text-[10px] text-slate-500">Yêu cầu đã hủy</div>
                </div>

                <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 space-y-1">
                  <div className="text-[11px] font-semibold text-amber-900 leading-tight flex items-center gap-1">
                    <Clock className="w-3 h-3 shrink-0" />
                    <span>Đang chờ cửa hàng trưởng xác nhận</span>
                  </div>
                  <div className="text-xl font-black text-amber-900 font-mono">
                    {workOrderBreakdowns.storeSummary.pendingChtCount}
                  </div>
                  <div className="text-[10px] text-amber-700">Chờ CHT xác nhận</div>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Các việc ở trạng thái trên
                {workOrderBreakdowns.storeSummary.storeInProgressSelfCount > 0
                  ? ` (và ${workOrderBreakdowns.storeSummary.storeInProgressSelfCount} việc cửa hàng đang tự xử lý)`
                  : ''}{' '}
                không tính vào <strong>việc kỹ thuật xử lý</strong> ({workOrderBreakdowns.techOrdersCount} việc).
              </p>
            </div>
          </div>

          {/* Row 2: 2. Theo cửa hàng yêu cầu + 3. Theo người phụ trách */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
            {/* Table 2: Summary by Store */}
            <div className="xl:col-span-7 bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                  <span>2. Theo cửa hàng yêu cầu</span>
                </span>
                <span className="text-[11px] font-mono text-slate-500 font-bold">
                  {workOrderBreakdowns.storeList.length} vị trí
                </span>
              </div>
              <div className="overflow-x-auto max-h-56 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[10px] text-slate-400 font-bold uppercase border-b border-slate-100">
                      <th className="pb-1.5 pr-2">Cửa hàng</th>
                      <th className="pb-1.5 px-2 text-right whitespace-nowrap">Số việc</th>
                      <th className="pb-1.5 px-2 text-right whitespace-nowrap">Tỉ lệ</th>
                      <th className="pb-1.5 px-2 text-right whitespace-nowrap">Trễ hạn</th>
                      <th className="pb-1.5 px-2 text-right whitespace-nowrap">Xử lý TB (ngày)</th>
                      <th className="pb-1.5 pl-2 text-right whitespace-nowrap">Chi phí</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {workOrderBreakdowns.storeList.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-3 text-center text-slate-400 text-[11px]">
                          Không có dữ liệu
                        </td>
                      </tr>
                    ) : (
                      workOrderBreakdowns.storeList.map((item, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="py-1.5 pr-2 font-medium text-slate-700 truncate max-w-[150px]" title={item.name}>
                            {item.name}
                          </td>
                          <td className="py-1.5 px-2 text-right font-bold text-slate-800">{item.count}</td>
                          <td className="py-1.5 px-2 text-right text-slate-500 text-[11px] font-mono">
                            {item.percent.toFixed(0)}%
                          </td>
                          <td className={`py-1.5 px-2 text-right font-mono font-bold ${item.overdueCount > 0 ? 'text-rose-600' : 'text-slate-400'}`}>
                            {item.overdueCount}
                          </td>
                          <td
                            className="py-1.5 px-2 text-right font-mono text-slate-700"
                            title={
                              item.durationMissingCount > 0
                                ? `${item.durationMissingCount} việc không đủ dữ liệu`
                                : undefined
                            }
                          >
                            {item.avgDays !== null ? item.avgDays : '-'}
                          </td>
                          <td className="py-1.5 pl-2 text-right font-mono text-slate-700 whitespace-nowrap">
                            {item.cost > 0 ? formatVND(item.cost) : '0 ₫'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {workOrderBreakdowns.missingCompletionCount > 0 && (
                <p className="text-[11px] text-amber-700 bg-amber-50/70 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  Ghi chú: {workOrderBreakdowns.missingCompletionCount} việc không đủ dữ liệu (thiếu ngày hoàn thành) đã được bỏ qua khi tính cột Xử lý TB (ngày).
                </p>
              )}
            </div>

            {/* Table 3: Summary by Assignee (Technical work orders only, single bucket, no double counting!) */}
            <div className="xl:col-span-5 bg-white p-4 rounded-2xl border border-slate-200 shadow-2xs space-y-3">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-indigo-600" />
                  <span>3. Theo người phụ trách</span>
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[11px] font-mono text-slate-500 font-bold">
                    {workOrderBreakdowns.techOrdersCount} việc KT
                  </span>
                  <span className="text-[10px] bg-indigo-50 text-indigo-700 px-2 py-0.5 rounded-full font-bold">
                    Không tính trùng
                  </span>
                </div>
              </div>
              <div className="overflow-x-auto max-h-56 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="text-[10px] text-slate-400 font-bold uppercase border-b border-slate-100">
                      <th className="pb-1.5">Người / Nhóm</th>
                      <th className="pb-1.5 text-right">Số việc</th>
                      <th className="pb-1.5 text-right">Tỉ lệ</th>
                      <th className="pb-1.5 text-right">Chi phí</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {workOrderBreakdowns.assigneeList.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-3 text-center text-slate-400 text-[11px]">
                          Không có dữ liệu
                        </td>
                      </tr>
                    ) : (
                      workOrderBreakdowns.assigneeList.map((item, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          <td className="py-1.5 font-medium text-slate-700">{item.name}</td>
                          <td className="py-1.5 text-right font-bold text-slate-800">{item.count}</td>
                          <td className="py-1.5 text-right text-slate-500 text-[11px] font-mono">
                            {item.percent.toFixed(0)}%
                          </td>
                          <td className="py-1.5 text-right font-mono text-slate-700">
                            {item.cost > 0 ? formatVND(item.cost) : '0 ₫'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Explanatory Note Banner */}
          <div className="px-3.5 py-2.5 bg-blue-50/70 border border-blue-100 rounded-xl flex items-start gap-2 text-xs text-blue-900">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              <strong>Lưu ý về cách tính báo cáo:</strong> Công việc giao cho nhiều kỹ thuật viên hoặc cả phòng kỹ thuật được thống kê thành dòng riêng (<em>&quot;Nhiều người&quot;</em> / <em>&quot;Phòng kỹ thuật&quot;</em>), không nhân đôi số lượng công việc hay chi phí cho từng cá nhân. Bảng <em>Theo người phụ trách</em> chỉ tính <strong>việc kỹ thuật xử lý</strong> (không gồm các việc xử lý ở cửa hàng, từ chối, đã hủy, hoặc đang chờ CHT xác nhận).
            </p>
          </div>
        </div>
      )}

      {/* LIVE PREVIEW CONTAINER */}
      <div className="border border-slate-200 rounded-3xl overflow-hidden bg-white shadow-xs">
        {/* Preview Title Banner */}
        <div className="px-5 py-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900">{currentReport.title}</h3>
            <p className="text-xs text-slate-500">
              Khoảng thời gian: <strong>{formatDate(startDate)}</strong> đến <strong>{formatDate(endDate)}</strong> • Tổng số:{' '}
              <strong>{activeReport === 'toolkits' ? currentReport.count : currentReport.rows.length}</strong> dòng
            </p>
          </div>

          <span className="text-xs font-mono font-bold text-blue-700 bg-blue-50 px-3 py-1 rounded-full border border-blue-100">
            {activeReport === 'toolkits' ? currentReport.count : currentReport.rows.length} bản ghi
          </span>
        </div>

        {/* Mobile Swipe Guidance Banner */}
        <div className="md:hidden flex items-center justify-between px-4 py-2 bg-blue-50/70 border-b border-blue-100 text-[11px] text-blue-700 font-medium">
          <span>Vuốt ngang bảng để xem tất cả cột</span>
          <span className="text-[10px] bg-blue-100 text-blue-800 px-2 py-0.5 rounded-full font-bold">Cuộn ⇄</span>
        </div>

        {/* PRINT ONLY: Standard A4 Header with Company Details */}
        <div className="hidden print:block p-6 mb-4 text-slate-900 border-b border-slate-300">
          <div className="flex justify-between items-start mb-4">
            <div>
              <div className="text-base font-bold uppercase tracking-wider">{companyProfile?.companyName || 'CÔNG TY QUẢN LÝ KỸ THUẬT & CSVC'}</div>
              <div className="text-xs text-slate-600">{companyProfile?.address || 'Địa chỉ: Tòa nhà Văn phòng & Khu phức hợp'}</div>
              {companyProfile?.phone && <div className="text-xs text-slate-600">Hotline: {companyProfile.phone}</div>}
              {companyProfile?.taxCode && <div className="text-xs text-slate-600">Mã số thuế: {companyProfile.taxCode}</div>}
            </div>
            <div className="text-right text-xs text-slate-500">
              <div>Ngày in: {formatDate(new Date())}</div>
              <div>Giờ in: {formatDateTime(new Date())}</div>
            </div>
          </div>
          <div className="text-center my-3">
            <h2 className="text-lg font-black uppercase tracking-tight">{currentReport.title}</h2>
            <p className="text-xs italic text-slate-600 mt-1">
              Thời gian: {formatDate(startDate)} đến {formatDate(endDate)}
            </p>
          </div>
        </div>

        {/* Table Content */}
        {activeReport === 'toolkits' ? (
          <div className="p-4 sm:p-5 space-y-6">
            {isLoadingToolKitsReport && (
              <div className="px-3 py-2 bg-blue-50 border border-blue-100 rounded-xl text-xs text-blue-700 font-medium">
                Đang tải dữ liệu Đồ nghề &amp; Thiết bị...
              </div>
            )}

            {/* 1. Thẻ tổng (hiện tại - không phụ thuộc bộ lọc thời gian) */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs sm:text-sm font-bold text-slate-900 uppercase tracking-wide">
                  1. Tổng quan hiện tại
                </h4>
                <span className="text-[11px] text-slate-500">
                  Không phụ thuộc bộ lọc thời gian
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                {toolKitsReportData.summaryCards.map((card, idx) => {
                  const isAlert =
                    Number(card.value) > 0 &&
                    (card.label.includes('Quá hạn') || card.label.includes('Hỏng'));
                  const isWarn =
                    !isAlert &&
                    Number(card.value) > 0 &&
                    card.label.includes('Chờ mua');
                  const cardClasses = isAlert
                    ? 'bg-rose-50/80 border-rose-200 text-rose-900'
                    : isWarn
                    ? 'bg-amber-50/80 border-amber-200 text-amber-900'
                    : 'bg-slate-50 border-slate-200 text-slate-900';
                  return (
                    <div
                      key={idx}
                      className={`p-3.5 rounded-2xl border space-y-1 ${cardClasses}`}
                    >
                      <div className="text-[11px] font-semibold opacity-85 leading-snug">
                        {card.label}
                      </div>
                      <div className="text-2xl font-black font-mono">{card.value}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bảng 2 -> 7 nối nhau theo thứ tự */}
            {toolKitsReportData.sections.map((section, sIdx) => (
              <div
                key={sIdx}
                className="border border-slate-200 rounded-2xl overflow-hidden bg-white"
              >
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900">
                      {section.title}
                    </h4>
                    {section.subtitle && (
                      <p className="text-[11px] text-slate-500 mt-0.5">{section.subtitle}</p>
                    )}
                  </div>
                  <span className="text-[11px] font-mono font-bold text-slate-600 bg-white px-2.5 py-0.5 rounded-full border border-slate-200">
                    {section.rows.length} dòng
                  </span>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200">
                      <tr>
                        {section.headers.map((h, hIdx) => (
                          <th key={hIdx} className="py-2.5 px-3.5 whitespace-nowrap">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {section.rows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={section.headers.length}
                            className="py-6 px-4 text-center text-xs italic text-slate-400"
                          >
                            Không có dữ liệu trong khoảng thời gian này
                          </td>
                        </tr>
                      ) : (
                        section.rows.map((row, rIdx) => (
                          <tr key={rIdx} className="hover:bg-blue-50/30 transition-colors">
                            {row.map((cell, cIdx) => (
                              <td
                                key={cIdx}
                                className="py-2.5 px-3.5 font-medium text-slate-800 whitespace-nowrap"
                              >
                                {String(cell)}
                              </td>
                            ))}
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        ) : activeReport === 'techPerformance' ? (
          <div className="space-y-4">
            {isLoadingTechPerformance && (
              <div className="mx-4 mt-4 px-3 py-2 bg-blue-50 border border-blue-100 rounded-xl text-xs text-blue-700 font-medium print:hidden">
                Đang tải dữ liệu hiệu suất kỹ thuật viên...
              </div>
            )}

            {techPerformanceData.techRowMeta.length === 0 ? (
              <div className="p-12 text-center text-xs text-slate-400 space-y-2">
                <Users className="w-8 h-8 mx-auto text-slate-300" />
                <p>Chưa có tài khoản kỹ thuật viên nào trong hệ thống.</p>
              </div>
            ) : (
              <div className="overflow-x-auto max-h-[600px] overflow-y-auto print:max-h-none print:overflow-visible">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 sticky top-0 z-10">
                    <tr>
                      {techPerformanceData.headers.map((h, idx) => (
                        <th key={idx} className="py-3 px-3.5 whitespace-nowrap">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {techPerformanceData.techRowMeta.map((meta) => (
                      <tr key={meta.uid} className="hover:bg-blue-50/30 transition-colors">
                        {meta.row.map((cell, cIdx) => {
                          if (cIdx === 0) {
                            return (
                              <td key={cIdx} className="py-2.5 px-3.5 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTechDetailUid(meta.uid)}
                                  className="font-bold text-blue-700 hover:text-blue-900 hover:underline text-left cursor-pointer print:text-slate-900 print:no-underline"
                                  title="Xem danh sách công việc trong kỳ"
                                >
                                  {String(cell)}
                                </button>
                              </td>
                            );
                          }
                          const isOverdueCell =
                            (cIdx === 4 && meta.overdueCount > 0) ||
                            (cIdx === 13 && meta.lateLoans > 0) ||
                            (cIdx === 11 && meta.checkOverdue);
                          const isKitWarnCell = cIdx === 10 && meta.kitAlert;
                          return (
                            <td
                              key={cIdx}
                              className={`py-2.5 px-3.5 font-medium whitespace-nowrap ${
                                isOverdueCell
                                  ? 'text-rose-600 font-bold'
                                  : isKitWarnCell
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-slate-800'
                              }`}
                            >
                              {String(cell)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t-2 border-slate-300 sticky bottom-0 z-10 font-bold text-xs text-slate-900">
                    <tr>
                      {techPerformanceData.summaryRow.map((cell, idx) => (
                        <td key={idx} className="py-3 px-3.5 whitespace-nowrap">
                          {cell === '' || cell === null || cell === undefined ? '' : String(cell)}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}

            <div className="px-4 pb-4 space-y-1 text-[11px] text-slate-600">
              <p className="flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                <span>
                  Việc giao nhiều người được tính cho từng người, nên tổng các dòng có thể lớn hơn tổng số việc
                </span>
              </p>
              <p className="flex items-start gap-1.5">
                <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                <span>Số liệu để theo dõi công việc, không phải đánh giá nhân sự đơn lẻ</span>
              </p>
            </div>
          </div>
        ) : currentReport.rows.length === 0 ? (
          <div className="p-12 text-center text-xs text-slate-400 space-y-2">
            <FileText className="w-8 h-8 mx-auto text-slate-300" />
            <p>Không có dữ liệu nào phù hợp với bộ lọc thời gian và tiêu chí đã chọn.</p>
          </div>
        ) : (
          <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 sticky top-0 z-10">
                <tr>
                  {currentReport.headers.map((h, idx) => (
                    <th key={idx} className="py-3 px-4 whitespace-nowrap">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {currentReport.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-blue-50/30 transition-colors">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="py-2.5 px-4 font-medium text-slate-800 whitespace-nowrap">
                        {String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {currentReport.summaryRow && (
                <tfoot className="bg-slate-50 border-t-2 border-slate-300 sticky bottom-0 z-10 font-bold text-xs text-slate-900">
                  <tr>
                    {currentReport.summaryRow.map((cell, idx) => (
                      <td key={idx} className="py-3 px-4 whitespace-nowrap">
                        {String(cell)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {/* PRINT ONLY: Signature Section */}
        <div className="hidden print:grid grid-cols-2 mt-8 p-6 text-center text-xs">
          <div>
            <div className="font-bold">Người lập báo cáo</div>
            <div className="text-[10px] text-slate-500 italic mt-0.5">(Ký và ghi rõ họ tên)</div>
            <div className="h-16" />
          </div>
          <div>
            <div className="font-bold">Quản trị viên / Ban giám đốc</div>
            <div className="text-[10px] text-slate-500 italic mt-0.5">(Ký, đóng dấu)</div>
            <div className="h-16" />
          </div>
        </div>
      </div>

      {/* Google Drive Uploading Progress Modal */}
      {isSavingReportToDrive && (
        <div className="fixed inset-0 z-70 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
          <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-slate-100 space-y-4 animate-in zoom-in-95">
            <div className="flex items-center gap-3">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
                <CloudUpload className="w-6 h-6 animate-bounce" />
              </div>
              <div className="min-w-0">
                <h4 className="text-sm font-black text-slate-900">Lưu vào Google Drive</h4>
                <p className="text-xs text-slate-500 truncate">{currentReport.title}</p>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold text-slate-700">
                <span className="truncate pr-2">{driveProgressMessage || 'Đang xử lý...'}</span>
                <span className="shrink-0">{driveProgressPercent}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 rounded-full transition-all duration-300"
                  style={{ width: `${driveProgressPercent}%` }}
                />
              </div>
            </div>

            {driveFolderNotice && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{driveFolderNotice}</span>
              </div>
            )}

            <p className="text-[11px] text-slate-400 text-center italic">
              Vui lòng giữ kết nối mạng trong quá trình sao lưu tài liệu lên Drive...
            </p>
          </div>
        </div>
      )}
      {/* Drill-down Modal: Công việc của kỹ thuật viên trong kỳ */}
      {isAdmin &&
        activeReport === 'techPerformance' &&
        selectedTechDetailUid &&
        (() => {
          const detail = techPerformanceData.detailByTechMap.get(selectedTechDetailUid);
          if (!detail) return null;
          return (
            <div
              className="fixed inset-0 z-70 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in print:hidden"
              onClick={() => setSelectedTechDetailUid(null)}
            >
              <div
                className="w-full max-w-4xl bg-white rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm sm:text-base font-black text-slate-900">
                      Công việc trong kỳ — {detail.techName}
                    </h4>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Khoảng thời gian: <strong>{formatDate(startDate)}</strong> đến{' '}
                      <strong>{formatDate(endDate)}</strong> • {detail.orders.length} công việc
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedTechDetailUid(null)}
                    className="p-2 rounded-xl hover:bg-slate-200/70 text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
                    aria-label="Đóng"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="overflow-auto flex-1">
                  {detail.orders.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-400">
                      Kỹ thuật viên này chưa có công việc được giao trong khoảng thời gian đã chọn.
                    </div>
                  ) : (
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100/80 text-slate-600 font-bold uppercase tracking-wider text-[11px] border-b border-slate-200 sticky top-0">
                        <tr>
                          <th className="py-2.5 px-4 whitespace-nowrap">Mã</th>
                          <th className="py-2.5 px-4">Tiêu đề</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Trạng thái</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Hạn</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Ngày hoàn thành</th>
                          <th className="py-2.5 px-4 whitespace-nowrap">Đủ ảnh trước/sau</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detail.orders.map((ord) => (
                          <tr key={ord.id} className="hover:bg-blue-50/30">
                            <td className="py-2.5 px-4 font-mono font-bold text-slate-700 whitespace-nowrap">
                              {ord.code}
                            </td>
                            <td className="py-2.5 px-4 font-medium text-slate-900 min-w-[200px]">
                              {ord.title}
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap font-semibold text-slate-700">
                              {ord.statusLabel}
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap font-mono text-slate-600">
                              {ord.dueText}
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap font-mono text-slate-600">
                              {ord.completedText}
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold ${
                                  ord.hasFullPhotos
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                                }`}
                              >
                                {ord.hasFullPhotos ? 'Có' : 'Không'}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setSelectedTechDetailUid(null)}
                    className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold cursor-pointer"
                  >
                    Đóng
                  </button>
                </div>
              </div>
            </div>
          );
        })()}
    </div>
  );
};
