import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { signEmailVerificationToken } from '../server/emailOtp.ts';
import { applyInstituteMutation, buildRoleScopedBundle } from '../server/mutations.ts';
import type { InstituteDataBucket, PersistedStore, StoredUser } from '../server/seedData.ts';
import { applyOptimisticMutation } from '../src/services/offlineSync.ts';
import type { InstituteBundle, PendingSyncMutation } from '../src/types/school.ts';
import { coalesceMutationQueue, compactRecord, packTable, unpackTable } from '../src/utils/compact.ts';
import { computeLetterAndGpa, computeStudentGpaSummary, formatCurrency } from '../src/utils/grading.ts';
import {
  DEFAULT_SECTION_SUBJECTS,
  getAllSectionSubjects,
  getEffectiveSectionSubjects,
  normalizeSubjectList,
} from '../src/utils/sectionSubjects.ts';

function makeMutation(
  type: PendingSyncMutation['type'],
  payload: Record<string, unknown>,
  id = `m-${Math.random().toString(36).slice(2, 8)}`
): PendingSyncMutation {
  return {
    mutationId: id,
    type,
    payload,
    queuedAt: '2026-09-10T08:00:00.000Z',
  };
}

function createFixtures(): {
  bucket: InstituteDataBucket;
  admin: StoredUser;
  teacher: StoredUser;
  studentUser: StoredUser;
  parentUser: StoredUser;
  store: PersistedStore;
} {
  const instituteId = 'inst-edunex-1';
  const admin: StoredUser = {
    id: 'usr-admin-1',
    instituteId,
    displayName: 'Dr. Clara Hayes',
    email: 'admin@edunex.edu',
    phone: '+15550001',
    passwordHash: 'salt:hash',
    role: 'admin',
    linkedStudentIds: [],
  };
  const teacher: StoredUser = {
    id: 'usr-tch-1',
    instituteId,
    displayName: 'Elena Rostova',
    email: 'elena@edunex.edu',
    phone: '+15550002',
    passwordHash: 'salt:hash',
    role: 'teacher',
    linkedStudentIds: [],
    teacherId: 'tch-1',
  };
  const studentUser: StoredUser = {
    id: 'usr-stu-1',
    instituteId,
    displayName: 'Liam Mercer',
    email: '',
    phone: '+15550003',
    passwordHash: 'salt:hash',
    role: 'student',
    linkedStudentIds: ['stu-1'],
    studentId: 'stu-1',
  };
  const parentUser: StoredUser = {
    id: 'usr-par-1',
    instituteId,
    displayName: 'Hannah Mercer',
    email: '',
    phone: '+15550004',
    passwordHash: 'salt:hash',
    role: 'parent',
    linkedStudentIds: ['stu-1'],
  };

  const bucket: InstituteDataBucket = {
    institute: {
      id: instituteId,
      name: 'EduNex Academy',
      instituteType: 'School',
      code: 'EDX-101',
      tagline: 'One Platform. Every Institution.',
      address: '100 Horizon Way',
      phone: '+15550000',
      email: 'office@edunex.edu',
      academicYear: '2026–2027',
      logoUrl: '/icon.svg',
      createdAt: new Date().toISOString(),
    },
    classes: [
      {
        id: 'cls-10a',
        instituteId,
        name: 'Grade 10 - Section A',
        gradeLevel: 'Grade 10',
        section: 'A',
        classTeacherId: 'tch-1',
        room: 'Room 101',
        subjects: ['Mathematics'],
        academicYear: '2026–2027',
      },
      {
        id: 'cls-10b',
        instituteId,
        name: 'Grade 10 - Section B',
        gradeLevel: 'Grade 10',
        section: 'B',
        classTeacherId: 'tch-1',
        room: 'Room 102',
        subjects: [],
        academicYear: '2026–2027',
      },
    ],
    subjects: [
      {
        id: 'sub-math',
        instituteId,
        code: 'MATH-101',
        name: 'Mathematics',
        department: 'Mathematics & Logic',
        description: 'Algebra and calculus foundations',
        credits: 4,
        weeklyPeriods: 5,
        passingScore: 60,
        maxScore: 100,
        teacherIds: ['tch-1'],
        classIds: ['cls-10a'],
        status: 'active',
        createdAt: '2026-09-01',
      },
    ],
    timetable: [],
    students: [
      {
        id: 'stu-1',
        instituteId,
        admissionNo: 'ADM-001',
        fullName: 'Liam Mercer',
        classId: 'cls-10a',
        section: 'A',
        rollNo: '01',
        phone: '+15550003',
        guardianName: 'Hannah Mercer',
        guardianEmail: 'hannah@example.com',
        guardianPhone: '+15550004',
        bloodGroup: 'O+',
        dob: '2010-05-10',
        address: '12 Pine St',
        status: 'active',
      },
      {
        id: 'stu-2',
        instituteId,
        admissionNo: 'ADM-002',
        fullName: 'Maya Chen',
        classId: 'cls-10a',
        section: 'A',
        rollNo: '02',
        phone: '+15550005',
        guardianName: 'David Chen',
        guardianEmail: 'david@example.com',
        guardianPhone: '+15550006',
        bloodGroup: 'A+',
        dob: '2010-08-22',
        address: '34 Cedar Ave',
        status: 'active',
      },
    ],
    attendance: [],
    leaveRequests: [],
    grades: [],
    homework: [
      {
        id: 'hw-1',
        instituteId,
        classId: 'cls-10a',
        subject: 'Mathematics',
        title: 'Quadratic Equations Set',
        description: 'Problems 1 to 15',
        dueDate: '2026-09-18',
        teacherId: 'tch-1',
        teacherName: 'Elena Rostova',
        submissions: {},
        createdAt: '2026-09-10',
      },
    ],
    fees: [
      {
        id: 'fee-1',
        instituteId,
        studentId: 'stu-1',
        title: 'Term 1 Tuition',
        term: 'Term 1',
        amountDue: 1200,
        amountPaid: 400,
        dueDate: '2026-09-30',
        status: 'partial',
      },
      {
        id: 'fee-2',
        instituteId,
        studentId: 'stu-2',
        title: 'Term 1 Tuition',
        term: 'Term 1',
        amountDue: 1200,
        amountPaid: 0,
        dueDate: '2026-09-30',
        status: 'unpaid',
      },
    ],
    teachers: [
      {
        id: 'tch-1',
        instituteId,
        employeeNo: 'FAC-101',
        fullName: 'Elena Rostova',
        email: 'elena@edunex.edu',
        phone: '+15550002',
        department: 'Mathematics & Logic',
        subjects: ['Mathematics'],
        baseSalary: 4500,
        allowances: 300,
        deductions: 150,
        status: 'active',
      },
    ],
    payroll: [],
    teacherAttendance: [],
    calendarEvents: [],
    announcements: [
      {
        id: 'ann-1',
        instituteId,
        title: 'Welcome',
        body: 'Term opens Monday.',
        priority: 'normal',
        targetRole: 'all',
        authorName: 'Dr. Clara Hayes',
        createdAt: '2026-09-01T08:00:00.000Z',
      },
      {
        id: 'ann-2',
        instituteId,
        title: 'Faculty Meeting',
        body: 'Staff room at 3pm.',
        priority: 'normal',
        targetRole: 'teacher',
        authorName: 'Dr. Clara Hayes',
        createdAt: '2026-09-02T08:00:00.000Z',
      },
    ],
    processedMutationIds: [],
  };

  return {
    bucket,
    admin,
    teacher,
    studentUser,
    parentUser,
    store: {
      schemaVersion: 3,
      users: [admin, teacher, studentUser, parentUser],
      institutes: { [instituteId]: bucket },
    },
  };
}

describe('Compact storage utilities', () => {
  it('strips null, undefined, and empty strings while honoring keepEmptyStrings and omitKeys', () => {
    const compacted = compactRecord(
      {
        id: 'att-1',
        instituteId: 'inst-1',
        note: '',
        classId: '',
        extra: undefined,
        empty: null,
        status: 'present',
      },
      { keepEmptyStrings: ['classId'], omitKeys: ['instituteId'] }
    );
    assert.deepEqual(compacted, {
      id: 'att-1',
      classId: '',
      status: 'present',
    });
  });

  it('packs homogeneous arrays without repeating JSON keys and unpacks with defaults', () => {
    const items = [
      { id: 's1', instituteId: 'inst-1', name: 'Math', note: '' },
      { id: 's2', instituteId: 'inst-1', name: 'Physics', note: 'Lab required' },
    ];
    const packed = packTable(items, ['id', 'name', 'note']);
    assert.ok(packed);
    assert.deepEqual(packed.c, ['id', 'name', 'note']);
    // Trailing null in first row is trimmed
    assert.deepEqual(packed.r, [
      ['s1', 'Math'],
      ['s2', 'Physics', 'Lab required'],
    ]);

    const unpacked = unpackTable<{ id: string; instituteId: string; name: string; note?: string }>(
      packed,
      { instituteId: 'inst-1' }
    );
    assert.deepEqual(unpacked, [
      { id: 's1', instituteId: 'inst-1', name: 'Math' },
      { id: 's2', instituteId: 'inst-1', name: 'Physics', note: 'Lab required' },
    ]);

    // Legacy array format fallback also preserves defaults
    const legacyUnpacked = unpackTable([{ id: 's3', name: 'Biology' }], { instituteId: 'inst-1' });
    assert.deepEqual(legacyUnpacked, [{ id: 's3', instituteId: 'inst-1', name: 'Biology' }]);
  });

  it('coalesces repeated entity mutations and merges institute updates in queue', () => {
    const queue: PendingSyncMutation[] = [
      makeMutation('UPSERT_ATTENDANCE', { studentId: 'stu-1', date: '2026-09-10', status: 'absent' }, 'm1'),
      makeMutation('UPDATE_INSTITUTE', { name: 'EduNex' }, 'm2'),
      makeMutation('UPSERT_ATTENDANCE', { studentId: 'stu-1', date: '2026-09-10', status: 'present' }, 'm3'),
      makeMutation('UPDATE_INSTITUTE', { tagline: 'One Platform. Every Institution.' }, 'm4'),
    ];
    const coalesced = coalesceMutationQueue(queue);
    assert.equal(coalesced.length, 2);
    assert.equal(coalesced[0].mutationId, 'm3');
    assert.equal((coalesced[0].payload as Record<string, unknown>).status, 'present');
    assert.deepEqual(coalesced[1].payload, {
      name: 'EduNex',
      tagline: 'One Platform. Every Institution.',
    });
  });
});

describe('Grading & GPA computation', () => {
  it('computes accurate percentage, letter grade, and GPA points with bounds', () => {
    assert.deepEqual(computeLetterAndGpa(95, 100), {
      percentage: 95,
      letterGrade: 'A',
      gpaPoints: 4.0,
      standing: 'Distinction',
    });
    assert.deepEqual(computeLetterAndGpa(37, 50), {
      percentage: 74,
      letterGrade: 'C',
      gpaPoints: 2.0,
      standing: 'Satisfactory',
    });
    assert.equal(computeLetterAndGpa(120, 100).percentage, 100);
    assert.equal(computeLetterAndGpa(-5, 100).letterGrade, 'F');
  });

  it('aggregates student GPA summary across subjects', () => {
    const empty = computeStudentGpaSummary([]);
    assert.equal(empty.letterGrade, '—');

    const summary = computeStudentGpaSummary([
      {
        id: 'g1',
        instituteId: 'i1',
        studentId: 'stu-1',
        classId: 'cls-1',
        subject: 'Math',
        assessmentName: 'Test 1',
        assessmentType: 'test',
        term: 'Term 1',
        score: 95,
        maxScore: 100,
        percentage: 95,
        letterGrade: 'A',
        gpaPoints: 4.0,
        teacherId: 'tch-1',
        gradedAt: '2026-09-10',
      },
      {
        id: 'g2',
        instituteId: 'i1',
        studentId: 'stu-1',
        classId: 'cls-1',
        subject: 'English',
        assessmentName: 'Test 1',
        assessmentType: 'test',
        term: 'Term 1',
        score: 85,
        maxScore: 100,
        percentage: 85,
        letterGrade: 'B',
        gpaPoints: 3.0,
        teacherId: 'tch-1',
        gradedAt: '2026-09-10',
      },
    ]);
    assert.equal(summary.averagePercentage, 90);
    assert.equal(summary.gpa, 3.5);
    assert.equal(summary.letterGrade, 'A-');
  });

  it('formats currency amounts in Rs instead of dollars', () => {
    assert.equal(formatCurrency(1450), 'Rs 1,450');
    assert.equal(formatCurrency(0), 'Rs 0');
    assert.equal(formatCurrency(-250), '-Rs 250');
  });
});

describe('Subjects, section testing, daily workflows & RBAC', () => {
  it('manages subjects and syncs class & teacher subject catalogs', () => {
    const { bucket, admin, teacher, studentUser } = createFixtures();

    // Non-admin blocked from modifying subjects
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('UPSERT_SUBJECT', { id: 'sub-phy', name: 'Physics' })
        ),
      /Administrator privileges required/
    );
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          studentUser,
          makeMutation('UPSERT_SUBJECT', { id: 'sub-phy', name: 'Physics' })
        ),
      /Insufficient permissions/
    );

    // Admin adds Physics linked to cls-10a and tch-1
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_SUBJECT', {
        id: 'sub-phy',
        code: 'phy-201',
        name: 'Physics',
        department: 'Sciences',
        credits: 4,
        weeklyPeriods: 5,
        passingScore: 65,
        maxScore: 100,
        teacherIds: ['tch-1'],
        classIds: ['cls-10a'],
        status: 'active',
      })
    );

    const added = bucket.subjects.find((s) => s.id === 'sub-phy');
    assert.ok(added);
    assert.equal(added.code, 'PHY-201');
    assert.ok(bucket.classes.find((c) => c.id === 'cls-10a')?.subjects.includes('Physics'));
    assert.ok(bucket.teachers.find((t) => t.id === 'tch-1')?.subjects.includes('Physics'));

    // Admin removes Physics -> cleans up class and teacher subject arrays
    applyInstituteMutation(bucket, admin, makeMutation('DELETE_SUBJECT', { id: 'sub-phy' }));
    assert.equal(bucket.subjects.some((s) => s.id === 'sub-phy'), false);
    assert.equal(bucket.classes.find((c) => c.id === 'cls-10a')?.subjects.includes('Physics'), false);
    assert.equal(bucket.teachers.find((t) => t.id === 'tch-1')?.subjects.includes('Physics'), false);
  });

  it('records batch section test grades and calculates letter grades', () => {
    const { bucket, teacher } = createFixtures();
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('UPSERT_BATCH_GRADES', {
        entries: [
          {
            id: 'grd-t1-s1',
            studentId: 'stu-1',
            classId: 'cls-10a',
            subject: 'Mathematics',
            assessmentName: 'Unit 1 Checkpoint',
            assessmentType: 'test',
            term: 'Term 1',
            score: 47,
            maxScore: 50,
            remarks: 'Strong algebraic reasoning',
          },
          {
            id: 'grd-t1-s2',
            studentId: 'stu-2',
            classId: 'cls-10a',
            subject: 'Mathematics',
            assessmentName: 'Unit 1 Checkpoint',
            assessmentType: 'test',
            term: 'Term 1',
            score: 39,
            maxScore: 50,
          },
        ],
      })
    );

    assert.equal(bucket.grades.length, 2);
    const s1Grade = bucket.grades.find((g) => g.studentId === 'stu-1');
    const s2Grade = bucket.grades.find((g) => g.studentId === 'stu-2');
    assert.equal(s1Grade?.percentage, 94);
    assert.equal(s1Grade?.letterGrade, 'A');
    assert.equal(s2Grade?.percentage, 78);
    assert.equal(s2Grade?.letterGrade, 'C+');
  });

  it('supports batch daily roll call, timetable slots, leave workflow, and homework review', () => {
    const { bucket, admin, teacher, studentUser, parentUser } = createFixtures();

    // Batch roll call
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('UPSERT_BATCH_ATTENDANCE', {
        entries: [
          { studentId: 'stu-1', classId: 'cls-10a', date: '2026-09-14', status: 'present' },
          {
            studentId: 'stu-2',
            classId: 'cls-10a',
            date: '2026-09-14',
            status: 'late',
            note: 'Bus delayed 10m',
          },
        ],
      })
    );
    assert.equal(bucket.attendance.length, 2);
    assert.equal(bucket.attendance.find((a) => a.studentId === 'stu-2')?.note, 'Bus delayed 10m');

    // Weekly timetable slot upsert & delete
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_TIMETABLE_SLOT', {
        id: 'tt-cls-10a-Mon-1',
        classId: 'cls-10a',
        dayOfWeek: 'Mon',
        periodNumber: 1,
        startTime: '08:30',
        endTime: '09:20',
        subject: 'Mathematics',
        teacherId: 'tch-1',
        room: 'Room 101',
      })
    );
    assert.equal(bucket.timetable?.length, 1);

    // Leave request submission & RBAC
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          parentUser,
          makeMutation('SUBMIT_LEAVE_REQUEST', {
            studentId: 'stu-2', // not linked to parentUser
            startDate: '2026-09-15',
            endDate: '2026-09-16',
            reason: 'Unauthorized child',
          })
        ),
      /linked students/
    );

    applyInstituteMutation(
      bucket,
      parentUser,
      makeMutation('SUBMIT_LEAVE_REQUEST', {
        id: 'lv-stu-1',
        studentId: 'stu-1',
        category: 'family',
        startDate: '2026-09-15',
        endDate: '2026-09-16',
        reason: 'Family travel',
      })
    );
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('SUBMIT_LEAVE_REQUEST', {
        id: 'lv-tch-1',
        category: 'academic',
        startDate: '2026-09-20',
        endDate: '2026-09-20',
        reason: 'Curriculum conference',
      })
    );

    // Teachers can approve student leaves, but cannot approve teacher leaves
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('REVIEW_LEAVE_REQUEST', {
        id: 'lv-stu-1',
        status: 'approved',
        reviewNote: 'Excused',
      })
    );
    assert.equal(bucket.leaveRequests?.find((l) => l.id === 'lv-stu-1')?.status, 'approved');

    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('REVIEW_LEAVE_REQUEST', { id: 'lv-tch-1', status: 'approved' })
        ),
      /Only administrators can review faculty leave requests/
    );

    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('REVIEW_LEAVE_REQUEST', { id: 'lv-tch-1', status: 'rejected', reviewNote: 'Coverage needed' })
    );
    assert.equal(bucket.leaveRequests?.find((l) => l.id === 'lv-tch-1')?.status, 'rejected');

    // Homework submission & teacher review
    applyInstituteMutation(
      bucket,
      studentUser,
      makeMutation('TOGGLE_HOMEWORK_SUBMISSION', {
        homeworkId: 'hw-1',
        studentId: 'stu-1',
        status: 'submitted',
      })
    );
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          studentUser,
          makeMutation('TOGGLE_HOMEWORK_SUBMISSION', {
            homeworkId: 'hw-1',
            studentId: 'stu-1',
            status: 'reviewed',
          })
        ),
      /Only teachers or administrators/
    );
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('TOGGLE_HOMEWORK_SUBMISSION', {
        homeworkId: 'hw-1',
        studentId: 'stu-1',
        status: 'reviewed',
        note: 'Clear step-by-step work',
      })
    );
    assert.equal(bucket.homework[0].submissions['stu-1'].status, 'reviewed');
    assert.equal(bucket.homework[0].submissions['stu-1'].note, 'Clear step-by-step work');

    // Delete timetable slot cleanup
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('DELETE_TIMETABLE_SLOT', { id: 'tt-cls-10a-Mon-1' })
    );
    assert.equal(bucket.timetable?.length, 0);
  });
});

describe('Role-scoped bundles & optimistic client updates', () => {
  it('isolates student/parent views from peer fees, payroll, and staff notices', () => {
    const { bucket, admin, studentUser, store } = createFixtures();
    const adminBundleAdminView = buildRoleScopedBundle(bucket, admin, false, store, 'v1');
    assert.equal(adminBundleAdminView.students.length, 2);
    assert.equal(adminBundleAdminView.fees.length, 2);
    assert.equal(adminBundleAdminView.syncVersion, 'v1');

    const studentScoped = buildRoleScopedBundle(bucket, studentUser, false, store, 'v1');
    assert.deepEqual(
      studentScoped.students.map((s) => s.id),
      ['stu-1']
    );
    assert.deepEqual(
      studentScoped.fees.map((f) => f.studentId),
      ['stu-1']
    );
    assert.deepEqual(
      studentScoped.announcements.map((a) => a.id),
      ['ann-1']
    );
    assert.equal(studentScoped.admins, undefined);
  });

  it('mirrors optimistic subject, batch grade, and leave updates client-side', () => {
    const { bucket, admin, store } = createFixtures();
    const initial: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    const afterSubject = applyOptimisticMutation(
      initial,
      makeMutation('UPSERT_SUBJECT', {
        id: 'sub-bio',
        code: 'BIO-101',
        name: 'Biology',
        classIds: ['cls-10a'],
        teacherIds: ['tch-1'],
        status: 'active',
      }),
      admin.displayName
    );
    assert.equal(afterSubject.subjects.length, 2);
    assert.ok(afterSubject.classes[0].subjects.includes('Biology'));

    const afterGrades = applyOptimisticMutation(
      afterSubject,
      makeMutation('UPSERT_BATCH_GRADES', {
        entries: [
          {
            id: 'grd-opt-1',
            studentId: 'stu-1',
            classId: 'cls-10a',
            subject: 'Biology',
            assessmentName: 'Quiz 1',
            assessmentType: 'quiz',
            term: 'Term 1',
            score: 18,
            maxScore: 20,
          },
        ],
      }),
      admin.displayName
    );
    assert.equal(afterGrades.grades.length, 1);
    assert.equal(afterGrades.grades[0].percentage, 90);
    assert.equal(afterGrades.grades[0].letterGrade, 'A-');
  });

  it('does not auto-add default subjects or rooms when creating classes or teachers', () => {
    const { bucket, admin } = createFixtures();
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-clean',
        gradeLevel: 'Grade 8',
        section: 'C',
      })
    );
    const cls = bucket.classes.find((c) => c.id === 'cls-clean');
    assert.ok(cls);
    assert.deepEqual(cls.subjects, []);
    assert.equal(cls.room, '');

    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_TEACHER', {
        id: 'tch-clean',
        fullName: 'Sam Patel',
      })
    );
    const tch = bucket.teachers.find((t) => t.id === 'tch-clean');
    assert.ok(tch);
    assert.deepEqual(tch.subjects, []);
  });

  it('persists subject gradeLevel and supports bidirectional syncLinkedSubjects on sections', () => {
    const { bucket, admin, store } = createFixtures();

    // Add a second section under Grade 10 and two Grade 10 subjects
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-10b',
        gradeLevel: 'Grade 10',
        section: 'B',
      })
    );
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_SUBJECT', {
        id: 'sub-phy',
        code: 'PHY-10',
        name: 'Physics',
        gradeLevel: 'Grade 10',
        classIds: ['cls-10a'],
        teacherIds: ['tch-1'],
        status: 'active',
      })
    );
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_SUBJECT', {
        id: 'sub-chem',
        code: 'CHEM-10',
        name: 'Chemistry',
        gradeLevel: 'Grade 10',
        classIds: ['cls-10a'],
        teacherIds: ['tch-1'],
        status: 'active',
      })
    );

    assert.equal(bucket.subjects.find((s) => s.id === 'sub-phy')?.gradeLevel, 'Grade 10');

    // Sync section cls-10a to keep Chemistry and drop Physics & Mathematics
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-10a',
        gradeLevel: 'Grade 10',
        section: 'A',
        linkSubjectIds: ['sub-chem'],
        syncLinkedSubjects: true,
      })
    );

    const cls10a = bucket.classes.find((c) => c.id === 'cls-10a');
    assert.ok(cls10a);
    assert.deepEqual(cls10a.subjects, ['Chemistry']);
    assert.ok(bucket.subjects.find((s) => s.id === 'sub-chem')?.classIds.includes('cls-10a'));
    assert.ok(!bucket.subjects.find((s) => s.id === 'sub-phy')?.classIds.includes('cls-10a'));
    assert.ok(!bucket.subjects.find((s) => s.id === 'sub-math')?.classIds.includes('cls-10a'));

    // Mirror optimistic behavior on client bundle
    const bundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    const optimisticAfter = applyOptimisticMutation(
      bundle,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-10a',
        gradeLevel: 'Grade 10',
        section: 'A',
        linkSubjectIds: ['sub-phy', 'sub-chem'],
        syncLinkedSubjects: true,
      }),
      admin.displayName
    );
    const optCls = optimisticAfter.classes.find((c) => c.id === 'cls-10a');
    assert.ok(optCls?.subjects.includes('Physics'));
    assert.ok(optCls?.subjects.includes('Chemistry'));
    assert.ok(optimisticAfter.subjects.find((s) => s.id === 'sub-phy')?.classIds.includes('cls-10a'));
  });

  it('prefills Urdu and English for sections and scopes section subject edits independently', () => {
    assert.deepEqual([...DEFAULT_SECTION_SUBJECTS], ['Urdu', 'English']);
    assert.deepEqual(getEffectiveSectionSubjects(undefined), ['Urdu', 'English']);
    assert.deepEqual(getEffectiveSectionSubjects({ subjects: [] }), ['Urdu', 'English']);
    assert.deepEqual(getEffectiveSectionSubjects({ subjects: ['Urdu', 'urdu', 'Physics'] }), [
      'Urdu',
      'Physics',
    ]);
    assert.deepEqual(normalizeSubjectList([' English ', 'english', 'Mathematics']), [
      'English',
      'Mathematics',
    ]);
    assert.deepEqual(
      getAllSectionSubjects([{ subjects: [] }, { subjects: ['Urdu', 'Physics'] }], ['urdu']),
      ['Urdu', 'English', 'Physics']
    );

    const { bucket, admin, teacher, store } = createFixtures();

    // Update Section A with Urdu, English, Physics (with duplicate case) without affecting Section B
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-10a',
        gradeLevel: 'Grade 10',
        section: 'A',
        subjects: ['Urdu', 'English', 'Physics', 'physics'],
      })
    );
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-10b',
        gradeLevel: 'Grade 10',
        section: 'B',
        subjects: ['Urdu', 'English', 'Biology'],
      })
    );

    const secA = bucket.classes.find((c) => c.id === 'cls-10a');
    const secB = bucket.classes.find((c) => c.id === 'cls-10b');
    assert.deepEqual(secA?.subjects, ['Urdu', 'English', 'Physics']);
    assert.deepEqual(secB?.subjects, ['Urdu', 'English', 'Biology']);

    // Removing Urdu from Section A keeps it intact on Section B
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-10a',
        gradeLevel: 'Grade 10',
        section: 'A',
        subjects: ['English', 'Physics'],
      })
    );
    assert.deepEqual(getEffectiveSectionSubjects(bucket.classes.find((c) => c.id === 'cls-10a')), [
      'English',
      'Physics',
    ]);
    assert.deepEqual(getEffectiveSectionSubjects(bucket.classes.find((c) => c.id === 'cls-10b')), [
      'Urdu',
      'English',
      'Biology',
    ]);

    // Mirror optimistic section edit and batch class test grading using section subjects
    const initialBundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    const updatedBundle = applyOptimisticMutation(
      initialBundle,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-10a',
        gradeLevel: 'Grade 10',
        section: 'A',
        subjects: ['Urdu', 'English', 'Chemistry', 'CHEMISTRY'],
      }),
      admin.displayName
    );
    assert.deepEqual(
      updatedBundle.classes.find((c) => c.id === 'cls-10a')?.subjects,
      ['Urdu', 'English', 'Chemistry']
    );

    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('UPSERT_BATCH_GRADES', {
        entries: [
          {
            id: 'grd-urdu-1',
            studentId: 'stu-1',
            classId: 'cls-10a',
            subject: 'Urdu',
            assessmentName: 'Section Test 1',
            assessmentType: 'test',
            term: 'Term 3',
            score: 88,
            maxScore: 100,
          },
        ],
      })
    );
    assert.equal(bucket.grades.find((g) => g.id === 'grd-urdu-1')?.subject, 'Urdu');
  });

  it('persists separate classCatalog entries (PG, numbered, manual) independently of sections', () => {
    const { bucket, admin, store } = createFixtures();

    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPDATE_INSTITUTE', {
        classCatalog: ['PG', 'Class 11', 'class 11', 'Class 12', 'O-Levels'],
      })
    );

    assert.deepEqual(bucket.institute.classCatalog, ['PG', 'Class 11', 'Class 12', 'O-Levels']);
    assert.equal(
      bucket.classes.some((c) => c.gradeLevel === 'Class 11'),
      false,
      'Adding classes should not auto-create sections'
    );

    // Adding a section separately under Class 11 preserves classCatalog and links section
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-11a',
        gradeLevel: 'Class 11',
        section: 'A',
        subjects: ['Urdu', 'English'],
      })
    );
    assert.equal(bucket.classes.find((c) => c.id === 'cls-11a')?.gradeLevel, 'Class 11');
    assert.equal(bucket.classes.find((c) => c.id === 'cls-11a')?.name, 'Class 11 - A');
    assert.deepEqual(bucket.classes.find((c) => c.id === 'cls-11a')?.subjects, ['Urdu', 'English']);

    // Default section display name uses "Class - Section" (e.g., "Class 11 - FSc")
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-11-fsc',
        gradeLevel: 'Class 11',
        section: 'FSc',
        subjects: ['Urdu', 'English'],
      })
    );
    assert.equal(bucket.classes.find((c) => c.id === 'cls-11-fsc')?.name, 'Class 11 - FSc');

    // Mirror optimistic classCatalog and section default display updates on client bundle
    const bundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    const opt = applyOptimisticMutation(
      bundle,
      makeMutation('UPDATE_INSTITUTE', {
        classCatalog: ['PG', 'Nursery', 'Class 11', 'Class 12', 'Class 12'],
      }),
      admin.displayName
    );
    assert.deepEqual(opt.institute.classCatalog, ['PG', 'Nursery', 'Class 11', 'Class 12']);

    const optWithFsc = applyOptimisticMutation(
      opt,
      makeMutation('UPSERT_CLASS', {
        id: 'cls-11-fsc-opt',
        gradeLevel: 'Class 11',
        section: 'FSc',
      }),
      admin.displayName
    );
    assert.equal(
      optWithFsc.classes.find((c) => c.id === 'cls-11-fsc-opt')?.name,
      'Class 11 - FSc'
    );
  });

  it('syncs teacher classTeacherSectionIds, normalizes subjects, and defaults student bloodGroup to Not Set', () => {
    const { bucket, admin, teacher, store } = createFixtures();

    // Default bloodGroup to 'Not Set' when omitted on UPSERT_STUDENT
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-no-bg',
        fullName: 'Zainab Ali',
        classId: 'cls-10a',
        rollNo: '03',
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 'stu-no-bg')?.bloodGroup, 'Not Set');

    // Preserve explicit bloodGroup when provided
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-with-bg',
        fullName: 'Omar Khan',
        classId: 'cls-10a',
        rollNo: '04',
        bloodGroup: 'AB-',
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 'stu-with-bg')?.bloodGroup, 'AB-');

    // UPSERT_TEACHER normalizes subjects and syncs classTeacherSectionIds across sections
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_TEACHER', {
        id: 'tch-2',
        fullName: 'Tariq Mahmood',
        phone: '+15550099',
        subjects: [' Physics ', 'physics', 'Urdu'],
        classTeacherSectionIds: ['cls-10b'],
      })
    );
    const tch2 = bucket.teachers.find((t) => t.id === 'tch-2');
    assert.deepEqual(tch2?.subjects, ['Physics', 'Urdu']);
    assert.equal(bucket.classes.find((c) => c.id === 'cls-10b')?.classTeacherId, 'tch-2');
    assert.equal(bucket.classes.find((c) => c.id === 'cls-10a')?.classTeacherId, 'tch-1');

    // Removing cls-10b from classTeacherSectionIds clears previous assignment on cls-10b
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_TEACHER', {
        id: 'tch-2',
        fullName: 'Tariq Mahmood',
        phone: '+15550099',
        subjects: ['Physics'],
        classTeacherSectionIds: [],
      })
    );
    assert.equal(bucket.classes.find((c) => c.id === 'cls-10b')?.classTeacherId, '');

    // Mirror optimistic UPSERT_STUDENT bloodGroup default & UPSERT_TEACHER classTeacherSectionIds
    const bundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    assert.equal(bundle.credentialStatuses?.['teacher:tch-1']?.mustChangePassword ?? false, false);
    assert.ok(teacher.id);

    const optStu = applyOptimisticMutation(
      bundle,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-opt-bg',
        fullName: 'Hina Raza',
        classId: 'cls-10a',
        rollNo: '05',
      }),
      admin.displayName
    );
    assert.equal(optStu.students.find((s) => s.id === 'stu-opt-bg')?.bloodGroup, 'Not Set');

    const optTch = applyOptimisticMutation(
      optStu,
      makeMutation('UPSERT_TEACHER', {
        id: 'tch-2',
        fullName: 'Tariq Mahmood',
        subjects: ['Urdu', 'urdu', 'English'],
        classTeacherSectionIds: ['cls-10a', 'cls-10b'],
      }),
      admin.displayName
    );
    assert.deepEqual(optTch.teachers.find((t) => t.id === 'tch-2')?.subjects, ['Urdu', 'English']);
    assert.equal(optTch.classes.find((c) => c.id === 'cls-10a')?.classTeacherId, 'tch-2');
    assert.equal(optTch.classes.find((c) => c.id === 'cls-10b')?.classTeacherId, 'tch-2');
  });
});

describe('Express API surface', () => {
  it('serves /api/health, enforces auth, persists login via HttpOnly cookie & Bearer across re-instantiated servers, and clears cookie on logout', async () => {
    const fs = await import('fs');
    const os = await import('os');
    const path = await import('path');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-test-'));
    process.env.STORE_DIR = tmpDir;
    process.env.DISABLE_SERVER_LISTEN = 'true';
    process.env.DISABLE_R2 = 'true';
    process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'subjects-unit-test-secret-32-chars!';
    const activeSecret = process.env.SESSION_SECRET;
    const { createApiApp } = await import('../server.ts');
    const app = createApiApp();
    const srv = http.createServer(app);
    await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));
    const address = srv.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
      const healthRes = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { ok: boolean };
      assert.equal(healthJson.ok, true);

      const unauthedBundle = await fetch(`http://127.0.0.1:${port}/api/institute/bundle`);
      assert.equal(unauthedBundle.status, 401);

      // Register a temporary test campus and verify /api/auth/me + Set-Cookie persistence
      const uniqueSuffix = Date.now().toString(36);
      const adminPhone = `+1555${Math.floor(1000000 + Math.random() * 8999999)}`;
      const adminEmail = `principal.${uniqueSuffix}@example.com`;
      const regRes = await fetch(`http://127.0.0.1:${port}/api/auth/register-institute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteName: `EduNex Test Academy ${uniqueSuffix}`,
          instituteType: 'K-12 School',
          academicYear: '2026-2027',
          adminName: 'Test Principal',
          adminTitle: 'Principal',
          email: adminEmail,
          emailVerificationToken: signEmailVerificationToken({
            email: adminEmail,
            secret: activeSecret,
          }),
          phone: adminPhone,
          password: 'TestPassword123!',
        }),
      });
      assert.equal(regRes.status, 200);
      const setCookieHeader = regRes.headers.get('set-cookie') || '';
      assert.ok(setCookieHeader.includes('edunex_sid='));
      const cookiePair = setCookieHeader.split(';')[0];

      // Dual login: both email + password and phone + password must succeed with HTTP 200
      const emailLoginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: adminEmail,
          password: 'TestPassword123!',
          role: 'admin',
        }),
      });
      assert.equal(emailLoginRes.status, 200);

      const phoneLoginRes = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: adminPhone,
          password: 'TestPassword123!',
          role: 'admin',
        }),
      });
      assert.equal(phoneLoginRes.status, 200);

      const regJson = (await regRes.json()) as {
        token: string;
        user: { id: string; instituteId: string; role: string };
        institute: { id: string; name: string };
      };
      assert.ok(regJson.token);
      assert.equal(regJson.user.role, 'admin');

      // Validate sliding renewal with Bearer token
      const meRes = await fetch(`http://127.0.0.1:${port}/api/auth/me`, {
        headers: { Authorization: `Bearer ${regJson.token}` },
      });
      assert.equal(meRes.status, 200);
      const meJson = (await meRes.json()) as {
        token: string;
        user: { id: string; instituteId: string; role: string };
        institute?: { id: string; name: string };
      };
      assert.ok(meJson.token);
      assert.equal(meJson.user.id, regJson.user.id);
      assert.equal(meJson.institute?.id, regJson.institute.id);

      // Validate session restoration via HttpOnly cookie alone on a freshly created Express app instance
      const app2 = createApiApp();
      const srv2 = http.createServer(app2);
      await new Promise<void>((resolve) => srv2.listen(0, '127.0.0.1', () => resolve()));
      const addr2 = srv2.address();
      const port2 = typeof addr2 === 'object' && addr2 ? addr2.port : 0;
      try {
        const cookieMeRes = await fetch(`http://127.0.0.1:${port2}/api/auth/me`, {
          headers: { Cookie: cookiePair },
        });
        assert.equal(cookieMeRes.status, 200);
        const cookieMeJson = (await cookieMeRes.json()) as {
          token: string;
          user: { id: string; instituteId: string };
        };
        assert.equal(cookieMeJson.user.id, regJson.user.id);
        assert.ok(cookieMeJson.token);

        const logoutRes = await fetch(`http://127.0.0.1:${port2}/api/auth/logout`, {
          method: 'POST',
          headers: { Cookie: cookiePair },
        });
        assert.equal(logoutRes.status, 200);
        const logoutCookie = logoutRes.headers.get('set-cookie') || '';
        assert.ok(logoutCookie.includes('Max-Age=0'));
      } finally {
        await new Promise<void>((resolve) => srv2.close(() => resolve()));
      }
    } finally {
      delete process.env.DISABLE_R2;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});

describe('Phone + email auth index and account phone sync', () => {
  it('indexes phone and single canonical em_ email auth keys for all roles without duplicate ea_ buckets, and handles student/sibling parent phone updates', async () => {
    const { getAuthKeysForUser } = await import('../server/cloudStore.ts');
    const { syncInstituteAccounts } = await import('../server/accountSync.ts');

    const nonAdminKeys = getAuthKeysForUser({
      phone: '+92 334 1234567',
      email: 'User@Example.com',
      firebaseUid: undefined,
      role: 'teacher',
    });
    assert.deepEqual(nonAdminKeys, ['p10_3341234567', 'em_user@example.com']);

    const adminKeys = getAuthKeysForUser({
      phone: '+92 334 1234567',
      email: 'Admin@Example.com',
      firebaseUid: undefined,
      role: 'admin',
    });
    assert.deepEqual(adminKeys, ['p10_3341234567', 'em_admin@example.com']);

    const { bucket, store } = createFixtures();
    // Point both students to the same parent phone initially
    bucket.students[0].guardianPhone = '+923001112222';
    bucket.students[1].guardianPhone = '+923001112222';
    store.users = store.users.filter((u) => u.role !== 'parent');
    const hash = (pw: string) => `h:${pw}`;

    syncInstituteAccounts(store, bucket, hash);
    const sharedParent = store.users.find((u) => u.role === 'parent');
    assert.ok(sharedParent);
    assert.deepEqual(sharedParent.linkedStudentIds.sort(), ['stu-1', 'stu-2']);

    // Now change stu-2's guardianPhone — stu-2 must split onto its own parent account
    bucket.students[1].guardianPhone = '+923009998888';
    syncInstituteAccounts(store, bucket, hash);
    const parents = store.users.filter((u) => u.role === 'parent');
    assert.equal(parents.length, 2);
    const p1 = parents.find((p) => p.linkedStudentIds.includes('stu-1'));
    const p2 = parents.find((p) => p.linkedStudentIds.includes('stu-2'));
    assert.equal(p1?.phone, '+923001112222');
    assert.equal(p2?.phone, '+923009998888');
    assert.deepEqual(p1?.linkedStudentIds, ['stu-1']);
    assert.deepEqual(p2?.linkedStudentIds, ['stu-2']);

    // Clearing student's own phone and guardian phone clears the student login phone
    bucket.students[0].phone = '';
    bucket.students[0].guardianPhone = '';
    syncInstituteAccounts(store, bucket, hash);
    const stu1User = store.users.find((u) => u.role === 'student' && u.studentId === 'stu-1');
    assert.equal(stu1User?.phone, '');
  });
});

describe('Multi-subject test auto-fill templates and student photo updates', () => {
  it('auto-fills all previous test subjects and per-subject total marks, skipping homework', async () => {
    const { getLatestTestTemplate } = await import('../src/utils/testTemplates.ts');
    const grades = [
      {
        id: 'g-old-1',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-10a',
        subject: 'English',
        assessmentName: 'September Test',
        assessmentType: 'test' as const,
        term: 'Term 1',
        score: 40,
        maxScore: 50,
        percentage: 80,
        letterGrade: 'B-',
        gpaPoints: 2.7,
        teacherId: 'tch-1',
        gradedAt: '2026-09-10',
      },
      {
        id: 'g-latest-1',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-10a',
        subject: 'Mathematics',
        assessmentName: 'October Monthly',
        assessmentType: 'test' as const,
        term: 'Term 1',
        score: 88,
        maxScore: 100,
        percentage: 88,
        letterGrade: 'B+',
        gpaPoints: 3.3,
        teacherId: 'tch-1',
        gradedAt: '2026-10-12',
      },
      {
        id: 'g-latest-2',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-10a',
        subject: 'Urdu',
        assessmentName: 'October Monthly',
        assessmentType: 'test' as const,
        term: 'Term 1',
        score: 42,
        maxScore: 50,
        percentage: 84,
        letterGrade: 'B',
        gpaPoints: 3.0,
        teacherId: 'tch-1',
        gradedAt: '2026-10-12',
      },
      {
        id: 'g-latest-3',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-10a',
        subject: 'English',
        assessmentName: 'October Monthly',
        assessmentType: 'test' as const,
        term: 'Term 1',
        score: 60,
        maxScore: 75,
        percentage: 80,
        letterGrade: 'B-',
        gpaPoints: 2.7,
        teacherId: 'tch-1',
        gradedAt: '2026-10-12',
      },
      {
        id: 'g-hw',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-10a',
        subject: 'Physics',
        assessmentName: 'Homework Set 9',
        assessmentType: 'homework' as const,
        term: 'Term 1',
        score: 10,
        maxScore: 10,
        percentage: 100,
        letterGrade: 'A',
        gpaPoints: 4.0,
        teacherId: 'tch-1',
        gradedAt: '2026-12-01',
      },
    ];

    const match = getLatestTestTemplate({
      grades,
      classId: 'cls-10a',
      sectionSubjects: ['Urdu', 'English'],
    });
    assert.equal(match.fromPreviousTest, true);
    assert.equal(match.sourceAssessmentName, 'October Monthly');
    assert.deepEqual(match.subjects, [
      { subject: 'Mathematics', maxScore: 100 },
      { subject: 'Urdu', maxScore: 50 },
      { subject: 'English', maxScore: 75 },
    ]);

    // Section with no tests falls back to latest test from another section
    const crossSection = getLatestTestTemplate({
      grades,
      classId: 'cls-10b',
      sectionSubjects: ['Biology'],
    });
    assert.equal(crossSection.fromPreviousTest, true);
    assert.equal(crossSection.subjects.length, 3);

    // No tests anywhere falls back to section defaults at 100 marks each
    const defaults = getLatestTestTemplate({
      grades: [],
      classId: 'cls-10b',
      sectionSubjects: ['Biology', 'Chemistry'],
    });
    assert.equal(defaults.fromPreviousTest, false);
    assert.deepEqual(defaults.subjects, [
      { subject: 'Biology', maxScore: 100 },
      { subject: 'Chemistry', maxScore: 100 },
    ]);
  });

  it('saves and explicitly clears student photoUrl and photoKey on server and client optimistic state', () => {
    const { bucket, admin, store } = createFixtures();
    const validPhotoKey = `${bucket.institute.id}/students/stu-1.jpg`;

    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-1',
        fullName: 'Liam Mercer',
        classId: 'cls-10a',
        photoUrl: 'data:image/jpeg;base64,/9j/4AAQ',
        photoKey: validPhotoKey,
      })
    );
    assert.equal(bucket.students[0].photoUrl, 'data:image/jpeg;base64,/9j/4AAQ');
    assert.equal(bucket.students[0].photoKey, validPhotoKey);

    const bundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    const optimisticCleared = applyOptimisticMutation(
      bundle,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-1',
        fullName: 'Liam Mercer',
        classId: 'cls-10a',
        photoUrl: '',
        photoKey: '',
      }),
      admin.displayName
    );
    assert.equal(optimisticCleared.students.find((s) => s.id === 'stu-1')?.photoUrl, undefined);
    assert.equal(optimisticCleared.students.find((s) => s.id === 'stu-1')?.photoKey, undefined);

    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-1',
        fullName: 'Liam Mercer',
        classId: 'cls-10a',
        photoUrl: '',
        photoKey: '',
      })
    );
    assert.equal(bucket.students[0].photoUrl, undefined);
    assert.equal(bucket.students[0].photoKey, undefined);
  });
});

describe('Student & teacher overview analytics', () => {
  it('computes student attendance, subject breakdown, fee balance, and homework stats accurately', async () => {
    const { computeStudentAnalytics } = await import('../src/utils/personAnalytics.ts');
    const { bucket } = createFixtures();
    bucket.attendance = [
      { id: 'a1', instituteId: 'i1', studentId: 'stu-1', classId: 'cls-10a', date: '2026-10-01', status: 'present', markedBy: 't1', updatedAt: '2026-10-01' },
      { id: 'a2', instituteId: 'i1', studentId: 'stu-1', classId: 'cls-10a', date: '2026-10-02', status: 'late', markedBy: 't1', updatedAt: '2026-10-02' },
      { id: 'a3', instituteId: 'i1', studentId: 'stu-1', classId: 'cls-10a', date: '2026-10-03', status: 'absent', markedBy: 't1', updatedAt: '2026-10-03' },
      { id: 'a4', instituteId: 'i1', studentId: 'stu-1', classId: 'cls-10a', date: '2026-10-05', status: 'present', markedBy: 't1', updatedAt: '2026-10-05' },
    ];
    bucket.grades = [
      { id: 'g1', instituteId: 'i1', studentId: 'stu-1', classId: 'cls-10a', subject: 'Mathematics', assessmentName: 'Test 1', assessmentType: 'test', term: 'Term 1', score: 90, maxScore: 100, percentage: 90, letterGrade: 'A-', gpaPoints: 3.7, teacherId: 'tch-1', gradedAt: '2026-10-02' },
      { id: 'g2', instituteId: 'i1', studentId: 'stu-1', classId: 'cls-10a', subject: 'Urdu', assessmentName: 'Test 1', assessmentType: 'test', term: 'Term 1', score: 35, maxScore: 50, percentage: 70, letterGrade: 'C-', gpaPoints: 1.7, teacherId: 'tch-1', gradedAt: '2026-10-03' },
    ];
    bucket.homework[0].submissions['stu-1'] = { status: 'reviewed', submittedAt: '2026-10-02' };

    const stats = computeStudentAnalytics({
      student: bucket.students[0],
      attendance: bucket.attendance,
      grades: bucket.grades,
      fees: bucket.fees,
      homework: bucket.homework,
      leaveRequests: [],
    });

    assert.equal(stats.attendance.rate, 75);
    assert.equal(stats.attendance.presentDays, 2);
    assert.equal(stats.attendance.absentDays, 1);
    assert.equal(stats.academics.averagePercentage, 80);
    assert.equal(stats.academics.bestSubject?.subject, 'Mathematics');
    assert.equal(stats.academics.weakestSubject?.subject, 'Urdu');
    assert.equal(stats.fees.totalDue, 1200);
    assert.equal(stats.fees.totalPaid, 400);
    assert.equal(stats.fees.balance, 800);
    assert.equal(stats.homework.completionRate, 100);
  });

  it('computes teacher sections reached, grading average, attendance, and payroll totals accurately', async () => {
    const { computeTeacherAnalytics } = await import('../src/utils/personAnalytics.ts');
    const { bucket } = createFixtures();
    bucket.grades = [
      { id: 'g1', instituteId: 'i1', studentId: 'stu-1', classId: 'cls-10a', subject: 'Mathematics', assessmentName: 'Test 1', assessmentType: 'test', term: 'Term 1', score: 90, maxScore: 100, percentage: 90, letterGrade: 'A-', gpaPoints: 3.7, teacherId: 'tch-1', gradedAt: '2026-10-02' },
      { id: 'g2', instituteId: 'i1', studentId: 'stu-2', classId: 'cls-10a', subject: 'Mathematics', assessmentName: 'Test 1', assessmentType: 'test', term: 'Term 1', score: 70, maxScore: 100, percentage: 70, letterGrade: 'C-', gpaPoints: 1.7, teacherId: 'tch-1', gradedAt: '2026-10-02' },
    ];
    bucket.teacherAttendance = [
      { id: 'ta1', instituteId: 'i1', teacherId: 'tch-1', date: '2026-10-01', status: 'present' },
      { id: 'ta2', instituteId: 'i1', teacherId: 'tch-1', date: '2026-10-02', status: 'absent' },
    ];
    bucket.payroll = [
      { id: 'p1', instituteId: 'i1', teacherId: 'tch-1', month: '2026-09', baseSalary: 4500, allowances: 300, deductions: 150, netPay: 4650, paymentStatus: 'paid' },
      { id: 'p2', instituteId: 'i1', teacherId: 'tch-1', month: '2026-10', baseSalary: 4500, allowances: 300, deductions: 150, netPay: 4650, paymentStatus: 'pending' },
    ];

    const stats = computeTeacherAnalytics({
      teacher: bucket.teachers[0],
      classes: bucket.classes,
      students: bucket.students,
      grades: bucket.grades,
      homework: bucket.homework,
      payroll: bucket.payroll,
      teacherAttendance: bucket.teacherAttendance,
      timetable: [],
      leaveRequests: [],
    });

    assert.equal(stats.classTeacherCount, 2);
    assert.equal(stats.totalStudentsReached, 2);
    assert.equal(stats.attendance.rate, 50);
    assert.equal(stats.teaching.assessmentsGraded, 2);
    assert.equal(stats.teaching.averageGradedScore, 80);
    assert.equal(stats.payroll.monthlyNet, 4650);
    assert.equal(stats.payroll.totalPaid, 4650);
    assert.equal(stats.payroll.totalPending, 4650);
  });
});

describe('Student monthly fee prefill & persistence', () => {
  it('prefills monthly fee from the previous student in the same class and section, with invoice fallback', async () => {
    const { getPreviousStudentFee } = await import('../src/utils/studentFee.ts');
    const { bucket } = createFixtures();

    const students = [
      { ...bucket.students[0], id: 's1', classId: 'cls-10a', monthlyFee: 2500 },
      { ...bucket.students[0], id: 's2', classId: 'cls-10a', monthlyFee: 3200 },
      { ...bucket.students[0], id: 's3', classId: 'cls-9b', monthlyFee: 1800 },
      { ...bucket.students[0], id: 's4', classId: 'cls-10a', monthlyFee: undefined },
    ];

    // Most recent student with monthlyFee in cls-10a wins
    assert.equal(getPreviousStudentFee({ students, classId: 'cls-10a' }), 3200);
    // Excludes specified student when editing
    assert.equal(
      getPreviousStudentFee({ students, classId: 'cls-10a', excludeStudentId: 's2' }),
      2500
    );
    // Separate section stays isolated
    assert.equal(getPreviousStudentFee({ students, classId: 'cls-9b' }), 1800);

    // Fallback to latest fee invoice amountDue when no student in section has monthlyFee set
    const feeOnlyStudents = [
      { ...bucket.students[0], id: 's10', classId: 'cls-8c', monthlyFee: undefined },
    ];
    const fees = [
      {
        id: 'inv-1',
        instituteId: 'i1',
        studentId: 's10',
        title: 'Tuition',
        term: 'Term 1',
        amountDue: 1950,
        amountPaid: 0,
        dueDate: '2026-10-15',
        status: 'unpaid' as const,
      },
    ];
    assert.equal(
      getPreviousStudentFee({ students: feeOnlyStudents, classId: 'cls-8c', fees }),
      1950
    );
    assert.equal(
      getPreviousStudentFee({ students: feeOnlyStudents, classId: 'cls-empty', fees }),
      null
    );
  });

  it('persists, preserves when omitted, and clears monthlyFee on both server and optimistic reducer', () => {
    const { bucket, admin, store } = createFixtures();

    // Server: create with monthlyFee
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-fee-1',
        fullName: 'Amina Tariq',
        classId: 'cls-10a',
        section: 'A',
        rollNo: '03',
        monthlyFee: 3499.6,
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 'stu-fee-1')?.monthlyFee, 3500);

    // Server: omit monthlyFee preserves existing value
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-fee-1',
        fullName: 'Amina Tariq Updated',
        classId: 'cls-10a',
        section: 'A',
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 'stu-fee-1')?.monthlyFee, 3500);

    // Server: setting monthlyFee to 0 clears it to undefined
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-fee-1',
        fullName: 'Amina Tariq Updated',
        classId: 'cls-10a',
        monthlyFee: 0,
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 'stu-fee-1')?.monthlyFee, undefined);

    // Client optimistic reducer mirrors identical behavior
    const bundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    const created = applyOptimisticMutation(
      bundle,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-fee-opt',
        fullName: 'Bilal Ahmed',
        classId: 'cls-10a',
        monthlyFee: 2750,
      }),
      admin.id
    );
    assert.equal(created.students.find((s) => s.id === 'stu-fee-opt')?.monthlyFee, 2750);

    const preserved = applyOptimisticMutation(
      created,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-fee-opt',
        fullName: 'Bilal Ahmed Jr.',
        classId: 'cls-10a',
      }),
      admin.id
    );
    assert.equal(preserved.students.find((s) => s.id === 'stu-fee-opt')?.monthlyFee, 2750);

    const cleared = applyOptimisticMutation(
      preserved,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-fee-opt',
        fullName: 'Bilal Ahmed Jr.',
        classId: 'cls-10a',
        monthlyFee: 0,
      }),
      admin.id
    );
    assert.equal(cleared.students.find((s) => s.id === 'stu-fee-opt')?.monthlyFee, undefined);
  });
});

describe('Pro PDF multi-color design theme engine', () => {
  it('normalizes hex colors, mixes RGB tuples, and applies multi-color palettes cleanly', async () => {
    const {
      DEFAULT_PDF_DESIGN,
      PDF_COLOR_PALETTES,
      applyPaletteToSettings,
      hexToRgb,
      mixRgb,
      normalizeHex,
      resolveEffectivePdfDesign,
      sanitizePdfDesignSettings,
    } = await import('../src/types/pdfTheme.ts');

    assert.ok(PDF_COLOR_PALETTES.length >= 6);
    assert.equal(normalizeHex('#abc', '#000000'), '#AABBCC');
    assert.equal(normalizeHex('invalid', '#1B4332'), '#1B4332');
    assert.deepEqual(hexToRgb('#1B4332'), [27, 67, 50]);
    assert.deepEqual(mixRgb([0, 0, 0], [100, 200, 50], 0.5), [50, 100, 25]);

    const indigo = PDF_COLOR_PALETTES.find((p) => p.id === 'royal-indigo')!;
    const themed = applyPaletteToSettings(DEFAULT_PDF_DESIGN, indigo);
    assert.equal(themed.mode, 'pro');
    assert.equal(themed.primaryColor, indigo.primaryColor);
    assert.equal(themed.secondaryColor, indigo.secondaryColor);
    assert.equal(themed.accentColor, indigo.accentColor);

    // Standard mode suppresses pro-only overlays
    const std = resolveEffectivePdfDesign({
      ...themed,
      mode: 'standard',
      showWatermark: true,
      customFooterText: 'Custom',
    });
    assert.equal(std.mode, 'standard');
    assert.equal(std.showWatermark, false);
    assert.equal(std.multiColorRibbon, false);
    assert.equal(std.customFooterText, '');

    // Pro mode preserves all custom settings and sanitizes invalid enums
    const sanitized = sanitizePdfDesignSettings({
      mode: 'pro',
      layout: 'not-a-layout' as never,
      fontFamily: 'comic' as never,
      borderStyle: 'double' as never,
      primaryColor: '#0f4c5c',
      watermarkText: 'x'.repeat(80),
    });
    assert.equal(sanitized.layout, DEFAULT_PDF_DESIGN.layout);
    assert.equal(sanitized.fontFamily, DEFAULT_PDF_DESIGN.fontFamily);
    assert.equal(sanitized.borderStyle, DEFAULT_PDF_DESIGN.borderStyle);
    assert.equal(sanitized.primaryColor, '#0F4C5C');
    assert.equal(sanitized.watermarkText.length, 40);
  });
});

describe('Sunday default holidays, calendar holidays, and timetable period helpers', () => {
  it('identifies Sundays, prefers explicit holiday event labels, enumerates holiday ranges, and adds minutes cleanly', async () => {
    const {
      isSundayIso,
      getHolidayForDate,
      getHolidaysInRange,
      addMinutesToTime,
    } = await import('../src/utils/holidays.ts');

    // 2026-12-20 is a Sunday; 2026-12-21 is a Monday
    assert.equal(isSundayIso('2026-12-20'), true);
    assert.equal(isSundayIso('2026-12-21'), false);
    assert.equal(isSundayIso('not-a-date'), false);

    const events = [
      {
        id: 'ev-1',
        instituteId: 'inst-1',
        title: 'Quaid-e-Azam Day',
        date: '2026-12-25',
        category: 'holiday' as const,
        audience: 'all' as const,
        description: '',
        location: 'Campus',
        createdBy: 'Admin',
      },
      {
        id: 'ev-2',
        instituteId: 'inst-1',
        title: 'Sunday Sports Gala',
        date: '2026-12-20',
        category: 'holiday' as const,
        audience: 'all' as const,
        description: '',
        location: 'Ground',
        createdBy: 'Admin',
      },
      {
        id: 'ev-3',
        instituteId: 'inst-1',
        title: 'Math Exam',
        date: '2026-12-22',
        category: 'exam' as const,
        audience: 'all' as const,
        description: '',
        location: 'Hall',
        createdBy: 'Admin',
      },
    ];

    const sunEvent = getHolidayForDate('2026-12-20', events);
    assert.equal(sunEvent.isHoliday, true);
    assert.equal(sunEvent.source, 'event');
    assert.equal(sunEvent.label, 'Sunday Sports Gala');

    const defaultSun = getHolidayForDate('2026-12-27', events);
    assert.equal(defaultSun.isHoliday, true);
    assert.equal(defaultSun.source, 'sunday');

    const addedHoliday = getHolidayForDate('2026-12-25', events);
    assert.equal(addedHoliday.isHoliday, true);
    assert.equal(addedHoliday.label, 'Quaid-e-Azam Day');

    assert.equal(getHolidayForDate('2026-12-22', events).isHoliday, false);
    assert.equal(getHolidayForDate('2026-12-21', events).isHoliday, false);

    const range = getHolidaysInRange('2026-12-19', '2026-12-27', events);
    assert.deepEqual(
      range.map((h) => h.date),
      ['2026-12-20', '2026-12-25', '2026-12-27']
    );

    assert.equal(addMinutesToTime('08:00', 45), '08:45');
    assert.equal(addMinutesToTime('08:45', 45), '09:30');
    assert.equal(addMinutesToTime('23:30', 60), '23:59');
  });

  it('exempts Sundays and added holidays from absence streaks and rate denominator while counting holidayDays', async () => {
    const { computeStudentAttendanceSummary } = await import('../src/utils/grading.ts');

    const events = [
      {
        id: 'ev-h1',
        instituteId: 'inst-1',
        title: 'Founders Day',
        date: '2026-12-22',
        category: 'holiday' as const,
        audience: 'all' as const,
        description: '',
        location: 'Campus',
        createdBy: 'Admin',
      },
    ];

    const records = [
      {
        id: 'a1',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-1',
        date: '2026-12-19', // Sat - present
        status: 'present' as const,
        note: '',
        markedBy: 'Teacher',
        updatedAt: '2026-12-19',
      },
      {
        id: 'a2',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-1',
        date: '2026-12-20', // Sun - marked absent erroneously; must be ignored as holiday
        status: 'absent' as const,
        note: '',
        markedBy: 'Teacher',
        updatedAt: '2026-12-20',
      },
      {
        id: 'a3',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-1',
        date: '2026-12-21', // Mon - absent
        status: 'absent' as const,
        note: '',
        markedBy: 'Teacher',
        updatedAt: '2026-12-21',
      },
      {
        id: 'a4',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-1',
        date: '2026-12-22', // Tue - added holiday; marked absent erroneously; must be ignored
        status: 'absent' as const,
        note: '',
        markedBy: 'Teacher',
        updatedAt: '2026-12-22',
      },
      {
        id: 'a5',
        instituteId: 'inst-1',
        studentId: 'stu-1',
        classId: 'cls-1',
        date: '2026-12-23', // Wed - present
        status: 'present' as const,
        note: '',
        markedBy: 'Teacher',
        updatedAt: '2026-12-23',
      },
    ];

    const summary = computeStudentAttendanceSummary(records, events);
    assert.equal(summary.presentDays, 2);
    assert.equal(summary.absentDays, 1);
    assert.equal(summary.holidayDays, 2); // Sunday 2026-12-20 + Founders Day 2026-12-22
    assert.equal(summary.totalDays, 3); // 3 working days only
    assert.equal(summary.rate, 66.7);
    assert.equal(summary.consecutiveAbsences, 0);
  });
});

describe('Section Roll No prefill, +1 shifting & sorting', () => {
  it('prefills last roll + 1 per section and shifts existing students +1 on collision', async () => {
    const {
      computeRollNoShifts,
      getNextSectionRollNo,
      sortStudentsByRollNo,
    } = await import('../src/utils/rollNo.ts');

    const { bucket, admin, store } = createFixtures();
    bucket.institute.subscription = {
      planId: 'tier_100',
      studentLimit: 100,
      expiresAt: '2099-01-01T00:00:00.000Z',
      proDesignExpiresAt: null,
      smsCredits: 0,
      aiScanCredits: 0,
      updatedAt: new Date().toISOString(),
    };
    // Replace students with 30 students in cls-10a (01..30) and 2 students in cls-10b (01, 09)
    bucket.students = Array.from({ length: 30 }, (_, i) => ({
      id: `s-${i + 1}`,
      instituteId: bucket.institute.id,
      admissionNo: `ADM-${String(i + 1).padStart(3, '0')}`,
      fullName: `Student ${i + 1}`,
      classId: 'cls-10a',
      section: 'A',
      rollNo: String(i + 1).padStart(2, '0'),
      guardianName: 'Parent',
      guardianEmail: '',
      guardianPhone: '',
      bloodGroup: 'Not Set',
      dob: '2010-01-01',
      address: '',
      status: 'active' as const,
    }));
    bucket.students.push(
      {
        id: 'sb-1',
        instituteId: bucket.institute.id,
        admissionNo: 'ADM-B01',
        fullName: 'Beta One',
        classId: 'cls-10b',
        section: 'B',
        rollNo: '01',
        guardianName: 'Parent',
        guardianEmail: '',
        guardianPhone: '',
        bloodGroup: 'Not Set',
        dob: '2010-01-01',
        address: '',
        status: 'active',
      },
      {
        id: 'sb-9',
        instituteId: bucket.institute.id,
        admissionNo: 'ADM-B09',
        fullName: 'Beta Nine',
        classId: 'cls-10b',
        section: 'B',
        rollNo: '09',
        guardianName: 'Parent',
        guardianEmail: '',
        guardianPhone: '',
        bloodGroup: 'Not Set',
        dob: '2010-01-01',
        address: '',
        status: 'active',
      }
    );

    // Prefill uses last roll + 1 per section (NOT count + 1)
    assert.equal(getNextSectionRollNo({ students: bucket.students, classId: 'cls-10a' }), '31');
    assert.equal(getNextSectionRollNo({ students: bucket.students, classId: 'cls-10b' }), '10');
    assert.equal(getNextSectionRollNo({ students: bucket.students, classId: 'cls-empty' }), '01');

    // Preview inserting a new student at roll 20 into 01..30 -> shifts 20..30 (11 students)
    const preview = computeRollNoShifts({
      students: bucket.students,
      classId: 'cls-10a',
      targetRollNo: '20',
    });
    assert.equal(preview.length, 11);
    assert.equal(preview[0].previousRollNo, '20');
    assert.equal(preview[0].nextRollNo, '21');
    assert.equal(preview[10].previousRollNo, '30');
    assert.equal(preview[10].nextRollNo, '31');

    // Mirror optimistic client reducer BEFORE mutating server bucket
    const initialBundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    const optimisticAfter = applyOptimisticMutation(
      initialBundle,
      makeMutation('UPSERT_STUDENT', {
        id: 's-new-20',
        fullName: 'Inserted At Twenty',
        classId: 'cls-10a',
        section: 'A',
        rollNo: '20',
      }),
      admin.id
    );
    assert.equal(optimisticAfter.students.find((s) => s.id === 's-new-20')?.rollNo, '20');
    assert.equal(optimisticAfter.students.find((s) => s.id === 's-20')?.rollNo, '21');
    assert.equal(optimisticAfter.students.find((s) => s.id === 's-21')?.rollNo, '22');
    assert.equal(optimisticAfter.students.find((s) => s.id === 's-30')?.rollNo, '31');
    assert.equal(optimisticAfter.students.find((s) => s.id === 'sb-9')?.rollNo, '09'); // untouched

    // Server mutation produces identical sorted roll numbers
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 's-new-20',
        fullName: 'Inserted At Twenty',
        classId: 'cls-10a',
        section: 'A',
        rollNo: '20',
      })
    );
    const sorted10a = bucket.students
      .filter((s) => s.classId === 'cls-10a')
      .sort(sortStudentsByRollNo);
    assert.equal(sorted10a.length, 31);
    assert.equal(sorted10a[18].id, 's-19');
    assert.equal(sorted10a[18].rollNo, '19');
    assert.equal(sorted10a[19].id, 's-new-20');
    assert.equal(sorted10a[19].rollNo, '20');
    assert.equal(sorted10a[20].id, 's-20');
    assert.equal(sorted10a[20].rollNo, '21');
    assert.equal(sorted10a[30].id, 's-30');
    assert.equal(sorted10a[30].rollNo, '31');

    // Editing an existing student with unchanged roll 20 causes zero shifts
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 's-new-20',
        fullName: 'Inserted At Twenty Edited',
        classId: 'cls-10a',
        rollNo: '20',
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 's-20')?.rollNo, '21');
    assert.equal(bucket.students.find((s) => s.id === 's-30')?.rollNo, '31');

    // Moving existing student from roll 25 -> roll 20 shifts 20..24 up to 21..25 without bumping 26..31
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 's-24', // currently roll 25 after previous shift
        fullName: 'Moved To Twenty',
        classId: 'cls-10a',
        rollNo: '20',
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 's-24')?.rollNo, '20');
    assert.equal(bucket.students.find((s) => s.id === 's-new-20')?.rollNo, '21');
    assert.equal(bucket.students.find((s) => s.id === 's-20')?.rollNo, '22');
    assert.equal(bucket.students.find((s) => s.id === 's-23')?.rollNo, '25');
    assert.equal(bucket.students.find((s) => s.id === 's-25')?.rollNo, '26'); // unchanged
    assert.equal(bucket.students.find((s) => s.id === 's-30')?.rollNo, '31'); // unchanged
  });

  it('rejects skipped roll numbers, enforces 01 for empty sections, shifts down on reorder, and groups by section', async () => {
    const {
      groupStudentsBySection,
      validateSectionRollNo,
    } = await import('../src/utils/rollNo.ts');

    const { store, bucket, admin } = createFixtures();
    bucket.institute.subscription = {
      planId: 'tier_100',
      studentLimit: 100,
      expiresAt: '2099-01-01T00:00:00.000Z',
      proDesignExpiresAt: null,
      smsCredits: 0,
      aiScanCredits: 0,
      updatedAt: new Date().toISOString(),
    };
    bucket.classes = [
      { id: 'cls-10b', instituteId: bucket.institute.id, name: 'Grade 10 - B', gradeLevel: 'Grade 10', section: 'B', classTeacherId: '', room: '102', subjects: [], academicYear: '2026-2027' },
      { id: 'cls-9a', instituteId: bucket.institute.id, name: 'Grade 9 - A', gradeLevel: 'Grade 9', section: 'A', classTeacherId: '', room: '91', subjects: [], academicYear: '2026-2027' },
      { id: 'cls-10a', instituteId: bucket.institute.id, name: 'Grade 10 - A', gradeLevel: 'Grade 10', section: 'A', classTeacherId: '', room: '101', subjects: [], academicYear: '2026-2027' },
      { id: 'cls-empty', instituteId: bucket.institute.id, name: 'Grade 8 - A', gradeLevel: 'Grade 8', section: 'A', classTeacherId: '', room: '81', subjects: [], academicYear: '2026-2027' },
    ];
    bucket.students = Array.from({ length: 30 }, (_, i) => ({
      id: `s-${i + 1}`,
      instituteId: bucket.institute.id,
      admissionNo: `ADM-${100 + i + 1}`,
      fullName: `Student ${i + 1}`,
      classId: 'cls-10a',
      section: 'A',
      rollNo: String(i + 1).padStart(2, '0'),
      guardianName: 'Parent',
      guardianEmail: '',
      guardianPhone: `0300000${String(i + 1).padStart(4, '0')}`,
      bloodGroup: 'Not Set',
      dob: '2010-01-01',
      address: '',
      status: 'active',
    }));
    bucket.students.push(
      {
        id: 'sb-1',
        instituteId: bucket.institute.id,
        admissionNo: 'ADM-201',
        fullName: 'Sec B Student',
        classId: 'cls-10b',
        section: 'B',
        rollNo: '01',
        guardianName: 'Parent',
        guardianEmail: '',
        guardianPhone: '03001112222',
        bloodGroup: 'Not Set',
        dob: '2010-01-01',
        address: '',
        status: 'active',
      },
      {
        id: 's9-1',
        instituteId: bucket.institute.id,
        admissionNo: 'ADM-301',
        fullName: 'Grade 9 Student',
        classId: 'cls-9a',
        section: 'A',
        rollNo: '01',
        guardianName: 'Parent',
        guardianEmail: '',
        guardianPhone: '03002223333',
        bloodGroup: 'Not Set',
        dob: '2011-01-01',
        address: '',
        status: 'active',
      }
    );

    // Last roll is 30 -> cannot add 32 (missing 31)
    const skipCheck = validateSectionRollNo({
      students: bucket.students,
      classId: 'cls-10a',
      targetRollNo: '32',
    });
    assert.equal(skipCheck.valid, false);
    assert.match(skipCheck.error || '', /31/);

    // Last roll is 30 -> adding 31 is valid
    const nextCheck = validateSectionRollNo({
      students: bucket.students,
      classId: 'cls-10a',
      targetRollNo: '31',
    });
    assert.equal(nextCheck.valid, true);
    assert.equal(nextCheck.normalizedRollNo, '31');

    // Server mutation rejects roll 32
    assert.throws(() => {
      applyInstituteMutation(
        bucket,
        admin,
        makeMutation('UPSERT_STUDENT', {
          id: 's-skip',
          fullName: 'Skipper',
          classId: 'cls-10a',
          section: 'A',
          rollNo: '32',
        })
      );
    }, /31/);

    // Optimistic client reducer rejects roll 32
    const initialBundle: InstituteBundle = buildRoleScopedBundle(bucket, admin, false, store);
    assert.throws(() => {
      applyOptimisticMutation(
        initialBundle,
        makeMutation('UPSERT_STUDENT', {
          id: 's-skip',
          fullName: 'Skipper',
          classId: 'cls-10a',
          section: 'A',
          rollNo: '32',
        }),
        admin.id
      );
    }, /31/);

    // Empty section rejects roll 02, accepts 01
    const emptySkip = validateSectionRollNo({
      students: bucket.students,
      classId: 'cls-empty',
      targetRollNo: '02',
    });
    assert.equal(emptySkip.valid, false);
    assert.match(emptySkip.error || '', /01/);

    // Editing student 20 in 01..30 to jump to 31 is rejected
    const editJump = validateSectionRollNo({
      students: bucket.students,
      classId: 'cls-10a',
      targetRollNo: '31',
      excludeStudentId: 's-20',
    });
    assert.equal(editJump.valid, false);

    // Moving existing student 20 -> 25 shifts 21..25 down to 20..24 (zero gaps)
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_STUDENT', {
        id: 's-20',
        fullName: 'Student 20',
        classId: 'cls-10a',
        rollNo: '25',
      })
    );
    assert.equal(bucket.students.find((s) => s.id === 's-20')?.rollNo, '25');
    assert.equal(bucket.students.find((s) => s.id === 's-21')?.rollNo, '20');
    assert.equal(bucket.students.find((s) => s.id === 's-25')?.rollNo, '24');
    assert.equal(bucket.students.find((s) => s.id === 's-26')?.rollNo, '26');
    assert.equal(bucket.students.find((s) => s.id === 's-30')?.rollNo, '30');

    // groupStudentsBySection orders Grade 9 A -> Grade 10 A -> Grade 10 B with zero gaps
    const groups = groupStudentsBySection(bucket.students, bucket.classes);
    assert.deepEqual(
      groups.map((g) => g.classId),
      ['cls-9a', 'cls-10a', 'cls-10b']
    );
    assert.equal(groups[1].lastRollNo, '30');
    assert.deepEqual(groups[1].missingRolls, []);
    assert.equal(groups[1].students[19].rollNo, '20');
    assert.equal(groups[1].students[19].id, 's-21');
    assert.equal(groups[1].students[24].rollNo, '25');
    assert.equal(groups[1].students[24].id, 's-20');
  });
});

describe('Teacher RBAC: payroll restricted, class-scoped fees & student management', () => {
  it('hides payroll from teachers, blocks UPSERT_PAYROLL, and scopes fees and students strictly to assigned classes', async () => {
    const { getTeacherAssignedClassIds } = await import('../src/utils/teacherScope.ts');
    const { bucket, admin, teacher, store } = createFixtures();

    // Add a second class owned by a different teacher (tch-2)
    bucket.teachers.push({
      id: 'tch-2',
      instituteId: bucket.institute.id,
      employeeNo: 'FAC-102',
      fullName: 'Tariq Mahmood',
      email: 'tariq@edunex.edu',
      phone: '+15550099',
      department: 'Sciences',
      subjects: ['Physics'],
      baseSalary: 4200,
      allowances: 0,
      deductions: 0,
      status: 'active',
    });
    bucket.classes.push({
      id: 'cls-9a',
      instituteId: bucket.institute.id,
      name: 'Grade 9 - Section A',
      gradeLevel: 'Grade 9',
      section: 'A',
      classTeacherId: 'tch-2',
      room: 'Room 901',
      subjects: ['Physics'],
      academicYear: '2026–2027',
    });
    bucket.students.push({
      id: 'stu-other',
      instituteId: bucket.institute.id,
      admissionNo: 'ADM-901',
      fullName: 'Other Class Student',
      classId: 'cls-9a',
      section: 'A',
      rollNo: '01',
      phone: '+15550901',
      guardianName: 'Other Parent',
      guardianEmail: '',
      guardianPhone: '+15550902',
      bloodGroup: 'Not Set',
      dob: '2011-01-01',
      address: '',
      status: 'active',
    });
    bucket.fees.push({
      id: 'fee-other',
      instituteId: bucket.institute.id,
      studentId: 'stu-other',
      classId: 'cls-9a',
      title: 'Term 1 Tuition',
      term: 'Term 1',
      amountDue: 1000,
      amountPaid: 0,
      dueDate: '2026-09-30',
      status: 'unpaid',
    });
    bucket.payroll.push({
      id: 'pay-tch-1',
      instituteId: bucket.institute.id,
      teacherId: 'tch-1',
      month: '2026-09',
      baseSalary: 4500,
      allowances: 300,
      deductions: 150,
      netPay: 4650,
      paymentStatus: 'paid',
    });

    // Teacher scope resolves to cls-10a and cls-10b (where tch-1 is classTeacherId), NOT cls-9a
    assert.deepEqual(
      getTeacherAssignedClassIds({
        teacherId: 'tch-1',
        classes: bucket.classes,
        timetable: bucket.timetable,
        subjects: bucket.subjects,
      }).sort(),
      ['cls-10a', 'cls-10b']
    );

    // Teacher bundle hides payroll and excludes other classes' students and fees
    const teacherBundle = buildRoleScopedBundle(bucket, teacher, false, store);
    assert.deepEqual(teacherBundle.payroll, []);
    assert.deepEqual(
      teacherBundle.students.map((s) => s.id).sort(),
      ['stu-1', 'stu-2']
    );
    assert.deepEqual(
      teacherBundle.fees.map((f) => f.id).sort(),
      ['fee-1', 'fee-2']
    );

    // Admin bundle retains full payroll, students, and fees
    const adminBundle = buildRoleScopedBundle(bucket, admin, false, store);
    assert.equal(adminBundle.payroll.length, 1);
    assert.equal(adminBundle.students.length, 3);
    assert.equal(adminBundle.fees.length, 3);

    // Teacher CANNOT run UPSERT_PAYROLL
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('UPSERT_PAYROLL', {
            teacherId: 'tch-1',
            month: '2026-10',
            baseSalary: 5000,
          })
        ),
      /Administrator privileges required/
    );

    // Teacher CAN issue fee invoice for their own class student (auto-attaches classId)
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('UPSERT_FEE', {
        id: 'fee-t-new',
        studentId: 'stu-1',
        title: 'Lab Fee',
        term: 'Term 2',
        amountDue: 500,
        amountPaid: 0,
        dueDate: '2026-10-15',
      })
    );
    const createdFee = bucket.fees.find((f) => f.id === 'fee-t-new');
    assert.ok(createdFee);
    assert.equal(createdFee.classId, 'cls-10a');

    // Teacher CAN record payment on their own class student's invoice
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('RECORD_FEE_PAYMENT', {
        invoiceId: 'fee-t-new',
        paymentAmount: 250,
        paymentMethod: 'Cash',
      })
    );
    assert.equal(bucket.fees.find((f) => f.id === 'fee-t-new')?.amountPaid, 250);
    assert.equal(bucket.fees.find((f) => f.id === 'fee-t-new')?.status, 'partial');

    // Teacher CANNOT issue, edit, or record payment on another class student's fee
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('UPSERT_FEE', {
            id: 'fee-cross',
            studentId: 'stu-other',
            title: 'Unauthorized Fee',
            amountDue: 500,
          })
        ),
      /assigned class/
    );
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('RECORD_FEE_PAYMENT', {
            invoiceId: 'fee-other',
            paymentAmount: 100,
            paymentMethod: 'Cash',
          })
        ),
      /assigned class/
    );

    // Teacher CAN add, edit, and remove a student in their own class
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-t-added',
        fullName: 'Sara Khan',
        classId: 'cls-10a',
        rollNo: '03',
      })
    );
    assert.ok(bucket.students.some((s) => s.id === 'stu-t-added'));

    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('UPSERT_STUDENT', {
        id: 'stu-t-added',
        fullName: 'Sara Khan Updated',
        classId: 'cls-10a',
        rollNo: '03',
      })
    );
    assert.equal(
      bucket.students.find((s) => s.id === 'stu-t-added')?.fullName,
      'Sara Khan Updated'
    );

    // Teacher CANNOT add into, edit, or delete a student in another class
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('UPSERT_STUDENT', {
            id: 'stu-unauth',
            fullName: 'Cross Class Kid',
            classId: 'cls-9a',
            rollNo: '02',
          })
        ),
      /assigned class/
    );
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('UPSERT_STUDENT', {
            id: 'stu-other',
            fullName: 'Hijacked',
            classId: 'cls-10a',
            rollNo: '04',
          })
        ),
      /assigned class/
    );
    assert.throws(
      () =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('DELETE_STUDENT', { id: 'stu-other' })
        ),
      /assigned class/
    );

    // Teacher CAN remove their own class student
    applyInstituteMutation(
      bucket,
      teacher,
      makeMutation('DELETE_STUDENT', { id: 'stu-t-added' })
    );
    assert.equal(bucket.students.some((s) => s.id === 'stu-t-added'), false);
  });

  it('falls back to timetable and subject assignments when teacher has no classTeacherId sections', async () => {
    const { getTeacherAssignedClassIds } = await import('../src/utils/teacherScope.ts');
    const { bucket } = createFixtures();
    const fallbackClasses = getTeacherAssignedClassIds({
      teacherId: 'tch-sub',
      classes: bucket.classes,
      timetable: [
        {
          id: 'tt-1',
          instituteId: bucket.institute.id,
          classId: 'cls-10b',
          dayOfWeek: 'Mon',
          periodNumber: 1,
          startTime: '08:30',
          endTime: '09:15',
          subject: 'Urdu',
          teacherId: 'tch-sub',
        },
      ],
      subjects: [
        {
          id: 'sub-1',
          instituteId: bucket.institute.id,
          code: 'ENG-10',
          name: 'English',
          department: 'Languages',
          description: '',
          credits: 3,
          weeklyPeriods: 4,
          passingScore: 50,
          maxScore: 100,
          teacherIds: ['tch-sub'],
          classIds: ['cls-10a'],
          status: 'active',
          createdAt: '2026-09-01',
        },
      ],
    });
    assert.deepEqual(fallbackClasses.sort(), ['cls-10a', 'cls-10b']);
  });
});

describe('Timetable multi-day edit and period defaults', () => {
  it('keeps edited slotId on its original day when adding extra days and avoids overwriting other days', async () => {
    const { buildTimetableUpserts, sortWeekdays } = await import('../src/utils/timetable.ts');
    const existingSlots = [
      {
        id: 'tt-wed-p2',
        instituteId: 'inst-1',
        classId: 'cls-1',
        dayOfWeek: 'Wed' as const,
        periodNumber: 2,
        startTime: '09:15',
        endTime: '10:00',
        subject: 'English',
      },
      {
        id: 'tt-tue-p2',
        instituteId: 'inst-1',
        classId: 'cls-1',
        dayOfWeek: 'Tue' as const,
        periodNumber: 2,
        startTime: '09:15',
        endTime: '10:00',
        subject: 'Urdu',
      },
    ];

    const upserts = buildTimetableUpserts({
      existingSlots,
      classId: 'cls-1',
      selectedDays: sortWeekdays(['Wed', 'Mon', 'Tue']),
      fallbackDay: 'Wed',
      idSeed: 12345,
      rows: [
        {
          key: 'tt-wed-p2',
          slotId: 'tt-wed-p2',
          periodNumber: '2',
          startTime: '09:15',
          endTime: '10:00',
          subject: 'Mathematics',
          teacherId: 'tch-1',
          room: '101',
        },
      ],
    });

    assert.equal(upserts.length, 3);
    assert.deepEqual(
      upserts.map((u) => u.dayOfWeek),
      ['Mon', 'Tue', 'Wed']
    );
    assert.equal(upserts.find((u) => u.dayOfWeek === 'Wed')?.id, 'tt-wed-p2');
    assert.equal(upserts.find((u) => u.dayOfWeek === 'Tue')?.id, 'tt-tue-p2');
    const monId = upserts.find((u) => u.dayOfWeek === 'Mon')?.id;
    assert.ok(monId && monId !== 'tt-wed-p2' && monId !== 'tt-tue-p2');

    const { bucket, admin, store } = createFixtures();
    let bundle = buildRoleScopedBundle(bucket, admin, false, store);
    for (const slot of upserts) {
      bundle = applyOptimisticMutation(
        bundle,
        makeMutation('UPSERT_TIMETABLE_SLOT', slot as Record<string, unknown>),
        admin.displayName
      );
    }
    assert.deepEqual(
      bundle.timetable.map((s) => s.dayOfWeek).sort(),
      ['Mon', 'Tue', 'Wed']
    );
  });

  it('moves an edited slotId when the original day is unchecked and computes per-class next period defaults', async () => {
    const { buildTimetableUpserts, getNextPeriodDefaults } = await import('../src/utils/timetable.ts');
    const { addMinutesToTime } = await import('../src/utils/holidays.ts');

    const existingSlots = [
      {
        id: 'tt-mon-p1',
        instituteId: 'inst-1',
        classId: 'cls-1',
        dayOfWeek: 'Mon' as const,
        periodNumber: 1,
        startTime: '08:30',
        endTime: '09:15',
        subject: 'Urdu',
      },
      {
        id: 'tt-other-p1',
        instituteId: 'inst-1',
        classId: 'cls-2',
        dayOfWeek: 'Mon' as const,
        periodNumber: 1,
        startTime: '08:30',
        endTime: '09:15',
        subject: 'Science',
      },
    ];

    const moved = buildTimetableUpserts({
      existingSlots,
      classId: 'cls-1',
      selectedDays: ['Thu'],
      fallbackDay: 'Mon',
      rows: [
        {
          key: 'tt-mon-p1',
          slotId: 'tt-mon-p1',
          periodNumber: '1',
          startTime: '08:30',
          endTime: '09:15',
          subject: 'Urdu',
          teacherId: '',
          room: '201',
        },
      ],
    });
    assert.equal(moved.length, 1);
    assert.equal(moved[0].id, 'tt-mon-p1');
    assert.equal(moved[0].dayOfWeek, 'Thu');

    const defaults = getNextPeriodDefaults({
      timetable: existingSlots,
      classId: 'cls-1',
      dayOfWeek: 'Mon',
      addMinutes: addMinutesToTime,
    });
    assert.equal(defaults.periodNumber, 2);
    assert.equal(defaults.startTime, '09:15');
    assert.equal(defaults.endTime, '10:00');
  });
});


