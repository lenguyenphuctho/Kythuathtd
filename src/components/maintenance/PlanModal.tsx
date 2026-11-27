import React, { useState } from 'react';
import {
  X,
  CalendarCheck,
  ShieldCheck,
  Plus,
  Trash2,
  ListChecks,
  FileSpreadsheet,
  Eye,
  AlertTriangle,
} from 'lucide-react';
import {
  MaintenancePlan,
  MaintenancePlanType,
  PlanChecklistMode,
  PpmTemplate,
  FrequencyType,
  LocationItem,
  EquipmentItem,
  UserProfile,
  ElectricalAsset,
  DEFAULT_PLAN_COMPLETION_DAYS,
  MIN_PLAN_COMPLETION_DAYS,
  MAX_PLAN_COMPLETION_DAYS,
  getPlanCompletionDays,
  getPlanType,
  getPlanChecklistMode,
} from '../../types';
import {
  getTodayHoChiMinh,
  getNextBiweeklyMondayDue,
  getPlanTypeLabel,
  calculateWorkOrderDueYmd,
} from '../../utils/maintenanceUtils';
import { TemplatePreviewModal } from './TemplatePreviewModal';
import { useAuth } from '../../context/AuthContext';
import { collection, addDoc, updateDoc, doc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../../services/firebase';

interface PlanModalProps {
  isOpen: boolean;
  plan: MaintenancePlan | null;
  defaultPlanType?: MaintenancePlanType;
  ppmTemplates?: Partial<Record<MaintenancePlanType, PpmTemplate>>;
  locations: LocationItem[];
  equipmentList: EquipmentItem[];
  electricalAssets?: ElectricalAsset[];
  technicians: UserProfile[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const DEFAULT_MAINTENANCE_CHECKLIST = [
  'Kiểm tra bề ngoài và vệ sinh bụi bẩn',
  'Đo thông số vận hành thực tế',
  'Kiểm tra tiếng ồn và nhiệt độ bất thường',
  'Ghi nhật ký nghiệm thu',
];

const DEFAULT_SAFETY_CHECKLIST = [
  'Kiểm tra lối thoát hiểm, đèn chiếu sáng sự cố và biển chỉ dẫn',
  'Kiểm tra bình chữa cháy, tủ điện và tiếp địa an toàn',
  'Kiểm tra che chắn an toàn khu vực vui chơi / vận hành',
  'Ghi nhận điểm không đạt và đề xuất khắc phục ngay',
];

function formatYmdDisplay(ymd?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((ymd || '').trim());
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ymd || '';
}

export const PlanModal: React.FC<PlanModalProps> = ({
  isOpen,
  plan,
  defaultPlanType = 'maintenance',
  ppmTemplates = {},
  locations,
  equipmentList,
  electricalAssets = [],
  technicians,
  onClose,
  onSuccess,
  onError,
}) => {
  const { userProfile, isAdmin } = useAuth();
  const initialPlanType: MaintenancePlanType = plan ? getPlanType(plan) : defaultPlanType;
  const initialChecklistMode: PlanChecklistMode = plan
    ? getPlanChecklistMode(plan)
    : 'template';
  const todayHcm = getTodayHoChiMinh();

  const [planType, setPlanType] = useState<MaintenancePlanType>(initialPlanType);
  const [checklistMode, setChecklistMode] = useState<PlanChecklistMode>(initialChecklistMode);
  const [isViewingTemplate, setIsViewingTemplate] = useState(false);

  const [title, setTitle] = useState(plan?.title || '');
  const [targetType, setTargetType] = useState<'equipment' | 'electrical' | 'none'>(
    plan?.electricalAssetId ? 'electrical' : plan?.equipmentId ? 'equipment' : 'none'
  );
  const [equipmentId, setEquipmentId] = useState(plan?.equipmentId || '');
  const [electricalAssetId, setElectricalAssetId] = useState(plan?.electricalAssetId || '');
  const [locationId, setLocationId] = useState(plan?.locationId || locations[0]?.id || '');
  const [frequencyType, setFrequencyType] = useState<FrequencyType>(plan?.frequencyType || 'thang');
  const [frequencyValue, setFrequencyValue] = useState<number>(plan?.frequencyValue || 1);
  const [nextDue, setNextDue] = useState(plan?.nextDue || todayHcm);
  const [completionDays, setCompletionDays] = useState<string>(
    String(plan ? getPlanCompletionDays(plan) : DEFAULT_PLAN_COMPLETION_DAYS)
  );
  const [assigneeId, setAssigneeId] = useState(plan?.assigneeId || '');
  const [checklist, setChecklist] = useState<string[]>(
    plan?.checklist && plan.checklist.length > 0
      ? [...plan.checklist]
      : initialPlanType === 'safety'
      ? [...DEFAULT_SAFETY_CHECKLIST]
      : [...DEFAULT_MAINTENANCE_CHECKLIST]
  );
  const [newCheckItem, setNewCheckItem] = useState('');
  const [active, setActive] = useState<boolean>(plan?.active ?? true);
  const [isSubmitting, setIsSubmitting] = useState(false);

  if (!isOpen) return null;

  const isSafety = planType === 'safety';
  const activeTemplate = ppmTemplates[planType];
  const hasSharedTemplate = Boolean(
    activeTemplate && Array.isArray(activeTemplate.items) && activeTemplate.items.length > 0
  );

  const handlePlanTypeChange = (nextType: MaintenancePlanType) => {
    if (nextType === planType) return;
    setPlanType(nextType);
    if (!plan) {
      const currentJoined = checklist.join('|');
      if (currentJoined === DEFAULT_MAINTENANCE_CHECKLIST.join('|') && nextType === 'safety') {
        setChecklist([...DEFAULT_SAFETY_CHECKLIST]);
      } else if (currentJoined === DEFAULT_SAFETY_CHECKLIST.join('|') && nextType === 'maintenance') {
        setChecklist([...DEFAULT_MAINTENANCE_CHECKLIST]);
      }
    }
  };

  const handleFrequencyTypeChange = (nextFreq: FrequencyType) => {
    const prevFreq = frequencyType;
    setFrequencyType(nextFreq);
    if (nextFreq === 'biweekly_mon_2_4') {
      setFrequencyValue(2);
      setNextDue(getNextBiweeklyMondayDue(todayHcm, true));
    } else if (prevFreq === 'biweekly_mon_2_4') {
      setFrequencyValue(1);
    }
  };

  const handleAddCheckItem = () => {
    if (!newCheckItem.trim()) return;
    setChecklist([...checklist, newCheckItem.trim()]);
    setNewCheckItem('');
  };

  const handleRemoveCheckItem = (idx: number) => {
    setChecklist(checklist.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      onError(isSafety ? 'Vui lòng nhập tên checklist an toàn' : 'Vui lòng nhập tên kế hoạch bảo dưỡng');
      return;
    }
    if (!locationId) {
      onError('Vui lòng chọn vị trí áp dụng');
      return;
    }

    // Nếu chọn dùng mẫu chung nhưng chưa có mẫu, chỉ cho lưu nếu dùng danh sách nhập tay bên dưới
    const effectiveMode: PlanChecklistMode =
      checklistMode === 'template' && hasSharedTemplate ? 'template' : 'manual';

    if (effectiveMode === 'manual' && checklist.length === 0) {
      onError(
        checklistMode === 'template' && !hasSharedTemplate
          ? 'Chưa có mẫu chung. Vui lòng tải file mẫu hoặc thêm ít nhất một mục checklist nhập tay.'
          : 'Vui lòng thêm ít nhất một mục checklist kiểm tra'
      );
      return;
    }

    if (frequencyType !== 'biweekly_mon_2_4' && Number(frequencyValue) <= 0) {
      onError('Chu kỳ lặp phải là số nguyên dương lớn hơn 0');
      return;
    }
    if (!nextDue) {
      onError('Vui lòng chọn ngày đến hạn kế tiếp');
      return;
    }

    const parsedCompletionDays = Number(completionDays.trim());
    if (
      !completionDays.trim() ||
      !Number.isInteger(parsedCompletionDays) ||
      parsedCompletionDays < MIN_PLAN_COMPLETION_DAYS ||
      parsedCompletionDays > MAX_PLAN_COMPLETION_DAYS
    ) {
      onError(
        `Số ngày hoàn thành phải là số nguyên từ ${MIN_PLAN_COMPLETION_DAYS} đến ${MAX_PLAN_COMPLETION_DAYS}`
      );
      return;
    }

    try {
      setIsSubmitting(true);
      const assignedTech = technicians.find((t) => t.uid === assigneeId);

      const payload: Record<string, any> = {
        planType,
        title: title.trim(),
        locationId,
        frequencyType,
        frequencyValue: frequencyType === 'biweekly_mon_2_4' ? 2 : Number(frequencyValue) || 1,
        completionDays: parsedCompletionDays,
        nextDue,
        checklistMode: effectiveMode,
        checklist: effectiveMode === 'template' ? plan?.checklist || [] : checklist,
        active,
        createdAt: plan?.createdAt || new Date().toISOString(),
      };

      if (targetType === 'equipment' && equipmentId) payload.equipmentId = equipmentId;
      if (targetType === 'electrical' && electricalAssetId) payload.electricalAssetId = electricalAssetId;
      if (assigneeId) {
        payload.assigneeId = assigneeId;
        if (assignedTech?.displayName) payload.assigneeName = assignedTech.displayName;
      }

      const typeLabelLower = getPlanTypeLabel(planType).toLowerCase();
      if (plan) {
        await updateDoc(doc(db, 'maintenancePlans', plan.id), payload);
        onSuccess(`Đã cập nhật kế hoạch ${typeLabelLower} "${payload.title}"`);
      } else {
        await addDoc(collection(db, 'maintenancePlans'), payload);
        onSuccess(`Đã tạo kế hoạch ${typeLabelLower} mới "${payload.title}"`);
      }

      onClose();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'maintenancePlans');
      onError('Không thể lưu kế hoạch');
    } finally {
      setIsSubmitting(false);
    }
  };

  const followingBiweeklyDue =
    frequencyType === 'biweekly_mon_2_4'
      ? getNextBiweeklyMondayDue(nextDue || todayHcm, false)
      : '';

  const showManualEditor =
    checklistMode === 'manual' || (checklistMode === 'template' && !hasSharedTemplate);

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto animate-in fade-in">
        <div className="relative w-full max-w-xl bg-white rounded-3xl shadow-2xl border border-slate-100 my-8 overflow-hidden">
          {/* Header */}
          <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                  isSafety ? 'bg-emerald-50 text-emerald-600' : 'bg-indigo-50 text-indigo-600'
                }`}
              >
                {isSafety ? <ShieldCheck className="w-5 h-5" /> : <CalendarCheck className="w-5 h-5" />}
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {plan
                    ? isSafety
                      ? 'Chỉnh sửa checklist an toàn'
                      : 'Chỉnh sửa kế hoạch bảo dưỡng'
                    : isSafety
                    ? 'Tạo checklist an toàn định kỳ'
                    : 'Lập kế hoạch bảo dưỡng định kỳ'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isSafety
                    ? 'Kiểm tra an toàn định kỳ và tự động sinh phiếu công việc cho KTV'
                    : 'Chu kỳ tự động sinh công việc kỹ thuật định kỳ'}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-slate-400 hover:text-slate-600 rounded-full hover:bg-slate-100 active:scale-95 touch-manipulation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <form onSubmit={handleSubmit} className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
            {/* Plan Type Switcher */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1.5">
                Loại kế hoạch *
              </label>
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => handlePlanTypeChange('maintenance')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                    planType === 'maintenance'
                      ? 'bg-white text-indigo-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CalendarCheck className="w-4 h-4" />
                  <span>Kế hoạch bảo dưỡng</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePlanTypeChange('safety')}
                  className={`py-2 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                    planType === 'safety'
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>Checklist an toàn</span>
                </button>
              </div>
            </div>

            {/* Title */}
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                {isSafety ? 'Tên checklist an toàn *' : 'Tên kế hoạch bảo dưỡng *'}
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={
                  isSafety
                    ? 'VD: Checklist an toàn PCCC & khu vui chơi định kỳ'
                    : 'VD: Bảo dưỡng định kỳ Điều hòa VRV Tầng 2'
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500 font-semibold"
              />
            </div>

            {/* Location & Target */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Khu vực / Vị trí *
                </label>
                <select
                  required
                  value={locationId}
                  onChange={(e) => setLocationId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:ring-2 focus:ring-blue-500"
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Đối tượng áp dụng
                </label>
                <select
                  value={targetType}
                  onChange={(e) => setTargetType(e.target.value as 'equipment' | 'electrical' | 'none')}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:ring-2 focus:ring-blue-500"
                >
                  <option value="equipment">Thiết bị máy móc (Cơ điện, HVAC, PCCC...)</option>
                  <option value="electrical">Hệ thống tủ điện / Thiết bị điện</option>
                  <option value="none">Khu vực chung (Không gắn thiết bị cụ thể)</option>
                </select>
              </div>
            </div>

            {/* Select Specific Target */}
            {targetType === 'equipment' && (
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Chọn thiết bị máy móc
                </label>
                <select
                  value={equipmentId}
                  onChange={(e) => setEquipmentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">-- Chọn thiết bị --</option>
                  {equipmentList.map((eq) => (
                    <option key={eq.id} value={eq.id}>
                      [{eq.code}] {eq.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {targetType === 'electrical' && (
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500 mb-1">
                  Chọn tủ điện / thiết bị điện
                </label>
                <select
                  value={electricalAssetId}
                  onChange={(e) => setElectricalAssetId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 text-xs bg-white focus:ring-2 focus:ring-blue-500"
                >
                  <option value="">-- Chọn thiết bị điện --</option>
                  {electricalAssets.map((ea) => (
                    <option key={ea.id} value={ea.id}>
                      [{ea.code}] {ea.name} ({ea.rating || ''})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Frequency & Next Due */}
            <div className="bg-slate-50 p-3.5 rounded-2xl border border-slate-200 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className={frequencyType === 'biweekly_mon_2_4' ? 'sm:col-span-3' : ''}>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">Chu kỳ lặp</label>
                  <div className="flex items-center gap-1.5">
                    {frequencyType !== 'biweekly_mon_2_4' && (
                      <input
                        type="number"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        min="1"
                        max="99"
                        value={frequencyValue}
                        onChange={(e) => setFrequencyValue(Number(e.target.value))}
                        className="w-16 min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-center bg-white"
                      />
                    )}
                    <select
                      value={frequencyType}
                      onChange={(e) => handleFrequencyTypeChange(e.target.value as FrequencyType)}
                      className="flex-1 min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs bg-white font-medium"
                    >
                      <option value="ngay">Ngày</option>
                      <option value="tuan">Tuần</option>
                      <option value="thang">Tháng</option>
                      <option value="biweekly_mon_2_4">2 lần/tháng (thứ Hai tuần 2 và tuần 4)</option>
                      <option value="quy">Quý (3 tháng)</option>
                      <option value="nam">Năm</option>
                    </select>
                  </div>
                </div>

                <div className={frequencyType === 'biweekly_mon_2_4' ? 'sm:col-span-1' : ''}>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Hạn kỳ tới (nextDue) *
                  </label>
                  <input
                    type="date"
                    required
                    value={nextDue}
                    onChange={(e) => setNextDue(e.target.value)}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs bg-white font-mono"
                  />
                </div>

                <div className={frequencyType === 'biweekly_mon_2_4' ? 'sm:col-span-2' : ''}>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">KTV phụ trách mặc định</label>
                  <select
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    className="w-full min-h-[44px] px-2.5 py-1.5 rounded-xl border border-slate-300 text-xs bg-white"
                  >
                    <option value="">-- Chưa gán --</option>
                    {technicians.map((t) => (
                      <option key={t.uid} value={t.uid}>
                        {t.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Số ngày hoàn thành (1..13, mặc định 3) */}
              <div className="pt-2 border-t border-slate-200/80">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center">
                  <div>
                    <label
                      htmlFor="plan-completion-days"
                      className="block text-[11px] font-bold text-slate-600 mb-1"
                    >
                      Số ngày hoàn thành (1–13 ngày)
                    </label>
                    <input
                      id="plan-completion-days"
                      type="number"
                      inputMode="numeric"
                      min={MIN_PLAN_COMPLETION_DAYS}
                      max={MAX_PLAN_COMPLETION_DAYS}
                      step={1}
                      required
                      value={completionDays}
                      onChange={(e) => setCompletionDays(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-bold text-slate-900 bg-white font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2 text-[11px] text-slate-600 leading-relaxed bg-white/80 rounded-xl px-3 py-2 border border-slate-200/80">
                    <div>Tính cả ngày kế hoạch. Ví dụ kế hoạch thứ Hai, 3 ngày thì hạn là thứ Tư.</div>
                    {nextDue &&
                      Number.isInteger(Number(completionDays)) &&
                      Number(completionDays) >= MIN_PLAN_COMPLETION_DAYS &&
                      Number(completionDays) <= MAX_PLAN_COMPLETION_DAYS && (
                        <div className="mt-1 text-blue-700 font-semibold">
                          Hạn hoàn thành kỳ tới dự kiến:{' '}
                          <span className="font-mono font-bold">
                            {formatYmdDisplay(
                              calculateWorkOrderDueYmd(nextDue, Number(completionDays))
                            )}
                          </span>
                        </div>
                      )}
                  </div>
                </div>
              </div>

              {frequencyType === 'biweekly_mon_2_4' && (
                <div className="text-[11px] text-indigo-700 bg-indigo-50/80 border border-indigo-200 rounded-xl px-3 py-2">
                  Tự động lặp vào <strong>Thứ Hai tuần 2 và tuần 4</strong> hàng tháng (giờ Việt Nam).
                  Sau khi sinh việc cho kỳ <strong>{formatYmdDisplay(nextDue)}</strong>, hạn kế tiếp tự chuyển sang{' '}
                  <strong>{formatYmdDisplay(followingBiweeklyDue)}</strong>.
                </div>
              )}
            </div>

            {/* Checklist Content: Template link or manual */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <ListChecks className="w-4 h-4 text-blue-600" />
                  <span>Nội dung checklist *</span>
                </label>

                <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg text-[11px] font-bold">
                  <button
                    type="button"
                    onClick={() => setChecklistMode('template')}
                    className={`px-2.5 py-1 rounded-md transition-all ${
                      checklistMode === 'template'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dùng mẫu chung
                  </button>
                  <button
                    type="button"
                    onClick={() => setChecklistMode('manual')}
                    className={`px-2.5 py-1 rounded-md transition-all ${
                      checklistMode === 'manual'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Nhập tay ({checklist.length})
                  </button>
                </div>
              </div>

              {checklistMode === 'template' && (
                hasSharedTemplate && activeTemplate ? (
                  <div className="p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/60 flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-white text-indigo-600 flex items-center justify-center border border-indigo-100 shrink-0">
                        <FileSpreadsheet className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs font-black text-indigo-950">
                          Dùng mẫu chung (phiên bản {activeTemplate.version}, {activeTemplate.items.length} hạng mục)
                        </div>
                        <div className="text-[11px] text-indigo-700 truncate">
                          File: {activeTemplate.fileName} • Tự động sao chép snapshot khi sinh công việc
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setIsViewingTemplate(true)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Xem mẫu</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-3 rounded-2xl border border-amber-200 bg-amber-50/70 text-amber-900 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">Chưa có mẫu, hãy tải file mẫu</div>
                      <div className="text-[11px] text-amber-800 mt-0.5">
                        Bạn có thể tải file mẫu ở khu <strong>Mẫu checklist</strong> trên trang Bảo dưỡng &amp; An toàn, hoặc nhập tay danh sách kiểm tra bên dưới.
                      </div>
                    </div>
                  </div>
                )
              )}

              {showManualEditor && (
                <>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                    {checklist.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between gap-2 p-2 bg-slate-50 rounded-xl border border-slate-200 text-xs"
                      >
                        <span className="flex-1 font-medium text-slate-800">
                          <strong className="text-blue-600 mr-1.5">{idx + 1}.</strong> {item}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveCheckItem(idx)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newCheckItem}
                      onChange={(e) => setNewCheckItem(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddCheckItem();
                        }
                      }}
                      placeholder={
                        isSafety
                          ? 'Thêm mục kiểm tra an toàn (VD: Kiểm tra hạn bình chữa cháy)...'
                          : 'Thêm mục kiểm tra mới (VD: Siết chặt đầu nối ốc vít)...'
                      }
                      className="flex-1 px-3 py-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={handleAddCheckItem}
                      className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Thêm
                    </button>
                  </div>
                </>
              )}
            </div>

            {/* Active status */}
            <div className="flex items-center justify-between p-3 rounded-2xl border border-slate-200 bg-white">
              <div>
                <span className="text-xs font-bold text-slate-800 block">Kích hoạt kế hoạch</span>
                <span className="text-[11px] text-slate-400">
                  Khi kích hoạt, hệ thống sẽ tự động sinh công việc trước hạn 3 ngày
                </span>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
              </label>
            </div>

            {/* Action buttons */}
            <div className="pt-3 border-t border-slate-100 flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                disabled={isSubmitting}
                className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-semibold"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-500/20 disabled:opacity-50"
              >
                {isSubmitting ? 'Đang lưu...' : plan ? 'Lưu cập nhật' : 'Tạo kế hoạch'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {isViewingTemplate && (
        <TemplatePreviewModal
          isOpen={isViewingTemplate}
          initialMode="view"
          initialType={planType}
          templates={ppmTemplates}
          isAdmin={isAdmin}
          currentUser={userProfile}
          onClose={() => setIsViewingTemplate(false)}
          onSuccessToast={onSuccess}
          onError={onError}
        />
      )}
    </>
  );
};
