import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  FolderKanban,
  Loader2,
  AlertCircle,
  Users,
  Check,
} from 'lucide-react';
import { CsvcProject, LocationItem, UserProfile } from '../../types';
import { createCsvcProject, updateCsvcProject } from '../../services/csvcService';
import { getTodayHoChiMinhDate } from '../../services/toolKitService';
import { getFriendlyErrorMessage } from '../../utils/formatters';

interface CsvcProjectFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  editingProject?: CsvcProject | null;
  locations: LocationItem[];
  technicians: UserProfile[];
  currentAdmin: UserProfile;
  onSaved: (message: string) => void;
  onError: (message: string) => void;
}

export const CsvcProjectFormModal: React.FC<CsvcProjectFormModalProps> = ({
  isOpen,
  onClose,
  editingProject = null,
  locations,
  technicians,
  currentAdmin,
  onSaved,
  onError,
}) => {
  const [title, setTitle] = useState('');
  const [locationId, setLocationId] = useState('');
  const [description, setDescription] = useState('');
  const [plannedStart, setPlannedStart] = useState(getTodayHoChiMinhDate());
  const [plannedEnd, setPlannedEnd] = useState(getTodayHoChiMinhDate());
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>([]);
  const [techSearch, setTechSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const sortedLocations = useMemo(
    () =>
      [...locations].sort((a, b) =>
        (a.name || '').localeCompare(b.name || '', 'vi')
      ),
    [locations]
  );

  const assignableTechs = useMemo(() => {
    return [...technicians]
      .filter((t) => !t.disabled && t.role === 'technician')
      .sort((a, b) =>
        (a.displayName || a.email || '').localeCompare(
          b.displayName || b.email || '',
          'vi'
        )
      );
  }, [technicians]);

  const filteredTechs = useMemo(() => {
    const q = techSearch.trim().toLowerCase();
    if (!q) return assignableTechs;
    return assignableTechs.filter(
      (t) =>
        (t.displayName || '').toLowerCase().includes(q) ||
        (t.email || '').toLowerCase().includes(q)
    );
  }, [assignableTechs, techSearch]);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setTechSearch('');
    const today = getTodayHoChiMinhDate();
    if (editingProject) {
      setTitle(editingProject.title || '');
      setLocationId(editingProject.locationId || '');
      setDescription(editingProject.description || '');
      setPlannedStart(editingProject.plannedStart || today);
      setPlannedEnd(editingProject.plannedEnd || today);
      setSelectedAssigneeIds(editingProject.assigneeIds || []);
    } else {
      setTitle('');
      setLocationId(sortedLocations[0]?.id || '');
      setDescription('');
      setPlannedStart(today);
      setPlannedEnd(today);
      setSelectedAssigneeIds([]);
    }
  }, [isOpen, editingProject, sortedLocations]);

  if (!isOpen) return null;

  const toggleTech = (uid: string) => {
    setSelectedAssigneeIds((prev) =>
      prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const loc = sortedLocations.find((l) => l.id === locationId);
    if (!title.trim()) {
      setErrorMsg('Vui lòng nhập tên dự án.');
      return;
    }
    if (!loc) {
      setErrorMsg('Vui lòng chọn cửa hàng / cơ sở.');
      return;
    }
    if (!plannedStart || !plannedEnd) {
      setErrorMsg('Vui lòng nhập đầy đủ ngày bắt đầu và ngày kết thúc dự kiến.');
      return;
    }
    if (plannedEnd < plannedStart) {
      setErrorMsg('Ngày kết thúc dự kiến phải lớn hơn hoặc bằng ngày bắt đầu.');
      return;
    }

    const assigneeNames = selectedAssigneeIds.map((uid) => {
      const matched = assignableTechs.find((t) => t.uid === uid);
      if (matched) return matched.displayName || matched.email || uid;
      const idx = editingProject?.assigneeIds.indexOf(uid) ?? -1;
      if (idx >= 0 && editingProject?.assigneeNames[idx]) {
        return editingProject.assigneeNames[idx];
      }
      return uid;
    });

    try {
      setIsSubmitting(true);
      if (editingProject) {
        await updateCsvcProject({
          project: editingProject,
          title,
          locationId: loc.id,
          locationName: loc.name,
          description,
          plannedStart,
          plannedEnd,
          assigneeIds: selectedAssigneeIds,
          assigneeNames,
          actor: currentAdmin,
        });
        onSaved(`Đã cập nhật dự án "${title.trim()}"`);
      } else {
        await createCsvcProject({
          title,
          locationId: loc.id,
          locationName: loc.name,
          description,
          plannedStart,
          plannedEnd,
          assigneeIds: selectedAssigneeIds,
          assigneeNames,
          actor: currentAdmin,
        });
        onSaved(`Đã tạo dự án "${title.trim()}"`);
      }
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Không thể lưu dự án CSVC.');
      setErrorMsg(msg);
      onError(msg);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in">
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
              <FolderKanban className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-900">
                {editingProject ? 'Chỉnh sửa dự án CSVC' : 'Tạo dự án CSVC mới'}
              </h3>
              <p className="text-xs text-slate-500">
                Quản lý tiến độ cải tạo, sửa chữa cơ sở vật chất
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-200/70 hover:bg-slate-300 flex items-center justify-center text-slate-600 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4 flex-1">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Tên dự án <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ví dụ: Cải tạo quầy pha chế cửa hàng Q1"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Cửa hàng / Cơ sở <span className="text-rose-500">*</span>
            </label>
            <select
              value={locationId}
              onChange={(e) => setLocationId(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              required
            >
              <option value="">-- Chọn cửa hàng --</option>
              {sortedLocations.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Ngày bắt đầu dự kiến <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={plannedStart}
                onChange={(e) => setPlannedStart(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Ngày kết thúc dự kiến <span className="text-rose-500">*</span>
              </label>
              <input
                type="date"
                value={plannedEnd}
                min={plannedStart}
                onChange={(e) => setPlannedEnd(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">
              Mô tả hạng mục / phạm vi dự án
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ghi rõ yêu cầu kỹ thuật, phạm vi thi công..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-slate-500" />
                <span>
                  Phân công kỹ thuật viên ({selectedAssigneeIds.length} đã chọn)
                </span>
              </label>
            </div>
            <input
              type="text"
              value={techSearch}
              onChange={(e) => setTechSearch(e.target.value)}
              placeholder="Tìm tên kỹ thuật viên..."
              className="w-full px-3 py-2 mb-2 rounded-xl border border-slate-200 text-xs focus:ring-2 focus:ring-blue-500"
            />
            <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-xl divide-y divide-slate-100 bg-slate-50/50">
              {filteredTechs.length === 0 ? (
                <div className="p-3 text-xs text-slate-400 text-center">
                  Không tìm thấy kỹ thuật viên phù hợp
                </div>
              ) : (
                filteredTechs.map((tech) => {
                  const checked = selectedAssigneeIds.includes(tech.uid);
                  return (
                    <button
                      key={tech.uid}
                      type="button"
                      onClick={() => toggleTech(tech.uid)}
                      className={`w-full px-3 py-2.5 flex items-center justify-between text-left text-xs transition-colors cursor-pointer ${
                        checked ? 'bg-blue-50 text-blue-900' : 'hover:bg-white text-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-bold truncate">
                          {tech.displayName || tech.email}
                        </div>
                        {tech.email && tech.displayName && (
                          <div className="text-[11px] text-slate-400 truncate">
                            {tech.email}
                          </div>
                        )}
                      </div>
                      <div
                        className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                          checked
                            ? 'bg-blue-600 border-blue-600 text-white'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-100">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 rounded-xl border border-slate-200 text-slate-700 text-xs font-bold hover:bg-slate-50 cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs font-bold flex items-center gap-2 shadow-sm cursor-pointer"
            >
              {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{editingProject ? 'Lưu thay đổi' : 'Tạo dự án'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
