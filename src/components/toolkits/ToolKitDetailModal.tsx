import React, { useState, useMemo } from 'react';
import {
  X,
  FileText,
  Download,
  Loader2,
  Calendar,
  User,
  UserCheck,
  Clock,
  CheckCircle2,
  RotateCcw,
  RefreshCw,
  AlertTriangle,
  Check,
  Image as ImageIcon,
} from 'lucide-react';
import {
  CompanySettings,
  ToolKit,
  ToolKitEvent,
  ToolKitItem,
  ToolKitPhoto,
  ToolKitValue,
  UserProfile,
} from '../../types';
import { formatDate, formatDateTime, formatVND } from '../../utils/formatters';
import { isMobileOrTabletDevice } from '../../utils/exportUtils';
import {
  exportToolKitHandoverPdf,
  exportToolKitRecallPdf,
} from '../../utils/toolKitPdfExport';
import {
  getKitItemSupplementOverdueDays,
  kitHasOverdueSupplement,
} from '../../services/toolKitService';
import {
  ToolKitConfirmSupplementModal,
  ToolKitMarkLostModal,
  ToolKitReplaceModal,
} from './ToolKitAdminActionModals';

interface ToolKitDetailModalProps {
  kit: ToolKit | null;
  valueDoc: ToolKitValue | null;
  events: ToolKitEvent[];
  kitPhotos: ToolKitPhoto[];
  currentAdmin: UserProfile;
  companyProfile: CompanySettings | null;
  onClose: () => void;
  onRequestRecall: (kit: ToolKit) => void;
  onPreviewPhoto: (photo: ToolKitPhoto) => void;
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

export function getKitItemStatusBadgeClass(status?: string): string {
  switch (status) {
    case 'Chờ mua bổ sung':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Hỏng':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'Mất':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    case 'Đủ':
    default:
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  }
}

export function getKitEventTypeLabel(ev: ToolKitEvent): string {
  switch (ev.type) {
    case 'giao':
      return 'Bàn giao bộ đồ nghề';
    case 'đổi mới':
      return 'Đổi mới đồ nghề';
    case 'mất':
      return 'Xác nhận mất (chờ bổ sung)';
    case 'bổ sung':
      return 'Xác nhận đã mua bổ sung';
    case 'thu hồi':
      return 'Thu hồi bộ đồ nghề';
    default:
      return ev.type || 'Cập nhật';
  }
}

export const ToolKitDetailModal: React.FC<ToolKitDetailModalProps> = ({
  kit,
  valueDoc,
  events,
  kitPhotos,
  currentAdmin,
  companyProfile,
  onClose,
  onRequestRecall,
  onPreviewPhoto,
  onSuccessToast,
  onErrorToast,
}) => {
  const [isExporting, setIsExporting] = useState(false);
  const [isDownloadingDirect, setIsDownloadingDirect] = useState(false);
  const isMobileDevice = useMemo(() => isMobileOrTabletDevice(), []);

  // Direct Admin Action Modals
  const [replaceTargetItem, setReplaceTargetItem] = useState<ToolKitItem | null>(null);
  const [markLostTargetItem, setMarkLostTargetItem] = useState<ToolKitItem | null>(null);
  const [restockTargetItem, setRestockTargetItem] = useState<ToolKitItem | null>(null);

  const unitPriceMap = useMemo(() => {
    const map = new Map<number, number>();
    if (valueDoc?.items) {
      for (const item of valueDoc.items) {
        map.set(item.no, item.unitPrice || 0);
      }
    }
    return map;
  }, [valueDoc]);

  const sortedItems = useMemo(() => {
    if (!kit?.items) return [];
    return [...kit.items].sort((a, b) => (a.no || 0) - (b.no || 0));
  }, [kit]);

  const sortedEvents = useMemo(() => {
    return [...events].sort((a, b) => (b.at || '').localeCompare(a.at || ''));
  }, [events]);

  const photosByEventId = useMemo(() => {
    const map = new Map<string, ToolKitPhoto[]>();
    for (const p of kitPhotos) {
      if (p.refType === 'event' && p.refId) {
        const list = map.get(p.refId) || [];
        list.push(p);
        map.set(p.refId, list);
      }
    }
    return map;
  }, [kitPhotos]);

  if (!kit) return null;

  const isActiveKit = kit.status === 'Đang giữ';
  const isRecalledKit = kit.status === 'Đã thu hồi';
  const hasOverdue = kitHasOverdueSupplement(kit);

  const recallEvent = sortedEvents.find((e) => e.type === 'thu hồi');
  const recallReceiverName = kit.returnedByName || recallEvent?.actorName || '';

  const computedTotal =
    typeof valueDoc?.total === 'number'
      ? valueDoc.total
      : sortedItems.reduce(
          (sum, item) => sum + (item.qty || 0) * (unitPriceMap.get(item.no) || 0),
          0
        );

  const handleExportPdf = async (
    mode: 'handover' | 'recall',
    forceDownload: boolean
  ) => {
    if (forceDownload) setIsDownloadingDirect(true);
    else setIsExporting(true);

    try {
      const result =
        mode === 'recall'
          ? await exportToolKitRecallPdf(
              { kit, receiverName: recallReceiverName, companyProfile },
              { forceDownload }
            )
          : await exportToolKitHandoverPdf(
              { kit, companyProfile },
              { forceDownload }
            );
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
      console.error('Export toolkit PDF error:', err);
      onErrorToast('Xuất biên bản PDF thất bại. Vui lòng thử lại.');
    } finally {
      setIsExporting(false);
      setIsDownloadingDirect(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div className="bg-white w-full sm:max-w-5xl max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                  Bộ đồ nghề — {kit.technicianName}
                </h2>
                <span
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                    isRecalledKit
                      ? 'bg-slate-100 text-slate-700 border-slate-300'
                      : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  }`}
                >
                  {isRecalledKit ? (
                    <RotateCcw className="w-3.5 h-3.5" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  {kit.status}
                </span>
                {hasOverdue && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-bold bg-rose-600 text-white">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Quá hạn bổ sung
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Mẫu chuẩn v{kit.templateVersion || 1} • {sortedItems.length} món đồ nghề
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isActiveKit && (
                <button
                  type="button"
                  onClick={() => onRequestRecall(kit)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-semibold transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Thu hồi bộ</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* General Info + Export Buttons */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="lg:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                    <User className="w-3.5 h-3.5" />
                    <span>Nhân viên nhận</span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1">
                    {kit.technicianName}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>{isRecalledKit ? 'Người thu hồi' : 'Người bàn giao'}</span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1">
                    {isRecalledKit
                      ? recallReceiverName || kit.issuedByName
                      : kit.issuedByName}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                    <Calendar className="w-3.5 h-3.5" />
                    <span>{isRecalledKit ? 'Ngày thu hồi / nhận' : 'Ngày nhận'}</span>
                  </div>
                  <div className="text-sm font-bold text-slate-900 mt-1">
                    {isRecalledKit && kit.returnedAt
                      ? `${formatDate(kit.returnedAt)} (nhận ${formatDate(kit.issuedAt)})`
                      : formatDate(kit.issuedAt)}
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-col justify-between gap-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-semibold text-blue-800">Tổng giá trị bộ</span>
                  <span className="text-base font-extrabold text-blue-700">
                    {formatVND(computedTotal)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleExportPdf(isRecalledKit ? 'recall' : 'handover', false)
                    }
                    disabled={isExporting || isDownloadingDirect}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs transition-colors disabled:opacity-60"
                  >
                    {isExporting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isRecalledKit
                        ? 'Xuất biên bản thu hồi'
                        : 'Xuất biên bản bàn giao'}
                    </span>
                  </button>
                  {isMobileDevice && (
                    <button
                      type="button"
                      onClick={() =>
                        handleExportPdf(isRecalledKit ? 'recall' : 'handover', true)
                      }
                      disabled={isExporting || isDownloadingDirect}
                      className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs font-semibold transition-colors disabled:opacity-60"
                      title="Tải file PDF về máy"
                    >
                      {isDownloadingDirect ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      <span>Tải về</span>
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Items table (Admin sees prices + direct item actions) */}
            <div>
              <h3 className="text-sm font-bold text-slate-900 mb-2">
                Danh sách đồ nghề ({sortedItems.length} món)
              </h3>
              <div className="border border-slate-200 rounded-xl overflow-x-auto">
                <table className="w-full text-left border-collapse min-w-[740px]">
                  <thead>
                    <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                      <th className="py-2.5 px-3 w-12 text-center">STT</th>
                      <th className="py-2.5 px-3">Tên thiết bị</th>
                      <th className="py-2.5 px-3 w-16 text-center">SL</th>
                      <th className="py-2.5 px-3 w-40 text-center">Tình trạng</th>
                      <th className="py-2.5 px-3 w-28 text-right">Đơn giá</th>
                      <th className="py-2.5 px-3 w-28 text-right">Thành tiền</th>
                      {isActiveKit && (
                        <th className="py-2.5 px-3 w-56 text-right">Thao tác trực tiếp</th>
                      )}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {sortedItems.map((item, idx) => {
                      const price = unitPriceMap.get(item.no) ?? 0;
                      const lineTotal = (item.qty || 0) * price;
                      const overdueDays = getKitItemSupplementOverdueDays(item);
                      const isWaitingSupplement = item.status === 'Chờ mua bổ sung';

                      return (
                        <tr key={`${item.no}_${idx}`} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 text-center text-xs font-semibold text-slate-500">
                            {item.no || idx + 1}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="text-xs sm:text-sm font-medium text-slate-900">
                              {item.name}
                            </div>
                            {item.note && (
                              <div className="text-[11px] text-slate-500 mt-0.5">
                                Ghi chú: {item.note}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center text-xs sm:text-sm font-semibold text-slate-800">
                            {item.qty}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <span
                                className={`inline-block px-2 py-0.5 rounded-md text-xs font-semibold border ${getKitItemStatusBadgeClass(
                                  item.status
                                )}`}
                              >
                                {item.status || 'Đủ'}
                              </span>
                              {isWaitingSupplement && item.replaceDeadline && (
                                <span className="text-[11px] text-slate-600">
                                  Hạn: {formatDate(item.replaceDeadline)}
                                </span>
                              )}
                              {overdueDays >= 1 && (
                                <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-600 text-white">
                                  Quá hạn bổ sung ({overdueDays}d)
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right text-xs text-slate-700 whitespace-nowrap">
                            {formatVND(price)}
                          </td>
                          <td className="py-2.5 px-3 text-right text-xs font-semibold text-slate-900 whitespace-nowrap">
                            {formatVND(lineTotal)}
                          </td>
                          {isActiveKit && (
                            <td className="py-2.5 px-3 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setReplaceTargetItem(item)}
                                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white text-[11px] font-semibold transition-colors"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>Đổi mới</span>
                                </button>
                                {!isWaitingSupplement && (
                                  <button
                                    type="button"
                                    onClick={() => setMarkLostTargetItem(item)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-600 text-amber-800 hover:text-white text-[11px] font-semibold transition-colors"
                                  >
                                    <AlertTriangle className="w-3 h-3" />
                                    <span>Báo mất</span>
                                  </button>
                                )}
                                {(isWaitingSupplement || item.status === 'Mất') && (
                                  <button
                                    type="button"
                                    onClick={() => setRestockTargetItem(item)}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white text-[11px] font-semibold transition-colors"
                                  >
                                    <Check className="w-3 h-3" />
                                    <span>Xác nhận bổ sung</span>
                                  </button>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-50 border-t border-slate-200">
                      <td
                        colSpan={5}
                        className="py-2.5 px-3 text-right text-xs font-bold text-slate-700 uppercase"
                      >
                        Tổng giá trị bộ đồ nghề
                      </td>
                      <td className="py-2.5 px-3 text-right text-sm font-extrabold text-blue-700 whitespace-nowrap">
                        {formatVND(computedTotal)}
                      </td>
                      {isActiveKit && <td />}
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>

            {/* Event log */}
            <div>
              <h3 className="text-sm font-bold text-slate-900 mb-2">
                Nhật ký sự kiện ({sortedEvents.length})
              </h3>
              {sortedEvents.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 rounded-xl bg-slate-50 border border-slate-200">
                  Chưa có nhật ký sự kiện nào.
                </p>
              ) : (
                <div className="space-y-2">
                  {sortedEvents.map((ev) => {
                    const evPhotos = photosByEventId.get(ev.id) || [];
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
                              Thực hiện bởi:{' '}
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
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {evPhotos.map((ph) => {
                              const thumbSrc = ph.thumb || ph.imageData;
                              return (
                                <button
                                  key={ph.id}
                                  type="button"
                                  onClick={() => onPreviewPhoto(ph)}
                                  className="group relative w-14 h-14 rounded-lg overflow-hidden border border-slate-300 bg-white shrink-0"
                                  title={
                                    ph.phase === 'new'
                                      ? 'Ảnh món mới'
                                      : ph.phase === 'old'
                                      ? 'Ảnh món hỏng thu hồi'
                                      : 'Ảnh'
                                  }
                                >
                                  {thumbSrc ? (
                                    <img
                                      src={thumbSrc}
                                      alt="Ảnh sự kiện"
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                                      <ImageIcon className="w-4 h-4" />
                                    </div>
                                  )}
                                  <span className="absolute bottom-0 inset-x-0 bg-slate-900/70 text-[9px] font-semibold text-white text-center py-0.5">
                                    {ph.phase === 'new'
                                      ? 'Mới'
                                      : ph.phase === 'old'
                                      ? 'Hỏng cũ'
                                      : 'Ảnh'}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Direct Admin Action Modals */}
      <ToolKitReplaceModal
        isOpen={Boolean(replaceTargetItem)}
        kit={kit}
        item={replaceTargetItem}
        currentAdmin={currentAdmin}
        onClose={() => setReplaceTargetItem(null)}
        onSuccess={onSuccessToast}
        onError={onErrorToast}
      />

      <ToolKitMarkLostModal
        isOpen={Boolean(markLostTargetItem)}
        kit={kit}
        item={markLostTargetItem}
        currentAdmin={currentAdmin}
        onClose={() => setMarkLostTargetItem(null)}
        onSuccess={onSuccessToast}
        onError={onErrorToast}
      />

      <ToolKitConfirmSupplementModal
        isOpen={Boolean(restockTargetItem)}
        kit={kit}
        item={restockTargetItem}
        currentAdmin={currentAdmin}
        onClose={() => setRestockTargetItem(null)}
        onSuccess={onSuccessToast}
        onError={onErrorToast}
      />
    </>
  );
};
