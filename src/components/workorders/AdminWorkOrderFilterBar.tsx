import React, { useState, useRef, useEffect } from 'react';
import {
  Search,
  X,
  SlidersHorizontal,
  ChevronDown,
  Check,
  RotateCcw,
  ArrowUpDown,
  Calendar,
} from 'lucide-react';
import { LocationItem, UserProfile, WorkOrderStatus, getWorkOrderStatusLabel } from '../../types';

export type AdminQueueKey =
  | 'open'
  | 'my_approval'
  | 'pending_cht'
  | 'unassigned'
  | 'unacknowledged'
  | 'overdue'
  | 'scheduled'
  | 'done';

export type AdminOrderTypeKey = 'repair' | 'maintenance' | 'safety';

export type AdminSourceFilterKey =
  | 'all'
  | 'store_request'
  | 'store_staff'
  | 'ktv_self'
  | 'system';

export type AdminTimeFilterKey =
  | 'all'
  | 'today'
  | 'this_week'
  | 'this_month'
  | 'overdue'
  | 'custom';

export type AdminSortKey = 'due_asc' | 'completed_desc' | 'created_desc' | 'priority';

export function getDefaultAdminSortForQueue(queue: AdminQueueKey): AdminSortKey {
  return queue === 'done' ? 'completed_desc' : 'due_asc';
}

export interface AdminFilterState {
  searchTerm: string;
  queue: AdminQueueKey;
  statuses: WorkOrderStatus[];
  locationId: string;
  source: AdminSourceFilterKey;
  orderTypes: AdminOrderTypeKey[];
  priority: string;
  assignee: string;
  timeFilter: AdminTimeFilterKey;
  dateFrom: string;
  dateTo: string;
  sortBy: AdminSortKey;
}

export const DEFAULT_ADMIN_FILTER_STATE: AdminFilterState = {
  searchTerm: '',
  queue: 'open',
  statuses: [],
  locationId: 'all',
  source: 'all',
  orderTypes: ['repair'],
  priority: 'all',
  assignee: 'all',
  timeFilter: 'all',
  dateFrom: '',
  dateTo: '',
  sortBy: 'due_asc',
};

export const ADMIN_ALL_STATUS_OPTIONS: { value: WorkOrderStatus; label: string; dotClass: string }[] = [
  { value: 'Chờ CHT xác nhận', label: getWorkOrderStatusLabel('Chờ CHT xác nhận'), dotClass: 'bg-amber-500' },
  { value: 'Cửa hàng tự xử lý', label: getWorkOrderStatusLabel('Cửa hàng tự xử lý'), dotClass: 'bg-cyan-500' },
  { value: 'Cửa hàng đã xử lý', label: getWorkOrderStatusLabel('Cửa hàng đã xử lý'), dotClass: 'bg-teal-500' },
  { value: 'Cửa hàng từ chối', label: getWorkOrderStatusLabel('Cửa hàng từ chối'), dotClass: 'bg-rose-500' },
  { value: 'Đã hủy', label: getWorkOrderStatusLabel('Đã hủy'), dotClass: 'bg-slate-400' },
  { value: 'Mới', label: getWorkOrderStatusLabel('Mới'), dotClass: 'bg-sky-500' },
  { value: 'Đã duyệt', label: getWorkOrderStatusLabel('Đã duyệt'), dotClass: 'bg-indigo-500' },
  { value: 'Đang xử lý', label: getWorkOrderStatusLabel('Đang xử lý'), dotClass: 'bg-amber-500' },
  { value: 'Chờ vật tư', label: getWorkOrderStatusLabel('Chờ vật tư'), dotClass: 'bg-purple-500' },
  { value: 'Chờ duyệt', label: getWorkOrderStatusLabel('Chờ duyệt'), dotClass: 'bg-orange-500' },
  { value: 'Hoàn thành', label: getWorkOrderStatusLabel('Hoàn thành'), dotClass: 'bg-emerald-500' },
];

export const ADMIN_ORDER_TYPE_OPTIONS: { value: AdminOrderTypeKey; label: string }[] = [
  { value: 'repair', label: 'Sửa chữa' },
  { value: 'maintenance', label: 'Bảo dưỡng' },
  { value: 'safety', label: 'An toàn' },
];

export function isDefaultOrderTypes(types: AdminOrderTypeKey[]): boolean {
  return types.length === 1 && types[0] === 'repair';
}

export function countActiveAdminSecondaryFilters(state: AdminFilterState): number {
  let count = 0;
  if (state.statuses.length > 0) count++;
  if (state.locationId !== 'all') count++;
  if (state.source !== 'all') count++;
  if (!isDefaultOrderTypes(state.orderTypes)) count++;
  if (state.priority !== 'all') count++;
  if (state.assignee !== 'all') count++;
  if (state.timeFilter !== 'all') count++;
  if (state.sortBy !== getDefaultAdminSortForQueue(state.queue)) count++;
  return count;
}

export function hasAnyNonDefaultAdminFilter(state: AdminFilterState): boolean {
  return (
    state.searchTerm.trim() !== '' ||
    state.queue !== 'open' ||
    countActiveAdminSecondaryFilters(state) > 0
  );
}

interface MultiSelectPopoverProps<T extends string> {
  label: string;
  options: { value: T; label: string; dotClass?: string }[];
  selected: T[];
  onChange: (next: T[]) => void;
  summaryText: string;
  isActive: boolean;
  alignRight?: boolean;
}

function MultiSelectPopover<T extends string>({
  label,
  options,
  selected,
  onChange,
  summaryText,
  isActive,
  alignRight = false,
}: MultiSelectPopoverProps<T>) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  const toggleItem = (val: T) => {
    if (selected.includes(val)) {
      onChange(selected.filter((v) => v !== val));
    } else {
      onChange([...selected, val]);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`w-full min-w-0 h-9 px-2.5 rounded-xl border text-xs font-medium flex items-center justify-between gap-1.5 transition-colors cursor-pointer ${
          isActive
            ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
            : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
        }`}
      >
        <span className="truncate min-w-0">{summaryText}</span>
        <ChevronDown className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div
          className={`absolute z-40 mt-1.5 w-60 max-w-[calc(100vw-2rem)] bg-white rounded-2xl border border-slate-200 shadow-xl py-1.5 ${
            alignRight ? 'right-0' : 'left-0'
          }`}
        >
          <div className="px-3 py-1.5 border-b border-slate-100 flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              {label}
            </span>
            {selected.length > 0 && (
              <button
                type="button"
                onClick={() => onChange([])}
                className="text-[11px] font-bold text-blue-600 hover:underline cursor-pointer"
              >
                Bỏ chọn
              </button>
            )}
          </div>
          <div className="max-h-64 overflow-y-auto py-1">
            {options.map((opt) => {
              const checked = selected.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => toggleItem(opt.value)}
                  className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    checked ? 'bg-blue-50/70 text-blue-900 font-semibold' : 'text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {opt.dotClass && (
                      <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dotClass}`} />
                    )}
                    <span className="truncate">{opt.label}</span>
                  </span>
                  <span
                    className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-blue-600 border-blue-600 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

interface AdminWorkOrderFilterBarProps {
  filters: AdminFilterState;
  onChange: (next: AdminFilterState) => void;
  onReset: () => void;
  queueCounts: Record<AdminQueueKey, number>;
  shownCount: number;
  scopedTotalCount: number;
  locations: LocationItem[];
  technicians: UserProfile[];
}

export const AdminWorkOrderFilterBar: React.FC<AdminWorkOrderFilterBarProps> = ({
  filters,
  onChange,
  onReset,
  queueCounts,
  shownCount,
  scopedTotalCount,
  locations,
  technicians,
}) => {
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [mobileDraft, setMobileDraft] = useState<AdminFilterState>(filters);

  const openMobileSheet = () => {
    setMobileDraft(filters);
    setMobileSheetOpen(true);
  };

  const applyMobileDraft = () => {
    onChange({
      ...mobileDraft,
      searchTerm: filters.searchTerm,
      queue: filters.queue,
    });
    setMobileSheetOpen(false);
  };

  const resetMobileAndClose = () => {
    onReset();
    setMobileSheetOpen(false);
  };

  const update = (patch: Partial<AdminFilterState>) => {
    onChange({ ...filters, ...patch });
  };

  const handleQueueSelect = (nextQueue: AdminQueueKey) => {
    let nextSortBy = filters.sortBy;
    if (nextQueue === 'done' && filters.sortBy === 'due_asc') {
      nextSortBy = 'completed_desc';
    } else if (nextQueue !== 'done' && filters.sortBy === 'completed_desc') {
      nextSortBy = 'due_asc';
    }
    onChange({ ...filters, queue: nextQueue, sortBy: nextSortBy });
  };

  const isDoneQueue = filters.queue === 'done';
  const defaultSortKey = getDefaultAdminSortForQueue(filters.queue);
  const effectiveDesktopSort =
    isDoneQueue && filters.sortBy === 'due_asc'
      ? 'completed_desc'
      : !isDoneQueue && filters.sortBy === 'completed_desc'
      ? 'due_asc'
      : filters.sortBy;

  const secondaryFilterCount = countActiveAdminSecondaryFilters(filters);
  const isDirty = hasAnyNonDefaultAdminFilter(filters);

  const queues: { key: AdminQueueKey; label: string; alertTone?: boolean; scheduledTone?: boolean }[] = [
    { key: 'open', label: 'Đang mở' },
    { key: 'my_approval', label: 'Cần tôi nghiệm thu' },
    { key: 'pending_cht', label: getWorkOrderStatusLabel('Chờ CHT xác nhận') },
    { key: 'unassigned', label: 'Chưa giao' },
    { key: 'unacknowledged', label: 'Chưa nhận' },
    { key: 'overdue', label: 'Quá hạn', alertTone: true },
    { key: 'scheduled', label: 'Hẹn trước', scheduledTone: true },
    { key: 'done', label: 'Đã xong' },
  ];

  const statusSummary =
    filters.statuses.length === 0
      ? 'Trạng thái'
      : filters.statuses.length === 1
      ? getWorkOrderStatusLabel(filters.statuses[0])
      : `Trạng thái (${filters.statuses.length})`;

  const typeSummary =
    filters.orderTypes.length === 0
      ? 'Loại việc (0)'
      : filters.orderTypes.length === 3
      ? 'Loại: Tất cả'
      : `Loại: ${filters.orderTypes
          .map((t) => ADMIN_ORDER_TYPE_OPTIONS.find((o) => o.value === t)?.label)
          .filter(Boolean)
          .join(', ')}`;

  const toggleMobileStatus = (val: WorkOrderStatus) => {
    setMobileDraft((prev) => ({
      ...prev,
      statuses: prev.statuses.includes(val)
        ? prev.statuses.filter((s) => s !== val)
        : [...prev.statuses, val],
    }));
  };

  const toggleMobileOrderType = (val: AdminOrderTypeKey) => {
    setMobileDraft((prev) => ({
      ...prev,
      orderTypes: prev.orderTypes.includes(val)
        ? prev.orderTypes.filter((t) => t !== val)
        : [...prev.orderTypes, val],
    }));
  };

  return (
    <>
      <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-xs space-y-3">
        {/* 1. Ô TÌM KIẾM + NÚT BỘ LỌC (TRÊN ĐIỆN THOẠI) */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={filters.searchTerm}
              onChange={(e) => update({ searchTerm: e.target.value })}
              placeholder="Tìm theo mã CV, tên sự cố, thiết bị, vị trí..."
              className="w-full pl-10 pr-9 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-slate-50/50"
            />
            {filters.searchTerm && (
              <button
                type="button"
                onClick={() => update({ searchTerm: '' })}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-600 cursor-pointer"
                title="Xóa từ khóa"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Nút Bộ lọc cho điện thoại (< md) */}
          <button
            type="button"
            onClick={openMobileSheet}
            className={`md:hidden min-h-[42px] px-3 py-2 rounded-xl border transition-colors flex items-center gap-1.5 text-xs font-bold shrink-0 cursor-pointer touch-manipulation ${
              secondaryFilterCount > 0
                ? 'bg-blue-50 border-blue-300 text-blue-700'
                : 'border-slate-200 text-slate-700 hover:bg-slate-50 bg-white'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>Bộ lọc</span>
            {secondaryFilterCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black leading-none">
                {secondaryFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* 2. HÀNG ĐỢI (Chọn đúng 1, có số đếm, gọn 1 hàng trên màn hình rộng >= xl không thanh cuộn ngang, xuống dòng khi màn hình hẹp hơn) */}
        <div className="flex flex-wrap xl:flex-nowrap items-center gap-1.5">
          {queues.map((q) => {
            const isSelected = filters.queue === q.key;
            const count = queueCounts[q.key] ?? 0;
            const isAlert = Boolean(q.alertTone && count > 0);
            const isScheduledQueue = Boolean(q.scheduledTone && count > 0);
            return (
              <button
                key={q.key}
                type="button"
                onClick={() => handleQueueSelect(q.key)}
                className={`min-h-[38px] min-w-0 px-2.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer touch-manipulation xl:flex-1 whitespace-nowrap ${
                  isSelected
                    ? isAlert
                      ? 'bg-rose-600 text-white shadow-xs'
                      : q.scheduledTone
                      ? 'bg-sky-600 text-white shadow-xs'
                      : 'bg-blue-600 text-white shadow-xs'
                    : isAlert
                    ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                    : isScheduledQueue
                    ? 'bg-sky-50 text-sky-700 border border-sky-200 hover:bg-sky-100'
                    : 'bg-slate-100/90 text-slate-700 border border-slate-200/70 hover:bg-slate-200/70'
                }`}
              >
                <span className="truncate">{q.label}</span>
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[11px] font-mono font-black leading-none shrink-0 ${
                    isSelected
                      ? 'bg-white/20 text-white'
                      : isAlert
                      ? 'bg-rose-200/80 text-rose-800'
                      : isScheduledQueue
                      ? 'bg-sky-100 text-sky-800 border border-sky-200/80'
                      : 'bg-white text-slate-700 border border-slate-200/80'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {filters.queue === 'scheduled' && (
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 text-[11px] font-medium text-sky-800">
            <Calendar className="w-3.5 h-3.5 text-sky-600 shrink-0" />
            <span>Thông báo hẹn trước được gửi khi quản trị mở ứng dụng vào ngày bắt đầu.</span>
          </div>
        )}

        {/* 3. BỘ LỌC (DESKTOP >= md): lưới auto-fit tự xuống dòng nằm gọn trong khung + hàng riêng bên dưới cho Sắp xếp & Xóa lọc */}
        <div className="hidden md:block pt-2.5 border-t border-slate-100 space-y-2.5">
          <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
            {/* Trạng thái (multi-select) */}
            <MultiSelectPopover
              label="Trạng thái (chọn nhiều)"
              options={ADMIN_ALL_STATUS_OPTIONS}
              selected={filters.statuses}
              onChange={(statuses) => update({ statuses })}
              summaryText={statusSummary}
              isActive={filters.statuses.length > 0}
            />

            {/* Cơ sở (locationId) */}
            <select
              aria-label="Cơ sở"
              value={filters.locationId}
              onChange={(e) => update({ locationId: e.target.value })}
              className={`w-full min-w-0 h-9 px-2.5 rounded-xl border text-xs font-medium focus:ring-2 focus:ring-blue-500 truncate ${
                filters.locationId !== 'all'
                  ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <option value="all">Cơ sở</option>
              {locations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>

            {/* Nguồn */}
            <select
              aria-label="Nguồn"
              value={filters.source}
              onChange={(e) => update({ source: e.target.value as AdminSourceFilterKey })}
              className={`w-full min-w-0 h-9 px-2.5 rounded-xl border text-xs font-medium focus:ring-2 focus:ring-blue-500 truncate ${
                filters.source !== 'all'
                  ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <option value="all">Nguồn</option>
              <option value="store_request">Cửa hàng yêu cầu</option>
              <option value="store_staff">Nhân viên cửa hàng</option>
              <option value="ktv_self">KTV tự tạo</option>
              <option value="system">Hệ thống</option>
            </select>

            {/* Loại việc (multi-select, mặc định chỉ Sửa chữa) */}
            <MultiSelectPopover
              label="Loại việc (chọn nhiều)"
              options={ADMIN_ORDER_TYPE_OPTIONS}
              selected={filters.orderTypes}
              onChange={(orderTypes) => update({ orderTypes })}
              summaryText={typeSummary}
              isActive={!isDefaultOrderTypes(filters.orderTypes)}
            />

            {/* Ưu tiên */}
            <select
              aria-label="Ưu tiên"
              value={filters.priority}
              onChange={(e) => update({ priority: e.target.value })}
              className={`w-full min-w-0 h-9 px-2.5 rounded-xl border text-xs font-medium focus:ring-2 focus:ring-blue-500 truncate ${
                filters.priority !== 'all'
                  ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <option value="all">Ưu tiên</option>
              <option value="khan_cap">Khẩn cấp</option>
              <option value="cao">Cao</option>
              <option value="trung_binh">Trung bình</option>
              <option value="thap">Thấp</option>
            </select>

            {/* Người phụ trách */}
            <select
              aria-label="Người phụ trách"
              value={filters.assignee}
              onChange={(e) => update({ assignee: e.target.value })}
              className={`w-full min-w-0 h-9 px-2.5 rounded-xl border text-xs font-medium focus:ring-2 focus:ring-blue-500 truncate ${
                filters.assignee !== 'all'
                  ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <option value="all">Phụ trách</option>
              <option value="my_tasks">Việc của tôi</option>
              <option value="unassigned">Chưa phân công</option>
              <option value="multiple">Nhiều người</option>
              <option value="team">Phòng kỹ thuật</option>
              {technicians.map((t) => (
                <option key={t.uid} value={t.uid}>
                  {t.displayName}
                </option>
              ))}
            </select>

            {/* Thời gian (theo hạn hoàn thành) */}
            <select
              aria-label="Thời gian theo hạn"
              value={filters.timeFilter}
              onChange={(e) => {
                const nextTime = e.target.value as AdminTimeFilterKey;
                update({
                  timeFilter: nextTime,
                  ...(nextTime !== 'custom' ? { dateFrom: '', dateTo: '' } : {}),
                });
              }}
              className={`w-full min-w-0 h-9 px-2.5 rounded-xl border text-xs font-medium focus:ring-2 focus:ring-blue-500 truncate ${
                filters.timeFilter !== 'all'
                  ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                  : 'bg-white border-slate-200 text-slate-700'
              }`}
            >
              <option value="all">Thời gian</option>
              <option value="today">Hôm nay</option>
              <option value="this_week">Tuần này</option>
              <option value="this_month">Tháng này</option>
              <option value="overdue">Quá hạn</option>
              <option value="custom">Chọn khoảng ngày</option>
            </select>
          </div>

          {/* Chọn khoảng ngày khi timeFilter === 'custom' */}
          {filters.timeFilter === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 rounded-xl bg-blue-50/60 border border-blue-200 text-xs">
              <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="font-bold text-blue-900">Hạn hoàn thành từ:</span>
              <input
                type="date"
                value={filters.dateFrom}
                onChange={(e) => update({ dateFrom: e.target.value })}
                className="px-2.5 py-1 rounded-lg border border-blue-200 bg-white text-xs font-medium text-slate-800"
              />
              <span className="font-bold text-blue-900">đến:</span>
              <input
                type="date"
                value={filters.dateTo}
                onChange={(e) => update({ dateTo: e.target.value })}
                className="px-2.5 py-1 rounded-lg border border-blue-200 bg-white text-xs font-medium text-slate-800"
              />
              <span className="text-[11px] text-blue-700">(Việc chưa đặt hạn sẽ không hiển thị)</span>
            </div>
          )}

          {/* Hàng riêng bên dưới: tổng kết x / y việc bên trái, ô Sắp xếp & nút Xóa lọc canh phải */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
            <span>
              Đang hiển thị <strong className="text-slate-900">{shownCount}</strong> /{' '}
              <strong className="text-slate-900">{scopedTotalCount}</strong> việc
            </span>

            <div className="flex flex-wrap items-center justify-end gap-2 ml-auto">
              <div className="flex items-center gap-1.5">
                <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <select
                  aria-label="Sắp xếp"
                  value={effectiveDesktopSort}
                  onChange={(e) => update({ sortBy: e.target.value as AdminSortKey })}
                  className={`h-9 px-2.5 rounded-xl border text-xs font-medium focus:ring-2 focus:ring-blue-500 ${
                    effectiveDesktopSort !== defaultSortKey
                      ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  {isDoneQueue ? (
                    <option value="completed_desc">Xong gần nhất</option>
                  ) : (
                    <option value="due_asc">Hạn gần nhất</option>
                  )}
                  <option value="created_desc">Mới tạo</option>
                  <option value="priority">Ưu tiên</option>
                </select>
              </div>

              <button
                type="button"
                onClick={onReset}
                disabled={!isDirty}
                className={`h-9 inline-flex items-center gap-1 font-bold px-3 rounded-xl border transition-colors ${
                  isDirty
                    ? 'text-blue-600 border-blue-200 bg-blue-50/60 hover:bg-blue-100/70 cursor-pointer'
                    : 'text-slate-300 border-slate-100 bg-slate-50/50 cursor-not-allowed'
                }`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Xóa lọc</span>
              </button>
            </div>
          </div>
        </div>

        {/* Dòng tổng kết gọn trên điện thoại */}
        <div className="md:hidden flex items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-500">
          <span>
            Đang hiển thị <strong className="text-slate-900">{shownCount}</strong> /{' '}
            <strong className="text-slate-900">{scopedTotalCount}</strong> việc
          </span>
          {isDirty && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1 font-bold text-blue-600 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Xóa lọc</span>
            </button>
          )}
        </div>
      </div>

      {/* 4. MOBILE BOTTOM SHEET CHO BỘ LỌC */}
      {mobileSheetOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end animate-in fade-in"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            className="w-full bg-white rounded-t-3xl shadow-2xl max-h-[86vh] flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Sheet Header */}
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-blue-600" />
                <h3 className="text-sm font-black text-slate-900">Bộ lọc công việc</h3>
              </div>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                className="p-2 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Sheet Body */}
            <div className="p-4 overflow-y-auto flex-1 space-y-4 text-xs">
              {/* Loại việc (multi-select chips) */}
              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-2">
                  Loại việc (chọn nhiều)
                </label>
                <div className="flex flex-wrap gap-2">
                  {ADMIN_ORDER_TYPE_OPTIONS.map((opt) => {
                    const checked = mobileDraft.orderTypes.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleMobileOrderType(opt.value)}
                        className={`min-h-[38px] px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1.5 cursor-pointer ${
                          checked
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Trạng thái (multi-select chips) */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-[11px] font-black uppercase tracking-wider text-slate-500">
                    Trạng thái (chọn nhiều)
                  </label>
                  {mobileDraft.statuses.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setMobileDraft((p) => ({ ...p, statuses: [] }))}
                      className="text-[11px] font-bold text-blue-600 cursor-pointer"
                    >
                      Bỏ chọn
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ADMIN_ALL_STATUS_OPTIONS.map((opt) => {
                    const checked = mobileDraft.statuses.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => toggleMobileStatus(opt.value)}
                        className={`min-h-[34px] px-2.5 py-1 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
                          checked
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        {!checked && <span className={`w-2 h-2 rounded-full ${opt.dotClass}`} />}
                        {checked && <Check className="w-3 h-3" />}
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Cơ sở & Nguồn */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                    Cơ sở
                  </label>
                  <select
                    value={mobileDraft.locationId}
                    onChange={(e) => setMobileDraft((p) => ({ ...p, locationId: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                  >
                    <option value="all">Tất cả cơ sở</option>
                    {locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                    Nguồn
                  </label>
                  <select
                    value={mobileDraft.source}
                    onChange={(e) =>
                      setMobileDraft((p) => ({
                        ...p,
                        source: e.target.value as AdminSourceFilterKey,
                      }))
                    }
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                  >
                    <option value="all">Tất cả nguồn</option>
                    <option value="store_request">Cửa hàng yêu cầu</option>
                    <option value="store_staff">Nhân viên cửa hàng</option>
                    <option value="ktv_self">KTV tự tạo</option>
                    <option value="system">Hệ thống</option>
                  </select>
                </div>
              </div>

              {/* Ưu tiên & Người phụ trách */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                    Ưu tiên
                  </label>
                  <select
                    value={mobileDraft.priority}
                    onChange={(e) => setMobileDraft((p) => ({ ...p, priority: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                  >
                    <option value="all">Tất cả ưu tiên</option>
                    <option value="khan_cap">Khẩn cấp</option>
                    <option value="cao">Cao</option>
                    <option value="trung_binh">Trung bình</option>
                    <option value="thap">Thấp</option>
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                    Người phụ trách
                  </label>
                  <select
                    value={mobileDraft.assignee}
                    onChange={(e) => setMobileDraft((p) => ({ ...p, assignee: e.target.value }))}
                    className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                  >
                    <option value="all">Tất cả phụ trách</option>
                    <option value="my_tasks">Việc của tôi</option>
                    <option value="unassigned">Chưa phân công</option>
                    <option value="multiple">Nhiều người</option>
                    <option value="team">Phòng kỹ thuật</option>
                    {technicians.map((t) => (
                      <option key={t.uid} value={t.uid}>
                        {t.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Thời gian (theo hạn) */}
              <div className="space-y-2">
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500">
                  Thời gian (theo hạn hoàn thành)
                </label>
                <select
                  value={mobileDraft.timeFilter}
                  onChange={(e) => {
                    const nextTime = e.target.value as AdminTimeFilterKey;
                    setMobileDraft((p) => ({
                      ...p,
                      timeFilter: nextTime,
                      ...(nextTime !== 'custom' ? { dateFrom: '', dateTo: '' } : {}),
                    }));
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                >
                  <option value="all">Tất cả thời gian</option>
                  <option value="today">Hôm nay</option>
                  <option value="this_week">Tuần này (Thứ 2 – Chủ nhật)</option>
                  <option value="this_month">Tháng này</option>
                  <option value="overdue">Quá hạn</option>
                  <option value="custom">Chọn khoảng ngày</option>
                </select>

                {mobileDraft.timeFilter === 'custom' && (
                  <div className="grid grid-cols-2 gap-2 pt-1">
                    <div>
                      <span className="block text-[11px] text-slate-500 mb-1">Từ ngày</span>
                      <input
                        type="date"
                        value={mobileDraft.dateFrom}
                        onChange={(e) => setMobileDraft((p) => ({ ...p, dateFrom: e.target.value }))}
                        className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs"
                      />
                    </div>
                    <div>
                      <span className="block text-[11px] text-slate-500 mb-1">Đến ngày</span>
                      <input
                        type="date"
                        value={mobileDraft.dateTo}
                        onChange={(e) => setMobileDraft((p) => ({ ...p, dateTo: e.target.value }))}
                        className="w-full h-10 px-2.5 rounded-xl border border-slate-200 bg-white text-xs"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Sắp xếp */}
              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                  Sắp xếp
                </label>
                <select
                  value={
                    isDoneQueue && mobileDraft.sortBy === 'due_asc'
                      ? 'completed_desc'
                      : !isDoneQueue && mobileDraft.sortBy === 'completed_desc'
                      ? 'due_asc'
                      : mobileDraft.sortBy
                  }
                  onChange={(e) =>
                    setMobileDraft((p) => ({ ...p, sortBy: e.target.value as AdminSortKey }))
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-200 bg-white text-xs font-medium"
                >
                  {isDoneQueue ? (
                    <option value="completed_desc">Xong gần nhất (mặc định)</option>
                  ) : (
                    <option value="due_asc">Hạn gần nhất (mặc định)</option>
                  )}
                  <option value="created_desc">Mới tạo</option>
                  <option value="priority">Ưu tiên (Khẩn cấp → Thấp)</option>
                </select>
              </div>
            </div>

            {/* Sheet Footer: Xóa lọc & Áp dụng */}
            <div className="p-4 border-t border-slate-200 bg-slate-50 flex items-center gap-2.5 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
              <button
                type="button"
                onClick={resetMobileAndClose}
                className="flex-1 min-h-[44px] rounded-xl border border-slate-300 bg-white text-slate-700 font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Xóa lọc</span>
              </button>
              <button
                type="button"
                onClick={applyMobileDraft}
                className="flex-1 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-black text-xs shadow-md shadow-blue-500/20 cursor-pointer"
              >
                Áp dụng
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
