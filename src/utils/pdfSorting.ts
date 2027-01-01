import type { PdfStudentSortBy } from '../types/pdfTheme';
import { parseRollNumber } from './rollNo';

function compareRollValues(a: string, b: string): number {
  const numA = parseRollNumber(a);
  const numB = parseRollNumber(b);
  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
}

export interface PdfSortAccessors<T> {
  getRoll?: (item: T) => string | number | null | undefined;
  getScore?: (item: T) => number;
  getName?: (item: T) => string;
  isEligibleForRank?: (item: T) => boolean;
}

export const PDF_STUDENT_SORT_OPTIONS: ReadonlyArray<{
  id: PdfStudentSortBy;
  label: string;
  description: string;
}> = [
  { id: 'roll', label: 'Roll Number', description: 'Natural numeric roll order (01, 02, 10)' },
  { id: 'rank', label: 'Rank / Merit', description: 'Highest score or percentage first' },
  { id: 'name', label: 'Name (A–Z)', description: 'Alphabetical by student name' },
];

export function getPdfSortLabel(mode: PdfStudentSortBy): string {
  return PDF_STUDENT_SORT_OPTIONS.find((o) => o.id === mode)?.label ?? 'Roll Number';
}

function safeName(raw?: string): string {
  return String(raw ?? '').trim().toLowerCase();
}

/**
 * Pure, deterministic sorter for PDF student tables.
 * - `roll`: numeric-aware roll order (blanks last), tie-break by name.
 * - `rank`: eligible rows first, descending score/percentage, tie-break by roll then name.
 * - `name`: alphabetical A–Z, tie-break by roll.
 */
export function sortPdfRows<T>(
  rows: ReadonlyArray<T>,
  mode: PdfStudentSortBy,
  accessors: PdfSortAccessors<T>
): T[] {
  const copy = [...rows];
  const byRoll = (a: T, b: T): number => {
    if (!accessors.getRoll) return 0;
    const ra = String(accessors.getRoll(a) ?? '').trim();
    const rb = String(accessors.getRoll(b) ?? '').trim();
    if (!ra && !rb) return 0;
    if (!ra) return 1;
    if (!rb) return -1;
    return compareRollValues(ra, rb);
  };
  const byName = (a: T, b: T): number => {
    if (!accessors.getName) return 0;
    return safeName(accessors.getName(a)).localeCompare(safeName(accessors.getName(b)));
  };

  if (mode === 'name') {
    if (!accessors.getName) return copy;
    return copy.sort((a, b) => byName(a, b) || byRoll(a, b));
  }

  if (mode === 'rank') {
    if (!accessors.getScore) {
      return accessors.getRoll ? copy.sort((a, b) => byRoll(a, b) || byName(a, b)) : copy;
    }
    return copy.sort((a, b) => {
      if (accessors.isEligibleForRank) {
        const ea = accessors.isEligibleForRank(a);
        const eb = accessors.isEligibleForRank(b);
        if (ea !== eb) return ea ? -1 : 1;
      }
      const sa = Number(accessors.getScore!(a)) || 0;
      const sb = Number(accessors.getScore!(b)) || 0;
      if (sb !== sa) return sb - sa;
      return byRoll(a, b) || byName(a, b);
    });
  }

  // Default: 'roll'
  if (accessors.getRoll) {
    return copy.sort((a, b) => byRoll(a, b) || byName(a, b));
  }
  return copy;
}

/**
 * Helper to dynamically filter columns + rows in lockstep for jsPDF autoTable.
 */
export interface DynamicTableColumn {
  key: string;
  label: string;
  visible: boolean;
  halign?: 'left' | 'center' | 'right';
  fontStyle?: 'normal' | 'bold' | 'italic' | 'bolditalic';
}

export function buildDynamicTableConfig(
  columns: ReadonlyArray<DynamicTableColumn>,
  rowData: ReadonlyArray<Record<string, string>>
): {
  head: [string[]];
  body: string[][];
  columnStyles: Record<number, { halign?: 'left' | 'center' | 'right'; fontStyle?: 'normal' | 'bold' | 'italic' | 'bolditalic' }>;
  visibleIndexByKey: Record<string, number>;
} {
  const active = columns.filter((c) => c.visible);
  const visibleCols = active.length > 0 ? active : columns.slice(0, 1);
  const columnStyles: Record<
    number,
    { halign?: 'left' | 'center' | 'right'; fontStyle?: 'normal' | 'bold' | 'italic' | 'bolditalic' }
  > = {};
  const visibleIndexByKey: Record<string, number> = {};

  visibleCols.forEach((col, idx) => {
    visibleIndexByKey[col.key] = idx;
    if (col.halign || col.fontStyle) {
      columnStyles[idx] = {
        ...(col.halign ? { halign: col.halign } : {}),
        ...(col.fontStyle ? { fontStyle: col.fontStyle } : {}),
      };
    }
  });

  return {
    head: [visibleCols.map((c) => c.label)],
    body: rowData.map((row) => visibleCols.map((c) => row[c.key] ?? '—')),
    columnStyles,
    visibleIndexByKey,
  };
}
