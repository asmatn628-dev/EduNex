import type { StudentRecord } from '../types/school';

export function parseRollNumber(raw: string | number | null | undefined): number | null {
  const trimmed = String(raw ?? '').trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const num = Number.parseInt(trimmed, 10);
  return Number.isFinite(num) && num >= 1 ? num : null;
}

export function formatRollNumber(num: number, minWidth = 2): string {
  const safe = Math.max(1, Math.trunc(num));
  return String(safe).padStart(minWidth, '0');
}

/**
 * Prefills the next roll number for a section using the highest (last) numeric
 * roll number in that exact classId + 1. Falls back to section student count + 1
 * when no numeric rolls exist yet.
 */
export function getNextSectionRollNo(params: {
  students: ReadonlyArray<Pick<StudentRecord, 'id' | 'classId' | 'rollNo'>>;
  classId: string;
  excludeStudentId?: string | null;
}): string {
  const { students, classId, excludeStudentId } = params;
  if (!classId) return '01';

  const sameSection = students.filter(
    (s) => s.classId === classId && (!excludeStudentId || s.id !== excludeStudentId)
  );
  if (sameSection.length === 0) return '01';

  let maxRoll = 0;
  let maxWidth = 2;
  for (const stu of sameSection) {
    const parsed = parseRollNumber(stu.rollNo);
    if (parsed !== null && parsed > maxRoll) {
      maxRoll = parsed;
      maxWidth = Math.max(2, String(stu.rollNo || '').trim().length);
    }
  }

  if (maxRoll > 0) {
    return formatRollNumber(maxRoll + 1, maxWidth);
  }
  return formatRollNumber(sameSection.length + 1, 2);
}

export interface RollNoShiftItem {
  studentId: string;
  previousRollNo: string;
  nextRollNo: string;
  numericRoll: number;
}

/**
 * Computes +1 shifts for existing students in the target section when inserting
 * or updating a student at a roll number that is already occupied.
 *
 * Examples:
 * - Section has 01..30, new student inserted at 20 -> 20..30 shift to 21..31.
 * - Section has 01..30, existing student 25 moved to 20 -> 20..24 shift to 21..25.
 * - Section has 01..30, existing student 20 saved with roll 20 -> no shifts.
 * - Section has 01..30, new student saved with roll 31 -> no shifts.
 */
export function computeRollNoShifts(params: {
  students: ReadonlyArray<Pick<StudentRecord, 'id' | 'classId' | 'rollNo'>>;
  classId: string;
  targetRollNo: string;
  excludeStudentId?: string | null;
}): RollNoShiftItem[] {
  const { students, classId, targetRollNo, excludeStudentId } = params;
  const targetNum = parseRollNumber(targetRollNo);
  if (!classId || targetNum === null) return [];

  const others = students.filter(
    (s) => s.classId === classId && (!excludeStudentId || s.id !== excludeStudentId)
  );
  const existing = excludeStudentId
    ? students.find((s) => s.id === excludeStudentId)
    : undefined;
  const oldSameSectionNum =
    existing && existing.classId === classId ? parseRollNumber(existing.rollNo) : null;

  if (oldSameSectionNum !== null && oldSameSectionNum === targetNum) {
    return [];
  }

  const hasCollisionAtTarget = others.some((s) => parseRollNumber(s.rollNo) === targetNum);
  if (!hasCollisionAtTarget) {
    return [];
  }

  const upperBound =
    oldSameSectionNum !== null && targetNum < oldSameSectionNum ? oldSameSectionNum : null;

  return others
    .map((s) => ({ student: s, numericRoll: parseRollNumber(s.rollNo) }))
    .filter(
      (entry): entry is { student: Pick<StudentRecord, 'id' | 'classId' | 'rollNo'>; numericRoll: number } =>
        entry.numericRoll !== null
    )
    .filter((entry) =>
      upperBound !== null
        ? entry.numericRoll >= targetNum && entry.numericRoll < upperBound
        : entry.numericRoll >= targetNum
    )
    .sort((a, b) => a.numericRoll - b.numericRoll)
    .map(({ student, numericRoll }) => ({
      studentId: student.id,
      previousRollNo: String(student.rollNo || '').trim(),
      nextRollNo: formatRollNumber(
        numericRoll + 1,
        Math.max(2, String(student.rollNo || '').trim().length)
      ),
      numericRoll,
    }));
}

export function sortStudentsByRollNo<
  T extends Pick<StudentRecord, 'rollNo' | 'fullName'>,
>(a: T, b: T): number {
  const numA = parseRollNumber(a.rollNo);
  const numB = parseRollNumber(b.rollNo);
  if (numA !== null && numB !== null && numA !== numB) {
    return numA - numB;
  }
  if (numA !== null && numB === null) return -1;
  if (numA === null && numB !== null) return 1;
  const cmpRoll = String(a.rollNo || '').localeCompare(String(b.rollNo || ''), undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  if (cmpRoll !== 0) return cmpRoll;
  return String(a.fullName || '').localeCompare(String(b.fullName || ''), undefined, {
    sensitivity: 'base',
  });
}

export function sortStudentsByClassAndRoll<
  T extends Pick<StudentRecord, 'classId' | 'section' | 'rollNo' | 'fullName'>,
>(a: T, b: T, classNameById?: Map<string, string>): number {
  const clsA = classNameById?.get(a.classId) || a.section || '';
  const clsB = classNameById?.get(b.classId) || b.section || '';
  const clsCmp = clsA.localeCompare(clsB, undefined, { numeric: true, sensitivity: 'base' });
  if (clsCmp !== 0) return clsCmp;
  return sortStudentsByRollNo(a, b);
}
