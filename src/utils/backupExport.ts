import type { InstituteBundle } from '../types/school';

export interface InstituteBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  institute: InstituteBundle['institute'];
  counts: {
    classes: number;
    subjects: number;
    timetable: number;
    students: number;
    teachers: number;
    attendance: number;
    teacherAttendance: number;
    leaveRequests: number;
    grades: number;
    classTests: number;
    homework: number;
    fees: number;
    payroll: number;
    calendarEvents: number;
    announcements: number;
  };
  data: {
    classes: InstituteBundle['classes'];
    subjects: InstituteBundle['subjects'];
    timetable: InstituteBundle['timetable'];
    students: InstituteBundle['students'];
    teachers: InstituteBundle['teachers'];
    attendance: InstituteBundle['attendance'];
    teacherAttendance: InstituteBundle['teacherAttendance'];
    leaveRequests: InstituteBundle['leaveRequests'];
    grades: InstituteBundle['grades'];
    classTests: NonNullable<InstituteBundle['classTests']>;
    homework: InstituteBundle['homework'];
    fees: InstituteBundle['fees'];
    payroll: InstituteBundle['payroll'];
    calendarEvents: InstituteBundle['calendarEvents'];
    announcements: InstituteBundle['announcements'];
  };
}

export function slugifyFilenamePart(value: string): string {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'institute';
}

export function buildBackupFilename(
  instituteName: string,
  suffix: string,
  ext: 'json' | 'csv',
  exportedAtIso: string = new Date().toISOString()
): string {
  const datePart = exportedAtIso.slice(0, 10);
  return `${slugifyFilenamePart(instituteName)}-${slugifyFilenamePart(suffix)}-${datePart}.${ext}`;
}

export function buildInstituteBackupPayload(
  bundle: InstituteBundle,
  exportedAt: string = new Date().toISOString()
): InstituteBackupPayload {
  const classTests = bundle.classTests || [];
  return {
    schemaVersion: 1,
    exportedAt,
    institute: bundle.institute,
    counts: {
      classes: bundle.classes.length,
      subjects: bundle.subjects.length,
      timetable: bundle.timetable.length,
      students: bundle.students.length,
      teachers: bundle.teachers.length,
      attendance: bundle.attendance.length,
      teacherAttendance: bundle.teacherAttendance.length,
      leaveRequests: bundle.leaveRequests.length,
      grades: bundle.grades.length,
      classTests: classTests.length,
      homework: bundle.homework.length,
      fees: bundle.fees.length,
      payroll: bundle.payroll.length,
      calendarEvents: bundle.calendarEvents.length,
      announcements: bundle.announcements.length,
    },
    data: {
      classes: bundle.classes,
      subjects: bundle.subjects,
      timetable: bundle.timetable,
      students: bundle.students,
      teachers: bundle.teachers,
      attendance: bundle.attendance,
      teacherAttendance: bundle.teacherAttendance,
      leaveRequests: bundle.leaveRequests,
      grades: bundle.grades,
      classTests,
      homework: bundle.homework,
      fees: bundle.fees,
      payroll: bundle.payroll,
      calendarEvents: bundle.calendarEvents,
      announcements: bundle.announcements,
    },
  };
}

export function downloadJsonFile(filename: string, payload: unknown): void {
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
