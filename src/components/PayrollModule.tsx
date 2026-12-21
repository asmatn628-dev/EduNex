import React, { useMemo, useState } from 'react';
import {
  CalendarX2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  Lock,
  Plus,
  XCircle,
} from 'lucide-react';
import type {
  InstituteBundle,
  LeaveRequest,
  PayrollRecord,
  TeacherAttendanceRecord,
  UserRole,
} from '../types/school';
import { formatCurrency } from '../utils/grading';
import { exportPayrollReportPdf } from '../services/pdfGenerator';
import { AvatarBox } from './AvatarBox';
import { FormModal } from './FormModal';
import { PdfExportButton } from './PdfExportButton';

interface PayrollModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  activeTeacherId?: string;
  onDisbursePayroll: (record: Partial<PayrollRecord>) => void;
  onMarkTeacherAttendance: (record: Partial<TeacherAttendanceRecord>) => void;
  onSubmitLeave?: (leave: Partial<LeaveRequest>) => void;
  onReviewLeave?: (id: string, status: 'approved' | 'rejected', reviewNote?: string) => void;
  onOpenTeacher?: (teacherId: string) => void;
}

export const PayrollModule: React.FC<PayrollModuleProps> = ({
  bundle,
  effectiveRole,
  activeTeacherId,
  onDisbursePayroll,
  onMarkTeacherAttendance,
  onSubmitLeave,
  onReviewLeave,
  onOpenTeacher,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const today = new Date().toISOString().slice(0, 10);
  const [selectedAttDate, setSelectedAttDate] = useState(today);
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7));
  const shiftAttDate = (delta: number) => {
    const base = new Date(`${selectedAttDate}T12:00:00Z`);
    if (Number.isNaN(base.getTime())) return;
    base.setUTCDate(base.getUTCDate() + delta);
    setSelectedAttDate(base.toISOString().slice(0, 10));
  };
  const [showLeaveForm, setShowLeaveForm] = useState(false);
  const [leaveFrom, setLeaveFrom] = useState(today);
  const [leaveTo, setLeaveTo] = useState(today);
  const [leaveReason, setLeaveReason] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [editingPayroll, setEditingPayroll] = useState<{
    id?: string;
    teacherId: string;
    teacherName: string;
    baseSalary: string;
    allowances: string;
    deductions: string;
    paymentStatus: 'pending' | 'paid';
  } | null>(null);

  const visibleTeachers = useMemo(
    () => bundle.teachers.filter((t) => isAdmin || t.id === activeTeacherId),
    [bundle.teachers, isAdmin, activeTeacherId]
  );

  const totalNetPayroll = useMemo(() => {
    return visibleTeachers.reduce((sum, tch) => {
      const rec = bundle.payroll.find(
        (p) => p.teacherId === tch.id && p.month === selectedMonth
      );
      const base = rec?.baseSalary ?? tch.baseSalary;
      const allow = rec?.allowances ?? tch.allowances;
      const deduct = rec?.deductions ?? tch.deductions;
      return sum + (rec?.netPay ?? Math.max(0, base + allow - deduct));
    }, 0);
  }, [visibleTeachers, bundle.payroll, selectedMonth]);

  const checkedInTodayCount = useMemo(() => {
    return visibleTeachers.filter((tch) =>
      bundle.teacherAttendance.some(
        (a) =>
          a.teacherId === tch.id &&
          a.date === today &&
          (a.status === 'present' || a.status === 'late')
      )
    ).length;
  }, [visibleTeachers, bundle.teacherAttendance, today]);

  const pendingDisbursementsCount = useMemo(() => {
    return visibleTeachers.filter((tch) => {
      const rec = bundle.payroll.find(
        (p) => p.teacherId === tch.id && p.month === selectedMonth
      );
      return (rec?.paymentStatus ?? 'pending') !== 'paid';
    }).length;
  }, [visibleTeachers, bundle.payroll, selectedMonth]);

  const staffLeaves = useMemo(() => {
    const all = (bundle.leaveRequests || []).filter((l) => l.requesterRole === 'teacher');
    if (isAdmin) return all;
    return all.filter((l) => l.teacherId === activeTeacherId);
  }, [bundle.leaveRequests, isAdmin, activeTeacherId]);

  const pendingStaffLeavesCount = staffLeaves.filter((l) => l.status === 'pending').length;

  const openLeaveForm = () => {
    const todayStr = new Date().toISOString().slice(0, 10);
    setLeaveFrom(todayStr);
    setLeaveTo(todayStr);
    setLeaveReason('');
    setShowLeaveForm(true);
  };

  const handleSubmitStaffLeave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSubmitLeave || !leaveReason.trim()) return;
    const teacher = bundle.teachers.find((t) => t.id === activeTeacherId) || bundle.teachers[0];
    if (!teacher) return;

    onSubmitLeave({
      requesterRole: 'teacher',
      applicantName: teacher.fullName,
      teacherId: teacher.id,
      category: 'other',
      startDate: leaveFrom,
      endDate: leaveTo < leaveFrom ? leaveFrom : leaveTo,
      reason: leaveReason.trim(),
    });
    setLeaveReason('');
    setShowLeaveForm(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Daily Faculty Check-In · Monthly Compensation Ledger · Staff Leave Workflow
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Teachers Payroll & Attendance
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="month"
            aria-label="Payroll month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332] min-h-[40px]"
          />
          <PdfExportButton
            compact
            designerTitle="Monthly Payroll Report"
            instituteName={bundle.institute.name}
            onExport={(designOverride) =>
              exportPayrollReportPdf({
                institute: bundle.institute,
                month: selectedMonth,
                teachers: visibleTeachers,
                payroll: bundle.payroll,
                teacherAttendance: bundle.teacherAttendance,
                designOverride,
              })
            }
          />
          {effectiveRole === 'teacher' && activeTeacherId && (
            <>
              <button
                type="button"
                onClick={() =>
                  onMarkTeacherAttendance({
                    teacherId: activeTeacherId,
                    date: today,
                    status: 'present',
                  })
                }
                className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
              >
                <Clock className="w-4 h-4" />
                <span>Check In Today</span>
              </button>
              {onSubmitLeave && (
                <button
                  type="button"
                  onClick={openLeaveForm}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
                >
                  <Plus className="w-4 h-4 text-[#1B4332]" />
                  <span>Apply for Leave</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <section key={`pay-kpi-${selectedMonth}`} className="grid grid-cols-2 lg:grid-cols-4 gap-4 animate-fade-in">
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">{isAdmin ? 'Faculty Members' : 'My Profile'}</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {visibleTeachers.length}
          </div>
          <div className="mt-1 text-xs text-[#526071]">Active teaching staff</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Checked In Today</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
            {checkedInTodayCount}/{visibleTeachers.length}
          </div>
          <div className="mt-1 text-xs text-[#526071] font-mono tabular-nums">{today}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Monthly Net Payroll</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
            {formatCurrency(totalNetPayroll)}
          </div>
          <div className="mt-1 text-xs text-[#526071] font-mono tabular-nums">{selectedMonth}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Pending Items</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
            {pendingDisbursementsCount}
          </div>
          <div className="mt-1 text-xs text-[#526071] tabular-nums">
            {pendingStaffLeavesCount} leave request{pendingStaffLeavesCount === 1 ? '' : 's'}
          </div>
        </div>
      </section>

      <FormModal
        isOpen={showLeaveForm && Boolean(onSubmitLeave)}
        onClose={() => setShowLeaveForm(false)}
        title="Faculty Leave Request"
        size="lg"
      >
        <form onSubmit={handleSubmitStaffLeave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">From Date</label>
              <input
                type="date"
                required
                value={leaveFrom}
                onChange={(e) => setLeaveFrom(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">To Date</label>
              <input
                type="date"
                required
                value={leaveTo}
                min={leaveFrom}
                onChange={(e) => setLeaveTo(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#526071] mb-1">Reason</label>
              <input
                type="text"
                required
                value={leaveReason}
                onChange={(e) => setLeaveReason(e.target.value)}
                placeholder="Personal, workshop, or medical leave..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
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

      {/* Faculty Daily Attendance & History */}
      <section className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              Daily Faculty Attendance ({selectedAttDate})
            </h2>
            <p className="text-xs text-[#526071] mt-0.5">
              {isAdmin
                ? 'Admins can add or edit faculty attendance for today or any past date.'
                : 'Teachers can mark or edit their own attendance for today only.'}
            </p>
          </div>
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftAttDate(-1)}
              aria-label="Previous day"
              className="inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-2 text-[#1E293B]"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <input
              type="date"
              aria-label="Faculty attendance date"
              value={selectedAttDate}
              onChange={(e) => setSelectedAttDate(e.target.value)}
              className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
            />
            <button
              type="button"
              onClick={() => shiftAttDate(1)}
              aria-label="Next day"
              className="inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-2 text-[#1E293B]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setSelectedAttDate(today)}
              className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1B4332]"
            >
              Today
            </button>
          </div>
        </div>

        <div className="divide-y divide-[#E5DFD3]">
          {visibleTeachers.length === 0 ? (
            <div className="py-6 text-center text-xs text-[#526071]">
              No faculty members added yet. Add teachers in Manage Campus to track daily check-ins.
            </div>
          ) : (
            visibleTeachers.map((tch) => {
            const log = bundle.teacherAttendance.find(
              (a) => a.teacherId === tch.id && a.date === selectedAttDate
            );
            const fallbackLog =
              !log
                ? bundle.teacherAttendance.find((a) => a.teacherId === tch.id)
                : undefined;
            const canEditRow = isAdmin || (tch.id === activeTeacherId && selectedAttDate === today);

            return (
              <div
                key={tch.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <button
                  type="button"
                  onClick={() => onOpenTeacher?.(tch.id)}
                  className="flex items-center gap-3 text-left group"
                >
                  <AvatarBox name={tch.fullName} src={tch.avatarUrl} />
                  <div>
                    <div className="text-sm font-semibold text-[#1E293B] group-hover:text-[#1B4332] group-hover:underline">
                      {tch.fullName}
                    </div>
                    <div className="text-xs text-[#526071]">
                      {tch.employeeNo} · {tch.department}
                      {log?.checkInTime
                        ? ` · Checked in ${log.checkInTime}`
                        : fallbackLog
                        ? ` · Last log ${fallbackLog.date} (${fallbackLog.status})`
                        : ''}
                      {log?.markedBy ? ` · Updated by ${log.markedBy}` : ''}
                    </div>
                  </div>
                </button>

                {canEditRow ? (
                  <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start sm:self-auto">
                    {(['present', 'late', 'leave', 'absent'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          onMarkTeacherAttendance({
                            teacherId: tch.id,
                            date: selectedAttDate,
                            status: st,
                          })
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                          log?.status === st
                            ? 'bg-[#1B4332] text-[#FAF8F4]'
                            : 'text-[#526071] hover:text-[#1E293B]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#526071] capitalize">
                    <Lock className="w-3.5 h-3.5" />
                    <span>{log?.status || 'Not Marked'}</span>
                  </span>
                )}
              </div>
            );
          })
          )}
        </div>

        {isAdmin && bundle.teacherAttendance.length > 0 && (
          <div className="pt-4 border-t border-[#E5DFD3] space-y-2.5">
            <h3 className="text-xs font-semibold text-[#526071] uppercase tracking-wider">
              Recent Attendance History (Click Edit to update old entries)
            </h3>
            <div className="divide-y divide-[#E5DFD3] max-h-60 overflow-y-auto rounded-xl border border-[#E5DFD3]">
              {[...bundle.teacherAttendance]
                .sort((a, b) => b.date.localeCompare(a.date))
                .slice(0, 20)
                .map((entry) => {
                  const tch = bundle.teachers.find((t) => t.id === entry.teacherId);
                  return (
                    <div
                      key={entry.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-[#FAF8F4]"
                    >
                      <div className="min-w-0">
                        <span className="font-mono font-semibold text-[#1E293B]">
                          {entry.date}
                        </span>{' '}
                        ·{' '}
                        <span className="font-medium text-[#1E293B]">
                          {tch?.fullName || entry.teacherId}
                        </span>{' '}
                        ·{' '}
                        <span className="capitalize font-semibold text-[#1B4332]">
                          {entry.status}
                        </span>
                        {entry.checkInTime ? ` (${entry.checkInTime})` : ''}
                      </div>
                      <button
                        type="button"
                        onClick={() => setSelectedAttDate(entry.date)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1 font-semibold text-[#1B4332]"
                      >
                        <Edit3 className="w-3 h-3" />
                        <span>Edit</span>
                      </button>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </section>

      {/* Staff Leave Applications */}
      <section className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
        <div className="flex items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              Faculty Leave Requests ({staffLeaves.length})
            </h2>
            <p className="text-xs text-[#526071] mt-0.5">
              Review staff time-off notices and substitution coverage dates.
            </p>
          </div>
          {isAdmin && onSubmitLeave && bundle.teachers[0] && (
            <button
              type="button"
              onClick={openLeaveForm}
              className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1E293B] min-h-[36px]"
            >
              <Plus className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Log Leave</span>
            </button>
          )}
        </div>

        {staffLeaves.length === 0 ? (
          <div className="py-5 text-center text-xs text-[#526071] flex items-center justify-center gap-2">
            <CalendarX2 className="w-4 h-4" />
            <span>No staff leave requests recorded.</span>
          </div>
        ) : (
          <div className="divide-y divide-[#E5DFD3]">
            {staffLeaves.map((lv) => (
              <div
                key={lv.id}
                className="py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[#1E293B]">
                      {lv.applicantName}
                    </span>
                    <span className="font-mono text-xs text-[#526071] tabular-nums">
                      {lv.startDate} → {lv.endDate}
                    </span>
                    <span
                      className={`text-xs font-semibold capitalize ${
                        lv.status === 'approved'
                          ? 'text-[#16A34A]'
                          : lv.status === 'rejected'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {lv.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#526071]">{lv.reason}</p>
                  {lv.reviewNote && (
                    <p className="text-xs text-[#1B4332]">Admin note: {lv.reviewNote}</p>
                  )}
                </div>

                {isAdmin && lv.status === 'pending' && onReviewLeave && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <input
                      type="text"
                      value={reviewNotes[lv.id] || ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [lv.id]: e.target.value }))
                      }
                      placeholder="Review note..."
                      className="w-36 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        onReviewLeave(lv.id, 'approved', reviewNotes[lv.id]?.trim())
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        onReviewLeave(lv.id, 'rejected', reviewNotes[lv.id]?.trim())
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] hover:bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Monthly Payroll Table */}
      <section className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
        <div className="p-5 border-b border-[#E5DFD3] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              Payroll Ledger · {selectedMonth}
            </h2>
            <p className="text-xs text-[#526071]">
              Base salary, allowances, deductions, and disbursement tracking.
            </p>
          </div>
          <div className="font-mono text-sm font-semibold text-[#1B4332] tabular-nums">
            Total Monthly Net: {formatCurrency(totalNetPayroll)}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                <th className="py-3 px-4">Faculty Member</th>
                <th className="py-3 px-4 text-right">Base Salary</th>
                <th className="py-3 px-4 text-right">Allowances</th>
                <th className="py-3 px-4 text-right">Deductions</th>
                <th className="py-3 px-4 text-right">Net Pay</th>
                <th className="py-3 px-4">Status</th>
                {isAdmin && <th className="py-3 px-4 text-right">Action</th>}
              </tr>
            </thead>
            <tbody key={`pay-rows-${selectedMonth}`} className="divide-y divide-[#E5DFD3] text-sm animate-fade-in">
              {visibleTeachers.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-8 text-center text-xs text-[#526071]">
                    No payroll records found for the selected month.
                  </td>
                </tr>
              ) : (
              visibleTeachers.map((tch) => {
                  const rec = bundle.payroll.find(
                    (p) => p.teacherId === tch.id && p.month === selectedMonth
                  );
                  const base = rec?.baseSalary ?? tch.baseSalary;
                  const allow = rec?.allowances ?? tch.allowances;
                  const deduct = rec?.deductions ?? tch.deductions;
                  const net = rec?.netPay ?? base + allow - deduct;
                  const status = rec?.paymentStatus ?? 'pending';

                  return (
                    <tr key={tch.id} className="hover:bg-[#FAF8F4]/70">
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onOpenTeacher?.(tch.id)}
                          className="text-left group"
                        >
                          <div className="font-semibold text-[#1E293B] group-hover:text-[#1B4332] group-hover:underline">
                            {tch.fullName}
                          </div>
                          <div className="text-xs text-[#526071]">
                            {tch.employeeNo} · {tch.department}
                          </div>
                        </button>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                        {formatCurrency(base)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-[#16A34A] tabular-nums">
                        +{formatCurrency(allow)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs text-red-700 tabular-nums">
                        -{formatCurrency(deduct)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#1E293B] tabular-nums">
                        {formatCurrency(net)}
                      </td>
                      <td className="py-3 px-4 text-xs font-semibold">
                        {status === 'paid' ? (
                          <span className="text-[#16A34A]">Paid ({rec?.paidAt})</span>
                        ) : (
                          <span className="text-amber-700">Pending</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingPayroll({
                                  id: rec?.id,
                                  teacherId: tch.id,
                                  teacherName: tch.fullName,
                                  baseSalary: String(base),
                                  allowances: String(allow),
                                  deductions: String(deduct),
                                  paymentStatus: status,
                                })
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                              <span>Edit</span>
                            </button>
                            {status !== 'paid' ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onDisbursePayroll({
                                    id: rec?.id,
                                    teacherId: tch.id,
                                    month: selectedMonth,
                                    baseSalary: base,
                                    allowances: allow,
                                    deductions: deduct,
                                    netPay: net,
                                    paymentStatus: 'paid',
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Disburse</span>
                              </button>
                            ) : (
                              <span className="font-mono text-xs text-[#526071]">
                                {rec?.referenceNo}
                              </span>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <FormModal
        isOpen={Boolean(editingPayroll) && isAdmin}
        onClose={() => setEditingPayroll(null)}
        title={
          editingPayroll ? `Edit Payroll · ${editingPayroll.teacherName}` : 'Edit Payroll'
        }
        subtitle={`Payroll month: ${selectedMonth}`}
        size="md"
      >
        {editingPayroll && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const baseSalary = Math.max(0, Number(editingPayroll.baseSalary || 0));
              const allowances = Math.max(0, Number(editingPayroll.allowances || 0));
              const deductions = Math.max(0, Number(editingPayroll.deductions || 0));
              onDisbursePayroll({
                id: editingPayroll.id,
                teacherId: editingPayroll.teacherId,
                month: selectedMonth,
                baseSalary,
                allowances,
                deductions,
                netPay: Math.max(0, baseSalary + allowances - deductions),
                paymentStatus: editingPayroll.paymentStatus,
              });
              setEditingPayroll(null);
            }}
            className="space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Base Salary (Rs)
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editingPayroll.baseSalary}
                  onChange={(e) =>
                    setEditingPayroll((prev) =>
                      prev ? { ...prev, baseSalary: e.target.value } : null
                    )
                  }
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Allowances (Rs)
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editingPayroll.allowances}
                  onChange={(e) =>
                    setEditingPayroll((prev) =>
                      prev ? { ...prev, allowances: e.target.value } : null
                    )
                  }
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Deductions (Rs)
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editingPayroll.deductions}
                  onChange={(e) =>
                    setEditingPayroll((prev) =>
                      prev ? { ...prev, deductions: e.target.value } : null
                    )
                  }
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Payment Status
              </label>
              <select
                value={editingPayroll.paymentStatus}
                onChange={(e) =>
                  setEditingPayroll((prev) =>
                    prev
                      ? { ...prev, paymentStatus: e.target.value as 'pending' | 'paid' }
                      : null
                  )
                }
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="pending">Pending</option>
                <option value="paid">Paid / Disbursed</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingPayroll(null)}
                className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
              >
                Save Payroll Entry
              </button>
            </div>
          </form>
        )}
      </FormModal>
    </div>
  );
};
