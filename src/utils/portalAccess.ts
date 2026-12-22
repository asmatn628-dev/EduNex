import type {
  Institute,
  PortalLoginAccess,
  StudentRecord,
  TeacherProfile,
  UserRole,
} from '../types/school.ts';
import { phonesMatch } from './credentials.ts';

export type NonAdminRole = 'teacher' | 'parent' | 'student';

export const DEFAULT_PORTAL_LOGIN_ACCESS: Required<PortalLoginAccess> = {
  teacher: false,
  parent: false,
  student: false,
};

export function normalizePortalLoginAccess(
  raw: unknown,
  base?: PortalLoginAccess | null
): Required<PortalLoginAccess> {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    teacher:
      typeof src.teacher === 'boolean' ? src.teacher : Boolean(base?.teacher),
    parent:
      typeof src.parent === 'boolean' ? src.parent : Boolean(base?.parent),
    student:
      typeof src.student === 'boolean' ? src.student : Boolean(base?.student),
  };
}

/**
 * Admins can always sign in. Teachers, parents, and students are OFF (false)
 * by default until an administrator explicitly enables login for that role.
 */
export function isRoleLoginEnabled(
  institute: Pick<Institute, 'portalLoginAccess'> | null | undefined,
  role: UserRole
): boolean {
  if (role === 'admin') return true;
  return institute?.portalLoginAccess?.[role] === true;
}

/**
 * Checks whether an individual teacher, parent, or student account has login
 * enabled on its profile. Defaults to false (disabled) for all non-admins.
 */
export function isAccountLoginEnabled(
  user: {
    role: UserRole;
    teacherId?: string;
    studentId?: string;
    linkedStudentIds?: string[];
    phone?: string;
  },
  roster: {
    students: StudentRecord[];
    teachers: TeacherProfile[];
  }
): boolean {
  if (user.role === 'admin') return true;
  if (user.role === 'teacher') {
    if (!user.teacherId) return false;
    const tch = roster.teachers.find((t) => t.id === user.teacherId);
    return tch?.loginEnabled === true;
  }
  if (user.role === 'student') {
    if (!user.studentId) return false;
    const stu = roster.students.find((s) => s.id === user.studentId);
    return stu?.loginEnabled === true;
  }
  if (user.role === 'parent') {
    const linkedIds = new Set(user.linkedStudentIds || []);
    return roster.students.some((s) => {
      const isLinked =
        linkedIds.has(s.id) ||
        Boolean(user.phone && s.guardianPhone && phonesMatch(user.phone, s.guardianPhone));
      return isLinked && s.parentLoginEnabled === true;
    });
  }
  return false;
}

export function getLoginDisabledMessage(role: UserRole): string {
  const label =
    role === 'teacher'
      ? 'Teacher'
      : role === 'parent'
      ? 'Parent'
      : role === 'student'
      ? 'Student'
      : 'Portal';
  return `${label} login is currently disabled for this profile by your school administrator. Please contact your school office to enable access.`;
}
