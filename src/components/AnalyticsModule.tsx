import React, { useMemo, useState } from 'react';
import type { InstituteBundle, UserRole } from '../types/school';
import {
  computeLetterAndGpa,
  computeStudentAttendanceSummary,
  computeStudentGpaSummary,
} from '../utils/grading';
import { exportStudentReportCardPdf } from '../services/pdfGenerator';
import { groupStudentsBySection } from '../utils/rollNo';
import { FileText } from 'lucide-react';

import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';

interface AnalyticsModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  focusedStudentId?: string;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
}

export const AnalyticsModule: React.FC<AnalyticsModuleProps> = ({
  bundle,
  effectiveRole,
  focusedStudentId,
  onQuickAdd,
}) => {
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    focusedStudentId || bundle.students[0]?.id || ''
  );
  const [hoveredTerm, setHoveredTerm] = useState<string | null>(null);

  React.useEffect(() => {
    if (focusedStudentId) {
      setSelectedStudentId(focusedStudentId);
    }
  }, [focusedStudentId]);

  const student =
    bundle.students.find(
      (s) =>
        s.id ===
        (effectiveRole === 'student' || effectiveRole === 'parent'
          ? focusedStudentId || selectedStudentId
          : selectedStudentId)
    ) || bundle.students[0];

  const studentGrades = useMemo(
    () => (student ? bundle.grades.filter((g) => g.studentId === student.id) : []),
    [bundle.grades, student]
  );

  const gpaSummary = computeStudentGpaSummary(studentGrades);
  const attSummary = useMemo(
    () =>
      student
        ? computeStudentAttendanceSummary(
            bundle.attendance.filter((a) => a.studentId === student.id),
            bundle.calendarEvents
          )
        : computeStudentAttendanceSummary([], bundle.calendarEvents),
    [bundle.attendance, bundle.calendarEvents, student]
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
    return Array.from(map.entries())
      .map(([subject, scores]) => {
        const avg = Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10;
        return { subject, avg, count: scores.length };
      })
      .sort((a, b) => b.avg - a.avg);
  }, [studentGrades]);

  // SVG chart coordinates
  const validTerms = termSeries.filter((t) => t.count > 0);
  const chartPoints = validTerms.map((t, idx) => {
    const x = validTerms.length === 1 ? 260 : 68 + (idx * 392) / (validTerms.length - 1);
    const y = 170 - ((Math.max(40, Math.min(100, t.avg)) - 40) / 60) * 130;
    return { ...t, x, y };
  });

  const polylinePoints = chartPoints.map((p) => `${p.x},${p.y}`).join(' ');
  const areaPoints =
    chartPoints.length > 1
      ? `${chartPoints[0].x},170 ${polylinePoints} ${chartPoints[chartPoints.length - 1].x},170`
      : '';
  const activePoint =
    chartPoints.find((p) => p.term === hoveredTerm) || chartPoints[chartPoints.length - 1];

  if (!student) {
    return (
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center text-sm text-[#526071] space-y-3">
        <p>Add students and record assessment scores to view academic analytics.</p>
        {effectiveRole === 'admin' && onQuickAdd && (
          <button
            type="button"
            onClick={() =>
              onQuickAdd('student', {
                onCreated: (res) => setSelectedStudentId(res.id),
              })
            }
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[38px]"
          >
            + Add Student
          </button>
        )}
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
              onChange={(e) => {
                const val = e.target.value;
                if (val === '__add_student__' && onQuickAdd) {
                  onQuickAdd('student', {
                    presetClassId: student.classId || undefined,
                    onCreated: (res) => setSelectedStudentId(res.id),
                  });
                  return;
                }
                setSelectedStudentId(val);
              }}
              className="rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2 text-sm font-medium focus:outline-none focus:border-[#1B4332]"
            >
              {groupStudentsBySection(bundle.students, bundle.classes).map((group) => (
                <optgroup key={`an-stu-${group.classId || group.label}`} label={group.label}>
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
      <div key={`analytics-${student.id}`} className="space-y-6 animate-view-enter">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Cumulative GPA</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
            {gpaSummary.gpa.toFixed(2)} / 4.0
          </div>
          <div className="mt-1 text-xs text-[#526071]">{gpaSummary.standing}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Weighted Average</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {gpaSummary.averagePercentage}%
          </div>
          <div className="mt-1 text-xs text-[#526071]">Overall Letter: {gpaSummary.letterGrade}</div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
          <div className="text-xs text-[#526071]">Attendance Rate</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {attSummary.rate}%
          </div>
          <div className="mt-1 text-xs text-[#526071] tabular-nums">
            {attSummary.presentDays} present · {attSummary.absentDays} absent · {attSummary.holidayDays} holiday{attSummary.holidayDays === 1 ? '' : 's'}
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 card-interactive">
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
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Academic Progress Over Time
              </h2>
              <p className="text-xs text-[#526071] mt-0.5">
                Term-by-term average percentage and GPA trajectory for {student.fullName}.
              </p>
            </div>
            {activePoint && (
              <div key={activePoint.term} className="text-right text-xs animate-fade-in">
                <div className="font-semibold text-[#1B4332]">{activePoint.term}</div>
                <div className="font-mono text-[#526071] tabular-nums">
                  {activePoint.avg}% · GPA {activePoint.gpa.toFixed(2)} ({activePoint.letter})
                </div>
              </div>
            )}
          </div>

          {chartPoints.length === 0 ? (
            <div className="mt-8 py-12 text-center text-sm text-[#526071]">
              No term scores recorded yet for this student.
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              <svg viewBox="0 0 520 210" className="w-full h-56 overflow-visible">
                <defs>
                  <linearGradient id="termAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#1B4332" stopOpacity="0.18" />
                    <stop offset="100%" stopColor="#1B4332" stopOpacity="0.01" />
                  </linearGradient>
                </defs>

                {/* Horizontal grid lines (40%, 60% pass mark, 80%, 100%) */}
                {[40, 60, 80, 100].map((tick) => {
                  const y = 170 - ((tick - 40) / 60) * 130;
                  const isPassLine = tick === 60;
                  return (
                    <g key={tick}>
                      <line
                        x1={44}
                        y1={y}
                        x2={490}
                        y2={y}
                        stroke={isPassLine ? '#D4A373' : '#E5DFD3'}
                        strokeDasharray={isPassLine ? '5 4' : '3 3'}
                      />
                      <text
                        x={36}
                        y={y + 4}
                        textAnchor="end"
                        className={`text-[10px] font-mono ${
                          isPassLine ? 'fill-amber-700 font-semibold' : 'fill-[#526071]'
                        }`}
                      >
                        {tick}%
                      </text>
                    </g>
                  );
                })}

                {areaPoints && <polygon fill="url(#termAreaGrad)" points={areaPoints} />}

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

                {chartPoints.map((pt) => {
                  const isFocused = activePoint?.term === pt.term;
                  return (
                    <g
                      key={pt.term}
                      className="cursor-pointer"
                      onClick={() => setHoveredTerm(pt.term)}
                      onMouseEnter={() => setHoveredTerm(pt.term)}
                      onFocus={() => setHoveredTerm(pt.term)}
                      aria-label={`${pt.term}: ${pt.avg}% average, GPA ${pt.gpa.toFixed(2)}`}
                      tabIndex={0}
                    >
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isFocused ? 8 : 6}
                        fill={isFocused ? '#1B4332' : '#FAF8F4'}
                        stroke="#1B4332"
                        strokeWidth={3}
                      />
                      <text
                        x={pt.x}
                        y={pt.y - 13}
                        textAnchor="middle"
                        className="fill-[#1E293B] text-[11px] font-mono font-semibold"
                      >
                        {pt.avg}% ({pt.gpa.toFixed(1)})
                      </text>
                      <text
                        x={pt.x}
                        y={196}
                        textAnchor="middle"
                        className={`text-[11px] font-medium ${
                          isFocused ? 'fill-[#1B4332] font-semibold' : 'fill-[#526071]'
                        }`}
                      >
                        {pt.term}
                      </text>
                    </g>
                  );
                })}
              </svg>

              <div className="border-t border-[#E5DFD3] pt-4 grid grid-cols-3 gap-3 text-xs">
                {termSeries.map((t) => (
                  <div key={t.term} className="rounded-xl bg-[#FAF8F4] px-3 py-2.5">
                    <div className="font-semibold text-[#1E293B]">{t.term}</div>
                    {t.count === 0 ? (
                      <div className="text-[#526071] mt-1">No scores</div>
                    ) : (
                      <div className="font-mono text-[#1B4332] font-semibold mt-1 tabular-nums">
                        {t.avg}% · {t.letter} ({t.count})
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Subject Mastery Breakdown */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E5DFD3] p-6">
          <h2 className="font-display text-lg font-semibold text-[#1E293B]">
            Subject Mastery Breakdown
          </h2>
          <p className="text-xs text-[#526071] mt-0.5">
            Mean score across recorded assessments per subject (60% passing benchmark).
          </p>

          <div className="mt-5 space-y-4">
            {subjectBreakdown.length === 0 ? (
              <p className="text-sm text-[#526071]">No subject grades logged yet.</p>
            ) : (
              subjectBreakdown.map((item) => {
                const comp = computeLetterAndGpa(item.avg, 100);
                const barTone =
                  item.avg >= 75
                    ? 'bg-[#1B4332]'
                    : item.avg >= 60
                    ? 'bg-amber-600'
                    : 'bg-red-600';
                return (
                  <div key={item.subject}>
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-semibold text-[#1E293B]">
                        {item.subject}
                        <span className="font-normal text-[#526071]"> · {item.count} test{item.count === 1 ? '' : 's'}</span>
                      </span>
                      <span className="font-mono text-[#526071] tabular-nums">
                        {item.avg}% · Grade {comp.letterGrade}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-[#F3EFE6] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${barTone}`}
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

      {/* Recent Assessments Log for Selected Student */}
      {studentGrades.length > 0 && (
        <section className="bg-white rounded-2xl border border-[#E5DFD3] p-6">
          <h2 className="font-display text-lg font-semibold text-[#1E293B]">
            Assessment History · {student.fullName}
          </h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5DFD3] text-[11px] font-semibold text-[#526071]">
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 pr-4">Term</th>
                  <th className="py-2.5 pr-4">Subject</th>
                  <th className="py-2.5 pr-4">Assessment</th>
                  <th className="py-2.5 text-right">Score</th>
                  <th className="py-2.5 pl-4 text-right">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3] text-xs">
                {studentGrades.slice(0, 10).map((g) => (
                  <tr key={g.id} className="hover:bg-[#FAF8F4]">
                    <td className="py-3 pr-4 font-mono text-[#526071] tabular-nums">{g.gradedAt}</td>
                    <td className="py-3 pr-4 text-[#526071]">{g.term}</td>
                    <td className="py-3 pr-4 font-semibold text-[#1E293B]">{g.subject}</td>
                    <td className="py-3 pr-4 text-[#526071]">{g.assessmentName}</td>
                    <td className="py-3 text-right font-mono tabular-nums text-[#1E293B]">
                      {g.score}/{g.maxScore} ({g.percentage}%)
                    </td>
                    <td className="py-3 pl-4 text-right font-mono font-semibold tabular-nums text-[#1B4332]">
                      {g.letterGrade}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      </div>
    </div>
  );
};
