import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { applyInstituteMutation, buildRoleScopedBundle } from '../server/mutations.ts';
import type { InstituteDataBucket, PersistedStore, StoredUser } from '../server/seedData.ts';
import { applyOptimisticMutation } from '../src/services/offlineSync.ts';
import type { PendingSyncMutation } from '../src/types/school.ts';
import { getSavedDefaultFeeForClass, resolveStudentFeePrefill } from '../src/utils/studentFee.ts';
import { getTeacherInchargeClassIds, isTeacherClassIncharge } from '../src/utils/teacherScope.ts';
import { formatDisplayRollNumber } from '../src/services/pdfGenerator.ts';

function makeMutation(
  type: PendingSyncMutation['type'],
  payload: Record<string, unknown>
): PendingSyncMutation {
  return {
    mutationId: `m-${Math.random().toString(36).slice(2, 8)}`,
    type,
    payload,
    queuedAt: new Date().toISOString(),
  };
}

function makeFixtures() {
  const instituteId = 'inst-perm-1';
  const admin: StoredUser = {
    id: 'usr-admin',
    instituteId,
    displayName: 'Principal',
    email: 'admin@school.edu',
    phone: '+923001111111',
    passwordHash: 'salt:hash',
    role: 'admin',
    linkedStudentIds: [],
  };
  const inchargeTeacher: StoredUser = {
    id: 'usr-tch-incharge',
    instituteId,
    displayName: 'Ayesha',
    email: 'ayesha@school.edu',
    phone: '+923002222222',
    passwordHash: 'salt:hash',
    role: 'teacher',
    linkedStudentIds: [],
    teacherId: 'tch-incharge',
  };
  const subjectTeacher: StoredUser = {
    id: 'usr-tch-subj',
    instituteId,
    displayName: 'Bilal',
    email: 'bilal@school.edu',
    phone: '+923003333333',
    passwordHash: 'salt:hash',
    role: 'teacher',
    linkedStudentIds: [],
    teacherId: 'tch-subj',
  };

  const bucket: InstituteDataBucket = {
    institute: {
      id: instituteId,
      name: 'EduNex Academy',
      instituteType: 'School',
      code: 'EDX-1',
      tagline: '',
      address: '',
      phone: '',
      email: '',
      academicYear: '2026-2027',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    classes: [
      {
        id: 'cls-5a',
        instituteId,
        name: 'Class 5 - A',
        gradeLevel: 'Class 5',
        section: 'A',
        classTeacherId: 'tch-incharge',
        room: '101',
        subjects: ['English', 'Urdu'],
        academicYear: '2026-2027',
      },
      {
        id: 'cls-6a',
        instituteId,
        name: 'Class 6 - A',
        gradeLevel: 'Class 6',
        section: 'A',
        classTeacherId: '',
        room: '102',
        subjects: ['Math', 'Science'],
        academicYear: '2026-2027',
      },
    ],
    subjects: [],
    teachers: [
      {
        id: 'tch-incharge',
        instituteId,
        employeeNo: 'EMP-1',
        fullName: 'Ayesha',
        email: 'ayesha@school.edu',
        phone: '+923002222222',
        department: 'Primary',
        subjects: ['English'],
        baseSalary: 50000,
        allowances: 0,
        deductions: 0,
        status: 'active',
      },
      {
        id: 'tch-subj',
        instituteId,
        employeeNo: 'EMP-2',
        fullName: 'Bilal',
        email: 'bilal@school.edu',
        phone: '+923003333333',
        department: 'Science',
        subjects: ['Math'],
        baseSalary: 50000,
        allowances: 0,
        deductions: 0,
        status: 'active',
      },
    ],
    students: [
      {
        id: 'stu-5a-1',
        instituteId,
        admissionNo: 'ADM-1',
        rollNo: '01',
        fullName: 'Zain',
        phone: '+923004444444',
        classId: 'cls-5a',
        section: 'A',
        guardianName: 'Father 1',
        guardianPhone: '+923004444444',
        guardianEmail: '',
        bloodGroup: 'Not Set',
        dob: '2015-01-01',
        address: '',
        monthlyFee: 1800,
        status: 'active',
      },
      {
        id: 'stu-6a-1',
        instituteId,
        admissionNo: 'ADM-2',
        rollNo: '01',
        fullName: 'Hina',
        phone: '+923005555555',
        classId: 'cls-6a',
        section: 'A',
        guardianName: 'Father 2',
        guardianPhone: '+923005555555',
        guardianEmail: '',
        bloodGroup: 'Not Set',
        dob: '2014-01-01',
        address: '',
        monthlyFee: 2100,
        status: 'active',
      },
    ],
    attendance: [],
    grades: [],
    homework: [],
    fees: [
      {
        id: 'fee-5a-1',
        instituteId,
        studentId: 'stu-5a-1',
        classId: 'cls-5a',
        title: 'Tuition',
        term: 'Sept 2026',
        amountDue: 1800,
        amountPaid: 0,
        dueDate: '2026-09-30',
        status: 'unpaid',
      },
      {
        id: 'fee-6a-1',
        instituteId,
        studentId: 'stu-6a-1',
        classId: 'cls-6a',
        title: 'Tuition',
        term: 'Sept 2026',
        amountDue: 2100,
        amountPaid: 0,
        dueDate: '2026-09-30',
        status: 'unpaid',
      },
    ],
    payroll: [],
    teacherAttendance: [],
    timetable: [],
    leaveRequests: [],
    calendarEvents: [
      {
        id: 'evt-1',
        instituteId,
        title: 'Sports Day',
        date: '2026-10-15',
        category: 'event',
        audience: 'all',
        location: 'Ground',
        description: '',
      },
    ],
    announcements: [],
    processedMutationIds: [],
  };

  const store: PersistedStore = {
    schemaVersion: 3,
    users: [admin, inchargeTeacher, subjectTeacher],
    institutes: { [instituteId]: bucket },
  };

  return { bucket, admin, inchargeTeacher, subjectTeacher, store };
}

describe('Saved class default fees', () => {
  test('saves classDefaultFees on institute and prefers configured fee over previous student fee', () => {
    const { bucket, admin, store } = makeFixtures();

    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPDATE_INSTITUTE', {
        classDefaultFees: { 'Class 5': 2750, 'Class 6': -50 },
      })
    );

    assert.deepEqual(bucket.institute.classDefaultFees, { 'class 5': 2750 });
    assert.equal(getSavedDefaultFeeForClass({ institute: bucket.institute, gradeLevel: 'Class 5' }), 2750);

    const prefill = resolveStudentFeePrefill({
      classId: 'cls-5a',
      gradeLevel: 'Class 5',
      students: bucket.students,
      fees: bucket.fees,
      institute: bucket.institute,
      cls: bucket.classes[0],
    });
    assert.equal(prefill.amount, 2750);
    assert.equal(prefill.source, 'configured');

    // Optimistic client update mirrors server normalization
    const initial = buildRoleScopedBundle(bucket, admin, false, store);
    const updated = applyOptimisticMutation(
      initial,
      makeMutation('UPDATE_INSTITUTE', { classDefaultFees: { 'Class 6': 3200 } }),
      admin.displayName
    );
    assert.equal(updated.institute.classDefaultFees?.['class 6'], 3200);
  });
});

describe('Admin-only events and broadcasts', () => {
  test('blocks teachers from adding/deleting events or creating announcements while allowing admin', () => {
    const { bucket, admin, inchargeTeacher, subjectTeacher } = makeFixtures();

    for (const teacher of [inchargeTeacher, subjectTeacher]) {
      assert.throws(() =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('UPSERT_CALENDAR_EVENT', { title: 'Party', date: '2026-11-01', category: 'event' })
        )
      );
      assert.throws(() =>
        applyInstituteMutation(bucket, teacher, makeMutation('DELETE_CALENDAR_EVENT', { id: 'evt-1' }))
      );
      assert.throws(() =>
        applyInstituteMutation(
          bucket,
          teacher,
          makeMutation('CREATE_ANNOUNCEMENT', { title: 'Notice', body: 'Hello' })
        )
      );
    }

    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_CALENDAR_EVENT', { id: 'evt-2', title: 'Exam Week', date: '2026-12-01', category: 'exam' })
    );
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('CREATE_ANNOUNCEMENT', { title: 'Term Update', body: 'Classes resume Monday.' })
    );
    applyInstituteMutation(bucket, admin, makeMutation('DELETE_CALENDAR_EVENT', { id: 'evt-1' }));

    assert.equal(bucket.calendarEvents.length, 1);
    assert.equal(bucket.calendarEvents[0].id, 'evt-2');
    assert.equal(bucket.announcements.length, 1);
  });
});

describe('Class Incharge vs other teacher scoping', () => {
  test('strictly scopes student/fee/attendance management to Class Incharge while allowing grading/homework for other teachers', () => {
    const { bucket, inchargeTeacher, subjectTeacher, store } = makeFixtures();

    assert.deepEqual(getTeacherInchargeClassIds('tch-incharge', bucket.classes), ['cls-5a']);
    assert.equal(isTeacherClassIncharge('tch-incharge', bucket.classes), true);
    assert.deepEqual(getTeacherInchargeClassIds('tch-subj', bucket.classes), []);
    assert.equal(isTeacherClassIncharge('tch-subj', bucket.classes), false);

    // Subject teacher gets empty fees/attendance but can read students for grading/homework
    const subjBundle = buildRoleScopedBundle(bucket, subjectTeacher, false, store);
    assert.equal(subjBundle.fees.length, 0);
    assert.equal(subjBundle.attendance.length, 0);
    assert.equal(subjBundle.students.length, 2);

    // Subject teacher CANNOT add/edit/delete students, manage fees, or mark student attendance
    assert.throws(() =>
      applyInstituteMutation(
        bucket,
        subjectTeacher,
        makeMutation('UPSERT_STUDENT', { fullName: 'New', classId: 'cls-5a' })
      )
    );
    assert.throws(() =>
      applyInstituteMutation(bucket, subjectTeacher, makeMutation('DELETE_STUDENT', { id: 'stu-5a-1' }))
    );
    assert.throws(() =>
      applyInstituteMutation(
        bucket,
        subjectTeacher,
        makeMutation('UPSERT_FEE', { studentId: 'stu-5a-1', classId: 'cls-5a', amountDue: 1000, title: 'Fee' })
      )
    );
    assert.throws(() =>
      applyInstituteMutation(
        bucket,
        subjectTeacher,
        makeMutation('UPSERT_ATTENDANCE', { studentId: 'stu-5a-1', classId: 'cls-5a', date: '2026-10-01', status: 'present' })
      )
    );

    // Subject teacher CAN post homework and record grades
    applyInstituteMutation(
      bucket,
      subjectTeacher,
      makeMutation('UPSERT_HOMEWORK', {
        id: 'hw-1',
        classId: 'cls-6a',
        subject: 'Math',
        title: 'Chapter 1',
        dueDate: '2026-10-05',
      })
    );
    applyInstituteMutation(
      bucket,
      subjectTeacher,
      makeMutation('UPSERT_GRADE', {
        id: 'grd-1',
        studentId: 'stu-6a-1',
        subject: 'Math',
        assessmentName: 'Quiz 1',
        score: 18,
        maxScore: 20,
      })
    );
    assert.equal(bucket.homework.length, 1);
    assert.equal(bucket.grades.length, 1);

    // Class Incharge can manage their own class only (cls-5a), NOT cls-6a
    applyInstituteMutation(
      bucket,
      inchargeTeacher,
      makeMutation('UPSERT_ATTENDANCE', { studentId: 'stu-5a-1', classId: 'cls-5a', date: '2026-10-01', status: 'present' })
    );
    assert.throws(() =>
      applyInstituteMutation(
        bucket,
        inchargeTeacher,
        makeMutation('UPSERT_ATTENDANCE', { studentId: 'stu-6a-1', classId: 'cls-6a', date: '2026-10-01', status: 'present' })
      )
    );
  });
});

describe('Teacher attendance rules', () => {
  test('teachers can add/edit only their own attendance for today; admins can add/edit past dates for any teacher', () => {
    const { bucket, admin, inchargeTeacher, subjectTeacher } = makeFixtures();
    const today = new Date().toISOString().slice(0, 10);
    const yesterdayDate = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

    // Teacher can mark and edit own attendance for today
    applyInstituteMutation(
      bucket,
      subjectTeacher,
      makeMutation('UPSERT_TEACHER_ATTENDANCE', {
        teacherId: 'tch-subj',
        date: today,
        status: 'present',
      })
    );
    applyInstituteMutation(
      bucket,
      subjectTeacher,
      makeMutation('UPSERT_TEACHER_ATTENDANCE', {
        teacherId: 'tch-subj',
        date: today,
        status: 'late',
      })
    );
    const todayRec = bucket.teacherAttendance.find((r) => r.teacherId === 'tch-subj' && r.date === today);
    assert.equal(todayRec?.status, 'late');
    assert.ok(todayRec?.markedBy);
    assert.ok(todayRec?.updatedAt);

    // Teacher CANNOT edit yesterday or another teacher
    assert.throws(() =>
      applyInstituteMutation(
        bucket,
        subjectTeacher,
        makeMutation('UPSERT_TEACHER_ATTENDANCE', {
          teacherId: 'tch-subj',
          date: yesterdayDate,
          status: 'present',
        })
      )
    );
    assert.throws(() =>
      applyInstituteMutation(
        bucket,
        subjectTeacher,
        makeMutation('UPSERT_TEACHER_ATTENDANCE', {
          teacherId: 'tch-incharge',
          date: today,
          status: 'absent',
        })
      )
    );

    // Admin CAN add/edit past dates for any teacher
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_TEACHER_ATTENDANCE', {
        teacherId: 'tch-subj',
        date: yesterdayDate,
        status: 'present',
      })
    );
    applyInstituteMutation(
      bucket,
      admin,
      makeMutation('UPSERT_TEACHER_ATTENDANCE', {
        teacherId: 'tch-subj',
        date: yesterdayDate,
        status: 'leave',
      })
    );
    const oldRec = bucket.teacherAttendance.find((r) => r.teacherId === 'tch-subj' && r.date === yesterdayDate);
    assert.equal(oldRec?.status, 'leave');
    assert.equal(inchargeTeacher.role, 'teacher');
  });
});

describe('Roll Number PDF formatting options', () => {
  test('formats roll numbers with plain, class code, custom prefix, and 2/3-digit padding', () => {
    const { bucket } = makeFixtures();
    const cls5a = bucket.classes[0];

    assert.equal(
      formatDisplayRollNumber('1', { prefixMode: 'none', digits: 2 }, cls5a),
      '01'
    );
    assert.equal(
      formatDisplayRollNumber('7', { prefixMode: 'none', digits: 3 }, cls5a),
      '007'
    );
    assert.equal(
      formatDisplayRollNumber('12', { prefixMode: 'class-code', digits: 2 }, cls5a),
      'C5A-12'
    );
    assert.equal(
      formatDisplayRollNumber('5', { prefixMode: 'custom', customPrefix: 'EXAM-', digits: 3 }, cls5a),
      'EXAM-005'
    );
    assert.equal(
      formatDisplayRollNumber('', { prefixMode: 'none', digits: 2 }, cls5a),
      '—'
    );
  });
});
