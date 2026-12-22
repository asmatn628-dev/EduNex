import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyApprovedLeaveToAttendance,
  enumerateWorkingLeaveDates,
  formatAttendanceStatusLabel,
  formatLeaveRequestStatusLabel,
  getStudentLeaveForDate,
} from '../src/utils/leaveAttendance.ts';
import type { AttendanceRecord, CalendarEvent, LeaveRequest } from '../src/types/school.ts';
import { getLocalTodayIso } from '../src/utils/holidays.ts';

test('formatAttendanceStatusLabel displays Leave for excused while keeping others readable', () => {
  assert.equal(formatAttendanceStatusLabel('excused'), 'Leave');
  assert.equal(formatAttendanceStatusLabel('leave'), 'Leave');
  assert.equal(formatAttendanceStatusLabel('present'), 'Present');
  assert.equal(formatAttendanceStatusLabel('late'), 'Late');
  assert.equal(formatAttendanceStatusLabel('absent'), 'Absent');
  assert.equal(formatAttendanceStatusLabel(null), 'Not Marked');
  assert.equal(formatAttendanceStatusLabel('unmarked', 'Unmarked'), 'Unmarked');
});

test('formatLeaveRequestStatusLabel maps pending/approved/rejected clearly', () => {
  assert.equal(formatLeaveRequestStatusLabel('pending'), 'Leave Requested');
  assert.equal(formatLeaveRequestStatusLabel('approved'), 'Leave Approved');
  assert.equal(formatLeaveRequestStatusLabel('rejected'), 'Leave Rejected');
});

test('getStudentLeaveForDate finds covering student leaves and prioritizes approved > pending > rejected', () => {
  const leaves: LeaveRequest[] = [
    {
      id: 'lv-rej',
      instituteId: 'inst-1',
      requesterRole: 'student',
      studentId: 'stu-1',
      applicantName: 'Ali',
      category: 'sick',
      startDate: '2026-12-21',
      endDate: '2026-12-23',
      reason: 'Old request',
      status: 'rejected',
      createdAt: '2026-12-20',
    },
    {
      id: 'lv-pen',
      instituteId: 'inst-1',
      requesterRole: 'student',
      studentId: 'stu-1',
      applicantName: 'Ali',
      category: 'family',
      startDate: '2026-12-22',
      endDate: '2026-12-24',
      reason: 'Travel',
      status: 'pending',
      createdAt: '2026-12-20',
    },
    {
      id: 'lv-tch',
      instituteId: 'inst-1',
      requesterRole: 'teacher',
      teacherId: 'tch-1',
      applicantName: 'Sir Khan',
      category: 'sick',
      startDate: '2026-12-21',
      endDate: '2026-12-25',
      reason: 'Faculty leave',
      status: 'approved',
      createdAt: '2026-12-20',
    },
  ];

  assert.equal(getStudentLeaveForDate(leaves, 'stu-1', '2026-12-21')?.id, 'lv-rej');
  assert.equal(getStudentLeaveForDate(leaves, 'stu-1', '2026-12-22')?.id, 'lv-pen');
  assert.equal(getStudentLeaveForDate(leaves, 'stu-1', '2026-12-25'), undefined);

  const withApproved: LeaveRequest[] = [
    ...leaves,
    {
      ...leaves[1],
      id: 'lv-app',
      status: 'approved',
    },
  ];
  assert.equal(getStudentLeaveForDate(withApproved, 'stu-1', '2026-12-22')?.id, 'lv-app');
});

test('enumerateWorkingLeaveDates skips Sundays and calendar holiday events', () => {
  // 2026-12-20 is Sunday; 2026-12-22 is marked holiday event
  const events: CalendarEvent[] = [
    {
      id: 'ev-1',
      instituteId: 'inst-1',
      title: 'Winter Break',
      date: '2026-12-22',
      category: 'holiday',
      audience: 'all',
      description: '',
    },
  ];
  const dates = enumerateWorkingLeaveDates('2026-12-19', '2026-12-23', events);
  assert.deepEqual(dates, ['2026-12-19', '2026-12-21', '2026-12-23']);
});

test('applyApprovedLeaveToAttendance converts absent marks to excused (Leave) and fills unmarked working days while preserving present/late', () => {
  const events: CalendarEvent[] = [
    {
      id: 'ev-1',
      instituteId: 'inst-1',
      title: 'Holiday',
      date: '2026-12-22',
      category: 'holiday',
      audience: 'all',
      description: '',
    },
  ];
  const existing: AttendanceRecord[] = [
    {
      id: 'att-stu-1-2026-12-19',
      instituteId: 'inst-1',
      studentId: 'stu-1',
      classId: 'cls-1',
      date: '2026-12-19',
      status: 'absent',
      markedBy: 'teacher-1',
      updatedAt: '2026-12-19T08:00:00Z',
    },
    {
      id: 'att-stu-1-2026-12-21',
      instituteId: 'inst-1',
      studentId: 'stu-1',
      classId: 'cls-1',
      date: '2026-12-21',
      status: 'present',
      markedBy: 'teacher-1',
      updatedAt: '2026-12-21T08:00:00Z',
    },
  ];
  const approvedLeave: LeaveRequest = {
    id: 'lv-1',
    instituteId: 'inst-1',
    requesterRole: 'student',
    studentId: 'stu-1',
    applicantName: 'Ali',
    category: 'sick',
    startDate: '2026-12-19',
    endDate: '2026-12-23',
    reason: 'Fever',
    status: 'approved',
    createdAt: '2026-12-19',
  };

  const result = applyApprovedLeaveToAttendance({
    attendance: existing,
    leave: approvedLeave,
    students: [{ id: 'stu-1', classId: 'cls-1' }],
    instituteId: 'inst-1',
    markedBy: 'Principal',
    calendarEvents: events,
    nowIso: '2026-12-21T10:00:00Z',
  });

  // Dec 19: absent -> excused (Leave)
  assert.equal(result.attendance.find((a) => a.date === '2026-12-19')?.status, 'excused');
  // Dec 20 (Sunday) & Dec 22 (Holiday): not created
  assert.equal(result.attendance.find((a) => a.date === '2026-12-20'), undefined);
  assert.equal(result.attendance.find((a) => a.date === '2026-12-22'), undefined);
  // Dec 21: present stays present
  assert.equal(result.attendance.find((a) => a.date === '2026-12-21')?.status, 'present');
  // Dec 23: unmarked -> created as excused (Leave)
  const dec23 = result.attendance.find((a) => a.date === '2026-12-23');
  assert.equal(dec23?.status, 'excused');
  assert.equal(dec23?.note, 'Approved leave: Fever');
  assert.equal(result.changedRecords.length, 2);
});

test('getLocalTodayIso returns local calendar YYYY-MM-DD rather than UTC-shifted ISO date', () => {
  const sample = new Date(2026, 11, 21, 23, 45, 0); // Dec 21, 2026 23:45 local time
  assert.equal(getLocalTodayIso(sample), '2026-12-21');
  const early = new Date(2026, 0, 5, 0, 15, 0); // Jan 5, 2026 00:15 local time
  assert.equal(getLocalTodayIso(early), '2026-01-05');
});
