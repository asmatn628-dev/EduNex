import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  MessageCircle,
  Search,
} from 'lucide-react';
import type {
  AttendanceRecord,
  AttendanceStatus,
  InstituteBundle,
  UserRole,
} from '../types/school';
import {
  buildWhatsAppLink,
  computeStudentAttendanceSummary,
} from '../utils/grading';
import { AvatarBox } from './AvatarBox';

interface AttendanceModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  token: string | null;
  onMarkAttendance: (record: Omit<AttendanceRecord, 'id' | 'instituteId' | 'updatedAt'>) => void;
}

export const AttendanceModule: React.FC<AttendanceModuleProps> = ({
  bundle,
  effectiveRole,
  token,
  onMarkAttendance,
}) => {
  const canEdit = effectiveRole === 'admin' || effectiveRole === 'teacher';
  const [selectedClassId, setSelectedClassId] = useState<string>('all');
  const [selectedDate, setSelectedDate] = useState<string>(() => {
    if (bundle.attendance.length > 0) {
      return [...bundle.attendance].sort((a, b) => b.date.localeCompare(a.date))[0].date;
    }
    return new Date().toISOString().slice(0, 10);
  });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 12;

  const filteredStudents = useMemo(() => {
    return bundle.students.filter((s) => {
      if (selectedClassId !== 'all' && s.classId !== selectedClassId) return false;
      if (
        search.trim() &&
        !s.fullName.toLowerCase().includes(search.toLowerCase()) &&
        !s.admissionNo.toLowerCase().includes(search.toLowerCase())
      ) {
        return false;
      }
      return true;
    });
  }, [bundle.students, selectedClassId, search]);

  const totalPages = Math.max(1, Math.ceil(filteredStudents.length / pageSize));
  const pagedStudents = filteredStudents.slice((page - 1) * pageSize, page * pageSize);

  const getStatusForDate = (studentId: string): AttendanceStatus | null => {
    const found = bundle.attendance.find(
      (a) => a.studentId === studentId && a.date === selectedDate
    );
    return found ? found.status : null;
  };

  const handleMarkAllPresent = () => {
    if (!canEdit) return;
    for (const s of filteredStudents) {
      onMarkAttendance({
        studentId: s.id,
        classId: s.classId,
        date: selectedDate,
        status: 'present',
        markedBy: 'staff',
      });
    }
  };

  // Class-level attendance summary for Admins & Teachers
  const classSummaries = useMemo(() => {
    return bundle.classes.map((cls) => {
      const classRecords = bundle.attendance.filter((a) => a.classId === cls.id);
      const attended = classRecords.filter((a) => a.status !== 'absent').length;
      const rate = classRecords.length > 0 ? Math.round((attended / classRecords.length) * 100) : 100;
      const studentCount = bundle.students.filter((s) => s.classId === cls.id).length;
      return { cls, rate, totalLogs: classRecords.length, studentCount };
    });
  }, [bundle.classes, bundle.attendance, bundle.students]);

  // Active alerts
  const alerts = useMemo(() => {
    return bundle.students
      .map((student) => ({
        student,
        summary: computeStudentAttendanceSummary(
          bundle.attendance.filter((a) => a.studentId === student.id)
        ),
      }))
      .filter((x) => x.summary.alertReason !== null);
  }, [bundle.students, bundle.attendance]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            {canEdit ? 'Daily Roll Call & Automated Absence Alerts' : 'Personal Attendance History'}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Attendance Tracking
          </h1>
        </div>

        {canEdit && (
          <button
            type="button"
            onClick={handleMarkAllPresent}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] transition-colors whitespace-nowrap min-h-[42px]"
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark Visible Present</span>
          </button>
        )}
      </div>

      {/* Section Attendance Summary (Admin/Teacher) */}
      {canEdit && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {classSummaries.map(({ cls, rate, studentCount }) => (
            <div key={cls.id} className="bg-white rounded-2xl border border-[#E5DFD3] p-4">
              <div className="text-xs text-[#526071]">{cls.room} · {studentCount} students</div>
              <div className="mt-1 flex items-baseline justify-between gap-2">
                <span className="text-sm font-semibold text-[#1E293B] truncate">{cls.name}</span>
                <span className="font-mono text-lg font-semibold text-[#1B4332] tabular-nums">
                  {rate}%
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Filter Bar */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search student name or admission ID..."
            className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
          />
        </div>

        {bundle.classes.length > 1 && (
          <select
            value={selectedClassId}
            onChange={(e) => {
              setSelectedClassId(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
          >
            <option value="all">All Classes & Sections</option>
            {bundle.classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        <input
          type="date"
          value={selectedDate}
          onChange={(e) => setSelectedDate(e.target.value)}
          className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
        />
      </div>

      {/* Main Attendance Roster */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
        {pagedStudents.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#526071]">
            No students match your current filter.
          </div>
        ) : (
          <div className="divide-y divide-[#E5DFD3]">
            {pagedStudents.map((student) => {
              const cls = bundle.classes.find((c) => c.id === student.classId);
              const currentStatus = getStatusForDate(student.id);
              const summary = computeStudentAttendanceSummary(
                bundle.attendance.filter((a) => a.studentId === student.id)
              );

              return (
                <div
                  key={student.id}
                  className="p-4 sm:px-6 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-[#FAF8F4]/60 transition-colors"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <AvatarBox
                      name={student.fullName}
                      src={student.photoUrl}
                      r2Key={student.photoKey}
                      token={token}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#1E293B] truncate">
                          {student.fullName}
                        </span>
                        <span className="font-mono text-xs text-[#526071] tabular-nums">
                          {student.admissionNo}
                        </span>
                      </div>
                      <div className="text-xs text-[#526071] mt-0.5 tabular-nums">
                        {cls?.name || student.section} · Term Rate:{' '}
                        <span
                          className={`font-semibold ${
                            summary.rate < 80 ? 'text-red-700' : 'text-[#1B4332]'
                          }`}
                        >
                          {summary.rate}%
                        </span>{' '}
                        ({summary.presentDays}P / {summary.absentDays}A / {summary.lateDays}L)
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {canEdit ? (
                      <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#F3EFE6]">
                        {(
                          [
                            { id: 'present', label: 'Present', active: 'bg-[#16A34A] text-white' },
                            { id: 'late', label: 'Late', active: 'bg-amber-600 text-white' },
                            { id: 'absent', label: 'Absent', active: 'bg-red-600 text-white' },
                            { id: 'excused', label: 'Excused', active: 'bg-slate-700 text-white' },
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
                                markedBy: 'staff',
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
                        className={`text-xs font-semibold uppercase tracking-wide ${
                          currentStatus === 'present'
                            ? 'text-[#16A34A]'
                            : currentStatus === 'absent'
                            ? 'text-red-700'
                            : 'text-amber-700'
                        }`}
                      >
                        {currentStatus || 'Not Marked'}
                      </span>
                    )}

                    {canEdit && (
                      <a
                        href={buildWhatsAppLink(
                          student.guardianPhone,
                          `Hello ${student.guardianName}, attendance update from ${bundle.institute.name} for ${student.fullName} (${selectedDate}): Status is ${
                            currentStatus ? currentStatus.toUpperCase() : 'UNMARKED'
                          }. Term attendance is ${summary.rate}%.`
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[40px]"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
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
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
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
                  <span>Send Guardian WhatsApp</span>
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
