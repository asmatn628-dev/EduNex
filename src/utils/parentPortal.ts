import type {
  ClassSection,
  ClassTest,
  HomeworkAssignment,
  InstituteBundle,
  SessionUser,
  StudentRecord,
  UserRole,
} from '../types/school';
import { phonesMatch } from './credentials';

const PARENT_STUDENT_STORAGE_PREFIX = 'edunex_parent_student_v1_';

function sortStudentsByClassAndRollSimple(
  a: StudentRecord,
  b: StudentRecord
): number {
  const secCmp = (a.section || '').localeCompare(b.section || '');
  if (secCmp !== 0) return secCmp;
  const rollA = parseInt(String(a.rollNo || '').replace(/\D+/g, ''), 10);
  const rollB = parseInt(String(b.rollNo || '').replace(/\D+/g, ''), 10);
  if (Number.isFinite(rollA) && Number.isFinite(rollB) && rollA !== rollB) {
    return rollA - rollB;
  }
  return a.fullName.localeCompare(b.fullName);
}

/**
 * Resolves all students linked to a parent portal session.
 * - Real parent sessions match `linkedStudentIds` OR guardian phone number.
 * - Admin Portal Preview (`effectiveRole === 'parent'` while `user.role !== 'parent'`)
 *   exposes the institute roster so admins can preview multi-child parent switching.
 */
export function getLinkedStudentsForParent(
  students: StudentRecord[],
  user: Pick<SessionUser, 'role' | 'phone' | 'linkedStudentIds'> | null | undefined,
  effectiveRole: UserRole
): StudentRecord[] {
  if (effectiveRole !== 'parent' || !Array.isArray(students) || students.length === 0) {
    return [];
  }

  if (user?.role === 'parent') {
    const linkedSet = new Set(user.linkedStudentIds || []);
    const seen = new Set<string>();
    const matched: StudentRecord[] = [];
    for (const s of students) {
      if (seen.has(s.id)) continue;
      const isLinked =
        linkedSet.has(s.id) ||
        Boolean(user.phone && s.guardianPhone && phonesMatch(user.phone, s.guardianPhone));
      if (isLinked) {
        seen.add(s.id);
        matched.push(s);
      }
    }
    return matched.sort(sortStudentsByClassAndRollSimple);
  }

  return [...students].sort(sortStudentsByClassAndRollSimple);
}

export function resolveSelectedParentStudent(
  linkedStudents: StudentRecord[],
  selectedStudentId?: string | null
): StudentRecord | null {
  if (!Array.isArray(linkedStudents) || linkedStudents.length === 0) return null;
  if (selectedStudentId) {
    const found = linkedStudents.find((s) => s.id === selectedStudentId);
    if (found) return found;
  }
  return linkedStudents[0] || null;
}

function scopeSeenByMap<
  T extends { seenBy?: Record<string, { seenAt: string; seenByRole: 'student' | 'parent'; seenByName?: string }> },
>(record: T, studentId: string): T {
  if (!record.seenBy) return record;
  const entry = record.seenBy[studentId];
  return {
    ...record,
    seenBy: entry ? { [studentId]: entry } : {},
  };
}

/**
 * Produces a student-scoped InstituteBundle when viewing Parent Portal so every
 * workspace tab (Overview, Attendance, Tests & Homework, Fees, Analytics,
 * Timetable, Student Card, Notifications, and Search) displays data strictly
 * for the selected child.
 */
export function scopeBundleForParentStudent(
  bundle: InstituteBundle,
  selectedStudentId: string | null | undefined,
  effectiveRole: UserRole
): InstituteBundle {
  if (effectiveRole !== 'parent' || !selectedStudentId) {
    return bundle;
  }

  const selectedStudent = bundle.students.find((s) => s.id === selectedStudentId);
  if (!selectedStudent) {
    return bundle;
  }

  const targetStudentId = selectedStudent.id;
  const targetClassId = selectedStudent.classId;

  const scopedClasses: ClassSection[] = bundle.classes.filter(
    (c) => c.id === targetClassId
  );
  const scopedSubjects = (bundle.subjects || []).filter(
    (sub) =>
      sub.status === 'active' &&
      (sub.classIds.length === 0 || sub.classIds.includes(targetClassId))
  );
  const scopedTimetable = (bundle.timetable || []).filter(
    (slot) => slot.classId === targetClassId
  );
  const scopedAttendance = bundle.attendance.filter(
    (rec) => rec.studentId === targetStudentId
  );
  const scopedLeaves = (bundle.leaveRequests || []).filter(
    (lv) => lv.studentId === targetStudentId
  );
  const scopedGrades = bundle.grades.filter(
    (g) => g.studentId === targetStudentId
  );
  const scopedClassTests: ClassTest[] = (bundle.classTests || [])
    .filter((test) => test.classId === targetClassId)
    .map((test) => scopeSeenByMap(test, targetStudentId));
  const scopedHomework: HomeworkAssignment[] = bundle.homework
    .filter((hw) => hw.classId === targetClassId)
    .map((hw) => scopeSeenByMap(hw, targetStudentId));
  const scopedFees = bundle.fees.filter(
    (fee) => fee.studentId === targetStudentId
  );

  return {
    ...bundle,
    classes: scopedClasses,
    subjects: scopedSubjects,
    timetable: scopedTimetable,
    students: [selectedStudent],
    attendance: scopedAttendance,
    leaveRequests: scopedLeaves,
    grades: scopedGrades,
    classTests: scopedClassTests,
    homework: scopedHomework,
    fees: scopedFees,
  };
}

/**
 * Produces an InstituteBundle scoped to ALL children linked to the parent
 * so the Parent Fees page displays combined fees across every child rather
 * than only the currently selected student.
 */
export function scopeBundleForParentFees(
  bundle: InstituteBundle,
  linkedStudents: StudentRecord[],
  effectiveRole: UserRole
): InstituteBundle {
  if (effectiveRole !== 'parent') {
    return bundle;
  }
  const allowedStudentIds = new Set(linkedStudents.map((s) => s.id));
  const allowedClassIds = new Set(linkedStudents.map((s) => s.classId));
  return {
    ...bundle,
    students: linkedStudents,
    classes: bundle.classes.filter((c) => allowedClassIds.has(c.id)),
    fees: bundle.fees.filter((f) => allowedStudentIds.has(f.studentId)),
  };
}

export function loadSelectedParentStudentId(
  instituteId: string,
  userId: string
): string {
  try {
    if (typeof localStorage === 'undefined') return '';
    return localStorage.getItem(`${PARENT_STUDENT_STORAGE_PREFIX}${instituteId}_${userId}`) || '';
  } catch {
    return '';
  }
}

export function saveSelectedParentStudentId(
  instituteId: string,
  userId: string,
  studentId: string
): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const key = `${PARENT_STUDENT_STORAGE_PREFIX}${instituteId}_${userId}`;
    if (studentId) {
      localStorage.setItem(key, studentId);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota errors
  }
}
