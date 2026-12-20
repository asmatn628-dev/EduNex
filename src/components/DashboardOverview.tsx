import React from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  CalendarDays,
  CalendarX2,
  CheckCircle2,
  CheckSquare,
  Clock,
  FileText,
  MessageCircle,
  Wallet,
} from 'lucide-react';
import type { DayOfWeek, InstituteBundle, SessionUser, UserRole } from '../types/school';
import {
  buildWhatsAppLink,
  computeStudentAttendanceSummary,
  computeStudentGpaSummary,
  formatCurrency,
} from '../utils/grading';
import { exportStudentReportCardPdf } from '../services/pdfGenerator';
import { AvatarBox } from './AvatarBox';

interface DashboardOverviewProps {
  bundle: InstituteBundle;
  user: SessionUser;
  effectiveRole: UserRole;
  token: string | null;
  onNavigate: (tab: string) => void;
  onToggleHomework?: (
    homeworkId: string,
    studentId: string,
    nextStatus: 'pending' | 'submitted' | 'reviewed',
    note?: string
  ) => void;
}

const WEEKDAY_MAP: DayOfWeek[] = ['Mon', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  bundle,
  user,
  effectiveRole,
  token,
  onNavigate,
  onToggleHomework,
}) => {
  const latestDate =
    bundle.attendance.length > 0
      ? [...bundle.attendance].sort((a, b) => b.date.localeCompare(a.date))[0].date
      : new Date().toISOString().slice(0, 10);

  const todayAttendance = bundle.attendance.filter((a) => a.date === latestDate);
  const presentToday = todayAttendance.filter(
    (a) => a.status === 'present' || a.status === 'late'
  ).length;
  const attendancePct =
    todayAttendance.length > 0 ? Math.round((presentToday / todayAttendance.length) * 100) : 100;

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  // Focused student for Parent / Student views
  const focusStudent =
    bundle.students.find((s) => s.id === user.studentId) ||
    bundle.students.find((s) => user.linkedStudentIds.includes(s.id)) ||
    bundle.students[0];

  // Determine today's timetable slots (fall back to Monday on Sunday so weekday schedules stay visible)
  const rawDayIdx = new Date().getDay();
  const scheduleDayKey: DayOfWeek = WEEKDAY_MAP[rawDayIdx] || 'Mon';
  const scheduleDayLabel =
    rawDayIdx === 0
      ? 'Monday Preview'
      : new Date().toLocaleDateString('en-US', { weekday: 'long' });

  const todaysSlots = (bundle.timetable || [])
    .filter((slot) => {
      if (slot.dayOfWeek !== scheduleDayKey) return false;
      if ((effectiveRole === 'parent' || effectiveRole === 'student') && focusStudent) {
        return slot.classId === focusStudent.classId;
      }
      if (effectiveRole === 'teacher' && user.teacherId) {
        return slot.teacherId === user.teacherId;
      }
      return true;
    })
    .sort((a, b) => (a.periodNumber - b.periodNumber) || a.startTime.localeCompare(b.startTime));

  // Compute low-attendance alerts across students
  const alertStudents = bundle.students
    .map((student) => {
      const recs = bundle.attendance.filter((a) => a.studentId === student.id);
      const summary = computeStudentAttendanceSummary(recs);
      return { student, summary };
    })
    .filter((item) => item.summary.alertReason !== null);

  // Pending leave requests
  const pendingLeaves = (bundle.leaveRequests || []).filter((l) => l.status === 'pending');

  // Fee totals
  const totalFeeDue = bundle.fees.reduce((a, f) => a + f.amountDue, 0);
  const totalFeePaid = bundle.fees.reduce((a, f) => a + f.amountPaid, 0);
  const pendingPayrollCount = bundle.payroll.filter((p) => p.paymentStatus === 'pending').length;

  const focusStudentGrades = focusStudent
    ? bundle.grades.filter((g) => g.studentId === focusStudent.id)
    : [];
  const focusGpa = computeStudentGpaSummary(focusStudentGrades);
  const focusAttSummary = focusStudent
    ? computeStudentAttendanceSummary(bundle.attendance.filter((a) => a.studentId === focusStudent.id))
    : null;
  const focusFees = focusStudent
    ? bundle.fees.filter((f) => f.studentId === focusStudent.id)
    : [];
  const focusOutstanding = focusFees.reduce((a, f) => a + Math.max(0, f.amountDue - f.amountPaid), 0);
  const todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const scopedHomework =
    (effectiveRole === 'parent' || effectiveRole === 'student') && focusStudent
      ? bundle.homework.filter((h) => h.classId === focusStudent.classId)
      : bundle.homework;
  const recentGrades = (
    effectiveRole === 'parent' || effectiveRole === 'student' ? focusStudentGrades : bundle.grades
  ).slice(0, 5);

  return (
    <div className="space-y-8">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-6">
        <div>
          <p className="text-xs font-medium text-[#526071]">
            {bundle.institute.name} · {bundle.institute.academicYear} · Code {bundle.institute.code} · {todayFormatted}
          </p>
          <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-semibold text-[#1E293B]">
            {effectiveRole === 'admin' && `${greeting}, ${user.displayName}`}
            {effectiveRole === 'teacher' && `${greeting}, ${user.displayName}`}
            {effectiveRole === 'parent' && `Family Portal · ${focusStudent?.fullName || 'Student Progress'}`}
            {effectiveRole === 'student' && `Student Workspace · ${focusStudent?.fullName || user.displayName}`}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {effectiveRole === 'admin' && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('subjects')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1E293B] transition-colors whitespace-nowrap min-h-[42px]"
              >
                <BookOpen className="w-3.5 h-3.5 text-[#1B4332]" />
                <span>Subjects</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('manage')}
                className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1E293B] transition-colors whitespace-nowrap min-h-[42px]"
              >
                <span>Manage Campus</span>
              </button>
            </>
          )}
          {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] transition-colors whitespace-nowrap min-h-[42px]"
            >
              <span>Mark Attendance</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {(effectiveRole === 'parent' || effectiveRole === 'student') && focusStudent && (
            <button
              type="button"
              onClick={() =>
                exportStudentReportCardPdf({
                  institute: bundle.institute,
                  student: focusStudent,
                  classSection: bundle.classes.find((c) => c.id === focusStudent.classId),
                  grades: focusStudentGrades,
                  attendanceRate: focusAttSummary?.rate ?? 100,
                  termLabel: 'Cumulative 2026–2027',
                })
              }
              className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] transition-colors whitespace-nowrap min-h-[42px]"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Download Report Card PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Daily Quick Actions Bar — Most-used daily tasks 1 tap away */}
      <section aria-label="Daily quick actions" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {(effectiveRole === 'admin' || effectiveRole === 'teacher') ? (
          <>
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#1B4332]/20 bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <CheckSquare className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">Daily Roll Call</span>
                  <span className="block text-[11px] text-[#526071] truncate">Attendance &amp; leaves</span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('grades')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <BookOpen className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">Grades &amp; Homework</span>
                  <span className="block text-[11px] text-[#526071] truncate">Scores &amp; assignments</span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Clock className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">Today&apos;s Timetable</span>
                  <span className="block text-[11px] text-[#526071] truncate">{todaysSlots.length} class slots today</span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate(effectiveRole === 'admin' ? 'fees' : 'analytics')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Wallet className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">
                    {effectiveRole === 'admin' ? 'Fee Ledger' : 'Class Analytics'}
                  </span>
                  <span className="block text-[11px] text-[#526071] truncate">
                    {effectiveRole === 'admin' ? 'Record payments & dues' : 'Performance trends'}
                  </span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onNavigate('grades')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#1B4332]/20 bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <BookOpen className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">Homework &amp; Grades</span>
                  <span className="block text-[11px] text-[#526071] truncate">{scopedHomework.length} active tasks</span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <CheckSquare className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">Attendance &amp; Leave</span>
                  <span className="block text-[11px] text-[#526071] truncate">{focusAttSummary?.rate ?? 100}% overall rate</span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Clock className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">Class Timetable</span>
                  <span className="block text-[11px] text-[#526071] truncate">{todaysSlots.length} classes today</span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigate('fees')}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-4 py-3 text-left transition-colors card-interactive min-h-[52px]"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <Wallet className="w-4 h-4 text-[#1B4332] shrink-0" />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[#1E293B] truncate">Fee Ledger</span>
                  <span className="block text-[11px] text-[#526071] truncate">
                    {focusOutstanding > 0 ? `${formatCurrency(focusOutstanding)} due` : 'All settled'}
                  </span>
                </span>
              </span>
              <ArrowRight className="w-3.5 h-3.5 text-[#526071] shrink-0" />
            </button>
          </>
        )}
      </section>

      {/* KPI Grid (Interactive Single-Elevation Cards) */}
      {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigate(effectiveRole === 'admin' ? 'manage' : 'subjects')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>Enrolled Students</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
              {bundle.students.length}
            </div>
            <div className="mt-1 text-xs text-[#526071]">
              Across {bundle.classes.length} sections · {(bundle.subjects || []).filter((s) => s.status === 'active').length} subjects
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>Daily Attendance</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
              {attendancePct}%
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
              <div
                className="h-full bg-[#1B4332] rounded-full transition-all duration-300"
                style={{ width: `${attendancePct}%` }}
              />
            </div>
            <div className="mt-1.5 text-xs text-[#526071] tabular-nums">
              {presentToday} of {todayAttendance.length || bundle.students.length} present · {latestDate}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>Attendance & Leave Queue</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div
              className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
                alertStudents.length + pendingLeaves.length > 0 ? 'text-amber-700' : 'text-[#16A34A]'
              }`}
            >
              {alertStudents.length + pendingLeaves.length}
            </div>
            <div className="mt-1 text-xs text-[#526071]">
              {alertStudents.length} alerts · {pendingLeaves.length} pending leaves
            </div>
          </button>

          {effectiveRole === 'admin' ? (
            <button
              type="button"
              onClick={() => onNavigate('fees')}
              className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
                <span>Fee Collection</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
                {formatCurrency(totalFeePaid)}
              </div>
              <div className="mt-1 text-xs text-[#526071] tabular-nums">
                of {formatCurrency(totalFeeDue)} · {pendingPayrollCount} payroll pending
              </div>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onNavigate('grades')}
              className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
                <span>Active Homework</span>
                <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
              </div>
              <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
                {bundle.homework.length}
              </div>
              <div className="mt-1 text-xs text-[#526071]">
                {bundle.grades.length} graded entries logged
              </div>
            </button>
          )}
        </section>
      )}

      {(effectiveRole === 'parent' || effectiveRole === 'student') && focusStudent && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('analytics')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>Cumulative GPA</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
              {focusGpa.gpa.toFixed(2)}
            </div>
            <div className="mt-1 text-xs text-[#526071] tabular-nums">
              {focusGpa.averagePercentage}% · Grade {focusGpa.letterGrade}
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>Attendance Rate</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
              {focusAttSummary?.rate ?? 100}%
            </div>
            <div className="mt-1 text-xs text-[#526071] tabular-nums">
              {focusAttSummary?.presentDays ?? 0} present · {focusAttSummary?.absentDays ?? 0} absent
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('grades')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>Homework Tasks</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
              {scopedHomework.length}
            </div>
            <div className="mt-1 text-xs text-[#526071]">
              {
                scopedHomework.filter(
                  (h) => (h.submissions[focusStudent.id]?.status || 'pending') === 'pending'
                ).length
              }{' '}
              pending submission
            </div>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('fees')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>Fee Balance</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div
              className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
                focusOutstanding > 0 ? 'text-amber-700' : 'text-[#16A34A]'
              }`}
            >
              {formatCurrency(focusOutstanding)}
            </div>
            <div className="mt-1 text-xs text-[#526071]">
              {focusOutstanding === 0 ? 'All invoices settled' : 'Due this term'}
            </div>
          </button>
        </section>
      )}

      {/* Two-Column Main Workspace Overview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Primary Panel */}
        <section className="lg:col-span-7 space-y-6">
          {/* Teacher / Admin: Active Attendance Alerts with Direct WhatsApp */}
          {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                    Attendance Alerts & Parent Outreach
                  </h2>
                  <p className="text-xs text-[#526071] mt-0.5">
                    Students flagged for 2+ consecutive absences or falling below 80% attendance.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('attendance')}
                  className="text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                >
                  Open Roster
                </button>
              </div>

              {alertStudents.length === 0 ? (
                <div className="mt-5 rounded-xl bg-[#FAF8F4] border border-[#E5DFD3] p-5 text-sm text-[#526071] flex items-center gap-3">
                  <CheckCircle2 className="w-5 h-5 text-[#16A34A] shrink-0" />
                  <span>All students are currently above the 80% attendance threshold.</span>
                </div>
              ) : (
                <div className="mt-4 divide-y divide-[#E5DFD3]">
                  {alertStudents.map(({ student, summary }) => {
                    const cls = bundle.classes.find((c) => c.id === student.classId);
                    const waUrl = buildWhatsAppLink(
                      student.guardianPhone,
                      `Hello ${student.guardianName}, this is a quick update from ${bundle.institute.name}. ${student.fullName} (${cls?.name || student.section}) has an attendance alert: ${summary.alertReason}. Please reach out to the class office if everything is alright.`
                    );
                    return (
                      <div
                        key={student.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <AvatarBox
                            name={student.fullName}
                            src={student.photoUrl}
                            r2Key={student.photoKey}
                            token={token}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#1E293B] truncate">
                              {student.fullName}
                            </div>
                            <div className="text-xs text-amber-700 flex items-center gap-1.5 mt-0.5">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate">{summary.alertReason}</span>
                            </div>
                          </div>
                        </div>

                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#1B4332]/25 bg-[#FAF8F4] hover:bg-[#1B4332] hover:text-[#FAF8F4] px-3 py-2 text-xs font-semibold text-[#1B4332] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Notify WhatsApp</span>
                        </a>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Student / Parent: Active Homework Tracker */}
          {(effectiveRole === 'parent' || effectiveRole === 'student') && focusStudent && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                    Homework Assignments
                  </h2>
                  <p className="text-xs text-[#526071] mt-0.5">
                    Assigned coursework and submission status for {focusStudent.fullName}.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('grades')}
                  className="text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                >
                  All Homework
                </button>
              </div>

              {scopedHomework.length === 0 ? (
                <div className="mt-4 py-6 text-center text-xs text-[#526071]">
                  No homework assignments posted for this class yet.
                </div>
              ) : (
                <div className="mt-4 divide-y divide-[#E5DFD3]">
                  {scopedHomework.slice(0, 4).map((hw) => {
                    const status = hw.submissions[focusStudent.id]?.status || 'pending';
                    return (
                      <div
                        key={hw.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs text-[#526071]">
                            {hw.subject} · Due <span className="font-mono tabular-nums">{hw.dueDate}</span>
                          </div>
                          <div className="text-sm font-semibold text-[#1E293B] mt-0.5">{hw.title}</div>
                        </div>
                        {effectiveRole === 'student' && onToggleHomework ? (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleHomework(
                                hw.id,
                                focusStudent.id,
                                status === 'pending' ? 'submitted' : 'pending'
                              )
                            }
                            className={`rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap min-h-[40px] border transition-colors ${
                              status === 'pending'
                                ? 'border-[#1B4332] text-[#1B4332] hover:bg-[#1B4332] hover:text-white'
                                : 'border-[#16A34A]/30 bg-emerald-50 text-[#16A34A]'
                            }`}
                          >
                            {status === 'pending' ? 'Mark Submitted' : `Status: ${status}`}
                          </button>
                        ) : (
                          <span
                            className={`text-xs font-semibold whitespace-nowrap ${
                              status === 'pending' ? 'text-amber-700' : 'text-[#16A34A]'
                            }`}
                          >
                            {status === 'pending'
                              ? 'Pending'
                              : status === 'submitted'
                              ? 'Submitted'
                              : 'Reviewed'}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Recent Academic Grades */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Recent Academic Grades
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('analytics')}
                className="text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
              >
                View Analytics
              </button>
            </div>

            {recentGrades.length === 0 ? (
              <div className="mt-4 py-6 text-center space-y-2">
                <p className="text-xs text-[#526071]">
                  No assessment grades recorded yet.
                </p>
                {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('grades')}
                    className="text-xs font-semibold text-[#1B4332] hover:underline"
                  >
                    Record First Grade
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5DFD3] text-[11px] font-semibold text-[#526071]">
                      <th className="py-2.5 pr-3">Student</th>
                      <th className="py-2.5 pr-3">Subject · Assessment</th>
                      <th className="py-2.5 text-right">Score</th>
                      <th className="py-2.5 pl-4 text-right">Grade</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5DFD3] text-sm">
                    {recentGrades.map((g) => {
                      const st = bundle.students.find((s) => s.id === g.studentId);
                      return (
                        <tr key={g.id} className="hover:bg-[#FAF8F4]">
                          <td className="py-3 pr-3 font-medium text-[#1E293B]">
                            {st?.fullName || 'Student'}
                          </td>
                          <td className="py-3 pr-3 text-[#526071] text-xs">
                            {g.subject} · {g.assessmentName}
                          </td>
                          <td className="py-3 text-right font-mono text-xs text-[#1E293B] tabular-nums">
                            {g.score}/{g.maxScore} ({g.percentage}%)
                          </td>
                          <td className="py-3 pl-4 text-right font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                            {g.letterGrade}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Today's Schedule, Leaves, Announcements & Calendar */}
        <section className="lg:col-span-5 space-y-6">
          {/* Today's Schedule */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                  Today&apos;s Schedule
                </h2>
                <p className="text-xs text-[#526071]">{scheduleDayLabel}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
              >
                <Clock className="w-3.5 h-3.5" />
                <span>Full Timetable</span>
              </button>
            </div>

            {todaysSlots.length === 0 ? (
              <div className="mt-4 py-4 space-y-2 text-xs text-[#526071]">
                <p>No classes scheduled for {scheduleDayLabel}.</p>
                <button
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className="font-semibold text-[#1B4332] hover:underline"
                >
                  Open Weekly Timetable
                </button>
              </div>
            ) : (
              <div className="mt-4 divide-y divide-[#E5DFD3]">
                {todaysSlots.slice(0, 5).map((slot) => {
                  const cls = bundle.classes.find((c) => c.id === slot.classId);
                  return (
                    <div key={slot.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#1E293B] truncate">
                          {slot.subject}
                        </div>
                        <div className="text-xs text-[#526071] truncate">
                          {cls?.name || 'Class'}
                          {slot.room ? ` · ${slot.room}` : ''}
                        </div>
                      </div>
                      <span className="font-mono text-xs font-semibold text-[#1B4332] tabular-nums shrink-0">
                        {slot.startTime}–{slot.endTime}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {pendingLeaves.length > 0 && (effectiveRole === 'admin' || effectiveRole === 'teacher') && (
              <div className="mt-4 pt-3 border-t border-[#E5DFD3] flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 text-amber-800 font-medium">
                  <CalendarX2 className="w-3.5 h-3.5" />
                  <span>{pendingLeaves.length} pending leave request(s)</span>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('attendance')}
                  className="font-semibold text-[#1B4332] hover:underline"
                >
                  Review
                </button>
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Campus Announcements
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
              >
                Notice Board
              </button>
            </div>

            {bundle.announcements.length === 0 ? (
              <div className="mt-4 py-5 text-xs text-[#526071]">
                No campus announcements published yet.
              </div>
            ) : (
              <div className="mt-4 divide-y divide-[#E5DFD3]">
                {bundle.announcements.slice(0, 3).map((ann) => (
                  <div key={ann.id} className="py-3.5">
                    <div className="text-xs text-[#526071]">
                      {ann.priority === 'urgent' ? (
                        <span className="font-semibold text-red-700">Urgent Notice</span>
                      ) : (
                        <span>Announcement</span>
                      )}{' '}
                      · {ann.authorName} · {ann.createdAt.slice(0, 10)}
                    </div>
                    <div className="mt-1 text-sm font-semibold text-[#1E293B]">{ann.title}</div>
                    <p className="mt-1 text-xs text-[#526071] leading-relaxed">{ann.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
            <div className="flex items-center justify-between gap-4">
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Upcoming School Calendar
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('calendar')}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>Full Calendar</span>
              </button>
            </div>

            {bundle.calendarEvents.length === 0 ? (
              <div className="mt-4 py-5 text-xs text-[#526071]">
                No upcoming events scheduled on the campus calendar.
              </div>
            ) : (
              <div className="mt-4 divide-y divide-[#E5DFD3]">
                {bundle.calendarEvents.slice(0, 4).map((evt) => (
                  <div key={evt.id} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1E293B] truncate">{evt.title}</div>
                      <div className="text-xs text-[#526071] mt-0.5">
                        {evt.category} · {evt.location || 'Campus'}
                      </div>
                    </div>
                    <div className="font-mono text-xs text-[#1B4332] font-semibold shrink-0 tabular-nums">
                      {evt.date}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {effectiveRole === 'admin' && (
              <div className="mt-4 pt-4 border-t border-[#E5DFD3] flex items-center justify-between text-xs">
                <span className="text-[#526071]">Need to record fee payments?</span>
                <button
                  type="button"
                  onClick={() => onNavigate('fees')}
                  className="inline-flex items-center gap-1 font-semibold text-[#1B4332] hover:underline"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Open Fee Ledger</span>
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
