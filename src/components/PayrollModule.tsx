import React, { useState } from 'react';
import { CheckCircle2, Clock } from 'lucide-react';
import type {
  InstituteBundle,
  PayrollRecord,
  TeacherAttendanceRecord,
  UserRole,
} from '../types/school';
import { formatCurrency } from '../utils/grading';
import { AvatarBox } from './AvatarBox';

interface PayrollModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  activeTeacherId?: string;
  onDisbursePayroll: (record: Partial<PayrollRecord>) => void;
  onMarkTeacherAttendance: (record: Partial<TeacherAttendanceRecord>) => void;
}

export const PayrollModule: React.FC<PayrollModuleProps> = ({
  bundle,
  effectiveRole,
  activeTeacherId,
  onDisbursePayroll,
  onMarkTeacherAttendance,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const today = new Date().toISOString().slice(0, 10);
  const [selectedMonth, setSelectedMonth] = useState('2026-12');

  const totalNetPayroll = bundle.payroll
    .filter((p) => p.month === selectedMonth)
    .reduce((a, p) => a + p.netPay, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Faculty Check-In Attention · Monthly Compensation Ledger
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Teachers Payroll & Attendance
          </h1>
        </div>

        <div className="flex items-center gap-3">
          <input
            type="month"
            value={selectedMonth}
            onChange={(e) => setSelectedMonth(e.target.value)}
            className="rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
          />
          {effectiveRole === 'teacher' && activeTeacherId && (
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
          )}
        </div>
      </div>

      {/* Faculty Daily Attendance & Attention */}
      <section className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              Daily Faculty Attendance ({today})
            </h2>
            <p className="text-xs text-[#526071] mt-0.5">
              Staff check-in tracking and leave supervision.
            </p>
          </div>
        </div>

        <div className="mt-4 divide-y divide-[#E5DFD3]">
          {bundle.teachers.map((tch) => {
            const log = bundle.teacherAttendance.find(
              (a) => a.teacherId === tch.id && a.date === today
            );
            const fallbackLog =
              log || bundle.teacherAttendance.find((a) => a.teacherId === tch.id);

            return (
              <div
                key={tch.id}
                className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3">
                  <AvatarBox name={tch.fullName} src={tch.avatarUrl} />
                  <div>
                    <div className="text-sm font-semibold text-[#1E293B]">{tch.fullName}</div>
                    <div className="text-xs text-[#526071]">
                      {tch.employeeNo} · {tch.department}
                      {fallbackLog?.checkInTime ? ` · Checked in ${fallbackLog.checkInTime}` : ''}
                    </div>
                  </div>
                </div>

                {isAdmin || tch.id === activeTeacherId ? (
                  <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start sm:self-auto">
                    {(['present', 'late', 'leave', 'absent'] as const).map((st) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() =>
                          onMarkTeacherAttendance({
                            teacherId: tch.id,
                            date: today,
                            status: st,
                          })
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                          fallbackLog?.status === st
                            ? 'bg-[#1B4332] text-[#FAF8F4]'
                            : 'text-[#526071] hover:text-[#1E293B]'
                        }`}
                      >
                        {st}
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-xs font-semibold text-[#1B4332] uppercase">
                    {fallbackLog?.status || 'Scheduled'}
                  </span>
                )}
              </div>
            );
          })}
        </div>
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
            <tbody className="divide-y divide-[#E5DFD3] text-sm">
              {bundle.teachers
                .filter((t) => isAdmin || t.id === activeTeacherId)
                .map((tch) => {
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
                        <div className="font-semibold text-[#1E293B]">{tch.fullName}</div>
                        <div className="text-xs text-[#526071]">
                          {tch.employeeNo} · {tch.department}
                        </div>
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
                      <td className="py-3 px-4 text-xs font-semibold uppercase">
                        {status === 'paid' ? (
                          <span className="text-[#16A34A]">Paid ({rec?.paidAt})</span>
                        ) : (
                          <span className="text-amber-700">Pending</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td className="py-3 px-4 text-right">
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
                        </td>
                      )}
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
