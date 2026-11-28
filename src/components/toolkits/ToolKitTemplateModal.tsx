import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  X,
  Upload,
  Plus,
  Trash2,
  FileSpreadsheet,
  Save,
  AlertCircle,
  Loader2,
  Info,
} from 'lucide-react';
import { ToolKitTemplate, ToolKitTemplateItem } from '../../types';
import { parseToolKitTemplateExcel } from '../../utils/toolKitExcelParser';
import { saveStandardToolKitTemplate } from '../../services/toolKitService';
import { formatVND, getFriendlyErrorMessage } from '../../utils/formatters';

interface EditableRow {
  rowKey: string;
  name: string;
  qtyText: string;
  unitPriceText: string;
}

interface ToolKitTemplateModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingTemplate: ToolKitTemplate | null;
  currentUserUid: string;
  onSaved: (saved: ToolKitTemplate) => void;
  onError: (msg: string) => void;
}

let rowKeyCounter = 1;
function nextRowKey(): string {
  rowKeyCounter += 1;
  return `tk_row_${Date.now()}_${rowKeyCounter}`;
}

export const ToolKitTemplateModal: React.FC<ToolKitTemplateModalProps> = ({
  isOpen,
  onClose,
  existingTemplate,
  currentUserUid,
  onSaved,
  onError,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [importMeta, setImportMeta] = useState<{
    fileName: string;
    sheetName: string;
    hasPriceColumn: boolean;
  } | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setParseError(null);
    setImportMeta(null);
    if (existingTemplate?.items && existingTemplate.items.length > 0) {
      setRows(
        existingTemplate.items.map((item) => ({
          rowKey: nextRowKey(),
          name: item.name || '',
          qtyText: String(item.qty ?? 1),
          unitPriceText:
            typeof item.unitPrice === 'number' && item.unitPrice > 0
              ? String(Math.round(item.unitPrice))
              : item.unitPrice === 0
              ? '0'
              : '',
        }))
      );
    } else {
      setRows([]);
    }
  }, [isOpen, existingTemplate]);

  const parsedSummary = useMemo(() => {
    let validCount = 0;
    let totalQty = 0;
    let totalValue = 0;
    let missingPriceCount = 0;

    for (const r of rows) {
      const name = r.name.trim();
      if (!name) continue;
      validCount += 1;
      const qty = Math.max(1, Math.round(Number(r.qtyText) || 1));
      const trimmedPrice = r.unitPriceText.trim();
      const price = trimmedPrice === '' ? 0 : Math.max(0, Math.round(Number(trimmedPrice) || 0));
      if (trimmedPrice === '') missingPriceCount += 1;
      totalQty += qty;
      totalValue += qty * price;
    }

    return { validCount, totalQty, totalValue, missingPriceCount };
  }, [rows]);

  if (!isOpen) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setParseError(null);
    setIsParsing(true);
    try {
      const parsed = await parseToolKitTemplateExcel(file);
      setRows(
        parsed.items.map((item) => ({
          rowKey: nextRowKey(),
          name: item.name,
          qtyText: String(item.qty),
          unitPriceText: item.unitPriceText,
        }))
      );
      setImportMeta({
        fileName: file.name,
        sheetName: parsed.sheetName,
        hasPriceColumn: parsed.hasPriceColumn,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không đọc được file Excel.';
      setParseError(msg);
    } finally {
      setIsParsing(false);
    }
  };

  const handleUpdateRow = (
    rowKey: string,
    field: 'name' | 'qtyText' | 'unitPriceText',
    value: string
  ) => {
    setRows((prev) =>
      prev.map((r) => (r.rowKey === rowKey ? { ...r, [field]: value } : r))
    );
  };

  const handleAddRow = () => {
    setRows((prev) => [
      ...prev,
      {
        rowKey: nextRowKey(),
        name: '',
        qtyText: '1',
        unitPriceText: '',
      },
    ]);
  };

  const handleRemoveRow = (rowKey: string) => {
    setRows((prev) => prev.filter((r) => r.rowKey !== rowKey));
  };

  const handleSave = async () => {
    setParseError(null);

    const prepared: ToolKitTemplateItem[] = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const name = row.name.replace(/\s+/g, ' ').trim();
      if (!name) continue;
      const qtyNum = Number(row.qtyText);
      if (!Number.isFinite(qtyNum) || qtyNum < 1) {
        setParseError(`Dòng ${i + 1} ("${name}"): Số lượng phải lớn hơn hoặc bằng 1.`);
        return;
      }
      const priceTrim = row.unitPriceText.trim();
      const priceNum = priceTrim === '' ? 0 : Number(priceTrim);
      if (!Number.isFinite(priceNum) || priceNum < 0) {
        setParseError(`Dòng ${i + 1} ("${name}"): Đơn giá không hợp lệ.`);
        return;
      }
      prepared.push({
        no: prepared.length + 1,
        name,
        qty: Math.round(qtyNum),
        unitPrice: Math.round(priceNum),
      });
    }

    if (prepared.length === 0) {
      setParseError('Vui lòng tải file Excel hoặc thêm ít nhất 1 món đồ nghề trước khi lưu.');
      return;
    }

    setIsSaving(true);
    try {
      const saved = await saveStandardToolKitTemplate({
        items: prepared,
        updatedByUid: currentUserUid,
      });
      onSaved(saved);
      onClose();
    } catch (err) {
      const msg = getFriendlyErrorMessage(err, 'Lưu mẫu bộ đồ nghề thất bại.');
      setParseError(msg);
      onError(msg);
    } finally {
      setIsSaving(false);
    }
  };

  const nextVersion = existingTemplate?.version ? existingTemplate.version + 1 : 1;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-4xl max-h-[92vh] sm:rounded-2xl rounded-t-3xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 truncate">
              Mẫu bộ đồ nghề cá nhân chuẩn
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {existingTemplate
                ? `Phiên bản hiện tại: v${existingTemplate.version} • Lưu lần này sẽ thành v${nextVersion}`
                : 'Chưa có mẫu chuẩn • Tải file Excel (.xlsx) hoặc nhập trực tiếp'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSaving}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors shrink-0"
            aria-label="Đóng"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Upload Bar */}
        <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isParsing || isSaving}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors disabled:opacity-60"
            >
              {isParsing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Upload className="w-4 h-4" />
              )}
              <span>{isParsing ? 'Đang đọc file...' : 'Tải file Excel (.xlsx)'}</span>
            </button>
            <button
              type="button"
              onClick={handleAddRow}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 text-xs sm:text-sm font-semibold transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Thêm dòng</span>
            </button>
          </div>

          <div className="text-xs text-slate-600 flex flex-wrap items-center gap-3">
            <span>
              Số món: <strong className="text-slate-900">{parsedSummary.validCount}</strong>
            </span>
            <span>
              Tổng SL: <strong className="text-slate-900">{parsedSummary.totalQty}</strong>
            </span>
            <span>
              Tổng giá trị:{' '}
              <strong className="text-blue-700">{formatVND(parsedSummary.totalValue)}</strong>
            </span>
          </div>
        </div>

        {/* Alerts */}
        {(parseError || importMeta) && (
          <div className="px-5 pt-3 space-y-2 shrink-0">
            {parseError && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span>{parseError}</span>
              </div>
            )}
            {importMeta && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-900 text-xs flex items-start gap-2">
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-600" />
                <div>
                  Đã đọc <strong>{rows.length}</strong> món từ file{' '}
                  <strong>{importMeta.fileName}</strong> (sheet "{importMeta.sheetName}").
                  {!importMeta.hasPriceColumn && (
                    <span className="block mt-0.5 text-amber-800 font-medium">
                      File Excel chưa có cột Đơn giá — bạn có thể điền đơn giá trực tiếp vào bảng bên dưới trước khi lưu (ô để trống sẽ lưu là 0 ₫).
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Table Body */}
        <div className="flex-1 overflow-y-auto px-5 py-3">
          {rows.length === 0 ? (
            <div className="py-12 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
              <FileSpreadsheet className="w-10 h-10 text-slate-400 mx-auto mb-2.5" />
              <p className="text-sm font-semibold text-slate-700">
                Chưa có danh sách đồ nghề
              </p>
              <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                Bấm "Tải file Excel (.xlsx)" có các cột STT, Tên thiết bị, Số lượng (và Đơn giá nếu có) hoặc bấm "Thêm dòng" để nhập thủ công.
              </p>
            </div>
          ) : (
            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[640px]">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-200 text-[11px] font-bold uppercase text-slate-600">
                    <th className="py-2.5 px-2.5 w-12 text-center">STT</th>
                    <th className="py-2.5 px-2.5">Tên thiết bị / đồ nghề</th>
                    <th className="py-2.5 px-2.5 w-24 text-center">Số lượng</th>
                    <th className="py-2.5 px-2.5 w-36 text-right">Đơn giá (VNĐ)</th>
                    <th className="py-2.5 px-2.5 w-32 text-right">Thành tiền</th>
                    <th className="py-2.5 px-2 w-10 text-center"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {rows.map((row, idx) => {
                    const qtyVal = Math.max(0, Math.round(Number(row.qtyText) || 0));
                    const priceVal =
                      row.unitPriceText.trim() === ''
                        ? 0
                        : Math.max(0, Math.round(Number(row.unitPriceText) || 0));
                    const lineTotal = qtyVal * priceVal;

                    return (
                      <tr key={row.rowKey} className="hover:bg-slate-50/70">
                        <td className="py-2 px-2.5 text-center text-xs font-semibold text-slate-500">
                          {idx + 1}
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.name}
                            onChange={(e) =>
                              handleUpdateRow(row.rowKey, 'name', e.target.value)
                            }
                            placeholder="Nhập tên đồ nghề..."
                            className="w-full px-2.5 py-1.5 text-xs sm:text-sm rounded-lg border border-slate-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none bg-white"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min={1}
                            step={1}
                            value={row.qtyText}
                            onChange={(e) =>
                              handleUpdateRow(row.rowKey, 'qtyText', e.target.value)
                            }
                            className="w-full px-2 py-1.5 text-xs sm:text-sm text-center rounded-lg border border-slate-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none bg-white"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            value={row.unitPriceText}
                            onChange={(e) =>
                              handleUpdateRow(row.rowKey, 'unitPriceText', e.target.value)
                            }
                            placeholder="Nhập đơn giá..."
                            className="w-full px-2.5 py-1.5 text-xs sm:text-sm text-right rounded-lg border border-slate-200 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none bg-white"
                          />
                        </td>
                        <td className="py-2 px-2.5 text-right text-xs font-semibold text-slate-700 whitespace-nowrap">
                          {formatVND(lineTotal)}
                        </td>
                        <td className="py-1.5 px-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveRow(row.rowKey)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title="Xóa dòng"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 shrink-0">
          <div className="text-xs text-slate-500">
            {parsedSummary.missingPriceCount > 0 && rows.length > 0
              ? `Có ${parsedSummary.missingPriceCount} món đang để trống đơn giá (sẽ lưu là 0 ₫ nếu không nhập).`
              : 'Đơn giá chỉ hiển thị với quản trị viên, không hiển thị cho kỹ thuật viên và không in ra biên bản PDF.'}
          </div>
          <div className="flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isSaving}
              className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs sm:text-sm font-semibold transition-colors"
            >
              Hủy
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving || parsedSummary.validCount === 0}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-semibold shadow-xs transition-colors disabled:opacity-50"
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>{isSaving ? 'Đang lưu...' : `Lưu mẫu (v${nextVersion})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
