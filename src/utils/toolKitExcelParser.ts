import * as XLSX from 'xlsx';

export interface ParsedToolKitExcelRow {
  no: number;
  name: string;
  qty: number;
  unitPriceText: string; // để trống '' nếu file không có cột đơn giá hoặc ô trống
}

export interface ParsedToolKitExcelResult {
  sheetName: string;
  hasPriceColumn: boolean;
  items: ParsedToolKitExcelRow[];
}

function normalizeHeaderText(raw: unknown): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Làm sạch tên thiết bị / đồ nghề:
 * - Xóa xuống dòng thừa (\r\n, \r, \n) -> 1 khoảng trắng
 * - Gộp nhiều khoảng trắng liên tiếp
 * - Giữ nguyên toàn bộ nội dung trong ngoặc đơn/vuông
 */
export function cleanToolKitItemName(raw: unknown): string {
  return String(raw ?? '')
    .replace(/\r\n|\r|\n/g, ' ')
    .replace(/\t+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')')
    .trim();
}

function parsePositiveInt(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (Number.isFinite(raw) && raw > 0) return Math.round(raw);
    return null;
  }
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const cleaned = s.replace(/,/g, '.').replace(/[^0-9.]/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n);
}

function parseUnitPriceText(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw < 0) return '';
    return String(Math.round(raw));
  }
  const s = String(raw).trim();
  if (!s || s === '-' || s === '—') return '';
  // Xử lý định dạng tiền VN (vd: "150.000", "150,000", "150.000 đ", "150000")
  const stripped = s.replace(/[₫đd\s]/gi, '');
  if (!stripped) return '';
  // Nếu có dạng 1.250.000 hoặc 150.000 (3 chữ số sau dấu chấm/phẩy) -> bỏ dấu phân cách nghìn
  const digitsOnly = stripped.replace(/[.,](?=\d{3}(\D|$))/g, '').replace(/[^0-9.]/g, '');
  if (!digitsOnly) return '';
  const n = Number(digitsOnly);
  if (!Number.isFinite(n) || n < 0) return '';
  return String(Math.round(n));
}

function isFooterOrSummaryRow(textNorm: string): boolean {
  if (!textNorm) return false;
  return (
    textNorm.startsWith('tong') ||
    textNorm.includes('tong cong') ||
    textNorm.includes('tong gia tri') ||
    textNorm.includes('nhan vien ban giao') ||
    textNorm.includes('nhan vien nhan') ||
    textNorm.includes('nguoi ban giao') ||
    textNorm.includes('nguoi nhan') ||
    textNorm.includes('dai dien') ||
    textNorm.includes('ky ghi ro') ||
    textNorm.includes('luu y') ||
    textNorm.includes('ghi chu chung') ||
    textNorm.includes('cam ket') ||
    textNorm.includes('xac nhan') ||
    textNorm.includes('truong bo phan') ||
    textNorm.includes('giam doc')
  );
}

interface ColRange {
  startCol: number;
  endCol: number;
}

function getMergeRangeForCell(
  merges: XLSX.Range[],
  r: number,
  c: number
): XLSX.Range | null {
  for (const m of merges) {
    if (r >= m.s.r && r <= m.e.r && c >= m.s.c && c <= m.e.c) {
      return m;
    }
  }
  return null;
}

function getCellValue(sheet: XLSX.WorkSheet, r: number, c: number): unknown {
  const addr = XLSX.utils.encode_cell({ r, c });
  const cell = sheet[addr];
  if (!cell) return '';
  return cell.v !== undefined ? cell.v : cell.w ?? '';
}

function getMergedRowRangeValue(
  sheet: XLSX.WorkSheet,
  merges: XLSX.Range[],
  r: number,
  range: ColRange
): unknown {
  // Ưu tiên tìm ô đầu tiên có giá trị trong khoảng cột (xử lý ô gộp ngang/dọc)
  for (let c = range.startCol; c <= range.endCol; c++) {
    const merge = getMergeRangeForCell(merges, r, c);
    const val = merge
      ? getCellValue(sheet, merge.s.r, merge.s.c)
      : getCellValue(sheet, r, c);
    if (val !== '' && val !== null && val !== undefined && String(val).trim() !== '') {
      return val;
    }
  }
  return '';
}

function isSttHeader(norm: string): boolean {
  return norm === 'stt' || norm === 'tt' || norm === 'so tt' || norm === 'so thu tu';
}

function isNameHeader(norm: string): boolean {
  return (
    norm.includes('ten thiet bi') ||
    norm.includes('ten do nghe') ||
    norm.includes('ten dung cu') ||
    norm.includes('ten cong cu') ||
    norm.includes('ten vat tu') ||
    norm.includes('ten hang') ||
    norm === 'thiet bi' ||
    norm === 'do nghe'
  );
}

function isQtyHeader(norm: string): boolean {
  return (
    norm.includes('so luong') ||
    norm === 'sl' ||
    norm === 's l' ||
    norm === 'qty'
  );
}

function isUnitPriceHeader(norm: string): boolean {
  if (!norm) return false;
  if (norm.includes('thanh tien') || norm.includes('tong tien')) return false;
  return (
    norm.includes('don gia') ||
    norm.includes('gia tien') ||
    norm.includes('gia mua') ||
    norm === 'gia'
  );
}

function parseSheet(
  sheet: XLSX.WorkSheet,
  sheetName: string
): ParsedToolKitExcelResult | null {
  const ref = sheet['!ref'];
  if (!ref) return null;

  const sheetRange = XLSX.utils.decode_range(ref);
  const merges: XLSX.Range[] = Array.isArray(sheet['!merges']) ? sheet['!merges'] : [];

  const maxScanRow = Math.min(sheetRange.e.r, sheetRange.s.r + 50);

  let headerRow = -1;
  let headerEndRow = -1;
  let sttCol: ColRange | null = null;
  let nameCol: ColRange | null = null;
  let qtyCol: ColRange | null = null;
  let priceCol: ColRange | null = null;

  // Dò hàng tiêu đề (kể cả tiêu đề có ô gộp 2 hàng hoặc gộp nhiều cột)
  for (let r = sheetRange.s.r; r <= maxScanRow; r++) {
    let foundStt: ColRange | null = null;
    let foundName: ColRange | null = null;
    let foundQty: ColRange | null = null;
    let foundPrice: ColRange | null = null;
    let maxMergedBottom = r;

    for (let c = sheetRange.s.c; c <= sheetRange.e.c; c++) {
      const merge = getMergeRangeForCell(merges, r, c);
      const rawVal = merge
        ? getCellValue(sheet, merge.s.r, merge.s.c)
        : getCellValue(sheet, r, c);
      const norm = normalizeHeaderText(rawVal);
      if (!norm) continue;

      const colSpan: ColRange = merge
        ? { startCol: merge.s.c, endCol: merge.e.c }
        : { startCol: c, endCol: c };
      const bottomRow = merge ? merge.e.r : r;

      if (!foundStt && isSttHeader(norm)) {
        foundStt = colSpan;
        if (bottomRow > maxMergedBottom) maxMergedBottom = bottomRow;
      } else if (!foundName && isNameHeader(norm)) {
        foundName = colSpan;
        if (bottomRow > maxMergedBottom) maxMergedBottom = bottomRow;
      } else if (!foundQty && isQtyHeader(norm)) {
        foundQty = colSpan;
        if (bottomRow > maxMergedBottom) maxMergedBottom = bottomRow;
      } else if (!foundPrice && isUnitPriceHeader(norm)) {
        foundPrice = colSpan;
        if (bottomRow > maxMergedBottom) maxMergedBottom = bottomRow;
      }

      if (merge && merge.e.c > c) {
        c = merge.e.c;
      }
    }

    if (foundStt && foundName && foundQty) {
      headerRow = r;
      headerEndRow = maxMergedBottom;
      sttCol = foundStt;
      nameCol = foundName;
      qtyCol = foundQty;
      priceCol = foundPrice;
      break;
    }
  }

  if (headerRow === -1 || !sttCol || !nameCol || !qtyCol) {
    return null;
  }

  const items: ParsedToolKitExcelRow[] = [];
  let consecutiveBlankRows = 0;

  for (let r = headerEndRow + 1; r <= sheetRange.e.r; r++) {
    // Kiểm tra xem có phải hàng footer/chữ ký/tổng kết trên bất kỳ ô nào của dòng
    let rowCombinedText = '';
    for (let c = sheetRange.s.c; c <= Math.min(sheetRange.e.c, nameCol.endCol + 6); c++) {
      const v = getCellValue(sheet, r, c);
      if (v !== '' && v !== null && v !== undefined) {
        rowCombinedText += ' ' + String(v);
      }
    }
    const rowNorm = normalizeHeaderText(rowCombinedText);

    if (!rowNorm) {
      consecutiveBlankRows++;
      if (items.length > 0 && consecutiveBlankRows >= 3) {
        break;
      }
      continue;
    }

    if (items.length > 0 && isFooterOrSummaryRow(rowNorm)) {
      break;
    }

    const rawStt = getMergedRowRangeValue(sheet, merges, r, sttCol);
    const rawName = getMergedRowRangeValue(sheet, merges, r, nameCol);
    const rawQty = getMergedRowRangeValue(sheet, merges, r, qtyCol);
    const rawPrice = priceCol
      ? getMergedRowRangeValue(sheet, merges, r, priceCol)
      : '';

    const cleanedName = cleanToolKitItemName(rawName);
    const nameNorm = normalizeHeaderText(cleanedName);
    const sttNorm = normalizeHeaderText(rawStt);

    if (isFooterOrSummaryRow(nameNorm) || isFooterOrSummaryRow(sttNorm)) {
      if (items.length > 0) break;
      continue;
    }

    // Bỏ qua dòng lặp lại tiêu đề phụ hoặc dòng chỉ là tiêu đề nhóm không có STT số & không có SL
    const parsedStt = parsePositiveInt(rawStt);
    const parsedQty = parsePositiveInt(rawQty);

    if (!cleanedName) {
      consecutiveBlankRows++;
      if (items.length > 0 && consecutiveBlankRows >= 3) {
        break;
      }
      continue;
    }

    // Nếu cả STT và Số lượng đều không phải số hợp lệ:
    // - Nếu đã đọc xong danh sách và gặp đoạn text dài ở dưới -> dừng
    // - Nếu là dòng tiêu đề mục (I, II, A, B...) -> bỏ qua
    if (parsedStt === null && parsedQty === null) {
      if (items.length > 0 && cleanedName.length > 60) {
        break;
      }
      continue;
    }

    consecutiveBlankRows = 0;

    items.push({
      no: items.length + 1,
      name: cleanedName,
      qty: parsedQty ?? 1,
      unitPriceText: priceCol ? parseUnitPriceText(rawPrice) : '',
    });
  }

  if (items.length === 0) {
    return null;
  }

  return {
    sheetName,
    hasPriceColumn: Boolean(priceCol),
    items,
  };
}

/**
 * Đọc file Excel (.xlsx) mẫu bộ đồ nghề.
 * Tự dò sheet và hàng tiêu đề có "STT", "Tên thiết bị", "Số lượng" (và tùy chọn "Đơn giá").
 */
export async function parseToolKitTemplateExcel(
  file: File
): Promise<ParsedToolKitExcelResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('File Excel không có trang tính (sheet) nào.');
  }

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const result = parseSheet(sheet, sheetName);
    if (result && result.items.length > 0) {
      return result;
    }
  }

  throw new Error(
    'Không tìm thấy bảng đồ nghề hợp lệ trong file Excel. File cần có hàng tiêu đề chứa các cột "STT", "Tên thiết bị" và "Số lượng".'
  );
}
