import type {
  ClassSection,
  FeeInvoice,
  StudentRecord,
  SubjectRecord,
  TimetableSlot,
} from '../types/school.ts';

export interface TeacherScopeInput {
  teacherId?: string | null;
  classes: ClassSection[];
  timetable?: TimetableSlot[];
  subjects?: SubjectRecord[];
}

/**
 * Returns class/section IDs where the teacher is explicitly assigned as Class Teacher.
 * This matches the relational check enforced in Firestore security rules.
 */
export function getClassTeacherSectionIds(
  teacherId: string | null | undefined,
  classes: ClassSection[]
): string[] {
  const tid = String(teacherId || '').trim();
  if (!tid) return [];
  return classes
    .filter((cls) => cls.classTeacherId === tid)
    .map((cls) => cls.id);
}

/**
 * Alias matching the "Class Incharge" role terminology: returns ONLY sections
 * where the teacher is explicitly assigned as classTeacherId (no timetable/subject fallback).
 */
export function getTeacherInchargeClassIds(
  teacherId: string | null | undefined,
  classes: ClassSection[]
): string[] {
  return getClassTeacherSectionIds(teacherId, classes);
}

export function isTeacherClassIncharge(
  teacherId: string | null | undefined,
  classes: ClassSection[]
): boolean {
  return getClassTeacherSectionIds(teacherId, classes).length > 0;
}

/**
 * Resolves the class/section IDs assigned to a teacher.
 * Prefers explicit `classTeacherId` assignments; falls back to sections where
 * the teacher is scheduled in the timetable or assigned via subjects.
 */
export function getTeacherAssignedClassIds({
  teacherId,
  classes,
  timetable = [],
  subjects = [],
}: TeacherScopeInput): string[] {
  const tid = String(teacherId || '').trim();
  if (!tid) return [];

  const direct = getClassTeacherSectionIds(tid, classes);
  if (direct.length > 0) {
    return Array.from(new Set(direct));
  }

  const validClassIds = new Set(classes.map((c) => c.id));
  const derived = new Set<string>();

  for (const slot of timetable) {
    if (slot.teacherId === tid && validClassIds.has(slot.classId)) {
      derived.add(slot.classId);
    }
  }
  for (const sub of subjects) {
    if (Array.isArray(sub.teacherIds) && sub.teacherIds.includes(tid)) {
      for (const cid of sub.classIds || []) {
        if (validClassIds.has(cid)) derived.add(cid);
      }
    }
  }

  return Array.from(derived);
}

export function isClassAssignedToTeacher(
  classId: string | null | undefined,
  assignedClassIds: Iterable<string>
): boolean {
  if (!classId) return false;
  if (assignedClassIds instanceof Set) {
    return assignedClassIds.has(classId);
  }
  for (const id of assignedClassIds) {
    if (id === classId) return true;
  }
  return false;
}

export function isStudentInTeacherScope(
  student: Pick<StudentRecord, 'classId'> | null | undefined,
  assignedClassIds: Iterable<string>
): boolean {
  if (!student) return false;
  return isClassAssignedToTeacher(student.classId, assignedClassIds);
}

export function filterClassesForTeacher(
  classes: ClassSection[],
  assignedClassIds: Iterable<string>
): ClassSection[] {
  const allowed = assignedClassIds instanceof Set ? assignedClassIds : new Set(assignedClassIds);
  return classes.filter((cls) => allowed.has(cls.id));
}

export function filterStudentsForTeacher(
  students: StudentRecord[],
  assignedClassIds: Iterable<string>
): StudentRecord[] {
  const allowed = assignedClassIds instanceof Set ? assignedClassIds : new Set(assignedClassIds);
  return students.filter((s) => allowed.has(s.classId));
}

export function filterFeesForTeacher(
  fees: FeeInvoice[],
  students: StudentRecord[],
  assignedClassIds: Iterable<string>
): FeeInvoice[] {
  const allowed = assignedClassIds instanceof Set ? assignedClassIds : new Set(assignedClassIds);
  const allowedStudentIds = new Set(
    students.filter((s) => allowed.has(s.classId)).map((s) => s.id)
  );
  return fees.filter(
    (inv) =>
      allowedStudentIds.has(inv.studentId) ||
      Boolean(inv.classId && allowed.has(inv.classId))
  );
}
