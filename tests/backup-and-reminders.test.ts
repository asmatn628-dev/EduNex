import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { InstituteBundle } from '../src/types/school.ts';
import {
  buildBackupFilename,
  buildInstituteBackupPayload,
  slugifyFilenamePart,
} from '../src/utils/backupExport.ts';
import {
  buildAbsenceReminderQueue,
  buildFeeReminderQueue,
  buildReminderDigestText,
  filterActionableReminders,
} from '../src/utils/reminders.ts';

const sampleBundle: InstituteBundle = {
  institute: {
    id: 'inst-1',
    name: 'Oakridge Academy',
    instituteType: 'School',
    code: 'OAK-01',
    tagline: 'Excellence',
    address: 'Main Blvd',
    phone: '03001234567',
    email: 'admin@oakridge.edu',
    academicYear: '2026-2027',
    logoUrl: '',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
  classes: [
    {
      id: 'cls-1',
      instituteId: 'inst-1',
      name: 'Grade 8 - A',
      gradeLevel: '8',
      section: 'A',
      classTeacherId: 'tch-1',
      room: '101',
      subjects: ['Math', 'English'],
      academicYear: '2026-2027',
    },
  ],
  subjects: [],
  timetable: [],
  students: [
    {
      id: 'stu-1',
      instituteId: 'inst-1',
      admissionNo: 'A-101',
      rollNo: '01',
      fullName: 'Ali Khan',
      classId: 'cls-1',
      section: 'A',
      guardianName: 'Tariq Khan',
      guardianEmail: '',
      guardianPhone: '03001112222',
      phone: '',
      bloodGroup: 'Not Set',
      dob: '2012-01-01',
      address: 'Main Blvd',
      status: 'active',
    },
    {
      id: 'stu-2',
      instituteId: 'inst-1',
      admissionNo: 'A-102',
      rollNo: '02',
      fullName: 'Zara Ahmed',
      classId: 'cls-1',
      section: 'A',
      guardianName: 'Imran Ahmed',
      guardianEmail: '',
      guardianPhone: '',
      phone: '',
      bloodGroup: 'Not Set',
      dob: '2012-02-02',
      address: 'Main Blvd',
      status: 'active',
    },
  ],
  teachers: [],
  attendance: [
    {
      id: 'att-1',
      instituteId: 'inst-1',
      studentId: 'stu-1',
      classId: 'cls-1',
      date: '2026-12-21',
      status: 'absent',
      markedBy: 'admin-1',
      updatedAt: '2026-12-21T08:00:00.000Z',
    },
    {
      id: 'att-2',
      instituteId: 'inst-1',
      studentId: 'stu-2',
      classId: 'cls-1',
      date: '2026-12-21',
      status: 'present',
      markedBy: 'admin-1',
      updatedAt: '2026-12-21T08:00:00.000Z',
    },
  ],
  leaveRequests: [],
  grades: [],
  classTests: [],
  homework: [],
  fees: [
    {
      id: 'fee-paid',
      instituteId: 'inst-1',
      studentId: 'stu-1',
      classId: 'cls-1',
      title: 'Term 1 Fee',
      term: 'Term 1',
      amountDue: 1000,
      amountPaid: 1000,
      dueDate: '2026-10-01',
      status: 'paid',
    },
    {
      id: 'fee-unpaid',
      instituteId: 'inst-1',
      studentId: 'stu-2',
      classId: 'cls-1',
      title: 'Term 2 Fee',
      term: 'Term 2',
      amountDue: 1200,
      amountPaid: 200,
      dueDate: '2026-12-30',
      status: 'partial',
    },
    {
      id: 'fee-overdue',
      instituteId: 'inst-1',
      studentId: 'stu-1',
      classId: 'cls-1',
      title: 'Term 2 Tuition',
      term: 'Term 2',
      amountDue: 1500,
      amountPaid: 0,
      dueDate: '2026-12-01',
      status: 'overdue',
    },
  ],
  payroll: [],
  teacherAttendance: [],
  calendarEvents: [],
  announcements: [],
  r2Configured: false,
  lastSyncedAt: '2026-12-21T08:00:00.000Z',
};

describe('Backup export helpers', () => {
  it('slugifies names and builds deterministic JSON backup filenames', () => {
    assert.equal(slugifyFilenamePart('Oakridge Academy / Main'), 'oakridge-academy-main');
    assert.equal(
      buildBackupFilename('Oakridge Academy', 'full backup', 'json', '2026-12-21T10:00:00.000Z'),
      'oakridge-academy-full-backup-2026-12-21.json'
    );
  });

  it('builds a full institute backup payload with accurate counts and zero auth secrets', () => {
    const payload = buildInstituteBackupPayload(sampleBundle, '2026-12-21T10:00:00.000Z');
    assert.equal(payload.schemaVersion, 1);
    assert.equal(payload.counts.students, 2);
    assert.equal(payload.counts.fees, 3);
    assert.equal(payload.counts.attendance, 2);
    assert.equal('credentialStatuses' in payload.data, false);
    assert.equal('admins' in payload.data, false);
  });
});

describe('Fee and absence reminder queue helpers', () => {
  it('prioritizes overdue fee invoices before upcoming balances and skips paid invoices', () => {
    const queue = buildFeeReminderQueue(sampleBundle, { todayIso: '2026-12-21' });
    assert.equal(queue.length, 2);
    assert.equal(queue[0].id, 'fee:fee-overdue');
    assert.match(queue[0].whatsappUrl, /^https:\/\/wa\.me\//);
    assert.equal(queue[1].id, 'fee:fee-unpaid');
    assert.equal(queue[1].whatsappUrl, '');
  });

  it('builds absence reminders only for absent students on the selected date', () => {
    const queue = buildAbsenceReminderQueue(sampleBundle, '2026-12-21');
    assert.equal(queue.length, 1);
    assert.equal(queue[0].studentId, 'stu-1');
    assert.match(queue[0].message, /Ali Khan/);
    assert.match(queue[0].badgeText, /Absent/);
  });

  it('tracks sent state, missing phone counts, and builds readable plain-text digests', () => {
    const queue = buildFeeReminderQueue(sampleBundle, { todayIso: '2026-12-21' });
    const split = filterActionableReminders(queue, new Set(['fee:fee-overdue']));
    assert.equal(split.pending.length, 1);
    assert.equal(split.sent.length, 1);
    assert.equal(split.missingPhoneCount, 1);

    const digest = buildReminderDigestText('Oakridge Academy', 'Fee Reminders', queue);
    assert.match(digest, /Oakridge Academy — Fee Reminders \(2\)/);
    assert.match(digest, /Ali Khan/);
    assert.match(digest, /No phone/);
  });
});
