import type { Institute, PortalLoginAccess, UserRole } from '../types/school.ts';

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

export function getLoginDisabledMessage(role: UserRole): string {
  const label =
    role === 'teacher'
      ? 'Teacher'
      : role === 'parent'
      ? 'Parent'
      : role === 'student'
      ? 'Student'
      : 'Portal';
  return `${label} login is currently disabled by your school administrator. Please contact your school office to enable access.`;
}
