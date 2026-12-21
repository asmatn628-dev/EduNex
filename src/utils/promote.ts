import type { ClassSection, StudentRecord } from '../types/school.ts';
import {
  formatRollNumber,
  parseRollNumber,
  sortStudentsByRollNo,
} from './rollNo.ts';
import { mergeClassLabels, sortClassLabels } from './classLevels.ts';

export interface PromotionBatchItem {
  type: 'UPSERT_STUDENT' | 'UPSERT_CLASS' | 'UPDATE_INSTITUTE';
  payloadData: Record<string, unknown>;
}

/**
 * Returns a sensible default academic year range for a class/section,
 * e.g. "2026–2027".
 */
export function getDefaultClassYear(now: Date = new Date()): string {
  const year = now.getFullYear();
  return `${year}–${year + 1}`;
}

/**
 * Advances an academic year string by 1 year.
 * - "2026–2027" -> "2027–2028"
 * - "2026-2027" -> "2027-2028"
 * - "2026" -> "2027"
 */
export function advanceAcademicYear(raw?: string | null, fallbackNow: Date = new Date()): string {
  const trimmed = String(raw || '').trim();
  const rangeMatch = trimmed.match(/^(\d{4})\s*([–\-/])\s*(\d{2,4})$/);
  if (rangeMatch) {
    const start = Number.parseInt(rangeMatch[1], 10);
    const sep = rangeMatch[2];
    const endRaw = rangeMatch[3];
    const nextStart = start + 1;
    const endFull =
      endRaw.length === 2
        ? Math.floor(start / 100) * 100 + Number.parseInt(endRaw, 10)
        : Number.parseInt(endRaw, 10);
    const nextEnd = endFull + 1;
    const nextEndFormatted =
      endRaw.length === 2 ? String(nextEnd).slice(-2) : String(nextEnd);
    return `${nextStart}${sep}${nextEndFormatted}`;
  }
  const singleMatch = trimmed.match(/^(\d{4})$/);
  if (singleMatch) {
    return String(Number.parseInt(singleMatch[1], 10) + 1);
  }
  const baseYear = fallbackNow.getFullYear();
  return `${baseYear + 1}–${baseYear + 2}`;
}

/**
 * Returns a clean summary label of the distinct year(s) configured across sections of a class.
 */
export function getClassYearLabel(
  sections: ReadonlyArray<Pick<ClassSection, 'academicYear'>>
): string {
  const years: string[] = [];
  const seen = new Set<string>();
  for (const sec of sections) {
    const clean = String(sec.academicYear || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      years.push(clean);
    }
  }
  return years.join(', ');
}

/**
 * Suggests the next class label in a class catalog (e.g. "Class 5" -> "Class 6", "PG" -> "Nursery").
 */
export function suggestNextClassLabel(
  currentLabel: string,
  allLabels: ReadonlyArray<string>
): string {
  const clean = currentLabel.trim();
  const numMatch = clean.match(/^(.*?)(\d+)(\s*.*)$/);
  if (numMatch) {
    const nextNum = Number.parseInt(numMatch[2], 10) + 1;
    const candidate = `${numMatch[1]}${nextNum}${numMatch[3]}`.trim();
    const matchInCatalog = allLabels.find(
      (l) => l.trim().toLowerCase() === candidate.toLowerCase()
    );
    if (matchInCatalog) return matchInCatalog;
    return candidate;
  }
  const sorted = [...allLabels].sort(sortClassLabels);
  const idx = sorted.findIndex((l) => l.trim().toLowerCase() === clean.toLowerCase());
  if (idx >= 0 && idx + 1 < sorted.length) return sorted[idx + 1];
  return clean;
}

export interface PromoteStudentsPlan {
  batchItems: PromotionBatchItem[];
  movedCount: number;
  firstRollNo: string | null;
  lastRollNo: string | null;
  targetSection: ClassSection | null;
}

/**
 * Plans a single or bulk student promotion into a target section with sequential,
 * collision-free roll numbers (preserving the promoted students' previous roll order).
 */
export function planPromoteStudents(params: {
  students: ReadonlyArray<StudentRecord>;
  classes: ReadonlyArray<ClassSection>;
  studentIds: ReadonlyArray<string>;
  targetClassId: string;
  targetYear?: string;
}): PromoteStudentsPlan {
  const { students, classes, studentIds, targetClassId, targetYear } = params;
  const targetSection = classes.find((c) => c.id === targetClassId) || null;
  if (!targetSection) {
    return { batchItems: [], movedCount: 0, firstRollNo: null, lastRollNo: null, targetSection: null };
  }

  const selectedSet = new Set(studentIds);
  const toMove = students
    .filter((s) => selectedSet.has(s.id) && s.classId !== targetClassId)
    .sort(sortStudentsByRollNo);

  const batchItems: PromotionBatchItem[] = [];
  const trimmedYear = String(targetYear || '').trim();
  if (trimmedYear && trimmedYear !== (targetSection.academicYear || '').trim()) {
    batchItems.push({
      type: 'UPSERT_CLASS',
      payloadData: {
        id: targetSection.id,
        academicYear: trimmedYear,
      },
    });
  }

  if (toMove.length === 0) {
    return {
      batchItems,
      movedCount: 0,
      firstRollNo: null,
      lastRollNo: null,
      targetSection,
    };
  }

  const remainingInTarget = students.filter((s) => s.classId === targetClassId);
  let nextRollNum = 1;
  let width = 2;
  for (const existing of remainingInTarget) {
    const parsed = parseRollNumber(existing.rollNo);
    if (parsed !== null && parsed >= nextRollNum) {
      nextRollNum = parsed + 1;
      width = Math.max(width, String(existing.rollNo || '').trim().length);
    }
  }
  const finalMax = nextRollNum + toMove.length - 1;
  width = Math.max(width, String(finalMax).length, 2);

  let firstRollNo: string | null = null;
  let lastRollNo: string | null = null;

  for (const stu of toMove) {
    const assignedRoll = formatRollNumber(nextRollNum, width);
    if (!firstRollNo) firstRollNo = assignedRoll;
    lastRollNo = assignedRoll;
    nextRollNum += 1;

    batchItems.push({
      type: 'UPSERT_STUDENT',
      payloadData: {
        id: stu.id,
        classId: targetSection.id,
        section: targetSection.section,
        rollNo: assignedRoll,
      },
    });
  }

  return {
    batchItems,
    movedCount: toMove.length,
    firstRollNo,
    lastRollNo,
    targetSection,
  };
}

export interface PromoteSectionsPlan {
  batchItems: PromotionBatchItem[];
  movedSections: number;
  movedStudents: number;
}

/**
 * Plans single or bulk section promotion:
 * - 'move-section': moves selected section(s) to targetGradeLevel (and optional new year / renamed section)
 * - 'merge-into-section': moves all students from selected source section(s) into targetClassId with sequential roll numbers
 */
export function planPromoteSections(params: {
  classes: ReadonlyArray<ClassSection>;
  students: ReadonlyArray<StudentRecord>;
  classCatalog?: ReadonlyArray<string>;
  sectionIds: ReadonlyArray<string>;
  mode: 'move-section' | 'merge-into-section';
  targetGradeLevel?: string;
  newSectionName?: string;
  targetClassId?: string;
  targetYear?: string;
}): PromoteSectionsPlan {
  const {
    classes,
    students,
    classCatalog = [],
    sectionIds,
    mode,
    targetGradeLevel = '',
    newSectionName = '',
    targetClassId = '',
    targetYear = '',
  } = params;

  const uniqueIds = Array.from(new Set(sectionIds));
  const selectedSections = classes.filter((c) => uniqueIds.includes(c.id));
  if (selectedSections.length === 0) {
    return { batchItems: [], movedSections: 0, movedStudents: 0 };
  }

  const trimmedYear = targetYear.trim();

  if (mode === 'merge-into-section') {
    const targetSec = classes.find((c) => c.id === targetClassId);
    if (!targetSec) return { batchItems: [], movedSections: 0, movedStudents: 0 };
    const sourceSet = new Set(selectedSections.map((s) => s.id).filter((id) => id !== targetSec.id));
    const sourceStudentIds = students
      .filter((stu) => sourceSet.has(stu.classId))
      .map((stu) => stu.id);
    const plan = planPromoteStudents({
      students,
      classes,
      studentIds: sourceStudentIds,
      targetClassId: targetSec.id,
      targetYear: trimmedYear || undefined,
    });
    return {
      batchItems: plan.batchItems,
      movedSections: sourceSet.size,
      movedStudents: plan.movedCount,
    };
  }

  const batchItems: PromotionBatchItem[] = [];
  const nextGrade = targetGradeLevel.trim();
  const renameSingle = selectedSections.length === 1 && newSectionName.trim();
  const catalogAdditions: string[] = [];
  let movedStudents = 0;
  let movedSections = 0;

  for (const sec of selectedSections) {
    const finalGrade = nextGrade || sec.gradeLevel;
    const finalSection = renameSingle ? newSectionName.trim() : sec.section;
    const finalYear = trimmedYear || sec.academicYear || getDefaultClassYear();
    const finalName = `${finalGrade} - ${finalSection}`;

    const changed =
      finalGrade !== sec.gradeLevel ||
      finalSection !== sec.section ||
      finalName !== sec.name ||
      finalYear !== (sec.academicYear || '');
    if (!changed) continue;

    movedSections += 1;
    if (finalGrade) catalogAdditions.push(finalGrade);
    batchItems.push({
      type: 'UPSERT_CLASS',
      payloadData: {
        id: sec.id,
        gradeLevel: finalGrade,
        section: finalSection,
        name: finalName,
        academicYear: finalYear,
      },
    });

    if (finalSection !== sec.section) {
      const affected = students.filter((s) => s.classId === sec.id);
      for (const stu of affected) {
        movedStudents += 1;
        batchItems.push({
          type: 'UPSERT_STUDENT',
          payloadData: {
            id: stu.id,
            section: finalSection,
          },
        });
      }
    } else {
      movedStudents += students.filter((s) => s.classId === sec.id).length;
    }
  }

  if (catalogAdditions.length > 0) {
    const existingAll = mergeClassLabels([...classCatalog, ...classes.map((c) => c.gradeLevel)]);
    const mergedCatalog = mergeClassLabels([...existingAll, ...catalogAdditions]).sort(sortClassLabels);
    if (
      mergedCatalog.length !== classCatalog.length ||
      mergedCatalog.some((v, i) => v !== classCatalog[i])
    ) {
      batchItems.unshift({
        type: 'UPDATE_INSTITUTE',
        payloadData: { classCatalog: mergedCatalog },
      });
    }
  }

  return { batchItems, movedSections, movedStudents };
}

export interface PromoteClassesPlan {
  batchItems: PromotionBatchItem[];
  promotedClasses: number;
  movedSections: number;
  affectedStudents: number;
}

/**
 * Bulk promotes one or multiple classes to target class labels and/or a new academic year.
 * Handles chains (e.g. Class 1 -> Class 2 and Class 2 -> Class 3) safely because every
 * section mutation targets its immutable section id.
 */
export function planPromoteClasses(params: {
  classCatalog?: ReadonlyArray<string>;
  classes: ReadonlyArray<ClassSection>;
  students: ReadonlyArray<StudentRecord>;
  sourceGradeLevels: ReadonlyArray<string>;
  targetMap: Record<string, string>;
  targetYear?: string;
}): PromoteClassesPlan {
  const {
    classCatalog = [],
    classes,
    students,
    sourceGradeLevels,
    targetMap,
    targetYear = '',
  } = params;

  const trimmedYear = targetYear.trim();
  const batchItems: PromotionBatchItem[] = [];
  const addedLabels: string[] = [];
  let promotedClasses = 0;
  let movedSections = 0;
  let affectedStudents = 0;

  for (const rawSource of sourceGradeLevels) {
    const sourceKey = rawSource.trim().toLowerCase();
    if (!sourceKey) continue;
    const targetGrade = (targetMap[rawSource] || rawSource).trim();
    if (!targetGrade) continue;

    const matchingSections = classes.filter(
      (c) => (c.gradeLevel || c.name).trim().toLowerCase() === sourceKey
    );

    if (matchingSections.length === 0) {
      if (targetGrade.toLowerCase() !== sourceKey) {
        addedLabels.push(targetGrade);
        promotedClasses += 1;
      }
      continue;
    }

    let classChanged = false;
    for (const sec of matchingSections) {
      const nextYear = trimmedYear || sec.academicYear || getDefaultClassYear();
      const nextName = `${targetGrade} - ${sec.section}`;
      const changed =
        targetGrade !== sec.gradeLevel ||
        nextName !== sec.name ||
        nextYear !== (sec.academicYear || '');
      if (!changed) continue;
      classChanged = true;
      movedSections += 1;
      affectedStudents += students.filter((s) => s.classId === sec.id).length;
      batchItems.push({
        type: 'UPSERT_CLASS',
        payloadData: {
          id: sec.id,
          gradeLevel: targetGrade,
          section: sec.section,
          name: nextName,
          academicYear: nextYear,
        },
      });
    }
    if (classChanged) {
      promotedClasses += 1;
      addedLabels.push(targetGrade);
    }
  }

  if (addedLabels.length > 0) {
    const mergedCatalog = mergeClassLabels([
      ...classCatalog,
      ...classes.map((c) => c.gradeLevel),
      ...addedLabels,
    ]).sort(sortClassLabels);
    if (
      mergedCatalog.length !== classCatalog.length ||
      mergedCatalog.some((v, i) => v !== classCatalog[i])
    ) {
      batchItems.unshift({
        type: 'UPDATE_INSTITUTE',
        payloadData: { classCatalog: mergedCatalog },
      });
    }
  }

  return { batchItems, promotedClasses, movedSections, affectedStudents };
}
