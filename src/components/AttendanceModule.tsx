import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarX2,
  CheckCheck,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  Loader2,
  Lock,
  MessageCircle,
  Plus,
  RotateCcw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AttendanceRecord,
  AttendanceStatus,
  InstituteBundle,
  LeaveRequest,
  SessionUser,
  StudentRecord,
  TeacherAttendanceRecord,
  UserRole,
} from '../types/school';
import {
  buildWhatsAppLink,
  computeStudentAttendanceSummary,
} from '../utils/grading';
import { downloadCsv } from '../utils/csv';
import { exportAttendanceReportPdf } from '../services/pdfGenerator';
import { getHolidayForDate, getLocalTodayIso } from '../utils/holidays';
import { groupStudentsBySection, sortStudentsByRollNo } from '../utils/rollNo';
import type { PdfDesignSettings } from '../types/pdfTheme';
import { AvatarBox } from './AvatarBox';
import { FormModal } from './FormModal';
import { PdfExportButton } from './PdfExportButton';
import { useSystemBack } from '../hooks/useSystemBack';
import { getGuardianRelationLabel } from '../utils/studentIdentity';
import {
  formatAttendanceStatusLabel,
  formatLeaveRequestStatusLabel,
  getStudentLeaveForDate,
} from '../utils/leaveAttendance';
import { ReminderQueueModal } from './ReminderQueueModal';
import { buildAbsenceReminderQueue } from '../utils/reminders';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';

interface AttendanceModuleProps {
  bundle: InstituteBundle;
  user?: SessionUser;
  effectiveRole: UserRole;
  token: string | null;
  onMarkAttendance: (record: Omit<AttendanceRecord, 'id' | 'instituteId' | 'updatedAt'>) => void;
  onBatchMarkAttendance?: (
    records: Array<Omit<AttendanceRecord, 'id' | 'instituteId' | 'updatedAt'>>
  ) => void;
  onSubmitLeave?: (leave: Partial<LeaveRequest>) => void;
  onReviewLeave?: (id: string, status: 'approved' | 'rejected', reviewNote?: string) => void;
  onOpenStudent?: (studentId: string) => void;
  activeTeacherId?: string;
  isClassIncharge?: boolean;
  onMarkTeacherAttendance?: (record: Partial<TeacherAttendanceRecord>) => void;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
  onLoadAttendanceScope?: (params: {
    date?: string;
    month?: string;
    sectionId?: string;
    includeTeachers?: boolean;
    includeLeaves?: boolean;
  }) => void;
  loadingAttendance?: boolean;
  focusedStudentId?: string;
}

export const AttendanceModule: React.FC<AttendanceModuleProps> = ({
  bundle,
  user,
  effectiveRole,
  token,
  onMarkAttendance,
  onBatchMarkAttendance,
  onSubmitLeave,
  onReviewLeave,
  onOpenStudent,
  activeTeacherId,
  isClassIncharge = true,
  onMarkTeacherAttendance,
  onQuickAdd,
  onLoadAttendanceScope,
  loadingAttendance = false,
  focusedStudentId,
}) => {
  const isTeacher = effectiveRole === 'teacher';
  const canTakeStudentRollCall = effectiveRole === 'admin' || (isTeacher && isClassIncharge);
  const canEdit = canTakeStudentRollCall;
  const todayIso = getLocalTodayIso();
  const mountedTodayRef = useRef<string>(todayIso);
  const [subTab, setSubTab] = useState<'rollcall' | 'leaves' | 'myattendance'>(() =>
    isTeacher && !isClassIncharge ? 'myattendance' : 'rollcall'
  );
  const defaultSubTab = isTeacher && !isClassIncharge ? 'myattendance' : 'rollcall';
  useSystemBack(subTab !== defaultSubTab, () => setSubTab(defaultSubTab), 20);
  const [myAttDate, setMyAttDate] = useState<string>(() => getLocalTodayIso());
  const [myAttNote, setMyAttNote] = useState<string>('');
  const [selectedClassId, setSelectedClassId] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>(() => getLocalTodayIso());

  useEffect(() => {
    const syncToNewDayIfRolledOver = () => {
      if (document.visibilityState === 'hidden') return;
      const liveToday = getLocalTodayIso();
      if (liveToday !== mountedTodayRef.current) {
        mountedTodayRef.current = liveToday;
        setSelectedDate(liveToday);
        setMyAttDate(liveToday);
        setPage(1);
      }
    };
    window.addEventListener('focus', syncToNewDayIfRolledOver);
    document.addEventListener('visibilitychange', syncToNewDayIfRolledOver);
    return () => {
      window.removeEventListener('focus', syncToNewDayIfRolledOver);
      document.removeEventListener('visibilitychange', syncToNewDayIfRolledOver);
    };
  }, []);
  const [search, setSearch] = useState('');
  const [showAbsenceReminders, setShowAbsenceReminders] = useState(false);

  const absenceReminderItems = useMemo(
    () =>
      canEdit
        ? buildAbsenceReminderQueue(bundle, selectedDate, { classId: selectedClassId })
        : [],
    [bundle, selectedDate, selectedClassId, canEdit]
  );
  const [statusFilter, setStatusFilter] = useState<'all' | 'unmarked' | AttendanceStatus>('all');
  const [page, setPage] = useState(1);
  const [editingNoteTarget, setEditingNoteTarget] = useState<{
    student: StudentRecord;
    status: AttendanceStatus;
    note: string;
  } | null>(null);
  const pageSize = 12;

  // Leave request form state
  const [showLeaveForm, setShowLeaveForm] = useState(false);
  const [leaveStudentId, setLeaveStudentId] = useState(
    focusedStudentId || user?.studentId || user?.linkedStudentIds?.[0] || bundle.students[0]?.id || ''
  );
  const [leaveCategory, setLeaveCategory] = useState<LeaveRequest['category']>('sick');
  const [leaveStartDate, setLeaveStartDate] = useState(selectedDate);
  const [leaveEndDate, setLeaveEndDate] = useState(selectedDate);
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveReviewNotes, setLeaveReviewNotes] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!canEdit && focusedStudentId) {
      setLeaveStudentId(focusedStudentId);
    }
  }, [canEdit, focusedStudentId]);

  useEffect(() => {
    if (!onLoadAttendanceScope) return;
    if (subTab === 'myattendance') {
      onLoadAttendanceScope({
        date: myAttDate,
        includeTeachers: true,
      });
    } else if (subTab === 'leaves') {
      onLoadAttendanceScope({
        month: selectedDate.slice(0, 7),
        includeLeaves: true,
      });
    } else {
      onLoadAttendanceScope({
        date: selectedDate,
        sectionId: selectedClassId !== 'all' ? selectedClassId : undefined,
        includeLeaves: true,
      });
    }
  }, [onLoadAttendanceScope, selectedDate, myAttDate, selectedClassId, subTab]);

  const shiftSelectedDate = (daysDelta: number) => {
    const base = new Date(`${selectedDate}T12:00:00Z`);
    if (Number.isNaN(base.getTime())) return;
    base.setUTCDate(base.getUTCDate() + daysDelta);
    setSelectedDate(base.toISOString().slice(0, 10));
    setPage(1);
  };

  const openLeaveForm = () => {
    setLeaveStudentId(
      focusedStudentId || user?.studentId || user?.linkedStudentIds?.[0] || bundle.students[0]?.id || ''
    );
    setLeaveCategory('sick');
    setLeaveStartDate(selectedDate);
    setLeaveEndDate(selectedDate);
    setLeaveReason('');
    setShowLeaveForm(true);
  };

  const scopedBaseStudents = useMemo(() => {
    if (canEdit) return bundle.students;
    if (focusedStudentId) {
      const focusedMatches = bundle.students.filter((s) => s.id === focusedStudentId);
      if (focusedMatches.length > 0) return focusedMatches;
    }
    if (user?.studentId) {
      return bundle.students.filter((s) => s.id === user.studentId);
    }
    if (user?.linkedStudentIds && user.linkedStudentIds.length > 0) {
      const allowed = new Set(user.linkedStudentIds);
      return bundle.students.filter((s) => allowed.has(s.id));
    }
    return bundle.students;
  }, [canEdit, bundle.students, focusedStudentId, user?.studentId, user?.linkedStudentIds]);

  const filteredStudents = useMemo(() => {
    return scopedBaseStudents
      .filter((s) => {
        if (canEdit && selectedClassId !== 'all' && s.classId !== selectedClassId) return false;
        if (
          search.trim() &&
          !s.fullName.toLowerCase().includes(search.toLowerCase()) &&
          !s.admissionNo.toLowerCase().includes(search.toLowerCase())
        ) {
          return false;
        }
        if (statusFilter !== 'all') {
          const rec = bundle.attendance.find(
            (a) => a.studentId === s.id && a.date === selectedDate
          );
          if (statusFilter === 'unmarked') {
            if (rec) return false;
          } else if (rec?.status !== statusFilter) {
            return false;
          }
        }
        return true;
      })
      .sort(sortStudentsByRollNo);
  }, [scopedBaseStudents, canEdit, selectedClassId, search, statusFilter, bundle.attendance, selectedDate]);

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / pageSize));
  const pagedStudents = filteredStudents.slice((page - 1) * pageSize, page * pageSize);

  const getRecordForDate = (studentId: string): AttendanceRecord | undefined => {
    return bundle.attendance.find((a) => a.studentId === studentId && a.date === selectedDate);
  };

  const getLeaveForDate = (studentId: string): LeaveRequest | undefined => {
    return getStudentLeaveForDate(bundle.leaveRequests, studentId, selectedDate);
  };

  const dailyStats = useMemo(() => {
    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    let unmarked = 0;
    for (const stu of filteredStudents) {
      const rec = bundle.attendance.find(
        (a) => a.studentId === stu.id && a.date === selectedDate
      );
      if (!rec) unmarked += 1;
      else if (rec.status === 'present') present += 1;
      else if (rec.status === 'late') late += 1;
      else if (rec.status === 'absent') absent += 1;
      else if (rec.status === 'excused') excused += 1;
    }
    const total = filteredStudents.length;
    const marked = total - unmarked;
    const progressPct = total > 0 ? Math.round((marked / total) * 100) : 0;
    return { present, late, absent, excused, unmarked, marked, total, progressPct };
  }, [filteredStudents, bundle.attendance, selectedDate]);

  const selectedDateHoliday = useMemo(
    () => getHolidayForDate(selectedDate, bundle.calendarEvents),
    [selectedDate, bundle.calendarEvents]
  );

  const handleMarkAllPresent = () => {
    if (!canEdit || filteredStudents.length === 0) return;
    const entries = filteredStudents.map((s) => ({
      studentId: s.id,
      classId: s.classId,
      date: selectedDate,
      status: 'present' as AttendanceStatus,
      note: getRecordForDate(s.id)?.note,
      markedBy: user?.displayName || 'staff',
    }));

    if (onBatchMarkAttendance) {
      onBatchMarkAttendance(entries);
    } else {
      for (const rec of entries) {
        onMarkAttendance(rec);
      }
    }
  };

  const handleExportDailyCsv = () => {
    const rows = filteredStudents.map((stu) => {
      const cls = bundle.classes.find((c) => c.id === stu.classId);
      const rec = getRecordForDate(stu.id);
      const summary = computeStudentAttendanceSummary(
        bundle.attendance.filter((a) => a.studentId === stu.id),
        bundle.calendarEvents
      );
      return [
        stu.admissionNo,
        stu.fullName,
        cls?.name || stu.section,
        selectedDate,
        formatAttendanceStatusLabel(rec?.status, 'Unmarked'),
        rec?.note || '',
        `${summary.rate}%`,
      ];
    });
    downloadCsv(
      `${bundle.institute.code.toLowerCase()}-attendance-${selectedDate}`,
      ['Admission No', 'Student', 'Class', 'Date', 'Status', 'Note', 'Term Rate'],
      rows
    );
  };

  const handleExportDailyPdf = (designOverride?: PdfDesignSettings) => {
    const clsLabel =
      selectedClassId === 'all'
        ? 'All Classes & Sections'
        : bundle.classes.find((c) => c.id === selectedClassId)?.name || 'Section';
    exportAttendanceReportPdf({
      institute: bundle.institute,
      date: selectedDate,
      classLabel: clsLabel,
      stats: dailyStats,
      rows: filteredStudents.map((stu) => {
        const cls = bundle.classes.find((c) => c.id === stu.classId);
        const rec = getRecordForDate(stu.id);
        return {
          rollNo: stu.rollNo,
          admissionNo: stu.admissionNo,
          studentName: stu.fullName,
          parentName: stu.guardianName
            ? `${getGuardianRelationLabel(stu)}: ${stu.guardianName}`
            : '',
          className: cls?.name || stu.section,
          status: rec?.status || 'unmarked',
          note: rec?.note || '',
        };
      }),
      designOverride,
    });
  };

  const handleSubmitLeaveForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSubmitLeave || !leaveReason.trim()) return;
    const selectedStu =
      bundle.students.find((s) => s.id === leaveStudentId) || bundle.students[0];
    if (!selectedStu) return;

    onSubmitLeave({
      requesterRole: effectiveRole === 'parent' ? 'parent' : 'student',
      applicantName: selectedStu.fullName,
      studentId: selectedStu.id,
      category: leaveCategory,
      startDate: leaveStartDate,
      endDate: leaveEndDate < leaveStartDate ? leaveStartDate : leaveEndDate,
      reason: leaveReason.trim(),
    });
    setLeaveReason('');
    setShowLeaveForm(false);
  };

  // Class-level attendance summary for Admins & Teachers
  const classSummaries = useMemo(() => {
    return bundle.classes.map((cls) => {
      const classRecords = bundle.attendance.filter(
        (a) => a.classId === cls.id && !getHolidayForDate(a.date, bundle.calendarEvents).isHoliday
      );
      const attended = classRecords.filter((a) => a.status !== 'absent').length;
      const rate = classRecords.length > 0 ? Math.round((attended / classRecords.length) * 100) : 100;
      const studentCount = bundle.students.filter((s) => s.classId === cls.id).length;
      return { cls, rate, totalLogs: classRecords.length, studentCount };
    });
  }, [bundle.classes, bundle.attendance, bundle.students, bundle.calendarEvents]);

  // Active alerts
  const alerts = useMemo(() => {
    return bundle.students
      .map((student) => ({
        student,
        summary: computeStudentAttendanceSummary(
          bundle.attendance.filter((a) => a.studentId === student.id),
          bundle.calendarEvents
        ),
      }))
      .filter((x) => x.summary.alertReason !== null);
  }, [bundle.students, bundle.attendance, bundle.calendarEvents]);

  const studentLeaves = useMemo(
    () => (bundle.leaveRequests || []).filter((l) => l.requesterRole !== 'teacher'),
    [bundle.leaveRequests]
  );
  const pendingLeavesCount = studentLeaves.filter((l) => l.status === 'pending').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            {canEdit
              ? 'Daily Roll Call & Leaves'
              : effectiveRole === 'parent' && scopedBaseStudents[0]
              ? `Attendance & Leave History · ${scopedBaseStudents[0].fullName}`
              : 'Attendance & Leave History'}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Attendance
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
            {(canTakeStudentRollCall || !isTeacher) && (
              <button
                type="button"
                onClick={() => setSubTab('rollcall')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                  subTab === 'rollcall' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                }`}
              >
                Daily Roll Call
              </button>
            )}
            {isTeacher && (
              <button
                type="button"
                onClick={() => setSubTab('myattendance')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                  subTab === 'myattendance' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                }`}
              >
                My Attendance
              </button>
            )}
            {(canTakeStudentRollCall || !isTeacher) && (
              <button
                type="button"
                onClick={() => setSubTab('leaves')}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                  subTab === 'leaves' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                }`}
              >
                Leave Requests ({pendingLeavesCount > 0 ? `${pendingLeavesCount} pending` : studentLeaves.length})
              </button>
            )}
          </div>

          {subTab === 'rollcall' && canEdit && (
            <>
              {absenceReminderItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAbsenceReminders(true)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#F3EFE6] px-3.5 py-2.5 text-xs font-semibold text-[#1B4332] transition-colors whitespace-nowrap min-h-[42px]"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Absence Alerts ({absenceReminderItems.length})</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleExportDailyCsv}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2.5 text-xs font-semibold text-[#1E293B] transition-colors whitespace-nowrap min-h-[42px]"
              >
                <Download className="w-3.5 h-3.5 text-[#1B4332]" />
                <span>CSV</span>
              </button>
              <PdfExportButton
                label="PDF"
                designerTitle="Daily Attendance Sheet"
                instituteName={bundle.institute.name}
                onExport={(designOverride) => handleExportDailyPdf(designOverride)}
              />
              <button
                type="button"
                onClick={handleMarkAllPresent}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] transition-colors whitespace-nowrap min-h-[42px]"
              >
                <CheckCheck className="w-4 h-4" />
                <span>Mark Visible Present</span>
              </button>
            </>
          )}

          {subTab === 'leaves' && onSubmitLeave && (
            <button
              type="button"
              onClick={openLeaveForm}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] transition-colors whitespace-nowrap min-h-[42px]"
            >
              <Plus className="w-4 h-4" />
              <span>Request Leave</span>
            </button>
          )}
        </div>
      </div>

      {subTab === 'rollcall' && (
        <div key="subtab-rollcall" className="space-y-6 animate-view-enter">
          {/* Interactive Section Attendance Filter Cards (Admin/Teacher) */}
          {canEdit && classSummaries.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
              {classSummaries.map(({ cls, rate, studentCount }) => {
                const isSelected = selectedClassId === cls.id;
                return (
                  <button
                    key={cls.id}
                    type="button"
                    onClick={() => {
                      setSelectedClassId((prev) => (prev === cls.id ? 'all' : cls.id));
                      setPage(1);
                    }}
                    className={`text-left rounded-2xl border p-4 card-interactive transition-colors ${
                      isSelected
                        ? 'border-[#1B4332] bg-[#F3EFE6]/60'
                        : 'border-[#E5DFD3] bg-white hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <div className="text-xs text-[#526071] tabular-nums">
                      {cls.room ? `${cls.room} · ` : ''}{studentCount} students
                    </div>
                    <div className="mt-1 flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-[#1E293B] truncate">
                        {cls.name}
                      </span>
                      <span className="font-mono text-lg font-semibold text-[#1B4332] tabular-nums shrink-0">
                        {rate}%
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Filter Bar */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-col lg:flex-row flex-wrap items-stretch lg:items-center gap-3">
            {(canEdit || scopedBaseStudents.length > 1) && (
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search student name or admission ID..."
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-9 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setPage(1);
                    }}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#526071] hover:text-[#1E293B]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {canEdit && (bundle.classes.length > 1 || (effectiveRole === 'admin' && onQuickAdd)) && (
              <select
                value={selectedClassId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__add_section__' && onQuickAdd) {
                    onQuickAdd('section', {
                      onCreated: (res) => {
                        setSelectedClassId(res.id);
                        setPage(1);
                      },
                    });
                    return;
                  }
                  setSelectedClassId(val);
                  setPage(1);
                }}
                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
              >
                <option value="all">All Classes &amp; Sections</option>
                {bundle.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {effectiveRole === 'admin' && onQuickAdd && (
                  <option value="__add_section__">+ Add Section...</option>
                )}
              </select>
            )}

            {canEdit && (
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as 'all' | 'unmarked' | AttendanceStatus);
                  setPage(1);
                }}
                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
              >
                <option value="all">All Statuses</option>
                <option value="unmarked">Unmarked Only</option>
                <option value="present">Present</option>
                <option value="late">Late</option>
                <option value="absent">Absent</option>
                <option value="excused">Leave</option>
              </select>
            )}

            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => shiftSelectedDate(-1)}
                aria-label="Previous day"
                title="Previous day"
                className="inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-2.5 text-[#1E293B] min-h-[42px]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value);
                  setPage(1);
                }}
                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
              />
              <button
                type="button"
                onClick={() => shiftSelectedDate(1)}
                aria-label="Next day"
                title="Next day"
                className="inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-2.5 text-[#1E293B] min-h-[42px]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(getLocalTodayIso());
                  setPage(1);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2.5 text-xs font-semibold text-[#1B4332] min-h-[42px]"
              >
                {loadingAttendance && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Today
              </button>
            </div>
          </div>

          {selectedDateHoliday.isHoliday && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
              <div className="font-semibold">
                {selectedDateHoliday.label} ({selectedDate})
              </div>
              <div className="text-emerald-800">
                Counted as Holiday in attendance summaries and analytics — not marked absent.
              </div>
            </div>
          )}

          {/* Roll Call Completion Strip */}
          {dailyStats.total > 0 && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[#1E293B]">
                  {canEdit ? `Roll Call Completion (${selectedDate})` : `Daily Attendance (${selectedDate})`}
                </span>
                <span className="font-mono text-[#526071] tabular-nums">
                  {selectedDateHoliday.isHoliday
                    ? `Holiday · ${dailyStats.total} students exempted`
                    : `${dailyStats.marked}/${dailyStats.total} marked · ${dailyStats.present} Present · ${dailyStats.late} Late · ${dailyStats.absent} Absent · ${dailyStats.excused} Leave`}
                </span>
              </div>
              <div className="h-2 rounded-full bg-[#F3EFE6] overflow-hidden">
                <div
                  className="h-full bg-[#1B4332] rounded-full transition-all duration-300"
                  style={{ width: `${dailyStats.progressPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Main Attendance Roster */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            {pagedStudents.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className="text-sm font-semibold text-[#1E293B]">
                  {scopedBaseStudents.length === 0
                    ? 'No students enrolled yet'
                    : 'No students match your current filter'}
                </div>
                <p className="text-xs text-[#526071]">
                  {scopedBaseStudents.length === 0
                    ? effectiveRole === 'admin' && onQuickAdd
                      ? 'Add your first student to start taking daily roll call.'
                      : 'Students enrolled in Manage Campus will appear here for daily roll call.'
                    : 'Try clearing your search, class filter, or status filter.'}
                </p>
                {scopedBaseStudents.length === 0 && effectiveRole === 'admin' && onQuickAdd && (
                  <button
                    type="button"
                    onClick={() =>
                      onQuickAdd('student', {
                        presetClassId: selectedClassId !== 'all' ? selectedClassId : undefined,
                        onCreated: (res) => {
                          if (res.classId && selectedClassId !== 'all') {
                            setSelectedClassId(res.classId);
                          }
                          setPage(1);
                        },
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add First Student</span>
                  </button>
                )}
                {(search || selectedClassId !== 'all' || statusFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearch('');
                      setSelectedClassId('all');
                      setStatusFilter('all');
                      setPage(1);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Filters</span>
                  </button>
                )}
              </div>
            ) : (
              <div
                key={`att-roster-${selectedDate}-${page}-${selectedClassId}-${statusFilter}`}
                className="divide-y divide-[#E5DFD3] animate-fade-in"
              >
                {pagedStudents.map((student) => {
                  const currentRecord = getRecordForDate(student.id);
                  const currentStatus = currentRecord?.status || null;
                  const leaveForDate = getLeaveForDate(student.id);
                  const noteValue = currentRecord?.note ?? '';
                  const summary = computeStudentAttendanceSummary(
                    bundle.attendance.filter((a) => a.studentId === student.id),
                    bundle.calendarEvents
                  );
                  const previousRecord = bundle.attendance
                    .filter((a) => a.studentId === student.id && a.date < selectedDate)
                    .sort((a, b) => b.date.localeCompare(a.date))[0];
                  const previousStatusLabel = previousRecord
                    ? formatAttendanceStatusLabel(previousRecord.status)
                    : null;

                  return (
                    <div
                      key={student.id}
                      className="p-4 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-[#FAF8F4]/60 transition-colors"
                    >
                      <button
                        type="button"
                        onClick={() => onOpenStudent?.(student.id)}
                        className="flex items-center gap-3.5 min-w-0 text-left group"
                      >
                        <AvatarBox
                          name={student.fullName}
                          src={student.photoUrl}
                          r2Key={student.photoKey}
                          token={token}
                        />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#1E293B] truncate group-hover:text-[#1B4332] group-hover:underline">
                              {student.fullName}
                            </span>
                            <span className="font-mono text-xs text-[#526071] tabular-nums">
                              {student.admissionNo}
                            </span>
                            {leaveForDate && (
                              <span
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                  leaveForDate.status === 'approved'
                                    ? 'bg-sky-50 text-sky-800 border border-sky-200'
                                    : leaveForDate.status === 'rejected'
                                    ? 'bg-red-50 text-red-700 border border-red-200'
                                    : 'bg-amber-50 text-amber-800 border border-amber-200'
                                }`}
                                title={`${leaveForDate.startDate} → ${leaveForDate.endDate}: ${leaveForDate.reason}`}
                              >
                                {formatLeaveRequestStatusLabel(leaveForDate.status)}
                                {leaveForDate.reason ? ` (${leaveForDate.reason})` : ''}
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#526071] mt-0.5 truncate">
                            {getGuardianRelationLabel(student)}: {student.guardianName || '—'}
                          </div>
                          <div className="text-xs text-[#526071] mt-0.5 tabular-nums">
                            Previous:{' '}
                            {previousRecord ? (
                              <span
                                className={`font-semibold ${
                                  previousRecord.status === 'present'
                                    ? 'text-[#16A34A]'
                                    : previousRecord.status === 'absent'
                                    ? 'text-red-700'
                                    : previousRecord.status === 'late'
                                    ? 'text-amber-700'
                                    : 'text-sky-700'
                                }`}
                              >
                                {previousStatusLabel} ({previousRecord.date})
                              </span>
                            ) : (
                              <span>No prior record</span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center gap-2">
                        {canEdit ? (
                          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F3EFE6]">
                            {(
                              [
                                { id: 'present', label: 'Present', active: 'bg-[#16A34A] text-white' },
                                { id: 'late', label: 'Late', active: 'bg-amber-600 text-white' },
                                { id: 'absent', label: 'Absent', active: 'bg-red-600 text-white' },
                                { id: 'excused', label: 'Leave', active: 'bg-sky-700 text-white' },
                              ] as const
                            ).map((opt) => (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() =>
                                  onMarkAttendance({
                                    studentId: student.id,
                                    classId: student.classId,
                                    date: selectedDate,
                                    status: opt.id,
                                    note: noteValue.trim() || undefined,
                                    markedBy: user?.displayName || 'staff',
                                  })
                                }
                                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[36px] ${
                                  currentStatus === opt.id
                                    ? opt.active
                                    : 'text-[#526071] hover:text-[#1E293B]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span
                            className={`text-xs font-semibold ${
                              currentStatus === 'present'
                                ? 'text-[#16A34A]'
                                : currentStatus === 'absent'
                                ? 'text-red-700'
                                : currentStatus === 'excused'
                                ? 'text-sky-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {formatAttendanceStatusLabel(currentStatus)}
                            {currentRecord?.note ? ` — ${currentRecord.note}` : ''}
                          </span>
                        )}

                        {canEdit && (
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingNoteTarget({
                                  student,
                                  status: currentStatus || 'present',
                                  note: noteValue,
                                })
                              }
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2 text-xs font-medium text-[#1E293B] min-h-[40px] max-w-[180px]"
                              title={noteValue ? `Note: ${noteValue}` : 'Add daily attendance note'}
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
                              <span className="truncate">{noteValue || 'Add Note'}</span>
                            </button>

                            <a
                              href={buildWhatsAppLink(
                                student.guardianPhone,
                                `Hello ${student.guardianName || getGuardianRelationLabel(student)}, attendance update from ${bundle.institute.name} for ${student.fullName} (${selectedDate}): Status is ${
                                  currentStatus ? formatAttendanceStatusLabel(currentStatus).toUpperCase() : 'UNMARKED'
                                }. Term attendance is ${summary.rate}%.`
                              )}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[40px]"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>WhatsApp</span>
                            </a>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {totalPages > 1 && (
              <div className="px-6 py-3.5 border-t border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-between text-xs text-[#526071]">
                <span className="tabular-nums">
                  Page {page} of {totalPages} · {filteredStudents.length} students
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg border border-[#E5DFD3] bg-white disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg border border-[#E5DFD3] bg-white disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Automated Alert Feed */}
          {canEdit && alerts.length > 0 && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 animate-slide-down">
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Triggered Attendance Alerts ({alerts.length})
              </h2>
              <p className="text-xs text-[#526071] mt-0.5">
                Automatically detects 2+ consecutive absences or overall attendance below 80%.
              </p>
              <div className="mt-4 divide-y divide-[#E5DFD3]">
                {alerts.map(({ student, summary }) => (
                  <div
                    key={student.id}
                    className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 text-sm">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                      <span className="font-semibold text-[#1E293B]">{student.fullName}</span>
                      <span className="text-xs text-[#526071]">— {summary.alertReason}</span>
                    </div>
                    <a
                      href={buildWhatsAppLink(
                        student.guardianPhone,
                        `Urgent Attendance Notice from ${bundle.institute.name}: ${student.fullName} currently has ${summary.alertReason}. Please contact the school office.`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Send {getGuardianRelationLabel(student)} WhatsApp</span>
                    </a>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUBTAB 2: Student Leave Requests */}
      {subTab === 'leaves' && (
        <div key="subtab-leaves" className="space-y-5 animate-view-enter">
          <FormModal
            isOpen={showLeaveForm && Boolean(onSubmitLeave)}
            onClose={() => setShowLeaveForm(false)}
            title="Submit Student Leave Request"
            size="lg"
          >
            <form onSubmit={handleSubmitLeaveForm} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Student</label>
                  <select
                    required
                    value={leaveStudentId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === '__add_student__' && onQuickAdd) {
                        onQuickAdd('student', {
                          onCreated: (res) => setLeaveStudentId(res.id),
                        });
                        return;
                      }
                      setLeaveStudentId(nextId);
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    {bundle.students.length === 0 && <option value="">Select Student...</option>}
                    {groupStudentsBySection(bundle.students, bundle.classes).map((group) => (
                      <optgroup key={`att-lv-${group.classId || group.label}`} label={group.label}>
                        {group.students.map((s) => (
                          <option key={s.id} value={s.id}>
                            Roll {s.rollNo} · {s.fullName} ({s.admissionNo})
                          </option>
                        ))}
                      </optgroup>
                    ))}
                    {effectiveRole === 'admin' && onQuickAdd && (
                      <option value="__add_student__">+ Add Student...</option>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Category</label>
                  <select
                    value={leaveCategory}
                    onChange={(e) => setLeaveCategory(e.target.value as LeaveRequest['category'])}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    <option value="sick">Medical / Sick</option>
                    <option value="family">Family Travel</option>
                    <option value="academic">Academic / Competition</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Start Date</label>
                  <input
                    type="date"
                    required
                    value={leaveStartDate}
                    onChange={(e) => setLeaveStartDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">End Date</label>
                  <input
                    type="date"
                    required
                    value={leaveEndDate}
                    min={leaveStartDate}
                    onChange={(e) => setLeaveEndDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Reason for Absence
                </label>
                <input
                  type="text"
                  required
                  value={leaveReason}
                  onChange={(e) => setLeaveReason(e.target.value)}
                  placeholder="Medical appointment, family travel, or academic competition..."
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowLeaveForm(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                >
                  Submit Leave Request
                </button>
              </div>
            </form>
          </FormModal>

          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            {studentLeaves.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <CalendarX2 className="w-7 h-7 text-[#526071] mx-auto" />
                <div className="text-sm font-semibold text-[#1E293B]">
                  No student leave applications submitted yet
                </div>
                <p className="text-xs text-[#526071]">
                  Parents, students, and teachers can submit planned leave notices for office approval.
                </p>
                {onSubmitLeave && (
                  <button
                    type="button"
                    onClick={openLeaveForm}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Request Leave</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#E5DFD3]">
                {studentLeaves.map((lv) => {
                  const stu = bundle.students.find((s) => s.id === lv.studentId);
                  return (
                    <div
                      key={lv.id}
                      className="p-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-[#1E293B]">
                            {stu?.fullName || lv.applicantName}
                          </span>
                          <span className="font-mono text-xs text-[#526071] tabular-nums">
                            {lv.startDate} → {lv.endDate} · {lv.category}
                          </span>
                          <span
                            className={`text-xs font-semibold ${
                              lv.status === 'approved'
                                ? 'text-sky-700'
                                : lv.status === 'rejected'
                                ? 'text-red-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {formatLeaveRequestStatusLabel(lv.status)}
                          </span>
                        </div>
                        <p className="text-xs text-[#526071]">{lv.reason}</p>
                        {lv.reviewNote && (
                          <p className="text-xs text-[#1B4332]">Office note: {lv.reviewNote}</p>
                        )}
                      </div>

                      {canEdit && lv.status === 'pending' && onReviewLeave && (
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <input
                            type="text"
                            value={leaveReviewNotes[lv.id] || ''}
                            onChange={(e) =>
                              setLeaveReviewNotes((prev) => ({
                                ...prev,
                                [lv.id]: e.target.value,
                              }))
                            }
                            placeholder="Review note..."
                            className="w-36 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              onReviewLeave(lv.id, 'approved', leaveReviewNotes[lv.id]?.trim())
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onReviewLeave(lv.id, 'rejected', leaveReviewNotes[lv.id]?.trim())
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] hover:bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 3: Teacher Self Attendance (Today editable, previous/other days view-only) */}
      {subTab === 'myattendance' && isTeacher && (() => {
        const myTeacherId = activeTeacherId || user?.teacherId || '';
        const myLogs = [...bundle.teacherAttendance]
          .filter((t) => !myTeacherId || t.teacherId === myTeacherId)
          .sort((a, b) => b.date.localeCompare(a.date));
        const selectedLog = myLogs.find((t) => t.date === myAttDate);
        const isToday = myAttDate === todayIso;
        const shiftMyDate = (delta: number) => {
          const base = new Date(`${myAttDate}T12:00:00Z`);
          if (Number.isNaN(base.getTime())) return;
          base.setUTCDate(base.getUTCDate() + delta);
          setMyAttDate(base.toISOString().slice(0, 10));
          setMyAttNote('');
        };

        return (
          <div key="subtab-myattendance" className="space-y-5 animate-view-enter">
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                    My Daily Attendance ({myAttDate})
                  </h2>
                  <p className="text-xs text-[#526071] mt-0.5">
                    {isToday
                      ? 'You can mark or edit your attendance for today.'
                      : 'View only — past or future entries can only be edited by Admin.'}
                  </p>
                </div>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => shiftMyDate(-1)}
                    aria-label="Previous day"
                    className="inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-2 text-[#1E293B]"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <input
                    type="date"
                    value={myAttDate}
                    onChange={(e) => {
                      setMyAttDate(e.target.value);
                      setMyAttNote('');
                    }}
                    className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                  />
                  <button
                    type="button"
                    onClick={() => shiftMyDate(1)}
                    aria-label="Next day"
                    className="inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-2 text-[#1E293B]"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMyAttDate(getLocalTodayIso());
                      setMyAttNote('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1B4332]"
                  >
                    {loadingAttendance && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    Today
                  </button>
                </div>
              </div>

              {!isToday && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-center gap-2 text-xs text-amber-900">
                  <Lock className="w-4 h-4 shrink-0 text-amber-700" />
                  <span>
                    Attendance for <strong>{myAttDate}</strong> is locked for editing. Teachers can only add or edit their attendance on the same day. Only Admin can edit old entries.
                  </span>
                </div>
              )}

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4">
                <div className="space-y-1">
                  <div className="text-xs text-[#526071]">Status for {myAttDate}</div>
                  <div className="flex items-center gap-2">
                    <span className="text-base font-semibold capitalize text-[#1E293B]">
                      {selectedLog?.status || 'Not Marked'}
                    </span>
                    {selectedLog?.checkInTime && (
                      <span className="inline-flex items-center gap-1 text-xs font-mono text-[#526071]">
                        <Clock className="w-3.5 h-3.5" />
                        {selectedLog.checkInTime}
                      </span>
                    )}
                  </div>
                  {selectedLog?.note && (
                    <div className="text-xs text-[#526071]">Note: {selectedLog.note}</div>
                  )}
                </div>

                {isToday && myTeacherId && onMarkTeacherAttendance ? (
                  <div className="flex flex-col sm:items-end gap-2">
                    <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-white border border-[#E5DFD3] rounded-xl">
                      {(['present', 'late', 'leave', 'absent'] as const).map((st) => (
                        <button
                          key={st}
                          type="button"
                          onClick={() =>
                            onMarkTeacherAttendance({
                              teacherId: myTeacherId,
                              date: todayIso,
                              status: st,
                              note: myAttNote.trim() || selectedLog?.note,
                            })
                          }
                          className={`px-3.5 py-2 rounded-lg text-xs font-semibold capitalize transition-colors ${
                            selectedLog?.status === st
                              ? 'bg-[#1B4332] text-[#FAF8F4]'
                              : 'text-[#526071] hover:text-[#1E293B]'
                          }`}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <input
                        type="text"
                        value={myAttNote}
                        onChange={(e) => setMyAttNote(e.target.value)}
                        placeholder={selectedLog?.note || 'Optional note for today...'}
                        className="w-full sm:w-56 rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#1B4332]"
                      />
                      {selectedLog && (
                        <button
                          type="button"
                          onClick={() => {
                            onMarkTeacherAttendance({
                              teacherId: myTeacherId,
                              date: todayIso,
                              status: selectedLog.status,
                              note: myAttNote.trim(),
                            });
                            setMyAttNote('');
                          }}
                          className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap"
                        >
                          Save Note
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526071]">
                    <Lock className="w-3.5 h-3.5" />
                    <span>Read Only</span>
                  </span>
                )}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
              <div className="px-5 py-4 border-b border-[#E5DFD3]">
                <h3 className="font-display text-base font-semibold text-[#1E293B]">
                  Attendance History ({myLogs.length})
                </h3>
                <p className="text-xs text-[#526071]">
                  View past attendance records. Only today&apos;s entry is editable by you.
                </p>
              </div>
              {myLogs.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#526071]">
                  No attendance entries recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-[#E5DFD3]">
                  {myLogs.map((log) => {
                    const editable = log.date === todayIso;
                    return (
                      <div
                        key={log.id}
                        className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-sm"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-[#1E293B]">
                              {log.date}
                            </span>
                            <span
                              className={`text-xs font-semibold capitalize ${
                                log.status === 'present'
                                  ? 'text-[#16A34A]'
                                  : log.status === 'absent'
                                  ? 'text-red-700'
                                  : log.status === 'late'
                                  ? 'text-amber-700'
                                  : 'text-[#1B4332]'
                              }`}
                            >
                              {log.status}
                            </span>
                            {log.checkInTime && (
                              <span className="font-mono text-xs text-[#526071]">
                                · {log.checkInTime}
                              </span>
                            )}
                          </div>
                          {log.note && <div className="text-xs text-[#526071]">{log.note}</div>}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setMyAttDate(log.date);
                            setMyAttNote(log.note || '');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
                        >
                          {editable ? (
                            <>
                              <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                              <span>Edit Today</span>
                            </>
                          ) : (
                            <>
                              <Lock className="w-3.5 h-3.5 text-[#526071]" />
                              <span>View Only</span>
                            </>
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        );
      })()}
      <FormModal
        isOpen={Boolean(editingNoteTarget)}
        onClose={() => setEditingNoteTarget(null)}
        title={
          editingNoteTarget
            ? `Attendance Note · ${editingNoteTarget.student.fullName}`
            : 'Attendance Note'
        }
        subtitle={`Roll call date: ${selectedDate}`}
        size="md"
      >
        {editingNoteTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onMarkAttendance({
                studentId: editingNoteTarget.student.id,
                classId: editingNoteTarget.student.classId,
                date: selectedDate,
                status: editingNoteTarget.status,
                note: editingNoteTarget.note.trim() || undefined,
                markedBy: user?.displayName || 'staff',
              });
              setEditingNoteTarget(null);
            }}
            className="space-y-4"
          >
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Status</label>
              <select
                value={editingNoteTarget.status}
                onChange={(e) =>
                  setEditingNoteTarget((prev) =>
                    prev ? { ...prev, status: e.target.value as AttendanceStatus } : null
                  )
                }
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="present">Present</option>
                <option value="late">Late</option>
                <option value="absent">Absent</option>
                <option value="excused">Leave</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Daily Note (Optional)
              </label>
              <input
                type="text"
                value={editingNoteTarget.note}
                onChange={(e) =>
                  setEditingNoteTarget((prev) => (prev ? { ...prev, note: e.target.value } : null))
                }
                placeholder="Parent notified, arrived late, clinic visit..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {editingNoteTarget.note.trim() ? (
                <button
                  type="button"
                  onClick={() =>
                    setEditingNoteTarget((prev) => (prev ? { ...prev, note: '' } : null))
                  }
                  className="px-3 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-red-700 hover:bg-red-50 min-h-[40px]"
                >
                  Clear Note
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingNoteTarget(null)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                >
                  Save Attendance Note
                </button>
              </div>
            </div>
          </form>
        )}
      </FormModal>

      <ReminderQueueModal
        open={showAbsenceReminders}
        instituteId={bundle.institute.id}
        instituteName={bundle.institute.name}
        category="attendance"
        title={`Absence Alerts · ${selectedDate}`}
        subtitle="Pre-filled WhatsApp alerts for students marked absent on the selected date."
        dateIso={selectedDate}
        items={absenceReminderItems}
        onClose={() => setShowAbsenceReminders(false)}
      />
    </div>
  );
};
