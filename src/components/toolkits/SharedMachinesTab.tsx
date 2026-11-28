import React, { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import {
  Plus,
  Search,
  AlertTriangle,
  Loader2,
  Wrench,
  Edit3,
  RefreshCw,
  CalendarClock,
  RotateCcw,
  Trash2,
  History,
  ArrowRightLeft,
  CheckCircle2,
  MapPin,
  Calendar,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../../services/firebase';
import { useAuth } from '../../context/AuthContext';
import {
  LocationItem,
  ToolLoan,
  ToolLoanConditionAfter,
  ToolMachine,
  ToolMachineValue,
} from '../../types';
import { getMachineOverdueDays } from '../../services/toolMachineService';
import { formatDate, formatVND, normalizeVietnamese } from '../../utils/formatters';
import { MachineFormModal } from './MachineFormModal';
import {
  ChangeMachineStatusModal,
  DeleteMachineModal,
  ExtendDueDateModal,
  RecallMachineModal,
} from './MachineActionModals';
import {
  getMachineStatusBadgeClass,
  MachineDetailModal,
} from './MachineDetailModal';
import { BorrowMachineModal } from './BorrowMachineModal';
import { ReturnMachineModal } from './ReturnMachineModal';

interface SharedMachinesTabProps {
  isAdminMode: boolean;
  locations: LocationItem[];
  onSuccessToast: (msg: string) => void;
  onErrorToast: (msg: string) => void;
}

export const SharedMachinesTab: React.FC<SharedMachinesTabProps> = ({
  isAdminMode,
  locations,
  onSuccessToast,
  onErrorToast,
}) => {
  const { currentUser, userProfile } = useAuth();

  const [machines, setMachines] = useState<ToolMachine[]>([]);
  const [valuesMap, setValuesMap] = useState<Record<string, ToolMachineValue>>({});
  const [loans, setLoans] = useState<ToolLoan[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [searchTerm, setSearchTerm] = useState('');
  const [onlyOverdueFilter, setOnlyOverdueFilter] = useState(false);

  // Admin Modals
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingMachine, setEditingMachine] = useState<ToolMachine | null>(null);
  const [detailMachineId, setDetailMachineId] = useState<string | null>(null);
  const [statusTarget, setStatusTarget] = useState<ToolMachine | null>(null);
  const [extendTarget, setExtendTarget] = useState<ToolMachine | null>(null);
  const [recallTarget, setRecallTarget] = useState<ToolMachine | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ToolMachine | null>(null);

  // Technician Modals
  const [borrowTarget, setBorrowTarget] = useState<ToolMachine | null>(null);
  const [returnTarget, setReturnTarget] = useState<ToolMachine | null>(null);

  useEffect(() => {
    if (!currentUser) return;

    setIsLoading(true);
    const unsubs: Array<() => void> = [];

    // Cả Admin và Kỹ thuật viên đều đọc toolMachines và toolLoans không điều kiện thêm
    unsubs.push(
      onSnapshot(
        collection(db, 'toolMachines'),
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Omit<ToolMachine, 'id'>),
            id: d.id,
          }));
          setMachines(list);
          setIsLoading(false);
        },
        (err) => {
          setIsLoading(false);
          handleFirestoreError(err, OperationType.LIST, 'toolMachines');
        }
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'toolLoans'),
        (snap) => {
          const list = snap.docs.map((d) => ({
            ...(d.data() as Omit<ToolLoan, 'id'>),
            id: d.id,
          }));
          setLoans(list);
        },
        (err) => {
          handleFirestoreError(err, OperationType.LIST, 'toolLoans');
        }
      )
    );

    if (isAdminMode) {
      unsubs.push(
        onSnapshot(
          collection(db, 'toolMachineValues'),
          (snap) => {
            const map: Record<string, ToolMachineValue> = {};
            snap.docs.forEach((d) => {
              map[d.id] = {
                ...(d.data() as Omit<ToolMachineValue, 'id'>),
                id: d.id,
              };
            });
            setValuesMap(map);
          },
          (err) => {
            handleFirestoreError(err, OperationType.LIST, 'toolMachineValues');
          }
        )
      );
    } else {
      setValuesMap({});
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [currentUser?.uid, isAdminMode]);

  const overdueCount = useMemo(() => {
    return machines.reduce(
      (count, m) => count + (getMachineOverdueDays(m.status, m.expectedReturnDate) > 0 ? 1 : 0),
      0
    );
  }, [machines]);

  const myBorrowedMachines = useMemo(() => {
    if (!currentUser || isAdminMode) return [];
    return machines
      .filter((m) => m.status === 'Đang mượn' && m.currentHolderId === currentUser.uid)
      .sort((a, b) => (a.expectedReturnDate || '').localeCompare(b.expectedReturnDate || ''));
  }, [machines, currentUser, isAdminMode]);

  const filteredMachines = useMemo(() => {
    const q = normalizeVietnamese(searchTerm);
    const list = machines.filter((m) => {
      if (isAdminMode && onlyOverdueFilter) {
        if (getMachineOverdueDays(m.status, m.expectedReturnDate) <= 0) return false;
      }
      if (!q) return true;
      return (
        normalizeVietnamese(m.name).includes(q) ||
        normalizeVietnamese(m.assetCode).includes(q) ||
        normalizeVietnamese(m.storageLocation).includes(q) ||
        normalizeVietnamese(m.currentHolderName).includes(q) ||
        normalizeVietnamese(m.currentSiteName).includes(q)
      );
    });
    return list.sort((a, b) => {
      const aOverdue = getMachineOverdueDays(a.status, a.expectedReturnDate);
      const bOverdue = getMachineOverdueDays(b.status, b.expectedReturnDate);
      if (aOverdue !== bOverdue) return bOverdue - aOverdue;
      return (a.name || '').localeCompare(b.name || '', 'vi');
    });
  }, [machines, searchTerm, isAdminMode, onlyOverdueFilter]);

  const detailMachine = useMemo(
    () => machines.find((m) => m.id === detailMachineId) || null,
    [machines, detailMachineId]
  );

  if (isLoading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-slate-500 text-sm">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
        <span>Đang tải danh sách máy móc dùng chung...</span>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* ==================== TECHNICIAN: KHỐI "MÁY TÔI ĐANG MƯỢN" ==================== */}
      {!isAdminMode && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-2xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Máy tôi đang mượn ({myBorrowedMachines.length})
            </h2>
          </div>

          {myBorrowedMachines.length === 0 ? (
            <p className="text-xs sm:text-sm text-slate-500">
              Bạn hiện không giữ máy móc dùng chung nào.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {myBorrowedMachines.map((machine) => {
                const overdueDays = getMachineOverdueDays(
                  machine.status,
                  machine.expectedReturnDate
                );
                return (
                  <div
                    key={machine.id}
                    className={`p-4 rounded-xl border flex flex-col justify-between gap-3 ${
                      overdueDays > 0
                        ? 'bg-rose-50/70 border-rose-300'
                        : 'bg-blue-50/50 border-blue-200'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            {machine.name}
                          </div>
                          {machine.assetCode && (
                            <div className="text-xs text-slate-500">
                              Mã: {machine.assetCode}
                            </div>
                          )}
                        </div>
                        {overdueDays > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-600 text-white shrink-0">
                            <AlertTriangle className="w-3 h-3" />
                            Quá hạn trả {overdueDays} ngày
                          </span>
                        )}
                      </div>

                      <div className="text-xs text-slate-700 flex flex-wrap items-center gap-x-3 gap-y-1 pt-1">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-slate-400" />
                          {machine.currentSiteName || '-'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          Dự kiến trả:{' '}
                          <strong className={overdueDays > 0 ? 'text-rose-700' : ''}>
                            {formatDate(machine.expectedReturnDate)}
                          </strong>
                        </span>
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => setReturnTarget(machine)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs transition-colors"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Trả máy</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== ADMIN TOOLBAR & OVERDUE CARD ==================== */}
      {isAdminMode && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between shadow-2xs">
            <div>
              <div className="text-xs font-semibold text-slate-500">Tổng số máy</div>
              <div className="text-2xl font-extrabold text-slate-900 mt-0.5">
                {machines.length}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
              <Wrench className="w-5 h-5" />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setOnlyOverdueFilter((prev) => !prev)}
            className={`rounded-2xl border p-4 flex items-center justify-between text-left transition-all shadow-2xs ${
              onlyOverdueFilter
                ? 'bg-rose-600 text-white border-rose-600'
                : overdueCount > 0
                ? 'bg-rose-50 border-rose-200 hover:border-rose-400 text-rose-900'
                : 'bg-white border-slate-200 text-slate-900'
            }`}
          >
            <div>
              <div
                className={`text-xs font-semibold ${
                  onlyOverdueFilter
                    ? 'text-rose-100'
                    : overdueCount > 0
                    ? 'text-rose-700'
                    : 'text-slate-500'
                }`}
              >
                Quá hạn trả ({overdueCount})
              </div>
              <div className="text-2xl font-extrabold mt-0.5">{overdueCount}</div>
              {overdueCount > 0 && (
                <div
                  className={`text-[11px] mt-0.5 ${
                    onlyOverdueFilter ? 'text-rose-100' : 'text-rose-600'
                  }`}
                >
                  {onlyOverdueFilter ? 'Đang lọc máy quá hạn (bấm để bỏ)' : 'Bấm để lọc danh sách quá hạn'}
                </div>
              )}
            </div>
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                onlyOverdueFilter
                  ? 'bg-white/20 text-white'
                  : overdueCount > 0
                  ? 'bg-rose-100 text-rose-600'
                  : 'bg-slate-100 text-slate-400'
              }`}
            >
              <AlertTriangle className="w-5 h-5" />
            </div>
          </button>

          <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-end shadow-2xs">
            <button
              type="button"
              onClick={() => {
                setEditingMachine(null);
                setIsFormOpen(true);
              }}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm máy mới</span>
            </button>
          </div>
        </div>
      )}

      {/* ==================== DANH SÁCH MÁY DÙNG CHUNG ==================== */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm sm:text-base font-bold text-slate-900">
              Danh sách máy móc dùng chung ({filteredMachines.length})
            </h2>
            {onlyOverdueFilter && (
              <button
                type="button"
                onClick={() => setOnlyOverdueFilter(false)}
                className="text-xs font-semibold text-rose-600 hover:underline"
              >
                Hiện tất cả
              </button>
            )}
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Tìm tên máy, mã, nơi cất, người giữ..."
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-300 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none"
            />
          </div>
        </div>

        {filteredMachines.length === 0 ? (
          <div className="p-10 text-center">
            <Wrench className="w-10 h-10 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-semibold text-slate-700">
              {machines.length === 0
                ? 'Chưa có máy móc dùng chung nào'
                : 'Không tìm thấy máy phù hợp'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                    <th className="py-3 px-4">Tên máy / Mã</th>
                    <th className="py-3 px-4">Nơi cất</th>
                    <th className="py-3 px-4 text-center">Tình trạng</th>
                    <th className="py-3 px-4">Người đang giữ</th>
                    <th className="py-3 px-4">Dự kiến trả</th>
                    {isAdminMode && <th className="py-3 px-4 text-right">Giá trị</th>}
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredMachines.map((m) => {
                    const overdueDays = getMachineOverdueDays(m.status, m.expectedReturnDate);
                    const isBorrowed = m.status === 'Đang mượn';
                    const isAvailable = m.status === 'Còn dùng';
                    const isMine = currentUser && m.currentHolderId === currentUser.uid;
                    const machineValue = valuesMap[m.id]?.value ?? 0;

                    return (
                      <tr
                        key={m.id}
                        onClick={() => isAdminMode && setDetailMachineId(m.id)}
                        className={`transition-colors ${
                          isAdminMode ? 'hover:bg-blue-50/40 cursor-pointer' : ''
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{m.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {m.assetCode ? `Mã: ${m.assetCode}` : 'Chưa có mã'}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-700">
                          {m.storageLocation || 'Phòng kỹ thuật'}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <div className="inline-flex flex-col items-center gap-1">
                            <span
                              className={`inline-block px-2.5 py-0.5 rounded-md text-xs font-semibold border ${getMachineStatusBadgeClass(
                                m.status
                              )}`}
                            >
                              {m.status}
                            </span>
                            {overdueDays > 0 && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-rose-600 text-white whitespace-nowrap">
                                Quá hạn trả {overdueDays} ngày
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          {isBorrowed ? (
                            <div>
                              <div className="font-semibold text-slate-900">
                                {m.currentHolderName || '-'}
                              </div>
                              {m.currentSiteName && (
                                <div className="text-[11px] text-slate-500">
                                  {m.currentSiteName}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {isBorrowed && m.expectedReturnDate ? (
                            <span
                              className={
                                overdueDays > 0
                                  ? 'font-bold text-rose-700'
                                  : 'text-slate-700'
                              }
                            >
                              {formatDate(m.expectedReturnDate)}
                            </span>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                        {isAdminMode && (
                          <td className="py-3 px-4 text-right font-bold text-blue-700 whitespace-nowrap">
                            {formatVND(machineValue)}
                          </td>
                        )}
                        <td
                          className="py-3 px-4 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isAdminMode ? (
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => setDetailMachineId(m.id)}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-blue-600"
                                title="Xem lịch sử & chi tiết"
                              >
                                <History className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMachine(m);
                                  setIsFormOpen(true);
                                }}
                                className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 hover:text-blue-600"
                                title="Sửa thông tin"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              {isBorrowed ? (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setExtendTarget(m)}
                                    className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50"
                                    title="Gia hạn ngày trả"
                                  >
                                    <CalendarClock className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setRecallTarget(m)}
                                    className="p-1.5 rounded-lg text-amber-600 hover:bg-amber-50"
                                    title="Thu hồi về"
                                  >
                                    <RotateCcw className="w-4 h-4" />
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setStatusTarget(m)}
                                    className="p-1.5 rounded-lg text-blue-600 hover:bg-blue-50"
                                    title="Đổi tình trạng"
                                  >
                                    <RefreshCw className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setDeleteTarget(m)}
                                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                                    title="Xóa máy"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </>
                              )}
                            </div>
                          ) : isAvailable ? (
                            <button
                              type="button"
                              onClick={() => setBorrowTarget(m)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              <span>Mượn</span>
                            </button>
                          ) : isBorrowed && isMine ? (
                            <button
                              type="button"
                              onClick={() => setReturnTarget(m)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Trả máy</span>
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredMachines.map((m) => {
                const overdueDays = getMachineOverdueDays(m.status, m.expectedReturnDate);
                const isBorrowed = m.status === 'Đang mượn';
                const isAvailable = m.status === 'Còn dùng';
                const isMine = currentUser && m.currentHolderId === currentUser.uid;
                const machineValue = valuesMap[m.id]?.value ?? 0;

                return (
                  <div
                    key={m.id}
                    onClick={() => isAdminMode && setDetailMachineId(m.id)}
                    className={`p-4 space-y-2.5 ${isAdminMode ? 'active:bg-slate-50 cursor-pointer' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900">{m.name}</div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {m.assetCode ? `Mã: ${m.assetCode} • ` : ''}
                          {m.storageLocation || 'Phòng kỹ thuật'}
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-md text-[11px] font-semibold border ${getMachineStatusBadgeClass(
                            m.status
                          )}`}
                        >
                          {m.status}
                        </span>
                        {overdueDays > 0 && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-600 text-white">
                            Quá hạn trả {overdueDays} ngày
                          </span>
                        )}
                      </div>
                    </div>

                    {isBorrowed && (
                      <div className="text-xs text-slate-700">
                        Giữ bởi: <strong>{m.currentHolderName || '-'}</strong>
                        {m.currentSiteName ? ` (${m.currentSiteName})` : ''} • Dự kiến trả:{' '}
                        <strong className={overdueDays > 0 ? 'text-rose-700' : ''}>
                          {formatDate(m.expectedReturnDate)}
                        </strong>
                      </div>
                    )}

                    <div
                      className="flex flex-wrap items-center justify-between gap-2 pt-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {isAdminMode ? (
                        <>
                          <div className="text-xs font-extrabold text-blue-700">
                            {formatVND(machineValue)}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailMachineId(m.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-semibold"
                            >
                              Lịch sử
                            </button>
                            {isBorrowed ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setExtendTarget(m)}
                                  className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-semibold"
                                >
                                  Gia hạn
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setRecallTarget(m)}
                                  className="px-2.5 py-1.5 rounded-lg bg-amber-50 text-amber-800 text-xs font-semibold"
                                >
                                  Thu hồi về
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setStatusTarget(m)}
                                className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 text-xs font-semibold"
                              >
                                Đổi trạng thái
                              </button>
                            )}
                          </div>
                        </>
                      ) : isAvailable ? (
                        <button
                          type="button"
                          onClick={() => setBorrowTarget(m)}
                          className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                          <span>Mượn</span>
                        </button>
                      ) : isBorrowed && isMine ? (
                        <button
                          type="button"
                          onClick={() => setReturnTarget(m)}
                          className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Trả máy</span>
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* ==================== ADMIN MODALS ==================== */}
      {isAdminMode && (
        <>
          <MachineFormModal
            isOpen={isFormOpen}
            editingMachine={editingMachine}
            editingValue={editingMachine ? valuesMap[editingMachine.id]?.value ?? 0 : 0}
            onClose={() => {
              setIsFormOpen(false);
              setEditingMachine(null);
            }}
            onSaved={(mode, name) =>
              onSuccessToast(
                mode === 'create'
                  ? `Đã thêm máy "${name}".`
                  : `Đã cập nhật máy "${name}".`
              )
            }
            onError={onErrorToast}
          />

          <MachineDetailModal
            machine={detailMachine}
            machineValue={detailMachine ? valuesMap[detailMachine.id]?.value ?? 0 : 0}
            loans={loans}
            onClose={() => setDetailMachineId(null)}
            onEdit={(m) => {
              setDetailMachineId(null);
              setEditingMachine(m);
              setIsFormOpen(true);
            }}
            onChangeStatus={(m) => setStatusTarget(m)}
            onExtendDue={(m) => setExtendTarget(m)}
            onRecall={(m) => setRecallTarget(m)}
            onDelete={(m) => setDeleteTarget(m)}
          />

          <ChangeMachineStatusModal
            machine={statusTarget}
            onClose={() => setStatusTarget(null)}
            onDone={onSuccessToast}
            onError={onErrorToast}
          />

          <ExtendDueDateModal
            machine={extendTarget}
            onClose={() => setExtendTarget(null)}
            onDone={onSuccessToast}
            onError={onErrorToast}
          />

          <RecallMachineModal
            machine={recallTarget}
            onClose={() => setRecallTarget(null)}
            onDone={onSuccessToast}
            onError={onErrorToast}
          />

          <DeleteMachineModal
            machine={deleteTarget}
            onClose={() => setDeleteTarget(null)}
            onDone={(msg) => {
              setDetailMachineId(null);
              onSuccessToast(msg);
            }}
            onError={onErrorToast}
          />
        </>
      )}

      {/* ==================== TECHNICIAN MODALS ==================== */}
      {!isAdminMode && userProfile && (
        <>
          <BorrowMachineModal
            machine={borrowTarget}
            locations={locations}
            currentUser={userProfile}
            onClose={() => setBorrowTarget(null)}
            onBorrowed={(machineName) =>
              onSuccessToast(`Đã mượn máy "${machineName}".`)
            }
            onError={onErrorToast}
          />

          <ReturnMachineModal
            machine={returnTarget}
            currentUser={userProfile}
            onClose={() => setReturnTarget(null)}
            onReturned={(machineName, cond: ToolLoanConditionAfter) =>
              onSuccessToast(
                cond === 'Tốt'
                  ? `Đã trả máy "${machineName}".`
                  : `Đã trả máy "${machineName}" (${cond}) và gửi cảnh báo cho Quản trị viên.`
              )
            }
            onError={onErrorToast}
          />
        </>
      )}
    </div>
  );
};
