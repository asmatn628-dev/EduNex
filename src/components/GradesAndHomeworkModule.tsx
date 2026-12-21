import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  FileDown,
  FileText,
  MessageCircle,
  Paperclip,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FormModal } from './FormModal';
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
import { downloadCsv } from '../utils/csv';

interface GradesAndHomeworkModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  token: string | null;
  focusedStudentId?: string;
  preselectedTestSubject?: string | null;
  onClearPreselectedTestSubject?: () => void;
  onSaveGrade: (grade: Partial<GradeRecord>) => void;
  onSaveBatchGrades?: (entries: Array<Partial<GradeRecord>>) => void;
  onDeleteGrade: (id: string) => void;
  onSaveHomework: (hw: Partial<HomeworkAssignment>) => void;
  onToggleHomework: (
    homeworkId: string,
    studentId: string,
    status: 'pending' | 'submitted' | 'reviewed',
    note?: string
  ) => void;
}

export const GradesAndHomeworkModule: React.FC<GradesAndHomeworkModuleProps> = ({
  bundle,
  effectiveRole,
  token,
  focusedStudentId,
  preselectedTestSubject,
  onClearPreselectedTestSubject,
  onSaveGrade,
  onSaveBatchGrades,
  onDeleteGrade,
  onSaveHomework,
  onToggleHomework,
}) => {
  const canEdit = effectiveRole === 'admin' || effectiveRole === 'teacher';
  const [subTab, setSubTab] = useState<'gradebook' | 'testing' | 'homework'>('gradebook');
  const [selectedClassId, setSelectedClassId] = useState<string>(bundle.classes[0]?.id || 'all');
  const [selectedTerm, setSelectedTerm] = useState<string>('Term 3');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hwStatusFilter, setHwStatusFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [showAllReportCards, setShowAllReportCards] = useState(false);
  const [reviewingHwId, setReviewingHwId] = useState<string | null>(null);
  const [hwReviewNotes, setHwReviewNotes] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const pageSize = 10;

  // Managed subjects list (combines bundle.subjects, class subjects, and existing grades)
  const availableSubjects = useMemo(() => {
    const names = new Set<string>();
    for (const s of bundle.subjects || []) {
      if (s.status === 'active') names.add(s.name);
    }
    for (const c of bundle.classes) {
      for (const s of c.subjects || []) {
        if (s.trim()) names.add(s.trim());
      }
    }
    for (const g of bundle.grades) {
      if (g.subject.trim()) names.add(g.subject.trim());
    }
    return Array.from(names).sort();
  }, [bundle.subjects, bundle.classes, bundle.grades]);

  const subjectLookup = useMemo(() => {
    const map = new Map<string, { passingScore: number; maxScore: number }>();
    for (const s of bundle.subjects || []) {
      map.set(s.name.trim().toLowerCase(), {
        passingScore: s.passingScore || 60,
        maxScore: s.maxScore || 100,
      });
    }
    return map;
  }, [bundle.subjects]);

  const getScopedSubjectsForClass = (classId?: string): string[] => {
    const targetCls = bundle.classes.find((c) => c.id === classId);
    if (!targetCls) return availableSubjects;
    const prioritized: string[] = [];
    const seen = new Set<string>();
    const addName = (raw: string) => {
      const trimmed = raw.trim();
      const key = trimmed.toLowerCase();
      if (!trimmed || seen.has(key)) return;
      seen.add(key);
      prioritized.push(trimmed);
    };
    for (const s of bundle.subjects || []) {
      if (s.status !== 'active') continue;
      const sameGrade =
        Boolean(targetCls.gradeLevel) &&
        Boolean(s.gradeLevel) &&
        s.gradeLevel!.trim().toLowerCase() === targetCls.gradeLevel.trim().toLowerCase();
      if (s.classIds.includes(targetCls.id) || sameGrade) {
        addName(s.name);
      }
    }
    for (const s of targetCls.subjects || []) addName(s);
    for (const s of availableSubjects) addName(s);
    return prioritized;
  };

  // Grade entry modal state
  const [showAddGrade, setShowAddGrade] = useState(false);
  const [editingGradeId, setEditingGradeId] = useState<string | null>(null);
  const [gStudentId, setGStudentId] = useState(bundle.students[0]?.id || '');
  const [gSubject, setGSubject] = useState(availableSubjects[0] || '');
  const [gAssessment, setGAssessment] = useState('');
  const [gType, setGType] = useState<AssessmentType>('test');
  const [gTerm, setGTerm] = useState('Term 3');
  const [gScore, setGScore] = useState('90');
  const [gMaxScore, setGMaxScore] = useState('100');
  const [gRemarks, setGRemarks] = useState('');

  // Class Test Batch Builder state
  const [showClassTestForm, setShowClassTestForm] = useState(false);
  const [testClassId, setTestClassId] = useState(bundle.classes[0]?.id || '');
  const [testSubject, setTestSubject] = useState(availableSubjects[0] || '');
  const [testTitle, setTestTitle] = useState('');
  const [testType, setTestType] = useState<AssessmentType>('test');
  const [testTerm, setTestTerm] = useState('Term 3');
  const [testMaxScore, setTestMaxScore] = useState('100');
  const [testDate, setTestDate] = useState(new Date().toISOString().slice(0, 10));
  const [testScores, setTestScores] = useState<Record<string, string>>({});
  const [testRemarks, setTestRemarks] = useState<Record<string, string>>({});
  const [testNotice, setTestNotice] = useState<string | null>(null);

  useEffect(() => {
    if (preselectedTestSubject) {
      setSubTab('testing');
      setShowClassTestForm(true);
      setTestSubject(preselectedTestSubject);
      setSelectedSubjectFilter(preselectedTestSubject);
      const meta = subjectLookup.get(preselectedTestSubject.trim().toLowerCase());
      if (meta) setTestMaxScore(String(meta.maxScore));
      const matchingSub = (bundle.subjects || []).find(
        (s) => s.name.trim().toLowerCase() === preselectedTestSubject.trim().toLowerCase()
      );
      if (matchingSub && matchingSub.classIds.length > 0) {
        setTestClassId(matchingSub.classIds[0]);
      }
      onClearPreselectedTestSubject?.();
    }
  }, [preselectedTestSubject, bundle.subjects, subjectLookup, onClearPreselectedTestSubject]);

  // Homework creation / edit modal state (with R2 attachment)
  const [showAddHw, setShowAddHw] = useState(false);
  const [editingHwId, setEditingHwId] = useState<string | null>(null);
  const [hwClassId, setHwClassId] = useState(bundle.classes[0]?.id || '');
  const [hwSubject, setHwSubject] = useState(availableSubjects[0] || '');
  const [hwTitle, setHwTitle] = useState('');
  const [hwDesc, setHwDesc] = useState('');
  const [hwDueDate, setHwDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [hwAttachmentKey, setHwAttachmentKey] = useState<string | undefined>();
  const [hwAttachmentName, setHwAttachmentName] = useState<string | undefined>();
  const [uploadingFile, setUploadingFile] = useState(false);
  const [hwUploadError, setHwUploadError] = useState<string | null>(null);

  const selectedGradeStudent = bundle.students.find((s) => s.id === gStudentId);
  const gradeSubjectOptions = useMemo(
    () => getScopedSubjectsForClass(selectedGradeStudent?.classId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [selectedGradeStudent?.classId, bundle.subjects, bundle.classes, availableSubjects]
  );
  const testSubjectOptions = useMemo(
    () => getScopedSubjectsForClass(testClassId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [testClassId, bundle.subjects, bundle.classes, availableSubjects]
  );
  const hwSubjectOptions = useMemo(
    () => getScopedSubjectsForClass(hwClassId),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hwClassId, bundle.subjects, bundle.classes, availableSubjects]
  );

  const openCreateGradeModal = () => {
    const defaultStu =
      bundle.students.find((s) => selectedClassId === 'all' || s.classId === selectedClassId) ||
      bundle.students[0];
    const scopedSubs = getScopedSubjectsForClass(defaultStu?.classId);
    const defaultSub =
      (selectedSubjectFilter !== 'all' ? selectedSubjectFilter : '') || scopedSubs[0] || '';
    const meta = defaultSub ? subjectLookup.get(defaultSub.trim().toLowerCase()) : undefined;
    setEditingGradeId(null);
    setGStudentId(defaultStu?.id || '');
    setGSubject(defaultSub);
    setGAssessment('');
    setGType('test');
    setGTerm(selectedTerm === 'all' ? 'Term 3' : selectedTerm);
    setGScore('90');
    setGMaxScore(String(meta?.maxScore || 100));
    setGRemarks('');
    setShowAddGrade(true);
  };

  const openEditGradeModal = (g: GradeRecord) => {
    setEditingGradeId(g.id);
    setGStudentId(g.studentId);
    setGSubject(g.subject);
    setGAssessment(g.assessmentName);
    setGType(g.assessmentType);
    setGTerm(g.term);
    setGScore(String(g.score));
    setGMaxScore(String(g.maxScore));
    setGRemarks(g.remarks || '');
    setShowAddGrade(true);
  };

  const openCreateClassTestModal = () => {
    const clsId = selectedClassId !== 'all' ? selectedClassId : bundle.classes[0]?.id || '';
    const scopedSubs = getScopedSubjectsForClass(clsId);
    const sub =
      (selectedSubjectFilter !== 'all' ? selectedSubjectFilter : '') || scopedSubs[0] || '';
    const meta = sub ? subjectLookup.get(sub.trim().toLowerCase()) : undefined;
    setTestClassId(clsId);
    setTestSubject(sub);
    setTestTitle('');
    setTestType('test');
    setTestTerm(selectedTerm === 'all' ? 'Term 3' : selectedTerm);
    setTestMaxScore(String(meta?.maxScore || 100));
    setTestDate(new Date().toISOString().slice(0, 10));
    setTestScores({});
    setTestRemarks({});
    setShowClassTestForm(true);
  };

  const openCreateHwModal = () => {
    const clsId = selectedClassId !== 'all' ? selectedClassId : bundle.classes[0]?.id || '';
    const scopedSubs = getScopedSubjectsForClass(clsId);
    setEditingHwId(null);
    setHwClassId(clsId);
    setHwSubject(scopedSubs[0] || '');
    setHwTitle('');
    setHwDesc('');
    setHwDueDate(new Date().toISOString().slice(0, 10));
    setHwAttachmentKey(undefined);
    setHwAttachmentName(undefined);
    setHwUploadError(null);
    setShowAddHw(true);
  };

  const openEditHwModal = (hw: HomeworkAssignment) => {
    setEditingHwId(hw.id);
    setHwClassId(hw.classId);
    setHwSubject(hw.subject);
    setHwTitle(hw.title);
    setHwDesc(hw.description);
    setHwDueDate(hw.dueDate);
    setHwAttachmentKey(hw.attachmentKey);
    setHwAttachmentName(hw.attachmentName);
    setHwUploadError(null);
    setShowAddHw(true);
  };

  const filteredGrades = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bundle.grades.filter((g) => {
      if (selectedClassId !== 'all' && g.classId !== selectedClassId) return false;
      if (selectedTerm !== 'all' && g.term !== selectedTerm) return false;
      if (
        selectedSubjectFilter !== 'all' &&
        g.subject.trim().toLowerCase() !== selectedSubjectFilter.trim().toLowerCase()
      ) {
        return false;
      }
      if (q) {
        const stu = bundle.students.find((s) => s.id === g.studentId);
        const match =
          (stu?.fullName || '').toLowerCase().includes(q) ||
          g.subject.toLowerCase().includes(q) ||
          g.assessmentName.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [bundle.grades, bundle.students, selectedClassId, selectedTerm, selectedSubjectFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredGrades.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedGrades = filteredGrades.slice((safePage - 1) * pageSize, safePage * pageSize);

  const previewComp = computeLetterAndGpa(Number(gScore || 0), Number(gMaxScore || 100));

  const testSectionStudents = useMemo(
    () => bundle.students.filter((s) => s.classId === testClassId),
    [bundle.students, testClassId]
  );

  const activeTestPassingScore =
    subjectLookup.get(testSubject.trim().toLowerCase())?.passingScore ?? 60;

  const batchTestSummary = useMemo(() => {
    const maxNum = Math.max(1, Number(testMaxScore || 100));
    let scoredCount = 0;
    let totalPct = 0;
    let passCount = 0;
    for (const stu of testSectionStudents) {
      const raw = testScores[stu.id];
      if (raw === undefined || raw.trim() === '') continue;
      const num = Number(raw);
      if (Number.isNaN(num)) continue;
      const pct = Math.min(100, Math.max(0, (num / maxNum) * 100));
      scoredCount += 1;
      totalPct += pct;
      if (pct >= activeTestPassingScore) passCount += 1;
    }
    const meanPct = scoredCount > 0 ? Math.round((totalPct / scoredCount) * 10) / 10 : 0;
    const passRate = scoredCount > 0 ? Math.round((passCount / scoredCount) * 100) : 0;
    return {
      scoredCount,
      totalCount: testSectionStudents.length,
      meanPct,
      passRate,
    };
  }, [testSectionStudents, testScores, testMaxScore, activeTestPassingScore]);

  const reportCardStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bundle.students.filter((s) => {
      if (focusedStudentId && !canEdit && s.id !== focusedStudentId) return false;
      if (selectedClassId !== 'all' && s.classId !== selectedClassId) return false;
      if (q && !s.fullName.toLowerCase().includes(q) && !s.admissionNo.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [bundle.students, focusedStudentId, canEdit, selectedClassId, searchQuery]);

  const visibleReportCardStudents = showAllReportCards
    ? reportCardStudents
    : reportCardStudents.slice(0, 6);

  const filteredHomework = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bundle.homework.filter((h) => {
      if (selectedClassId !== 'all' && h.classId !== selectedClassId) return false;
      if (
        selectedSubjectFilter !== 'all' &&
        h.subject.trim().toLowerCase() !== selectedSubjectFilter.trim().toLowerCase()
      ) {
        return false;
      }
      if (q && !h.title.toLowerCase().includes(q) && !h.subject.toLowerCase().includes(q)) {
        return false;
      }
      if (hwStatusFilter !== 'all') {
        if (!canEdit) {
          const stuId = focusedStudentId || bundle.students[0]?.id || '';
          const st = h.submissions[stuId]?.status || 'pending';
          if (hwStatusFilter === 'pending' && st !== 'pending') return false;
          if (hwStatusFilter === 'completed' && st === 'pending') return false;
        } else {
          const hasSubmissions = Object.values(h.submissions).some((s) => s.status !== 'pending');
          if (hwStatusFilter === 'pending' && hasSubmissions) return false;
          if (hwStatusFilter === 'completed' && !hasSubmissions) return false;
        }
      }
      return true;
    });
  }, [
    bundle.homework,
    bundle.students,
    selectedClassId,
    selectedSubjectFilter,
    searchQuery,
    hwStatusFilter,
    canEdit,
    focusedStudentId,
  ]);

  const handleBatchTestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!testTitle.trim() || !testClassId || !testSubject.trim()) return;
    const maxScoreNum = Math.max(1, Number(testMaxScore || 100));
    const entries: Array<Partial<GradeRecord>> = [];
    for (const stu of testSectionStudents) {
      const rawVal = testScores[stu.id];
      if (rawVal === undefined || rawVal.trim() === '') continue;
      const numeric = Math.max(0, Math.min(maxScoreNum, Number(rawVal)));
      if (Number.isNaN(numeric)) continue;
      entries.push({
        studentId: stu.id,
        classId: stu.classId,
        subject: testSubject.trim(),
        assessmentName: testTitle.trim(),
        assessmentType: testType,
        term: testTerm,
        score: numeric,
        maxScore: maxScoreNum,
        remarks: (testRemarks[stu.id] || '').trim(),
        gradedAt: testDate,
      });
    }
    if (entries.length === 0) return;

    if (onSaveBatchGrades) {
      onSaveBatchGrades(entries);
    } else {
      for (const entry of entries) {
        onSaveGrade(entry);
      }
    }
    setTestNotice(
      `Saved "${testTitle.trim()}" (${testSubject.trim()}) scores for ${entries.length} student${
        entries.length === 1 ? '' : 's'
      }.`
    );
    setTestTitle('');
    setTestScores({});
    setTestRemarks({});
    setShowClassTestForm(false);
  };

  const handleGradeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const stu = bundle.students.find((s) => s.id === gStudentId);
    if (!stu || !gAssessment.trim() || !gSubject.trim()) return;
    onSaveGrade({
      id: editingGradeId || undefined,
      studentId: stu.id,
      classId: stu.classId,
      subject: gSubject.trim(),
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
    setEditingGradeId(null);
    setShowAddGrade(false);
  };

  const handleR2AttachmentUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setUploadingFile(true);
    setHwUploadError(null);
    try {
      const formData = new FormData();
      formData.append('category', 'homework');
      formData.append('file', file);
      const res = await fetch('/api/storage/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.key) {
        setHwAttachmentKey(data.key);
        setHwAttachmentName(file.name);
      } else {
        setHwUploadError((data as { error?: string }).error || 'Worksheet upload failed. Please try again.');
      }
    } catch (err) {
      setHwUploadError(err instanceof Error ? err.message : 'Worksheet upload failed. Please try again.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleHwSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hwTitle.trim() || !hwClassId || !hwSubject.trim()) return;
    onSaveHomework({
      id: editingHwId || undefined,
      classId: hwClassId,
      subject: hwSubject.trim(),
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
    setEditingHwId(null);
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
    const q = searchQuery.trim().toLowerCase();
    const studentsInSection = (
      selectedClassId === 'all'
        ? bundle.students
        : bundle.students.filter((s) => s.classId === selectedClassId)
    ).filter(
      (s) =>
        !q ||
        s.fullName.toLowerCase().includes(q) ||
        s.admissionNo.toLowerCase().includes(q)
    );

    return studentsInSection.map((stu) => {
      const stuGrades = bundle.grades.filter(
        (g) =>
          g.studentId === stu.id &&
          (selectedTerm === 'all' || g.term === selectedTerm) &&
          (selectedSubjectFilter === 'all' ||
            g.subject.trim().toLowerCase() === selectedSubjectFilter.trim().toLowerCase())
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
  }, [bundle.students, bundle.grades, selectedClassId, selectedTerm, selectedSubjectFilter, searchQuery]);

  const handleExportTestingCsv = () => {
    downloadCsv(
      `${bundle.institute.code.toLowerCase()}-testing-standings`,
      ['Admission No', 'Student', 'Tests Count', 'Mean %', 'Letter Grade', 'GPA', 'Standing'],
      sectionTestingRows.map((r) => [
        r.admissionNo,
        r.studentName,
        r.assessmentsCount,
        `${r.averagePct}%`,
        r.letterGrade,
        r.gpa.toFixed(2),
        r.status,
      ])
    );
  };

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Marks, Report Cards &amp; Assignments
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Grades &amp; Homework
          </h1>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setSubTab('gradebook')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              subTab === 'gradebook' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            Gradebook
          </button>
          {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
            <button
              type="button"
              onClick={() => setSubTab('testing')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                subTab === 'testing' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
              }`}
            >
              Class Tests
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubTab('homework')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              subTab === 'homework' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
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

          <select
            value={selectedSubjectFilter}
            onChange={(e) => {
              setSelectedSubjectFilter(e.target.value);
              setPage(1);
            }}
            className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
          >
            <option value="all">All Subjects</option>
            {availableSubjects.map((subName) => (
              <option key={subName} value={subName}>
                {subName}
              </option>
            ))}
          </select>

          {subTab === 'homework' && (
            <select
              value={hwStatusFilter}
              onChange={(e) => setHwStatusFilter(e.target.value as 'all' | 'pending' | 'completed')}
              className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
            >
              <option value="all">All Statuses</option>
              <option value="pending">{canEdit ? 'No Submissions Yet' : 'Pending'}</option>
              <option value="completed">{canEdit ? 'Has Submissions' : 'Submitted / Reviewed'}</option>
            </select>
          )}

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[#526071] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder={
                subTab === 'homework' ? 'Search assignment or subject...' : 'Search student or test...'
              }
              className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-8 pr-8 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#526071] hover:text-[#1E293B]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {subTab === 'gradebook' && canEdit && (
            <button
              type="button"
              onClick={openCreateGradeModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Record Grade</span>
            </button>
          )}
          {subTab === 'testing' && canEdit && (
            <button
              type="button"
              onClick={openCreateClassTestModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332] bg-white hover:bg-[#FAF8F4] px-4 py-2 text-xs font-semibold text-[#1B4332] whitespace-nowrap min-h-[40px]"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>New Class Test</span>
            </button>
          )}
          {subTab === 'testing' && (
            <button
              type="button"
              onClick={handleExportTestingCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
            >
              <Download className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>CSV</span>
            </button>
          )}
          {subTab === 'testing' && activeClassObj && (
            <button
              type="button"
              onClick={() =>
                exportSectionTestReportPdf({
                  institute: bundle.institute,
                  classSection: activeClassObj,
                  term:
                    selectedSubjectFilter !== 'all'
                      ? `${selectedSubjectFilter} · ${selectedTerm === 'all' ? 'All Terms' : selectedTerm}`
                      : selectedTerm === 'all'
                      ? 'All Terms'
                      : selectedTerm,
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
              onClick={openCreateHwModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Assign Homework</span>
            </button>
          )}
        </div>
      </div>

      {testNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3">
          <span>{testNotice}</span>
          <button
            type="button"
            onClick={() => setTestNotice(null)}
            className="text-emerald-700 font-semibold hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Add / Edit Grade Pop-Up Modal */}
      <FormModal
        isOpen={subTab === 'gradebook' && showAddGrade && canEdit}
        onClose={() => {
          setShowAddGrade(false);
          setEditingGradeId(null);
        }}
        title={editingGradeId ? 'Edit Assessment Score' : 'Log New Assessment Score'}
        subtitle={`Preview: ${previewComp.percentage}% · ${previewComp.letterGrade} · ${previewComp.gpaPoints.toFixed(1)} GPA`}
        size="xl"
      >
        <form onSubmit={handleGradeSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Student</label>
              <select
                value={gStudentId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setGStudentId(nextId);
                  const nextStu = bundle.students.find((s) => s.id === nextId);
                  const nextSubs = getScopedSubjectsForClass(nextStu?.classId);
                  if (nextSubs.length > 0 && !nextSubs.includes(gSubject)) {
                    setGSubject(nextSubs[0]);
                    const meta = subjectLookup.get(nextSubs[0].trim().toLowerCase());
                    if (meta && !editingGradeId) setGMaxScore(String(meta.maxScore));
                  }
                }}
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
              {gradeSubjectOptions.length > 0 ? (
                <select
                  value={gSubject}
                  onChange={(e) => {
                    const nextSub = e.target.value;
                    setGSubject(nextSub);
                    const meta = subjectLookup.get(nextSub.trim().toLowerCase());
                    if (meta) setGMaxScore(String(meta.maxScore));
                  }}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                >
                  {gradeSubjectOptions.map((subName) => (
                    <option key={subName} value={subName}>
                      {subName}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={gSubject}
                  onChange={(e) => setGSubject(e.target.value)}
                  placeholder="Enter subject name"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Assessment Title</label>
              <input
                type="text"
                required
                value={gAssessment}
                onChange={(e) => setGAssessment(e.target.value)}
                placeholder="Chapter 5 Test"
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
                <option value="test">Class Test</option>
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

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setShowAddGrade(false);
                setEditingGradeId(null);
              }}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4]"
            >
              {editingGradeId ? 'Update Score' : 'Save Score'}
            </button>
          </div>
        </form>
      </FormModal>

      {/* SUBTAB 1: Gradebook & Automated Report Cards */}
      {subTab === 'gradebook' && (
        <div className="space-y-6">
          {/* Quick Automated Report Card Exporter Strip */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-[#1E293B]">
                  Automated Student Report Cards (PDF & WhatsApp Share)
                </h2>
                <p className="text-xs text-[#526071] mt-0.5 tabular-nums">
                  Showing {visibleReportCardStudents.length} of {reportCardStudents.length} matching student{reportCardStudents.length === 1 ? '' : 's'}
                </p>
              </div>
              {reportCardStudents.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllReportCards((v) => !v)}
                  className="text-xs font-semibold text-[#1B4332] hover:underline"
                >
                  {showAllReportCards ? 'Show First 6' : `Show All (${reportCardStudents.length})`}
                </button>
              )}
            </div>
            {visibleReportCardStudents.length === 0 ? (
              <div className="mt-4 py-6 text-center text-xs text-[#526071] bg-[#FAF8F4] rounded-xl">
                No students match your current class or search filter.
              </div>
            ) : (
            <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {visibleReportCardStudents.map((stu) => {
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
                      className="rounded-xl bg-[#FAF8F4] p-4 flex flex-col justify-between gap-3"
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
            )}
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
                  {pagedGrades.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 7 : 6} className="py-10 px-4 text-center space-y-2.5">
                        <div className="text-xs font-semibold text-[#1E293B]">
                          {bundle.grades.length === 0
                            ? 'No grade entries recorded yet'
                            : 'No grades match your current filters'}
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {(selectedClassId !== 'all' || selectedTerm !== 'all' || selectedSubjectFilter !== 'all' || searchQuery) && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedClassId('all');
                                setSelectedTerm('all');
                                setSelectedSubjectFilter('all');
                                setSearchQuery('');
                                setPage(1);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reset Filters</span>
                            </button>
                          )}
                          {canEdit && (
                            <button
                              type="button"
                              onClick={openCreateGradeModal}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Record Score</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ) : (
                  pagedGrades.map((g) => {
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
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openEditGradeModal(g)}
                                className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                aria-label="Edit grade"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteGrade(g.id)}
                                className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                                aria-label="Delete grade"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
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

      {/* SUBTAB 2: Admin Class & Section Testing Reports + Batch Test Builder */}
      {subTab === 'testing' && (
        <div className="space-y-5">
          <FormModal
            isOpen={showClassTestForm && canEdit}
            onClose={() => setShowClassTestForm(false)}
            title="Class Test & Batch Score Entry"
            subtitle={`Record scores for an entire class section at once. Pass threshold for ${testSubject || 'subject'}: ${activeTestPassingScore}%.`}
            size="2xl"
          >
            <form onSubmit={handleBatchTestSubmit} className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-[#526071] font-mono tabular-nums">
                  {batchTestSummary.scoredCount}/{batchTestSummary.totalCount} scored · Mean{' '}
                  <strong className="text-[#1E293B]">{batchTestSummary.meanPct}%</strong> · Pass rate{' '}
                  <strong className="text-[#1B4332]">{batchTestSummary.passRate}%</strong>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const filled: Record<string, string> = {};
                    for (const s of testSectionStudents) {
                      filled[s.id] = testMaxScore || '100';
                    }
                    setTestScores(filled);
                  }}
                  className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs font-semibold text-[#1B4332] hover:bg-[#F3EFE6]"
                >
                  Prefill Full Marks
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Class & Section
                  </label>
                  <select
                    value={testClassId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setTestClassId(nextId);
                      const nextSubs = getScopedSubjectsForClass(nextId);
                      if (nextSubs.length > 0 && !nextSubs.includes(testSubject)) {
                        setTestSubject(nextSubs[0]);
                        const meta = subjectLookup.get(nextSubs[0].trim().toLowerCase());
                        if (meta) setTestMaxScore(String(meta.maxScore));
                      }
                    }}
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
                  {testSubjectOptions.length > 0 ? (
                    <select
                      value={testSubject}
                      onChange={(e) => {
                        const nextSub = e.target.value;
                        setTestSubject(nextSub);
                        const meta = subjectLookup.get(nextSub.trim().toLowerCase());
                        if (meta) setTestMaxScore(String(meta.maxScore));
                      }}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    >
                      {testSubjectOptions.map((subName) => (
                        <option key={subName} value={subName}>
                          {subName}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={testSubject}
                      onChange={(e) => setTestSubject(e.target.value)}
                      placeholder="Enter subject name"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Test Title</label>
                  <input
                    type="text"
                    required
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    placeholder="Unit 3 Test"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Type</label>
                  <select
                    value={testType}
                    onChange={(e) => setTestType(e.target.value as AssessmentType)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    <option value="test">Class Test</option>
                    <option value="quiz">Quiz</option>
                    <option value="midterm">Midterm</option>
                    <option value="final">Final</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Term</label>
                  <select
                    value={testTerm}
                    onChange={(e) => setTestTerm(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    <option value="Term 1">Term 1</option>
                    <option value="Term 2">Term 2</option>
                    <option value="Term 3">Term 3</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">Max</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={testMaxScore}
                      onChange={(e) => setTestMaxScore(e.target.value)}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-2 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">Date</label>
                    <input
                      type="date"
                      value={testDate}
                      onChange={(e) => setTestDate(e.target.value)}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-2 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              {testSectionStudents.length === 0 ? (
                <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-5 text-xs text-[#526071]">
                  No students enrolled in this class section yet. Enroll students in Manage Campus first.
                </div>
              ) : (
                <div className="overflow-x-auto border border-[#E5DFD3] rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                        <th className="py-2.5 px-4">Roll · Student</th>
                        <th className="py-2.5 px-4 w-36">Score (/ {testMaxScore || 100})</th>
                        <th className="py-2.5 px-4">Live Grade & Status</th>
                        <th className="py-2.5 px-4">Remarks (Optional)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5DFD3] text-sm">
                      {testSectionStudents.map((stu) => {
                        const raw = testScores[stu.id] ?? '';
                        const hasVal = raw.trim() !== '' && !Number.isNaN(Number(raw));
                        const comp = hasVal
                          ? computeLetterAndGpa(Number(raw), Math.max(1, Number(testMaxScore || 100)))
                          : null;
                        const passed = comp ? comp.percentage >= activeTestPassingScore : false;
                        return (
                          <tr key={stu.id} className="hover:bg-[#FAF8F4]/70">
                            <td className="py-2.5 px-4">
                              <div className="font-semibold text-[#1E293B]">{stu.fullName}</div>
                              <div className="font-mono text-xs text-[#526071]">
                                Roll {stu.rollNo} · {stu.admissionNo}
                              </div>
                            </td>
                            <td className="py-2.5 px-4">
                              <input
                                type="number"
                                min={0}
                                max={Number(testMaxScore || 100)}
                                step={0.5}
                                value={raw}
                                onChange={(e) =>
                                  setTestScores((prev) => ({ ...prev, [stu.id]: e.target.value }))
                                }
                                placeholder="—"
                                className="w-28 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-sm font-mono"
                              />
                            </td>
                            <td className="py-2.5 px-4 font-mono text-xs">
                              {comp ? (
                                <span
                                  className={`font-semibold ${
                                    passed ? 'text-[#16A34A]' : 'text-red-700'
                                  }`}
                                >
                                  {comp.percentage}% · {comp.letterGrade} ({passed ? 'PASS' : 'FAIL'})
                                </span>
                              ) : (
                                <span className="text-[#526071]">Skipped</span>
                              )}
                            </td>
                            <td className="py-2.5 px-4">
                              <input
                                type="text"
                                value={testRemarks[stu.id] || ''}
                                onChange={(e) =>
                                  setTestRemarks((prev) => ({ ...prev, [stu.id]: e.target.value }))
                                }
                                placeholder="Teacher note..."
                                className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowClassTestForm(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={testSectionStudents.length === 0}
                  className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 text-xs font-semibold text-[#FAF8F4]"
                >
                  Save Class Test Scores
                </button>
              </div>
            </form>
          </FormModal>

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
                {sectionTestingRows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 px-4 text-center space-y-2.5">
                      <div className="text-xs font-semibold text-[#1E293B]">
                        No student testing records match your current filter
                      </div>
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {(selectedClassId !== 'all' || selectedTerm !== 'all' || selectedSubjectFilter !== 'all' || searchQuery) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedClassId('all');
                              setSelectedTerm('all');
                              setSelectedSubjectFilter('all');
                              setSearchQuery('');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Reset Filters</span>
                          </button>
                        )}
                        {canEdit && (
                          <button
                            type="button"
                            onClick={openCreateClassTestModal}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            <span>New Class Test</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ) : (
                sectionTestingRows.map((row) => (
                  <tr key={row.admissionNo} className="hover:bg-[#FAF8F4]/70">
                    <td className="py-3 px-4 font-mono text-xs text-[#526071] tabular-nums">
                      {row.admissionNo}
                    </td>
                    <td className="py-3 px-4 font-semibold text-[#1E293B]">{row.studentName}</td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {row.assessmentsCount}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-2">
                        <div className="w-16 h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden hidden sm:block">
                          <div
                            className={`h-full rounded-full ${
                              row.averagePct >= 60 ? 'bg-[#1B4332]' : 'bg-red-600'
                            }`}
                            style={{ width: `${Math.min(100, Math.max(0, row.averagePct))}%` }}
                          />
                        </div>
                        <span className="font-mono text-xs tabular-nums">{row.averagePct}%</span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-[#1B4332]">
                      {row.letterGrade}
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs tabular-nums">
                      {row.gpa.toFixed(2)}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#526071]">{row.status}</td>
                  </tr>
                ))
                )}
              </tbody>
            </table>
          </div>
          </div>
        </div>
      )}

      {/* SUBTAB 3: Homework Assignments */}
      {subTab === 'homework' && (
        <div className="space-y-4 animate-view-enter">
          <FormModal
            isOpen={showAddHw && canEdit}
            onClose={() => {
              setShowAddHw(false);
              setEditingHwId(null);
              setHwUploadError(null);
            }}
            title={editingHwId ? 'Edit Homework Assignment' : 'Publish Homework Assignment'}
            size="lg"
          >
            <form onSubmit={handleHwSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Class</label>
                  <select
                    value={hwClassId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setHwClassId(nextId);
                      const nextSubs = getScopedSubjectsForClass(nextId);
                      if (nextSubs.length > 0 && !nextSubs.includes(hwSubject)) {
                        setHwSubject(nextSubs[0]);
                      }
                    }}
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
                  {hwSubjectOptions.length > 0 ? (
                    <select
                      value={hwSubject}
                      onChange={(e) => setHwSubject(e.target.value)}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    >
                      {hwSubjectOptions.map((subName) => (
                        <option key={subName} value={subName}>
                          {subName}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={hwSubject}
                      onChange={(e) => setHwSubject(e.target.value)}
                      placeholder="Enter subject name"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    />
                  )}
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

              {hwUploadError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800 animate-popup-in"
                >
                  {hwUploadError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] cursor-pointer min-h-[40px]">
                  <Upload className="w-3.5 h-3.5 text-[#1B4332]" />
                  <span>
                    {uploadingFile
                      ? 'Uploading file...'
                      : hwAttachmentName
                      ? `Attached: ${hwAttachmentName}`
                      : 'Attach Worksheet (PDF / Image)'}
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
                    onClick={() => {
                      setShowAddHw(false);
                      setEditingHwId(null);
                      setHwUploadError(null);
                    }}
                    className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                  >
                    {editingHwId ? 'Update Homework' : 'Publish Homework'}
                  </button>
                </div>
              </div>
            </form>
          </FormModal>

          {filteredHomework.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-3">
              <FileText className="w-7 h-7 text-[#526071] mx-auto" />
              <div className="text-sm font-semibold text-[#1E293B]">
                {bundle.homework.length === 0
                  ? 'No homework assignments posted yet'
                  : 'No homework assignments match your current filters'}
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                {(selectedClassId !== 'all' || selectedSubjectFilter !== 'all' || searchQuery || hwStatusFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedClassId('all');
                      setSelectedSubjectFilter('all');
                      setSearchQuery('');
                      setHwStatusFilter('all');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B]"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset Filters</span>
                  </button>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={openCreateHwModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Assign Homework</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {filteredHomework.map((hw) => {
                const cls = bundle.classes.find((c) => c.id === hw.classId);
                const stuId = focusedStudentId || bundle.students[0]?.id || '';
                const myStatus = hw.submissions[stuId]?.status || 'pending';
                const classStudentsCount = bundle.students.filter(
                  (s) => s.classId === hw.classId
                ).length;
                const submittedCount = Object.values(hw.submissions).filter(
                  (s) => s.status !== 'pending'
                ).length;
                const completionPct =
                  classStudentsCount > 0
                    ? Math.min(100, Math.round((submittedCount / classStudentsCount) * 100))
                    : 0;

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
                      {classStudentsCount > 0 && (
                        <div className="mt-3 space-y-1">
                          <div className="flex items-center justify-between text-[11px] text-[#526071] tabular-nums">
                            <span>Submission Progress</span>
                            <span className="font-mono font-medium text-[#1E293B]">
                              {submittedCount}/{classStudentsCount} ({completionPct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#1B4332] transition-all duration-300"
                              style={{ width: `${completionPct}%` }}
                            />
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-[#526071]">
                        By {hw.teacherName}
                      </span>

                      <div className="flex flex-wrap items-center gap-2">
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

                        {canEdit && (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditHwModal(hw)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-2.5 py-1.5 font-semibold text-[#1E293B]"
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setReviewingHwId((prev) => (prev === hw.id ? null : hw.id))
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-1.5 font-semibold text-[#1E293B]"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 text-[#1B4332]" />
                              <span>{reviewingHwId === hw.id ? 'Hide Submissions' : 'Review Submissions'}</span>
                            </button>
                          </>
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

                    {canEdit && reviewingHwId === hw.id && (
                      <div className="pt-3 border-t border-[#E5DFD3] space-y-2 animate-view-enter">
                        <div className="text-[11px] font-semibold text-[#526071]">
                          Student Submission Review
                        </div>
                        <div className="divide-y divide-[#E5DFD3] max-h-56 overflow-y-auto">
                          {bundle.students
                            .filter((s) => s.classId === hw.classId)
                            .map((stu) => {
                              const sub = hw.submissions[stu.id];
                              const stStatus = sub?.status || 'pending';
                              const noteKey = `${hw.id}:${stu.id}`;
                              const draftNote = hwReviewNotes[noteKey] ?? sub?.note ?? '';
                              return (
                                <div
                                  key={stu.id}
                                  className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="font-semibold text-[#1E293B]">
                                      {stu.fullName}
                                    </span>{' '}
                                    <span
                                      className={`font-mono capitalize ${
                                        stStatus === 'reviewed'
                                          ? 'text-[#1B4332]'
                                          : stStatus === 'submitted'
                                          ? 'text-[#16A34A]'
                                          : 'text-amber-700'
                                      }`}
                                    >
                                      · {stStatus}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      value={draftNote}
                                      onChange={(e) =>
                                        setHwReviewNotes((prev) => ({
                                          ...prev,
                                          [noteKey]: e.target.value,
                                        }))
                                      }
                                      placeholder="Feedback note..."
                                      className="w-32 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-1 text-xs"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onToggleHomework(
                                          hw.id,
                                          stu.id,
                                          stStatus === 'reviewed' ? 'submitted' : 'reviewed',
                                          draftNote.trim() || undefined
                                        )
                                      }
                                      className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-2.5 py-1 text-xs font-semibold text-[#FAF8F4]"
                                    >
                                      {stStatus === 'reviewed' ? 'Reviewed' : 'Mark Reviewed'}
                                    </button>
                                  </div>
                                </div>
                              );
                            })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
          )}
        </div>
      )}
    </div>
  );
};
