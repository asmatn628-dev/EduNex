import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { signEmailVerificationToken } from '../server/emailOtp.ts';
import { applyInstituteMutation, buildRoleScopedBundle } from '../server/mutations.ts';
import type { InstituteDataBucket, StoredUser } from '../server/seedData.ts';
import { applyOptimisticMutation } from '../src/services/offlineSync.ts';
import { resolveSavedClassTests } from '../src/utils/classTests.ts';
import { coalesceMutationQueue } from '../src/utils/compact.ts';
import {
  getLoginDisabledMessage,
  isRoleLoginEnabled,
  normalizePortalLoginAccess,
} from '../src/utils/portalAccess.ts';
import type { InstituteBundle, PendingSyncMutation } from '../src/types/school.ts';

function makeFixture(): {
  bucket: InstituteDataBucket;
  admin: StoredUser;
  teacher: StoredUser;
  parentA: StoredUser;
  studentA: StoredUser;
  studentB: StoredUser;
} {
  const bucket: InstituteDataBucket = {
    institute: {
      id: 'inst-seen-1',
      name: 'Oakridge Academy',
      code: 'OAK01',
      tagline: 'Learn',
      address: 'Main St',
      phone: '03001112222',
      email: 'info@oakridge.test',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    classes: [
      {
        id: 'cls-10a',
        instituteId: 'inst-seen-1',
        name: 'Grade 10 - A',
        gradeLevel: 'Grade 10',
        section: 'A',
        classTeacherId: 'tch-1',
        room: '101',
        subjects: ['Math', 'Science'],
        academicYear: '2026-2027',
      },
      {
        id: 'cls-9b',
        instituteId: 'inst-seen-1',
        name: 'Grade 9 - B',
        gradeLevel: 'Grade 9',
        section: 'B',
        classTeacherId: 'tch-1',
        room: '102',
        subjects: ['Math'],
        academicYear: '2026-2027',
      },
    ],
    subjects: [],
    students: [
      {
        id: 'stu-a',
        instituteId: 'inst-seen-1',
        admissionNo: 'ADM-1',
        fullName: 'Ayesha Khan',
        classId: 'cls-10a',
        section: 'A',
        rollNo: '1',
        guardianName: 'Tariq Khan',
        guardianEmail: 'tariq@test.local',
        guardianPhone: '03009990001',
        bloodGroup: 'A+',
        dob: '2011-01-01',
        address: 'Lane 1',
        status: 'active',
      },
      {
        id: 'stu-b',
        instituteId: 'inst-seen-1',
        admissionNo: 'ADM-2',
        fullName: 'Bilal Ahmed',
        classId: 'cls-10a',
        section: 'A',
        rollNo: '2',
        guardianName: 'Salman Ahmed',
        guardianEmail: 'salman@test.local',
        guardianPhone: '03009990002',
        bloodGroup: 'B+',
        dob: '2011-02-02',
        address: 'Lane 2',
        status: 'active',
      },
      {
        id: 'stu-c',
        instituteId: 'inst-seen-1',
        admissionNo: 'ADM-3',
        fullName: 'Zara Noor',
        classId: 'cls-9b',
        section: 'B',
        rollNo: '1',
        guardianName: 'Noor Ali',
        guardianEmail: 'noor@test.local',
        guardianPhone: '03009990003',
        bloodGroup: 'O+',
        dob: '2012-03-03',
        address: 'Lane 3',
        status: 'active',
      },
    ],
    attendance: [],
    grades: [],
    classTests: [
      {
        id: 'tst-1',
        instituteId: 'inst-seen-1',
        classId: 'cls-10a',
        title: 'Unit 2 Math Test',
        assessmentType: 'test',
        term: 'Term 3',
        testDate: '2026-12-20',
        subjects: [{ subject: 'Math', maxScore: 50 }],
        status: 'scheduled',
        createdAt: '2026-12-19T10:00:00.000Z',
        updatedAt: '2026-12-19T10:00:00.000Z',
      },
    ],
    homework: [
      {
        id: 'hw-1',
        instituteId: 'inst-seen-1',
        classId: 'cls-10a',
        subject: 'Math',
        title: 'Fractions Worksheet',
        description: 'Complete Q1-Q10',
        dueDate: '2026-12-22',
        teacherId: 'tch-1',
        teacherName: 'Ms. Elena',
        submissions: {},
        createdAt: '2026-12-20',
      },
    ],
    fees: [],
    teachers: [
      {
        id: 'tch-1',
        instituteId: 'inst-seen-1',
        employeeNo: 'EMP-1',
        fullName: 'Ms. Elena',
        email: 'elena@test.local',
        phone: '03005550001',
        department: 'Math',
        subjects: ['Math'],
        baseSalary: 50000,
        allowances: 0,
        deductions: 0,
        status: 'active',
      },
    ],
    payroll: [],
    teacherAttendance: [],
    calendarEvents: [],
    announcements: [],
    processedMutationIds: [],
  };

  const admin: StoredUser = {
    id: 'usr-admin',
    instituteId: 'inst-seen-1',
    displayName: 'Principal',
    email: 'admin@test.local',
    phone: '03001112222',
    passwordHash: 'h',
    role: 'admin',
    linkedStudentIds: [],
  };
  const teacher: StoredUser = {
    id: 'usr-tch',
    instituteId: 'inst-seen-1',
    displayName: 'Ms. Elena',
    email: 'elena@test.local',
    phone: '03005550001',
    passwordHash: 'h',
    role: 'teacher',
    teacherId: 'tch-1',
    linkedStudentIds: [],
  };
  const parentA: StoredUser = {
    id: 'usr-par-a',
    instituteId: 'inst-seen-1',
    displayName: 'Tariq Khan',
    email: 'tariq@test.local',
    phone: '03009990001',
    passwordHash: 'h',
    role: 'parent',
    linkedStudentIds: ['stu-a'],
  };
  const studentA: StoredUser = {
    id: 'usr-stu-a',
    instituteId: 'inst-seen-1',
    displayName: 'Ayesha Khan',
    email: '',
    phone: '03009990001',
    passwordHash: 'h',
    role: 'student',
    studentId: 'stu-a',
    linkedStudentIds: ['stu-a'],
  };
  const studentB: StoredUser = {
    id: 'usr-stu-b',
    instituteId: 'inst-seen-1',
    displayName: 'Bilal Ahmed',
    email: '',
    phone: '03009990002',
    passwordHash: 'h',
    role: 'student',
    studentId: 'stu-b',
    linkedStudentIds: ['stu-b'],
  };

  return { bucket, admin, teacher, parentA, studentA, studentB };
}

describe('Homework & Class Test seen tracking', () => {
  it('enforces RBAC, assigns server metadata, and preserves first-seen timestamp idempotently', () => {
    const { bucket, teacher, parentA, studentA, studentB } = makeFixture();

    // Teacher cannot spoof parent/student seen receipt
    assert.throws(() => {
      applyInstituteMutation(bucket, teacher, {
        mutationId: 'm1',
        type: 'MARK_HOMEWORK_SEEN',
        payload: { homeworkId: 'hw-1', studentId: 'stu-a' },
        queuedAt: '2026-12-20T00:00:00.000Z',
      });
    }, /Teachers cannot record/);

    // Student cannot mark another student's homework seen
    assert.throws(() => {
      applyInstituteMutation(bucket, studentA, {
        mutationId: 'm2',
        type: 'MARK_HOMEWORK_SEEN',
        payload: { homeworkId: 'hw-1', studentId: 'stu-b' },
        queuedAt: '2026-12-20T00:00:00.000Z',
      });
    }, /own items/);

    // Parent cannot mark unlinked child seen
    assert.throws(() => {
      applyInstituteMutation(bucket, parentA, {
        mutationId: 'm3',
        type: 'MARK_CLASS_TEST_SEEN',
        payload: { testId: 'tst-1', studentId: 'stu-b' },
        queuedAt: '2026-12-20T00:00:00.000Z',
      });
    }, /linked children/);

    // Student cannot mark seen on a class test from another class
    assert.throws(() => {
      applyInstituteMutation(
        bucket,
        { ...parentA, linkedStudentIds: ['stu-c'], phone: '03009990003' },
        {
          mutationId: 'm4',
          type: 'MARK_CLASS_TEST_SEEN',
          payload: { testId: 'tst-1', studentId: 'stu-c' },
          queuedAt: '2026-12-20T00:00:00.000Z',
        }
      );
    }, /does not belong/);

    // Parent marks homework seen for stu-a (client-spoofed fields ignored)
    applyInstituteMutation(bucket, parentA, {
      mutationId: 'm5',
      type: 'MARK_HOMEWORK_SEEN',
      payload: {
        homeworkId: 'hw-1',
        studentId: 'stu-a',
        seenAt: '1999-01-01T00:00:00.000Z',
        seenByRole: 'student',
        seenByName: 'Spoofed Name',
      },
      queuedAt: '2026-12-20T00:00:00.000Z',
    });

    const firstReceipt = bucket.homework[0].seenBy?.['stu-a'];
    assert.ok(firstReceipt);
    assert.equal(firstReceipt.seenByRole, 'parent');
    assert.equal(firstReceipt.seenByName, 'Tariq Khan');
    assert.notEqual(firstReceipt.seenAt, '1999-01-01T00:00:00.000Z');

    // Second mark is idempotent (preserves first-seen receipt)
    applyInstituteMutation(bucket, studentA, {
      mutationId: 'm6',
      type: 'MARK_HOMEWORK_SEEN',
      payload: { homeworkId: 'hw-1', studentId: 'stu-a' },
      queuedAt: '2026-12-21T00:00:00.000Z',
    });
    assert.deepEqual(bucket.homework[0].seenBy?.['stu-a'], firstReceipt);

    // Student B marks class test seen
    applyInstituteMutation(bucket, studentB, {
      mutationId: 'm7',
      type: 'MARK_CLASS_TEST_SEEN',
      payload: { testId: 'tst-1', studentId: 'stu-b' },
      queuedAt: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(bucket.classTests?.[0].seenBy?.['stu-b']?.seenByRole, 'student');

    // Editing homework or class test preserves seenBy
    applyInstituteMutation(bucket, teacher, {
      mutationId: 'm8',
      type: 'UPSERT_HOMEWORK',
      payload: {
        id: 'hw-1',
        classId: 'cls-10a',
        subject: 'Math',
        title: 'Fractions Worksheet (Updated)',
        description: 'Complete Q1-Q12',
        dueDate: '2026-12-23',
      },
      queuedAt: '2026-12-21T01:00:00.000Z',
    });
    assert.deepEqual(bucket.homework[0].seenBy?.['stu-a'], firstReceipt);

    applyInstituteMutation(bucket, teacher, {
      mutationId: 'm9',
      type: 'UPSERT_CLASS_TEST',
      payload: {
        id: 'tst-1',
        classId: 'cls-10a',
        title: 'Unit 2 Math Test (Revised)',
        assessmentType: 'test',
        term: 'Term 3',
        testDate: '2026-12-21',
        subjects: [{ subject: 'Math', maxScore: 50 }],
      },
      queuedAt: '2026-12-21T01:00:00.000Z',
    });
    assert.equal(bucket.classTests?.[0].seenBy?.['stu-b']?.seenByRole, 'student');

    // Privacy scoping: parentA only sees stu-a in seenBy, never stu-b
    bucket.homework[0].seenBy!['stu-b'] = {
      seenAt: '2026-12-21T02:00:00.000Z',
      seenByRole: 'student',
      seenByName: 'Bilal Ahmed',
    };
    const parentBundle = buildRoleScopedBundle(bucket, parentA, false);
    assert.deepEqual(Object.keys(parentBundle.homework[0].seenBy || {}), ['stu-a']);
    assert.deepEqual(Object.keys(parentBundle.classTests?.[0].seenBy || {}), []);

    // Teachers see all students' seenBy receipts
    const teacherBundle = buildRoleScopedBundle(bucket, teacher, false);
    assert.deepEqual(Object.keys(teacherBundle.homework[0].seenBy || {}).sort(), ['stu-a', 'stu-b']);

    // resolveSavedClassTests carries seenBy through
    const resolved = resolveSavedClassTests({
      classTests: teacherBundle.classTests,
      grades: teacherBundle.grades,
      classes: teacherBundle.classes,
      students: teacherBundle.students,
    });
    assert.equal(resolved[0].seenBy?.['stu-b']?.seenByRole, 'student');
  });

  it('applies optimistic seen updates and preserves seenBy across edits in offlineSync', () => {
    const { bucket, parentA } = makeFixture();
    const initialBundle: InstituteBundle = buildRoleScopedBundle(bucket, parentA, false);

    const m1: PendingSyncMutation = {
      mutationId: 'o1',
      type: 'MARK_HOMEWORK_SEEN',
      payload: { homeworkId: 'hw-1', studentId: 'stu-a', seenByRole: 'parent' },
      queuedAt: '2026-12-21T00:00:00.000Z',
    };
    const afterSeen = applyOptimisticMutation(initialBundle, m1, 'Tariq Khan');
    const receipt = afterSeen.homework[0].seenBy?.['stu-a'];
    assert.ok(receipt);
    assert.equal(receipt.seenByRole, 'parent');

    const m2: PendingSyncMutation = {
      mutationId: 'o2',
      type: 'UPSERT_HOMEWORK',
      payload: {
        id: 'hw-1',
        classId: 'cls-10a',
        subject: 'Math',
        title: 'Fractions Updated',
        description: 'Q1-Q12',
        dueDate: '2026-12-24',
      },
      queuedAt: '2026-12-21T01:00:00.000Z',
    };
    const afterEdit = applyOptimisticMutation(afterSeen, m2, 'Ms. Elena');
    assert.deepEqual(afterEdit.homework[0].seenBy?.['stu-a'], receipt);

    const m3: PendingSyncMutation = {
      mutationId: 'o3',
      type: 'MARK_CLASS_TEST_SEEN',
      payload: { testId: 'tst-1', studentId: 'stu-a', seenByRole: 'parent' },
      queuedAt: '2026-12-21T02:00:00.000Z',
    };
    const afterTestSeen = applyOptimisticMutation(afterEdit, m3, 'Tariq Khan');
    assert.equal(afterTestSeen.classTests?.[0].seenBy?.['stu-a']?.seenByRole, 'parent');
  });
});

describe('Portal login access controls (default OFF for teachers, parents, students)', () => {
  it('defaults login to off for teacher, parent, and student while keeping admin enabled', () => {
    const { bucket, admin } = makeFixture();
    assert.equal(isRoleLoginEnabled(bucket.institute, 'admin'), true);
    assert.equal(isRoleLoginEnabled(bucket.institute, 'teacher'), false);
    assert.equal(isRoleLoginEnabled(bucket.institute, 'parent'), false);
    assert.equal(isRoleLoginEnabled(bucket.institute, 'student'), false);
    assert.match(getLoginDisabledMessage('parent'), /Parent login is currently disabled/i);

    assert.deepEqual(normalizePortalLoginAccess(undefined), {
      teacher: false,
      parent: false,
      student: false,
    });

    // Partial toggle via UPDATE_INSTITUTE preserves other roles
    applyInstituteMutation(bucket, admin, {
      mutationId: 'p1',
      type: 'UPDATE_INSTITUTE',
      payload: { portalLoginAccess: { teacher: true } },
      queuedAt: '2026-12-21T00:00:00.000Z',
    });
    assert.equal(isRoleLoginEnabled(bucket.institute, 'teacher'), true);
    assert.equal(isRoleLoginEnabled(bucket.institute, 'parent'), false);
    assert.equal(isRoleLoginEnabled(bucket.institute, 'student'), false);

    // Coalescing two rapid UPDATE_INSTITUTE toggles merges both flags
    const coalesced = coalesceMutationQueue([
      {
        mutationId: 'c1',
        type: 'UPDATE_INSTITUTE',
        payload: { portalLoginAccess: { teacher: true } },
        queuedAt: '2026-12-21T00:00:01.000Z',
      },
      {
        mutationId: 'c2',
        type: 'UPDATE_INSTITUTE',
        payload: { portalLoginAccess: { parent: true } },
        queuedAt: '2026-12-21T00:00:02.000Z',
      },
    ]);
    assert.equal(coalesced.length, 1);
    assert.deepEqual(
      (coalesced[0].payload as { portalLoginAccess: Record<string, boolean> }).portalLoginAccess,
      { teacher: true, parent: true }
    );
  });

  it('blocks teacher/parent/student login by default on the server API and allows per-profile after admin ticks enable', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-portal-access-'));
    process.env.STORE_DIR = tmpDir;
    process.env.DISABLE_SERVER_LISTEN = 'true';
    process.env.DISABLE_R2 = 'true';
    process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'seen-tracking-test-secret-32-chars!';
    const activeSecret = process.env.SESSION_SECRET;
    const { createApiApp } = await import('../server.ts');
    const app = createApiApp();
    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const address = srv.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const adminEmail = `admin.${Date.now()}@example.com`;
      const regRes = await fetch(`http://127.0.0.1:${port}/api/auth/register-institute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteName: 'Access Toggle School',
          instituteType: 'School',
          adminName: 'Admin One',
          email: adminEmail,
          emailVerificationToken: signEmailVerificationToken({
            email: adminEmail,
            secret: activeSecret,
          }),
          phone: '03007778888',
          password: 'AdminPassword123!',
        }),
      });
      assert.equal(regRes.status, 200);
      const regData = (await regRes.json()) as {
        token: string;
        institute: { id: string };
      };

      // Add a class, two teachers, and a student (login flags omitted -> default OFF)
      const syncInitial = await fetch(`http://127.0.0.1:${port}/api/institute/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regData.token}`,
        },
        body: JSON.stringify({
          mutations: [
            {
              mutationId: 'add-cls-1',
              type: 'UPSERT_CLASS',
              payload: { id: 'cls-access-1', gradeLevel: 'Grade 1', section: 'A' },
              queuedAt: new Date().toISOString(),
            },
            {
              mutationId: 'add-tch-1',
              type: 'UPSERT_TEACHER',
              payload: {
                id: 'tch-access-1',
                fullName: 'Sara Malik',
                phone: '03004445555',
                email: 'sara@example.com',
                department: 'Science',
                subjects: ['Science'],
                baseSalary: 5000,
                allowances: 0,
                deductions: 0,
                status: 'active',
              },
              queuedAt: new Date().toISOString(),
            },
            {
              mutationId: 'add-tch-2',
              type: 'UPSERT_TEACHER',
              payload: {
                id: 'tch-access-2',
                fullName: 'Zain Raza',
                phone: '03004446666',
                email: 'zain@example.com',
                department: 'Math',
                subjects: ['Math'],
                baseSalary: 5000,
                allowances: 0,
                deductions: 0,
                status: 'active',
              },
              queuedAt: new Date().toISOString(),
            },
            {
              mutationId: 'add-stu-1',
              type: 'UPSERT_STUDENT',
              payload: {
                id: 'stu-access-1',
                fullName: 'Ayaan Khan',
                classId: 'cls-access-1',
                rollNo: '1',
                phone: '03005551111',
                guardianName: 'Tariq Khan',
                guardianPhone: '03005552222',
              },
              queuedAt: new Date().toISOString(),
            },
          ],
        }),
      });
      assert.equal(syncInitial.status, 200);

      // Default OFF: teacher login must return 403 PORTAL_LOGIN_DISABLED
      const blockedLogin = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: '03004445555',
          password: '5000Sara',
          role: 'teacher',
        }),
      });
      assert.equal(blockedLogin.status, 403);
      const blockedJson = (await blockedLogin.json()) as { code?: string };
      assert.equal(blockedJson.code, 'PORTAL_LOGIN_DISABLED');

      // Admin enables login ONLY for Sara (not Zain) and ONLY for Parent (not Student)
      const enableIndividual = await fetch(`http://127.0.0.1:${port}/api/institute/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regData.token}`,
        },
        body: JSON.stringify({
          mutations: [
            {
              mutationId: 'enable-tch-1',
              type: 'UPSERT_TEACHER',
              payload: {
                id: 'tch-access-1',
                fullName: 'Sara Malik',
                loginEnabled: true,
              },
              queuedAt: new Date().toISOString(),
            },
            {
              mutationId: 'enable-par-1',
              type: 'UPSERT_STUDENT',
              payload: {
                id: 'stu-access-1',
                fullName: 'Ayaan Khan',
                classId: 'cls-access-1',
                rollNo: '1',
                loginEnabled: false,
                parentLoginEnabled: true,
              },
              queuedAt: new Date().toISOString(),
            },
          ],
        }),
      });
      assert.equal(enableIndividual.status, 200);

      // Sara's login succeeds
      const allowedLogin = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: '03004445555',
          password: '5000Sara',
          role: 'teacher',
        }),
      });
      assert.equal(allowedLogin.status, 200);
      const allowedJson = (await allowedLogin.json()) as { token: string };

      // Zain's login remains blocked (per-profile isolation)
      const otherTeacherBlocked = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: '03004446666',
          password: '5000Zain',
          role: 'teacher',
        }),
      });
      assert.equal(otherTeacherBlocked.status, 403);

      // Student login remains blocked while parentLoginEnabled is true
      const stuBlocked = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: '03005551111',
          password: '101Ayaan',
          role: 'student',
        }),
      });
      assert.equal(stuBlocked.status, 403);

      // Parent login succeeds
      const parAllowed = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: '03005552222',
          password: '101Tariq',
          role: 'parent',
        }),
      });
      assert.equal(parAllowed.status, 200);

      // Admin turns Sara's login back OFF -> existing teacher token is immediately blocked
      const disableTeacher = await fetch(`http://127.0.0.1:${port}/api/institute/sync`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${regData.token}`,
        },
        body: JSON.stringify({
          mutations: [
            {
              mutationId: 'disable-tch-1',
              type: 'UPSERT_TEACHER',
              payload: {
                id: 'tch-access-1',
                fullName: 'Sara Malik',
                loginEnabled: false,
              },
              queuedAt: new Date().toISOString(),
            },
          ],
        }),
      });
      assert.equal(disableTeacher.status, 200);

      const revokedMe = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${allowedJson.token}` },
      });
      assert.equal(revokedMe.status, 403);
      const revokedJson = (await revokedMe.json()) as { code?: string };
      assert.equal(revokedJson.code, 'PORTAL_LOGIN_DISABLED');
    } finally {
      srv.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
