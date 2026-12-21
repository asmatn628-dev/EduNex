import type { ClassSection, StudentRecord } from '../types/school';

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

export interface SectionRollBounds {
  lastRoll: number;
  minAllowed: number;
  maxAllowed: number;
  nextRollNo: string;
  studentCount: number;
  missingRolls: number[];
  width: number;
  isSameSectionEdit: boolean;
  existingRoll: number | null;
}

/**
 * Computes roll bounds for a target section:
 * - New student or cross-section move: lastRoll = max existing roll in section,
 *   nextRollNo = lastRoll + 1, allowed range = 1..(lastRoll + 1).
 * - Editing a student already in the same section: allowed range = 1..max(lastRoll, oldRoll),
 *   so reordering cannot jump past the end of the section and create a gap.
 */
export function getSectionRollBounds(params: {
  students: ReadonlyArray<Pick<StudentRecord, 'id' | 'classId' | 'rollNo'>>;
  classId: string;
  excludeStudentId?: string | null;
}): SectionRollBounds {
  const { students, classId, excludeStudentId } = params;
  if (!classId) {
    return {
      lastRoll: 0,
      minAllowed: 1,
      maxAllowed: 1,
      nextRollNo: '01',
      studentCount: 0,
      missingRolls: [],
      width: 2,
      isSameSectionEdit: false,
      existingRoll: null,
    };
  }

  const sectionStudents = students.filter((s) => s.classId === classId);
  const existing = excludeStudentId
    ? sectionStudents.find((s) => s.id === excludeStudentId)
    : undefined;
  const existingRoll = existing ? parseRollNumber(existing.rollNo) : null;
  const isSameSectionEdit = Boolean(existing);

  const others = excludeStudentId
    ? sectionStudents.filter((s) => s.id !== excludeStudentId)
    : sectionStudents;

  let maxOtherRoll = 0;
  let maxAllRoll = 0;
  let maxWidth = 2;
  const presentNumbers = new Set<number>();

  for (const stu of sectionStudents) {
    const parsed = parseRollNumber(stu.rollNo);
    if (parsed === null) continue;
    presentNumbers.add(parsed);
    if (parsed > maxAllRoll) {
      maxAllRoll = parsed;
      maxWidth = Math.max(2, String(stu.rollNo || '').trim().length);
    }
    if ((!excludeStudentId || stu.id !== excludeStudentId) && parsed > maxOtherRoll) {
      maxOtherRoll = parsed;
    }
  }

  const lastRoll = maxAllRoll;
  const missingRolls: number[] = [];
  for (let i = 1; i < lastRoll; i++) {
    if (!presentNumbers.has(i)) missingRolls.push(i);
  }

  // If no numeric rolls exist yet for others, base nextRoll on others.length + 1 (if non-numeric legacy records exist)
  const effectiveNextNum =
    maxOtherRoll > 0 ? maxOtherRoll + 1 : others.length > 0 ? others.length + 1 : 1;

  const maxAllowed = isSameSectionEdit
    ? Math.max(maxAllRoll, existingRoll ?? 1, 1)
    : Math.max(effectiveNextNum, 1);

  return {
    lastRoll,
    minAllowed: 1,
    maxAllowed,
    nextRollNo: formatRollNumber(effectiveNextNum, maxWidth),
    studentCount: sectionStudents.length,
    missingRolls,
    width: Math.max(2, maxWidth),
    isSameSectionEdit,
    existingRoll,
  };
}

/**
 * Prefills the next roll number for a section using the highest (last) numeric
 * roll number in that exact classId + 1. Falls back to section student count + 1
 * when no numeric rolls exist yet, or '01' for an empty section.
 */
export function getNextSectionRollNo(params: {
  students: ReadonlyArray<Pick<StudentRecord, 'id' | 'classId' | 'rollNo'>>;
  classId: string;
  excludeStudentId?: string | null;
}): string {
  const { students, classId, excludeStudentId } = params;
  if (!classId) return '01';
  return getSectionRollBounds({ students, classId, excludeStudentId }).nextRollNo;
}

export interface RollNoValidationResult {
  valid: boolean;
  error: string | null;
  normalizedRollNo: string;
  numericRoll: number | null;
  bounds: SectionRollBounds;
}

/**
 * Strictly validates that a student's roll number does not skip ahead past
 * the section's last roll + 1 (e.g., if last roll is 30, roll 32 is rejected).
 */
export function validateSectionRollNo(params: {
  students: ReadonlyArray<Pick<StudentRecord, 'id' | 'classId' | 'rollNo'>>;
  classId: string;
  targetRollNo: string;
  excludeStudentId?: string | null;
}): RollNoValidationResult {
  const { students, classId, targetRollNo, excludeStudentId } = params;
  const bounds = getSectionRollBounds({ students, classId, excludeStudentId });
  const trimmed = String(targetRollNo ?? '').trim();

  if (!classId) {
    return {
      valid: false,
      error: 'Select a class and section first.',
      normalizedRollNo: trimmed,
      numericRoll: null,
      bounds,
    };
  }

  if (!trimmed) {
    return {
      valid: true,
      error: null,
      normalizedRollNo: bounds.isSameSectionEdit && bounds.existingRoll !== null
        ? formatRollNumber(bounds.existingRoll, bounds.width)
        : bounds.nextRollNo,
      numericRoll: bounds.isSameSectionEdit && bounds.existingRoll !== null
        ? bounds.existingRoll
        : parseRollNumber(bounds.nextRollNo),
      bounds,
    };
  }

  const targetNum = parseRollNumber(trimmed);
  const maxLabel = formatRollNumber(bounds.maxAllowed, bounds.width);
  const minLabel = formatRollNumber(bounds.minAllowed, bounds.width);

  if (targetNum === null) {
    return {
      valid: false,
      error:
        bounds.lastRoll === 0
          ? 'Enter a valid numeric roll number (01).'
          : `Enter a valid numeric roll number between ${minLabel} and ${maxLabel}.`,
      normalizedRollNo: trimmed,
      numericRoll: null,
      bounds,
    };
  }

  if (targetNum > bounds.maxAllowed) {
    const lastLabel = formatRollNumber(bounds.lastRoll, bounds.width);
    const nextLabel = formatRollNumber(bounds.maxAllowed, bounds.width);
    const enteredLabel = formatRollNumber(targetNum, bounds.width);
    const error =
      bounds.lastRoll === 0
        ? `This section has no students yet. The first roll number must be 01 (cannot start at ${enteredLabel}).`
        : bounds.isSameSectionEdit
          ? `Cannot jump to roll ${enteredLabel}. Last roll in this section is ${lastLabel}, so enter a roll between ${minLabel} and ${maxLabel}.`
          : `Cannot skip roll ${nextLabel}. Last roll in this section is ${lastLabel}, so enter a roll between ${minLabel} and ${maxLabel}.`;

    return {
      valid: false,
      error,
      normalizedRollNo: enteredLabel,
      numericRoll: targetNum,
      bounds,
    };
  }

  return {
    valid: true,
    error: null,
    normalizedRollNo: formatRollNumber(targetNum, bounds.width),
    numericRoll: targetNum,
    bounds,
  };
}

export interface RollNoShiftItem {
  studentId: string;
  previousRollNo: string;
  nextRollNo: string;
  numericRoll: number;
  delta: 1 | -1;
}

/**
 * Computes shifts for existing students in the target section to keep roll numbers
 * sequential with zero collisions and zero reordering gaps.
 *
 * Examples:
 * - Section has 01..30, new student inserted at 20 -> 20..30 shift +1 to 21..31.
 * - Section has 01..30, existing student 25 moved to 20 -> 20..24 shift +1 to 21..25.
 * - Section has 01..30, existing student 20 moved to 25 -> 21..25 shift -1 to 20..24.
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

  // Same-section move downward (e.g., 20 -> 25): shift 21..25 down by -1 so no gap opens at 20.
  if (oldSameSectionNum !== null && targetNum > oldSameSectionNum) {
    return others
      .map((s) => ({ student: s, numericRoll: parseRollNumber(s.rollNo) }))
      .filter(
        (entry): entry is { student: Pick<StudentRecord, 'id' | 'classId' | 'rollNo'>; numericRoll: number } =>
          entry.numericRoll !== null &&
          entry.numericRoll > oldSameSectionNum &&
          entry.numericRoll <= targetNum
      )
      .sort((a, b) => a.numericRoll - b.numericRoll)
      .map(({ student, numericRoll }) => ({
        studentId: student.id,
        previousRollNo: String(student.rollNo || '').trim(),
        nextRollNo: formatRollNumber(
          numericRoll - 1,
          Math.max(2, String(student.rollNo || '').trim().length)
        ),
        numericRoll,
        delta: -1 as const,
      }));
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
      delta: 1 as const,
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

export function sortClassesByGradeAndSection(
  a: Pick<ClassSection, 'gradeLevel' | 'section' | 'name'>,
  b: Pick<ClassSection, 'gradeLevel' | 'section' | 'name'>
): number {
  const gradeA = (a.gradeLevel || a.name || '').trim();
  const gradeB = (b.gradeLevel || b.name || '').trim();
  const gradeCmp = gradeA.localeCompare(gradeB, undefined, { numeric: true, sensitivity: 'base' });
  if (gradeCmp !== 0) return gradeCmp;
  const secCmp = (a.section || '').localeCompare(b.section || '', undefined, {
    numeric: true,
    sensitivity: 'base',
  });
  if (secCmp !== 0) return secCmp;
  return (a.name || '').localeCompare(b.name || '', undefined, {
    numeric: true,
    sensitivity: 'base',
  });
}

export function sortStudentsByClassAndRoll<
  T extends Pick<StudentRecord, 'classId' | 'section' | 'rollNo' | 'fullName'>,
>(
  a: T,
  b: T,
  classInfo?: Map<string, string | Pick<ClassSection, 'gradeLevel' | 'section' | 'name'>>
): number {
  const infoA = classInfo?.get(a.classId);
  const infoB = classInfo?.get(b.classId);
  if (infoA && infoB && typeof infoA === 'object' && typeof infoB === 'object') {
    const clsCmp = sortClassesByGradeAndSection(infoA, infoB);
    if (clsCmp !== 0) return clsCmp;
  } else {
    const clsA = (typeof infoA === 'string' ? infoA : infoA?.name) || a.section || '';
    const clsB = (typeof infoB === 'string' ? infoB : infoB?.name) || b.section || '';
    const clsCmp = clsA.localeCompare(clsB, undefined, { numeric: true, sensitivity: 'base' });
    if (clsCmp !== 0) return clsCmp;
  }
  return sortStudentsByRollNo(a, b);
}

export interface StudentSectionGroup<T extends StudentRecord = StudentRecord> {
  classId: string;
  label: string;
  gradeLevel: string;
  section: string;
  classSection: ClassSection | null;
  students: T[];
  lastRollNo: string;
  missingRolls: number[];
}

export function groupStudentsBySection<T extends StudentRecord>(
  students: ReadonlyArray<T>,
  classes: ReadonlyArray<ClassSection>
): StudentSectionGroup<T>[] {
  const classMap = new Map(classes.map((c) => [c.id, c]));
  const buckets = new Map<string, StudentSectionGroup<T>>();

  for (const stu of students) {
    const cls = classMap.get(stu.classId) || null;
    const key = stu.classId || `__unassigned__${stu.section || ''}`;
    let group = buckets.get(key);
    if (!group) {
      const gradeLevel = cls?.gradeLevel || '';
      const section = cls?.section || stu.section || '';
      const label = cls
        ? cls.name || `${cls.gradeLevel} - ${cls.section}`
        : section
          ? `Section ${section}`
          : 'Unassigned Section';
      group = {
        classId: stu.classId || '',
        label,
        gradeLevel,
        section,
        classSection: cls,
        students: [],
        lastRollNo: '00',
        missingRolls: [],
      };
      buckets.set(key, group);
    }
    group.students.push(stu);
  }

  return Array.from(buckets.values())
    .sort((a, b) => {
      if (a.classSection && b.classSection) {
        return sortClassesByGradeAndSection(a.classSection, b.classSection);
      }
      if (a.classSection && !b.classSection) return -1;
      if (!a.classSection && b.classSection) return 1;
      return a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: 'base' });
    })
    .map((group) => {
      const sorted = [...group.students].sort(sortStudentsByRollNo);
      const bounds = getSectionRollBounds({
        students: sorted,
        classId: group.classId,
      });
      return {
        ...group,
        students: sorted,
        lastRollNo: bounds.lastRoll > 0 ? formatRollNumber(bounds.lastRoll, bounds.width) : '00',
        missingRolls: bounds.missingRolls,
      };
    });
}
