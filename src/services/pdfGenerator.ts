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
  PDF_DENSITY_OPTIONS,
  PDF_LOGO_SIZE_OPTIONS,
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
import { buildDynamicTableConfig, sortPdfRows } from '../utils/pdfSorting';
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
const OK_TEXT_RGB: RgbTuple = [22, 101, 52];
const OK_BG_RGB: RgbTuple = [240, 253, 244];
const WARN_TEXT_RGB: RgbTuple = [146, 64, 14];
const WARN_BG_RGB: RgbTuple = [255, 251, 235];
const SIMPLE_BORDER_RGB: RgbTuple = [203, 213, 225];
const SIMPLE_RULE_RGB: RgbTuple = [30, 41, 59];
const SIMPLE_SOFT_RGB: RgbTuple = [248, 250, 252];

const cachedInstituteLogos = new Map<string, string>();

export function setCachedInstituteLogoDataUrl(instituteId: string, dataUrl: string | null): void {
  const key = (instituteId || '').trim();
  if (!key) return;
  if (dataUrl && dataUrl.startsWith('data:image/')) {
    cachedInstituteLogos.set(key, dataUrl);
  } else {
    cachedInstituteLogos.delete(key);
  }
}

export function getCachedInstituteLogoDataUrl(
  institute?: Pick<Institute, 'id' | 'logoUrl'> | null
): string | null {
  if (!institute) return null;
  const cached = cachedInstituteLogos.get(institute.id);
  if (cached) return cached;
  if (institute.logoUrl && institute.logoUrl.startsWith('data:image/')) {
    return institute.logoUrl;
  }
  return null;
}

function getLogoSizePt(theme: PdfThemePalette, compact?: boolean): number {
  const found = PDF_LOGO_SIZE_OPTIONS.find((o) => o.id === theme.settings.logoSize);
  const base = theme.isPro ? (found?.pt ?? 40) : 36;
  return compact ? Math.max(26, Math.round(base * 0.78)) : base;
}

function getStatusColorPair(
  rawStatus: string
): { text: RgbTuple; fill: RgbTuple } | null {
  const s = (rawStatus || '').trim().toUpperCase();
  if (s === 'PAID' || s === 'PRESENT' || s === 'PASS' || s === 'WAIVED') {
    return { text: OK_TEXT_RGB, fill: OK_BG_RGB };
  }
  if (s === 'OVERDUE' || s === 'UNPAID' || s === 'ABSENT' || s === 'FAIL') {
    return { text: FAIL_TEXT_RGB, fill: FAIL_ROW_BG_RGB };
  }
  if (s === 'PARTIAL' || s === 'LATE' || s === 'LEAVE' || s === 'EXCUSED' || s === 'PENDING') {
    return { text: WARN_TEXT_RGB, fill: WARN_BG_RGB };
  }
  return null;
}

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
  institute?: Pick<Institute, 'id' | 'name' | 'logoUrl' | 'logoKey' | 'phone' | 'code'>;
  logoDataUrl?: string | null;
  documentLabel?: string;
}): number {
  const {
    doc,
    theme,
    title,
    subtitle,
    metaLine,
    marginX,
    compact,
    institute,
    logoDataUrl,
    documentLabel,
  } = params;
  const pageW = doc.internal.pageSize.getWidth();
  const { layout, showCornerShapes, multiColorRibbon, headerBadgeText, showHeaderDate } =
    theme.settings;

  const resolvedLogo = logoDataUrl ?? getCachedInstituteLogoDataUrl(institute);
  const showLogo = theme.settings.showLogo && Boolean(institute || resolvedLogo);
  const logoSize = showLogo ? getLogoSizePt(theme, compact) : 0;
  const logoGap = showLogo ? (compact ? 9 : 12) : 0;

  const effectiveSubtitle = theme.settings.showHeaderSubtitle ? subtitle : '';
  const effectiveMetaLine = theme.settings.showHeaderMeta ? metaLine : undefined;
  const dateSuffix = showHeaderDate ? new Date().toLocaleDateString() : '';
  const finalSubtitle =
    theme.isPro && theme.settings.customHeaderTagline.trim()
      ? `${theme.settings.customHeaderTagline.trim()}${effectiveSubtitle ? `  ·  ${effectiveSubtitle}` : ''}`
      : effectiveSubtitle;

  // Watermark drawn behind content on first page
  drawWatermark(doc, theme);

  // Outer executive frame
  if (theme.isPro && layout === 'executive') {
    doc.setDrawColor(...theme.primary);
    doc.setLineWidth(1.4);
    doc.rect(14, 14, pageW - 28, doc.internal.pageSize.getHeight() - 28);
    doc.setDrawColor(...theme.accent);
    doc.setLineWidth(0.6);
    doc.rect(18, 18, pageW - 36, doc.internal.pageSize.getHeight() - 36);
  }

  // Standard (Simple) PDF: clean, print-friendly white header with crisp ink rule & logo
  if (!theme.isPro) {
    const topBarY = compact ? 16 : 20;
    const contentTop = topBarY + (compact ? 9 : 12);
    const rightColW = documentLabel || dateSuffix ? (compact ? 112 : 140) : 0;
    const textX = marginX + logoSize + logoGap;
    const textMaxW = Math.max(120, pageW - marginX * 2 - logoSize - logoGap - rightColW - 8);

    doc.setFillColor(...SIMPLE_RULE_RGB);
    doc.rect(marginX, topBarY, pageW - marginX * 2, 2.2, 'F');

    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 12.5 : 15.5);
    const titleLines = doc.splitTextToSize(title, textMaxW) as string[];
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(compact ? 7.8 : 8.8);
    const subLines = finalSubtitle ? (doc.splitTextToSize(finalSubtitle, textMaxW) as string[]) : [];
    doc.setFontSize(compact ? 7.4 : 8.2);
    const metaLines = effectiveMetaLine ? (doc.splitTextToSize(effectiveMetaLine, textMaxW) as string[]) : [];

    const titleLineH = compact ? 14 : 17.5;
    const subLineH = compact ? 10 : 11.5;
    const metaLineH = compact ? 9.5 : 10.5;
    const stackH =
      titleLines.length * titleLineH +
      subLines.length * subLineH +
      metaLines.length * metaLineH;
    const innerH = Math.max(logoSize, stackH);
    const bottomLineY = contentTop + innerH + (compact ? 7 : 10);

    if (showLogo) {
      drawInstituteBadgeLogo({
        doc,
        x: marginX,
        y: contentTop + Math.max(0, (innerH - logoSize) / 2),
        size: logoSize,
        logoDataUrl: resolvedLogo,
        instituteName: institute?.name || title,
        isSimple: true,
        theme,
      });
    }

    let cy = contentTop + (compact ? 10.5 : 12.5);
    doc.setTextColor(...SIMPLE_RULE_RGB);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 12.5 : 15.5);
    titleLines.forEach((line, i) => doc.text(line, textX, cy + i * titleLineH));
    cy += titleLines.length * titleLineH;

    if (subLines.length > 0) {
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(compact ? 7.8 : 8.8);
      doc.setTextColor(...MUTED_RGB);
      subLines.forEach((line, i) => doc.text(line, textX, cy + i * subLineH));
      cy += subLines.length * subLineH;
    }

    if (metaLines.length > 0) {
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(compact ? 7.4 : 8.2);
      doc.setTextColor(71, 85, 105);
      metaLines.forEach((line, i) => doc.text(line, textX, cy + i * metaLineH));
    }

    if (documentLabel) {
      doc.setFont(theme.font, 'bold');
      doc.setFontSize(compact ? 7.8 : 8.8);
      doc.setTextColor(...SIMPLE_RULE_RGB);
      doc.text(documentLabel.toUpperCase(), pageW - marginX, contentTop + 12, {
        align: 'right',
        maxWidth: rightColW,
      });
    }
    if (dateSuffix) {
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(compact ? 7.2 : 8);
      doc.setTextColor(...MUTED_RGB);
      doc.text(
        `Date: ${dateSuffix}`,
        pageW - marginX,
        contentTop + (documentLabel ? 25 : 13),
        { align: 'right' }
      );
    }

    doc.setDrawColor(...SIMPLE_BORDER_RGB);
    doc.setLineWidth(0.75);
    doc.line(marginX, bottomLineY, pageW - marginX, bottomLineY);
    return bottomLineY + (compact ? 11 : 14);
  }

  // Pro PDF Layouts (classic, modern-split, executive, bold-ribbon, minimal)
  const rightReserve =
    layout === 'modern-split'
      ? Math.round(pageW * 0.3)
      : headerBadgeText.trim() || dateSuffix
        ? compact
          ? 76
          : 108
        : 0;
  const contentLeft = layout === 'executive' ? marginX + 6 : marginX;
  const textX = contentLeft + logoSize + logoGap;
  const textMaxW = Math.max(
    140,
    pageW - contentLeft - marginX - logoSize - logoGap - rightReserve - (layout === 'modern-split' ? 14 : 6)
  );

  const titleFontSize = compact ? 13 : layout === 'bold-ribbon' ? 18 : layout === 'minimal' ? 17.5 : 16.5;
  const subFontSize = compact ? 8 : 9;
  const metaFontSize = compact ? 7.5 : 8.3;
  const titleLH = compact ? 15 : Math.round(titleFontSize * 1.18);
  const subLH = compact ? 10.5 : 12;
  const metaLH = compact ? 10 : 11;

  doc.setFont(theme.font, 'bold');
  doc.setFontSize(titleFontSize);
  const titleLines = doc.splitTextToSize(title, textMaxW) as string[];
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(subFontSize);
  const subLines = finalSubtitle ? (doc.splitTextToSize(finalSubtitle, textMaxW) as string[]) : [];
  doc.setFontSize(metaFontSize);
  const metaLines = effectiveMetaLine ? (doc.splitTextToSize(effectiveMetaLine, textMaxW) as string[]) : [];

  const textStackH =
    titleLines.length * titleLH +
    subLines.length * subLH +
    (metaLines.length > 0 ? metaLines.length * metaLH + 2 : 0);
  const minHeaderH = compact ? 64 : layout === 'bold-ribbon' ? 96 : 80;
  const padTop = layout === 'executive' ? 18 : layout === 'minimal' ? 16 : 0;
  const headerH = Math.max(minHeaderH, Math.max(logoSize, textStackH) + (compact ? 26 : 36));
  const innerTop = padTop + Math.max(12, Math.round((headerH - Math.max(logoSize, textStackH)) / 2));

  if (layout === 'classic') {
    doc.setFillColor(...theme.primary);
    doc.rect(0, 0, pageW, headerH, 'F');

    if (showCornerShapes) {
      doc.setFillColor(...theme.secondary);
      doc.triangle(pageW - 140, 0, pageW, 0, pageW, headerH, 'F');
      doc.setFillColor(...theme.accent);
      doc.triangle(pageW - 56, 0, pageW, 0, pageW, headerH * 0.65, 'F');
    }

    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, 0, headerH, pageW, 4.5, theme);
    }
  } else if (layout === 'modern-split') {
    const splitX = Math.round(pageW * 0.68);
    doc.setFillColor(...theme.primary);
    doc.rect(0, 0, splitX, headerH, 'F');
    doc.setFillColor(...theme.secondary);
    doc.rect(splitX, 0, pageW - splitX, headerH, 'F');
    doc.setFillColor(...theme.accent);
    doc.rect(splitX - 3, 0, 5, headerH, 'F');

    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, 0, headerH, pageW, 4, theme);
    }

    doc.setTextColor(...theme.headerText);
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(compact ? 8 : 9);
    const rightLabel = headerBadgeText.trim() || documentLabel || '';
    if (rightLabel) {
      doc.text(rightLabel.toUpperCase(), pageW - marginX, headerH / 2 - (dateSuffix ? 3 : -3), {
        align: 'right',
        maxWidth: pageW - splitX - marginX - 10,
      });
    }
    if (dateSuffix) {
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(compact ? 7.2 : 8.2);
      doc.text(`Issued ${dateSuffix}`, pageW - marginX, headerH / 2 + (rightLabel ? 11 : 3), {
        align: 'right',
      });
    }
  } else if (layout === 'executive') {
    doc.setFillColor(...theme.primary);
    doc.rect(18, 18, pageW - 36, headerH, 'F');
    doc.setFillColor(...theme.accent);
    doc.rect(18, 18, 8, headerH, 'F');

    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, 18, 18 + headerH, pageW - 36, 4, theme);
    }
  } else if (layout === 'bold-ribbon') {
    doc.setFillColor(...theme.primary);
    doc.rect(0, 0, pageW, headerH, 'F');
    doc.setFillColor(...theme.secondary);
    doc.rect(0, headerH - 18, pageW, 18, 'F');
    if (showCornerShapes) {
      doc.setFillColor(...theme.accent);
      doc.circle(pageW - 34, 24, 44, 'F');
      doc.setFillColor(...mixRgb(theme.secondary, theme.primary, 0.35));
      doc.circle(pageW - 14, headerH - 12, 30, 'F');
    }
    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, 0, headerH, pageW, 5.5, theme);
    }
  } else {
    // Minimal Editorial
    doc.setFillColor(...WHITE_RGB);
    doc.rect(0, 0, pageW, headerH + 14, 'F');
    if (multiColorRibbon) {
      drawMultiColorRibbon(doc, marginX, 16, pageW - marginX * 2, 4, theme);
    } else {
      doc.setFillColor(...theme.primary);
      doc.rect(marginX, 16, pageW - marginX * 2, 3, 'F');
    }
    doc.setFillColor(...theme.accent);
    doc.rect(marginX, headerH + 10, 68, 2.5, 'F');
    doc.setDrawColor(...theme.border);
    doc.setLineWidth(0.6);
    doc.line(marginX, headerH + 12, pageW - marginX, headerH + 12);
  }

  if (showLogo) {
    drawInstituteBadgeLogo({
      doc,
      x: contentLeft,
      y: innerTop + Math.max(0, (Math.max(logoSize, textStackH) - logoSize) / 2),
      size: logoSize,
      logoDataUrl: resolvedLogo,
      instituteName: institute?.name || title,
      isSimple: false,
      theme,
    });
  }

  const textBaseY =
    innerTop +
    Math.max(0, (Math.max(logoSize, textStackH) - textStackH) / 2) +
    titleFontSize * 0.85;
  doc.setTextColor(...(layout === 'minimal' ? theme.primary : theme.headerText));
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(titleFontSize);
  titleLines.forEach((line, i) => doc.text(line, textX, textBaseY + i * titleLH));
  let cy = textBaseY + titleLines.length * titleLH;

  if (subLines.length > 0) {
    doc.setTextColor(...(layout === 'minimal' ? MUTED_RGB : theme.headerText));
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(subFontSize);
    subLines.forEach((line, i) => doc.text(line, textX, cy + i * subLH));
    cy += subLines.length * subLH;
  }

  if (metaLines.length > 0) {
    doc.setTextColor(...(layout === 'minimal' ? theme.secondary : theme.headerText));
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(metaFontSize);
    metaLines.forEach((line, i) => doc.text(line, textX, cy + 2 + i * metaLH));
  }

  // Optional badge pill on non-split layouts
  if (headerBadgeText.trim() && layout !== 'modern-split' && !compact) {
    const label = headerBadgeText.trim().toUpperCase();
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(7.2);
    const pillW = Math.max(54, doc.getTextWidth(label) + 16);
    const pillX = pageW - marginX - pillW;
    const pillY = layout === 'executive' ? 30 : layout === 'minimal' ? 28 : 22;
    doc.setFillColor(...(layout === 'minimal' ? theme.primary : theme.accent));
    doc.roundedRect(pillX, pillY, pillW, 17, 8.5, 8.5, 'F');
    doc.setTextColor(...WHITE_RGB);
    doc.text(label, pillX + pillW / 2, pillY + 11.5, { align: 'center' });
    if (dateSuffix) {
      doc.setTextColor(...(layout === 'minimal' ? MUTED_RGB : theme.headerText));
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(7.6);
      doc.text(dateSuffix, pageW - marginX, pillY + 30, { align: 'right' });
    }
  } else if (dateSuffix && layout !== 'modern-split' && !compact) {
    doc.setTextColor(...(layout === 'minimal' ? MUTED_RGB : theme.headerText));
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(8);
    doc.text(dateSuffix, pageW - marginX, layout === 'executive' ? 40 : 34, { align: 'right' });
  }

  const bottomEdge =
    layout === 'executive'
      ? 18 + headerH
      : layout === 'minimal'
        ? headerH + 12
        : headerH;
  return bottomEdge + (multiColorRibbon ? 18 : 15);
}

function drawSummaryCards(
  doc: jsPDF,
  theme: PdfThemePalette,
  y: number,
  marginX: number,
  items: Array<{ label: string; value: string; tone?: 'primary' | 'secondary' | 'accent' }>
): number {
  if (!theme.settings.showSummaryCards || items.length === 0) return y;
  const pageW = doc.internal.pageSize.getWidth();
  const availW = pageW - marginX * 2;
  const gap = theme.isPro ? 10 : 0;

  // Standard (Simple) PDF: crisp ink-friendly hairline metric strip
  if (!theme.isPro) {
    const stripH = 40;
    const cellW = availW / items.length;
    doc.setFillColor(...SIMPLE_SOFT_RGB);
    doc.setDrawColor(...SIMPLE_BORDER_RGB);
    doc.setLineWidth(0.7);
    doc.rect(marginX, y, availW, stripH, 'FD');
    items.forEach((item, idx) => {
      const cx = marginX + idx * cellW;
      if (idx > 0) {
        doc.setDrawColor(...SIMPLE_BORDER_RGB);
        doc.setLineWidth(0.5);
        doc.line(cx, y + 7, cx, y + stripH - 7);
      }
      doc.setTextColor(...MUTED_RGB);
      doc.setFont(theme.font, 'normal');
      doc.setFontSize(7);
      doc.text(item.label.toUpperCase(), cx + 9, y + 15);

      const valFontSize = item.value.length > 14 ? 9.5 : 11;
      doc.setTextColor(...SIMPLE_RULE_RGB);
      doc.setFont(theme.font, 'bold');
      doc.setFontSize(valFontSize);
      doc.text(item.value, cx + 9, y + 31, { maxWidth: cellW - 16 });
    });
    return y + stripH + 13;
  }

  const cardW = (availW - gap * (items.length - 1)) / items.length;
  const cardH = 46;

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
    doc.setFontSize(7.2);
    doc.text(item.label.toUpperCase(), cx + 9, y + 17);

    doc.setTextColor(...barColor);
    doc.setFont(theme.font, 'bold');
    const maxValW = cardW - 18;
    let valSize = 12;
    doc.setFontSize(valSize);
    while (valSize > 8.5 && doc.getTextWidth(item.value) > maxValW) {
      valSize -= 0.5;
      doc.setFontSize(valSize);
    }
    doc.text(item.value, cx + 9, y + 35, { maxWidth: maxValW });
  });

  return y + cardH + 14;
}

function getAutoTableTheme(theme: PdfThemePalette, fontSize = 8.5, cellPadding = 6): Partial<UserOptions> {
  const densityCfg =
    theme.isPro
      ? PDF_DENSITY_OPTIONS.find((d) => d.id === theme.settings.density)
      : undefined;
  const effFont = Math.max(7, fontSize + (densityCfg?.fontDelta ?? 0));
  const effPad = densityCfg ? densityCfg.cellPadding : cellPadding;

  if (!theme.isPro) {
    return {
      theme: 'plain',
      styles: {
        font: theme.font,
        fontSize: effFont,
        cellPadding: effPad,
        textColor: INK_RGB,
        lineColor: SIMPLE_BORDER_RGB,
        lineWidth: { bottom: 0.45 },
        valign: 'middle',
      },
      headStyles: {
        font: theme.font,
        fillColor: SIMPLE_SOFT_RGB,
        textColor: SIMPLE_RULE_RGB,
        fontStyle: 'bold',
        lineColor: SIMPLE_RULE_RGB,
        lineWidth: { top: 0.9, bottom: 0.9 },
      },
      alternateRowStyles: {
        fillColor: [252, 252, 253],
      },
    };
  }

  const borderMode = theme.settings.borderStyle;
  const lineWidth = borderMode === 'none' ? 0 : borderMode === 'grid' ? 0.55 : 0.35;
  const tableTheme: UserOptions['theme'] =
    borderMode === 'grid' ? 'grid' : borderMode === 'none' ? 'plain' : 'striped';

  return {
    theme: tableTheme,
    styles: {
      font: theme.font,
      fontSize: effFont,
      cellPadding: effPad,
      textColor: INK_RGB,
      lineColor: theme.border,
      lineWidth,
      valign: 'middle',
    },
    headStyles: {
      font: theme.font,
      fillColor: theme.primary,
      textColor: theme.headerText,
      fontStyle: 'bold',
      lineColor: theme.accent,
      lineWidth: { bottom: 0.9 },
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
  const showDate = footerOptions?.showDate ?? theme.settings.showHeaderDate;
  const showPageNumbers = footerOptions?.showPageNumbers ?? theme.settings.showPageNumbers;
  const showFooterText = footerOptions?.showFooterText ?? theme.settings.showFooterText;
  const showFooterLine = footerOptions?.showFooterLine ?? (showFooterText || showPageNumbers);
  const totalPages = doc.getNumberOfPages();
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const contactParts = [institute.name];
  if (!theme.isPro && institute.phone) contactParts.push(institute.phone);
  const customFooter =
    theme.isPro && theme.settings.customFooterText.trim()
      ? theme.settings.customFooterText.trim()
      : showDate
      ? `${contactParts.join('  ·  ')}  ·  Generated ${new Date().toLocaleDateString()}`
      : contactParts.join('  ·  ');

  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    if (i > 1) {
      drawWatermark(doc, theme);
    }
    if (showFooterLine) {
      if (theme.isPro && theme.settings.multiColorRibbon) {
        drawMultiColorRibbon(doc, marginX, pageH - 30, pageW - marginX * 2, 2.5, theme);
      } else {
        doc.setDrawColor(...(theme.isPro ? theme.border : SIMPLE_BORDER_RGB));
        doc.setLineWidth(0.5);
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
  if (!options?.ignoreThemeFlag && !theme.settings.showSignatures) return;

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
    institute,
    documentLabel: 'Report Card',
    title: institute.name,
    subtitle: classSection?.academicYear
      ? `${institute.tagline}  |  Year ${classSection.academicYear}`
      : institute.tagline,
    metaLine: `OFFICIAL REPORT CARD — ${termLabel.toUpperCase()}`,
    marginX: 40,
  });

  // Student info card
  const cardH = showPositions && positionLabel ? 88 : 76;
  doc.setFillColor(...(theme.isPro ? theme.tint : SIMPLE_SOFT_RGB));
  doc.setDrawColor(...(theme.isPro ? theme.border : SIMPLE_BORDER_RGB));
  doc.setLineWidth(theme.isPro ? 0.8 : 0.7);
  doc.roundedRect(40, y, 515, cardH, 6, 6, 'FD');
  if (theme.isPro) {
    doc.setFillColor(...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : theme.accent));
    doc.rect(40, y, 5, cardH, 'F');
  }

  let infoX = 56;
  if (theme.settings.showStudentPhoto && photoDataUrl) {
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
  let leftInfoY = y + 41;
  if (theme.settings.showAdmissionNoColumn) {
    doc.text(`Admission No: ${student.admissionNo}`, infoX, leftInfoY);
    leftInfoY += 18;
  }
  if (theme.settings.showClassColumn) {
    doc.text(`Class & Section: ${classSection?.name || student.section}`, infoX, leftInfoY);
  }

  let rightInfoY = y + 23;
  if (theme.settings.showGpaColumn) {
    doc.setTextColor(...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : theme.isPro ? theme.primary : INK_RGB));
    doc.setFont(theme.font, 'bold');
    doc.text(`Cumulative GPA: ${summary.gpa.toFixed(2)} / 4.00`, 356, rightInfoY);
    rightInfoY += 18;
  }
  doc.setTextColor(...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : INK_RGB));
  doc.setFont(theme.font, 'normal');
  doc.text(
    theme.settings.showGradeColumn
      ? `Average Score: ${summary.averagePercentage}% (${summary.letterGrade})`
      : `Average Score: ${summary.averagePercentage}%`,
    356,
    rightInfoY
  );
  rightInfoY += 18;
  doc.setTextColor(...INK_RGB);
  doc.text(`Attendance Rate: ${attendanceRate}%`, 356, rightInfoY);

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

  const rcTable = buildDynamicTableConfig(
    [
      { key: 'subject', label: 'Subject', visible: true },
      { key: 'assessment', label: 'Assessment', visible: true },
      { key: 'term', label: 'Term', visible: true },
      { key: 'score', label: 'Score', visible: true, halign: 'right' },
      { key: 'percentage', label: 'Percentage', visible: true, halign: 'right' },
      { key: 'grade', label: 'Grade', visible: theme.settings.showGradeColumn, halign: 'center' },
      { key: 'gpa', label: 'GPA', visible: theme.settings.showGpaColumn, halign: 'right' },
      { key: 'remarks', label: 'Teacher Remarks', visible: theme.settings.showRemarksColumn },
    ],
    grades.map((g) => ({
      subject: g.subject,
      assessment: g.assessmentName,
      term: g.term,
      score: `${g.score}/${g.maxScore}`,
      percentage: `${g.percentage}%`,
      grade: g.letterGrade,
      gpa: g.gpaPoints.toFixed(1),
      remarks: g.remarks || '—',
    }))
  );

  autoTable(doc, {
    startY: y,
    head: rcTable.head,
    body: rcTable.body,
    ...getAutoTableTheme(theme, 8.8, 6.5),
    columnStyles: rcTable.columnStyles,
    didParseCell: (data) => {
      if (data.section !== 'body' || !highlightRed) return;
      const g = grades[data.row.index];
      if (!g) return;
      if (isFailingResult({ percentage: g.percentage, letterGrade: g.letterGrade, passingScore })) {
        data.cell.styles.fillColor = FAIL_ROW_BG_RGB;
        data.cell.styles.textColor = FAIL_TEXT_RGB;
        if (
          data.column.index === rcTable.visibleIndexByKey.percentage ||
          data.column.index === rcTable.visibleIndexByKey.grade
        ) {
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
    margin: { top: 34, left: 40, right: 40, bottom: 46 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 420;
  if (theme.settings.showStandingColumn || (showPositions && positionLabel)) {
    doc.setFontSize(10);
    doc.setTextColor(
      ...(highlightRed && isOverallFail ? FAIL_TEXT_RGB : theme.isPro ? theme.primary : INK_RGB)
    );
    doc.setFont(theme.font, 'bold');
    const parts: string[] = [];
    if (theme.settings.showStandingColumn) parts.push(`Academic Standing: ${summary.standing}`);
    if (showPositions && positionLabel) parts.push(`Position: ${positionLabel}`);
    doc.text(parts.join('   ·   '), 40, finalY + 28);
  }

  drawSignatures(doc, theme, finalY + 86, 40);
  applyFootersToAllPages(doc, theme, institute, 40);

  doc.save(`${student.fullName.replace(/\s+/g, '_')}_Report_Card.pdf`);
}

export function exportGradebookPdf(params: {
  institute: Institute;
  filterLabel: string;
  passingScore?: number;
  rows: Array<{
    rollNo?: string;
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
  const hasRoll = rows.some((r) => Boolean(r.rollNo?.trim()));
  const orderedRows = sortPdfRows(rows, theme.settings.studentSortBy, {
    getRoll: (r) => r.rollNo,
    getScore: (r) => r.percentage,
    getName: (r) => r.studentName,
  });
  const positions = showPositions
    ? computeStudentPositions(orderedRows, (r) => r.percentage)
    : null;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'landscape' });

  let y = drawHeader({
    doc,
    theme,
    institute,
    documentLabel: 'Gradebook',
    title: `${institute.name} — Gradebook Export`,
    subtitle: `${filterLabel}  ·  ${rows.length} record${rows.length === 1 ? '' : 's'}`,
    metaLine: 'Official Gradebook Report',
    marginX: 36,
  });

  if (rows.length > 0) {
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

  const gbTable = buildDynamicTableConfig(
    [
      { key: 'pos', label: 'Pos', visible: showPositions, halign: 'center', fontStyle: 'bold' },
      { key: 'roll', label: 'Roll', visible: theme.settings.showRollColumn && hasRoll, halign: 'center', fontStyle: 'bold' },
      { key: 'student', label: 'Student', visible: true },
      { key: 'class', label: 'Class / Section', visible: theme.settings.showClassColumn },
      { key: 'subject', label: 'Subject', visible: true },
      { key: 'assessment', label: 'Assessment', visible: true },
      { key: 'term', label: 'Term', visible: true },
      { key: 'score', label: 'Score', visible: true, halign: 'right' },
      { key: 'pct', label: '%', visible: true, halign: 'right' },
      { key: 'grade', label: 'Grade', visible: theme.settings.showGradeColumn, halign: 'center' },
      { key: 'remarks', label: 'Remarks', visible: theme.settings.showRemarksColumn },
    ],
    orderedRows.map((r) => ({
      pos: positions?.get(r)?.ordinal || '—',
      roll: r.rollNo || '—',
      student: r.studentName,
      class: r.classLabel,
      subject: r.subject,
      assessment: r.assessmentName,
      term: r.term,
      score: r.scoreText,
      pct: `${r.percentage}%`,
      grade: r.letterGrade,
      remarks: r.remarks || '—',
    }))
  );

  autoTable(doc, {
    startY: y,
    head: gbTable.head,
    body: gbTable.body,
    ...getAutoTableTheme(theme, 8.5, 6),
    columnStyles: gbTable.columnStyles,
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
        if (
          data.column.index === gbTable.visibleIndexByKey.pct ||
          data.column.index === gbTable.visibleIndexByKey.grade
        ) {
          data.cell.styles.fontStyle = 'bold';
        }
        return;
      }
      if (showPositions && data.column.index === gbTable.visibleIndexByKey.pos) {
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
    margin: { top: 34, left: 36, right: 36, bottom: 46 },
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
    rollNo?: string;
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
  const hasRoll = rows.some((r) => Boolean(r.rollNo?.trim()));
  const orderedRows = sortPdfRows(rows, theme.settings.studentSortBy, {
    getRoll: (r) => r.rollNo,
    getScore: (r) => r.averagePct,
    getName: (r) => r.studentName,
    isEligibleForRank: (r) => r.assessmentsCount > 0,
  });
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
    institute,
    documentLabel: 'Section Report',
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

  y = drawSummaryCards(doc, theme, y, 40, [
    { label: 'Evaluated', value: String(evaluatedCount || rows.length), tone: 'primary' },
    { label: 'Section Average', value: `${avgClass}%`, tone: 'secondary' },
    {
      label: 'Pass Rate',
      value: `${evaluatedCount ? Math.round((passCount / evaluatedCount) * 100) : 0}%`,
      tone: 'accent',
    },
  ]);

  const stTable = buildDynamicTableConfig(
    [
      { key: 'pos', label: 'Position', visible: showPositions, halign: 'center', fontStyle: 'bold' },
      { key: 'roll', label: 'Roll', visible: theme.settings.showRollColumn && hasRoll, halign: 'center', fontStyle: 'bold' },
      { key: 'admissionNo', label: 'Admission No', visible: theme.settings.showAdmissionNoColumn },
      { key: 'studentName', label: 'Student Name', visible: true },
      { key: 'assessmentsCount', label: 'Tests Logged', visible: true, halign: 'center' },
      { key: 'averagePct', label: 'Average %', visible: true, halign: 'right' },
      { key: 'letterGrade', label: 'Grade', visible: theme.settings.showGradeColumn, halign: 'center' },
      { key: 'gpa', label: 'GPA', visible: theme.settings.showGpaColumn, halign: 'right' },
      { key: 'status', label: 'Standing', visible: theme.settings.showStandingColumn, halign: 'center' },
    ],
    orderedRows.map((r) => ({
      pos: positions?.get(r)?.ordinal || '—',
      roll: r.rollNo || '—',
      admissionNo: r.admissionNo,
      studentName: r.studentName,
      assessmentsCount: String(r.assessmentsCount),
      averagePct: `${r.averagePct}%`,
      letterGrade: r.letterGrade,
      gpa: r.gpa.toFixed(2),
      status: r.status,
    }))
  );

  autoTable(doc, {
    startY: y,
    head: stTable.head,
    body: stTable.body,
    ...getAutoTableTheme(theme, 9, 6.5),
    columnStyles: stTable.columnStyles,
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
        if (
          data.column.index === stTable.visibleIndexByKey.averagePct ||
          data.column.index === stTable.visibleIndexByKey.letterGrade
        ) {
          data.cell.styles.fontStyle = 'bold';
        }
        return;
      }
      if (showPositions && data.column.index === stTable.visibleIndexByKey.pos) {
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
    institute,
    documentLabel: 'Attendance Register',
    title: `${institute.name} — Daily Attendance Sheet`,
    subtitle: `Date: ${date}   |   ${classLabel}   |   ${rows.length} Students`,
    metaLine: 'Official Attendance Register',
    marginX: 40,
  });

  y = drawSummaryCards(doc, theme, y, 40, [
    { label: 'Present', value: String(stats.present), tone: 'primary' },
    { label: 'Late', value: String(stats.late), tone: 'accent' },
    { label: 'Absent', value: String(stats.absent), tone: 'secondary' },
    { label: 'Leave', value: String(stats.excused), tone: 'primary' },
  ]);

  const orderedRows = sortPdfRows(
    rows,
    theme.settings.studentSortBy === 'name' ? 'name' : 'roll',
    { getRoll: (r) => r.rollNo, getName: (r) => r.studentName }
  );
  const attTable = buildDynamicTableConfig(
    [
      { key: 'roll', label: 'Roll', visible: theme.settings.showRollColumn, halign: 'center', fontStyle: 'bold' },
      { key: 'admissionNo', label: 'Admission No', visible: theme.settings.showAdmissionNoColumn },
      { key: 'student', label: 'Student', visible: true },
      { key: 'parent', label: 'Parent / Guardian', visible: theme.settings.showGuardianColumn },
      { key: 'class', label: 'Class / Section', visible: theme.settings.showClassColumn },
      { key: 'status', label: 'Status', visible: theme.settings.showStandingColumn, halign: 'center', fontStyle: 'bold' },
      { key: 'note', label: 'Note', visible: theme.settings.showRemarksColumn },
    ],
    orderedRows.map((r) => ({
      roll: r.rollNo,
      admissionNo: r.admissionNo,
      student: r.studentName,
      parent: r.parentName || '—',
      class: r.className,
      status: r.status === 'excused' ? 'LEAVE' : r.status.toUpperCase(),
      note: r.note || '—',
    }))
  );

  autoTable(doc, {
    startY: y,
    head: attTable.head,
    body: attTable.body,
    ...getAutoTableTheme(theme, 8.5, 6),
    columnStyles: attTable.columnStyles,
    didParseCell: (data) => {
      if (data.section !== 'body' || data.column.index !== attTable.visibleIndexByKey.status) return;
      const pair = getStatusColorPair(String(data.cell.raw || ''));
      if (pair) {
        data.cell.styles.textColor = pair.text;
        if (theme.isPro) {
          data.cell.styles.fillColor = pair.fill;
        }
      }
    },
    margin: { top: 34, left: 40, right: 40, bottom: 46 },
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
    institute,
    documentLabel: 'Fee Ledger',
    title: `${institute.name} — Fee Ledger Report`,
    subtitle: filterLabel,
    metaLine: `Billed: ${formatCurrency(totals.billed)}  ·  ${paidLabel}: ${formatCurrency(
      totals.collected
    )}  ·  ${paidLabel === 'Paid' ? 'Pending' : 'Outstanding'}: ${formatCurrency(totals.outstanding)}`,
    marginX: 36,
  });

  y = drawSummaryCards(doc, theme, y, 36, [
    { label: 'Total Billed', value: formatCurrency(totals.billed), tone: 'primary' },
    { label: paidLabel, value: formatCurrency(totals.collected), tone: 'secondary' },
    { label: paidLabel === 'Paid' ? 'Pending' : 'Outstanding', value: formatCurrency(totals.outstanding), tone: 'accent' },
    { label: 'Invoices', value: String(rows.length), tone: 'primary' },
  ]);

  const orderedRows =
    theme.settings.studentSortBy === 'name'
      ? sortPdfRows(rows, 'name', { getName: (r) => r.studentName })
      : rows;
  const feeTable = buildDynamicTableConfig(
    [
      { key: 'admissionNo', label: 'Admission No', visible: theme.settings.showAdmissionNoColumn },
      { key: 'student', label: 'Student', visible: true },
      { key: 'title', label: 'Invoice Title', visible: true },
      { key: 'term', label: 'Term', visible: true },
      { key: 'dueDate', label: 'Due Date', visible: true },
      { key: 'billed', label: 'Billed', visible: true, halign: 'right' },
      { key: 'paid', label: 'Paid', visible: true, halign: 'right' },
      { key: 'balance', label: 'Balance', visible: true, halign: 'right', fontStyle: 'bold' },
      { key: 'status', label: 'Status', visible: theme.settings.showStandingColumn, halign: 'center', fontStyle: 'bold' },
    ],
    orderedRows.map((r) => ({
      admissionNo: r.admissionNo,
      student: r.studentName,
      title: r.title,
      term: r.term,
      dueDate: r.dueDate,
      billed: formatCurrency(r.amountDue),
      paid: formatCurrency(r.amountPaid),
      balance: formatCurrency(Math.max(0, r.amountDue - r.amountPaid)),
      status: r.status.toUpperCase(),
    }))
  );

  autoTable(doc, {
    startY: y,
    head: feeTable.head,
    body: feeTable.body,
    ...getAutoTableTheme(theme, 8.5, 6),
    columnStyles: feeTable.columnStyles,
    didParseCell: (data) => {
      if (data.section !== 'body' || data.column.index !== feeTable.visibleIndexByKey.status) return;
      const pair = getStatusColorPair(String(data.cell.raw || ''));
      if (pair) {
        data.cell.styles.textColor = pair.text;
        if (theme.isPro) {
          data.cell.styles.fillColor = pair.fill;
        }
      }
    },
    margin: { top: 34, left: 36, right: 36, bottom: 46 },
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
    institute,
    documentLabel: 'Payroll Report',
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

  y = drawSummaryCards(doc, theme, y, 36, [
    { label: 'Faculty Count', value: String(teachers.length), tone: 'primary' },
    { label: 'Total Net Payroll', value: formatCurrency(totalNet), tone: 'secondary' },
    { label: 'Paid', value: `${paidCount} / ${teachers.length}`, tone: 'accent' },
  ]);

  const prTable = buildDynamicTableConfig(
    [
      { key: 'id', label: 'ID', visible: true },
      { key: 'teacher', label: 'Teacher', visible: true },
      { key: 'department', label: 'Department', visible: true },
      { key: 'daysPresent', label: 'Days Present', visible: true, halign: 'center' },
      { key: 'base', label: 'Base', visible: true, halign: 'right' },
      { key: 'allowances', label: 'Allowances', visible: true, halign: 'right' },
      { key: 'deductions', label: 'Deductions', visible: true, halign: 'right' },
      { key: 'netPay', label: 'Net Pay', visible: true, halign: 'right', fontStyle: 'bold' },
      { key: 'status', label: 'Status', visible: theme.settings.showStandingColumn, halign: 'center', fontStyle: 'bold' },
    ],
    body.map((r) => ({
      id: r[0],
      teacher: r[1],
      department: r[2],
      daysPresent: r[3],
      base: r[4],
      allowances: r[5],
      deductions: r[6],
      netPay: r[7],
      status: r[8],
    }))
  );

  autoTable(doc, {
    startY: y,
    head: prTable.head,
    body: prTable.body,
    ...getAutoTableTheme(theme, 8.5, 6),
    columnStyles: prTable.columnStyles,
    didParseCell: (data) => {
      if (data.section !== 'body' || data.column.index !== prTable.visibleIndexByKey.status) return;
      const pair = getStatusColorPair(String(data.cell.raw || ''));
      if (pair) {
        data.cell.styles.textColor = pair.text;
        if (theme.isPro) {
          data.cell.styles.fillColor = pair.fill;
        }
      }
    },
    margin: { top: 34, left: 36, right: 36, bottom: 46 },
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
    institute,
    documentLabel: 'Student Directory',
    title: `${institute.name} — Student Directory`,
    subtitle: `${filterLabel}  ·  ${students.length} Students`,
    metaLine: 'Official Student Directory',
    marginX: 36,
  });

  const withFee = students.filter((s) => Number(s.monthlyFee) > 0);
  const totalFee = withFee.reduce((a, s) => a + Number(s.monthlyFee || 0), 0);
  y = drawSummaryCards(doc, theme, y, 36, [
    { label: 'Total Students', value: String(students.length), tone: 'primary' },
    { label: 'Classes Covered', value: String(new Set(students.map((s) => s.classId)).size), tone: 'secondary' },
    { label: 'Total Monthly Fee', value: formatCurrency(totalFee), tone: 'accent' },
  ]);

  const orderedStudents = sortPdfRows(
    students,
    theme.settings.studentSortBy === 'name' ? 'name' : 'roll',
    { getRoll: (s) => s.rollNo, getName: (s) => s.fullName }
  );
  const dirTable = buildDynamicTableConfig(
    [
      { key: 'admissionNo', label: 'Admission No', visible: theme.settings.showAdmissionNoColumn },
      { key: 'roll', label: 'Roll', visible: theme.settings.showRollColumn, halign: 'center', fontStyle: 'bold' },
      { key: 'student', label: 'Student Name', visible: true },
      { key: 'class', label: 'Class / Section', visible: theme.settings.showClassColumn },
      { key: 'phone', label: 'Student Phone', visible: theme.settings.showPhoneColumn },
      { key: 'guardian', label: 'Parent / Guardian', visible: theme.settings.showGuardianColumn },
      { key: 'familyPhone', label: 'Family Phone', visible: theme.settings.showPhoneColumn },
      { key: 'bloodGroup', label: 'Blood Group', visible: theme.settings.showBloodGroupColumn, halign: 'center' },
    ],
    orderedStudents.map((s) => {
      const cls = classes.find((c) => c.id === s.classId);
      return {
        admissionNo: s.admissionNo,
        roll: s.rollNo,
        student: s.fullName,
        class: cls?.name || s.section,
        phone: s.phone || '—',
        guardian: s.guardianName ? `${getGuardianRelationLabel(s)}: ${s.guardianName}` : '—',
        familyPhone: s.guardianPhone || '—',
        bloodGroup: s.bloodGroup || 'Not Set',
      };
    })
  );

  autoTable(doc, {
    startY: y,
    head: dirTable.head,
    body: dirTable.body,
    ...getAutoTableTheme(theme, 8.5, 6),
    columnStyles: dirTable.columnStyles,
    margin: { top: 34, left: 36, right: 36, bottom: 46 },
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
    institute,
    documentLabel: 'Fee Receipt',
    title: institute.name,
    subtitle: `Receipt #${invoice.receiptNo || invoice.id.toUpperCase()}`,
    metaLine: institute.phone || institute.address || undefined,
    marginX: 28,
    compact: true,
  });

  const infoBoxH = 66;
  doc.setFillColor(...(theme.isPro ? theme.tint : SIMPLE_SOFT_RGB));
  doc.setDrawColor(...(theme.isPro ? theme.border : SIMPLE_BORDER_RGB));
  doc.setLineWidth(0.65);
  doc.roundedRect(28, y, doc.internal.pageSize.getWidth() - 56, infoBoxH, 5, 5, 'FD');

  doc.setTextColor(...INK_RGB);
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(9.5);
  doc.text(
    theme.settings.showAdmissionNoColumn
      ? `Student: ${student.fullName} (${student.admissionNo})`
      : `Student: ${student.fullName}`,
    38,
    y + 17
  );
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8.7);
  if (theme.settings.showGuardianColumn) {
    doc.text(`${getGuardianRelationLabel(student)}: ${student.guardianName || '—'}`, 38, y + 32);
  }
  doc.text(`Fee Item: ${invoice.title}`, 38, theme.settings.showGuardianColumn ? y + 46 : y + 34);
  doc.text(
    `Term: ${invoice.term}   ·   Paid Date: ${invoice.paidAt || 'Pending'}`,
    38,
    theme.settings.showGuardianColumn ? y + 59 : y + 48
  );

  autoTable(doc, {
    startY: y + infoBoxH + 14,
    head: [['Description', 'Value']],
    body: [
      ['Total Invoice Amount', formatCurrency(invoice.amountDue)],
      ...(getFeeDiscount(invoice) > 0
        ? [['Discount', formatCurrency(getFeeDiscount(invoice))]]
        : []),
      ['Amount Paid', formatCurrency(invoice.amountPaid)],
      ['Balance Remaining', formatCurrency(getFeeRemaining(invoice))],
      ...(invoice.paidBy ? [['Paid By', invoice.paidBy]] : []),
      ['Payment Method', invoice.paymentMethod || 'Recorded at Bursar'],
      ...(theme.settings.showStandingColumn ? [['Status', invoice.status.toUpperCase()]] : []),
    ],
    ...getAutoTableTheme(theme, 9, 7.2),
    columnStyles: {
      1: { halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (data.section !== 'body' || data.column.index !== 1) return;
      const rawRow = Array.isArray(data.row.raw) ? data.row.raw : [];
      if (String(rawRow[0] || '') === 'Status') {
        const pair = getStatusColorPair(String(data.cell.raw || ''));
        if (pair) {
          data.cell.styles.textColor = pair.text;
          if (theme.isPro) data.cell.styles.fillColor = pair.fill;
        }
      }
    },
    margin: { top: 28, left: 28, right: 28, bottom: 48 },
  });

  const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 320;
  drawSignatures(doc, theme, finalY + 52, 28, 'Depositor / Parent', 'Accounts / Bursar', {
    ignoreThemeFlag: false,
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
  const logoDataUrl = getCachedInstituteLogoDataUrl(institute);
  const showLogo = theme.settings.showLogo;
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

  doc.setFillColor(...(theme.isPro ? theme.tint : WHITE_RGB));
  doc.setDrawColor(...(theme.isPro ? theme.primary : SIMPLE_RULE_RGB));
  doc.setLineWidth(theme.isPro ? 1.5 : 1.0);
  doc.roundedRect(x, y, w, h, 8, 8, 'FD');

  // Top header: clean ink-friendly white header in Standard mode; themed banner in Pro mode
  if (theme.isPro) {
    doc.setFillColor(...theme.primary);
    doc.roundedRect(x, y, w, 42, 8, 8, 'F');
    doc.rect(x, y + 20, w, 22, 'F');
    if (theme.settings.multiColorRibbon) {
      drawMultiColorRibbon(doc, x, y + 42, w, 3.5, theme);
    }
  } else {
    doc.setDrawColor(...SIMPLE_RULE_RGB);
    doc.setLineWidth(0.9);
    doc.line(x + 12, y + 42, x + w - 12, y + 42);
  }

  let headerTextX = x + 12;
  if (showLogo) {
    const crestSize = 26;
    drawInstituteBadgeLogo({
      doc,
      x: x + 10,
      y: y + 8,
      size: crestSize,
      logoDataUrl,
      instituteName: institute.name,
      isSimple: !theme.isPro,
      theme,
    });
    headerTextX = x + 10 + crestSize + 8;
  }

  doc.setTextColor(...(theme.isPro ? theme.headerText : INK_RGB));
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(10.5);
  doc.text(institute.name, headerTextX, y + 20, { maxWidth: x + w - headerTextX - 10 });
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(7.5);
  if (!theme.isPro) {
    doc.setTextColor(...MUTED_RGB);
  }
  doc.text(
    classSection?.academicYear
      ? `STUDENT IDENTITY CARD  ·  ${classSection.academicYear}`
      : 'STUDENT IDENTITY CARD',
    headerTextX,
    y + 32,
    { maxWidth: x + w - headerTextX - 10 }
  );

  let textX = x + 14;
  if (theme.settings.showStudentPhoto && photoDataUrl) {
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
  let idMetaY = y + 84;
  if (theme.settings.showAdmissionNoColumn) {
    doc.text(`Admission ID: ${student.admissionNo}`, textX, idMetaY);
    idMetaY += 15;
  }
  if (theme.settings.showClassColumn) {
    doc.text(`Class: ${classSection?.name || student.section}`, textX, idMetaY, { maxWidth: x + w - textX - 10 });
    idMetaY += 15;
  }
  const metaPair: string[] = [];
  if (theme.settings.showBloodGroupColumn) metaPair.push(`Blood: ${student.bloodGroup}`);
  if (theme.settings.showRollColumn) metaPair.push(`Roll: ${student.rollNo}`);
  if (metaPair.length > 0) {
    doc.text(metaPair.join('  ·  '), textX, idMetaY);
  }
  if (theme.settings.showPhoneColumn) {
    doc.text(`Emergency: ${student.guardianPhone || institute.phone}`, x + 14, y + 132);
  }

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
  doc.setFillColor(...(theme.isPro ? theme.tint : WHITE_RGB));
  doc.setDrawColor(...(theme.isPro ? theme.border : SIMPLE_BORDER_RGB));
  doc.setLineWidth(0.9);
  doc.roundedRect(bx, y, w, h, 8, 8, 'FD');
  if (theme.isPro) {
    doc.setFillColor(...theme.secondary);
    doc.rect(bx, y, w, 6, 'F');
  } else {
    doc.setDrawColor(...SIMPLE_RULE_RGB);
    doc.setLineWidth(0.9);
    doc.line(bx + 14, y + 36, bx + w - 14, y + 36);
  }
  doc.setTextColor(...(theme.isPro ? theme.primary : INK_RGB));
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(9);
  doc.text('Campus Guidelines & Family Contact', bx + 14, y + 28);
  doc.setTextColor(...INK_RGB);
  doc.setFont(theme.font, 'normal');
  doc.setFontSize(8);
  let backY = y + 50;
  if (theme.settings.showGuardianColumn) {
    doc.text(`${getGuardianRelationLabel(student)}: ${student.guardianName}`, bx + 14, backY);
    backY += 14;
  }
  if (theme.settings.showPhoneColumn) {
    doc.text(`Phone: ${student.guardianPhone}`, bx + 14, backY);
    backY += 14;
  }
  doc.text(`Address: ${student.address || institute.address}`, bx + 14, backY, { maxWidth: w - 28 });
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
  const logoDataUrl = getCachedInstituteLogoDataUrl(institute);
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
    institute,
    logoDataUrl,
    documentLabel: 'Roll Number List',
    title: options.title.trim() || institute.name,
    subtitle: options.subtitle?.trim() || `${filterLabel}  ·  ${students.length} Students`,
    metaLine: `${filterLabel}  ·  ${theme.isPro ? 'Pro Roll Number Register' : 'Official Roll Number List'}`,
    marginX,
  });

  const orderedStudents =
    theme.settings.studentSortBy === 'name'
      ? sortPdfRows(students, 'name', { getRoll: (s) => s.rollNo, getName: (s) => s.fullName })
      : students;
  const effRoll = theme.settings.showRollColumn;
  const effAdm = options.showAdmissionNo && theme.settings.showAdmissionNoColumn;
  const effClass = options.showClassSection && theme.settings.showClassColumn;
  const effGuardian = options.showGuardianName && theme.settings.showGuardianColumn;
  const effPhone = options.showPhone && theme.settings.showPhoneColumn;
  const effBlood = options.showBloodGroup && theme.settings.showBloodGroupColumn;
  const effRemarks = options.showRemarksColumn && theme.settings.showRemarksColumn;
  const effSigs = options.showSignatures && theme.settings.showSignatures;

  const classCount = new Set(orderedStudents.map((s) => s.classId)).size;
  const firstFormatted = orderedStudents[0]
    ? formatDisplayRollNumber(orderedStudents[0].rollNo, options.format, classMap.get(orderedStudents[0].classId))
    : '—';
  const lastStu = orderedStudents[orderedStudents.length - 1];
  const lastFormatted = lastStu
    ? formatDisplayRollNumber(lastStu.rollNo, options.format, classMap.get(lastStu.classId))
    : '—';
  y = drawSummaryCards(doc, theme, y, marginX, [
    { label: 'Total Students', value: String(orderedStudents.length), tone: 'primary' },
    { label: 'Sections Covered', value: String(classCount), tone: 'secondary' },
    { label: 'Roll Range', value: `${firstFormatted} – ${lastFormatted}`, tone: 'accent' },
  ]);

  const head: string[] = [];
  if (effRoll) head.push('Roll No');
  if (effAdm) head.push('Admission No');
  head.push('Student Name');
  if (effClass) head.push('Class / Section');
  if (effGuardian) head.push('Parent / Guardian');
  if (effPhone) head.push('Phone');
  if (effBlood) head.push('Blood');
  if (options.showSignatureColumn) head.push('Signature');
  if (effRemarks) head.push('Remarks');

  const body = orderedStudents.map((s) => {
    const cls = classMap.get(s.classId);
    const row: string[] = [];
    if (effRoll) row.push(formatDisplayRollNumber(s.rollNo, options.format, cls));
    if (effAdm) row.push(s.admissionNo || '—');
    row.push(s.fullName);
    if (effClass) row.push(cls?.name || s.section || '—');
    if (effGuardian) {
      row.push(s.guardianName ? `${getGuardianRelationLabel(s)}: ${s.guardianName}` : '—');
    }
    if (effPhone) row.push(s.guardianPhone || s.phone || '—');
    if (effBlood) row.push(s.bloodGroup || 'Not Set');
    if (options.showSignatureColumn) row.push('________________');
    if (effRemarks) row.push('');
    return row;
  });

  autoTable(doc, {
    startY: y,
    head: [head],
    body,
    ...getAutoTableTheme(theme, options.orientation === 'landscape' ? 8.5 : 8, 6),
    columnStyles: effRoll
      ? {
          0: { fontStyle: 'bold', textColor: theme.isPro ? theme.primary : INK_RGB },
        }
      : undefined,
    margin: { top: 34, left: marginX, right: marginX, bottom: 50 },
  });

  if (effSigs) {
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
  const logoDataUrl = getCachedInstituteLogoDataUrl(institute);
  const showLogo = theme.settings.showLogo;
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

  const effShowPhoto = options.showPhoto && theme.settings.showStudentPhoto;
  const effShowAdm = options.showAdmissionNo && theme.settings.showAdmissionNoColumn;
  const effShowGuardian = options.showGuardianName && theme.settings.showGuardianColumn;
  const effShowPhone = options.showPhone && theme.settings.showPhoneColumn;
  const effShowSigs = options.showSignatures && theme.settings.showSignatures;
  const orderedStudents =
    theme.settings.studentSortBy === 'name'
      ? sortPdfRows(students, 'name', { getRoll: (s) => s.rollNo, getName: (s) => s.fullName })
      : students;

  const hasRibbon = Boolean(theme.isPro && theme.settings.multiColorRibbon);
  const hasInstructions = Boolean(options.instructions?.trim());
  const hasGuardianRow = Boolean(effShowGuardian || effShowPhone);
  const hasExamRow = Boolean(options.examDate?.trim() || options.roomLabel?.trim());
  const metaRowCount = 1 + (hasGuardianRow ? 1 : 0) + (hasExamRow ? 1 : 0);

  drawWatermark(doc, theme);

  orderedStudents.forEach((student, idx) => {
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
      showPhoto: effShowPhoto,
      metaRowCount,
      hasInstructions,
      showSignatures: effShowSigs,
    });

    // Outer card frame
    doc.setFillColor(...WHITE_RGB);
    doc.setDrawColor(...(theme.isPro ? theme.primary : SIMPLE_BORDER_RGB));
    doc.setLineWidth(theme.isPro ? 1.2 : 0.85);
    doc.roundedRect(marginX, y, slipW, slipH, 7, 7, 'FD');

    // Subtle executive left accent stripe when Pro + executive/bold-ribbon
    if (theme.isPro && (theme.settings.layout === 'executive' || theme.settings.layout === 'bold-ribbon')) {
      doc.setFillColor(...theme.accent);
      doc.rect(marginX, y + g.headerH + g.ribbonH, 3.5, slipH - g.headerH - g.ribbonH - 4, 'F');
    }

    // Header band inside slip: crisp print-friendly white header in Standard mode; themed banner in Pro mode
    if (theme.isPro) {
      doc.setFillColor(...theme.primary);
      doc.roundedRect(marginX, y, slipW, g.headerH, 7, 7, 'F');
      doc.rect(marginX, y + g.headerH / 2, slipW, g.headerH / 2, 'F');
      if (hasRibbon) {
        drawMultiColorRibbon(doc, marginX, g.ribbonY, slipW, g.ribbonH, theme);
      }
    } else {
      doc.setDrawColor(...SIMPLE_RULE_RGB);
      doc.setLineWidth(1.0);
      doc.line(marginX + 10, y + g.headerH, marginX + slipW - 10, y + g.headerH);
    }

    // Prominent Roll Number badge on top-right of slip header
    const badgeLabel = `ROLL: ${displayRoll}`;
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(perPage === 4 ? 8.5 : 9.5);
    const badgeW = Math.max(96, doc.getTextWidth(badgeLabel) + 26);
    const badgeH = perPage === 4 ? 21 : 25;
    const badgeX = marginX + slipW - badgeW - 10;
    const badgeY = y + (g.headerH - badgeH) / 2;
    if (theme.isPro) {
      doc.setFillColor(...theme.accent);
      doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 5, 5, 'F');
      doc.setTextColor(...WHITE_RGB);
    } else {
      doc.setFillColor(...SIMPLE_SOFT_RGB);
      doc.setDrawColor(...SIMPLE_RULE_RGB);
      doc.setLineWidth(0.75);
      doc.roundedRect(badgeX, badgeY, badgeW, badgeH, 5, 5, 'FD');
      doc.setTextColor(...INK_RGB);
    }
    doc.text(badgeLabel, badgeX + badgeW / 2, badgeY + badgeH / 2 + 3, { align: 'center' });

    // Optional institute crest logo inside slip header
    let headerTextX = marginX + 12;
    if (showLogo) {
      const crestSize = Math.min(g.headerH - 8, perPage === 4 ? 24 : 28);
      drawInstituteBadgeLogo({
        doc,
        x: marginX + 10,
        y: y + (g.headerH - crestSize) / 2,
        size: crestSize,
        logoDataUrl,
        instituteName: institute.name,
        isSimple: !theme.isPro,
        theme,
      });
      headerTextX = marginX + 10 + crestSize + 8;
    }

    const headerTitleMaxW = Math.max(120, badgeX - headerTextX - 10);
    doc.setTextColor(...(theme.isPro ? theme.headerText : INK_RGB));
    doc.setFont(theme.font, 'bold');
    doc.setFontSize(perPage === 4 ? 9.6 : perPage === 3 ? 10.8 : 11.6);
    doc.text(institute.name, headerTextX, y + (perPage === 4 ? 14 : 16.5), { maxWidth: headerTitleMaxW });

    const slipSubtitle = options.title.trim() || 'EXAMINATION ROLL NUMBER SLIP';
    const proBadgePrefix =
      theme.isPro && theme.settings.headerBadgeText.trim()
        ? `${theme.settings.headerBadgeText.trim().toUpperCase()}  ·  `
        : '';
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(perPage === 4 ? 7 : 7.8);
    if (!theme.isPro) {
      doc.setTextColor(...MUTED_RGB);
    }
    doc.text(
      `${proBadgePrefix}${slipSubtitle}`,
      headerTextX,
      y + (perPage === 4 ? 25 : 29),
      { maxWidth: headerTitleMaxW }
    );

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

    if (theme.settings.showClassColumn) {
      drawPair('Class', cls?.name || student.section || '—', textX, lineY, colW);
    }
    if (effShowAdm) {
      drawPair(
        'Adm No',
        student.admissionNo || '—',
        textX + (theme.settings.showClassColumn ? colW : 0),
        lineY,
        colW
      );
    } else if (cls?.academicYear) {
      drawPair(
        'Session',
        cls.academicYear,
        textX + (theme.settings.showClassColumn ? colW : 0),
        lineY,
        colW
      );
    }
    lineY += g.rowStep;

    if (hasGuardianRow) {
      const relationLabel = getGuardianRelationLabel(student);
      if (effShowGuardian) {
        drawPair(relationLabel, student.guardianName || '—', textX, lineY, colW);
      }
      if (effShowPhone) {
        drawPair(
          'Contact',
          student.guardianPhone || student.phone || '—',
          textX + (effShowGuardian ? colW : 0),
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

  if (students.length === 0) {
    doc.setFont(theme.font, 'normal');
    doc.setFontSize(11);
    doc.setTextColor(...INK_RGB);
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
  const logoDataUrl = getCachedInstituteLogoDataUrl(institute);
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
    institute,
    logoDataUrl,
    documentLabel: isBlank ? 'Blank Marksheet' : 'Class Test Results',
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
    const orderedRoster =
      theme.settings.studentSortBy === 'name'
        ? sortPdfRows(sectionStudents, 'name', { getRoll: (s) => s.rollNo, getName: (s) => s.fullName })
        : [...sectionStudents].sort(sortStudentsByRollNo);
    y = drawSummaryCards(doc, theme, y, marginX, [
      { label: 'Class / Section', value: test.className, tone: 'primary' },
      { label: 'Subjects', value: String(test.subjects.length), tone: 'secondary' },
      { label: 'Total Marks', value: String(test.totalMaxMarks), tone: 'accent' },
      { label: 'Students', value: String(orderedRoster.length), tone: 'primary' },
    ]);

    const blankTable = buildDynamicTableConfig(
      [
        { key: 'roll', label: 'Roll', visible: theme.settings.showRollColumn, halign: 'center', fontStyle: 'bold' },
        { key: 'admissionNo', label: 'Admission No', visible: theme.settings.showAdmissionNoColumn },
        { key: 'studentName', label: 'Student Name', visible: true },
        ...test.subjects.map((s) => ({
          key: `sub_${s.subject}`,
          label: `${s.subject} (/${s.maxScore})`,
          visible: theme.settings.showSubjectScores,
          halign: 'center' as const,
        })),
        { key: 'total', label: `Total (/${test.totalMaxMarks})`, visible: true, halign: 'center' },
        { key: 'remarks', label: 'Remarks', visible: theme.settings.showRemarksColumn },
      ],
      orderedRoster.map((s) => {
        const rec: Record<string, string> = {
          roll: s.rollNo || '—',
          admissionNo: s.admissionNo || '—',
          studentName: s.fullName,
          total: '',
          remarks: '',
        };
        test.subjects.forEach((sub) => {
          rec[`sub_${sub.subject}`] = '';
        });
        return rec;
      })
    );

    autoTable(doc, {
      startY: y,
      head: blankTable.head,
      body: blankTable.body,
      columnStyles: blankTable.columnStyles,
      ...getAutoTableTheme(theme, 8.5, 6.5),
      margin: { top: 34, left: marginX, right: marginX, bottom: 44 },
    });

    const finalY = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY || 400;
    drawSignatures(doc, theme, finalY + 58, marginX, 'Subject / Invigilating Teacher', 'Principal / Exam Controller');
    applyFootersToAllPages(doc, theme, institute, marginX);
    const slug = test.title.replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '');
    doc.save(`${institute.code.toLowerCase()}_${slug || 'Class_Test'}_Blank_Marksheet.pdf`);
    return;
  }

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

  const showPositions = theme.isPro && theme.settings.showStudentPositions;
  const highlightRed = theme.isPro && theme.settings.highlightFailedRed;
  const orderedRows = sortPdfRows(test.studentRows, theme.settings.studentSortBy, {
    getRoll: (r) => r.student.rollNo,
    getScore: (r) => r.percentage,
    getName: (r) => r.student.fullName,
  });
  // Always compute merit positions from scores so Rank/Position is accurate even when sorted by Roll or Name
  const positions = computeStudentPositions(orderedRows, (r) => r.percentage);

  const resTable = buildDynamicTableConfig(
    [
      { key: 'pos', label: showPositions ? 'Position' : 'Rank', visible: true, halign: 'center', fontStyle: 'bold' },
      { key: 'roll', label: 'Roll', visible: theme.settings.showRollColumn, halign: 'center', fontStyle: 'bold' },
      { key: 'admissionNo', label: 'Adm No', visible: theme.settings.showAdmissionNoColumn },
      { key: 'studentName', label: 'Student Name', visible: true },
      ...test.subjects.map((s) => ({
        key: `sub_${s.subject}`,
        label: `${s.subject} (/${s.maxScore})`,
        visible: theme.settings.showSubjectScores,
        halign: 'center' as const,
      })),
      { key: 'total', label: 'Total', visible: true, halign: 'right' },
      { key: 'pct', label: '%', visible: true, halign: 'right', fontStyle: 'bold' },
      { key: 'grade', label: 'Grade', visible: theme.settings.showGradeColumn, halign: 'center' },
      { key: 'standing', label: 'Standing', visible: theme.settings.showStandingColumn, halign: 'center' },
    ],
    orderedRows.map((row) => {
      const pos = positions.get(row);
      const rec: Record<string, string> = {
        pos: showPositions ? pos?.ordinal || '—' : pos ? String(pos.rank) : '—',
        roll: row.student.rollNo || '—',
        admissionNo: row.student.admissionNo || '—',
        studentName: row.student.fullName,
        total: `${row.obtained}/${row.maxMarks}`,
        pct: `${row.percentage}%`,
        grade: row.letterGrade,
        standing: row.passed ? 'PASS' : 'FAIL',
      };
      test.subjects.forEach((cfg) => {
        const subEntry = row.subjectScores[cfg.subject.toLowerCase()];
        rec[`sub_${cfg.subject}`] = subEntry ? String(subEntry.score) : '—';
      });
      return rec;
    })
  );

  autoTable(doc, {
    startY: y,
    head: resTable.head,
    body: resTable.body,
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
        if (
          data.column.index === resTable.visibleIndexByKey.pct ||
          data.column.index === resTable.visibleIndexByKey.standing
        ) {
          data.cell.styles.fontStyle = 'bold';
        }
        return;
      }
      if (showPositions && data.column.index === resTable.visibleIndexByKey.pos) {
        const pos = positions.get(row);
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
        return;
      }
      if (data.column.index === resTable.visibleIndexByKey.standing) {
        const pair = getStatusColorPair(row.passed ? 'PASS' : 'FAIL');
        if (pair) {
          data.cell.styles.textColor = pair.text;
          data.cell.styles.fontStyle = 'bold';
        }
      }
    },
    columnStyles: resTable.columnStyles,
    margin: { top: 34, left: marginX, right: marginX, bottom: 44 },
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
          const size = 256;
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

  const resolveUrlString = async (raw: string): Promise<string | null> => {
    const src = raw.trim();
    if (!src) return null;
    if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(src)) {
      return src;
    }
    if (/^data:image\/svg\+xml/i.test(src)) {
      return await rasterizeToPng(src);
    }
    if (src.startsWith('/') || /^https?:\/\//i.test(src)) {
      try {
        const res = await fetch(src);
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
    return null;
  };

  // Priority: 1. explicit overrideUrl, 2. custom uploaded R2 logoKey, 3. institute.logoUrl fallback
  if (overrideUrl && overrideUrl.trim()) {
    const resolvedOverride = await resolveUrlString(overrideUrl);
    if (resolvedOverride) return resolvedOverride;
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
      // Fall through to logoUrl fallback
    }
  }

  if (institute.logoUrl && institute.logoUrl.trim()) {
    return await resolveUrlString(institute.logoUrl);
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
  const style = theme.settings.logoStyle || 'rounded';
  const radius = style === 'circle' ? size / 2 : style === 'square' ? 0 : Math.min(6, size * 0.16);
  const pad = style === 'circle' ? Math.max(2.5, size * 0.1) : 2;

  const drawFrame = (fill: RgbTuple, strokeColor?: RgbTuple, strokeWidth = 0.6) => {
    doc.setFillColor(...fill);
    if (style === 'circle') {
      doc.circle(x + size / 2, y + size / 2, size / 2, 'F');
      if (strokeColor) {
        doc.setDrawColor(...strokeColor);
        doc.setLineWidth(strokeWidth);
        doc.circle(x + size / 2, y + size / 2, size / 2, 'S');
      }
    } else if (radius > 0) {
      doc.roundedRect(x, y, size, size, radius, radius, 'F');
      if (strokeColor) {
        doc.setDrawColor(...strokeColor);
        doc.setLineWidth(strokeWidth);
        doc.roundedRect(x, y, size, size, radius, radius, 'S');
      }
    } else {
      doc.rect(x, y, size, size, 'F');
      if (strokeColor) {
        doc.setDrawColor(...strokeColor);
        doc.setLineWidth(strokeWidth);
        doc.rect(x, y, size, size, 'S');
      }
    }
  };

  if (logoDataUrl && logoDataUrl.startsWith('data:image/')) {
    try {
      drawFrame(WHITE_RGB, isSimple ? SIMPLE_BORDER_RGB : undefined, 0.5);
      doc.addImage(logoDataUrl, getImageFormat(logoDataUrl), x + pad, y + pad, size - pad * 2, size - pad * 2);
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
  drawFrame(isSimple ? SIMPLE_RULE_RGB : WHITE_RGB);
  doc.setFont(theme.font, 'bold');
  doc.setFontSize(Math.max(8, size * 0.36));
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
  const logoSize = showLogo ? getLogoSizePt(theme, true) : 0;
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
  const logoSize = showLogo ? getLogoSizePt(theme) : 0;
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

  const showLogo = options.includeLogo ?? designOverride?.showLogo ?? true;
  const resolvedLogoDataUrl = options.logoDataUrl ?? getCachedInstituteLogoDataUrl(institute);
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
          logoDataUrl: resolvedLogoDataUrl,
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
          logoDataUrl: resolvedLogoDataUrl,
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

    const sortedGroupStudents =
      theme.settings.studentSortBy === 'name'
        ? sortPdfRows(group.students, 'name', { getRoll: (s) => s.rollNo, getName: (s) => s.fullName })
        : group.students;

    lastTableFinalY = renderSectionTable({
      groupLabel: group.label,
      groupSections: group.sections,
      groupSubjects: group.subjects,
      groupStudents: sortedGroupStudents,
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
