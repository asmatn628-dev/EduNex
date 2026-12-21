import type { CredentialStatusSummary } from '../src/types/school.ts';
import {
  buildParentTempPassword,
  buildStudentTempPassword,
  buildTeacherTempPassword,
  phonesMatch,
} from '../src/utils/credentials.ts';
import { getGuardianRelationLabel } from '../src/utils/studentIdentity.ts';
import type { InstituteDataBucket, PersistedStore, StoredUser } from './seedData.ts';

export function syncInstituteAccounts(
  store: PersistedStore,
  bucket: InstituteDataBucket,
  hashPassword: (pw: string) => string
): void {
  const instId = bucket.institute.id;
  const teacherIds = new Set(bucket.teachers.map((t) => t.id));
  const studentIds = new Set(bucket.students.map((s) => s.id));

  // Remove orphaned teacher & student accounts, and unlink deleted students from parents
  store.users = store.users.filter((u) => {
    if (u.instituteId !== instId) return true;
    if (u.role === 'teacher') {
      return Boolean(u.teacherId && teacherIds.has(u.teacherId));
    }
    if (u.role === 'student') {
      return Boolean(u.studentId && studentIds.has(u.studentId));
    }
    if (u.role === 'parent') {
      u.linkedStudentIds = u.linkedStudentIds.filter((sid) => studentIds.has(sid));
      return u.linkedStudentIds.length > 0;
    }
    return true;
  });

  // Sync Teacher accounts (Temp password: AmountofpayrollFirstname)
  for (const t of bucket.teachers) {
    const netPay = Math.max(0, t.baseSalary + t.allowances - t.deductions);
    const tempPw = buildTeacherTempPassword(netPay, t.fullName);
    const existing = store.users.find(
      (u) => u.instituteId === instId && u.role === 'teacher' && u.teacherId === t.id
    );

    if (!existing) {
      store.users.push({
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
      });
    } else {
      existing.displayName = t.fullName;
      if (t.email) existing.email = t.email.trim().toLowerCase();
      if (t.phone) existing.phone = t.phone.trim();
      if (t.avatarUrl) existing.avatarUrl = t.avatarUrl;
      if (existing.mustChangePassword) {
        existing.passwordHash = hashPassword(tempPw);
      }
    }
  }

  // Sync Student & Parent accounts
  for (const s of bucket.students) {
    const cls = bucket.classes.find((c) => c.id === s.classId);
    const classLabel = cls?.gradeLevel || cls?.name || s.section || 'Class';
    const stuPhone = (s.phone || '').trim() || (s.guardianPhone || '').trim();
    const stuTempPw = buildStudentTempPassword(classLabel, s.rollNo, s.fullName);

    const existingStu = store.users.find(
      (u) => u.instituteId === instId && u.role === 'student' && u.studentId === s.id
    );

    if (!existingStu) {
      store.users.push({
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
      });
    } else {
      existingStu.displayName = s.fullName;
      existingStu.phone = stuPhone;
      if (s.photoUrl) existingStu.avatarUrl = s.photoUrl;
      existingStu.linkedStudentIds = [s.id];
      if (existingStu.mustChangePassword) {
        existingStu.passwordHash = hashPassword(stuTempPw);
      }
    }

    // Parent / Guardian account (Temp password: ClassRollNoParentFirstName)
    const parentName = (s.guardianName || '').trim() || getGuardianRelationLabel(s);
    const parentPhone = (s.guardianPhone || '').trim();
    const parentEmail = (s.guardianEmail || '').trim().toLowerCase();
    if (parentPhone || parentEmail || s.guardianName) {
      const parentTempPw = buildParentTempPassword(classLabel, s.rollNo, parentName);
      const linkedParent = store.users.find(
        (u) => u.instituteId === instId && u.role === 'parent' && u.linkedStudentIds.includes(s.id)
      );
      const phoneMatchedParent = parentPhone
        ? store.users.find(
            (u) => u.instituteId === instId && u.role === 'parent' && phonesMatch(u.phone, parentPhone)
          )
        : undefined;

      if (linkedParent) {
        const phoneChanged = Boolean(parentPhone && !phonesMatch(linkedParent.phone, parentPhone));
        if (phoneChanged && linkedParent.linkedStudentIds.length > 1) {
          // Detach this student from the previous shared parent account and move to the new phone's parent account
          linkedParent.linkedStudentIds = linkedParent.linkedStudentIds.filter((sid) => sid !== s.id);
          if (phoneMatchedParent && phoneMatchedParent.id !== linkedParent.id) {
            if (!phoneMatchedParent.linkedStudentIds.includes(s.id)) {
              phoneMatchedParent.linkedStudentIds.push(s.id);
            }
          } else {
            store.users.push({
              id: `usr-par-${s.id}-${Date.now().toString(36)}`,
              instituteId: instId,
              displayName: parentName,
              email: parentEmail,
              phone: parentPhone,
              passwordHash: hashPassword(parentTempPw),
              role: 'parent',
              linkedStudentIds: [s.id],
              mustChangePassword: true,
              createdAt: new Date().toISOString(),
            });
          }
        } else if (linkedParent.linkedStudentIds.length <= 1) {
          if (phoneChanged && phoneMatchedParent && phoneMatchedParent.id !== linkedParent.id) {
            // Merge into existing parent account matching the new phone number
            if (!phoneMatchedParent.linkedStudentIds.includes(s.id)) {
              phoneMatchedParent.linkedStudentIds.push(s.id);
            }
            store.users = store.users.filter((u) => u.id !== linkedParent.id);
          } else {
            linkedParent.displayName = parentName;
            if (parentEmail) linkedParent.email = parentEmail;
            linkedParent.phone = parentPhone;
            if (linkedParent.mustChangePassword) {
              linkedParent.passwordHash = hashPassword(parentTempPw);
            }
          }
        }
      } else if (phoneMatchedParent) {
        if (!phoneMatchedParent.linkedStudentIds.includes(s.id)) {
          phoneMatchedParent.linkedStudentIds.push(s.id);
        }
      } else {
        store.users.push({
          id: `usr-par-${s.id}`,
          instituteId: instId,
          displayName: parentName,
          email: parentEmail,
          phone: parentPhone,
          passwordHash: hashPassword(parentTempPw),
          role: 'parent',
          linkedStudentIds: [s.id],
          mustChangePassword: true,
          createdAt: new Date().toISOString(),
        });
      }
    }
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
    syncInstituteAccounts(store, bucket, hashPassword);
    const user = store.users.find(
      (u) => u.instituteId === instId && u.role === 'teacher' && u.teacherId === t.id
    );
    if (!user) return null;
    const netPay = Math.max(0, t.baseSalary + t.allowances - t.deductions);
    const tempPassword = buildTeacherTempPassword(netPay, t.fullName);
    user.passwordHash = hashPassword(tempPassword);
    user.mustChangePassword = true;
    return { tempPassword, user };
  }

  const s = bucket.students.find((item) => item.id === targetId);
  if (!s) return null;
  syncInstituteAccounts(store, bucket, hashPassword);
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
