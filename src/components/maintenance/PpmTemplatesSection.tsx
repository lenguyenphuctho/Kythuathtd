import React, { useState } from 'react';
import {
  FileSpreadsheet,
  CalendarCheck,
  ShieldCheck,
  Upload,
  Eye,
  Edit,
  Clock,
  Layers,
  Star,
} from 'lucide-react';
import { MaintenancePlanType, PpmTemplate, UserProfile } from '../../types';
import { formatDateTime } from '../../utils/formatters';
import {
  TemplatePreviewModal,
  TemplateModalInitialMode,
} from './TemplatePreviewModal';

interface PpmTemplatesSectionProps {
  templates: Partial<Record<MaintenancePlanType, PpmTemplate>>;
  isAdmin: boolean;
  currentUser: UserProfile | null;
  onSuccessToast: (msg: string) => void;
  onError: (msg: string) => void;
  compact?: boolean;
}

export const PpmTemplatesSection: React.FC<PpmTemplatesSectionProps> = ({
  templates,
  isAdmin,
  currentUser,
  onSuccessToast,
  onError,
  compact = false,
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<TemplateModalInitialMode>('view');
  const [modalType, setModalType] = useState<MaintenancePlanType>('maintenance');

  const openModal = (mode: TemplateModalInitialMode, type: MaintenancePlanType) => {
    setModalMode(mode);
    setModalType(type);
    setModalOpen(true);
  };

  const cards: Array<{
    type: MaintenancePlanType;
    title: string;
    subtitle: string;
  }> = [
    {
      type: 'maintenance',
      title: 'Mẫu Bảo dưỡng',
      subtitle: 'Dùng chung cho mọi kế hoạch bảo dưỡng định kỳ ở các cơ sở',
    },
    {
      type: 'safety',
      title: 'Mẫu An toàn',
      subtitle: 'Dùng chung cho mọi checklist an toàn (kèm mức KC / NT / TD)',
    },
  ];

  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-900">Mẫu checklist</h2>
              <p className="text-[11px] text-slate-500">
                Mỗi loại có một mẫu chuẩn dùng chung toàn hệ thống (.docx / .xlsx, tối đa 5MB)
              </p>
            </div>
          </div>

          {!isAdmin && (
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-600">
              Chế độ chỉ xem
            </span>
          )}
        </div>

        <div className={`grid grid-cols-1 ${compact ? '' : 'md:grid-cols-2'} gap-3`}>
          {cards.map((card) => {
            const tpl = templates[card.type];
            const isSafety = card.type === 'safety';
            const keyCount = tpl?.items?.filter((i) => i.isKey).length || 0;

            return (
              <div
                key={card.type}
                className={`rounded-2xl border p-3.5 flex flex-col justify-between gap-3 transition-colors ${
                  isSafety
                    ? 'border-emerald-200/80 bg-emerald-50/25'
                    : 'border-indigo-200/80 bg-indigo-50/25'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                          isSafety
                            ? 'bg-emerald-100 text-emerald-700'
                            : 'bg-indigo-100 text-indigo-700'
                        }`}
                      >
                        {isSafety ? (
                          <ShieldCheck className="w-4 h-4" />
                        ) : (
                          <CalendarCheck className="w-4 h-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-xs sm:text-sm font-black text-slate-900 truncate">
                          {card.title}
                        </h3>
                        <p className="text-[11px] text-slate-500 truncate">{card.subtitle}</p>
                      </div>
                    </div>

                    {tpl ? (
                      <span
                        className={`text-[11px] font-black px-2 py-0.5 rounded-full border shrink-0 ${
                          isSafety
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : 'bg-indigo-100 text-indigo-800 border-indigo-200'
                        }`}
                      >
                        v{tpl.version}
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 border border-slate-200 shrink-0">
                        Chưa có mẫu
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px] bg-white/90 rounded-xl p-2.5 border border-slate-200/70">
                    <div className="col-span-2 flex items-center justify-between gap-2">
                      <span className="text-slate-500 shrink-0">Tên file:</span>
                      <span className="font-bold text-slate-800 truncate">
                        {tpl?.fileName || 'Chưa tải lên'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-slate-600">
                      <Layers className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span>
                        <strong>{tpl?.items?.length || 0}</strong> hạng mục
                        {keyCount > 0 && (
                          <span className="ml-1 inline-flex items-center text-amber-600 font-bold">
                            ({keyCount} <Star className="w-3 h-3 fill-amber-400 inline ml-0.5" />)
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-end gap-1 text-slate-500 truncate">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="truncate">
                        {tpl?.updatedAt ? formatDateTime(tpl.updatedAt) : '—'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 flex-wrap">
                  {tpl && (
                    <button
                      type="button"
                      onClick={() => openModal('view', card.type)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Xem mẫu</span>
                    </button>
                  )}

                  {isAdmin && tpl && (
                    <button
                      type="button"
                      onClick={() => openModal('edit', card.type)}
                      className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>Sửa</span>
                    </button>
                  )}

                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => openModal('upload', card.type)}
                      className={`px-3 py-1.5 rounded-xl text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-2xs transition-colors ${
                        isSafety
                          ? 'bg-emerald-600 hover:bg-emerald-700'
                          : 'bg-indigo-600 hover:bg-indigo-700'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Tải file mẫu mới</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <TemplatePreviewModal
        isOpen={modalOpen}
        initialMode={modalMode}
        initialType={modalType}
        templates={templates}
        isAdmin={isAdmin}
        currentUser={currentUser}
        onClose={() => setModalOpen(false)}
        onSuccessToast={onSuccessToast}
        onError={onError}
      />
    </>
  );
};
