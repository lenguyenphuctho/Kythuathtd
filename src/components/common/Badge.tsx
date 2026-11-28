import React from 'react';
import {
  WorkOrderPriority,
  WorkOrderStatus,
  WorkOrder,
  EquipmentStatus,
  UserRole,
  getWorkOrderApproverInfo,
} from '../../types';
import { getPriorityMeta, getStatusMeta, getEquipmentStatusMeta, getRoleName, getRoleBadgeClass } from '../../utils/formatters';

export const PriorityBadge: React.FC<{ priority: WorkOrderPriority; showDot?: boolean }> = ({ priority, showDot = true }) => {
  const meta = getPriorityMeta(priority);
  return (
    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold border ${meta.badgeClass}`}>
      {showDot && <span className={`w-1.5 h-1.5 rounded-full ${meta.dotColor}`} />}
      {meta.label}
    </span>
  );
};

export const StatusBadge: React.FC<{ status: WorkOrderStatus | string; workOrder?: WorkOrder }> = ({
  status,
  workOrder,
}) => {
  const meta = getStatusMeta(status);
  const tooltip =
    status === 'Chờ duyệt' && workOrder
      ? getWorkOrderApproverInfo(workOrder).badgeText
      : undefined;
  return (
    <span
      title={tooltip}
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap ${meta.badgeClass}`}
    >
      {meta.label}
    </span>
  );
};

export const EquipmentStatusBadge: React.FC<{ status: EquipmentStatus }> = ({ status }) => {
  const meta = getEquipmentStatusMeta(status);
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border ${meta.badgeClass}`}>
      {meta.label}
    </span>
  );
};

export const RoleBadge: React.FC<{ role?: UserRole }> = ({ role }) => {
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border ${getRoleBadgeClass(role)}`}>
      {getRoleName(role)}
    </span>
  );
};

function formatAcknowledgedDateTimeHcm(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const timePart = d.toLocaleTimeString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const datePart = d.toLocaleDateString('vi-VN', {
      timeZone: 'Asia/Ho_Chi_Minh',
      day: '2-digit',
      month: '2-digit',
    });
    return `${timePart} ${datePart}`;
  } catch {
    return '';
  }
}

/**
 * Hiển thị cố định và đồng nhất 3 giai đoạn của trạng thái "Mới":
 * 1. "Chưa giao" (chưa có người phụ trách)
 * 2. "Đã giao, chưa nhận" (đã giao nhưng kỹ thuật viên chưa bấm nhận)
 * 3. "Đã nhận lúc <giờ ngày>" (đã nhận, chưa bắt đầu xử lý)
 * Dùng đúng logic xác định hiện có, không đổi dữ liệu.
 */
export const NewOrderStageBadge: React.FC<{
  workOrder: {
    status?: WorkOrderStatus | string;
    assigneeId?: string;
    assigneeType?: string;
    assigneeIds?: string[];
    acknowledged?: boolean;
    assignedAt?: string | null;
    acknowledgedAt?: string | null;
  };
}> = ({ workOrder }) => {
  if (workOrder.status !== 'Mới') return null;

  const isUnassigned =
    !workOrder.assigneeId &&
    workOrder.assigneeType !== 'team' &&
    !(workOrder.assigneeIds && workOrder.assigneeIds.length > 0);

  if (isUnassigned) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-300 whitespace-nowrap"
        title="Công việc mới chưa giao cho kỹ thuật viên"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
        <span>Chưa giao</span>
      </span>
    );
  }

  // Đã giao nhưng KTV chưa nhận (hoặc giao nhóm chưa ai nhận)
  if (workOrder.acknowledged === false || (!workOrder.acknowledged && workOrder.assigneeType === 'team')) {
    const isOverdue4Hours = Boolean(
      workOrder.assignedAt &&
        Date.now() - new Date(workOrder.assignedAt).getTime() > 4 * 60 * 60 * 1000
    );

    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap ${
          isOverdue4Hours
            ? 'bg-rose-50 text-rose-700 border border-rose-300 animate-pulse'
            : 'bg-amber-50 text-amber-800 border border-amber-300'
        }`}
        title={
          isOverdue4Hours
            ? 'Đã giao hơn 4 giờ nhưng kỹ thuật viên chưa bấm nhận việc!'
            : 'Đã giao nhưng kỹ thuật viên chưa bấm nhận việc'
        }
      >
        <span className={`w-1.5 h-1.5 rounded-full ${isOverdue4Hours ? 'bg-rose-600' : 'bg-amber-500'}`} />
        <span>Đã giao, chưa nhận</span>
      </span>
    );
  }

  // Đã nhận, chưa bắt đầu
  const timeLabel = formatAcknowledgedDateTimeHcm(workOrder.acknowledgedAt);
  return (
    <span
      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-300 whitespace-nowrap"
      title={workOrder.acknowledgedAt ? `Đã nhận lúc: ${workOrder.acknowledgedAt}` : 'Đã nhận việc, chưa bắt đầu xử lý'}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
      <span>{timeLabel ? `Đã nhận lúc ${timeLabel}` : 'Đã nhận'}</span>
    </span>
  );
};

export const AcknowledgmentBadge: React.FC<{
  workOrder: {
    assigneeId?: string;
    acknowledged?: boolean;
    assignedAt?: string | null;
    acknowledgedAt?: string | null;
    status?: WorkOrderStatus;
  };
  compact?: boolean;
}> = ({ workOrder, compact = false }) => {
  // Only display badge if assigned to someone
  if (!workOrder.assigneeId) return null;

  // Legacy work orders (acknowledged is undefined) are treated as acknowledged without warning
  if (workOrder.acknowledged === undefined) {
    return null;
  }

  if (workOrder.acknowledged === false) {
    const isOverdue4Hours = Boolean(
      workOrder.assignedAt &&
      Date.now() - new Date(workOrder.assignedAt).getTime() > 4 * 60 * 60 * 1000
    );

    if (isOverdue4Hours) {
      return (
        <span
          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-black bg-rose-50 text-rose-700 border border-rose-300 animate-pulse`}
          title={`Đã giao hơn 4 giờ nhưng kỹ thuật viên chưa bấm nhận việc!`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-rose-600" />
          {compact ? 'Chưa nhận >4h' : 'Chưa nhận việc (>4h)'}
        </span>
      );
    }

    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-300`}
        title="Kỹ thuật viên chưa bấm xác nhận nhận việc"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
        <span>Chưa nhận</span>
      </span>
    );
  }

  if (workOrder.acknowledged === true) {
    const timeLabel = formatAcknowledgedDateTimeHcm(workOrder.acknowledgedAt);

    return (
      <span
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-300`}
        title={workOrder.acknowledgedAt ? `Đã nhận lúc: ${workOrder.acknowledgedAt}` : 'Đã nhận việc'}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
        <span>{timeLabel ? `Đã nhận lúc ${timeLabel}` : 'Đã nhận việc'}</span>
      </span>
    );
  }

  return null;
};

