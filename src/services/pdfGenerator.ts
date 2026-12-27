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
import { getFeeDiscount, getFeeRemaining } from '../utils/familyFees';
import { computeRollSlipLayoutGeometry } from '../utils/rollSlipLayout';
import { getGuardianRelationLabel } from '../utils/studentIdentity';
import { sortStudentsByRollNo } from '../utils/rollNo';
import type { ResolvedClassTest } from '../utils/classTests';
import { computeStudentPositions, isFailingResult } from '../utils/pdfRanking';
import {
  buildMarksheetGroupRowSlots,
  buildMarksheetMetaLine,
  buildMarksheetSubjectGroups,
  buildMarksheetSubtitle,
  buildSectionBreakdownLines,
  computeMarksheetBottomPositions,
  computeMarksheetFontScale,
  computeMarksheetVerticalLayout,
  getSectionExtraBlankCount,
  getShortSectionLabel,
  type MarksheetClassLayout,
  type MarksheetMaxMarksMode,
  type ResolvedMarksheetScope,
} from '../utils/emptyMarksheet';

const WHITE_RGB: RgbTuple = [255, 255, 255];
const INK_RGB: RgbTuple = [30, 41, 59];
const MUTED_RGB: RgbTuple = [82, 96, 113];
const FAIL_TEXT_RGB: RgbTuple = [185, 28, 28];
const FAIL_ROW_BG_RGB: RgbTuple = [254, 242, 242];
const TOP_1_BG_RGB: RgbTuple = [254, 243, 199];
const TOP_1_TEXT_RGB: RgbTuple = [146, 64, 14];
const TOP_2_BG_RGB: RgbTuple = [241, 245, 249];
const TOP_3_BG_RGB: RgbTuple = [255, 237, 213];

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
  marginX: number,
  footerOptions?: {
    showDate?: boolean;
    showPageNumbers?: boolean;
    showFooterLine?: boolean;
    showFooterText?: boolean;
  }
): void {
  const showDate = footerOptions?.showDate ?? true;
  const showPageNumbers = footerOptions?.showPageNumbers ?? (theme.settings.showPageNumbers || !theme.isPro);
  const showFooterText = footerOptions?.showFooterText ?? true;
  const showFooterLine = footerOptions?.showFooterLine ?? (showFooterText || showPageNumbers);
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const customFooter =
    theme.isPro && theme.settings.customFooterText.trim()
      ? theme.settings.customFooterText.trim()
      : showDate
      ? `${institute.name}  ·  Generated ${new Date().toLocaleDateString()}`
      : institute.name;

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    if (i > 1) {
      drawWatermark(doc, theme);
    }
    if (showFooterLine) {
      if (theme.isPro && theme.settings.multiColorRibbon) {
        drawMultiColorRibbon(doc, marginX, pageH - 30, pageW - marginX * 2, 2.5, theme);
      } else {
        doc.setDrawColor(...theme.border);
        doc.setLineWidth(0.4);
        doc.line(marginX, pageH - 30, pageW - marginX, pageH - 30);
      }
    }
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...MUTED_RGB);
    if (showFooterText) {
      doc.text(customFooter, marginX, pageH - 16, {
        maxWidth: showPageNumbers ? pageW - marginX * 2 - 80 : pageW - marginX * 2,
      });
    }
    if (showPageNumbers) {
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
  rightLabel = 'Principal / Registrar',
  options?: {
    showLeft?: boolean;
    showRight?: boolean;
    ignoreThemeFlag?: boolean;
    exactY?: boolean;
  }
): void {
  const showLeft = options?.showLeft ?? true;
  const showRight = options?.showRight ?? true;
  if (!showLeft && !showRight) return;
  if (!options?.ignoreThemeFlag && !theme.settings.showSignatures && theme.isPro) return;

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const lineY = options?.exactY ? y : Math.min(pageH - 64, y);
  const sigW = Math.min(168, Math.max(125, (pageW - marginX * 2) * 0.28));

  doc.setDrawColor(...(theme.isPro ? theme.secondary : MUTED_RGB));
  doc.setLineWidth(0.75);
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8.2);
  doc.setTextColor(...MUTED_RGB);

  if (showLeft) {
    doc.line(marginX, lineY, marginX + sigW, lineY);
    doc.text(leftLabel, marginX, lineY + 12, { maxWidth: sigW + 8 });
  }
  if (showRight) {
    const rightStart = pageW - marginX - sigW;
    doc.line(rightStart, lineY, pageW - marginX, lineY);
    doc.text(rightLabel, rightStart, lineY + 12, { maxWidth: sigW + 8 });
  }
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
  positionLabel?: string;
  passingScore?: number;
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
    positionLabel,
    passingScore = 60,
    designOverride,
  } = params;
  const theme = getTheme(designOverride);
  const showPositions = theme.isPro && theme.settings.showStudentPositions;
  const highlightRed = theme.isPro && theme.settings.highlightFailedRed;
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const summary = computeStudentGpaSummary(grades);
  const isOverallFail =
    grades.length > 0 &&
    isFailingResult({
      percentage: summary.averagePercentage,
      letterGrade: summary.letterGrade,
      passingScore,
    });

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
  const cardH = showPositions && positionLabel ? 88 : 76;
  doc.setFillColor(...theme.tint);
  doc.setDrawColor(...theme.border);
  doc.setLineWidth(theme.isPro ? 0.8 : 0);
  doc.roundedRect(40, y, 515, cardH, 6, 6, theme.isPro ? 'FD' : 'F');
  if (theme.isPro) {
    doc.setFillColor(...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : theme.accent));
    doc.rect(40, y, 5, cardH, 'F');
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

  doc.setTextColor(...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : theme.isPro ? theme.primary : INK_RGB));
  doc.setFont(theme.font, 'bold');
  doc.text(`Cumulative GPA: ${summary.gpa.toFixed(2)} / 4.00`, 356, y + 23);
  doc.setTextColor(...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : INK_RGB));
  doc.setFont(theme.font, 'normal');
  doc.text(`Average Score: ${summary.averagePercentage}% (${summary.letterGrade})`, 356, y + 41);
  doc.setTextColor(...INK_RGB);
  doc.text(`Attendance Rate: ${attendanceRate}%`, 356, y + 59);

  if (showPositions && positionLabel) {
    const isTop1 = positionLabel === '1st';
    const badgeBg = isTop1 ? TOP_1_BG_RGB : theme.tint;
    const badgeText = isTop1 ? TOP_1_TEXT_RGB : theme.primary;
    doc.setFillColor(...badgeBg);
    doc.setDrawColor(...theme.accent);
    doc.setLineWidth(0.5);
    doc.roundedRect(356, y + 66, 126, 16, 4, 4, 'FD');
    doc.setTextColor(...badgeText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(8.5);
    doc.text(`Position: ${positionLabel}`, 364, y + 77);
  }

  y += cardH + 18;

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
    didParseCell: (data) => {
      if (data.section !== 'body' || !highlightRed) return;
      const g = grades[data.row.index];
      if (!g) return;
      if (isFailingResult({ percentage: g.percentage, letterGrade: g.letterGrade, passingScore })) {
        data.cell.styles.fillColor = FAIL_ROW_BG_RGB;
        data.cell.styles.textColor = FAIL_TEXT_RGB;
        if (data.column.index === 4 || data.column.index === 5) {
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
    margin: { left: 40, right: 40, bottom: 44 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 420;
  doc.setFontSize(10);
  doc.setTextColor(
    ...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : theme.isPro ? theme.primary : INK_RGB)
  );
  doc.setFont(theme.font, 'bold');
  const posSuffix = showPositions && positionLabel ? `   ·   Position: ${positionLabel}` : '';
  doc.text(`Academic Standing: ${summary.standing}${posSuffix}`, 40, finalY + 28);

  drawSignatures(doc, theme, finalY + 86, 40);
  applyFootersToAllPages(doc, theme, institute, 40);

  doc.save(`${student.fullName.replace(/\s+/g, '_')}_Report_Card.pdf`);
}

export function exportGradebookPdf(params: {
  institute: Institute;
  filterLabel: string;
  passingScore?: number;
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
  const { institute, filterLabel, rows, passingScore = 60, designOverride } = params;
  const theme = getTheme(designOverride);
  const showPositions = theme.isPro && theme.settings.showStudentPositions;
  const highlightRed = theme.isPro && theme.settings.highlightFailedRed;
  const orderedRows = showPositions
    ? [...rows].sort((a, b) => b.percentage - a.percentage)
    : rows;
  const positions = showPositions
    ? computeStudentPositions(orderedRows, (r) => r.percentage)
    : null;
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
    const passCount = rows.filter(
      (r) => !isFailingResult({ percentage: r.percentage, letterGrade: r.letterGrade, passingScore })
    ).length;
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
    head: [
      showPositions
        ? ['Pos', 'Student', 'Class / Section', 'Subject', 'Assessment', 'Term', 'Score', '%', 'Grade', 'Remarks']
        : ['Student', 'Class / Section', 'Subject', 'Assessment', 'Term', 'Score', '%', 'Grade', 'Remarks'],
    ],
    body: orderedRows.map((r) => {
      const pos = positions?.get(r);
      const base = [
        r.studentName,
        r.classLabel,
        r.subject,
        r.assessmentName,
        r.term,
        r.scoreText,
        `${r.percentage}%`,
        r.letterGrade,
        r.remarks || '—',
      ];
      return showPositions ? [pos?.ordinal || '—', ...base] : base;
    }),
    ...getAutoTableTheme(theme, 8.5, 6),
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const r = orderedRows[data.row.index];
      if (!r) return;
      const fail =
        highlightRed &&
        isFailingResult({ percentage: r.percentage, letterGrade: r.letterGrade, passingScore });
      if (fail) {
        data.cell.styles.fillColor = FAIL_ROW_BG_RGB;
        data.cell.styles.textColor = FAIL_TEXT_RGB;
        if (data.column.index === (showPositions ? 7 : 6) || data.column.index === (showPositions ? 8 : 7)) {
          data.cell.styles.fontStyle = 'bold';
        }
        return;
      }
      if (showPositions && data.column.index === 0) {
        const pos = positions?.get(r);
        if (pos?.rank === 1) {
          data.cell.styles.fillColor = TOP_1_BG_RGB;
          data.cell.styles.textColor = TOP_1_TEXT_RGB;
          data.cell.styles.fontStyle = 'bold';
        } else if (pos?.rank === 2) {
          data.cell.styles.fillColor = TOP_2_BG_RGB;
          data.cell.styles.fontStyle = 'bold';
        } else if (pos?.rank === 3) {
          data.cell.styles.fillColor = TOP_3_BG_RGB;
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
    margin: { left: 36, right: 36, bottom: 44 },
  });

  applyFootersToAllPages(doc, theme, institute, 36);
  doc.save(`${institute.code.toLowerCase()}_Gradebook.pdf`);
}

export function exportSectionTestReportPdf(params: {
  institute: Institute;
  classSection: ClassSection;
  term: string;
  passingScore?: number;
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
  const { institute, classSection, term, rows, passingScore = 60, designOverride } = params;
  const theme = getTheme(designOverride);
  const showPositions = theme.isPro && theme.settings.showStudentPositions;
  const highlightRed = theme.isPro && theme.settings.highlightFailedRed;
  const orderedRows = showPositions
    ? [...rows].sort((a, b) => {
        if ((a.assessmentsCount > 0) !== (b.assessmentsCount > 0)) {
          return a.assessmentsCount > 0 ? -1 : 1;
        }
        return b.averagePct - a.averagePct;
      })
    : rows;
  const positions = showPositions
    ? computeStudentPositions(
        orderedRows,
        (r) => r.averagePct,
        (r) => r.assessmentsCount > 0
      )
    : null;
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
  const passCount = rows.filter(
    (r) =>
      r.assessmentsCount > 0 &&
      !isFailingResult({ percentage: r.averagePct, letterGrade: r.letterGrade, passingScore })
  ).length;
  const evaluatedCount = rows.filter((r) => r.assessmentsCount > 0).length;

  if (theme.isPro) {
    y = drawSummaryCards(doc, theme, y, 40, [
      { label: 'Evaluated', value: String(evaluatedCount || rows.length), tone: 'primary' },
      { label: 'Section Average', value: `${avgClass}%`, tone: 'secondary' },
      {
        label: 'Pass Rate',
        value: `${evaluatedCount ? Math.round((passCount / evaluatedCount) * 100) : 0}%`,
        tone: 'accent',
      },
    ]);
  } else {
    doc.setTextColor(...INK_RGB);
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(10);
    doc.text(
      `Students Evaluated: ${rows.length}   |   Section Average: ${avgClass}%   |   Pass Rate: ${
        evaluatedCount ? Math.round((passCount / evaluatedCount) * 100) : 0
      }%`,
      40,
      y + 4
    );
    y += 22;
  }

  autoTable(doc, {
    startY: y,
    head: [
      showPositions
        ? ['Position', 'Admission No', 'Student Name', 'Tests Logged', 'Average %', 'Grade', 'GPA', 'Standing']
        : ['Admission No', 'Student Name', 'Tests Logged', 'Average %', 'Letter Grade', 'GPA', 'Standing'],
    ],
    body: orderedRows.map((r) => {
      const pos = positions?.get(r);
      const base = [
        r.admissionNo,
        r.studentName,
        String(r.assessmentsCount),
        `${r.averagePct}%`,
        r.letterGrade,
        r.gpa.toFixed(2),
        r.status,
      ];
      return showPositions ? [pos?.ordinal || '—', ...base] : base;
    }),
    ...getAutoTableTheme(theme, 9, 6.5),
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const r = orderedRows[data.row.index];
      if (!r) return;
      const fail =
        highlightRed &&
        r.assessmentsCount > 0 &&
        isFailingResult({ percentage: r.averagePct, letterGrade: r.letterGrade, passingScore });
      if (fail) {
        data.cell.styles.fillColor = FAIL_ROW_BG_RGB;
        data.cell.styles.textColor = FAIL_TEXT_RGB;
        if (data.column.index === (showPositions ? 4 : 3) || data.column.index === (showPositions ? 5 : 4)) {
          data.cell.styles.fontStyle = 'bold';
        }
        return;
      }
      if (showPositions && data.column.index === 0) {
        const pos = positions?.get(r);
        if (pos?.rank === 1) {
          data.cell.styles.fillColor = TOP_1_BG_RGB;
          data.cell.styles.textColor = TOP_1_TEXT_RGB;
          data.cell.styles.fontStyle = 'bold';
        } else if (pos?.rank === 2) {
          data.cell.styles.fillColor = TOP_2_BG_RGB;
          data.cell.styles.fontStyle = 'bold';
        } else if (pos?.rank === 3) {
          data.cell.styles.fillColor = TOP_3_BG_RGB;
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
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
      { label: 'Leave', value: String(stats.excused), tone: 'primary' },
    ]);
  } else {
    doc.setTextColor(...INK_RGB);
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(9.5);
    doc.text(
      `Present: ${stats.present}   ·   Late: ${stats.late}   ·   Absent: ${stats.absent}   ·   Leave: ${stats.excused}   ·   Unmarked: ${stats.unmarked}`,
      40,
      y + 4
    );
    y += 20;
  }

  autoTable(doc, {
    startY: y,
    head: [['Roll', 'Admission No', 'Student', 'Parent / Guardian', 'Class / Section', 'Status', 'Note']],
    body: rows.map((r) => [
      r.rollNo,
      r.admissionNo,
      r.studentName,
      r.parentName || '—',
      r.className,
      (r.status === 'excused' ? 'LEAVE' : r.status.toUpperCase()),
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
  paidLabel?: string;
}): void {
  const { institute, filterLabel, totals, rows, designOverride, paidLabel = 'Collected' } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — Fee Ledger Report`,
    subtitle: filterLabel,
    metaLine: `Billed: ${formatCurrency(totals.billed)}  ·  ${paidLabel}: ${formatCurrency(
      totals.collected
    )}  ·  ${paidLabel === 'Paid' ? 'Pending' : 'Outstanding'}: ${formatCurrency(totals.outstanding)}`,
    marginX: 36,
  });

  if (theme.isPro) {
    y = drawSummaryCards(doc, theme, y, 36, [
      { label: 'Total Billed', value: formatCurrency(totals.billed), tone: 'primary' },
      { label: paidLabel, value: formatCurrency(totals.collected), tone: 'secondary' },
      { label: paidLabel === 'Paid' ? 'Pending' : 'Outstanding', value: formatCurrency(totals.outstanding), tone: 'accent' },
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
    head: [['Admission No', 'Roll', 'Student Name', 'Class / Section', 'Student Phone', 'Parent / Guardian', 'Family Phone', 'Blood Group']],
    body: students.map((s) => {
      const cls = classes.find((c) => c.id === s.classId);
      return [
        s.admissionNo,
        s.rollNo,
        s.fullName,
        cls?.name || s.section,
        s.phone || '—',
        s.guardianName ? `${getGuardianRelationLabel(s)}: ${s.guardianName}` : '—',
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
  doc.text(`${getGuardianRelationLabel(student)}: ${student.guardianName}`, 28, y + 22);
  doc.text(`Fee Description: ${invoice.title}`, 28, y + 38);
  doc.text(`Term: ${invoice.term}   |   Payment Date: ${invoice.paidAt || 'Pending'}`, 28, y + 54);

  autoTable(doc, {
    startY: y + 72,
    head: [['Item', 'Amount']],
    body: [
      ['Total Invoice Amount', formatCurrency(invoice.amountDue)],
      ...(getFeeDiscount(invoice) > 0
        ? [['Discount', formatCurrency(getFeeDiscount(invoice))]]
        : []),
      ['Amount Paid', formatCurrency(invoice.amountPaid)],
      ['Balance Remaining', formatCurrency(getFeeRemaining(invoice))],
      ...(invoice.paidBy ? [['Paid By', invoice.paidBy]] : []),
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
  doc.text('Campus Guidelines & Family Contact', bx + 14, y + 28);
  doc.setTextColor(...INK_RGB);
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8);
  doc.text(`${getGuardianRelationLabel(student)}: ${student.guardianName}`, bx + 14, y + 50);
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

export type RollNumberPrefixMode = 'none' | 'class-code' | 'custom';
export type RollNumberSortMode = 'roll-asc' | 'roll-desc' | 'name-asc';

export interface RollNumberFormatOptions {
  prefixMode: RollNumberPrefixMode;
  customPrefix?: string;
  digits: 2 | 3;
}

export interface RollNumberListPdfOptions {
  title: string;
  subtitle?: string;
  orientation: 'portrait' | 'landscape';
  format: RollNumberFormatOptions;
  showAdmissionNo: boolean;
  showClassSection: boolean;
  showGuardianName: boolean;
  showPhone: boolean;
  showBloodGroup: boolean;
  showSignatureColumn: boolean;
  showRemarksColumn: boolean;
  showSignatures: boolean;
}

export interface RollNumberSlipsPdfOptions {
  title: string;
  examDate?: string;
  roomLabel?: string;
  instructions?: string;
  slipsPerPage: 2 | 3 | 4;
  format: RollNumberFormatOptions;
  showPhoto: boolean;
  showAdmissionNo: boolean;
  showGuardianName: boolean;
  showPhone: boolean;
  showSignatures: boolean;
}

function deriveClassCode(classSection?: ClassSection): string {
  if (!classSection) return 'RN';
  const gradeRaw = (classSection.gradeLevel || classSection.name || '').trim();
  const numMatch = gradeRaw.match(/\d+/);
  const secClean = (classSection.section || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 2);
  if (numMatch) {
    return `C${numMatch[0]}${secClean}`;
  }
  const letters = gradeRaw.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 3) || 'CL';
  return `${letters}${secClean}`;
}

export function formatDisplayRollNumber(
  rawRoll: string | number | null | undefined,
  options: RollNumberFormatOptions,
  classSection?: ClassSection
): string {
  const trimmed = String(rawRoll ?? '').trim();
  const digits = options.digits === 3 ? 3 : 2;
  const numeric = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : null;
  const base =
    numeric !== null && Number.isFinite(numeric) && numeric >= 1
      ? String(numeric).padStart(digits, '0')
      : trimmed || '—';

  if (options.prefixMode === 'class-code') {
    return `${deriveClassCode(classSection)}-${base}`;
  }
  if (options.prefixMode === 'custom') {
    const clean = (options.customPrefix || '').trim();
    return clean ? `${clean}${base}` : base;
  }
  return base;
}

export function exportRollNumberListPdf(params: {
  institute: Institute;
  filterLabel: string;
  students: StudentRecord[];
  classes: ClassSection[];
  options: RollNumberListPdfOptions;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, filterLabel, students, classes, options, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({
    unit: 'pt',
    format: 'a4',
    orientation: options.orientation,
  });
  const marginX = 36;
  const classMap = new Map(classes.map((c) => [c.id, c]));

  let y = drawHeader({
    doc,
    theme,
    title: options.title.trim() || `${institute.name} — Roll Number List`,
    subtitle: options.subtitle?.trim() || `${institute.name}  ·  ${filterLabel}  ·  ${students.length} Students`,
    metaLine: `${filterLabel}  ·  ${theme.isPro ? 'Pro Roll Number Register' : 'Official Roll Number List'}`,
    marginX,
  });

  if (theme.isPro) {
    const classCount = new Set(students.map((s) => s.classId)).size;
    const firstFormatted = students[0]
      ? formatDisplayRollNumber(students[0].rollNo, options.format, classMap.get(students[0].classId))
      : '—';
    const lastStu = students[students.length - 1];
    const lastFormatted = lastStu
      ? formatDisplayRollNumber(lastStu.rollNo, options.format, classMap.get(lastStu.classId))
      : '—';
    y = drawSummaryCards(doc, theme, y, marginX, [
      { label: 'Total Students', value: String(students.length), tone: 'primary' },
      { label: 'Sections Covered', value: String(classCount), tone: 'secondary' },
      { label: 'Roll Range', value: `${firstFormatted} – ${lastFormatted}`, tone: 'accent' },
    ]);
  }

  const head: string[] = ['Roll No'];
  if (options.showAdmissionNo) head.push('Admission No');
  head.push('Student Name');
  if (options.showClassSection) head.push('Class / Section');
  if (options.showGuardianName) head.push('Parent / Guardian');
  if (options.showPhone) head.push('Phone');
  if (options.showBloodGroup) head.push('Blood');
  if (options.showSignatureColumn) head.push('Signature');
  if (options.showRemarksColumn) head.push('Remarks');

  const body = students.map((s) => {
    const cls = classMap.get(s.classId);
    const row: string[] = [formatDisplayRollNumber(s.rollNo, options.format, cls)];
    if (options.showAdmissionNo) row.push(s.admissionNo || '—');
    row.push(s.fullName);
    if (options.showClassSection) row.push(cls?.name || s.section || '—');
    if (options.showGuardianName) {
      row.push(s.guardianName ? `${getGuardianRelationLabel(s)}: ${s.guardianName}` : '—');
    }
    if (options.showPhone) row.push(s.guardianPhone || s.phone || '—');
    if (options.showBloodGroup) row.push(s.bloodGroup || 'Not Set');
    if (options.showSignatureColumn) row.push('________________');
    if (options.showRemarksColumn) row.push('');
    return row;
  });

  autoTable(doc, {
    startY: y,
    head: [head],
    body,
    ...getAutoTableTheme(theme, options.orientation === 'landscape' ? 8.5 : 8, 6),
    columnStyles: {
      0: { fontStyle: 'bold', textColor: theme.isPro ? theme.primary : INK_RGB },
    },
    margin: { left: marginX, right: marginX, bottom: 50 },
  });

  if (options.showSignatures) {
    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || y + 40;
    const pageH = doc.internal.pageSize.getHeight();
    if (finalY + 75 > pageH - 42) {
      doc.addPage();
      drawSignatures(doc, theme, 90, marginX, 'Class Incharge', 'Principal / Controller');
    } else {
      drawSignatures(doc, theme, finalY + 52, marginX, 'Class Incharge', 'Principal / Controller');
    }
  }

  applyFootersToAllPages(doc, theme, institute, marginX);
  const safeSlug = (options.title || 'Roll_Number_List').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  doc.save(`${institute.code.toLowerCase()}_${safeSlug || 'Roll_Number_List'}.pdf`);
}

export function exportRollNumberSlipsPdf(params: {
  institute: Institute;
  filterLabel: string;
  students: StudentRecord[];
  classes: ClassSection[];
  options: RollNumberSlipsPdfOptions;
  photoMap?: Record<string, string>;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, filterLabel, students, classes, options, photoMap = {}, designOverride } = params;
  const theme = getTheme(designOverride);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 32;
  const marginTop = 28;
  const marginBottom = 42;
  const perPage = options.slipsPerPage;
  const gap = 14;
  const availH = pageH - marginTop - marginBottom - gap * (perPage - 1);
  const slipH = availH / perPage;
  const slipW = pageW - marginX * 2;
  const classMap = new Map(classes.map((c) => [c.id, c]));

  const hasRibbon = Boolean(theme.isPro && theme.settings.multiColorRibbon);
  const hasInstructions = Boolean(options.instructions?.trim());
  const hasGuardianRow = Boolean(options.showGuardianName || options.showPhone);
  const hasExamRow = Boolean(options.examDate?.trim() || options.roomLabel?.trim());
  const metaRowCount = 1 + (hasGuardianRow ? 1 : 0) + (hasExamRow ? 1 : 0);

  drawWatermark(doc, theme);

  students.forEach((student, idx) => {
    const posOnPage = idx % perPage;
    if (idx > 0 && posOnPage === 0) {
      doc.addPage();
      drawWatermark(doc, theme);
    }

    const cls = classMap.get(student.classId);
    const displayRoll = formatDisplayRollNumber(student.rollNo, options.format, cls);
    const y = marginTop + posOnPage * (slipH + gap);
    const g = computeRollSlipLayoutGeometry({
      slipY: y,
      slipH,
      marginX,
      slipW,
      perPage,
      hasRibbon,
      showPhoto: options.showPhoto,
      metaRowCount,
      hasInstructions,
      showSignatures: options.showSignatures,
    });

    // Outer card frame
    doc.setFillColor(...WHITE_RGB);
    doc.setDrawColor(...(theme.isPro ? theme.primary : theme.border));
    doc.setLineWidth(theme.isPro ? 1.2 : 0.9);
    doc.roundedRect(marginX, y, slipW, slipH, 7, 7, 'FD');

    // Subtle executive left accent stripe when Pro + executive/bold-ribbon
    if (theme.isPro && (theme.settings.layout === 'executive' || theme.settings.layout === 'bold-ribbon')) {
      doc.setFillColor(...theme.accent);
      doc.rect(marginX, y + g.headerH + g.ribbonH, 3.5, slipH - g.headerH - g.ribbonH - 4, 'F');
    }

    // Header band inside slip
    doc.setFillColor(...theme.primary);
    doc.roundedRect(marginX, y, slipW, g.headerH, 7, 7, 'F');
    doc.rect(marginX, y + g.headerH / 2, slipW, g.headerH / 2, 'F');
    if (hasRibbon) {
      drawMultiColorRibbon(doc, marginX, g.ribbonY, slipW, g.ribbonH, theme);
    }

    // Header institute title & slip subtitle
    doc.setTextColor(...theme.headerText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(perPage === 4 ? 9.8 : perPage === 3 ? 11 : 11.8);
    doc.text(institute.name, marginX + 12, y + (perPage === 4 ? 14 : 16.5), { maxWidth: slipW - 155 });

    const slipSubtitle = options.title.trim() || 'EXAMINATION ROLL NUMBER SLIP';
    const proBadgePrefix =
      theme.isPro && theme.settings.headerBadgeText.trim()
        ? `${theme.settings.headerBadgeText.trim().toUpperCase()}  ·  `
        : '';
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(perPage === 4 ? 7 : 7.8);
    doc.text(
      `${proBadgePrefix}${slipSubtitle}`,
      marginX + 12,
      y + (perPage === 4 ? 25 : 29),
      { maxWidth: slipW - 155 }
    );

    // Prominent Roll Number badge on top-right of slip header
    const badgeLabel = `ROLL: ${displayRoll}`;
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(perPage === 4 ? 8.5 : 9.5);
    const badgeW = Math.max(96, doc.getTextWidth(badgeLabel) + 26);
    const badgeH = perPage === 4 ? 21 : 25;
    const badgeX = marginX + slipW - badgeW - 10;
    const badgeY = y + (g.headerH - badgeH) / 2;
    doc.setFillColor(...(theme.isPro ? theme.accent : WHITE_RGB));
    doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 5, 5, 'F');
    doc.setTextColor(...(theme.isPro ? WHITE_RGB : theme.primary));
    doc.text(badgeLabel, badgeX + badgeW / 2, badgeY + badgeH / 2 + 3, { align: 'center' });

    // Framed Student Photo strictly confined to g.photoRect — never overlaid by any line or box
    if (g.photoRect) {
      const pr = g.photoRect;
      const photoUrl = photoMap[student.id];
      doc.setFillColor(...(photoUrl ? WHITE_RGB : theme.tint));
      doc.roundedRect(pr.x, pr.y, pr.w, pr.h, 5, 5, 'F');

      if (photoUrl) {
        try {
          doc.addImage(photoUrl, getImageFormat(photoUrl), pr.x + 1, pr.y + 1, pr.w - 2, pr.h - 2);
        } catch {
          doc.setFillColor(...theme.tint);
          doc.roundedRect(pr.x, pr.y, pr.w, pr.h, 5, 5, 'F');
        }
      } else {
        const initials = (student.fullName || 'ST')
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() || '')
          .join('') || 'ST';
        const cx = pr.x + pr.w / 2;
        const cy = pr.y + pr.h / 2;
        doc.setFillColor(...(theme.isPro ? theme.softRow : WHITE_RGB));
        doc.circle(cx, cy - 3, Math.min(pr.w, pr.h) * 0.28, 'F');
        doc.setTextColor(...theme.primary);
        doc.setFont(theme.font, 'bold');
        doc.setFontSize(perPage === 4 ? 9 : 11);
        doc.text(initials, cx, cy, { align: 'center' });
        doc.setTextColor(...MUTED_RGB);
        doc.setFont(theme.font, 'normal');
        doc.setFontSize(6.2);
        doc.text('PHOTO', cx, pr.y + pr.h - 6, { align: 'center' });
      }

      // Outer border stroke drawn cleanly around perimeter only
      doc.setDrawColor(...(theme.isPro ? theme.primary : theme.border));
      doc.setLineWidth(0.85);
      doc.roundedRect(pr.x, pr.y, pr.w, pr.h, 5, 5, 'S');
    }

    // Student details strictly right of photo (x >= g.textX)
    const textX = g.textX;
    const colW = g.textMaxW / 2;

    doc.setTextColor(...INK_RGB);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(perPage === 4 ? 10.2 : perPage === 3 ? 11.8 : 12.6);
    doc.text(student.fullName, textX, g.nameY, { maxWidth: g.textMaxW - 58 });

    doc.setFont(theme.font, 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(...(theme.isPro ? theme.secondary : MUTED_RGB));
    doc.text('ADMIT CARD', textX + g.textMaxW, g.nameY - 0.5, { align: 'right' });

    // Subtle divider line strictly inside details column (never crosses g.photoRect)
    doc.setDrawColor(...theme.border);
    doc.setLineWidth(0.5);
    doc.line(textX, g.nameY + 4.5, textX + g.textMaxW, g.nameY + 4.5);

    let lineY = g.metaStartY;
    doc.setFontSize(perPage === 4 ? 7.7 : perPage === 3 ? 8.4 : 9);

    const drawPair = (label: string, val: string, xPos: number, yPos: number, maxW: number) => {
      doc.setFont(theme.font, 'bold');
      doc.setTextColor(...MUTED_RGB);
      doc.text(`${label}:`, xPos, yPos);
      const lw = doc.getTextWidth(`${label}: `);
      doc.setFont(theme.font, 'normal');
      doc.setTextColor(...INK_RGB);
      doc.text(val || '—', xPos + lw, yPos, { maxWidth: Math.max(36, maxW - lw - 4) });
    };

    drawPair('Class', cls?.name || student.section || '—', textX, lineY, colW);
    if (options.showAdmissionNo) {
      drawPair('Adm No', student.admissionNo || '—', textX + colW, lineY, colW);
    } else if (cls?.academicYear) {
      drawPair('Session', cls.academicYear, textX + colW, lineY, colW);
    }
    lineY += g.rowStep;

    if (hasGuardianRow) {
      const relationLabel = getGuardianRelationLabel(student);
      if (options.showGuardianName) {
        drawPair(relationLabel, student.guardianName || '—', textX, lineY, colW);
      }
      if (options.showPhone) {
        drawPair(
          'Contact',
          student.guardianPhone || student.phone || '—',
          textX + (options.showGuardianName ? colW : 0),
          lineY,
          colW
        );
      }
      lineY += g.rowStep;
    }

    if (hasExamRow) {
      if (options.examDate?.trim()) {
        drawPair('Date / Time', options.examDate.trim(), textX, lineY, colW);
      }
      if (options.roomLabel?.trim()) {
        drawPair(
          'Room / Hall',
          options.roomLabel.trim(),
          textX + (options.examDate?.trim() ? colW : 0),
          lineY,
          colW
        );
      }
    }

    // Instructions box strictly below BOTH photo and metadata rows
    if (g.instructionsRect) {
      const ir = g.instructionsRect;
      doc.setFillColor(...theme.softRow);
      doc.roundedRect(ir.x, ir.y, ir.w, ir.h, 3.5, 3.5, 'F');
      doc.setFillColor(...(theme.isPro ? theme.secondary : theme.primary));
      doc.rect(ir.x, ir.y + 2, 2.5, ir.h - 4, 'F');
      doc.setTextColor(...MUTED_RGB);
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(perPage === 4 ? 6.8 : 7.4);
      doc.text(`Note: ${options.instructions!.trim()}`, ir.x + 8, ir.y + ir.h / 2 + 2.5, {
        maxWidth: ir.w - 14,
      });
    }

    // Signatures at bottom of slip
    if (g.signatureY !== null) {
      const sigY = g.signatureY;
      doc.setDrawColor(...(theme.isPro ? theme.secondary : MUTED_RGB));
      doc.setLineWidth(0.6);
      doc.line(marginX + 14, sigY, marginX + 134, sigY);
      doc.line(marginX + slipW - 154, sigY, marginX + slipW - 14, sigY);
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(7.1);
      doc.setTextColor(...MUTED_RGB);
      doc.text('Candidate Signature', marginX + 14, sigY + 9.5);
      doc.text('Controller of Exams / Principal', marginX + slipW - 154, sigY + 9.5);
    }

    // Dashed cut line between slips
    if (posOnPage < perPage - 1 && idx < students.length - 1) {
      const cutY = y + slipH + gap / 2;
      doc.setDrawColor(180, 180, 180);
      doc.setLineWidth(0.5);
      doc.setLineDashPattern([4, 4], 0);
      doc.line(marginX, cutY, marginX + slipW, cutY);
      doc.setLineDashPattern([], 0);
    }
  });

  if (theme.isPro && students.length === 0) {
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(11);
    doc.text(`No students found for ${filterLabel}.`, marginX, 100);
  }

  applyFootersToAllPages(doc, theme, institute, marginX);
  const safeSlug = (options.title || 'Roll_Number_Slips').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  doc.save(`${institute.code.toLowerCase()}_${safeSlug || 'Roll_Number_Slips'}.pdf`);
}

export function exportClassTestMarksheetPdf(params: {
  institute: Institute;
  test: ResolvedClassTest;
  sectionStudents: StudentRecord[];
  blankSheet?: boolean;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const { institute, test, sectionStudents, blankSheet = false, designOverride } = params;
  const theme = getTheme(designOverride);
  const isBlank = blankSheet || test.gradedStudentsCount === 0;
  const doc = new jsPDF({
    unit: 'pt',
    format: 'a4',
    orientation: test.subjects.length >= 4 || !isBlank ? 'landscape' : 'portrait',
  });
  const marginX = 36;

  let y = drawHeader({
    doc,
    theme,
    title: `${institute.name} — ${test.title}`,
    subtitle: `${test.className}  ·  ${test.term}  ·  ${test.assessmentType.toUpperCase()}  ·  Date: ${test.testDate}`,
    metaLine: isBlank
      ? `Printable Blank Marksheet · ${test.subjects.length} Subject(s) · Total Marks: ${test.totalMaxMarks}`
      : `Class Test Result Sheet · Scored ${test.gradedStudentsCount}/${Math.max(
          test.totalStudents,
          test.gradedStudentsCount
        )} · Pass Mark: ${test.passingScore}%`,
    marginX,
  });

  if (isBlank) {
    const orderedRoster = [...sectionStudents].sort(sortStudentsByRollNo);
    if (theme.isPro) {
      y = drawSummaryCards(doc, theme, y, marginX, [
        { label: 'Class / Section', value: test.className, tone: 'primary' },
        { label: 'Subjects', value: String(test.subjects.length), tone: 'secondary' },
        { label: 'Total Marks', value: String(test.totalMaxMarks), tone: 'accent' },
        { label: 'Students', value: String(orderedRoster.length), tone: 'primary' },
      ]);
    }

    const head = [
      [
        'Roll',
        'Admission No',
        'Student Name',
        ...test.subjects.map((s) => `${s.subject} (/${s.maxScore})`),
        `Total (/${test.totalMaxMarks})`,
        'Remarks',
      ],
    ];
    const body = orderedRoster.map((s) => [
      s.rollNo || '—',
      s.admissionNo || '—',
      s.fullName,
      ...test.subjects.map(() => ''),
      '',
      '',
    ]);

    autoTable(doc, {
      startY: y,
      head,
      body,
      ...getAutoTableTheme(theme, 8.5, 6.5),
      margin: { left: marginX, right: marginX, bottom: 44 },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 400;
    drawSignatures(doc, theme, finalY + 58, marginX, 'Subject / Invigilating Teacher', 'Principal / Exam Controller');
    applyFootersToAllPages(doc, theme, institute, marginX);
    const slug = test.title.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    doc.save(`${institute.code.toLowerCase()}_${slug || 'Class_Test'}_Blank_Marksheet.pdf`);
    return;
  }

  if (theme.isPro) {
    y = drawSummaryCards(doc, theme, y, marginX, [
      {
        label: 'Graded Students',
        value: `${test.gradedStudentsCount}/${Math.max(test.totalStudents, test.gradedStudentsCount)}`,
        tone: 'primary',
      },
      { label: 'Class Mean', value: `${test.averagePct}%`, tone: 'secondary' },
      { label: 'Pass Rate', value: `${test.passRate}%`, tone: 'accent' },
      {
        label: 'Top Score',
        value: test.highestStudent ? `${test.highestStudent.percentage}%` : '—',
        tone: 'primary',
      },
    ]);
  } else {
    doc.setTextColor(...INK_RGB);
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(9.5);
    doc.text(
      `Graded: ${test.gradedStudentsCount}/${Math.max(
        test.totalStudents,
        test.gradedStudentsCount
      )}   |   Class Mean: ${test.averagePct}%   |   Pass Rate: ${test.passRate}%${
        test.highestStudent ? `   |   Top Scorer: ${test.highestStudent.fullName} (${test.highestStudent.percentage}%)` : ''
      }`,
      marginX,
      y + 4
    );
    y += 22;
  }

  const showPositions = theme.isPro && theme.settings.showStudentPositions;
  const highlightRed = theme.isPro && theme.settings.highlightFailedRed;
  const orderedRows = showPositions
    ? [...test.studentRows].sort((a, b) => b.percentage - a.percentage)
    : test.studentRows;
  const positions = showPositions
    ? computeStudentPositions(orderedRows, (r) => r.percentage)
    : null;

  const head = [
    [
      showPositions ? 'Position' : 'Rank',
      'Roll',
      'Student Name',
      ...test.subjects.map((s) => `${s.subject} (/${s.maxScore})`),
      'Total',
      '%',
      'Grade',
      'Standing',
    ],
  ];

  const body = orderedRows.map((row, idx) => [
    showPositions ? positions?.get(row)?.ordinal || String(idx + 1) : String(idx + 1),
    row.student.rollNo || '—',
    row.student.fullName,
    ...test.subjects.map((cfg) => {
      const subEntry = row.subjectScores[cfg.subject.toLowerCase()];
      return subEntry ? String(subEntry.score) : '—';
    }),
    `${row.obtained}/${row.maxMarks}`,
    `${row.percentage}%`,
    row.letterGrade,
    row.passed ? 'PASS' : 'FAIL',
  ]);

  autoTable(doc, {
    startY: y,
    head,
    body,
    ...getAutoTableTheme(theme, 8.5, 6),
    didParseCell: (data) => {
      if (data.section !== 'body') return;
      const row = orderedRows[data.row.index];
      if (!row) return;
      const fail =
        highlightRed &&
        isFailingResult({
          percentage: row.percentage,
          letterGrade: row.letterGrade,
          passed: row.passed,
          passingScore: test.passingScore,
        });
      if (fail) {
        data.cell.styles.fillColor = FAIL_ROW_BG_RGB;
        data.cell.styles.textColor = FAIL_TEXT_RGB;
        const standingIdx = 3 + test.subjects.length + 3;
        const pctIdx = 3 + test.subjects.length + 1;
        if (data.column.index === pctIdx || data.column.index === standingIdx) {
          data.cell.styles.fontStyle = 'bold';
        }
        return;
      }
      if (showPositions && data.column.index === 0) {
        const pos = positions?.get(row);
        if (pos?.rank === 1) {
          data.cell.styles.fillColor = TOP_1_BG_RGB;
          data.cell.styles.textColor = TOP_1_TEXT_RGB;
          data.cell.styles.fontStyle = 'bold';
        } else if (pos?.rank === 2) {
          data.cell.styles.fillColor = TOP_2_BG_RGB;
          data.cell.styles.fontStyle = 'bold';
        } else if (pos?.rank === 3) {
          data.cell.styles.fillColor = TOP_3_BG_RGB;
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
    margin: { left: marginX, right: marginX, bottom: 44 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 400;
  drawSignatures(doc, theme, finalY + 58, marginX, 'Subject / Class Teacher', 'Principal / Exam Controller');
  applyFootersToAllPages(doc, theme, institute, marginX);
  const slug = test.title.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  doc.save(`${institute.code.toLowerCase()}_${slug || 'Class_Test'}_Results.pdf`);
}

export interface EmptyMarkSheetPdfOptions {
  title: string;
  term: string;
  assessmentType: string;
  testDate: string;
  maxMarksMode: MarksheetMaxMarksMode;
  customMaxMarksBySubject: Record<string, number>;
  classLayout: MarksheetClassLayout;
  includeLogo?: boolean;
  logoDataUrl?: string | null;
  includeAdmissionNo: boolean;
  includeTotalColumn: boolean;
  includeRemarksColumn: boolean;
  includeSubjectBreakdown?: boolean;
  includeDate?: boolean;
  includePageNumbers?: boolean;
  includeSummaryCards?: boolean;
  includeNote?: boolean;
  includeInvigilatorSignature?: boolean;
  includePrincipalSignature?: boolean;
  extraBlankRows: number;
  extraBlankRowsBySection?: Record<string, number>;
  designMode: 'standard' | 'pro';
  fontSize?: number;
}

export async function resolveInstituteLogoDataUrl(
  institute: Pick<Institute, 'logoUrl' | 'logoKey'>,
  token?: string | null,
  overrideUrl?: string | null
): Promise<string | null> {
  const source = (overrideUrl || institute.logoUrl || '').trim();
  const rasterizeToPng = (imgSrc: string): Promise<string | null> =>
    new Promise((resolve) => {
      if (typeof document === 'undefined' || typeof Image === 'undefined') {
        resolve(null);
        return;
      }
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        try {
          const size = 160;
          const canvas = document.createElement('canvas');
          const natW = img.naturalWidth || size;
          const natH = img.naturalHeight || size;
          const scale = Math.min(size / natW, size / natH);
          canvas.width = Math.max(1, Math.round(natW * scale));
          canvas.height = Math.max(1, Math.round(natH * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/png'));
        } catch {
          resolve(null);
        }
      };
      img.onerror = () => resolve(null);
      img.src = imgSrc;
    });

  if (source && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(source)) {
    return source;
  }
  if (source && /^data:image\/svg\+xml/i.test(source)) {
    return await rasterizeToPng(source);
  }
  if (source && (source.startsWith('/') || /^https?:\/\//i.test(source))) {
    try {
      const res = await fetch(source);
      if (res.ok) {
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        try {
          const png = await rasterizeToPng(objUrl);
          if (png) return png;
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      }
    } catch {
      // Fallback below
    }
  }
  if (institute.logoKey && token) {
    try {
      const res = await fetch(`/api/storage/file?key=${encodeURIComponent(institute.logoKey)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const blob = await res.blob();
        const objUrl = URL.createObjectURL(blob);
        try {
          const png = await rasterizeToPng(objUrl);
          if (png) return png;
        } finally {
          URL.revokeObjectURL(objUrl);
        }
      }
    } catch {
      // Return null cleanly
    }
  }
  return null;
}

function drawInstituteBadgeLogo(params: {
  doc: jsPDF;
  x: number;
  y: number;
  size: number;
  logoDataUrl?: string | null;
  instituteName: string;
  isSimple: boolean;
  theme: PdfThemePalette;
}): void {
  const { doc, x, y, size, logoDataUrl, instituteName, isSimple, theme } = params;
  if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
    try {
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(x, y, size, size, 4, 4, 'F');
      if (isSimple) {
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.5);
        doc.roundedRect(x, y, size, size, 4, 4, 'S');
      }
      doc.addImage(logoDataUrl, getImageFormat(logoDataUrl), x + 2, y + 2, size - 4, size - 4);
      return;
    } catch {
      // Fall back to clean monogram if image decode fails
    }
  }
  const initials = instituteName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'EN';
  doc.setFillColor(...(isSimple ? ([30, 41, 59] as RgbTuple) : WHITE_RGB));
  doc.roundedRect(x, y, size, size, 6, 6, 'F');
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(size * 0.36);
  doc.setTextColor(...(isSimple ? WHITE_RGB : theme.primary));
  doc.text(initials, x + size / 2, y + size * 0.63, { align: 'center' });
}

function drawEmptySheetSimpleHeader(params: {
  doc: jsPDF;
  title: string;
  instituteName: string;
  subtitle: string;
  metaLine: string;
  marginX: number;
  font: PdfThemePalette['font'];
  theme: PdfThemePalette;
  showLogo: boolean;
  logoDataUrl?: string | null;
}): number {
  const { doc, title, instituteName, subtitle, metaLine, marginX, font, theme, showLogo, logoDataUrl } = params;
  const pageW = doc.internal.pageSize.getWidth();
  const availW = pageW - marginX * 2;
  const logoSize = showLogo ? 36 : 0;
  const logoGap = showLogo ? 10 : 0;
  const textX = marginX + logoSize + logoGap;
  const textAvailW = availW - logoSize - logoGap;

  doc.setDrawColor(30, 41, 59);
  doc.setLineWidth(1.1);
  doc.line(marginX, 20, pageW - marginX, 20);

  if (showLogo) {
    drawInstituteBadgeLogo({
      doc,
      x: marginX,
      y: 26,
      size: logoSize,
      logoDataUrl,
      instituteName,
      isSimple: true,
      theme,
    });
  }

  const cleanRightTitle = title || 'MARK SHEET';
  doc.setFont(font, 'bold');
  doc.setFontSize(10);
  const titleBadgeW = Math.min(185, doc.getTextWidth(cleanRightTitle) + 8);
  const instMaxW = Math.max(120, textAvailW - titleBadgeW - 10);

  doc.setFontSize(13.5);
  const instLines = doc.splitTextToSize(instituteName, instMaxW) as string[];
  doc.setTextColor(15, 23, 42);
  let cursorY = 36;
  instLines.forEach((line, idx) => {
    doc.text(line, textX, cursorY + idx * 14);
  });

  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  doc.text(cleanRightTitle, pageW - marginX, 36, { align: 'right', maxWidth: titleBadgeW });

  cursorY += Math.max(1, instLines.length) * 14;
  if (subtitle) {
    doc.setFont(font, 'normal');
    doc.setFontSize(8.4);
    doc.setTextColor(51, 65, 85);
    const subLines = doc.splitTextToSize(subtitle, textAvailW) as string[];
    subLines.forEach((line, idx) => {
      doc.text(line, textX, cursorY + idx * 11);
    });
    cursorY += subLines.length * 11;
  }

  if (metaLine) {
    doc.setFont(font, 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    const metaLines = doc.splitTextToSize(metaLine, textAvailW) as string[];
    metaLines.forEach((line, idx) => {
      doc.text(line, textX, cursorY + idx * 10);
    });
    cursorY += metaLines.length * 10;
  }

  const bottomY = Math.max(cursorY + 3, showLogo ? 26 + logoSize + 7 : 62);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.6);
  doc.line(marginX, bottomY, pageW - marginX, bottomY);
  return bottomY + 10;
}

function drawEmptySheetProHeader(params: {
  doc: jsPDF;
  theme: PdfThemePalette;
  instituteName: string;
  title: string;
  subtitle: string;
  metaLine: string;
  marginX: number;
  showLogo: boolean;
  logoDataUrl?: string | null;
  includeDate: boolean;
}): number {
  const { doc, theme, instituteName, title, subtitle, metaLine, marginX, showLogo, logoDataUrl, includeDate } = params;
  const pageW = doc.internal.pageSize.getWidth();
  const availW = pageW - marginX * 2;
  const logoSize = showLogo ? 40 : 0;
  const logoGap = showLogo ? 12 : 0;
  const textX = marginX + logoSize + logoGap;
  const badgeW = theme.settings.headerBadgeText.trim() ? 96 : includeDate ? 78 : 0;
  const textAvailW = Math.max(180, availW - logoSize - logoGap - badgeW);

  const displayTitle = `${instituteName}${title ? ` — ${title}` : ''}`;
  const finalSubtitle =
    theme.settings.customHeaderTagline.trim()
      ? `${theme.settings.customHeaderTagline.trim()}${subtitle ? `  ·  ${subtitle}` : ''}`
      : subtitle;

  doc.setFont(theme.font, 'bold');
  doc.setFontSize(14);
  const titleLines = doc.splitTextToSize(displayTitle, textAvailW) as string[];
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8.5);
  const subLines = finalSubtitle ? (doc.splitTextToSize(finalSubtitle, textAvailW) as string[]) : [];
  doc.setFontSize(7.8);
  const metaLines = metaLine ? (doc.splitTextToSize(metaLine, textAvailW) as string[]) : [];

  const textStackH = titleLines.length * 16 + subLines.length * 11 + metaLines.length * 10;
  const headerH = Math.max(showLogo ? 68 : 62, 22 + textStackH + 12);

  drawWatermark(doc, theme);

  doc.setFillColor(...theme.primary);
  doc.rect(0, 0, pageW, headerH, 'F');

  if (theme.settings.showCornerShapes) {
    doc.setFillColor(...theme.secondary);
    doc.triangle(pageW - 130, 0, pageW, 0, pageW, headerH, 'F');
    doc.setFillColor(...theme.accent);
    doc.triangle(pageW - 52, 0, pageW, 0, pageW, headerH * 0.65, 'F');
  }

  if (theme.settings.multiColorRibbon) {
    drawMultiColorRibbon(doc, 0, headerH, pageW, 4, theme);
  }

  if (showLogo) {
    drawInstituteBadgeLogo({
      doc,
      x: marginX,
      y: Math.round((headerH - logoSize) / 2),
      size: logoSize,
      logoDataUrl,
      instituteName,
      isSimple: false,
      theme,
    });
  }

  let cursorY = 26;
  doc.setTextColor(...theme.headerText);
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(14);
  titleLines.forEach((line, idx) => {
    doc.text(line, textX, cursorY + idx * 16);
  });
  cursorY += titleLines.length * 16;

  if (subLines.length > 0) {
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(8.5);
    subLines.forEach((line, idx) => {
      doc.text(line, textX, cursorY + idx * 11);
    });
    cursorY += subLines.length * 11;
  }

  if (metaLines.length > 0) {
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(7.8);
    metaLines.forEach((line, idx) => {
      doc.text(line, textX, cursorY + idx * 10);
    });
  }

  if (theme.settings.headerBadgeText.trim()) {
    const label = theme.settings.headerBadgeText.trim().toUpperCase();
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(7);
    const pillW = Math.max(54, doc.getTextWidth(label) + 14);
    const pillX = pageW - marginX - pillW;
    doc.setFillColor(...theme.accent);
    doc.roundedRect(pillX, 16, pillW, 16, 8, 8, 'F');
    doc.setTextColor(...WHITE_RGB);
    doc.text(label, pillX + pillW / 2, 26.5, { align: 'center' });
  }

  return headerH + (theme.settings.multiColorRibbon ? 14 : 12);
}

function drawSectionBreakdownPanel(params: {
  doc: jsPDF;
  theme: PdfThemePalette;
  isSimple: boolean;
  y: number;
  marginX: number;
  breakdownFontSize?: number;
  lines: Array<{
    sectionLabel: string;
    className: string;
    subjects: string[];
    studentCount: number;
  }>;
}): number {
  const { doc, theme, isSimple, y, marginX, breakdownFontSize = 7.8, lines } = params;
  if (lines.length === 0) return y;
  const pageW = doc.internal.pageSize.getWidth();
  const availW = pageW - marginX * 2;
  const lineH = Math.max(10.5, Math.round(breakdownFontSize * 1.48 * 10) / 10);
  const titleFontSize = Math.max(6.8, Math.round((breakdownFontSize - 0.1) * 10) / 10);

  // Measure wrapped text height BEFORE drawing border so lines never collide or overflow the box!
  const measured = lines.map((line) => {
    const prefix = `Sec ${line.sectionLabel} (${line.studentCount} students): `;
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(breakdownFontSize);
    const prefixW = doc.getTextWidth(prefix);
    doc.setFont(theme.font, 'normal');
    const subText = line.subjects.length > 0 ? line.subjects.join(', ') : 'No subjects selected';
    const maxSubW = Math.max(60, availW - prefixW - 20);
    const wrapped = doc.splitTextToSize(subText, maxSubW) as string[];
    return { prefix, prefixW, wrapped };
  });

  const totalTextLines = measured.reduce((sum, m) => sum + Math.max(1, m.wrapped.length), 0);
  const headerTop = Math.max(13, Math.ceil(titleFontSize * 1.7));
  const boxH = headerTop + 9 + totalTextLines * lineH + 5;

  if (isSimple) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.6);
    doc.rect(marginX, y, availW, boxH, 'FD');
    doc.setTextColor(15, 23, 42);
  } else {
    doc.setFillColor(...theme.tint);
    doc.setDrawColor(...theme.border);
    doc.setLineWidth(0.6);
    doc.roundedRect(marginX, y, availW, boxH, 4, 4, 'FD');
    doc.setFillColor(...theme.secondary);
    doc.rect(marginX, y, 4, boxH, 'F');
    doc.setTextColor(...theme.primary);
  }

  doc.setFont(theme.font, 'bold');
  doc.setFontSize(titleFontSize);
  doc.text('SUBJECT BREAKDOWN BY SECTION', marginX + 10, y + headerTop);

  doc.setFontSize(breakdownFontSize);
  doc.setTextColor(...INK_RGB);
  let rowY = y + headerTop + Math.max(11, Math.ceil(breakdownFontSize * 1.45));
  measured.forEach((m) => {
    doc.setFont(theme.font, 'bold');
    doc.text(m.prefix, marginX + 10, rowY);
    doc.setFont(theme.font, 'normal');
    m.wrapped.forEach((wLine, wIdx) => {
      doc.text(wLine, marginX + 10 + m.prefixW, rowY + wIdx * lineH);
    });
    rowY += Math.max(1, m.wrapped.length) * lineH;
  });

  return y + boxH + 10;
}

function drawSectionGroupHeading(params: {
  doc: jsPDF;
  theme: PdfThemePalette;
  isSimple: boolean;
  y: number;
  marginX: number;
  label: string;
  subjectCount: number;
  studentCount: number;
  titleFontSize?: number;
  detailFontSize?: number;
}): number {
  const {
    doc,
    theme,
    isSimple,
    y,
    marginX,
    label,
    subjectCount,
    studentCount,
    titleFontSize = 8.8,
    detailFontSize = 7.6,
  } = params;
  const pageW = doc.internal.pageSize.getWidth();
  const availW = pageW - marginX * 2;
  const barH = Math.max(18, Math.ceil(titleFontSize * 2.05));
  const baselineY = y + (barH + titleFontSize * 0.7) / 2;

  if (isSimple) {
    doc.setFillColor(241, 245, 249);
    doc.setDrawColor(100, 116, 139);
    doc.setLineWidth(0.5);
    doc.rect(marginX, y, availW, barH, 'FD');
    doc.setTextColor(15, 23, 42);
  } else {
    doc.setFillColor(...theme.tint);
    doc.setDrawColor(...theme.border);
    doc.setLineWidth(0.5);
    doc.rect(marginX, y, availW, barH, 'FD');
    doc.setFillColor(...theme.primary);
    doc.rect(marginX, y, 3.5, barH, 'F');
    doc.setTextColor(...theme.primary);
  }

  doc.setFont(theme.font, 'bold');
  doc.setFontSize(titleFontSize);
  doc.text(label, marginX + 9, baselineY, { maxWidth: availW - 150 });

  doc.setFont(theme.font, 'normal');
  doc.setFontSize(detailFontSize);
  doc.setTextColor(...MUTED_RGB);
  doc.text(
    `${subjectCount} Subject(s)  ·  ${studentCount} Student(s)`,
    pageW - marginX - 8,
    baselineY,
    { align: 'right' }
  );

  return y + barH + 5;
}

export function exportEmptyMarkSheetPdf(params: {
  institute: Institute;
  scope: ResolvedMarksheetScope;
  selectedSubjects: string[];
  customSubjectKeys?: string[];
  options: EmptyMarkSheetPdfOptions;
  designOverride?: Partial<PdfDesignSettings> | null;
}): void {
  const {
    institute,
    scope,
    selectedSubjects,
    customSubjectKeys = [],
    options,
    designOverride,
  } = params;

  const showLogo = options.includeLogo ?? true;
  const includeSubjectBreakdown = options.includeSubjectBreakdown ?? true;
  const includeDate = options.includeDate ?? true;
  const includePageNumbers = options.includePageNumbers ?? true;
  const includeSummaryCards = options.includeSummaryCards ?? true;
  const includeNote = options.includeNote ?? true;
  const includeInvigilatorSignature = options.includeInvigilatorSignature ?? true;
  const includePrincipalSignature = options.includePrincipalSignature ?? true;
  const hasAnySignature = includeInvigilatorSignature || includePrincipalSignature;
  const hasFooter = true; // institute footer line; page no & date are independently controlled
  const fontScale = computeMarksheetFontScale(options.fontSize);

  const isSimple = options.designMode === 'standard';
  const effectiveOverride: Partial<PdfDesignSettings> = isSimple
    ? {
        ...(designOverride || {}),
        mode: 'standard',
        borderStyle: 'grid',
        stripedRows: false,
        showHeaderDate: includeDate,
        showPageNumbers: includePageNumbers,
      }
    : {
        ...(designOverride || {}),
        mode: 'pro',
        borderStyle: 'grid',
        showHeaderDate: includeDate,
        showPageNumbers: includePageNumbers,
      };
  const theme = getTheme(effectiveOverride);

  const customKeySet = new Set(customSubjectKeys.map((k) => k.trim().toLowerCase()));
  const sectionLabelById = new Map(
    scope.sections.map((s) => [s.id, getShortSectionLabel(s)])
  );

  const useSeparatePages =
    scope.kind === 'class' &&
    scope.sections.length > 1 &&
    options.classLayout === 'separate_pages';

  // Sections with identical subjects share one table; sections with distinct subjects each get their own clean table.
  const subjectGroups = buildMarksheetSubjectGroups({
    scope,
    selectedSubjects,
    customSubjectKeys: Array.from(customKeySet),
    forceSeparatePerSection: useSeparatePages,
  }).filter((g) => g.subjects.length > 0);

  const groupsToRender =
    subjectGroups.length > 0
      ? subjectGroups
      : [
          {
            key: 'default',
            sections: scope.sections,
            sectionLabels: scope.sections.map((s) => getShortSectionLabel(s)),
            label: scope.label,
            subjects: selectedSubjects,
            students: scope.students,
          },
        ];

  const maxSubjectCountForOrientation = Math.max(
    ...groupsToRender.map((g) => g.subjects.length),
    1
  );

  const orientation =
    maxSubjectCountForOrientation + (options.includeAdmissionNo ? 1 : 0) + (options.includeRemarksColumn ? 1 : 0) >= 5
      ? 'landscape'
      : 'portrait';

  const doc = new jsPDF({
    unit: 'pt',
    format: 'a4',
    orientation,
  });

  // Never print "Empty Mark Sheet" in the PDF title or metadata
  const cleanTitle = options.title.trim() || 'Mark Sheet';
  const typeLabel = options.assessmentType ? options.assessmentType.toUpperCase() : 'TEST';
  const termLabel = options.term || 'Term 3';
  const dateLabel = options.testDate || new Date().toISOString().slice(0, 10);
  const marginX = 30;
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const availW = pageW - marginX * 2;

  const countGroupExtraRows = (secs: ReadonlyArray<ClassSection>) =>
    secs.reduce(
      (sum, sec) =>
        sum +
        getSectionExtraBlankCount({
          classId: sec.id,
          defaultExtraBlankRows: options.extraBlankRows,
          extraBlankRowsBySection: options.extraBlankRowsBySection,
        }),
      0
    );

  const drawPageTopChrome = (params2: {
    pageTitle: string;
    pageSubtitle: string;
    metaLine: string;
    cardScopeLabel: string;
    cardSubjectCount: number;
    cardStudentCount: number;
    cardMaxLabel: string;
    showBreakdownHere: boolean;
  }): number => {
    const {
      pageTitle,
      pageSubtitle,
      metaLine,
      cardScopeLabel,
      cardSubjectCount,
      cardStudentCount,
      cardMaxLabel,
      showBreakdownHere,
    } = params2;

    let y = isSimple
      ? drawEmptySheetSimpleHeader({
          doc,
          instituteName: institute.name,
          title: pageTitle,
          subtitle: pageSubtitle,
          metaLine,
          marginX,
          font: theme.font,
          theme,
          showLogo,
          logoDataUrl: options.logoDataUrl,
        })
      : drawEmptySheetProHeader({
          doc,
          theme,
          instituteName: institute.name,
          title: pageTitle,
          subtitle: pageSubtitle,
          metaLine,
          marginX,
          showLogo,
          logoDataUrl: options.logoDataUrl,
          includeDate,
        });

    if (!isSimple && includeSummaryCards) {
      y = drawSummaryCards(doc, theme, y, marginX, [
        { label: 'Class / Section', value: cardScopeLabel, tone: 'primary' },
        { label: 'Subjects', value: String(cardSubjectCount), tone: 'secondary' },
        { label: 'Students', value: String(cardStudentCount), tone: 'accent' },
        { label: 'Total Full Marks', value: cardMaxLabel, tone: 'primary' },
      ]);
    }

    if (showBreakdownHere && includeSubjectBreakdown && scope.sectionBreakdowns.length > 1) {
      const breakdownLines = buildSectionBreakdownLines(scope.sectionBreakdowns, selectedSubjects);
      y = drawSectionBreakdownPanel({
        doc,
        theme,
        isSimple,
        y,
        marginX,
        breakdownFontSize: fontScale.breakdownFontSize,
        lines: breakdownLines,
      });
    }

    return y;
  };

  const renderFooterBlock = (afterY: number) => {
    const pos = computeMarksheetBottomPositions({
      pageH,
      lastTableFinalY: afterY,
      includeNote,
      includeInvigilatorSignature,
      includePrincipalSignature,
      hasFooter,
      noteFontSize: fontScale.noteFontSize,
    });

    if (!includeNote && !hasAnySignature) return;

    if (pos.needsNewPage) {
      doc.addPage();
    }

    if (includeNote && pos.noteY !== null) {
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(fontScale.noteFontSize);
      doc.setTextColor(...MUTED_RGB);
      doc.text(
        'Note: Write obtained marks clearly in each box (or "AB" for Absent).',
        marginX,
        pos.noteY,
        { maxWidth: availW }
      );
    }

    if (hasAnySignature && pos.sigLineY !== null) {
      drawSignatures(
        doc,
        theme,
        pos.sigLineY,
        marginX,
        'Subject / Invigilating Teacher',
        'Principal / Exam Controller',
        {
          showLeft: includeInvigilatorSignature,
          showRight: includePrincipalSignature,
          ignoreThemeFlag: true,
          exactY: true,
        }
      );
    }
  };

  const renderSectionTable = (params2: {
    groupLabel: string;
    groupSections: ClassSection[];
    groupSubjects: string[];
    groupStudents: StudentRecord[];
    showSectionColumn: boolean;
    startY: number;
  }): number => {
    const {
      groupLabel,
      groupSections,
      groupSubjects,
      groupStudents,
      showSectionColumn,
      startY,
    } = params2;

    const isBlankMax = options.maxMarksMode === 'blank';
    const sumCustomMax = groupSubjects.reduce((acc, sub) => {
      const val = Number(options.customMaxMarksBySubject[sub.trim().toLowerCase()]);
      return acc + (Number.isFinite(val) && val > 0 ? Math.round(val) : 100);
    }, 0);

    // Every section (1st, 2nd, 3rd...) gets the EXACT same clean heading bar before its table
    const tableY = drawSectionGroupHeading({
      doc,
      theme,
      isSimple,
      y: startY,
      marginX,
      label: groupLabel,
      subjectCount: groupSubjects.length,
      studentCount: groupStudents.length,
      titleFontSize: fontScale.sectionTitleFontSize,
      detailFontSize: fontScale.noteFontSize,
    });

    const fixedCols: string[] = ['Roll'];
    if (showSectionColumn) fixedCols.push('Sec');
    if (options.includeAdmissionNo) fixedCols.push('Adm No');
    fixedCols.push('Student Name');

    const trailingCols: string[] = [];
    if (options.includeTotalColumn) trailingCols.push('Total');
    if (options.includeRemarksColumn) trailingCols.push('Remarks');

    const headRow1 = [...fixedCols, ...groupSubjects, ...trailingCols];
    const headRow2: string[] = [
      ...fixedCols.map((_, idx) => (idx === fixedCols.length - 1 ? 'Full Marks' : '')),
      ...groupSubjects.map((sub) => {
        if (isBlankMax) return '_____';
        const val = Number(options.customMaxMarksBySubject[sub.trim().toLowerCase()]);
        return Number.isFinite(val) && val > 0 ? `/ ${Math.round(val)}` : '/ ___';
      }),
      ...(options.includeTotalColumn ? [isBlankMax ? '_____' : `/ ${sumCustomMax}`] : []),
      ...(options.includeRemarksColumn ? [''] : []),
    ];

    const rowSlots = buildMarksheetGroupRowSlots({
      sections: groupSections,
      students: groupStudents,
      defaultExtraBlankRows: options.extraBlankRows,
      extraBlankRowsBySection: options.extraBlankRowsBySection,
    });

    const bodyRows: string[][] = rowSlots.map((slot) => {
      if (slot.student) {
        const stu = slot.student;
        const fixedValues: string[] = [stu.rollNo || '—'];
        if (showSectionColumn) fixedValues.push(sectionLabelById.get(stu.classId) || stu.section || '—');
        if (options.includeAdmissionNo) fixedValues.push(stu.admissionNo || '—');
        fixedValues.push(stu.fullName);
        return [...fixedValues, ...groupSubjects.map(() => ''), ...trailingCols.map(() => '')];
      }
      const blankFixed: string[] = [''];
      if (showSectionColumn) blankFixed.push(slot.sectionLabel);
      if (options.includeAdmissionNo) blankFixed.push('');
      blankFixed.push('');
      return [...blankFixed, ...groupSubjects.map(() => ''), ...trailingCols.map(() => '')];
    });

    const metrics = computeMarksheetVerticalLayout({
      pageH,
      startY: tableY,
      rowCount: bodyRows.length,
      subjectCount: groupSubjects.length,
      includeNote,
      includeInvigilatorSignature,
      includePrincipalSignature,
      hasFooter,
      fontSize: fontScale.bodyFontSize,
    });

    const rollW = 32;
    const secW = showSectionColumn ? 30 : 0;
    const admW = options.includeAdmissionNo ? 58 : 0;
    const nameW = Math.min(165, Math.max(108, availW * (groupSubjects.length >= 8 ? 0.21 : 0.24)));
    const totalW = options.includeTotalColumn ? (groupSubjects.length >= 8 ? 44 : 48) : 0;
    const remarksW = options.includeRemarksColumn ? (groupSubjects.length >= 8 ? 64 : 74) : 0;
    const remainingForSubs = Math.max(60, availW - rollW - secW - admW - nameW - totalW - remarksW);
    const eachSubW = groupSubjects.length > 0 ? remainingForSubs / groupSubjects.length : remainingForSubs;

    const autoFontSize = fontScale.bodyFontSize;
    const autoHeadFontSize = fontScale.headFontSize;

    const columnStyles: UserOptions['columnStyles'] = {
      0: { cellWidth: rollW, halign: 'center', fontStyle: 'bold' },
    };
    let cIdx = 1;
    if (showSectionColumn) {
      columnStyles[cIdx] = { cellWidth: secW, halign: 'center', fontStyle: 'bold' };
      cIdx++;
    }
    if (options.includeAdmissionNo) {
      columnStyles[cIdx] = { cellWidth: admW, halign: 'center' };
      cIdx++;
    }
    columnStyles[cIdx] = { cellWidth: nameW, halign: 'left' };
    cIdx++;
    for (let s = 0; s < groupSubjects.length; s++) {
      columnStyles[cIdx] = { cellWidth: eachSubW, halign: 'center' };
      cIdx++;
    }
    if (options.includeTotalColumn) {
      columnStyles[cIdx] = { cellWidth: totalW, halign: 'center' };
      cIdx++;
    }
    if (options.includeRemarksColumn) {
      columnStyles[cIdx] = { cellWidth: remarksW, halign: 'left' };
    }

    autoTable(doc, {
      startY: tableY,
      head: [headRow1, headRow2],
      body: bodyRows,
      theme: 'grid',
      columnStyles,
      styles: {
        font: theme.font,
        fontSize: autoFontSize,
        cellPadding: { top: metrics.autoCellPadV, bottom: metrics.autoCellPadV, left: 3.5, right: 3.5 },
        minCellHeight: metrics.autoRowH,
        valign: 'middle',
        textColor: INK_RGB,
        lineColor: isSimple ? [71, 85, 105] : theme.border,
        lineWidth: isSimple ? 0.65 : 0.7,
      },
      headStyles: isSimple
        ? {
            font: theme.font,
            fontSize: autoHeadFontSize,
            fillColor: [241, 245, 249],
            textColor: [15, 23, 42],
            fontStyle: 'bold',
            lineColor: [51, 65, 85],
            lineWidth: 0.75,
            halign: 'center',
            valign: 'middle',
            minCellHeight: metrics.headRow1H,
          }
        : {
            font: theme.font,
            fontSize: autoHeadFontSize,
            fillColor: theme.primary,
            textColor: theme.headerText,
            fontStyle: 'bold',
            lineColor: theme.accent,
            lineWidth: 0.6,
            halign: 'center',
            valign: 'middle',
            minCellHeight: metrics.headRow1H,
          },
      alternateRowStyles: isSimple
        ? { fillColor: WHITE_RGB }
        : { fillColor: mixRgb(theme.tint, WHITE_RGB, 0.72) },
      didParseCell: (data) => {
        if (data.section === 'head' && data.row.index === 1) {
          data.cell.styles.fillColor = isSimple ? [255, 255, 255] : theme.tint;
          data.cell.styles.textColor = isSimple ? [30, 41, 59] : theme.primary;
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fontSize = fontScale.uplineFontSize;
          data.cell.styles.minCellHeight = metrics.headRow2H;
          data.cell.styles.halign = 'center';
          data.cell.styles.valign = 'middle';
        }
        if (data.section === 'head' && data.row.index === 0 && data.column.index === fixedCols.length - 1) {
          data.cell.styles.halign = 'left';
        }
      },
      margin: { left: marginX, right: marginX, bottom: Math.max(46, metrics.bottomReserve) },
    });

    return (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || tableY + 120;
  };

  let lastTableFinalY = 0;
  let currentY = 0;

  groupsToRender.forEach((group, idx) => {
    const isBlankMax = options.maxMarksMode === 'blank';
    const grpSumCustomMax = group.subjects.reduce((acc, sub) => {
      const val = Number(options.customMaxMarksBySubject[sub.trim().toLowerCase()]);
      return acc + (Number.isFinite(val) && val > 0 ? Math.round(val) : 100);
    }, 0);

    const metaLine = buildMarksheetMetaLine({
      subjectCount: idx === 0 && !useSeparatePages && groupsToRender.length > 1
        ? selectedSubjects.length
        : group.subjects.length,
      studentCount: idx === 0 && !useSeparatePages && groupsToRender.length > 1
        ? scope.students.length
        : group.students.length,
      maxMarksMode: options.maxMarksMode,
      sumCustomMax: useSeparatePages || groupsToRender.length === 1 ? grpSumCustomMax : undefined,
    });

    const pageSubtitle = buildMarksheetSubtitle({
      label: useSeparatePages || groupsToRender.length === 1 ? group.label : scope.label,
      term: termLabel,
      assessmentType: typeLabel,
      testDate: dateLabel,
      includeDate,
    });

    const grpExtra = countGroupExtraRows(group.sections);
    const estNextMetrics = computeMarksheetVerticalLayout({
      pageH,
      startY: lastTableFinalY + 18,
      rowCount: group.students.length + grpExtra,
      subjectCount: group.subjects.length,
      includeNote,
      includeInvigilatorSignature,
      includePrincipalSignature,
      hasFooter,
      sectionHeadingH: Math.max(23, Math.ceil(fontScale.sectionTitleFontSize * 2.05) + 5),
      fontSize: fontScale.bodyFontSize,
    });

    const canPackInline =
      !useSeparatePages &&
      idx > 0 &&
      lastTableFinalY > 0 &&
      lastTableFinalY + 18 + estNextMetrics.estimatedGroupHeight + estNextMetrics.bottomReserve <= pageH;

    if (idx === 0) {
      currentY = drawPageTopChrome({
        pageTitle: cleanTitle,
        pageSubtitle,
        metaLine,
        cardScopeLabel: useSeparatePages || groupsToRender.length === 1 ? group.label : scope.label,
        cardSubjectCount:
          useSeparatePages || groupsToRender.length === 1 ? group.subjects.length : selectedSubjects.length,
        cardStudentCount:
          useSeparatePages || groupsToRender.length === 1 ? group.students.length : scope.students.length,
        cardMaxLabel: isBlankMax
          ? '______'
          : useSeparatePages || groupsToRender.length === 1
          ? String(grpSumCustomMax)
          : 'Per Sec',
        showBreakdownHere:
          scope.kind === 'class' && scope.sections.length > 1 && !useSeparatePages && groupsToRender.length > 1,
      });
    } else if (!canPackInline) {
      doc.addPage();
      currentY = drawPageTopChrome({
        pageTitle: cleanTitle,
        pageSubtitle,
        metaLine,
        cardScopeLabel: group.label,
        cardSubjectCount: group.subjects.length,
        cardStudentCount: group.students.length,
        cardMaxLabel: isBlankMax ? '______' : String(grpSumCustomMax),
        showBreakdownHere: false,
      });
    } else {
      currentY = lastTableFinalY + 18;
    }

    lastTableFinalY = renderSectionTable({
      groupLabel: group.label,
      groupSections: group.sections,
      groupSubjects: group.subjects,
      groupStudents: group.students,
      showSectionColumn: group.sections.length > 1,
      startY: currentY,
    });

    const isLastGroup = idx === groupsToRender.length - 1;
    const nextGroup = groupsToRender[idx + 1];
    let nextWillPackInline = false;
    if (!useSeparatePages && nextGroup) {
      const nextExtra = countGroupExtraRows(nextGroup.sections);
      const nextMetrics = computeMarksheetVerticalLayout({
        pageH,
        startY: lastTableFinalY + 18,
        rowCount: nextGroup.students.length + nextExtra,
        subjectCount: nextGroup.subjects.length,
        includeNote,
        includeInvigilatorSignature,
        includePrincipalSignature,
        hasFooter,
        sectionHeadingH: 23,
      });
      nextWillPackInline =
        lastTableFinalY + 18 + nextMetrics.estimatedGroupHeight + nextMetrics.bottomReserve <= pageH;
    }

    if (isLastGroup || useSeparatePages || !nextWillPackInline) {
      renderFooterBlock(lastTableFinalY);
    }
  });

  applyFootersToAllPages(doc, theme, institute, marginX, {
    showDate: includeDate,
    showPageNumbers: includePageNumbers,
    showFooterText: true,
    showFooterLine: true,
  });

  const safeScope = scope.label.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const safeTitle = cleanTitle.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
  const styleSuffix = isSimple ? 'Simple' : 'Pro';
  doc.save(`${institute.code.toLowerCase()}_${safeScope}_${safeTitle}_${styleSuffix}_Marksheet.pdf`);
}
