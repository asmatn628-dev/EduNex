import React, { useMemo, useRef, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  FileDown,
  FileText,
  MessageCircle,
  Paperclip,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { FormModal } from './FormModal';
import { useSystemBack } from '../hooks/useSystemBack';
import type {
  AssessmentType,
  ClassTest,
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
  exportClassTestMarksheetPdf,
  exportGradebookPdf,
  exportSectionTestReportPdf,
  exportStudentReportCardPdf,
  resolveStudentPhotoDataUrl,
} from '../services/pdfGenerator';
import { PdfExportButton } from './PdfExportButton';
import { usePdfDesign } from '../context/PdfDesignContext';
import { computeStudentPositions } from '../utils/pdfRanking';
import { downloadCsv } from '../utils/csv';
import { getOrderedClassLabels } from '../utils/classLevels';
import {
  groupStudentsBySection,
  sortStudentsByClassAndRoll,
  sortStudentsByRollNo,
} from '../utils/rollNo';
import {
  getLatestTestTemplate,
  loadLatestTestTemplate,
  saveLatestTestTemplate,
  type TestSubjectConfig,
} from '../utils/testTemplates';
import {
  DEFAULT_SECTION_SUBJECTS,
  getAllSectionSubjects,
  getEffectiveSectionSubjects,
  normalizeSubjectList,
} from '../utils/sectionSubjects';
import {
  buildBatchGradesFromTestForm,
  buildInitialTestFormState,
  resolveSavedClassTests,
  type ResolvedClassTest,
} from '../utils/classTests';
import {
  getMarksInputDataKey,
  getNextMarksCell,
  isAdvanceMarksKey,
  isShiftKeyEvent,
  sanitizeMarksInputValue,
} from '../utils/marksNavigation';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';
import { MarkSheetsTab } from './MarkSheetsTab';
import {
  SeenStatusAction,
  SeenSummaryToggle,
  SeenTrackingPanel,
} from './SeenTrackingPanel';

interface GradesAndHomeworkModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  token: string | null;
  focusedStudentId?: string;
  onSaveGrade: (grade: Partial<GradeRecord>) => void;
  onSaveBatchGrades?: (entries: Array<Partial<GradeRecord>>) => void;
  onSaveClassTest?: (test: Partial<ClassTest>) => void;
  onDeleteClassTest?: (payload: {
    id: string;
    classId?: string;
    title?: string;
    deleteGrades?: boolean;
  }) => void;
  onSaveClassTestAndGrades?: (
    test: Partial<ClassTest>,
    entries: Array<Partial<GradeRecord>>,
    notice: string
  ) => void;
  onDeleteGrade: (id: string) => void;
  onSaveHomework: (hw: Partial<HomeworkAssignment>) => void;
  onToggleHomework: (
    homeworkId: string,
    studentId: string,
    status: 'pending' | 'submitted' | 'reviewed',
    note?: string
  ) => void;
  onMarkHomeworkSeen?: (homeworkId: string, studentId: string) => void;
  onMarkClassTestSeen?: (testId: string, studentId: string) => void;
  onOpenStudent?: (studentId: string) => void;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
  onAddSubjectToSection?: (classId: string, subjectName: string) => void;
  onAiScanCreditsChange?: (remaining: number) => void;
  onOpenBilling?: () => void;
  aiScanEnabled?: boolean;
}

export const GradesAndHomeworkModule: React.FC<GradesAndHomeworkModuleProps> = ({
  bundle,
  effectiveRole,
  token,
  focusedStudentId,
  onSaveGrade,
  onSaveBatchGrades,
  onSaveClassTest,
  onDeleteClassTest,
  onSaveClassTestAndGrades,
  onDeleteGrade,
  onSaveHomework,
  onToggleHomework,
  onMarkHomeworkSeen,
  onMarkClassTestSeen,
  onOpenStudent,
  onQuickAdd,
  onAddSubjectToSection,
  onAiScanCreditsChange,
  onOpenBilling,
  aiScanEnabled = true,
}) => {
  const canEdit = effectiveRole === 'admin' || effectiveRole === 'teacher';
  const isStudent = effectiveRole === 'student';
  const isParentPortal = effectiveRole === 'parent';
  const isSingleStudentPortal = isStudent || isParentPortal;
  const studentOwnRecord = useMemo(
    () =>
      isSingleStudentPortal
        ? bundle.students.find((s) => s.id === focusedStudentId) || bundle.students[0] || null
        : null,
    [isSingleStudentPortal, bundle.students, focusedStudentId]
  );
  const studentOwnClassId = studentOwnRecord?.classId || bundle.classes[0]?.id || '';
  const studentOwnClass = useMemo(
    () => bundle.classes.find((c) => c.id === studentOwnClassId) || null,
    [bundle.classes, studentOwnClassId]
  );
  const [subTab, setSubTab] = useState<'tests' | 'grades' | 'homework' | 'marksheets'>(
    effectiveRole === 'student' ? 'homework' : 'tests'
  );
  const [testViewSection, setTestViewSection] = useState<'list' | 'cards' | 'standings'>(
    'list'
  );
  const defaultSubTab = isStudent ? 'homework' : 'tests';
  useSystemBack(subTab !== defaultSubTab, () => setSubTab(defaultSubTab), 20);
  const [selectedClassId, setSelectedClassId] = useState<string>(bundle.classes[0]?.id || 'all');
  const effectiveClassId = isSingleStudentPortal ? (studentOwnClassId || 'all') : selectedClassId;
  const [selectedTerm, setSelectedTerm] = useState<string>('Term 3');
  const [selectedSubjectFilter, setSelectedSubjectFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hwStatusFilter, setHwStatusFilter] = useState<
    'all' | 'pending' | 'completed' | 'unseen' | 'seen'
  >('all');
  const [showAllReportCards, setShowAllReportCards] = useState(false);
  const [reviewingHwId, setReviewingHwId] = useState<string | null>(null);
  const [seenHwId, setSeenHwId] = useState<string | null>(null);
  const [seenTestId, setSeenTestId] = useState<string | null>(null);
  const [hwReviewNotes, setHwReviewNotes] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);

  React.useEffect(() => {
    setPage(1);
    setExpandedTestId(null);
  }, [focusedStudentId]);
  const [addingFilterSubject, setAddingFilterSubject] = useState(false);
  const [newFilterSubject, setNewFilterSubject] = useState('');
  const [gSubjectCustomMode, setGSubjectCustomMode] = useState(false);
  const [hwSubjectCustomMode, setHwSubjectCustomMode] = useState(false);
  const pageSize = 10;

  // Section-configured subjects across the institute + logged assessments/homework
  const availableSubjects = useMemo(
    () =>
      getAllSectionSubjects(bundle.classes, [
        ...bundle.grades.map((g) => g.subject),
        ...bundle.homework.map((h) => h.subject),
      ]),
    [bundle.classes, bundle.grades, bundle.homework]
  );

  const filterSubjectOptions = useMemo(() => {
    if (effectiveClassId === 'all') return availableSubjects;
    const targetCls = bundle.classes.find((c) => c.id === effectiveClassId);
    if (!targetCls) return availableSubjects;
    const loggedInSection = [
      ...bundle.grades.filter((g) => g.classId === effectiveClassId).map((g) => g.subject),
      ...bundle.homework.filter((h) => h.classId === effectiveClassId).map((h) => h.subject),
    ];
    return normalizeSubjectList([...getEffectiveSectionSubjects(targetCls), ...loggedInSection]);
  }, [effectiveClassId, bundle.classes, bundle.grades, bundle.homework, availableSubjects]);

  const getScopedSubjectsForClass = (classId?: string): string[] => {
    if (!classId || classId === 'all') return availableSubjects;
    const targetCls = bundle.classes.find((c) => c.id === classId);
    if (!targetCls) return availableSubjects;
    return getEffectiveSectionSubjects(targetCls);
  };

  // Grade entry modal state (supports Single Student, Multiple Students & Save Title for Later)
  const [showAddGrade, setShowAddGrade] = useState(false);
  const [editingGradeId, setEditingGradeId] = useState<string | null>(null);
  const [gEntryMode, setGEntryMode] = useState<'single' | 'multi'>('multi');
  const [gClassId, setGClassId] = useState(bundle.classes[0]?.id || '');
  const [gStudentId, setGStudentId] = useState(bundle.students[0]?.id || '');
  const [gSubject, setGSubject] = useState(
    () =>
      getScopedSubjectsForClass(bundle.students[0]?.classId)[0] ||
      DEFAULT_SECTION_SUBJECTS[0]
  );
  const [gAssessment, setGAssessment] = useState('');
  const [gType, setGType] = useState<AssessmentType>('test');
  const [gTerm, setGTerm] = useState('Term 3');
  const [gDate, setGDate] = useState(new Date().toISOString().slice(0, 10));
  const [gScore, setGScore] = useState('90');
  const [gMaxScore, setGMaxScore] = useState('100');
  const [gRemarks, setGRemarks] = useState('');
  const [gSaveTitleForLater, setGSaveTitleForLater] = useState(false);
  const [gBulkSearch, setGBulkSearch] = useState('');
  const [gBulkSelectedIds, setGBulkSelectedIds] = useState<Record<string, boolean>>({});
  const [gBulkScores, setGBulkScores] = useState<Record<string, string>>({});
  const [gBulkRemarks, setGBulkRemarks] = useState<Record<string, string>>({});
  const [gBulkApplyScore, setGBulkApplyScore] = useState('');
  const testMarksInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const bulkMarksInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const lastActiveTestCellRef = useRef<{ studentIndex: number; subjectIndex: number }>({
    studentIndex: 0,
    subjectIndex: 0,
  });
  const lastActiveBulkStudentIdxRef = useRef<number>(0);
  const shiftPendingRef = useRef(false);
  const shiftChordUsedRef = useRef(false);

  const focusMarksInputEl = (el: HTMLInputElement | null | undefined) => {
    if (!el || el.disabled) return;
    el.focus();
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    try {
      el.select();
    } catch {
      // Ignore selection errors on browsers that restrict select()
    }
  };

  const advanceTestMarksCell = (studentIndex: number, subjectIndex: number) => {
    const next = getNextMarksCell({
      studentIndex,
      subjectIndex,
      studentCount: filteredModalStudents.length,
      subjectCount: testSelectedSubjects.length,
      wrap: true,
    });
    if (!next) return;
    const nextStudent = filteredModalStudents[next.studentIndex];
    const nextSubject = testSelectedSubjects[next.subjectIndex];
    if (!nextStudent || !nextSubject) return;
    lastActiveTestCellRef.current = next;
    const nextKey = getMarksInputDataKey(nextStudent.id, nextSubject.subject);
    focusMarksInputEl(testMarksInputRefs.current[nextKey]);
  };

  const advanceBulkMarksCell = (studentIndex: number) => {
    const enabledIndices = gBulkSectionStudents
      .map((stu, idx) => (gBulkSelectedIds[stu.id] ? idx : -1))
      .filter((idx) => idx >= 0);
    if (enabledIndices.length === 0) return;

    const pos = enabledIndices.indexOf(studentIndex);
    const nextCoords = getNextMarksCell({
      studentIndex: pos >= 0 ? pos : 0,
      subjectIndex: 0,
      studentCount: enabledIndices.length,
      subjectCount: 1,
      wrap: true,
    });
    if (!nextCoords) return;
    const nextStuIdx = enabledIndices[nextCoords.studentIndex];
    const targetStu = gBulkSectionStudents[nextStuIdx];
    if (!targetStu) return;
    lastActiveBulkStudentIdxRef.current = nextStuIdx;
    focusMarksInputEl(bulkMarksInputRefs.current[targetStu.id]);
  };

  const handleTestMarksKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    studentIndex: number,
    subjectIndex: number
  ) => {
    if (isAdvanceMarksKey(e.key, e.code, e.keyCode)) {
      e.preventDefault();
      e.stopPropagation();
      shiftPendingRef.current = false;
      shiftChordUsedRef.current = false;
      advanceTestMarksCell(studentIndex, subjectIndex);
      return;
    }
    if (isShiftKeyEvent(e.key, e.code)) {
      if (!e.repeat) {
        shiftPendingRef.current = true;
        shiftChordUsedRef.current = false;
      }
      return;
    }
    if (shiftPendingRef.current || e.shiftKey) {
      shiftChordUsedRef.current = true;
    }
  };

  const handleBulkMarksKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
    studentIndex: number
  ) => {
    if (isAdvanceMarksKey(e.key, e.code, e.keyCode)) {
      e.preventDefault();
      e.stopPropagation();
      shiftPendingRef.current = false;
      shiftChordUsedRef.current = false;
      advanceBulkMarksCell(studentIndex);
      return;
    }
    if (isShiftKeyEvent(e.key, e.code)) {
      if (!e.repeat) {
        shiftPendingRef.current = true;
        shiftChordUsedRef.current = false;
      }
      return;
    }
    if (shiftPendingRef.current || e.shiftKey) {
      shiftChordUsedRef.current = true;
    }
  };

  const handleTestMarksKeyUp = (
    e: React.KeyboardEvent<HTMLInputElement>,
    studentIndex: number,
    subjectIndex: number
  ) => {
    if (!isShiftKeyEvent(e.key, e.code)) return;
    const shouldAdvance = shiftPendingRef.current && !shiftChordUsedRef.current;
    shiftPendingRef.current = false;
    shiftChordUsedRef.current = false;
    if (!shouldAdvance) return;
    e.preventDefault();
    advanceTestMarksCell(studentIndex, subjectIndex);
  };

  const handleBulkMarksKeyUp = (
    e: React.KeyboardEvent<HTMLInputElement>,
    studentIndex: number
  ) => {
    if (!isShiftKeyEvent(e.key, e.code)) return;
    const shouldAdvance = shiftPendingRef.current && !shiftChordUsedRef.current;
    shiftPendingRef.current = false;
    shiftChordUsedRef.current = false;
    if (!shouldAdvance) return;
    e.preventDefault();
    advanceBulkMarksCell(studentIndex);
  };

  // Class Test Batch Builder & Conduct state
  const [showClassTestForm, setShowClassTestForm] = useState(false);
  const [editingClassTestId, setEditingClassTestId] = useState<string | null>(null);
  const [testGradeLevel, setTestGradeLevel] = useState(bundle.classes[0]?.gradeLevel || '');
  const [testClassId, setTestClassId] = useState(bundle.classes[0]?.id || '');
  const [testSelectedSubjects, setTestSelectedSubjects] = useState<TestSubjectConfig[]>(() =>
    getScopedSubjectsForClass(bundle.classes[0]?.id).map((subject) => ({ subject, maxScore: 100 }))
  );
  const [testCustomSubjectInput, setTestCustomSubjectInput] = useState('');
  const [testAutoFillNote, setTestAutoFillNote] = useState<string | null>(null);
  const [testTitle, setTestTitle] = useState('');
  const [testType, setTestType] = useState<AssessmentType>('test');
  const [testTerm, setTestTerm] = useState('Term 3');
  const [testDate, setTestDate] = useState(new Date().toISOString().slice(0, 10));
  const [testPassingScoreInput, setTestPassingScoreInput] = useState('60');
  const [testNotes, setTestNotes] = useState('');
  const [skipMarksMode, setSkipMarksMode] = useState(false);
  const [testModalStudentSearch, setTestModalStudentSearch] = useState('');
  // Keyed by `${studentId}::${subject.toLowerCase()}`
  const [testScores, setTestScores] = useState<Record<string, string>>({});
  const [testRemarks, setTestRemarks] = useState<Record<string, string>>({});
  const [existingGradeIds, setExistingGradeIds] = useState<Record<string, string>>({});
  const [testNotice, setTestNotice] = useState<string | null>(null);
  const [testStatusFilter, setTestStatusFilter] = useState<'all' | 'pending' | 'conducted'>('all');
  const [expandedTestId, setExpandedTestId] = useState<string | null>(null);

  // Homework creation / edit modal state (with R2 attachment)
  const [showAddHw, setShowAddHw] = useState(false);
  const [editingHwId, setEditingHwId] = useState<string | null>(null);
  const [hwClassId, setHwClassId] = useState(bundle.classes[0]?.id || '');
  const [hwSubject, setHwSubject] = useState(
    () =>
      getScopedSubjectsForClass(bundle.classes[0]?.id)[0] ||
      DEFAULT_SECTION_SUBJECTS[0]
  );
  const [hwTitle, setHwTitle] = useState('');
  const [hwDesc, setHwDesc] = useState('');
  const [hwDueDate, setHwDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [hwAttachmentKey, setHwAttachmentKey] = useState<string | undefined>();
  const [hwAttachmentName, setHwAttachmentName] = useState<string | undefined>();
  const [uploadingFile, setUploadingFile] = useState(false);
  const [hwUploadError, setHwUploadError] = useState<string | null>(null);

  const selectedGradeStudent = bundle.students.find((s) => s.id === gStudentId);
  const editingGrade = editingGradeId
    ? bundle.grades.find((g) => g.id === editingGradeId)
    : undefined;
  const gradeSubjectOptions = useMemo(() => {
    const scoped = getScopedSubjectsForClass(selectedGradeStudent?.classId);
    return editingGrade?.subject
      ? normalizeSubjectList([...scoped, editingGrade.subject])
      : scoped;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGradeStudent?.classId, editingGrade?.subject, bundle.classes, availableSubjects]);

  const testClassGradeOptions = useMemo(
    () => getOrderedClassLabels(bundle.institute.classCatalog, bundle.classes),
    [bundle.institute.classCatalog, bundle.classes]
  );

  const testSectionOptionsForGrade = useMemo(() => {
    const g = testGradeLevel.trim().toLowerCase();
    if (!g) return bundle.classes;
    return bundle.classes.filter((c) => (c.gradeLevel || '').trim().toLowerCase() === g);
  }, [bundle.classes, testGradeLevel]);

  const testSubjectOptions = useMemo(() => {
    const scoped = getScopedSubjectsForClass(testClassId);
    const selectedNames = testSelectedSubjects.map((s) => s.subject);
    return normalizeSubjectList([...scoped, ...selectedNames]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [testClassId, testSelectedSubjects, bundle.classes, availableSubjects]);

  const applyTestTemplateForSection = (clsId: string) => {
    const scopedSubs = getScopedSubjectsForClass(clsId);
    const tpl = getLatestTestTemplate({
      grades: bundle.grades,
      classId: clsId,
      sectionSubjects: scopedSubs,
      savedTemplate: loadLatestTestTemplate(clsId),
    });
    const nextSubs =
      tpl.subjects.length > 0
        ? tpl.subjects
        : (scopedSubs.length > 0 ? scopedSubs : [...DEFAULT_SECTION_SUBJECTS]).map((subject) => ({
            subject,
            maxScore: 100,
          }));
    setTestSelectedSubjects(nextSubs);
    if (tpl.fromPreviousTest) {
      setTestAutoFillNote(
        tpl.sourceAssessmentName
          ? `Auto-filled ${nextSubs.length} subject${nextSubs.length === 1 ? '' : 's'} & total marks from previous test "${tpl.sourceAssessmentName}".`
          : `Auto-filled ${nextSubs.length} subject${nextSubs.length === 1 ? '' : 's'} & total marks from your previous test setup.`
      );
    } else {
      setTestAutoFillNote(null);
    }
  };

  const editingHw = editingHwId
    ? bundle.homework.find((h) => h.id === editingHwId)
    : undefined;
  const hwSubjectOptions = useMemo(() => {
    const scoped = getScopedSubjectsForClass(hwClassId);
    return editingHw?.subject ? normalizeSubjectList([...scoped, editingHw.subject]) : scoped;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hwClassId, editingHw?.subject, bundle.classes, availableSubjects]);

  const gBulkSectionStudents = useMemo(() => {
    const q = gBulkSearch.trim().toLowerCase();
    return bundle.students
      .filter((s) => {
        if (gClassId && s.classId !== gClassId) return false;
        if (
          q &&
          !s.fullName.toLowerCase().includes(q) &&
          !s.rollNo.toLowerCase().includes(q) &&
          !s.admissionNo.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      })
      .sort(sortStudentsByRollNo);
  }, [bundle.students, gClassId, gBulkSearch]);

  const savedGradeTitleSuggestions = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const ct of bundle.classTests || []) {
      const t = ct.title.trim();
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      list.push(t);
    }
    for (const g of bundle.grades) {
      const t = (g.assessmentName || '').trim();
      if (!t || seen.has(t.toLowerCase())) continue;
      seen.add(t.toLowerCase());
      list.push(t);
    }
    return list;
  }, [bundle.classTests, bundle.grades]);

  const openCreateGradeModal = () => {
    const defaultClsId =
      (selectedClassId !== 'all' ? selectedClassId : undefined) || bundle.classes[0]?.id || '';
    const defaultStu =
      bundle.students.find((s) => !defaultClsId || s.classId === defaultClsId) ||
      bundle.students[0];
    const scopedSubs = getScopedSubjectsForClass(defaultClsId || defaultStu?.classId);
    const matchedFilter =
      selectedSubjectFilter !== 'all'
        ? scopedSubs.find((s) => s.toLowerCase() === selectedSubjectFilter.toLowerCase())
        : undefined;
    const defaultSub = matchedFilter || scopedSubs[0] || DEFAULT_SECTION_SUBJECTS[0];
    const initialSelected: Record<string, boolean> = {};
    for (const stu of bundle.students) {
      if (!defaultClsId || stu.classId === defaultClsId) {
        initialSelected[stu.id] = true;
      }
    }
    setEditingGradeId(null);
    setGEntryMode('multi');
    setGClassId(defaultClsId);
    setGStudentId(defaultStu?.id || '');
    setGSubject(defaultSub);
    setGAssessment('');
    setGType('test');
    setGTerm(selectedTerm === 'all' ? 'Term 3' : selectedTerm);
    setGDate(new Date().toISOString().slice(0, 10));
    setGScore('90');
    setGMaxScore('100');
    setGRemarks('');
    setGSaveTitleForLater(false);
    setGBulkSearch('');
    setGBulkSelectedIds(initialSelected);
    setGBulkScores({});
    setGBulkRemarks({});
    setGBulkApplyScore('');
    setShowAddGrade(true);
  };

  const openEditGradeModal = (g: GradeRecord) => {
    setEditingGradeId(g.id);
    setGEntryMode('single');
    setGClassId(g.classId);
    setGStudentId(g.studentId);
    setGSubject(g.subject);
    setGAssessment(g.assessmentName);
    setGType(g.assessmentType);
    setGTerm(g.term);
    setGDate(g.gradedAt || new Date().toISOString().slice(0, 10));
    setGScore(String(g.score));
    setGMaxScore(String(g.maxScore));
    setGRemarks(g.remarks || '');
    setGSaveTitleForLater(false);
    setShowAddGrade(true);
  };

  const openCreateClassTestModal = () => {
    const targetCls =
      (selectedClassId !== 'all'
        ? bundle.classes.find((c) => c.id === selectedClassId)
        : undefined) || bundle.classes[0];
    const clsId = targetCls?.id || '';
    setEditingClassTestId(null);
    setTestGradeLevel(targetCls?.gradeLevel || '');
    setTestClassId(clsId);
    setTestCustomSubjectInput('');
    applyTestTemplateForSection(clsId);
    setTestTitle('');
    setTestType('test');
    setTestTerm(selectedTerm === 'all' ? 'Term 3' : selectedTerm);
    setTestDate(new Date().toISOString().slice(0, 10));
    setTestPassingScoreInput('60');
    setTestNotes('');
    setSkipMarksMode(false);
    setTestModalStudentSearch('');
    setTestScores({});
    setTestRemarks({});
    setExistingGradeIds({});
    setShowClassTestForm(true);
  };

  const openConductClassTestModal = (test: ResolvedClassTest) => {
    const init = buildInitialTestFormState({
      test,
      grades: bundle.grades,
    });
    const matchedCls = bundle.classes.find((c) => c.id === init.classId);
    setEditingClassTestId(init.editingClassTestId);
    setTestGradeLevel(init.gradeLevel || matchedCls?.gradeLevel || '');
    setTestClassId(init.classId);
    setTestTitle(init.title);
    setTestType(init.assessmentType);
    setTestTerm(init.term);
    setTestDate(init.testDate);
    setTestPassingScoreInput(String(init.passingScore || 60));
    setTestNotes(init.notes);
    setTestSelectedSubjects(init.subjects);
    setTestScores(init.scores);
    setTestRemarks(init.remarks);
    setExistingGradeIds(init.existingGradeIds);
    setTestCustomSubjectInput('');
    setTestAutoFillNote(null);
    setSkipMarksMode(false);
    setTestModalStudentSearch('');
    setShowClassTestForm(true);
  };

  const openCreateHwModal = () => {
    const clsId = selectedClassId !== 'all' ? selectedClassId : bundle.classes[0]?.id || '';
    const scopedSubs = getScopedSubjectsForClass(clsId);
    const matchedFilter =
      selectedSubjectFilter !== 'all'
        ? scopedSubs.find((s) => s.toLowerCase() === selectedSubjectFilter.toLowerCase())
        : undefined;
    setEditingHwId(null);
    setHwClassId(clsId);
    setHwSubject(matchedFilter || scopedSubs[0] || DEFAULT_SECTION_SUBJECTS[0]);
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
      if (effectiveClassId !== 'all' && g.classId !== effectiveClassId) return false;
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
  }, [bundle.grades, bundle.students, effectiveClassId, selectedTerm, selectedSubjectFilter, searchQuery]);

  const totalPages = Math.max(1, Math.ceil(filteredGrades.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedGrades = filteredGrades.slice((safePage - 1) * pageSize, safePage * pageSize);

  const previewComp = computeLetterAndGpa(Number(gScore || 0), Number(gMaxScore || 100));

  const testSectionStudents = useMemo(
    () => bundle.students.filter((s) => s.classId === testClassId).sort(sortStudentsByRollNo),
    [bundle.students, testClassId]
  );

  const filteredModalStudents = useMemo(() => {
    const q = testModalStudentSearch.trim().toLowerCase();
    if (!q) return testSectionStudents;
    return testSectionStudents.filter(
      (s) =>
        s.fullName.toLowerCase().includes(q) ||
        s.rollNo.toLowerCase().includes(q) ||
        s.admissionNo.toLowerCase().includes(q)
    );
  }, [testSectionStudents, testModalStudentSearch]);

  const activeTestPassingScore = Math.max(
    1,
    Math.min(100, Number(testPassingScoreInput) || 60)
  );

  const getTestScoreKey = (studentId: string, subject: string) =>
    `${studentId}::${subject.trim().toLowerCase()}`;

  const totalMaxMarksAcrossSubjects = useMemo(
    () =>
      testSelectedSubjects.reduce(
        (sum, item) => sum + Math.max(1, Number(item.maxScore) || 100),
        0
      ),
    [testSelectedSubjects]
  );

  const batchTestSummary = useMemo(() => {
    let scoredCount = 0;
    let totalPct = 0;
    let passCount = 0;
    let entryCount = 0;
    for (const stu of testSectionStudents) {
      let stuObtained = 0;
      let stuMax = 0;
      let stuHasAny = false;
      for (const cfg of testSelectedSubjects) {
        const raw = testScores[getTestScoreKey(stu.id, cfg.subject)];
        if (raw === undefined || raw.trim() === '') continue;
        const num = Number(raw);
        if (Number.isNaN(num)) continue;
        const maxNum = Math.max(1, Number(cfg.maxScore) || 100);
        stuObtained += Math.max(0, Math.min(maxNum, num));
        stuMax += maxNum;
        stuHasAny = true;
        entryCount += 1;
      }
      if (!stuHasAny || stuMax <= 0) continue;
      const pct = Math.min(100, Math.max(0, (stuObtained / stuMax) * 100));
      scoredCount += 1;
      totalPct += pct;
      if (pct >= activeTestPassingScore) passCount += 1;
    }
    const meanPct = scoredCount > 0 ? Math.round((totalPct / scoredCount) * 10) / 10 : 0;
    const passRate = scoredCount > 0 ? Math.round((passCount / scoredCount) * 100) : 0;
    return {
      scoredCount,
      entryCount,
      totalCount: testSectionStudents.length,
      meanPct,
      passRate,
    };
  }, [testSectionStudents, testSelectedSubjects, testScores, activeTestPassingScore]);

  const reportCardStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const classInfoMap = new Map(
      bundle.classes.map((c) => [c.id, { gradeLevel: c.gradeLevel, section: c.section, name: c.name }])
    );
    return bundle.students
      .filter((s) => {
        if (focusedStudentId && !canEdit && s.id !== focusedStudentId) return false;
        if (effectiveClassId !== 'all' && s.classId !== effectiveClassId) return false;
        if (q && !s.fullName.toLowerCase().includes(q) && !s.admissionNo.toLowerCase().includes(q)) {
          return false;
        }
        return true;
      })
      .sort((a, b) => sortStudentsByClassAndRoll(a, b, classInfoMap));
  }, [bundle.students, bundle.classes, focusedStudentId, canEdit, effectiveClassId, searchQuery]);

  const visibleReportCardStudents = showAllReportCards
    ? reportCardStudents
    : reportCardStudents.slice(0, 6);

  const filteredHomework = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return bundle.homework.filter((h) => {
      if (effectiveClassId !== 'all' && h.classId !== effectiveClassId) return false;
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
          const targetStudents = bundle.students.filter((s) => s.classId === h.classId);
          const stuId = focusedStudentId || targetStudents[0]?.id || bundle.students[0]?.id || '';
          const st = h.submissions[stuId]?.status || 'pending';
          const isSeenByAll =
            targetStudents.length > 0
              ? targetStudents.every((s) => Boolean(h.seenBy?.[s.id]?.seenAt))
              : Boolean(h.seenBy?.[stuId]?.seenAt);
          if (hwStatusFilter === 'pending' && st !== 'pending') return false;
          if (hwStatusFilter === 'completed' && st === 'pending') return false;
          if (hwStatusFilter === 'unseen' && isSeenByAll) return false;
          if (hwStatusFilter === 'seen' && !isSeenByAll) return false;
        } else {
          const classStudents = bundle.students.filter((s) => s.classId === h.classId);
          const hasSubmissions = Object.values(h.submissions).some((s) => s.status !== 'pending');
          const hasPendingSeen = classStudents.some((s) => !h.seenBy?.[s.id]?.seenAt);
          if (hwStatusFilter === 'pending' && hasSubmissions) return false;
          if (hwStatusFilter === 'completed' && !hasSubmissions) return false;
          if (hwStatusFilter === 'unseen' && !hasPendingSeen) return false;
          if (hwStatusFilter === 'seen' && (classStudents.length === 0 || hasPendingSeen)) return false;
        }
      }
      return true;
    });
  }, [
    bundle.homework,
    bundle.students,
    effectiveClassId,
    selectedSubjectFilter,
    searchQuery,
    hwStatusFilter,
    canEdit,
    focusedStudentId,
  ]);

  const handleBatchTestSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedTitle = testTitle.trim();
    if (!trimmedTitle || !testClassId || testSelectedSubjects.length === 0) return;
    const cleanedSubjects = testSelectedSubjects
      .map((cfg) => ({
        subject: cfg.subject.trim(),
        maxScore: Math.max(1, Number(cfg.maxScore) || 100),
      }))
      .filter((cfg) => Boolean(cfg.subject));
    if (cleanedSubjects.length === 0) return;

    const entries = skipMarksMode
      ? []
      : buildBatchGradesFromTestForm({
          students: testSectionStudents,
          subjects: cleanedSubjects,
          scores: testScores,
          remarks: testRemarks,
          existingGradeIds,
          title: trimmedTitle,
          assessmentType: testType,
          term: testTerm,
          testDate,
        });

    // Always remember this section's subjects + total marks for the next test
    saveLatestTestTemplate(testClassId, cleanedSubjects, trimmedTitle);

    const savedTestId = editingClassTestId || `tst-${Date.now()}`;
    const willRecordMarks = !skipMarksMode && entries.length > 0;
    const classTestPayload: Partial<ClassTest> = {
      id: savedTestId,
      classId: testClassId,
      title: trimmedTitle,
      assessmentType: testType,
      term: testTerm,
      testDate,
      subjects: cleanedSubjects,
      passingScore: activeTestPassingScore,
      status: willRecordMarks ? 'conducted' : 'scheduled',
      notes: testNotes.trim() || undefined,
    };

    const studentsScored = new Set(entries.map((en) => en.studentId)).size;
    const noticeMsg = willRecordMarks
      ? `Saved "${trimmedTitle}" across ${cleanedSubjects.length} subject${
          cleanedSubjects.length === 1 ? '' : 's'
        } (${entries.length} marks for ${studentsScored} student${studentsScored === 1 ? '' : 's'}).`
      : `Saved "${trimmedTitle}" as Pending Marks — open "Conduct / Enter Marks" anytime later to add student scores.`;

    if (onSaveClassTestAndGrades) {
      onSaveClassTestAndGrades(classTestPayload, entries, noticeMsg);
    } else {
      onSaveClassTest?.(classTestPayload);
      if (willRecordMarks) {
        if (onSaveBatchGrades) {
          onSaveBatchGrades(entries);
        } else {
          for (const entry of entries) {
            onSaveGrade(entry);
          }
        }
      }
    }

    setTestNotice(noticeMsg);
    setSubTab('tests');
    setTestViewSection('list');
    setTestStatusFilter('all');
    if (selectedClassId !== 'all' && selectedClassId !== testClassId) {
      setSelectedClassId(testClassId);
    }
    if (willRecordMarks) {
      setExpandedTestId(savedTestId);
    }
    setEditingClassTestId(null);
    setTestTitle('');
    setTestNotes('');
    setSkipMarksMode(false);
    setTestModalStudentSearch('');
    setTestScores({});
    setTestRemarks({});
    setExistingGradeIds({});
    setShowClassTestForm(false);
  };

  const handleGradeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const titleTrim = gAssessment.trim();
    const subjectTrim = gSubject.trim();
    const maxScoreNum = Math.max(1, Number(gMaxScore) || 100);
    if (!titleTrim || !subjectTrim) return;

    if (!editingGradeId && gEntryMode === 'multi') {
      const targetClassId = gClassId || bundle.classes[0]?.id || '';
      if (!targetClassId) return;

      const entries: Array<Partial<GradeRecord>> = [];
      if (!gSaveTitleForLater) {
        const classStudents = bundle.students.filter((s) => s.classId === targetClassId);
        for (const stu of classStudents) {
          if (!gBulkSelectedIds[stu.id]) continue;
          const raw = (gBulkScores[stu.id] ?? '').trim();
          if (raw === '') continue;
          const num = Number(raw);
          if (!Number.isFinite(num)) continue;
          const clamped = Math.max(0, Math.min(maxScoreNum, num));
          const existing = bundle.grades.find(
            (g) =>
              g.studentId === stu.id &&
              g.classId === targetClassId &&
              g.subject.trim().toLowerCase() === subjectTrim.toLowerCase() &&
              g.assessmentName.trim().toLowerCase() === titleTrim.toLowerCase() &&
              g.term === gTerm
          );
          entries.push({
            ...(existing ? { id: existing.id } : {}),
            studentId: stu.id,
            classId: stu.classId,
            subject: subjectTrim,
            assessmentName: titleTrim,
            assessmentType: gType,
            term: gTerm,
            score: clamped,
            maxScore: maxScoreNum,
            remarks: (gBulkRemarks[stu.id] || '').trim(),
            gradedAt: gDate,
          });
        }
      }

      const existingTest = (bundle.classTests || []).find(
        (ct) =>
          ct.classId === targetClassId &&
          ct.title.trim().toLowerCase() === titleTrim.toLowerCase()
      );
      const savedTestId = existingTest?.id || `tst-${Date.now()}`;
      const mergedSubjects = existingTest
        ? existingTest.subjects.some(
            (s) => s.subject.trim().toLowerCase() === subjectTrim.toLowerCase()
          )
          ? existingTest.subjects.map((s) =>
              s.subject.trim().toLowerCase() === subjectTrim.toLowerCase()
                ? { subject: subjectTrim, maxScore: maxScoreNum }
                : s
            )
          : [...existingTest.subjects, { subject: subjectTrim, maxScore: maxScoreNum }]
        : [{ subject: subjectTrim, maxScore: maxScoreNum }];

      const classTestPayload: Partial<ClassTest> = {
        id: savedTestId,
        classId: targetClassId,
        title: titleTrim,
        assessmentType: gType,
        term: gTerm,
        testDate: gDate,
        subjects: mergedSubjects,
        passingScore: existingTest?.passingScore || 60,
        status: entries.length > 0 ? 'conducted' : 'scheduled',
        notes: existingTest?.notes,
      };

      const noticeMsg =
        entries.length > 0
          ? `Saved "${titleTrim}" (${subjectTrim}) — recorded ${entries.length} student${entries.length === 1 ? '' : 's'}.`
          : `Saved grade title "${titleTrim}" (${subjectTrim}) for later — click "Conduct / Enter Marks" anytime to add scores.`;

      if (onSaveClassTestAndGrades) {
        onSaveClassTestAndGrades(classTestPayload, entries, noticeMsg);
      } else {
        onSaveClassTest?.(classTestPayload);
        if (entries.length > 0) {
          if (onSaveBatchGrades) {
            onSaveBatchGrades(entries);
          } else {
            for (const entry of entries) onSaveGrade(entry);
          }
        }
      }

      setTestNotice(noticeMsg);
      setTestStatusFilter('all');
      if (selectedClassId !== 'all' && selectedClassId !== targetClassId) {
        setSelectedClassId(targetClassId);
      }
      if (entries.length > 0) {
        setExpandedTestId(savedTestId);
      }
      setGAssessment('');
      setGRemarks('');
      setGBulkScores({});
      setGBulkRemarks({});
      setGBulkApplyScore('');
      setGSaveTitleForLater(false);
      setShowAddGrade(false);
      return;
    }

    const stu = bundle.students.find((s) => s.id === gStudentId);
    if (!stu) return;
    onSaveGrade({
      id: editingGradeId || undefined,
      studentId: stu.id,
      classId: stu.classId,
      subject: subjectTrim,
      assessmentName: titleTrim,
      assessmentType: gType,
      term: gTerm,
      score: Math.max(0, Math.min(maxScoreNum, Number(gScore))),
      maxScore: maxScoreNum,
      remarks: gRemarks.trim(),
      gradedAt: gDate || new Date().toISOString().slice(0, 10),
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

  const resolvedTests = useMemo(
    () =>
      resolveSavedClassTests({
        classTests: bundle.classTests,
        grades: bundle.grades,
        classes: bundle.classes,
        students: bundle.students,
      }),
    [bundle.classTests, bundle.grades, bundle.classes, bundle.students]
  );

  const scopedSavedTests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return resolvedTests.filter((t) => {
      if (effectiveClassId !== 'all' && t.classId !== effectiveClassId) return false;
      if (selectedTerm !== 'all' && t.term !== selectedTerm) return false;
      if (
        selectedSubjectFilter !== 'all' &&
        !t.subjects.some(
          (s) => s.subject.trim().toLowerCase() === selectedSubjectFilter.trim().toLowerCase()
        )
      ) {
        return false;
      }
      if (q) {
        const match =
          t.title.toLowerCase().includes(q) ||
          t.className.toLowerCase().includes(q) ||
          (t.notes || '').toLowerCase().includes(q) ||
          t.subjects.some((s) => s.subject.toLowerCase().includes(q)) ||
          t.studentRows.some((r) => r.student.fullName.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });
  }, [resolvedTests, effectiveClassId, selectedTerm, selectedSubjectFilter, searchQuery]);

  const filteredSavedTests = useMemo(() => {
    if (testStatusFilter === 'all') return scopedSavedTests;
    if (testStatusFilter === 'pending') {
      return scopedSavedTests.filter((t) => t.testStatus === 'pending' || t.testStatus === 'partial');
    }
    return scopedSavedTests.filter((t) => t.testStatus === 'conducted');
  }, [scopedSavedTests, testStatusFilter]);

  const testingSummaryKpis = useMemo(() => {
    const pendingCount = scopedSavedTests.filter(
      (t) => t.testStatus === 'pending' || t.testStatus === 'partial'
    ).length;
    const conductedTests = scopedSavedTests.filter((t) => t.testStatus === 'conducted');
    const gradedTests = scopedSavedTests.filter((t) => t.gradedStudentsCount > 0);
    const avgPassRate =
      gradedTests.length > 0
        ? Math.round(gradedTests.reduce((sum, t) => sum + t.passRate, 0) / gradedTests.length)
        : 0;
    return {
      total: scopedSavedTests.length,
      pending: pendingCount,
      conducted: conductedTests.length,
      avgPassRate,
    };
  }, [scopedSavedTests]);

  const handleExportSingleTestCsv = (test: ResolvedClassTest) => {
    const slug = test.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const headers = [
      ...(test.gradedStudentsCount > 0 ? ['Rank'] : []),
      'Roll No',
      'Admission No',
      'Student',
      ...test.subjects.map((s) => `${s.subject} (/${s.maxScore})`),
      `Total (/${test.totalMaxMarks})`,
      'Percentage',
      'Grade',
      'Standing',
      'Remarks',
    ];

    if (test.gradedStudentsCount === 0) {
      const roster = bundle.students
        .filter((s) => s.classId === test.classId)
        .sort(sortStudentsByRollNo);
      downloadCsv(
        `${bundle.institute.code.toLowerCase()}-${slug || 'class-test'}-blank`,
        headers,
        roster.map((s) => [
          s.rollNo,
          s.admissionNo,
          s.fullName,
          ...test.subjects.map(() => ''),
          '',
          '',
          '',
          'Pending Marks',
          '',
        ])
      );
      return;
    }

    downloadCsv(
      `${bundle.institute.code.toLowerCase()}-${slug || 'class-test'}-results`,
      headers,
      test.studentRows.map((row, idx) => [
        idx + 1,
        row.student.rollNo,
        row.student.admissionNo,
        row.student.fullName,
        ...test.subjects.map((cfg) => {
          const entry = row.subjectScores[cfg.subject.toLowerCase()];
          return entry ? entry.score : '';
        }),
        `${row.obtained}/${row.maxMarks}`,
        `${row.percentage}%`,
        row.letterGrade,
        row.passed ? 'Pass' : 'Needs Support',
        row.remarks,
      ])
    );
  };

  // Class / Section Testing Report rows
  const activeClassObj =
    bundle.classes.find((c) => c.id === effectiveClassId) || bundle.classes[0];

  const sectionTestingRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const studentsInSection = (
      effectiveClassId === 'all'
        ? bundle.students
        : bundle.students.filter((s) => s.classId === effectiveClassId)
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
        rollNo: stu.rollNo || '',
        admissionNo: stu.admissionNo,
        studentName: stu.fullName,
        assessmentsCount: stuGrades.length,
        averagePct: summary.averagePercentage,
        letterGrade: summary.letterGrade,
        gpa: summary.gpa,
        status: summary.standing,
      };
    });
  }, [bundle.students, bundle.grades, effectiveClassId, selectedTerm, selectedSubjectFilter, searchQuery]);

  const { settings: pdfDesignSettings } = usePdfDesign();
  const sectionPositionsByStudentId = useMemo(() => {
    const posMap = computeStudentPositions(
      sectionTestingRows,
      (r) => r.averagePct,
      (r) => r.assessmentsCount > 0
    );
    const byId = new Map<string, string>();
    posMap.forEach((pos, row) => {
      if (pos) byId.set(row.student.id, pos.ordinal);
    });
    return byId;
  }, [sectionTestingRows]);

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
            Class Tests, Grades, Report Cards &amp; Assignments
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Tests &amp; Homework
          </h1>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setSubTab('tests')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              subTab === 'tests' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            Class Tests{canEdit ? ` (${resolvedTests.length})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('grades')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              subTab === 'grades' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            Grades ({filteredGrades.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('homework')}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
              subTab === 'homework' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
            }`}
          >
            Homework ({isSingleStudentPortal ? bundle.homework.filter((h) => effectiveClassId === 'all' || h.classId === effectiveClassId).length : bundle.homework.length})
          </button>
          {canEdit && (
            <button
              type="button"
              onClick={() => setSubTab('marksheets')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                subTab === 'marksheets' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
              }`}
            >
              Mark Sheets
            </button>
          )}
        </div>
      </div>

      {/* Filters */}
      {subTab !== 'marksheets' && (
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {isSingleStudentPortal ? (
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/[0.06] px-3.5 py-2 text-xs font-semibold text-[#1B4332]">
              <span>
                {isParentPortal
                  ? `${studentOwnRecord?.fullName || 'Selected Child'}:`
                  : 'My Class:'}
              </span>
              <span className="text-[#1E293B]">
                {studentOwnClass?.name || studentOwnRecord?.section || 'Assigned Class'}
                {studentOwnRecord?.rollNo ? ` · Roll ${studentOwnRecord.rollNo}` : ''}
              </span>
            </div>
          ) : (
            (bundle.classes.length > 0 || (effectiveRole === 'admin' && onQuickAdd)) && (
              <select
                value={selectedClassId}
                onChange={(e) => {
                  const nextClsId = e.target.value;
                  if (nextClsId === '__add_section__' && onQuickAdd) {
                    onQuickAdd('section', {
                      onCreated: (res) => {
                        setSelectedClassId(res.id);
                        setPage(1);
                      },
                    });
                    return;
                  }
                  setSelectedClassId(nextClsId);
                  if (nextClsId !== 'all' && selectedSubjectFilter !== 'all') {
                    const nextCls = bundle.classes.find((c) => c.id === nextClsId);
                    const nextSubs = nextCls
                      ? getEffectiveSectionSubjects(nextCls)
                      : availableSubjects;
                    if (!nextSubs.some((s) => s.toLowerCase() === selectedSubjectFilter.toLowerCase())) {
                      setSelectedSubjectFilter('all');
                    }
                  }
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
                {effectiveRole === 'admin' && onQuickAdd && (
                  <option value="__add_section__">+ Add Section...</option>
                )}
              </select>
            )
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
              const val = e.target.value;
              if (val === '__add_subject__') {
                setAddingFilterSubject(true);
                setNewFilterSubject('');
                return;
              }
              setSelectedSubjectFilter(val);
              setPage(1);
            }}
            className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
          >
            <option value="all">All Subjects</option>
            {filterSubjectOptions.map((subName) => (
              <option key={subName} value={subName}>
                {subName}
              </option>
            ))}
            {canEdit && (onAddSubjectToSection || (effectiveRole === 'admin' && onQuickAdd)) && (
              <option value="__add_subject__">+ Add Subject...</option>
            )}
          </select>
          {addingFilterSubject && (
            <div className="inline-flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                value={newFilterSubject}
                onChange={(e) => setNewFilterSubject(e.target.value)}
                placeholder="New subject..."
                className="rounded-xl border border-[#1B4332] bg-white px-3 py-1.5 text-sm w-36 focus:outline-none"
              />
              <button
                type="button"
                disabled={!newFilterSubject.trim()}
                onClick={() => {
                  const clean = newFilterSubject.trim();
                  const targetClassId =
                    selectedClassId !== 'all' ? selectedClassId : bundle.classes[0]?.id || '';
                  if (clean && targetClassId && onAddSubjectToSection) {
                    onAddSubjectToSection(targetClassId, clean);
                    setSelectedSubjectFilter(clean);
                    setPage(1);
                  }
                  setNewFilterSubject('');
                  setAddingFilterSubject(false);
                }}
                className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50"
              >
                Add
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewFilterSubject('');
                  setAddingFilterSubject(false);
                }}
                className="rounded-xl border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#526071]"
              >
                Cancel
              </button>
            </div>
          )}

          {subTab === 'homework' && (
            <select
              value={hwStatusFilter}
              onChange={(e) =>
                setHwStatusFilter(
                  e.target.value as 'all' | 'pending' | 'completed' | 'unseen' | 'seen'
                )
              }
              className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
            >
              <option value="all">All Statuses</option>
              <option value="unseen">{canEdit ? 'Pending Seen' : 'Unseen'}</option>
              <option value="seen">{canEdit ? 'All Seen' : 'Seen'}</option>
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
                subTab === 'homework'
                  ? 'Search assignment or subject...'
                  : subTab === 'grades'
                  ? 'Search student or grade...'
                  : 'Search test or student...'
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
          {subTab === 'grades' && (
            <PdfExportButton
              compact
              disabled={filteredGrades.length === 0}
              designerTitle="Gradebook Export"
              instituteName={bundle.institute.name}
              onExport={(designOverride) => {
                const clsLabel =
                  effectiveClassId === 'all'
                    ? 'All Sections'
                    : bundle.classes.find((c) => c.id === effectiveClassId)?.name || 'Section';
                const termLabel = selectedTerm === 'all' ? 'All Terms' : selectedTerm;
                const subLabel = selectedSubjectFilter === 'all' ? 'All Subjects' : selectedSubjectFilter;
                exportGradebookPdf({
                  institute: bundle.institute,
                  filterLabel: `${clsLabel} · ${termLabel} · ${subLabel}`,
                  rows: filteredGrades.map((g) => {
                    const stu = bundle.students.find((s) => s.id === g.studentId);
                    const cls = bundle.classes.find((c) => c.id === g.classId);
                    return {
                      rollNo: stu?.rollNo || '',
                      studentName: stu?.fullName || 'Student',
                      classLabel: cls?.name || stu?.section || '—',
                      subject: g.subject,
                      assessmentName: g.assessmentName,
                      term: g.term,
                      scoreText: `${g.score}/${g.maxScore}`,
                      percentage: g.percentage,
                      letterGrade: g.letterGrade,
                      remarks: g.remarks || '',
                    };
                  }),
                  designOverride,
                });
              }}
            />
          )}
          {(subTab === 'tests' || subTab === 'grades') && (
            <button
              type="button"
              onClick={handleExportTestingCsv}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
            >
              <Download className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>CSV</span>
            </button>
          )}
          {(subTab === 'tests' || subTab === 'grades') && activeClassObj && (
            <PdfExportButton
              label="Section PDF"
              designerTitle={`Section Report — ${activeClassObj.name}`}
              instituteName={bundle.institute.name}
              onExport={(designOverride) =>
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
                  designOverride,
                })
              }
            />
          )}
          {subTab === 'tests' && canEdit && (
            <button
              type="button"
              onClick={openCreateClassTestModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>New Class Test</span>
            </button>
          )}
          {subTab === 'grades' && canEdit && (
            <button
              type="button"
              onClick={openCreateGradeModal}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Record Grades</span>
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
      )}

      {subTab === 'marksheets' && canEdit && (
        <div key="subtab-marksheets" className="edunex-tab-enter">
          <MarkSheetsTab
            bundle={bundle}
            token={token}
            resolvedTests={resolvedTests}
            initialClassId={selectedClassId}
            onSaveBatchGrades={onSaveBatchGrades}
            onSaveClassTestAndGrades={onSaveClassTestAndGrades}
            onNotify={(msg) => setTestNotice(msg)}
            onAiScanCreditsChange={onAiScanCreditsChange}
            onOpenBilling={onOpenBilling}
            aiScanEnabled={aiScanEnabled}
          />
        </div>
      )}

      {testNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3 animate-slide-down">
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

      {/* Shared datalist for reusable saved grade/test titles */}
      <datalist id="saved-grade-titles">
        {savedGradeTitleSuggestions.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>

      {/* Add / Edit Grade Pop-Up Modal (Single, Multiple Students, or Save Title for Later) */}
      <FormModal
        isOpen={subTab === 'grades' && showAddGrade && canEdit}
        onClose={() => {
          setShowAddGrade(false);
          setEditingGradeId(null);
        }}
        title={
          editingGradeId
            ? 'Edit Assessment Score'
            : gEntryMode === 'multi'
            ? 'Record Grades for Multiple Students'
            : 'Log New Assessment Score'
        }
        subtitle={
          editingGradeId || gEntryMode === 'single'
            ? `Preview: ${previewComp.percentage}% · ${previewComp.letterGrade} · ${previewComp.gpaPoints.toFixed(1)} GPA`
            : gSaveTitleForLater
            ? 'Save this grade title now and enter student scores anytime later.'
            : `${Object.entries(gBulkScores).filter(([sid, v]) => gBulkSelectedIds[sid] && v.trim() !== '').length} student score(s) ready to save`
        }
        size="xl"
      >
        <form onSubmit={handleGradeSubmit} className="space-y-4">
          {!editingGradeId && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
                <button
                  type="button"
                  onClick={() => setGEntryMode('multi')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    gEntryMode === 'multi'
                      ? 'bg-white text-[#1B4332] shadow-sm'
                      : 'text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  Multiple Students
                </button>
                <button
                  type="button"
                  onClick={() => setGEntryMode('single')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    gEntryMode === 'single'
                      ? 'bg-white text-[#1B4332] shadow-sm'
                      : 'text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  Single Student
                </button>
              </div>
              {gEntryMode === 'multi' && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-[#1E293B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={gSaveTitleForLater}
                    onChange={(e) => setGSaveTitleForLater(e.target.checked)}
                    className="rounded border-[#E5DFD3] text-[#1B4332]"
                  />
                  <span>Save grade title for later (record marks later)</span>
                </label>
              )}
            </div>
          )}

          {!editingGradeId && gEntryMode === 'multi' ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Class / Section
                  </label>
                  <select
                    required
                    value={gClassId}
                    onChange={(e) => {
                      const nextClsId = e.target.value;
                      setGClassId(nextClsId);
                      const nextSel: Record<string, boolean> = {};
                      for (const stu of bundle.students) {
                        if (stu.classId === nextClsId) nextSel[stu.id] = true;
                      }
                      setGBulkSelectedIds(nextSel);
                      setGBulkScores({});
                      setGBulkRemarks({});
                      const nextSubs = getScopedSubjectsForClass(nextClsId);
                      if (
                        nextSubs.length > 0 &&
                        !nextSubs.some((s) => s.toLowerCase() === gSubject.toLowerCase())
                      ) {
                        setGSubject(nextSubs[0]);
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
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[#526071]">Subject</label>
                    {gSubjectCustomMode && getScopedSubjectsForClass(gClassId).length > 0 && (
                      <button
                        type="button"
                        onClick={() => setGSubjectCustomMode(false)}
                        className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                      >
                        Choose list
                      </button>
                    )}
                  </div>
                  {getScopedSubjectsForClass(gClassId).length > 0 && !gSubjectCustomMode ? (
                    <select
                      value={gSubject}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__add_subject__') {
                          setGSubjectCustomMode(true);
                          setGSubject('');
                          return;
                        }
                        setGSubject(val);
                      }}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    >
                      {getScopedSubjectsForClass(gClassId).map((subName) => (
                        <option key={subName} value={subName}>
                          {subName}
                        </option>
                      ))}
                      {gSubject && !getScopedSubjectsForClass(gClassId).includes(gSubject) && (
                        <option value={gSubject}>{gSubject}</option>
                      )}
                      <option value="__add_subject__">+ Add Subject...</option>
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={gSubject}
                      onChange={(e) => setGSubject(e.target.value)}
                      placeholder="Enter subject"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Grade Title
                  </label>
                  <input
                    type="text"
                    required
                    list="saved-grade-titles"
                    value={gAssessment}
                    onChange={(e) => setGAssessment(e.target.value)}
                    placeholder="e.g. Unit 4 Quiz"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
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
                  <label className="block text-xs font-medium text-[#526071] mb-1">Date</label>
                  <input
                    type="date"
                    value={gDate}
                    onChange={(e) => setGDate(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              {!gSaveTitleForLater && (
                <div className="rounded-xl border border-[#E5DFD3] overflow-hidden">
                  <div className="bg-[#FAF8F4] px-3 py-2.5 border-b border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={gBulkSearch}
                        onChange={(e) => setGBulkSearch(e.target.value)}
                        placeholder="Search student, roll, or adm no..."
                        className="rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-xs w-52"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next: Record<string, boolean> = { ...gBulkSelectedIds };
                          for (const stu of gBulkSectionStudents) next[stu.id] = true;
                          setGBulkSelectedIds(next);
                        }}
                        className="rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1B4332]"
                      >
                        Select All
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const next: Record<string, boolean> = { ...gBulkSelectedIds };
                          for (const stu of gBulkSectionStudents) next[stu.id] = false;
                          setGBulkSelectedIds(next);
                        }}
                        className="rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#526071]"
                      >
                        Clear
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={0}
                        max={Math.max(1, Number(gMaxScore) || 100)}
                        value={gBulkApplyScore}
                        onChange={(e) => setGBulkApplyScore(e.target.value)}
                        placeholder="Score"
                        className="w-20 rounded-lg border border-[#E5DFD3] bg-white px-2 py-1.5 text-xs font-mono"
                      />
                      <button
                        type="button"
                        disabled={gBulkApplyScore.trim() === ''}
                        onClick={() => {
                          const nextScores = { ...gBulkScores };
                          for (const stu of gBulkSectionStudents) {
                            if (gBulkSelectedIds[stu.id]) {
                              nextScores[stu.id] = gBulkApplyScore.trim();
                            }
                          }
                          setGBulkScores(nextScores);
                        }}
                        className="rounded-lg bg-[#1B4332] text-[#FAF8F4] disabled:opacity-40 px-2.5 py-1.5 text-[11px] font-semibold whitespace-nowrap"
                      >
                        Apply to Selected
                      </button>
                    </div>
                  </div>
                  <div className="bg-[#FAF8F4]/60 px-3 py-1.5 border-b border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#526071]">
                    <span>
                      Press <kbd className="px-1.5 py-0.5 rounded border border-[#E5DFD3] bg-white font-mono text-[10px] text-[#1E293B]">Next</kbd> / <kbd className="px-1.5 py-0.5 rounded border border-[#E5DFD3] bg-white font-mono text-[10px] text-[#1E293B]">Enter</kbd> on mobile or <kbd className="px-1.5 py-0.5 rounded border border-[#E5DFD3] bg-white font-mono text-[10px] text-[#1E293B]">Shift</kbd> on desktop for next student.
                    </span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => advanceBulkMarksCell(lastActiveBulkStudentIdxRef.current)}
                      className="rounded-md border border-[#1B4332]/30 bg-white hover:bg-[#1B4332] hover:text-[#FAF8F4] px-2.5 py-1 text-[11px] font-semibold text-[#1B4332] whitespace-nowrap transition-colors"
                    >
                      Next Student →
                    </button>
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-[#E5DFD3]">
                    {gBulkSectionStudents.length === 0 ? (
                      <div className="p-6 text-center text-xs text-[#526071]">
                        No students in this section match your search.
                      </div>
                    ) : (
                      gBulkSectionStudents.map((stu, stuIdx) => {
                        const checked = Boolean(gBulkSelectedIds[stu.id]);
                        const rawScore = gBulkScores[stu.id] ?? '';
                        const maxNum = Math.max(1, Number(gMaxScore) || 100);
                        const preview =
                          rawScore.trim() !== '' && Number.isFinite(Number(rawScore))
                            ? computeLetterAndGpa(
                                Math.max(0, Math.min(maxNum, Number(rawScore))),
                                maxNum
                              )
                            : null;
                        return (
                          <div
                            key={stu.id}
                            className="px-3 py-2.5 flex flex-wrap sm:flex-nowrap items-center gap-3 hover:bg-[#FAF8F4]/70"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setGBulkSelectedIds((prev) => ({
                                  ...prev,
                                  [stu.id]: e.target.checked,
                                }))
                              }
                              className="rounded border-[#E5DFD3] text-[#1B4332]"
                            />
                            <div className="min-w-[160px] flex-1">
                              <div className="text-xs font-semibold text-[#1E293B]">
                                {stu.fullName}
                              </div>
                              <div className="text-[11px] text-[#526071] font-mono">
                                Roll {stu.rollNo} · Adm {stu.admissionNo || '—'}
                              </div>
                            </div>
                            <input
                              ref={(el) => {
                                bulkMarksInputRefs.current[stu.id] = el;
                              }}
                              type="text"
                              inputMode="decimal"
                              enterKeyHint="next"
                              autoComplete="off"
                              autoCorrect="off"
                              disabled={!checked}
                              value={rawScore}
                              onFocus={() => {
                                lastActiveBulkStudentIdxRef.current = stuIdx;
                              }}
                              onChange={(e) =>
                                setGBulkScores((prev) => ({
                                  ...prev,
                                  [stu.id]: sanitizeMarksInputValue(e.target.value),
                                }))
                              }
                              onKeyDown={(e) => handleBulkMarksKeyDown(e, stuIdx)}
                              onKeyUp={(e) => handleBulkMarksKeyUp(e, stuIdx)}
                              placeholder={`/ ${maxNum}`}
                              className="w-20 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-mono disabled:opacity-40 focus:outline-none focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/20"
                            />
                            <input
                              type="text"
                              disabled={!checked}
                              value={gBulkRemarks[stu.id] ?? ''}
                              onChange={(e) =>
                                setGBulkRemarks((prev) => ({
                                  ...prev,
                                  [stu.id]: e.target.value,
                                }))
                              }
                              placeholder="Remark (optional)"
                              className="w-36 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs disabled:opacity-40"
                            />
                            <div className="w-16 text-right font-mono text-[11px] font-semibold text-[#1B4332] shrink-0">
                              {preview ? `${preview.percentage}% ${preview.letterGrade}` : '—'}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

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
                  disabled={!gAssessment.trim() || !gSubject.trim() || !gClassId}
                  className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 text-xs font-semibold text-[#FAF8F4]"
                >
                  {gSaveTitleForLater ||
                  Object.entries(gBulkScores).filter(
                    ([sid, v]) => gBulkSelectedIds[sid] && v.trim() !== ''
                  ).length === 0
                    ? 'Save Grade Title (Record Later)'
                    : `Save ${
                        Object.entries(gBulkScores).filter(
                          ([sid, v]) => gBulkSelectedIds[sid] && v.trim() !== ''
                        ).length
                      } Student Grades`}
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Student</label>
                  <select
                    required
                    value={gStudentId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === '__add_student__' && onQuickAdd) {
                        onQuickAdd('student', {
                          presetClassId: selectedClassId !== 'all' ? selectedClassId : undefined,
                          onCreated: (res) => {
                            setGStudentId(res.id);
                            const nextSubs = getScopedSubjectsForClass(res.classId);
                            if (
                              nextSubs.length > 0 &&
                              !nextSubs.some((s) => s.toLowerCase() === gSubject.toLowerCase())
                            ) {
                              setGSubject(nextSubs[0]);
                            }
                          },
                        });
                        return;
                      }
                      setGStudentId(nextId);
                      const nextStu = bundle.students.find((s) => s.id === nextId);
                      const nextSubs = getScopedSubjectsForClass(nextStu?.classId);
                      if (
                        nextSubs.length > 0 &&
                        !nextSubs.some((s) => s.toLowerCase() === gSubject.toLowerCase())
                      ) {
                        setGSubject(nextSubs[0]);
                      }
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    {bundle.students.length === 0 && <option value="">Select Student...</option>}
                    {groupStudentsBySection(bundle.students, bundle.classes).map((group) => (
                      <optgroup key={`grd-stu-${group.classId || group.label}`} label={group.label}>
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
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[#526071]">Subject</label>
                    {gSubjectCustomMode && gradeSubjectOptions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setGSubjectCustomMode(false)}
                        className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                      >
                        Choose list
                      </button>
                    )}
                  </div>
                  {gradeSubjectOptions.length > 0 && !gSubjectCustomMode ? (
                    <select
                      value={gradeSubjectOptions.includes(gSubject) ? gSubject : gSubject || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__add_subject__') {
                          setGSubjectCustomMode(true);
                          setGSubject('');
                          return;
                        }
                        setGSubject(val);
                      }}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    >
                      {gradeSubjectOptions.map((subName) => (
                        <option key={subName} value={subName}>
                          {subName}
                        </option>
                      ))}
                      {gSubject && !gradeSubjectOptions.includes(gSubject) && (
                        <option value={gSubject}>{gSubject}</option>
                      )}
                      <option value="__add_subject__">+ Add Subject...</option>
                    </select>
                  ) : (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        required
                        autoFocus={gSubjectCustomMode}
                        value={gSubject}
                        onChange={(e) => setGSubject(e.target.value)}
                        placeholder="Enter new subject"
                        className="flex-1 min-w-0 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                      />
                      {onAddSubjectToSection && selectedGradeStudent?.classId && (
                        <button
                          type="button"
                          disabled={!gSubject.trim()}
                          onClick={() => {
                            onAddSubjectToSection(selectedGradeStudent.classId, gSubject.trim());
                            setGSubjectCustomMode(false);
                          }}
                          className="shrink-0 rounded-xl border border-[#1B4332] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-50"
                        >
                          Save
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Grade Title
                  </label>
                  <input
                    type="text"
                    required
                    list="saved-grade-titles"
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
            </>
          )}
        </form>
      </FormModal>

      {/* SUBTAB 1: Class Tests, Report Cards & Section Standings */}
      {subTab === 'tests' && (
        <div key="subtab-tests" className="space-y-6 edunex-tab-enter">
          {/* View Switcher inside Class Tests */}
          <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
            {(
              [
                { key: 'list', label: `All Tests (${filteredSavedTests.length})` },
                { key: 'cards', label: `Report Cards (${reportCardStudents.length})` },
                { key: 'standings', label: `Section Standings (${sectionTestingRows.length})` },
              ] as const
            ).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => setTestViewSection(item.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  testViewSection === item.key
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* Quick Automated Report Card Exporter Strip */}
          {testViewSection === 'cards' && (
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
            <div
              key={showAllReportCards ? 'cards-all' : 'cards-top6'}
              className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 animate-subview-enter"
            >
              {visibleReportCardStudents.map((stu) => {
                  const stuGrades = bundle.grades.filter(
                    (g) => g.studentId === stu.id && (selectedTerm === 'all' || g.term === selectedTerm)
                  );
                  const gpa = computeStudentGpaSummary(stuGrades);
                  const att = computeStudentAttendanceSummary(
                    bundle.attendance.filter((a) => a.studentId === stu.id),
                    bundle.calendarEvents
                  );
                  const cls = bundle.classes.find((c) => c.id === stu.classId);

                  return (
                    <div
                      key={stu.id}
                      className="rounded-xl bg-[#FAF8F4] p-4 flex flex-col justify-between gap-3"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onOpenStudent?.(stu.id)}
                            className="text-sm font-semibold text-[#1E293B] truncate hover:text-[#1B4332] hover:underline text-left"
                          >
                            {stu.fullName}
                          </button>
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
                          onClick={async () => {
                            const photoDataUrl = await resolveStudentPhotoDataUrl(stu, token);
                            exportStudentReportCardPdf({
                              institute: bundle.institute,
                              student: stu,
                              classSection: cls,
                              grades: stuGrades,
                              attendanceRate: att.rate,
                              termLabel: selectedTerm === 'all' ? 'Cumulative' : selectedTerm,
                              photoDataUrl,
                              positionLabel: sectionPositionsByStudentId.get(stu.id),
                              designOverride: pdfDesignSettings,
                            });
                          }}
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
          )}
        </div>
      )}

      {/* SUBTAB 2: Standalone Grade Entries */}
      {subTab === 'grades' && (
        <div key="subtab-grades" className="space-y-6 edunex-tab-enter">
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
                <tbody
                  key={`grades-page-${page}-${selectedClassId}-${selectedTerm}-${selectedSubjectFilter}`}
                  className="divide-y divide-[#E5DFD3] text-sm animate-fade-in"
                >
                  {pagedGrades.length === 0 ? (
                    <tr>
                      <td colSpan={canEdit ? 7 : 6} className="py-10 px-4 text-center space-y-2.5">
                        <div className="text-xs font-semibold text-[#1E293B]">
                          {bundle.grades.length === 0
                            ? 'No grade entries recorded yet'
                            : 'No grades match your current filters'}
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {((!isSingleStudentPortal && selectedClassId !== 'all') || selectedTerm !== 'all' || selectedSubjectFilter !== 'all' || searchQuery) && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!isSingleStudentPortal) setSelectedClassId('all');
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

          {/* Class Test Modal (available from any tab) */}
          <FormModal
            isOpen={showClassTestForm && canEdit}
            onClose={() => setShowClassTestForm(false)}
            title={
              editingClassTestId
                ? `Conduct / Edit Test: ${testTitle || 'Class Test'}`
                : 'New Class Test & Multi-Subject Marks'
            }
            subtitle={`Configure class, section, and subjects. Marks are optional now — save first and enter marks later when conducting.`}
            size="2xl"
          >
            <form onSubmit={handleBatchTestSubmit} className="space-y-5">
              {/* Row 1: Class, Section, Test Title, Type, Term, Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3">
                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-[#526071] mb-1">Class</label>
                  <select
                    required
                    value={testGradeLevel}
                    onChange={(e) => {
                      const nextGrade = e.target.value;
                      if (nextGrade === '__add_class__' && onQuickAdd) {
                        onQuickAdd('class', {
                          onCreated: (res) => {
                            setTestGradeLevel(res.gradeLevel || res.label);
                            setTestClassId('');
                          },
                        });
                        return;
                      }
                      setTestGradeLevel(nextGrade);
                      const matching = bundle.classes.filter(
                        (c) => (c.gradeLevel || '').trim().toLowerCase() === nextGrade.toLowerCase()
                      );
                      const nextSecId = matching[0]?.id || '';
                      setTestClassId(nextSecId);
                      if (nextSecId) {
                        applyTestTemplateForSection(nextSecId);
                      }
                      setTestScores({});
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    <option value="">Select Class</option>
                    {testClassGradeOptions.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                    {effectiveRole === 'admin' && onQuickAdd && (
                      <option value="__add_class__">+ Add Class...</option>
                    )}
                  </select>
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-[#526071] mb-1">Section</label>
                  <select
                    required
                    value={testClassId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === '__add_section__' && onQuickAdd) {
                        onQuickAdd('section', {
                          presetGradeLevel: testGradeLevel || undefined,
                          onCreated: (res) => {
                            if (res.gradeLevel) setTestGradeLevel(res.gradeLevel);
                            setTestClassId(res.id);
                            applyTestTemplateForSection(res.id);
                          },
                        });
                        return;
                      }
                      setTestClassId(nextId);
                      const pickedCls = bundle.classes.find((c) => c.id === nextId);
                      if (pickedCls?.gradeLevel) setTestGradeLevel(pickedCls.gradeLevel);
                      applyTestTemplateForSection(nextId);
                      setTestScores({});
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    <option value="">Select Section</option>
                    {testSectionOptionsForGrade.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.section} ({c.name})
                      </option>
                    ))}
                    {effectiveRole === 'admin' && onQuickAdd && (
                      <option value="__add_section__">
                        {testGradeLevel ? `+ Add Section to ${testGradeLevel}...` : '+ Add Section...'}
                      </option>
                    )}
                  </select>
                </div>
                <div className="lg:col-span-3">
                  <label className="block text-xs font-medium text-[#526071] mb-1">Test Title</label>
                  <input
                    type="text"
                    required
                    value={testTitle}
                    onChange={(e) => setTestTitle(e.target.value)}
                    placeholder="Monthly Test / Midterm Exam"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div className="lg:col-span-2">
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
                <div className="lg:col-span-3 grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">Term</label>
                    <select
                      value={testTerm}
                      onChange={(e) => setTestTerm(e.target.value)}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                    >
                      <option value="Term 1">Term 1</option>
                      <option value="Term 2">Term 2</option>
                      <option value="Term 3">Term 3</option>
                    </select>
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

              {/* Optional Test Notes, Pass Mark & Defer Marks Mode */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
                <div className="lg:col-span-6">
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Syllabus / Instructions (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={280}
                    value={testNotes}
                    onChange={(e) => setTestNotes(e.target.value)}
                    placeholder="e.g., Chapters 1–4, bring scientific calculator"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div className="lg:col-span-2">
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Pass %
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={testPassingScoreInput}
                    onChange={(e) => setTestPassingScoreInput(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div className="lg:col-span-4">
                  <label className="flex items-center gap-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 cursor-pointer hover:border-[#1B4332]">
                    <input
                      type="checkbox"
                      checked={skipMarksMode}
                      onChange={(e) => setSkipMarksMode(e.target.checked)}
                      className="w-4 h-4 accent-[#1B4332] rounded"
                    />
                    <span className="text-xs font-semibold text-[#1E293B]">
                      Skip marks now (conduct later)
                    </span>
                  </label>
                </div>
              </div>

              {/* Row 2: Subject Multi-Select & Separate Total Marks per Subject */}
              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-[#1E293B]">
                      Test Subjects &amp; Total Marks (Separate per subject)
                    </div>
                    <div className="text-[11px] text-[#526071] mt-0.5">
                      {testSelectedSubjects.length} selected · Combined total:{' '}
                      <strong className="font-mono text-[#1B4332]">
                        {totalMaxMarksAcrossSubjects}
                      </strong>{' '}
                      marks
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const defaults = getScopedSubjectsForClass(testClassId).map((subject) => ({
                        subject,
                        maxScore: 100,
                      }));
                      setTestSelectedSubjects(defaults);
                      setTestAutoFillNote(null);
                    }}
                    className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                  >
                    Use Section Subjects
                  </button>
                </div>

                {testAutoFillNote && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-[11px] font-medium text-emerald-900">
                    {testAutoFillNote}
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {testSubjectOptions.map((subName) => {
                    const isSelected = testSelectedSubjects.some(
                      (item) => item.subject.toLowerCase() === subName.toLowerCase()
                    );
                    return (
                      <button
                        key={subName}
                        type="button"
                        onClick={() =>
                          setTestSelectedSubjects((prev) =>
                            isSelected
                              ? prev.filter(
                                  (item) => item.subject.toLowerCase() !== subName.toLowerCase()
                                )
                              : [...prev, { subject: subName, maxScore: 100 }]
                          )
                        }
                        className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                          isSelected
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]'
                        }`}
                      >
                        {isSelected ? `✓ ${subName}` : `+ ${subName}`}
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={testCustomSubjectInput}
                    onChange={(e) => setTestCustomSubjectInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        const name = testCustomSubjectInput.trim();
                        if (!name) return;
                        setTestSelectedSubjects((prev) =>
                          prev.some((p) => p.subject.toLowerCase() === name.toLowerCase())
                            ? prev
                            : [...prev, { subject: name, maxScore: 100 }]
                        );
                        setTestCustomSubjectInput('');
                      }
                    }}
                    placeholder="Add another subject..."
                    className="flex-1 min-w-[160px] rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!testCustomSubjectInput.trim()}
                    onClick={() => {
                      const name = testCustomSubjectInput.trim();
                      if (!name) return;
                      setTestSelectedSubjects((prev) =>
                        prev.some((p) => p.subject.toLowerCase() === name.toLowerCase())
                          ? prev
                          : [...prev, { subject: name, maxScore: 100 }]
                      );
                      setTestCustomSubjectInput('');
                    }}
                    className="rounded-lg border border-[#1B4332] bg-white px-3 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-50"
                  >
                    + Add Subject
                  </button>
                </div>

                {testSelectedSubjects.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                    {testSelectedSubjects.map((cfg) => (
                      <div
                        key={cfg.subject}
                        className="flex items-center justify-between gap-2 rounded-lg border border-[#E5DFD3] bg-white px-3 py-2"
                      >
                        <span className="text-xs font-semibold text-[#1E293B] truncate">
                          {cfg.subject}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <label className="text-[10px] font-medium text-[#526071]">Total</label>
                          <input
                            type="number"
                            min={1}
                            required
                            value={cfg.maxScore}
                            onChange={(e) => {
                              const nextVal = Math.max(1, Number(e.target.value) || 0);
                              setTestSelectedSubjects((prev) =>
                                prev.map((item) =>
                                  item.subject.toLowerCase() === cfg.subject.toLowerCase()
                                    ? { ...item, maxScore: nextVal }
                                    : item
                                )
                              );
                            }}
                            className="w-16 rounded-md border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-1 text-xs font-mono text-right"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              setTestSelectedSubjects((prev) =>
                                prev.filter(
                                  (item) => item.subject.toLowerCase() !== cfg.subject.toLowerCase()
                                )
                              )
                            }
                            aria-label={`Remove ${cfg.subject}`}
                            className="p-0.5 text-[#526071] hover:text-red-700"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Row 3: Multi-Subject Marks Matrix (or skipped notice) */}
              {skipMarksMode ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950 space-y-1">
                  <div className="font-semibold">
                    Marks entry paused — this test will be saved as Pending Marks.
                  </div>
                  <div className="text-amber-900">
                    After saving, it appears immediately in Class Tests where you can print a blank marksheet PDF or click{' '}
                    <strong>Conduct / Enter Marks</strong> whenever grading is ready.
                  </div>
                </div>
              ) : !testClassId ? (
                <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-5 text-xs text-[#526071]">
                  Please select a Class and Section above to load enrolled students.
                </div>
              ) : testSelectedSubjects.length === 0 ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  Select at least one subject above, or save this test plan.
                </div>
              ) : testSectionStudents.length === 0 ? (
                <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-5 text-xs text-[#526071]">
                  No students enrolled in this section yet — you can still save the test now and enter marks later once students are enrolled.
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs text-[#526071] font-mono tabular-nums">
                      {batchTestSummary.scoredCount}/{batchTestSummary.totalCount} students scored (
                      {batchTestSummary.entryCount} marks) · Mean{' '}
                      <strong className="text-[#1E293B]">{batchTestSummary.meanPct}%</strong> · Pass rate{' '}
                      <strong className="text-[#1B4332]">{batchTestSummary.passRate}%</strong>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 text-[#526071] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          type="text"
                          value={testModalStudentSearch}
                          onChange={(e) => setTestModalStudentSearch(e.target.value)}
                          placeholder="Filter students..."
                          className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] pl-8 pr-2.5 py-1.5 text-xs focus:outline-none focus:border-[#1B4332]"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={testSelectedSubjects.length === 0 || testSectionStudents.length === 0}
                        onClick={() => {
                          const filled: Record<string, string> = {};
                          for (const s of testSectionStudents) {
                            for (const cfg of testSelectedSubjects) {
                              filled[getTestScoreKey(s.id, cfg.subject)] = String(cfg.maxScore || 100);
                            }
                          }
                          setTestScores(filled);
                        }}
                        className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs font-semibold text-[#1B4332] hover:bg-[#F3EFE6] disabled:opacity-50"
                      >
                        Prefill Full Marks
                      </button>
                      {batchTestSummary.entryCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setTestScores({})}
                          className="rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#526071] hover:text-red-700"
                        >
                          Clear Marks
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-[11px] text-[#526071]">
                    <span>
                      Press <kbd className="px-1.5 py-0.5 rounded border border-[#E5DFD3] bg-white font-mono text-[10px] text-[#1E293B]">Next</kbd> / <kbd className="px-1.5 py-0.5 rounded border border-[#E5DFD3] bg-white font-mono text-[10px] text-[#1E293B]">Enter</kbd> on mobile or <kbd className="px-1.5 py-0.5 rounded border border-[#E5DFD3] bg-white font-mono text-[10px] text-[#1E293B]">Shift</kbd> on desktop to move down each subject, then to the next subject.
                    </span>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() =>
                        advanceTestMarksCell(
                          lastActiveTestCellRef.current.studentIndex,
                          lastActiveTestCellRef.current.subjectIndex
                        )
                      }
                      className="rounded-md border border-[#1B4332]/30 bg-white hover:bg-[#1B4332] hover:text-[#FAF8F4] px-2.5 py-1 text-[11px] font-semibold text-[#1B4332] whitespace-nowrap transition-colors"
                    >
                      Next Student →
                    </button>
                  </div>

                  <div className="overflow-x-auto border border-[#E5DFD3] rounded-xl">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                          <th className="py-2.5 px-3 whitespace-nowrap">Roll · Student</th>
                          {testSelectedSubjects.map((cfg) => (
                            <th key={cfg.subject} className="py-2.5 px-2.5 text-center whitespace-nowrap">
                              <div>{cfg.subject}</div>
                              <div className="font-mono text-[10px] text-[#1B4332]">
                                / {cfg.maxScore}
                              </div>
                            </th>
                          ))}
                          <th className="py-2.5 px-3 text-right whitespace-nowrap">Total / %</th>
                          <th className="py-2.5 px-3 min-w-[140px]">Remarks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5DFD3] text-sm">
                        {filteredModalStudents.length === 0 ? (
                          <tr>
                            <td
                              colSpan={testSelectedSubjects.length + 3}
                              className="py-6 px-3 text-center text-xs text-[#526071]"
                            >
                              No students match "{testModalStudentSearch}".
                            </td>
                          </tr>
                        ) : (
                        filteredModalStudents.map((stu, stuIdx) => {
                          let stuObtained = 0;
                          let stuMax = 0;
                          let hasAny = false;
                          for (const cfg of testSelectedSubjects) {
                            const raw = testScores[getTestScoreKey(stu.id, cfg.subject)] ?? '';
                            if (raw.trim() !== '' && !Number.isNaN(Number(raw))) {
                              stuObtained += Math.max(0, Math.min(cfg.maxScore, Number(raw)));
                              stuMax += cfg.maxScore;
                              hasAny = true;
                            }
                          }
                          const comp =
                            hasAny && stuMax > 0 ? computeLetterAndGpa(stuObtained, stuMax) : null;
                          const passed = comp ? comp.percentage >= activeTestPassingScore : false;
                          return (
                            <tr key={stu.id} className="hover:bg-[#FAF8F4]/70">
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => onOpenStudent?.(stu.id)}
                                  className="text-left group"
                                >
                                  <div className="font-semibold text-[#1E293B] group-hover:text-[#1B4332] group-hover:underline">
                                    {stu.fullName}
                                  </div>
                                  <div className="font-mono text-[11px] text-[#526071]">
                                    Roll {stu.rollNo} · {stu.admissionNo}
                                  </div>
                                </button>
                              </td>
                              {testSelectedSubjects.map((cfg, subIdx) => {
                                const key = getTestScoreKey(stu.id, cfg.subject);
                                const refKey = getMarksInputDataKey(stu.id, cfg.subject);
                                return (
                                  <td key={cfg.subject} className="py-2.5 px-2 text-center">
                                    <input
                                      ref={(el) => {
                                        testMarksInputRefs.current[refKey] = el;
                                      }}
                                      type="text"
                                      inputMode="decimal"
                                      enterKeyHint="next"
                                      autoComplete="off"
                                      autoCorrect="off"
                                      data-marks-student-idx={stuIdx}
                                      data-marks-subject-idx={subIdx}
                                      value={testScores[key] ?? ''}
                                      onFocus={() => {
                                        lastActiveTestCellRef.current = {
                                          studentIndex: stuIdx,
                                          subjectIndex: subIdx,
                                        };
                                      }}
                                      onChange={(e) =>
                                        setTestScores((prev) => ({
                                          ...prev,
                                          [key]: sanitizeMarksInputValue(e.target.value),
                                        }))
                                      }
                                      onKeyDown={(e) => handleTestMarksKeyDown(e, stuIdx, subIdx)}
                                      onKeyUp={(e) => handleTestMarksKeyUp(e, stuIdx, subIdx)}
                                      placeholder="—"
                                      className="w-20 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-1.5 text-sm font-mono text-center focus:outline-none focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/20"
                                    />
                                  </td>
                                );
                              })}
                              <td className="py-2.5 px-3 text-right font-mono text-xs whitespace-nowrap">
                                {comp ? (
                                  <span
                                    className={`font-semibold ${
                                      passed ? 'text-[#16A34A]' : 'text-red-700'
                                    }`}
                                  >
                                    {stuObtained}/{stuMax} · {comp.percentage}% ({comp.letterGrade})
                                  </span>
                                ) : (
                                  <span className="text-[#526071]">Pending</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3">
                                <input
                                  type="text"
                                  value={testRemarks[stu.id] || ''}
                                  onChange={(e) =>
                                    setTestRemarks((prev) => ({ ...prev, [stu.id]: e.target.value }))
                                  }
                                  placeholder="Note..."
                                  className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                                />
                              </td>
                            </tr>
                          );
                        }))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <span className="text-[11px] text-[#526071]">
                  {skipMarksMode || batchTestSummary.entryCount === 0
                    ? 'Leave student marks blank to save this test and enter marks later.'
                    : `Ready to save ${batchTestSummary.entryCount} score(s) across ${batchTestSummary.scoredCount} student(s).`}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setShowClassTestForm(false)}
                    className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={
                      !testTitle.trim() ||
                      !testClassId ||
                      testSelectedSubjects.length === 0
                    }
                    className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 text-xs font-semibold text-[#FAF8F4]"
                  >
                    {skipMarksMode || batchTestSummary.entryCount === 0
                      ? 'Save Test (Conduct Later)'
                      : `Save Test & Record ${batchTestSummary.entryCount} Marks`}
                  </button>
                </div>
              </div>
            </form>
          </FormModal>

      {/* Class Tests List & Section Standings */}
      {subTab === 'tests' && testViewSection !== 'cards' && (
        <div key={`tests-panel-${testViewSection}`} className="space-y-6 edunex-tab-enter">
          {testViewSection === 'list' && (
            <>
          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'Saved Tests', value: String(testingSummaryKpis.total), tone: 'text-[#1E293B]' },
              { label: 'Pending Marks', value: String(testingSummaryKpis.pending), tone: 'text-amber-700' },
              { label: 'Conducted', value: String(testingSummaryKpis.conducted), tone: 'text-[#16A34A]' },
              {
                label: 'Average Pass Rate',
                value: `${testingSummaryKpis.avgPassRate}%`,
                tone: 'text-[#1B4332]',
              },
            ].map((kpi) => (
              <div key={kpi.label} className="bg-white rounded-2xl border border-[#E5DFD3] p-4">
                <div className="text-[11px] font-medium text-[#526071]">{kpi.label}</div>
                <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${kpi.tone}`}>
                  {kpi.value}
                </div>
              </div>
            ))}
          </div>

          {/* Class Tests List */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="p-5 border-b border-[#E5DFD3] flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                  Class Tests
                </h2>
                <p className="text-xs text-[#526071]">
                  Create single or multi-subject tests, save titles for later, and enter marks anytime.
                </p>
              </div>
              <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
                {(
                  [
                    { key: 'all', label: `All (${testingSummaryKpis.total})` },
                    { key: 'pending', label: `Pending (${testingSummaryKpis.pending})` },
                    { key: 'conducted', label: `Conducted (${testingSummaryKpis.conducted})` },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTestStatusFilter(item.key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                      testStatusFilter === item.key
                        ? 'bg-white text-[#1B4332] shadow-sm'
                        : 'text-[#526071] hover:text-[#1E293B]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredSavedTests.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <ClipboardCheck className="w-7 h-7 text-[#526071] mx-auto" />
                <div className="text-sm font-semibold text-[#1E293B]">
                  {resolvedTests.length === 0
                    ? 'No class tests saved yet'
                    : 'No class tests match your current filters'}
                </div>
                <p className="text-xs text-[#526071] max-w-md mx-auto">
                  Create a test now with subjects and total marks. You can enter student marks immediately or leave marks blank and conduct the test later.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  {(testStatusFilter !== 'all' ||
                    (!isSingleStudentPortal && selectedClassId !== 'all') ||
                    selectedTerm !== 'all' ||
                    selectedSubjectFilter !== 'all' ||
                    searchQuery) && (
                    <button
                      type="button"
                      onClick={() => {
                        setTestStatusFilter('all');
                        if (!isSingleStudentPortal) setSelectedClassId('all');
                        setSelectedTerm('all');
                        setSelectedSubjectFilter('all');
                        setSearchQuery('');
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B]"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset Filters</span>
                    </button>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      onClick={openCreateClassTestModal}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>New Class Test</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="divide-y divide-[#E5DFD3]">
                {filteredSavedTests.map((test) => {
                  const isExpanded = expandedTestId === test.id;
                  const totalDenominator = Math.max(test.totalStudents, test.gradedStudentsCount, 1);
                  const progressPct = Math.min(
                    100,
                    Math.round((test.gradedStudentsCount / totalDenominator) * 100)
                  );
                  const sectionRoster = bundle.students
                    .filter((s) => s.classId === test.classId)
                    .sort(sortStudentsByRollNo);

                  return (
                    <div key={test.id} className="p-5 space-y-4">
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        <div className="space-y-2 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-base font-semibold text-[#1E293B]">
                              {test.title}
                            </h3>
                            <span
                              className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                                test.testStatus === 'conducted'
                                  ? 'bg-emerald-50 text-[#16A34A] border border-emerald-200'
                                  : test.testStatus === 'partial'
                                  ? 'bg-sky-50 text-sky-800 border border-sky-200'
                                  : 'bg-amber-50 text-amber-800 border border-amber-200'
                              }`}
                            >
                              {test.testStatus === 'conducted'
                                ? 'Conducted'
                                : test.testStatus === 'partial'
                                ? `In Progress (${test.gradedStudentsCount}/${test.totalStudents})`
                                : 'Pending Marks'}
                            </span>
                            <span className="inline-flex items-center rounded-md border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-0.5 text-[11px] font-medium text-[#526071] capitalize">
                              {test.assessmentType}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#526071]">
                            <span className="font-semibold text-[#1E293B]">{test.className}</span>
                            <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                              <Calendar className="w-3.5 h-3.5 text-[#1B4332]" />
                              {test.testDate}
                            </span>
                            <span>{test.term}</span>
                            <span className="font-mono tabular-nums">
                              Total Marks: <strong className="text-[#1E293B]">{test.totalMaxMarks}</strong>
                            </span>
                            <span className="font-mono tabular-nums">
                              Scored:{' '}
                              <strong className="text-[#1E293B]">
                                {test.gradedStudentsCount}/{test.totalStudents}
                              </strong>
                            </span>
                            {test.gradedStudentsCount > 0 && (
                              <>
                                <span className="font-mono tabular-nums">
                                  Mean: <strong className="text-[#1B4332]">{test.averagePct}%</strong>
                                </span>
                                <span className="font-mono tabular-nums">
                                  Pass Rate: <strong className="text-[#16A34A]">{test.passRate}%</strong>
                                </span>
                              </>
                            )}
                          </div>

                          {test.notes && (
                            <p className="text-xs text-[#526071] bg-[#FAF8F4] rounded-lg px-3 py-1.5 inline-block">
                              {test.notes}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                            {test.subjects.map((cfg) => (
                              <span
                                key={cfg.subject}
                                className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-[#1E293B] tabular-nums"
                              >
                                {cfg.subject}{' '}
                                <span className="font-mono text-[#1B4332]">/{cfg.maxScore}</span>
                              </span>
                            ))}
                          </div>

                          <div className="max-w-md space-y-1 pt-0.5">
                            <div className="h-1.5 rounded-full bg-[#F3EFE6] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  test.testStatus === 'conducted'
                                    ? 'bg-[#16A34A]'
                                    : test.testStatus === 'partial'
                                    ? 'bg-sky-600'
                                    : 'bg-amber-400'
                                }`}
                                style={{ width: `${Math.max(test.gradedStudentsCount > 0 ? progressPct : 6, 0)}%` }}
                              />
                            </div>
                            {test.highestStudent && (
                              <div className="flex items-center gap-1.5 text-[11px] text-[#526071] tabular-nums">
                                <Award className="w-3.5 h-3.5 text-[#D97706]" />
                                <span>
                                  Top Scorer: <strong className="text-[#1E293B]">{test.highestStudent.fullName}</strong>{' '}
                                  ({test.highestStudent.obtained}/{test.highestStudent.maxMarks} · {test.highestStudent.percentage}%)
                                </span>
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openConductClassTestModal(test)}
                              className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold whitespace-nowrap min-h-[38px] transition-colors ${
                                test.testStatus === 'conducted'
                                  ? 'border border-[#1B4332] bg-white text-[#1B4332] hover:bg-[#FAF8F4]'
                                  : 'bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4]'
                              }`}
                            >
                              {test.testStatus === 'conducted' ? (
                                <Edit3 className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {test.testStatus === 'conducted'
                                  ? 'Edit Marks'
                                  : test.testStatus === 'partial'
                                  ? 'Resume Conducting'
                                  : 'Conduct / Enter Marks'}
                              </span>
                            </button>
                          )}
                          {!canEdit && !test.isLegacy && onMarkClassTestSeen && (
                            <SeenStatusAction
                              effectiveRole={effectiveRole}
                              targetStudents={
                                isSingleStudentPortal && studentOwnRecord
                                  ? studentOwnRecord.classId === test.classId
                                    ? [studentOwnRecord]
                                    : []
                                  : sectionRoster
                              }
                              seenBy={test.seenBy}
                              onMarkSeen={(studentId) => onMarkClassTestSeen(test.id, studentId)}
                            />
                          )}
                          {canEdit && !test.isLegacy && (
                            <SeenSummaryToggle
                              students={sectionRoster}
                              seenBy={test.seenBy}
                              isOpen={seenTestId === test.id}
                              onToggle={() =>
                                setSeenTestId((prev) => (prev === test.id ? null : test.id))
                              }
                            />
                          )}
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTestId((prev) => (prev === test.id ? null : test.id))
                            }
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px]"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#1B4332]" />
                            <span>{isExpanded ? 'Hide Details' : 'Results'}</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <PdfExportButton
                            compact
                            label={test.gradedStudentsCount === 0 ? 'Blank Sheet PDF' : 'Result PDF'}
                            designerTitle={`${test.title} — ${test.className}`}
                            instituteName={bundle.institute.name}
                            onExport={(designOverride) =>
                              exportClassTestMarksheetPdf({
                                institute: bundle.institute,
                                test,
                                sectionStudents: sectionRoster,
                                blankSheet: test.gradedStudentsCount === 0,
                                designOverride,
                              })
                            }
                          />
                          <button
                            type="button"
                            onClick={() => handleExportSingleTestCsv(test)}
                            className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-2.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px]"
                            title="Export CSV"
                          >
                            <Download className="w-3.5 h-3.5 text-[#526071]" />
                            <span>CSV</span>
                          </button>
                          {canEdit && onDeleteClassTest && (
                            <button
                              type="button"
                              onClick={() =>
                                onDeleteClassTest({
                                  id: test.id,
                                  classId: test.classId,
                                  title: test.title,
                                  deleteGrades: test.totalEntriesCount > 0,
                                })
                              }
                              className="inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-white hover:bg-red-50 hover:border-red-200 p-2 text-[#526071] hover:text-red-700 min-h-[38px] min-w-[38px]"
                              aria-label={`Delete test ${test.title}`}
                              title="Delete Test"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {canEdit && !test.isLegacy && seenTestId === test.id && (
                        <SeenTrackingPanel
                          instituteName={bundle.institute.name}
                          itemLabel={`Class Test: ${test.title}`}
                          students={sectionRoster}
                          seenBy={test.seenBy}
                          onOpenStudent={onOpenStudent}
                        />
                      )}

                      {isExpanded && (
                        <div className="pt-3 border-t border-[#E5DFD3] space-y-4 animate-slide-down">
                          {/* Subject-wise breakdown */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                            {test.subjectSummaries.map((subSum) => (
                              <div
                                key={subSum.subject}
                                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-xs font-semibold text-[#1E293B] truncate">
                                    {subSum.subject}
                                  </span>
                                  <span className="font-mono text-[11px] text-[#526071]">
                                    Max {subSum.maxScore}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between text-[11px] text-[#526071] tabular-nums">
                                  <span>
                                    Mean:{' '}
                                    <strong className="font-mono text-[#1B4332]">
                                      {subSum.gradedCount > 0 ? `${subSum.averagePct}%` : '—'}
                                    </strong>
                                  </span>
                                  <span>
                                    High:{' '}
                                    <strong className="font-mono text-[#1E293B]">
                                      {subSum.highestScore !== null
                                        ? `${subSum.highestScore}/${subSum.maxScore}`
                                        : '—'}
                                    </strong>
                                  </span>
                                </div>
                              </div>
                            ))}
                          </div>

                          {/* Student Results Table */}
                          {test.studentRows.length === 0 ? (
                            <div className="rounded-xl border border-dashed border-[#E5DFD3] bg-[#FAF8F4] p-5 flex flex-wrap items-center justify-between gap-3">
                              <div className="text-xs text-[#526071]">
                                No student marks recorded for <strong>{test.title}</strong> yet ({sectionRoster.length} student{sectionRoster.length === 1 ? '' : 's'} enrolled in {test.className}).
                              </div>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    exportClassTestMarksheetPdf({
                                      institute: bundle.institute,
                                      test,
                                      sectionStudents: sectionRoster,
                                      blankSheet: true,
                                    })
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
                                >
                                  <FileDown className="w-3.5 h-3.5 text-[#1B4332]" />
                                  <span>Print Blank Marksheet</span>
                                </button>
                                {canEdit && (
                                  <button
                                    type="button"
                                    onClick={() => openConductClassTestModal(test)}
                                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                                  >
                                    <Play className="w-3.5 h-3.5" />
                                    <span>Conduct &amp; Enter Marks</span>
                                  </button>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="overflow-x-auto border border-[#E5DFD3] rounded-xl">
                              <table className="w-full text-left border-collapse">
                                <thead>
                                  <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                                    <th className="py-2.5 px-3">Rank</th>
                                    <th className="py-2.5 px-3">Roll</th>
                                    <th className="py-2.5 px-3">Student</th>
                                    {test.subjects.map((cfg) => (
                                      <th key={cfg.subject} className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                        {cfg.subject} (/{cfg.maxScore})
                                      </th>
                                    ))}
                                    <th className="py-2.5 px-3 text-right">Total</th>
                                    <th className="py-2.5 px-3 text-right">%</th>
                                    <th className="py-2.5 px-3 text-right">Grade</th>
                                    <th className="py-2.5 px-3">Remarks</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#E5DFD3] text-xs">
                                  {test.studentRows.map((row, idx) => (
                                    <tr key={row.student.id} className="hover:bg-[#FAF8F4]/70">
                                      <td className="py-2.5 px-3 font-mono font-semibold text-[#1B4332] tabular-nums">
                                        #{idx + 1}
                                      </td>
                                      <td className="py-2.5 px-3 font-mono text-[#526071] tabular-nums">
                                        {row.student.rollNo}
                                      </td>
                                      <td className="py-2.5 px-3 font-semibold text-[#1E293B]">
                                        <button
                                          type="button"
                                          onClick={() => onOpenStudent?.(row.student.id)}
                                          className="hover:text-[#1B4332] hover:underline text-left"
                                        >
                                          {row.student.fullName}
                                        </button>
                                      </td>
                                      {test.subjects.map((cfg) => {
                                        const subScore = row.subjectScores[cfg.subject.toLowerCase()];
                                        return (
                                          <td
                                            key={cfg.subject}
                                            className="py-2.5 px-2.5 text-right font-mono tabular-nums text-[#1E293B]"
                                          >
                                            {subScore ? subScore.score : '—'}
                                          </td>
                                        );
                                      })}
                                      <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-[#1E293B]">
                                        {row.obtained}/{row.maxMarks}
                                      </td>
                                      <td
                                        className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                                          row.passed ? 'text-[#16A34A]' : 'text-red-700'
                                        }`}
                                      >
                                        {row.percentage}%
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-[#1B4332]">
                                        {row.letterGrade}
                                      </td>
                                      <td className="py-2.5 px-3 text-[#526071] max-w-[160px] truncate">
                                        {row.remarks || '—'}
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
            </>
          )}

          {testViewSection === 'standings' && (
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
                        {((!isSingleStudentPortal && selectedClassId !== 'all') || selectedTerm !== 'all' || selectedSubjectFilter !== 'all' || searchQuery) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!isSingleStudentPortal) setSelectedClassId('all');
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
          )}
        </div>
      )}

      {/* SUBTAB 3: Homework Assignments */}
      {subTab === 'homework' && (
        <div key="subtab-homework" className="space-y-4 edunex-tab-enter">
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
                    required
                    value={hwClassId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === '__add_section__' && onQuickAdd) {
                        onQuickAdd('section', {
                          onCreated: (res) => {
                            setHwClassId(res.id);
                            setHwSubject(DEFAULT_SECTION_SUBJECTS[0]);
                          },
                        });
                        return;
                      }
                      setHwClassId(nextId);
                      const nextSubs = getScopedSubjectsForClass(nextId);
                      if (
                        nextSubs.length > 0 &&
                        !nextSubs.some((s) => s.toLowerCase() === hwSubject.toLowerCase())
                      ) {
                        setHwSubject(nextSubs[0]);
                      }
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    {bundle.classes.length === 0 && <option value="">Select Section...</option>}
                    {bundle.classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    {effectiveRole === 'admin' && onQuickAdd && (
                      <option value="__add_section__">+ Add Section...</option>
                    )}
                  </select>
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[#526071]">Subject</label>
                    {hwSubjectCustomMode && hwSubjectOptions.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setHwSubjectCustomMode(false)}
                        className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                      >
                        Choose list
                      </button>
                    )}
                  </div>
                  {hwSubjectOptions.length > 0 && !hwSubjectCustomMode ? (
                    <select
                      value={hwSubjectOptions.includes(hwSubject) ? hwSubject : hwSubject || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__add_subject__') {
                          setHwSubjectCustomMode(true);
                          setHwSubject('');
                          return;
                        }
                        setHwSubject(val);
                      }}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                    >
                      {hwSubjectOptions.map((subName) => (
                        <option key={subName} value={subName}>
                          {subName}
                        </option>
                      ))}
                      {hwSubject && !hwSubjectOptions.includes(hwSubject) && (
                        <option value={hwSubject}>{hwSubject}</option>
                      )}
                      <option value="__add_subject__">+ Add Subject...</option>
                    </select>
                  ) : (
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        required
                        autoFocus={hwSubjectCustomMode}
                        value={hwSubject}
                        onChange={(e) => setHwSubject(e.target.value)}
                        placeholder="Enter new subject"
                        className="flex-1 min-w-0 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                      />
                      {onAddSubjectToSection && hwClassId && (
                        <button
                          type="button"
                          disabled={!hwSubject.trim()}
                          onClick={() => {
                            onAddSubjectToSection(hwClassId, hwSubject.trim());
                            setHwSubjectCustomMode(false);
                          }}
                          className="shrink-0 rounded-xl border border-[#1B4332] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-50"
                        >
                          Save
                        </button>
                      )}
                    </div>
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
                {((!isSingleStudentPortal && selectedClassId !== 'all') || selectedSubjectFilter !== 'all' || searchQuery || hwStatusFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      if (!isSingleStudentPortal) setSelectedClassId('all');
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
          <div className="space-y-4">
            {isSingleStudentPortal && studentOwnRecord && (
              <div className="grid grid-cols-3 gap-3">
                {(() => {
                  const classHw = bundle.homework.filter((h) => effectiveClassId === 'all' || h.classId === effectiveClassId);
                  const submitted = classHw.filter((h) => (h.submissions[studentOwnRecord.id]?.status || 'pending') !== 'pending').length;
                  const pending = classHw.length - submitted;
                  return [
                    { label: 'Assigned', value: classHw.length, tone: 'text-[#1E293B]' },
                    { label: 'Pending', value: pending, tone: 'text-amber-700' },
                    { label: 'Submitted', value: submitted, tone: 'text-[#16A34A]' },
                  ].map((item) => (
                    <div key={item.label} className="bg-white rounded-2xl border border-[#E5DFD3] p-4">
                      <div className="text-[11px] font-medium text-[#526071]">{item.label}</div>
                      <div className={`mt-1 font-mono text-xl font-semibold tabular-nums ${item.tone}`}>
                        {item.value}
                      </div>
                    </div>
                  ));
                })()}
              </div>
            )}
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
                            <SeenSummaryToggle
                              compact
                              students={bundle.students.filter((s) => s.classId === hw.classId)}
                              seenBy={hw.seenBy}
                              isOpen={seenHwId === hw.id}
                              onToggle={() =>
                                setSeenHwId((prev) => (prev === hw.id ? null : hw.id))
                              }
                            />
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

                        {!canEdit && onMarkHomeworkSeen && (
                          <SeenStatusAction
                            compact
                            effectiveRole={effectiveRole}
                            targetStudents={
                              isSingleStudentPortal && studentOwnRecord
                                ? studentOwnRecord.classId === hw.classId
                                  ? [studentOwnRecord]
                                  : []
                                : bundle.students.filter((s) => s.classId === hw.classId)
                            }
                            seenBy={hw.seenBy}
                            onMarkSeen={(studentId) => onMarkHomeworkSeen(hw.id, studentId)}
                          />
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

                    {canEdit && seenHwId === hw.id && (
                      <SeenTrackingPanel
                        instituteName={bundle.institute.name}
                        itemLabel={`Homework: ${hw.title}`}
                        students={bundle.students.filter((s) => s.classId === hw.classId)}
                        seenBy={hw.seenBy}
                        onOpenStudent={onOpenStudent}
                      />
                    )}

                    {canEdit && reviewingHwId === hw.id && (
                      <div className="pt-3 border-t border-[#E5DFD3] space-y-2 animate-slide-down">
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
          </div>
          )}
        </div>
      )}
    </div>
  );
};
