import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpCircle,
  BookOpen,
  Building2,
  Check,
  ChevronRight,
  Copy,
  Edit3,
  GraduationCap,
  Hash,
  KeyRound,
  Plus,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  AdminAccountSummary,
  ClassSection,
  Institute,
  InstituteBundle,
  SessionUser,
  StudentRecord,
  TeacherProfile,
} from '../types/school';
import { AvatarBox } from './AvatarBox';
import { ConfirmActionModal, type ConfirmActionState } from './ConfirmActionModal';
import { FormModal } from './FormModal';
import { StudentPhotoPicker } from './StudentPhotoPicker';
import {
  EMPTY_OPTIONAL_STUDENT_FIELDS,
  OptionalStudentFieldsSection,
  ParentPhoneFirstFields,
  extractOptionalStudentFields,
  type OptionalStudentProfileFields,
} from './StudentOptionalAndParentFields';
import { useSystemBack } from '../hooks/useSystemBack';
import {
  buildParentTempPassword,
  buildStudentTempPassword,
  buildTeacherTempPassword,
} from '../utils/credentials';
import {
  getBloodGroupOptions,
  normalizeBloodGroup,
  DEFAULT_BLOOD_GROUP,
} from '../utils/bloodGroups';
import {
  computeRollNoShifts,
  formatRollNumber,
  getNextSectionRollNo,
  getSectionRollBounds,
  groupStudentsBySection,
  sortStudentsByClassAndRoll,
  sortStudentsByRollNo,
  validateSectionRollNo,
} from '../utils/rollNo';
import {
  DEFAULT_TEACHER_BASE_SALARY,
  getClassDefaultFeeKey,
  getDefaultStudentFeeForClass,
  getSavedDefaultFeeForClass,
  normalizeClassDefaultFees,
  resolveStudentFeePrefill,
} from '../utils/studentFee';
import {
  EARLY_YEARS_CLASS_OPTIONS,
  NUMBERED_CLASS_OPTIONS,
  mergeClassLabels,
  sortClassLabels,
} from '../utils/classLevels';
import { formatCurrency } from '../utils/grading';
import {
  COMMON_SUBJECT_SUGGESTIONS,
  DEFAULT_SECTION_SUBJECTS,
  getAllSectionSubjects,
  getEffectiveSectionSubjects,
  normalizeSubjectList,
} from '../utils/sectionSubjects';
import { exportStudentsDirectoryPdf } from '../services/pdfGenerator';
import { PdfExportButton } from './PdfExportButton';
import { RollNumberOptionsModal, type RollNumberScopeMode } from './RollNumberOptionsModal';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';
import { PromoteModal, type PromoteTab } from './PromoteModal';
import {
  getClassYearLabel,
  getDefaultClassYear,
  type PromotionBatchItem,
} from '../utils/promote';
import {
  generateNextAdmissionNo,
  getGuardianRelationLabel,
  normalizeGuardianRelation,
  type GuardianRelation,
} from '../utils/studentIdentity';
import { getStudentsSetupSummary } from '../utils/studentsEmptyState';

export type MgmtTab = 'classes' | 'students' | 'teachers' | 'admins';

interface CampusManagementModuleProps {
  bundle: InstituteBundle;
  currentUser: SessionUser;
  token: string | null;
  lockedTab?: MgmtTab;
  teacherMode?: boolean;
  allowedClassIds?: string[];
  onSaveClass: (cls: Partial<ClassSection>) => void;
  onDeleteClass: (id: string) => void;
  onSaveStudent: (stu: Partial<StudentRecord>) => void;
  onDeleteStudent: (id: string) => void;
  onSaveTeacher: (
    tch: Partial<TeacherProfile> & { classTeacherSectionIds?: string[] }
  ) => void;
  onDeleteTeacher: (id: string) => void;
  onUpdateInstitute?: (patch: Partial<Institute>) => void;
  onBundleUpdated: (nextBundle: InstituteBundle, newToken?: string) => void;
  onOpenChangePassword?: () => void;
  onOpenStudent?: (studentId: string) => void;
  onOpenTeacher?: (teacherId: string) => void;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
  onPromoteBatch?: (items: PromotionBatchItem[], notice: string) => void;
  pendingEditRequest?: { kind: 'student' | 'teacher'; id: string; nonce: number } | null;
  onPendingEditHandled?: () => void;
}

export const CampusManagementModule: React.FC<CampusManagementModuleProps> = ({
  bundle,
  currentUser,
  token,
  lockedTab,
  teacherMode = false,
  allowedClassIds,
  onSaveClass,
  onDeleteClass,
  onSaveStudent,
  onDeleteStudent,
  onSaveTeacher,
  onDeleteTeacher,
  onUpdateInstitute,
  onBundleUpdated,
  onOpenChangePassword,
  onOpenStudent,
  onOpenTeacher,
  onQuickAdd,
  onPromoteBatch,
  pendingEditRequest,
  onPendingEditHandled,
}) => {
  const [internalTab, setInternalTab] = useState<MgmtTab>('classes');
  const tab: MgmtTab = lockedTab ?? internalTab;
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Drilldown state inside Classes tab
  const [selectedClassGroup, setSelectedClassGroup] = useState<string | null>(null);
  const [managingSectionId, setManagingSectionId] = useState<string | null>(null);

  useSystemBack(!lockedTab && internalTab !== 'classes', () => setInternalTab('classes'), 20);
  useSystemBack(
    tab === 'classes' && Boolean(selectedClassGroup) && !managingSectionId,
    () => setSelectedClassGroup(null),
    30
  );
  useSystemBack(
    tab === 'classes' && Boolean(managingSectionId),
    () => setManagingSectionId(null),
    40
  );

  // Add Class (only Class, separate from Sections) modal state
  const [showAddClassOnlyModal, setShowAddClassOnlyModal] = useState(false);
  const [pendingNewClasses, setPendingNewClasses] = useState<string[]>([]);
  const [manualClassInput, setManualClassInput] = useState('');
  const [rollModalState, setRollModalState] = useState<{
    open: boolean;
    scopeMode: RollNumberScopeMode;
    gradeLevel: string;
    classId: string;
    docType: 'list' | 'slips';
  }>({
    open: false,
    scopeMode: 'all',
    gradeLevel: '',
    classId: '',
    docType: 'list',
  });

  // Section form state
  const [showClassForm, setShowClassForm] = useState(false);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [clsGradeLevel, setClsGradeLevel] = useState('');
  const [clsGradeLocked, setClsGradeLocked] = useState(false);
  const [clsSection, setClsSection] = useState('');
  const [clsName, setClsName] = useState('');
  const [clsNameManual, setClsNameManual] = useState(false);
  const [clsRoom, setClsRoom] = useState('');
  const [clsAcademicYear, setClsAcademicYear] = useState(() => getDefaultClassYear());
  const [clsTeacherId, setClsTeacherId] = useState('');
  const [clsSubjects, setClsSubjects] = useState<string[]>([...DEFAULT_SECTION_SUBJECTS]);
  const [clsSubjectInput, setClsSubjectInput] = useState('');

  // Section Settings & Subjects Pop-Up state
  const [settingsSection, setSettingsSection] = useState<ClassSection | null>(null);
  const [secSetName, setSecSetName] = useState('');
  const [secSetRoom, setSecSetRoom] = useState('');
  const [secSetAcademicYear, setSecSetAcademicYear] = useState(() => getDefaultClassYear());
  const [secSetTeacherId, setSecSetTeacherId] = useState('');
  const [secSetSubjects, setSecSetSubjects] = useState<string[]>([...DEFAULT_SECTION_SUBJECTS]);
  const [secSetSubjectInput, setSecSetSubjectInput] = useState('');

  // Promotion & Bulk Selection state
  const [selectedBulkStudentIds, setSelectedBulkStudentIds] = useState<string[]>([]);
  const [promoteState, setPromoteState] = useState<{
    open: boolean;
    tab: PromoteTab;
    studentIds: string[];
    sectionIds: string[];
    gradeLevels: string[];
  }>({
    open: false,
    tab: 'students',
    studentIds: [],
    sectionIds: [],
    gradeLevels: [],
  });

  const canPromote = !teacherMode && Boolean(onPromoteBatch);
  const openPromoteModal = (params: {
    tab: PromoteTab;
    studentIds?: string[];
    sectionIds?: string[];
    gradeLevels?: string[];
  }) => {
    setPromoteState({
      open: true,
      tab: params.tab,
      studentIds: params.studentIds || [],
      sectionIds: params.sectionIds || [],
      gradeLevels: params.gradeLevels || [],
    });
  };
  const toggleBulkStudent = (studentId: string) => {
    setSelectedBulkStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };
  const toggleAllVisibleStudents = (ids: string[]) => {
    setSelectedBulkStudentIds((prev) => {
      const idSet = new Set(ids);
      const allSelected = ids.length > 0 && ids.every((id) => prev.includes(id));
      if (allSelected) return prev.filter((id) => !idSet.has(id));
      return Array.from(new Set([...prev, ...ids]));
    });
  };

  // Student form state
  const [showStudentForm, setShowStudentForm] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [stuPresetSectionId, setStuPresetSectionId] = useState<string | null>(null);
  const [stuSearch, setStuSearch] = useState('');
  const [stuFilterClassId, setStuFilterClassId] = useState('all');
  const [stuFullName, setStuFullName] = useState('');
  const [stuAdmissionNo, setStuAdmissionNo] = useState('');
  const [stuGradeLevel, setStuGradeLevel] = useState('');
  const [stuClassId, setStuClassId] = useState('');
  const [stuRollNo, setStuRollNo] = useState('01');
  const [stuRollAutoFilled, setStuRollAutoFilled] = useState(false);
  const [stuPhone, setStuPhone] = useState('');
  const [stuGuardianRelation, setStuGuardianRelation] = useState<'parent' | 'guardian'>('parent');
  const [stuGuardianName, setStuGuardianName] = useState('');
  const [stuGuardianPhone, setStuGuardianPhone] = useState('');
  const [stuGuardianEmail, setStuGuardianEmail] = useState('');
  const [stuBloodGroup, setStuBloodGroup] = useState<string>(DEFAULT_BLOOD_GROUP);
  const [stuOptionalFields, setStuOptionalFields] = useState<OptionalStudentProfileFields>(
    EMPTY_OPTIONAL_STUDENT_FIELDS
  );
  const [stuMonthlyFee, setStuMonthlyFee] = useState('');
  const [stuFeeAutoFilled, setStuFeeAutoFilled] = useState(false);
  const [stuFeeSource, setStuFeeSource] = useState<'configured' | 'previous' | 'default' | null>(null);
  const [classDefaultFeeDraft, setClassDefaultFeeDraft] = useState('');
  const [classDefaultFeeSavedBanner, setClassDefaultFeeSavedBanner] = useState<string | null>(null);
  const [stuPhotoUrl, setStuPhotoUrl] = useState('');
  const [stuPhotoKey, setStuPhotoKey] = useState('');
  const [stuLoginEnabled, setStuLoginEnabled] = useState(false);
  const [stuParentLoginEnabled, setStuParentLoginEnabled] = useState(false);
  const [matchedParentPasswordSet, setMatchedParentPasswordSet] = useState(false);

  // Teacher form state
  const [tchSearch, setTchSearch] = useState('');
  const [showTeacherForm, setShowTeacherForm] = useState(false);
  const [editingTeacherId, setEditingTeacherId] = useState<string | null>(null);
  const [tchFullName, setTchFullName] = useState('');
  const [tchEmployeeNo, setTchEmployeeNo] = useState('');
  const [tchPhone, setTchPhone] = useState('');
  const [tchEmail, setTchEmail] = useState('');
  const [tchDepartment, setTchDepartment] = useState('');
  const [tchSubjects, setTchSubjects] = useState<string[]>([]);
  const [tchSubjectInput, setTchSubjectInput] = useState('');
  const [tchClassTeacherSectionIds, setTchClassTeacherSectionIds] = useState<string[]>([]);
  const [tchBaseSalary, setTchBaseSalary] = useState(String(DEFAULT_TEACHER_BASE_SALARY));
  const [tchAllowances, setTchAllowances] = useState('0');
  const [tchDeductions, setTchDeductions] = useState('0');
  const [tchLoginEnabled, setTchLoginEnabled] = useState(false);

  // Admin / Principal form state
  const [showAdminForm, setShowAdminForm] = useState(false);
  const [editingAdminId, setEditingAdminId] = useState<string | null>(null);
  const [admName, setAdmName] = useState('');
  const [admTitle, setAdmTitle] = useState('Vice Principal');
  const [admPhone, setAdmPhone] = useState('');
  const [admEmail, setAdmEmail] = useState('');
  const [admPassword, setAdmPassword] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<
    (ConfirmActionState & { run: () => Promise<void> }) | null
  >(null);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  // --- Class & Section Grouping ---
  const classGroups = useMemo(() => {
    const map = new Map<string, { label: string; sections: ClassSection[] }>();
    for (const rawCatalogLabel of bundle.institute.classCatalog || []) {
      const label = rawCatalogLabel.trim();
      if (!label) continue;
      const key = label.toLowerCase();
      if (!map.has(key)) map.set(key, { label, sections: [] });
    }
    for (const cls of bundle.classes) {
      const label = (cls.gradeLevel || cls.name || 'Class').trim();
      const key = label.toLowerCase();
      const existing = map.get(key);
      if (existing) {
        existing.sections.push(cls);
      } else {
        map.set(key, { label, sections: [cls] });
      }
    }
    return Array.from(map.values())
      .map(({ label, sections }) => ({
        gradeLevel: label,
        sections: [...sections].sort((a, b) => a.section.localeCompare(b.section)),
      }))
      .sort((a, b) => sortClassLabels(a.gradeLevel, b.gradeLevel));
  }, [bundle.classes, bundle.institute.classCatalog]);

  const activeClassGroupObj = useMemo(() => {
    if (!selectedClassGroup) return null;
    const key = selectedClassGroup.trim().toLowerCase();
    return classGroups.find((g) => g.gradeLevel.trim().toLowerCase() === key) || null;
  }, [classGroups, selectedClassGroup]);

  const activeClassSavedFee = useMemo(() => {
    if (!activeClassGroupObj) return null;
    return getSavedDefaultFeeForClass({
      institute: bundle.institute,
      gradeLevel: activeClassGroupObj.gradeLevel,
    });
  }, [activeClassGroupObj, bundle.institute]);

  useEffect(() => {
    if (!activeClassGroupObj) {
      setClassDefaultFeeDraft('');
      setClassDefaultFeeSavedBanner(null);
      return;
    }
    const saved = getSavedDefaultFeeForClass({
      institute: bundle.institute,
      gradeLevel: activeClassGroupObj.gradeLevel,
    });
    setClassDefaultFeeDraft(saved !== null ? String(saved) : '');
    setClassDefaultFeeSavedBanner(null);
  }, [activeClassGroupObj?.gradeLevel, bundle.institute.classDefaultFees]);

  const handleSaveClassDefaultFee = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeClassGroupObj || !onUpdateInstitute) return;
    const key = getClassDefaultFeeKey(activeClassGroupObj.gradeLevel);
    if (!key) return;
    const current = normalizeClassDefaultFees(bundle.institute.classDefaultFees);
    const trimmed = classDefaultFeeDraft.trim();
    if (!trimmed) {
      delete current[key];
      onUpdateInstitute({ classDefaultFees: current });
      setClassDefaultFeeSavedBanner(
        `Cleared custom default fee for ${activeClassGroupObj.gradeLevel}.`
      );
      return;
    }
    const amount = Math.round(Number(trimmed));
    if (!Number.isFinite(amount) || amount <= 0) return;
    current[key] = amount;
    onUpdateInstitute({ classDefaultFees: current });
    setClassDefaultFeeDraft(String(amount));
    setClassDefaultFeeSavedBanner(
      `Saved default monthly fee ${formatCurrency(amount)} for ${activeClassGroupObj.gradeLevel}.`
    );
  };

  const managingSection = useMemo(
    () =>
      managingSectionId
        ? bundle.classes.find((c) => c.id === managingSectionId) || null
        : null,
    [bundle.classes, managingSectionId]
  );

  // --- Add Class Only Handlers ---
  const openAddClassOnlyModal = () => {
    setPendingNewClasses([]);
    setManualClassInput('');
    setShowAddClassOnlyModal(true);
  };

  const togglePendingNewClass = (label: string) => {
    const key = label.trim().toLowerCase();
    if (!key) return;
    setPendingNewClasses((prev) =>
      prev.some((p) => p.toLowerCase() === key)
        ? prev.filter((p) => p.toLowerCase() !== key)
        : [...prev, label.trim()]
    );
  };

  const addManualClassToPending = () => {
    const parts = manualClassInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    setPendingNewClasses((prev) => mergeClassLabels([...prev, ...parts]));
    setManualClassInput('');
  };

  const handleAddClassOnlySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const typedExtras = manualClassInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const additions = mergeClassLabels([...pendingNewClasses, ...typedExtras]);
    if (additions.length === 0) return;

    const existingLabels = classGroups.map((g) => g.gradeLevel);
    const nextCatalog = mergeClassLabels([...existingLabels, ...additions]);
    onUpdateInstitute?.({ classCatalog: nextCatalog });
    setShowAddClassOnlyModal(false);
    setPendingNewClasses([]);
    setManualClassInput('');
    setStatusNotice(
      `Added ${additions.join(', ')}. Open ${additions.length === 1 ? 'it' : 'a class'} to add sections separately.`
    );
  };

  const handleRemoveEmptyClass = (gradeLevel: string) => {
    const key = gradeLevel.trim().toLowerCase();
    const remaining = classGroups
      .filter((g) => g.gradeLevel.trim().toLowerCase() !== key)
      .map((g) => g.gradeLevel);
    onUpdateInstitute?.({ classCatalog: remaining });
  };

  // --- Section Handlers ---
  const openCreateClass = (defaultGradeLevel?: string, lockGrade = true) => {
    setEditingClassId(null);
    setClsGradeLevel(defaultGradeLevel || '');
    setClsGradeLocked(Boolean(defaultGradeLevel) && lockGrade);
    setClsSection('');
    setClsName('');
    setClsNameManual(false);
    setClsRoom('');
    const existingGroupYear = defaultGradeLevel
      ? bundle.classes.find(
          (c) => (c.gradeLevel || '').trim().toLowerCase() === defaultGradeLevel.trim().toLowerCase() && c.academicYear
        )?.academicYear
      : undefined;
    setClsAcademicYear(existingGroupYear || getDefaultClassYear());
    setClsTeacherId('');
    setClsSubjects([...DEFAULT_SECTION_SUBJECTS]);
    setClsSubjectInput('');
    setShowClassForm(true);
  };

  const openEditClass = (cls: ClassSection) => {
    setEditingClassId(cls.id);
    setClsGradeLevel(cls.gradeLevel);
    setClsGradeLocked(false);
    setClsSection(cls.section);
    const autoLabel =
      cls.gradeLevel.trim() && cls.section.trim()
        ? `${cls.gradeLevel.trim()} - ${cls.section.trim()}`
        : '';
    setClsName(cls.name || autoLabel);
    setClsNameManual(Boolean(cls.name.trim()) && cls.name.trim() !== autoLabel);
    setClsRoom(cls.room);
    setClsAcademicYear(cls.academicYear || getDefaultClassYear());
    setClsTeacherId(cls.classTeacherId);
    setClsSubjects(getEffectiveSectionSubjects(cls));
    setClsSubjectInput('');
    setShowClassForm(true);
  };

  const openSectionSettings = (cls: ClassSection) => {
    setSettingsSection(cls);
    setSecSetName(cls.name);
    setSecSetRoom(cls.room);
    setSecSetAcademicYear(cls.academicYear || getDefaultClassYear());
    setSecSetTeacherId(cls.classTeacherId);
    setSecSetSubjects(getEffectiveSectionSubjects(cls));
    setSecSetSubjectInput('');
  };

  const handleSectionSettingsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsSection) return;
    const subjects = normalizeSubjectList([
      ...secSetSubjects,
      ...secSetSubjectInput.split(','),
    ]);
    onSaveClass({
      id: settingsSection.id,
      gradeLevel: settingsSection.gradeLevel,
      section: settingsSection.section,
      name:
        secSetName.trim() || `${settingsSection.gradeLevel} - ${settingsSection.section}`,
      room: secSetRoom.trim(),
      classTeacherId: secSetTeacherId,
      subjects,
      academicYear: secSetAcademicYear.trim() || settingsSection.academicYear || getDefaultClassYear(),
    });
    setSettingsSection(null);
  };

  const quickSubjectSuggestions = useMemo(() => {
    const campusSubjects = bundle.classes.flatMap((c) => c.subjects || []);
    return normalizeSubjectList([...COMMON_SUBJECT_SUGGESTIONS, ...campusSubjects]);
  }, [bundle.classes]);

  const handleClassSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const grade = clsGradeLevel.trim();
    const sec = clsSection.trim();
    if (!grade || !sec) return;
    const name = clsName.trim() || `${grade} - ${sec}`;
    const subjects = normalizeSubjectList([...clsSubjects, ...clsSubjectInput.split(',')]);

    onSaveClass({
      id: editingClassId || undefined,
      gradeLevel: grade,
      section: sec,
      name,
      room: clsRoom.trim(),
      classTeacherId: clsTeacherId,
      subjects,
      academicYear: clsAcademicYear.trim() || getDefaultClassYear(),
    });
    setShowClassForm(false);
  };

  const renderSectionSubjectsEditor = (params: {
    sectionLabel: string;
    subjects: string[];
    onChangeSubjects: React.Dispatch<React.SetStateAction<string[]>>;
    draftInput: string;
    onChangeDraftInput: (val: string) => void;
  }) => {
    const { sectionLabel, subjects, onChangeSubjects, draftInput, onChangeDraftInput } = params;
    const addFromDraft = () => {
      const parts = draftInput
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) return;
      onChangeSubjects((prev) => normalizeSubjectList([...prev, ...parts]));
      onChangeDraftInput('');
    };
    const existingKeys = new Set(subjects.map((s) => s.toLowerCase()));
    const availableSuggestions = quickSubjectSuggestions.filter(
      (s) => !existingKeys.has(s.toLowerCase())
    );

    return (
      <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold text-[#1E293B]">
              Subjects for {sectionLabel} ({subjects.length})
            </span>
            <p className="text-[11px] text-[#526071]">
              Used across Gradebook, Class Tests, Homework, and Timetable for this section only.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onChangeSubjects((prev) =>
                normalizeSubjectList([...DEFAULT_SECTION_SUBJECTS, ...prev])
              )
            }
            className="text-[11px] font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
          >
            Ensure Urdu &amp; English
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {subjects.length === 0 ? (
            <span className="text-xs text-[#526071]">
              No subjects added yet. Add subjects below or click Urdu / English.
            </span>
          ) : (
            subjects.map((sub) => (
              <span
                key={sub}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B4332]/25 bg-white px-2.5 py-1 text-xs font-semibold text-[#1E293B]"
              >
                <span>{sub}</span>
                <button
                  type="button"
                  onClick={() =>
                    onChangeSubjects((prev) =>
                      prev.filter((item) => item.toLowerCase() !== sub.toLowerCase())
                    )
                  }
                  className="text-[#526071] hover:text-red-700 p-0.5 rounded"
                  aria-label={`Remove ${sub}`}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))
          )}
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={draftInput}
            onChange={(e) => onChangeDraftInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                addFromDraft();
              }
            }}
            placeholder="Add subject (e.g. Mathematics, Islamiat)..."
            className="flex-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
          />
          <button
            type="button"
            onClick={addFromDraft}
            className="inline-flex items-center gap-1 rounded-xl border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1B4332] transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add</span>
          </button>
        </div>

        {availableSuggestions.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-[#526071]">Quick-add subjects:</div>
            <div className="flex flex-wrap gap-1.5">
              {availableSuggestions.map((sug) => (
                <button
                  key={sug}
                  type="button"
                  onClick={() =>
                    onChangeSubjects((prev) => normalizeSubjectList([...prev, sug]))
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:border-[#1B4332] hover:text-[#1B4332] px-2.5 py-1 text-xs font-medium text-[#526071] transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>{sug}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  // --- Student Handlers ---
  const allowedClassSet = useMemo(
    () => (allowedClassIds ? new Set(allowedClassIds) : null),
    [allowedClassIds]
  );

  const manageableClasses = useMemo(
    () =>
      allowedClassSet
        ? bundle.classes.filter((c) => allowedClassSet.has(c.id))
        : bundle.classes,
    [bundle.classes, allowedClassSet]
  );

  const studentClassGrades = useMemo(() => {
    if (!teacherMode && !allowedClassSet) {
      return classGroups.map((g) => g.gradeLevel);
    }
    const labels = new Set<string>();
    for (const c of manageableClasses) {
      if (c.gradeLevel) labels.add(c.gradeLevel.trim());
    }
    return Array.from(labels).sort(sortClassLabels);
  }, [classGroups, manageableClasses, teacherMode, allowedClassSet]);

  const studentSectionOptions = useMemo(() => {
    const g = stuGradeLevel.trim().toLowerCase();
    if (!g) return [];
    return manageableClasses.filter(
      (c) => (c.gradeLevel || '').trim().toLowerCase() === g
    );
  }, [manageableClasses, stuGradeLevel]);

  const openCreateStudent = (preselectedClassId?: string) => {
    const targetCls = preselectedClassId
      ? bundle.classes.find((c) => c.id === preselectedClassId)
      : undefined;
    setEditingStudentId(null);
    setStuPresetSectionId(targetCls ? targetCls.id : null);
    setStuFullName('');
    setStuAdmissionNo(generateNextAdmissionNo({ students: bundle.students }));
    setStuGradeLevel(targetCls?.gradeLevel || '');
    setStuClassId(targetCls?.id || '');
    const nextRoll = targetCls
      ? getNextSectionRollNo({ students: bundle.students, classId: targetCls.id })
      : '';
    setStuRollNo(nextRoll);
    setStuRollAutoFilled(Boolean(targetCls));
    setStuPhone('');
    setStuGuardianRelation('parent');
    setStuGuardianName('');
    setStuGuardianPhone('');
    setStuGuardianEmail('');
    setStuBloodGroup(DEFAULT_BLOOD_GROUP);
    setStuOptionalFields(EMPTY_OPTIONAL_STUDENT_FIELDS);
    if (targetCls) {
      const prefilled = resolveStudentFeePrefill({
        students: bundle.students,
        classId: targetCls.id,
        gradeLevel: targetCls.gradeLevel,
        fees: bundle.fees,
        institute: bundle.institute,
        cls: targetCls,
      });
      setStuMonthlyFee(String(prefilled.amount));
      setStuFeeAutoFilled(true);
      setStuFeeSource(prefilled.source);
    } else {
      setStuMonthlyFee('');
      setStuFeeAutoFilled(false);
      setStuFeeSource(null);
    }
    setStuPhotoUrl('');
    setStuPhotoKey('');
    setStuLoginEnabled(false);
    setStuParentLoginEnabled(false);
    setMatchedParentPasswordSet(false);
    setShowStudentForm(true);
  };

  const openEditStudent = (stu: StudentRecord) => {
    const stuCls = bundle.classes.find((c) => c.id === stu.classId);
    setEditingStudentId(stu.id);
    setStuPresetSectionId(null);
    setStuFullName(stu.fullName);
    setStuAdmissionNo(
      stu.admissionNo?.trim() ||
        generateNextAdmissionNo({ students: bundle.students, excludeStudentId: stu.id })
    );
    setStuGradeLevel(stuCls?.gradeLevel || '');
    setStuClassId(stu.classId);
    setStuRollNo(stu.rollNo);
    setStuRollAutoFilled(false);
    setStuPhone(stu.phone || '');
    setStuGuardianRelation(normalizeGuardianRelation(stu.guardianRelation));
    setStuGuardianName(stu.guardianName);
    setStuGuardianPhone(stu.guardianPhone);
    setStuGuardianEmail(stu.guardianEmail);
    setStuBloodGroup(normalizeBloodGroup(stu.bloodGroup));
    setStuOptionalFields(extractOptionalStudentFields(stu));
    const existingFee = Number(stu.monthlyFee);
    if (Number.isFinite(existingFee) && existingFee > 0) {
      setStuMonthlyFee(String(existingFee));
      setStuFeeAutoFilled(false);
      setStuFeeSource(null);
    } else {
      const prefilled = resolveStudentFeePrefill({
        students: bundle.students,
        classId: stu.classId,
        gradeLevel: stuCls?.gradeLevel,
        excludeStudentId: stu.id,
        fees: bundle.fees,
        institute: bundle.institute,
        cls: stuCls,
      });
      setStuMonthlyFee(String(prefilled.amount));
      setStuFeeAutoFilled(true);
      setStuFeeSource(prefilled.source);
    }
    setStuPhotoUrl(stu.photoUrl || '');
    setStuPhotoKey(stu.photoKey || '');
    setStuLoginEnabled(stu.loginEnabled === true);
    setStuParentLoginEnabled(stu.parentLoginEnabled === true);
    const existingParCred = bundle.credentialStatuses?.[`parent:${stu.id}`];
    setMatchedParentPasswordSet(Boolean(existingParCred && !existingParCred.mustChangePassword));
    setShowStudentForm(true);
  };

  const selectedStuClass = bundle.classes.find((c) => c.id === stuClassId) || null;
  const presetStuClass = stuPresetSectionId
    ? bundle.classes.find((c) => c.id === stuPresetSectionId) || null
    : null;
  const previewStuTempPw =
    stuFullName.trim() && (selectedStuClass || stuGradeLevel.trim())
      ? buildStudentTempPassword(
          selectedStuClass?.gradeLevel || stuGradeLevel || 'Grade 10',
          stuRollNo || '01',
          stuFullName
        )
      : '';
  const previewParentTempPw = stuGuardianName.trim()
    ? buildParentTempPassword(
        selectedStuClass?.gradeLevel || 'Grade 10',
        stuRollNo || '01',
        stuGuardianName
      )
    : '';

  const stuRollBounds = useMemo(
    () =>
      getSectionRollBounds({
        students: bundle.students,
        classId: stuClassId,
        excludeStudentId: editingStudentId,
      }),
    [bundle.students, stuClassId, editingStudentId]
  );

  const stuRollValidation = useMemo(
    () =>
      validateSectionRollNo({
        students: bundle.students,
        classId: stuClassId,
        targetRollNo: stuRollNo,
        excludeStudentId: editingStudentId,
      }),
    [bundle.students, stuClassId, stuRollNo, editingStudentId]
  );

  const stuRollShifts = useMemo(() => {
    if (!stuClassId || !stuRollNo.trim() || !stuRollValidation.valid) return [];
    return computeRollNoShifts({
      students: bundle.students,
      classId: stuClassId,
      targetRollNo: stuRollNo,
      excludeStudentId: editingStudentId,
    });
  }, [bundle.students, stuClassId, stuRollNo, editingStudentId, stuRollValidation.valid]);

  const stuNextRollHint = useMemo(() => {
    if (!stuClassId) return 'Select section';
    return stuRollBounds.nextRollNo;
  }, [stuClassId, stuRollBounds.nextRollNo]);

  const handleStudentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stuFullName.trim() || !stuClassId) return;
    if (!stuRollValidation.valid) {
      setStatusNotice(stuRollValidation.error || 'Enter a valid sequential roll number.');
      return;
    }
    const cls = bundle.classes.find((c) => c.id === stuClassId);
    const resolvedAdmissionNo =
      stuAdmissionNo.trim() ||
      generateNextAdmissionNo({
        students: bundle.students,
        excludeStudentId: editingStudentId,
      });
    const relationLabel = getGuardianRelationLabel(stuGuardianRelation);
    onSaveStudent({
      id: editingStudentId || undefined,
      fullName: stuFullName.trim(),
      admissionNo: resolvedAdmissionNo,
      classId: stuClassId,
      section: cls?.section || 'A',
      rollNo: stuRollValidation.normalizedRollNo,
      phone: stuPhone.trim(),
      guardianRelation: stuGuardianRelation,
      guardianName: stuGuardianName.trim() || relationLabel,
      guardianPhone: stuGuardianPhone.trim(),
      guardianEmail: stuGuardianEmail.trim(),
      bloodGroup: normalizeBloodGroup(stuBloodGroup),
      dob: stuOptionalFields.dob.trim() || undefined,
      address: stuOptionalFields.address.trim(),
      cnic: stuOptionalFields.cnic.trim() || undefined,
      caste: stuOptionalFields.caste.trim() || undefined,
      motherTongue: stuOptionalFields.motherTongue.trim() || undefined,
      religion: stuOptionalFields.religion.trim() || undefined,
      gender: stuOptionalFields.gender || undefined,
      nationality: stuOptionalFields.nationality.trim() || undefined,
      birthPlace: stuOptionalFields.birthPlace.trim() || undefined,
      guardianCnic: stuOptionalFields.guardianCnic.trim() || undefined,
      guardianOccupation: stuOptionalFields.guardianOccupation.trim() || undefined,
      guardianEducation: stuOptionalFields.guardianEducation.trim() || undefined,
      guardianCaste: stuOptionalFields.guardianCaste.trim() || undefined,
      guardianMotherTongue: stuOptionalFields.guardianMotherTongue.trim() || undefined,
      guardianAddress: stuOptionalFields.guardianAddress.trim() || undefined,
      monthlyFee: stuMonthlyFee.trim()
        ? Math.max(0, Number(stuMonthlyFee))
        : getSavedDefaultFeeForClass({
            institute: bundle.institute,
            cls,
            gradeLevel: cls?.gradeLevel || stuGradeLevel,
          }) ?? getDefaultStudentFeeForClass(cls?.gradeLevel || stuGradeLevel),
      photoUrl: stuPhotoUrl,
      photoKey: stuPhotoKey,
      ...(!teacherMode
        ? {
            loginEnabled: stuLoginEnabled,
            parentLoginEnabled: stuParentLoginEnabled,
          }
        : {}),
      status: 'active',
    });
    setShowStudentForm(false);
    setStatusNotice(`Saved student "${stuFullName.trim()}".`);
  };

  // --- Teacher Handlers ---
  const openCreateTeacher = () => {
    setEditingTeacherId(null);
    setTchFullName('');
    setTchEmployeeNo('');
    setTchPhone('');
    setTchEmail('');
    setTchDepartment('');
    setTchSubjects([]);
    setTchSubjectInput('');
    setTchClassTeacherSectionIds([]);
    setTchBaseSalary(String(DEFAULT_TEACHER_BASE_SALARY));
    setTchAllowances('0');
    setTchDeductions('0');
    setTchLoginEnabled(false);
    setShowTeacherForm(true);
  };

  const openEditTeacher = (tch: TeacherProfile) => {
    setEditingTeacherId(tch.id);
    setTchFullName(tch.fullName);
    setTchEmployeeNo(tch.employeeNo);
    setTchPhone(tch.phone);
    setTchEmail(tch.email);
    setTchDepartment(tch.department);
    setTchSubjects(normalizeSubjectList(tch.subjects));
    setTchSubjectInput('');
    setTchClassTeacherSectionIds(
      bundle.classes.filter((c) => c.classTeacherId === tch.id).map((c) => c.id)
    );
    setTchBaseSalary(String(tch.baseSalary));
    setTchAllowances(String(tch.allowances));
    setTchDeductions(String(tch.deductions));
    setTchLoginEnabled(tch.loginEnabled === true);
    setShowTeacherForm(true);
  };

  useEffect(() => {
    if (!pendingEditRequest) return;
    if (pendingEditRequest.kind === 'student' && tab === 'students') {
      const target = bundle.students.find((s) => s.id === pendingEditRequest.id);
      if (target) {
        openEditStudent(target);
      }
      onPendingEditHandled?.();
    } else if (pendingEditRequest.kind === 'teacher' && tab === 'teachers') {
      const target = bundle.teachers.find((t) => t.id === pendingEditRequest.id);
      if (target) {
        openEditTeacher(target);
      }
      onPendingEditHandled?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEditRequest?.nonce, tab]);

  const availableTeacherSubjects = useMemo(
    () => getAllSectionSubjects(bundle.classes, tchSubjects),
    [bundle.classes, tchSubjects]
  );

  const editingTeacherCredStatus = editingTeacherId
    ? bundle.credentialStatuses?.[`teacher:${editingTeacherId}`]
    : undefined;
  const hideEditingTeacherTempPw = Boolean(
    editingTeacherCredStatus && !editingTeacherCredStatus.mustChangePassword
  );

  const previewTeacherNetPay = Math.max(
    0,
    Number(tchBaseSalary || 0) + Number(tchAllowances || 0) - Number(tchDeductions || 0)
  );
  const previewTeacherTempPw = tchFullName.trim()
    ? buildTeacherTempPassword(previewTeacherNetPay, tchFullName)
    : '';

  const handleTeacherSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tchFullName.trim() || !tchPhone.trim()) return;
    const teacherId =
      editingTeacherId || `tch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const normalizedSubjects = normalizeSubjectList([
      ...tchSubjects,
      ...tchSubjectInput.split(','),
    ]);
    onSaveTeacher({
      id: teacherId,
      fullName: tchFullName.trim(),
      employeeNo: tchEmployeeNo.trim() || undefined,
      phone: tchPhone.trim(),
      email: tchEmail.trim(),
      department: tchDepartment.trim() || 'Academic Faculty',
      subjects: normalizedSubjects,
      baseSalary: Number(tchBaseSalary) || DEFAULT_TEACHER_BASE_SALARY,
      allowances: Number(tchAllowances || 0),
      deductions: Number(tchDeductions || 0),
      loginEnabled: tchLoginEnabled,
      status: 'active',
      classTeacherSectionIds: tchClassTeacherSectionIds,
    });
    setShowTeacherForm(false);
    setStatusNotice(
      hideEditingTeacherTempPw
        ? `Saved teacher "${tchFullName.trim()}". Phone: ${tchPhone.trim()}.`
        : `Saved teacher "${tchFullName.trim()}". Phone: ${tchPhone.trim()} · Temp password: ${previewTeacherTempPw}`
    );
  };

  // --- Admin Handlers ---
  const openCreateAdmin = () => {
    setEditingAdminId(null);
    setAdmName('');
    setAdmTitle('Vice Principal');
    setAdmPhone('');
    setAdmEmail('');
    setAdmPassword('');
    setShowAdminForm(true);
  };

  const openEditAdmin = (adm: AdminAccountSummary) => {
    setEditingAdminId(adm.id);
    setAdmName(adm.displayName);
    setAdmTitle(adm.title || 'Administrator');
    setAdmPhone(adm.phone || '');
    setAdmEmail(adm.email);
    setAdmPassword('');
    setShowAdminForm(true);
  };

  const executeSaveAdmin = async () => {
    if (!token) return;
    setErrorNotice(null);
    setSavingAdmin(true);
    try {
      const res = await fetch('/api/admin/admins', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: editingAdminId || undefined,
          displayName: admName.trim(),
          title: admTitle.trim(),
          phone: admPhone.trim(),
          email: admEmail.trim(),
          password: admPassword.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not save admin account');
      if (data.bundle) onBundleUpdated(data.bundle, typeof data.token === 'string' ? data.token : undefined);
      setShowAdminForm(false);
      setStatusNotice(`Saved administrator account for "${admName.trim()}".`);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Admin save failed');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleAdminSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    void executeSaveAdmin();
  };

  const handleDeleteAdmin = (adminId: string, name: string) => {
    if (!token) return;
    setConfirmDialog({
      variant: 'delete',
      title: 'Delete Administrator?',
      description: `Remove administrator account "${name}"? They will lose access to this campus immediately.`,
      confirmLabel: 'Delete Admin',
      run: async () => {
        setErrorNotice(null);
        setSavingAdmin(true);
        try {
          const res = await fetch(`/api/admin/admins/${encodeURIComponent(adminId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${token}` },
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Could not remove admin');
          if (data.bundle) onBundleUpdated(data.bundle, typeof data.token === 'string' ? data.token : undefined);
          setStatusNotice(`Removed administrator "${name}".`);
        } catch (err) {
          setErrorNotice(err instanceof Error ? err.message : 'Could not remove admin');
        } finally {
          setSavingAdmin(false);
        }
      },
    });
  };

  const handleResetTempPassword = (
    targetRole: 'student' | 'parent' | 'teacher',
    targetId: string,
    label: string
  ) => {
    if (!token) return;
    setConfirmDialog({
      variant: 'save',
      title: 'Reset Temporary Password?',
      description: `Reset password for ${label} back to their first-time temporary password?`,
      confirmLabel: 'Reset Password',
      run: async () => {
        setErrorNotice(null);
        setSavingAdmin(true);
        try {
          const res = await fetch('/api/admin/reset-temp-password', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ targetRole, targetId }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Reset failed');
          if (data.bundle) onBundleUpdated(data.bundle);
          setStatusNotice(
            `Temporary password reset for ${label}: Phone ${data.phone || 'on file'} · Temp Password: ${data.tempPassword} (must change on next login).`
          );
        } catch (err) {
          setErrorNotice(err instanceof Error ? err.message : 'Password reset failed');
        } finally {
          setSavingAdmin(false);
        }
      },
    });
  };

  const filteredStudents = useMemo(() => {
    const classInfoMap = new Map(
      bundle.classes.map((c) => [c.id, { gradeLevel: c.gradeLevel, section: c.section, name: c.name }])
    );
    return bundle.students
      .filter((s) => {
        if (stuFilterClassId !== 'all' && s.classId !== stuFilterClassId) return false;
        if (
          stuSearch.trim() &&
          !s.fullName.toLowerCase().includes(stuSearch.toLowerCase()) &&
          !s.admissionNo.toLowerCase().includes(stuSearch.toLowerCase()) &&
          !(s.phone || '').includes(stuSearch) &&
          !(s.guardianPhone || '').includes(stuSearch)
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => sortStudentsByClassAndRoll(a, b, classInfoMap));
  }, [bundle.classes, bundle.students, stuFilterClassId, stuSearch]);

  const groupedFilteredStudents = useMemo(
    () => groupStudentsBySection(filteredStudents, bundle.classes),
    [filteredStudents, bundle.classes]
  );

  const studentsSetupSummary = useMemo(
    () =>
      getStudentsSetupSummary({
        classCount: classGroups.length,
        sectionCount: manageableClasses.length,
        teacherCount: bundle.teachers.length,
        studentCount: bundle.students.length,
        teacherMode,
        manageableClassNames: manageableClasses.map((c) => c.name),
      }),
    [
      classGroups.length,
      manageableClasses,
      bundle.teachers.length,
      bundle.students.length,
      teacherMode,
    ]
  );

  const filteredTeachers = useMemo(() => {
    const q = tchSearch.trim().toLowerCase();
    if (!q) return bundle.teachers;
    return bundle.teachers.filter(
      (t) =>
        t.fullName.toLowerCase().includes(q) ||
        (t.employeeNo || '').toLowerCase().includes(q) ||
        (t.department || '').toLowerCase().includes(q) ||
        (t.phone || '').toLowerCase().includes(q) ||
        t.subjects.some((s) => s.toLowerCase().includes(q))
    );
  }, [bundle.teachers, tchSearch]);

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            {teacherMode
              ? `My Assigned Class Roster · ${manageableClasses.map((c) => c.name).join(', ') || 'No class assigned yet'}`
              : `${bundle.institute.instituteType || 'School'} Directory & Accounts`}
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            {teacherMode
              ? 'My Class Students'
              : lockedTab === 'classes'
              ? 'Classes & Sections'
              : lockedTab === 'students'
              ? 'Students & Parents'
              : lockedTab === 'teachers'
              ? 'Teachers & Faculty'
              : lockedTab === 'admins'
              ? 'Administrators'
              : 'Manage Campus'}
          </h1>
        </div>

        {!lockedTab && (
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start">
            {(
              [
                { id: 'classes', label: `Classes (${classGroups.length})`, icon: BookOpen },
                { id: 'students', label: `Students (${bundle.students.length})`, icon: GraduationCap },
                { id: 'teachers', label: `Teachers (${bundle.teachers.length})`, icon: Users },
                { id: 'admins', label: `Admins (${bundle.admins?.length ?? 1})`, icon: ShieldCheck },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setInternalTab(item.id);
                    setStatusNotice(null);
                    setErrorNotice(null);
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                    tab === item.id ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {statusNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3 animate-slide-down">
          <span>{statusNotice}</span>
          <button
            type="button"
            onClick={() => setStatusNotice(null)}
            className="text-emerald-700 font-semibold hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {errorNotice && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 flex items-center justify-between gap-3 animate-slide-down">
          <span>{errorNotice}</span>
          <button
            type="button"
            onClick={() => setErrorNotice(null)}
            className="text-red-700 font-semibold hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: CLASSES -> SECTIONS & SUBJECTS DRILLDOWN */}
      {tab === 'classes' && (
        <div key="tab-classes" className="space-y-5 animate-view-enter">
          {/* LEVEL 1: CLASSES LIST */}
          {!activeClassGroupObj && (
            <div key="classes-list" className="space-y-5 animate-subview-enter">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#526071]">
                  Add Classes first (PG, Class 1–12, or custom), then open a Class to add its Sections, Year, and subjects.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {canPromote && (bundle.classes.length > 0 || bundle.students.length > 0) && (
                    <button
                      type="button"
                      onClick={() => openPromoteModal({ tab: 'classes' })}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/30 bg-white hover:bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1B4332] min-h-[40px]"
                    >
                      <ArrowUpCircle className="w-4 h-4" />
                      <span>Promote</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openAddClassOnlyModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Class</span>
                  </button>
                </div>
              </div>

              {classGroups.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-3">
                  <BookOpen className="w-7 h-7 text-[#526071] mx-auto" />
                  <p className="text-sm font-semibold text-[#1E293B]">
                    No classes added yet
                  </p>
                  <p className="text-xs text-[#526071]">
                    Add PG, numbered classes (Class 1 – Class 12), or custom class names, then open each class to add sections.
                  </p>
                  <button
                    type="button"
                    onClick={openAddClassOnlyModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Class</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {classGroups.map(({ gradeLevel, sections }) => {
                    const secIds = new Set(sections.map((s) => s.id));
                    const totalStudents = bundle.students.filter((s) =>
                      secIds.has(s.classId)
                    ).length;
                    const groupSubjects = normalizeSubjectList(
                      sections.flatMap((sec) => getEffectiveSectionSubjects(sec))
                    );

                    const yearLabel = getClassYearLabel(sections);

                    return (
                      <div
                        key={gradeLevel}
                        className="bg-white rounded-2xl border border-[#E5DFD3] hover:border-[#1B4332]/50 card-interactive p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="font-mono text-[11px] font-semibold text-[#1B4332]">
                                {sections.length}{' '}
                                {sections.length === 1 ? 'Section' : 'Sections'}
                                {yearLabel ? ` · ${yearLabel}` : ''}
                              </span>
                              <h3 className="font-display text-xl font-semibold text-[#1E293B] mt-0.5">
                                {gradeLevel}
                              </h3>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {canPromote && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPromoteModal({
                                      tab: 'classes',
                                      gradeLevels: [gradeLevel],
                                    })
                                  }
                                  className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                  title={`Promote ${gradeLevel}`}
                                  aria-label={`Promote ${gradeLevel}`}
                                >
                                  <ArrowUpCircle className="w-4 h-4" />
                                </button>
                              )}
                              {sections.length === 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveEmptyClass(gradeLevel)}
                                  className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                                  title={`Remove empty class ${gradeLevel}`}
                                  aria-label={`Remove empty class ${gradeLevel}`}
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedClassGroup(gradeLevel);
                                  setManagingSectionId(null);
                                }}
                                className="inline-flex items-center gap-1 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                              >
                                <span>Open</span>
                                <ChevronRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="text-xs font-mono text-[#526071] truncate">
                            {sections.length > 0
                              ? sections.map((sec) => `Sec ${sec.section}`).join(' · ')
                              : 'No sections yet — open to add sections'}
                          </div>

                          <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E5DFD3] text-xs text-[#526071]">
                            <div>
                              Students:{' '}
                              <strong className="font-mono text-[#1E293B]">
                                {totalStudents}
                              </strong>
                            </div>
                            <div>
                              Subjects:{' '}
                              <strong className="font-mono text-[#1B4332]">
                                {groupSubjects.length}
                              </strong>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* LEVEL 2: OPENED CLASS -> SECTIONS + SUBJECTS */}
          {activeClassGroupObj && !managingSection && (
            <div
              key={`class-${activeClassGroupObj.gradeLevel}`}
              className="space-y-5 animate-view-enter"
            >
              <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedClassGroup(null);
                        setManagingSectionId(null);
                      }}
                      className="inline-flex items-center gap-1 font-semibold text-[#1B4332] hover:underline"
                    >
                      <ArrowLeft className="w-3.5 h-3.5" />
                      <span>All Classes</span>
                    </button>
                    <span className="text-[#526071]" aria-hidden="true">/</span>
                    <span className="font-medium text-[#1E293B]">{activeClassGroupObj.gradeLevel}</span>
                  </nav>
                  <h2 className="font-display text-2xl font-semibold text-[#1E293B]">
                    {activeClassGroupObj.gradeLevel}
                  </h2>
                  <p className="text-xs text-[#526071]">
                    {activeClassGroupObj.sections.length}{' '}
                    {activeClassGroupObj.sections.length === 1 ? 'Section' : 'Sections'} ·
                    Add sections separately and customize subjects in each section&apos;s Settings.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canPromote && (
                    <button
                      type="button"
                      onClick={() =>
                        openPromoteModal({
                          tab: activeClassGroupObj.sections.length > 0 ? 'sections' : 'classes',
                          sectionIds: activeClassGroupObj.sections.map((s) => s.id),
                          gradeLevels: [activeClassGroupObj.gradeLevel],
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/30 bg-white hover:bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1B4332] min-h-[38px]"
                    >
                      <ArrowUpCircle className="w-4 h-4" />
                      <span>Promote Class</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setRollModalState({
                        open: true,
                        scopeMode: 'grade',
                        gradeLevel: activeClassGroupObj.gradeLevel,
                        classId: '',
                        docType: 'list',
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px]"
                  >
                    <Hash className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Roll Numbers</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openCreateClass(activeClassGroupObj.gradeLevel)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[38px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Section</span>
                  </button>
                </div>
              </div>

              {onUpdateInstitute && !teacherMode && (
                <form
                  onSubmit={handleSaveClassDefaultFee}
                  className="bg-white rounded-2xl border border-[#E5DFD3] px-5 py-4 flex flex-col sm:flex-row sm:items-end justify-between gap-4"
                >
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <label
                        htmlFor="class-default-fee-input"
                        className="text-sm font-semibold text-[#1E293B]"
                      >
                        Default Monthly Fee ({activeClassGroupObj.gradeLevel})
                      </label>
                      <span className="text-xs font-mono text-[#1B4332] font-semibold">
                        {activeClassSavedFee !== null
                          ? `Saved: ${formatCurrency(activeClassSavedFee)}`
                          : `Tier fallback: ${formatCurrency(getDefaultStudentFeeForClass(activeClassGroupObj.gradeLevel))}`}
                      </span>
                    </div>
                    <p className="text-xs text-[#526071]">
                      Auto-filled whenever new students are enrolled into {activeClassGroupObj.gradeLevel}.
                    </p>
                    {classDefaultFeeSavedBanner && (
                      <p className="text-xs font-medium text-[#16A34A] flex items-center gap-1 pt-0.5">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{classDefaultFeeSavedBanner}</span>
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <div className="relative">
                      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-mono text-[#526071]">
                        Rs
                      </span>
                      <input
                        id="class-default-fee-input"
                        type="number"
                        min={0}
                        step={1}
                        value={classDefaultFeeDraft}
                        onChange={(e) => {
                          setClassDefaultFeeDraft(e.target.value);
                          setClassDefaultFeeSavedBanner(null);
                        }}
                        placeholder={String(
                          getDefaultStudentFeeForClass(activeClassGroupObj.gradeLevel)
                        )}
                        className="w-36 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-9 pr-3 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[38px]"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Save Default Fee</span>
                    </button>
                  </div>
                </form>
              )}

              {activeClassGroupObj.sections.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-3">
                  <BookOpen className="w-7 h-7 text-[#526071] mx-auto" />
                  <p className="text-sm font-semibold text-[#1E293B]">
                    No sections added in {activeClassGroupObj.gradeLevel} yet
                  </p>
                  <p className="text-xs text-[#526071]">
                    Add a section (e.g., Section A, Section B) to assign a room, class teacher, subjects, and enroll students.
                  </p>
                  <button
                    type="button"
                    onClick={() => openCreateClass(activeClassGroupObj.gradeLevel)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add First Section</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {activeClassGroupObj.sections.map((cls) => {
                    const teacher = bundle.teachers.find((t) => t.id === cls.classTeacherId);
                    const studentCount = bundle.students.filter(
                      (s) => s.classId === cls.id
                    ).length;
                    const displaySubjects = getEffectiveSectionSubjects(cls);

                    return (
                      <div
                        key={cls.id}
                        className="bg-white rounded-2xl border border-[#E5DFD3] card-interactive p-5 flex flex-col justify-between gap-4"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="font-mono text-[11px] text-[#1B4332] font-semibold">
                                {cls.gradeLevel} · Sec {cls.section}
                                {cls.academicYear ? ` · ${cls.academicYear}` : ''}
                              </span>
                              <h3 className="font-display text-lg font-semibold text-[#1E293B] mt-0.5">
                                {cls.name}
                              </h3>
                            </div>
                            <div className="flex items-center gap-1">
                              {canPromote && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    openPromoteModal({ tab: 'sections', sectionIds: [cls.id] })
                                  }
                                  className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                  title="Promote / Move section"
                                >
                                  <ArrowUpCircle className="w-4 h-4" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openEditClass(cls)}
                                className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                title="Edit section"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteClass(cls.id)}
                                className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                                title="Delete section"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>

                          <div className="mt-3 space-y-1.5 text-xs text-[#526071]">
                            <div>
                              Room: <strong className="text-[#1E293B]">{cls.room || '—'}</strong> ·{' '}
                              <strong className="text-[#1E293B]">{studentCount}</strong> students
                              {cls.academicYear ? (
                                <>
                                  {' · '}Year:{' '}
                                  <strong className="font-mono text-[#1E293B]">
                                    {cls.academicYear}
                                  </strong>
                                </>
                              ) : null}
                            </div>
                            <div>
                              Class Incharge:{' '}
                              <strong className="text-[#1E293B]">
                                {teacher?.fullName || 'Not assigned'}
                              </strong>
                            </div>
                            <div className="pt-1 text-[11px] leading-relaxed">
                              Subjects ({displaySubjects.length}):{' '}
                              <strong className="text-[#1E293B]">
                                {displaySubjects.join(', ')}
                              </strong>
                            </div>
                          </div>
                        </div>

                        <div className="pt-3 border-t border-[#E5DFD3] flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setManagingSectionId(cls.id)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-2 text-xs font-semibold text-[#FAF8F4]"
                          >
                            <Users className="w-3.5 h-3.5" />
                            <span>Students ({studentCount})</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openCreateStudent(cls.id)}
                            className="inline-flex items-center justify-center gap-1 rounded-xl border border-[#1B4332]/30 bg-white hover:bg-[#FAF8F4] px-3 py-2 text-xs font-semibold text-[#1B4332]"
                            title={`Add student directly to ${cls.name}`}
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Student</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openSectionSettings(cls)}
                            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1E293B]"
                            title="Section Settings & Subjects"
                          >
                            <Settings className="w-3.5 h-3.5 text-[#1B4332]" />
                            <span>Settings</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* LEVEL 3: SECTION -> MANAGE STUDENTS ROSTER */}
          {activeClassGroupObj && managingSection && (
            <div
              key={`section-${managingSection.id}`}
              className="space-y-5 animate-view-enter"
            >
              <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1.5">
                  <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs flex-wrap">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedClassGroup(null);
                        setManagingSectionId(null);
                      }}
                      className="font-semibold text-[#1B4332] hover:underline"
                    >
                      All Classes
                    </button>
                    <span className="text-[#526071]" aria-hidden="true">/</span>
                    <button
                      type="button"
                      onClick={() => setManagingSectionId(null)}
                      className="font-semibold text-[#1B4332] hover:underline"
                    >
                      {activeClassGroupObj.gradeLevel}
                    </button>
                    <span className="text-[#526071]" aria-hidden="true">/</span>
                    <span className="font-medium text-[#1E293B]">Sec {managingSection.section}</span>
                  </nav>
                  <h2 className="font-display text-2xl font-semibold text-[#1E293B]">
                    {managingSection.name} · Student Roster
                  </h2>
                  <p className="text-xs text-[#526071]">
                    {managingSection.room
                      ? /^room\b/i.test(managingSection.room.trim())
                        ? managingSection.room.trim()
                        : `Room ${managingSection.room}`
                      : 'Room —'}{' '}
                    ·{' '}
                    {bundle.students.filter((s) => s.classId === managingSection.id).length}{' '}
                    enrolled · Edit student details or move between Classes & Sections.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {canPromote && (
                    <button
                      type="button"
                      onClick={() => {
                        const sectionStuIds = bundle.students
                          .filter((s) => s.classId === managingSection.id)
                          .map((s) => s.id);
                        openPromoteModal({
                          tab: sectionStuIds.length > 0 ? 'students' : 'sections',
                          studentIds: sectionStuIds,
                          sectionIds: [managingSection.id],
                        });
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/30 bg-white hover:bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1B4332] min-h-[38px]"
                    >
                      <ArrowUpCircle className="w-3.5 h-3.5" />
                      <span>Promote Section</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      setRollModalState({
                        open: true,
                        scopeMode: 'section',
                        gradeLevel: managingSection.gradeLevel,
                        classId: managingSection.id,
                        docType: 'list',
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px]"
                  >
                    <Hash className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Roll Numbers</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openSectionSettings(managingSection)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px]"
                  >
                    <Settings className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Section Settings</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => openCreateStudent(managingSection.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[38px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Student to Sec {managingSection.section}</span>
                  </button>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                        <th className="py-3 px-4">Student</th>
                        <th className="py-3 px-4">Roll No</th>
                        <th className="py-3 px-4">Student Login</th>
                        <th className="py-3 px-4">Parent / Guardian</th>
                        <th className="py-3 px-4 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5DFD3] text-sm">
                      {bundle.students.filter((s) => s.classId === managingSection.id).length ===
                      0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-xs text-[#526071]">
                            No students enrolled in {managingSection.name} yet. Click &ldquo;Add
                            Student to Sec {managingSection.section}&rdquo; above to enroll.
                          </td>
                        </tr>
                      ) : (
                        bundle.students
                          .filter((s) => s.classId === managingSection.id)
                          .sort(sortStudentsByRollNo)
                          .map((stu) => {
                            const stuStatus = bundle.credentialStatuses?.[`student:${stu.id}`];
                            const stuTemp = buildStudentTempPassword(
                              managingSection.gradeLevel || stu.section,
                              stu.rollNo,
                              stu.fullName
                            );
                            return (
                              <tr key={stu.id} className="hover:bg-[#FAF8F4]/70">
                                <td className="py-3.5 px-4">
                                  <button
                                    type="button"
                                    onClick={() => onOpenStudent?.(stu.id)}
                                    className="flex items-center gap-2.5 text-left group w-full"
                                  >
                                    <AvatarBox
                                      name={stu.fullName}
                                      src={stu.photoUrl}
                                      r2Key={stu.photoKey}
                                      token={token}
                                      sizeClass="w-8 h-8"
                                      roundedClass="rounded-lg"
                                    />
                                    <div className="min-w-0">
                                      <div className="font-semibold text-[#1E293B] group-hover:text-[#1B4332] group-hover:underline">
                                        {stu.fullName}
                                      </div>
                                      <div className="font-mono text-xs text-[#526071]">
                                        {stu.admissionNo}
                                      </div>
                                    </div>
                                  </button>
                                </td>
                                <td className="py-3.5 px-4 font-mono text-xs font-semibold text-[#1E293B]">
                                  {stu.rollNo}
                                </td>
                                <td className="py-3.5 px-4 text-xs space-y-1">
                                  <div className="font-mono text-[#1E293B]">
                                    {stu.phone || stu.guardianPhone || 'No phone'}
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    {stuStatus && !stuStatus.mustChangePassword ? (
                                      <span className="font-mono text-emerald-700 font-medium">
                                        Password set
                                      </span>
                                    ) : (
                                      <>
                                        <span className="font-mono text-amber-800">
                                          Temp: {stuTemp}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => copyText(`rs-${stu.id}`, stuTemp)}
                                          className="p-1 text-[#526071] hover:text-[#1B4332]"
                                          title="Copy temp password"
                                        >
                                          {copiedKey === `rs-${stu.id}` ? (
                                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                          ) : (
                                            <Copy className="w-3.5 h-3.5" />
                                          )}
                                        </button>
                                      </>
                                    )}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-xs">
                                  <div className="font-medium text-[#1E293B]">
                                    <span className="text-[11px] font-normal text-[#526071]">
                                      {getGuardianRelationLabel(stu)}:{' '}
                                    </span>
                                    {stu.guardianName || '—'}
                                  </div>
                                  <div className="font-mono text-[#526071]">
                                    {stu.guardianPhone || 'No phone'}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => openEditStudent(stu)}
                                    className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                    title="Edit student & Class/Section"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onDeleteStudent(stu.id)}
                                    className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                                    title="Remove student"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ADD CLASS ONLY MODAL (PG / Numbered Classes 1–12 / Manual Entry) */}
      <FormModal
        open={showAddClassOnlyModal}
        onClose={() => setShowAddClassOnlyModal(false)}
        title="Add Class"
        subtitle="Add classes only. Open any added class afterward to create its sections."
        size="lg"
      >
        <form onSubmit={handleAddClassOnlySubmit} className="space-y-5">
          {/* PG & Early Years */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#1E293B]">
              Early Years / PG Options
            </label>
            <div className="flex flex-wrap gap-2">
              {EARLY_YEARS_CLASS_OPTIONS.map((label) => {
                const exists = classGroups.some(
                  (g) => g.gradeLevel.toLowerCase() === label.toLowerCase()
                );
                const selected = pendingNewClasses.some(
                  (p) => p.toLowerCase() === label.toLowerCase()
                );
                return (
                  <button
                    key={label}
                    type="button"
                    disabled={exists}
                    onClick={() => togglePendingNewClass(label)}
                    className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold transition-colors ${
                      exists
                        ? 'border-[#E5DFD3] bg-[#F3EFE6] text-[#526071] opacity-60 cursor-not-allowed'
                        : selected
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : 'border-[#E5DFD3] bg-white hover:border-[#1B4332] text-[#1E293B]'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5" />}
                    <span>{label}</span>
                    {exists && <span className="text-[10px]">(Added)</span>}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Numbered Classes 1 to 12 */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#1E293B]">
              Add by Class Number (1 – 12)
            </label>
            <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
              {NUMBERED_CLASS_OPTIONS.map((label) => {
                const exists = classGroups.some(
                  (g) => g.gradeLevel.toLowerCase() === label.toLowerCase()
                );
                const selected = pendingNewClasses.some(
                  (p) => p.toLowerCase() === label.toLowerCase()
                );
                return (
                  <button
                    key={label}
                    type="button"
                    disabled={exists}
                    onClick={() => togglePendingNewClass(label)}
                    className={`inline-flex items-center justify-center gap-1 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      exists
                        ? 'border-[#E5DFD3] bg-[#F3EFE6] text-[#526071] opacity-60 cursor-not-allowed'
                        : selected
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : 'border-[#E5DFD3] bg-white hover:border-[#1B4332] text-[#1E293B]'
                    }`}
                  >
                    {selected && <Check className="w-3.5 h-3.5" />}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Add Manually */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-[#1E293B]">
              Add Class Manually
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                value={manualClassInput}
                onChange={(e) => setManualClassInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addManualClassToPending();
                  }
                }}
                placeholder="e.g., O-Levels, Matric Part 1, Hifz..."
                className="flex-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
              />
              <button
                type="button"
                onClick={addManualClassToPending}
                className="inline-flex items-center gap-1 rounded-xl border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1B4332] transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {pendingNewClasses.length > 0 && (
            <div className="rounded-xl border border-[#E5DFD3] bg-white p-3 space-y-2">
              <div className="text-[11px] font-medium text-[#526071]">
                Classes to create ({pendingNewClasses.length}):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {pendingNewClasses.map((clsLabel) => (
                  <span
                    key={clsLabel}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#1B4332]/25 bg-[#FAF8F4] px-2.5 py-1 text-xs font-semibold text-[#1B4332]"
                  >
                    <span>{clsLabel}</span>
                    <button
                      type="button"
                      onClick={() => togglePendingNewClass(clsLabel)}
                      className="text-[#526071] hover:text-red-700"
                      aria-label={`Remove ${clsLabel}`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setShowAddClassOnlyModal(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={pendingNewClasses.length === 0 && !manualClassInput.trim()}
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 text-xs font-semibold text-[#FAF8F4]"
            >
              {pendingNewClasses.length > 1
                ? `Add ${pendingNewClasses.length} Classes`
                : 'Add Class'}
            </button>
          </div>
        </form>
      </FormModal>

      {/* SECTION CREATE & EDIT MODAL */}
      <FormModal
        open={showClassForm}
        onClose={() => setShowClassForm(false)}
        title={
          editingClassId
            ? `Edit Section · ${clsGradeLevel}`
            : clsGradeLocked
            ? `Add Section · ${clsGradeLevel}`
            : 'Add Section'
        }
        subtitle="Urdu and English are prefilled for each section. Add or edit subjects separately per section."
        size="lg"
      >
        <form onSubmit={handleClassSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Class
              </label>
              {clsGradeLocked && !editingClassId ? (
                <div className="w-full rounded-xl border border-[#E5DFD3] bg-[#F3EFE6]/60 px-3 py-2 text-sm font-semibold text-[#1E293B]">
                  {clsGradeLevel}
                </div>
              ) : (
                <select
                  required
                  value={clsGradeLevel}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__add_class__') {
                      if (onQuickAdd) {
                        onQuickAdd('class', {
                          onCreated: (res) => {
                            const nextGrade = res.gradeLevel || res.label;
                            setClsGradeLevel(nextGrade);
                            if (!clsNameManual) {
                              const g = nextGrade.trim();
                              const s = clsSection.trim();
                              setClsName(g && s ? `${g} - ${s}` : '');
                            }
                          },
                        });
                      } else {
                        setPendingNewClasses([]);
                        setManualClassInput('');
                        setShowAddClassOnlyModal(true);
                      }
                      return;
                    }
                    setClsGradeLevel(val);
                    if (!clsNameManual) {
                      const g = val.trim();
                      const s = clsSection.trim();
                      setClsName(g && s ? `${g} - ${s}` : '');
                    }
                  }}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select Class...</option>
                  {studentClassGrades.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                  {clsGradeLevel &&
                    !studentClassGrades.some(
                      (g) => g.toLowerCase() === clsGradeLevel.trim().toLowerCase()
                    ) && <option value={clsGradeLevel}>{clsGradeLevel}</option>}
                  <option value="__add_class__">+ Add Class...</option>
                </select>
              )}
              {!clsGradeLocked && studentClassGrades.length === 0 && !clsGradeLevel && (
                <button
                  type="button"
                  onClick={() => {
                    if (onQuickAdd) {
                      onQuickAdd('class', {
                        onCreated: (res) => {
                          const nextGrade = res.gradeLevel || res.label;
                          setClsGradeLevel(nextGrade);
                          if (!clsNameManual && clsSection.trim()) {
                            setClsName(`${nextGrade.trim()} - ${clsSection.trim()}`);
                          }
                        },
                      });
                    } else {
                      openAddClassOnlyModal();
                    }
                  }}
                  className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[#1B4332] hover:underline"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>No classes yet — add your first Class</span>
                </button>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Section</label>
              <input
                type="text"
                required
                value={clsSection}
                onChange={(e) => {
                  const nextSec = e.target.value;
                  setClsSection(nextSec);
                  if (!clsNameManual) {
                    const g = clsGradeLevel.trim();
                    const s = nextSec.trim();
                    setClsName(g && s ? `${g} - ${s}` : '');
                  }
                }}
                placeholder="FSc"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Section Display (Class - Section)
              </label>
              <input
                type="text"
                value={clsName}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setClsName(nextName);
                  const autoLabel =
                    clsGradeLevel.trim() && clsSection.trim()
                      ? `${clsGradeLevel.trim()} - ${clsSection.trim()}`
                      : '';
                  setClsNameManual(Boolean(nextName.trim()) && nextName.trim() !== autoLabel);
                }}
                placeholder={
                  clsGradeLevel.trim() && clsSection.trim()
                    ? `${clsGradeLevel.trim()} - ${clsSection.trim()}`
                    : 'Class 11 - FSc'
                }
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Room</label>
              <input
                type="text"
                value={clsRoom}
                onChange={(e) => setClsRoom(e.target.value)}
                placeholder="Hall B-204"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Year</label>
              <input
                type="text"
                value={clsAcademicYear}
                onChange={(e) => setClsAcademicYear(e.target.value)}
                placeholder="e.g. 2026–2027"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">
              Class Incharge
            </label>
            <select
              value={clsTeacherId}
              onChange={(e) => {
                const val = e.target.value;
                if (val === '__add_teacher__' && onQuickAdd) {
                  onQuickAdd('teacher', {
                    onCreated: (res) => setClsTeacherId(res.id),
                  });
                  return;
                }
                setClsTeacherId(val);
              }}
              className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
            >
              <option value="">Unassigned</option>
              {bundle.teachers.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fullName} ({t.department})
                </option>
              ))}
              {onQuickAdd && <option value="__add_teacher__">+ Add Teacher...</option>}
            </select>
          </div>

          {renderSectionSubjectsEditor({
            sectionLabel:
              clsName.trim() ||
              (clsGradeLevel.trim() && clsSection.trim()
                ? `${clsGradeLevel.trim()} - ${clsSection.trim()}`
                : 'this section'),
            subjects: clsSubjects,
            onChangeSubjects: setClsSubjects,
            draftInput: clsSubjectInput,
            onChangeDraftInput: setClsSubjectInput,
          })}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setShowClassForm(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
            >
              {editingClassId ? 'Save Section' : 'Add Section'}
            </button>
          </div>
        </form>
      </FormModal>

      {/* SECTION SETTINGS & SUBJECTS POP-UP MODAL */}
      <FormModal
        open={Boolean(settingsSection)}
        onClose={() => setSettingsSection(null)}
        title={`Section Settings · ${settingsSection?.name || ''}`}
        subtitle="Edit subjects separately for this section, along with room and class teacher."
        size="lg"
      >
        <form onSubmit={handleSectionSettingsSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Section Title</label>
              <input
                type="text"
                required
                value={secSetName}
                onChange={(e) => setSecSetName(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Room</label>
              <input
                type="text"
                value={secSetRoom}
                onChange={(e) => setSecSetRoom(e.target.value)}
                placeholder="Hall B-204"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Year</label>
              <input
                type="text"
                value={secSetAcademicYear}
                onChange={(e) => setSecSetAcademicYear(e.target.value)}
                placeholder="e.g. 2026–2027"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Class Incharge</label>
              <select
                value={secSetTeacherId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__add_teacher__' && onQuickAdd) {
                    onQuickAdd('teacher', {
                      onCreated: (res) => setSecSetTeacherId(res.id),
                    });
                    return;
                  }
                  setSecSetTeacherId(val);
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                <option value="">Unassigned</option>
                {bundle.teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
                {onQuickAdd && <option value="__add_teacher__">+ Add Teacher...</option>}
              </select>
            </div>
          </div>

          {renderSectionSubjectsEditor({
            sectionLabel: settingsSection?.name || 'this section',
            subjects: secSetSubjects,
            onChangeSubjects: setSecSetSubjects,
            draftInput: secSetSubjectInput,
            onChangeDraftInput: setSecSetSubjectInput,
          })}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setSettingsSection(null)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4]"
            >
              Save Section Settings
            </button>
          </div>
        </form>
      </FormModal>

      {/* TAB 2: STUDENTS & PARENTS */}
      {tab === 'students' && (
        <div key="tab-students" className="space-y-5 animate-view-enter">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-[#526071] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={stuSearch}
                  onChange={(e) => setStuSearch(e.target.value)}
                  placeholder="Search name, ID, or phone..."
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white pl-8 pr-8 py-2 text-sm"
                />
                {stuSearch && (
                  <button
                    type="button"
                    onClick={() => setStuSearch('')}
                    aria-label="Clear student search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#526071] hover:text-[#1E293B]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={stuFilterClassId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__add_section__' && onQuickAdd) {
                    onQuickAdd('section', {
                      onCreated: (res) => setStuFilterClassId(res.id),
                    });
                    return;
                  }
                  setStuFilterClassId(val);
                }}
                className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                <option value="all">{teacherMode ? 'All My Classes' : 'All Classes'}</option>
                {manageableClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {!teacherMode && onQuickAdd && (
                  <option value="__add_section__">+ Add Section...</option>
                )}
              </select>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {canPromote && (
                <button
                  type="button"
                  onClick={() =>
                    openPromoteModal({
                      tab: 'students',
                      studentIds:
                        selectedBulkStudentIds.length > 0
                          ? selectedBulkStudentIds
                          : stuFilterClassId !== 'all'
                          ? filteredStudents.map((s) => s.id)
                          : [],
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#1B4332]/30 bg-white hover:bg-[#FAF8F4] px-3.5 py-2 text-xs font-semibold text-[#1B4332] min-h-[40px]"
                >
                  <ArrowUpCircle className="w-4 h-4" />
                  <span>
                    {selectedBulkStudentIds.length > 0
                      ? `Promote (${selectedBulkStudentIds.length})`
                      : 'Promote'}
                  </span>
                </button>
              )}
              <button
                type="button"
                disabled={bundle.students.length === 0}
                onClick={() =>
                  setRollModalState({
                    open: true,
                    scopeMode: stuFilterClassId !== 'all' ? 'section' : 'all',
                    gradeLevel:
                      stuFilterClassId !== 'all'
                        ? bundle.classes.find((c) => c.id === stuFilterClassId)?.gradeLevel || ''
                        : '',
                    classId: stuFilterClassId !== 'all' ? stuFilterClassId : '',
                    docType: 'list',
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[40px]"
              >
                <Hash className="w-3.5 h-3.5 text-[#1B4332]" />
                <span>Roll Numbers PDF</span>
              </button>
              <PdfExportButton
                compact
                disabled={filteredStudents.length === 0}
                designerTitle="Student Directory"
                instituteName={bundle.institute.name}
                onExport={(designOverride) => {
                  const clsLabel =
                    stuFilterClassId === 'all'
                      ? 'All Classes & Sections'
                      : bundle.classes.find((c) => c.id === stuFilterClassId)?.name || 'Section';
                  exportStudentsDirectoryPdf({
                    institute: bundle.institute,
                    filterLabel: clsLabel,
                    students: filteredStudents,
                    classes: bundle.classes,
                    designOverride,
                  });
                }}
              />
              <button
                type="button"
                disabled={teacherMode && manageableClasses.length === 0}
                onClick={() =>
                  openCreateStudent(stuFilterClassId !== 'all' ? stuFilterClassId : manageableClasses[0]?.id)
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
              >
                <Plus className="w-4 h-4" />
                <span>{teacherMode ? 'Add Student' : 'Add Student & Parent'}</span>
              </button>
            </div>
          </div>

          {canPromote && selectedBulkStudentIds.length > 0 && (
            <div className="rounded-xl border border-[#1B4332]/25 bg-[#1B4332]/[0.06] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="font-semibold text-[#1B4332]">
                {selectedBulkStudentIds.length}{' '}
                {selectedBulkStudentIds.length === 1 ? 'student' : 'students'} selected
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    openPromoteModal({
                      tab: 'students',
                      studentIds: selectedBulkStudentIds,
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                >
                  <ArrowUpCircle className="w-3.5 h-3.5" />
                  <span>Promote Selected</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedBulkStudentIds([])}
                  className="rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#526071] hover:text-[#1E293B]"
                >
                  Clear
                </button>
              </div>
            </div>
          )}

          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                    {canPromote && (
                      <th className="py-3 pl-4 pr-1 w-10">
                        <input
                          type="checkbox"
                          aria-label="Select all visible students"
                          checked={
                            filteredStudents.length > 0 &&
                            filteredStudents.every((s) => selectedBulkStudentIds.includes(s.id))
                          }
                          onChange={() =>
                            toggleAllVisibleStudents(filteredStudents.map((s) => s.id))
                          }
                          className="h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332]"
                        />
                      </th>
                    )}
                    <th className="py-3 px-4">Student &amp; Family</th>
                    <th className="py-3 px-4">Class · Roll</th>
                    <th className="py-3 px-4">Student Login &amp; Temp Password</th>
                    <th className="py-3 px-4">Parent / Guardian Login &amp; Temp Password</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody
                  key={`stu-rows-${stuFilterClassId}`}
                  className="divide-y divide-[#E5DFD3] text-sm animate-fade-in"
                >
                  {bundle.students.length === 0 ? (
                    <tr>
                      <td colSpan={canPromote ? 6 : 5} className="p-6 sm:p-8">
                        {teacherMode ? (
                          <div
                            data-testid="students-empty-onboarding"
                            className="mx-auto max-w-xl rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] p-6 text-center space-y-4"
                          >
                            <div className="w-11 h-11 rounded-2xl bg-[#1B4332]/10 text-[#1B4332] flex items-center justify-center mx-auto">
                              <GraduationCap className="w-5 h-5" />
                            </div>
                            <div className="space-y-1.5">
                              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                                {studentsSetupSummary.headline}
                              </h2>
                              <p className="text-xs text-[#526071] leading-relaxed">
                                {studentsSetupSummary.subtext}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                              <button
                                type="button"
                                disabled={manageableClasses.length === 0}
                                onClick={() =>
                                  openCreateStudent(
                                    stuFilterClassId !== 'all'
                                      ? stuFilterClassId
                                      : manageableClasses[0]?.id
                                  )
                                }
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-5 py-2.5 text-xs font-semibold text-[#FAF8F4] min-h-[42px]"
                              >
                                <Plus className="w-4 h-4" />
                                <span>Add First Student</span>
                              </button>
                            </div>
                            <p className="text-[11px] text-[#526071]">
                              Need another class, section, or faculty role? Ask your campus admin to create or assign it.
                            </p>
                          </div>
                        ) : (
                          <div
                            data-testid="students-empty-onboarding"
                            className="space-y-6"
                          >
                            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                              <div className="space-y-1.5 max-w-2xl">
                                <div className="text-xs font-semibold text-[#1B4332]">
                                  Campus Setup · Start Here
                                </div>
                                <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                                  {studentsSetupSummary.headline}
                                </h2>
                                <p className="text-xs text-[#526071] leading-relaxed">
                                  {studentsSetupSummary.subtext}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => openCreateStudent(manageableClasses[0]?.id)}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2.5 text-xs font-semibold text-[#FAF8F4] min-h-[42px] whitespace-nowrap self-start md:self-auto"
                              >
                                <Plus className="w-4 h-4" />
                                <span>Add First Student</span>
                              </button>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                              {/* Step 1: Class */}
                              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 flex flex-col justify-between gap-3">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#1E293B]">
                                      01. First Class
                                    </span>
                                    <span className="font-mono tabular-nums text-[11px] font-semibold text-[#1B4332]">
                                      {classGroups.length} added
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#526071] truncate">
                                    {classGroups.length > 0
                                      ? classGroups
                                          .slice(0, 2)
                                          .map((g) => g.gradeLevel)
                                          .join(', ') +
                                        (classGroups.length > 2
                                          ? ` +${classGroups.length - 2}`
                                          : '')
                                      : 'e.g. PG, Class 1 – Class 12'}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={openAddClassOnlyModal}
                                  className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold min-h-[38px] transition-colors ${
                                    studentsSetupSummary.nextRecommendedStep === 'class'
                                      ? 'bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4]'
                                      : 'border border-[#E5DFD3] bg-white hover:border-[#1B4332] text-[#1E293B]'
                                  }`}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Class</span>
                                </button>
                              </div>

                              {/* Step 2: Section */}
                              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 flex flex-col justify-between gap-3">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#1E293B]">
                                      02. First Section
                                    </span>
                                    <span className="font-mono tabular-nums text-[11px] font-semibold text-[#1B4332]">
                                      {bundle.classes.length} added
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#526071] truncate">
                                    {bundle.classes.length > 0
                                      ? bundle.classes
                                          .slice(0, 2)
                                          .map((c) => c.name)
                                          .join(', ') +
                                        (bundle.classes.length > 2
                                          ? ` +${bundle.classes.length - 2}`
                                          : '')
                                      : 'e.g. Section A, Room, Subjects'}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    openCreateClass(
                                      classGroups.length === 1
                                        ? classGroups[0].gradeLevel
                                        : undefined,
                                      false
                                    )
                                  }
                                  className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold min-h-[38px] transition-colors ${
                                    studentsSetupSummary.nextRecommendedStep === 'section'
                                      ? 'bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4]'
                                      : 'border border-[#E5DFD3] bg-white hover:border-[#1B4332] text-[#1E293B]'
                                  }`}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Section</span>
                                </button>
                              </div>

                              {/* Step 3: Teacher */}
                              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 flex flex-col justify-between gap-3">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#1E293B]">
                                      03. First Teacher
                                    </span>
                                    <span className="font-mono tabular-nums text-[11px] font-semibold text-[#1B4332]">
                                      {bundle.teachers.length} added
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#526071] truncate">
                                    {bundle.teachers.length > 0
                                      ? bundle.teachers
                                          .slice(0, 2)
                                          .map((t) => t.fullName)
                                          .join(', ')
                                      : 'Optional · Class Incharge & faculty'}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={openCreateTeacher}
                                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:border-[#1B4332] px-3.5 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px] transition-colors"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Teacher</span>
                                </button>
                              </div>

                              {/* Step 4: Student */}
                              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4 flex flex-col justify-between gap-3">
                                <div className="space-y-1">
                                  <div className="flex items-center justify-between gap-2 text-xs">
                                    <span className="font-semibold text-[#1E293B]">
                                      04. First Student
                                    </span>
                                    <span className="font-mono tabular-nums text-[11px] font-semibold text-[#526071]">
                                      0 enrolled
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[#526071] truncate">
                                    {manageableClasses.length > 0
                                      ? `Ready in ${manageableClasses[0].name}`
                                      : 'Can also add Class & Section inside'}
                                  </p>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => openCreateStudent(manageableClasses[0]?.id)}
                                  className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold min-h-[38px] transition-colors ${
                                    studentsSetupSummary.nextRecommendedStep === 'student'
                                      ? 'bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4]'
                                      : 'border border-[#1B4332]/40 bg-white hover:bg-[#1B4332] hover:text-[#FAF8F4] text-[#1B4332]'
                                  }`}
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                  <span>Add Student</span>
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </td>
                    </tr>
                  ) : filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={canPromote ? 6 : 5} className="py-10 px-4 text-center space-y-3">
                        <div className="text-xs font-semibold text-[#1E293B]">
                          {stuFilterClassId !== 'all' && !stuSearch.trim()
                            ? `No students enrolled in ${
                                manageableClasses.find((c) => c.id === stuFilterClassId)?.name ||
                                'this section'
                              } yet`
                            : 'No students match your current search or class filter'}
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2">
                          {stuFilterClassId !== 'all' && !stuSearch.trim() && (
                            <button
                              type="button"
                              onClick={() => openCreateStudent(stuFilterClassId)}
                              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>
                                Add Student to{' '}
                                {manageableClasses.find((c) => c.id === stuFilterClassId)?.name ||
                                  'Section'}
                              </span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setStuSearch('');
                              setStuFilterClassId('all');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Clear Filters</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    groupedFilteredStudents.map((group) => (
                      <React.Fragment key={`grp-${group.classId || group.label}`}>
                        <tr className="bg-[#F3EFE6]/70 border-y border-[#E5DFD3]">
                          <td colSpan={canPromote ? 6 : 5} className="py-2 px-4">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div className="font-semibold text-[#1B4332]">
                                {group.label}
                                {group.classSection?.room ? (
                                  <span className="ml-2 font-normal text-[#526071]">
                                    {/^room\b/i.test(group.classSection.room.trim())
                                      ? group.classSection.room.trim()
                                      : `Room ${group.classSection.room}`}
                                  </span>
                                ) : null}
                              </div>
                              <div className="flex items-center gap-3 font-mono text-[11px] text-[#526071]">
                                <span>
                                  {group.students.length}{' '}
                                  {group.students.length === 1 ? 'student' : 'students'}
                                </span>
                                {group.lastRollNo !== '00' && (
                                  <span>Last Roll: {group.lastRollNo}</span>
                                )}
                                {group.missingRolls.length > 0 && (
                                  <span className="text-amber-700 font-semibold">
                                    Missing: {group.missingRolls.slice(0, 4).map((r) => formatRollNumber(r)).join(', ')}
                                    {group.missingRolls.length > 4 ? '…' : ''}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                        {group.students.map((stu) => {
                          const cls = group.classSection || bundle.classes.find((c) => c.id === stu.classId);
                          const stuStatus = bundle.credentialStatuses?.[`student:${stu.id}`];
                          const parStatus = bundle.credentialStatuses?.[`parent:${stu.id}`];
                          const stuTemp = buildStudentTempPassword(
                            cls?.gradeLevel || stu.section,
                            stu.rollNo,
                            stu.fullName
                          );
                          const relLabel = getGuardianRelationLabel(stu);
                          const parTemp = buildParentTempPassword(
                            cls?.gradeLevel || stu.section,
                            stu.rollNo,
                            stu.guardianName || relLabel
                          );

                          return (
                            <tr key={stu.id} className="hover:bg-[#FAF8F4]/70 align-top">
                              {canPromote && (
                                <td className="py-3.5 pl-4 pr-1 w-10">
                                  <input
                                    type="checkbox"
                                    aria-label={`Select ${stu.fullName}`}
                                    checked={selectedBulkStudentIds.includes(stu.id)}
                                    onChange={() => toggleBulkStudent(stu.id)}
                                    className="mt-2 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332]"
                                  />
                                </td>
                              )}
                              <td className="py-3.5 px-4">
                                <button
                                  type="button"
                                  onClick={() => onOpenStudent?.(stu.id)}
                                  className="flex items-center gap-2.5 text-left group w-full"
                                >
                                  <AvatarBox
                                    name={stu.fullName}
                                    src={stu.photoUrl}
                                    r2Key={stu.photoKey}
                                    token={token}
                                    sizeClass="w-9 h-9"
                                    roundedClass="rounded-lg"
                                  />
                                  <div className="min-w-0">
                                    <div className="font-semibold text-[#1E293B] group-hover:text-[#1B4332] group-hover:underline">
                                      {stu.fullName}
                                    </div>
                                    <div className="font-mono text-xs text-[#526071]">{stu.admissionNo}</div>
                                    {stu.guardianName && (
                                      <div className="text-[11px] text-[#526071] truncate">
                                        {relLabel}:{' '}
                                        <span className="font-medium text-[#1E293B]">{stu.guardianName}</span>
                                      </div>
                                    )}
                                  </div>
                                </button>
                              </td>
                              <td className="py-3.5 px-4 text-xs">
                                <div className="font-medium text-[#1E293B]">
                                  {cls?.name || `Sec ${stu.section}`}
                                </div>
                                <div className="font-mono text-[#526071]">Roll {stu.rollNo}</div>
                              </td>
                              <td className="py-3.5 px-4 text-xs space-y-1">
                                <div className="font-mono text-[#1E293B] flex flex-wrap items-center gap-2">
                                  <span>{stu.phone || stu.guardianPhone || 'No phone'}</span>
                                  {!teacherMode ? (
                                    <label
                                      className="inline-flex items-center gap-1 font-sans text-[10px] font-semibold cursor-pointer select-none"
                                      title="Allow or block login for this student profile"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={stu.loginEnabled === true}
                                        onChange={(e) => {
                                          const nextVal = e.target.checked;
                                          onSaveStudent({
                                            id: stu.id,
                                            fullName: stu.fullName,
                                            classId: stu.classId,
                                            rollNo: stu.rollNo,
                                            loginEnabled: nextVal,
                                          });
                                          setStatusNotice(
                                            `Student login ${nextVal ? 'enabled' : 'disabled'} for "${stu.fullName}".`
                                          );
                                        }}
                                        className="h-3.5 w-3.5 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer"
                                      />
                                      <span
                                        className={
                                          stu.loginEnabled === true
                                            ? 'text-[#16A34A]'
                                            : 'text-[#526071]'
                                        }
                                      >
                                        {stu.loginEnabled === true ? 'Login on' : 'Login off'}
                                      </span>
                                    </label>
                                  ) : (
                                    <span
                                      className={`font-sans text-[10px] font-semibold ${
                                        stu.loginEnabled === true
                                          ? 'text-[#16A34A]'
                                          : 'text-[#526071]'
                                      }`}
                                    >
                                      · {stu.loginEnabled === true ? 'Login on' : 'Login off'}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {stuStatus && !stuStatus.mustChangePassword ? (
                                    <span className="font-mono text-emerald-700 font-medium">
                                      Password set
                                    </span>
                                  ) : (
                                    <>
                                      <span className="font-mono text-amber-800">
                                        Temp: {stuTemp}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => copyText(`s-${stu.id}`, stuTemp)}
                                        className="p-1 text-[#526071] hover:text-[#1B4332]"
                                        title="Copy temp password"
                                      >
                                        {copiedKey === `s-${stu.id}` ? (
                                          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </>
                                  )}
                                  {!teacherMode && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleResetTempPassword('student', stu.id, stu.fullName)
                                      }
                                      className="p-1 text-[#526071] hover:text-[#1B4332]"
                                      title="Reset student password to temp default"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-xs space-y-1">
                                <div className="font-medium text-[#1E293B]">
                                  <span className="text-[11px] font-normal text-[#526071]">
                                    {relLabel}:{' '}
                                  </span>
                                  {stu.guardianName || '—'}
                                </div>
                                <div className="font-mono text-[#526071] flex flex-wrap items-center gap-2">
                                  <span>{stu.guardianPhone || 'No phone'}</span>
                                  {!teacherMode ? (
                                    <label
                                      className="inline-flex items-center gap-1 font-sans text-[10px] font-semibold cursor-pointer select-none"
                                      title="Allow or block login for this parent/guardian profile"
                                    >
                                      <input
                                        type="checkbox"
                                        checked={stu.parentLoginEnabled === true}
                                        onChange={(e) => {
                                          const nextVal = e.target.checked;
                                          onSaveStudent({
                                            id: stu.id,
                                            fullName: stu.fullName,
                                            classId: stu.classId,
                                            rollNo: stu.rollNo,
                                            parentLoginEnabled: nextVal,
                                          });
                                          setStatusNotice(
                                            `${relLabel} login ${nextVal ? 'enabled' : 'disabled'} for "${stu.guardianName || relLabel}".`
                                          );
                                        }}
                                        className="h-3.5 w-3.5 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer"
                                      />
                                      <span
                                        className={
                                          stu.parentLoginEnabled === true
                                            ? 'text-[#16A34A]'
                                            : 'text-[#526071]'
                                        }
                                      >
                                        {stu.parentLoginEnabled === true ? 'Login on' : 'Login off'}
                                      </span>
                                    </label>
                                  ) : (
                                    <span
                                      className={`font-sans text-[10px] font-semibold ${
                                        stu.parentLoginEnabled === true
                                          ? 'text-[#16A34A]'
                                          : 'text-[#526071]'
                                      }`}
                                    >
                                      · {stu.parentLoginEnabled === true ? 'Login on' : 'Login off'}
                                    </span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5">
                                  {parStatus && !parStatus.mustChangePassword ? (
                                    <span className="font-mono text-emerald-700 font-medium">
                                      Password set
                                    </span>
                                  ) : (
                                    <>
                                      <span className="font-mono text-amber-800">
                                        Temp: {parTemp}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => copyText(`p-${stu.id}`, parTemp)}
                                        className="p-1 text-[#526071] hover:text-[#1B4332]"
                                        title={`Copy ${relLabel.toLowerCase()} temp password`}
                                      >
                                        {copiedKey === `p-${stu.id}` ? (
                                          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                        ) : (
                                          <Copy className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </>
                                  )}
                                  {!teacherMode && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleResetTempPassword(
                                          'parent',
                                          stu.id,
                                          `${stu.guardianName || relLabel} (${relLabel})`
                                        )
                                      }
                                      className="p-1 text-[#526071] hover:text-[#1B4332]"
                                      title="Reset parent password to temp default"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                  )}
                                </div>
                              </td>
                              <td className="py-3.5 px-4 text-right whitespace-nowrap">
                                {canPromote && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      openPromoteModal({
                                        tab: 'students',
                                        studentIds: [stu.id],
                                      })
                                    }
                                    className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                    title={`Promote ${stu.fullName}`}
                                  >
                                    <ArrowUpCircle className="w-4 h-4" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditStudent(stu)}
                                  className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                  title="Edit student"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteStudent(stu.id)}
                                  className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                                  title="Remove student"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </React.Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: TEACHERS */}
      {tab === 'teachers' && (
        <div key="tab-teachers" className="space-y-5 animate-view-enter">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1.5">
              <p className="text-xs text-[#526071]">
                Add faculty members, assign payroll amounts, and manage phone login credentials (Temp Password: <span className="font-mono text-[#1E293B]">AmountofpayrollFirstname</span>).
              </p>
              <div className="relative w-full sm:w-72">
                <Search className="w-3.5 h-3.5 text-[#526071] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={tchSearch}
                  onChange={(e) => setTchSearch(e.target.value)}
                  placeholder="Search faculty name, ID, department..."
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white pl-8 pr-8 py-2 text-sm"
                />
                {tchSearch && (
                  <button
                    type="button"
                    onClick={() => setTchSearch('')}
                    aria-label="Clear teacher search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#526071] hover:text-[#1E293B]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={openCreateTeacher}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px] self-start sm:self-end"
            >
              <Plus className="w-4 h-4" />
              <span>Add Teacher</span>
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                    <th className="py-3 px-4">Teacher</th>
                    <th className="py-3 px-4">Department & Subjects</th>
                    <th className="py-3 px-4 text-right">Net Payroll</th>
                    <th className="py-3 px-4">Login Phone & Password</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] text-sm">
                  {filteredTeachers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 px-4 text-center space-y-2">
                        <div className="text-xs font-semibold text-[#1E293B]">
                          {bundle.teachers.length === 0
                            ? 'No teachers added yet'
                            : `No faculty matching "${tchSearch}"`}
                        </div>
                        {tchSearch ? (
                          <button
                            type="button"
                            onClick={() => setTchSearch('')}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Clear Search</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={openCreateTeacher}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add First Teacher</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredTeachers.map((tch) => {
                      const netPay = Math.max(0, tch.baseSalary + tch.allowances - tch.deductions);
                      const tempPw = buildTeacherTempPassword(netPay, tch.fullName);
                      const status = bundle.credentialStatuses?.[`teacher:${tch.id}`];
                      const assignedSections = bundle.classes.filter(
                        (c) => c.classTeacherId === tch.id
                      );

                      return (
                        <tr key={tch.id} className="hover:bg-[#FAF8F4]/70">
                          <td className="py-3.5 px-4">
                            <button
                              type="button"
                              onClick={() => onOpenTeacher?.(tch.id)}
                              className="text-left group w-full"
                            >
                              <div className="font-semibold text-[#1E293B] group-hover:text-[#1B4332] group-hover:underline">
                                {tch.fullName}
                              </div>
                              <div className="font-mono text-xs text-[#526071]">{tch.employeeNo}</div>
                              {assignedSections.length > 0 && (
                                <div className="text-[11px] text-[#1B4332] font-medium mt-0.5">
                                  Class Incharge: {assignedSections.map((s) => s.name).join(', ')}
                                </div>
                              )}
                            </button>
                          </td>
                          <td className="py-3.5 px-4 text-xs">
                            <div className="font-medium text-[#1E293B]">{tch.department}</div>
                            <div className="text-[#526071]">{tch.subjects.join(', ')}</div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                            {formatCurrency(netPay)}
                          </td>
                          <td className="py-3.5 px-4 text-xs space-y-1">
                            <div className="font-mono text-[#1E293B] flex flex-wrap items-center gap-2">
                              <span>{tch.phone || 'No phone'}</span>
                              <label
                                className="inline-flex items-center gap-1 font-sans text-[10px] font-semibold cursor-pointer select-none"
                                title="Allow or block login for this teacher profile"
                              >
                                <input
                                  type="checkbox"
                                  checked={tch.loginEnabled === true}
                                  onChange={(e) => {
                                    const nextVal = e.target.checked;
                                    onSaveTeacher({
                                      id: tch.id,
                                      fullName: tch.fullName,
                                      loginEnabled: nextVal,
                                    });
                                    setStatusNotice(
                                      `Teacher login ${nextVal ? 'enabled' : 'disabled'} for "${tch.fullName}".`
                                    );
                                  }}
                                  className="h-3.5 w-3.5 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer"
                                />
                                <span
                                  className={
                                    tch.loginEnabled === true
                                      ? 'text-[#16A34A]'
                                      : 'text-[#526071]'
                                  }
                                >
                                  {tch.loginEnabled === true ? 'Login on' : 'Login off'}
                                </span>
                              </label>
                            </div>
                            <div className="flex items-center gap-1.5">
                              {status && !status.mustChangePassword ? (
                                <span className="font-mono text-emerald-700 font-medium">
                                  Password set
                                </span>
                              ) : (
                                <>
                                  <span className="font-mono text-amber-800">
                                    Temp: {tempPw}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => copyText(`t-${tch.id}`, tempPw)}
                                    className="p-1 text-[#526071] hover:text-[#1B4332]"
                                    title="Copy temp password"
                                  >
                                    {copiedKey === `t-${tch.id}` ? (
                                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                    ) : (
                                      <Copy className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleResetTempPassword('teacher', tch.id, tch.fullName)
                                }
                                className="p-1 text-[#526071] hover:text-[#1B4332]"
                                title="Reset teacher password to temp default"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => openEditTeacher(tch)}
                              className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                              title="Edit teacher"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteTeacher(tch.id)}
                              className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                              title="Remove teacher"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: ADMINS & PRINCIPALS */}
      {tab === 'admins' && (
        <div key="tab-admins" className="space-y-5 animate-view-enter">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#526071]">
              Manage Principal, Vice Principal, Bursar, and Administrator accounts for {bundle.institute.name}.
            </p>
            <button
              type="button"
              onClick={openCreateAdmin}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Admin / Principal</span>
            </button>
          </div>

          <FormModal
            open={showAdminForm}
            onClose={() => setShowAdminForm(false)}
            title={editingAdminId ? 'Update Administrator Account' : 'Add Administrator / Principal'}
            subtitle={`Administrative access for ${bundle.institute.name}`}
            size="lg"
          >
            <form onSubmit={handleAdminSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={admName}
                    onChange={(e) => setAdmName(e.target.value)}
                    placeholder="Dr. Nora Sterling"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Title / Role
                  </label>
                  <input
                    type="text"
                    value={admTitle}
                    onChange={(e) => setAdmTitle(e.target.value)}
                    placeholder="Vice Principal"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Phone Number
                  </label>
                  <input
                    type="text"
                    value={admPhone}
                    onChange={(e) => setAdmPhone(e.target.value)}
                    placeholder="03001234567"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={admEmail}
                    onChange={(e) => setAdmEmail(e.target.value)}
                    placeholder="vp@school.edu"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    {editingAdminId ? 'New Password (Optional — Leave Blank to Keep Current)' : 'Initial Temp Password'}
                  </label>
                  <input
                    type="password"
                    required={!editingAdminId}
                    minLength={6}
                    value={admPassword}
                    onChange={(e) => setAdmPassword(e.target.value)}
                    placeholder={editingAdminId ? 'Enter new password (min 6 chars)' : 'Min 6 chars'}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm min-h-[40px]"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
                <button
                  type="button"
                  onClick={() => setShowAdminForm(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingAdmin}
                  className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
                >
                  {savingAdmin ? 'Saving...' : 'Save Admin Account'}
                </button>
              </div>
            </form>
          </FormModal>

          <div className="bg-white rounded-2xl border border-[#E5DFD3] divide-y divide-[#E5DFD3]">
            {(bundle.admins || []).map((adm) => (
              <div
                key={adm.id}
                className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-[#1E293B]">{adm.displayName}</span>
                    <span className="text-xs text-[#526071]" aria-hidden="true">·</span>
                    <span className="text-xs font-medium text-[#1B4332]">
                      {adm.title || 'Administrator'}
                    </span>
                    {adm.id === currentUser.id && (
                      <span className="text-xs font-semibold text-emerald-700">(You)</span>
                    )}
                  </div>
                  <div className="text-xs text-[#526071] mt-1 font-mono">
                    {adm.phone ? `${adm.phone} · ` : ''}
                    {adm.email}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs text-[#526071]">
                    <KeyRound className="w-3.5 h-3.5" />
                    {adm.mustChangePassword ? 'Temp Password' : 'Active'}
                  </span>
                  {adm.id === currentUser.id && onOpenChangePassword && (
                    <button
                      type="button"
                      onClick={onOpenChangePassword}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332] min-h-[36px]"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Edit Password</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => openEditAdmin(adm)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] min-h-[36px]"
                    title="Edit admin account and password"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-[#526071]" />
                    <span>Edit</span>
                  </button>
                  {adm.id !== currentUser.id && (bundle.admins?.length || 0) > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAdmin(adm.id, adm.displayName)}
                      className="p-2 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50 min-h-[36px] min-w-[36px]"
                      title="Remove admin"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {/* SHARED STUDENT ADD / EDIT POP-UP MODAL (Works across Sections & Students tab) */}
      <FormModal
        open={showStudentForm}
        onClose={() => setShowStudentForm(false)}
        title={
          editingStudentId
            ? `Edit Student & ${getGuardianRelationLabel(stuGuardianRelation)} Account`
            : 'Enroll Student & Provision Login'
        }
        subtitle={
          presetStuClass
            ? `Auto-selected for ${presetStuClass.name}${
                previewStuTempPw ? ` · Student Temp: ${previewStuTempPw}` : ''
              }`
            : previewStuTempPw
            ? `Temp Passwords → Student: ${previewStuTempPw}${
                matchedParentPasswordSet
                  ? ` · ${getGuardianRelationLabel(stuGuardianRelation)}: Password set`
                  : previewParentTempPw
                  ? ` · ${getGuardianRelationLabel(stuGuardianRelation)}: ${previewParentTempPw}`
                  : ''
              }`
            : 'Select Class and Section separately, or add directly inside any section to auto-select.'
        }
        size="xl"
      >
        <form onSubmit={handleStudentSubmit} className="space-y-4">
          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-3.5">
            <ParentPhoneFirstFields
              students={bundle.students}
              excludeStudentId={editingStudentId}
              token={token}
              guardianRelation={stuGuardianRelation}
              onRelationChange={setStuGuardianRelation}
              guardianPhone={stuGuardianPhone}
              onPhoneChange={setStuGuardianPhone}
              guardianName={stuGuardianName}
              onNameChange={setStuGuardianName}
              guardianEmail={stuGuardianEmail}
              onEmailChange={setStuGuardianEmail}
              optionalFields={stuOptionalFields}
              onOptionalFieldsChange={setStuOptionalFields}
              onParentMatchChange={(match) =>
                setMatchedParentPasswordSet(Boolean(match?.passwordAlreadySet))
              }
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Student Full Name
              </label>
              <input
                type="text"
                required
                value={stuFullName}
                onChange={(e) => setStuFullName(e.target.value)}
                placeholder="Maya Lin"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Class</label>
              <select
                required
                value={stuGradeLevel}
                onChange={(e) => {
                  const nextGrade = e.target.value;
                  if (nextGrade === '__add_class__' && onQuickAdd) {
                    onQuickAdd('class', {
                      onCreated: (res) => {
                        const createdGrade = res.gradeLevel || res.label;
                        setStuGradeLevel(createdGrade);
                        setStuPresetSectionId(null);
                        setStuClassId('');
                      },
                    });
                    return;
                  }
                  setStuGradeLevel(nextGrade);
                  setStuPresetSectionId(null);
                  const matchingSecs = nextGrade
                    ? bundle.classes.filter(
                        (c) =>
                          (c.gradeLevel || '').trim().toLowerCase() === nextGrade.toLowerCase()
                      )
                    : [];
                  const nextClassId = matchingSecs.length === 1 ? matchingSecs[0].id : '';
                  setStuClassId(nextClassId);
                  const editingOrig = editingStudentId
                    ? bundle.students.find((s) => s.id === editingStudentId)
                    : undefined;
                  if (nextClassId) {
                    if (editingOrig && editingOrig.classId === nextClassId) {
                      setStuRollNo(editingOrig.rollNo);
                      setStuRollAutoFilled(false);
                    } else {
                      setStuRollNo(
                        getNextSectionRollNo({
                          students: bundle.students,
                          classId: nextClassId,
                          excludeStudentId: editingStudentId,
                        })
                      );
                      setStuRollAutoFilled(true);
                    }
                  } else {
                    setStuRollNo('');
                    setStuRollAutoFilled(false);
                  }
                  if (!editingStudentId || stuFeeAutoFilled || !stuMonthlyFee.trim()) {
                    if (nextClassId || nextGrade) {
                      const prefilled = resolveStudentFeePrefill({
                        students: bundle.students,
                        classId: nextClassId,
                        gradeLevel: nextGrade,
                        excludeStudentId: editingStudentId,
                        fees: bundle.fees,
                        institute: bundle.institute,
                        cls: bundle.classes.find((c) => c.id === nextClassId) || null,
                      });
                      setStuMonthlyFee(String(prefilled.amount));
                      setStuFeeAutoFilled(true);
                      setStuFeeSource(prefilled.source);
                    } else {
                      setStuMonthlyFee('');
                      setStuFeeAutoFilled(false);
                      setStuFeeSource(null);
                    }
                  }
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                <option value="">Select Class</option>
                {studentClassGrades.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
                {onQuickAdd && <option value="__add_class__">+ Add Class...</option>}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Section</label>
              <select
                required
                disabled={!stuGradeLevel && !onQuickAdd}
                value={stuClassId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__add_section__' && onQuickAdd) {
                    onQuickAdd('section', {
                      presetGradeLevel: stuGradeLevel || undefined,
                      onCreated: (res) => {
                        if (res.gradeLevel) setStuGradeLevel(res.gradeLevel);
                        setStuClassId(res.id);
                        setStuPresetSectionId(res.id);
                        setStuRollNo('01');
                        setStuRollAutoFilled(true);
                      },
                    });
                    return;
                  }
                  setStuClassId(val);
                  setStuPresetSectionId(null);
                  const editingOrig = editingStudentId
                    ? bundle.students.find((s) => s.id === editingStudentId)
                    : undefined;
                  if (val) {
                    if (editingOrig && editingOrig.classId === val) {
                      setStuRollNo(editingOrig.rollNo);
                      setStuRollAutoFilled(false);
                    } else {
                      setStuRollNo(
                        getNextSectionRollNo({
                          students: bundle.students,
                          classId: val,
                          excludeStudentId: editingStudentId,
                        })
                      );
                      setStuRollAutoFilled(true);
                    }
                  } else {
                    setStuRollNo('');
                    setStuRollAutoFilled(false);
                  }
                  if (!editingStudentId || stuFeeAutoFilled || !stuMonthlyFee.trim()) {
                    const pickedCls = bundle.classes.find((c) => c.id === val);
                    if (val || stuGradeLevel) {
                      const prefilled = resolveStudentFeePrefill({
                        students: bundle.students,
                        classId: val,
                        gradeLevel: pickedCls?.gradeLevel || stuGradeLevel,
                        excludeStudentId: editingStudentId,
                        fees: bundle.fees,
                        institute: bundle.institute,
                        cls: pickedCls || null,
                      });
                      setStuMonthlyFee(String(prefilled.amount));
                      setStuFeeAutoFilled(true);
                      setStuFeeSource(prefilled.source);
                    } else {
                      setStuMonthlyFee('');
                      setStuFeeAutoFilled(false);
                      setStuFeeSource(null);
                    }
                  }
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white disabled:bg-[#F3EFE6]/60 px-3 py-2 text-sm"
              >
                {!stuGradeLevel ? (
                  <>
                    <option value="">Select Class First</option>
                    {onQuickAdd && <option value="__add_section__">+ Add Section...</option>}
                  </>
                ) : studentSectionOptions.length === 0 ? (
                  <>
                    <option value="">No sections in {stuGradeLevel}</option>
                    {onQuickAdd && (
                      <option value="__add_section__">
                        + Add Section to {stuGradeLevel}...
                      </option>
                    )}
                  </>
                ) : (
                  <>
                    <option value="">Select Section</option>
                    {studentSectionOptions.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.section}
                        {c.room ? ` (${c.room})` : ''}
                      </option>
                    ))}
                    {onQuickAdd && (
                      <option value="__add_section__">
                        + Add Section to {stuGradeLevel}...
                      </option>
                    )}
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Roll No</label>
              <input
                type="text"
                inputMode="numeric"
                required
                disabled={!stuClassId}
                value={stuRollNo}
                onChange={(e) => {
                  setStuRollNo(e.target.value);
                  setStuRollAutoFilled(false);
                }}
                placeholder={stuNextRollHint}
                className={`w-full rounded-xl border bg-white disabled:bg-[#F3EFE6]/60 px-3 py-2 text-sm font-mono ${
                  stuClassId && stuRollNo.trim() && !stuRollValidation.valid
                    ? 'border-red-500 text-red-700 focus:outline-none focus:border-red-600'
                    : 'border-[#E5DFD3]'
                }`}
              />
              {stuClassId && stuRollNo.trim() && !stuRollValidation.valid ? (
                <p className="mt-1 text-[11px] font-medium text-red-700 leading-snug">
                  {stuRollValidation.error}
                </p>
              ) : stuRollShifts.length > 0 ? (
                <p className="mt-1 text-[11px] font-medium text-amber-700 leading-snug">
                  Roll {stuRollValidation.normalizedRollNo} is used — saving shifts{' '}
                  {stuRollShifts.length} {stuRollShifts.length === 1 ? 'student' : 'students'} by{' '}
                  {stuRollShifts[0].delta > 0 ? '+1' : '-1'} (
                  {stuRollShifts[0].previousRollNo}→{stuRollShifts[0].nextRollNo}
                  {stuRollShifts.length > 1
                    ? ` … ${stuRollShifts[stuRollShifts.length - 1].previousRollNo}→${stuRollShifts[stuRollShifts.length - 1].nextRollNo}`
                    : ''}
                  ).
                </p>
              ) : stuRollAutoFilled && stuClassId ? (
                <p className="mt-1 text-[11px] text-[#1B4332]">
                  {stuRollBounds.lastRoll === 0
                    ? 'First student in section — roll 01'
                    : `Auto-filled: ${stuRollBounds.nextRollNo} (last roll ${formatRollNumber(stuRollBounds.lastRoll, stuRollBounds.width)} + 1)`}
                </p>
              ) : stuClassId ? (
                <p className="mt-1 text-[11px] text-[#526071]">
                  Allowed: 01–{formatRollNumber(stuRollBounds.maxAllowed, stuRollBounds.width)}
                  {stuRollBounds.lastRoll > 0
                    ? ` · Last roll: ${formatRollNumber(stuRollBounds.lastRoll, stuRollBounds.width)}`
                    : ''}
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-[#526071]">
                  Select class &amp; section to auto-fill roll
                </p>
              )}
            </div>
          </div>

          {!teacherMode &&
            (studentClassGrades.length === 0 ||
              manageableClasses.length === 0 ||
              (stuGradeLevel && studentSectionOptions.length === 0)) && (
              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-[#526071]">
                  {studentClassGrades.length === 0
                    ? 'No classes created yet — add a class & section first.'
                    : stuGradeLevel && studentSectionOptions.length === 0
                    ? `No sections in ${stuGradeLevel} yet — add a section to enroll.`
                    : 'Need a class or section? Create one right here:'}
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (onQuickAdd) {
                        onQuickAdd('class', {
                          onCreated: (res) => {
                            const createdGrade = res.gradeLevel || res.label;
                            setStuGradeLevel(createdGrade);
                            setStuPresetSectionId(null);
                            setStuClassId('');
                          },
                        });
                      } else {
                        openAddClassOnlyModal();
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:border-[#1B4332] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B]"
                  >
                    <Plus className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Add Class</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (onQuickAdd) {
                        onQuickAdd('section', {
                          presetGradeLevel: stuGradeLevel || undefined,
                          onCreated: (res) => {
                            if (res.gradeLevel) setStuGradeLevel(res.gradeLevel);
                            setStuClassId(res.id);
                            setStuPresetSectionId(res.id);
                            setStuRollNo('01');
                            setStuRollAutoFilled(true);
                          },
                        });
                      } else {
                        openCreateClass(stuGradeLevel || undefined, false);
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {stuGradeLevel ? `Add Section to ${stuGradeLevel}` : 'Add Section'}
                    </span>
                  </button>
                </div>
              </div>
            )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-start">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Admission No
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={stuAdmissionNo}
                  onChange={(e) => setStuAdmissionNo(e.target.value.replace(/\D+/g, ''))}
                  placeholder="Auto (e.g. 301)"
                  className="w-full min-w-[100px] rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    setStuAdmissionNo(
                      generateNextAdmissionNo({
                        students: bundle.students,
                        excludeStudentId: editingStudentId,
                        forceNew: true,
                      })
                    )
                  }
                  title="Auto-generate Admission No"
                  aria-label="Auto-generate Admission No"
                  className="shrink-0 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:border-[#1B4332] hover:text-[#1B4332] p-2.5 text-[#526071]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Student Phone (Optional)
              </label>
              <input
                type="text"
                value={stuPhone}
                onChange={(e) => setStuPhone(e.target.value)}
                placeholder="03001234567"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Blood Group</label>
              <select
                value={stuBloodGroup}
                onChange={(e) => setStuBloodGroup(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                {getBloodGroupOptions(stuBloodGroup).map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Monthly Fee (Rs)
              </label>
              <input
                type="number"
                min={0}
                value={stuMonthlyFee}
                onChange={(e) => {
                  setStuMonthlyFee(e.target.value);
                  setStuFeeAutoFilled(false);
                  setStuFeeSource(null);
                }}
                placeholder={String(
                  getSavedDefaultFeeForClass({
                    institute: bundle.institute,
                    cls: selectedStuClass,
                    gradeLevel: stuGradeLevel,
                  }) ?? getDefaultStudentFeeForClass(stuGradeLevel)
                )}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
              {stuFeeAutoFilled && stuMonthlyFee && (
                <p className="mt-1 text-[11px] text-[#1B4332]">
                  {stuFeeSource === 'configured'
                    ? `Saved default fee for ${stuGradeLevel || 'this class'}`
                    : stuFeeSource === 'previous'
                    ? 'Pre-filled from previous student in this section'
                    : `Default fee for ${stuGradeLevel || 'this class'}`}
                </p>
              )}
            </div>
          </div>

          <OptionalStudentFieldsSection
            values={stuOptionalFields}
            onChange={setStuOptionalFields}
            guardianRelation={stuGuardianRelation}
          />

          <StudentPhotoPicker
            name={stuFullName}
            photoUrl={stuPhotoUrl}
            photoKey={stuPhotoKey}
            token={token}
            onChange={({ photoUrl, photoKey }) => {
              setStuPhotoUrl(photoUrl);
              setStuPhotoKey(photoKey);
            }}
          />

          {!teacherMode && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <label className="flex items-start justify-between gap-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 cursor-pointer">
                <div className="flex items-start gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={stuLoginEnabled}
                    onChange={(e) => setStuLoginEnabled(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1E293B]">
                      Enable Student Login
                    </div>
                    <div className="text-[11px] text-[#526071]">
                      Off by default for this student.
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[10px] font-semibold shrink-0 pt-0.5 ${
                    stuLoginEnabled ? 'text-[#16A34A]' : 'text-[#526071]'
                  }`}
                >
                  {stuLoginEnabled ? 'Enabled' : 'Off'}
                </span>
              </label>

              <label className="flex items-start justify-between gap-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 cursor-pointer">
                <div className="flex items-start gap-2.5 min-w-0">
                  <input
                    type="checkbox"
                    checked={stuParentLoginEnabled}
                    onChange={(e) => setStuParentLoginEnabled(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1E293B]">
                      Enable {getGuardianRelationLabel(stuGuardianRelation)} Login
                    </div>
                    <div className="text-[11px] text-[#526071]">
                      Off by default for this parent.
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[10px] font-semibold shrink-0 pt-0.5 ${
                    stuParentLoginEnabled ? 'text-[#16A34A]' : 'text-[#526071]'
                  }`}
                >
                  {stuParentLoginEnabled ? 'Enabled' : 'Off'}
                </span>
              </label>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setShowStudentForm(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={
                !stuFullName.trim() ||
                !stuClassId ||
                Boolean(stuRollNo.trim() && !stuRollValidation.valid)
              }
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 text-xs font-semibold text-[#FAF8F4]"
            >
              {editingStudentId ? 'Update Student' : 'Save Student & Provision Accounts'}
            </button>
          </div>
        </form>
      </FormModal>

      {/* SHARED TEACHER ADD / EDIT POP-UP MODAL */}
      <FormModal
        open={showTeacherForm}
        onClose={() => setShowTeacherForm(false)}
        title={editingTeacherId ? 'Edit Teacher Profile' : 'Add Teacher & Provision Login'}
        subtitle={
          hideEditingTeacherTempPw
            ? `Net Payroll: ${formatCurrency(previewTeacherNetPay)} · Password already set by teacher.`
            : previewTeacherTempPw
            ? `Net Payroll: ${formatCurrency(previewTeacherNetPay)} · Temp Password: ${previewTeacherTempPw}`
            : 'Teacher account credentials generate automatically from payroll and name.'
        }
        size="xl"
      >
        <form onSubmit={handleTeacherSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Full Name</label>
              <input
                type="text"
                required
                value={tchFullName}
                onChange={(e) => setTchFullName(e.target.value)}
                placeholder="Dr. Elena Vance"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Teacher Phone Number (Use for login)
              </label>
              <input
                type="text"
                required
                value={tchPhone}
                onChange={(e) => setTchPhone(e.target.value)}
                placeholder="03001234567"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Email (Optional)
              </label>
              <input
                type="email"
                value={tchEmail}
                onChange={(e) => setTchEmail(e.target.value)}
                placeholder="teacher@school.edu"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Employee No (Optional)
              </label>
              <input
                type="text"
                value={tchEmployeeNo}
                onChange={(e) => setTchEmployeeNo(e.target.value)}
                placeholder="Auto-generated"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Department</label>
              <input
                type="text"
                value={tchDepartment}
                onChange={(e) => setTchDepartment(e.target.value)}
                placeholder="Academic Faculty"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Base Salary (Rs)
              </label>
              <input
                type="number"
                min={0}
                required
                value={tchBaseSalary}
                onChange={(e) => setTchBaseSalary(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Allowances (Rs)
              </label>
              <input
                type="number"
                min={0}
                value={tchAllowances}
                onChange={(e) => setTchAllowances(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Deductions (Rs)
              </label>
              <input
                type="number"
                min={0}
                value={tchDeductions}
                onChange={(e) => setTchDeductions(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-semibold text-[#1E293B]">
                  Subjects from Classes ({tchSubjects.length} selected)
                </span>
                <p className="text-[11px] text-[#526071]">
                  Select subjects offered across campus classes or add an additional subject.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {availableTeacherSubjects.map((sub) => {
                const selected = tchSubjects.some(
                  (s) => s.toLowerCase() === sub.toLowerCase()
                );
                return (
                  <button
                    key={sub}
                    type="button"
                    onClick={() =>
                      setTchSubjects((prev) =>
                        selected
                          ? prev.filter((s) => s.toLowerCase() !== sub.toLowerCase())
                          : normalizeSubjectList([...prev, sub])
                      )
                    }
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                      selected
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]'
                    }`}
                  >
                    {selected && <Check className="w-3 h-3" />}
                    <span>{sub}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={tchSubjectInput}
                onChange={(e) => setTchSubjectInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    const parts = tchSubjectInput
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean);
                    if (parts.length > 0) {
                      setTchSubjects((prev) => normalizeSubjectList([...prev, ...parts]));
                      setTchSubjectInput('');
                    }
                  }
                }}
                placeholder="Add extra subject..."
                className="flex-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="button"
                disabled={!tchSubjectInput.trim()}
                onClick={() => {
                  const parts = tchSubjectInput
                    .split(',')
                    .map((s) => s.trim())
                    .filter(Boolean);
                  if (parts.length > 0) {
                    setTchSubjects((prev) => normalizeSubjectList([...prev, ...parts]));
                    setTchSubjectInput('');
                  }
                }}
                className="rounded-xl border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-white px-3.5 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-50"
              >
                Add
              </button>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-semibold text-[#1E293B]">
                  Assign Class Incharge ({tchClassTeacherSectionIds.length} section
                  {tchClassTeacherSectionIds.length === 1 ? '' : 's'})
                </span>
                <p className="text-[11px] text-[#526071]">
                  Class Incharge can manage students in their assigned section(s) and access their Student Cards. Other teachers can only create homework, tests, and grades.
                </p>
              </div>
              {onQuickAdd && (
                <button
                  type="button"
                  onClick={() =>
                    onQuickAdd('section', {
                      onCreated: (res) =>
                        setTchClassTeacherSectionIds((prev) =>
                          prev.includes(res.id) ? prev : [...prev, res.id]
                        ),
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-white px-2.5 py-1 text-xs font-semibold text-[#1B4332]"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Section</span>
                </button>
              )}
            </div>
            {bundle.classes.length === 0 ? (
              <p className="text-xs text-[#526071]">
                No sections created yet. Add a section to assign as Class Teacher.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {bundle.classes.map((cls) => {
                  const selected = tchClassTeacherSectionIds.includes(cls.id);
                  const otherTeacher =
                    !selected && cls.classTeacherId && cls.classTeacherId !== editingTeacherId
                      ? bundle.teachers.find((t) => t.id === cls.classTeacherId)
                      : undefined;
                  return (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() =>
                        setTchClassTeacherSectionIds((prev) =>
                          selected ? prev.filter((id) => id !== cls.id) : [...prev, cls.id]
                        )
                      }
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-colors ${
                        selected
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]'
                      }`}
                    >
                      {selected && <Check className="w-3 h-3" />}
                      <span>{cls.name}</span>
                      {otherTeacher && (
                        <span className="text-[10px] opacity-70">
                          ({otherTeacher.fullName.split(' ')[0]})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <label className="flex items-start justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-3 cursor-pointer">
            <div className="flex items-start gap-2.5 min-w-0">
              <input
                type="checkbox"
                checked={tchLoginEnabled}
                onChange={(e) => setTchLoginEnabled(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer shrink-0"
              />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#1E293B]">
                  Enable Teacher Login
                </div>
                <div className="text-[11px] text-[#526071] mt-0.5">
                  Off by default. Allow this teacher to sign in using their phone number.
                </div>
              </div>
            </div>
            <span
              className={`text-[11px] font-semibold shrink-0 pt-0.5 ${
                tchLoginEnabled ? 'text-[#16A34A]' : 'text-[#526071]'
              }`}
            >
              {tchLoginEnabled ? 'Enabled' : 'Off'}
            </span>
          </label>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setShowTeacherForm(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
            >
              Save Teacher & Provision Account
            </button>
          </div>
        </form>
      </FormModal>

      <ConfirmActionModal
        open={Boolean(confirmDialog)}
        variant={confirmDialog?.variant}
        title={confirmDialog?.title}
        description={confirmDialog?.description}
        confirmLabel={confirmDialog?.confirmLabel}
        loading={savingAdmin}
        onCancel={() => setConfirmDialog(null)}
        onConfirm={async () => {
          if (!confirmDialog) return;
          const run = confirmDialog.run;
          await run();
          setConfirmDialog(null);
        }}
      />

      {canPromote && onPromoteBatch && (
        <PromoteModal
          open={promoteState.open}
          initialTab={promoteState.tab}
          initialStudentIds={promoteState.studentIds}
          initialSectionIds={promoteState.sectionIds}
          initialGradeLevels={promoteState.gradeLevels}
          bundle={bundle}
          onClose={() => setPromoteState((prev) => ({ ...prev, open: false }))}
          onCommitBatch={(items, notice) => {
            onPromoteBatch(items, notice);
            setSelectedBulkStudentIds([]);
            setStatusNotice(notice);
          }}
          onQuickAdd={onQuickAdd}
        />
      )}

      <RollNumberOptionsModal
        open={rollModalState.open}
        onClose={() => setRollModalState((prev) => ({ ...prev, open: false }))}
        bundle={bundle}
        token={token}
        initialScopeMode={rollModalState.scopeMode}
        initialGradeLevel={rollModalState.gradeLevel}
        initialClassId={rollModalState.classId}
        initialDocType={rollModalState.docType}
      />
    </div>
  );
};
