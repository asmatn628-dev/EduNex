export type EsheetSubject = 'science' | 'maths';

export type EsheetWatermarkMode = 'auto' | 'logo' | 'text' | 'none';

export const DEFAULT_ESHEET_SERIES_SUBTITLE = 'Mock Test Series Pattern';

export const ESHEET_SERIES_PRESETS: readonly string[] = [
  'Mock Test Series Pattern',
  'Monthly Assessment Series',
  'Pre-Board Examination',
  'Send-Up Examination',
  'Mid-Term Examination',
];

export function normalizeEsheetWatermarkMode(raw: unknown): EsheetWatermarkMode {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'logo' || val === 'text' || val === 'none') return val;
  return 'auto';
}

export function sanitizeEsheetSeriesSubtitle(raw: unknown, maxLen = 48): string {
  const cleaned = sanitizeEsheetText(
    typeof raw === 'string' ? raw : undefined,
    DEFAULT_ESHEET_SERIES_SUBTITLE,
    maxLen
  );
  return cleaned || DEFAULT_ESHEET_SERIES_SUBTITLE;
}

export interface EsheetColorPreset {
  id: string;
  label: string;
  primary: string;
  secondary: string;
  accent: string;
}

export const ESHEET_COLOR_PRESETS: readonly EsheetColorPreset[] = [
  {
    id: 'edunex-green',
    label: 'EduNex Green',
    primary: '#1B4332',
    secondary: '#A61C1C',
    accent: '#D4A017',
  },
  {
    id: 'classic-bw',
    label: 'Black & White',
    primary: '#000000',
    secondary: '#262626',
    accent: '#787878',
  },
  {
    id: 'royal-navy',
    label: 'Royal Navy',
    primary: '#1E3A8A',
    secondary: '#B91C1C',
    accent: '#C59B27',
  },
  {
    id: 'maroon-gold',
    label: 'Maroon & Gold',
    primary: '#7F1D1D',
    secondary: '#1F2937',
    accent: '#D97706',
  },
  {
    id: 'teal-slate',
    label: 'Teal & Slate',
    primary: '#0F766E',
    secondary: '#334155',
    accent: '#CA8A04',
  },
];

export const DEFAULT_ESHEET_COLORS = ESHEET_COLOR_PRESETS[0];

export function isValidHexColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value.trim());
}

export function normalizeHexColor(value: string | undefined, fallback: string): string {
  const raw = String(value || '').trim();
  if (isValidHexColor(raw)) return raw.toUpperCase();
  return isValidHexColor(fallback) ? fallback.toUpperCase() : '#000000';
}

export function hexToPdfRgb(hex: string): string {
  const clean = normalizeHexColor(hex, '#000000').slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return `${r.toFixed(4)} ${g.toFixed(4)} ${b.toFixed(4)}`;
}

export function sanitizeEsheetText(raw: string | undefined, fallback = '', maxLen = 64): string {
  const normalized = String(raw || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const value = normalized || fallback;
  return value.slice(0, maxLen).trim();
}

export function sanitizeEsheetPhone(raw: string | undefined): string {
  return String(raw || '')
    .replace(/[^\d+\-() ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
}

export function formatEsheetPhones(phone1?: string, phone2?: string): string {
  const p1 = sanitizeEsheetPhone(phone1);
  const p2 = sanitizeEsheetPhone(phone2);
  if (p1 && p2) return `${p1}, ${p2}`;
  return p1 || p2;
}

export function buildEsheetDownloadFilename(instituteName: string, subject: EsheetSubject): string {
  const safeInst = sanitizeEsheetText(instituteName, 'EduNex', 48)
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'EduNex';
  const subjectLabel = subject === 'maths' ? 'Maths' : 'Science';
  return `${safeInst}-${subjectLabel}-E-Sheet.pdf`;
}

export const ESHEET_ROUTE_PATH = '/esheet';

export function isEsheetPathname(pathname: string): boolean {
  const clean = String(pathname || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '');
  return clean === '/esheet' || clean === '/esheets' || clean === '/e-sheet' || clean === '/e-sheets';
}

export function validatePublicEsheetInstituteName(raw: string | undefined): {
  ok: boolean;
  value: string;
  error?: string;
} {
  const cleaned = sanitizeEsheetText(raw, '', 64);
  if (cleaned.length < 2) {
    return {
      ok: false,
      value: cleaned,
      error: 'Enter your school, college, or academy name (at least 2 characters).',
    };
  }
  return { ok: true, value: cleaned };
}

export const ESHEET_META: Record<
  EsheetSubject,
  {
    title: string;
    shortTitle: string;
    subtitle: string;
    coverHeading: string;
    pages: number;
    filename: string;
    highlights: string[];
    paperSize: string;
  }
> = {
  science: {
    title: 'Science E-Sheet',
    shortTitle: 'Science',
    subtitle: 'Physics / Chemistry / Biology / Computer Science',
    coverHeading: 'PHYSICS / CHEMISTRY / BIOLOGY / CS',
    pages: 26,
    filename: 'EduNex-Science-E-Sheet.pdf',
    highlights: [
      'Board-pattern cover with roll number, name, and marks grid',
      'Ruled short-question and long-question answer sections',
      'Margin divider lines and soft center watermark on every page',
    ],
    paperSize: 'A4 · 210 × 297 mm',
  },
  maths: {
    title: 'Mathematics E-Sheet',
    shortTitle: 'Mathematics',
    subtitle: 'Mathematics (Matric Board Pattern)',
    coverHeading: 'MATHEMATICS',
    pages: 34,
    filename: 'EduNex-Maths-E-Sheet.pdf',
    highlights: [
      'Board-pattern cover with section tally and examiner signature block',
      'Spacious step-by-step calculation and rough-work pages',
      'Aligned equation margins with custom campus header on every page',
    ],
    paperSize: 'A4 · 210 × 297 mm',
  },
};

