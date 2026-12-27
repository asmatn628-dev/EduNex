import test from 'node:test';
import assert from 'node:assert/strict';
import type { InstituteBundle, SessionUser, StudentRecord } from '../src/types/school.ts';
import {
  getLinkedStudentsForParent,
  resolveSelectedParentStudent,
  scopeBundleForParentFees,
  scopeBundleForParentStudent,
} from '../src/utils/parentPortal.ts';
import {
  buildCredentialStatuses,
  normalizeParentPhoneKey,
  syncInstituteAccounts,
} from '../server/accountSync.ts';
import type { InstituteDataBucket, PersistedStore } from '../server/seedData.ts';
import { buildNotificationFeed } from '../src/utils/notificationFeed.ts';

function makeStudent(overrides: Partial<StudentRecord>): StudentRecord {
  return {
    id: overrides.id || 'stu-1',
    instituteId: 'inst-1',
    admissionNo: overrides.admissionNo || 'ADM-001',
    fullName: overrides.fullName || 'Student One',
    classId: overrides.classId || 'cls-1',
    section: overrides.section || 'Grade 8 - A',
    rollNo: overrides.rollNo || '01',
    guardianName: overrides.guardianName || 'Guardian',
    guardianEmail: overrides.guardianEmail || 'guardian@example.com',
    guardianPhone: overrides.guardianPhone || '03001234567',
    bloodGroup: 'O+',
    dob: '2014-05-10',
    address: '123 Main Street',
    status: 'active',
    ...overrides,
  };
}

function makeSampleBundle(): InstituteBundle {
  const childA = makeStudent({
    id: 'stu-a',
    admissionNo: 'ADM-101',
    fullName: 'Amina Tariq',
    classId: 'cls-5a',
    section: 'Grade 5 - A',
    rollNo: '02',
    guardianPhone: '+92 300 1234567',
  });
  const childB = makeStudent({
    id: 'stu-b',
    admissionNo: 'ADM-102',
    fullName: 'Bilal Tariq',
    classId: 'cls-9b',
    section: 'Grade 9 - B',
    rollNo: '07',
    guardianPhone: '0300-1234567',
  });
  const unrelatedChild = makeStudent({
    id: 'stu-x',
    admissionNo: 'ADM-999',
    fullName: 'Zainab Ali',
    classId: 'cls-5a',
    section: 'Grade 5 - A',
    rollNo: '05',
    guardianPhone: '03119998888',
  });

  return {
    institute: {
      id: 'inst-1',
      name: 'Crescent Academy',
      instituteType: 'School',
      code: 'CA',
      tagline: 'Excellence in Learning',
      address: '10 Crescent Rd',
      phone: '03001112222',
      email: 'info@crescent.edu',
      academicYear: '2026',
      createdAt: '2026-01-01T00:00:00Z',
    },
    classes: [
      {
        id: 'cls-5a',
        instituteId: 'inst-1',
        name: 'Grade 5 — Section A',
        gradeLevel: 'Grade 5',
        section: 'A',
        classTeacherId: 'tch-1',
        room: 'R-501',
        subjects: ['General Science'],
        academicYear: '2026',
      },
      {
        id: 'cls-9b',
        instituteId: 'inst-1',
        name: 'Grade 9 — Section B',
        gradeLevel: 'Grade 9',
        section: 'B',
        classTeacherId: 'tch-2',
        room: 'R-902',
        subjects: ['Physics'],
        academicYear: '2026',
      },
    ],
    subjects: [
      {
        id: 'sub-5',
        instituteId: 'inst-1',
        code: 'SCI-501',
        name: 'General Science',
        department: 'Science',
        description: 'Foundational science',
        credits: 3,
        weeklyPeriods: 5,
        passingScore: 50,
        maxScore: 100,
        teacherIds: ['tch-1'],
        classIds: ['cls-5a'],
        status: 'active',
        createdAt: '2026-04-01T00:00:00Z',
      },
      {
        id: 'sub-9',
        instituteId: 'inst-1',
        code: 'PHY-901',
        name: 'Physics',
        department: 'Science',
        description: 'Secondary physics',
        credits: 4,
        weeklyPeriods: 5,
        passingScore: 50,
        maxScore: 100,
        teacherIds: ['tch-2'],
        classIds: ['cls-9b'],
        status: 'active',
        createdAt: '2026-04-01T00:00:00Z',
      },
    ],
    timetable: [
      {
        id: 'tt-5',
        instituteId: 'inst-1',
        classId: 'cls-5a',
        dayOfWeek: 'Mon',
        periodNumber: 1,
        startTime: '08:00',
        endTime: '08:45',
        subject: 'General Science',
      },
      {
        id: 'tt-9',
        instituteId: 'inst-1',
        classId: 'cls-9b',
        dayOfWeek: 'Mon',
        periodNumber: 1,
        startTime: '08:00',
        endTime: '08:45',
        subject: 'Physics',
      },
    ],
    students: [childA, childB, unrelatedChild],
    attendance: [
      {
        id: 'att-a',
        instituteId: 'inst-1',
        studentId: 'stu-a',
        classId: 'cls-5a',
        date: '2026-04-10',
        status: 'absent',
        markedBy: 'Teacher',
        updatedAt: '2026-04-10T08:00:00Z',
      },
      {
        id: 'att-b',
        instituteId: 'inst-1',
        studentId: 'stu-b',
        classId: 'cls-9b',
        date: '2026-04-10',
        status: 'present',
        markedBy: 'Teacher',
        updatedAt: '2026-04-10T08:00:00Z',
      },
    ],
    leaveRequests: [
      {
        id: 'lv-a',
        instituteId: 'inst-1',
        requesterRole: 'parent',
        applicantName: 'Amina Tariq',
        studentId: 'stu-a',
        category: 'sick',
        startDate: '2026-04-11',
        endDate: '2026-04-11',
        reason: 'Fever',
        status: 'pending',
        createdAt: '2026-04-10T10:00:00Z',
      },
      {
        id: 'lv-b',
        instituteId: 'inst-1',
        requesterRole: 'parent',
        applicantName: 'Bilal Tariq',
        studentId: 'stu-b',
        category: 'family',
        startDate: '2026-04-12',
        endDate: '2026-04-12',
        reason: 'Family event',
        status: 'approved',
        createdAt: '2026-04-10T11:00:00Z',
      },
    ],
    grades: [
      {
        id: 'gr-a',
        instituteId: 'inst-1',
        studentId: 'stu-a',
        classId: 'cls-5a',
        subject: 'General Science',
        assessmentName: 'Unit 1 Quiz',
        assessmentType: 'quiz',
        term: 'Term 3',
        score: 45,
        maxScore: 50,
        percentage: 90,
        letterGrade: 'A+',
        gpaPoints: 4,
        teacherId: 'tch-1',
        gradedAt: '2026-04-09',
      },
      {
        id: 'gr-b',
        instituteId: 'inst-1',
        studentId: 'stu-b',
        classId: 'cls-9b',
        subject: 'Physics',
        assessmentName: 'Kinematics Test',
        assessmentType: 'test',
        term: 'Term 3',
        score: 78,
        maxScore: 100,
        percentage: 78,
        letterGrade: 'B+',
        gpaPoints: 3.3,
        teacherId: 'tch-2',
        gradedAt: '2026-04-09',
      },
    ],
    classTests: [
      {
        id: 'tst-5',
        instituteId: 'inst-1',
        classId: 'cls-5a',
        title: 'Science Quiz',
        assessmentType: 'quiz',
        term: 'Term 3',
        testDate: '2026-04-09',
        subjects: [{ subject: 'General Science', maxScore: 50 }],
        status: 'conducted',
        seenBy: {
          'stu-a': { seenAt: '2026-04-09T15:00:00Z', seenByRole: 'parent' },
          'stu-x': { seenAt: '2026-04-09T16:00:00Z', seenByRole: 'parent' },
        },
        createdAt: '2026-04-08T12:00:00Z',
        updatedAt: '2026-04-09T12:00:00Z',
      },
      {
        id: 'tst-9',
        instituteId: 'inst-1',
        classId: 'cls-9b',
        title: 'Physics Assessment',
        assessmentType: 'test',
        term: 'Term 3',
        testDate: '2026-04-09',
        subjects: [{ subject: 'Physics', maxScore: 100 }],
        status: 'conducted',
        createdAt: '2026-04-08T12:00:00Z',
        updatedAt: '2026-04-09T12:00:00Z',
      },
    ],
    homework: [
      {
        id: 'hw-5',
        instituteId: 'inst-1',
        classId: 'cls-5a',
        subject: 'General Science',
        title: 'Solar System Model',
        description: 'Label planets',
        dueDate: '2026-04-15',
        teacherId: 'tch-1',
        teacherName: 'Ms. Nadia',
        submissions: {},
        seenBy: {
          'stu-a': { seenAt: '2026-04-10T10:00:00Z', seenByRole: 'parent' },
        },
        createdAt: '2026-04-10T09:00:00Z',
      },
      {
        id: 'hw-9',
        instituteId: 'inst-1',
        classId: 'cls-9b',
        subject: 'Physics',
        title: 'Motion Worksheet',
        description: 'Solve 10 numericals',
        dueDate: '2026-04-15',
        teacherId: 'tch-2',
        teacherName: 'Mr. Kamran',
        submissions: {},
        createdAt: '2026-04-10T09:00:00Z',
      },
    ],
    fees: [
      {
        id: 'fee-a',
        instituteId: 'inst-1',
        studentId: 'stu-a',
        classId: 'cls-5a',
        title: 'April Tuition',
        term: 'April 2026',
        amountDue: 4000,
        amountPaid: 0,
        dueDate: '2026-04-15',
        status: 'unpaid',
      },
      {
        id: 'fee-b',
        instituteId: 'inst-1',
        studentId: 'stu-b',
        classId: 'cls-9b',
        title: 'April Tuition',
        term: 'April 2026',
        amountDue: 6500,
        amountPaid: 6500,
        dueDate: '2026-04-15',
        paidAt: '2026-04-05',
        status: 'paid',
      },
    ],
    teachers: [],
    payroll: [],
    teacherAttendance: [],
    calendarEvents: [],
    announcements: [
      {
        id: 'ann-1',
        instituteId: 'inst-1',
        title: 'PTM Saturday',
        body: 'Parents invited 9 AM - 12 PM',
        targetRole: 'parent',
        priority: 'normal',
        authorName: 'Principal',
        createdAt: '2026-04-10T08:00:00Z',
      },
    ],
    r2Configured: false,
    lastSyncedAt: '2026-04-10T12:00:00Z',
  };
}

const PARENT_USER: SessionUser = {
  id: 'usr-parent',
  instituteId: 'inst-1',
  displayName: 'Tariq Mahmood',
  email: 'tariq@example.com',
  phone: '03001234567',
  role: 'parent',
  linkedStudentIds: ['stu-a'],
};

test('getLinkedStudentsForParent merges linkedStudentIds and guardianPhone siblings without leaking unrelated students', () => {
  const bundle = makeSampleBundle();
  const linked = getLinkedStudentsForParent(bundle.students, PARENT_USER, 'parent');
  assert.deepEqual(
    linked.map((s) => s.id),
    ['stu-a', 'stu-b']
  );
});

test('getLinkedStudentsForParent exposes full roster when Admin previews Parent portal', () => {
  const bundle = makeSampleBundle();
  const adminUser: SessionUser = {
    id: 'usr-admin',
    instituteId: 'inst-1',
    displayName: 'Principal',
    email: 'principal@example.com',
    role: 'admin',
    linkedStudentIds: [],
  };
  const previewList = getLinkedStudentsForParent(bundle.students, adminUser, 'parent');
  assert.equal(previewList.length, 3);
});

test('resolveSelectedParentStudent honors selected child and safely falls back to first child', () => {
  const bundle = makeSampleBundle();
  const linked = getLinkedStudentsForParent(bundle.students, PARENT_USER, 'parent');
  assert.equal(resolveSelectedParentStudent(linked, 'stu-b')?.id, 'stu-b');
  assert.equal(resolveSelectedParentStudent(linked, 'stu-missing')?.id, 'stu-a');
  assert.equal(resolveSelectedParentStudent([], 'stu-a'), null);
});

test('scopeBundleForParentStudent isolates every domain dataset strictly to the selected child', () => {
  const bundle = makeSampleBundle();
  const scopedB = scopeBundleForParentStudent(bundle, 'stu-b', 'parent');

  assert.deepEqual(scopedB.students.map((s) => s.id), ['stu-b']);
  assert.deepEqual(scopedB.classes.map((c) => c.id), ['cls-9b']);
  assert.deepEqual(scopedB.subjects?.map((s) => s.id), ['sub-9']);
  assert.deepEqual(scopedB.timetable?.map((t) => t.id), ['tt-9']);
  assert.deepEqual(scopedB.attendance.map((a) => a.studentId), ['stu-b']);
  assert.deepEqual(scopedB.leaveRequests?.map((l) => l.studentId), ['stu-b']);
  assert.deepEqual(scopedB.grades.map((g) => g.studentId), ['stu-b']);
  assert.deepEqual(scopedB.classTests?.map((t) => t.id), ['tst-9']);
  assert.deepEqual(scopedB.homework.map((h) => h.id), ['hw-9']);
  assert.deepEqual(scopedB.fees.map((f) => f.studentId), ['stu-b']);
  assert.equal(scopedB.announcements.length, 1);

  // Scoping to Child A strips unrelated student seen receipts from classTests
  const scopedA = scopeBundleForParentStudent(bundle, 'stu-a', 'parent');
  assert.deepEqual(Object.keys(scopedA.classTests?.[0]?.seenBy || {}), ['stu-a']);
});

test('buildNotificationFeed updates completely when switching active child via scopeBundleForParentStudent', () => {
  const bundle = makeSampleBundle();
  const scopedA = scopeBundleForParentStudent(bundle, 'stu-a', 'parent');
  const feedA = buildNotificationFeed({
    bundle: scopedA,
    user: PARENT_USER,
    effectiveRole: 'parent',
    referenceDateIso: '2026-04-10',
  });
  assert.ok(feedA.some((item) => item.title.includes('Amina Tariq')));
  assert.ok(!feedA.some((item) => item.title.includes('Bilal Tariq')));

  const scopedB = scopeBundleForParentStudent(bundle, 'stu-b', 'parent');
  const feedB = buildNotificationFeed({
    bundle: scopedB,
    user: PARENT_USER,
    effectiveRole: 'parent',
    referenceDateIso: '2026-04-10',
  });
  assert.ok(feedB.some((item) => item.title.includes('Bilal Tariq')));
  assert.ok(!feedB.some((item) => item.title.includes('Amina Tariq')));
});

test('scopeBundleForParentFees retains fees and classes for all linked children and excludes unrelated students', () => {
  const bundle = makeSampleBundle();
  bundle.fees.push({
    id: 'fee-x',
    instituteId: 'inst-1',
    studentId: 'stu-x',
    classId: 'cls-5a',
    title: 'Unrelated Tuition',
    term: 'April 2026',
    amountDue: 9999,
    amountPaid: 0,
    dueDate: '2026-04-15',
    status: 'unpaid',
  });
  const linked = getLinkedStudentsForParent(bundle.students, PARENT_USER, 'parent');
  const feesBundle = scopeBundleForParentFees(bundle, linked, 'parent');

  assert.deepEqual(
    feesBundle.students.map((s) => s.id),
    ['stu-a', 'stu-b']
  );
  assert.deepEqual(
    feesBundle.fees.map((f) => f.id).sort(),
    ['fee-a', 'fee-b']
  );
  assert.equal(feesBundle.classes.length, 2);
});

test('syncInstituteAccounts inherits already-set parent password hash across institutes so Password set is shown', () => {
  const sample = makeSampleBundle();
  const bucketB: InstituteDataBucket = {
    institute: { ...sample.institute, id: 'inst-2', name: 'Summit School', code: 'SS' },
    classes: [{ ...sample.classes[0], id: 'cls-b1', instituteId: 'inst-2' }],
    subjects: [],
    timetable: [],
    students: [
      makeStudent({
        id: 'stu-b1',
        instituteId: 'inst-2',
        classId: 'cls-b1',
        fullName: 'Hina Tariq',
        guardianName: 'Tariq Mahmood',
        guardianPhone: '+92 300 1234567',
      }),
    ],
    teachers: [],
    attendance: [],
    teacherAttendance: [],
    leaveRequests: [],
    grades: [],
    classTests: [],
    homework: [],
    fees: [],
    payroll: [],
    calendarEvents: [],
    announcements: [],
    processedMutationIds: [],
  };

  const store: PersistedStore = {
    schemaVersion: 3,
    institutes: { 'inst-2': bucketB },
    users: [],
  };

  const phoneKey = normalizeParentPhoneKey('03001234567');
  const existingParentPasswords = new Map([
    [phoneKey, { passwordHash: 'hashed-from-inst-1', mustChangePassword: false }],
  ]);

  syncInstituteAccounts(store, bucketB, (pw) => `temp:${pw}`, {
    touchedStudentIds: new Set(['stu-b1']),
    existingParentPasswords,
  });

  const parentUser = store.users.find((u) => u.instituteId === 'inst-2' && u.role === 'parent');
  assert.ok(parentUser);
  assert.equal(parentUser.passwordHash, 'hashed-from-inst-1');
  assert.equal(parentUser.mustChangePassword, false);

  const statuses = buildCredentialStatuses(store, bucketB);
  assert.equal(statuses['parent:stu-b1']?.mustChangePassword, false);
});

test('syncInstituteAccounts upgrades an unclaimed parent account when password is already set elsewhere', () => {
  const sample = makeSampleBundle();
  const bucketB: InstituteDataBucket = {
    institute: { ...sample.institute, id: 'inst-2', name: 'Summit School', code: 'SS' },
    classes: [{ ...sample.classes[0], id: 'cls-b1', instituteId: 'inst-2' }],
    subjects: [],
    timetable: [],
    students: [
      makeStudent({
        id: 'stu-b1',
        instituteId: 'inst-2',
        classId: 'cls-b1',
        fullName: 'Hina Tariq',
        guardianName: 'Tariq Mahmood',
        guardianPhone: '0300-1234567',
      }),
    ],
    teachers: [],
    attendance: [],
    teacherAttendance: [],
    leaveRequests: [],
    grades: [],
    classTests: [],
    homework: [],
    fees: [],
    payroll: [],
    calendarEvents: [],
    announcements: [],
    processedMutationIds: [],
  };

  const store: PersistedStore = {
    schemaVersion: 3,
    institutes: { 'inst-2': bucketB },
    users: [
      {
        id: 'usr-par-stu-b1',
        instituteId: 'inst-2',
        displayName: 'Tariq Mahmood',
        email: '',
        phone: '0300-1234567',
        passwordHash: 'old-temp-hash',
        role: 'parent',
        linkedStudentIds: ['stu-b1'],
        mustChangePassword: true,
        createdAt: '2026-04-01T00:00:00Z',
      },
    ],
  };

  const phoneKey = normalizeParentPhoneKey('0300-1234567');
  syncInstituteAccounts(store, bucketB, (pw) => `temp:${pw}`, {
    touchedStudentIds: new Set(['stu-b1']),
    existingParentPasswords: new Map([
      [phoneKey, { passwordHash: 'hashed-from-inst-1', mustChangePassword: false }],
    ]),
  });

  const parentUser = store.users.find((u) => u.id === 'usr-par-stu-b1');
  assert.ok(parentUser);
  assert.equal(parentUser.passwordHash, 'hashed-from-inst-1');
  assert.equal(parentUser.mustChangePassword, false);
});
