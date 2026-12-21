import { jsPDF } from 'jspdf';
import autoTable, { type UserOptions } from 'jspdf-autotable';
import type {
  ClassSection,
  FeeInvoice,
  GradeRecord,
  Institute,
  PayrollRecord,
  StudentRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
} from '../types/school';
import {
  type PdfDesignSettings,
  type RgbTuple,
  hexToRgb,
  mixRgb,
  resolveEffectivePdfDesign,
} from '../types/pdfTheme';
import { computeStudentGpaSummary, formatCurrency } from '../utils/grading';

const WHITE_RGB: RgbTuple = [255, 255, 255];
const INK_RGB: RgbTuple = [30, 41, 59];
const MUTED_RGB: RgbTuple = [82, 96, 113];

interface PdfThemePalette {
  settings: PdfDesignSettings;
  primary: RgbTuple;
  secondary: RgbTuple;
  accent: RgbTuple;
  tint: RgbTuple;
  headerText: RgbTuple;
  softRow: RgbTuple;
  border: RgbTuple;
  isPro: boolean;
  font: PdfDesignSettings['fontFamily'];
}

function getTheme(override?: Partial<PdfDesignSettings> | null): PdfThemePalette {
  const settings = resolveEffectivePdfDesign(override);
  const primary = hexToRgb(settings.primaryColor, [27, 67, 50]);
  const secondary = hexToRgb(settings.secondaryColor, [45, 106, 79]);
  const accent = hexToRgb(settings.accentColor, [217, 119, 6]);
  const tint = hexToRgb(settings.tintColor, [243, 239, 230]);
  const headerText = hexToRgb(settings.headerTextColor, [250, 248, 244]);
  const softRow = mixRgb(tint, WHITE_RGB, 0.45);
  const border = mixRgb(primary, WHITE_RGB, 0.78);
  return {
    settings,
    primary,
    secondary,
    accent,
    tint,
    headerText,
    softRow,
    border,
    isPro: settings.mode === 'pro',
    font: settings.fontFamily,
  };
}

function drawMultiColorRibbon(
  doc: jsPDF,
  x: number,
  y: number,
  width: number,
  height: number,
  theme: PdfThemePalette
): void {
  const third = width / 3;
  doc.setFillColor(...theme.primary);
  doc.rect(x, y, third + 0.5, height, 'F');
  doc.setFillColor(...theme.secondary);
  doc.rect(x + third, y, third + 0.5, height, 'F');
  doc.setFillColor(...theme.accent);
  doc.rect(x + third * 2, y, third + 0.5, height, 'F');
}

function drawWatermark(doc: jsPDF, theme: PdfThemePalette): void {
  if (!theme.isPro || !theme.settings.showWatermark) return;
  const text = theme.settings.watermarkText.trim();
  if (!text) return;

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const faint = mixRgb(theme.primary, WHITE_RGB, 0.9);
  doc.saveGraphicsState();
  doc.setTextColor(...faint);
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(46);
  doc.text(text.toUpperCase(), pageW / 2, pageH / 2 + 12, {
    align: 'center',
    angle: 35,
  });
  doc.restoreGraphicsState();
}

function drawHeader(params: {
  doc: jsPDF;
  theme: PdfThemePalette;
  title: string;
  subtitle: string;
  metaLine?: string;
  marginX: number;
  compact?: boolean;
}): number {
  const { doc, theme, title, subtitle, metaLine, marginX, compact } = params;
  const pageW = doc.internal.pageSize.getWidth();
  const { layout, showCornerShapes, multiColorRibbon, headerBadgeText, showHeaderDate } =
    theme.settings;

  const dateSuffix = showHeaderDate && !compact ? new Date().toLocaleDateString() : '';
  const finalSubtitle =
    theme.isPro && theme.settings.customHeaderTagline.trim()
      ? `${theme.settings.customHeaderTagline.trim()}  ·  ${subtitle}`
      : subtitle;

  // Watermark drawn behind content on first page
  drawWatermark(doc, theme);

  // Outer executive frame
  if (theme.isPro && layout === 'executive') {
    doc.setDrawColor(...theme.primary);
    doc.setLineWidth(1.5);
    doc.rect(14, 14, pageW - 28, doc.internal.pageSize.getHeight() - 28);
    doc.setDrawColor(...theme.accent);
    doc.setLineWidth(0.6);
    doc.rect(18, 18, pageW - 36, doc.internal.pageSize.getHeight() - 36);
  }

  const headerH = compact ? 74 : layout === 'bold-ribbon' ? 104 : 88;

  if (!theme.isPro || layout === 'classic') {
    doc.setFillColor(...theme.primary);
    doc.rect(0, 0, pageW, headerH, 'F');

    if (theme.isPro && showCornerShapes) {
      doc.setFillColor(...theme.secondary);
      doc.triangle(pageW - 140, 0, pageW, 0, pageW, headerH, 'F');
      doc.setFillColor(...theme.accent);
      doc.triangle(pageW - 56, 0, pageW, 0, pageW, headerH * 0.65, 'F');
    }

    if (theme.isPro && multiColorRibbon) {
      drawMultiColorRibbon(doc, 0, headerH, pageW, 5, theme);
    }

    doc.setTextColor(...theme.headerText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 14 : 18);
    doc.text(title, marginX, compact ? 33 : 38, { maxWidth: pageW - marginX * 2 - 90 });

    doc.setFont(theme.font, 'normal');
    doc.setFontSize(compact ? 8.5 : 9.5);
    doc.text(finalSubtitle, marginX, compact ? 52 : 57, { maxWidth: pageW - marginX * 2 - 90 });
    if (metaLine && !compact) {
      doc.setFontSize(8.5);
      doc.text(metaLine, marginX, 72, { maxWidth: pageW - marginX * 2 - 90 });
    }
  } else if (layout === 'modern-split') {
    const splitX = Math.round(pageW * 0.68);
    doc.setFillColor(...theme.primary);
    doc.rect(0, 0, splitX, headerH, 'F');
    doc.setFillColor(...theme.secondary);
    doc.rect(splitX, 0, pageW - splitX, headerH, 'F');
    doc.setFillColor(...theme.accent);
    doc.rect(splitX - 3, 0, 6, headerH, 'F');

    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, 0, headerH, pageW, 4, theme);
    }

    doc.setTextColor(...theme.headerText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 13 : 17);
    doc.text(title, marginX, compact ? 33 : 38, { maxWidth: splitX - marginX - 18 });
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(compact ? 8 : 9);
    doc.text(finalSubtitle, marginX, compact ? 52 : 58, { maxWidth: splitX - marginX - 18 });
    if (metaLine && !compact) {
      doc.setFontSize(8.2);
      doc.text(metaLine, marginX, 74, { maxWidth: splitX - marginX - 18 });
    }

    // Right panel info
    doc.setTextColor(...theme.headerText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(9);
    if (headerBadgeText.trim()) {
      doc.text(headerBadgeText.trim().toUpperCase(), pageW - marginX, compact ? 34 : 40, {
        align: 'right',
      });
    }
    if (dateSuffix) {
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(8.5);
      doc.text(`Issued ${dateSuffix}`, pageW - marginX, compact ? 52 : 58, { align: 'right' });
    }
  } else if (layout === 'executive') {
    doc.setFillColor(...theme.primary);
    doc.rect(18, 18, pageW - 36, headerH - 12, 'F');
    doc.setFillColor(...theme.accent);
    doc.rect(18, 18, 10, headerH - 12, 'F');

    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, 18, 18 + headerH - 12, pageW - 36, 4, theme);
    }

    doc.setTextColor(...theme.headerText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 13 : 17);
    doc.text(title, marginX + 6, compact ? 46 : 51, { maxWidth: pageW - marginX * 2 - 105 });
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(compact ? 8 : 9);
    doc.text(finalSubtitle, marginX + 6, compact ? 64 : 69, { maxWidth: pageW - marginX * 2 - 105 });
    if (metaLine && !compact) {
      doc.setFontSize(8.3);
      doc.text(metaLine, marginX + 6, 83, { maxWidth: pageW - marginX * 2 - 105 });
    }
  } else if (layout === 'bold-ribbon') {
    doc.setFillColor(...theme.primary);
    doc.rect(0, 0, pageW, headerH, 'F');
    doc.setFillColor(...theme.secondary);
    doc.rect(0, headerH - 22, pageW, 22, 'F');
    if (showCornerShapes) {
      doc.setFillColor(...theme.accent);
      doc.circle(pageW - 38, 28, 48, 'F');
      doc.setFillColor(...mixRgb(theme.secondary, theme.primary, 0.4));
      doc.circle(pageW - 16, headerH - 12, 34, 'F');
    }
    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, 0, headerH, pageW, 6, theme);
    }

    doc.setTextColor(...theme.headerText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 14 : 20);
    doc.text(title, marginX, compact ? 36 : 44, { maxWidth: pageW - marginX * 2 - 110 });
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(compact ? 8.5 : 9.5);
    doc.text(finalSubtitle, marginX, compact ? 54 : 64, { maxWidth: pageW - marginX * 2 - 110 });
    if (metaLine && !compact) {
      doc.setFontSize(8.8);
      doc.text(metaLine, marginX, headerH - 7, { maxWidth: pageW - marginX * 2 - 100 });
    }
  } else {
    // Minimal Editorial
    doc.setFillColor(...WHITE_RGB);
    doc.rect(0, 0, pageW, headerH, 'F');
    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, marginX, 18, pageW - marginX * 2, 4, theme);
    } else {
      doc.setFillColor(...theme.primary);
      doc.rect(marginX, 18, pageW - marginX * 2, 3, 'F');
    }
    doc.setFillColor(...theme.accent);
    doc.rect(marginX, headerH - 4, 68, 2.5, 'F');
    doc.setDrawColor(...theme.border);
    doc.setLineWidth(0.6);
    doc.line(marginX, headerH - 2, pageW - marginX, headerH - 2);

    doc.setTextColor(...theme.primary);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 14 : 19);
    doc.text(title, marginX, compact ? 42 : 48, { maxWidth: pageW - marginX * 2 - 90 });

    doc.setTextColor(...MUTED_RGB);
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(compact ? 8.5 : 9.5);
    doc.text(finalSubtitle, marginX, compact ? 57 : 64, { maxWidth: pageW - marginX * 2 - 90 });
    if (metaLine && !compact) {
      doc.setTextColor(...theme.secondary);
      doc.setFontSize(8.5);
      doc.text(metaLine, marginX, 78, { maxWidth: pageW - marginX * 2 - 90 });
    }
  }

  // Optional badge pill (except modern-split where it's right-panel text)
  if (theme.isPro && headerBadgeText.trim() && layout !== 'modern-split' && !compact) {
    const label = headerBadgeText.trim().toUpperCase();
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(7.5);
    const pillW = Math.max(54, doc.getTextWidth(label) + 18);
    const pillX = pageW - marginX - pillW;
    const pillY = layout === 'executive' ? 32 : 24;
    doc.setFillColor(...(layout === 'minimal' ? theme.primary : theme.accent));
    doc.roundedRect(pillX, pillY, pillW, 18, 9, 9, 'F');
    doc.setTextColor(...WHITE_RGB);
    doc.text(label, pillX + pillW / 2, pillY + 12, { align: 'center' });
    if (dateSuffix) {
      doc.setTextColor(...(layout === 'minimal' ? MUTED_RGB : theme.headerText));
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(7.8);
      doc.text(dateSuffix, pageW - marginX, pillY + 32, { align: 'right' });
    }
  } else if (dateSuffix && theme.isPro && layout !== 'modern-split' && !compact) {
    doc.setTextColor(...(layout === 'minimal' ? MUTED_RGB : theme.headerText));
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(8);
    doc.text(dateSuffix, pageW - marginX, layout === 'executive' ? 44 : 38, { align: 'right' });
  }

  return headerH + (theme.isPro && multiColorRibbon ? 18 : 16);
}

function drawSummaryCards(
  doc: jsPDF,
  theme: PdfThemePalette,
  y: number,
  marginX: number,
  items: Array<{ label: string; value: string; tone?: 'primary' | 'secondary' | 'accent' }>
): number {
  const pageW = doc.internal.pageSize.getWidth();
  const availW = pageW - marginX * 2;
  const gap = 10;
  const cardW = (availW - gap * (items.length - 1)) / items.length;
  const cardH = 44;

  items.forEach((item, idx) => {
    const cx = marginX + idx * (cardW + gap);
    const barColor =
      item.tone === 'accent'
        ? theme.accent
        : item.tone === 'secondary'
          ? theme.secondary
          : theme.primary;
    doc.setFillColor(...theme.tint);
    doc.setDrawColor(...theme.border);
    doc.setLineWidth(0.5);
    doc.roundedRect(cx, y, cardW, cardH, 5, 5, 'FD');

    doc.setFillColor(...barColor);
    doc.rect(cx, y, cardW, 3.5, 'F');

    doc.setTextColor(...MUTED_RGB);
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(7.5);
    doc.text(item.label.toUpperCase(), cx + 9, y + 17);

    doc.setTextColor(...barColor);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(12);
    doc.text(item.value, cx + 9, y + 34, { maxWidth: cardW - 18 });
  });

  return y + cardH + 14;
}

function getAutoTableTheme(theme: PdfThemePalette, fontSize = 8.5, cellPadding = 6): Partial<UserOptions> {
  const borderMode = theme.isPro ? theme.settings.borderStyle : 'subtle';
  const lineWidth = borderMode === 'none' ? 0 : borderMode === 'grid' ? 0.6 : 0.35;
  const tableTheme: UserOptions['theme'] =
    borderMode === 'grid' ? 'grid' : borderMode === 'none' ? 'plain' : 'striped';

  return {
    theme: tableTheme,
    styles: {
      font: theme.font,
      fontSize,
      cellPadding,
      textColor: INK_RGB,
      lineColor: theme.border,
      lineWidth,
    },
    headStyles: {
      font: theme.font,
      fillColor: theme.isPro ? theme.primary : [27, 67, 50],
      textColor: theme.headerText,
      fontStyle: 'bold',
      lineColor: theme.isPro ? theme.accent : theme.border,
      lineWidth: theme.isPro ? 0.5 : 0,
    },
    alternateRowStyles: theme.settings.stripedRows
      ? {
          fillColor: theme.softRow,
        }
      : {
          fillColor: WHITE_RGB,
        },
  };
}

function applyFootersToAllPages(
  doc: jsPDF,
  theme: PdfThemePalette,
  institute: Institute,
  marginX: number
): void {
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const customFooter =
    theme.isPro && theme.settings.customFooterText.trim()
      ? theme.settings.customFooterText.trim()
      : `${institute.name}  ·  Generated ${new Date().toLocaleDateString()}`;

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    if (i > 1) {
      drawWatermark(doc, theme);
    }
    if (theme.isPro && theme.settings.multiColorRibbon) {
      drawMultiColorRibbon(doc, marginX, pageH - 30, pageW - marginX * 2, 2.5, theme);
    } else {
      doc.setDrawColor(...theme.border);
      doc.setLineWidth(0.4);
      doc.line(marginX, pageH - 30, pageW - marginX, pageH - 30);
    }
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED_RGB);
    doc.text(customFooter, marginX, pageH - 16, { maxWidth: pageW - marginX * 2 - 80 });
    if (theme.settings.showPageNumbers || !theme.isPro) {
      doc.text(`Page ${i} of ${totalPages}`, pageW - marginX, pageH - 16, { align: 'right' });
    }
  }
}

function drawSignatures(
  doc: jsPDF,
  theme: PdfThemePalette,
  y: number,
  marginX: number,
  leftLabel = 'Class Teacher Signature',
  rightLabel = 'Principal / Registrar'
): void {
  if (!theme.settings.showSignatures && theme.isPro) return;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const lineY = Math.min(pageH - 64, y);
  doc.setDrawColor(...(theme.isPro ? theme.secondary : MUTED_RGB));
  doc.setLineWidth(0.75);
  doc.line(marginX, lineY, marginX + 160, lineY);
  doc.line(pageW - marginX - 160, lineY, pageW - marginX, lineY);

  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(...MUTED_RGB);
  doc.text(leftLabel, marginX, lineY + 13);
  doc.text(rightLabel, pageW - marginX - 160, lineY + 13);
}

function getImageFormat(dataUrl: string): 'JPEG' | 'PNG' | 'WEBP' {
  if (dataUrl.startsWith('data:image/png')) return 'PNG';
  if (dataUrl.startsWith('data:image/webp')) return 'WEBP';
  return 'JPEG';
}

export async function resolveStudentPhotoDataUrl(
  student: Pick<StudentRecord, 'photoUrl' | 'photoKey'>,
  token?: string | null
): Promise<string | undefined> {
  if (student.photoUrl && student.photoUrl.startsWith('data:image/')) {
    return student.photoUrl;
  }
  const blobToDataUrl = (blob: Blob): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Failed to read image blob'));
      reader.readAsDataURL(blob);
    });

  try {
    if (student.photoKey && token) {
      const res = await fetch(`/api/storage/file?key=${encodeURIComponent(student.photoKey)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        return await blobToDataUrl(await res.blob());
      }
    }
    if (student.photoUrl && /^https?:\/\//i.test(student.photoUrl)) {
      const res = await fetch(student.photoUrl);
      if (res.ok) {
        return await blobToDataUrl(await res.blob());
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export function exportStudentReportCardPdf(params: {
  institute: Institute;
  student: StudentRecord;
  classSection?: ClassSection;
  grades: GradeRecord[];
  attendanceRate: number;
  termLabel: string;
  photoDataUrl?: string;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const {
    institute,
    student,
    classSection,
    grades,
    attendanceRate,
    termLabel,
    photoDataUrl,
    designOverride,
  } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const summary = computeStudentGpaSummary(grades);

  let y = drawHeader({
    doc,
    theme,
    title: institute.name,
    subtitle: classSection?.academicYear
      ? `${institute.tagline}  |  Year ${classSection.academicYear}`
      : institute.tagline,
    metaLine: `OFFICIAL REPORT CARD — ${termLabel.toUpperCase()}`,
    marginX: 40,
  });

  // Student info card
  doc.setFillColor(...theme.tint);
  doc.setDrawColor(...theme.border);
  doc.setLineWidth(theme.isPro ? 0.8 : 0);
  doc.roundedRect(40, y, 515, 76, 6, 6, theme.isPro ? 'FD' : 'F');
  if (theme.isPro) {
    doc.setFillColor(...theme.accent);
    doc.rect(40, y, 5, 76, 'F');
  }

  let infoX = 56;
  if (photoDataUrl) {
    try {
      doc.addImage(photoDataUrl, getImageFormat(photoDataUrl), 52, y + 11, 54, 54);
      infoX = 118;
    } catch {
      infoX = 56;
    }
  }

  doc.setTextColor(...INK_RGB);
  doc.setFontSize(11);
  doc.setFont(theme.font, 'bold');
  doc.text(`Student: ${student.fullName}`, infoX, y + 23);
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(9.5);
  doc.text(`Admission No: ${student.admissionNo}`, infoX, y + 41);
  doc.text(`Class & Section: ${classSection?.name || student.section}`, infoX, y + 59);

  doc.setTextColor(...(theme.isPro ? theme.primary : INK_RGB));
  doc.setFont(theme.font, 'bold');
  doc.text(`Cumulative GPA: ${summary.gpa.toFixed(2)} / 4.00`, 356, y + 23);
  doc.setTextColor(...INK_RGB);
  doc.setFont(theme.font, 'normal');
  doc.text(`Average Score: ${summary.averagePercentage}% (${summary.letterGrade})`, 356, y + 41);
  doc.text(`Attendance Rate: ${attendanceRate}%`, 356, y + 59);

  y += 94;

  autoTable(doc, {
    startY: y,
    head: [['Subject', 'Assessment', 'Term', 'Score', 'Percentage', 'Grade', 'GPA', 'Teacher Remarks']],
    body: grades.map((g) => [
      g.subject,
      g.assessmentName,
      g.term,
      `${g.score}/${g.maxScore}`,
      `${g.percentage}%`,
      g.letterGrade,
      g.gpaPoints.toFixed(1),
      g.remarks || '—',
    ]),
    ...getAutoTableTheme(theme, 8.8, 6.5),
    margin: { left: 40, right: 40, bottom: 44 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 420;
  doc.setFontSize(10);
  doc.setTextColor(...(theme.isPro ? theme.primary : INK_RGB));
  doc.setFont(theme.font, 'bold');
  doc.text(`Academic Standing: ${summary.standing}`, 40, finalY + 28);

  drawSignatures(doc, theme, finalY + 86, 40);
  applyFootersToAllPages(doc, theme, institute, 40);

  doc.save(`${student.fullName.replace(/\s+/g, '_')}_Report_Card.pdf`);
}

export function exportGradebookPdf(params: {
  institute: Institute;
  filterLabel: string;
  rows: Array<{
    studentName: string;
    classLabel: string;
    subject: string;
    assessmentName: string;
    term: string;
    scoreText: string;
    percentage: number;
    letterGrade: string;
    remarks: string;
  }>;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, filterLabel, rows, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — Gradebook Export`,
    subtitle: `${filterLabel}  ·  ${rows.length} record${rows.length === 1 ? '' : 's'}`,
    metaLine: 'Official Gradebook Report',
    marginX: 36,
  });

  if (theme.isPro && rows.length > 0) {
    const avgPct =
      Math.round((rows.reduce((a, r) => a + r.percentage, 0) / rows.length) * 10) / 10;
    const passCount = rows.filter((r) => r.percentage >= 60).length;
    y = drawSummaryCards(doc, theme, y, 36, [
      { label: 'Total Records', value: String(rows.length), tone: 'primary' },
      { label: 'Average Score', value: `${avgPct}%`, tone: 'secondary' },
      {
        label: 'Pass Rate',
        value: `${Math.round((passCount / rows.length) * 100)}%`,
        tone: 'accent',
      },
    ]);
  }

  autoTable(doc, {
    startY: y,
    head: [['Student', 'Class / Section', 'Subject', 'Assessment', 'Term', 'Score', '%', 'Grade', 'Remarks']],
    body: rows.map((r) => [
      r.studentName,
      r.classLabel,
      r.subject,
      r.assessmentName,
      r.term,
      r.scoreText,
      `${r.percentage}%`,
      r.letterGrade,
      r.remarks || '—',
    ]),
    ...getAutoTableTheme(theme, 8.5, 6),
    margin: { left: 36, right: 36, bottom: 44 },
  });

  applyFootersToAllPages(doc, theme, institute, 36);
  doc.save(`${institute.code.toLowerCase()}_Gradebook.pdf`);
}

export function exportSectionTestReportPdf(params: {
  institute: Institute;
  classSection: ClassSection;
  term: string;
  rows: Array<{
    admissionNo: string;
    studentName: string;
    assessmentsCount: number;
    averagePct: number;
    letterGrade: string;
    gpa: number;
    status: string;
  }>;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, classSection, term, rows, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — Testing & Section Report`,
    subtitle: `${classSection.name}  ·  ${term}  ·  Room ${classSection.room}`,
    metaLine: classSection.academicYear ? `Year ${classSection.academicYear}` : 'Section Testing Report',
    marginX: 40,
  });

  const avgClass =
    rows.length > 0
      ? Math.round((rows.reduce((a, r) => a + r.averagePct, 0) / rows.length) * 10) / 10
      : 0;
  const passCount = rows.filter((r) => r.averagePct >= 60).length;

  if (theme.isPro) {
    y = drawSummaryCards(doc, theme, y, 40, [
      { label: 'Evaluated', value: String(rows.length), tone: 'primary' },
      { label: 'Section Average', value: `${avgClass}%`, tone: 'secondary' },
      {
        label: 'Pass Rate',
        value: `${rows.length ? Math.round((passCount / rows.length) * 100) : 0}%`,
        tone: 'accent',
      },
    ]);
  } else {
    doc.setTextColor(...INK_RGB);
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(10);
    doc.text(
      `Students Evaluated: ${rows.length}   |   Section Average: ${avgClass}%   |   Pass Rate: ${
        rows.length ? Math.round((passCount / rows.length) * 100) : 0
      }%`,
      40,
      y + 4
    );
    y += 22;
  }

  autoTable(doc, {
    startY: y,
    head: [['Admission No', 'Student Name', 'Tests Logged', 'Average %', 'Letter Grade', 'GPA', 'Standing']],
    body: rows.map((r) => [
      r.admissionNo,
      r.studentName,
      String(r.assessmentsCount),
      `${r.averagePct}%`,
      r.letterGrade,
      r.gpa.toFixed(2),
      r.status,
    ]),
    ...getAutoTableTheme(theme, 9, 6.5),
    margin: { left: 40, right: 40, bottom: 44 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 420;
  drawSignatures(doc, theme, finalY + 72, 40);
  applyFootersToAllPages(doc, theme, institute, 40);

  doc.save(`${classSection.name.replace(/\s+/g, '_')}_Test_Report.pdf`);
}

export function exportAttendanceReportPdf(params: {
  institute: Institute;
  date: string;
  classLabel: string;
  stats: { present: number; late: number; absent: number; excused: number; unmarked: number };
  rows: Array<{
    rollNo: string;
    admissionNo: string;
    studentName: string;
    parentName: string;
    className: string;
    status: string;
    note: string;
  }>;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, date, classLabel, stats, rows, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — Daily Attendance Sheet`,
    subtitle: `Date: ${date}   |   ${classLabel}   |   ${rows.length} Students`,
    metaLine: 'Official Attendance Register',
    marginX: 40,
  });

  if (theme.isPro) {
    y = drawSummaryCards(doc, theme, y, 40, [
      { label: 'Present', value: String(stats.present), tone: 'primary' },
      { label: 'Late', value: String(stats.late), tone: 'accent' },
      { label: 'Absent', value: String(stats.absent), tone: 'secondary' },
      { label: 'Excused', value: String(stats.excused), tone: 'primary' },
    ]);
  } else {
    doc.setTextColor(...INK_RGB);
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(9.5);
    doc.text(
      `Present: ${stats.present}   ·   Late: ${stats.late}   ·   Absent: ${stats.absent}   ·   Excused: ${stats.excused}   ·   Unmarked: ${stats.unmarked}`,
      40,
      y + 4
    );
    y += 20;
  }

  autoTable(doc, {
    startY: y,
    head: [['Roll', 'Admission No', 'Student', 'Parent', 'Class / Section', 'Status', 'Note']],
    body: rows.map((r) => [
      r.rollNo,
      r.admissionNo,
      r.studentName,
      r.parentName || '—',
      r.className,
      r.status.toUpperCase(),
      r.note || '—',
    ]),
    ...getAutoTableTheme(theme, 8.5, 6),
    margin: { left: 40, right: 40, bottom: 44 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 420;
  drawSignatures(doc, theme, finalY + 66, 40, 'Attendance Taken By', 'Principal / Supervisor');
  applyFootersToAllPages(doc, theme, institute, 40);

  doc.save(`${institute.code.toLowerCase()}_Attendance_${date}.pdf`);
}

export function exportFeeLedgerPdf(params: {
  institute: Institute;
  filterLabel: string;
  totals: { billed: number; collected: number; outstanding: number };
  rows: Array<{
    admissionNo: string;
    studentName: string;
    title: string;
    term: string;
    dueDate: string;
    amountDue: number;
    amountPaid: number;
    status: string;
  }>;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, filterLabel, totals, rows, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — Fee Ledger Report`,
    subtitle: filterLabel,
    metaLine: `Billed: ${formatCurrency(totals.billed)}  ·  Collected: ${formatCurrency(
      totals.collected
    )}  ·  Outstanding: ${formatCurrency(totals.outstanding)}`,
    marginX: 36,
  });

  if (theme.isPro) {
    y = drawSummaryCards(doc, theme, y, 36, [
      { label: 'Total Billed', value: formatCurrency(totals.billed), tone: 'primary' },
      { label: 'Collected', value: formatCurrency(totals.collected), tone: 'secondary' },
      { label: 'Outstanding', value: formatCurrency(totals.outstanding), tone: 'accent' },
      { label: 'Invoices', value: String(rows.length), tone: 'primary' },
    ]);
  }

  autoTable(doc, {
    startY: y,
    head: [['Admission No', 'Student', 'Invoice Title', 'Term', 'Due Date', 'Billed', 'Paid', 'Balance', 'Status']],
    body: rows.map((r) => [
      r.admissionNo,
      r.studentName,
      r.title,
      r.term,
      r.dueDate,
      formatCurrency(r.amountDue),
      formatCurrency(r.amountPaid),
      formatCurrency(Math.max(0, r.amountDue - r.amountPaid)),
      r.status.toUpperCase(),
    ]),
    ...getAutoTableTheme(theme, 8.5, 6),
    margin: { left: 36, right: 36, bottom: 44 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 400;
  drawSignatures(doc, theme, finalY + 62, 36, 'Accounts / Bursar', 'Principal Approval');
  applyFootersToAllPages(doc, theme, institute, 36);

  doc.save(`${institute.code.toLowerCase()}_Fee_Ledger.pdf`);
}

export function exportPayrollReportPdf(params: {
  institute: Institute;
  month: string;
  teachers: TeacherProfile[];
  payroll: PayrollRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, month, teachers, payroll, teacherAttendance, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — Monthly Payroll Report`,
    subtitle: `Month: ${month}  ·  ${teachers.length} Faculty Members`,
    metaLine: `Payroll Period: ${month}`,
    marginX: 36,
  });

  let totalNet = 0;
  let paidCount = 0;
  const body = teachers.map((t) => {
    const rec = payroll.find((p) => p.teacherId === t.id && p.month === month);
    const base = rec?.baseSalary ?? t.baseSalary;
    const allow = rec?.allowances ?? t.allowances;
    const ded = rec?.deductions ?? t.deductions;
    const net = rec?.netPay ?? Math.max(0, base + allow - ded);
    totalNet += net;
    if (rec?.paymentStatus === 'paid') paidCount += 1;
    const daysPresent = teacherAttendance.filter(
      (a) =>
        a.teacherId === t.id &&
        a.date.startsWith(month) &&
        (a.status === 'present' || a.status === 'late')
    ).length;
    return [
      t.employeeNo,
      t.fullName,
      t.department || 'Faculty',
      String(daysPresent),
      formatCurrency(base),
      formatCurrency(allow),
      formatCurrency(ded),
      formatCurrency(net),
      (rec?.paymentStatus || 'pending').toUpperCase(),
    ];
  });

  if (theme.isPro) {
    y = drawSummaryCards(doc, theme, y, 36, [
      { label: 'Faculty Count', value: String(teachers.length), tone: 'primary' },
      { label: 'Total Net Payroll', value: formatCurrency(totalNet), tone: 'secondary' },
      { label: 'Paid', value: `${paidCount} / ${teachers.length}`, tone: 'accent' },
    ]);
  }

  autoTable(doc, {
    startY: y,
    head: [['ID', 'Teacher', 'Department', 'Days Present', 'Base', 'Allowances', 'Deductions', 'Net Pay', 'Status']],
    body,
    ...getAutoTableTheme(theme, 8.5, 6),
    margin: { left: 36, right: 36, bottom: 44 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 400;
  drawSignatures(doc, theme, finalY + 62, 36, 'Prepared By (HR/Accounts)', 'Principal / Director');
  applyFootersToAllPages(doc, theme, institute, 36);

  doc.save(`${institute.code.toLowerCase()}_Payroll_${month}.pdf`);
}

export function exportStudentsDirectoryPdf(params: {
  institute: Institute;
  filterLabel: string;
  students: StudentRecord[];
  classes: ClassSection[];
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, filterLabel, students, classes, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — Student Directory`,
    subtitle: `${filterLabel}  ·  ${students.length} Students`,
    metaLine: 'Official Student Directory',
    marginX: 36,
  });

  if (theme.isPro) {
    const withFee = students.filter((s) => Number(s.monthlyFee) > 0);
    const totalFee = withFee.reduce((a, s) => a + Number(s.monthlyFee || 0), 0);
    y = drawSummaryCards(doc, theme, y, 36, [
      { label: 'Total Students', value: String(students.length), tone: 'primary' },
      { label: 'Classes Covered', value: String(new Set(students.map((s) => s.classId)).size), tone: 'secondary' },
      { label: 'Total Monthly Fee', value: formatCurrency(totalFee), tone: 'accent' },
    ]);
  }

  autoTable(doc, {
    startY: y,
    head: [['Admission No', 'Roll', 'Student Name', 'Class / Section', 'Student Phone', 'Parent Name', 'Parent Phone', 'Blood Group']],
    body: students.map((s) => {
      const cls = classes.find((c) => c.id === s.classId);
      return [
        s.admissionNo,
        s.rollNo,
        s.fullName,
        cls?.name || s.section,
        s.phone || '—',
        s.guardianName || '—',
        s.guardianPhone || '—',
        s.bloodGroup || 'Not Set',
      ];
    }),
    ...getAutoTableTheme(theme, 8.5, 6),
    margin: { left: 36, right: 36, bottom: 44 },
  });

  applyFootersToAllPages(doc, theme, institute, 36);
  doc.save(`${institute.code.toLowerCase()}_Students_Directory.pdf`);
}

export function exportFeeReceiptPdf(params: {
  institute: Institute;
  student: StudentRecord;
  invoice: FeeInvoice;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, student, invoice, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a5' });

  let y = drawHeader({
    doc,
    theme,
    title: institute.name,
    subtitle: `OFFICIAL FEE RECEIPT  ·  ${invoice.receiptNo || invoice.id.toUpperCase()}`,
    marginX: 28,
    compact: true,
  });

  doc.setTextColor(...INK_RGB);
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(9.5);
  doc.text(`Student: ${student.fullName} (${student.admissionNo})`, 28, y + 6);
  doc.text(`Guardian: ${student.guardianName}`, 28, y + 22);
  doc.text(`Fee Description: ${invoice.title}`, 28, y + 38);
  doc.text(`Term: ${invoice.term}   |   Payment Date: ${invoice.paidAt || 'Pending'}`, 28, y + 54);

  autoTable(doc, {
    startY: y + 72,
    head: [['Item', 'Amount']],
    body: [
      ['Total Invoice Amount', formatCurrency(invoice.amountDue)],
      ['Amount Paid', formatCurrency(invoice.amountPaid)],
      ['Balance Remaining', formatCurrency(Math.max(0, invoice.amountDue - invoice.amountPaid))],
      ['Payment Method', invoice.paymentMethod || 'Recorded at Bursar'],
      ['Status', invoice.status.toUpperCase()],
    ],
    ...getAutoTableTheme(theme, 9, 7.5),
    margin: { left: 28, right: 28, bottom: 42 },
  });

  applyFootersToAllPages(doc, theme, institute, 28);
  doc.save(`${student.admissionNo}_Fee_Receipt.pdf`);
}

export function exportStudentIdCardPdf(params: {
  institute: Institute;
  student: StudentRecord;
  classSection?: ClassSection;
  template: 'classic' | 'horizontal' | 'compact';
  photoDataUrl?: string;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, student, classSection, template, photoDataUrl, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });

  drawWatermark(doc, theme);

  doc.setFont(theme.font, 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...(theme.isPro ? theme.primary : INK_RGB));
  doc.text(`${institute.name} — Printable Student Identity Card (${template.toUpperCase()})`, 40, 44);

  const x = 40;
  const y = 70;
  const w = template === 'compact' ? 240 : 280;
  const h = template === 'compact' ? 156 : 176;

  doc.setFillColor(...theme.tint);
  doc.setDrawColor(...theme.primary);
  doc.setLineWidth(1.5);
  doc.roundedRect(x, y, w, h, 8, 8, 'FD');

  // Top themed header
  doc.setFillColor(...theme.primary);
  doc.roundedRect(x, y, w, 40, 8, 8, 'F');
  doc.rect(x, y + 20, w, 20, 'F');
  if (theme.isPro && theme.settings.multiColorRibbon) {
    drawMultiColorRibbon(doc, x, y + 40, w, 3.5, theme);
  }

  doc.setTextColor(...theme.headerText);
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(11);
  doc.text(institute.name, x + 14, y + 20);
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8);
  doc.text(
    classSection?.academicYear
      ? `STUDENT IDENTITY CARD  ·  ${classSection.academicYear}`
      : 'STUDENT IDENTITY CARD',
    x + 14,
    y + 33
  );

  let textX = x + 14;
  if (photoDataUrl) {
    try {
      doc.addImage(photoDataUrl, getImageFormat(photoDataUrl), x + 14, y + 52, 56, 62);
      textX = x + 80;
    } catch {
      textX = x + 14;
    }
  }

  doc.setTextColor(...INK_RGB);
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(12);
  doc.text(student.fullName, textX, y + 66, { maxWidth: x + w - textX - 10 });

  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8.5);
  doc.text(`Admission ID: ${student.admissionNo}`, textX, y + 84);
  doc.text(`Class: ${classSection?.name || student.section}`, textX, y + 99, { maxWidth: x + w - textX - 10 });
  doc.text(`Blood: ${student.bloodGroup}  ·  Roll: ${student.rollNo}`, textX, y + 114);
  doc.text(`Emergency: ${student.guardianPhone || institute.phone}`, x + 14, y + 132);

  // Verification barcode block
  doc.setFillColor(...(theme.isPro ? theme.secondary : INK_RGB));
  for (let i = 0; i < 24; i++) {
    const barW = i % 3 === 0 ? 3 : 1.5;
    doc.rect(x + 14 + i * 5.5, y + h - 26, barW, 14, 'F');
  }
  doc.setFontSize(7);
  doc.setTextColor(...(theme.isPro ? theme.accent : MUTED_RGB));
  if (classSection?.academicYear) {
    doc.text(`VALID ${classSection.academicYear}`, x + w - 78, y + h - 14);
  }

  // Back side next to it
  const bx = x + w + 24;
  doc.setFillColor(...theme.tint);
  doc.setDrawColor(...theme.border);
  doc.roundedRect(bx, y, w, h, 8, 8, 'FD');
  if (theme.isPro) {
    doc.setFillColor(...theme.secondary);
    doc.rect(bx, y, w, 6, 'F');
  }
  doc.setTextColor(...(theme.isPro ? theme.primary : INK_RGB));
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(9);
  doc.text('Campus Guidelines & Guardian Contact', bx + 14, y + 28);
  doc.setTextColor(...INK_RGB);
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8);
  doc.text(`Guardian: ${student.guardianName}`, bx + 14, y + 50);
  doc.text(`Phone: ${student.guardianPhone}`, bx + 14, y + 64);
  doc.text(`Address: ${student.address || institute.address}`, bx + 14, y + 78, { maxWidth: w - 28 });
  doc.text(
    'This card remains property of the issuing institute and must be carried during examinations and library checkouts.',
    bx + 14,
    y + 118,
    { maxWidth: w - 28 }
  );

  applyFootersToAllPages(doc, theme, institute, 40);
  doc.save(`${student.admissionNo}_Student_ID_Card.pdf`);
}
