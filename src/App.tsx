import React, { useState, useEffect, useRef, useMemo } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { LoginView } from './components/auth/LoginView';
import { Navbar } from './components/common/Navbar';
import { BottomNav, NavTab } from './components/common/BottomNav';
import { Sidebar } from './components/common/Sidebar';
import { ToastContainer, ToastMessage, ToastType } from './components/common/Toast';
import { DashboardView } from './components/dashboard/DashboardView';
import { WorkOrderList } from './components/workorders/WorkOrderList';
import { EquipmentView } from './components/equipment/EquipmentView';
import { ToolKitsView } from './components/toolkits/ToolKitsView';
import { CsvcProjectsView } from './components/csvc/CsvcProjectsView';
import { LocationView } from './components/locations/LocationView';
import { InventoryView } from './components/inventory/InventoryView';
import { MaintenanceView } from './components/maintenance/MaintenanceView';
import { CostsView } from './components/costs/CostsView';
import { ReportsView } from './components/reports/ReportsView';
import { UserManagementView } from './components/users/UserManagementView';
import { SettingsView } from './components/settings/SettingsView';
import { CreateWorkOrderModal } from './components/workorders/CreateWorkOrderModal';
import { WorkOrderDetailModal } from './components/workorders/WorkOrderDetailModal';
import { TechnicianMobileHome } from './components/dashboard/TechnicianMobileHome';
import { AdminMobileHome } from './components/dashboard/AdminMobileHome';
import { TechnicianMaintenanceView } from './components/maintenance/TechnicianMaintenanceView';
import { RequesterMaintenanceView } from './components/maintenance/RequesterMaintenanceView';
import { TechnicianSelfCreateModal } from './components/workorders/TechnicianSelfCreateModal';
import { AdminQuickAssignModal } from './components/workorders/AdminQuickAssignModal';
import { ZaloShareModal } from './components/workorders/ZaloShareModal';
import { ProfileView } from './components/profile/ProfileView';
import { QuickCameraCaptureModal } from './components/common/QuickCameraCaptureModal';
import { AppUpdateBanner } from './components/common/AppUpdateBanner';
import { PendingApprovalView } from './components/auth/PendingApprovalView';
import { NotificationPromptBanner } from './components/notifications/NotificationPromptBanner';
import { NotificationSettingsModal } from './components/notifications/NotificationSettingsModal';
import { StoreStaffPortalView, StoreStaffSection } from './components/workorders/StoreStaffPortalView';
import {
  WorkOrder,
  LocationItem,
  EquipmentItem,
  UserProfile,
  WorkOrderSource,
  InventoryItem,
  InventoryTransaction,
  MaintenancePlan,
  MaintenancePlanType,
  PpmTemplate,
  MaintenanceLog,
  CostEntry,
  WorkOrderMaterial,
  ElectricalAsset,
  MeterReading,
  ElectricalCheck,
  AllowedUser,
  AccessRequest,
  AdminKtSummaryConfig,
  isWorkOrderCompleted,
  isWorkOrderUnassigned,
  getEffectiveTechnicians,
  isStoreNonTechStatus,
  isStoreTerminalStatus,
  getPlanType,
} from './types';
import {
  checkAndGenerateMaintenanceWorkOrders,
  addDaysYmd,
  getTodayHoChiMinh,
  toHoChiMinhYmdFromRaw,
} from './utils/maintenanceUtils';
import { sendScheduledJobStartedPush, sendPpmUpcomingPush } from './services/pushNotificationService';
import {
  countStandardWorkOrders,
  getRequesterWorkOrderSummary,
} from './utils/checklistUtils';
import {
  subscribeAdminKtSummaryConfig,
  syncKtSummaryIfNeeded,
} from './services/ktSummaryService';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  subscribeDatabaseError,
  clearDatabaseError,
  verifyServerConnection,
  isDatabaseLocked,
} from './services/firebase';
import { Wrench, ShieldAlert, LogOut, Loader2, ArrowRightLeft, AlertOctagon, RefreshCw, Copy, Check } from 'lucide-react';

function MainApp() {
  const {
    currentUser,
    userProfile,
    loading: authLoading,
    isAdmin,
    isTechnician,
    isRequester,
    isStoreStaff,
    isViewer,
    isPendingApproval,
    userLocationIds,
    staffLocationId,
    recheckApproval,
    logout,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [staffActiveSection, setStaffActiveSection] = useState<StoreStaffSection>('create');
  const [inspectedStaffOrder, setInspectedStaffOrder] = useState<WorkOrder | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Database Connection Error & Write-Lock State (Requirement 2 & 3)
  const [dbErrorMessage, setDbErrorMessage] = useState<string | null>(null);
  const [isDbLocked, setIsDbLocked] = useState<boolean>(false);
  const [isRetryingConnection, setIsRetryingConnection] = useState<boolean>(false);

  useEffect(() => {
    const unsub = subscribeDatabaseError((err) => {
      setDbErrorMessage(err);
      setIsDbLocked(isDatabaseLocked());
    });
    return () => unsub();
  }, []);

  // Kiểm tra đọc tài liệu cấu hình từ máy chủ khi khởi động (Requirement 3)
  useEffect(() => {
    if (!currentUser) return;
    verifyServerConnection().then((res) => {
      if (!res.success) {
        setIsDbLocked(true);
      }
    });
  }, [currentUser]);

  const handleRetryConnection = async () => {
    setIsRetryingConnection(true);
    try {
      const res = await verifyServerConnection();
      if (res.success) {
        clearDatabaseError();
        setIsDbLocked(false);
        addToast('success', 'Kết nối lại cơ sở dữ liệu thành công!');
      } else {
        addToast('error', `Kết nối thất bại: ${res.error || 'Vẫn chưa kết nối được với Firestore'}`);
      }
    } finally {
      setIsRetryingConnection(false);
    }
  };

  // Safe write-action guard to prevent writing to offline cache when DB is disconnected
  const checkDbCanWrite = (actionName = 'thao tác'): boolean => {
    if (isDbLocked || dbErrorMessage) {
      addToast('error', `Thao tác bị khóa: Không thể thực hiện ${actionName} khi mất kết nối cơ sở dữ liệu.`);
      return false;
    }
    return true;
  };

  // Admin mobile & preview as technician mode (Requirement 2 & 3)
  const [adminViewAsTech, setAdminViewAsTech] = useState<boolean>(false);
  const [isAdminQuickAssignOpen, setIsAdminQuickAssignOpen] = useState(false);
  const [adminQuickAssignTarget, setAdminQuickAssignTarget] = useState<WorkOrder | null>(null);
  const [adminZaloTarget, setAdminZaloTarget] = useState<WorkOrder | null>(null);
  const [adminZaloTech, setAdminZaloTech] = useState<UserProfile | null>(null);
  const [isNotificationSettingsOpen, setIsNotificationSettingsOpen] = useState<boolean>(false);

  // Collections state synced realtime
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [locations, setLocations] = useState<LocationItem[]>([]);
  const [equipmentList, setEquipmentList] = useState<EquipmentItem[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [allowedUsers, setAllowedUsers] = useState<AllowedUser[]>([]);
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([]);
  const [disabledEmailCopied, setDisabledEmailCopied] = useState(false);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);
  const [inventoryTransactions, setInventoryTransactions] = useState<InventoryTransaction[]>([]);
  const [maintenancePlans, setMaintenancePlans] = useState<MaintenancePlan[]>([]);
  const [ppmTemplates, setPpmTemplates] = useState<Partial<Record<MaintenancePlanType, PpmTemplate>>>({});
  const [maintenanceLogs, setMaintenanceLogs] = useState<MaintenanceLog[]>([]);
  const [hasCheckedAutoMaintenance, setHasCheckedAutoMaintenance] = useState(false);
  const [costEntries, setCostEntries] = useState<CostEntry[]>([]);
  const [allMaterials, setAllMaterials] = useState<WorkOrderMaterial[]>([]);
  const [electricalAssets, setElectricalAssets] = useState<ElectricalAsset[]>([]);
  const [meterReadings, setMeterReadings] = useState<MeterReading[]>([]);
  const [electricalChecks, setElectricalChecks] = useState<ElectricalCheck[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [adminKtSummaryConfig, setAdminKtSummaryConfig] = useState<AdminKtSummaryConfig | null>(null);
  const [hasLoadedKtSummaryConfig, setHasLoadedKtSummaryConfig] = useState(false);

  // Cross-component modals
  const [quickCreateSource, setQuickCreateSource] = useState<WorkOrderSource | null>(null);
  const [quickCreateMode, setQuickCreateMode] = useState<'quick' | 'standard'>('quick');
  const [quickCreateElectricalAssetId, setQuickCreateElectricalAssetId] = useState<string | undefined>(undefined);
  const [inspectedWorkOrder, setInspectedWorkOrder] = useState<WorkOrder | null>(null);
  const [inspectedWorkOrderReadOnly, setInspectedWorkOrderReadOnly] = useState<boolean>(false);
  const [isTechSelfCreateOpen, setIsTechSelfCreateOpen] = useState<boolean>(false);
  const [workOrderInitialStatus, setWorkOrderInitialStatus] = useState<string>('all');

  // Khi rời trang "Quản lý công việc", đặt lại bộ lọc khởi tạo về mặc định ('all')
  useEffect(() => {
    if (activeTab !== 'workorders') {
      setWorkOrderInitialStatus('all');
    }
  }, [activeTab]);

  // Mobile detection for technician view
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [maintenanceInitialSubTab, setMaintenanceInitialSubTab] = useState<'periodic' | 'completed'>('periodic');


  useEffect(() => {
    const handleResize = () => {
      setIsMobile(window.innerWidth < 768);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Quick Camera state
  const [isQuickCameraOpen, setIsQuickCameraOpen] = useState(false);
  const [quickCameraKind, setQuickCameraKind] = useState<'before' | 'after'>('before');
  const [quickCameraWorkOrderId, setQuickCameraWorkOrderId] = useState<string | undefined>(undefined);


  const addToast = (type: ToastType, message: string) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  // Deep linking support (?cv=<code_or_id> or ?orderId=<id>)
  const DEEP_LINK_ID_REGEX = /^[A-Za-z0-9_-]{1,40}$/;

  const [deepLinkParam, setDeepLinkParam] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const urlParams = new URLSearchParams(window.location.search);
    const hasCv = urlParams.has('cv');
    const hasOrderId = urlParams.has('orderId');
    const rawTarget = (urlParams.get('cv') || urlParams.get('orderId') || '').trim();

    if (hasCv || hasOrderId) {
      if (DEEP_LINK_ID_REGEX.test(rawTarget)) {
        sessionStorage.setItem('pendingWorkOrderParam', rawTarget);
        sessionStorage.removeItem('pendingWorkOrderInvalid');
        return rawTarget;
      } else {
        sessionStorage.removeItem('pendingWorkOrderParam');
        sessionStorage.removeItem('pendingOrderId');
        sessionStorage.setItem('pendingWorkOrderInvalid', '1');
        return null;
      }
    }

    const stored = (sessionStorage.getItem('pendingWorkOrderParam') || sessionStorage.getItem('pendingOrderId') || '').trim();
    if (stored && DEEP_LINK_ID_REGEX.test(stored)) {
      return stored;
    }
    return null;
  });

  const [deepLinkInvalid, setDeepLinkInvalid] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return sessionStorage.getItem('pendingWorkOrderInvalid') === '1';
  });

  const deepLinkCheckingRef = useRef<string | null>(null);

  const [pendingToolKitsRoute, setPendingToolKitsRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const url = new URL(window.location.href);
    return (
      /^\/toolkits(\/|$)/i.test(url.pathname) ||
      /^#\/?toolkits(\/|$|\?)/i.test(url.hash) ||
      url.searchParams.get('tab')?.toLowerCase() === 'toolkits'
    );
  });

  const [pendingCsvcProjectsRoute, setPendingCsvcProjectsRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const url = new URL(window.location.href);
    return (
      /^\/csvcprojects(\/|$)/i.test(url.pathname) ||
      /^#\/?csvcprojects(\/|$|\?)/i.test(url.hash) ||
      url.searchParams.get('tab')?.toLowerCase() === 'csvcprojects'
    );
  });

  const [pendingStoreMaintenanceRoute, setPendingStoreMaintenanceRoute] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const url = new URL(window.location.href);
    return (
      /^\/storemaintenance(\/|$)/i.test(url.pathname) ||
      /^#\/?storemaintenance(\/|$|\?)/i.test(url.hash) ||
      url.searchParams.get('tab')?.toLowerCase() === 'storemaintenance'
    );
  });

  const [toolKitsInitialSubTab, setToolKitsInitialSubTab] = useState<'personal' | 'shared' | 'checks'>(() => {
    if (typeof window === 'undefined') return 'personal';
    const url = new URL(window.location.href);
    const sub = url.searchParams.get('sub')?.toLowerCase();
    if (sub === 'shared') return 'shared';
    if (sub === 'checks') return 'checks';
    return 'personal';
  });
  const [hasToolKitCheckAlert, setHasToolKitCheckAlert] = useState(false);

  // Strip ?cv and ?orderId from URL immediately on mount (even before login)
  // và chuyển hướng đường dẫn cũ của trang Hệ thống điện (/electrical, #electrical, ?tab=electrical) về Tổng quan
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    const url = new URL(window.location.href);
    let changed = false;

    if (url.searchParams.has('cv') || url.searchParams.has('orderId')) {
      url.searchParams.delete('cv');
      url.searchParams.delete('orderId');
      changed = true;
    }

    const isLegacyElectricalPath = /^\/electrical(\/|$)/i.test(url.pathname);
    const isLegacyElectricalHash = /^#\/?electrical(\/|$|\?)/i.test(url.hash);
    const isLegacyElectricalTab = url.searchParams.get('tab')?.toLowerCase() === 'electrical';
    if (isLegacyElectricalPath || isLegacyElectricalHash || isLegacyElectricalTab) {
      if (isLegacyElectricalPath) url.pathname = '/';
      if (isLegacyElectricalHash) url.hash = '';
      if (isLegacyElectricalTab) url.searchParams.delete('tab');
      setActiveTab('dashboard');
      changed = true;
    }

    const isToolKitsPath = /^\/toolkits(\/|$)/i.test(url.pathname);
    const isToolKitsHash = /^#\/?toolkits(\/|$|\?)/i.test(url.hash);
    const isToolKitsTab = url.searchParams.get('tab')?.toLowerCase() === 'toolkits';
    const subParam = url.searchParams.get('sub')?.toLowerCase();
    if (isToolKitsPath || isToolKitsHash || isToolKitsTab) {
      if (isToolKitsPath) url.pathname = '/';
      if (isToolKitsHash) url.hash = '';
      if (isToolKitsTab) url.searchParams.delete('tab');
      if (url.searchParams.has('sub')) {
        if (subParam === 'shared') {
          setToolKitsInitialSubTab('shared');
        } else if (subParam === 'checks') {
          setToolKitsInitialSubTab('checks');
        }
        url.searchParams.delete('sub');
      }
      setPendingToolKitsRoute(true);
      changed = true;
    }

    const isCsvcPath = /^\/csvcprojects(\/|$)/i.test(url.pathname);
    const isCsvcHash = /^#\/?csvcprojects(\/|$|\?)/i.test(url.hash);
    const isCsvcTab = url.searchParams.get('tab')?.toLowerCase() === 'csvcprojects';
    if (isCsvcPath || isCsvcHash || isCsvcTab) {
      if (isCsvcPath) url.pathname = '/';
      if (isCsvcHash) url.hash = '';
      if (isCsvcTab) url.searchParams.delete('tab');
      setPendingCsvcProjectsRoute(true);
      changed = true;
    }

    const isStoreMaintPath = /^\/storemaintenance(\/|$)/i.test(url.pathname);
    const isStoreMaintHash = /^#\/?storemaintenance(\/|$|\?)/i.test(url.hash);
    const isStoreMaintTab = url.searchParams.get('tab')?.toLowerCase() === 'storemaintenance';
    if (isStoreMaintPath || isStoreMaintHash || isStoreMaintTab) {
      if (isStoreMaintPath) url.pathname = '/';
      if (isStoreMaintHash) url.hash = '';
      if (isStoreMaintTab) url.searchParams.delete('tab');
      setPendingStoreMaintenanceRoute(true);
      changed = true;
    }

    if (changed) {
      const cleanUrl = url.pathname + (url.search ? url.search : '') + url.hash;
      window.history.replaceState({}, '', cleanUrl);
    }
  }, []);

  // Xử lý truy cập trực tiếp bằng đường dẫn tới Đồ nghề & Thiết bị (chỉ cho phép admin & technician)
  useEffect(() => {
    if (authLoading || !currentUser || !userProfile) return;
    if (!pendingToolKitsRoute) return;

    if (isAdmin || isTechnician) {
      setActiveTab('toolkits');
    } else {
      setActiveTab('dashboard');
    }
    setPendingToolKitsRoute(false);
  }, [authLoading, currentUser, userProfile, pendingToolKitsRoute, isAdmin, isTechnician]);

  // Xử lý truy cập trực tiếp bằng đường dẫn tới Dự án CSVC (admin, technician, requester)
  useEffect(() => {
    if (authLoading || !currentUser || !userProfile) return;
    if (!pendingCsvcProjectsRoute) return;

    if ((isAdmin || isTechnician || isRequester) && !isViewer && !isStoreStaff) {
      setActiveTab('csvcProjects');
    } else {
      setActiveTab('dashboard');
    }
    setPendingCsvcProjectsRoute(false);
  }, [authLoading, currentUser, userProfile, pendingCsvcProjectsRoute, isAdmin, isTechnician, isRequester, isViewer, isStoreStaff]);

  // Xử lý truy cập trực tiếp bằng đường dẫn tới Bảo dưỡng & An toàn (CHỈ Cửa hàng trưởng / requester)
  useEffect(() => {
    if (authLoading || !currentUser || !userProfile) return;
    if (!pendingStoreMaintenanceRoute) return;

    if (isRequester && !isAdmin && !isTechnician && !isViewer && !isStoreStaff) {
      setActiveTab('storeMaintenance');
    } else {
      setActiveTab('dashboard');
    }
    setPendingStoreMaintenanceRoute(false);
  }, [authLoading, currentUser, userProfile, pendingStoreMaintenanceRoute, isAdmin, isTechnician, isRequester, isViewer, isStoreStaff]);

  // Chặn nếu người dùng tự sửa hash trên thanh địa chỉ
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleHashOrPop = () => {
      const url = new URL(window.location.href);
      const hitsToolkits =
        /^\/toolkits(\/|$)/i.test(url.pathname) ||
        /^#\/?toolkits(\/|$|\?)/i.test(url.hash) ||
        url.searchParams.get('tab')?.toLowerCase() === 'toolkits';
      const hitsStoreMaint =
        /^\/storemaintenance(\/|$)/i.test(url.pathname) ||
        /^#\/?storemaintenance(\/|$|\?)/i.test(url.hash) ||
        url.searchParams.get('tab')?.toLowerCase() === 'storemaintenance';

      if (hitsStoreMaint) {
        if (window.history?.replaceState) {
          url.pathname = '/';
          url.hash = '';
          url.searchParams.delete('tab');
          window.history.replaceState({}, '', url.pathname + (url.search || ''));
        }
        if (isRequester && !isAdmin && !isTechnician && !isViewer && !isStoreStaff) {
          setActiveTab('storeMaintenance');
        } else {
          setActiveTab('dashboard');
        }
        return;
      }

      if (!hitsToolkits) return;
      const subParam = url.searchParams.get('sub')?.toLowerCase();
      if (window.history?.replaceState) {
        url.pathname = '/';
        url.hash = '';
        url.searchParams.delete('tab');
        url.searchParams.delete('sub');
        window.history.replaceState({}, '', url.pathname + (url.search || ''));
      }
      if (isAdmin || isTechnician) {
        if (subParam === 'shared') {
          setToolKitsInitialSubTab('shared');
        } else if (subParam === 'checks') {
          setToolKitsInitialSubTab('checks');
        }
        setActiveTab('toolkits');
      } else {
        setActiveTab('dashboard');
      }
    };
    window.addEventListener('hashchange', handleHashOrPop);
    window.addEventListener('popstate', handleHashOrPop);
    return () => {
      window.removeEventListener('hashchange', handleHashOrPop);
      window.removeEventListener('popstate', handleHashOrPop);
    };
  }, [isAdmin, isTechnician, isRequester, isViewer, isStoreStaff]);

  // Block direct path / hash navigation for storeStaff
  useEffect(() => {
    if (!isStoreStaff || typeof window === 'undefined' || !window.history?.replaceState) return;
    if (window.location.pathname !== '/' || window.location.hash) {
      window.history.replaceState({}, '', '/' + (window.location.search || ''));
    }
  }, [isStoreStaff]);

  useEffect(() => {
    if (authLoading || !currentUser || !userProfile || isPendingApproval || userProfile.disabled) {
      return;
    }

    if (deepLinkInvalid) {
      addToast('error', 'Bạn không có quyền xem việc này');
      sessionStorage.removeItem('pendingWorkOrderInvalid');
      sessionStorage.removeItem('pendingWorkOrderParam');
      sessionStorage.removeItem('pendingOrderId');
      setDeepLinkInvalid(false);
      return;
    }

    if (!deepLinkParam || isLoadingData) return;

    const trimmedTarget = deepLinkParam.trim();
    const clearDeepLink = () => {
      sessionStorage.removeItem('pendingWorkOrderParam');
      sessionStorage.removeItem('pendingOrderId');
      sessionStorage.removeItem('pendingWorkOrderInvalid');
      deepLinkCheckingRef.current = null;
      setDeepLinkParam(null);
    };

    const checkCanViewOrder = (wo: WorkOrder): boolean => {
      if (isStoreStaff) {
        return wo.requesterId === currentUser.uid;
      }
      if (isTechnician && !isAdmin && isStoreNonTechStatus(wo.status)) {
        return false;
      }
      return (
        isAdmin ||
        isTechnician ||
        isViewer ||
        wo.requesterId === currentUser.uid ||
        Boolean(
          userLocationIds &&
            ((wo.locationId && userLocationIds.includes(wo.locationId)) ||
              (wo.requestingStoreId && userLocationIds.includes(wo.requestingStoreId)))
        )
      );
    };

    const unauthorizedMsg = 'Bạn không có quyền xem việc này';

    const lowerTarget = trimmedTarget.toLowerCase();
    const targetOrder = workOrders.find(
      (w) =>
        w.id === trimmedTarget ||
        w.id.toLowerCase() === lowerTarget ||
        (w.code || '').toLowerCase() === lowerTarget
    );

    if (targetOrder) {
      if (checkCanViewOrder(targetOrder)) {
        if (isStoreStaff) {
          setInspectedStaffOrder(targetOrder);
          setStaffActiveSection('list');
        } else {
          setInspectedWorkOrder(targetOrder);
          setActiveTab('workorders');
        }
        addToast('info', `Đang mở công việc: ${targetOrder.code}`);
      } else {
        addToast('error', unauthorizedMsg);
      }
      clearDeepLink();
      return;
    }

    // Fallback: thử đọc trực tiếp 1 lần theo ID tài liệu (bắt lỗi im lặng nếu Rules từ chối)
    if (deepLinkCheckingRef.current === trimmedTarget) return;
    deepLinkCheckingRef.current = trimmedTarget;

    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(db, 'workOrders', trimmedTarget));
        if (cancelled) return;
        if (snap.exists()) {
          const fetchedOrder = { id: snap.id, ...snap.data() } as WorkOrder;
          if (checkCanViewOrder(fetchedOrder)) {
            if (isStoreStaff) {
              setInspectedStaffOrder(fetchedOrder);
              setStaffActiveSection('list');
            } else {
              setInspectedWorkOrder(fetchedOrder);
              setActiveTab('workorders');
            }
            addToast('info', `Đang mở công việc: ${fetchedOrder.code}`);
          } else {
            addToast('error', unauthorizedMsg);
          }
        } else {
          addToast('error', unauthorizedMsg);
        }
      } catch {
        if (!cancelled) {
          addToast('error', unauthorizedMsg);
        }
      } finally {
        if (!cancelled) {
          clearDeepLink();
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    authLoading,
    deepLinkInvalid,
    deepLinkParam,
    workOrders,
    isLoadingData,
    currentUser,
    userProfile,
    isPendingApproval,
    isAdmin,
    isTechnician,
    isStoreStaff,
    isViewer,
    userLocationIds,
  ]);

  // Realtime Listeners for Firestore collections
  useEffect(() => {
    if (!currentUser || !userProfile) return;

    setIsLoadingData(true);

    // 1. Work Orders (Scoped strictly by role to comply with Firestore rules)
    let unsubOrders: () => void;

    if (isAdmin || isViewer) {
      unsubOrders = onSnapshot(
        collection(db, 'workOrders'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as WorkOrder));
          items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          setWorkOrders(items);
          setIsLoadingData(false);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'workOrders');
          }
          setIsLoadingData(false);
        }
      );
    } else if (isTechnician) {
      // Kỹ thuật viên: Chạy các truy vấn con khớp với Security Rules rồi gộp
      // (1: assigneeIds array-contains, 2: assigneeId cũ, 3: assigneeType == 'team', 4: do mình tạo)
      const queryResultsMap: Record<string, Map<string, WorkOrder>> = {
        arrayContains: new Map(),
        legacyAssignee: new Map(),
        teamAssignee: new Map(),
        createdTasks: new Map(),
      };

      const recomputeMergedOrders = () => {
        const merged = new Map<string, WorkOrder>();
        Object.values(queryResultsMap).forEach((subMap) => {
          subMap.forEach((val, key) => {
            if (!isStoreNonTechStatus(val.status)) {
              merged.set(key, val);
            }
          });
        });
        const items = Array.from(merged.values());
        items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setWorkOrders(items);
        setIsLoadingData(false);
      };

      const qArray = query(
        collection(db, 'workOrders'),
        where('assigneeIds', 'array-contains', currentUser.uid)
      );
      const qLegacy = query(
        collection(db, 'workOrders'),
        where('assigneeId', '==', currentUser.uid)
      );
      const qTeam = query(
        collection(db, 'workOrders'),
        where('assigneeType', '==', 'team')
      );
      const qCreated = query(
        collection(db, 'workOrders'),
        where('createdBy', '==', currentUser.uid)
      );

      const unsub1 = onSnapshot(qArray, (snap) => {
        queryResultsMap.arrayContains.clear();
        snap.docs.forEach((d) => queryResultsMap.arrayContains.set(d.id, { id: d.id, ...d.data() } as WorkOrder));
        recomputeMergedOrders();
      }, (err) => console.warn('Array query non-fatal note:', err));

      const unsub2 = onSnapshot(qLegacy, (snap) => {
        queryResultsMap.legacyAssignee.clear();
        snap.docs.forEach((d) => queryResultsMap.legacyAssignee.set(d.id, { id: d.id, ...d.data() } as WorkOrder));
        recomputeMergedOrders();
      }, (err) => console.warn('Legacy query non-fatal note:', err));

      const unsub3 = onSnapshot(qTeam, (snap) => {
        queryResultsMap.teamAssignee.clear();
        snap.docs.forEach((d) => queryResultsMap.teamAssignee.set(d.id, { id: d.id, ...d.data() } as WorkOrder));
        recomputeMergedOrders();
      }, (err) => console.warn('Team query non-fatal note:', err));

      const unsub4 = onSnapshot(qCreated, (snap) => {
        queryResultsMap.createdTasks.clear();
        snap.docs.forEach((d) => queryResultsMap.createdTasks.set(d.id, { id: d.id, ...d.data() } as WorkOrder));
        recomputeMergedOrders();
      }, (err) => console.warn('Created query non-fatal note:', err));

      unsubOrders = () => {
        unsub1();
        unsub2();
        unsub3();
        unsub4();
      };
    } else if (isStoreStaff) {
      // Nhân viên cửa hàng: CHỈ chạy đúng truy vấn where('requesterId', '==', uid)
      const qOwnRequests = query(
        collection(db, 'workOrders'),
        where('requesterId', '==', currentUser.uid)
      );
      unsubOrders = onSnapshot(
        qOwnRequests,
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as WorkOrder));
          items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          setWorkOrders(items);
          setIsLoadingData(false);
        },
        (err) => {
          console.warn('StoreStaff own requests query note:', err);
          setIsLoadingData(false);
        }
      );
    } else {
      // Người yêu cầu: Chạy truy vấn theo locationId (in userLocationIds) và theo requesterId (do chính mình gửi) rồi gộp kết quả
      const queryResultsMap: Record<string, Map<string, WorkOrder>> = {
        requesterTasks: new Map(),
      };

      const recomputeMergedOrders = () => {
        const merged = new Map<string, WorkOrder>();
        Object.values(queryResultsMap).forEach((subMap) => {
          subMap.forEach((val, key) => merged.set(key, val));
        });
        const items = Array.from(merged.values());
        items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        setWorkOrders(items);
        setIsLoadingData(false);
      };

      const unsubs: (() => void)[] = [];

      // 1. Truy vấn các yêu cầu do chính mình gửi
      const qRequester = query(collection(db, 'workOrders'), where('requesterId', '==', currentUser.uid));
      const unsubReq = onSnapshot(
        qRequester,
        (snap) => {
          queryResultsMap.requesterTasks.clear();
          snap.docs.forEach((d) => queryResultsMap.requesterTasks.set(d.id, { id: d.id, ...d.data() } as WorkOrder));
          recomputeMergedOrders();
        },
        (err) => {
          console.warn('Requester tasks query non-fatal note:', err);
          setIsLoadingData(false);
        }
      );
      unsubs.push(unsubReq);

      // 2. Nếu người dùng có các vị trí được gán, chia thành các đoạn tối đa 30 phần tử (giới hạn Firestore in)
      if (userLocationIds && userLocationIds.length > 0) {
        const chunkSize = 30;
        for (let i = 0; i < userLocationIds.length; i += chunkSize) {
          const chunk = userLocationIds.slice(i, i + chunkSize);
          const chunkKey = `locChunk_${i}`;
          queryResultsMap[chunkKey] = new Map();

          const qLoc = query(collection(db, 'workOrders'), where('locationId', 'in', chunk));
          const unsubLoc = onSnapshot(
            qLoc,
            (snap) => {
              queryResultsMap[chunkKey].clear();
              snap.docs.forEach((d) => queryResultsMap[chunkKey].set(d.id, { id: d.id, ...d.data() } as WorkOrder));
              recomputeMergedOrders();
            },
            (err) => {
              console.warn(`Location chunk query ${i} note:`, err);
              setIsLoadingData(false);
            }
          );
          unsubs.push(unsubLoc);
        }
      } else {
        // Tài khoản chưa được gán vị trí: chỉ hiển thị việc do mình tạo (nếu có)
        setIsLoadingData(false);
      }

      unsubOrders = () => {
        unsubs.forEach((fn) => fn());
      };
    }

    // 2. Locations (all authenticated users can read)
    const unsubLocations = onSnapshot(
      collection(db, 'locations'),
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as LocationItem));
        items.sort((a, b) => a.name.localeCompare(b.name));
        setLocations(items);
      },
      (err) => {
        if (auth.currentUser) {
          handleFirestoreError(err, OperationType.GET, 'locations');
        }
      }
    );

    // 3. Equipment (all authenticated users can read)
    const unsubEquipment = onSnapshot(
      collection(db, 'equipment'),
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as EquipmentItem));
        items.sort((a, b) => a.name.localeCompare(b.name));
        setEquipmentList(items);
      },
      (err) => {
        if (auth.currentUser) {
          handleFirestoreError(err, OperationType.GET, 'equipment');
        }
      }
    );

    // 4. Users (all authenticated users except storeStaff who never sees staff/technician names)
    let unsubUsers = () => {};
    if (!isStoreStaff) {
      unsubUsers = onSnapshot(
        collection(db, 'users'),
        (snap) => {
          const items = snap.docs.map((d) => ({ uid: d.id, ...d.data() } as unknown as UserProfile));
          setUsers(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'users');
          }
        }
      );
    }

    // 4b. Allowed Users (admin only)
    let unsubAllowedUsers = () => {};
    let unsubAccessRequests = () => {};
    if (isAdmin) {
      unsubAllowedUsers = onSnapshot(
        collection(db, 'allowedUsers'),
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data() } as AllowedUser));
          items.sort((a, b) => a.email.localeCompare(b.email));
          setAllowedUsers(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'allowedUsers');
          }
        }
      );

      // 4c. Access Requests (admin only)
      unsubAccessRequests = onSnapshot(
        collection(db, 'accessRequests'),
        (snap) => {
          const items = snap.docs.map((d) => ({ ...d.data() } as AccessRequest));
          items.sort((a, b) => new Date(b.requestedAt).getTime() - new Date(a.requestedAt).getTime());
          setAccessRequests(items);
        },
        (err) => {
          // Non-fatal: rules may not have been published in Firebase Console yet by the user
          console.warn('Lưu ý: Chưa tải được collection accessRequests (cần dán Security Rules mới vào Firebase Console):', err);
        }
      );
    }

    // 5. Inventory Items (tech & admin only)
    let unsubInventory = () => {};
    if (isAdmin || isTechnician) {
      unsubInventory = onSnapshot(
        collection(db, 'inventoryItems'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as InventoryItem));
          items.sort((a, b) => a.name.localeCompare(b.name));
          setInventoryItems(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'inventoryItems');
          }
        }
      );
    }

    // 6. Inventory Transactions (tech & admin only)
    let unsubTransactions = () => {};
    if (isAdmin || isTechnician) {
      unsubTransactions = onSnapshot(
        collection(db, 'inventoryTransactions'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as InventoryTransaction));
          items.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          setInventoryTransactions(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'inventoryTransactions');
          }
        }
      );
    }

    // 7. Maintenance Plans (admin/tech: toàn bộ; requester/CHT: chỉ theo locationId in userLocationIds)
    let unsubPlans = () => {};
    if (isAdmin || isTechnician) {
      unsubPlans = onSnapshot(
        collection(db, 'maintenancePlans'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as MaintenancePlan));
          items.sort((a, b) => a.nextDue.localeCompare(b.nextDue));
          setMaintenancePlans(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'maintenancePlans');
          }
        }
      );
    } else if (isRequester && !isViewer && !isStoreStaff) {
      if (userLocationIds && userLocationIds.length > 0) {
        const chunkResults: Record<string, Map<string, MaintenancePlan>> = {};
        const unsubs: (() => void)[] = [];
        const recomputePlans = () => {
          const merged = new Map<string, MaintenancePlan>();
          Object.values(chunkResults).forEach((m) => {
            m.forEach((val, key) => merged.set(key, val));
          });
          const items = Array.from(merged.values());
          items.sort((a, b) => (a.nextDue || '').localeCompare(b.nextDue || ''));
          setMaintenancePlans(items);
        };
        const chunkSize = 30;
        for (let i = 0; i < userLocationIds.length; i += chunkSize) {
          const chunk = userLocationIds.slice(i, i + chunkSize);
          const chunkKey = `planLoc_${i}`;
          chunkResults[chunkKey] = new Map();
          const qPlans = query(
            collection(db, 'maintenancePlans'),
            where('locationId', 'in', chunk)
          );
          const u = onSnapshot(
            qPlans,
            (snap) => {
              chunkResults[chunkKey].clear();
              snap.docs.forEach((d) =>
                chunkResults[chunkKey].set(d.id, { id: d.id, ...d.data() } as MaintenancePlan)
              );
              recomputePlans();
            },
            (err) => {
              console.warn('Requester maintenancePlans query note:', err);
            }
          );
          unsubs.push(u);
        }
        unsubPlans = () => unsubs.forEach((fn) => fn());
      } else {
        setMaintenancePlans([]);
      }
    }

    // 8. Maintenance Logs (tech, admin & viewer)
    let unsubLogs = () => {};
    if (isAdmin || isTechnician || isViewer) {
      unsubLogs = onSnapshot(
        collection(db, 'maintenanceLogs'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as MaintenanceLog));
          items.sort((a, b) => new Date(b.doneAt).getTime() - new Date(a.doneAt).getTime());
          setMaintenanceLogs(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'maintenanceLogs');
          }
        }
      );
    }

    // 8b. PPM Checklist Templates (admin, tech & viewer)
    let unsubPpmTemplates = () => {};
    if (isAdmin || isTechnician || isViewer) {
      unsubPpmTemplates = onSnapshot(
        collection(db, 'ppmTemplates'),
        (snap) => {
          const nextMap: Partial<Record<MaintenancePlanType, PpmTemplate>> = {};
          snap.docs.forEach((d) => {
            const data = d.data() as PpmTemplate;
            const key = (d.id === 'safety' ? 'safety' : 'maintenance') as MaintenancePlanType;
            nextMap[key] = { ...data, id: key, type: key };
          });
          setPpmTemplates(nextMap);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'ppmTemplates');
          }
        }
      );
    }

    // 9. Cost Entries (Admin only)
    let unsubCosts = () => {};
    if (isAdmin) {
      unsubCosts = onSnapshot(
        collection(db, 'costEntries'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as CostEntry));
          items.sort((a, b) => b.date.localeCompare(a.date));
          setCostEntries(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'costEntries');
          }
        }
      );
    }

    // 10. Work Order Materials (tech & admin only)
    let unsubAllMaterials = () => {};
    if (isAdmin || isTechnician) {
      unsubAllMaterials = onSnapshot(
        collection(db, 'workOrderMaterials'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as WorkOrderMaterial));
          setAllMaterials(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'workOrderMaterials');
          }
        }
      );
    }

    // 11. Electrical Assets (tech & admin only)
    let unsubElectricalAssets = () => {};
    let unsubMeterReadings = () => {};
    let unsubElectricalChecks = () => {};
    if (isAdmin || isTechnician) {
      unsubElectricalAssets = onSnapshot(
        collection(db, 'electricalAssets'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as ElectricalAsset));
          items.sort((a, b) => a.code.localeCompare(b.code));
          setElectricalAssets(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'electricalAssets');
          }
        }
      );

      // 12. Meter Readings
      unsubMeterReadings = onSnapshot(
        collection(db, 'meterReadings'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as MeterReading));
          items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
          setMeterReadings(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'meterReadings');
          }
        }
      );

      // 13. Electrical Checks
      unsubElectricalChecks = onSnapshot(
        collection(db, 'electricalChecks'),
        (snap) => {
          const items = snap.docs.map((d) => ({ id: d.id, ...d.data() } as ElectricalCheck));
          items.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
          setElectricalChecks(items);
        },
        (err) => {
          if (auth.currentUser) {
            handleFirestoreError(err, OperationType.GET, 'electricalChecks');
          }
        }
      );
    }

    return () => {
      unsubOrders();
      unsubLocations();
      unsubEquipment();
      unsubUsers();
      unsubAllowedUsers();
      unsubAccessRequests();
      unsubInventory();
      unsubTransactions();
      unsubPlans();
      unsubLogs();
      unsubPpmTemplates();
      unsubCosts();
      unsubAllMaterials();
      unsubElectricalAssets();
      unsubMeterReadings();
      unsubElectricalChecks();
    };
  }, [currentUser?.uid, isAdmin, isTechnician, isRequester, isStoreStaff, isViewer, adminViewAsTech, userProfile?.role, userLocationIds]);

  // Auto-generate maintenance work orders when nextDue <= today + 3 days
  useEffect(() => {
    if (!currentUser || !userProfile || (!isAdmin && !isTechnician)) return;
    if (hasCheckedAutoMaintenance || maintenancePlans.length === 0) return;

    setHasCheckedAutoMaintenance(true);
    checkAndGenerateMaintenanceWorkOrders(maintenancePlans, workOrders, userProfile, ppmTemplates, {
      locations,
    })
      .then((count) => {
        if (count > 0) {
          addToast('info', `Hệ thống vừa tự động lập ${count} phiếu bảo dưỡng định kỳ đến hạn.`);
        }
      })
      .catch((err) => console.error('Auto maintenance error:', err));
  }, [currentUser?.uid, maintenancePlans.length, hasCheckedAutoMaintenance]);

  // Subscribe cấu hình đồng bộ KT-CSVC (CHỈ ADMIN)
  useEffect(() => {
    if (!currentUser || !userProfile || !isAdmin || userProfile.role !== 'admin' || isPendingApproval) {
      setAdminKtSummaryConfig(null);
      setHasLoadedKtSummaryConfig(false);
      return;
    }

    const unsub = subscribeAdminKtSummaryConfig(
      (cfg) => {
        setAdminKtSummaryConfig(cfg);
        setHasLoadedKtSummaryConfig(true);
      },
      (err) => {
        console.warn('Không đọc được cấu hình adminOnly/ktSummary (có thể chưa cập nhật Rules):', err);
        setHasLoadedKtSummaryConfig(true);
      }
    );

    return () => unsub();
  }, [currentUser?.uid, userProfile?.role, isAdmin, isPendingApproval]);

  // Chấm đỏ kiểm kê bộ đồ nghề hằng quý trên menu (chỉ admin & technician)
  useEffect(() => {
    if (!currentUser || !userProfile || isPendingApproval || (!isAdmin && !isTechnician)) {
      setHasToolKitCheckAlert(false);
      return;
    }

    const isEffectiveAdmin = isAdmin && !adminViewAsTech;
    const qChecks = isEffectiveAdmin
      ? query(collection(db, 'toolKitChecks'), where('status', '==', 'Chờ xác nhận'))
      : query(collection(db, 'toolKitChecks'), where('technicianId', '==', currentUser.uid));

    const unsub = onSnapshot(
      qChecks,
      (snap) => {
        if (isEffectiveAdmin) {
          setHasToolKitCheckAlert(!snap.empty);
        } else {
          setHasToolKitCheckAlert(
            snap.docs.some((d) => {
              const st = d.data()?.status;
              return st === 'Chưa kiểm' || st === 'Cần làm lại';
            })
          );
        }
      },
      (err) => {
        console.warn('ToolKitChecks alert listener note:', err);
        setHasToolKitCheckAlert(false);
      }
    );

    return () => unsub();
  }, [currentUser?.uid, userProfile?.role, isAdmin, isTechnician, adminViewAsTech, isPendingApproval]);

  // Tự động cập nhật tài liệu tổng hợp sang web KT-CSVC (CHỈ ADMIN, tối đa 1 lần / 10 phút, chỉ ghi khi hash khác)
  useEffect(() => {
    if (
      !currentUser ||
      !userProfile ||
      !isAdmin ||
      userProfile.role !== 'admin' ||
      isPendingApproval ||
      isLoadingData ||
      isDbLocked ||
      !hasLoadedKtSummaryConfig ||
      !adminKtSummaryConfig?.summaryDocId
    ) {
      return;
    }

    const timer = setTimeout(() => {
      syncKtSummaryIfNeeded({
        isAdmin: true,
        config: adminKtSummaryConfig,
        workOrders,
        locations,
        maintenancePlans,
        users,
      });
    }, 2500);

    return () => clearTimeout(timer);
  }, [
    currentUser?.uid,
    userProfile?.role,
    isAdmin,
    isPendingApproval,
    isLoadingData,
    isDbLocked,
    hasLoadedKtSummaryConfig,
    adminKtSummaryConfig,
    workOrders,
    locations,
    maintenancePlans,
    users,
  ]);

  // Ref dữ liệu mới nhất cho bộ quét thông báo việc hẹn trước & lịch bảo dưỡng sắp đến hạn (chỉ Admin chạy)
  const latestWorkOrdersRef = useRef<WorkOrder[]>(workOrders);
  const latestLocationsRef = useRef<LocationItem[]>(locations);
  const latestMaintenancePlansRef = useRef<MaintenancePlan[]>(maintenancePlans);
  const latestUserProfileRef = useRef<UserProfile | null>(userProfile);
  const notifyingScheduledIdsRef = useRef<Set<string>>(new Set());
  const notifyingUpcomingPlanKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    latestWorkOrdersRef.current = workOrders;
  }, [workOrders]);

  useEffect(() => {
    latestLocationsRef.current = locations;
  }, [locations]);

  useEffect(() => {
    latestMaintenancePlansRef.current = maintenancePlans;
  }, [maintenancePlans]);

  useEffect(() => {
    latestUserProfileRef.current = userProfile;
  }, [userProfile]);

  // Thông báo đẩy best-effort khi việc hẹn trước đến ngày bắt đầu & lịch bảo dưỡng/an toàn sắp đến hạn trong 3 ngày (CHỈ ADMIN chạy khi mở app & mỗi 30 phút)
  useEffect(() => {
    if (
      !currentUser ||
      !userProfile ||
      !isAdmin ||
      userProfile.role !== 'admin' ||
      isPendingApproval ||
      isLoadingData ||
      isDbLocked
    ) {
      return;
    }

    let cancelled = false;

    const scanAndNotifyScheduledJobs = async () => {
      if (cancelled) return;
      const todayHcm = getTodayHoChiMinh();
      const orders = latestWorkOrdersRef.current;
      const locMap = new Map(latestLocationsRef.current.map((l) => [l.id, l.name]));
      const actorName = latestUserProfileRef.current?.displayName || 'Quản trị';

      const dueToNotify = orders.filter((wo) => {
        if (!wo.startDate || wo.startNotifiedAt) return false;
        if (notifyingScheduledIdsRef.current.has(wo.id)) return false;
        const startYmd = toHoChiMinhYmdFromRaw(wo.startDate);
        if (!startYmd || startYmd > todayHcm) return false;
        // Việc tạo với ngày bắt đầu hôm nay hoặc trước đó KHÔNG gửi thêm (đã có thông báo lúc tạo)
        const createdYmd = toHoChiMinhYmdFromRaw(wo.createdAt);
        if (createdYmd && startYmd <= createdYmd) return false;
        if (isWorkOrderCompleted(wo) || isStoreTerminalStatus(wo.status)) return false;
        const hasAssignee = !isWorkOrderUnassigned(wo);
        return hasAssignee;
      });

      for (const wo of dueToNotify) {
        if (cancelled) break;
        notifyingScheduledIdsRef.current.add(wo.id);
        const sent = await sendScheduledJobStartedPush({
          workOrderId: wo.id,
          workOrderCode: wo.code,
          workOrderTitle: wo.title,
          locationName: locMap.get(wo.locationId) || wo.requestingStoreName || '',
          priority: wo.priority,
          assigneeId: wo.assigneeId,
          assigneeName: wo.assigneeName,
          assigneeType: wo.assigneeType,
          assigneeIds: wo.assigneeIds,
          actorName,
        });

        if (sent) {
          try {
            await updateDoc(doc(db, 'workOrders', wo.id), {
              startNotifiedAt: new Date().toISOString(),
            });
          } catch (err) {
            console.warn(`Không thể ghi startNotifiedAt cho ${wo.code}:`, err);
            notifyingScheduledIdsRef.current.delete(wo.id);
          }
        } else {
          notifyingScheduledIdsRef.current.delete(wo.id);
        }
      }
    };

    // Nhắc trước tạm thời (best-effort từ trình duyệt Admin) cho Cửa hàng trưởng khi kế hoạch còn <= 3 ngày
    const scanAndNotifyUpcomingPpmPlans = async () => {
      if (cancelled) return;
      const todayHcm = getTodayHoChiMinh();
      const plus3DaysHcm = addDaysYmd(todayHcm, 3);
      const plansList = latestMaintenancePlansRef.current;
      const locMap = new Map(latestLocationsRef.current.map((l) => [l.id, l.name]));
      const actorName = latestUserProfileRef.current?.displayName || 'Hệ thống';

      const upcomingToNotify = plansList.filter((plan) => {
        if (!plan.active || !plan.nextDue || !plan.locationId) return false;
        const nextDueYmd = plan.nextDue.slice(0, 10);
        if (nextDueYmd < todayHcm || nextDueYmd > plus3DaysHcm) return false;
        if (plan.upcomingNotifiedFor === nextDueYmd) return false;
        const dedupeKey = `${plan.id}::${nextDueYmd}`;
        return !notifyingUpcomingPlanKeysRef.current.has(dedupeKey);
      });

      for (const plan of upcomingToNotify) {
        if (cancelled) break;
        const nextDueYmd = plan.nextDue.slice(0, 10);
        const dedupeKey = `${plan.id}::${nextDueYmd}`;
        notifyingUpcomingPlanKeysRef.current.add(dedupeKey);

        const sent = await sendPpmUpcomingPush({
          planId: plan.id,
          planTitle: plan.title,
          locationId: plan.locationId,
          locationName: locMap.get(plan.locationId) || '',
          planType: getPlanType(plan),
          nextDue: nextDueYmd,
          actorName,
        });

        if (sent) {
          try {
            await updateDoc(doc(db, 'maintenancePlans', plan.id), {
              upcomingNotifiedFor: nextDueYmd,
            });
          } catch (err) {
            console.warn(`Không thể ghi upcomingNotifiedFor cho kế hoạch ${plan.id}:`, err);
            notifyingUpcomingPlanKeysRef.current.delete(dedupeKey);
          }
        } else {
          notifyingUpcomingPlanKeysRef.current.delete(dedupeKey);
        }
      }
    };

    const initialTimer = setTimeout(() => {
      scanAndNotifyScheduledJobs();
      scanAndNotifyUpcomingPpmPlans();
    }, 2500);

    const intervalId = setInterval(() => {
      scanAndNotifyScheduledJobs();
      scanAndNotifyUpcomingPpmPlans();
    }, 30 * 60 * 1000);

    return () => {
      cancelled = true;
      clearTimeout(initialTimer);
      clearInterval(intervalId);
    };
  }, [
    currentUser?.uid,
    userProfile?.role,
    isAdmin,
    isPendingApproval,
    isLoadingData,
    isDbLocked,
  ]);

  // Navigation guard against unauthorized tab access
  useEffect(() => {
    if (!currentUser) return;

    // 0. Module "Hệ thống điện & Công tơ" đã được ẩn: luôn chuyển về Tổng quan, không lỗi trắng trang
    if (activeTab === 'electrical') {
      setActiveTab('dashboard');
      return;
    }

    // 0b. Đồ nghề & Thiết bị chỉ dành cho admin và kỹ thuật viên
    if (activeTab === 'toolkits' && !isAdmin && !isTechnician) {
      setActiveTab('dashboard');
      return;
    }

    // 0c. Dự án CSVC dành cho admin, kỹ thuật viên và cửa hàng trưởng (requester)
    if (activeTab === 'csvcProjects' && !(isAdmin || isTechnician || isRequester)) {
      setActiveTab('dashboard');
      return;
    }

    // 0d. Bảo dưỡng & An toàn (chỉ xem) chỉ dành riêng cho Cửa hàng trưởng (requester)
    if (
      activeTab === 'storeMaintenance' &&
      !(isRequester && !isAdmin && !isTechnician && !isViewer && !isStoreStaff)
    ) {
      setActiveTab('dashboard');
      return;
    }

    // 1. Non-admin trying to access admin-only tabs
    if (!isAdmin && (activeTab === 'costs' || activeTab === 'users' || activeTab === 'settings')) {
      setActiveTab('dashboard');
      return;
    }

    // 2. Requester can access dashboard, workorders, csvcProjects, and storeMaintenance
    if (
      isRequester &&
      (activeTab === 'equipment' ||
        activeTab === 'toolkits' ||
        activeTab === 'locations' ||
        activeTab === 'inventory' ||
        activeTab === 'maintenance' ||
        activeTab === 'reports')
    ) {
      setActiveTab('workorders');
      return;
    }

    // 3. Viewer cannot access inventory, maintenance, storeMaintenance, reports, toolkits, csvcProjects
    if (
      isViewer &&
      (activeTab === 'inventory' ||
        activeTab === 'toolkits' ||
        activeTab === 'csvcProjects' ||
        activeTab === 'storeMaintenance' ||
        activeTab === 'maintenance' ||
        activeTab === 'reports')
    ) {
      setActiveTab('workorders');
      return;
    }
  }, [currentUser, isAdmin, isTechnician, isRequester, isViewer, isStoreStaff, activeTab]);

  // Số việc cần CHT (requester) xử lý = (Chờ tôi xác nhận) + (Chờ nghiệm thu) dùng chung hàm đếm
  const requesterActionNeededCount = useMemo(() => {
    if (!isRequester) return 0;
    return getRequesterWorkOrderSummary({
      workOrders,
      userProfile,
      userLocationIds: userLocationIds || [],
    }).actionNeededCount;
  }, [isRequester, workOrders, userProfile, userLocationIds]);

  if (authLoading) {
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-14 h-14 rounded-2xl bg-blue-600 text-white flex items-center justify-center mb-4 shadow-lg shadow-blue-500/20">
          <Wrench className="w-7 h-7 animate-pulse" />
        </div>
        <div className="flex items-center gap-2 text-slate-700 font-bold text-sm">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          <span>Đang kết nối hệ thống Kỹ thuật & Cơ sở vật chất...</span>
        </div>
      </div>
    );
  }

  if (!currentUser) {
    return <LoginView />;
  }

  // Pending approval screen (Requirement 2: Google verified but not in allowlist)
  if (isPendingApproval) {
    return (
      <PendingApprovalView
        currentUser={currentUser}
        onLogout={logout}
        onRecheck={recheckApproval}
      />
    );
  }

  // Disabled account screen (Requirement 5: Display exact email and copy button)
  if (userProfile?.disabled) {
    const userEmail = (currentUser.email || userProfile.email || '').toLowerCase().trim();
    return (
      <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white rounded-3xl p-6 sm:p-8 border border-rose-200 shadow-xl text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center mx-auto">
            <ShieldAlert className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-slate-900">Tài khoản đã bị tạm khóa</h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Tài khoản của bạn đã bị vô hiệu hóa bởi Quản trị viên hệ thống. Vui lòng gửi địa chỉ email bên dưới cho Trưởng bộ phận Kỹ thuật để được hỗ trợ mở khóa.
          </p>

          <div className="flex items-center justify-center gap-2 p-2.5 bg-slate-100 rounded-xl border border-slate-200 max-w-xs mx-auto">
            <span className="font-mono text-xs text-slate-800 font-bold truncate">{userEmail}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(userEmail);
                setDisabledEmailCopied(true);
                setTimeout(() => setDisabledEmailCopied(false), 2000);
              }}
              className="p-1 hover:bg-slate-200 rounded-md text-slate-500 hover:text-slate-800 transition-colors cursor-pointer"
              title="Sao chép email"
            >
              {disabledEmailCopied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          </div>

          <button
            onClick={logout}
            className="inline-flex items-center gap-2 px-5 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold text-xs rounded-xl transition-all cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </div>
    );
  }

  // Giao diện riêng hoàn toàn cho Nhân viên cửa hàng (CHỈ có 2 mục: Tạo yêu cầu & Yêu cầu của tôi)
  if (isStoreStaff) {
    return (
      <div className="min-h-[100dvh] bg-slate-100/70 text-slate-900 flex flex-col font-sans pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:pb-6">
        {dbErrorMessage && (
          <div className="bg-rose-600 text-white px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs font-bold sticky top-0 z-[60] shadow-lg">
            <div className="flex items-center gap-2.5">
              <AlertOctagon className="w-5 h-5 flex-shrink-0 text-white animate-bounce" />
              <div>
                <p className="font-black text-sm">Không kết nối được cơ sở dữ liệu: {dbErrorMessage}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleRetryConnection}
              disabled={isRetryingConnection}
              className="px-3.5 py-1.5 bg-white text-rose-700 hover:bg-rose-50 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-sm flex-shrink-0 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRetryingConnection ? 'animate-spin' : ''}`} />
              <span>{isRetryingConnection ? 'Đang thử...' : 'Thử kết nối lại'}</span>
            </button>
          </div>
        )}

        <AppUpdateBanner />

        <Navbar
          onOpenNotificationSettings={() => setIsNotificationSettingsOpen(true)}
        />

        <main className="flex-1 min-w-0">
          <StoreStaffPortalView
            activeSection={staffActiveSection}
            onSectionChange={setStaffActiveSection}
            workOrders={workOrders}
            locations={locations}
            equipmentList={equipmentList}
            staffLocationId={staffLocationId}
            isLoadingData={isLoadingData}
            isDbLocked={isDbLocked || Boolean(dbErrorMessage)}
            inspectedOrder={inspectedStaffOrder}
            onSelectOrder={setInspectedStaffOrder}
            onSuccessToast={(msg) => addToast('success', msg)}
            onErrorToast={(msg) => addToast('error', msg)}
          />
        </main>

        <ToastContainer toasts={toasts} onDismiss={removeToast} />

        <NotificationSettingsModal
          isOpen={isNotificationSettingsOpen}
          onClose={() => setIsNotificationSettingsOpen(false)}
          onToast={(type, msg) => addToast(type, msg)}
        />
      </div>
    );
  }

  const technicians = getEffectiveTechnicians(users, allowedUsers);
  const lowStockCount = inventoryItems.filter((i) => i.active && i.qty <= i.minQty).length;
  const pendingRequestsCount = accessRequests.filter((r) => r.status === 'pending').length;

  return (
    <div className="min-h-[100dvh] bg-slate-100/70 text-slate-900 flex flex-col font-sans pb-[calc(4.5rem+env(safe-area-inset-bottom,0px))] md:pb-0">
      {/* Database Connection Error & Lock Banner (Requirement 2 & 3) */}
      {dbErrorMessage && (
        <div className="bg-rose-600 text-white px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs font-bold sticky top-0 z-[60] shadow-lg animate-in slide-in-from-top">
          <div className="flex items-center gap-2.5">
            <AlertOctagon className="w-5 h-5 flex-shrink-0 text-white animate-bounce" />
            <div>
              <p className="font-black text-sm">Không kết nối được cơ sở dữ liệu: {dbErrorMessage}</p>
              {isDbLocked && (
                <p className="text-[11px] text-rose-100 font-normal mt-0.5">
                  Đang khóa các thao tác tạo mới và chỉnh sửa dữ liệu để bảo vệ hệ thống khỏi ghi vào bộ nhớ đệm ngoại tuyến.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={handleRetryConnection}
            disabled={isRetryingConnection}
            className="px-3.5 py-1.5 bg-white text-rose-700 hover:bg-rose-50 active:bg-rose-100 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition-all flex-shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isRetryingConnection ? 'animate-spin' : ''}`} />
            <span>{isRetryingConnection ? 'Đang thử...' : 'Thử kết nối lại'}</span>
          </button>
        </div>
      )}

      {/* Real-time Version Update Notification Banner */}
      <AppUpdateBanner />

      {/* Admin previewing technician mode banner (Requirement 2) */}
      {isAdmin && adminViewAsTech && (
        <div className="bg-gradient-to-r from-amber-600 to-orange-600 text-white px-4 py-2.5 flex items-center justify-between text-xs font-bold sticky top-0 z-50 shadow-md">
          <div className="flex items-center gap-2">
            <ArrowRightLeft className="w-4 h-4 animate-pulse" />
            <span>Đang xem thử giao diện Kỹ thuật viên (Chế độ xem trước)</span>
          </div>
          <button
            type="button"
            onClick={() => setAdminViewAsTech(false)}
            className="px-3 py-1 bg-white text-slate-900 rounded-lg text-[11px] font-black hover:bg-amber-50 active:scale-95 transition-all shadow-xs"
          >
            Quay lại chế độ Quản lý
          </button>
        </div>
      )}

      {/* Non-intrusive Web Push Notification opt-in banner */}
      <NotificationPromptBanner onOpenSettings={() => setIsNotificationSettingsOpen(true)} />

      {/* Top Navbar */}
      <Navbar
        onSync={() => addToast('info', 'Dữ liệu đang được đồng bộ thời gian thực từ Firestore')}
        onOpenNotificationSettings={() => setIsNotificationSettingsOpen(true)}
        isToolKitsActive={activeTab === 'toolkits'}
        hasToolKitAlert={hasToolKitCheckAlert}
        onOpenToolKits={
          userProfile?.role === 'technician' || (isAdmin && adminViewAsTech)
            ? () => setActiveTab('toolkits')
            : undefined
        }
        isCsvcProjectsActive={activeTab === 'csvcProjects'}
        onOpenCsvcProjects={
          userProfile?.role === 'technician' || (isAdmin && adminViewAsTech)
            ? () => setActiveTab('csvcProjects')
            : undefined
        }
      />

      <div className="flex-1 flex max-w-7xl w-full mx-auto">
        {/* Desktop Sidebar */}
        <Sidebar
          activeTab={activeTab}
          onTabChange={(tab) => setActiveTab(tab)}
          workOrderCount={isRequester ? requesterActionNeededCount : countStandardWorkOrders(workOrders)}
          lowStockCount={lowStockCount}
          pendingRequestsCount={pendingRequestsCount}
          hasToolKitAlert={hasToolKitCheckAlert}
          onOpenQuickAssign={() => {
            if (!checkDbCanWrite('giao việc')) return;
            setAdminQuickAssignTarget(null);
            setIsAdminQuickAssignOpen(true);
          }}
        />

        {/* Main Content Area */}
        <main className="flex-1 min-w-0 pb-12">
          {activeTab === 'dashboard' && (
            (userProfile?.role === 'technician' || (isAdmin && adminViewAsTech)) ? (
              <TechnicianMobileHome
                workOrders={workOrders}
                maintenancePlans={maintenancePlans}
                inventoryItems={inventoryItems}
                onOpenWorkOrder={(wo, readOnly) => {
                  setInspectedWorkOrderReadOnly(Boolean(readOnly));
                  setInspectedWorkOrder(wo);
                }}
                onOpenQuickCamera={(kind, woId) => {
                  if (!checkDbCanWrite('chụp ảnh')) return;
                  setQuickCameraKind(kind);
                  setQuickCameraWorkOrderId(woId);
                  setIsQuickCameraOpen(true);
                }}
                onOpenQuickMaterial={() => {
                  const targetWo = workOrders.find(
                    (w) => w.assigneeId === userProfile?.uid && !isWorkOrderCompleted(w) && w.status !== 'Chờ duyệt'
                  );
                  if (targetWo) setInspectedWorkOrder(targetWo);
                  else setActiveTab('inventory');
                }}
                onOpenQuickFinish={() => {
                  const targetWo = workOrders.find(
                    (w) => w.assigneeId === userProfile?.uid && !isWorkOrderCompleted(w) && w.status !== 'Chờ duyệt'
                  );
                  if (targetWo) setInspectedWorkOrder(targetWo);
                  else addToast('info', 'Chưa có công việc nào đang xử lý để hoàn thành');
                }}
                onOpenQuickMeter={() => setActiveTab('dashboard')}
                onNavigateToTab={(tab, subTab) => {
                  if (tab === 'maintenance' && subTab) {
                    setMaintenanceInitialSubTab(subTab as any);
                  }
                  setActiveTab(tab);
                }}
                onShowToast={(type, msg) => addToast(type, msg)}
              />
            ) : isAdmin && isMobile && !adminViewAsTech ? (
              <AdminMobileHome
                workOrders={workOrders}
                maintenancePlans={maintenancePlans}
                inventoryItems={inventoryItems}
                equipmentList={equipmentList}
                locations={locations}
                technicians={technicians}
                onOpenCreateQuickAssign={() => {
                  if (!checkDbCanWrite('giao việc')) return;
                  setAdminQuickAssignTarget(null);
                  setIsAdminQuickAssignOpen(true);
                }}
                onOpenApproveModal={(wo) => {
                  setAdminQuickAssignTarget(wo);
                  setIsAdminQuickAssignOpen(true);
                }}
                onSelectWorkOrder={(wo) => setInspectedWorkOrder(wo)}
                onNavigateToWorkOrdersWithFilter={(filterKey) => {
                  setWorkOrderInitialStatus(filterKey);
                  setActiveTab('workorders');
                }}
                onNavigateToTab={(tab) => setActiveTab(tab)}
                onSuccessToast={(msg) => addToast('success', msg)}
                onErrorToast={(msg) => addToast('error', msg)}
              />
            ) : (
              <DashboardView
                workOrders={workOrders}
                locations={locations}
                equipmentList={equipmentList}
                technicians={technicians}
                inventoryItems={inventoryItems}
                costEntries={costEntries}
                maintenancePlans={maintenancePlans}
                workOrderMaterials={allMaterials}
                isLoading={isLoadingData}
                onOpenCreate={(source, mode) => {
                  if (!checkDbCanWrite('tạo công việc')) return;
                  setQuickCreateMode(mode || 'standard');
                  setQuickCreateSource(source);
                }}
                onOpenQuickAssign={() => {
                  if (!checkDbCanWrite('giao việc')) return;
                  setAdminQuickAssignTarget(null);
                  setIsAdminQuickAssignOpen(true);
                }}
                onSelectWorkOrder={(wo) => setInspectedWorkOrder(wo)}
                onNavigateToWorkOrders={(statusFilter) => {
                  setWorkOrderInitialStatus(statusFilter || 'all');
                  setActiveTab('workorders');
                }}
                onNavigateToInventory={() => {
                  setActiveTab('inventory');
                }}
                onNavigateToCosts={() => {
                  setActiveTab('costs');
                }}
                onNavigateToMaintenance={() => {
                  setActiveTab('maintenance');
                }}
                onNavigateToEquipment={() => {
                  setActiveTab('equipment');
                }}
                electricalAssets={electricalAssets}
                onNavigateToElectrical={() => {
                  setActiveTab('dashboard');
                }}
              />
            )
          )}

          {activeTab === 'workorders' && (
            <WorkOrderList
              workOrders={workOrders}
              locations={locations}
              equipmentList={equipmentList}
              technicians={technicians}
              allUsers={users}
              allowedUsers={allowedUsers}
              inventoryItems={inventoryItems}
              initialStatusFilter={workOrderInitialStatus}
              isLoading={isLoadingData}
              onRefresh={() => addToast('info', 'Dữ liệu được cập nhật')}
              onError={(msg) => addToast('error', msg)}
              onSuccessToast={(msg) => addToast('success', msg)}
            />
          )}

          {activeTab === 'maintenance' && !isRequester && (
            (userProfile?.role === 'technician' || (isAdmin && adminViewAsTech)) ? (
              <TechnicianMaintenanceView
                workOrders={workOrders}
                plans={maintenancePlans}
                ppmTemplates={ppmTemplates}
                equipmentList={equipmentList}
                locations={locations}
                technicians={technicians}
                initialSubTab={maintenanceInitialSubTab}
                onSelectWorkOrder={(wo, readOnly) => {
                  setInspectedWorkOrderReadOnly(Boolean(readOnly));
                  setInspectedWorkOrder(wo);
                }}
                onOpenCreateSelfJob={() => setIsTechSelfCreateOpen(true)}
              />
            ) : (
              <MaintenanceView
                plans={maintenancePlans}
                ppmTemplates={ppmTemplates}
                locations={locations}
                equipmentList={equipmentList}
                electricalAssets={electricalAssets}
                technicians={technicians}
                workOrders={workOrders}
                onSelectWorkOrder={(wo) => setInspectedWorkOrder(wo)}
                onSuccessToast={(msg) => addToast('success', msg)}
                onError={(msg) => addToast('error', msg)}
                onRefreshAll={() => addToast('info', 'Đã cập nhật lịch bảo dưỡng')}
              />
            )
          )}

          {activeTab === 'inventory' && !isRequester && (
            <InventoryView
              inventoryItems={inventoryItems}
              transactions={inventoryTransactions}
              onSuccessToast={(msg) => addToast('success', msg)}
              onError={(msg) => addToast('error', msg)}
            />
          )}

          {activeTab === 'equipment' && !isRequester && (
            <EquipmentView
              equipmentList={equipmentList}
              locations={locations}
              workOrders={workOrders}
              onSelectWorkOrder={(wo) => setInspectedWorkOrder(wo)}
              onError={(msg) => addToast('error', msg)}
              onSuccessToast={(msg) => addToast('success', msg)}
            />
          )}

          {activeTab === 'toolkits' && (isAdmin || isTechnician) && (
            <ToolKitsView
              technicians={technicians}
              locations={locations}
              adminViewAsTech={adminViewAsTech}
              initialSubTab={toolKitsInitialSubTab}
              onSuccessToast={(msg) => addToast('success', msg)}
              onErrorToast={(msg) => addToast('error', msg)}
            />
          )}

          {activeTab === 'csvcProjects' &&
            (isAdmin || isTechnician || isRequester) &&
            !isViewer && (
              <CsvcProjectsView
                locations={locations}
                technicians={technicians}
                workOrders={workOrders}
                adminViewAsTech={adminViewAsTech}
                onOpenWorkOrder={(wo) => {
                  setInspectedWorkOrderReadOnly(false);
                  setInspectedWorkOrder(wo);
                }}
                onSuccessToast={(msg) => addToast('success', msg)}
                onErrorToast={(msg) => addToast('error', msg)}
              />
            )}

          {activeTab === 'storeMaintenance' &&
            isRequester &&
            !isAdmin &&
            !isTechnician &&
            !isViewer &&
            !isStoreStaff && (
              <RequesterMaintenanceView
                plans={maintenancePlans}
                workOrders={workOrders}
                locations={locations}
                staffUsers={users}
                userLocationIds={userLocationIds || []}
              />
            )}

          {activeTab === 'costs' && isAdmin && (
            <CostsView
              costEntries={costEntries}
              workOrders={workOrders}
              workOrderMaterials={allMaterials}
              equipmentList={equipmentList}
              locations={locations}
              onSelectWorkOrder={(wo) => setInspectedWorkOrder(wo)}
              onSuccessToast={(msg) => addToast('success', msg)}
              onError={(msg) => addToast('error', msg)}
            />
          )}

          {activeTab === 'locations' && !isRequester && (
            <LocationView
              locations={locations}
              equipmentList={equipmentList}
              workOrders={workOrders}
              onError={(msg) => addToast('error', msg)}
              onSuccessToast={(msg) => addToast('success', msg)}
            />
          )}

          {activeTab === 'users' && isAdmin && (
            <UserManagementView
              users={users}
              allowedUsers={allowedUsers}
              accessRequests={accessRequests}
              locations={locations}
              onError={(msg) => addToast('error', msg)}
              onSuccessToast={(msg) => addToast('success', msg)}
            />
          )}

          {activeTab === 'reports' && !isRequester && (
            <ReportsView
              workOrders={workOrders}
              costEntries={costEntries}
              inventoryItems={inventoryItems}
              inventoryTransactions={inventoryTransactions}
              maintenancePlans={maintenancePlans}
              maintenanceLogs={maintenanceLogs}
              electricalAssets={electricalAssets}
              meterReadings={meterReadings}
              electricalChecks={electricalChecks}
              locations={locations}
              technicians={technicians}
              equipmentList={equipmentList}
              workOrderMaterials={allMaterials}
              onSuccessToast={(msg) => addToast('success', msg)}
              onError={(msg) => addToast('error', msg)}
            />
          )}

          {activeTab === 'settings' && (
            <SettingsView
              workOrders={workOrders}
              locations={locations}
              maintenancePlans={maintenancePlans}
              users={users}
              ktSummaryConfig={adminKtSummaryConfig}
              onSuccessToast={(msg) => addToast('success', msg)}
              onError={(msg) => addToast('error', msg)}
              onRefreshAll={() => addToast('info', 'Đã làm mới dữ liệu')}
            />
          )}

          {activeTab === 'profile' && (
            <ProfileView
              onLogout={logout}
              onRefreshAll={() => addToast('info', 'Đã làm mới dữ liệu')}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <BottomNav
        activeTab={activeTab}
        onTabChange={(tab) => setActiveTab(tab)}
        openNewRequest={() => {
          if (!checkDbCanWrite('tạo yêu cầu')) return;
          setQuickCreateSource('request');
        }}
        lowStockCount={lowStockCount}
        pendingRequestsCount={pendingRequestsCount}
        requesterWorkOrderBadgeCount={requesterActionNeededCount}
        hasToolKitAlert={hasToolKitCheckAlert}
        onOpenCreateQuickAssign={() => {
          if (!checkDbCanWrite('giao việc')) return;
          setAdminQuickAssignTarget(null);
          setIsAdminQuickAssignOpen(true);
        }}
        onOpenTechSelfCreate={() => {
          if (!checkDbCanWrite('tự tạo việc')) return;
          setIsTechSelfCreateOpen(true);
        }}
        adminViewAsTech={adminViewAsTech}
        onToggleAdminViewAsTech={() => setAdminViewAsTech(!adminViewAsTech)}
      />

      {/* Global Toast Container */}
      <ToastContainer toasts={toasts} onDismiss={removeToast} />

      {/* Quick Create Work Order Modal from Dashboard */}
      {quickCreateSource && (
        <CreateWorkOrderModal
          isOpen={Boolean(quickCreateSource)}
          initialMode={quickCreateMode}
          defaultSource={quickCreateSource}
          locations={locations}
          equipmentList={equipmentList}
          technicians={technicians}
          allUsers={users}
          allowedUsers={allowedUsers}
          electricalAssets={electricalAssets}
          defaultElectricalAssetId={quickCreateElectricalAssetId}
          onClose={() => {
            setQuickCreateSource(null);
            setQuickCreateElectricalAssetId(undefined);
          }}
          onSuccess={(newWo) => {
            addToast('success', `Đã tạo thành công công việc ${newWo.code}`);
            setInspectedWorkOrder(newWo);
          }}
          onError={(msg) => addToast('error', msg)}
        />
      )}

      {/* Technician Self-Create Work Order Modal */}
      {isTechSelfCreateOpen && (
        <TechnicianSelfCreateModal
          isOpen={isTechSelfCreateOpen}
          onClose={() => setIsTechSelfCreateOpen(false)}
          locations={locations}
          equipmentList={equipmentList}
          onSuccess={(newWo) => {
            addToast('success', `Đã tạo công việc "${newWo.code}" thành công`);
            setInspectedWorkOrder(newWo);
          }}
          onError={(msg) => addToast('error', msg)}
        />
      )}

      {/* Work Order Detail Modal from Dashboard, Equipment View, or Direct */}
      {inspectedWorkOrder && (
        <WorkOrderDetailModal
          workOrder={workOrders.find((w) => w.id === inspectedWorkOrder.id) || inspectedWorkOrder}
          readOnly={inspectedWorkOrderReadOnly}
          locations={locations}
          equipmentList={equipmentList}
          technicians={technicians}
          allUsers={users}
          allowedUsers={allowedUsers}
          inventoryItems={inventoryItems}
          onClose={() => {
            setInspectedWorkOrder(null);
            setInspectedWorkOrderReadOnly(false);
          }}
          onWorkOrderUpdated={() => {
            if (inspectedWorkOrder) {
              const updated = workOrders.find((w) => w.id === inspectedWorkOrder.id);
              if (updated) setInspectedWorkOrder(updated);
            }
          }}
          onWorkOrderDeleted={() => {
            setInspectedWorkOrder(null);
            setInspectedWorkOrderReadOnly(false);
          }}
          onError={(msg) => addToast('error', msg)}
          onSuccessToast={(msg) => addToast('success', msg)}
        />
      )}

      {/* Quick Camera Capture Modal for Mobile Technicians */}
      {isQuickCameraOpen && (
        <QuickCameraCaptureModal
          isOpen={isQuickCameraOpen}
          defaultKind={quickCameraKind}
          defaultWorkOrderId={quickCameraWorkOrderId}
          workOrders={workOrders}
          onClose={() => setIsQuickCameraOpen(false)}
          onPhotoSaved={(woId, savedKind) => {
            setIsQuickCameraOpen(false);
            addToast('success', `Đã lưu ảnh ${savedKind === 'before' ? 'TRƯỚC' : 'SAU'} thành công!`);
            const targetWo = workOrders.find((w) => w.id === woId);
            if (targetWo) {
              setInspectedWorkOrder(targetWo);
            }
          }}
          onError={(msg) => addToast('error', msg)}
        />
      )}

      {/* Admin Quick Assign Modal from BottomNav or Admin Mobile Home */}
      {isAdminQuickAssignOpen && (
        <AdminQuickAssignModal
          isOpen={isAdminQuickAssignOpen}
          onClose={() => {
            setIsAdminQuickAssignOpen(false);
            setAdminQuickAssignTarget(null);
          }}
          locations={locations}
          equipmentList={equipmentList}
          technicians={technicians}
          allUsers={users}
          allowedUsers={allowedUsers}
          workOrders={workOrders}
          targetWorkOrder={adminQuickAssignTarget}
          onSuccess={(newWo, assignedTech) => {
            const techName = assignedTech ? assignedTech.displayName : (newWo.assigneeType === 'team' ? 'Phòng kỹ thuật' : 'kỹ thuật viên');
            addToast('success', `Đã giao việc thành công cho ${techName}`);
            setAdminZaloTarget(newWo);
            setAdminZaloTech(assignedTech);
          }}
          onError={(msg) => addToast('error', msg)}
        />
      )}

      {/* Admin Zalo Share Modal after creating or assigning */}
      {adminZaloTarget && (
        <ZaloShareModal
          isOpen={Boolean(adminZaloTarget)}
          onClose={() => {
            setAdminZaloTarget(null);
            setAdminZaloTech(null);
          }}
          workOrder={adminZaloTarget}
          technician={adminZaloTech || users.find((t) => t.uid === adminZaloTarget.assigneeId) || null}
          location={locations.find((l) => l.id === adminZaloTarget.locationId) || null}
          equipment={adminZaloTarget.equipmentId ? equipmentList.find((e) => e.id === adminZaloTarget.equipmentId) || null : null}
          type="assign"
          onSuccessToast={(msg) => addToast('success', msg)}
          onErrorToast={(msg) => addToast('error', msg)}
        />
      )}

      {/* Web Push Notification Settings Modal */}
      <NotificationSettingsModal
        isOpen={isNotificationSettingsOpen}
        onClose={() => setIsNotificationSettingsOpen(false)}
        onToast={(type, msg) => addToast(type, msg)}
      />
    </div>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <MainApp />
    </AuthProvider>
  );
}
