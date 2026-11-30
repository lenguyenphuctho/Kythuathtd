import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  CompanySettings,
  CsvcMilestone,
  CsvcPhoto,
  CsvcProject,
  WorkOrder,
} from '../types';
import { loadAndRegisterVietnameseFonts } from './vietnameseFonts';
import { formatDate, normalizeVietnamese } from './formatters';
import { isMobileOrTabletDevice } from './exportUtils';
import { computeCsvcProgress, isCsvcProjectOverdue } from '../services/csvcService';

export interface CsvcProjectPdfOptions {
  project: CsvcProject;
  milestones: CsvcMilestone[];
  photos: CsvcPhoto[];
  linkedOrders: WorkOrder[];
  companyProfile?: CompanySettings | null;
}

export type CsvcPdfExportResult = 'downloaded' | 'shared' | 'cancelled';

function detectImageFormat(dataUrl: string): 'PNG' | 'JPEG' {
  const lower = dataUrl.trim().toLowerCase();
  if (lower.startsWith('data:image/png')) return 'PNG';
  return 'JPEG';
}

function buildSafePdfFileName(project: CsvcProject): string {
  const cleanTitle =
    normalizeVietnamese(project.title || 'Du_an_CSVC')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 36) || 'Du_an_CSVC';
  const datePart = (project.plannedEnd || '').replace(/[^0-9-]/g, '') || 'bao_cao';
  return `Bao_cao_du_an_CSVC_${cleanTitle}_${datePart}.pdf`;
}

/**
 * Xuất PDF "BÁO CÁO DỰ ÁN CƠ SỞ VẬT CHẤT" (A4 dọc, BeVietnamPro, không chứa giá/chi phí).
 */
export async function buildCsvcProjectPdfDoc(
  options: CsvcProjectPdfOptions
): Promise<jsPDF> {
  const { project, milestones, photos, linkedOrders, companyProfile } = options;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  await loadAndRegisterVietnameseFonts(doc);

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let y = 13;

  // 1. Header công ty
  const companyName =
    (companyProfile?.companyName || '').trim() || 'CÔNG TY CỔ PHẦN TẬP ĐOÀN HTD';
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
    doc.text(companyName, marginX + 20, y + 6.5);
    const subParts = [companyProfile?.address, companyProfile?.phone]
      .filter(Boolean)
      .join(' • ');
    if (subParts) {
      doc.setFont('BeVietnamPro', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(subParts, marginX + 20, y + 12, { maxWidth: contentWidth - 22 });
    }
    y += 19;
  } else {
    doc.text(companyName, marginX, y + 6);
    y += 10;
  }

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.4);
  doc.line(marginX, y, pageWidth - marginX, y);
  y += 8;

  // 2. Tiêu đề báo cáo
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(14.5);
  doc.setTextColor(15, 23, 42);
  doc.text('BÁO CÁO DỰ ÁN CƠ SỞ VẬT CHẤT', pageWidth / 2, y, { align: 'center' });
  y += 8;

  // 3. A. THÔNG TIN CHUNG
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('A. THÔNG TIN CHUNG', marginX, y);
  y += 5.5;

  const progress = computeCsvcProgress(milestones);
  const progressText =
    progress.percent === null
      ? 'Chưa có mốc'
      : `${progress.completed}/${progress.total} mốc (${progress.percent}%)`;
  const overdueText = isCsvcProjectOverdue(project) ? ' — Trễ tiến độ' : '';
  const assigneesText =
    project.assigneeNames && project.assigneeNames.length > 0
      ? project.assigneeNames.join(', ')
      : 'Chưa phân công';

  const infoLines = [
    `1. Tên dự án: ${project.title}`,
    `2. Cửa hàng / Cơ sở: ${project.locationName}`,
    `3. Kỹ thuật viên phụ trách: ${assigneesText}`,
    `4. Thời gian dự kiến: ${formatDate(project.plannedStart)} → ${formatDate(project.plannedEnd)}${
      project.actualEnd ? ` (Hoàn thành thực tế: ${formatDate(project.actualEnd)})` : ''
    }`,
    `5. Trạng thái: ${project.status}${overdueText} | Tiến độ: ${progressText}`,
  ];
  if (project.description?.trim()) {
    infoLines.push(`6. Mô tả dự án: ${project.description.trim()}`);
  }

  doc.setFont('BeVietnamPro', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  for (const line of infoLines) {
    const wrapped = doc.splitTextToSize(line, contentWidth - 2);
    if (y + wrapped.length * 4.8 > pageHeight - 16) {
      doc.addPage();
      y = 16;
    }
    doc.text(wrapped, marginX + 2, y);
    y += wrapped.length * 4.8 + 0.8;
  }

  y += 3;

  // 4. B. DANH SÁCH MỐC CÔNG VIỆC
  if (y + 20 > pageHeight - 16) {
    doc.addPage();
    y = 16;
  }
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('B. DANH SÁCH MỐC CÔNG VIỆC', marginX, y);
  y += 3.5;

  const sortedMilestones = [...milestones].sort((a, b) => {
    if (a.order !== b.order) return a.order - b.order;
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });

  if (sortedMilestones.length === 0) {
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Chưa có mốc công việc nào.', marginX + 2, y + 4);
    y += 10;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['STT', 'Mốc công việc', 'Hạn hoàn thành', 'Trạng thái', 'Ghi chú']],
      body: sortedMilestones.map((m, idx) => [
        String(idx + 1),
        m.title || '',
        formatDate(m.dueDate),
        m.status || 'Chưa làm',
        m.note || '',
      ]),
      theme: 'grid',
      rowPageBreak: 'avoid',
      showHead: 'everyPage',
      margin: { left: marginX, right: marginX, bottom: 16 },
      styles: {
        font: 'BeVietnamPro',
        fontSize: 8.6,
        cellPadding: { top: 2.2, right: 2.2, bottom: 2.2, left: 2.2 },
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2,
        valign: 'middle',
        overflow: 'linebreak',
      },
      headStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fontSize: 8.6,
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        halign: 'center',
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 11 },
        1: { halign: 'left', cellWidth: 'auto' },
        2: { halign: 'center', cellWidth: 26 },
        3: { halign: 'center', cellWidth: 26 },
        4: { halign: 'left', cellWidth: 42 },
      },
      didParseCell: (data) => {
        data.cell.styles.font = 'BeVietnamPro';
      },
    });
    y = ((doc as any).lastAutoTable?.finalY || y + 18) + 7;
  }

  // 5. C. CÔNG VIỆC LIÊN QUAN
  if (y + 20 > pageHeight - 16) {
    doc.addPage();
    y = 16;
  }
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('C. CÔNG VIỆC LIÊN QUAN', marginX, y);
  y += 3.5;

  if (linkedOrders.length === 0) {
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Không có công việc liên quan.', marginX + 2, y + 4);
    y += 10;
  } else {
    autoTable(doc, {
      startY: y,
      head: [['STT', 'Mã CV', 'Tiêu đề công việc', 'Trạng thái', 'Hạn xử lý']],
      body: linkedOrders.map((wo, idx) => [
        String(idx + 1),
        wo.code || wo.id,
        wo.title || '',
        wo.status || '',
        wo.dueDate ? formatDate(wo.dueDate) : '—',
      ]),
      theme: 'grid',
      rowPageBreak: 'avoid',
      showHead: 'everyPage',
      margin: { left: marginX, right: marginX, bottom: 16 },
      styles: {
        font: 'BeVietnamPro',
        fontSize: 8.6,
        cellPadding: { top: 2.2, right: 2.2, bottom: 2.2, left: 2.2 },
        textColor: [15, 23, 42],
        lineColor: [148, 163, 184],
        lineWidth: 0.2,
        valign: 'middle',
        overflow: 'linebreak',
      },
      headStyles: {
        font: 'BeVietnamPro',
        fontStyle: 'bold',
        fontSize: 8.6,
        fillColor: [30, 41, 59],
        textColor: [255, 255, 255],
        halign: 'center',
      },
      columnStyles: {
        0: { halign: 'center', cellWidth: 11 },
        1: { halign: 'center', cellWidth: 26 },
        2: { halign: 'left', cellWidth: 'auto' },
        3: { halign: 'center', cellWidth: 28 },
        4: { halign: 'center', cellWidth: 24 },
      },
      didParseCell: (data) => {
        data.cell.styles.font = 'BeVietnamPro';
      },
    });
    y = ((doc as any).lastAutoTable?.finalY || y + 18) + 7;
  }

  // 6. D. ẢNH TRƯỚC / SAU THEO TỪNG MỐC (thumbnail nhỏ)
  if (y + 22 > pageHeight - 16) {
    doc.addPage();
    y = 16;
  }
  doc.setFont('BeVietnamPro', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('D. HÌNH ẢNH TRƯỚC / SAU THEO MỐC', marginX, y);
  y += 6;

  if (sortedMilestones.length === 0) {
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    doc.text('Chưa có dữ liệu hình ảnh.', marginX + 2, y);
  } else {
    const thumbW = 40;
    const thumbH = 29;
    const thumbGap = 4;

    const renderPhaseStrip = (phaseTitle: string, list: CsvcPhoto[]) => {
      if (list.length === 0) return;
      if (y + thumbH + 9 > pageHeight - 15) {
        doc.addPage();
        y = 16;
      }
      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.text(phaseTitle, marginX + 2, y);
      y += 2.5;

      let x = marginX + 2;
      for (const p of list.slice(0, 4)) {
        const src = p.thumb || p.imageData;
        if (src) {
          try {
            doc.addImage(src, detectImageFormat(src), x, y, thumbW, thumbH);
            doc.setDrawColor(203, 213, 225);
            doc.setLineWidth(0.2);
            doc.rect(x, y, thumbW, thumbH);
          } catch {
            // Bỏ qua ảnh lỗi định dạng
          }
        }
        x += thumbW + thumbGap;
      }
      y += thumbH + 4;
    };

    for (let idx = 0; idx < sortedMilestones.length; idx++) {
      const m = sortedMilestones[idx];
      const mPhotos = photos.filter((p) => p.milestoneId === m.id);
      const beforePhotos = mPhotos.filter((p) => p.phase === 'before');
      const afterPhotos = mPhotos.filter((p) => p.phase === 'after');

      if (y + 14 > pageHeight - 16) {
        doc.addPage();
        y = 16;
      }

      doc.setFont('BeVietnamPro', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      const heading = `${idx + 1}. ${m.title} (${m.status})`;
      const wrappedHeading = doc.splitTextToSize(heading, contentWidth);
      doc.text(wrappedHeading, marginX, y);
      y += wrappedHeading.length * 4.5 + 1.5;

      if (beforePhotos.length === 0 && afterPhotos.length === 0) {
        doc.setFont('BeVietnamPro', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(148, 163, 184);
        doc.text('Chưa có ảnh trước / sau.', marginX + 2, y);
        y += 5.5;
      } else {
        renderPhaseStrip(`Ảnh Trước (${beforePhotos.length}):`, beforePhotos);
        renderPhaseStrip(`Ảnh Sau (${afterPhotos.length}):`, afterPhotos);
      }
    }
  }

  // 7. Số trang chân trang
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setFont('BeVietnamPro', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('Báo cáo dự án Cơ sở vật chất', marginX, pageHeight - 8);
    doc.text(`Trang ${i} / ${totalPages}`, pageWidth - marginX, pageHeight - 8, {
      align: 'right',
    });
  }

  return doc;
}

export async function exportCsvcProjectPdf(
  options: CsvcProjectPdfOptions,
  exportOpts?: { forceDownload?: boolean }
): Promise<CsvcPdfExportResult> {
  const doc = await buildCsvcProjectPdfDoc(options);
  const blob = doc.output('blob');
  const fileName = buildSafePdfFileName(options.project);
  const title = `Báo cáo dự án CSVC - ${options.project.title}`;

  const shouldDirectDownload =
    Boolean(exportOpts?.forceDownload) || !isMobileOrTabletDevice();

  if (!shouldDirectDownload && typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function') {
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
      console.warn('Web Share failed, fallback direct download:', shareErr);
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
