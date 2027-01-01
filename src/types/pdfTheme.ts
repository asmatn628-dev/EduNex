export type PdfDesignMode = 'standard' | 'pro';

export type PdfLayoutStyle =
  | 'classic'
  | 'modern-split'
  | 'executive'
  | 'bold-ribbon'
  | 'minimal';

export type PdfFontFamily = 'helvetica' | 'times' | 'courier';

export type PdfBorderStyle = 'subtle' | 'grid' | 'none';

export type PdfLogoStyle = 'rounded' | 'circle' | 'square';

export type PdfLogoSize = 'sm' | 'md' | 'lg';

export type PdfDensity = 'compact' | 'comfortable' | 'spacious';

export type PdfStudentSortBy = 'roll' | 'rank' | 'name';

export interface PdfColorPalette {
  id: string;
  name: string;
  description: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  tintColor: string;
  headerTextColor: string;
}

export interface PdfDesignSettings {
  mode: PdfDesignMode;
  paletteId: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  tintColor: string;
  headerTextColor: string;
  multiColorRibbon: boolean;
  layout: PdfLayoutStyle;
  fontFamily: PdfFontFamily;
  borderStyle: PdfBorderStyle;
  stripedRows: boolean;
  showCornerShapes: boolean;
  showHeaderDate: boolean;
  showPageNumbers: boolean;
  showSignatures: boolean;
  showWatermark: boolean;
  watermarkText: string;
  customHeaderTagline: string;
  customFooterText: string;
  headerBadgeText: string;
  showStudentPositions: boolean;
  highlightFailedRed: boolean;
  showLogo: boolean;
  logoStyle: PdfLogoStyle;
  logoSize: PdfLogoSize;
  density: PdfDensity;
  // Sorting & customizable PDF content (works in BOTH Standard & Pro)
  studentSortBy: PdfStudentSortBy;
  showHeaderSubtitle: boolean;
  showHeaderMeta: boolean;
  showSummaryCards: boolean;
  showFooterText: boolean;
  showStudentPhoto: boolean;
  showRollColumn: boolean;
  showAdmissionNoColumn: boolean;
  showClassColumn: boolean;
  showGuardianColumn: boolean;
  showPhoneColumn: boolean;
  showBloodGroupColumn: boolean;
  showSubjectScores: boolean;
  showGradeColumn: boolean;
  showGpaColumn: boolean;
  showStandingColumn: boolean;
  showRemarksColumn: boolean;
}

export const PDF_COLOR_PALETTES: ReadonlyArray<PdfColorPalette> = [
  {
    id: 'forest-gold',
    name: 'Forest & Gold',
    description: 'Signature campus green paired with warm amber gold',
    primaryColor: '#1B4332',
    secondaryColor: '#2D6A4F',
    accentColor: '#D97706',
    tintColor: '#F3EFE6',
    headerTextColor: '#FAF8F4',
  },
  {
    id: 'royal-indigo',
    name: 'Royal Indigo',
    description: 'Deep indigo with electric violet & coral accent',
    primaryColor: '#1E1B4B',
    secondaryColor: '#4338CA',
    accentColor: '#F43F5E',
    tintColor: '#EEF2FF',
    headerTextColor: '#FFFFFF',
  },
  {
    id: 'ocean-teal',
    name: 'Ocean & Amber',
    description: 'Coastal teal, bright cyan, and sunlit marigold',
    primaryColor: '#0F4C5C',
    secondaryColor: '#0E7490',
    accentColor: '#F59E0B',
    tintColor: '#ECFEFF',
    headerTextColor: '#FFFFFF',
  },
  {
    id: 'crimson-slate',
    name: 'Crimson & Slate',
    description: 'Collegiate burgundy balanced with slate & gold',
    primaryColor: '#7F1D1D',
    secondaryColor: '#334155',
    accentColor: '#CA8A04',
    tintColor: '#FEF2F2',
    headerTextColor: '#FFFFFF',
  },
  {
    id: 'cobalt-sky',
    name: 'Cobalt & Sky',
    description: 'Executive navy, vivid azure, and emerald highlight',
    primaryColor: '#1E3A8A',
    secondaryColor: '#2563EB',
    accentColor: '#10B981',
    tintColor: '#EFF6FF',
    headerTextColor: '#FFFFFF',
  },
  {
    id: 'plum-rose',
    name: 'Plum & Rose',
    description: 'Refined plum with magenta & warm peach accents',
    primaryColor: '#4A1D4D',
    secondaryColor: '#9D174D',
    accentColor: '#FB923C',
    tintColor: '#FDF2F8',
    headerTextColor: '#FFFFFF',
  },
  {
    id: 'emerald-mint',
    name: 'Emerald & Mint',
    description: 'Fresh botanical greens with sky blue accent',
    primaryColor: '#065F46',
    secondaryColor: '#059669',
    accentColor: '#0284C7',
    tintColor: '#ECFDF5',
    headerTextColor: '#FFFFFF',
  },
  {
    id: 'terracotta-sand',
    name: 'Terracotta & Dusk',
    description: 'Artisanal sienna paired with deep dusk blue',
    primaryColor: '#9A3412',
    secondaryColor: '#1E293B',
    accentColor: '#0D9488',
    tintColor: '#FFF7ED',
    headerTextColor: '#FFFBEB',
  },
];

export const PDF_LAYOUT_OPTIONS: ReadonlyArray<{
  id: PdfLayoutStyle;
  label: string;
  description: string;
}> = [
  { id: 'classic', label: 'Classic Band', description: 'Solid top banner with clean alignment' },
  { id: 'modern-split', label: 'Modern Split', description: 'Two-tone split header with badge panel' },
  { id: 'executive', label: 'Executive Frame', description: 'Outer color frame, side bar & crisp lines' },
  { id: 'bold-ribbon', label: 'Bold Ribbon', description: 'Tall hero header with diagonal accent stripe' },
  { id: 'minimal', label: 'Minimal Editorial', description: 'Clean white header with multi-color rule' },
];

export const PDF_FONT_OPTIONS: ReadonlyArray<{
  id: PdfFontFamily;
  label: string;
  previewClass: string;
}> = [
  { id: 'helvetica', label: 'Clean Sans', previewClass: 'font-sans' },
  { id: 'times', label: 'Classic Serif', previewClass: 'font-serif' },
  { id: 'courier', label: 'Modern Mono', previewClass: 'font-mono' },
];

export const PDF_BORDER_OPTIONS: ReadonlyArray<{
  id: PdfBorderStyle;
  label: string;
}> = [
  { id: 'subtle', label: 'Subtle Lines' },
  { id: 'grid', label: 'Full Grid' },
  { id: 'none', label: 'Borderless' },
];

export const PDF_LOGO_STYLE_OPTIONS: ReadonlyArray<{
  id: PdfLogoStyle;
  label: string;
}> = [
  { id: 'rounded', label: 'Rounded' },
  { id: 'circle', label: 'Circle' },
  { id: 'square', label: 'Square' },
];

export const PDF_LOGO_SIZE_OPTIONS: ReadonlyArray<{
  id: PdfLogoSize;
  label: string;
  pt: number;
}> = [
  { id: 'sm', label: 'Small', pt: 30 },
  { id: 'md', label: 'Medium', pt: 40 },
  { id: 'lg', label: 'Large', pt: 50 },
];

export const PDF_DENSITY_OPTIONS: ReadonlyArray<{
  id: PdfDensity;
  label: string;
  cellPadding: number;
  fontDelta: number;
}> = [
  { id: 'compact', label: 'Compact', cellPadding: 4.5, fontDelta: -0.5 },
  { id: 'comfortable', label: 'Balanced', cellPadding: 6, fontDelta: 0 },
  { id: 'spacious', label: 'Spacious', cellPadding: 8, fontDelta: 0.4 },
];

export const DEFAULT_PDF_DESIGN: PdfDesignSettings = {
  mode: 'standard',
  paletteId: 'forest-gold',
  primaryColor: '#1B4332',
  secondaryColor: '#2D6A4F',
  accentColor: '#D97706',
  tintColor: '#F3EFE6',
  headerTextColor: '#FAF8F4',
  multiColorRibbon: true,
  layout: 'classic',
  fontFamily: 'helvetica',
  borderStyle: 'subtle',
  stripedRows: true,
  showCornerShapes: true,
  showHeaderDate: true,
  showPageNumbers: true,
  showSignatures: true,
  showWatermark: false,
  watermarkText: 'OFFICIAL COPY',
  customHeaderTagline: '',
  customFooterText: '',
  headerBadgeText: 'OFFICIAL',
  showStudentPositions: true,
  highlightFailedRed: true,
  showLogo: true,
  logoStyle: 'rounded',
  logoSize: 'md',
  density: 'comfortable',
  studentSortBy: 'roll',
  showHeaderSubtitle: true,
  showHeaderMeta: true,
  showSummaryCards: true,
  showFooterText: true,
  showStudentPhoto: true,
  showRollColumn: true,
  showAdmissionNoColumn: true,
  showClassColumn: true,
  showGuardianColumn: true,
  showPhoneColumn: true,
  showBloodGroupColumn: true,
  showSubjectScores: true,
  showGradeColumn: true,
  showGpaColumn: true,
  showStandingColumn: true,
  showRemarksColumn: true,
};

const STORAGE_KEY = 'edunex_pdf_design_settings_v1';

export type RgbTuple = [number, number, number];

export function normalizeHex(raw: string | undefined, fallback: string): string {
  if (!raw) return fallback;
  const cleaned = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) return cleaned.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(cleaned)) {
    const r = cleaned[1];
    const g = cleaned[2];
    const b = cleaned[3];
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback;
}

export function hexToRgb(hex: string, fallback: RgbTuple = [27, 67, 50]): RgbTuple {
  const safe = normalizeHex(hex, '');
  if (!safe) return fallback;
  return [
    parseInt(safe.slice(1, 3), 16),
    parseInt(safe.slice(3, 5), 16),
    parseInt(safe.slice(5, 7), 16),
  ];
}

export function mixRgb(a: RgbTuple, b: RgbTuple, weightB: number): RgbTuple {
  const w = Math.max(0, Math.min(1, weightB));
  const wa = 1 - w;
  return [
    Math.round(a[0] * wa + b[0] * w),
    Math.round(a[1] * wa + b[1] * w),
    Math.round(a[2] * wa + b[2] * w),
  ];
}

export function sanitizePdfDesignSettings(
  input?: Partial<PdfDesignSettings> | null
): PdfDesignSettings {
  if (!input || typeof input !== 'object') return { ...DEFAULT_PDF_DESIGN };
  const validLayouts: PdfLayoutStyle[] = [
    'classic',
    'modern-split',
    'executive',
    'bold-ribbon',
    'minimal',
  ];
  const validFonts: PdfFontFamily[] = ['helvetica', 'times', 'courier'];
  const validBorders: PdfBorderStyle[] = ['subtle', 'grid', 'none'];
  const validLogoStyles: PdfLogoStyle[] = ['rounded', 'circle', 'square'];
  const validLogoSizes: PdfLogoSize[] = ['sm', 'md', 'lg'];
  const validDensities: PdfDensity[] = ['compact', 'comfortable', 'spacious'];
  const validSorts: PdfStudentSortBy[] = ['roll', 'rank', 'name'];

  return {
    mode: input.mode === 'pro' ? 'pro' : 'standard',
    paletteId: typeof input.paletteId === 'string' && input.paletteId.trim()
      ? input.paletteId.trim()
      : DEFAULT_PDF_DESIGN.paletteId,
    primaryColor: normalizeHex(input.primaryColor, DEFAULT_PDF_DESIGN.primaryColor),
    secondaryColor: normalizeHex(input.secondaryColor, DEFAULT_PDF_DESIGN.secondaryColor),
    accentColor: normalizeHex(input.accentColor, DEFAULT_PDF_DESIGN.accentColor),
    tintColor: normalizeHex(input.tintColor, DEFAULT_PDF_DESIGN.tintColor),
    headerTextColor: normalizeHex(input.headerTextColor, DEFAULT_PDF_DESIGN.headerTextColor),
    multiColorRibbon:
      typeof input.multiColorRibbon === 'boolean'
        ? input.multiColorRibbon
        : DEFAULT_PDF_DESIGN.multiColorRibbon,
    layout: validLayouts.includes(input.layout as PdfLayoutStyle)
      ? (input.layout as PdfLayoutStyle)
      : DEFAULT_PDF_DESIGN.layout,
    fontFamily: validFonts.includes(input.fontFamily as PdfFontFamily)
      ? (input.fontFamily as PdfFontFamily)
      : DEFAULT_PDF_DESIGN.fontFamily,
    borderStyle: validBorders.includes(input.borderStyle as PdfBorderStyle)
      ? (input.borderStyle as PdfBorderStyle)
      : DEFAULT_PDF_DESIGN.borderStyle,
    stripedRows:
      typeof input.stripedRows === 'boolean' ? input.stripedRows : DEFAULT_PDF_DESIGN.stripedRows,
    showCornerShapes:
      typeof input.showCornerShapes === 'boolean'
        ? input.showCornerShapes
        : DEFAULT_PDF_DESIGN.showCornerShapes,
    showHeaderDate:
      typeof input.showHeaderDate === 'boolean'
        ? input.showHeaderDate
        : DEFAULT_PDF_DESIGN.showHeaderDate,
    showPageNumbers:
      typeof input.showPageNumbers === 'boolean'
        ? input.showPageNumbers
        : DEFAULT_PDF_DESIGN.showPageNumbers,
    showSignatures:
      typeof input.showSignatures === 'boolean'
        ? input.showSignatures
        : DEFAULT_PDF_DESIGN.showSignatures,
    showWatermark:
      typeof input.showWatermark === 'boolean'
        ? input.showWatermark
        : DEFAULT_PDF_DESIGN.showWatermark,
    watermarkText:
      typeof input.watermarkText === 'string'
        ? input.watermarkText.slice(0, 40)
        : DEFAULT_PDF_DESIGN.watermarkText,
    customHeaderTagline:
      typeof input.customHeaderTagline === 'string'
        ? input.customHeaderTagline.slice(0, 90)
        : '',
    customFooterText:
      typeof input.customFooterText === 'string'
        ? input.customFooterText.slice(0, 120)
        : '',
    headerBadgeText:
      typeof input.headerBadgeText === 'string'
        ? input.headerBadgeText.slice(0, 24)
        : DEFAULT_PDF_DESIGN.headerBadgeText,
    showStudentPositions:
      typeof input.showStudentPositions === 'boolean'
        ? input.showStudentPositions
        : DEFAULT_PDF_DESIGN.showStudentPositions,
    highlightFailedRed:
      typeof input.highlightFailedRed === 'boolean'
        ? input.highlightFailedRed
        : DEFAULT_PDF_DESIGN.highlightFailedRed,
    showLogo:
      typeof input.showLogo === 'boolean' ? input.showLogo : DEFAULT_PDF_DESIGN.showLogo,
    logoStyle: validLogoStyles.includes(input.logoStyle as PdfLogoStyle)
      ? (input.logoStyle as PdfLogoStyle)
      : DEFAULT_PDF_DESIGN.logoStyle,
    logoSize: validLogoSizes.includes(input.logoSize as PdfLogoSize)
      ? (input.logoSize as PdfLogoSize)
      : DEFAULT_PDF_DESIGN.logoSize,
    density: validDensities.includes(input.density as PdfDensity)
      ? (input.density as PdfDensity)
      : DEFAULT_PDF_DESIGN.density,
    studentSortBy: validSorts.includes(input.studentSortBy as PdfStudentSortBy)
      ? (input.studentSortBy as PdfStudentSortBy)
      : DEFAULT_PDF_DESIGN.studentSortBy,
    showHeaderSubtitle:
      typeof input.showHeaderSubtitle === 'boolean'
        ? input.showHeaderSubtitle
        : DEFAULT_PDF_DESIGN.showHeaderSubtitle,
    showHeaderMeta:
      typeof input.showHeaderMeta === 'boolean'
        ? input.showHeaderMeta
        : DEFAULT_PDF_DESIGN.showHeaderMeta,
    showSummaryCards:
      typeof input.showSummaryCards === 'boolean'
        ? input.showSummaryCards
        : DEFAULT_PDF_DESIGN.showSummaryCards,
    showFooterText:
      typeof input.showFooterText === 'boolean'
        ? input.showFooterText
        : DEFAULT_PDF_DESIGN.showFooterText,
    showStudentPhoto:
      typeof input.showStudentPhoto === 'boolean'
        ? input.showStudentPhoto
        : DEFAULT_PDF_DESIGN.showStudentPhoto,
    showRollColumn:
      typeof input.showRollColumn === 'boolean'
        ? input.showRollColumn
        : DEFAULT_PDF_DESIGN.showRollColumn,
    showAdmissionNoColumn:
      typeof input.showAdmissionNoColumn === 'boolean'
        ? input.showAdmissionNoColumn
        : DEFAULT_PDF_DESIGN.showAdmissionNoColumn,
    showClassColumn:
      typeof input.showClassColumn === 'boolean'
        ? input.showClassColumn
        : DEFAULT_PDF_DESIGN.showClassColumn,
    showGuardianColumn:
      typeof input.showGuardianColumn === 'boolean'
        ? input.showGuardianColumn
        : DEFAULT_PDF_DESIGN.showGuardianColumn,
    showPhoneColumn:
      typeof input.showPhoneColumn === 'boolean'
        ? input.showPhoneColumn
        : DEFAULT_PDF_DESIGN.showPhoneColumn,
    showBloodGroupColumn:
      typeof input.showBloodGroupColumn === 'boolean'
        ? input.showBloodGroupColumn
        : DEFAULT_PDF_DESIGN.showBloodGroupColumn,
    showSubjectScores:
      typeof input.showSubjectScores === 'boolean'
        ? input.showSubjectScores
        : DEFAULT_PDF_DESIGN.showSubjectScores,
    showGradeColumn:
      typeof input.showGradeColumn === 'boolean'
        ? input.showGradeColumn
        : DEFAULT_PDF_DESIGN.showGradeColumn,
    showGpaColumn:
      typeof input.showGpaColumn === 'boolean'
        ? input.showGpaColumn
        : DEFAULT_PDF_DESIGN.showGpaColumn,
    showStandingColumn:
      typeof input.showStandingColumn === 'boolean'
        ? input.showStandingColumn
        : DEFAULT_PDF_DESIGN.showStandingColumn,
    showRemarksColumn:
      typeof input.showRemarksColumn === 'boolean'
        ? input.showRemarksColumn
        : DEFAULT_PDF_DESIGN.showRemarksColumn,
  };
}

/**
 * Returns the effective design settings actually applied when generating a PDF.
 * When mode === 'standard', classic defaults are always used so standard exports remain unchanged.
 */
export function resolveEffectivePdfDesign(
  override?: Partial<PdfDesignSettings> | null
): PdfDesignSettings {
  const source = override ? sanitizePdfDesignSettings(override) : loadPdfDesignSettings();
  if (source.mode !== 'pro') {
    return {
      ...DEFAULT_PDF_DESIGN,
      mode: 'standard',
      multiColorRibbon: false,
      showCornerShapes: false,
      showWatermark: false,
      headerBadgeText: '',
      customHeaderTagline: '',
      customFooterText: '',
      showStudentPositions: false,
      highlightFailedRed: false,
      showLogo: source.showLogo,
      logoStyle: source.logoStyle,
      logoSize: source.logoSize,
      density: 'comfortable',
      showHeaderDate: source.showHeaderDate,
      showPageNumbers: source.showPageNumbers,
      showSignatures: source.showSignatures,
      studentSortBy: source.studentSortBy,
      showHeaderSubtitle: source.showHeaderSubtitle,
      showHeaderMeta: source.showHeaderMeta,
      showSummaryCards: source.showSummaryCards,
      showFooterText: source.showFooterText,
      showStudentPhoto: source.showStudentPhoto,
      showRollColumn: source.showRollColumn,
      showAdmissionNoColumn: source.showAdmissionNoColumn,
      showClassColumn: source.showClassColumn,
      showGuardianColumn: source.showGuardianColumn,
      showPhoneColumn: source.showPhoneColumn,
      showBloodGroupColumn: source.showBloodGroupColumn,
      showSubjectScores: source.showSubjectScores,
      showGradeColumn: source.showGradeColumn,
      showGpaColumn: source.showGpaColumn,
      showStandingColumn: source.showStandingColumn,
      showRemarksColumn: source.showRemarksColumn,
    };
  }
  return source;
}

export function loadPdfDesignSettings(): PdfDesignSettings {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return { ...DEFAULT_PDF_DESIGN };
    }
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PDF_DESIGN };
    return sanitizePdfDesignSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PDF_DESIGN };
  }
}

export function savePdfDesignSettings(settings: PdfDesignSettings): PdfDesignSettings {
  const clean = sanitizePdfDesignSettings(settings);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage quota/privacy mode failures
  }
  return clean;
}

export function applyPaletteToSettings(
  current: PdfDesignSettings,
  palette: PdfColorPalette
): PdfDesignSettings {
  return {
    ...current,
    mode: 'pro',
    paletteId: palette.id,
    primaryColor: palette.primaryColor,
    secondaryColor: palette.secondaryColor,
    accentColor: palette.accentColor,
    tintColor: palette.tintColor,
    headerTextColor: palette.headerTextColor,
  };
}
