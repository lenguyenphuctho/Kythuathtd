import React, { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  X,
  Edit3,
  RefreshCw,
  CalendarClock,
  RotateCcw,
  Trash2,
  MapPin,
  User,
  Calendar,
  Clock,
  AlertTriangle,
  Loader2,
  Image as ImageIcon,
  ZoomIn,
} from 'lucide-react';
import { db } from '../../services/firebase';
import { PHOTO_STORAGE } from '../../config/photoStorage';
import { ToolLoan, ToolMachine, ToolPhoto } from '../../types';
import {
  fetchOriginalMachinePhotoUrl,
  getMachineOverdueDays,
} from '../../services/toolMachineService';
import { formatDate, formatDateTime, formatVND } from '../../utils/formatters';

interface MachineDetailModalProps {
  machine: ToolMachine | null;
  machineValue: number;
  loans: ToolLoan[];
  onClose: () => void;
  onEdit: (machine: ToolMachine) => void;
  onChangeStatus: (machine: ToolMachine) => void;
  onExtendDue: (machine: ToolMachine) => void;
  onRecall: (machine: ToolMachine) => void;
  onDelete: (machine: ToolMachine) => void;
}

export function getMachineStatusBadgeClass(status: string): string {
  switch (status) {
    case 'Còn dùng':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    case 'Đang mượn':
      return 'bg-blue-50 text-blue-700 border-blue-200';
    case 'Đang sửa':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'Hỏng':
      return 'bg-orange-50 text-orange-800 border-orange-200';
    case 'Mất':
      return 'bg-rose-50 text-rose-700 border-rose-200';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200';
  }
}

export const MachineDetailModal: React.FC<MachineDetailModalProps> = ({
  machine,
  machineValue,
  loans,
  onClose,
  onEdit,
  onChangeStatus,
  onExtendDue,
  onRecall,
  onDelete,
}) => {
  const [photos, setPhotos] = useState<ToolPhoto[]>([]);
  const [isLoadingPhotos, setIsLoadingPhotos] = useState(false);

  // Lightbox xem ảnh (ưu tiên imageData trong Firestore; ảnh cũ chỉ có driveFileId hiện chú thích hoặc tải Drive)
  const [previewPhoto, setPreviewPhoto] = useState<ToolPhoto | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewDriveNotice, setPreviewDriveNotice] = useState(false);
  const [isLoadingPreview, setIsLoadingPreview] = useState(false);

  useEffect(() => {
    if (!machine) {
      setPhotos([]);
      return;
    }

    setIsLoadingPhotos(true);
    const q = query(
      collection(db, 'toolPhotos'),
      where('machineId', '==', machine.id)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ ...(d.data() as Omit<ToolPhoto, 'id'>), id: d.id }))
          .filter((p) => p.kind === 'machine')
          .sort((a, b) => (a.takenAt || '').localeCompare(b.takenAt || ''));
        setPhotos(list);
        setIsLoadingPhotos(false);
      },
      (err) => {
        console.warn('Could not load toolPhotos:', err);
        setIsLoadingPhotos(false);
      }
    );
    return () => unsub();
  }, [machine?.id]);

  useEffect(() => {
    if (!previewPhoto) {
      setPreviewUrl(null);
      setPreviewDriveNotice(false);
      setIsLoadingPreview(false);
      return;
    }

    if (previewPhoto.imageData) {
      setPreviewUrl(previewPhoto.imageData);
      setPreviewDriveNotice(false);
      setIsLoadingPreview(false);
      return;
    }

    if (!previewPhoto.driveFileId || PHOTO_STORAGE === 'firestore') {
      setPreviewUrl(previewPhoto.thumb || null);
      setPreviewDriveNotice(Boolean(previewPhoto.driveFileId));
      setIsLoadingPreview(false);
      return;
    }

    const controller = new AbortController();
    let activeObjectUrl: string | null = null;
    setPreviewUrl(null);
    setPreviewDriveNotice(false);
    setIsLoadingPreview(true);

    fetchOriginalMachinePhotoUrl(
      previewPhoto.driveFileId,
      previewPhoto.loanId,
      controller.signal
    )
      .then((url) => {
        activeObjectUrl = url;
        setPreviewUrl(url);
        setIsLoadingPreview(false);
      })
      .catch((err: any) => {
        if (err?.name === 'AbortError') return;
        setPreviewUrl(previewPhoto.thumb || null);
        setPreviewDriveNotice(true);
        setIsLoadingPreview(false);
      });

    return () => {
      controller.abort();
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [previewPhoto?.id, previewPhoto?.imageData, previewPhoto?.driveFileId, previewPhoto?.loanId]);

  const machineLoans = useMemo(() => {
    if (!machine) return [];
    return [...loans]
      .filter((l) => l.machineId === machine.id)
      .sort((a, b) => (b.borrowedAt || '').localeCompare(a.borrowedAt || ''));
  }, [loans, machine]);

  const photosByLoan = useMemo(() => {
    const map = new Map<string, { before: ToolPhoto[]; after: ToolPhoto[] }>();
    for (const p of photos) {
      const entry = map.get(p.loanId) || { before: [], after: [] };
      if (p.phase === 'before') entry.before.push(p);
      else entry.after.push(p);
      map.set(p.loanId, entry);
    }
    return map;
  }, [photos]);

  if (!machine) return null;

  const overdueDays = getMachineOverdueDays(machine.status, machine.expectedReturnDate);
  const isBorrowed = machine.status === 'Đang mượn';

  return (
    <>
      <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
        <div className="bg-white w-full sm:max-w-4xl max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
          {/* Header */}
          <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
                  {machine.name}
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border ${getMachineStatusBadgeClass(
                    machine.status
                  )}`}
                >
                  {machine.status}
                </span>
                {overdueDays > 0 && (
                  <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-bold bg-rose-600 text-white">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Quá hạn trả {overdueDays} ngày
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 mt-1">
                Mã tài sản: {machine.assetCode || 'Chưa có'} • Nơi cất:{' '}
                {machine.storageLocation || 'Phòng kỹ thuật'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
              aria-label="Đóng"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Body */}
          <div className="flex-1 overflow-y-auto p-5 space-y-5">
            {/* Info Cards + Admin Action Toolbar */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] font-semibold text-slate-500">Nơi cất</div>
                <div className="text-sm font-bold text-slate-900 mt-1">
                  {machine.storageLocation || 'Phòng kỹ thuật'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] font-semibold text-slate-500">Ngày mua</div>
                <div className="text-sm font-bold text-slate-900 mt-1">
                  {machine.purchaseDate ? formatDate(machine.purchaseDate) : '-'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200">
                <div className="text-[11px] font-semibold text-blue-800">Giá trị máy</div>
                <div className="text-sm font-extrabold text-blue-700 mt-1">
                  {formatVND(machineValue)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] font-semibold text-slate-500">
                  {isBorrowed ? 'Người đang giữ' : 'Cập nhật gần nhất'}
                </div>
                <div className="text-sm font-bold text-slate-900 mt-1 truncate">
                  {isBorrowed
                    ? machine.currentHolderName || '-'
                    : formatDate(machine.updatedAt)}
                </div>
              </div>
            </div>

            {isBorrowed && (
              <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-950 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div>
                    Đang mượn bởi <strong>{machine.currentHolderName}</strong> tại cơ sở{' '}
                    <strong>{machine.currentSiteName || '-'}</strong>
                  </div>
                  <div className="text-blue-800">
                    Mượn lúc: {formatDateTime(machine.lastBorrowedAt)} • Dự kiến trả:{' '}
                    <strong>{formatDate(machine.expectedReturnDate)}</strong>
                  </div>
                </div>
              </div>
            )}

            {machine.statusNote && (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                <span className="font-bold text-slate-900">Ghi chú máy: </span>
                {machine.statusNote}
              </div>
            )}

            {/* Admin Actions */}
            <div className="flex flex-wrap items-center gap-2 pt-1 border-b border-slate-200 pb-4">
              <button
                type="button"
                onClick={() => onEdit(machine)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 text-slate-700 border border-slate-300 text-xs font-semibold"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Sửa thông tin</span>
              </button>

              {isBorrowed ? (
                <>
                  <button
                    type="button"
                    onClick={() => onExtendDue(machine)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>Gia hạn</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRecall(machine)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Thu hồi về</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => onChangeStatus(machine)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-xs font-semibold"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Đổi tình trạng</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(machine)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-semibold ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Xóa máy</span>
                  </button>
                </>
              )}
            </div>

            {/* Loan History */}
            <div>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-sm font-bold text-slate-900">
                  Lịch sử mượn trả ({machineLoans.length} lượt)
                </h3>
                {isLoadingPhotos && (
                  <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Đang tải ảnh...
                  </span>
                )}
              </div>

              {machineLoans.length === 0 ? (
                <div className="p-8 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-500">
                  Máy này chưa có lịch sử mượn trả nào.
                </div>
              ) : (
                <div className="space-y-3">
                  {machineLoans.map((loan) => {
                    const loanPhotos = photosByLoan.get(loan.id) || {
                      before: [],
                      after: [],
                    };
                    const loanOverdue =
                      loan.status === 'Đang mượn'
                        ? getMachineOverdueDays('Đang mượn', loan.expectedReturnDate)
                        : 0;

                    return (
                      <div
                        key={loan.id}
                        className="p-4 rounded-xl border border-slate-200 bg-slate-50/60 space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="inline-flex items-center gap-1 text-sm font-bold text-slate-900">
                                <User className="w-3.5 h-3.5 text-slate-500" />
                                {loan.borrowerName}
                              </span>
                              <span className="inline-flex items-center gap-1 text-xs text-slate-600">
                                <MapPin className="w-3.5 h-3.5 text-slate-400" />
                                {loan.siteName}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                              <span className="inline-flex items-center gap-1">
                                <Clock className="w-3.5 h-3.5 text-slate-400" />
                                Mượn: <strong>{formatDateTime(loan.borrowedAt)}</strong>
                              </span>
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                                Dự kiến trả: <strong>{formatDate(loan.expectedReturnDate)}</strong>
                              </span>
                              {loan.returnedAt && (
                                <span>
                                  Ngày trả: <strong>{formatDateTime(loan.returnedAt)}</strong>
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-md text-xs font-semibold border ${
                                loan.status === 'Đang mượn'
                                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}
                            >
                              {loan.status}
                            </span>
                            {loanOverdue > 0 && (
                              <span className="px-2 py-0.5 rounded-md text-xs font-bold bg-rose-600 text-white">
                                Quá hạn trả {loanOverdue} ngày
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Tình trạng trước và sau */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                          <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                            <div className="font-semibold text-slate-500 mb-0.5">
                              Tình trạng lúc mượn (Trước)
                            </div>
                            <div className="text-slate-800">
                              {loan.conditionBefore || 'Không có ghi chú'}
                            </div>
                          </div>
                          <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                            <div className="font-semibold text-slate-500 mb-0.5">
                              Tình trạng khi trả (Sau)
                            </div>
                            {loan.status === 'Đã trả' ? (
                              <div className="text-slate-800">
                                <span
                                  className={`font-bold ${
                                    loan.conditionAfter === 'Mất'
                                      ? 'text-rose-700'
                                      : loan.conditionAfter === 'Hỏng'
                                      ? 'text-orange-700'
                                      : 'text-emerald-700'
                                  }`}
                                >
                                  {loan.conditionAfter || 'Tốt'}
                                </span>
                                {loan.noteAfter ? ` — ${loan.noteAfter}` : ''}
                              </div>
                            ) : (
                              <div className="text-slate-400 italic">Chưa trả máy</div>
                            )}
                          </div>
                        </div>

                        {/* Ảnh Trước và Sau */}
                        {(loanPhotos.before.length > 0 || loanPhotos.after.length > 0) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            <div>
                              <div className="text-[11px] font-bold text-slate-600 mb-1.5 flex items-center gap-1">
                                <ImageIcon className="w-3.5 h-3.5" />
                                Ảnh Trước ({loanPhotos.before.length})
                              </div>
                              {loanPhotos.before.length === 0 ? (
                                <div className="text-[11px] text-slate-400 italic">Chưa có ảnh</div>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {loanPhotos.before.map((photo) => {
                                    const thumbSrc = photo.thumb || photo.imageData || '';
                                    return (
                                      <button
                                        key={photo.id}
                                        type="button"
                                        onClick={() => setPreviewPhoto(photo)}
                                        className="relative group w-20 h-20 rounded-lg overflow-hidden border border-slate-300 bg-slate-100 shrink-0"
                                        title="Bấm để phóng to ảnh"
                                      >
                                        {thumbSrc ? (
                                          <img
                                            src={thumbSrc}
                                            alt="Ảnh trước khi mượn"
                                            className="w-full h-full object-cover"
                                          />
                                        ) : (
                                          <span className="w-full h-full flex items-center justify-center p-1 text-[10px] font-semibold text-slate-600 text-center bg-slate-100">
                                            Ảnh lưu ở Drive
                                          </span>
                                        )}
                                        <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 flex items-center justify-center transition-colors">
                                          <ZoomIn className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>

                            <div>
                              <div className="text-[11px] font-bold text-slate-600 mb-1.5 flex items-center gap-1">
                                <ImageIcon className="w-3.5 h-3.5" />
                                Ảnh Sau ({loanPhotos.after.length})
                              </div>
                              {loanPhotos.after.length === 0 ? (
                                <div className="text-[11px] text-slate-400 italic">
                                  {loan.status === 'Đã trả' ? 'Không có ảnh' : 'Chưa trả máy'}
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {loanPhotos.after.map((photo) => {
                                    const thumbSrc = photo.thumb || photo.imageData || '';
                                    return (
                                      <button
                                        key={photo.id}
                                        type="button"
                                        onClick={() => setPreviewPhoto(photo)}
                                        className="relative group w-20 h-20 rounded-lg overflow-hidden border border-slate-300 bg-slate-100 shrink-0"
                                        title="Bấm để phóng to ảnh"
                                      >
                                        {thumbSrc ? (
                                          <img
                                            src={thumbSrc}
                                            alt="Ảnh sau khi trả"
                                            className="w-full h-full object-cover"
                                          />
                                        ) : (
                                          <span className="w-full h-full flex items-center justify-center p-1 text-[10px] font-semibold text-slate-600 text-center bg-slate-100">
                                            Ảnh lưu ở Drive
                                          </span>
                                        )}
                                        <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 flex items-center justify-center transition-colors">
                                          <ZoomIn className="w-4 h-4 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                                        </span>
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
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

      {/* Lightbox xem ảnh gốc Google Drive */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-[70] bg-black/90 flex flex-col items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div className="w-full max-w-4xl flex items-center justify-between text-white mb-3">
            <div className="text-xs sm:text-sm font-semibold">
              {previewPhoto.phase === 'before' ? 'Ảnh Trước khi mượn' : 'Ảnh Sau khi trả'} •{' '}
              {formatDateTime(previewPhoto.takenAt)}
            </div>
            <button
              type="button"
              onClick={() => setPreviewPhoto(null)}
              className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
              aria-label="Đóng ảnh"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <div
            className="max-w-4xl max-h-[82vh] flex flex-col items-center justify-center gap-2.5"
            onClick={(e) => e.stopPropagation()}
          >
            {isLoadingPreview ? (
              <div className="flex flex-col items-center gap-2 text-white/80 text-sm p-8">
                <Loader2 className="w-8 h-8 animate-spin" />
                <span>Đang tải ảnh gốc từ Google Drive...</span>
              </div>
            ) : previewUrl ? (
              <>
                <img
                  src={previewUrl}
                  alt="Ảnh máy móc"
                  className="max-w-full max-h-[76vh] object-contain rounded-xl shadow-2xl"
                />
                {previewDriveNotice && (
                  <span className="px-3 py-1 rounded-lg bg-slate-800/90 border border-slate-700 text-xs text-slate-200">
                    Ảnh lưu ở Drive
                  </span>
                )}
              </>
            ) : (
              <div className="p-6 rounded-2xl bg-slate-900 border border-slate-700 text-center space-y-2 max-w-sm">
                <ImageIcon className="w-8 h-8 text-slate-400 mx-auto" />
                <p className="text-xs font-medium text-slate-200">
                  Ảnh lưu ở Drive
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
};
