import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { CompanySettings, ToolKit, ToolKitCheck } from '../types';
import { loadAndRegisterVietnameseFonts } from './vietnameseFonts';
import { formatDate, formatDateTime, normalizeVietnamese } from './formatters';
import { isMobileOrTabletDevice } from './exportUtils';

export interface ToolKitHandoverPdfOptions {
  kit: ToolKit;
  companyProfile?: CompanySettings | null;
}

export type ToolKitPdfExportResult = 'downloaded' | 'shared' | 'cancelled';

function detectImageFormat(dataUrl: string): 'PNG' | 'JPEG' {
  const lower = dataUrl.trim().toLowerCase();
  if (lower.startsWith('data:image/png')) return 'PNG';
  return 'JPEG';
}

function buildSafeFileName(kit: ToolKit): string {
  const cleanTech = normalizeVietnamese(kit.technicianName || 'KTV')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'KTV';
  const datePart = (kit.issuedAt || '').replace(/[^0-9-]/g, '') || 'ban_giao';
  return `Bien_ban_ban_giao_do_nghe_${cleanTech}_${datePart}.pdf`;
}

/**
 * Tạo PDF Biên bản bàn giao đồ nghề cá nhân (khổ A4 dọc, tiếng Việt chuẩn BeVietnamPro).
 * TUYỆT ĐỐI KHÔNG IN ĐƠN GIÁ HOẶC TỔNG TIỀN.
 */
export async function buildToolKitHandoverPdfDoc(
  options: ToolKitHandoverPdfOptions
): Promise<jsPDF> {
  const { kit, companyProfile } = options;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  await loadAndRegisterVietnameseFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 15;
  let y = 14;

  // 1. Header: Logo công ty (nếu có trong companyProfile) + tên công ty cố định theo mẫu
  const fixedCompanyHeader = 'CÔNG TY CỔ PHẦN TẬP ĐOÀN HTD';
  let logoRendered = false;

  if (companyProfile?.logoUrl) {
    try {
      const format = detectImageFormat(companyProfile.logoUrl);
      doc.addImage(companyProfile.logoUrl, format, marginX, y, 16, 16);
      logoRendered = true;
    } catch {
      logoRendered = false;
    }
  }

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);

  if (logoRendered) {
    doc.text(fixedCompanyHeader, marginX + 20, y + 9.5);
    y += 19;
  } else {
    doc.text(fixedCompanyHeader, marginX, y + 6);
    y += 11;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 9;

  // 2. Tiêu đề biên bản
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('BIÊN BẢN BÀN GIAO ĐỒ NGHỀ', pageWidth / 2, y, { align: 'center' });
  y += 9;

  // 3. Mục A: THÔNG TIN CHUNG
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('A. THÔNG TIN CHUNG', marginX, y);
  y += 6;

  const formattedIssuedDate = formatDate(kit.issuedAt);
  const infoLines = [
    `1. Nhân viên bàn giao: ${kit.issuedByName || ''}`,
    `2. Nhân viên nhận: ${kit.technicianName || ''}`,
    `3. Ngày nhận ký biên bản: ${formattedIssuedDate}`,
  ];

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  for (const line of infoLines) {
    const wrapped = doc.splitTextToSize(line, pageWidth - marginX * 2);
    doc.text(wrapped, marginX + 2, y);
    y += wrapped.length * 5.2 + 0.8;
  }

  y += 3;

  // 4. Mục B: THIẾT BỊ (6 cột, KHÔNG có cột giá tiền)
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('B. THIẾT BỊ', marginX, y);
  y += 4;

  const sortedItems = [...(kit.items || [])].sort((a, b) => (a.no || 0) - (b.no || 0));
  const tableHead = [['STT', 'Tên thiết bị', 'Số lượng', 'Tình trạng', 'Ngày nhận', 'Ghi chú']];
  const tableBody = sortedItems.map((item, idx) => [
    String(item.no || idx + 1),
    item.name || '',
    String(item.qty ?? 1),
    item.status || 'Đủ',
    formattedIssuedDate,
    '',
  ]);

  autoTable(doc, {
    startY: y,
    head: tableHead,
    body: tableBody,
    theme: 'grid',
    rowPageBreak: 'avoid',
    showHead: 'everyPage',
    margin: { left: marginX, right: marginX, bottom: 18 },
    styles: {
      font: 'BeVietnamPro',
      fontSize: 8.8,
      cellPadding: { top: 2.4, right: 2.4, bottom: 2.4, left: 2.4 },
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      font: 'BeVietnamPro',
      fontStyle: 'bold',
      fontSize: 8.8,
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      halign: 'center',
      valign: 'middle',
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 12 },
      1: { halign: 'left', cellWidth: 'auto' },
      2: { halign: 'center', cellWidth: 18 },
      3: { halign: 'center', cellWidth: 22 },
      4: { halign: 'center', cellWidth: 24 },
      5: { halign: 'left', cellWidth: 28 },
    },
    didParseCell: (data) => {
      data.cell.styles.font = 'BeVietnamPro';
    },
  });

  let signY = ((doc as any).lastAutoTable?.finalY || y + 20) + 12;

  // 5. Khối chữ ký — luôn giữ trọn vẹn trên cùng 1 trang
  const requiredSignatureHeight = 42;
  if (signY + requiredSignatureHeight > pageHeight - 14) {
    doc.addPage();
    signY = 22;
  }

  const colWidth = (pageWidth - marginX * 2) / 2;
  const leftCenterX = marginX + colWidth / 2;
  const rightCenterX = marginX + colWidth + colWidth / 2;

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('NHÂN VIÊN NHẬN', leftCenterX, signY, { align: 'center' });
  doc.text('NHÂN VIÊN BÀN GIAO', rightCenterX, signY, { align: 'center' });

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('(Ký, ghi rõ họ tên)', leftCenterX, signY + 5, { align: 'center' });
  doc.text('(Ký, ghi rõ họ tên)', rightCenterX, signY + 5, { align: 'center' });

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(kit.technicianName || '', leftCenterX, signY + 30, {
    align: 'center',
    maxWidth: colWidth - 8,
  });
  doc.text(kit.issuedByName || '', rightCenterX, signY + 30, {
    align: 'center',
    maxWidth: colWidth - 8,
  });

  // 6. Số trang ở chân trang
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('Biên bản bàn giao đồ nghề cá nhân', marginX, pageHeight - 8);
    doc.text(`Trang ${i} / ${totalPages}`, pageWidth - marginX, pageHeight - 8, {
      align: 'right',
    });
  }

  return doc;
}

/**
 * Xuất PDF biên bản bàn giao đồ nghề:
 * - Máy tính (hoặc forceDownload=true): tải file trực tiếp
 * - Điện thoại / máy tính bảng: mở Web Share sheet (fallback tải trực tiếp)
 */
export async function exportToolKitHandoverPdf(
  options: ToolKitHandoverPdfOptions,
  exportOpts?: { forceDownload?: boolean }
): Promise<ToolKitPdfExportResult> {
  const doc = await buildToolKitHandoverPdfDoc(options);
  const blob = doc.output('blob');
  const fileName = buildSafeFileName(options.kit);
  const title = `Biên bản bàn giao đồ nghề - ${options.kit.technicianName}`;

  const shouldDirectDownload =
    Boolean(exportOpts?.forceDownload) || !isMobileOrTabletDevice();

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

export interface ToolKitRecallPdfOptions {
  kit: ToolKit;
  receiverName?: string;
  companyProfile?: CompanySettings | null;
}

function buildRecallSafeFileName(kit: ToolKit): string {
  const cleanTech =
    normalizeVietnamese(kit.technicianName || 'KTV')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'KTV';
  const datePart = (kit.returnedAt || '').replace(/[^0-9-]/g, '') || 'thu_hoi';
  return `Bien_ban_thu_hoi_do_nghe_${cleanTech}_${datePart}.pdf`;
}

/**
 * Tạo PDF Biên bản thu hồi đồ nghề cá nhân (khổ A4 dọc, tiếng Việt chuẩn BeVietnamPro).
 * TUYỆT ĐỐI KHÔNG IN ĐƠN GIÁ HOẶC TỔNG TIỀN.
 */
export async function buildToolKitRecallPdfDoc(
  options: ToolKitRecallPdfOptions
): Promise<jsPDF> {
  const { kit, receiverName, companyProfile } = options;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  await loadAndRegisterVietnameseFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 15;
  let y = 14;

  // 1. Header: Logo + tên công ty
  const fixedCompanyHeader = 'CÔNG TY CỔ PHẦN TẬP ĐOÀN HTD';
  let logoRendered = false;

  if (companyProfile?.logoUrl) {
    try {
      const format = detectImageFormat(companyProfile.logoUrl);
      doc.addImage(companyProfile.logoUrl, format, marginX, y, 16, 16);
      logoRendered = true;
    } catch {
      logoRendered = false;
    }
  }

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);

  if (logoRendered) {
    doc.text(fixedCompanyHeader, marginX + 20, y + 9.5);
    y += 19;
  } else {
    doc.text(fixedCompanyHeader, marginX, y + 6);
    y += 11;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 9;

  // 2. Tiêu đề biên bản
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('BIÊN BẢN THU HỒI ĐỒ NGHỀ', pageWidth / 2, y, { align: 'center' });
  y += 9;

  // 3. Mục A: THÔNG TIN CHUNG
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('A. THÔNG TIN CHUNG', marginX, y);
  y += 6;

  const effectiveReceiver = (receiverName || kit.returnedByName || '').trim();
  const formattedReturnDate = formatDate(kit.returnedAt || kit.updatedAt);
  const infoLines = [
    `1. Nhân viên thu hồi: ${effectiveReceiver}`,
    `2. Nhân viên trả: ${kit.technicianName || ''}`,
    `3. Ngày thu hồi: ${formattedReturnDate}`,
  ];

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  for (const line of infoLines) {
    const wrapped = doc.splitTextToSize(line, pageWidth - marginX * 2);
    doc.text(wrapped, marginX + 2, y);
    y += wrapped.length * 5.2 + 0.8;
  }

  y += 3;

  // 4. Mục B: THIẾT BỊ (5 cột: STT, Tên thiết bị, Số lượng, Tình trạng, Ghi chú — KHÔNG có giá)
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('B. THIẾT BỊ', marginX, y);
  y += 4;

  const sortedItems = [...(kit.items || [])].sort((a, b) => (a.no || 0) - (b.no || 0));
  const tableHead = [['STT', 'Tên thiết bị', 'Số lượng', 'Tình trạng', 'Ghi chú']];
  const tableBody = sortedItems.map((item, idx) => [
    String(item.no || idx + 1),
    item.name || '',
    String(item.qty ?? 1),
    item.status || 'Đủ',
    item.note || '',
  ]);

  autoTable(doc, {
    startY: y,
    head: tableHead,
    body: tableBody,
    theme: 'grid',
    rowPageBreak: 'avoid',
    showHead: 'everyPage',
    margin: { left: marginX, right: marginX, bottom: 18 },
    styles: {
      font: 'BeVietnamPro',
      fontSize: 8.8,
      cellPadding: { top: 2.4, right: 2.4, bottom: 2.4, left: 2.4 },
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      font: 'BeVietnamPro',
      fontStyle: 'bold',
      fontSize: 8.8,
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      halign: 'center',
      valign: 'middle',
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 12 },
      1: { halign: 'left', cellWidth: 'auto' },
      2: { halign: 'center', cellWidth: 20 },
      3: { halign: 'center', cellWidth: 24 },
      4: { halign: 'left', cellWidth: 42 },
    },
    didParseCell: (data) => {
      data.cell.styles.font = 'BeVietnamPro';
    },
  });

  let signY = ((doc as any).lastAutoTable?.finalY || y + 20) + 12;

  // 5. Khối chữ ký — giữ trọn vẹn trên cùng 1 trang
  const requiredSignatureHeight = 42;
  if (signY + requiredSignatureHeight > pageHeight - 14) {
    doc.addPage();
    signY = 22;
  }

  const colWidth = (pageWidth - marginX * 2) / 2;
  const leftCenterX = marginX + colWidth / 2;
  const rightCenterX = marginX + colWidth + colWidth / 2;

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('NHÂN VIÊN TRẢ', leftCenterX, signY, { align: 'center' });
  doc.text('NHÂN VIÊN THU HỒI', rightCenterX, signY, { align: 'center' });

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('(Ký, ghi rõ họ tên)', leftCenterX, signY + 5, { align: 'center' });
  doc.text('(Ký, ghi rõ họ tên)', rightCenterX, signY + 5, { align: 'center' });

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(kit.technicianName || '', leftCenterX, signY + 30, {
    align: 'center',
    maxWidth: colWidth - 8,
  });
  doc.text(effectiveReceiver, rightCenterX, signY + 30, {
    align: 'center',
    maxWidth: colWidth - 8,
  });

  // 6. Số trang ở chân trang
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('Biên bản thu hồi đồ nghề cá nhân', marginX, pageHeight - 8);
    doc.text(`Trang ${i} / ${totalPages}`, pageWidth - marginX, pageHeight - 8, {
      align: 'right',
    });
  }

  return doc;
}

/**
 * Xuất PDF biên bản thu hồi đồ nghề.
 */
export async function exportToolKitRecallPdf(
  options: ToolKitRecallPdfOptions,
  exportOpts?: { forceDownload?: boolean }
): Promise<ToolKitPdfExportResult> {
  const doc = await buildToolKitRecallPdfDoc(options);
  const blob = doc.output('blob');
  const fileName = buildRecallSafeFileName(options.kit);
  const title = `Biên bản thu hồi đồ nghề - ${options.kit.technicianName}`;

  const shouldDirectDownload =
    Boolean(exportOpts?.forceDownload) || !isMobileOrTabletDevice();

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

export interface ToolKitCheckPdfOptions {
  check: ToolKitCheck;
  companyProfile?: CompanySettings | null;
}

function buildCheckSafeFileName(check: ToolKitCheck): string {
  const cleanTech =
    normalizeVietnamese(check.technicianName || 'KTV')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 32) || 'KTV';
  const cleanPeriod = (check.periodId || 'kiem_ke').replace(/[^A-Za-z0-9_-]+/g, '_');
  return `Bien_ban_kiem_ke_do_nghe_${cleanPeriod}_${cleanTech}.pdf`;
}

/**
 * Tạo PDF Biên bản kiểm kê đồ nghề (khổ A4 dọc, tiếng Việt chuẩn BeVietnamPro).
 * - TUYỆT ĐỐI KHÔNG IN ĐƠN GIÁ HOẶC TỔNG TIỀN.
 * - Nếu là đợt chạy thử (isTrial === true) in rõ "BẢN CHẠY THỬ".
 */
export async function buildToolKitCheckPdfDoc(
  options: ToolKitCheckPdfOptions
): Promise<jsPDF> {
  const { check, companyProfile } = options;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  await loadAndRegisterVietnameseFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 15;
  let y = 14;

  // 1. Header: Logo + tên công ty
  const fixedCompanyHeader = 'CÔNG TY CỔ PHẦN TẬP ĐOÀN HTD';
  let logoRendered = false;

  if (companyProfile?.logoUrl) {
    try {
      const format = detectImageFormat(companyProfile.logoUrl);
      doc.addImage(companyProfile.logoUrl, format, marginX, y, 16, 16);
      logoRendered = true;
    } catch {
      logoRendered = false;
    }
  }

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);

  if (logoRendered) {
    doc.text(fixedCompanyHeader, marginX + 20, y + 9.5);
    y += 19;
  } else {
    doc.text(fixedCompanyHeader, marginX, y + 6);
    y += 11;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 9;

  // 2. Tiêu đề biên bản (+ BẢN CHẠY THỬ nếu isTrial)
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text('BIÊN BẢN KIỂM KÊ ĐỒ NGHỀ', pageWidth / 2, y, { align: 'center' });
  y += 6.5;

  if (check.isTrial) {
    doc.setFont('BeVietnamPro', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(185, 28, 28);
    doc.text('BẢN CHẠY THỬ', pageWidth / 2, y, { align: 'center' });
    y += 7;
  } else {
    y += 2.5;
  }

  // 3. Mục A: THÔNG TIN CHUNG
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('A. THÔNG TIN CHUNG', marginX, y);
  y += 6;

  const submittedText = check.submittedAt ? formatDateTime(check.submittedAt) : '';
  const windowText =
    check.windowStart && check.windowEnd
      ? ` (${formatDate(check.windowStart)} - ${formatDate(check.windowEnd)})`
      : '';
  const infoLines = [
    `1. Kỳ kiểm kê: ${check.periodLabel || check.periodId}${windowText}`,
    `2. Nhân viên được kiểm kê: ${check.technicianName || ''}`,
    `3. Ngày nộp: ${submittedText}`,
    `4. Người xác nhận: ${check.confirmedByName || ''}`,
  ];

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  for (const line of infoLines) {
    const wrapped = doc.splitTextToSize(line, pageWidth - marginX * 2);
    doc.text(wrapped, marginX + 2, y);
    y += wrapped.length * 5.2 + 0.8;
  }

  y += 3;

  // 4. Mục B: THIẾT BỊ (5 cột: STT, Tên thiết bị, Số lượng, Tình trạng, Ghi chú — KHÔNG giá)
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('B. THIẾT BỊ', marginX, y);
  y += 4;

  const sortedResults = [...(check.results || [])].sort(
    (a, b) => (a.no || 0) - (b.no || 0)
  );
  const tableHead = [['STT', 'Tên thiết bị', 'Số lượng', 'Tình trạng', 'Ghi chú']];
  const tableBody = sortedResults.map((item, idx) => [
    String(item.no || idx + 1),
    item.name || '',
    String(item.qty ?? 1),
    item.state || 'Đủ',
    item.note || '',
  ]);

  autoTable(doc, {
    startY: y,
    head: tableHead,
    body: tableBody,
    theme: 'grid',
    rowPageBreak: 'avoid',
    showHead: 'everyPage',
    margin: { left: marginX, right: marginX, bottom: 18 },
    styles: {
      font: 'BeVietnamPro',
      fontSize: 8.8,
      cellPadding: { top: 2.4, right: 2.4, bottom: 2.4, left: 2.4 },
      textColor: [15, 23, 42],
      lineColor: [148, 163, 184],
      lineWidth: 0.2,
      valign: 'middle',
      overflow: 'linebreak',
    },
    headStyles: {
      font: 'BeVietnamPro',
      fontStyle: 'bold',
      fontSize: 8.8,
      fillColor: [30, 41, 59],
      textColor: [255, 255, 255],
      halign: 'center',
      valign: 'middle',
    },
    columnStyles: {
      0: { halign: 'center', cellWidth: 12 },
      1: { halign: 'left', cellWidth: 'auto' },
      2: { halign: 'center', cellWidth: 20 },
      3: { halign: 'center', cellWidth: 24 },
      4: { halign: 'left', cellWidth: 44 },
    },
    didParseCell: (data) => {
      data.cell.styles.font = 'BeVietnamPro';
    },
  });

  let afterTableY = ((doc as any).lastAutoTable?.finalY || y + 20) + 7;

  // 5. Ghi chú chung
  const overallNoteText = (check.overallNote || '').trim() || 'Không có';
  const wrappedOverallNote = doc.splitTextToSize(
    `Ghi chú chung: ${overallNoteText}`,
    pageWidth - marginX * 2
  );
  const noteHeight = wrappedOverallNote.length * 5 + 4;
  if (afterTableY + noteHeight > pageHeight - 18) {
    doc.addPage();
    afterTableY = 20;
  }
  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text(wrappedOverallNote, marginX, afterTableY);
  let signY = afterTableY + wrappedOverallNote.length * 5 + 10;

  // 6. Khối chữ ký (2 ô) — giữ trọn vẹn trên cùng 1 trang
  const requiredSignatureHeight = 42;
  if (signY + requiredSignatureHeight > pageHeight - 14) {
    doc.addPage();
    signY = 22;
  }

  const colWidth = (pageWidth - marginX * 2) / 2;
  const leftCenterX = marginX + colWidth / 2;
  const rightCenterX = marginX + colWidth + colWidth / 2;

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text('NHÂN VIÊN ĐƯỢC KIỂM KÊ', leftCenterX, signY, { align: 'center' });
  doc.text('NGƯỜI XÁC NHẬN', rightCenterX, signY, { align: 'center' });

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text('(Ký, ghi rõ họ tên)', leftCenterX, signY + 5, { align: 'center' });
  doc.text('(Ký, ghi rõ họ tên)', rightCenterX, signY + 5, { align: 'center' });

  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(check.technicianName || '', leftCenterX, signY + 30, {
    align: 'center',
    maxWidth: colWidth - 8,
  });
  doc.text(check.confirmedByName || '', rightCenterX, signY + 30, {
    align: 'center',
    maxWidth: colWidth - 8,
  });

  // 7. Số trang ở chân trang
  const totalPages = doc.getNumberOfPages();
  const footerLabel = check.isTrial
    ? 'Biên bản kiểm kê đồ nghề cá nhân (BẢN CHẠY THỬ)'
    : 'Biên bản kiểm kê đồ nghề cá nhân';
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text(footerLabel, marginX, pageHeight - 8);
    doc.text(`Trang ${i} / ${totalPages}`, pageWidth - marginX, pageHeight - 8, {
      align: 'right',
    });
  }

  return doc;
}

/**
 * Xuất PDF Biên bản kiểm kê đồ nghề.
 */
export async function exportToolKitCheckPdf(
  options: ToolKitCheckPdfOptions,
  exportOpts?: { forceDownload?: boolean }
): Promise<ToolKitPdfExportResult> {
  const doc = await buildToolKitCheckPdfDoc(options);
  const blob = doc.output('blob');
  const fileName = buildCheckSafeFileName(options.check);
  const title = `Biên bản kiểm kê đồ nghề - ${options.check.technicianName}`;

  const shouldDirectDownload =
    Boolean(exportOpts?.forceDownload) || !isMobileOrTabletDevice();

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

