import React, { useState, useEffect, useRef } from 'react';
import {
  Database,
  Shield,
  Copy,
  Check,
  Sparkles,
  Server,
  Key,
  Info,
  CheckCircle2,
  RefreshCw,
  Building2,
  Upload,
  X,
  Phone,
  Mail,
  MapPin,
  FileText,
  Globe,
  Link2,
  XCircle,
  Loader2,
  AlertTriangle,
  Share2,
  RotateCcw,
  SlidersHorizontal,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { seedSampleData } from '../../services/sampleData';
import {
  AdminKtSummaryConfig,
  CompanySettings,
  DEFAULT_PUBLIC_BASE_URL,
  KT_SUMMARY_METRIC_ITEMS,
  KtSummaryMetricKey,
  KtSummaryMetricsConfig,
  LocationItem,
  MaintenancePlan,
  UserProfile,
  WorkOrder,
} from '../../types';
import { doc, setDoc, onSnapshot } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, reportDatabaseError } from '../../services/firebase';
import { compressImage } from '../../utils/imageCompressor';
import {
  forceSyncKtSummaryNow,
  initializeKtSummary,
  regenerateKtSummaryDocId,
  resolveEnabledMetrics,
  saveKtSummaryEnabledMetrics,
} from '../../services/ktSummaryService';
import {
  WORK_ORDER_CODE_TYPES,
  WorkOrderCodeType,
  RecalcWorkOrderCounterResult,
  recalcCounterAfterDelete,
  resolveYearMonthHoChiMinh,
} from '../../services/workOrderCodeService';

interface SettingsViewProps {
  workOrders?: WorkOrder[];
  locations?: LocationItem[];
  maintenancePlans?: MaintenancePlan[];
  users?: UserProfile[];
  ktSummaryConfig?: AdminKtSummaryConfig | null;
  onSuccessToast: (msg: string) => void;
  onError: (msg: string) => void;
  onRefreshAll: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  workOrders = [],
  locations = [],
  maintenancePlans = [],
  users = [],
  ktSummaryConfig = null,
  onSuccessToast,
  onError,
  onRefreshAll,
}) => {
  const { userProfile, isAdmin } = useAuth();
  const [isSeeding, setIsSeeding] = useState(false);
  const [copiedRules, setCopiedRules] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Company Information State
  const [companyName, setCompanyName] = useState('BAN QUẢN LÝ KỸ THUẬT TÒA NHÀ');
  const [address, setAddress] = useState('Tầng B1, Tòa nhà Trung tâm Điều hành');
  const [phone, setPhone] = useState('024 3888 9999');
  const [email, setEmail] = useState('kythuat@toanha.vn');
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [publicBaseUrl, setPublicBaseUrl] = useState<string>(DEFAULT_PUBLIC_BASE_URL);
  const [isSavingCompany, setIsSavingCompany] = useState(false);
  const [isCompressingLogo, setIsCompressingLogo] = useState(false);

  // Server Firestore ADC diagnostic state (Admin only)
  const [isTestingServerFirestore, setIsTestingServerFirestore] = useState(false);
  const [serverDiagError, setServerDiagError] = useState<string | null>(null);
  const [serverDiagResult, setServerDiagResult] = useState<{
    ok: boolean;
    projectId: string;
    databaseId: string;
    checkedAt: string;
    steps: Array<{
      step: 'a' | 'b' | 'c' | 'd';
      title: string;
      status: 'success' | 'error' | 'info';
      message: string;
      details?: Record<string, any>;
    }>;
  } | null>(null);

  // KT-CSVC Summary Sync State (Admin only)
  const [ktMetrics, setKtMetrics] = useState<KtSummaryMetricsConfig>(() =>
    resolveEnabledMetrics(ktSummaryConfig?.enabledMetrics)
  );
  const [isKtInitializing, setIsKtInitializing] = useState(false);
  const [isKtSyncingNow, setIsKtSyncingNow] = useState(false);
  const [isKtRegenerating, setIsKtRegenerating] = useState(false);
  const [isKtSavingMetrics, setIsKtSavingMetrics] = useState(false);
  const [showRegenerateConfirm, setShowRegenerateConfirm] = useState(false);
  const [copiedKtDocId, setCopiedKtDocId] = useState(false);
  const [regeneratedNotice, setRegeneratedNotice] = useState(false);

  // Work Order Code Counter Sync State (Admin only)
  const [counterSyncMonth, setCounterSyncMonth] = useState<string>(() => {
    const { year, month } = resolveYearMonthHoChiMinh(new Date());
    return `${year}-${month}`;
  });
  const [isSyncingCounters, setIsSyncingCounters] = useState(false);
  const [counterSyncResults, setCounterSyncResults] = useState<
    Array<{
      type: WorkOrderCodeType;
      ok: boolean;
      result?: RecalcWorkOrderCounterResult;
      error?: string;
    }> | null
  >(null);

  useEffect(() => {
    setKtMetrics(resolveEnabledMetrics(ktSummaryConfig?.enabledMetrics));
  }, [ktSummaryConfig?.enabledMetrics]);

  // Load existing company profile with realtime listener and connection error reporting
  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'systemSettings', 'companyProfile'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as CompanySettings;
          if (data.companyName) setCompanyName(data.companyName);
          if (data.address) setAddress(data.address);
          if (data.phone) setPhone(data.phone);
          if (data.email) setEmail(data.email);
          if (data.logoUrl !== undefined) setLogoUrl(data.logoUrl);
          if (data.publicBaseUrl) setPublicBaseUrl(data.publicBaseUrl);
        }
      },
      (err) => {
        reportDatabaseError(err, 'Tải hồ sơ doanh nghiệp (Settings)');
      }
    );

    return () => unsub();
  }, []);

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      setIsCompressingLogo(true);
      const res = await compressImage(file);
      setLogoUrl(res.dataUrl);
      onSuccessToast('Đã tải ảnh logo công ty');
    } catch (err) {
      console.error(err);
      onError('Không thể nén ảnh logo');
    } finally {
      setIsCompressingLogo(false);
    }
  };

  const handleSaveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới có quyền cập nhật thông tin doanh nghiệp');
      return;
    }

    try {
      setIsSavingCompany(true);

      // Normalize publicBaseUrl
      let normalizedBaseUrl = publicBaseUrl.trim();
      if (normalizedBaseUrl) {
        if (!normalizedBaseUrl.startsWith('http://') && !normalizedBaseUrl.startsWith('https://')) {
          normalizedBaseUrl = `https://${normalizedBaseUrl}`;
        }
        normalizedBaseUrl = normalizedBaseUrl.replace(/\/+$/, '');
      } else {
        normalizedBaseUrl = DEFAULT_PUBLIC_BASE_URL;
      }

      const companyData: CompanySettings = {
        companyName: companyName.trim() || 'HỆ THỐNG QUẢN LÝ BẢO TRÌ & KỸ THUẬT',
        address: address.trim(),
        phone: phone.trim(),
        email: email.trim(),
        logoUrl: logoUrl || null,
        publicBaseUrl: normalizedBaseUrl,
      };

      await setDoc(doc(db, 'systemSettings', 'companyProfile'), companyData);
      setPublicBaseUrl(normalizedBaseUrl);
      onSuccessToast('Đã lưu thông tin doanh nghiệp và địa chỉ chính thức thành công!');
    } catch (err) {
      console.error(err);
      handleFirestoreError(err, OperationType.WRITE, 'systemSettings/companyProfile');
      onError('Không thể lưu thông tin doanh nghiệp');
    } finally {
      setIsSavingCompany(false);
    }
  };

  const handleCopyRules = () => {
    navigator.clipboard.writeText(securityRulesCode);
    setCopiedRules(true);
    setTimeout(() => setCopiedRules(false), 2500);
    onSuccessToast('Đã sao chép Firestore Security Rules vào clipboard!');
  };

  const handleSeedData = async () => {
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới có quyền khởi tạo dữ liệu mẫu');
      return;
    }

    try {
      setIsSeeding(true);
      await seedSampleData(userProfile?.uid || 'admin', userProfile?.displayName || 'Quản trị viên');
      onSuccessToast('Khởi tạo bộ dữ liệu mẫu thành công!');
      onRefreshAll();
    } catch (err) {
      console.error(err);
      onError('Lỗi khi nạp dữ liệu mẫu');
    } finally {
      setIsSeeding(false);
    }
  };

  const handleSyncWorkOrderCounters = async () => {
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới có quyền đồng bộ bộ đếm mã công việc.');
      return;
    }
    const ymMatch = /^(\d{4})-(\d{2})$/.exec(counterSyncMonth.trim());
    if (!ymMatch) {
      onError('Vui lòng chọn tháng/năm hợp lệ.');
      return;
    }
    const [, year, month] = ymMatch;

    try {
      setIsSyncingCounters(true);
      const results: Array<{
        type: WorkOrderCodeType;
        ok: boolean;
        result?: RecalcWorkOrderCounterResult;
        error?: string;
      }> = [];

      for (const codeType of WORK_ORDER_CODE_TYPES) {
        try {
          const res = await recalcCounterAfterDelete(codeType, year, month);
          results.push({ type: codeType, ok: true, result: res });
        } catch (err: any) {
          console.error(
            `[WorkOrderCode] Lỗi đồng bộ bộ đếm ${codeType}_${year}-${month}:`,
            err
          );
          results.push({
            type: codeType,
            ok: false,
            error: err?.message || 'Không thể đồng bộ bộ đếm',
          });
        }
      }

      setCounterSyncResults(results);
      const hasError = results.some((r) => !r.ok);
      if (hasError) {
        onError('Một số bộ đếm chưa cập nhật được, xem chi tiết kết quả bên dưới.');
      } else {
        onSuccessToast(`Đã đồng bộ bộ đếm mã công việc tháng ${month}/${year}.`);
      }
    } finally {
      setIsSyncingCounters(false);
    }
  };

  const handleTestServerFirestore = async () => {
    if (!isAdmin) {
      onError('Chỉ Quản trị viên mới có quyền thực hiện kiểm tra này.');
      return;
    }
    const currentUser = auth.currentUser;
    if (!currentUser) {
      onError('Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.');
      return;
    }

    try {
      setIsTestingServerFirestore(true);
      setServerDiagError(null);
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/diag/server-firestore', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error || `Lỗi kiểm tra (${res.status})`;
        setServerDiagError(msg);
        setServerDiagResult(null);
        onError(msg);
        return;
      }
      setServerDiagResult(json);
    } catch (err: any) {
      const msg = err?.message || 'Không thể kết nối máy chủ để kiểm tra.';
      setServerDiagError(msg);
      setServerDiagResult(null);
      onError(msg);
    } finally {
      setIsTestingServerFirestore(false);
    }
  };

  const handleInitializeKtSummary = async () => {
    if (!isAdmin || userProfile?.role !== 'admin') {
      onError('Chỉ Quản trị viên mới có quyền khởi tạo đồng bộ.');
      return;
    }
    try {
      setIsKtInitializing(true);
      setRegeneratedNotice(false);
      const res = await initializeKtSummary({
        workOrders,
        locations,
        maintenancePlans,
        users,
        enabledMetrics: ktMetrics,
      });
      onSuccessToast(`Đã khởi tạo và đồng bộ số liệu lúc ${res.syncedAtText}`);
    } catch (err: any) {
      onError(err?.message || 'Không thể khởi tạo đồng bộ KT-CSVC. Vui lòng kiểm tra Security Rules.');
    } finally {
      setIsKtInitializing(false);
    }
  };

  const handleSyncKtSummaryNow = async () => {
    if (!isAdmin || userProfile?.role !== 'admin') {
      onError('Chỉ Quản trị viên mới có quyền cập nhật số liệu tổng hợp.');
      return;
    }
    try {
      setIsKtSyncingNow(true);
      const res = await forceSyncKtSummaryNow({
        workOrders,
        locations,
        maintenancePlans,
        users,
        enabledMetrics: ktMetrics,
        configOverride: ktSummaryConfig,
      });
      onSuccessToast(`Đã cập nhật số liệu tổng hợp lúc ${res.syncedAtText}`);
    } catch (err: any) {
      onError(err?.message || 'Không thể cập nhật số liệu KT-CSVC.');
    } finally {
      setIsKtSyncingNow(false);
    }
  };

  const handleCopyKtDocId = async () => {
    const docId = ktSummaryConfig?.summaryDocId;
    if (!docId || !isAdmin) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(docId);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = docId;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopiedKtDocId(true);
      setTimeout(() => setCopiedKtDocId(false), 2500);
      onSuccessToast('Đã sao chép Mã tài liệu tổng hợp!');
    } catch {
      onError('Không thể sao chép tự động, vui lòng bôi đen để chép thủ công.');
    }
  };

  const handleConfirmRegenerateKtDocId = async () => {
    if (!isAdmin || userProfile?.role !== 'admin') {
      onError('Chỉ Quản trị viên mới có quyền tạo lại mã.');
      return;
    }
    try {
      setIsKtRegenerating(true);
      const res = await regenerateKtSummaryDocId({
        workOrders,
        locations,
        maintenancePlans,
        users,
      });
      setShowRegenerateConfirm(false);
      setRegeneratedNotice(true);
      onSuccessToast(
        `Đã tạo mã mới lúc ${res.syncedAtText}. Phải cập nhật lại Secret KT_SUMMARY_DOC_ID và báo người quản lý web KT-CSVC.`
      );
    } catch (err: any) {
      onError(err?.message || 'Không thể tạo lại mã tài liệu tổng hợp.');
    } finally {
      setIsKtRegenerating(false);
    }
  };

  const handleToggleKtMetric = async (key: KtSummaryMetricKey) => {
    if (!isAdmin || userProfile?.role !== 'admin') return;
    const nextMetrics: KtSummaryMetricsConfig = {
      ...ktMetrics,
      [key]: !ktMetrics[key],
    };
    setKtMetrics(nextMetrics);
    try {
      setIsKtSavingMetrics(true);
      await saveKtSummaryEnabledMetrics(nextMetrics);
      onSuccessToast('Đã lưu cấu hình chỉ số (áp dụng cho lần cập nhật kế tiếp).');
    } catch (err: any) {
      setKtMetrics(ktMetrics);
      onError(err?.message || 'Không thể lưu cấu hình chỉ số.');
    } finally {
      setIsKtSavingMetrics(false);
    }
  };

  const securityRulesCode = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function isSignedIn() { return request.auth != null; }
    function isAdmin() { return isSignedIn() && (request.auth.token.email == "${userProfile?.email || 'admin@gmail.com'}" || get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'admin'); }
    function isTechnician() { return isSignedIn() && (isAdmin() || get(/databases/$(database)/documents/users/$(request.auth.uid)).data.role == 'technician'); }

    match /{document=**} { allow read, write: if false; }
    match /users/{userId} { allow read: if isSignedIn(); allow write: if isAdmin() || (isSignedIn() && request.auth.uid == userId); }
    match /locations/{id} { allow read: if isSignedIn(); allow write: if isAdmin(); }
    match /equipment/{id} { allow read: if isSignedIn(); allow write: if isAdmin(); }
    match /workOrders/{id} { allow read: if isSignedIn(); allow write: if isSignedIn(); }
    match /workOrderPhotos/{id} { allow read: if isTechnician() || isAdmin() || isViewer() || ('workOrderId' in resource.data && requesterCanSeeWorkOrder(resource.data.workOrderId)); }
    match /workOrderComments/{id} { allow read: if isTechnician() || isAdmin() || isViewer() || ('workOrderId' in resource.data && requesterCanSeeWorkOrder(resource.data.workOrderId)); allow write: if isAdmin() || (isSignedIn() && !isOrderFinished(resource.data.workOrderId)); }
    match /workOrderHistory/{id} { allow read: if isTechnician() || isAdmin() || isViewer() || ('workOrderId' in resource.data && requesterCanSeeWorkOrder(resource.data.workOrderId)); }
    match /inventoryItems/{id} { allow read, write: if isTechnician() || isAdmin(); }
    match /inventoryTransactions/{id} { allow read, write: if isTechnician() || isAdmin(); }
    match /workOrderMaterials/{id} { allow read, write: if isTechnician() || isAdmin(); }
    match /maintenancePlans/{id} { allow read: if isTechnician() || isAdmin(); allow write: if isAdmin(); }
    match /maintenanceLogs/{id} { allow read: if isSignedIn(); allow write: if isTechnician() || isAdmin(); }
    match /costEntries/{id} { allow read, write: if isAdmin(); }
    match /electricalAssets/{id} { allow read: if isSignedIn(); allow write: if isAdmin(); }
    match /meterReadings/{id} { allow read: if isSignedIn(); allow write: if isTechnician() || isAdmin(); }
    match /electricalChecks/{id} { allow read: if isSignedIn(); allow write: if isTechnician() || isAdmin(); }
    match /systemSettings/{id} { allow read: if isSignedIn(); allow write: if isAdmin(); }
  }
}`;

  return (
    <div className="space-y-6 max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6">
      {/* Title */}
      <div>
        <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
          Cài đặt Hệ thống & Doanh nghiệp
        </h1>
        <p className="text-xs sm:text-sm text-slate-500">
          Cấu hình thông tin doanh nghiệp in báo cáo PDF, kết nối đám mây và quy tắc an toàn
        </p>
      </div>

      {/* MODULE D: THÔNG TIN DOANH NGHIỆP IN HEADER PDF */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-blue-600 text-white rounded-2xl shadow-xs">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Thông tin doanh nghiệp (Tự động đưa vào tiêu đề PDF)
              </h3>
              <p className="text-xs text-slate-500">
                Hiển thị trên phần đầu của mọi báo cáo xuất file PDF và bảng kê Excel
              </p>
            </div>
          </div>
          <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-full border border-blue-100">
            Module Báo cáo
          </span>
        </div>

        <form onSubmit={handleSaveCompany} className="space-y-4">
          <div className="flex flex-col sm:flex-row items-center gap-5 p-4 bg-slate-50 rounded-2xl border border-slate-200">
            <div className="relative group shrink-0">
              {logoUrl ? (
                <div className="w-20 h-20 rounded-2xl border-2 border-white shadow-md overflow-hidden bg-white flex items-center justify-center p-1">
                  <img src={logoUrl} alt="Logo công ty" className="max-w-full max-h-full object-contain" />
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setLogoUrl(null)}
                      className="absolute -top-1.5 -right-1.5 p-1 bg-rose-600 hover:bg-rose-700 text-white rounded-full shadow-md"
                      title="Xóa logo"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ) : (
                <div className="w-20 h-20 rounded-2xl border-2 border-dashed border-slate-300 bg-white flex flex-col items-center justify-center text-slate-400">
                  <Building2 className="w-7 h-7 mb-1" />
                  <span className="text-[10px] font-bold">Chưa có logo</span>
                </div>
              )}
            </div>

            <div className="flex-1 min-w-0 text-center sm:text-left">
              <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 mb-1">
                Logo nhận diện thương hiệu
              </h4>
              <p className="text-xs text-slate-500 mb-2.5">
                Định dạng PNG, JPG. Ảnh được tự động chèn vào góc trái của trang bìa và đầu mỗi trang file PDF.
              </p>
              {isAdmin && (
                <>
                  <input
                    type="file"
                    ref={fileInputRef}
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={isCompressingLogo}
                    className="px-3.5 py-1.5 bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 rounded-xl text-xs font-bold shadow-2xs inline-flex items-center gap-1.5 transition-all"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{isCompressingLogo ? 'Đang nén ảnh...' : 'Tải lên logo công ty'}</span>
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Tên công ty / Ban quản lý tòa nhà *
              </label>
              <input
                type="text"
                required
                disabled={!isAdmin}
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
                placeholder="VD: CÔNG TY CP QUẢN LÝ TÒA NHÀ ABC"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-semibold focus:ring-2 focus:ring-blue-500 bg-white disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <MapPin className="w-3.5 h-3.5 text-blue-500" />
                <span>Địa chỉ trụ sở / Tòa nhà</span>
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="VD: Số 123 Đường Trần Phú, Quận Ba Đình, Hà Nội"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:ring-2 focus:ring-blue-500 bg-white disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Phone className="w-3.5 h-3.5 text-blue-500" />
                <span>Số điện thoại liên hệ / Hotline kỹ thuật</span>
              </label>
              <input
                type="text"
                disabled={!isAdmin}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="VD: 024 3888 9999 / 0988 123 456"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:ring-2 focus:ring-blue-500 bg-white disabled:bg-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1 flex items-center gap-1">
                <Mail className="w-3.5 h-3.5 text-blue-500" />
                <span>Email tiếp nhận thông tin</span>
              </label>
              <input
                type="email"
                disabled={!isAdmin}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="VD: kythuat@toanha.vn"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:ring-2 focus:ring-blue-500 bg-white disabled:bg-slate-100"
              />
            </div>
          </div>

          {/* Requirement 2: Địa chỉ chính thức của ứng dụng (publicBaseUrl) */}
          <div className="pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
              <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                <Globe className="w-4 h-4 text-indigo-600" />
                <span>Địa chỉ chính thức của ứng dụng (URL công khai) *</span>
              </label>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setPublicBaseUrl(DEFAULT_PUBLIC_BASE_URL)}
                  className="text-[11px] font-bold text-blue-600 hover:text-blue-800 hover:underline flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Dùng địa chỉ đã xuất bản mặc định</span>
                </button>
              )}
            </div>
            <div className="relative">
              <Link2 className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="url"
                required
                disabled={!isAdmin}
                value={publicBaseUrl}
                onChange={(e) => setPublicBaseUrl(e.target.value)}
                placeholder="https://..."
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-mono font-medium focus:ring-2 focus:ring-indigo-500 bg-white disabled:bg-slate-100"
              />
            </div>
            <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
              MỌI liên kết chia sẻ công việc (qua Zalo, Google Calendar, PDF, Drive) sẽ luôn gắn với địa chỉ này để nhân viên và kỹ thuật viên mở trực tiếp trên điện thoại mà không gặp lỗi 404. Hệ thống không sử dụng địa chỉ tạm thời của tab trình duyệt đang mở.
            </p>
          </div>

          {isAdmin && (
            <div className="flex justify-end pt-2">
              <button
                type="submit"
                disabled={isSavingCompany}
                className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-95 text-white text-xs font-bold shadow-xs transition-all flex items-center gap-2 disabled:opacity-50"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{isSavingCompany ? 'Đang lưu...' : 'Lưu thông tin doanh nghiệp'}</span>
              </button>
            </div>
          )}
        </form>
      </div>

      {/* Server-side Firestore ADC Diagnostic Card (Admin Only) */}
      {isAdmin && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-indigo-100 text-indigo-700 rounded-2xl shrink-0">
                <Server className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Kiểm tra kết nối máy chủ - Firestore
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Thử khả năng máy chủ Express tự đọc Firestore bằng quyền riêng (Application Default Credentials), không dùng token người dùng và không ghi dữ liệu.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleTestServerFirestore}
              disabled={isTestingServerFirestore}
              className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 shrink-0 cursor-pointer"
            >
              {isTestingServerFirestore ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang kiểm tra...</span>
                </>
              ) : (
                <>
                  <Server className="w-4 h-4" />
                  <span>Kiểm tra kết nối máy chủ - Firestore</span>
                </>
              )}
            </button>
          </div>

          {serverDiagError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-center gap-2 font-medium">
              <XCircle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{serverDiagError}</span>
            </div>
          )}

          {serverDiagResult && (
            <div className="space-y-3 pt-2 border-t border-slate-100">
              <div
                className={`p-3 rounded-2xl border text-xs flex items-center justify-between gap-2 flex-wrap ${
                  serverDiagResult.ok
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-amber-50 border-amber-200 text-amber-900'
                }`}
              >
                <div className="flex items-center gap-2 font-bold">
                  {serverDiagResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  )}
                  <span>
                    {serverDiagResult.ok
                      ? 'Máy chủ TỰ ĐỌC ĐƯỢC Firestore bằng quyền riêng (ADC).'
                      : 'Máy chủ CHƯA TỰ ĐỌC ĐƯỢC Firestore bằng quyền riêng (ADC).'}
                  </span>
                </div>
                <span className="font-mono text-[11px] opacity-80">
                  DB: {serverDiagResult.databaseId}
                </span>
              </div>

              <div className="space-y-2">
                {serverDiagResult.steps.map((s) => (
                  <div
                    key={s.step}
                    className={`p-3 rounded-2xl border text-xs space-y-1.5 ${
                      s.status === 'success'
                        ? 'bg-emerald-50/40 border-emerald-200 text-slate-800'
                        : s.status === 'error'
                        ? 'bg-rose-50/60 border-rose-200 text-rose-950'
                        : 'bg-slate-50 border-slate-200 text-slate-800'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <span
                        className={`font-black text-sm leading-none mt-0.5 shrink-0 ${
                          s.status === 'success'
                            ? 'text-emerald-600'
                            : s.status === 'error'
                            ? 'text-rose-600'
                            : 'text-indigo-600'
                        }`}
                      >
                        {s.status === 'success' ? '✓' : s.status === 'error' ? '✗' : 'ℹ'}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-slate-900">
                          Bước {s.step}: {s.title}
                        </div>
                        <div className="text-slate-600 mt-0.5 break-words">{s.message}</div>

                        {s.details?.envVarsPresence && (
                          <div className="mt-2 p-2.5 rounded-xl bg-white border border-slate-200 space-y-1.5">
                            <div className="text-[11px] font-bold text-slate-700">
                              Biến môi trường (chỉ báo tồn tại có/không):
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 font-mono text-[11px]">
                              {Object.entries(s.details.envVarsPresence).map(([envKey, val]) => (
                                <div key={envKey} className="flex items-center justify-between gap-2 px-2 py-0.5 rounded bg-slate-50">
                                  <span className="truncate text-slate-700">{envKey}</span>
                                  <span
                                    className={`font-bold shrink-0 ${
                                      val === 'có' ? 'text-emerald-700' : 'text-slate-400'
                                    }`}
                                  >
                                    {String(val)}
                                  </span>
                                </div>
                              ))}
                            </div>
                            <div className="text-[11px] text-slate-700 pt-1 border-t border-slate-100 flex flex-wrap gap-x-4 gap-y-1">
                              <span>
                                <strong>Metadata server Google:</strong>{' '}
                                {s.details.metadataServerStatus}
                              </span>
                              <span>
                                <strong>Tài khoản dịch vụ mặc định:</strong>{' '}
                                {s.details.defaultServiceAccountAvailable}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Đồng bộ sang web KT-CSVC (Chỉ Admin) */}
      {isAdmin && userProfile?.role === 'admin' && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-teal-600 text-white rounded-2xl shadow-xs shrink-0">
                <Share2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Đồng bộ sang web KT-CSVC
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tự động tổng hợp số liệu kỹ thuật theo từng cơ sở (không gồm chi phí và thông tin cá nhân) để trang Giám đốc Vận hành đọc trực tiếp.
                </p>
              </div>
            </div>
            <span className="text-[11px] font-bold text-teal-700 bg-teal-50 px-2.5 py-1 rounded-full border border-teal-100 self-start sm:self-center shrink-0">
              Chỉ Admin
            </span>
          </div>

          {regeneratedNotice && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex items-start gap-2.5 font-semibold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                Nếu bấm Tạo lại mã, phải cập nhật lại Secret KT_SUMMARY_DOC_ID và báo người quản lý web KT-CSVC. Mã cũ đã bị xóa và không còn đọc được nữa.
              </span>
            </div>
          )}

          {!ktSummaryConfig?.summaryDocId ? (
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-xs font-bold text-slate-800">
                  Chưa khởi tạo tài liệu tổng hợp
                </div>
                <p className="text-xs text-slate-500">
                  Bấm <strong>Khởi tạo</strong> để tạo một mã tài liệu ngẫu nhiên 32 ký tự và ghi bảng số liệu tổng hợp đầu tiên.
                </p>
              </div>
              <button
                type="button"
                onClick={handleInitializeKtSummary}
                disabled={isKtInitializing}
                className="px-4 py-2.5 bg-teal-600 hover:bg-teal-700 active:scale-95 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center justify-center gap-2 disabled:opacity-50 shrink-0 cursor-pointer"
              >
                {isKtInitializing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang khởi tạo...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Khởi tạo</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-700">
                    Mã tài liệu (chỉ cung cấp cho trang KT-CSVC):
                  </span>
                  <span className="text-[11px] font-medium text-slate-500">
                    Cập nhật lúc:{' '}
                    <strong className="text-slate-800">
                      {ktSummaryConfig.lastSyncedAtText || 'Chưa cập nhật'}
                    </strong>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <code className="flex-1 px-3 py-2.5 rounded-xl bg-white border border-slate-200 font-mono text-xs text-slate-900 select-all break-all">
                    {ktSummaryConfig.summaryDocId}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyKtDocId}
                    className="px-3.5 py-2.5 bg-slate-900 hover:bg-slate-800 active:scale-95 text-white rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    {copiedKtDocId ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-400" />
                        <span>Đã chép</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-4 h-4" />
                        <span>Sao chép</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <p className="text-[11px] text-slate-500">
                    Hệ thống tự động đồng bộ tối đa 1 lần mỗi 10 phút khi Admin mở app và số liệu có thay đổi.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSyncKtSummaryNow}
                      disabled={isKtSyncingNow || isKtRegenerating}
                      className="px-3.5 py-2 bg-teal-600 hover:bg-teal-700 active:scale-95 text-white rounded-xl text-xs font-bold shadow-xs transition-all inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      {isKtSyncingNow ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5" />
                      )}
                      <span>{isKtSyncingNow ? 'Đang cập nhật...' : 'Cập nhật ngay'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setShowRegenerateConfirm(true)}
                      disabled={isKtSyncingNow || isKtRegenerating}
                      className="px-3.5 py-2 bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 active:scale-95 rounded-xl text-xs font-bold transition-all inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Tạo lại mã</span>
                    </button>
                  </div>
                </div>

                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 font-medium flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    Nếu bấm Tạo lại mã, phải cập nhật lại Secret KT_SUMMARY_DOC_ID và báo người quản lý web KT-CSVC.
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Chọn chỉ số hiển thị trong thẻ */}
          <div className="pt-2 border-t border-slate-100 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-teal-600" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Chỉ số hiển thị trong thẻ (áp dụng cho lần cập nhật kế tiếp)
                </h4>
              </div>
              {isKtSavingMetrics && (
                <span className="text-[11px] text-teal-600 font-semibold flex items-center gap-1">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Đang lưu...
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {KT_SUMMARY_METRIC_ITEMS.map((item) => {
                const checked = ktMetrics[item.key];
                return (
                  <label
                    key={item.key}
                    className={`flex items-start gap-2.5 p-3 rounded-2xl border text-xs cursor-pointer transition-colors ${
                      checked
                        ? 'bg-teal-50/50 border-teal-200 text-slate-900'
                        : 'bg-slate-50 border-slate-200 text-slate-500'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => handleToggleKtMetric(item.key)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500 cursor-pointer"
                    />
                    <div className="min-w-0">
                      <div className="font-bold leading-snug">{item.label}</div>
                      <div className="text-[11px] opacity-80 mt-0.5">{item.description}</div>
                    </div>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Modal xác nhận Tạo lại mã tài liệu KT-CSVC */}
      {showRegenerateConfirm && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 max-w-md w-full p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-700 rounded-2xl shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-base font-black text-slate-900">
                  Xác nhận tạo lại Mã tài liệu?
                </h4>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Hệ thống sẽ sinh một mã ngẫu nhiên mới 32 ký tự và <strong>xóa tài liệu cũ</strong>. Trang web KT-CSVC đang dùng mã cũ sẽ không đọc được nữa.
                </p>
                <p className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 mt-2.5">
                  Nếu bấm Tạo lại mã, phải cập nhật lại Secret KT_SUMMARY_DOC_ID và báo người quản lý web KT-CSVC.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowRegenerateConfirm(false)}
                disabled={isKtRegenerating}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="button"
                onClick={handleConfirmRegenerateKtDocId}
                disabled={isKtRegenerating}
                className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                {isKtRegenerating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isKtRegenerating ? 'Đang tạo lại...' : 'Xác nhận tạo lại mã'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bộ đếm mã công việc (Chỉ Admin) */}
      {isAdmin && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-blue-600 text-white rounded-2xl shadow-xs shrink-0">
                <RefreshCw className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Bộ đếm mã công việc
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Kiểm tra số thứ tự lớn nhất còn lại của 4 loại mã (CV, BD, AT, SC-DIEN) trong tháng và giảm bộ đếm nếu đang cao hơn.
                </p>
              </div>
            </div>
            <span className="text-[11px] font-bold text-blue-700 bg-blue-50 px-2.5 py-1 rounded-full border border-blue-100 self-start sm:self-center shrink-0">
              Chỉ Admin
            </span>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="w-full sm:w-52">
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Tháng / Năm
              </label>
              <input
                type="month"
                value={counterSyncMonth}
                onChange={(e) => setCounterSyncMonth(e.target.value)}
                disabled={isSyncingCounters}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono font-bold text-slate-900 focus:ring-2 focus:ring-blue-500 disabled:opacity-50"
              />
            </div>

            <button
              type="button"
              onClick={handleSyncWorkOrderCounters}
              disabled={isSyncingCounters || !counterSyncMonth}
              className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white rounded-xl text-xs font-bold shadow-xs transition-all inline-flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {isSyncingCounters ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Đang đồng bộ...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Đồng bộ bộ đếm mã</span>
                </>
              )}
            </button>
          </div>

          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Chỉ giảm bộ đếm khi đã xóa việc có số lớn nhất; các số ở giữa bị xóa vẫn thủng, dùng Hủy việc thay vì xóa với dữ liệu thật.
            </span>
          </div>

          {counterSyncResults && (
            <div className="space-y-2 pt-1">
              <div className="text-xs font-bold text-slate-700">Kết quả đồng bộ:</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {counterSyncResults.map((item) => {
                  const res = item.result;
                  let lineText = '';
                  if (!item.ok) {
                    lineText = `${item.type}: Lỗi — ${item.error || 'Chưa cập nhật được'}`;
                  } else if (!res?.exists) {
                    lineText = `${item.type}: chưa có bộ đếm tháng ${res?.month}/${res?.year} (số lớn nhất còn lại ${res?.maxRemainingSeq ?? 0})`;
                  } else if (res.updated) {
                    lineText = `${item.type}: bộ đếm ${res.previousSeq} → ${res.newSeq} (số lớn nhất còn lại ${res.maxRemainingSeq})`;
                  } else {
                    lineText = `${item.type}: bộ đếm ${res.previousSeq} → ${res.newSeq} (không đổi, số lớn nhất còn lại ${res.maxRemainingSeq})`;
                  }

                  return (
                    <div
                      key={item.type}
                      className={`p-3 rounded-2xl border text-xs font-medium flex items-start gap-2 ${
                        !item.ok
                          ? 'bg-rose-50 border-rose-200 text-rose-800'
                          : res?.updated
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-slate-50 border-slate-200 text-slate-700'
                      }`}
                    >
                      {!item.ok ? (
                        <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      ) : res?.updated ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      ) : (
                        <Info className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <span className="break-words">{lineText}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Database Seeding Card */}
      {isAdmin && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2.5 bg-amber-100 text-amber-700 rounded-2xl">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Dữ liệu mẫu khởi tạo (Sample Data)
                </h3>
                <p className="text-xs text-slate-500">
                  Nạp nhanh danh mục vị trí, thiết bị và vật tư chuẩn để thử nghiệm hệ thống
                </p>
              </div>
            </div>

            <button
              onClick={handleSeedData}
              disabled={isSeeding}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-2 disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              <span>{isSeeding ? 'Đang nạp...' : 'Nạp dữ liệu mẫu'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Firestore Security Rules Card */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 sm:p-6 space-y-4 shadow-xs">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Shield className="w-5 h-5 text-indigo-600" />
              <span>Firestore Security Rules (Quy tắc bảo mật & Phân quyền)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Quy tắc kiểm soát truy cập theo vai trò (RBAC) cho người dùng, thiết bị, vị trí và công việc
            </p>
          </div>

          <button
            onClick={handleCopyRules}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold shadow-xs transition-colors shrink-0"
          >
            {copiedRules ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span>Đã sao chép!</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Sao chép quy tắc</span>
              </>
            )}
          </button>
        </div>

        <div className="relative">
          <pre className="p-4 bg-slate-950 text-slate-200 rounded-2xl text-xs font-mono overflow-x-auto max-h-96 leading-relaxed border border-slate-800">
            <code>{securityRulesCode}</code>
          </pre>
        </div>
      </div>
    </div>
  );
};
