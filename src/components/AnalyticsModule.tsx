import React, { useMemo, useState } from 'react';
import type { InstituteBundle, UserRole } from '../types/school';
import {
  computeLetterAndGpa,
  computeStudentAttendanceSummary,
  computeStudentGpaSummary,
} from '../utils/grading';
import { exportStudentReportCardPdf } from '../services/pdfGenerator';
import { FileText } from 'lucide-react';

interface AnalyticsModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  focusedStudentId?: string;
}

export const AnalyticsModule: React.FC<AnalyticsModuleProps> = ({
  bundle,
  effectiveRole,
  focusedStudentId,
}) => {
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    focusedStudentId || bundle.students[0]?.id || ''
  );

  const student =
    bundle.students.find((s) => s.id === (effectiveRole === 'student' || effectiveRole === 'parent' ? focusedStudentId || selectedStudentId : selectedStudentId)) ||
    bundle.students[0];

  const studentGrades = useMemo(
    () => (student ? bundle.grades.filter((g) => g.studentId === student.id) : []),
    [bundle.grades, student]
  );

  const gpaSummary = computeStudentGpaSummary(studentGrades);
  const attSummary = useMemo(
    () =>
      student
        ? computeStudentAttendanceSummary(bundle.attendance.filter((a) => a.studentId === student.id))
        : computeStudentAttendanceSummary([]),
    [bundle.attendance, student]
  );

  // Term progression series (Term 1, Term 2, Term 3)
  const termSeries = useMemo(() => {
    const terms = ['Term 1', 'Term 2', 'Term 3'];
    return terms.map((term) => {
      const subset = studentGrades.filter((g) => g.term === term);
      const summary = computeStudentGpaSummary(subset);
      return {
        term,
        count: subset.length,
        avg: summary.averagePercentage,
        gpa: summary.gpa,
        letter: summary.letterGrade,
      };
    });
  }, [studentGrades]);

  // Subject breakdown
  const subjectBreakdown = useMemo(() => {
    const map = new Map<string, number[]>();
    for (const g of studentGrades) {
      const list = map.get(g.subject) || [];
      list.push(g.percentage);
      map.set(g.subject, list);
    }
    return Array.from(map.entries()).map(([subject, scores]) => {
      const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
      return { subject, avg, count: scores.length };
    });
  }, [studentGrades]);

  // SVG chart coordinates
  const validTerms = termSeries.filter((t) => t.count > 0);
  const chartPoints = validTerms.map((t, idx) => {
    const x = validTerms.length === 1 ? 260 : 60 + (idx * 400) / (validTerms.length - 1);
    const y = 170 - ((Math.max(40, Math.min(100, t.avg)) - 40) / 60) * 130;
    return { ...t, x, y };
  });

  const polylinePoints = chartPoints.map((p) => `${p.x},${p.y}`).join(' ');

  if (!student) {
    return (
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center text-sm text-[#526071]">
        Add students and record assessment scores to view academic analytics.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Longitudinal Academic Progress · Subject Mastery · Attendance Correlation
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Student Academic Analytics
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
            <select
              value={student.id}
              onChange={(e) => setSelectedStudentId(e.target.value)}
              className="rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2 text-sm font-medium focus:outline-none focus:border-[#1B4332]"
            >
              {bundle.students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.fullName} ({s.admissionNo})
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            onClick={() =>
              exportStudentReportCardPdf({
                institute: bundle.institute,
                student,
                classSection: bundle.classes.find((c) => c.id === student.classId),
                grades: studentGrades,
                attendanceRate: attSummary.rate,
                termLabel: 'Analytics Transcript',
              })
            }
            className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
          >
            <FileText className="w-3.5 h-3.5" />
            <span>Export Transcript PDF</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Cumulative GPA</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
            {gpaSummary.gpa.toFixed(2)} / 4.0
          </div>
          <div className="mt-1 text-xs text-[#526071]">{gpaSummary.standing}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Weighted Average</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {gpaSummary.averagePercentage}%
          </div>
          <div className="mt-1 text-xs text-[#526071]">Overall Letter: {gpaSummary.letterGrade}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Attendance Rate</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {attSummary.rate}%
          </div>
          <div className="mt-1 text-xs text-[#526071] tabular-nums">
            {attSummary.presentDays} present · {attSummary.absentDays} absent
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Evaluated Assessments</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {studentGrades.length}
          </div>
          <div className="mt-1 text-xs text-[#526071]">
            Across {subjectBreakdown.length} subjects
          </div>
        </div>
      </div>

      {/* Charts Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Term Progression SVG Line Chart */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E5DFD3] p-6">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Academic Progress Over Time
              </h2>
              <p className="text-xs text-[#526071] mt-0.5">
                Term-by-term average percentage and GPA trajectory for {student.fullName}.
              </p>
            </div>
          </div>

          {chartPoints.length === 0 ? (
            <div className="mt-8 py-12 text-center text-sm text-[#526071]">
              No term scores recorded yet for this student.
            </div>
          ) : (
            <div className="mt-5">
              <svg viewBox="0 0 520 210" className="w-full h-56 overflow-visible">
                {/* Horizontal grid lines (40%, 60%, 80%, 100%) */}
                {[40, 60, 80, 100].map((tick) => {
                  const y = 170 - ((tick - 40) / 60) * 130;
                  return (
                    <g key={tick}>
                      <line
                        x1={44}
                        y1={y}
                        x2={490}
                        y2={y}
                        stroke="#E5DFD3"
                        strokeDasharray="3 3"
                      />
                      <text
                        x={36}
                        y={y + 4}
                        textAnchor="end"
                        className="fill-[#526071] text-[10px] font-mono"
                      >
                        {tick}%
                      </text>
                    </g>
                  );
                })}

                {chartPoints.length > 1 && (
                  <polyline
                    fill="none"
                    stroke="#1B4332"
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={polylinePoints}
                  />
                )}

                {chartPoints.map((pt) => (
                  <g key={pt.term}>
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={6}
                      fill="#FAF8F4"
                      stroke="#1B4332"
                      strokeWidth={3}
                    />
                    <text
                      x={pt.x}
                      y={pt.y - 12}
                      textAnchor="middle"
                      className="fill-[#1E293B] text-[11px] font-mono font-semibold"
                    >
                      {pt.avg}% ({pt.gpa.toFixed(1)})
                    </text>
                    <text
                      x={pt.x}
                      y={196}
                      textAnchor="middle"
                      className="fill-[#526071] text-[11px] font-medium"
                    >
                      {pt.term}
                    </text>
                  </g>
                ))}
              </svg>
            </div>
          )}
        </section>

        {/* Subject Mastery Breakdown */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E5DFD3] p-6">
          <h2 className="font-display text-lg font-semibold text-[#1E293B]">
            Subject Mastery Breakdown
          </h2>
          <p className="text-xs text-[#526071] mt-0.5">
            Mean score across recorded assessments per subject.
          </p>

          <div className="mt-5 space-y-4">
            {subjectBreakdown.length === 0 ? (
              <p className="text-sm text-[#526071]">No subject grades logged yet.</p>
            ) : (
              subjectBreakdown.map((item) => {
                const comp = computeLetterAndGpa(item.avg, 100);
                return (
                  <div key={item.subject}>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-[#1E293B]">{item.subject}</span>
                      <span className="font-mono text-[#526071] tabular-nums">
                        {item.avg}% · Grade {comp.letterGrade}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[#F3EFE6] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#1B4332]"
                        style={{ width: `${Math.min(100, item.avg)}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
