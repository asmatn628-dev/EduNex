import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Plus, RotateCcw, X } from 'lucide-react';
import type {
  InstituteBundle,
  PendingSyncMutation,
} from '../types/school';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';
import { StudentPhotoPicker } from './StudentPhotoPicker';
import {
  EMPTY_OPTIONAL_STUDENT_FIELDS,
  OptionalStudentFieldsSection,
  ParentPhoneFirstFields,
  type OptionalStudentProfileFields,
} from './StudentOptionalAndParentFields';
import { BLOOD_GROUP_OPTIONS, DEFAULT_BLOOD_GROUP } from '../utils/bloodGroups';
import {
  computeRollNoShifts,
  formatRollNumber,
  getNextSectionRollNo,
  getSectionRollBounds,
  validateSectionRollNo,
} from '../utils/rollNo';
import {
  DEFAULT_TEACHER_BASE_SALARY,
  getDefaultStudentFeeForClass,
  getSavedDefaultFeeForClass,
  resolveStudentFeePrefill,
} from '../utils/studentFee';
import {
  EARLY_YEARS_CLASS_OPTIONS,
  NUMBERED_CLASS_OPTIONS,
  getOrderedClassLabels,
  mergeClassLabels,
  sortClassLabels,
} from '../utils/classLevels';
import {
  COMMON_SUBJECT_SUGGESTIONS,
  DEFAULT_SECTION_SUBJECTS,
  getAllSectionSubjects,
  normalizeSubjectList,
} from '../utils/sectionSubjects';
import { getDefaultClassYear } from '../utils/promote';
import {
  generateNextAdmissionNo,
  getGuardianRelationLabel,
  type GuardianRelation,
} from '../utils/studentIdentity';
import { canAddNewStudents } from '../utils/billing';

export type QuickAddEntityMode = 'class' | 'section' | 'teacher' | 'student';

export interface QuickAddCreatedResult {
  type: QuickAddEntityMode;
  id: string;
  label: string;
  gradeLevel?: string;
  classId?: string;
}

export interface QuickAddEntityModalProps {
  open: boolean;
  mode: QuickAddEntityMode;
  bundle: InstituteBundle;
  presetGradeLevel?: string;
  presetClassId?: string;
  token?: string | null;
  onClose: () => void;
  onEnqueueMutation: (
    type: PendingSyncMutation['type'],
    payloadData: unknown,
    notice?: string,
    onConfirmed?: () => void
  ) => void;
  onCreated: (result: QuickAddCreatedResult) => void;
  onOpenBilling?: () => void;
}

export const QuickAddEntityModal: React.FC<QuickAddEntityModalProps> = ({
  open,
  mode,
  bundle,
  presetGradeLevel,
  presetClassId,
  token,
  onClose,
  onEnqueueMutation,
  onCreated,
  onOpenBilling,
}) => {
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(open);
  useBodyScrollLock(mounted);
  const [addingClassReturnTo, setAddingClassReturnTo] = useState<'section' | 'student' | null>(null);
  const activeMode: QuickAddEntityMode = addingClassReturnTo ? 'class' : mode;
  useSystemBack(
    open,
    () => {
      if (addingClassReturnTo) {
        setAddingClassReturnTo(null);
        return;
      }
      onClose();
    },
    65
  );

  const orderedClasses = useMemo(
    () => getOrderedClassLabels(bundle.institute.classCatalog, bundle.classes),
    [bundle.institute.classCatalog, bundle.classes]
  );

  const studentLimitCheck = useMemo(
    () =>
      canAddNewStudents(
        bundle.institute.subscription,
        bundle.students.length,
        1,
        Date.now(),
        undefined,
        bundle.institute.createdAt
      ),
    [bundle.institute.subscription, bundle.institute.createdAt, bundle.students.length]
  );

  // Class mode state
  const [pendingClasses, setPendingClasses] = useState<string[]>([]);
  const [manualClassInput, setManualClassInput] = useState('');

  // Section mode state
  const [secGradeLevel, setSecGradeLevel] = useState('');
  const [secSection, setSecSection] = useState('');
  const [secDisplayName, setSecDisplayName] = useState('');
  const [secNameManual, setSecNameManual] = useState(false);
  const [secRoom, setSecRoom] = useState('');
  const [secAcademicYear, setSecAcademicYear] = useState(() => getDefaultClassYear());
  const [secTeacherId, setSecTeacherId] = useState('');
  const [secSubjects, setSecSubjects] = useState<string[]>([...DEFAULT_SECTION_SUBJECTS]);
  const [secSubjectInput, setSecSubjectInput] = useState('');

  // Teacher mode state
  const [tchFullName, setTchFullName] = useState('');
  const [tchPhone, setTchPhone] = useState('');
  const [tchDepartment, setTchDepartment] = useState('Academic Faculty');
  const [tchSubjects, setTchSubjects] = useState<string[]>([]);
  const [tchCustomSubject, setTchCustomSubject] = useState('');
  const [tchBaseSalary, setTchBaseSalary] = useState(String(DEFAULT_TEACHER_BASE_SALARY));
  const [tchClassTeacherSectionIds, setTchClassTeacherSectionIds] = useState<string[]>([]);
  const [tchLoginEnabled, setTchLoginEnabled] = useState(false);

  // Student mode state
  const [stuFullName, setStuFullName] = useState('');
  const [stuAdmissionNo, setStuAdmissionNo] = useState('');
  const [stuGradeLevel, setStuGradeLevel] = useState('');
  const [stuClassId, setStuClassId] = useState('');
  const [stuRollNo, setStuRollNo] = useState('01');
  const [stuRollAutoFilled, setStuRollAutoFilled] = useState(false);
  const [stuPhone, setStuPhone] = useState('');
  const [stuGuardianRelation, setStuGuardianRelation] = useState<GuardianRelation>('parent');
  const [stuGuardianName, setStuGuardianName] = useState('');
  const [stuGuardianPhone, setStuGuardianPhone] = useState('');
  const [stuGuardianEmail, setStuGuardianEmail] = useState('');
  const [stuOptionalFields, setStuOptionalFields] = useState<OptionalStudentProfileFields>(
    EMPTY_OPTIONAL_STUDENT_FIELDS
  );
  const [stuBloodGroup, setStuBloodGroup] = useState<string>(DEFAULT_BLOOD_GROUP);
  const [stuMonthlyFee, setStuMonthlyFee] = useState('');
  const [stuFeeAutoFilled, setStuFeeAutoFilled] = useState(false);
  const [stuFeeSource, setStuFeeSource] = useState<'configured' | 'previous' | 'default' | null>(null);
  const [stuPhotoUrl, setStuPhotoUrl] = useState('');
  const [stuPhotoKey, setStuPhotoKey] = useState('');
  const [stuLoginEnabled, setStuLoginEnabled] = useState(false);
  const [stuParentLoginEnabled, setStuParentLoginEnabled] = useState(false);
  // Inline sub-creators inside QuickAddEntityModal selects
  const [secAddingTeacher, setSecAddingTeacher] = useState(false);
  const [inlineTchName, setInlineTchName] = useState('');
  const [inlineTchPhone, setInlineTchPhone] = useState('');
  const [stuAddingSection, setStuAddingSection] = useState(false);
  const [inlineStuSectionName, setInlineStuSectionName] = useState('');

  const lastInitKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      lastInitKeyRef.current = null;
      return;
    }
    const initKey = `${mode}|${presetGradeLevel || ''}|${presetClassId || ''}`;
    if (lastInitKeyRef.current === initKey) {
      // Do not wipe in-progress form state (such as a newly quick-added teacher)
      // when bundle arrays update while this modal stays open.
      return;
    }
    lastInitKeyRef.current = initKey;
    setAddingClassReturnTo(null);
    if (mode === 'class') {
      setPendingClasses([]);
      setManualClassInput('');
    } else if (mode === 'section') {
      const initialGrade = presetGradeLevel?.trim() || orderedClasses[0] || '';
      setSecGradeLevel(initialGrade);
      setSecSection('');
      setSecDisplayName('');
      setSecNameManual(false);
      setSecRoom('');
      setSecAcademicYear(getDefaultClassYear());
      setSecTeacherId('');
      setSecSubjects([...DEFAULT_SECTION_SUBJECTS]);
      setSecSubjectInput('');
      setSecAddingTeacher(false);
      setInlineTchName('');
      setInlineTchPhone('');
    } else if (mode === 'teacher') {
      setTchFullName('');
      setTchPhone('');
      setTchDepartment('Academic Faculty');
      setTchSubjects([]);
      setTchCustomSubject('');
      setTchBaseSalary(String(DEFAULT_TEACHER_BASE_SALARY));
      setTchClassTeacherSectionIds([]);
      setTchLoginEnabled(false);
    } else if (mode === 'student') {
      const targetSec =
        (presetClassId ? bundle.classes.find((c) => c.id === presetClassId) : undefined) ||
        (presetGradeLevel
          ? bundle.classes.find(
              (c) => c.gradeLevel.trim().toLowerCase() === presetGradeLevel.trim().toLowerCase()
            )
          : undefined) ||
        bundle.classes[0];
      const nextGrade = presetGradeLevel?.trim() || targetSec?.gradeLevel || orderedClasses[0] || '';
      const nextClassId = targetSec?.id || '';
      const nextRoll = nextClassId
        ? getNextSectionRollNo({ students: bundle.students, classId: nextClassId })
        : '';
      setStuFullName('');
      setStuAdmissionNo(generateNextAdmissionNo({ students: bundle.students }));
      setStuGradeLevel(nextGrade);
      setStuClassId(nextClassId);
      setStuRollNo(nextRoll);
      setStuRollAutoFilled(Boolean(nextClassId));
      setStuPhone('');
      setStuGuardianRelation('parent');
      setStuGuardianName('');
      setStuGuardianPhone('');
      setStuBloodGroup(DEFAULT_BLOOD_GROUP);
      if (nextClassId || nextGrade) {
        const prefilled = resolveStudentFeePrefill({
          students: bundle.students,
          classId: nextClassId,
          gradeLevel: targetSec?.gradeLevel || nextGrade,
          fees: bundle.fees,
          institute: bundle.institute,
          cls: targetSec || null,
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
      setStuGuardianEmail('');
      setStuOptionalFields(EMPTY_OPTIONAL_STUDENT_FIELDS);
      setStuAddingSection(false);
      setInlineStuSectionName('');
    }
  }, [open, mode, presetGradeLevel, presetClassId, orderedClasses, bundle.classes, bundle.students, bundle.fees]);

  const availableTeacherSubjects = useMemo(
    () => getAllSectionSubjects(bundle.classes, tchSubjects),
    [bundle.classes, tchSubjects]
  );

  const studentSectionsForGrade = useMemo(() => {
    if (!stuGradeLevel) return [];
    const key = stuGradeLevel.trim().toLowerCase();
    return bundle.classes
      .filter((c) => (c.gradeLevel || c.name).trim().toLowerCase() === key)
      .sort((a, b) => a.section.localeCompare(b.section));
  }, [bundle.classes, stuGradeLevel]);

  const stuRollBounds = useMemo(
    () => getSectionRollBounds({ students: bundle.students, classId: stuClassId }),
    [bundle.students, stuClassId]
  );

  const stuRollValidation = useMemo(
    () =>
      validateSectionRollNo({
        students: bundle.students,
        classId: stuClassId,
        targetRollNo: stuRollNo,
      }),
    [bundle.students, stuClassId, stuRollNo]
  );

  if (!mounted || typeof document === 'undefined') return null;

  const titleByMode: Record<QuickAddEntityMode, string> = {
    class: 'Add Class',
    section: 'Add Section',
    teacher: 'Add Teacher',
    student: 'Add Student',
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (activeMode === 'class') {
      const existingLower = new Set(orderedClasses.map((c) => c.toLowerCase()));
      const typed = manualClassInput.trim().slice(0, 40);
      const candidates = mergeClassLabels([...pendingClasses, ...(typed ? [typed] : [])]).filter(
        (label) => !existingLower.has(label.toLowerCase())
      );
      if (candidates.length === 0) return;
      const merged = mergeClassLabels([...orderedClasses, ...candidates]).sort(sortClassLabels);
      const pickedLabel = candidates[0];
      onEnqueueMutation(
        'UPDATE_INSTITUTE',
        { classCatalog: merged },
        `Added ${candidates.join(', ')}.`,
        () => {
          if (addingClassReturnTo === 'section') {
            setSecGradeLevel(pickedLabel);
            if (!secNameManual) {
              setSecDisplayName(
                pickedLabel.trim() && secSection.trim()
                  ? `${pickedLabel.trim()} - ${secSection.trim()}`
                  : ''
              );
            }
            setPendingClasses([]);
            setManualClassInput('');
            setAddingClassReturnTo(null);
            return;
          }
          if (addingClassReturnTo === 'student') {
            setStuGradeLevel(pickedLabel);
            setStuClassId('');
            setStuRollNo('');
            setStuRollAutoFilled(false);
            setPendingClasses([]);
            setManualClassInput('');
            setAddingClassReturnTo(null);
            return;
          }
          onCreated({ type: 'class', id: pickedLabel, label: pickedLabel, gradeLevel: pickedLabel });
          onClose();
        }
      );
      return;
    }

    if (mode === 'section') {
      const grade = secGradeLevel.trim();
      const sec = secSection.trim();
      if (!grade || !sec) return;
      const id = `cls-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const displayName = secDisplayName.trim() || `${grade} - ${sec}`;
      const subjects = normalizeSubjectList(secSubjects);
      const finalSubjects = subjects.length > 0 ? subjects : [...DEFAULT_SECTION_SUBJECTS];
      onEnqueueMutation(
        'UPSERT_CLASS',
        {
          id,
          gradeLevel: grade,
          section: sec,
          name: displayName,
          room: secRoom.trim(),
          academicYear: secAcademicYear.trim() || getDefaultClassYear(),
          classTeacherId: secTeacherId,
          subjects: finalSubjects,
        },
        `Section "${displayName}" added.`,
        () => {
          onCreated({
            type: 'section',
            id,
            label: displayName,
            gradeLevel: grade,
            classId: id,
          });
          onClose();
        }
      );
      return;
    }

    if (mode === 'teacher') {
      const fullName = tchFullName.trim();
      const phone = tchPhone.trim();
      if (!fullName || !phone) return;
      const id = `tch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const employeeNo = `FAC-${Date.now().toString().slice(-4)}`;
      const subjects = normalizeSubjectList(tchSubjects);
      onEnqueueMutation(
        'UPSERT_TEACHER',
        {
          id,
          fullName,
          employeeNo,
          phone,
          department: tchDepartment.trim() || 'Academic Faculty',
          subjects,
          baseSalary: Number(tchBaseSalary) || DEFAULT_TEACHER_BASE_SALARY,
          allowances: 0,
          deductions: 0,
          loginEnabled: tchLoginEnabled,
          status: 'active',
          classTeacherSectionIds: tchClassTeacherSectionIds,
        },
        `Teacher "${fullName}" added.`,
        () => {
          onCreated({ type: 'teacher', id, label: fullName });
          onClose();
        }
      );
      return;
    }

    if (mode === 'student') {
      if (!studentLimitCheck.allowed) {
        return;
      }
      const fullName = stuFullName.trim();
      const pickedClass = bundle.classes.find((c) => c.id === stuClassId);
      if (!fullName || !pickedClass || !stuRollValidation.valid) return;
      const id = `stu-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const resolvedAdmissionNo =
        stuAdmissionNo.trim() || generateNextAdmissionNo({ students: bundle.students });
      const relLabel = getGuardianRelationLabel(stuGuardianRelation);
      onEnqueueMutation(
        'UPSERT_STUDENT',
        {
          id,
          fullName,
          admissionNo: resolvedAdmissionNo,
          classId: pickedClass.id,
          section: pickedClass.section,
          rollNo: stuRollValidation.normalizedRollNo,
          phone: stuPhone.trim(),
          guardianRelation: stuGuardianRelation,
          guardianName: stuGuardianName.trim() || relLabel,
          guardianPhone: stuGuardianPhone.trim(),
          guardianEmail: stuGuardianEmail.trim(),
          bloodGroup: stuBloodGroup || DEFAULT_BLOOD_GROUP,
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
                cls: pickedClass,
                gradeLevel: pickedClass.gradeLevel || stuGradeLevel,
              }) ?? getDefaultStudentFeeForClass(pickedClass.gradeLevel || stuGradeLevel),
          photoUrl: stuPhotoUrl,
          photoKey: stuPhotoKey,
          loginEnabled: stuLoginEnabled,
          parentLoginEnabled: stuParentLoginEnabled,
          status: 'active',
        },
        `Student "${fullName}" added.`,
        () => {
          onCreated({
            type: 'student',
            id,
            label: fullName,
            classId: pickedClass.id,
            gradeLevel: pickedClass.gradeLevel,
          });
          onClose();
        }
      );
    }
  };

  return createPortal(
    <div
      className={`fixed inset-0 z-[62] bg-slate-900/55 backdrop-blur-sm flex items-start sm:items-center justify-center p-3 sm:p-5 overflow-y-auto no-print ${backdropClass}`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-add-entity-title"
    >
      <div
        className={`my-auto w-full max-w-xl max-h-[90dvh] flex flex-col rounded-2xl bg-[#FAF8F4] border border-[#E5DFD3] shadow-2xl overflow-hidden ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="shrink-0 bg-white border-b border-[#E5DFD3] px-5 sm:px-6 py-4 flex items-center justify-between gap-3">
          <div>
            <h3
              id="quick-add-entity-title"
              className="font-display text-lg font-semibold text-[#1E293B]"
            >
              {titleByMode[activeMode]}
            </h3>
            <p className="text-xs text-[#526071] mt-0.5">
              {addingClassReturnTo
                ? `Add a class, then return to ${titleByMode[addingClassReturnTo]}.`
                : 'Save directly and select immediately in your current form.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="shrink-0 p-2 rounded-lg text-[#526071] hover:bg-[#F3EFE6] hover:text-[#1E293B] min-w-[36px] min-h-[36px] flex items-center justify-center"
            aria-label="Close quick add modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 sm:p-6 space-y-4">
          {activeMode === 'class' && (
            <div className="space-y-4">
              <div>
                <div className="text-xs font-semibold text-[#1E293B] mb-2">
                  Early Years (PG / Nursery / Prep)
                </div>
                <div className="flex flex-wrap gap-2">
                  {EARLY_YEARS_CLASS_OPTIONS.map((preset) => {
                    const already = orderedClasses.some(
                      (c) => c.toLowerCase() === preset.toLowerCase()
                    );
                    const picked = pendingClasses.some(
                      (c) => c.toLowerCase() === preset.toLowerCase()
                    );
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={already}
                        onClick={() =>
                          setPendingClasses((prev) =>
                            picked
                              ? prev.filter((p) => p.toLowerCase() !== preset.toLowerCase())
                              : [...prev, preset]
                          )
                        }
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold min-h-[36px] ${
                          already
                            ? 'border-[#E5DFD3] bg-[#F3EFE6] text-[#526071]/70 cursor-not-allowed'
                            : picked
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]'
                        }`}
                      >
                        {already ? `${preset} (Added)` : picked ? `${preset} ✓` : `+ ${preset}`}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-[#1E293B] mb-2">
                  Numbered Classes (Class 1 – Class 12)
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {NUMBERED_CLASS_OPTIONS.map((preset) => {
                    const already = orderedClasses.some(
                      (c) => c.toLowerCase() === preset.toLowerCase()
                    );
                    const picked = pendingClasses.some(
                      (c) => c.toLowerCase() === preset.toLowerCase()
                    );
                    return (
                      <button
                        key={preset}
                        type="button"
                        disabled={already}
                        onClick={() =>
                          setPendingClasses((prev) =>
                            picked
                              ? prev.filter((p) => p.toLowerCase() !== preset.toLowerCase())
                              : [...prev, preset]
                          )
                        }
                        className={`rounded-lg border px-2.5 py-2 text-xs font-semibold min-h-[36px] ${
                          already
                            ? 'border-[#E5DFD3] bg-[#F3EFE6] text-[#526071]/70 cursor-not-allowed'
                            : picked
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]'
                        }`}
                      >
                        {already ? `${preset} ✓` : preset}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#526071] mb-1">
                  Add Custom Class Name
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={manualClassInput}
                    onChange={(e) => setManualClassInput(e.target.value)}
                    placeholder="e.g. O-Level 1, Grade 11 Pre-Med"
                    className="flex-1 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                  <button
                    type="button"
                    disabled={!manualClassInput.trim()}
                    onClick={() => {
                      const clean = manualClassInput.trim().slice(0, 40);
                      if (
                        clean &&
                        !orderedClasses.some((c) => c.toLowerCase() === clean.toLowerCase()) &&
                        !pendingClasses.some((c) => c.toLowerCase() === clean.toLowerCase())
                      ) {
                        setPendingClasses((prev) => [...prev, clean]);
                      }
                      setManualClassInput('');
                    }}
                    className="rounded-xl border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-white px-3.5 py-2 text-xs font-semibold text-[#1B4332] disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeMode === 'section' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">Class</label>
                  <select
                    required
                    value={secGradeLevel}
                    onChange={(e) => {
                      const g = e.target.value;
                      if (g === '__add_class__') {
                        setPendingClasses([]);
                        setManualClassInput('');
                        setAddingClassReturnTo('section');
                        return;
                      }
                      setSecGradeLevel(g);
                      if (!secNameManual) {
                        setSecDisplayName(
                          g.trim() && secSection.trim() ? `${g.trim()} - ${secSection.trim()}` : ''
                        );
                      }
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select Class...</option>
                    {orderedClasses.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                    {secGradeLevel &&
                      !orderedClasses.some(
                        (g) => g.toLowerCase() === secGradeLevel.trim().toLowerCase()
                      ) && <option value={secGradeLevel}>{secGradeLevel}</option>}
                    <option value="__add_class__">+ Add Class...</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Section Name
                  </label>
                  <input
                    type="text"
                    required
                    value={secSection}
                    onChange={(e) => {
                      const s = e.target.value;
                      setSecSection(s);
                      if (!secNameManual) {
                        setSecDisplayName(
                          secGradeLevel.trim() && s.trim()
                            ? `${secGradeLevel.trim()} - ${s.trim()}`
                            : ''
                        );
                      }
                    }}
                    placeholder="e.g. A, FSc, Morning"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Section Display (Class - Section)
                  </label>
                  <input
                    type="text"
                    value={secDisplayName}
                    onChange={(e) => {
                      const v = e.target.value;
                      setSecDisplayName(v);
                      const auto =
                        secGradeLevel.trim() && secSection.trim()
                          ? `${secGradeLevel.trim()} - ${secSection.trim()}`
                          : '';
                      setSecNameManual(Boolean(v.trim()) && v.trim() !== auto);
                    }}
                    placeholder={
                      secGradeLevel && secSection
                        ? `${secGradeLevel} - ${secSection}`
                        : 'Class 11 - FSc'
                    }
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Room / Hall
                  </label>
                  <input
                    type="text"
                    value={secRoom}
                    onChange={(e) => setSecRoom(e.target.value)}
                    placeholder="Room 204"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Year
                  </label>
                  <input
                    type="text"
                    value={secAcademicYear}
                    onChange={(e) => setSecAcademicYear(e.target.value)}
                    placeholder="e.g. 2026–2027"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-[#526071]">
                  Class Incharge (Optional)
                </label>
                <select
                  value={secTeacherId}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__add_teacher__') {
                      setSecAddingTeacher(true);
                      setInlineTchName('');
                      setInlineTchPhone('');
                      return;
                    }
                    setSecTeacherId(val);
                  }}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                >
                  <option value="">Unassigned</option>
                  {bundle.teachers.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.fullName}
                    </option>
                  ))}
                  <option value="__add_teacher__">+ Add Teacher...</option>
                </select>
                {secAddingTeacher && (
                  <div className="rounded-xl border border-[#1B4332]/30 bg-white p-3 space-y-2">
                    <div className="text-[11px] font-semibold text-[#1B4332]">Quick Add Teacher</div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={inlineTchName}
                        onChange={(e) => setInlineTchName(e.target.value)}
                        placeholder="Teacher Full Name"
                        className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        value={inlineTchPhone}
                        onChange={(e) => setInlineTchPhone(e.target.value)}
                        placeholder="Phone (e.g. 03001234567)"
                        className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setSecAddingTeacher(false);
                          setInlineTchName('');
                          setInlineTchPhone('');
                        }}
                        className="rounded-lg border border-[#E5DFD3] px-2.5 py-1 text-[11px] font-medium text-[#526071]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={!inlineTchName.trim() || !inlineTchPhone.trim()}
                        onClick={() => {
                          const newId = `tch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                          const fullName = inlineTchName.trim();
                          const phone = inlineTchPhone.trim();
                          onEnqueueMutation(
                            'UPSERT_TEACHER',
                            {
                              id: newId,
                              fullName,
                              employeeNo: `FAC-${Date.now().toString().slice(-4)}`,
                              phone,
                              department: 'Academic Faculty',
                              subjects: [],
                              baseSalary: DEFAULT_TEACHER_BASE_SALARY,
                              allowances: 0,
                              deductions: 0,
                              status: 'active',
                              classTeacherSectionIds: [],
                            },
                            `Teacher "${fullName}" added.`,
                            () => {
                              setSecTeacherId(newId);
                              setSecAddingTeacher(false);
                              setInlineTchName('');
                              setInlineTchPhone('');
                            }
                          );
                        }}
                        className="rounded-lg bg-[#1B4332] px-3 py-1 text-[11px] font-semibold text-[#FAF8F4] disabled:opacity-50"
                      >
                        Add &amp; Select
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[#E5DFD3] bg-white p-3 space-y-2">
                <div className="text-xs font-semibold text-[#1E293B]">
                  Section Subjects ({secSubjects.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {secSubjects.map((sub) => (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => {
                        if (secSubjects.length > 1) {
                          setSecSubjects((prev) =>
                            prev.filter((s) => s.toLowerCase() !== sub.toLowerCase())
                          );
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#1B4332] bg-[#1B4332] px-2.5 py-1 text-xs font-semibold text-[#FAF8F4]"
                    >
                      <span>{sub}</span>
                      {secSubjects.length > 1 && <X className="w-3 h-3 opacity-80" />}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {COMMON_SUBJECT_SUGGESTIONS.filter(
                    (s) => !secSubjects.some((cur) => cur.toLowerCase() === s.toLowerCase())
                  ).map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => setSecSubjects((prev) => normalizeSubjectList([...prev, sug]))}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:border-[#1B4332] px-2.5 py-1 text-xs font-medium text-[#1E293B]"
                    >
                      <Plus className="w-3 h-3 text-[#1B4332]" />
                      <span>{sug}</span>
                    </button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={secSubjectInput}
                    onChange={(e) => setSecSubjectInput(e.target.value)}
                    placeholder="Add custom subject..."
                    className="flex-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!secSubjectInput.trim()}
                    onClick={() => {
                      setSecSubjects((prev) => normalizeSubjectList([...prev, secSubjectInput]));
                      setSecSubjectInput('');
                    }}
                    className="rounded-lg border border-[#1B4332] px-3 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>
            </div>
          )}

          {mode === 'teacher' && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={tchFullName}
                    onChange={(e) => setTchFullName(e.target.value)}
                    placeholder="Prof. Elena Vance"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Teacher Phone Number (Use for login)
                  </label>
                  <input
                    type="text"
                    required
                    value={tchPhone}
                    onChange={(e) => setTchPhone(e.target.value)}
                    placeholder="03001234567"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Department
                  </label>
                  <input
                    type="text"
                    value={tchDepartment}
                    onChange={(e) => setTchDepartment(e.target.value)}
                    placeholder="Academic Faculty"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1">
                    Base Salary (Rs)
                  </label>
                  <input
                    type="number"
                    required
                    value={tchBaseSalary}
                    onChange={(e) => setTchBaseSalary(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="rounded-xl border border-[#E5DFD3] bg-white p-3 space-y-2">
                <div className="text-xs font-semibold text-[#1E293B]">
                  Subjects ({tchSubjects.length} selected)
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
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                          selected
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:border-[#1B4332]'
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
                    value={tchCustomSubject}
                    onChange={(e) => setTchCustomSubject(e.target.value)}
                    placeholder="Add extra subject..."
                    className="flex-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={!tchCustomSubject.trim()}
                    onClick={() => {
                      setTchSubjects((prev) => normalizeSubjectList([...prev, tchCustomSubject]));
                      setTchCustomSubject('');
                    }}
                    className="rounded-lg border border-[#1B4332] px-3 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>

              {bundle.classes.length > 0 && (
                <div className="rounded-xl border border-[#E5DFD3] bg-white p-3 space-y-2">
                  <div className="text-xs font-semibold text-[#1E293B]">
                    Assign Class Incharge (Optional)
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {bundle.classes.map((cls) => {
                      const selected = tchClassTeacherSectionIds.includes(cls.id);
                      return (
                        <button
                          key={cls.id}
                          type="button"
                          onClick={() =>
                            setTchClassTeacherSectionIds((prev) =>
                              selected ? prev.filter((id) => id !== cls.id) : [...prev, cls.id]
                            )
                          }
                          className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                            selected
                              ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                              : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:border-[#1B4332]'
                          }`}
                        >
                          {selected && <Check className="w-3 h-3" />}
                          <span>{cls.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <label className="flex items-start justify-between gap-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 cursor-pointer">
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
                    <div className="text-[11px] text-[#526071]">
                      Off by default for this teacher.
                    </div>
                  </div>
                </div>
                <span
                  className={`text-[10px] font-semibold shrink-0 pt-0.5 ${
                    tchLoginEnabled ? 'text-[#16A34A]' : 'text-[#526071]'
                  }`}
                >
                  {tchLoginEnabled ? 'Enabled' : 'Off'}
                </span>
              </label>
            </div>
          )}

          {activeMode === 'student' && (
            <div className="space-y-3">
              {!studentLimitCheck.allowed && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-amber-950">
                      {studentLimitCheck.isTrialExpired
                        ? '7-Day Free Trial Expired'
                        : studentLimitCheck.isExpiredPaidPlan
                          ? 'Plan Expired'
                          : `Student Limit Reached (${studentLimitCheck.currentCount}/${studentLimitCheck.limit})`}
                    </div>
                    <div className="text-[11px] text-amber-900 mt-0.5">
                      {studentLimitCheck.isTrialExpired
                        ? 'Your 7-day free trial has ended. Buy a plan to continue adding students and using your campus workspace.'
                        : studentLimitCheck.isExpiredPaidPlan
                          ? 'Your paid plan has expired. Renew or upgrade your plan to continue adding students.'
                          : `Your ${studentLimitCheck.effectivePlanId === 'free' ? 'free trial' : 'current plan'} allows up to ${studentLimitCheck.limit} students. Upgrade to a larger plan to add more.`}
                    </div>
                  </div>
                  {onOpenBilling && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenBilling();
                      }}
                      className="whitespace-nowrap shrink-0 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4]"
                    >
                      Upgrade Plan
                    </button>
                  )}
                </div>
              )}
              {bundle.classes.length === 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  No classes or sections yet — use <strong>+ Add Class...</strong> and{' '}
                  <strong>+ Add Section...</strong> inside the dropdowns below to create them right here.
                </div>
              )}
              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-3">
                <ParentPhoneFirstFields
                  compact
                  students={bundle.students}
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
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
                      Student Full Name
                    </label>
                    <input
                      type="text"
                      required
                      value={stuFullName}
                      onChange={(e) => setStuFullName(e.target.value)}
                      placeholder="Student Name"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
                      Roll Number
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      disabled={!stuClassId}
                      value={stuRollNo}
                      onChange={(e) => {
                        setStuRollNo(e.target.value);
                        setStuRollAutoFilled(false);
                      }}
                      placeholder={stuClassId ? stuRollBounds.nextRollNo : 'Select section'}
                      className={`w-full rounded-xl border bg-white disabled:bg-[#F3EFE6]/60 px-3 py-2 text-sm font-mono ${
                        stuClassId && stuRollNo.trim() && !stuRollValidation.valid
                          ? 'border-red-500 text-red-700 focus:outline-none focus:border-red-600'
                          : 'border-[#E5DFD3]'
                      }`}
                    />
                    {(() => {
                      if (stuClassId && stuRollNo.trim() && !stuRollValidation.valid) {
                        return (
                          <p className="mt-1 text-[11px] font-medium text-red-700 leading-snug">
                            {stuRollValidation.error}
                          </p>
                        );
                      }
                      const shifts = stuClassId && stuRollNo.trim() && stuRollValidation.valid
                        ? computeRollNoShifts({
                            students: bundle.students,
                            classId: stuClassId,
                            targetRollNo: stuRollNo,
                          })
                        : [];
                      if (shifts.length > 0) {
                        return (
                          <p className="mt-1 text-[11px] font-medium text-amber-700 leading-snug">
                            Roll {stuRollValidation.normalizedRollNo} is used — saving shifts{' '}
                            {shifts.length} {shifts.length === 1 ? 'student' : 'students'} by{' '}
                            {shifts[0].delta > 0 ? '+1' : '-1'} (
                            {shifts[0].previousRollNo}→{shifts[0].nextRollNo}
                            {shifts.length > 1
                              ? ` … ${shifts[shifts.length - 1].previousRollNo}→${shifts[shifts.length - 1].nextRollNo}`
                              : ''}
                            ).
                          </p>
                        );
                      }
                      if (stuRollAutoFilled && stuClassId) {
                        return (
                          <p className="mt-1 text-[11px] text-[#1B4332]">
                            {stuRollBounds.lastRoll === 0
                              ? 'First student in section — roll 01'
                              : `Auto-filled: ${stuRollBounds.nextRollNo} (last roll ${formatRollNumber(stuRollBounds.lastRoll, stuRollBounds.width)} + 1)`}
                          </p>
                        );
                      }
                      if (stuClassId) {
                        return (
                          <p className="mt-1 text-[11px] text-[#526071]">
                            Allowed: 01–{formatRollNumber(stuRollBounds.maxAllowed, stuRollBounds.width)}
                            {stuRollBounds.lastRoll > 0
                              ? ` · Last roll: ${formatRollNumber(stuRollBounds.lastRoll, stuRollBounds.width)}`
                              : ''}
                          </p>
                        );
                      }
                      return (
                        <p className="mt-1 text-[11px] text-[#526071]">
                          Select class &amp; section to auto-fill roll
                        </p>
                      );
                    })()}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
                      Class
                    </label>
                    <select
                      required
                      value={stuGradeLevel}
                      onChange={(e) => {
                        const g = e.target.value;
                        if (g === '__add_class__') {
                          setPendingClasses([]);
                          setManualClassInput('');
                          setAddingClassReturnTo('student');
                          return;
                        }
                        setStuGradeLevel(g);
                        const matches = bundle.classes.filter(
                          (c) => (c.gradeLevel || c.name).trim().toLowerCase() === g.trim().toLowerCase()
                        );
                        const nextSecId = matches[0]?.id || '';
                        setStuClassId(nextSecId);
                        setStuRollNo(
                          nextSecId
                            ? getNextSectionRollNo({ students: bundle.students, classId: nextSecId })
                            : ''
                        );
                        setStuRollAutoFilled(Boolean(nextSecId));
                        if (stuFeeAutoFilled || !stuMonthlyFee.trim()) {
                          if (nextSecId || g) {
                            const prefilled = resolveStudentFeePrefill({
                              students: bundle.students,
                              classId: nextSecId,
                              gradeLevel: g,
                              fees: bundle.fees,
                              institute: bundle.institute,
                              cls: matches[0] || null,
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
                      {orderedClasses.map((g) => (
                        <option key={g} value={g}>
                          {g}
                        </option>
                      ))}
                      {stuGradeLevel &&
                        !orderedClasses.some(
                          (g) => g.toLowerCase() === stuGradeLevel.trim().toLowerCase()
                        ) && <option value={stuGradeLevel}>{stuGradeLevel}</option>}
                      <option value="__add_class__">+ Add Class...</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
                      Section
                    </label>
                    <select
                      required={!stuAddingSection}
                      value={stuClassId}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === '__add_section__') {
                          setStuAddingSection(true);
                          setInlineStuSectionName('');
                          return;
                        }
                        setStuAddingSection(false);
                        setStuClassId(val);
                        setStuRollNo(
                          val
                            ? getNextSectionRollNo({ students: bundle.students, classId: val })
                            : ''
                        );
                        setStuRollAutoFilled(Boolean(val));
                        if (stuFeeAutoFilled || !stuMonthlyFee.trim()) {
                          const pickedSec = bundle.classes.find((c) => c.id === val);
                          if (val || stuGradeLevel) {
                            const prefilled = resolveStudentFeePrefill({
                              students: bundle.students,
                              classId: val,
                              gradeLevel: pickedSec?.gradeLevel || stuGradeLevel,
                              fees: bundle.fees,
                              institute: bundle.institute,
                              cls: pickedSec || null,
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
                      <option value="">
                        {!stuGradeLevel
                          ? 'Select Class First'
                          : studentSectionsForGrade.length === 0
                          ? `No sections in ${stuGradeLevel}`
                          : 'Select Section'}
                      </option>
                      {studentSectionsForGrade.map((sec) => (
                        <option key={sec.id} value={sec.id}>
                          {sec.section}
                          {sec.room ? ` (${sec.room})` : ''}
                        </option>
                      ))}
                      <option value="__add_section__">
                        {stuGradeLevel ? `+ Add Section to ${stuGradeLevel}...` : '+ Add Section...'}
                      </option>
                    </select>
                    {stuAddingSection && (
                      <div className="mt-1.5 flex gap-1.5">
                        <input
                          type="text"
                          autoFocus
                          value={inlineStuSectionName}
                          onChange={(e) => setInlineStuSectionName(e.target.value)}
                          placeholder={stuGradeLevel ? 'e.g. A, Morning' : 'Section name (select class first)'}
                          className="flex-1 min-w-0 rounded-lg border border-[#1B4332] bg-white px-2.5 py-1.5 text-xs"
                        />
                        <button
                          type="button"
                          disabled={!inlineStuSectionName.trim() || !stuGradeLevel.trim()}
                          onClick={() => {
                            const grade = stuGradeLevel.trim();
                            const sec = inlineStuSectionName.trim();
                            if (!grade || !sec) return;
                            const id = `cls-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
                            const displayName = `${grade} - ${sec}`;
                            onEnqueueMutation(
                              'UPSERT_CLASS',
                              {
                                id,
                                gradeLevel: grade,
                                section: sec,
                                name: displayName,
                                room: '',
                                classTeacherId: '',
                                subjects: [...DEFAULT_SECTION_SUBJECTS],
                              },
                              `Section "${displayName}" added.`,
                              () => {
                                setStuClassId(id);
                                setStuRollNo('01');
                                setStuRollAutoFilled(true);
                                setStuAddingSection(false);
                                setInlineStuSectionName('');
                              }
                            );
                          }}
                          className="shrink-0 rounded-lg bg-[#1B4332] px-2.5 py-1.5 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50"
                        >
                          Add
                        </button>
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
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
                        className="w-full min-w-0 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setStuAdmissionNo(
                            generateNextAdmissionNo({ students: bundle.students, forceNew: true })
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
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
                      Student Phone Number (Optional for login)
                    </label>
                    <input
                      type="text"
                      value={stuPhone}
                      onChange={(e) => setStuPhone(e.target.value)}
                      placeholder="03001234567"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
                      Blood Group
                    </label>
                    <select
                      value={stuBloodGroup}
                      onChange={(e) => setStuBloodGroup(e.target.value)}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                    >
                      {BLOOD_GROUP_OPTIONS.map((group) => (
                        <option key={group} value={group}>
                          {group}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1">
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
                          cls: bundle.classes.find((c) => c.id === stuClassId) || null,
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
                compact
                name={stuFullName}
                photoUrl={stuPhotoUrl}
                photoKey={stuPhotoKey}
                token={token}
                onChange={(next) => {
                  setStuPhotoUrl(next.photoUrl);
                  setStuPhotoKey(next.photoKey);
                }}
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <label className="flex items-start justify-between gap-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 cursor-pointer">
                  <div className="flex items-start gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={stuLoginEnabled}
                      onChange={(e) => setStuLoginEnabled(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#1E293B]">Student Login</div>
                      <div className="text-[10px] text-[#526071]">Off by default</div>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-semibold shrink-0 pt-0.5 ${
                      stuLoginEnabled ? 'text-[#16A34A]' : 'text-[#526071]'
                    }`}
                  >
                    {stuLoginEnabled ? 'On' : 'Off'}
                  </span>
                </label>
                <label className="flex items-start justify-between gap-2.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 cursor-pointer">
                  <div className="flex items-start gap-2 min-w-0">
                    <input
                      type="checkbox"
                      checked={stuParentLoginEnabled}
                      onChange={(e) => setStuParentLoginEnabled(e.target.checked)}
                      className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#1E293B]">
                        {getGuardianRelationLabel(stuGuardianRelation)} Login
                      </div>
                      <div className="text-[10px] text-[#526071]">Off by default</div>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-semibold shrink-0 pt-0.5 ${
                      stuParentLoginEnabled ? 'text-[#16A34A]' : 'text-[#526071]'
                    }`}
                  >
                    {stuParentLoginEnabled ? 'On' : 'Off'}
                  </span>
                </label>
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-[#E5DFD3] flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                if (addingClassReturnTo) {
                  setAddingClassReturnTo(null);
                  return;
                }
                onClose();
              }}
              className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B]"
            >
              {addingClassReturnTo ? 'Back' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={
                (activeMode === 'class' &&
                  pendingClasses.length === 0 &&
                  !manualClassInput.trim()) ||
                (activeMode === 'section' && (!secGradeLevel.trim() || !secSection.trim())) ||
                (activeMode === 'teacher' && (!tchFullName.trim() || !tchPhone.trim())) ||
                (activeMode === 'student' &&
                  (!studentLimitCheck.allowed ||
                    !stuFullName.trim() ||
                    !stuClassId ||
                    Boolean(stuRollNo.trim() && !stuRollValidation.valid)))
              }
              className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2 text-xs font-semibold text-[#FAF8F4] disabled:opacity-50"
            >
              {addingClassReturnTo ? 'Add & Select Class' : 'Save & Select'}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
};
