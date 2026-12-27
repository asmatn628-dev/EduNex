import type { ClassSection, CredentialStatusSummary } from '../src/types/school.ts';
import {
  buildParentTempPassword,
  buildStudentTempPassword,
  buildTeacherTempPassword,
  normalizePhone,
  phonesMatch,
} from '../src/utils/credentials.ts';
import { getGuardianRelationLabel } from '../src/utils/studentIdentity.ts';
import type { InstituteDataBucket, PersistedStore, StoredUser } from './seedData.ts';

function normalizePhoneIndexKey(phone?: string): string {
  const digits = normalizePhone(phone || '');
  if (!digits) return '';
  const localTrimmed = digits.length === 11 && digits.startsWith('0') ? digits.slice(1) : digits;
  return localTrimmed.length >= 10 ? localTrimmed.slice(-10) : localTrimmed;
}

export interface SharedParentCredential {
  passwordHash: string;
  mustChangePassword: boolean;
}

export interface SyncAccountHints {
  touchedStudentIds?: ReadonlySet<string>;
  touchedTeacherIds?: ReadonlySet<string>;
  touchedClassIds?: ReadonlySet<string>;
  existingParentPasswords?: ReadonlyMap<string, SharedParentCredential>;
}

export function normalizeParentPhoneKey(phone?: string): string {
  return normalizePhoneIndexKey(phone);
}

export function syncInstituteAccounts(
  store: PersistedStore,
  bucket: InstituteDataBucket,
  hashPassword: (pw: string) => string,
  hints?: SyncAccountHints
): void {
  const instId = bucket.institute.id;
  const teacherIds = new Set(bucket.teachers.map((t) => t.id));
  const studentIds = new Set(bucket.students.map((s) => s.id));

  const classById = new Map<string, ClassSection>();
  for (const c of bucket.classes) {
    classById.set(c.id, c);
  }

  const teacherUserByTeacherId = new Map<string, StoredUser>();
  const studentUserByStudentId = new Map<string, StoredUser>();
  const parentByStudentId = new Map<string, StoredUser>();
  const parentByPhoneKey = new Map<string, StoredUser>();

  // Remove orphaned teacher & student accounts, unlink deleted students from parents,
  // and build O(1) indexes in a single linear pass over store.users.
  const retainedUsers: StoredUser[] = [];
  for (const u of store.users) {
    if (u.instituteId !== instId) {
      retainedUsers.push(u);
      continue;
    }
    if (u.role === 'teacher') {
      if (!u.teacherId || !teacherIds.has(u.teacherId)) continue;
      teacherUserByTeacherId.set(u.teacherId, u);
      retainedUsers.push(u);
      continue;
    }
    if (u.role === 'student') {
      if (!u.studentId || !studentIds.has(u.studentId)) continue;
      studentUserByStudentId.set(u.studentId, u);
      retainedUsers.push(u);
      continue;
    }
    if (u.role === 'parent') {
      u.linkedStudentIds = u.linkedStudentIds.filter((sid) => studentIds.has(sid));
      if (u.linkedStudentIds.length === 0) continue;
      retainedUsers.push(u);
      for (const sid of u.linkedStudentIds) {
        if (!parentByStudentId.has(sid)) parentByStudentId.set(sid, u);
      }
      const pk = normalizePhoneIndexKey(u.phone);
      if (pk && !parentByPhoneKey.has(pk)) parentByPhoneKey.set(pk, u);
      continue;
    }
    retainedUsers.push(u);
  }
  store.users = retainedUsers;

  const hasTeacherHints = Boolean(hints?.touchedTeacherIds);
  const hasStudentHints = Boolean(hints?.touchedStudentIds || hints?.touchedClassIds);

  // Sync Teacher accounts (Temp password: AmountofpayrollFirstname)
  for (const t of bucket.teachers) {
    const existing = teacherUserByTeacherId.get(t.id);
    if (!existing) {
      const netPay = Math.max(0, t.baseSalary + t.allowances - t.deductions);
      const tempPw = buildTeacherTempPassword(netPay, t.fullName);
      const created: StoredUser = {
        id: `usr-tch-${t.id}`,
        instituteId: instId,
        displayName: t.fullName,
        email: (t.email || '').trim().toLowerCase(),
        phone: (t.phone || '').trim(),
        passwordHash: hashPassword(tempPw),
        role: 'teacher',
        linkedStudentIds: [],
        teacherId: t.id,
        avatarUrl: t.avatarUrl,
        mustChangePassword: true,
        createdAt: new Date().toISOString(),
      };
      store.users.push(created);
      teacherUserByTeacherId.set(t.id, created);
    } else {
      existing.displayName = t.fullName;
      if (t.email) existing.email = t.email.trim().toLowerCase();
      if (t.phone) existing.phone = t.phone.trim();
      if (t.avatarUrl) existing.avatarUrl = t.avatarUrl;
      const shouldRefreshTempPw =
        existing.mustChangePassword &&
        (!hasTeacherHints || Boolean(hints?.touchedTeacherIds?.has(t.id)));
      if (shouldRefreshTempPw) {
        const netPay = Math.max(0, t.baseSalary + t.allowances - t.deductions);
        existing.passwordHash = hashPassword(buildTeacherTempPassword(netPay, t.fullName));
      }
    }
  }

  const removedParentIds = new Set<string>();

  // Sync Student & Parent accounts
  for (const s of bucket.students) {
    const cls = classById.get(s.classId);
    const classLabel = cls?.gradeLevel || cls?.name || s.section || 'Class';
    const stuPhone = (s.phone || '').trim() || (s.guardianPhone || '').trim();
    const stuTouched =
      !hasStudentHints ||
      Boolean(hints?.touchedStudentIds?.has(s.id) || hints?.touchedClassIds?.has(s.classId));

    const existingStu = studentUserByStudentId.get(s.id);
    if (!existingStu) {
      const stuTempPw = buildStudentTempPassword(classLabel, s.rollNo, s.fullName);
      const createdStu: StoredUser = {
        id: `usr-stu-${s.id}`,
        instituteId: instId,
        displayName: s.fullName,
        email: '',
        phone: stuPhone,
        passwordHash: hashPassword(stuTempPw),
        role: 'student',
        linkedStudentIds: [s.id],
        studentId: s.id,
        avatarUrl: s.photoUrl,
        mustChangePassword: true,
        createdAt: new Date().toISOString(),
      };
      store.users.push(createdStu);
      studentUserByStudentId.set(s.id, createdStu);
    } else {
      existingStu.displayName = s.fullName;
      existingStu.phone = stuPhone;
      if (s.photoUrl) existingStu.avatarUrl = s.photoUrl;
      if (existingStu.linkedStudentIds.length !== 1 || existingStu.linkedStudentIds[0] !== s.id) {
        existingStu.linkedStudentIds = [s.id];
      }
      if (existingStu.mustChangePassword && stuTouched) {
        existingStu.passwordHash = hashPassword(
          buildStudentTempPassword(classLabel, s.rollNo, s.fullName)
        );
      }
    }

    // Parent / Guardian account (Temp password: ClassRollNoParentFirstName)
    const parentName = (s.guardianName || '').trim() || getGuardianRelationLabel(s);
    const parentPhone = (s.guardianPhone || '').trim();
    const parentEmail = (s.guardianEmail || '').trim().toLowerCase();
    if (parentPhone || parentEmail || s.guardianName) {
      const linkedParent = parentByStudentId.get(s.id);
      const parentPhoneKey = normalizePhoneIndexKey(parentPhone);
      const phoneMatchedParent = parentPhoneKey ? parentByPhoneKey.get(parentPhoneKey) : undefined;

      if (linkedParent) {
        const phoneChanged = Boolean(parentPhone && !phonesMatch(linkedParent.phone, parentPhone));
        if (phoneChanged && linkedParent.linkedStudentIds.length > 1) {
          // Detach this student from the previous shared parent account and move to the new phone's parent account
          linkedParent.linkedStudentIds = linkedParent.linkedStudentIds.filter((sid) => sid !== s.id);
          if (phoneMatchedParent && phoneMatchedParent.id !== linkedParent.id) {
            if (!phoneMatchedParent.linkedStudentIds.includes(s.id)) {
              phoneMatchedParent.linkedStudentIds.push(s.id);
            }
            parentByStudentId.set(s.id, phoneMatchedParent);
          } else {
            const sharedCred = parentPhoneKey
              ? hints?.existingParentPasswords?.get(parentPhoneKey)
              : undefined;
            const useShared = Boolean(sharedCred && !sharedCred.mustChangePassword);
            const parentTempPw = useShared
              ? ''
              : buildParentTempPassword(classLabel, s.rollNo, parentName);
            const createdParent: StoredUser = {
              id: `usr-par-${s.id}-${Date.now().toString(36)}`,
              instituteId: instId,
              displayName: parentName,
              email: parentEmail,
              phone: parentPhone,
              passwordHash: useShared ? sharedCred!.passwordHash : hashPassword(parentTempPw),
              role: 'parent',
              linkedStudentIds: [s.id],
              mustChangePassword: useShared ? false : true,
              createdAt: new Date().toISOString(),
            };
            store.users.push(createdParent);
            parentByStudentId.set(s.id, createdParent);
            if (parentPhoneKey) parentByPhoneKey.set(parentPhoneKey, createdParent);
          }
        } else if (linkedParent.linkedStudentIds.length <= 1) {
          if (phoneChanged && phoneMatchedParent && phoneMatchedParent.id !== linkedParent.id) {
            // Merge into existing parent account matching the new phone number
            if (!phoneMatchedParent.linkedStudentIds.includes(s.id)) {
              phoneMatchedParent.linkedStudentIds.push(s.id);
            }
            parentByStudentId.set(s.id, phoneMatchedParent);
            const oldPhoneKey = normalizePhoneIndexKey(linkedParent.phone);
            if (oldPhoneKey && parentByPhoneKey.get(oldPhoneKey)?.id === linkedParent.id) {
              parentByPhoneKey.delete(oldPhoneKey);
            }
            removedParentIds.add(linkedParent.id);
          } else {
            if (phoneChanged) {
              const oldPhoneKey = normalizePhoneIndexKey(linkedParent.phone);
              if (oldPhoneKey && parentByPhoneKey.get(oldPhoneKey)?.id === linkedParent.id) {
                parentByPhoneKey.delete(oldPhoneKey);
              }
              if (parentPhoneKey) parentByPhoneKey.set(parentPhoneKey, linkedParent);
            }
            linkedParent.displayName = parentName;
            if (parentEmail) linkedParent.email = parentEmail;
            linkedParent.phone = parentPhone;
            const sharedCred = parentPhoneKey
              ? hints?.existingParentPasswords?.get(parentPhoneKey)
              : undefined;
            if (linkedParent.mustChangePassword && sharedCred && !sharedCred.mustChangePassword) {
              linkedParent.passwordHash = sharedCred.passwordHash;
              linkedParent.mustChangePassword = false;
            } else if (linkedParent.mustChangePassword && stuTouched) {
              linkedParent.passwordHash = hashPassword(
                buildParentTempPassword(classLabel, s.rollNo, parentName)
              );
            }
          }
        }
      } else if (phoneMatchedParent) {
        if (!phoneMatchedParent.linkedStudentIds.includes(s.id)) {
          phoneMatchedParent.linkedStudentIds.push(s.id);
        }
        const sharedCred = parentPhoneKey
          ? hints?.existingParentPasswords?.get(parentPhoneKey)
          : undefined;
        if (phoneMatchedParent.mustChangePassword && sharedCred && !sharedCred.mustChangePassword) {
          phoneMatchedParent.passwordHash = sharedCred.passwordHash;
          phoneMatchedParent.mustChangePassword = false;
        }
        parentByStudentId.set(s.id, phoneMatchedParent);
      } else {
        const sharedCred = parentPhoneKey
          ? hints?.existingParentPasswords?.get(parentPhoneKey)
          : undefined;
        const useShared = Boolean(sharedCred && !sharedCred.mustChangePassword);
        const parentTempPw = useShared
          ? ''
          : buildParentTempPassword(classLabel, s.rollNo, parentName);
        const createdParent: StoredUser = {
          id: `usr-par-${s.id}`,
          instituteId: instId,
          displayName: parentName,
          email: parentEmail,
          phone: parentPhone,
          passwordHash: useShared ? sharedCred!.passwordHash : hashPassword(parentTempPw),
          role: 'parent',
          linkedStudentIds: [s.id],
          mustChangePassword: useShared ? false : true,
          createdAt: new Date().toISOString(),
        };
        store.users.push(createdParent);
        parentByStudentId.set(s.id, createdParent);
        if (parentPhoneKey) parentByPhoneKey.set(parentPhoneKey, createdParent);
      }
    }
  }

  if (removedParentIds.size > 0) {
    store.users = store.users.filter((u) => !removedParentIds.has(u.id));
  }
}

export function resetAccountToTempPassword(
  store: PersistedStore,
  bucket: InstituteDataBucket,
  targetRole: 'student' | 'parent' | 'teacher',
  targetId: string,
  hashPassword: (pw: string) => string
): { tempPassword: string; user: StoredUser } | null {
  const instId = bucket.institute.id;

  if (targetRole === 'teacher') {
    const t = bucket.teachers.find((item) => item.id === targetId);
    if (!t) return null;
    syncInstituteAccounts(store, bucket, hashPassword, {
      touchedTeacherIds: new Set([t.id]),
      touchedStudentIds: new Set(),
      touchedClassIds: new Set(),
    });
    const user = store.users.find(
      (u) => u.instituteId === instId && u.role === 'teacher' && u.teacherId === t.id
    );
    if (!user) return null;
    const netPay = Math.max(0, t.baseSalary + t.allowances - t.deductions);
    const tempPassword = buildTeacherTempPassword(netPay, t.fullName);
    user.passwordHash = hashPassword(tempPassword);
    user.mustChangePassword = true;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    return { tempPassword, user };
  }

  const s = bucket.students.find((item) => item.id === targetId);
  if (!s) return null;
  syncInstituteAccounts(store, bucket, hashPassword, {
    touchedStudentIds: new Set([s.id]),
    touchedTeacherIds: new Set(),
    touchedClassIds: new Set(),
  });
  const cls = bucket.classes.find((c) => c.id === s.classId);
  const classLabel = cls?.gradeLevel || cls?.name || s.section || 'Class';

  if (targetRole === 'student') {
    const user = store.users.find(
      (u) => u.instituteId === instId && u.role === 'student' && u.studentId === s.id
    );
    if (!user) return null;
    const tempPassword = buildStudentTempPassword(classLabel, s.rollNo, s.fullName);
    user.passwordHash = hashPassword(tempPassword);
    user.mustChangePassword = true;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    return { tempPassword, user };
  }

  const user = store.users.find(
    (u) => u.instituteId === instId && u.role === 'parent' && u.linkedStudentIds.includes(s.id)
  );
  if (!user) return null;
  const tempPassword = buildParentTempPassword(
    classLabel,
    s.rollNo,
    s.guardianName || getGuardianRelationLabel(s)
  );
  user.passwordHash = hashPassword(tempPassword);
  user.mustChangePassword = true;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  return { tempPassword, user };
}

export function buildCredentialStatuses(
  store: PersistedStore,
  bucket: InstituteDataBucket
): Record<string, CredentialStatusSummary> {
  const instId = bucket.institute.id;
  const result: Record<string, CredentialStatusSummary> = {};

  for (const u of store.users) {
    if (u.instituteId !== instId) continue;
    if (u.role === 'teacher' && u.teacherId) {
      result[`teacher:${u.teacherId}`] = {
        userId: u.id,
        phone: u.phone,
        mustChangePassword: Boolean(u.mustChangePassword),
      };
    } else if (u.role === 'student' && u.studentId) {
      result[`student:${u.studentId}`] = {
        userId: u.id,
        phone: u.phone,
        mustChangePassword: Boolean(u.mustChangePassword),
      };
    } else if (u.role === 'parent') {
      for (const sid of u.linkedStudentIds) {
        result[`parent:${sid}`] = {
          userId: u.id,
          phone: u.phone,
          mustChangePassword: Boolean(u.mustChangePassword),
        };
      }
    }
  }

  return result;
}
