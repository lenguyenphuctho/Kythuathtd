import React, { useState, useEffect, useMemo } from 'react';
import {
  BellRing,
  Clock,
  AlertTriangle,
  Send,
  Wrench,
  XCircle,
  User,
  MapPin,
  Video,
  ExternalLink,
  Share2,
  CheckCircle2,
  Loader2,
  Eye,
  X,
  ChevronDown,
  ChevronUp,
  History,
  Building2,
} from 'lucide-react';
import {
  WorkOrder,
  LocationItem,
  EquipmentItem,
  WorkOrderPhoto,
  WorkOrderVideo,
} from '../../types';
import {
  collection,
  query,
  where,
  onSnapshot,
  doc,
  updateDoc,
  addDoc,
} from 'firebase/firestore';
import { db } from '../../services/firebase';
import { useAuth } from '../../context/AuthContext';
import { triggerPushNotification } from '../../services/pushNotificationService';
import {
  formatDateTime,
  getWaitingDurationInfo,
  getFriendlyErrorMessage,
} from '../../utils/formatters';
import { PriorityBadge, StatusBadge } from '../common/Badge';
import { ZaloShareModal } from './ZaloShareModal';
import { StoreSelfHandlePanel } from './StoreSelfHandlePanel';

/**
 * Reusable 3-button triage controls for CHT on a 'Chờ CHT xác nhận' work order.
 * Used both inside StoreTriageSection cards AND inside WorkOrderDetailModal (e.g. opened via ?cv=<id>).
 */
interface ChtTriageActionsProps {
  workOrder: WorkOrder;
  location?: LocationItem | null;
  equipment?: EquipmentItem | null;
  isDbLocked?: boolean;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
  onSentToTech?: (updatedOrder: WorkOrder) => void;
  onActionCompleted?: (newStatus: WorkOrder['status']) => void;
}

export const ChtTriageActions: React.FC<ChtTriageActionsProps> = ({
  workOrder,
  location,
  equipment,
  isDbLocked = false,
  onSuccessToast,
  onErrorToast,
  onSentToTech,
  onActionCompleted,
}) => {
  const { userProfile } = useAuth();
  const [confirmMode, setConfirmMode] = useState<'none' | 'send_tech' | 'reject'>('none');
  const [rejectReason, setRejectReason] = useState('');
  const [rejectError, setRejectError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const actorName = userProfile?.displayName || userProfile?.email || 'Cửa hàng trưởng';

  const handleSendToTech = async () => {
    if (!userProfile || isDbLocked || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      // CHỈ ghi đúng các trường được phép trong Firestore Rules cho requester
      await updateDoc(doc(db, 'workOrders', workOrder.id), {
        status: 'Mới',
        assigneeType: 'team',
        triageBy: userProfile.uid,
        triageByName: actorName,
        triageAt: nowIso,
        updatedAt: nowIso,
      });

      try {
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId: workOrder.id,
          actorId: userProfile.uid,
          actorName,
          action: 'CHT chuyển sang phòng kỹ thuật',
          details: `${actorName} đã xác nhận và chuyển yêu cầu sang phòng kỹ thuật.`,
          timestamp: nowIso,
        });
      } catch {
        // ignore history error
      }

      // Gửi thông báo đẩy sang kỹ thuật/admin giống luồng tạo yêu cầu mới hiện có
      triggerPushNotification('new_request', workOrder.id, {
        actorName,
      });

      const updatedOrder: WorkOrder = {
        ...workOrder,
        status: 'Mới',
        assigneeType: 'team',
        triageBy: userProfile.uid,
        triageByName: actorName,
        triageAt: nowIso,
        updatedAt: nowIso,
      };

      setConfirmMode('none');
      onSuccessToast(`Đã gửi yêu cầu ${workOrder.code} sang phòng kỹ thuật.`);
      onSentToTech?.(updatedOrder);
      onActionCompleted?.('Mới');
    } catch (err) {
      onErrorToast(
        getFriendlyErrorMessage(err, 'Không thể gửi sang kỹ thuật. Vui lòng thử lại.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleStartSelfHandle = async () => {
    if (!userProfile || isDbLocked || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      // CHỈ ghi đúng các trường được phép trong Firestore Rules cho requester
      await updateDoc(doc(db, 'workOrders', workOrder.id), {
        status: 'Cửa hàng tự xử lý',
        triageBy: userProfile.uid,
        triageByName: actorName,
        triageAt: nowIso,
        updatedAt: nowIso,
      });

      try {
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId: workOrder.id,
          actorId: userProfile.uid,
          actorName,
          action: 'CHT chọn cửa hàng tự xử lý',
          details: `${actorName} đã chuyển yêu cầu sang Cửa hàng tự xử lý.`,
          timestamp: nowIso,
        });
      } catch {
        // ignore history error
      }

      setConfirmMode('none');
      onSuccessToast(`Đã chuyển ${workOrder.code} sang "Cửa hàng tự xử lý".`);
      onActionCompleted?.('Cửa hàng tự xử lý');
    } catch (err) {
      onErrorToast(
        getFriendlyErrorMessage(err, 'Không thể chuyển sang tự xử lý. Vui lòng thử lại.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReject = async () => {
    if (!userProfile || isDbLocked || isSubmitting) return;
    const trimmed = rejectReason.trim();
    if (!trimmed) {
      setRejectError('Vui lòng nhập lý do từ chối.');
      return;
    }
    setRejectError('');
    setIsSubmitting(true);
    try {
      const nowIso = new Date().toISOString();
      // CHỈ ghi đúng các trường được phép trong Firestore Rules cho requester
      await updateDoc(doc(db, 'workOrders', workOrder.id), {
        status: 'Cửa hàng từ chối',
        triageBy: userProfile.uid,
        triageByName: actorName,
        triageAt: nowIso,
        triageNote: trimmed,
        updatedAt: nowIso,
      });

      try {
        await addDoc(collection(db, 'workOrderHistory'), {
          workOrderId: workOrder.id,
          actorId: userProfile.uid,
          actorName,
          action: 'CHT từ chối yêu cầu',
          details: `${actorName} đã từ chối yêu cầu. Lý do: ${trimmed}`,
          timestamp: nowIso,
        });
      } catch {
        // ignore history error
      }

      setConfirmMode('none');
      setRejectReason('');
      onSuccessToast(`Đã từ chối yêu cầu ${workOrder.code}.`);
      onActionCompleted?.('Cửa hàng từ chối');
    } catch (err) {
      onErrorToast(
        getFriendlyErrorMessage(err, 'Không thể từ chối yêu cầu. Vui lòng thử lại.')
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  // Unused props guard for future extensibility
  void location;
  void equipment;

  return (
    <div className="space-y-2.5">
      {/* 3 nút thao tác chính */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <button
          type="button"
          disabled={isDbLocked || isSubmitting}
          onClick={() => setConfirmMode(confirmMode === 'send_tech' ? 'none' : 'send_tech')}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 ${
            confirmMode === 'send_tech'
              ? 'bg-blue-700 text-white ring-2 ring-blue-300'
              : 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs'
          }`}
        >
          <Send className="w-3.5 h-3.5 shrink-0" />
          <span>Gửi kỹ thuật</span>
        </button>

        <button
          type="button"
          disabled={isDbLocked || isSubmitting}
          onClick={handleStartSelfHandle}
          className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-black bg-cyan-600 hover:bg-cyan-700 text-white flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer disabled:opacity-50"
        >
          {isSubmitting && confirmMode === 'none' ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          ) : (
            <Wrench className="w-3.5 h-3.5 shrink-0" />
          )}
          <span>Cửa hàng tự làm</span>
        </button>

        <button
          type="button"
          disabled={isDbLocked || isSubmitting}
          onClick={() => {
            setRejectError('');
            setConfirmMode(confirmMode === 'reject' ? 'none' : 'reject');
          }}
          className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 border transition-all cursor-pointer disabled:opacity-50 ${
            confirmMode === 'reject'
              ? 'bg-rose-600 text-white border-rose-700 ring-2 ring-rose-200'
              : 'bg-white hover:bg-rose-50 text-rose-700 border-rose-300'
          }`}
        >
          <XCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Từ chối</span>
        </button>
      </div>

      {/* Inline confirm: Gửi kỹ thuật */}
      {confirmMode === 'send_tech' && (
        <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-2.5 animate-in fade-in">
          <p className="text-xs font-bold text-blue-950">
            Xác nhận gửi yêu cầu <span className="font-mono">{workOrder.code}</span> sang phòng kỹ thuật xử lý?
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirmMode('none')}
              disabled={isSubmitting}
              className="flex-1 min-h-[38px] rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleSendToTech}
              disabled={isSubmitting}
              className="flex-1 min-h-[38px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Xác nhận gửi kỹ thuật</span>
            </button>
          </div>
        </div>
      )}

      {/* Inline form: Từ chối (bắt buộc nhập lý do) */}
      {confirmMode === 'reject' && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2.5 animate-in fade-in">
          <label className="block text-xs font-black text-rose-900">
            Lý do từ chối <span className="text-rose-600">*</span>
          </label>
          <textarea
            value={rejectReason}
            onChange={(e) => {
              setRejectReason(e.target.value);
              if (rejectError) setRejectError('');
            }}
            rows={2}
            placeholder="Nhập lý do từ chối yêu cầu (bắt buộc)..."
            className="w-full px-3 py-2 rounded-xl bg-white border border-rose-300 focus:border-rose-500 focus:ring-2 focus:ring-rose-100 outline-none text-xs text-slate-800"
          />
          {rejectError && (
            <p className="text-[11px] font-bold text-rose-700">{rejectError}</p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setConfirmMode('none');
                setRejectReason('');
                setRejectError('');
              }}
              disabled={isSubmitting}
              className="flex-1 min-h-[38px] rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleReject}
              disabled={isSubmitting || !rejectReason.trim()}
              className="flex-1 min-h-[38px] rounded-xl bg-rose-600 hover:bg-rose-700 disabled:bg-rose-300 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer disabled:cursor-not-allowed"
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <XCircle className="w-3.5 h-3.5" />
              )}
              <span>Xác nhận từ chối</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

/**
 * Individual pending card for CHT showing photos, videos, reporter, wait duration, priority, and 3 actions.
 */
interface PendingTriageCardProps {
  workOrder: WorkOrder;
  location?: LocationItem | null;
  equipment?: EquipmentItem | null;
  isDbLocked?: boolean;
  onSelectOrder: (wo: WorkOrder) => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
  onSentToTech: (updatedOrder: WorkOrder) => void;
}

export const PendingTriageCard: React.FC<PendingTriageCardProps> = ({
  workOrder,
  location,
  equipment,
  isDbLocked = false,
  onSelectOrder,
  onSuccessToast,
  onErrorToast,
  onSentToTech,
}) => {
  const [photos, setPhotos] = useState<WorkOrderPhoto[]>([]);
  const [videos, setVideos] = useState<WorkOrderVideo[]>([]);
  const [zoomPhoto, setZoomPhoto] = useState<string | null>(null);

  useEffect(() => {
    const qPhotos = query(
      collection(db, 'workOrderPhotos'),
      where('workOrderId', '==', workOrder.id)
    );
    const unsubPhotos = onSnapshot(
      qPhotos,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as WorkOrderPhoto))
          .filter((p) => p.kind !== 'checklist');
        list.sort((a, b) => (a.takenAt || '').localeCompare(b.takenAt || ''));
        setPhotos(list);
      },
      () => {}
    );

    const qVideos = query(
      collection(db, 'workOrderVideos'),
      where('workOrderId', '==', workOrder.id)
    );
    const unsubVideos = onSnapshot(
      qVideos,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() } as WorkOrderVideo));
        list.sort((a, b) => (a.uploadedAt || '').localeCompare(b.uploadedAt || ''));
        setVideos(list);
      },
      () => {}
    );

    return () => {
      unsubPhotos();
      unsubVideos();
    };
  }, [workOrder.id]);

  const waitInfo = getWaitingDurationInfo(workOrder.createdAt);
  const reporterName = workOrder.reportedByName || workOrder.requesterName || 'Nhân viên cửa hàng';

  return (
    <div
      className={`rounded-2xl border bg-white p-4 shadow-xs space-y-3 ${
        waitInfo.isLongWait || workOrder.isUrgent || workOrder.priority === 'khan_cap'
          ? 'border-rose-300 ring-1 ring-rose-100'
          : 'border-amber-200'
      }`}
    >
      {/* Header row */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="font-mono text-[11px] font-black px-2 py-0.5 rounded-md bg-slate-100 text-slate-800">
              {workOrder.code}
            </span>
            <PriorityBadge priority={workOrder.priority} />
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${
                waitInfo.isLongWait
                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              <Clock className="w-3 h-3" />
              <span>{waitInfo.text}</span>
            </span>
            {waitInfo.isLongWait && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black bg-rose-600 text-white">
                <AlertTriangle className="w-3 h-3" />
                <span>Chờ lâu</span>
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => onSelectOrder(workOrder)}
            className="text-left text-sm sm:text-base font-black text-slate-900 hover:text-blue-700 transition-colors cursor-pointer block"
          >
            {workOrder.title}
          </button>
        </div>

        <button
          type="button"
          onClick={() => onSelectOrder(workOrder)}
          className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer"
          title="Mở chi tiết phiếu"
        >
          <Eye className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">Chi tiết</span>
        </button>
      </div>

      {/* Meta: reporter + store + time */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
        <span className="inline-flex items-center gap-1">
          <User className="w-3.5 h-3.5 text-teal-600" />
          <span>
            Người báo: <strong className="text-slate-900">{reporterName}</strong>
          </span>
        </span>
        <span className="inline-flex items-center gap-1">
          <MapPin className="w-3.5 h-3.5 text-emerald-600" />
          <span>{location?.name || workOrder.requestingStoreName || 'Cửa hàng'}</span>
        </span>
        {equipment && (
          <span className="inline-flex items-center gap-1">
            <Wrench className="w-3.5 h-3.5 text-indigo-500" />
            <span>{equipment.name}</span>
          </span>
        )}
      </div>

      {/* Description */}
      {workOrder.description && (
        <p className="text-xs sm:text-sm text-slate-700 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2 whitespace-pre-wrap leading-relaxed">
          {workOrder.description}
        </p>
      )}

      {/* Photos & Videos attached by storeStaff */}
      {(photos.length > 0 || videos.length > 0) && (
        <div className="space-y-2">
          {photos.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto pb-1">
              {photos.map((photo) => {
                const src = photo.dataUrl || photo.thumb || '';
                if (!src) return null;
                return (
                  <button
                    key={photo.id}
                    type="button"
                    onClick={() => setZoomPhoto(src)}
                    className="relative w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden border border-slate-200 shrink-0 group cursor-pointer"
                  >
                    <img
                      src={src}
                      alt="Ảnh hiện trạng"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  </button>
                );
              })}
            </div>
          )}

          {videos.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              {videos.map((v) => (
                <a
                  key={v.id}
                  href={v.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[11px] font-bold transition-colors"
                >
                  <Video className="w-3.5 h-3.5" />
                  <span className="truncate max-w-[180px]">{v.fileName || 'Xem video'}</span>
                  <ExternalLink className="w-3 h-3 shrink-0" />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3 Action Buttons */}
      <ChtTriageActions
        workOrder={workOrder}
        location={location}
        equipment={equipment}
        isDbLocked={isDbLocked}
        onSuccessToast={onSuccessToast}
        onErrorToast={onErrorToast}
        onSentToTech={onSentToTech}
      />

      {/* Photo zoom */}
      {zoomPhoto && (
        <div
          className="fixed inset-0 z-60 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setZoomPhoto(null)}
        >
          <button
            type="button"
            onClick={() => setZoomPhoto(null)}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={zoomPhoto}
            alt="Ảnh phóng to"
            className="max-h-[85vh] max-w-full rounded-2xl object-contain"
            onClick={(e) => e.stopPropagation()}
          />
        </div>
      )}
    </div>
  );
};

interface StoreTriageSectionProps {
  workOrders: WorkOrder[];
  locations: LocationItem[];
  equipment: EquipmentItem[];
  isAdmin: boolean;
  isRequester: boolean;
  userLocationIds: string[];
  isDbLocked?: boolean;
  onSelectOrder: (wo: WorkOrder) => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

export const StoreTriageSection: React.FC<StoreTriageSectionProps> = ({
  workOrders,
  locations,
  equipment,
  isAdmin,
  isRequester,
  userLocationIds,
  isDbLocked = false,
  onSelectOrder,
  onSuccessToast,
  onErrorToast,
}) => {
  const [recentSentOrder, setRecentSentOrder] = useState<WorkOrder | null>(null);
  const [zaloShareOrder, setZaloShareOrder] = useState<WorkOrder | null>(null);
  const [showAllRecent, setShowAllRecent] = useState(false);
  const [adminCollapsed, setAdminCollapsed] = useState(false);

  const locationMap = useMemo(() => {
    const map = new Map<string, LocationItem>();
    locations.forEach((l) => map.set(l.id, l));
    return map;
  }, [locations]);

  const equipmentMap = useMemo(() => {
    const map = new Map<string, EquipmentItem>();
    equipment.forEach((e) => map.set(e.id, e));
    return map;
  }, [equipment]);

  // --- CHT (requester) lists ---
  const chtPendingOrders = useMemo(() => {
    if (!isRequester) return [];
    return workOrders
      .filter(
        (wo) =>
          wo.status === 'Chờ CHT xác nhận' &&
          userLocationIds.includes(wo.locationId)
      )
      .sort((a, b) => {
        // Ưu tiên việc khẩn cấp / chờ lâu lên trên
        const aUrgent = a.isUrgent || a.priority === 'khan_cap' ? 1 : 0;
        const bUrgent = b.isUrgent || b.priority === 'khan_cap' ? 1 : 0;
        if (aUrgent !== bUrgent) return bUrgent - aUrgent;
        return (a.createdAt || '').localeCompare(b.createdAt || '');
      });
  }, [workOrders, isRequester, userLocationIds]);

  const chtSelfHandlingOrders = useMemo(() => {
    if (!isRequester) return [];
    return workOrders
      .filter(
        (wo) =>
          (wo.status === 'Cửa hàng tự xử lý' ||
            (wo.status as string) === 'Cửa hàng đang tự xử lý') &&
          userLocationIds.includes(wo.locationId)
      )
      .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''));
  }, [workOrders, isRequester, userLocationIds]);

  const chtRecentHandledOrders = useMemo(() => {
    if (!isRequester) return [];
    return workOrders
      .filter(
        (wo) =>
          userLocationIds.includes(wo.locationId) &&
          (wo.status === 'Cửa hàng đã xử lý' ||
            wo.status === 'Cửa hàng từ chối' ||
            (wo.status as string) === 'Bị từ chối' ||
            wo.status === 'Hoàn thành' ||
            wo.status === 'Đã đóng')
      )
      .sort((a, b) =>
        (b.selfHandledAt || b.triageAt || b.completedAt || b.updatedAt || b.createdAt || '').localeCompare(
          a.selfHandledAt || a.triageAt || a.completedAt || a.updatedAt || a.createdAt || ''
        )
      );
  }, [workOrders, isRequester, userLocationIds]);

  // --- ADMIN list: Đang chờ cửa hàng trưởng ---
  const adminPendingChtOrders = useMemo(() => {
    if (!isAdmin) return [];
    return workOrders
      .filter((wo) => wo.status === 'Chờ CHT xác nhận')
      .sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  }, [workOrders, isAdmin]);

  if (!isRequester && !isAdmin) return null;

  // =========================================================
  // ADMIN VIEW: Mục riêng "Đang chờ cửa hàng trưởng"
  // =========================================================
  if (isAdmin && !isRequester) {
    if (adminPendingChtOrders.length === 0) return null;
    const longWaitCount = adminPendingChtOrders.filter(
      (wo) => getWaitingDurationInfo(wo.createdAt).isLongWait
    ).length;

    return (
      <div className="bg-amber-50/70 border border-amber-300 rounded-2xl p-4 shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setAdminCollapsed((v) => !v)}
            className="flex items-center gap-2 text-left cursor-pointer"
          >
            <div className="w-8 h-8 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
              <Building2 className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-black text-amber-950">
                  Đang chờ cửa hàng trưởng
                </h3>
                <span className="px-2 py-0.5 rounded-full text-xs font-black bg-rose-600 text-white">
                  {adminPendingChtOrders.length}
                </span>
                {longWaitCount > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black bg-rose-100 text-rose-800 border border-rose-300">
                    <AlertTriangle className="w-3 h-3" />
                    <span>{longWaitCount} chờ lâu (&gt;24h)</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-amber-800">
                Các yêu cầu từ nhân viên cửa hàng đang chờ CHT xác nhận (không tự động chuyển sang kỹ thuật)
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setAdminCollapsed((v) => !v)}
            className="p-1.5 rounded-xl hover:bg-amber-100 text-amber-900 cursor-pointer"
          >
            {adminCollapsed ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
        </div>

        {!adminCollapsed && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {adminPendingChtOrders.map((wo) => {
              const waitInfo = getWaitingDurationInfo(wo.createdAt);
              const loc = locationMap.get(wo.locationId);
              return (
                <button
                  key={wo.id}
                  type="button"
                  onClick={() => onSelectOrder(wo)}
                  className={`text-left bg-white hover:bg-slate-50 rounded-xl border p-3 transition-all cursor-pointer space-y-1.5 ${
                    waitInfo.isLongWait ? 'border-rose-300 ring-1 ring-rose-100' : 'border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[11px] font-black px-1.5 py-0.5 rounded bg-slate-100 text-slate-800">
                        {wo.code}
                      </span>
                      <PriorityBadge priority={wo.priority} />
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          waitInfo.isLongWait
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        <Clock className="w-3 h-3" />
                        <span>{waitInfo.text}</span>
                      </span>
                      {waitInfo.isLongWait && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-600 text-white">
                          Chờ lâu
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-1">
                    {wo.title}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-slate-500 flex-wrap">
                    <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                      <MapPin className="w-3 h-3 text-emerald-600" />
                      {loc?.name || wo.requestingStoreName || 'Cơ sở'}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <User className="w-3 h-3 text-teal-600" />
                      {wo.reportedByName || wo.requesterName || 'Nhân viên'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================
  // CHT (requester) VIEW
  // =========================================================
  const displayedRecent = showAllRecent
    ? chtRecentHandledOrders
    : chtRecentHandledOrders.slice(0, 5);

  return (
    <div className="space-y-4">
      {/* Banner nhắc Gửi qua Zalo ngay sau khi CHT bấm "Gửi kỹ thuật" */}
      {recentSentOrder && (
        <div className="p-4 rounded-2xl bg-blue-50 border-2 border-blue-300 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-in fade-in">
          <div className="flex items-start gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs sm:text-sm font-black text-blue-950">
                Đã gửi phiếu <span className="font-mono">{recentSentOrder.code}</span> sang phòng kỹ thuật!
              </div>
              <p className="text-[11px] text-blue-800 mt-0.5">
                Thông báo đẩy đã được gửi. Bạn có thể gửi nhanh tin nhắn qua Zalo để kỹ thuật nắm thông tin ngay.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setZaloShareOrder(recentSentOrder)}
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Gửi qua Zalo</span>
            </button>
            <button
              type="button"
              onClick={() => setRecentSentOrder(null)}
              className="min-h-[40px] px-2.5 py-2 rounded-xl bg-white border border-blue-200 text-slate-500 hover:text-slate-700 text-xs font-bold cursor-pointer"
              title="Đóng"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 1. KHỐI "CHỜ TÔI XÁC NHẬN" */}
      <div
        className={`rounded-2xl border p-4 shadow-xs space-y-3 ${
          chtPendingOrders.length > 0
            ? 'bg-amber-50/70 border-amber-300'
            : 'bg-white border-slate-200'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                chtPendingOrders.length > 0
                  ? 'bg-rose-100 text-rose-700'
                  : 'bg-slate-100 text-slate-500'
              }`}
            >
              <BellRing className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-black text-slate-900">
                  Chờ tôi xác nhận
                </h3>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-xs font-black ${
                    chtPendingOrders.length > 0
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-200 text-slate-600'
                  }`}
                >
                  {chtPendingOrders.length}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Yêu cầu do nhân viên cửa hàng gửi lên, chờ Cửa hàng trưởng xác nhận hướng xử lý
              </p>
            </div>
          </div>
        </div>

        {chtPendingOrders.length === 0 ? (
          <div className="py-3 px-3 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-500 text-center">
            Hiện không có yêu cầu nào chờ bạn xác nhận.
          </div>
        ) : (
          <div className="space-y-3">
            {chtPendingOrders.map((wo) => (
              <PendingTriageCard
                key={wo.id}
                workOrder={wo}
                location={locationMap.get(wo.locationId) || null}
                equipment={wo.equipmentId ? equipmentMap.get(wo.equipmentId) || null : null}
                isDbLocked={isDbLocked}
                onSelectOrder={onSelectOrder}
                onSuccessToast={onSuccessToast}
                onErrorToast={onErrorToast}
                onSentToTech={(updated) => setRecentSentOrder(updated)}
              />
            ))}
          </div>
        )}
      </div>

      {/* 2. KHỐI "XỬ LÝ TẠI CỬA HÀNG" (hiển thị ngay các việc đang 'Cửa hàng tự xử lý') */}
      {chtSelfHandlingOrders.length > 0 && (
        <div className="rounded-2xl border border-cyan-300 bg-cyan-50/40 p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-cyan-100 text-cyan-800 flex items-center justify-center shrink-0">
              <Wrench className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm sm:text-base font-black text-slate-900">
                  Đang tự xử lý tại cửa hàng
                </h3>
                <span className="px-2 py-0.5 rounded-full text-xs font-black bg-cyan-600 text-white">
                  {chtSelfHandlingOrders.length}
                </span>
              </div>
              <p className="text-[11px] text-slate-600">
                Cập nhật ảnh TRƯỚC, ghi chú xử lý và ảnh SAU để hoàn tất
              </p>
            </div>
          </div>

          <div className="space-y-3">
            {chtSelfHandlingOrders.map((wo) => {
              const loc = locationMap.get(wo.locationId);
              return (
                <div
                  key={wo.id}
                  className="bg-white rounded-2xl border border-cyan-200 p-3.5 shadow-2xs space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-mono text-[11px] font-black px-2 py-0.5 rounded bg-slate-100 text-slate-800">
                          {wo.code}
                        </span>
                        <StatusBadge status={wo.status} />
                        <span className="text-[11px] text-slate-500">
                          • {loc?.name || wo.requestingStoreName || 'Cửa hàng'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectOrder(wo)}
                        className="text-left text-sm font-black text-slate-900 hover:text-cyan-700 cursor-pointer block"
                      >
                        {wo.title}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectOrder(wo)}
                      className="px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-bold shrink-0 cursor-pointer"
                    >
                      Chi tiết
                    </button>
                  </div>

                  <StoreSelfHandlePanel
                    workOrder={wo}
                    canEdit={true}
                    isDbLocked={isDbLocked}
                    onSuccessToast={onSuccessToast}
                    onErrorToast={onErrorToast}
                    compact
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 3. KHỐI "ĐÃ XỬ LÝ GẦN ĐÂY" */}
      {chtRecentHandledOrders.length > 0 && (
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-teal-600" />
              <h3 className="text-sm font-black text-slate-900">
                Đã xử lý gần đây
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600">
                {chtRecentHandledOrders.length}
              </span>
            </div>
            {chtRecentHandledOrders.length > 5 && (
              <button
                type="button"
                onClick={() => setShowAllRecent((v) => !v)}
                className="text-xs font-bold text-blue-600 hover:text-blue-700 cursor-pointer"
              >
                {showAllRecent ? 'Thu gọn' : `Xem tất cả (${chtRecentHandledOrders.length})`}
              </button>
            )}
          </div>

          <div className="divide-y divide-slate-100">
            {displayedRecent.map((wo) => {
              const loc = locationMap.get(wo.locationId);
              const doneAt = wo.selfHandledAt || wo.triageAt || wo.completedAt || wo.updatedAt || wo.createdAt;
              return (
                <button
                  key={wo.id}
                  type="button"
                  onClick={() => onSelectOrder(wo)}
                  className="w-full text-left py-2.5 first:pt-0 last:pb-0 hover:bg-slate-50/80 px-2 -mx-2 rounded-xl transition-colors cursor-pointer flex items-start justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[11px] font-black text-slate-700">
                        {wo.code}
                      </span>
                      <StatusBadge status={wo.status} />
                      <span className="text-[11px] text-slate-400">
                        {formatDateTime(doneAt)}
                      </span>
                    </div>
                    <div className="text-xs sm:text-sm font-bold text-slate-900 line-clamp-1">
                      {wo.title}
                    </div>
                    {wo.status === 'Cửa hàng đã xử lý' && wo.selfHandleNote && (
                      <div className="text-[11px] text-teal-800 line-clamp-1">
                        Ghi chú tự xử lý: {wo.selfHandleNote}
                      </div>
                    )}
                    {(wo.status === 'Cửa hàng từ chối' || (wo.status as string) === 'Bị từ chối') &&
                      wo.triageNote && (
                        <div className="text-[11px] text-rose-700 line-clamp-1">
                          Lý do từ chối: {wo.triageNote}
                        </div>
                      )}
                    <div className="text-[11px] text-slate-500">
                      {loc?.name || wo.requestingStoreName || 'Cửa hàng'}
                      {wo.reportedByName ? ` • Báo bởi: ${wo.reportedByName}` : ''}
                    </div>
                  </div>
                  <span className="text-[11px] font-bold text-blue-600 shrink-0 mt-1">
                    Xem
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Zalo Share Modal sau khi gửi kỹ thuật */}
      {zaloShareOrder && (
        <ZaloShareModal
          isOpen={true}
          onClose={() => setZaloShareOrder(null)}
          workOrder={zaloShareOrder}
          location={locationMap.get(zaloShareOrder.locationId) || null}
          equipment={
            zaloShareOrder.equipmentId
              ? equipmentMap.get(zaloShareOrder.equipmentId) || null
              : null
          }
          type="assign"
          onSuccessToast={onSuccessToast}
          onErrorToast={onErrorToast}
        />
      )}
    </div>
  );
};
