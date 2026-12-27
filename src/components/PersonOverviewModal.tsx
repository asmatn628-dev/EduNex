import React, { useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  Check,
  Clock,
  Copy,
  CreditCard,
  Edit3,
  FileDown,
  IdCard,
  KeyRound,
  Mail,
  MessageCircle,
  Phone,
  Trash2,
  TrendingUp,
  User,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import type {
  InstituteBundle,
  StudentRecord,
  TeacherProfile,
  UserRole,
} from '../types/school';
import { buildWhatsAppLink, formatCurrency } from '../utils/grading';
import {
  computeStudentAnalytics,
  computeTeacherAnalytics,
} from '../utils/personAnalytics';
import {
  buildParentTempPassword,
  buildStudentTempPassword,
  buildTeacherTempPassword,
  extractClassToken,
} from '../utils/credentials';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';
import { getGuardianRelationLabel } from '../utils/studentIdentity';
import { formatAttendanceStatusLabel } from '../utils/leaveAttendance';
import { AvatarBox } from './AvatarBox';

export type OverviewTarget =
  | { kind: 'student'; id: string }
  | { kind: 'teacher'; id: string };

interface PersonOverviewModalProps {
  target: OverviewTarget | null;
  bundle: InstituteBundle;
  userRole: UserRole;
  token: string | null;
  onClose: () => void;
  onEditStudent?: (student: StudentRecord) => void;
  onDeleteStudent?: (student: StudentRecord) => void;
  onEditTeacher?: (teacher: TeacherProfile) => void;
  onDeleteTeacher?: (teacher: TeacherProfile) => void;
  onNavigate?: (tab: string) => void;
  onOpenStudent?: (studentId: string) => void;
  onOpenTeacher?: (teacherId: string) => void;
  onShowToast?: (message: string) => void;
  canAccessStudentCards?: boolean;
  canManageFees?: boolean;
}

const ATT_DOT_COLOR: Record<string, string> = {
  present: 'bg-[#1B4332]',
  late: 'bg-amber-500',
  absent: 'bg-red-500',
  excused: 'bg-sky-500',
  leave: 'bg-sky-500',
};

export const PersonOverviewModal: React.FC<PersonOverviewModalProps> = ({
  target,
  bundle,
  userRole,
  token,
  onClose,
  onEditStudent,
  onDeleteStudent,
  onEditTeacher,
  onDeleteTeacher,
  onNavigate,
  onOpenStudent,
  onOpenTeacher,
  onShowToast,
  canAccessStudentCards = true,
  canManageFees = true,
}) => {
  const [activeTab, setActiveTab] = useState<'overview' | 'info' | 'activity'>('overview');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [exportingPdf, setExportingPdf] = useState<string | null>(null);

  const lastTargetRef = useRef<OverviewTarget | null>(target);
  if (target) {
    lastTargetRef.current = target;
  }
  const activeTarget = target ?? lastTargetRef.current;

  const isOpen = Boolean(target);
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(isOpen);
  useBodyScrollLock(mounted);
  useSystemBack(isOpen, onClose, 52);

  const student =
    activeTarget?.kind === 'student'
      ? bundle.students.find((s) => s.id === activeTarget.id) ?? null
      : null;
  const teacher =
    activeTarget?.kind === 'teacher'
      ? bundle.teachers.find((t) => t.id === activeTarget.id) ?? null
      : null;

  const studentClass = useMemo(
    () => (student ? bundle.classes.find((c) => c.id === student.classId) : undefined),
    [bundle.classes, student]
  );

  const classTeacher = useMemo(
    () =>
      studentClass?.classTeacherId
        ? bundle.teachers.find((t) => t.id === studentClass.classTeacherId)
        : undefined,
    [bundle.teachers, studentClass]
  );

  const studentAnalytics = useMemo(
    () =>
      student
        ? computeStudentAnalytics({
            student,
            attendance: bundle.attendance,
            grades: bundle.grades,
            fees: bundle.fees,
            homework: bundle.homework,
            leaveRequests: bundle.leaveRequests,
            calendarEvents: bundle.calendarEvents,
          })
        : null,
    [
      bundle.attendance,
      bundle.calendarEvents,
      bundle.fees,
      bundle.grades,
      bundle.homework,
      bundle.leaveRequests,
      student,
    ]
  );

  const teacherAnalytics = useMemo(
    () =>
      teacher
        ? computeTeacherAnalytics({
            teacher,
            classes: bundle.classes,
            students: bundle.students,
            grades: bundle.grades,
            homework: bundle.homework,
            payroll: bundle.payroll,
            teacherAttendance: bundle.teacherAttendance,
            timetable: bundle.timetable,
            leaveRequests: bundle.leaveRequests,
          })
        : null,
    [
      bundle.classes,
      bundle.grades,
      bundle.homework,
      bundle.leaveRequests,
      bundle.payroll,
      bundle.students,
      bundle.teacherAttendance,
      bundle.timetable,
      teacher,
    ]
  );

  if (!mounted || !activeTarget || (!student && !teacher)) return null;

  const isAdmin = userRole === 'admin';
  const canManageAcademics = userRole === 'admin' || userRole === 'teacher';

  const handleCopy = (label: string, value: string, key: string) => {
    if (!value) return;
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedKey(key);
    onShowToast?.(`${label} copied.`);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleExportReportCard = async (stu: StudentRecord) => {
    setExportingPdf('report');
    try {
      const { exportStudentReportCardPdf, resolveStudentPhotoDataUrl } = await import(
        '../services/pdfGenerator'
      );
      const photoDataUrl = await resolveStudentPhotoDataUrl(stu, token);
      exportStudentReportCardPdf({
        institute: bundle.institute,
        student: stu,
        classSection: studentClass,
        grades: bundle.grades.filter((g) => g.studentId === stu.id),
        attendanceRate: studentAnalytics?.attendance.rate ?? 100,
        termLabel: studentClass?.academicYear || 'Cumulative Report',
        photoDataUrl,
      });
      onShowToast?.(`Report card PDF downloaded for ${stu.fullName}.`);
    } finally {
      setExportingPdf(null);
    }
  };

  const handleExportIdCard = async (stu: StudentRecord) => {
    setExportingPdf('id');
    try {
      const { exportStudentIdCardPdf, resolveStudentPhotoDataUrl } = await import(
        '../services/pdfGenerator'
      );
      const photoDataUrl = await resolveStudentPhotoDataUrl(stu, token);
      exportStudentIdCardPdf({
        institute: bundle.institute,
        student: stu,
        classSection: studentClass,
        template: 'classic',
        photoDataUrl,
      });
      onShowToast?.(`ID card PDF downloaded for ${stu.fullName}.`);
    } finally {
      setExportingPdf(null);
    }
  };

  const handleExportTeacherPayroll = async (tch: TeacherProfile) => {
    const currentMonth = new Date().toISOString().slice(0, 7);
    const { exportPayrollReportPdf } = await import('../services/pdfGenerator');
    exportPayrollReportPdf({
      institute: bundle.institute,
      month: currentMonth,
      teachers: [tch],
      payroll: bundle.payroll.filter((p) => p.teacherId === tch.id),
      teacherAttendance: bundle.teacherAttendance.filter((a) => a.teacherId === tch.id),
    });
    onShowToast?.(`Payroll PDF downloaded for ${tch.fullName}.`);
  };

  const renderStudentContent = (stu: StudentRecord) => {
    const stats = studentAnalytics!;
    const att = stats.attendance;
    const totalAtt = att.totalDays || 1;
    const classToken = extractClassToken(studentClass?.gradeLevel || studentClass?.name || stu.section);
    const stuCred = bundle.credentialStatuses?.[`student:${stu.id}`];
    const parCred = bundle.credentialStatuses?.[`parent:${stu.id}`];
    const showStuTemp = isAdmin && (stuCred?.mustChangePassword ?? true);
    const showParTemp = isAdmin && (parCred?.mustChangePassword ?? true);
    const relLabel = getGuardianRelationLabel(stu);
    const stuTempPw = buildStudentTempPassword(classToken, stu.rollNo, stu.fullName);
    const parTempPw = buildParentTempPassword(classToken, stu.rollNo, stu.guardianName || relLabel);
    const waPhone = stu.guardianPhone || stu.phone || '';
    const waMsg = `Hello ${stu.guardianName || relLabel}, update regarding ${stu.fullName} (${studentClass?.name || stu.section}): Attendance ${att.rate}%, Avg Score ${stats.academics.averagePercentage}%, Fee Balance ${formatCurrency(stats.fees.balance)}.`;

    return (
      <>
        {/* Header */}
        <div className="sticky top-0 z-10 border-b border-[#1E293B]/10 bg-[#FAF8F4] px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3.5">
              <AvatarBox
                name={stu.fullName}
                src={stu.photoUrl}
                r2Key={stu.photoKey}
                token={token}
                sizeClass="h-14 w-14 text-lg"
                roundedClass="rounded-2xl"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate font-serif text-xl font-bold text-[#1E293B]">
                    {stu.fullName}
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      stu.status === 'active'
                        ? 'bg-[#1B4332]/10 text-[#1B4332]'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {stu.status === 'active' ? 'Active' : 'Inactive'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">
                  {studentClass?.name || `Section ${stu.section}`} · Roll #{stu.rollNo} · {stu.admissionNo}
                </p>
                {classTeacher && (
                  <button
                    type="button"
                    onClick={() => onOpenTeacher?.(classTeacher.id)}
                    className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[#1B4332] hover:underline"
                  >
                    <Users className="h-3 w-3" />
                    Class Incharge: {classTeacher.fullName}
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close overview"
              className="rounded-xl p-1.5 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Quick Actions Bar */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {canManageAcademics && waPhone && (
              <>
                <a
                  href={`tel:${waPhone}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] transition hover:bg-slate-50"
                >
                  <Phone className="h-3.5 w-3.5 text-[#1B4332]" />
                  Call
                </a>
                <a
                  href={buildWhatsAppLink(waPhone, waMsg)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] px-3 py-1.5 text-xs font-medium text-[#FAF8F4] transition hover:bg-[#143326]"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp
                </a>
              </>
            )}
            {stu.guardianEmail && (
              <a
                href={`mailto:${stu.guardianEmail}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] transition hover:bg-slate-50"
              >
                <Mail className="h-3.5 w-3.5 text-slate-600" />
                Email
              </a>
            )}
            <button
              type="button"
              disabled={exportingPdf !== null}
              onClick={() => void handleExportReportCard(stu)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] transition hover:bg-slate-50 disabled:opacity-60"
            >
              <FileDown className="h-3.5 w-3.5 text-[#1B4332]" />
              {exportingPdf === 'report' ? 'Preparing...' : 'Report PDF'}
            </button>
            <button
              type="button"
              disabled={exportingPdf !== null}
              onClick={() => void handleExportIdCard(stu)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] transition hover:bg-slate-50 disabled:opacity-60"
            >
              <IdCard className="h-3.5 w-3.5 text-[#1B4332]" />
              {exportingPdf === 'id' ? 'Preparing...' : 'ID Card PDF'}
            </button>
            {isAdmin && onEditStudent && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditStudent(stu);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-[#1B4332]/8 px-3 py-1.5 text-xs font-semibold text-[#1B4332] transition hover:bg-[#1B4332]/15"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit
              </button>
            )}
          </div>

          {/* Sub-tabs */}
          <div className="mt-4 flex gap-1 rounded-xl bg-[#1E293B]/6 p-1">
            {(['overview', 'info', 'activity'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setActiveTab(t)}
                className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === t
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-slate-600 hover:text-[#1E293B]'
                }`}
              >
                {t === 'overview' ? 'Analytics' : t === 'info' ? 'Information' : 'History & Fees'}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div key={`stu-tab-${activeTab}`} className="space-y-5 px-5 py-5 edunex-tab-enter">
          {activeTab === 'overview' && (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Attendance</div>
                  <div className="mt-1 text-xl font-bold text-[#1B4332]">{att.rate}%</div>
                  <div className="text-[11px] text-slate-500">{att.totalDays} days logged</div>
                </div>
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Average Score</div>
                  <div className="mt-1 text-xl font-bold text-[#1E293B]">
                    {stats.academics.totalAssessments > 0
                      ? `${stats.academics.averagePercentage}%`
                      : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {stats.academics.totalAssessments > 0
                      ? `GPA ${stats.academics.gpa.toFixed(2)} (${stats.academics.letterGrade})`
                      : 'No grades yet'}
                  </div>
                </div>
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Fee Balance</div>
                  <div
                    className={`mt-1 text-xl font-bold ${
                      stats.fees.balance > 0 ? 'text-amber-700' : 'text-[#1B4332]'
                    }`}
                  >
                    {formatCurrency(stats.fees.balance)}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {stats.fees.collectionRate}% collected
                  </div>
                </div>
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Homework</div>
                  <div className="mt-1 text-xl font-bold text-[#1E293B]">
                    {stats.homework.assigned > 0 ? `${stats.homework.completionRate}%` : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {stats.homework.submitted}/{stats.homework.assigned} submitted
                  </div>
                </div>
              </div>

              {/* Attendance Breakdown */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                    <Calendar className="h-4 w-4 text-[#1B4332]" />
                    Attendance Breakdown
                  </h3>
                  {att.alertReason && (
                    <span className="rounded-lg bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                      {att.alertReason}
                    </span>
                  )}
                </div>
                <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="bg-[#1B4332] transition-all"
                    style={{ width: `${(att.presentDays / totalAtt) * 100}%` }}
                  />
                  <div
                    className="bg-amber-400 transition-all"
                    style={{ width: `${(att.lateDays / totalAtt) * 100}%` }}
                  />
                  <div
                    className="bg-sky-400 transition-all"
                    style={{ width: `${(att.excusedDays / totalAtt) * 100}%` }}
                  />
                  <div
                    className="bg-red-500 transition-all"
                    style={{ width: `${(att.absentDays / totalAtt) * 100}%` }}
                  />
                </div>
                <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2 text-center text-xs">
                  <div className="rounded-xl bg-[#1B4332]/6 py-2">
                    <div className="font-bold text-[#1B4332]">{att.presentDays}</div>
                    <div className="text-[10px] text-slate-600">Present</div>
                  </div>
                  <div className="rounded-xl bg-amber-50 py-2">
                    <div className="font-bold text-amber-700">{att.lateDays}</div>
                    <div className="text-[10px] text-slate-600">Late</div>
                  </div>
                  <div className="rounded-xl bg-sky-50 py-2">
                    <div className="font-bold text-sky-700">{att.excusedDays}</div>
                    <div className="text-[10px] text-slate-600">Leave</div>
                  </div>
                  <div className="rounded-xl bg-red-50 py-2">
                    <div className="font-bold text-red-700">{att.absentDays}</div>
                    <div className="text-[10px] text-slate-600">Absent</div>
                  </div>
                  <div className="rounded-xl bg-emerald-50 py-2">
                    <div className="font-bold text-emerald-800">{att.holidayDays}</div>
                    <div className="text-[10px] text-slate-600">Holidays</div>
                  </div>
                </div>
                {stats.recentAttendance.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
                    <span className="mr-1 text-[11px] font-medium text-slate-500">Recent:</span>
                    {stats.recentAttendance.map((rec) => (
                      <div
                        key={rec.id}
                        title={`${rec.date}: ${formatAttendanceStatusLabel(rec.status)}${rec.note ? ` (${rec.note})` : ''}`}
                        className="flex flex-col items-center gap-0.5"
                      >
                        <span
                          className={`h-2.5 w-2.5 rounded-full ${
                            ATT_DOT_COLOR[rec.status] || 'bg-slate-300'
                          }`}
                        />
                        <span className="text-[9px] text-slate-400">{rec.date.slice(5)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Subject Performance Analytics */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                    <TrendingUp className="h-4 w-4 text-[#1B4332]" />
                    Subject Performance
                  </h3>
                  <span className="text-xs font-medium text-slate-500">
                    {stats.academics.standing}
                  </span>
                </div>
                {stats.academics.subjectBreakdown.length === 0 ? (
                  <p className="mt-3 text-xs text-slate-500">
                    No test or exam grades recorded yet for this student.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {stats.academics.subjectBreakdown.map((sub) => (
                      <div key={sub.subject}>
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-[#1E293B]">{sub.subject}</span>
                          <span className="text-slate-600">
                            <strong className="text-[#1B4332]">{sub.averagePercentage}%</strong> ·{' '}
                            {sub.latestScore}/{sub.latestMaxScore} ({sub.latestLetter})
                          </span>
                        </div>
                        <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className={`h-full rounded-full transition-all ${
                              sub.averagePercentage >= 80
                                ? 'bg-[#1B4332]'
                                : sub.averagePercentage >= 60
                                ? 'bg-amber-500'
                                : 'bg-red-500'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(4, sub.averagePercentage))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Fee Progress Bar */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                    <CreditCard className="h-4 w-4 text-[#1B4332]" />
                    Fee Summary
                  </h3>
                  <span className="text-xs font-semibold text-[#1B4332]">
                    {formatCurrency(stats.fees.totalPaid)} / {formatCurrency(stats.fees.totalDue)}
                  </span>
                </div>
                <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-[#1B4332] transition-all"
                    style={{ width: `${stats.fees.collectionRate}%` }}
                  />
                </div>
                <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-slate-600">
                  <span>Paid: {stats.fees.paidCount}</span>
                  <span>Partial: {stats.fees.partialCount}</span>
                  <span>Unpaid: {stats.fees.unpaidCount}</span>
                  {stats.fees.overdueCount > 0 && (
                    <span className="font-semibold text-red-600">
                      Overdue: {stats.fees.overdueCount}
                    </span>
                  )}
                </div>
              </div>

              {/* Quick Module Shortcuts */}
              {onNavigate && (
                <div className="flex flex-wrap gap-2">
                  {canManageAcademics && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('attendance');
                      }}
                      className="rounded-xl border border-[#1E293B]/12 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-50"
                    >
                      Open Attendance
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigate('grades');
                    }}
                    className="rounded-xl border border-[#1E293B]/12 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-50"
                  >
                    Open Grades
                  </button>
                  {canManageFees && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('fees');
                      }}
                      className="rounded-xl border border-[#1E293B]/12 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-50"
                    >
                      Open Fees
                    </button>
                  )}
                  {canAccessStudentCards && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('cards');
                      }}
                      className="rounded-xl border border-[#1E293B]/12 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-50"
                    >
                      Open ID Cards
                    </button>
                  )}
                </div>
              )}
            </>
          )}

          {activeTab === 'info' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <User className="h-4 w-4 text-[#1B4332]" />
                  Student & Family Details
                </h3>
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-500">Full Name</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{stu.fullName}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Admission No</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{stu.admissionNo || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Class / Section</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">
                      {studentClass?.name || stu.section}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Roll Number</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{stu.rollNo || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Student Phone (Login)</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{stu.phone || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Blood Group</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">
                      {stu.bloodGroup || 'Not Set'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{relLabel} Name</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">
                      {stu.guardianName || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{relLabel} Phone (Login)</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">
                      {stu.guardianPhone || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">{relLabel} Email (Updates)</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">
                      {stu.guardianEmail || '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Date of Birth</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{stu.dob || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Monthly Fee</dt>
                    <dd className="mt-0.5 font-semibold text-[#1B4332]">
                      {stu.monthlyFee && stu.monthlyFee > 0
                        ? formatCurrency(stu.monthlyFee)
                        : '—'}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Address</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{stu.address || '—'}</dd>
                  </div>
                  {[
                    ['CNIC / B-Form', stu.cnic],
                    ['Gender', stu.gender ? stu.gender[0].toUpperCase() + stu.gender.slice(1) : undefined],
                    ['Caste', stu.caste],
                    ['Mother Tongue', stu.motherTongue],
                    ['Religion', stu.religion],
                    ['Nationality', stu.nationality],
                    ['Place of Birth', stu.birthPlace],
                    [`${relLabel} CNIC`, stu.guardianCnic],
                    [`${relLabel} Occupation`, stu.guardianOccupation],
                    [`${relLabel} Education`, stu.guardianEducation],
                    [`${relLabel} Caste`, stu.guardianCaste],
                    [`${relLabel} Language`, stu.guardianMotherTongue],
                    [`${relLabel} Address`, stu.guardianAddress],
                  ]
                    .filter(([, val]) => Boolean(val && String(val).trim()))
                    .map(([label, val]) => (
                      <div key={String(label)}>
                        <dt className="text-slate-500">{label}</dt>
                        <dd className="mt-0.5 font-semibold text-[#1E293B]">{val}</dd>
                      </div>
                    ))}
                </dl>
              </div>

              {isAdmin && (showStuTemp || showParTemp || Boolean(parCred && !parCred.mustChangePassword)) && (
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                    <KeyRound className="h-4 w-4 text-[#1B4332]" />
                    {showStuTemp || showParTemp ? 'Login Credentials' : 'Login Status'}
                  </h3>
                  <div className="space-y-2.5 text-xs">
                    {showStuTemp && (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF8F4] px-3 py-2">
                        <div>
                          <div className="font-semibold text-[#1E293B] flex items-center gap-2">
                            <span>Student Login</span>
                            <span
                              className={`text-[10px] font-semibold ${
                                stu.loginEnabled === true ? 'text-[#16A34A]' : 'text-[#526071]'
                              }`}
                            >
                              {stu.loginEnabled === true ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                          <div className="text-slate-600">
                            {stu.phone || stu.guardianPhone || 'No phone set'} · Temp password:{' '}
                            <code className="font-mono font-bold text-[#1B4332]">{stuTempPw}</code>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy('Student temp password', stuTempPw, 'stuPw')}
                          className="rounded-lg border border-[#1E293B]/15 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
                        >
                          {copiedKey === 'stuPw' ? (
                            <Check className="h-3.5 w-3.5 text-[#1B4332]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    )}
                    {showParTemp ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF8F4] px-3 py-2">
                        <div>
                          <div className="font-semibold text-[#1E293B] flex items-center gap-2">
                            <span>{relLabel} Login</span>
                            <span
                              className={`text-[10px] font-semibold ${
                                stu.parentLoginEnabled === true ? 'text-[#16A34A]' : 'text-[#526071]'
                              }`}
                            >
                              {stu.parentLoginEnabled === true ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                          <div className="text-slate-600">
                            {stu.guardianPhone || stu.phone || 'No phone set'} · Temp password:{' '}
                            <code className="font-mono font-bold text-[#1B4332]">{parTempPw}</code>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleCopy(`${relLabel} temp password`, parTempPw, 'parPw')}
                          className="rounded-lg border border-[#1E293B]/15 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
                        >
                          {copiedKey === 'parPw' ? (
                            <Check className="h-3.5 w-3.5 text-[#1B4332]" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    ) : parCred && !parCred.mustChangePassword ? (
                      <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF8F4] px-3 py-2">
                        <div>
                          <div className="font-semibold text-[#1E293B] flex items-center gap-2">
                            <span>{relLabel} Login</span>
                            <span
                              className={`text-[10px] font-semibold ${
                                stu.parentLoginEnabled === true ? 'text-[#16A34A]' : 'text-[#526071]'
                              }`}
                            >
                              {stu.parentLoginEnabled === true ? 'Enabled' : 'Disabled'}
                            </span>
                          </div>
                          <div className="text-slate-600">
                            {stu.guardianPhone || stu.phone || 'No phone set'} ·{' '}
                            <span className="font-mono font-semibold text-emerald-700">
                              Password set
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              )}

              {isAdmin && onDeleteStudent && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onDeleteStudent(stu);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Student
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'activity' && (
            <div className="space-y-4">
              {/* Recent Grades */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <Award className="h-4 w-4 text-[#1B4332]" />
                  Recent Assessments
                </h3>
                {stats.academics.recentGrades.length === 0 ? (
                  <p className="text-xs text-slate-500">No assessments recorded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stats.academics.recentGrades.map((g) => (
                      <div key={g.id} className="flex items-center justify-between py-2 text-xs">
                        <div>
                          <div className="font-semibold text-[#1E293B]">
                            {g.subject} · {g.assessmentName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {g.gradedAt} · {g.term}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-bold text-[#1B4332]">
                            {g.score}/{g.maxScore}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {g.percentage}% ({g.letterGrade})
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Fee Invoices */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <Wallet className="h-4 w-4 text-[#1B4332]" />
                  Fee Invoices
                </h3>
                {stats.fees.invoices.length === 0 ? (
                  <p className="text-xs text-slate-500">No fee invoices issued yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stats.fees.invoices.map((inv) => (
                      <div key={inv.id} className="flex items-center justify-between py-2 text-xs">
                        <div>
                          <div className="font-semibold text-[#1E293B]">{inv.title}</div>
                          <div className="text-[11px] text-slate-500">
                            Due {inv.dueDate} · {inv.term}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="font-bold text-[#1E293B]">
                            {formatCurrency(inv.amountPaid)} / {formatCurrency(inv.amountDue)}
                          </div>
                          <div
                            className={`text-[10px] font-semibold uppercase ${
                              inv.waived || (inv.amountDue <= 0 && inv.amountPaid <= 0 && inv.status === 'paid')
                                ? 'text-slate-500'
                                : inv.status === 'paid'
                                ? 'text-[#1B4332]'
                                : inv.status === 'overdue'
                                ? 'text-red-600'
                                : 'text-amber-700'
                            }`}
                          >
                            {inv.waived || (inv.amountDue <= 0 && inv.amountPaid <= 0 && inv.status === 'paid')
                              ? 'waived'
                              : inv.status}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Leave Requests */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <Clock className="h-4 w-4 text-[#1B4332]" />
                  Leave Requests ({stats.leaves.total})
                </h3>
                {stats.leaves.recent.length === 0 ? (
                  <p className="text-xs text-slate-500">No leave requests submitted.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stats.leaves.recent.map((lv) => (
                      <div key={lv.id} className="flex items-center justify-between py-2 text-xs">
                        <div>
                          <div className="font-semibold capitalize text-[#1E293B]">{lv.category}</div>
                          <div className="text-[11px] text-slate-500">
                            {lv.startDate} to {lv.endDate} · {lv.reason}
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                            lv.status === 'approved'
                              ? 'bg-[#1B4332]/10 text-[#1B4332]'
                              : lv.status === 'rejected'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {lv.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </>
    );
  };

  const renderTeacherContent = (tch: TeacherProfile) => {
    const stats = teacherAnalytics!;
    const att = stats.attendance;
    const totalAtt = att.totalDays || 1;
    const cred = bundle.credentialStatuses?.[`teacher:${tch.id}`];
    const showTemp = isAdmin && (cred?.mustChangePassword ?? true);
    const tempPw = buildTeacherTempPassword(stats.payroll.monthlyNet, tch.fullName);
    const waMsg = `Hello ${tch.fullName}, reaching out from ${bundle.institute.name}.`;

    return (
      <>
        {/* Header */}
        <div className="sticky top-0 z-10 border-b border-[#1E293B]/10 bg-[#FAF8F4] px-5 pb-4 pt-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3.5">
              <AvatarBox
                name={tch.fullName}
                src={tch.avatarUrl}
                token={token}
                sizeClass="h-14 w-14 text-lg"
                roundedClass="rounded-2xl"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="truncate font-serif text-xl font-bold text-[#1E293B]">
                    {tch.fullName}
                  </h2>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      tch.status === 'active'
                        ? 'bg-[#1B4332]/10 text-[#1B4332]'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {tch.status === 'active' ? 'Active' : 'On Leave'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-600">
                  {tch.department || 'Academic Faculty'} · {tch.employeeNo}
                </p>
                {tch.subjects.length > 0 && (
                  <p className="mt-1 truncate text-[11px] font-medium text-[#1B4332]">
                    {tch.subjects.join(' · ')}
                  </p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close overview"
              className="rounded-xl p-1.5 text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Quick Actions Bar */}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            {canManageAcademics && tch.phone && (
              <>
                <a
                  href={`tel:${tch.phone}`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] transition hover:bg-slate-50"
                >
                  <Phone className="h-3.5 w-3.5 text-[#1B4332]" />
                  Call
                </a>
                <a
                  href={buildWhatsAppLink(tch.phone, waMsg)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] px-3 py-1.5 text-xs font-medium text-[#FAF8F4] transition hover:bg-[#143326]"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WhatsApp
                </a>
              </>
            )}
            {tch.email && (
              <a
                href={`mailto:${tch.email}`}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] transition hover:bg-slate-50"
              >
                <Mail className="h-3.5 w-3.5 text-slate-600" />
                Email
              </a>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => handleExportTeacherPayroll(tch)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#1E293B]/15 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] transition hover:bg-slate-50"
              >
                <FileDown className="h-3.5 w-3.5 text-[#1B4332]" />
                Payroll PDF
              </button>
            )}
            {isAdmin && onEditTeacher && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditTeacher(tch);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-[#1B4332]/8 px-3 py-1.5 text-xs font-semibold text-[#1B4332] transition hover:bg-[#1B4332]/15"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit
              </button>
            )}
          </div>

          {/* Sub-tabs */}
          <div className="mt-4 flex gap-1 rounded-xl bg-[#1E293B]/6 p-1">
            {(['overview', 'info', 'activity'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setActiveTab(t)}
                className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === t
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-slate-600 hover:text-[#1E293B]'
                }`}
              >
                {t === 'overview' ? 'Analytics' : t === 'info' ? 'Information' : 'Classes & Payroll'}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div key={`tch-tab-${activeTab}`} className="space-y-5 px-5 py-5 edunex-tab-enter">
          {activeTab === 'overview' && (
            <>
              {/* KPI Strip */}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Students Reached</div>
                  <div className="mt-1 text-xl font-bold text-[#1B4332]">
                    {stats.totalStudentsReached}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {stats.assignedSections.length} section(s)
                  </div>
                </div>
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Attendance</div>
                  <div className="mt-1 text-xl font-bold text-[#1E293B]">{att.rate}%</div>
                  <div className="text-[11px] text-slate-500">{att.totalDays} days logged</div>
                </div>
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Weekly Periods</div>
                  <div className="mt-1 text-xl font-bold text-[#1E293B]">
                    {stats.teaching.weeklyPeriods}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {stats.teaching.subjectsCount} subject(s)
                  </div>
                </div>
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-3">
                  <div className="text-[11px] font-medium text-slate-500">Monthly Net</div>
                  <div className="mt-1 text-xl font-bold text-[#1B4332]">
                    {isAdmin ? formatCurrency(stats.payroll.monthlyNet) : '—'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isAdmin ? `${stats.payroll.paidRecords} paid cycle(s)` : 'Admin only'}
                  </div>
                </div>
              </div>

              {/* Faculty Attendance */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <Calendar className="h-4 w-4 text-[#1B4332]" />
                  Faculty Attendance Distribution
                </h3>
                <div className="mt-3 flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="bg-[#1B4332]"
                    style={{ width: `${(att.presentDays / totalAtt) * 100}%` }}
                  />
                  <div
                    className="bg-amber-400"
                    style={{ width: `${(att.lateDays / totalAtt) * 100}%` }}
                  />
                  <div
                    className="bg-sky-400"
                    style={{ width: `${(att.leaveDays / totalAtt) * 100}%` }}
                  />
                  <div
                    className="bg-red-500"
                    style={{ width: `${(att.absentDays / totalAtt) * 100}%` }}
                  />
                </div>
                <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
                  <div className="rounded-xl bg-[#1B4332]/6 py-2">
                    <div className="font-bold text-[#1B4332]">{att.presentDays}</div>
                    <div className="text-[10px] text-slate-600">Present</div>
                  </div>
                  <div className="rounded-xl bg-amber-50 py-2">
                    <div className="font-bold text-amber-700">{att.lateDays}</div>
                    <div className="text-[10px] text-slate-600">Late</div>
                  </div>
                  <div className="rounded-xl bg-sky-50 py-2">
                    <div className="font-bold text-sky-700">{att.leaveDays}</div>
                    <div className="text-[10px] text-slate-600">Leave</div>
                  </div>
                  <div className="rounded-xl bg-red-50 py-2">
                    <div className="font-bold text-red-700">{att.absentDays}</div>
                    <div className="text-[10px] text-slate-600">Absent</div>
                  </div>
                </div>
              </div>

              {/* Teaching & Assessment Activity */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <BookOpen className="h-4 w-4 text-[#1B4332]" />
                  Teaching & Grading Activity
                </h3>
                <div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                  <div className="rounded-xl bg-[#FAF8F4] p-2.5">
                    <div className="text-slate-500">Graded Entries</div>
                    <div className="mt-0.5 text-lg font-bold text-[#1E293B]">
                      {stats.teaching.assessmentsGraded}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#FAF8F4] p-2.5">
                    <div className="text-slate-500">Avg Student Score</div>
                    <div className="mt-0.5 text-lg font-bold text-[#1B4332]">
                      {stats.teaching.assessmentsGraded > 0
                        ? `${stats.teaching.averageGradedScore}%`
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#FAF8F4] p-2.5">
                    <div className="text-slate-500">Homework Given</div>
                    <div className="mt-0.5 text-lg font-bold text-[#1E293B]">
                      {stats.teaching.homeworkAssigned}
                    </div>
                  </div>
                  <div className="rounded-xl bg-[#FAF8F4] p-2.5">
                    <div className="text-slate-500">Reviewed Work</div>
                    <div className="mt-0.5 text-lg font-bold text-[#1E293B]">
                      {stats.teaching.homeworkReviewed}
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick Navigation Shortcuts */}
              {onNavigate && (
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigate('timetable');
                    }}
                    className="rounded-xl border border-[#1E293B]/12 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-50"
                  >
                    Open Timetable
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onNavigate('payroll');
                      }}
                      className="rounded-xl border border-[#1E293B]/12 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-50"
                    >
                      Open Payroll
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onNavigate('attendance');
                    }}
                    className="rounded-xl border border-[#1E293B]/12 bg-white px-3 py-1.5 text-xs font-medium text-[#1E293B] hover:bg-slate-50"
                  >
                    Open Attendance
                  </button>
                </div>
              )}
            </>
          )}

          {activeTab === 'info' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <User className="h-4 w-4 text-[#1B4332]" />
                  Faculty Information
                </h3>
                <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-500">Full Name</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{tch.fullName}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Employee No</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{tch.employeeNo || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Phone Number (Login)</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{tch.phone || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Email (Updates)</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">{tch.email || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Department</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">
                      {tch.department || 'Academic Faculty'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Class Incharge Of</dt>
                    <dd className="mt-0.5 font-semibold text-[#1E293B]">
                      {stats.assignedSections
                        .filter((s) => s.isClassTeacher)
                        .map((s) => s.section.name)
                        .join(', ') || 'None assigned'}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Subjects Taught</dt>
                    <dd className="mt-1 flex flex-wrap gap-1.5">
                      {tch.subjects.length === 0 ? (
                        <span className="text-slate-500">No subjects assigned</span>
                      ) : (
                        tch.subjects.map((sub) => (
                          <span
                            key={sub}
                            className="rounded-lg bg-[#1B4332]/10 px-2 py-0.5 text-[11px] font-medium text-[#1B4332]"
                          >
                            {sub}
                          </span>
                        ))
                      )}
                    </dd>
                  </div>
                  {isAdmin && (
                    <>
                      <div>
                        <dt className="text-slate-500">Base Salary</dt>
                        <dd className="mt-0.5 font-semibold text-[#1E293B]">
                          {formatCurrency(tch.baseSalary)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Allowances / Deductions</dt>
                        <dd className="mt-0.5 font-semibold text-[#1E293B]">
                          +{formatCurrency(tch.allowances)} / -{formatCurrency(tch.deductions)}
                        </dd>
                      </div>
                    </>
                  )}
                </dl>
              </div>

              {showTemp && (
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                  <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                    <KeyRound className="h-4 w-4 text-[#1B4332]" />
                    <span>Temporary Login Password</span>
                    <span
                      className={`text-[10px] font-semibold ${
                        tch.loginEnabled === true ? 'text-[#16A34A]' : 'text-[#526071]'
                      }`}
                    >
                      {tch.loginEnabled === true ? 'Enabled' : 'Disabled'}
                    </span>
                  </h3>
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FAF8F4] px-3 py-2 text-xs">
                    <div>
                      <div className="text-slate-600">
                        {tch.phone || 'No phone set'} · Temp password:{' '}
                        <code className="font-mono font-bold text-[#1B4332]">{tempPw}</code>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopy('Teacher temp password', tempPw, 'tchPw')}
                      className="rounded-lg border border-[#1E293B]/15 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
                    >
                      {copiedKey === 'tchPw' ? (
                        <Check className="h-3.5 w-3.5 text-[#1B4332]" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              {isAdmin && onDeleteTeacher && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onDeleteTeacher(tch);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 transition hover:bg-red-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete Teacher
                  </button>
                </div>
              )}
            </div>
          )}

          {activeTab === 'activity' && (
            <div className="space-y-4">
              {/* Assigned Sections */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <Users className="h-4 w-4 text-[#1B4332]" />
                  Assigned Sections ({stats.assignedSections.length})
                </h3>
                {stats.assignedSections.length === 0 ? (
                  <p className="text-xs text-slate-500">Not assigned to any section yet.</p>
                ) : (
                  <div className="space-y-2">
                    {stats.assignedSections.map(({ section, studentCount, isClassTeacher }) => {
                      const sampleStudents = bundle.students
                        .filter((s) => s.classId === section.id)
                        .slice(0, 4);
                      return (
                        <div key={section.id} className="rounded-xl bg-[#FAF8F4] p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-[#1E293B]">{section.name}</span>
                            <div className="flex items-center gap-1.5">
                              {isClassTeacher && (
                                <span className="rounded-full bg-[#1B4332] px-2 py-0.5 text-[10px] font-semibold text-[#FAF8F4]">
                                  Class Teacher
                                </span>
                              )}
                              <span className="text-slate-600">{studentCount} students</span>
                            </div>
                          </div>
                          {sampleStudents.length > 0 && onOpenStudent && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {sampleStudents.map((st) => (
                                <button
                                  key={st.id}
                                  type="button"
                                  onClick={() => onOpenStudent(st.id)}
                                  className="rounded-lg border border-[#1E293B]/10 bg-white px-2 py-0.5 text-[11px] text-[#1E293B] hover:border-[#1B4332]/40 hover:text-[#1B4332]"
                                >
                                  {st.fullName}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Payroll History */}
              {isAdmin && (
                <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                      <Wallet className="h-4 w-4 text-[#1B4332]" />
                      Payroll History
                    </h3>
                    <span className="text-xs font-semibold text-[#1B4332]">
                      Paid: {formatCurrency(stats.payroll.totalPaid)}
                    </span>
                  </div>
                  {stats.payroll.recent.length === 0 ? (
                    <p className="text-xs text-slate-500">No payroll records generated yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {stats.payroll.recent.map((rec) => (
                        <div key={rec.id} className="flex items-center justify-between py-2 text-xs">
                          <div>
                            <div className="font-semibold text-[#1E293B]">{rec.month}</div>
                            <div className="text-[11px] text-slate-500">
                              Base {formatCurrency(rec.baseSalary)} · +{formatCurrency(rec.allowances)} / -
                              {formatCurrency(rec.deductions)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="font-bold text-[#1E293B]">
                              {formatCurrency(rec.netPay)}
                            </div>
                            <span
                              className={`text-[10px] font-semibold uppercase ${
                                rec.paymentStatus === 'paid' ? 'text-[#1B4332]' : 'text-amber-700'
                              }`}
                            >
                              {rec.paymentStatus}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Leave Requests */}
              <div className="rounded-2xl border border-[#1E293B]/10 bg-white p-4">
                <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-[#1E293B]">
                  <Clock className="h-4 w-4 text-[#1B4332]" />
                  Leave Requests ({stats.leaves.total})
                </h3>
                {stats.leaves.recent.length === 0 ? (
                  <p className="text-xs text-slate-500">No leave requests submitted.</p>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {stats.leaves.recent.map((lv) => (
                      <div key={lv.id} className="flex items-center justify-between py-2 text-xs">
                        <div>
                          <div className="font-semibold capitalize text-[#1E293B]">{lv.category}</div>
                          <div className="text-[11px] text-slate-500">
                            {lv.startDate} to {lv.endDate} · {lv.reason}
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold capitalize ${
                            lv.status === 'approved'
                              ? 'bg-[#1B4332]/10 text-[#1B4332]'
                              : lv.status === 'rejected'
                              ? 'bg-red-50 text-red-700'
                              : 'bg-amber-50 text-amber-700'
                          }`}
                        >
                          {lv.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </>
    );
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex justify-end bg-slate-900/45 backdrop-blur-[2px] ${backdropClass}`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className={`h-full w-full max-w-2xl overflow-y-auto bg-[#FAF8F4] shadow-2xl ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {student ? renderStudentContent(student) : teacher ? renderTeacherContent(teacher) : null}
      </div>
    </div>
  );
};
