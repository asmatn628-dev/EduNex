import type {
  AttendanceRecord,
  CalendarEvent,
  LeaveRequest,
  StudentRecord,
} from '../types/school.ts';
import { getHolidayForDate } from './holidays.ts';

/**
 * Formats an attendance status code for UI / PDF / CSV display.
 * Keeps stored status value `'excused'` intact for backward compatibility
 * while presenting it as `"Leave"`.
 */
export function formatAttendanceStatusLabel(
  status: string | null | undefined,
  emptyLabel = 'Not Marked'
): string {
  const clean = String(status ?? '').trim().toLowerCase();
  if (!clean) return emptyLabel;
  if (clean === 'excused' || clean === 'leave') return 'Leave';
  if (clean === 'present') return 'Present';
  if (clean === 'late') return 'Late';
  if (clean === 'absent') return 'Absent';
  if (clean === 'unmarked') return emptyLabel === 'Not Marked' ? 'Unmarked' : emptyLabel;
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

/**
 * Formats a leave request status for display on the Attendance roster.
 */
export function formatLeaveRequestStatusLabel(status: LeaveRequest['status']): string {
  if (status === 'approved') return 'Leave Approved';
  if (status === 'rejected') return 'Leave Rejected';
  return 'Leave Requested';
}

/**
 * Returns the student's most relevant leave request covering `dateIso`.
 * If multiple requests overlap on the same date, priority is:
 * approved > pending > rejected.
 */
export function getStudentLeaveForDate(
  leaveRequests: ReadonlyArray<LeaveRequest> | undefined,
  studentId: string,
  dateIso: string
): LeaveRequest | undefined {
  if (!leaveRequests || leaveRequests.length === 0 || !studentId || !dateIso) {
    return undefined;
  }
  const cleanDate = dateIso.trim().slice(0, 10);
  const matches = leaveRequests.filter(
    (lv) =>
      lv.requesterRole !== 'teacher' &&
      lv.studentId === studentId &&
      lv.startDate.slice(0, 10) <= cleanDate &&
      lv.endDate.slice(0, 10) >= cleanDate
  );
  if (matches.length === 0) return undefined;
  const rank = (s: LeaveRequest['status']) =>
    s === 'approved' ? 0 : s === 'pending' ? 1 : 2;
  return [...matches].sort((a, b) => rank(a.status) - rank(b.status))[0];
}

/**
 * Enumerates every working (non-Sunday, non-holiday) ISO date inside
 * `[startDate, endDate]`. Capped at 180 calendar days to guard against bad input.
 */
export function enumerateWorkingLeaveDates(
  startDate: string,
  endDate: string,
  calendarEvents?: ReadonlyArray<CalendarEvent>
): string[] {
  const sMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((startDate || '').trim().slice(0, 10));
  const eMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((endDate || '').trim().slice(0, 10));
  if (!sMatch || !eMatch) return [];

  const startMs = Date.UTC(Number(sMatch[1]), Number(sMatch[2]) - 1, Number(sMatch[3]));
  const endMs = Date.UTC(Number(eMatch[1]), Number(eMatch[2]) - 1, Number(eMatch[3]));
  if (endMs < startMs) return [];

  const DAY_MS = 86_400_000;
  const MAX_DAYS = 180;
  const dates: string[] = [];

  for (let ts = startMs, step = 0; ts <= endMs && step < MAX_DAYS; ts += DAY_MS, step += 1) {
    const iso = new Date(ts).toISOString().slice(0, 10);
    if (!getHolidayForDate(iso, calendarEvents).isHoliday) {
      dates.push(iso);
    }
  }

  return dates;
}

/**
 * Automatically applies an approved student leave request across all requested
 * working days in `[leave.startDate, leave.endDate]`:
 * - Any existing `absent` record on a requested day is updated to `'excused'` (Leave).
 * - Any unmarked working day in the range gets an `'excused'` (Leave) record.
 * - Existing `present` / `late` / `excused` marks are preserved.
 * - Resulting attendance records remain normal editable entries so staff can
 *   change any day later if needed.
 */
export function applyApprovedLeaveToAttendance(params: {
  attendance: ReadonlyArray<AttendanceRecord>;
  leave: LeaveRequest;
  students: ReadonlyArray<Pick<StudentRecord, 'id' | 'classId'>>;
  instituteId: string;
  markedBy: string;
  calendarEvents?: ReadonlyArray<CalendarEvent>;
  nowIso?: string;
}): {
  attendance: AttendanceRecord[];
  changedRecords: AttendanceRecord[];
} {
  const { attendance, leave, students, instituteId, markedBy, calendarEvents } = params;
  if (leave.status !== 'approved' || leave.requesterRole === 'teacher' || !leave.studentId) {
    return { attendance: [...attendance], changedRecords: [] };
  }

  const student = students.find((s) => s.id === leave.studentId);
  if (!student || !student.classId) {
    return { attendance: [...attendance], changedRecords: [] };
  }

  const workingDates = enumerateWorkingLeaveDates(leave.startDate, leave.endDate, calendarEvents);
  if (workingDates.length === 0) {
    return { attendance: [...attendance], changedRecords: [] };
  }

  const nowIso = params.nowIso || new Date().toISOString();
  const next = attendance.map((rec) => ({ ...rec }));
  const changedRecords: AttendanceRecord[] = [];
  const cleanReason = leave.reason?.trim().slice(0, 160);
  const autoNote = cleanReason ? `Approved leave: ${cleanReason}` : 'Approved leave';

  for (const dateIso of workingDates) {
    const idx = next.findIndex((a) => a.studentId === student.id && a.date === dateIso);
    if (idx >= 0) {
      const existing = next[idx];
      if (existing.status === 'absent') {
        const updated: AttendanceRecord = {
          ...existing,
          status: 'excused',
          note: existing.note?.trim() ? existing.note : autoNote,
          markedBy,
          updatedAt: nowIso,
        };
        next[idx] = updated;
        changedRecords.push(updated);
      }
    } else {
      const created: AttendanceRecord = {
        id: `att-${student.id}-${dateIso}`,
        instituteId,
        studentId: student.id,
        classId: student.classId,
        date: dateIso,
        status: 'excused',
        note: autoNote,
        markedBy,
        updatedAt: nowIso,
      };
      next.push(created);
      changedRecords.push(created);
    }
  }

  return { attendance: next, changedRecords };
}
