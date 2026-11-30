import ExcelJS from 'exceljs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CompanySettings,
  WorkOrder,
  WorkOrderMaterial,
  WorkOrderVideo,
  ChecklistResultItem,
  CostEntry,
  InventoryItem,
  InventoryTransaction,
  MaintenancePlan,
  MaintenanceLog,
  EquipmentItem,
  ElectricalAsset,
  MeterReading,
  ElectricalCheck,
  LocationItem,
  UserProfile,
  WorkOrderHistory,
  SAFETY_SEVERITY_LEVELS,
  getWorkOrderOrigin,
  getWorkOrderAssigneeDisplay,
  getDisplayStatus,
  getWorkOrderStatusLabel,
  isWorkOrderCompleted,
} from '../types';
import { loadAndRegisterVietnameseFonts } from './vietnameseFonts';
import { formatVND, formatDate, formatDateTime } from './formatters';
import {
  computeTemplateChecklistStats,
  getChecklistItemKeys,
  getTemplateChecklistMap,
} from './checklistUtils';

export interface ColumnDefinition {
  header: string;
  key: string;
  type?: 'text' | 'number' | 'currency' | 'date';
  width?: number;
}

export interface ExportReportSummaryCard {
  label: string;
  value: number | string;
  scope?: string;
}

export interface ExportReportSection {
  title: string;
  sheetName: string;
  subtitle?: string;
  headers: string[];
  rows: (string | number | Date | null | undefined)[][];
  summaryRow?: (string | number | null | undefined)[];
  currencyColIndices?: number[];
  dateColIndices?: number[];
}

export interface ExportReportOptions {
  fileName: string;
  reportTitle: string;
  startDate?: string;
  endDate?: string;
  companyProfile?: CompanySettings;
  headers: string[];
  rows: (string | number | Date | null | undefined)[][];
  summaryRow?: (string | number | null | undefined)[];
  currencyColIndices?: number[];
  dateColIndices?: number[];
  sections?: ExportReportSection[];
  summaryCards?: ExportReportSummaryCard[];
}

export interface WorkOrderSlipOptions {
  workOrder: WorkOrder;
  companyProfile?: CompanySettings;
  locationName?: string;
  equipmentName?: string;
  materials?: WorkOrderMaterial[];
  videos?: WorkOrderVideo[];
  checklist?: ChecklistResultItem[];
  technicianName?: string;
  planFrequencyLabel?: string;
  history?: WorkOrderHistory[];
}

export interface FullBackupOptions {
  companyProfile?: CompanySettings;
  workOrders: WorkOrder[];
  costEntries: CostEntry[];
  inventoryItems: InventoryItem[];
  inventoryTransactions: InventoryTransaction[];
  maintenancePlans: MaintenancePlan[];
  maintenanceLogs: MaintenanceLog[];
  equipmentList: EquipmentItem[];
  electricalAssets: ElectricalAsset[];
  meterReadings: MeterReading[];
  electricalChecks: ElectricalCheck[];
  locations: LocationItem[];
  technicians: UserProfile[];
  workOrderMaterials?: WorkOrderMaterial[];
}

/**
 * Determine column letter for Excel formulas (1 -> A, 2 -> B, ..., 27 -> AA)
 */
function getColumnLetter(colIndex: number): string {
  let temp: number;
  let letter = '';
  while (colIndex > 0) {
    temp = (colIndex - 1) % 26;
    letter = String.fromCharCode(temp + 65) + letter;
    colIndex = Math.floor((colIndex - temp - 1) / 26);
  }
  return letter;
}

/**
 * Nhận biết điện thoại / máy tính bảng:
 * Android, iPhone, iPad, iPod, hoặc Mac/iPadOS có maxTouchPoints > 1.
 */
export function isMobileOrTabletDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = (navigator.userAgent || '').toLowerCase();
  if (/android|iphone|ipad|ipod/.test(ua)) {
    return true;
  }
  const isMacLike = /macintosh|mac os x/.test(ua) || (navigator.platform || '') === 'MacIntel';
  if (isMacLike && (navigator.maxTouchPoints || 0) > 1) {
    return true;
  }
  return false;
}

/**
 * Vẽ ngôi sao 5 cánh vector sắc nét (thay cho glyph ★ vốn không có trong BeVietnamPro.ttf)
 */
function drawVectorStar(doc: jsPDF, cx: number, cy: number, outerR = 1.5): void {
  const innerR = outerR * 0.42;
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + r * Math.cos(angle), cy + r * Math.sin(angle)]);
  }
  const relLines: Array<[number, number]> = [];
  for (let i = 1; i < pts.length; i++) {
    relLines.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
  }
  doc.saveGraphicsState();
  doc.setFillColor(217, 119, 6);
  doc.lines(relLines, pts[0][0], pts[0][1], [1, 1], 'F', true);
  doc.restoreGraphicsState();
}

/**
 * iOS & Mobile compatible file download / share helper:
 * - Uses navigator.share({ files: [file] }) on iOS or supported devices to trigger native Action Sheet
 * - Fallback for iOS: opens Blob URL in new window/tab for native preview and save
 * - Fallback for Desktop/Android: standard anchor download
 */
export async function downloadOrShareFile(
  blob: Blob,
  fileName: string,
  mimeType: string,
  title?: string
): Promise<void> {
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '').toLowerCase() : '';
  const isIOS = /iphone|ipad|ipod/.test(ua) && !(window as any).MSStream;

  if (typeof navigator !== 'undefined' && 'canShare' in navigator && typeof (navigator as any).share === 'function') {
    try {
      const file = new File([blob], fileName, { type: mimeType });
      if ((navigator as any).canShare({ files: [file] })) {
        await (navigator as any).share({
          files: [file],
          title: title || fileName,
        });
        return;
      }
    } catch (shareErr: any) {
      if (shareErr.name === 'AbortError') {
        return;
      }
      console.warn('Web Share failed, using download fallback:', shareErr);
    }
  }

  const url = URL.createObjectURL(blob);

  if (isIOS) {
    const newWindow = window.open(url, '_blank');
    if (!newWindow) {
      window.location.href = url;
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return;
  }

  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

/**
 * Cleanly exports tabular data to a PDF file with:
 * - Real TTF "Be Vietnam Pro" font for flawless Vietnamese diacritics
 * - Landscape A4, 15mm margins
 * - Repeating headers on every page, avoiding row page splits
 * - "Trang x / y" page numbering in footer
 * - Right-aligned currency columns
 */
export async function buildReportPdfDoc(options: ExportReportOptions): Promise<jsPDF> {
  const {
    reportTitle,
    startDate,
    endDate,
    companyProfile,
    headers,
    rows,
    summaryRow,
    currencyColIndices = [],
  } = options;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
  });

  // 1. Embed Vietnamese TTF Fonts
  await loadAndRegisterVietnameseFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let startY = 15;

  // 2. Company Branding Header
  const compName = companyProfile?.companyName || 'HỆ THỐNG QUẢN LÝ BẢO TRÌ & KỸ THUẬT TÒA NHÀ';
  const compAddress = companyProfile?.address || 'Tòa nhà Văn phòng & Khu phức hợp Dịch vụ';
  const compPhone = companyProfile?.phone ? `Hotline: ${companyProfile.phone}` : '';
  const compEmail = companyProfile?.email ? `Email: ${companyProfile.email}` : '';
  const contactLine = [compPhone, compEmail].filter(Boolean).join(' • ');

  // Render Logo if available
  if (companyProfile?.logoUrl) {
    try {
      doc.addImage(companyProfile.logoUrl, 'JPEG', 15, startY, 18, 18);
      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(30, 41, 59);
      doc.text(compName, 37, startY + 5);

      doc.setFont('BeVietnamPro', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      if (compAddress) doc.text(compAddress, 37, startY + 10);
      if (contactLine) doc.text(contactLine, 37, startY + 14);

      startY += 24;
    } catch {
      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(30, 41, 59);
      doc.text(compName, 15, startY + 4);

      doc.setFont('BeVietnamPro', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      if (compAddress) doc.text(compAddress, 15, startY + 9);
      startY += 18;
    }
  } else {
    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(30, 41, 59);
    doc.text(compName, 15, startY + 4);

    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    if (compAddress) doc.text(compAddress, 15, startY + 9);
    if (contactLine) doc.text(contactLine, 15, startY + 13);

    startY += 18;
  }

  // Divider Rule
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(15, startY, pageWidth - 15, startY);
  startY += 6;

  // 3. Report Title & Date Subtitles
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(reportTitle.toUpperCase(), 15, startY);
  startY += 5;

  const nowFormatted = formatDateTime(new Date());
  const periodText =
    startDate && endDate
      ? `Khoảng thời gian: ${formatDate(startDate)} đến ${formatDate(endDate)}`
      : 'Khoảng thời gian: Toàn bộ dữ liệu';
  const subText = `${periodText} • Xuất lúc ${nowFormatted}`;

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(subText, 15, startY);
  startY += 6;

  const renderPdfTableSection = (section: {
    headers: string[];
    rows: (string | number | Date | null | undefined)[][];
    summaryRow?: (string | number | Date | null | undefined)[];
    currencyColIndices?: number[];
    emptyMessage?: string;
  }) => {
    const detectedCurrencyCols = new Set<number>(section.currencyColIndices || []);
    section.headers.forEach((h, idx) => {
      const lower = h.toLowerCase();
      if (
        lower.includes('chi phí') ||
        lower.includes('tiền') ||
        lower.includes('đơn giá') ||
        lower.includes('giá trị') ||
        lower.includes('vnđ') ||
        lower.includes('vnd')
      ) {
        detectedCurrencyCols.add(idx);
      }
    });

    const formattedRows = section.rows.map((r) =>
      r.map((cell, cIdx) => {
        if (cell === null || cell === undefined || cell === '') return '-';
        if (typeof cell === 'number' && detectedCurrencyCols.has(cIdx)) {
          return formatVND(cell);
        }
        return String(cell);
      })
    );

    const hasSummary = Boolean(section.summaryRow && section.summaryRow.length > 0 && section.rows.length > 0);
    const bodyData: any[] =
      formattedRows.length > 0
        ? [...formattedRows]
        : section.emptyMessage
        ? [
            [
              {
                content: section.emptyMessage,
                colSpan: Math.max(1, section.headers.length),
                styles: {
                  halign: 'center',
                  fontStyle: 'italic',
                  textColor: [100, 116, 139],
                },
              },
            ],
          ]
        : [];

    if (hasSummary && section.summaryRow) {
      const formattedSummary = section.summaryRow.map((cell, cIdx) => {
        if (cell === null || cell === undefined || cell === '') return '';
        if (typeof cell === 'number' && detectedCurrencyCols.has(cIdx)) {
          return formatVND(cell);
        }
        return String(cell);
      });
      bodyData.push(formattedSummary);
    }

    const colStyles: Record<number, any> = {};
    section.headers.forEach((h, idx) => {
      const lower = h.toLowerCase();
      if (detectedCurrencyCols.has(idx)) {
        colStyles[idx] = { halign: 'right', minCellWidth: 28 };
      } else if (
        lower.includes('mã') ||
        lower.includes('ngày') ||
        lower.includes('hạn') ||
        lower.includes('ưu tiên') ||
        lower.includes('trạng thái') ||
        lower.includes('quá hạn')
      ) {
        colStyles[idx] = { halign: 'center' };
      }
    });

    autoTable(doc, {
      startY,
      head: [section.headers],
      body: bodyData,
      theme: 'grid',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      margin: { top: 15, left: 15, right: 15, bottom: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontStyle: 'normal',
        fontSize: 8,
        cellPadding: 2.2,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.1,
        overflow: 'linebreak',
      },
      headStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fillColor: [37, 99, 235],
        textColor: [255, 255, 255],
        halign: 'center',
        valign: 'middle',
      },
      bodyStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'normal',
        valign: 'middle',
      },
      footStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
      },
      columnStyles: colStyles,
      alternateRowStyles: {
        fillColor: [248, 250, 252],
      },
      didParseCell: (data) => {
        if (hasSummary && data.section === 'body' && data.row.index === bodyData.length - 1) {
          data.cell.styles.font = 'BeVietnamPro';
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [241, 245, 249];
          data.cell.styles.textColor = [15, 23, 42];
        }
      },
    });

    startY = ((doc as any).lastAutoTable?.finalY ?? startY) + 7;
  };

  // 4. Multi-section vs Single-table Rendering
  if (options.sections && options.sections.length > 0) {
    if (options.summaryCards && options.summaryCards.length > 0) {
      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text('1. TỔNG QUAN HIỆN TẠI (Không phụ thuộc bộ lọc thời gian)', 15, startY);
      startY += 4;

      renderPdfTableSection({
        headers: ['Chỉ tiêu', 'Số lượng', 'Phạm vi'],
        rows: options.summaryCards.map((c) => [c.label, c.value, c.scope || 'Hiện tại']),
      });
    }

    for (const sec of options.sections) {
      if (startY > pageHeight - 36) {
        doc.addPage();
        startY = 15;
      }

      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      doc.text(sec.title, 15, startY);
      startY += 4;

      if (sec.subtitle) {
        doc.setFont('BeVietnamPro', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text(sec.subtitle, 15, startY);
        startY += 4;
      }

      renderPdfTableSection({
        headers: sec.headers,
        rows: sec.rows,
        summaryRow: sec.summaryRow,
        currencyColIndices: sec.currencyColIndices,
        emptyMessage: 'Không có dữ liệu trong khoảng thời gian này',
      });
    }
  } else {
    renderPdfTableSection({
      headers,
      rows,
      summaryRow,
      currencyColIndices,
    });
  }

  // 7. Post-process Page Numbers "Trang x / y" across all pages
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);

    const pageStr = `Trang ${i} / ${totalPages}`;
    doc.text(pageStr, pageWidth - 15, pageHeight - 8, { align: 'right' });
    doc.text('Hệ thống Quản lý Kỹ thuật & Bảo trì Tòa nhà', 15, pageHeight - 8);
  }

  return doc;
}

export async function exportToPdf(options: ExportReportOptions): Promise<void> {
  const doc = await buildReportPdfDoc(options);
  const blob = doc.output('blob');
  await downloadOrShareFile(blob, `${options.fileName}.pdf`, 'application/pdf', options.reportTitle);
}

export async function generateReportPdfBlob(options: ExportReportOptions): Promise<Blob> {
  const doc = await buildReportPdfDoc(options);
  return doc.output('blob');
}

/**
 * Cleanly exports tabular data to an Excel (.xlsx) file using ExcelJS:
 * - Font Arial 11 for all cells
 * - Report Title bold size 14, date range and export timestamp
 * - Table header bold, white text on #2563EB background, frozen and autofiltered
 * - Real number formatting for currencies (#,##0 "₫")
 * - Real date formatting (dd/mm/yyyy)
 * - Real SUM formula for totals
 * - Landscape A4 print setup
 */
function sanitizeExcelSheetName(raw: string, usedNames: Set<string>): string {
  const cleaned = (raw || 'Sheet')
    .replace(/[\\/?*[\]:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  let base = cleaned.slice(0, 31) || 'Sheet';
  let candidate = base;
  let suffix = 2;
  while (usedNames.has(candidate)) {
    const tag = ` (${suffix})`;
    candidate = `${base.slice(0, 31 - tag.length)}${tag}`;
    suffix++;
  }
  usedNames.add(candidate);
  return candidate;
}

function appendReportWorksheet(
  workbook: ExcelJS.Workbook,
  worksheetName: string,
  params: {
    titleText: string;
    periodText: string;
    exportedAtText: string;
    headers: string[];
    rows: (string | number | Date | null | undefined)[][];
    summaryRow?: (string | number | null | undefined)[];
    currencyColIndices?: number[];
    dateColIndices?: number[];
    emptyMessage?: string;
  }
): void {
  const {
    titleText,
    periodText,
    exportedAtText,
    headers,
    rows,
    summaryRow,
    currencyColIndices = [],
    dateColIndices = [],
    emptyMessage,
  } = params;

  const worksheet = workbook.addWorksheet(worksheetName, {
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 },
    },
  });

  // 1. Report Title (Row 1)
  const titleRow = worksheet.addRow([titleText]);
  titleRow.font = { name: 'Arial', size: 14, bold: true, color: { argb: 'FF0F172A' } };
  titleRow.height = 24;

  // 2. Subtitle: Period (Row 2)
  const periodRow = worksheet.addRow([periodText]);
  periodRow.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF64748B' } };

  // 3. Subtitle: Export Time (Row 3)
  const timeRow = worksheet.addRow([exportedAtText]);
  timeRow.font = { name: 'Arial', size: 10, italic: true, color: { argb: 'FF64748B' } };

  // 4. Blank row (Row 4)
  worksheet.addRow([]);

  // 5. Column Headers (Row 5)
  const headerRow = worksheet.addRow(headers);
  const headerRowNumber = 5;
  headerRow.height = 28;
  headerRow.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF2563EB' },
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

  // Freeze Header Row & Autofilter
  worksheet.views = [{ state: 'frozen', ySplit: headerRowNumber }];
  if (rows.length > 0 && headers.length > 0) {
    worksheet.autoFilter = {
      from: { row: headerRowNumber, column: 1 },
      to: { row: headerRowNumber, column: headers.length },
    };
  }
  worksheet.pageSetup.printTitlesRow = `${headerRowNumber}:${headerRowNumber}`;

  // Detect currency and date columns
  const currencyCols = new Set<number>(currencyColIndices);
  const dateCols = new Set<number>(dateColIndices);
  headers.forEach((h, idx) => {
    const lower = h.toLowerCase();
    if (
      lower.includes('chi phí') ||
      lower.includes('tiền') ||
      lower.includes('đơn giá') ||
      lower.includes('giá trị') ||
      lower.includes('vnđ') ||
      lower.includes('vnd')
    ) {
      currencyCols.add(idx);
    }
    if (lower.includes('ngày') || lower.includes('hạn') || lower.includes('thời gian')) {
      dateCols.add(idx);
    }
  });

  const thinBorder: Partial<ExcelJS.Borders> = {
    top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
    right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
  };

  // 6. Data Rows or Empty Row
  const startDataRow = 6;
  if (rows.length === 0 && emptyMessage) {
    const emptyRow = worksheet.addRow([emptyMessage]);
    emptyRow.height = 24;
    if (headers.length > 1) {
      worksheet.mergeCells(startDataRow, 1, startDataRow, headers.length);
    }
    const cell = emptyRow.getCell(1);
    cell.font = { name: 'Arial', size: 11, italic: true, color: { argb: 'FF64748B' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.border = thinBorder;
  } else {
    rows.forEach((row) => {
      const dataRowValues = row.map((cell, cIdx) => {
        if (cell === null || cell === undefined || cell === '') return '-';

        // Parse numerical currency
        if (currencyCols.has(cIdx)) {
          if (typeof cell === 'number') return cell;
          if (typeof cell === 'string') {
            const num = parseFloat(cell.replace(/[^\d.-]/g, ''));
            return isNaN(num) ? cell : num;
          }
        }

        // Format date if needed
        if (dateCols.has(cIdx)) {
          if (cell instanceof Date) return cell;
          if (typeof cell === 'string' && /^\d{4}-\d{2}-\d{2}/.test(cell)) {
            return formatDate(cell);
          }
        }
        return cell;
      });

      const addedRow = worksheet.addRow(dataRowValues);
      addedRow.height = 22;

      addedRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const cIdx = colNumber - 1;
        cell.font = { name: 'Arial', size: 11, color: { argb: 'FF0F172A' } };
        cell.border = thinBorder;

        if (currencyCols.has(cIdx) && typeof cell.value === 'number') {
          cell.numFmt = '#,##0 "₫"';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (cell.value instanceof Date) {
          cell.numFmt = 'dd/mm/yyyy';
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else if (cell.value === '-') {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          const header = headers[cIdx]?.toLowerCase() || '';
          const isCentered =
            header.includes('mã') ||
            header.includes('ngày') ||
            header.includes('hạn') ||
            header.includes('ưu tiên') ||
            header.includes('trạng thái') ||
            header.includes('quá hạn');

          cell.alignment = {
            vertical: 'middle',
            horizontal: isCentered ? 'center' : 'left',
            wrapText: true,
          };
        }
      });
    });
  }

  const endDataRow = startDataRow + rows.length - 1;

  // 7. Summary Row with Real SUM Formulas
  if (summaryRow && summaryRow.length > 0 && rows.length > 0) {
    const summaryValues = summaryRow.map((cell, cIdx) => {
      if (currencyCols.has(cIdx)) {
        const colLetter = getColumnLetter(cIdx + 1);
        return { formula: `SUM(${colLetter}${startDataRow}:${colLetter}${endDataRow})` };
      }
      return cell;
    });

    const addedSummaryRow = worksheet.addRow(summaryValues);
    addedSummaryRow.height = 24;

    addedSummaryRow.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      const cIdx = colNumber - 1;
      cell.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FF0F172A' } };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: 'FFF1F5F9' },
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF94A3B8' } },
        bottom: { style: 'double', color: { argb: 'FF94A3B8' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };

      if (currencyCols.has(cIdx)) {
        cell.numFmt = '#,##0 "₫"';
        cell.alignment = { vertical: 'middle', horizontal: 'right' };
      } else {
        cell.alignment = { vertical: 'middle', horizontal: cIdx === 0 ? 'left' : 'center' };
      }
    });
  }

  // 8. Auto calculate column widths (capped at 50 chars)
  worksheet.columns.forEach((column, colIdx) => {
    let maxLength = (headers[colIdx] || '').length;
    column.eachCell?.({ includeEmpty: true }, (cell, rowNumber) => {
      if (rowNumber < headerRowNumber) return;
      if (rows.length === 0 && rowNumber === startDataRow) return;
      let cellLen = 0;
      if (cell.value) {
        if (typeof cell.value === 'object' && 'formula' in cell.value) {
          cellLen = 14;
        } else {
          cellLen = String(cell.value).length;
        }
      }
      maxLength = Math.max(maxLength, cellLen);
    });
    column.width = Math.min(Math.max(maxLength + 4, 14), 50);
  });
}

export async function exportToExcel(options: ExportReportOptions): Promise<void> {
  const {
    fileName,
    reportTitle,
    startDate,
    endDate,
    headers,
    rows,
    summaryRow,
    currencyColIndices = [],
    dateColIndices = [],
    sections,
    summaryCards,
  } = options;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Hệ thống Quản lý Kỹ thuật & Bảo trì';
  workbook.created = new Date();

  const periodText =
    startDate && endDate
      ? `Khoảng thời gian: ${formatDate(startDate)} đến ${formatDate(endDate)}`
      : 'Khoảng thời gian: Toàn bộ dữ liệu';
  const exportedAtText = `Xuất lúc: ${formatDateTime(new Date())}`;

  if (sections && sections.length > 0) {
    const usedSheetNames = new Set<string>();

    if (summaryCards && summaryCards.length > 0) {
      appendReportWorksheet(workbook, sanitizeExcelSheetName('Tổng quan', usedSheetNames), {
        titleText: `${reportTitle.toUpperCase()} — TỔNG QUAN HIỆN TẠI`,
        periodText: 'Phạm vi: Số liệu hiện tại (không phụ thuộc bộ lọc thời gian)',
        exportedAtText,
        headers: ['Chỉ tiêu', 'Số lượng', 'Phạm vi'],
        rows: summaryCards.map((c) => [c.label, c.value, c.scope || 'Hiện tại']),
      });
    }

    sections.forEach((sec) => {
      const sheetName = sanitizeExcelSheetName(sec.sheetName, usedSheetNames);
      appendReportWorksheet(workbook, sheetName, {
        titleText: sec.title.toUpperCase(),
        periodText: sec.subtitle || periodText,
        exportedAtText,
        headers: sec.headers,
        rows: sec.rows,
        summaryRow: sec.summaryRow,
        currencyColIndices: sec.currencyColIndices,
        dateColIndices: sec.dateColIndices,
        emptyMessage: 'Không có dữ liệu trong khoảng thời gian này',
      });
    });
  } else {
    appendReportWorksheet(workbook, 'Báo cáo', {
      titleText: reportTitle.toUpperCase(),
      periodText,
      exportedAtText,
      headers,
      rows,
      summaryRow,
      currencyColIndices,
      dateColIndices,
    });
  }

  // Write buffer and download / share file
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  await downloadOrShareFile(
    blob,
    `${fileName}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    reportTitle
  );
}

/**
 * Exports a detailed, beautifully styled Work Order Slip in PDF format:
 * - A4 Portrait with 15mm margins
 * - Be Vietnam Pro Vietnamese font
 * - Corporate header & logo
 * - Work order metadata, assigned technician, equipment, location
 * - Materials used table with prices
 * - Maintenance checklist results
 * - Total cost breakdown
 * - 4 Sign-off signature boxes
 */
export async function buildWorkOrderSlipPdfDoc(options: WorkOrderSlipOptions): Promise<jsPDF> {
  const {
    workOrder,
    companyProfile,
    locationName = 'Chưa xác định',
    equipmentName = 'Chung tòa nhà',
    materials = [],
    videos = [],
    checklist = [],
    technicianName = 'Chưa phân công',
    planFrequencyLabel,
    history = [],
  } = options;

  const isChecklistSlip = Boolean(
    Array.isArray(workOrder.checklistSnapshot) && workOrder.checklistSnapshot.length > 0
  );
  const isSafetySlip =
    isChecklistSlip &&
    (workOrder.planType === 'safety' ||
      (!workOrder.planType && (workOrder.code || '').toUpperCase().startsWith('AT-')));

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  await loadAndRegisterVietnameseFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  let startY = 15;

  // 1. Company Header
  const compName = companyProfile?.companyName || 'HỆ THỐNG QUẢN LÝ BẢO TRÌ & KỸ THUẬT';
  const compAddress = companyProfile?.address || 'Tòa nhà Văn phòng & Khu phức hợp Dịch vụ';
  const compPhone = companyProfile?.phone ? `Hotline: ${companyProfile.phone}` : '';

  if (companyProfile?.logoUrl) {
    try {
      doc.addImage(companyProfile.logoUrl, 'JPEG', 15, startY, 16, 16);
      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(30, 41, 59);
      doc.text(compName, 35, startY + 5);

      doc.setFont('BeVietnamPro', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      if (compAddress) doc.text(compAddress, 35, startY + 10);
      if (compPhone) doc.text(compPhone, 35, startY + 14);

      startY += 22;
    } catch {
      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(30, 41, 59);
      doc.text(compName, 15, startY + 5);
      startY += 16;
    }
  } else {
    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    doc.text(compName, 15, startY + 5);
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    if (compAddress) doc.text(compAddress, 15, startY + 10);
    startY += 16;
  }

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(15, startY, pageWidth - 15, startY);
  startY += 7;

  // 2. Slip Title
  const isMaintenance = workOrder.orderType === 'maintenance' || workOrder.planId;
  const slipTitle = isChecklistSlip
    ? isSafetySlip
      ? 'PHIẾU KIỂM TRA AN TOÀN ĐỊNH KỲ'
      : 'PHIẾU BẢO DƯỠNG & KIỂM TRA ĐỊNH KỲ'
    : isMaintenance
    ? 'PHIẾU BẢO DƯỠNG & KIỂM TRA ĐỊNH KỲ'
    : 'PHIẾU CÔNG VIỆC KỸ THUẬT & SỬA CHỮA';

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(slipTitle, pageWidth / 2, startY, { align: 'center' });
  startY += 5;

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(`Mã số phiếu: ${workOrder.code} • Xuất lúc: ${formatDateTime(new Date())}`, pageWidth / 2, startY, {
    align: 'center',
  });
  startY += 8;

  // 3. Information Grid Table
  const priorityText =
    workOrder.priority === 'khan_cap'
      ? 'Khẩn cấp'
      : workOrder.priority === 'cao'
      ? 'Cao'
      : workOrder.priority === 'trung_binh'
      ? 'Trung bình'
      : 'Thấp';

  if (isChecklistSlip) {
    const assigneeDisplay =
      technicianName && technicianName !== 'Chưa phân công'
        ? technicianName
        : getWorkOrderAssigneeDisplay(workOrder);

    const submitHistory = history.find(
      (h) =>
        (h.action || '').toLowerCase().includes('gửi') ||
        (h.action || '').toLowerCase().includes('chờ duyệt')
    );
    const approveHistory = history.find((h) =>
      (h.action || '').toLowerCase().includes('duyệt hoàn thành')
    );

    const summaryAny = workOrder.checklistSummary as
      | (NonNullable<WorkOrder['checklistSummary']> & { submittedByName?: string })
      | undefined;

    const performerName =
      (
        workOrder.submittedByName ||
        summaryAny?.submittedByName ||
        submitHistory?.actorName ||
        (assigneeDisplay !== 'Chưa phân công' ? assigneeDisplay : '') ||
        'Chưa xác định'
      ).trim();

    const submittedAtVal =
      workOrder.submittedAt ||
      workOrder.checklistSummary?.submittedAt ||
      submitHistory?.timestamp;
    const submittedAtText = submittedAtVal ? formatDateTime(submittedAtVal) : 'Chưa gửi nghiệm thu';

    const isApprovedOrder =
      isWorkOrderCompleted(workOrder) ||
      Boolean(workOrder.approvedAt || workOrder.approvedByName || approveHistory);
    const approvedAtVal =
      workOrder.approvedAt ||
      approveHistory?.timestamp ||
      (isWorkOrderCompleted(workOrder)
        ? workOrder.completedAt || workOrder.closedAt || workOrder.updatedAt
        : undefined);
    const approvedAtText = approvedAtVal ? formatDateTime(approvedAtVal) : 'Đã nghiệm thu';
    const approvedByText =
      workOrder.approvedByName || approveHistory?.actorName || 'Quản trị viên';

    const completedAtVal =
      workOrder.completedAt ||
      workOrder.approvedAt ||
      workOrder.closedAt ||
      approveHistory?.timestamp;
    const completedAtText = completedAtVal ? formatDateTime(completedAtVal) : 'Chưa hoàn tất';

    const checklistInfoRows: any[] = [
      [
        { content: 'Tiêu đề công việc:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.title, colSpan: 3 },
      ],
      [
        { content: 'Mã công việc:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.code },
        { content: 'Mức độ ưu tiên:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: priorityText },
      ],
      [
        { content: 'Trạng thái hiện tại:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: getWorkOrderStatusLabel(workOrder.status) },
        { content: 'Người thực hiện:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: performerName },
      ],
      [
        { content: 'Khu vực / Vị trí:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: locationName },
        { content: 'Thiết bị liên quan:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: equipmentName },
      ],
      [
        { content: 'KTV phụ trách:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: assigneeDisplay },
        { content: 'Hạn hoàn thành:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.dueDate ? formatDate(workOrder.dueDate) : 'Không giới hạn' },
      ],
      [
        { content: 'Ngày lập phiếu:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: formatDate(workOrder.createdAt) },
        { content: 'Ngày gửi nghiệm thu:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: submittedAtText },
      ],
    ];

    if (isApprovedOrder) {
      checklistInfoRows.push([
        { content: 'Ngày nghiệm thu:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: `${approvedAtText} (${approvedByText})` },
        { content: 'Ngày hoàn tất:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: completedAtText },
      ]);
    } else {
      checklistInfoRows.push([
        { content: 'Người yêu cầu:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.requesterName || 'Hệ thống' },
        { content: 'Ngày hoàn tất:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: completedAtText },
      ]);
    }

    autoTable(doc, {
      startY,
      body: checklistInfoRows,
      theme: 'grid',
      rowPageBreak: 'avoid',
      margin: { left: 15, right: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontStyle: 'normal',
        fontSize: 8.5,
        cellPadding: 2.2,
        lineColor: [203, 213, 225],
        lineWidth: 0.1,
        textColor: [30, 41, 59],
      },
      columnStyles: {
        0: { cellWidth: 34 },
        1: { cellWidth: 56 },
        2: { cellWidth: 34 },
        3: { cellWidth: 56 },
      },
    });
  } else {
    const infoRows = [
      [
        { content: 'Tiêu đề công việc:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.title, colSpan: 3 },
      ],
      ...(workOrder.orderType === 'planned_repair'
        ? [
            [
              { content: 'Phân loại công việc:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
              { content: 'Sửa chữa thường (Có kế hoạch)', colSpan: 3 },
            ],
          ]
        : []),
      [
        { content: 'Mã công việc:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.code },
        { content: 'Mức độ ưu tiên:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: priorityText },
      ],
      [
        { content: 'Trạng thái hiện tại:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: getWorkOrderStatusLabel(workOrder.status) },
        { content: 'KTV phụ trách:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: technicianName },
      ],
      [
        { content: 'Khu vực / Vị trí:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: locationName },
        { content: 'Thiết bị liên quan:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: equipmentName },
      ],
      [
        { content: 'Ngày lập phiếu:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: formatDate(workOrder.createdAt) },
        { content: 'Hạn hoàn thành:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.dueDate ? formatDate(workOrder.dueDate) : '-' },
      ],
      [
        { content: 'Người yêu cầu / Báo sự cố:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.requesterName || 'Nội bộ kỹ thuật' },
        { content: 'Ngày hoàn tất:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: workOrder.completedAt ? formatDate(workOrder.completedAt) : '-' },
      ],
    ];

    autoTable(doc, {
      startY,
      body: infoRows as any,
      theme: 'grid',
      margin: { left: 15, right: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontStyle: 'normal',
        fontSize: 8.5,
        cellPadding: 2.2,
        lineColor: [203, 213, 225],
        lineWidth: 0.1,
      },
    });
  }

  startY = (doc as any).lastAutoTable.finalY + 6;

  // 4. Description section
  let descriptionText = workOrder.description || '';
  if (isChecklistSlip) {
    descriptionText = descriptionText
      .replace(/\s*\.?\s*Chu kỳ:\s*[^.\n]*\.?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
    if (descriptionText && !/[.!?]$/.test(descriptionText)) {
      descriptionText += '.';
    }
    if (planFrequencyLabel) {
      descriptionText = descriptionText
        ? `${descriptionText} Tần suất: ${planFrequencyLabel}.`
        : `Tần suất: ${planFrequencyLabel}.`;
    }
  }

  if (descriptionText) {
    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text('Mô tả chi tiết & Yêu cầu kỹ thuật:', 15, startY);
    startY += 4;

    autoTable(doc, {
      startY,
      body: [[descriptionText]],
      theme: 'grid',
      rowPageBreak: 'avoid',
      margin: { left: 15, right: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontStyle: 'normal',
        fontSize: 8,
        cellPadding: 3,
        fillColor: [248, 250, 252],
        lineColor: [226, 232, 240],
        textColor: [30, 41, 59],
      },
    });

    startY = (doc as any).lastAutoTable.finalY + 6;
  }

  // 5. Checklist Table
  if (isChecklistSlip) {
    const snapshot = workOrder.checklistSnapshot || [];
    const itemKeys = getChecklistItemKeys(snapshot);
    const resultsMap = getTemplateChecklistMap(workOrder);
    const stats = computeTemplateChecklistStats(workOrder);

    if (startY > pageHeight - 40) {
      doc.addPage();
      startY = 20;
    }

    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text(
      isSafetySlip
        ? 'Nội dung kiểm tra an toàn định kỳ:'
        : 'Nội dung kiểm tra & Checklist bảo dưỡng:',
      15,
      startY
    );
    startY += 4;

    const bodyRows: any[] = [];
    const rowMeta: Record<
      number,
      { isGroupHeader: boolean; isKey: boolean; status: 'pass' | 'fail' | 'pending' }
    > = {};

    let currentGroupKey: string | null = null;
    snapshot.forEach((item, flatIdx) => {
      const secCode = (item.sectionCode || '').trim();
      const secTitle = (item.sectionTitle || '').trim();
      const groupKey = `${secCode}::${secTitle}`;

      if ((secCode || secTitle) && groupKey !== currentGroupKey) {
        currentGroupKey = groupKey;
        let groupHeading = secTitle || secCode;
        if (secCode && secTitle && !secTitle.toLowerCase().startsWith(secCode.toLowerCase())) {
          groupHeading = `${secCode}. ${secTitle}`;
        }
        rowMeta[bodyRows.length] = { isGroupHeader: true, isKey: false, status: 'pending' };
        bodyRows.push([
          {
            content: groupHeading,
            colSpan: 4,
            styles: {
              font: 'BeVietnamPro',
              fontStyle: 'bold',
              fillColor: [226, 232, 240],
              textColor: [15, 23, 42],
              halign: 'left',
              cellPadding: { top: 2.3, right: 2.5, bottom: 2.3, left: 2.5 },
            },
          },
        ]);
      }

      const key = itemKeys[flatIdx];
      const entry = resultsMap[key];
      const status: 'pass' | 'fail' | 'pending' =
        entry?.result === 'pass' ? 'pass' : entry?.result === 'fail' ? 'fail' : 'pending';
      const resultText =
        status === 'pass' ? 'ĐẠT' : status === 'fail' ? 'KHÔNG ĐẠT' : 'Chưa đánh giá';

      const noteParts: string[] = [];
      if (status === 'fail') {
        if (isSafetySlip && entry?.severity) {
          const sevDef = SAFETY_SEVERITY_LEVELS[entry.severity];
          noteParts.push(sevDef ? `${entry.severity} (${sevDef.label})` : entry.severity);
        }
        if (entry?.reason?.trim()) {
          noteParts.push(entry.reason.trim());
        }
      }
      if (entry?.note?.trim()) {
        noteParts.push(entry.note.trim());
      }
      if (entry?.value?.trim()) {
        noteParts.push(`Giá trị đo: ${entry.value.trim()}`);
      }

      rowMeta[bodyRows.length] = {
        isGroupHeader: false,
        isKey: Boolean(item.isKey),
        status,
      };
      bodyRows.push([
        String(flatIdx + 1),
        item.name || '-',
        resultText,
        noteParts.length > 0 ? noteParts.join(' • ') : '-',
      ]);
    });

    autoTable(doc, {
      startY,
      head: [['STT', 'Hạng mục', 'Kết quả', 'Ghi chú kỹ thuật']],
      body: bodyRows,
      theme: 'grid',
      showHead: 'everyPage',
      rowPageBreak: 'avoid',
      margin: { top: 15, left: 15, right: 15, bottom: 16 },
      styles: {
        font: 'BeVietnamPro',
        fontStyle: 'normal',
        fontSize: 8,
        cellPadding: { top: 2, right: 2, bottom: 2, left: 2 },
        textColor: [30, 41, 59],
        lineColor: [203, 213, 225],
        lineWidth: 0.15,
        overflow: 'linebreak',
        valign: 'middle',
      },
      headStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fontSize: 8,
        fillColor: isSafetySlip ? [5, 150, 105] : [37, 99, 235],
        textColor: [255, 255, 255],
        halign: 'center',
        valign: 'middle',
        overflow: 'visible',
        cellPadding: { top: 2.4, right: 1.5, bottom: 2.4, left: 1.5 },
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 12 },
        1: { halign: 'left', cellWidth: 92 },
        2: { halign: 'center', cellWidth: 26 },
        3: { halign: 'left', cellWidth: 50 },
      },
      didParseCell: (data) => {
        data.cell.styles.font = 'BeVietnamPro';
        if (data.section !== 'body') return;
        const meta = rowMeta[data.row.index];
        if (!meta || meta.isGroupHeader) return;

        if (data.column.index === 1 && meta.isKey) {
          data.cell.styles.cellPadding = { top: 2, right: 2, bottom: 2, left: 6.5 };
          data.cell.styles.fontStyle = 'bold';
        }
        if (data.column.index === 2) {
          if (meta.status === 'fail') {
            data.cell.styles.fontStyle = 'bold';
            data.cell.styles.textColor = [220, 38, 38];
            data.cell.styles.fillColor = [254, 242, 242];
          } else if (meta.status === 'pass') {
            data.cell.styles.fontStyle = 'bold';
            data.cell.styles.textColor = [5, 150, 105];
          } else {
            data.cell.styles.textColor = [100, 116, 139];
          }
        }
      },
      didDrawCell: (data) => {
        if (data.section === 'body' && data.column.index === 1) {
          const meta = rowMeta[data.row.index];
          if (meta && !meta.isGroupHeader && meta.isKey) {
            drawVectorStar(doc, data.cell.x + 3.4, data.cell.y + data.cell.height / 2, 1.45);
          }
        }
      },
    });

    startY = (doc as any).lastAutoTable.finalY + 3;

    // Dòng TỔNG KẾT ngay sau bảng checklist
    const hasKeyFail = snapshot.some(
      (item, idx) => Boolean(item.isKey) && resultsMap[itemKeys[idx]]?.result === 'fail'
    );
    const summaryText = isSafetySlip
      ? `TỔNG KẾT: Đạt ${stats.passCount}/${stats.total} • Không đạt ${stats.failCount} • Hạng mục KC: ${
          stats.hasKC ? 'có' : 'không'
        }`
      : `TỔNG KẾT: Đạt ${stats.passCount}/${stats.total} • Không đạt ${stats.failCount} • Hạng mục quan trọng không đạt: ${
          hasKeyFail ? 'có' : 'không'
        }`;

    const hasAlert = stats.failCount > 0 || (isSafetySlip ? stats.hasKC : hasKeyFail);
    autoTable(doc, {
      startY,
      body: [[summaryText]],
      theme: 'grid',
      rowPageBreak: 'avoid',
      margin: { left: 15, right: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fontSize: 8.5,
        cellPadding: 2.6,
        fillColor: hasAlert ? [254, 242, 242] : [236, 253, 245],
        textColor: hasAlert ? [185, 28, 28] : [4, 120, 87],
        lineColor: hasAlert ? [252, 165, 165] : [167, 243, 208],
        lineWidth: 0.2,
      },
    });

    startY = (doc as any).lastAutoTable.finalY + 6;
  } else if (checklist.length > 0) {
    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text('Nội dung kiểm tra & Checklist bảo dưỡng:', 15, startY);
    startY += 4;

    const checklistHeaders = ['STT', 'Hạng mục kiểm tra', 'Kết quả', 'Ghi chú kỹ thuật'];
    const checklistRows = checklist.map((item, idx) => [
      String(idx + 1),
      item.text,
      item.done ? 'ĐẠT' : 'CHƯA ĐẠT',
      item.note || '-',
    ]);

    autoTable(doc, {
      startY,
      head: [checklistHeaders],
      body: checklistRows,
      theme: 'grid',
      margin: { left: 15, right: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontSize: 8,
        cellPadding: 2,
        lineColor: [226, 232, 240],
      },
      headStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fillColor: [59, 130, 246],
        textColor: [255, 255, 255],
        halign: 'center',
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 12 },
        2: { halign: 'center', cellWidth: 25 },
      },
    });

    startY = (doc as any).lastAutoTable.finalY + 6;
  }

  // 6. Materials Used Table
  let totalMaterialCost = 0;
  if (materials.length > 0) {
    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text('Vật tư, linh kiện xuất kho sử dụng:', 15, startY);
    startY += 4;

    const matHeaders = ['STT', 'Mã/Tên vật tư', 'ĐVT', 'Số lượng', 'Đơn giá', 'Thành tiền'];
    const matRows = materials.map((m, idx) => {
      const lineCost = m.qty * m.unitCost;
      totalMaterialCost += lineCost;
      return [
        String(idx + 1),
        m.itemName || m.itemId,
        m.unit || 'Cái',
        String(m.qty),
        formatVND(m.unitCost),
        formatVND(lineCost),
      ];
    });

    matRows.push([
      'TỔNG',
      '',
      '',
      '',
      'TỔNG VẬT TƯ:',
      formatVND(totalMaterialCost),
    ]);

    autoTable(doc, {
      startY,
      head: [matHeaders],
      body: matRows,
      theme: 'grid',
      rowPageBreak: 'avoid',
      margin: { left: 15, right: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontSize: 8,
        cellPadding: 2,
        lineColor: [226, 232, 240],
      },
      headStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fillColor: [37, 99, 235],
        textColor: [255, 255, 255],
        halign: 'center',
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        1: { halign: 'center', cellWidth: 22 },
        3: { halign: 'center', cellWidth: 15 },
        4: { halign: 'right', cellWidth: 18 },
        5: { halign: 'right', cellWidth: 26 },
        6: { halign: 'right', cellWidth: 28 },
      },
      didParseCell: (data) => {
        if (data.section === 'body' && data.row.index === matRows.length - 1) {
          data.cell.styles.font = 'BeVietnamPro';
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = [241, 245, 249];
        }
      },
    });

    startY = (doc as any).lastAutoTable.finalY + 6;
  }

  // 6b. Video Attachments Table (Grouped Before / After + Drive Link)
  if (videos.length > 0) {
    if (startY > pageHeight - 45) {
      doc.addPage();
      startY = 20;
    }

    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(30, 41, 59);
    doc.text('Video hiện trường đính kèm (Google Drive):', 15, startY);
    startY += 4;

    const beforeVideos = videos.filter((v) => v.phase === 'before');
    const afterVideos = videos.filter((v) => v.phase === 'after');
    const otherVideos = videos.filter((v) => v.phase !== 'before' && v.phase !== 'after');

    const orderedVideos: Array<{ groupLabel: string; video: WorkOrderVideo }> = [
      ...beforeVideos.map((video) => ({ groupLabel: 'Trước khi làm', video })),
      ...afterVideos.map((video) => ({ groupLabel: 'Sau khi làm', video })),
      ...otherVideos.map((video) => ({ groupLabel: 'Chưa phân loại', video })),
    ];

    const videoHeaders = ['Nhóm', 'Tên tệp video', 'Người tải & Thời gian', 'Liên kết Google Drive'];
    const videoLinks: string[] = [];
    const videoRows = orderedVideos.map(({ groupLabel, video }) => {
      const link =
        video.webViewLink || `https://drive.google.com/file/d/${encodeURIComponent(video.driveFileId)}/view`;
      videoLinks.push(link);
      const sizeMb = video.size > 0 ? `${(video.size / (1024 * 1024)).toFixed(1)} MB` : '';
      return [
        groupLabel,
        sizeMb ? `${video.fileName} (${sizeMb})` : video.fileName,
        `${video.uploadedByName || 'Thành viên'}\n${formatDateTime(video.uploadedAt)}`,
        link,
      ];
    });

    autoTable(doc, {
      startY,
      head: [videoHeaders],
      body: videoRows,
      theme: 'grid',
      rowPageBreak: 'avoid',
      margin: { left: 15, right: 15 },
      styles: {
        font: 'BeVietnamPro',
        fontSize: 7.5,
        cellPadding: 2,
        lineColor: [226, 232, 240],
        overflow: 'linebreak',
      },
      headStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fillColor: [37, 99, 235],
        textColor: [255, 255, 255],
        halign: 'center',
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 26, fontStyle: 'bold' },
        1: { cellWidth: 50 },
        2: { cellWidth: 38 },
        3: { textColor: [37, 99, 235] },
      },
      didDrawCell: (data) => {
        if (data.section === 'body' && data.column.index === 3) {
          const url = videoLinks[data.row.index];
          if (url) {
            doc.link(data.cell.x, data.cell.y, data.cell.width, data.cell.height, { url });
          }
        }
      },
    });

    startY = (doc as any).lastAutoTable.finalY + 6;
  }

  // 7. Cost Summary Box
  if (startY > pageHeight - 40) {
    doc.addPage();
    startY = 20;
  }

  const labor = workOrder.laborCost || 0;
  const external = workOrder.externalCost || 0;
  const grandTotal = totalMaterialCost + labor + external;

  const costBoxRows = [
    [
      { content: 'Chi phí vật tư xuất kho:', styles: { fontStyle: 'bold' } },
      { content: formatVND(totalMaterialCost), styles: { halign: 'right' } },
    ],
    [
      { content: 'Chi phí nhân công nội bộ:', styles: { fontStyle: 'bold' } },
      { content: formatVND(labor), styles: { halign: 'right' } },
    ],
    [
      { content: 'Chi phí thuê ngoài / dịch vụ:', styles: { fontStyle: 'bold' } },
      { content: formatVND(external), styles: { halign: 'right' } },
    ],
    [
      { content: 'TỔNG CHI PHÍ THỰC HIỆN:', styles: { fontStyle: 'bold', fillColor: [241, 245, 249] } },
      { content: formatVND(grandTotal), styles: { fontStyle: 'bold', halign: 'right', fillColor: [241, 245, 249] } },
    ],
  ];

  autoTable(doc, {
    startY,
    body: costBoxRows as any,
    theme: 'grid',
    rowPageBreak: 'avoid',
    margin: { left: pageWidth - 105, right: 15 },
    styles: {
      font: 'BeVietnamPro',
      fontSize: 8.5,
      cellPadding: 2,
      lineColor: [203, 213, 225],
    },
  });

  startY = (doc as any).lastAutoTable.finalY + 8;

  // 8. Sign-off Boxes (4 Columns) - keep all 4 together on the same page
  if (startY > pageHeight - 46) {
    doc.addPage();
    startY = 20;
  }

  const signColWidth = (pageWidth - 30) / 4;
  const signLabels = [
    { title: 'Người yêu cầu / Báo việc', sub: '(Ký, ghi rõ họ tên)' },
    { title: 'Kỹ thuật viên thực hiện', sub: '(Ký, ghi rõ họ tên)' },
    { title: 'Trưởng nhóm / Giám sát', sub: '(Ký, ghi rõ họ tên)' },
    { title: 'Ban Quản lý duyệt', sub: '(Ký, đóng dấu)' },
  ];

  signLabels.forEach((label, idx) => {
    const xPos = 15 + idx * signColWidth + signColWidth / 2;
    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(label.title, xPos, startY, { align: 'center', maxWidth: signColWidth - 4 });

    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(label.sub, xPos, startY + 4.5, { align: 'center', maxWidth: signColWidth - 4 });
  });

  // Page footer
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(`Trang ${i} / ${totalPages}`, pageWidth - 15, pageHeight - 8, { align: 'right' });
    doc.text(`Phiếu công việc: ${workOrder.code}`, 15, pageHeight - 8);
  }

  return doc;
}

export type WorkOrderPdfExportResult = 'downloaded' | 'shared' | 'cancelled';

export async function exportWorkOrderSlipPdf(
  options: WorkOrderSlipOptions,
  exportOpts?: { forceDownload?: boolean }
): Promise<WorkOrderPdfExportResult> {
  const doc = await buildWorkOrderSlipPdfDoc(options);
  const blob = doc.output('blob');
  const fileName = `Phieu_${options.workOrder.code}.pdf`;
  const title = `Phiếu công việc ${options.workOrder.code}`;

  const shouldDirectDownload = Boolean(exportOpts?.forceDownload) || !isMobileOrTabletDevice();

  if (shouldDirectDownload) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return 'downloaded';
  }

  // Điện thoại / máy tính bảng: mở hộp chia sẻ (Zalo, v.v.)
  if (typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function') {
    try {
      const file = new File([blob], fileName, { type: 'application/pdf' });
      const canShareFiles =
        typeof (navigator as any).canShare === 'function'
          ? (navigator as any).canShare({ files: [file] })
          : true;
      if (canShareFiles) {
        await (navigator as any).share({
          files: [file],
          title,
        });
        return 'shared';
      }
    } catch (shareErr: any) {
      if (shareErr?.name === 'AbortError') {
        return 'cancelled';
      }
      console.warn('Web Share failed, using direct download fallback:', shareErr);
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'downloaded';
}

export async function generateWorkOrderSlipPdfBlob(options: WorkOrderSlipOptions): Promise<Blob> {
  const doc = await buildWorkOrderSlipPdfDoc(options);
  return doc.output('blob');
}

/**
 * Exports complete backup of all system collections into a single Excel workbook:
 * Each collection gets its own styled worksheet with Arial 11, freeze pane, autofilter,
 * currency and date formatting, and sum formulas!
 */
export async function exportFullBackupExcel(options: FullBackupOptions): Promise<void> {
  const {
    workOrders,
    costEntries,
    inventoryItems,
    inventoryTransactions,
    maintenancePlans,
    maintenanceLogs,
    equipmentList,
    electricalAssets,
    meterReadings,
    electricalChecks,
    locations,
    technicians,
  } = options;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Hệ thống Quản lý Kỹ thuật & Bảo trì';
  workbook.created = new Date();

  const locationMap = new Map(locations.map((l) => [l.id, l.name]));

  const addStyledSheet = (
    sheetName: string,
    sheetTitle: string,
    headers: string[],
    dataRows: any[][],
    currencyIndices: number[] = [],
    dateIndices: number[] = []
  ) => {
    const ws = workbook.addWorksheet(sheetName, {
      pageSetup: {
        paperSize: 9,
        orientation: 'landscape',
        fitToPage: true,
        fitToWidth: 1,
        fitToHeight: 0,
      },
    });

    const titleRow = ws.addRow([sheetTitle.toUpperCase()]);
    titleRow.font = { name: 'Arial', size: 13, bold: true, color: { argb: 'FF0F172A' } };
    titleRow.height = 22;

    const timeRow = ws.addRow([`Sao lưu toàn bộ hệ thống lúc: ${formatDateTime(new Date())}`]);
    timeRow.font = { name: 'Arial', size: 9.5, italic: true, color: { argb: 'FF64748B' } };
    ws.addRow([]);

    const headerRow = ws.addRow(headers);
    const headerRowNum = 4;
    headerRow.height = 26;
    headerRow.font = { name: 'Arial', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF2563EB' },
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };

    ws.views = [{ state: 'frozen', ySplit: headerRowNum }];
    ws.autoFilter = {
      from: { row: headerRowNum, column: 1 },
      to: { row: headerRowNum, column: headers.length },
    };

    const curCols = new Set(currencyIndices);
    const dtCols = new Set(dateIndices);

    dataRows.forEach((r) => {
      const added = ws.addRow(
        r.map((cell, cIdx) => {
          if (cell === null || cell === undefined || cell === '') return '-';
          if (curCols.has(cIdx) && typeof cell === 'number') return cell;
          if (dtCols.has(cIdx) && typeof cell === 'string' && /^\d{4}-\d{2}-\d{2}/.test(cell)) {
            return formatDate(cell);
          }
          return cell;
        })
      );
      added.height = 20;

      added.eachCell({ includeEmpty: true }, (cell, colNumber) => {
        const cIdx = colNumber - 1;
        cell.font = { name: 'Arial', size: 10.5, color: { argb: 'FF0F172A' } };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        };

        if (curCols.has(cIdx) && typeof cell.value === 'number') {
          cell.numFmt = '#,##0 "₫"';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (cell.value === '-') {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
        }
      });
    });

    // Auto widths
    ws.columns.forEach((column) => {
      let maxLen = 0;
      column.eachCell?.({ includeEmpty: true }, (cell) => {
        maxLen = Math.max(maxLen, String(cell.value || '').length);
      });
      column.width = Math.min(Math.max(maxLen + 3, 12), 48);
    });
  };

  // 1. Công việc
  addStyledSheet(
    'Công việc',
    'Danh sách Công việc & Sự cố',
    ['Mã CV', 'Tiêu đề', 'Nguồn yêu cầu', 'Cửa hàng yêu cầu', 'Ưu tiên', 'Trạng thái', 'Vị trí', 'Người phụ trách', 'Người yêu cầu', 'Ngày tạo', 'Hạn', 'Ngày hoàn tất', 'Chi phí nhân công', 'Chi phí ngoài'],
    workOrders.map((wo) => [
      wo.code,
      wo.title,
      getWorkOrderOrigin(wo),
      wo.requestingStoreName || locationMap.get(wo.locationId) || 'Chưa gán',
      wo.priority,
      getWorkOrderStatusLabel(wo.status),
      locationMap.get(wo.locationId) || 'Chưa gán',
      getWorkOrderAssigneeDisplay(wo, technicians),
      wo.requesterName || '-',
      wo.createdAt,
      wo.dueDate || '-',
      wo.completedAt || '-',
      wo.laborCost || 0,
      wo.externalCost || 0,
    ]),
    [12, 13],
    [9, 10, 11]
  );

  // 2. Chi phí
  addStyledSheet(
    'Chi phí',
    'Danh sách Chi phí Kỹ thuật & Bảo trì',
    ['Ngày phát sinh', 'Nội dung chi phí', 'Phân loại', 'Số tiền (VNĐ)'],
    costEntries.map((c) => [c.date, c.description, c.category, c.amount]),
    [3],
    [0]
  );

  // 3. Kho vật tư
  addStyledSheet(
    'Kho vật tư',
    'Danh mục Kho & Tồn kho Vật tư',
    ['Mã SKU', 'Tên vật tư', 'Phân loại', 'Đơn vị tính', 'Số lượng tồn', 'Tồn an toàn', 'Đơn giá (VNĐ)', 'Tổng giá trị tồn (VNĐ)'],
    inventoryItems.map((i) => [i.sku, i.name, i.category, i.unit, i.qty, i.minQty, i.unitCost, i.qty * i.unitCost]),
    [6, 7]
  );

  // 4. Biến động kho
  addStyledSheet(
    'Biến động kho',
    'Lịch sử Nhập / Xuất kho Vật tư',
    ['Thời gian', 'Mã ID vật tư', 'Tên vật tư', 'Loại giao dịch', 'Số lượng', 'Đơn giá', 'Tổng tiền', 'Người thực hiện', 'Ghi chú'],
    inventoryTransactions.map((t) => [
      t.createdAt,
      t.itemId,
      t.itemName || '-',
      t.type === 'in' ? 'Nhập kho' : 'Xuất dùng',
      t.qty,
      t.unitCost,
      t.qty * t.unitCost,
      t.createdByName || t.createdBy,
      t.note || '-',
    ]),
    [5, 6],
    [0]
  );


  // 5. Kế hoạch bảo dưỡng
  addStyledSheet(
    'Kế hoạch bảo dưỡng',
    'Danh mục Kế hoạch Bảo dưỡng Định kỳ',
    ['Tên kế hoạch', 'Chu kỳ', 'Vị trí', 'Hạn kế tiếp', 'Trạng thái hoạt động'],
    maintenancePlans.map((p) => [
      p.title,
      `${p.frequencyValue} ${p.frequencyType}`,
      locationMap.get(p.locationId) || 'Chưa gán',
      p.nextDue,
      p.active ? 'Đang kích hoạt' : 'Tạm dừng',
    ]),
    [],
    [3]
  );

  // 6. Thiết bị & Tài sản
  addStyledSheet(
    'Thiết bị',
    'Hồ sơ Thiết bị & Tài sản Kỹ thuật',
    ['Mã thiết bị', 'Tên thiết bị', 'Phân loại', 'Vị trí', 'Trạng thái', 'Ngày mua / đưa vào SD', 'Ghi chú thông số'],
    equipmentList.map((e) => [
      e.code,
      e.name,
      e.category,
      locationMap.get(e.locationId) || 'Chưa gán',
      e.status,
      e.purchaseDate ? formatDate(e.purchaseDate) : '-',
      e.notes || '-',
    ]),
    [],
    [5]
  );


  // 7. Hệ thống điện
  addStyledSheet(
    'Hệ thống điện',
    'Danh mục Thiết bị Điện & Công tơ',
    ['Mã thiết bị', 'Tên thiết bị', 'Phân loại', 'Vị trí', 'Pha', 'Công suất / Định mức', 'Tình trạng'],
    electricalAssets.map((ea) => [
      ea.code,
      ea.name,
      ea.type,
      locationMap.get(ea.locationId) || 'Chưa gán',
      ea.phase,
      ea.rating || '-',
      ea.status,
    ])
  );

  // 8. Chỉ số công tơ
  addStyledSheet(
    'Chỉ số điện',
    'Lịch sử Ghi Chỉ số Công tơ Điện',
    ['Thời gian ghi', 'Thiết bị / Tủ điện', 'Chỉ số (kWh)', 'Người ghi', 'Ghi chú'],
    meterReadings.map((r) => [
      r.createdAt || r.date,
      r.assetName || r.assetCode || r.assetId,
      r.value,
      r.recordedByName || r.recordedBy,
      r.note || '-',
    ]),
    [],
    [0]
  );

  // 9. Vị trí khu vực
  addStyledSheet(
    'Vị trí khu vực',
    'Danh mục Khu vực & Vị trí Tòa nhà',
    ['Tên khu vực / Vị trí', 'Mô tả chi tiết', 'Ngày tạo'],
    locations.map((l) => [l.name, l.description || '-', formatDate(l.createdAt)]),
    [],
    [2]
  );


  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const dateStr = new Date().toISOString().split('T')[0];
  await downloadOrShareFile(
    blob,
    `Sao_luu_toan_bo_du_lieu_${dateStr}.xlsx`,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'Sao lưu dữ liệu hệ thống'
  );
}
