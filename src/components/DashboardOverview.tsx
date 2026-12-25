import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Award,
  BookOpen,
  CalendarDays,
  CalendarX2,
  CheckCircle2,
  CheckSquare,
  Clock,
  FileDown,
  FileText,
  GraduationCap,
  MessageCircle,
  Users,
  Wallet,
} from 'lucide-react';
import type {
  ClassSection,
  DayOfWeek,
  InstituteBundle,
  SessionUser,
  StudentRecord,
  UserRole,
} from '../types/school';
import {
  buildWhatsAppLink,
  computeLetterAndGpa,
  computeStudentAttendanceSummary,
  computeStudentGpaSummary,
  formatCurrency,
} from '../utils/grading';
import { phonesMatch } from '../utils/credentials';
import { getFeeNetDue, getFeeRemaining } from '../utils/familyFees';
import { getAllSectionSubjects } from '../utils/sectionSubjects';
import { AvatarBox } from './AvatarBox';

interface DashboardOverviewProps {
  bundle: InstituteBundle;
  user: SessionUser;
  effectiveRole: UserRole;
  token: string | null;
  parentLinkedStudents?: StudentRecord[];
  parentClasses?: ClassSection[];
  selectedParentStudentId?: string;
  onSelectParentStudent?: (studentId: string) => void;
  onNavigate: (tab: string) => void;
  onToggleHomework?: (
    homeworkId: string,
    studentId: string,
    nextStatus: 'pending' | 'submitted' | 'reviewed',
    note?: string
  ) => void;
}

const WEEKDAY_MAP: DayOfWeek[] = ['Mon', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function parseMinutes(hhmm: string): number {
  const parts = String(hhmm || '').split(':');
  const h = Number(parts[0]);
  const m = Number(parts[1]);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return -1;
  return h * 60 + m;
}

export const DashboardOverview: React.FC<DashboardOverviewProps> = ({
  bundle,
  user,
  effectiveRole,
  token,
  parentLinkedStudents,
  parentClasses,
  selectedParentStudentId: controlledParentStudentId,
  onSelectParentStudent,
  onNavigate,
  onToggleHomework,
}) => {
  const isPortalRole = effectiveRole === 'parent' || effectiveRole === 'student';

  // Linked students for Parent sibling switcher (or single student)
  const linkedStudents = useMemo(() => {
    if (effectiveRole === 'parent') {
      if (parentLinkedStudents && parentLinkedStudents.length > 0) {
        return parentLinkedStudents;
      }
      const matched = bundle.students.filter(
        (s) =>
          user.linkedStudentIds.includes(s.id) ||
          Boolean(user.phone && s.guardianPhone && phonesMatch(user.phone, s.guardianPhone))
      );
      return matched.length > 0 ? matched : bundle.students;
    }
    if (effectiveRole === 'student') {
      const matched = bundle.students.filter((s) => s.id === user.studentId);
      return matched.length > 0 ? matched : bundle.students.slice(0, 1);
    }
    return bundle.students;
  }, [bundle.students, effectiveRole, parentLinkedStudents, user.linkedStudentIds, user.phone, user.studentId]);

  const [localSelectedPortalStudentId, setLocalSelectedPortalStudentId] = useState<string>('');
  const [hwFilter, setHwFilter] = useState<'all' | 'pending' | 'submitted'>('all');

  const effectiveSelectedPortalId =
    controlledParentStudentId !== undefined && effectiveRole === 'parent'
      ? controlledParentStudentId
      : localSelectedPortalStudentId;

  const handleSelectChild = (studentId: string) => {
    if (onSelectParentStudent) {
      onSelectParentStudent(studentId);
    } else {
      setLocalSelectedPortalStudentId(studentId);
    }
  };

  const switcherClasses = parentClasses && parentClasses.length > 0 ? parentClasses : bundle.classes;

  const focusStudent = useMemo(() => {
    if (effectiveSelectedPortalId) {
      const chosen =
        bundle.students.find((s) => s.id === effectiveSelectedPortalId) ||
        linkedStudents.find((s) => s.id === effectiveSelectedPortalId);
      if (chosen) return chosen;
    }
    return (
      linkedStudents.find((s) => s.id === user.studentId) ||
      bundle.students[0] ||
      linkedStudents[0]
    );
  }, [linkedStudents, effectiveSelectedPortalId, user.studentId, bundle.students]);

  const focusClass = useMemo(
    () =>
      focusStudent ? bundle.classes.find((c) => c.id === focusStudent.classId) || null : null,
    [bundle.classes, focusStudent]
  );

  const focusClassTeacher = useMemo(
    () =>
      focusClass?.classTeacherId
        ? bundle.teachers.find((t) => t.id === focusClass.classTeacherId) || null
        : null,
    [bundle.teachers, focusClass]
  );

  const teacherById = useMemo(
    () => new Map(bundle.teachers.map((t) => [t.id, t])),
    [bundle.teachers]
  );

  const todayIso = new Date().toISOString().slice(0, 10);
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();

  const latestDate =
    bundle.attendance.length > 0
      ? [...bundle.attendance].sort((a, b) => b.date.localeCompare(a.date))[0].date
      : todayIso;

  const todayAttendance = bundle.attendance.filter((a) => a.date === latestDate);
  const presentToday = todayAttendance.filter(
    (a) => a.status === 'present' || a.status === 'late'
  ).length;
  const attendancePct =
    todayAttendance.length > 0 ? Math.round((presentToday / todayAttendance.length) * 100) : 100;

  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  // Determine today's timetable slots (fall back to Monday on Sunday so weekday schedules stay visible)
  const rawDayIdx = new Date().getDay();
  const scheduleDayKey: DayOfWeek = WEEKDAY_MAP[rawDayIdx] || 'Mon';
  const isTodayWeekday = rawDayIdx >= 1 && rawDayIdx <= 6;
  const scheduleDayLabel =
    rawDayIdx === 0
      ? 'Monday Preview'
      : new Date().toLocaleDateString('en-US', { weekday: 'long' });

  const todaysSlots = (bundle.timetable || [])
    .filter((slot) => {
      if (slot.dayOfWeek !== scheduleDayKey) return false;
      if (isPortalRole && focusStudent) {
        return slot.classId === focusStudent.classId;
      }
      if (effectiveRole === 'teacher' && user.teacherId) {
        return slot.teacherId === user.teacherId;
      }
      return true;
    })
    .sort((a, b) => a.periodNumber - b.periodNumber || a.startTime.localeCompare(b.startTime));

  // Identify current or next period for portal highlight
  const highlightedSlotId = useMemo(() => {
    if (!isTodayWeekday || todaysSlots.length === 0) return todaysSlots[0]?.id || null;
    const current = todaysSlots.find((s) => {
      const start = parseMinutes(s.startTime);
      const end = parseMinutes(s.endTime);
      return start >= 0 && end >= 0 && nowMinutes >= start && nowMinutes <= end;
    });
    if (current) return current.id;
    const next = todaysSlots.find((s) => parseMinutes(s.startTime) > nowMinutes);
    return next?.id || null;
  }, [isTodayWeekday, todaysSlots, nowMinutes]);

  // Compute low-attendance alerts across students
  const alertStudents = bundle.students
    .map((student) => {
      const recs = bundle.attendance.filter((a) => a.studentId === student.id);
      const summary = computeStudentAttendanceSummary(recs, bundle.calendarEvents);
      return { student, summary };
    })
    .filter((item) => item.summary.alertReason !== null);

  // Pending leave requests
  const pendingLeaves = (bundle.leaveRequests || []).filter((l) => l.status === 'pending');

  // Fee totals
  const totalFeeDue = bundle.fees.reduce((a, f) => a + getFeeNetDue(f), 0);
  const totalFeePaid = bundle.fees.reduce((a, f) => a + f.amountPaid, 0);
  const totalFeeOutstanding = bundle.fees.reduce((a, f) => a + getFeeRemaining(f), 0);
  const pendingPayrollCount = bundle.payroll.filter((p) => p.paymentStatus === 'pending').length;

  const focusStudentGrades = useMemo(
    () => (focusStudent ? bundle.grades.filter((g) => g.studentId === focusStudent.id) : []),
    [bundle.grades, focusStudent]
  );
  const focusGpa = useMemo(() => computeStudentGpaSummary(focusStudentGrades), [focusStudentGrades]);
  const focusAttSummary = useMemo(
    () =>
      focusStudent
        ? computeStudentAttendanceSummary(
            bundle.attendance.filter((a) => a.studentId === focusStudent.id),
            bundle.calendarEvents
          )
        : null,
    [bundle.attendance, bundle.calendarEvents, focusStudent]
  );

  const focusFees = useMemo(
    () => (focusStudent ? bundle.fees.filter((f) => f.studentId === focusStudent.id) : []),
    [bundle.fees, focusStudent]
  );
  const focusFeeDue = focusFees.reduce((a, f) => a + getFeeNetDue(f), 0);
  const focusFeePaid = focusFees.reduce((a, f) => a + f.amountPaid, 0);
  const focusOutstanding = focusFees.reduce((a, f) => a + getFeeRemaining(f), 0);
  const focusOverdueCount = focusFees.filter((f) => f.status === 'overdue').length;
  const nextDueInvoice = useMemo(
    () =>
      [...focusFees]
        .filter((f) => getFeeRemaining(f) > 0)
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate))[0] || null,
    [focusFees]
  );
  const latestPaidInvoice = useMemo(
    () =>
      [...focusFees]
        .filter((f) => f.amountPaid > 0)
        .sort((a, b) => (b.paidAt || b.dueDate).localeCompare(a.paidAt || a.dueDate))[0] || null,
    [focusFees]
  );

  // Subject-wise performance breakdown for Student & Parent portals
  const subjectBreakdown = useMemo(() => {
    if (!isPortalRole || focusStudentGrades.length === 0) return [];
    const map = new Map<string, { subject: string; totalPct: number; count: number }>();
    for (const g of focusStudentGrades) {
      const key = (g.subject || 'General').trim();
      const prev = map.get(key) || { subject: key, totalPct: 0, count: 0 };
      prev.totalPct += Number(g.percentage || 0);
      prev.count += 1;
      map.set(key, prev);
    }
    return Array.from(map.values())
      .map((item) => {
        const avg = Math.round(item.totalPct / item.count);
        const grade = computeLetterAndGpa(avg, 100).letterGrade;
        return { subject: item.subject, average: avg, count: item.count, letterGrade: grade };
      })
      .sort((a, b) => b.average - a.average);
  }, [isPortalRole, focusStudentGrades]);

  const todayFormatted = new Date().toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  const scopedHomework = useMemo(
    () =>
      isPortalRole && focusStudent
        ? [...bundle.homework]
            .filter((h) => h.classId === focusStudent.classId)
            .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
        : bundle.homework,
    [bundle.homework, isPortalRole, focusStudent]
  );

  const pendingHwCount = focusStudent
    ? scopedHomework.filter(
        (h) => (h.submissions[focusStudent.id]?.status || 'pending') === 'pending'
      ).length
    : 0;
  const submittedHwCount = focusStudent ? scopedHomework.length - pendingHwCount : 0;

  const filteredHomework = useMemo(() => {
    if (!focusStudent || hwFilter === 'all') return scopedHomework;
    return scopedHomework.filter((h) => {
      const st = h.submissions[focusStudent.id]?.status || 'pending';
      return hwFilter === 'pending' ? st === 'pending' : st !== 'pending';
    });
  }, [scopedHomework, focusStudent, hwFilter]);

  const recentGrades = (isPortalRole ? focusStudentGrades : bundle.grades).slice(0, 6);

  return (
    <div className="space-y-6 animate-view-enter">
      {/* Header Banner */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs font-medium text-[#526071] tabular-nums">
            {bundle.institute.name} · {todayFormatted}
            {effectiveRole === 'student' && focusStudent
              ? ` · ${focusClass?.name || focusStudent.section}${focusStudent.rollNo ? ` · Roll ${focusStudent.rollNo}` : ''}`
              : ''}
          </p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-[#1E293B]">
            {effectiveRole === 'admin' && `${greeting}, ${user.displayName}`}
            {effectiveRole === 'teacher' && `${greeting}, ${user.displayName}`}
            {effectiveRole === 'parent' && `Family Portal · ${focusStudent?.fullName || 'Student Progress'}`}
            {effectiveRole === 'student' && `Student Workspace · ${focusStudent?.fullName || user.displayName}`}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {effectiveRole === 'admin' && (
            <button
              type="button"
              onClick={() => onNavigate('manage')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1E293B] transition-colors whitespace-nowrap min-h-[42px]"
            >
              <span>Manage Campus</span>
            </button>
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
          {effectiveRole === 'student' && (
            <button
              type="button"
              onClick={() => onNavigate('grades')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-4 py-2.5 text-xs font-semibold text-[#1B4332] transition-colors whitespace-nowrap min-h-[42px]"
            >
              <span>
                {pendingHwCount > 0 ? `Check Homework (${pendingHwCount})` : 'Check Homework'}
              </span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
          {isPortalRole && focusStudent && (
            <button
              type="button"
              onClick={async () => {
                const { exportStudentReportCardPdf } = await import('../services/pdfGenerator');
                exportStudentReportCardPdf({
                  institute: bundle.institute,
                  student: focusStudent,
                  classSection: focusClass || undefined,
                  grades: focusStudentGrades,
                  attendanceRate: focusAttSummary?.rate ?? 100,
                  termLabel: focusClass?.academicYear
                    ? `Cumulative ${focusClass.academicYear}`
                    : 'Cumulative Progress Report',
                });
              }}
              className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] transition-colors whitespace-nowrap min-h-[42px]"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Download Report Card PDF</span>
            </button>
          )}
        </div>
      </div>

      {/* Parent Sibling Switcher */}
      {effectiveRole === 'parent' && linkedStudents.length > 1 && focusStudent && (
        <div
          data-testid="overview-parent-student-switcher"
          className="bg-white rounded-2xl border border-[#E5DFD3] p-3.5 flex flex-wrap items-center gap-2"
        >
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526071] px-2">
            <Users className="w-3.5 h-3.5 text-[#1B4332]" />
            <span>Select Student ({linkedStudents.length}):</span>
          </span>
          {linkedStudents.map((child) => {
            const active = child.id === focusStudent.id;
            const childCls = switcherClasses.find((c) => c.id === child.classId);
            return (
              <button
                key={child.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectChild(child.id)}
                className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                    : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:bg-[#F3EFE6]'
                }`}
              >
                <span>{child.fullName}</span>
                <span className={`font-mono text-[11px] ${active ? 'text-[#FAF8F4]/80' : 'text-[#526071]'}`}>
                  {childCls ? `${childCls.gradeLevel} · ${childCls.section}` : `Sec ${child.section}`}
                  {child.rollNo ? ` · #${child.rollNo}` : ''}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Student & Parent Identity + Class Teacher Overview Card */}
      {isPortalRole && focusStudent && (
        <section className="bg-white rounded-2xl border border-[#E5DFD3] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <AvatarBox
              name={focusStudent.fullName}
              src={focusStudent.photoUrl}
              r2Key={focusStudent.photoKey}
              token={token}
              sizeClass="w-14 h-14"
              roundedClass="rounded-2xl"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-lg font-semibold text-[#1E293B] truncate">
                  {focusStudent.fullName}
                </h2>
                <span className="font-mono text-xs font-semibold text-[#1B4332]">
                  Roll {focusStudent.rollNo}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#526071]">
                <span className="inline-flex items-center gap-1">
                  <GraduationCap className="w-3.5 h-3.5 text-[#1B4332]" />
                  <span>{focusClass?.name || `Section ${focusStudent.section}`}</span>
                </span>
                <span className="font-mono">{focusStudent.admissionNo}</span>
                {focusStudent.bloodGroup && focusStudent.bloodGroup !== 'Not Set' && (
                  <span>Blood Group: <strong className="text-[#1E293B]">{focusStudent.bloodGroup}</strong></span>
                )}
                {focusClass?.room && (
                  <span>
                    {/^room\b/i.test(focusClass.room.trim())
                      ? focusClass.room.trim()
                      : `Room ${focusClass.room}`}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {focusClassTeacher && (
              <div className="text-left md:text-right mr-1">
                <div className="text-[11px] text-[#526071]">Class Incharge</div>
                <div className="text-xs font-semibold text-[#1E293B]">{focusClassTeacher.fullName}</div>
              </div>
            )}
            <button
              type="button"
              onClick={() => onNavigate('cards')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] transition-colors whitespace-nowrap min-h-[40px]"
            >
              <span>View ID Card</span>
            </button>
          </div>
        </section>
      )}

      {/* Compact Daily Jump Strip */}
      <div
        aria-label="Daily shortcuts"
        className="flex items-center gap-2 overflow-x-auto pb-1 no-scrollbar animate-slide-down"
      >
        {(effectiveRole === 'admin' || effectiveRole === 'teacher') ? (
          <>
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <CheckSquare className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Daily Roll Call</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('grades')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Tests &amp; Homework</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <Clock className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Timetable ({todaysSlots.length} today)</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('fees')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <Wallet className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>{effectiveRole === 'teacher' ? 'Class Fee Ledger' : 'Fee Ledger'}</span>
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => onNavigate('grades')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Homework &amp; Grades ({scopedHomework.length})</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('attendance')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <CheckSquare className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Request Leave / Attendance</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <Clock className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Timetable ({todaysSlots.length} today)</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('fees')}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap shrink-0 min-h-[40px]"
            >
              <Wallet className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Fee Ledger</span>
            </button>
          </>
        )}
      </div>

      {/* KPI Grid (Interactive Single-Elevation Cards) */}
      {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
        <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={() => onNavigate('students')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>{effectiveRole === 'teacher' ? 'My Class Students' : 'Enrolled Students'}</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
              {bundle.students.length}
            </div>
            <div className="mt-1 text-xs text-[#526071]">
              Across {bundle.classes.length} sections · {getAllSectionSubjects(bundle.classes).length} subjects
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

          <button
            type="button"
            onClick={() => onNavigate('fees')}
            className="group text-left bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive"
          >
            <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
              <span>{effectiveRole === 'teacher' ? 'Class Fee Collection' : 'Fee Collection'}</span>
              <ArrowUpRight className="w-3.5 h-3.5 opacity-40 group-hover:opacity-100 group-hover:text-[#1B4332] transition-opacity" />
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
              {formatCurrency(totalFeePaid)}
            </div>
            <div className="mt-1 text-xs text-[#526071] tabular-nums">
              {effectiveRole === 'teacher'
                ? `${formatCurrency(totalFeeOutstanding)} outstanding`
                : `of ${formatCurrency(totalFeeDue)} · ${pendingPayrollCount} payroll pending`}
            </div>
          </button>
        </section>
      )}

      {isPortalRole && focusStudent && (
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
            <div
              className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
                (focusAttSummary?.rate ?? 100) < 80 ? 'text-amber-700' : 'text-[#1E293B]'
              }`}
            >
              {focusAttSummary?.rate ?? 100}%
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  (focusAttSummary?.rate ?? 100) < 80 ? 'bg-amber-600' : 'bg-[#1B4332]'
                }`}
                style={{ width: `${focusAttSummary?.rate ?? 100}%` }}
              />
            </div>
            <div className="mt-1.5 text-xs text-[#526071] tabular-nums">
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
              {pendingHwCount} pending · {submittedHwCount} done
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
              {focusOutstanding === 0
                ? 'All invoices settled'
                : focusOverdueCount > 0
                ? `${focusOverdueCount} overdue invoice(s)`
                : nextDueInvoice
                ? `Next due ${nextDueInvoice.dueDate}`
                : 'Due this term'}
            </div>
          </button>
        </section>
      )}

      {/* Student / Parent Attendance Alert Banner */}
      {isPortalRole && focusStudent && focusAttSummary?.alertReason && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-xs font-medium text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              Attendance attention for <strong>{focusStudent.fullName}</strong>: {focusAttSummary.alertReason}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('attendance')}
            className="text-xs font-semibold text-amber-900 underline whitespace-nowrap self-start sm:self-auto"
          >
            Submit Leave / View Log
          </button>
        </div>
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
                    Attendance Alerts &amp; Parent Outreach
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
                <div className="mt-4 rounded-xl bg-[#FAF8F4] px-4 py-3.5 text-sm text-[#526071] flex items-center gap-3">
                  <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0" />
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

          {/* Student / Parent: Enhanced Homework Tracker */}
          {isPortalRole && focusStudent && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                    Homework Assignments
                  </h2>
                  <p className="text-xs text-[#526071] mt-0.5">
                    Track coursework, due dates, and teacher review notes for {focusStudent.fullName}.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl text-[11px] font-semibold">
                    {(['all', 'pending', 'submitted'] as const).map((key) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setHwFilter(key)}
                        className={`px-2.5 py-1 rounded-lg capitalize transition-colors ${
                          hwFilter === key
                            ? 'bg-white text-[#1B4332] shadow-sm'
                            : 'text-[#526071] hover:text-[#1E293B]'
                        }`}
                      >
                        {key}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {filteredHomework.length === 0 ? (
                <div className="mt-4 py-6 text-center text-xs text-[#526071]">
                  {scopedHomework.length === 0
                    ? 'No homework assignments posted for this class yet.'
                    : 'No homework tasks match this filter.'}
                </div>
              ) : (
                <div className="mt-4 divide-y divide-[#E5DFD3]">
                  {filteredHomework.slice(0, 5).map((hw) => {
                    const submission = hw.submissions[focusStudent.id];
                    const status = submission?.status || 'pending';
                    const isOverdue = status === 'pending' && hw.dueDate < todayIso;
                    return (
                      <div
                        key={hw.id}
                        className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-[#526071]">
                            <span className="font-semibold text-[#1E293B]">{hw.subject}</span>
                            <span>·</span>
                            <span className={isOverdue ? 'text-red-700 font-semibold' : ''}>
                              Due <span className="font-mono tabular-nums">{hw.dueDate}</span>
                              {isOverdue ? ' (Overdue)' : ''}
                            </span>
                          </div>
                          <div className="text-sm font-semibold text-[#1E293B]">{hw.title}</div>
                          {submission?.note && (
                            <div className="rounded-lg bg-[#FAF8F4] border border-[#E5DFD3] px-2.5 py-1.5 text-[11px] text-[#526071]">
                              <strong className="text-[#1E293B]">Teacher Note:</strong> {submission.note}
                            </div>
                          )}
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
                            className={`rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap min-h-[38px] border transition-colors shrink-0 ${
                              status === 'pending'
                                ? 'border-[#1B4332] text-[#1B4332] hover:bg-[#1B4332] hover:text-white'
                                : 'border-[#16A34A]/30 bg-emerald-50 text-[#16A34A]'
                            }`}
                          >
                            {status === 'pending' ? 'Mark Submitted' : status === 'reviewed' ? 'Reviewed' : 'Submitted'}
                          </button>
                        ) : (
                          <span
                            className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                              status === 'pending'
                                ? isOverdue
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                                : 'text-[#16A34A]'
                            }`}
                          >
                            {status === 'pending'
                              ? isOverdue
                                ? 'Overdue'
                                : 'Pending'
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
              <div className="mt-3 pt-3 border-t border-[#E5DFD3] flex justify-end">
                <button
                  type="button"
                  onClick={() => onNavigate('grades')}
                  className="text-xs font-semibold text-[#1B4332] hover:underline"
                >
                  Open Full Homework &amp; Grades
                </button>
              </div>
            </div>
          )}

          {/* Student / Parent: Subject-Wise Performance Breakdown */}
          {isPortalRole && focusStudent && subjectBreakdown.length > 0 && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
              <div className="flex items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                    Subject Performance Snapshot
                  </h2>
                  <p className="text-xs text-[#526071] mt-0.5">
                    Average scores across recorded assessments by subject.
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B4332]">
                  <Award className="w-3.5 h-3.5" />
                  <span>Top: {subjectBreakdown[0].subject}</span>
                </span>
              </div>

              <div className="mt-4 space-y-3">
                {subjectBreakdown.slice(0, 6).map((item) => (
                  <div key={item.subject} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#1E293B] truncate">
                        {item.subject}
                        <span className="ml-1.5 font-normal text-[#526071]">
                          ({item.count} {item.count === 1 ? 'assessment' : 'assessments'})
                        </span>
                      </span>
                      <span
                        className={`font-mono font-semibold tabular-nums shrink-0 ${
                          item.average >= 80
                            ? 'text-[#1B4332]'
                            : item.average >= 60
                            ? 'text-amber-700'
                            : 'text-red-700'
                        }`}
                      >
                        {item.average}% · {item.letterGrade}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#F3EFE6] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          item.average >= 80
                            ? 'bg-[#1B4332]'
                            : item.average >= 60
                            ? 'bg-amber-600'
                            : 'bg-red-600'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, item.average))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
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
                      {!isPortalRole && <th className="py-2.5 pr-3">Student</th>}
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
                          {!isPortalRole && (
                            <td className="py-3 pr-3 font-medium text-[#1E293B]">
                              {st?.fullName || 'Student'}
                            </td>
                          )}
                          <td className="py-3 pr-3 text-[#526071] text-xs">
                            <span className="font-semibold text-[#1E293B]">{g.subject}</span> · {g.assessmentName}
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

        {/* Right Column: Fee Summary (Portal), Today's Schedule, Announcements & Calendar */}
        <section className="lg:col-span-5 space-y-6">
          {/* Student / Parent: Tuition & Fee Summary Card */}
          {isPortalRole && focusStudent && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                    Fee Summary
                  </h2>
                  <p className="text-xs text-[#526071]">
                    Tuition balance &amp; payment receipts for {focusStudent.fullName}.
                  </p>
                </div>
                <Wallet className="w-4 h-4 text-[#1B4332] shrink-0" />
              </div>

              <div className="grid grid-cols-3 gap-2.5 text-center">
                <div className="rounded-xl bg-[#FAF8F4] border border-[#E5DFD3] p-2.5">
                  <div className="text-[11px] text-[#526071]">Billed</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-[#1E293B] tabular-nums">
                    {formatCurrency(focusFeeDue)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF8F4] border border-[#E5DFD3] p-2.5">
                  <div className="text-[11px] text-[#526071]">Paid</div>
                  <div className="mt-0.5 font-mono text-xs font-semibold text-[#16A34A] tabular-nums">
                    {formatCurrency(focusFeePaid)}
                  </div>
                </div>
                <div className="rounded-xl bg-[#FAF8F4] border border-[#E5DFD3] p-2.5">
                  <div className="text-[11px] text-[#526071]">Balance</div>
                  <div
                    className={`mt-0.5 font-mono text-xs font-semibold tabular-nums ${
                      focusOutstanding > 0 ? 'text-amber-700' : 'text-[#16A34A]'
                    }`}
                  >
                    {formatCurrency(focusOutstanding)}
                  </div>
                </div>
              </div>

              {nextDueInvoice && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-amber-900 truncate">{nextDueInvoice.title}</div>
                    <div className="text-[11px] text-amber-800">
                      Due <span className="font-mono tabular-nums">{nextDueInvoice.dueDate}</span>
                    </div>
                  </div>
                  <span className="font-mono font-semibold text-amber-900 tabular-nums shrink-0">
                    {formatCurrency(getFeeRemaining(nextDueInvoice))}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('fees')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] transition-colors"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Open Fee Ledger</span>
                </button>
                {latestPaidInvoice && (
                  <button
                    type="button"
                    onClick={async () => {
                      const { exportFeeReceiptPdf } = await import('../services/pdfGenerator');
                      exportFeeReceiptPdf({
                        institute: bundle.institute,
                        student: focusStudent,
                        invoice: latestPaidInvoice,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] transition-colors"
                  >
                    <FileDown className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Latest Receipt PDF</span>
                  </button>
                )}
              </div>
            </div>
          )}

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
              <div className="mt-4 space-y-2">
                {todaysSlots.slice(0, 6).map((slot) => {
                  const cls = bundle.classes.find((c) => c.id === slot.classId);
                  const teacher = slot.teacherId ? teacherById.get(slot.teacherId) : null;
                  const isHighlighted = isPortalRole && slot.id === highlightedSlotId;
                  return (
                    <div
                      key={slot.id}
                      className={`rounded-xl px-3 py-2.5 flex items-center justify-between gap-3 border ${
                        isHighlighted
                          ? 'border-[#1B4332]/40 bg-[#1B4332]/5'
                          : 'border-transparent hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#1E293B] truncate">
                            {slot.subject}
                          </span>
                          {isHighlighted && (
                            <span className="text-[10px] font-semibold text-[#1B4332]">
                              Next / Now
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-[#526071] truncate">
                          {teacher ? teacher.fullName : cls?.name || 'Class'}
                          {slot.room
                            ? ` · ${
                                /^room\b/i.test(slot.room.trim())
                                  ? slot.room.trim()
                                  : `Room ${slot.room}`
                              }`
                            : ''}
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

            {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
              <div className="mt-4 pt-4 border-t border-[#E5DFD3] flex items-center justify-between text-xs">
                <span className="text-[#526071]">
                  {effectiveRole === 'teacher'
                    ? 'Manage fees for your assigned class?'
                    : 'Need to record fee payments?'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate('fees')}
                  className="inline-flex items-center gap-1 font-semibold text-[#1B4332] hover:underline"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>{effectiveRole === 'teacher' ? 'Class Fee Ledger' : 'Open Fee Ledger'}</span>
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
