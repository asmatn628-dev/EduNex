import type { FeeInvoice, StudentRecord } from '../types/school';

export const DEFAULT_TEACHER_BASE_SALARY = 50000;

const EARLY_YEARS_PATTERN =
  /^(pg|play\s*group|pre[\s-]*nursery|nursery|prep|preparatory|kg(\s*[-]?\s*[0-9]+)?|kinder\s*garten|montessori|ece|eyfs|toddler|foundation)\b/i;

/**
 * Returns the default monthly tuition fee for a given class/grade label:
 * - Class 11, 12 -> 3000
 * - Class 9, 10 -> 2000
 * - Class 5, 6, 7, 8 -> 1500
 * - Lower classes (PG, Nursery, Prep, KG, Class 1–4) -> 1000
 * - Any other / custom class -> 5000
 */
export function getDefaultStudentFeeForClass(gradeLevel?: string | null): number {
  const clean = String(gradeLevel || '').trim();
  if (!clean) return 5000;

  if (EARLY_YEARS_PATTERN.test(clean)) {
    return 1000;
  }

  // Extract class number from labels like "Class 11", "Grade 9", "10", "12th", "Class 5 - A"
  const explicitMatch = clean.match(
    /^(?:class|grade|std|standard|year|yr)?\s*[-:]?\s*(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-/].*)?$/i
  );
  if (explicitMatch) {
    const level = Number(explicitMatch[1]);
    if (level >= 1 && level <= 4) return 1000;
    if (level >= 5 && level <= 8) return 1500;
    if (level === 9 || level === 10) return 2000;
    if (level === 11 || level === 12) return 3000;
    return 5000;
  }

  // Handle common college/intermediate stream labels if no number is present
  if (/\b(fsc|ics|icom|fa)\b/i.test(clean) && /\b(11|12|i|ii|1|2)\b/i.test(clean)) {
    return 3000;
  }

  return 5000;
}

/**
 * Resolves the fee amount to auto-prefill for a student in the given class/section.
 * Prefers the most recent student's monthlyFee in that exact classId, and falls back
 * to the latest invoice amountDue for students in that section if no monthlyFee is set yet.
 */
export function getPreviousStudentFee(params: {
  students: ReadonlyArray<StudentRecord>;
  classId: string;
  excludeStudentId?: string | null;
  fees?: ReadonlyArray<FeeInvoice>;
}): number | null {
  const { students, classId, excludeStudentId, fees } = params;
  if (!classId) return null;

  const sameSection = students.filter(
    (s) => s.classId === classId && (!excludeStudentId || s.id !== excludeStudentId)
  );

  // Walk backwards so the most recently added student in this class/section wins
  for (let i = sameSection.length - 1; i >= 0; i--) {
    const val = Number(sameSection[i].monthlyFee);
    if (Number.isFinite(val) && val > 0) {
      return val;
    }
  }

  // Fallback to the latest fee invoice belonging to a student in the same class/section
  if (fees && sameSection.length > 0) {
    const sectionStudentIds = new Set(sameSection.map((s) => s.id));
    for (let i = fees.length - 1; i >= 0; i--) {
      const inv = fees[i];
      if (!sectionStudentIds.has(inv.studentId)) continue;
      const val = Number(inv.amountDue);
      if (Number.isFinite(val) && val > 0) {
        return val;
      }
    }
  }

  return null;
}

/**
 * Resolves the prefill student monthly fee: uses the previous student/invoice fee in
 * the section when available, otherwise falls back to the class-tier default fee.
 */
export function resolveStudentFeePrefill(params: {
  students: ReadonlyArray<StudentRecord>;
  classId?: string;
  gradeLevel?: string | null;
  excludeStudentId?: string | null;
  fees?: ReadonlyArray<FeeInvoice>;
}): { amount: number; source: 'previous' | 'default' } {
  const previous = params.classId
    ? getPreviousStudentFee({
        students: params.students,
        classId: params.classId,
        excludeStudentId: params.excludeStudentId,
        fees: params.fees,
      })
    : null;
  if (previous !== null) {
    return { amount: previous, source: 'previous' };
  }
  return {
    amount: getDefaultStudentFeeForClass(params.gradeLevel),
    source: 'default',
  };
}
