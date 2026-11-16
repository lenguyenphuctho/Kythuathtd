import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { PpmTemplateItem } from '../types';

export const MAX_TEMPLATE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5MB
export const UNSUPPORTED_FILE_MESSAGE =
  'Hãy mở file và lưu thành .docx hoặc .xlsx rồi tải lại';

export interface ParsedTemplateResult {
  fileName: string;
  fileType: 'docx' | 'xlsx';
  tableFound: boolean;
  sheetName?: string;
  items: PpmTemplateItem[];
  skippedRowsCount: number;
}

export interface TemplateValidationSummary {
  totalItems: number;
  missingCriteriaIndices: number[];
  emptyNameIndices: number[];
  duplicateNameMap: Map<string, number[]>;
  duplicateCount: number;
}

interface RawCell {
  text: string;
  colSpan: number;
}

type RawRow = RawCell[];

export function normalizeText(input?: string | null): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanCellText(input?: string | null): string {
  if (!input) return '';
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t\u00A0]+/g, ' ').trim())
    .filter((line, idx, arr) => line.length > 0 || (idx > 0 && idx < arr.length - 1))
    .join('\n')
    .trim();
}

interface ColumnMapping {
  sttIdx: number;
  nameIdx: number;
  criteriaIdx: number;
  noteIdx: number;
  matchedScore: number;
}

function detectHeaderMapping(rowTexts: string[]): ColumnMapping | null {
  let sttIdx = -1;
  let nameIdx = -1;
  let criteriaIdx = -1;
  let noteIdx = -1;

  rowTexts.forEach((raw, idx) => {
    const norm = normalizeText(raw);
    if (!norm) return;

    // Bỏ qua các cột điền kết quả
    if (
      norm === 'dat' ||
      norm === 'khong dat' ||
      norm.includes('dat khong dat') ||
      norm.includes('ly do khong dat') ||
      norm.includes('ly do') ||
      norm === 'ket qua' ||
      norm === 'muc do' ||
      norm.includes('danh gia')
    ) {
      return;
    }

    if (
      nameIdx === -1 &&
      (norm.includes('hang muc kiem tra') ||
        norm === 'hang muc' ||
        norm.includes('noi dung kiem tra') ||
        norm === 'noi dung' ||
        norm.includes('ten hang muc'))
    ) {
      nameIdx = idx;
      return;
    }

    if (
      criteriaIdx === -1 &&
      (norm.includes('tieu chi dat') ||
        norm.includes('tieu chi') ||
        norm.includes('yeu cau dat') ||
        norm.includes('yeu cau ky thuat') ||
        norm.includes('tieu chuan'))
    ) {
      criteriaIdx = idx;
      return;
    }

    if (
      noteIdx === -1 &&
      (norm === 'ghi chu' ||
        norm.includes('ghi chu') ||
        norm.includes('luu y') ||
        norm.includes('huong dan'))
    ) {
      // Tránh nhầm cột "Lý do không đạt / ghi chú" nếu đã xử lý ở trên
      noteIdx = idx;
      return;
    }

    if (
      sttIdx === -1 &&
      (norm === 'stt' || norm === 'tt' || norm === 'so tt' || norm === 'no' || norm === 'ma')
    ) {
      sttIdx = idx;
    }
  });

  if (nameIdx === -1) return null;

  let matchedScore = 2; // Có cột HẠNG MỤC
  if (criteriaIdx !== -1) matchedScore += 2;
  if (sttIdx !== -1) matchedScore += 1;
  if (noteIdx !== -1) matchedScore += 1;

  // Cần ít nhất cột Hạng mục kèm (STT hoặc Tiêu chí) để tránh nhận nhầm đoạn văn thường
  if (criteriaIdx === -1 && sttIdx === -1) return null;

  return { sttIdx, nameIdx, criteriaIdx, noteIdx, matchedScore };
}

const ROMAN_GROUP_REGEX = /^([IVXLCDM]+)\s*[.\-:\)]\s*(.+)$/i;
const PURE_ROMAN_REGEX = /^[IVXLCDM]+\.?$/i;

function shouldSkipNonItemRow(rowTexts: string[]): boolean {
  const joined = normalizeText(rowTexts.filter(Boolean).join(' '));
  if (!joined) return true;

  const skipKeywords = [
    'tong hop ket qua',
    'tong hop',
    'tong so hang muc',
    'ket luan chung',
    'nguoi kiem tra',
    'nhan vien ky thuat',
    'quan ly co so',
    'quan ly cua hang',
    'dai dien co so',
    'xac nhan cua',
    'ky va ghi ro ho ten',
    'ky ten',
    'ngay kiem tra',
    'co so kiem tra',
    'dia diem kiem tra',
    'phan loai muc do',
    'quy uoc danh gia',
  ];

  return skipKeywords.some((kw) => joined.includes(kw));
}

function isRepeatedHeaderRow(rowTexts: string[], mapping: ColumnMapping): boolean {
  const nameNorm = normalizeText(rowTexts[mapping.nameIdx]);
  const criteriaNorm = mapping.criteriaIdx >= 0 ? normalizeText(rowTexts[mapping.criteriaIdx]) : '';
  const sttNorm = mapping.sttIdx >= 0 ? normalizeText(rowTexts[mapping.sttIdx]) : '';

  if (
    nameNorm.includes('hang muc kiem tra') ||
    nameNorm === 'hang muc' ||
    nameNorm === 'noi dung kiem tra'
  ) {
    return true;
  }
  if (sttNorm === 'stt' && (criteriaNorm.includes('tieu chi') || nameNorm.includes('hang muc'))) {
    return true;
  }
  return false;
}

function tryExtractGroupRow(
  row: RawRow,
  mapping: ColumnMapping
): { sectionCode: string; sectionTitle: string } | null {
  const nonEmptyCells = row
    .map((c, idx) => ({ text: cleanCellText(c.text), idx, colSpan: c.colSpan }))
    .filter((c) => c.text.length > 0);

  if (nonEmptyCells.length === 0) return null;

  // Trường hợp 1: Dòng chỉ có 1 ô chữ ở cột đầu (hoặc các ô gộp giống nhau ở đầu) bắt đầu bằng số La Mã (I., II., III. ...)
  const uniqueTexts = Array.from(new Set(nonEmptyCells.map((c) => c.text)));
  const firstCellText = nonEmptyCells[0].text;

  if (
    (nonEmptyCells.length === 1 && nonEmptyCells[0].idx === 0) ||
    (uniqueTexts.length === 1 && (nonEmptyCells[0].colSpan > 1 || nonEmptyCells.length >= 2))
  ) {
    const firstLine = firstCellText.split('\n')[0].trim();
    const romanMatch = ROMAN_GROUP_REGEX.exec(firstLine);
    if (romanMatch) {
      const code = romanMatch[1].toUpperCase();
      return {
        sectionCode: code,
        sectionTitle: firstLine,
      };
    }
  }

  // Trường hợp 2: Cột STT là số La Mã đơn thuần (VD: "I" hoặc "I."), cột Hạng mục có tên nhóm và cột Tiêu chí trống
  if (mapping.sttIdx >= 0 && nonEmptyCells.length <= 2) {
    const sttText = cleanCellText(row[mapping.sttIdx]?.text);
    const nameText = cleanCellText(row[mapping.nameIdx]?.text);
    const criteriaText =
      mapping.criteriaIdx >= 0 ? cleanCellText(row[mapping.criteriaIdx]?.text) : '';
    if (PURE_ROMAN_REGEX.test(sttText) && nameText && !criteriaText) {
      const code = sttText.replace(/\.$/, '').toUpperCase();
      return {
        sectionCode: code,
        sectionTitle: `${code}. ${nameText}`,
      };
    }
  }

  return null;
}

function extractItemsFromTables(tables: RawRow[][]): {
  tableFound: boolean;
  items: PpmTemplateItem[];
  skippedRowsCount: number;
} {
  let activeMapping: ColumnMapping | null = null;
  let startTableIdx = -1;
  let headerRowIdxInStartTable = -1;

  // Tìm bảng đầu tiên có header khớp chuẩn
  for (let tIdx = 0; tIdx < tables.length; tIdx++) {
    const rows = tables[tIdx];
    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const texts = rows[rIdx].map((c) => cleanCellText(c.text));
      const mapping = detectHeaderMapping(texts);
      if (mapping && (!activeMapping || mapping.matchedScore > activeMapping.matchedScore)) {
        activeMapping = mapping;
        startTableIdx = tIdx;
        headerRowIdxInStartTable = rIdx;
      }
    }
    if (activeMapping) break;
  }

  if (!activeMapping || startTableIdx === -1) {
    return { tableFound: false, items: [], skippedRowsCount: 0 };
  }

  const items: PpmTemplateItem[] = [];
  let currentSectionCode = '';
  let currentSectionTitle = '';
  let skippedRowsCount = 0;
  let runningOrder = 0;

  // Xử lý từ bảng khớp đầu tiên; nếu Word tách nhiều bảng nối tiếp có cùng header/cấu trúc, tiếp tục ghép
  for (let tIdx = startTableIdx; tIdx < tables.length; tIdx++) {
    const rows = tables[tIdx];
    let tableMapping = activeMapping;
    let firstDataRow = tIdx === startTableIdx ? headerRowIdxInStartTable + 1 : 0;

    if (tIdx > startTableIdx) {
      // Bảng nối tiếp phải có header tương thích hoặc ít nhất số cột khớp với mapping trước
      const maybeHeaderIdx = rows.findIndex((r) =>
        Boolean(detectHeaderMapping(r.map((c) => cleanCellText(c.text))))
      );
      if (maybeHeaderIdx >= 0) {
        tableMapping = detectHeaderMapping(rows[maybeHeaderIdx].map((c) => cleanCellText(c.text)))!;
        firstDataRow = maybeHeaderIdx + 1;
      } else {
        // Bảng chữ ký / tổng hợp tách rời thường có ít cột hơn và không có nhóm hay STT
        const maxCols = Math.max(0, ...rows.map((r) => r.length));
        if (maxCols <= tableMapping.nameIdx) {
          continue;
        }
      }
    }

    for (let rIdx = firstDataRow; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx];
      const rowTexts = row.map((c) => cleanCellText(c.text));

      // Bỏ qua dòng trống
      if (rowTexts.every((t) => !t)) {
        continue;
      }

      // Bỏ qua dòng tiêu đề lặp lại
      if (isRepeatedHeaderRow(rowTexts, tableMapping)) {
        skippedRowsCount++;
        continue;
      }

      // Bỏ qua dòng tổng hợp / chữ ký / thông tin cơ sở
      if (shouldSkipNonItemRow(rowTexts)) {
        skippedRowsCount++;
        continue;
      }

      // Kiểm tra dòng nhóm La Mã (I., II., III. ...)
      const groupInfo = tryExtractGroupRow(row, tableMapping);
      if (groupInfo) {
        currentSectionCode = groupInfo.sectionCode;
        currentSectionTitle = groupInfo.sectionTitle;
        continue;
      }

      const rawName = rowTexts[tableMapping.nameIdx] || '';
      const rawStt = tableMapping.sttIdx >= 0 ? rowTexts[tableMapping.sttIdx] || '' : '';
      const rawCriteria =
        tableMapping.criteriaIdx >= 0 ? rowTexts[tableMapping.criteriaIdx] || '' : '';
      const rawNote = tableMapping.noteIdx >= 0 ? rowTexts[tableMapping.noteIdx] || '' : '';

      if (!rawName) {
        skippedRowsCount++;
        continue;
      }

      // Bỏ qua dòng nếu cột STT là chữ "STT" hoặc từ khóa tiêu đề phụ
      if (normalizeText(rawStt) === 'stt') {
        skippedRowsCount++;
        continue;
      }

      // Kiểm tra ký tự ★ ở đầu tên hạng mục
      const isKey = /^\s*★/.test(rawName);
      const cleanedName = rawName.replace(/^\s*★+\s*/, '').trim();
      if (!cleanedName) {
        skippedRowsCount++;
        continue;
      }

      runningOrder += 1;
      const no = rawStt.trim() || String(runningOrder);

      items.push({
        no,
        name: cleanedName,
        criteria: rawCriteria,
        templateNote: rawNote,
        isKey,
        sectionCode: currentSectionCode,
        sectionTitle: currentSectionTitle,
      });
    }
  }

  return { tableFound: true, items, skippedRowsCount };
}

function getElementsByLocalName(parent: Element | Document, localName: string): Element[] {
  const result: Element[] = [];
  const children = parent.children;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child.localName === localName) {
      result.push(child);
    }
  }
  return result;
}

function extractParagraphText(pEl: Element): string {
  const parts: string[] = [];
  const walk = (node: Element) => {
    const ln = node.localName;
    if (ln === 't' || ln === 'delText') {
      parts.push(node.textContent || '');
      return;
    }
    if (ln === 'tab') {
      parts.push(' ');
      return;
    }
    if (ln === 'br' || ln === 'cr') {
      parts.push('\n');
      return;
    }
    for (let i = 0; i < node.children.length; i++) {
      walk(node.children[i]);
    }
  };
  walk(pEl);
  return parts.join('');
}

function extractDocxCellText(tcEl: Element): string {
  const pEls = getElementsByLocalName(tcEl, 'p');
  if (pEls.length === 0) {
    return cleanCellText(tcEl.textContent || '');
  }
  const lines = pEls
    .map((p) => extractParagraphText(p))
    .map((line) => line.replace(/[ \t\u00A0]+/g, ' ').trim())
    .filter(Boolean);
  return lines.join('\n').trim();
}

function getDocxCellColSpan(tcEl: Element): number {
  const tcPr = getElementsByLocalName(tcEl, 'tcPr')[0];
  if (!tcPr) return 1;
  const gridSpan = getElementsByLocalName(tcPr, 'gridSpan')[0];
  if (!gridSpan) return 1;
  const val =
    gridSpan.getAttribute('w:val') || gridSpan.getAttribute('val') || '1';
  const parsed = Number(val);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

async function parseDocxTables(file: File): Promise<RawRow[][]> {
  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);
  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('File .docx không hợp lệ (không tìm thấy word/document.xml).');
  }

  const xmlText = await docXmlFile.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, 'application/xml');
  const parseError = xmlDoc.querySelector('parsererror');
  if (parseError) {
    throw new Error('Không thể giải mã nội dung XML trong file .docx.');
  }

  // Lấy toàn bộ bảng cấp 1 và bảng lồng (ưu tiên thứ tự tài liệu)
  const allNodes = xmlDoc.getElementsByTagName('*');
  const tblElements: Element[] = [];
  for (let i = 0; i < allNodes.length; i++) {
    if (allNodes[i].localName === 'tbl') {
      tblElements.push(allNodes[i]);
    }
  }

  return tblElements.map((tbl) => {
    const trElements = getElementsByLocalName(tbl, 'tr');
    return trElements.map((tr) => {
      const tcElements = getElementsByLocalName(tr, 'tc');
      return tcElements.map((tc) => ({
        text: extractDocxCellText(tc),
        colSpan: getDocxCellColSpan(tc),
      }));
    });
  });
}

async function parseXlsxSheet(file: File): Promise<{
  tables: RawRow[][];
  sheetName: string;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('File .xlsx không có sheet dữ liệu nào.');
  }

  const toRawRows = (sheet: XLSX.WorkSheet): RawRow[] => {
    const matrix = XLSX.utils.sheet_to_json<any[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });

    const merges = sheet['!merges'] || [];
    return matrix.map((rowArr, rIdx) => {
      const cells = Array.isArray(rowArr) ? rowArr : [];
      return cells.map((val, cIdx) => {
        const merge = merges.find((m) => m.s.r === rIdx && m.s.c === cIdx);
        const colSpan = merge ? Math.max(1, merge.e.c - merge.s.c + 1) : 1;
        return {
          text: cleanCellText(val === null || val === undefined ? '' : String(val)),
          colSpan,
        };
      });
    });
  };

  // Tìm sheet có chứa cột HẠNG MỤC KIỂM TRA; nếu không có lấy sheet đầu tiên
  let chosenSheetName = workbook.SheetNames[0];
  let chosenRows = toRawRows(workbook.Sheets[chosenSheetName]);

  for (const name of workbook.SheetNames) {
    const rows = toRawRows(workbook.Sheets[name]);
    const hasChecklistHeader = rows.some((r) =>
      Boolean(detectHeaderMapping(r.map((c) => c.text)))
    );
    if (hasChecklistHeader) {
      chosenSheetName = name;
      chosenRows = rows;
      break;
    }
  }

  return {
    tables: [chosenRows],
    sheetName: chosenSheetName,
  };
}

export function validateChecklistFile(file: File): {
  valid: boolean;
  ext?: 'docx' | 'xlsx';
  error?: string;
} {
  const fileName = (file.name || '').toLowerCase();
  const isDocx = fileName.endsWith('.docx');
  const isXlsx = fileName.endsWith('.xlsx');

  if (!isDocx && !isXlsx) {
    return { valid: false, error: UNSUPPORTED_FILE_MESSAGE };
  }

  if (file.size > MAX_TEMPLATE_FILE_SIZE_BYTES) {
    return {
      valid: false,
      error: `Dung lượng file vượt quá giới hạn 5MB (${(file.size / (1024 * 1024)).toFixed(2)}MB).`,
    };
  }

  return { valid: true, ext: isDocx ? 'docx' : 'xlsx' };
}

export async function parseTemplateFileInBrowser(file: File): Promise<ParsedTemplateResult> {
  const check = validateChecklistFile(file);
  if (!check.valid || !check.ext) {
    throw new Error(check.error || UNSUPPORTED_FILE_MESSAGE);
  }

  if (check.ext === 'docx') {
    const tables = await parseDocxTables(file);
    const extracted = extractItemsFromTables(tables);
    return {
      fileName: file.name,
      fileType: 'docx',
      tableFound: extracted.tableFound,
      items: extracted.items,
      skippedRowsCount: extracted.skippedRowsCount,
    };
  }

  const { tables, sheetName } = await parseXlsxSheet(file);
  const extracted = extractItemsFromTables(tables);
  return {
    fileName: file.name,
    fileType: 'xlsx',
    tableFound: extracted.tableFound,
    sheetName,
    items: extracted.items,
    skippedRowsCount: extracted.skippedRowsCount,
  };
}

export function analyzeTemplateItems(items: PpmTemplateItem[]): TemplateValidationSummary {
  const missingCriteriaIndices: number[] = [];
  const emptyNameIndices: number[] = [];
  const nameToIndices = new Map<string, number[]>();

  items.forEach((item, idx) => {
    const trimmedName = (item.name || '').trim();
    if (!trimmedName) {
      emptyNameIndices.push(idx);
    } else {
      const key = normalizeText(trimmedName);
      const existing = nameToIndices.get(key) || [];
      existing.push(idx);
      nameToIndices.set(key, existing);
    }

    if (!(item.criteria || '').trim()) {
      missingCriteriaIndices.push(idx);
    }
  });

  const duplicateNameMap = new Map<string, number[]>();
  let duplicateCount = 0;
  nameToIndices.forEach((indices, key) => {
    if (indices.length > 1) {
      duplicateNameMap.set(key, indices);
      duplicateCount += indices.length;
    }
  });

  return {
    totalItems: items.length,
    missingCriteriaIndices,
    emptyNameIndices,
    duplicateNameMap,
    duplicateCount,
  };
}
