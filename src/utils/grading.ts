import type { AttendanceRecord, CalendarEvent, GradeRecord } from '../types/school';
import { getHolidayForDate, getHolidaysInRange } from './holidays.ts';

export interface GradeComputation {
  percentage: number;
  letterGrade: string;
  gpaPoints: number;
  standing: string;
}

export function computeLetterAndGpa(score: number, maxScore: number): GradeComputation {
  const safeMax = maxScore > 0 ? maxScore : 100;
  const clampedScore = Math.max(0, Math.min(score, safeMax));
  const percentage = Math.round((clampedScore / safeMax) * 1000) / 10;

  if (percentage >= 93) return { percentage, letterGrade: 'A', gpaPoints: 4.0, standing: 'Distinction' };
  if (percentage >= 90) return { percentage, letterGrade: 'A-', gpaPoints: 3.7, standing: 'Distinction' };
  if (percentage >= 87) return { percentage, letterGrade: 'B+', gpaPoints: 3.3, standing: 'Merit' };
  if (percentage >= 83) return { percentage, letterGrade: 'B', gpaPoints: 3.0, standing: 'Merit' };
  if (percentage >= 80) return { percentage, letterGrade: 'B-', gpaPoints: 2.7, standing: 'Proficient' };
  if (percentage >= 77) return { percentage, letterGrade: 'C+', gpaPoints: 2.3, standing: 'Satisfactory' };
  if (percentage >= 73) return { percentage, letterGrade: 'C', gpaPoints: 2.0, standing: 'Satisfactory' };
  if (percentage >= 70) return { percentage, letterGrade: 'C-', gpaPoints: 1.7, standing: 'Developing' };
  if (percentage >= 65) return { percentage, letterGrade: 'D+', gpaPoints: 1.3, standing: 'Needs Support' };
  if (percentage >= 60) return { percentage, letterGrade: 'D', gpaPoints: 1.0, standing: 'Needs Support' };
  return { percentage, letterGrade: 'F', gpaPoints: 0.0, standing: 'Intervention Required' };
}

export function computeStudentGpaSummary(grades: GradeRecord[]): {
  gpa: number;
  averagePercentage: number;
  letterGrade: string;
  standing: string;
} {
  if (grades.length === 0) {
    return { gpa: 0, averagePercentage: 0, letterGrade: '—', standing: 'No grades recorded' };
  }
  const totalPct = grades.reduce((acc, g) => acc + g.percentage, 0);
  const avgPct = Math.round((totalPct / grades.length) * 10) / 10;
  const computed = computeLetterAndGpa(avgPct, 100);
  const meanGpa = Math.round((grades.reduce((acc, g) => acc + g.gpaPoints, 0) / grades.length) * 100) / 100;
  return {
    gpa: meanGpa,
    averagePercentage: avgPct,
    letterGrade: computed.letterGrade,
    standing: computed.standing,
  };
}

export interface StudentAttendanceSummary {
  totalDays: number;
  presentDays: number;
  lateDays: number;
  absentDays: number;
  excusedDays: number;
  holidayDays: number;
  rate: number;
  consecutiveAbsences: number;
  alertReason: string | null;
}

export function computeStudentAttendanceSummary(
  records: AttendanceRecord[],
  calendarEvents?: ReadonlyArray<CalendarEvent>
): StudentAttendanceSummary {
  if (records.length === 0) {
    const addedHolidays = calendarEvents
      ? calendarEvents.filter((e) => e.category === 'holiday').length
      : 0;
    return {
      totalDays: 0,
      presentDays: 0,
      lateDays: 0,
      absentDays: 0,
      excusedDays: 0,
      holidayDays: addedHolidays,
      rate: 100,
      consecutiveAbsences: 0,
      alertReason: null,
    };
  }

  const sorted = [...records].sort((a, b) => b.date.localeCompare(a.date));
  const minDate = sorted[sorted.length - 1].date;
  const maxDate = sorted[0].date;

  // Count all Sundays and added calendar holiday events across the tracked span
  const holidaysInSpan = getHolidaysInRange(minDate, maxDate, calendarEvents);
  const holidayDateSet = new Set(holidaysInSpan.map((h) => h.date));

  // Include any additional holiday events outside the record span only if none overlap
  const holidayDays = holidaysInSpan.length;

  let presentDays = 0;
  let lateDays = 0;
  let absentDays = 0;
  let excusedDays = 0;
  let workingDays = 0;

  for (const r of sorted) {
    const info = getHolidayForDate(r.date, calendarEvents);
    if (info.isHoliday || holidayDateSet.has(r.date)) {
      // Holiday records never count as absent or penalize attendance rate
      continue;
    }
    workingDays++;
    if (r.status === 'present') presentDays++;
    else if (r.status === 'late') lateDays++;
    else if (r.status === 'absent') absentDays++;
    else if (r.status === 'excused') excusedDays++;
  }

  let consecutiveAbsences = 0;
  for (const r of sorted) {
    const info = getHolidayForDate(r.date, calendarEvents);
    if (info.isHoliday || holidayDateSet.has(r.date)) {
      continue;
    }
    if (r.status === 'absent') consecutiveAbsences++;
    else break;
  }

  const attended = presentDays + lateDays + excusedDays;
  const rate =
    workingDays > 0 ? Math.round((attended / workingDays) * 1000) / 10 : 100;

  let alertReason: string | null = null;
  if (consecutiveAbsences >= 2) {
    alertReason = `${consecutiveAbsences} consecutive unexcused absences`;
  } else if (workingDays > 0 && rate < 80) {
    alertReason = `Attendance dropped to ${rate}% (below 80% threshold)`;
  }

  return {
    totalDays: workingDays,
    presentDays,
    lateDays,
    absentDays,
    excusedDays,
    holidayDays,
    rate,
    consecutiveAbsences,
    alertReason,
  };
}

export function buildWhatsAppLink(phone: string, message: string): string {
  const digits = phone.replace(/[^\d]/g, '');
  const cleanPhone = digits.length >= 7 ? digits : '';
  const encoded = encodeURIComponent(message);
  return cleanPhone ? `https://wa.me/${cleanPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}

export function formatCurrency(amount: number): string {
  const rounded = Math.round(Number(amount) || 0);
  const formatted = Math.abs(rounded).toLocaleString('en-US');
  return rounded < 0 ? `-Rs ${formatted}` : `Rs ${formatted}`;
}
