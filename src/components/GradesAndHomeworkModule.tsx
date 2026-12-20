import React, { useMemo, useState } from 'react';
import {
  FileDown,
  FileText,
  MessageCircle,
  Paperclip,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import type {
  AssessmentType,
  GradeRecord,
  HomeworkAssignment,
  InstituteBundle,
  UserRole,
} from '../types/school';
import {
  buildWhatsAppLink,
  computeLetterAndGpa,
  computeStudentAttendanceSummary,
  computeStudentGpaSummary,
} from '../utils/grading';
import {
  exportSectionTestReportPdf,
  exportStudentReportCardPdf,
} from '../services/pdfGenerator';

interface GradesAndHomeworkModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  token: string | null;
  focusedStudentId?: string;
  onSaveGrade: (grade: Partial<GradeRecord>) => void;
  onDeleteGrade: (id: string) => void;
  onSaveHomework: (hw: Partial<HomeworkAssignment>) => void;
  onToggleHomework: (homeworkId: string, studentId: string, status: 'pending' | 'submitted') => void;
}

export const GradesAndHomeworkModule: React.FC<GradesAndHomeworkModuleProps> = ({
  bundle,
  effectiveRole,
  token,
  focusedStudentId,
  onSaveGrade,
  onDeleteGrade,
  onSaveHomework,
  onToggleHomework,
}) => {
  const canEdit = effectiveRole === 'admin' || effectiveRole === 'teacher';
  const [subTab, setSubTab] = useState<'gradebook' | 'testing' | 'homework'>('gradebook');
  const [selectedClassId, setSelectedClassId] = useState<string>(bundle.classes[0]?.id || 'all');
  const [selectedTerm, setSelectedTerm] = useState<string>('Term 3');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Grade entry modal/inline state
  const [showAddGrade, setShowAddGrade] = useState(false);
  const [gStudentId, setGStudentId] = useState(bundle.students[0]?.id || '');
  const [gSubject, setGSubject] = useState('Mathematics');
  const [gAssessment, setGAssessment] = useState('');
  const [gType, setGType] = useState<AssessmentType>('midterm');
  const [gTerm, setGTerm] = useState('Term 3');
  const [gScore, setGScore] = useState('90');
  const [gMaxScore, setGMaxScore] = useState('100');
  const [gRemarks, setGRemarks] = useState('');

  // Homework creation state (with R2 attachment)
  const [showAddHw, setShowAddHw] = useState(false);
  const [hwClassId, setHwClassId] = useState(bundle.classes[0]?.id || '');
  const [hwSubject, setHwSubject] = useState('Mathematics');
  const [hwTitle, setHwTitle] = useState('');
  const [hwDesc, setHwDesc] = useState('');
  const [hwDueDate, setHwDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [hwAttachmentKey, setHwAttachmentKey] = useState<string | undefined>();
  const [hwAttachmentName, setHwAttachmentName] = useState<string | undefined>();
  const [uploadingFile, setUploadingFile] = useState(false);

  const filteredGrades = useMemo(() => {
    return bundle.grades.filter((g) => {
      if (selectedClassId !== 'all' && g.classId !== selectedClassId) return false;
      if (selectedTerm !== 'all' && g.term !== selectedTerm) return false;
      return true;
    });
  }, [bundle.grades, selectedClassId, selectedTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredGrades.length / pageSize));
  const pagedGrades = filteredGrades.slice((page - 1) * pageSize, page * pageSize);

  const previewComp = computeLetterAndGpa(Number(gScore || 0), Number(gMaxScore || 100));

  const handleGradeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const stu = bundle.students.find((s) => s.id === gStudentId);
    if (!stu || !gAssessment.trim()) return;
    onSaveGrade({
      studentId: stu.id,
      classId: stu.classId,
      subject: gSubject,
      assessmentName: gAssessment.trim(),
      assessmentType: gType,
      term: gTerm,
      score: Number(gScore),
      maxScore: Number(gMaxScore),
      remarks: gRemarks.trim(),
      gradedAt: new Date().toISOString().slice(0, 10),
    });
    setGAssessment('');
    setGRemarks('');
    setShowAddGrade(false);
  };

  const handleR2AttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setUploadingFile(true);
    try {
      const formData = new FormData();
      formData.append('category', 'homework');
      formData.append('file', file);
      const res = await fetch('/api/storage/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = await res.json();
      if (res.ok && data.key) {
        setHwAttachmentKey(data.key);
        setHwAttachmentName(file.name);
      }
    } finally {
      setUploadingFile(false);
    }
  };

  const handleHwSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hwTitle.trim() || !hwClassId) return;
    onSaveHomework({
      classId: hwClassId,
      subject: hwSubject,
      title: hwTitle.trim(),
      description: hwDesc.trim(),
      dueDate: hwDueDate,
      attachmentKey: hwAttachmentKey,
      attachmentName: hwAttachmentName,
    });
    setHwTitle('');
    setHwDesc('');
    setHwAttachmentKey(undefined);
    setHwAttachmentName(undefined);
    setShowAddHw(false);
  };

  const downloadAttachment = async (key: string, filename?: string) => {
    if (!token) return;
    const res = await fetch(`/api/storage/file?key=${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'assignment_resource';
    a.click();
    URL.revokeObjectURL(url);
  };

  // Class / Section Testing Report rows
  const activeClassObj =
    bundle.classes.find((c) => c.id === selectedClassId) || bundle.classes[0];

  const sectionTestingRows = useMemo(() => {
    const studentsInSection =
      selectedClassId === 'all'
        ? bundle.students
        : bundle.students.filter((s) => s.classId === selectedClassId);

    return studentsInSection.map((stu) => {
      const stuGrades = bundle.grades.filter(
        (g) => g.studentId === stu.id && (selectedTerm === 'all' || g.term === selectedTerm)
      );
      const summary = computeStudentGpaSummary(stuGrades);
      return {
        student: stu,
        admissionNo: stu.admissionNo,
        studentName: stu.fullName,
        assessmentsCount: stuGrades.length,
        averagePct: summary.averagePercentage,
        letterGrade: summary.letterGrade,
        gpa: summary.gpa,
        status: summary.standing,
      };
    });
  }, [bundle.students, bundle.grades, selectedClassId, selectedTerm]);

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Letter Grades (A–F) · Percentage · 4.0 GPA · Automated PDFs
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Grades, Testing Reports & Homework
          </h1>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start">
          <button
            type="button"
            onClick={() => setSubTab('gradebook')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              subTab === 'gradebook' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
            }`}
          >
            Gradebook & Report Cards
          </button>
          {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
            <button
              type="button"
              onClick={() => setSubTab('testing')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                subTab === 'testing' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
              }`}
            >
              Section Testing Reports
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('homework')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              subTab === 'homework' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
            }`}
          >
            Homework ({bundle.homework.length})
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {bundle.classes.length > 0 && (
            <select
              value={selectedClassId}
              onChange={(e) => {
                setSelectedClassId(e.target.value);
                setPage(1);
              }}
              className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
            >
              <option value="all">All Sections</option>
              {bundle.classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}

          <select
            value={selectedTerm}
            onChange={(e) => {
              setSelectedTerm(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
          >
            <option value="all">All Terms</option>
            <option value="Term 1">Term 1</option>
            <option value="Term 2">Term 2</option>
            <option value="Term 3">Term 3</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subTab === 'gradebook' && canEdit && (
            <button
              type="button"
              onClick={() => setShowAddGrade((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Record Grade</span>
            </button>
          )}
          {subTab === 'testing' && activeClassObj && (
            <button
              type="button"
              onClick={() =>
                exportSectionTestReportPdf({
                  institute: bundle.institute,
                  classSection: activeClassObj,
                  term: selectedTerm === 'all' ? 'All Terms' : selectedTerm,
                  rows: sectionTestingRows,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <FileDown className="w-4 h-4" />
              <span>Export Section Testing PDF</span>
            </button>
          )}
          {subTab === 'homework' && canEdit && (
            <button
              type="button"
              onClick={() => setShowAddHw((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Assign Homework</span>
            </button>
          )}
        </div>
      </div>

      {/* Add Grade Form */}
      {subTab === 'gradebook' && showAddGrade && canEdit && (
        <form
          onSubmit={handleGradeSubmit}
          className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              Log New Assessment Score
            </h2>
            <span className="font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
              Preview: {previewComp.percentage}% · {previewComp.letterGrade} · {previewComp.gpaPoints.toFixed(1)} GPA
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Student</label>
              <select
                value={gStudentId}
                onChange={(e) => setGStudentId(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                {bundle.students.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} ({s.admissionNo})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Subject</label>
              <input
                type="text"
                required
                value={gSubject}
                onChange={(e) => setGSubject(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Assessment Title</label>
              <input
                type="text"
                required
                value={gAssessment}
                onChange={(e) => setGAssessment(e.target.value)}
                placeholder="Chapter 5 Quiz"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Type</label>
              <select
                value={gType}
                onChange={(e) => setGType(e.target.value as AssessmentType)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="quiz">Quiz</option>
                <option value="midterm">Midterm</option>
                <option value="final">Final</option>
                <option value="homework">Homework</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Term</label>
              <select
                value={gTerm}
                onChange={(e) => setGTerm(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="Term 1">Term 1</option>
                <option value="Term 2">Term 2</option>
                <option value="Term 3">Term 3</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Score</label>
              <input
                type="number"
                min={0}
                required
                value={gScore}
                onChange={(e) => setGScore(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Max Score</label>
              <input
                type="number"
                min={1}
                required
                value={gMaxScore}
                onChange={(e) => setGMaxScore(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Remarks</label>
              <input
                type="text"
                value={gRemarks}
                onChange={(e) => setGRemarks(e.target.value)}
                placeholder="Teacher note"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddGrade(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
            >
              Save Score
            </button>
          </div>
        </form>
      )}

      {/* SUBTAB 1: Gradebook & Automated Report Cards */}
      {subTab === 'gradebook' && (
        <div className="space-y-6">
          {/* Quick Automated Report Card Exporter Strip */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
            <h2 className="font-display text-base font-semibold text-[#1E293B]">
              Automated Student Report Cards (PDF & WhatsApp Share)
            </h2>
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {bundle.students
                .filter((s) => selectedClassId === 'all' || s.classId === selectedClassId)
                .slice(0, 6)
                .map((stu) => {
                  const stuGrades = bundle.grades.filter(
                    (g) => g.studentId === stu.id && (selectedTerm === 'all' || g.term === selectedTerm)
                  );
                  const gpa = computeStudentGpaSummary(stuGrades);
                  const att = computeStudentAttendanceSummary(
                    bundle.attendance.filter((a) => a.studentId === stu.id)
                  );
                  const cls = bundle.classes.find((c) => c.id === stu.classId);

                  return (
                    <div
                      key={stu.id}
                      className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[#1E293B] truncate">
                            {stu.fullName}
                          </span>
                          <span className="font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                            {gpa.gpa.toFixed(2)} GPA
                          </span>
                        </div>
                        <div className="text-xs text-[#526071] mt-1 tabular-nums">
                          {cls?.name || stu.section} · {gpa.averagePercentage}% ({gpa.letterGrade}) · {att.rate}% Att.
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            exportStudentReportCardPdf({
                              institute: bundle.institute,
                              student: stu,
                              classSection: cls,
                              grades: stuGrades,
                              attendanceRate: att.rate,
                              termLabel: selectedTerm === 'all' ? 'Cumulative' : selectedTerm,
                            })
                          }
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-white border border-[#E5DFD3] hover:border-[#1B4332] px-3 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[38px]"
                        >
                          <FileText className="w-3.5 h-3.5 text-[#1B4332]" />
                          <span>PDF Report Card</span>
                        </button>
                        {canEdit && (
                          <a
                            href={buildWhatsAppLink(
                              stu.guardianPhone,
                              `Hello ${stu.guardianName}, ${stu.fullName}'s ${
                                selectedTerm === 'all' ? 'Cumulative' : selectedTerm
                              } Report Card at ${bundle.institute.name} is ready: Average ${gpa.averagePercentage}% (Grade ${gpa.letterGrade}, GPA ${gpa.gpa.toFixed(
                                2
                              )}), Attendance ${att.rate}%.`
                            )}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center rounded-lg bg-white border border-[#E5DFD3] hover:border-[#1B4332] p-2 text-[#1B4332] min-h-[38px] min-w-[38px]"
                            title="Share summary via WhatsApp"
                          >
                            <MessageCircle className="w-4 h-4" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* Paginated Grades Table */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4">Subject & Assessment</th>
                    <th className="py-3 px-4">Term</th>
                    <th className="py-3 px-4 text-right">Score</th>
                    <th className="py-3 px-4 text-right">Grade / GPA</th>
                    <th className="py-3 px-4">Remarks</th>
                    {canEdit && <th className="py-3 px-4 text-right">Action</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] text-sm">
                  {pagedGrades.map((g) => {
                    const st = bundle.students.find((s) => s.id === g.studentId);
                    return (
                      <tr key={g.id} className="hover:bg-[#FAF8F4]/70">
                        <td className="py-3 px-4 font-semibold text-[#1E293B]">
                          {st?.fullName || 'Student'}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-[#1E293B]">{g.subject}</div>
                          <div className="text-xs text-[#526071]">
                            {g.assessmentName} · {g.assessmentType}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#526071]">{g.term}</td>
                        <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                          {g.score}/{g.maxScore} ({g.percentage}%)
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                          {g.letterGrade} · {g.gpaPoints.toFixed(1)}
                        </td>
                        <td className="py-3 px-4 text-xs text-[#526071] max-w-[200px] truncate">
                          {g.remarks || '—'}
                        </td>
                        {canEdit && (
                          <td className="py-3 px-4 text-right">
                            <button
                              type="button"
                              onClick={() => onDeleteGrade(g.id)}
                              className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                              aria-label="Delete grade"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-6 py-3 border-t border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-between text-xs text-[#526071]">
                <span className="tabular-nums">
                  Page {page} of {totalPages} · {filteredGrades.length} grade entries
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="px-3 py-1.5 rounded-lg border border-[#E5DFD3] bg-white disabled:opacity-40"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => p + 1)}
                    className="px-3 py-1.5 rounded-lg border border-[#E5DFD3] bg-white disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBTAB 2: Admin Class & Section Testing Reports */}
      {subTab === 'testing' && (
        <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
          <div className="p-5 border-b border-[#E5DFD3] flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Class & Section Testing Report
              </h2>
              <p className="text-xs text-[#526071]">
                Comparative student averages, pass rates, and GPA standings across sections.
              </p>
            </div>
            <div className="flex items-center gap-6 text-xs">
              <div>
                <span className="text-[#526071]">Pass Rate: </span>
                <span className="font-mono font-semibold text-[#1B4332] tabular-nums">
                  {sectionTestingRows.length
                    ? Math.round(
                        (sectionTestingRows.filter((r) => r.averagePct >= 60).length /
                          sectionTestingRows.length) *
                          100
                      )
                    : 0}
                  %
                </span>
              </div>
              <div>
                <span className="text-[#526071]">Section Mean: </span>
                <span className="font-mono font-semibold text-[#1E293B] tabular-nums">
                  {sectionTestingRows.length
                    ? (
                        sectionTestingRows.reduce((a, r) => a + r.averagePct, 0) /
                        sectionTestingRows.length
                      ).toFixed(1)
                    : 0}
                  %
                </span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                  <th className="py-3 px-4">Admission No</th>
                  <th className="py-3 px-4">Student</th>
                  <th className="py-3 px-4 text-right">Tests</th>
                  <th className="py-3 px-4 text-right">Mean %</th>
                  <th className="py-3 px-4 text-right">Letter Grade</th>
                  <th className="py-3 px-4 text-right">GPA</th>
                  <th className="py-3 px-4">Standing</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3] text-sm">
                {sectionTestingRows.map((row) => (
                  <tr key={row.admissionNo} className="hover:bg-[#FAF8F4]/70">
                    <td className="py-3 px-4 font-mono text-xs text-[#526071] tabular-nums">
                      {row.admissionNo}
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#1E293B]">{row.studentName}</td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {row.assessmentsCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {row.averagePct}%
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#1B4332]">
                      {row.letterGrade}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {row.gpa.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#526071]">{row.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 3: Homework Assignments (with Cloudflare R2 attachments) */}
      {subTab === 'homework' && (
        <div className="space-y-4">
          {showAddHw && canEdit && (
            <form
              onSubmit={handleHwSubmit}
              className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Publish Homework Assignment
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Class</label>
                  <select
                    value={hwClassId}
                    onChange={(e) => setHwClassId(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    {bundle.classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Subject</label>
                  <input
                    type="text"
                    required
                    value={hwSubject}
                    onChange={(e) => setHwSubject(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Due Date</label>
                  <input
                    type="date"
                    required
                    value={hwDueDate}
                    onChange={(e) => setHwDueDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Title</label>
                <input
                  type="text"
                  required
                  value={hwTitle}
                  onChange={(e) => setHwTitle(e.target.value)}
                  placeholder="Problem Set #9: Linear Transformations"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">Instructions</label>
                <textarea
                  rows={3}
                  value={hwDesc}
                  onChange={(e) => setHwDesc(e.target.value)}
                  placeholder="Detail textbook pages, rubric notes, or submission guidance..."
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] cursor-pointer">
                  <Upload className="w-3.5 h-3.5 text-[#1B4332]" />
                  <span>
                    {uploadingFile
                      ? 'Uploading to R2...'
                      : hwAttachmentName
                      ? `Attached: ${hwAttachmentName}`
                      : 'Attach Worksheet (PDF/Image -> R2)'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,image/png,image/jpeg,image/webp"
                    onChange={handleR2AttachmentUpload}
                    className="sr-only"
                  />
                </label>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddHw(false)}
                    className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
                  >
                    Publish Homework
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {bundle.homework
              .filter((h) => selectedClassId === 'all' || h.classId === selectedClassId)
              .map((hw) => {
                const cls = bundle.classes.find((c) => c.id === hw.classId);
                const stuId = focusedStudentId || bundle.students[0]?.id || '';
                const myStatus = hw.submissions[stuId]?.status || 'pending';
                const submittedCount = Object.values(hw.submissions).filter(
                  (s) => s.status !== 'pending'
                ).length;

                return (
                  <div
                    key={hw.id}
                    className="bg-white rounded-2xl border border-[#E5DFD3] p-5 flex flex-col justify-between gap-4"
                  >
                    <div>
                      <div className="text-xs text-[#526071]">
                        {hw.subject} · {cls?.name || 'Class'} · Due{' '}
                        <span className="font-mono tabular-nums">{hw.dueDate}</span>
                      </div>
                      <h3 className="mt-1.5 text-base font-semibold text-[#1E293B]">{hw.title}</h3>
                      <p className="mt-1.5 text-xs text-[#526071] leading-relaxed">
                        {hw.description}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#526071]">
                        By {hw.teacherName} · {submittedCount} submitted
                      </span>

                      <div className="flex items-center gap-2">
                        {hw.attachmentKey && (
                          <button
                            type="button"
                            onClick={() => downloadAttachment(hw.attachmentKey!, hw.attachmentName)}
                            className="inline-flex items-center gap-1 text-[#1B4332] font-semibold hover:underline"
                          >
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>{hw.attachmentName || 'Attachment'}</span>
                          </button>
                        )}

                        {effectiveRole === 'student' && stuId && (
                          <button
                            type="button"
                            onClick={() =>
                              onToggleHomework(
                                hw.id,
                                stuId,
                                myStatus === 'pending' ? 'submitted' : 'pending'
                              )
                            }
                            className={`rounded-lg px-3 py-1.5 font-semibold border transition-colors ${
                              myStatus === 'pending'
                                ? 'border-[#1B4332] text-[#1B4332] hover:bg-[#1B4332] hover:text-white'
                                : 'border-[#16A34A]/30 bg-emerald-50 text-[#16A34A]'
                            }`}
                          >
                            {myStatus === 'pending' ? 'Mark Submitted' : `Status: ${myStatus}`}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
          </div>
        </div>
      )}
    </div>
  );
};
