import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  ClipboardCheck,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Trash2,
  Image as ImageIcon,
  Calendar,
  Camera,
  Lock,
  AlertCircle,
} from 'lucide-react';
import {
  ToolKitCheck,
  ToolKitCheckItemResult,
  ToolKitCheckItemState,
  ToolKitPhoto,
  UserProfile,
} from '../../types';
import {
  getToolKitCheckOverdueDays,
  MAX_CHECK_ITEM_PHOTOS,
  MAX_CHECK_OVERALL_PHOTOS,
  MIN_CHECK_OVERALL_PHOTOS,
  submitToolKitCheck,
} from '../../services/toolKitService';
import { formatDate, formatDateTime, getFriendlyErrorMessage } from '../../utils/formatters';
import { KitPhotoPickerField, LocalKitPhotoSlot } from './KitPhotoPickerField';

interface TechToolKitCheckModalProps {
  check: ToolKitCheck | null;
  checkPhotos: ToolKitPhoto[];
  currentUser: UserProfile;
  onClose: () => void;
  onSubmitted: (msg: string) => void;
  onError: (msg: string) => void;
  onPreviewPhoto: (photo: ToolKitPhoto) => void;
}

export const TechToolKitCheckModal: React.FC<TechToolKitCheckModalProps> = ({
  check,
  checkPhotos,
  currentUser,
  onClose,
  onSubmitted,
  onError,
  onPreviewPhoto,
}) => {
  const [results, setResults] = useState<ToolKitCheckItemResult[]>([]);
  const [overallNote, setOverallNote] = useState('');
  const [newOverallPhotos, setNewOverallPhotos] = useState<LocalKitPhotoSlot[]>([]);
  const [newItemPhotosByNo, setNewItemPhotosByNo] = useState<
    Record<number, LocalKitPhotoSlot[]>
  >({});
  const [deletedPhotoIds, setDeletedPhotoIds] = useState<string[]>([]);
  const [expandedPhotoItemNos, setExpandedPhotoItemNos] = useState<Record<number, boolean>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!check) return;
    const sorted = [...(check.results || [])].sort(
      (a, b) => (a.no || 0) - (b.no || 0)
    );
    setResults(
      sorted.map((r) => ({
        no: Number(r.no),
        name: r.name,
        qty: r.qty || 1,
        state: r.state || 'Đủ',
        note: r.note || '',
        photoCount: r.photoCount || 0,
      }))
    );
    setOverallNote(check.overallNote || '');
    setNewOverallPhotos([]);
    setNewItemPhotosByNo({});
    setDeletedPhotoIds([]);
    setExpandedPhotoItemNos({});
    setIsSubmitting(false);
    setErrorMsg(null);
  }, [check?.id, check?.status, check?.updatedAt]);

  const deletedIdSet = useMemo(() => new Set(deletedPhotoIds), [deletedPhotoIds]);

  const keptOverallPhotos = useMemo(() => {
    if (!check) return [];
    return checkPhotos.filter(
      (p) =>
        p.refType === 'check' &&
        p.refId === check.id &&
        p.phase === 'overall' &&
        !deletedIdSet.has(p.id)
    );
  }, [check, checkPhotos, deletedIdSet]);

  const keptItemPhotosByNo = useMemo(() => {
    const map: Record<number, ToolKitPhoto[]> = {};
    if (!check) return map;
    for (const p of checkPhotos) {
      if (
        p.refType === 'check' &&
        p.refId === check.id &&
        p.phase === 'item' &&
        p.itemNo !== undefined &&
        !deletedIdSet.has(p.id)
      ) {
        const no = Number(p.itemNo);
        if (!map[no]) map[no] = [];
        map[no].push(p);
      }
    }
    return map;
  }, [check, checkPhotos, deletedIdSet]);

  const isEditable =
    check?.status === 'Chưa kiểm' || check?.status === 'Cần làm lại';
  const overdueDays = check ? getToolKitCheckOverdueDays(check) : 0;

  // Tổng hợp các điều kiện còn thiếu để khóa nút "Nộp kiểm kê"
  const validationState = useMemo(() => {
    const missing: string[] = [];

    const allSlots: LocalKitPhotoSlot[] = [...newOverallPhotos];
    for (const arr of Object.values(newItemPhotosByNo)) {
      allSlots.push(...arr);
    }
    const compressingCount = allSlots.filter((s) => s.status === 'compressing').length;
    const errorCount = allSlots.filter((s) => s.status === 'error').length;

    if (compressingCount > 0) {
      missing.push(`Đang xử lý nén ${compressingCount} ảnh...`);
    }
    if (errorCount > 0) {
      missing.push(`Có ${errorCount} ảnh bị lỗi, vui lòng xóa hoặc thử lại.`);
    }

    const totalOverall = keptOverallPhotos.length + newOverallPhotos.length;
    if (totalOverall < MIN_CHECK_OVERALL_PHOTOS) {
      missing.push(
        `Chụp/tải tối thiểu ${MIN_CHECK_OVERALL_PHOTOS} ảnh tổng thể bộ đồ nghề (hiện có ${totalOverall}/${MIN_CHECK_OVERALL_PHOTOS}).`
      );
    } else if (totalOverall > MAX_CHECK_OVERALL_PHOTOS) {
      missing.push(
        `Ảnh tổng thể tối đa ${MAX_CHECK_OVERALL_PHOTOS} ảnh (hiện có ${totalOverall}).`
      );
    }

    for (const item of results) {
      if (item.state === 'Hỏng' || item.state === 'Mất') {
        const hasNote = Boolean((item.note || '').trim());
        const itemPhotoCount =
          (keptItemPhotosByNo[item.no]?.length || 0) +
          (newItemPhotosByNo[item.no]?.length || 0);
        const itemMissing: string[] = [];
        if (!hasNote) itemMissing.push('ghi chú');
        if (itemPhotoCount < 1) itemMissing.push('tối thiểu 1 ảnh');
        if (itemMissing.length > 0) {
          missing.push(
            `Món #${item.no} (${item.name}) đang chọn "${item.state}": thiếu ${itemMissing.join(
              ' và '
            )}.`
          );
        }
      }
    }

    return {
      missing,
      isValid: missing.length === 0,
      totalOverall,
    };
  }, [
    keptOverallPhotos.length,
    newOverallPhotos,
    results,
    keptItemPhotosByNo,
    newItemPhotosByNo,
  ]);

  if (!check) return null;

  const updateResult = (
    itemNo: number,
    patch: Partial<Pick<ToolKitCheckItemResult, 'state' | 'note'>>
  ) => {
    setResults((prev) =>
      prev.map((r) => (r.no === itemNo ? { ...r, ...patch } : r))
    );
  };

  const setItemNewPhotos = (
    itemNo: number,
    updater: React.SetStateAction<LocalKitPhotoSlot[]>
  ) => {
    setNewItemPhotosByNo((prev) => {
      const current = prev[itemNo] || [];
      const next = typeof updater === 'function' ? updater(current) : updater;
      return {
        ...prev,
        [itemNo]: next,
      };
    });
  };

  const markExistingPhotoDeleted = (photoId: string) => {
    setDeletedPhotoIds((prev) =>
      prev.includes(photoId) ? prev : [...prev, photoId]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isEditable || !validationState.isValid || isSubmitting) return;

    setErrorMsg(null);
    setIsSubmitting(true);
    try {
      const keptItemPhotoCountByNo: Record<number, number> = {};
      const readyItemPhotosByNo: Record<
        number,
        Array<{ imageData: string; thumb: string; takenAt?: string }>
      > = {};

      for (const item of results) {
        keptItemPhotoCountByNo[item.no] = keptItemPhotosByNo[item.no]?.length || 0;
        const slots = newItemPhotosByNo[item.no] || [];
        readyItemPhotosByNo[item.no] = slots
          .filter((s) => s.status === 'ready' && s.processed)
          .map((s) => ({
            imageData: s.processed!.mainDataUrl,
            thumb: s.processed!.thumbDataUrl,
            takenAt: s.takenAt,
          }));
      }

      const readyOverallPhotos = newOverallPhotos
        .filter((s) => s.status === 'ready' && s.processed)
        .map((s) => ({
          imageData: s.processed!.mainDataUrl,
          thumb: s.processed!.thumbDataUrl,
          takenAt: s.takenAt,
        }));

      await submitToolKitCheck({
        check,
        results,
        overallNote,
        keptOverallPhotoCount: keptOverallPhotos.length,
        newOverallPhotos: readyOverallPhotos,
        keptItemPhotoCountByNo,
        newItemPhotosByNo: readyItemPhotosByNo,
        deletedPhotoIds,
        currentUserUid: currentUser.uid,
        currentUserName:
          currentUser.displayName || currentUser.email || currentUser.uid,
      });

      onSubmitted(
        `Đã nộp phiếu kiểm kê "${check.periodLabel}", đang chờ Admin xác nhận.`
      );
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Nộp phiếu kiểm kê thất bại.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  const statusBadgeClass =
    check.status === 'Đã xác nhận'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : check.status === 'Chờ xác nhận'
      ? 'bg-blue-50 text-blue-700 border-blue-200'
      : check.status === 'Cần làm lại'
      ? 'bg-rose-50 text-rose-700 border-rose-200'
      : 'bg-amber-50 text-amber-800 border-amber-200';

  return (
    <div className="fixed inset-0 z-[60] bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-3xl max-h-[94vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <ClipboardCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 truncate">
                  Kiểm kê bộ đồ nghề — {check.periodLabel}
                </h2>
                {check.isTrial && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200">
                    Chạy thử
                  </span>
                )}
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${statusBadgeClass}`}
                >
                  {check.status}
                </span>
                {overdueDays >= 1 && (
                  <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-600 text-white">
                    Quá hạn kiểm kê
                  </span>
                )}
              </div>
              <div className="text-xs text-slate-500 mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="inline-flex items-center gap-1">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>
                    Thời gian: {formatDate(check.windowStart)} –{' '}
                    {formatDate(check.windowEnd)}
                  </span>
                </span>
                {check.submittedAt && (
                  <span>• Đã nộp: {formatDateTime(check.submittedAt)}</span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span>{errorMsg}</span>
            </div>
          )}

          {check.status === 'Cần làm lại' && check.adminNote && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 space-y-1">
              <div className="text-xs font-bold flex items-center gap-1.5 text-rose-700">
                <AlertTriangle className="w-4 h-4" />
                <span>Yêu cầu làm lại từ Admin ({check.confirmedByName || 'Admin'})</span>
              </div>
              <p className="text-xs text-rose-800">{check.adminNote}</p>
            </div>
          )}

          {check.status === 'Đã xác nhận' && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
              <div className="text-xs font-bold flex items-center gap-1.5 text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  Đã xác nhận bởi {check.confirmedByName || 'Admin'}
                  {check.confirmedAt ? ` lúc ${formatDateTime(check.confirmedAt)}` : ''}
                </span>
              </div>
              {check.adminNote && (
                <p className="text-xs text-emerald-800">Ghi chú: {check.adminNote}</p>
              )}
            </div>
          )}

          {/* 1. Ảnh tổng thể bộ đồ nghề (2-4 ảnh) */}
          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                  1. Ảnh tổng thể bộ đồ nghề{' '}
                  {isEditable && <span className="text-rose-500">*</span>}
                </h3>
                <p className="text-[11px] text-slate-500">
                  Bắt buộc tối thiểu {MIN_CHECK_OVERALL_PHOTOS} và tối đa{' '}
                  {MAX_CHECK_OVERALL_PHOTOS} ảnh chụp toàn bộ đồ nghề hiện có.
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded-md text-xs font-bold ${
                  validationState.totalOverall >= MIN_CHECK_OVERALL_PHOTOS &&
                  validationState.totalOverall <= MAX_CHECK_OVERALL_PHOTOS
                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                }`}
              >
                {validationState.totalOverall}/{MAX_CHECK_OVERALL_PHOTOS}
              </span>
            </div>

            {keptOverallPhotos.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {keptOverallPhotos.map((ph) => (
                  <div
                    key={ph.id}
                    className="relative aspect-square rounded-xl border border-slate-200 bg-white overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => onPreviewPhoto(ph)}
                      className="w-full h-full block"
                      title="Bấm để phóng to"
                    >
                      {ph.thumb || ph.imageData ? (
                        <img
                          src={ph.thumb || ph.imageData}
                          alt="Ảnh tổng thể"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-slate-400">
                          <ImageIcon className="w-5 h-5" />
                        </div>
                      )}
                    </button>
                    {isEditable && (
                      <button
                        type="button"
                        onClick={() => markExistingPhotoDeleted(ph.id)}
                        disabled={isSubmitting}
                        className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600"
                        title="Xóa ảnh"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {isEditable && keptOverallPhotos.length < MAX_CHECK_OVERALL_PHOTOS && (
              <KitPhotoPickerField
                label="Thêm ảnh tổng thể"
                minCount={Math.max(
                  0,
                  MIN_CHECK_OVERALL_PHOTOS - keptOverallPhotos.length
                )}
                maxCount={MAX_CHECK_OVERALL_PHOTOS - keptOverallPhotos.length}
                photos={newOverallPhotos}
                onChange={setNewOverallPhotos}
                disabled={isSubmitting}
              />
            )}
          </div>

          {/* 2. Kiểm đếm từng món (KHÔNG GIÁ) */}
          <div className="border border-slate-200 rounded-2xl overflow-hidden">
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-xs sm:text-sm font-bold text-slate-900">
                2. Kiểm tra từng món đồ nghề ({results.length} món)
              </h3>
              <span className="text-[11px] text-slate-500">
                Món Hỏng/Mất bắt buộc ghi chú + ≥ 1 ảnh
              </span>
            </div>

            <div className="divide-y divide-slate-100">
              {results.map((item) => {
                const isIssue = item.state === 'Hỏng' || item.state === 'Mất';
                const existingItemPhotos = keptItemPhotosByNo[item.no] || [];
                const addedSlots = newItemPhotosByNo[item.no] || [];
                const totalItemPhotos =
                  existingItemPhotos.length + addedSlots.length;
                const showPicker =
                  isEditable &&
                  (isIssue ||
                    addedSlots.length > 0 ||
                    Boolean(expandedPhotoItemNos[item.no]));

                return (
                  <div key={item.no} className="p-3.5 space-y-2.5">
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs sm:text-sm font-semibold text-slate-900">
                          #{item.no} {item.name}{' '}
                          <span className="text-slate-500 font-normal">
                            (SL: {item.qty})
                          </span>
                        </div>
                      </div>

                      {isEditable ? (
                        <div className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50 self-start sm:self-auto shrink-0">
                          {(['Đủ', 'Hỏng', 'Mất'] as ToolKitCheckItemState[]).map(
                            (st) => (
                              <button
                                key={st}
                                type="button"
                                disabled={isSubmitting}
                                onClick={() => updateResult(item.no, { state: st })}
                                className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                                  item.state === st
                                    ? st === 'Đủ'
                                      ? 'bg-emerald-600 text-white'
                                      : st === 'Hỏng'
                                      ? 'bg-amber-600 text-white'
                                      : 'bg-rose-600 text-white'
                                    : 'text-slate-600 hover:bg-white'
                                }`}
                              >
                                {st}
                              </button>
                            )
                          )}
                        </div>
                      ) : (
                        <span
                          className={`px-2.5 py-0.5 rounded-md text-xs font-semibold border self-start sm:self-auto ${
                            item.state === 'Đủ'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              : item.state === 'Hỏng'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : 'bg-rose-50 text-rose-700 border-rose-200'
                          }`}
                        >
                          {item.state}
                        </span>
                      )}
                    </div>

                    {isEditable ? (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                        <input
                          type="text"
                          value={item.note}
                          disabled={isSubmitting}
                          onChange={(e) =>
                            updateResult(item.no, { note: e.target.value })
                          }
                          placeholder={
                            isIssue
                              ? 'Bắt buộc nhập mô tả tình trạng hỏng/mất...'
                              : 'Ghi chú (không bắt buộc)...'
                          }
                          className={`flex-1 px-3 py-1.5 rounded-lg border text-xs text-slate-900 outline-none ${
                            isIssue && !item.note.trim()
                              ? 'border-rose-300 bg-rose-50/40 focus:border-rose-500'
                              : 'border-slate-300 bg-white focus:border-blue-500'
                          }`}
                        />
                        {!showPicker && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedPhotoItemNos((prev) => ({
                                ...prev,
                                [item.no]: true,
                              }))
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-medium self-start sm:self-auto shrink-0"
                          >
                            <Camera className="w-3.5 h-3.5 text-blue-600" />
                            <span>Thêm ảnh ({totalItemPhotos})</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      item.note && (
                        <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1.5">
                          Ghi chú: {item.note}
                        </div>
                      )
                    )}

                    {/* Ảnh hiện có của món */}
                    {existingItemPhotos.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {existingItemPhotos.map((ph) => (
                          <div
                            key={ph.id}
                            className="relative w-14 h-14 rounded-lg overflow-hidden border border-slate-300 bg-slate-100"
                          >
                            <button
                              type="button"
                              onClick={() => onPreviewPhoto(ph)}
                              className="w-full h-full block"
                              title="Bấm để phóng to"
                            >
                              {ph.thumb || ph.imageData ? (
                                <img
                                  src={ph.thumb || ph.imageData}
                                  alt={`Ảnh món #${item.no}`}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ImageIcon className="w-4 h-4 text-slate-400 m-auto" />
                              )}
                            </button>
                            {isEditable && (
                              <button
                                type="button"
                                onClick={() => markExistingPhotoDeleted(ph.id)}
                                disabled={isSubmitting}
                                className="absolute top-0.5 right-0.5 w-5 h-5 rounded-full bg-slate-900/75 text-white flex items-center justify-center hover:bg-rose-600"
                                title="Xóa ảnh"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Picker thêm ảnh cho món */}
                    {showPicker &&
                      existingItemPhotos.length < MAX_CHECK_ITEM_PHOTOS && (
                        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                          <KitPhotoPickerField
                            label={`Ảnh món #${item.no}`}
                            minCount={
                              isIssue && existingItemPhotos.length === 0 ? 1 : 0
                            }
                            maxCount={
                              MAX_CHECK_ITEM_PHOTOS - existingItemPhotos.length
                            }
                            photos={addedSlots}
                            onChange={(updater) =>
                              setItemNewPhotos(item.no, updater)
                            }
                            disabled={isSubmitting}
                          />
                        </div>
                      )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* 3. Ghi chú chung */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              3. Ghi chú chung (không bắt buộc)
            </label>
            {isEditable ? (
              <textarea
                rows={2}
                value={overallNote}
                disabled={isSubmitting}
                onChange={(e) => setOverallNote(e.target.value)}
                placeholder="Ghi chú thêm về bộ đồ nghề trong kỳ kiểm kê này..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none resize-none"
              />
            ) : (
              <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                {check.overallNote || 'Không có ghi chú'}
              </div>
            )}
          </div>

          {/* Danh sách điều kiện còn thiếu */}
          {isEditable && !validationState.isValid && (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 space-y-1.5">
              <div className="text-xs font-bold flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-700" />
                <span>Cần bổ sung đủ thông tin trước khi nộp kiểm kê:</span>
              </div>
              <ul className="list-disc pl-5 text-xs space-y-0.5 text-amber-800">
                {validationState.missing.map((reason, idx) => (
                  <li key={idx}>{reason}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Footer actions */}
          <div className="pt-2 flex items-center justify-end gap-2 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold"
            >
              {isEditable ? 'Đóng' : 'Đóng'}
            </button>
            {isEditable && (
              <button
                type="submit"
                disabled={!validationState.isValid || isSubmitting}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-xs disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-4 h-4" />
                )}
                <span>
                  {isSubmitting
                    ? 'Đang nộp...'
                    : check.status === 'Cần làm lại'
                    ? 'Nộp lại kiểm kê'
                    : 'Nộp kiểm kê'}
                </span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
