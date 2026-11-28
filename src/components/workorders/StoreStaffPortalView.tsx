import React, { useState, useMemo, useRef } from 'react';
import {
  PlusCircle,
  ClipboardList,
  Store,
  AlertTriangle,
  Camera,
  Video,
  X,
  Send,
  Loader2,
  CheckCircle2,
  Share2,
  Search,
  Clock,
  User,
  Wrench,
  ChevronRight,
} from 'lucide-react';
import {
  WorkOrder,
  WorkOrderPriority,
  LocationItem,
  EquipmentItem,
} from '../../types';
import { useAuth } from '../../context/AuthContext';
import { collection, addDoc } from 'firebase/firestore';
import { db } from '../../services/firebase';
import {
  generateNextWorkOrderCode,
  WORK_ORDER_CODE_ERROR_MESSAGE,
} from '../../services/workOrderCodeService';
import { compressImage } from '../../utils/imageCompressor';
import {
  uploadWorkOrderVideo,
  formatVideoSize,
  MAX_VIDEO_SIZE_BYTES,
  MAX_VIDEOS_PER_PHASE,
  resolveVideoMimeType,
  VideoUploadProgress,
} from '../../services/videoUploadService';
import { triggerPushNotification } from '../../services/pushNotificationService';
import { formatDateTime, getFriendlyErrorMessage } from '../../utils/formatters';
import { ZaloShareModal } from './ZaloShareModal';
import {
  StoreStaffOrderDetailModal,
  getStoreStaffStatusDisplay,
} from './StoreStaffOrderDetailModal';

export type StoreStaffSection = 'create' | 'list';

interface StoreStaffPortalViewProps {
  activeSection: StoreStaffSection;
  onSectionChange: (section: StoreStaffSection) => void;
  workOrders: WorkOrder[];
  locations: LocationItem[];
  equipmentList: EquipmentItem[];
  staffLocationId: string | null;
  isLoadingData: boolean;
  isDbLocked?: boolean;
  inspectedOrder: WorkOrder | null;
  onSelectOrder: (wo: WorkOrder | null) => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

const QUICK_SUGGESTIONS = [
  'Sửa máy lạnh chảy nước / không mát',
  'Thay bóng đèn hỏng / nhấp nháy',
  'Khắc phục ổ cắm / sự cố điện',
  'Sửa rò rỉ nước / bồn cầu / vòi nước',
  'Sửa cửa kính / bản lề / ổ khóa',
  'Kiểm tra thiết bị / máy móc hỏng',
];

export const StoreStaffPortalView: React.FC<StoreStaffPortalViewProps> = ({
  activeSection,
  onSectionChange,
  workOrders,
  locations,
  equipmentList,
  staffLocationId,
  isLoadingData,
  isDbLocked = false,
  inspectedOrder,
  onSelectOrder,
  onSuccessToast,
  onErrorToast,
}) => {
  const { currentUser, userProfile } = useAuth();

  // Fixed store details
  const staffLocation = useMemo(
    () => (staffLocationId ? locations.find((l) => l.id === staffLocationId) || null : null),
    [locations, staffLocationId]
  );

  const storeEquipment = useMemo(
    () =>
      staffLocationId
        ? equipmentList.filter((e) => e.locationId === staffLocationId && e.status !== 'retired')
        : [],
    [equipmentList, staffLocationId]
  );

  // Strictly own requests only
  const myRequests = useMemo(() => {
    if (!currentUser) return [];
    return workOrders.filter((w) => w.requesterId === currentUser.uid);
  }, [workOrders, currentUser]);

  // Keep inspected order synced with live Firestore updates
  const liveInspectedOrder = useMemo(() => {
    if (!inspectedOrder) return null;
    return myRequests.find((w) => w.id === inspectedOrder.id) || inspectedOrder;
  }, [inspectedOrder, myRequests]);

  // --- CREATE FORM STATE ---
  const [reportedByName, setReportedByName] = useState('');
  const [isUrgent, setIsUrgent] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [equipmentId, setEquipmentId] = useState('');
  const [priority, setPriority] = useState<WorkOrderPriority>('trung_binh');
  const [pendingPhotos, setPendingPhotos] = useState<Array<{ id: string; dataUrl: string; sizeInKb: number }>>([]);
  const [pendingVideos, setPendingVideos] = useState<File[]>([]);
  const [isCompressingPhoto, setIsCompressingPhoto] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitStepText, setSubmitStepText] = useState<string>('');
  const [videoUploadProgress, setVideoUploadProgress] = useState<VideoUploadProgress | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Recently submitted order for Zalo share CTA
  const [lastCreatedOrder, setLastCreatedOrder] = useState<WorkOrder | null>(null);
  const [zaloShareOrder, setZaloShareOrder] = useState<WorkOrder | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // --- LIST FILTER STATE ---
  const [searchTerm, setSearchTerm] = useState('');
  const [listFilter, setListFilter] = useState<'all' | 'pending_cht' | 'sent_tech' | 'done' | 'other'>('all');

  const filteredRequests = useMemo(() => {
    return myRequests.filter((wo) => {
      if (listFilter === 'pending_cht' && wo.status !== 'Chờ CHT xác nhận') return false;
      if (
        listFilter === 'sent_tech' &&
        !['Mới', 'Đã duyệt', 'Đang xử lý', 'Chờ vật tư', 'Chờ duyệt'].includes(wo.status)
      ) {
        return false;
      }
      if (listFilter === 'done' && wo.status !== 'Hoàn thành' && wo.status !== 'Đã đóng') return false;
      if (
        listFilter === 'other' &&
        !['Cửa hàng tự xử lý', 'Cửa hàng đang tự xử lý', 'Cửa hàng đã xử lý', 'Cửa hàng từ chối', 'Bị từ chối', 'Đã hủy'].includes(wo.status)
      ) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        return (
          (wo.code || '').toLowerCase().includes(q) ||
          (wo.title || '').toLowerCase().includes(q) ||
          (wo.reportedByName || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [myRequests, listFilter, searchTerm]);

  const handlePhotoFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setIsCompressingPhoto(true);
    try {
      const added: Array<{ id: string; dataUrl: string; sizeInKb: number }> = [];
      for (const file of Array.from(files)) {
        const res = await compressImage(file);
        added.push({
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          dataUrl: res.dataUrl,
          sizeInKb: res.sizeInKb,
        });
      }
      setPendingPhotos((prev) => [...prev, ...added].slice(0, 8));
    } catch (err) {
      onErrorToast(err instanceof Error ? err.message : 'Không thể xử lý ảnh. Vui lòng thử lại.');
    } finally {
      setIsCompressingPhoto(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
      if (cameraInputRef.current) cameraInputRef.current.value = '';
    }
  };

  const handleVideoFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const valid: File[] = [];
    for (const f of Array.from(files)) {
      if (!resolveVideoMimeType(f)) {
        onErrorToast(`Tệp "${f.name}" không phải định dạng video hợp lệ.`);
        continue;
      }
      if (f.size > MAX_VIDEO_SIZE_BYTES) {
        onErrorToast(`Video "${f.name}" vượt quá giới hạn 300MB.`);
        continue;
      }
      valid.push(f);
    }
    if (valid.length > 0) {
      setPendingVideos((prev) => {
        const merged = [...prev, ...valid];
        if (merged.length > MAX_VIDEOS_PER_PHASE) {
          onErrorToast(`Chỉ hỗ trợ tối đa ${MAX_VIDEOS_PER_PHASE} video mỗi yêu cầu.`);
        }
        return merged.slice(0, MAX_VIDEOS_PER_PHASE);
      });
    }
    if (videoInputRef.current) videoInputRef.current.value = '';
  };

  const resetForm = () => {
    setTitle('');
    setDescription('');
    setEquipmentId('');
    setIsUrgent(false);
    setPriority('trung_binh');
    setPendingPhotos([]);
    setPendingVideos([]);
    setFormError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (isDbLocked) {
      onErrorToast('Mất kết nối cơ sở dữ liệu. Vui lòng thử kết nối lại trước khi gửi yêu cầu.');
      return;
    }

    if (!currentUser || !userProfile) {
      onErrorToast('Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.');
      return;
    }

    if (!staffLocationId) {
      setFormError('Tài khoản chưa được gán cơ sở cố định. Vui lòng liên hệ Quản trị viên.');
      return;
    }

    const reporterTrimmed = reportedByName.trim();
    if (reporterTrimmed.length < 2 || reporterTrimmed.length > 60) {
      setFormError('Vui lòng nhập Tên người báo (từ 2 đến 60 ký tự).');
      return;
    }

    const titleTrimmed = title.trim();
    if (!titleTrimmed) {
      setFormError('Vui lòng nhập tiêu đề sự cố / yêu cầu sửa chữa.');
      return;
    }

    setIsSubmitting(true);
    setSubmitStepText('Đang tạo mã yêu cầu...');

    try {
      const nowDate = new Date();
      const now = nowDate.toISOString();
      let code = '';
      try {
        code = await generateNextWorkOrderCode('CV', nowDate);
      } catch {
        setFormError(WORK_ORDER_CODE_ERROR_MESSAGE);
        onErrorToast(WORK_ORDER_CODE_ERROR_MESSAGE);
        return;
      }

      const storeName = staffLocation?.name || staffLocationId;
      const finalPriority: WorkOrderPriority = isUrgent ? 'khan_cap' : priority;

      // Build Firestore document strictly matching Rules & requirements (KHÔNG ghi dueDate cho yêu cầu của storeStaff)
      const newOrderPayload: Record<string, any> = {
        code,
        source: 'request',
        requestOrigin: 'Cửa hàng yêu cầu',
        orderType: 'repair',
        title: titleTrimmed,
        description: description.trim(),
        priority: finalPriority,
        status: isUrgent ? 'Mới' : 'Chờ CHT xác nhận',
        locationId: staffLocationId,
        requestingStoreId: staffLocationId,
        requestingStoreName: storeName,
        requesterId: currentUser.uid,
        requesterName: reporterTrimmed,
        requesterEmail: userProfile.email,
        createdBy: currentUser.uid,
        createdByRole: 'storeStaff',
        reportedByName: reporterTrimmed,
        isUrgent: Boolean(isUrgent),
        createdAt: now,
      };

      if (equipmentId) {
        newOrderPayload.equipmentId = equipmentId;
      }

      // CHỈ gán assigneeType/assigneeName/assigneeIds khi KHẨN CẤP; KHÔNG gán khi bình thường!
      if (isUrgent) {
        newOrderPayload.assigneeType = 'team';
        newOrderPayload.assigneeId = '';
        newOrderPayload.assigneeIds = [];
        newOrderPayload.assigneeName = 'Phòng kỹ thuật';
      }

      setSubmitStepText('Đang lưu yêu cầu...');
      const docRef = await addDoc(collection(db, 'workOrders'), newOrderPayload);

      // Save photos (kind: 'before')
      if (pendingPhotos.length > 0) {
        setSubmitStepText(`Đang lưu ${pendingPhotos.length} hình ảnh...`);
        for (const p of pendingPhotos) {
          await addDoc(collection(db, 'workOrderPhotos'), {
            workOrderId: docRef.id,
            kind: 'before',
            dataUrl: p.dataUrl,
            takenBy: currentUser.uid,
            takenByName: reporterTrimmed,
            takenAt: now,
          });
        }
      }

      // Upload selected videos to Google Drive via existing video upload pipeline
      if (pendingVideos.length > 0) {
        for (let i = 0; i < pendingVideos.length; i++) {
          const vidFile = pendingVideos[i];
          setSubmitStepText(`Đang tải video ${i + 1}/${pendingVideos.length}...`);
          try {
            await uploadWorkOrderVideo({
              workOrderId: docRef.id,
              phase: 'before',
              file: vidFile,
              onProgress: (prog) => setVideoUploadProgress(prog),
            });
          } catch (vidErr) {
            console.warn('Video upload warning after create:', vidErr);
            onErrorToast(
              `Yêu cầu ${code} đã được tạo nhưng tải video "${vidFile.name}" gặp lỗi. Bạn có thể mở lại yêu cầu để tải lại video.`
            );
          }
        }
      }

      // Dispatch push notification (non-blocking)
      triggerPushNotification(
        isUrgent ? 'store_staff_urgent' : 'store_staff_pending',
        docRef.id,
        {
          actorName: reporterTrimmed,
          reportedByName: reporterTrimmed,
          locationId: staffLocationId,
          locationName: storeName,
          workOrderCode: code,
          workOrderTitle: titleTrimmed,
          priority: finalPriority,
        }
      );

      const createdOrderObj: WorkOrder = {
        id: docRef.id,
        ...(newOrderPayload as Omit<WorkOrder, 'id'>),
      };

      setLastCreatedOrder(createdOrderObj);
      resetForm();
      onSuccessToast(
        isUrgent
          ? `Đã gửi yêu cầu KHẨN CẤP ${code} đến Phòng kỹ thuật & Cửa hàng trưởng!`
          : `Đã tạo yêu cầu ${code} (Chờ Cửa hàng trưởng xác nhận).`
      );
    } catch (err) {
      console.error('StoreStaff create error:', err);
      const msg = getFriendlyErrorMessage(err, 'Không thể gửi yêu cầu. Vui lòng thử lại.');
      setFormError(msg);
      onErrorToast(msg);
    } finally {
      setIsSubmitting(false);
      setSubmitStepText('');
      setVideoUploadProgress(null);
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-4 sm:py-6 space-y-4">
      {/* Store identity header + 2-section switcher (Desktop & Mobile top) */}
      <div className="bg-white rounded-3xl border border-slate-200 shadow-xs p-4 space-y-3">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-teal-100 text-teal-700 flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-teal-700">
                Cơ sở của bạn (cố định)
              </div>
              <div className="text-sm sm:text-base font-black text-slate-900 truncate">
                {staffLocation?.name || (staffLocationId ? staffLocationId : 'Chưa được gán cơ sở')}
              </div>
            </div>
          </div>

          <div className="hidden sm:flex items-center gap-1.5 bg-slate-100 p-1 rounded-2xl">
            <button
              type="button"
              onClick={() => onSectionChange('create')}
              className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                activeSection === 'create'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PlusCircle className="w-4 h-4" />
              <span>Tạo yêu cầu</span>
            </button>
            <button
              type="button"
              onClick={() => onSectionChange('list')}
              className={`px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                activeSection === 'list'
                  ? 'bg-teal-600 text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-4 h-4" />
              <span>Yêu cầu của tôi</span>
              <span
                className={`px-1.5 py-0.5 rounded-full text-[10px] font-black ${
                  activeSection === 'list' ? 'bg-teal-800 text-white' : 'bg-white text-slate-700'
                }`}
              >
                {myRequests.length}
              </span>
            </button>
          </div>
        </div>

        {!staffLocationId && (
          <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <span>
              Tài khoản của bạn chưa được Quản trị viên gán cơ sở cố định (<code className="font-mono">staffLocationId</code>). Vui lòng báo Quản trị viên gán cơ sở trước khi tạo yêu cầu.
            </span>
          </div>
        )}
      </div>

      {/* SECTION 1: TẠO YÊU CẦU */}
      {activeSection === 'create' && (
        <div className="space-y-4">
          {/* Post-submit success card with Zalo share button */}
          {lastCreatedOrder && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-3xl p-4 sm:p-5 space-y-3 shadow-xs animate-in fade-in">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <h3 className="text-sm font-black text-emerald-950">
                      Đã gửi yêu cầu {lastCreatedOrder.code} thành công!
                    </h3>
                    <p className="text-xs text-emerald-800 leading-relaxed">
                      {lastCreatedOrder.isUrgent
                        ? 'Yêu cầu KHẨN CẤP đã được chuyển ngay tới Phòng kỹ thuật và thông báo cho Cửa hàng trưởng.'
                        : 'Yêu cầu đang ở trạng thái "Chờ cửa hàng trưởng xác nhận". Bạn có thể bấm nút bên dưới để nhắn qua Zalo cho Cửa hàng trưởng.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setLastCreatedOrder(null)}
                  className="p-1 text-emerald-600 hover:bg-emerald-100 rounded-lg cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setZaloShareOrder(lastCreatedOrder)}
                  className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  <Share2 className="w-4 h-4" />
                  <span>Gửi qua Zalo</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onSelectOrder(lastCreatedOrder);
                    onSectionChange('list');
                  }}
                  className="px-4 py-2.5 rounded-xl bg-white hover:bg-emerald-100/60 text-emerald-900 border border-emerald-300 text-xs font-bold cursor-pointer"
                >
                  Xem yêu cầu vừa tạo
                </button>
              </div>
            </div>
          )}

          {/* Create Request Form */}
          <form
            onSubmit={handleSubmit}
            className="bg-white rounded-3xl border border-slate-200 shadow-xs p-4 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="text-base sm:text-lg font-black text-slate-900">Tạo yêu cầu sửa chữa</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Yêu cầu thông thường sẽ gửi Cửa hàng trưởng xác nhận trước khi chuyển Phòng kỹ thuật.
              </p>
            </div>

            {formError && (
              <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {/* 1. Tên người báo (bắt buộc 2-60 ký tự) */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-bold text-slate-800">
                  Tên người báo <span className="text-rose-500">*</span>
                </label>
                <span className="text-[11px] text-slate-400">
                  {reportedByName.trim().length}/60 ký tự
                </span>
              </div>
              <input
                type="text"
                required
                minLength={2}
                maxLength={60}
                value={reportedByName}
                onChange={(e) => {
                  setReportedByName(e.target.value);
                  setFormError(null);
                }}
                placeholder="Nhập họ tên nhân viên báo sự cố (2 - 60 ký tự)"
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-slate-50/40 focus:bg-white"
              />
            </div>

            {/* 2. Công tắc Khẩn cấp */}
            <div
              className={`p-3.5 rounded-2xl border-2 transition-colors ${
                isUrgent
                  ? 'bg-rose-50 border-rose-300'
                  : 'bg-slate-50 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertTriangle
                    className={`w-5 h-5 shrink-0 ${isUrgent ? 'text-rose-600' : 'text-slate-400'}`}
                  />
                  <span className={`text-sm font-black ${isUrgent ? 'text-rose-800' : 'text-slate-800'}`}>
                    Khẩn cấp
                  </span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={isUrgent}
                  onClick={() => setIsUrgent((prev) => !prev)}
                  className={`relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus:outline-none focus:ring-2 focus:ring-rose-500 focus:ring-offset-1 ${
                    isUrgent ? 'bg-rose-600' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-sm ring-0 transition-transform ${
                      isUrgent ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <p className={`text-xs mt-2 leading-relaxed ${isUrgent ? 'text-rose-800 font-semibold' : 'text-slate-600'}`}>
                Chỉ bật khi nguy hiểm (chập điện, thiết bị hỏng ảnh hưởng an toàn khách)
              </p>
            </div>

            {/* 3. Tiêu đề + Gợi ý nhanh */}
            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-800">
                Tiêu đề sự cố / yêu cầu <span className="text-rose-500">*</span>
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setFormError(null);
                }}
                placeholder="Ví dụ: Máy lạnh khu vực quầy thu ngân chảy nước..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-slate-50/40 focus:bg-white"
              />
              <div className="flex flex-wrap gap-1.5">
                {QUICK_SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setTitle(s)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-teal-50 hover:text-teal-800 text-[11px] font-medium text-slate-600 border border-slate-200 transition-colors cursor-pointer"
                  >
                    + {s}
                  </button>
                ))}
              </div>
            </div>

            {/* 4. Mô tả chi tiết */}
            <div>
              <label className="block text-xs font-bold text-slate-800 mb-1">
                Mô tả chi tiết tình trạng
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Mô tả rõ vị trí trong cửa hàng, biểu hiện hư hỏng, thời điểm xảy ra..."
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-teal-500 focus:border-teal-500 bg-slate-50/40 focus:bg-white"
              />
            </div>

            {/* 5. Thiết bị & Mức độ / Hạn */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  Thiết bị liên quan (tùy chọn)
                </label>
                <select
                  value={equipmentId}
                  onChange={(e) => setEquipmentId(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-medium bg-white focus:ring-2 focus:ring-teal-500"
                >
                  <option value="">-- Không chọn thiết bị --</option>
                  {storeEquipment.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      [{eq.code}] {eq.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-800 mb-1">
                  Mức ưu tiên
                </label>
                {isUrgent ? (
                  <div className="px-3 py-2.5 rounded-xl border border-rose-300 bg-rose-50 text-rose-800 text-xs font-black">
                    Khẩn cấp (tự động gửi Phòng kỹ thuật)
                  </div>
                ) : (
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as WorkOrderPriority)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold bg-white focus:ring-2 focus:ring-teal-500"
                  >
                    <option value="thap">Thấp</option>
                    <option value="trung_binh">Trung bình</option>
                    <option value="cao">Cao</option>
                  </select>
                )}
              </div>
            </div>

            {/* 6. Ảnh & Video đính kèm */}
            <div className="space-y-3 pt-1">
              <label className="block text-xs font-bold text-slate-800">
                Hình ảnh & Video hiện trạng (khuyến khích đính kèm)
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  onChange={handlePhotoFiles}
                  className="hidden"
                />
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  onChange={handlePhotoFiles}
                  className="hidden"
                />
                <input
                  ref={videoInputRef}
                  type="file"
                  accept="video/*"
                  onChange={handleVideoFiles}
                  className="hidden"
                />

                <button
                  type="button"
                  disabled={isCompressingPhoto || isSubmitting}
                  onClick={() => cameraInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl bg-teal-50 hover:bg-teal-100 text-teal-800 border border-teal-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Camera className="w-4 h-4" />
                  <span>Chụp ảnh</span>
                </button>

                <button
                  type="button"
                  disabled={isCompressingPhoto || isSubmitting}
                  onClick={() => photoInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {isCompressingPhoto ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
                  <span>Chọn ảnh ({pendingPhotos.length})</span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting || pendingVideos.length >= MAX_VIDEOS_PER_PHASE}
                  onClick={() => videoInputRef.current?.click()}
                  className="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-800 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Video className="w-4 h-4" />
                  <span>Chọn video ({pendingVideos.length}/{MAX_VIDEOS_PER_PHASE})</span>
                </button>
              </div>

              {pendingPhotos.length > 0 && (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {pendingPhotos.map((p) => (
                    <div key={p.id} className="relative rounded-xl overflow-hidden border border-slate-200 aspect-square bg-slate-100">
                      <img src={p.dataUrl} alt="Ảnh đính kèm" className="w-full h-full object-cover" />
                      <button
                        type="button"
                        onClick={() => setPendingPhotos((prev) => prev.filter((item) => item.id !== p.id))}
                        className="absolute top-1 right-1 p-1 rounded-full bg-slate-900/75 text-white hover:bg-rose-600 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {pendingVideos.length > 0 && (
                <div className="space-y-1.5">
                  {pendingVideos.map((vid, idx) => (
                    <div
                      key={`${vid.name}_${idx}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Video className="w-4 h-4 text-indigo-600 shrink-0" />
                        <span className="font-semibold text-indigo-950 truncate">{vid.name}</span>
                        <span className="text-[11px] text-indigo-600 shrink-0">
                          ({formatVideoSize(vid.size)})
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() => setPendingVideos((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1 text-indigo-600 hover:text-rose-600 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Video upload progress during submission */}
            {isSubmitting && videoUploadProgress && (
              <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200 space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-indigo-900">
                  <span>{videoUploadProgress.statusText}</span>
                  <span>{videoUploadProgress.percent}%</span>
                </div>
                <div className="w-full h-2 bg-indigo-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-indigo-600 transition-all"
                    style={{ width: `${videoUploadProgress.percent}%` }}
                  />
                </div>
              </div>
            )}

            {/* Submit button */}
            <div className="pt-2">
              <button
                type="submit"
                disabled={isSubmitting || !staffLocationId || isDbLocked}
                className={`w-full min-h-[48px] px-5 py-3 rounded-2xl text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition-all active:scale-[0.99] disabled:opacity-50 cursor-pointer ${
                  isUrgent
                    ? 'bg-rose-600 hover:bg-rose-700 shadow-rose-500/20'
                    : 'bg-teal-600 hover:bg-teal-700 shadow-teal-500/20'
                }`}
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>{submitStepText || 'Đang gửi yêu cầu...'}</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>
                      {isUrgent ? 'Gửi yêu cầu KHẨN CẤP ngay' : 'Gửi yêu cầu chờ Cửa hàng trưởng xác nhận'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* SECTION 2: YÊU CẦU CỦA TÔI */}
      {activeSection === 'list' && (
        <div className="space-y-3">
          {/* Search & Status Pills */}
          <div className="bg-white rounded-3xl border border-slate-200 p-3.5 space-y-3 shadow-xs">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Tìm theo mã yêu cầu, tiêu đề hoặc tên người báo..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-slate-200 text-xs bg-slate-50 focus:bg-white focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: `Tất cả (${myRequests.length})` },
                {
                  id: 'pending_cht',
                  label: `Chờ CHT xác nhận (${myRequests.filter((w) => w.status === 'Chờ CHT xác nhận').length})`,
                },
                {
                  id: 'sent_tech',
                  label: `Đã gửi kỹ thuật (${myRequests.filter((w) =>
                    ['Mới', 'Đã duyệt', 'Đang xử lý', 'Chờ vật tư', 'Chờ duyệt'].includes(w.status)
                  ).length})`,
                },
                {
                  id: 'done',
                  label: `Hoàn thành (${myRequests.filter((w) => w.status === 'Hoàn thành' || w.status === 'Đã đóng').length})`,
                },
                {
                  id: 'other',
                  label: `Khác (${myRequests.filter((w) =>
                    ['Cửa hàng tự xử lý', 'Cửa hàng đang tự xử lý', 'Cửa hàng đã xử lý', 'Cửa hàng từ chối', 'Bị từ chối', 'Đã hủy'].includes(w.status)
                  ).length})`,
                },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setListFilter(tab.id as any)}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-colors cursor-pointer ${
                    listFilter === tab.id
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Request List */}
          {isLoadingData ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-teal-600" />
              <span>Đang tải danh sách yêu cầu...</span>
            </div>
          ) : filteredRequests.length === 0 ? (
            <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center space-y-2.5">
              <ClipboardList className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">Chưa có yêu cầu nào</p>
              <p className="text-xs text-slate-500">
                Các yêu cầu sửa chữa bạn gửi từ tài khoản này sẽ hiển thị tại đây.
              </p>
              <button
                type="button"
                onClick={() => onSectionChange('create')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold cursor-pointer mt-1"
              >
                <PlusCircle className="w-4 h-4" />
                <span>Tạo yêu cầu ngay</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredRequests.map((wo) => {
                const statusMeta = getStoreStaffStatusDisplay(wo.status);
                const eq = storeEquipment.find((e) => e.id === wo.equipmentId);
                return (
                  <button
                    key={wo.id}
                    type="button"
                    onClick={() => onSelectOrder(wo)}
                    className="w-full text-left bg-white hover:bg-slate-50/80 rounded-2xl border border-slate-200 hover:border-teal-300 p-4 shadow-2xs transition-all cursor-pointer space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[11px] font-black px-2 py-0.5 rounded-md bg-slate-100 text-slate-800">
                          {wo.code}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        {wo.isUrgent && (
                          <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-100 text-rose-700 border border-rose-300">
                            <AlertTriangle className="w-3 h-3" />
                            Khẩn cấp
                          </span>
                        )}
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                    </div>

                    <div className="text-sm font-bold text-slate-900 line-clamp-2">{wo.title}</div>

                    {(wo.status === 'Cửa hàng từ chối' || (wo.status as string) === 'Bị từ chối') && wo.triageNote && (
                      <div className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-2.5 py-1.5 line-clamp-2">
                        <strong>Lý do từ chối:</strong> {wo.triageNote}
                      </div>
                    )}

                    <div className="flex items-center gap-3 flex-wrap text-[11px] text-slate-500 pt-0.5">
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3.5 h-3.5 text-teal-600" />
                        <span>{wo.reportedByName || wo.requesterName || 'Nhân viên'}</span>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        <span>{formatDateTime(wo.createdAt)}</span>
                      </span>
                      {eq && (
                        <span className="inline-flex items-center gap-1 truncate max-w-[180px]">
                          <Wrench className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          <span className="truncate">{eq.name}</span>
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Mobile Bottom Nav (ONLY 2 sections for storeStaff) */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-[env(safe-area-inset-bottom,0px)]">
        <div className="grid grid-cols-2 h-16">
          <button
            type="button"
            onClick={() => onSectionChange('create')}
            className={`flex flex-col items-center justify-center gap-1 text-xs font-bold transition-colors cursor-pointer ${
              activeSection === 'create' ? 'text-teal-700 bg-teal-50/60' : 'text-slate-500'
            }`}
          >
            <PlusCircle className="w-5 h-5" />
            <span>Tạo yêu cầu</span>
          </button>
          <button
            type="button"
            onClick={() => onSectionChange('list')}
            className={`flex flex-col items-center justify-center gap-1 text-xs font-bold transition-colors cursor-pointer relative ${
              activeSection === 'list' ? 'text-teal-700 bg-teal-50/60' : 'text-slate-500'
            }`}
          >
            <div className="relative">
              <ClipboardList className="w-5 h-5" />
              {myRequests.length > 0 && (
                <span className="absolute -top-1.5 -right-3 px-1.5 py-0.2 rounded-full text-[9px] font-black bg-teal-600 text-white">
                  {myRequests.length}
                </span>
              )}
            </div>
            <span>Yêu cầu của tôi</span>
          </button>
        </div>
      </nav>

      {/* Detail Modal */}
      {liveInspectedOrder && currentUser && (
        <StoreStaffOrderDetailModal
          workOrder={liveInspectedOrder}
          currentUid={currentUser.uid}
          location={staffLocation}
          storeEquipment={storeEquipment}
          isDbLocked={isDbLocked}
          onClose={() => onSelectOrder(null)}
          onSuccessToast={onSuccessToast}
          onErrorToast={onErrorToast}
        />
      )}

      {/* Zalo Share Modal from post-submit card */}
      {zaloShareOrder && (
        <ZaloShareModal
          isOpen={Boolean(zaloShareOrder)}
          onClose={() => setZaloShareOrder(null)}
          workOrder={zaloShareOrder}
          location={staffLocation}
          equipment={storeEquipment.find((e) => e.id === zaloShareOrder.equipmentId) || null}
          type={zaloShareOrder.isUrgent ? 'store_staff_urgent' : 'store_staff_pending'}
          onSuccessToast={onSuccessToast}
          onErrorToast={onErrorToast}
        />
      )}
    </div>
  );
};
