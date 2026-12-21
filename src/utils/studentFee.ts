import type { FeeInvoice, StudentRecord } from '../types/school';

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
