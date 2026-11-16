import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  FileText,
  Star,
  Plus,
  Trash2,
  ArrowUp,
  ArrowDown,
  AlertTriangle,
  CheckCircle2,
  ShieldCheck,
  CalendarCheck,
  History,
  Edit,
  Eye,
  Loader2,
  FolderPlus,
} from 'lucide-react';
import {
  MaintenancePlanType,
  PpmTemplate,
  PpmTemplateItem,
  PpmTemplateVersion,
  SAFETY_SEVERITY_LEVELS,
  SAFETY_FAIL_SEVERITY_RULE,
  UserProfile,
} from '../../types';
import {
  analyzeTemplateItems,
  normalizeText,
  parseTemplateFileInBrowser,
  validateChecklistFile,
  UNSUPPORTED_FILE_MESSAGE,
} from '../../utils/ppmTemplateParser';
import { fetchPpmTemplateVersions, savePpmTemplate } from '../../services/ppmTemplateService';
import { formatDateTime } from '../../utils/formatters';

export type TemplateModalInitialMode = 'upload' | 'view' | 'edit';

interface TemplatePreviewModalProps {
  isOpen: boolean;
  initialMode: TemplateModalInitialMode;
  initialType: MaintenancePlanType;
  templates: Partial<Record<MaintenancePlanType, PpmTemplate>>;
  isAdmin: boolean;
  currentUser: UserProfile | null;
  onClose: () => void;
  onSuccessToast: (msg: string) => void;
  onError: (msg: string) => void;
}

interface SectionGroup {
  groupIndex: number;
  sectionCode: string;
  sectionTitle: string;
  itemIndices: number[];
}

function inferSectionCode(title: string, fallbackCode: string): string {
  const m = /^([IVXLCDM]+)\s*[.\-:\)]/i.exec(title.trim());
  if (m) return m[1].toUpperCase();
  return fallbackCode;
}

export const TemplatePreviewModal: React.FC<TemplatePreviewModalProps> = ({
  isOpen,
  initialMode,
  initialType,
  templates,
  isAdmin,
  currentUser,
  onClose,
  onSuccessToast,
  onError,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<'upload' | 'preview' | 'view'>(
    initialMode === 'edit' ? 'preview' : initialMode
  );
  const [selectedType, setSelectedType] = useState<MaintenancePlanType>(initialType);
  const [fileName, setFileName] = useState<string>('');
  const [tableFound, setTableFound] = useState<boolean>(true);
  const [sheetName, setSheetName] = useState<string | undefined>(undefined);
  const [items, setItems] = useState<PpmTemplateItem[]>([]);
  const [parseError, setParseError] = useState<string>('');
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Version history for view mode
  const [versions, setVersions] = useState<PpmTemplateVersion[]>([]);
  const [isLoadingVersions, setIsLoadingVersions] = useState<boolean>(false);
  const [selectedVersionKey, setSelectedVersionKey] = useState<'current' | string>('current');

  // Đồng bộ khi mở modal
  useEffect(() => {
    if (!isOpen) return;
    setSelectedType(initialType);
    setParseError('');
    setSelectedVersionKey('current');

    const existing = templates[initialType];
    if (initialMode === 'upload') {
      setMode('upload');
      setFileName('');
      setItems([]);
      setTableFound(true);
      setSheetName(undefined);
    } else if (initialMode === 'edit') {
      setMode('preview');
      setFileName(existing?.fileName || `mau-${initialType}.xlsx`);
      setItems(existing?.items ? existing.items.map((i) => ({ ...i })) : []);
      setTableFound(true);
      setSheetName(undefined);
    } else {
      setMode('view');
      setFileName(existing?.fileName || '');
      setItems(existing?.items ? existing.items.map((i) => ({ ...i })) : []);
      setTableFound(true);
      setSheetName(undefined);
    }
  }, [isOpen, initialMode, initialType, templates]);

  // Tải lịch sử phiên bản khi xem mẫu
  useEffect(() => {
    if (!isOpen || mode !== 'view') return;
    let cancelled = false;
    setIsLoadingVersions(true);
    fetchPpmTemplateVersions(selectedType)
      .then((list) => {
        if (!cancelled) setVersions(list);
      })
      .finally(() => {
        if (!cancelled) setIsLoadingVersions(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, mode, selectedType]);

  const currentSavedTemplate = templates[selectedType];

  const viewedTemplate: PpmTemplate | PpmTemplateVersion | undefined = useMemo(() => {
    if (mode !== 'view') return undefined;
    if (selectedVersionKey === 'current') return currentSavedTemplate;
    return versions.find((v) => v.versionId === selectedVersionKey) || currentSavedTemplate;
  }, [mode, selectedVersionKey, currentSavedTemplate, versions]);

  const displayedItems = mode === 'view' ? viewedTemplate?.items || [] : items;

  const validation = useMemo(() => analyzeTemplateItems(items), [items]);

  // Nhóm các hạng mục liên tiếp theo sectionTitle
  const sectionGroups: SectionGroup[] = useMemo(() => {
    const groups: SectionGroup[] = [];
    displayedItems.forEach((item, idx) => {
      const title = (item.sectionTitle || '').trim() || 'Hạng mục chung';
      const code = (item.sectionCode || '').trim();
      const last = groups[groups.length - 1];
      if (last && last.sectionTitle === title) {
        last.itemIndices.push(idx);
      } else {
        groups.push({
          groupIndex: groups.length,
          sectionCode: code,
          sectionTitle: title,
          itemIndices: [idx],
        });
      }
    });
    return groups;
  }, [displayedItems]);

  if (!isOpen) return null;

  const isSafety = selectedType === 'safety';
  const nextVersionNumber = (currentSavedTemplate?.version || 0) + 1;

  const handleFileChosen = async (file?: File | null) => {
    if (!file) return;
    setParseError('');

    const check = validateChecklistFile(file);
    if (!check.valid) {
      setParseError(check.error || UNSUPPORTED_FILE_MESSAGE);
      return;
    }

    try {
      setIsParsing(true);
      const parsed = await parseTemplateFileInBrowser(file);
      setFileName(parsed.fileName);
      setTableFound(parsed.tableFound);
      setSheetName(parsed.sheetName);
      setItems(parsed.items);
      setMode('preview');
    } catch (err: any) {
      console.error('Lỗi đọc file mẫu:', err);
      setParseError(err?.message || 'Không thể đọc file mẫu. Vui lòng kiểm tra định dạng bảng.');
    } finally {
      setIsParsing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleUpdateItem = (idx: number, patch: Partial<PpmTemplateItem>) => {
    setItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    );
  };

  const handleDeleteItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleMoveItemWithinGroup = (group: SectionGroup, posInGroup: number, delta: -1 | 1) => {
    const targetPos = posInGroup + delta;
    if (targetPos < 0 || targetPos >= group.itemIndices.length) return;
    const idxA = group.itemIndices[posInGroup];
    const idxB = group.itemIndices[targetPos];
    setItems((prev) => {
      const next = [...prev];
      const temp = next[idxA];
      next[idxA] = next[idxB];
      next[idxB] = temp;
      return next;
    });
  };

  const handleRenameGroup = (group: SectionGroup, newTitle: string) => {
    const cleanTitle = newTitle;
    const inferredCode = inferSectionCode(cleanTitle, group.sectionCode);
    const indexSet = new Set(group.itemIndices);
    setItems((prev) =>
      prev.map((item, idx) =>
        indexSet.has(idx)
          ? {
              ...item,
              sectionTitle: cleanTitle === 'Hạng mục chung' ? '' : cleanTitle,
              sectionCode: inferredCode,
            }
          : item
      )
    );
  };

  const handleAddItemToGroup = (group?: SectionGroup) => {
    const newItem: PpmTemplateItem = {
      no: String(items.length + 1),
      name: '',
      criteria: '',
      templateNote: '',
      isKey: false,
      sectionCode: group?.sectionCode || '',
      sectionTitle:
        group && group.sectionTitle !== 'Hạng mục chung' ? group.sectionTitle : '',
    };

    if (!group || group.itemIndices.length === 0) {
      setItems((prev) => [...prev, newItem]);
      return;
    }

    const insertAt = group.itemIndices[group.itemIndices.length - 1] + 1;
    setItems((prev) => [
      ...prev.slice(0, insertAt),
      newItem,
      ...prev.slice(insertAt),
    ]);
  };

  const handleAddNewGroup = () => {
    const nextIdx = sectionGroups.length + 1;
    const romanNumerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
    const roman = romanNumerals[nextIdx - 1] || String(nextIdx);
    const title = `${roman}. NHÓM KIỂM TRA MỚI`;
    setItems((prev) => [
      ...prev,
      {
        no: String(prev.length + 1),
        name: '',
        criteria: '',
        templateNote: '',
        isKey: false,
        sectionCode: roman,
        sectionTitle: title,
      },
    ]);
  };

  const canSave =
    isAdmin &&
    currentUser &&
    items.length >= 1 &&
    validation.emptyNameIndices.length === 0 &&
    !isSaving;

  const handleSave = async () => {
    if (!canSave || !currentUser) return;
    try {
      setIsSaving(true);
      const saved = await savePpmTemplate({
        type: selectedType,
        fileName: fileName || `mau-${selectedType}.xlsx`,
        items,
        user: currentUser,
      });
      onSuccessToast(
        `Đã lưu ${selectedType === 'safety' ? 'Mẫu An toàn' : 'Mẫu Bảo dưỡng'} (phiên bản ${saved.version}, ${saved.items.length} hạng mục)`
      );
      onClose();
    } catch (err) {
      console.error(err);
      onError('Không thể lưu mẫu checklist vào Firestore');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/65 backdrop-blur-xs overflow-y-auto animate-in fade-in">
      <div className="relative w-full max-w-5xl bg-white rounded-3xl shadow-2xl border border-slate-200 my-4 overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-100 shrink-0 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 ${
                isSafety ? 'bg-emerald-50 text-emerald-600' : 'bg-indigo-50 text-indigo-600'
              }`}
            >
              {isSafety ? <ShieldCheck className="w-5 h-5" /> : <CalendarCheck className="w-5 h-5" />}
            </div>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black text-slate-900 truncate">
                {mode === 'upload'
                  ? 'Tải file mẫu checklist (.docx / .xlsx)'
                  : mode === 'preview'
                  ? `Xem trước & Chỉnh sửa (${isSafety ? 'Mẫu An toàn' : 'Mẫu Bảo dưỡng'})`
                  : `${isSafety ? 'Mẫu An toàn' : 'Mẫu Bảo dưỡng'} — Phiên bản v${viewedTemplate?.version || 1}`}
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {mode === 'upload'
                  ? 'Đọc trực tiếp trên trình duyệt, không gửi file đi đâu, tối đa 5MB'
                  : mode === 'preview'
                  ? `File: ${fileName || 'Chỉnh sửa thủ công'}${sheetName ? ` (Sheet: ${sheetName})` : ''} • Dự kiến lưu thành phiên bản v${nextVersionNumber}`
                  : `File: ${viewedTemplate?.fileName || '—'} • Cập nhật: ${
                      viewedTemplate?.updatedAt ? formatDateTime(viewedTemplate.updatedAt) : '—'
                    } (${viewedTemplate?.updatedByName || 'Admin'})`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-full hover:bg-slate-100 transition-colors"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4 bg-slate-50/50">
          {/* MODE 1: UPLOAD */}
          {mode === 'upload' && (
            <div className="space-y-4 max-w-2xl mx-auto py-2">
              {/* Chọn loại mẫu */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 space-y-2">
                <label className="block text-xs font-bold uppercase tracking-wider text-slate-500">
                  1. Chọn loại mẫu áp dụng chung cho mọi cơ sở
                </label>
                <div className="grid grid-cols-2 gap-2.5 p-1 bg-slate-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => setSelectedType('maintenance')}
                    className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
                      selectedType === 'maintenance'
                        ? 'bg-white text-indigo-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <CalendarCheck className="w-4 h-4" />
                    <span>Mẫu Bảo dưỡng</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedType('safety')}
                    className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
                      selectedType === 'safety'
                        ? 'bg-white text-emerald-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Mẫu An toàn</span>
                  </button>
                </div>
              </div>

              {/* Chọn file */}
              <div className="bg-white p-5 rounded-2xl border-2 border-dashed border-slate-300 hover:border-blue-400 transition-colors text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  {isParsing ? <Loader2 className="w-6 h-6 animate-spin" /> : <Upload className="w-6 h-6" />}
                </div>
                <div>
                  <p className="text-sm font-bold text-slate-800">
                    2. Chọn file Word (.docx) hoặc Excel (.xlsx) từ máy tính
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Dung lượng tối đa 5MB. File được đọc ngay trên trình duyệt, không tải lên máy chủ ngoài.
                  </p>
                </div>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".docx,.xlsx,.doc,.xls"
                  onChange={(e) => handleFileChosen(e.target.files?.[0])}
                  className="hidden"
                />

                <div className="flex items-center justify-center gap-2 flex-wrap pt-1">
                  <button
                    type="button"
                    disabled={isParsing}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-500/20 inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>{isParsing ? 'Đang đọc file...' : 'Chọn file .docx hoặc .xlsx'}</span>
                  </button>

                  {currentSavedTemplate && (
                    <button
                      type="button"
                      onClick={() => {
                        setFileName(currentSavedTemplate.fileName);
                        setItems(currentSavedTemplate.items.map((i) => ({ ...i })));
                        setTableFound(true);
                        setMode('preview');
                      }}
                      className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Edit className="w-3.5 h-3.5" />
                      <span>Sửa trực tiếp mẫu hiện tại (v{currentSavedTemplate.version})</span>
                    </button>
                  )}
                </div>

                {parseError && (
                  <div className="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold flex items-start gap-2 text-left">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{parseError}</span>
                  </div>
                )}
              </div>

              {/* Hướng dẫn nhận diện cột */}
              <div className="bg-white p-4 rounded-2xl border border-slate-200 text-xs text-slate-600 space-y-1.5">
                <div className="font-bold text-slate-800 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-blue-600" />
                  <span>Quy tắc đọc bảng tự động</span>
                </div>
                <ul className="list-disc pl-5 space-y-1 text-[11px] text-slate-500">
                  <li>
                    Nhận diện linh hoạt bảng chứa các cột: <strong>STT</strong>, <strong>HẠNG MỤC KIỂM TRA</strong>,{' '}
                    <strong>TIÊU CHÍ ĐẠT</strong> và <strong>GHI CHÚ</strong> (nếu có).
                  </li>
                  <li>
                    Tự bỏ qua các cột điền kết quả (Đạt / Không đạt / Lý do không đạt), dòng tiêu đề, dòng tổng hợp và chữ ký.
                  </li>
                  <li>
                    Dòng đầu bằng số La Mã (<code>I.</code>, <code>II.</code>, <code>III.</code>...) được nhận làm tên nhóm; ký tự{' '}
                    <strong>★</strong> ở đầu tên hạng mục sẽ tự đánh dấu hạng mục trọng yếu.
                  </li>
                </ul>
              </div>
            </div>
          )}

          {/* MODE 2 & 3: PREVIEW (EDITABLE) OR VIEW (READ-ONLY) */}
          {(mode === 'preview' || mode === 'view') && (
            <>
              {/* Quy định mức độ cố định cho Mẫu An toàn */}
              {isSafety && (
                <div className="bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="text-xs font-black text-emerald-900 flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                      <span>Quy định mức độ đánh giá An toàn (cố định trong hệ thống)</span>
                    </div>
                    <span className="text-[11px] font-bold text-rose-700 bg-rose-50 border border-rose-200 px-2.5 py-0.5 rounded-full">
                      Bắt buộc: {SAFETY_FAIL_SEVERITY_RULE}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {Object.values(SAFETY_SEVERITY_LEVELS).map((lvl) => (
                      <div
                        key={lvl.code}
                        className="bg-white rounded-xl border border-emerald-100 px-3 py-2 flex items-center gap-2 text-xs"
                      >
                        <span className={`px-2 py-0.5 rounded-md font-black border text-[11px] ${lvl.badgeClass}`}>
                          {lvl.code}
                        </span>
                        <div className="min-w-0">
                          <span className="font-bold text-slate-800">{lvl.label}:</span>{' '}
                          <span className="text-slate-600">{lvl.description}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Thanh chọn phiên bản cũ ở chế độ Xem mẫu */}
              {mode === 'view' && (
                <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <History className="w-4 h-4 text-slate-500" />
                    <span className="font-bold text-slate-700">Phiên bản đang xem:</span>
                    <select
                      value={selectedVersionKey}
                      onChange={(e) => setSelectedVersionKey(e.target.value)}
                      disabled={isLoadingVersions}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold"
                    >
                      {currentSavedTemplate && (
                        <option value="current">
                          Phiên bản hiện hành (v{currentSavedTemplate.version} — {currentSavedTemplate.items.length} hạng mục)
                        </option>
                      )}
                      {versions.map((v) => (
                        <option key={v.versionId} value={v.versionId}>
                          Bản lưu cũ v{v.version} — {formatDateTime(v.updatedAt)} ({v.items?.length || 0} hạng mục)
                        </option>
                      ))}
                    </select>
                  </div>

                  {isAdmin && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMode('upload')}
                        className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Tải file mẫu mới</span>
                      </button>
                      {currentSavedTemplate && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedVersionKey('current');
                            setFileName(currentSavedTemplate.fileName);
                            setItems(currentSavedTemplate.items.map((i) => ({ ...i })));
                            setTableFound(true);
                            setMode('preview');
                          }}
                          className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <Edit className="w-3.5 h-3.5" />
                          <span>Sửa trực tiếp</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Cảnh báo ở màn hình xem trước trước khi lưu */}
              {mode === 'preview' && (
                <div className="space-y-2.5">
                  {!tableFound && (
                    <div className="p-4 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 space-y-1.5">
                      <div className="text-sm font-black flex items-center gap-2">
                        <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0" />
                        <span>Không tìm thấy bảng hạng mục</span>
                      </div>
                      <p className="text-xs text-rose-800">
                        File vừa chọn không có bảng chứa cột <strong>HẠNG MỤC KIỂM TRA</strong> (kèm cột <strong>STT</strong> hoặc <strong>TIÊU CHÍ ĐẠT</strong>).
                        Vui lòng kiểm tra lại dòng tiêu đề bảng trong file .docx/.xlsx hoặc chọn file khác, hoặc thêm hạng mục thủ công bên dưới.
                      </p>
                    </div>
                  )}

                  <div className="bg-white p-3.5 rounded-2xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-800 font-bold border border-blue-100">
                        <CheckCircle2 className="w-3.5 h-3.5 text-blue-600" />
                        <span>Tổng số hạng mục đọc được: {validation.totalItems}</span>
                      </span>

                      {validation.missingCriteriaIndices.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 text-amber-800 font-bold border border-amber-200">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                          <span>{validation.missingCriteriaIndices.length} hạng mục thiếu tiêu chí đạt</span>
                        </span>
                      )}

                      {validation.duplicateCount > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-orange-50 text-orange-800 font-bold border border-orange-200">
                          <AlertTriangle className="w-3.5 h-3.5 text-orange-600" />
                          <span>{validation.duplicateCount} hạng mục trùng tên</span>
                        </span>
                      )}

                      {validation.emptyNameIndices.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-800 font-bold border border-rose-200">
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                          <span>{validation.emptyNameIndices.length} hạng mục chưa có tên</span>
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMode('upload')}
                        className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Chọn file khác</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleAddNewGroup}
                        className="px-3 py-1.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs inline-flex items-center gap-1.5"
                      >
                        <FolderPlus className="w-3.5 h-3.5" />
                        <span>+ Thêm nhóm mới</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddItemToGroup(sectionGroups[sectionGroups.length - 1])}
                        className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>+ Thêm hạng mục</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Bảng hạng mục theo nhóm */}
              {displayedItems.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3">
                  <Eye className="w-8 h-8 text-slate-300 mx-auto" />
                  <p className="text-xs text-slate-500">
                    Chưa có hạng mục nào trong bảng.
                  </p>
                  {mode === 'preview' && (
                    <button
                      type="button"
                      onClick={() => handleAddItemToGroup()}
                      className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Thêm hạng mục đầu tiên</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {sectionGroups.map((group) => (
                    <div
                      key={`${group.groupIndex}-${group.sectionTitle}`}
                      className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-2xs"
                    >
                      {/* Tiêu đề nhóm */}
                      <div className="px-4 py-2.5 bg-slate-100/80 border-b border-slate-200 flex items-center justify-between gap-2">
                        {mode === 'preview' ? (
                          <input
                            type="text"
                            value={group.sectionTitle}
                            onChange={(e) => handleRenameGroup(group, e.target.value)}
                            placeholder="VD: I. HỆ THỐNG ĐIỆN"
                            className="flex-1 bg-white px-3 py-1.5 rounded-xl border border-slate-200 text-xs font-black text-slate-800 focus:ring-2 focus:ring-blue-500"
                          />
                        ) : (
                          <div className="text-xs sm:text-sm font-black text-slate-800">
                            {group.sectionTitle}
                          </div>
                        )}

                        <div className="flex items-center gap-2 shrink-0">
                          <span className="text-[11px] font-bold text-slate-500">
                            {group.itemIndices.length} hạng mục
                          </span>
                          {mode === 'preview' && (
                            <button
                              type="button"
                              onClick={() => handleAddItemToGroup(group)}
                              className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-50 text-blue-700 border border-slate-200 text-[11px] font-bold inline-flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Thêm vào nhóm</span>
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Bảng hạng mục của nhóm */}
                      <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                              <th className="py-2 px-2.5 w-14">STT</th>
                              <th className="py-2 px-2.5 w-12 text-center" title="Hạng mục trọng yếu (★)">
                                ★
                              </th>
                              <th className="py-2 px-2.5 min-w-[200px]">Hạng mục kiểm tra</th>
                              <th className="py-2 px-2.5 min-w-[200px]">Tiêu chí đạt</th>
                              <th className="py-2 px-2.5 min-w-[140px]">Ghi chú mẫu</th>
                              {mode === 'preview' && (
                                <th className="py-2 px-2.5 w-24 text-right">Thao tác</th>
                              )}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {group.itemIndices.map((idx, posInGroup) => {
                              const item = displayedItems[idx];
                              const isEmptyName = mode === 'preview' && !item.name.trim();
                              const isMissingCriteria = mode === 'preview' && !item.criteria.trim();
                              const isDuplicate =
                                mode === 'preview' &&
                                Boolean(item.name.trim()) &&
                                validation.duplicateNameMap.has(normalizeText(item.name));

                              return (
                                <tr
                                  key={idx}
                                  className={
                                    isEmptyName
                                      ? 'bg-rose-50/70'
                                      : isDuplicate
                                      ? 'bg-orange-50/60'
                                      : isMissingCriteria
                                      ? 'bg-amber-50/50'
                                      : 'hover:bg-slate-50/60'
                                  }
                                >
                                  <td className="py-2 px-2.5 align-top">
                                    {mode === 'preview' ? (
                                      <input
                                        type="text"
                                        value={item.no}
                                        onChange={(e) => handleUpdateItem(idx, { no: e.target.value })}
                                        className="w-12 px-1.5 py-1 rounded-lg border border-slate-200 text-xs font-mono text-center bg-white"
                                      />
                                    ) : (
                                      <span className="font-mono font-bold text-slate-600">{item.no}</span>
                                    )}
                                  </td>

                                  <td className="py-2 px-2.5 align-top text-center">
                                    {mode === 'preview' ? (
                                      <button
                                        type="button"
                                        onClick={() => handleUpdateItem(idx, { isKey: !item.isKey })}
                                        title={item.isKey ? 'Bỏ đánh dấu trọng yếu ★' : 'Đánh dấu hạng mục trọng yếu ★'}
                                        className={`p-1 rounded-lg transition-colors ${
                                          item.isKey
                                            ? 'text-amber-500 bg-amber-50 border border-amber-200'
                                            : 'text-slate-300 hover:text-amber-400'
                                        }`}
                                      >
                                        <Star className={`w-4 h-4 ${item.isKey ? 'fill-amber-400' : ''}`} />
                                      </button>
                                    ) : item.isKey ? (
                                      <span
                                        title="Hạng mục trọng yếu"
                                        className="inline-flex items-center justify-center text-amber-500"
                                      >
                                        <Star className="w-4 h-4 fill-amber-400" />
                                      </span>
                                    ) : (
                                      <span className="text-slate-300">—</span>
                                    )}
                                  </td>

                                  <td className="py-2 px-2.5 align-top">
                                    {mode === 'preview' ? (
                                      <div className="space-y-1">
                                        <textarea
                                          rows={2}
                                          value={item.name}
                                          onChange={(e) => handleUpdateItem(idx, { name: e.target.value })}
                                          placeholder="Nhập tên hạng mục kiểm tra *"
                                          className={`w-full px-2 py-1.5 rounded-lg border text-xs bg-white font-semibold ${
                                            isEmptyName
                                              ? 'border-rose-400 focus:ring-rose-500'
                                              : isDuplicate
                                              ? 'border-orange-300'
                                              : 'border-slate-200'
                                          }`}
                                        />
                                        {isDuplicate && (
                                          <span className="text-[10px] font-bold text-orange-700">
                                            Cảnh báo: Trùng tên hạng mục
                                          </span>
                                        )}
                                      </div>
                                    ) : (
                                      <div className="font-semibold text-slate-900 whitespace-pre-line">
                                        {item.name}
                                      </div>
                                    )}
                                  </td>

                                  <td className="py-2 px-2.5 align-top">
                                    {mode === 'preview' ? (
                                      <textarea
                                        rows={2}
                                        value={item.criteria}
                                        onChange={(e) => handleUpdateItem(idx, { criteria: e.target.value })}
                                        placeholder="Tiêu chí đạt..."
                                        className={`w-full px-2 py-1.5 rounded-lg border text-xs bg-white ${
                                          isMissingCriteria ? 'border-amber-300' : 'border-slate-200'
                                        }`}
                                      />
                                    ) : (
                                      <div className="text-slate-700 whitespace-pre-line">
                                        {item.criteria || <span className="text-slate-400 italic">—</span>}
                                      </div>
                                    )}
                                  </td>

                                  <td className="py-2 px-2.5 align-top">
                                    {mode === 'preview' ? (
                                      <textarea
                                        rows={2}
                                        value={item.templateNote}
                                        onChange={(e) => handleUpdateItem(idx, { templateNote: e.target.value })}
                                        placeholder="Ghi chú mẫu..."
                                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 text-xs bg-white"
                                      />
                                    ) : (
                                      <div className="text-slate-500 whitespace-pre-line">
                                        {item.templateNote || <span className="text-slate-300">—</span>}
                                      </div>
                                    )}
                                  </td>

                                  {mode === 'preview' && (
                                    <td className="py-2 px-2.5 align-top text-right">
                                      <div className="inline-flex items-center gap-0.5">
                                        <button
                                          type="button"
                                          disabled={posInGroup === 0}
                                          onClick={() => handleMoveItemWithinGroup(group, posInGroup, -1)}
                                          title="Di chuyển lên"
                                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                        >
                                          <ArrowUp className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={posInGroup === group.itemIndices.length - 1}
                                          onClick={() => handleMoveItemWithinGroup(group, posInGroup, 1)}
                                          title="Di chuyển xuống"
                                          className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"
                                        >
                                          <ArrowDown className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteItem(idx)}
                                          title="Xóa hạng mục"
                                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </td>
                                  )}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 sm:px-6 py-3.5 border-t border-slate-100 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-500">
            {mode === 'preview' && (
              <span>
                {items.length === 0
                  ? 'Cần ít nhất 1 hạng mục để lưu mẫu.'
                  : validation.emptyNameIndices.length > 0
                  ? 'Vui lòng nhập đầy đủ tên cho mọi hạng mục.'
                  : `Sẵn sàng lưu ${items.length} hạng mục (${items.filter((i) => i.isKey).length} mục ★ trọng yếu).`}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold"
            >
              {mode === 'view' ? 'Đóng' : 'Hủy'}
            </button>

            {mode === 'preview' && isAdmin && (
              <button
                type="button"
                disabled={!canSave}
                onClick={handleSave}
                className="px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold shadow-md shadow-blue-500/20 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{isSaving ? 'Đang lưu mẫu...' : 'Lưu mẫu'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
