import React, { useEffect, useMemo, useState } from 'react';
import { ArrowRight, ArrowUpCircle, CheckSquare, Layers, Square, Users } from 'lucide-react';
import type { ClassSection, InstituteBundle } from '../types/school';
import { FormModal } from './FormModal';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';
import { getOrderedClassLabels, sortClassLabels } from '../utils/classLevels';
import { sortStudentsByRollNo } from '../utils/rollNo';
import {
  advanceAcademicYear,
  getClassYearLabel,
  getDefaultClassYear,
  planPromoteClasses,
  planPromoteSections,
  planPromoteStudents,
  suggestNextClassLabel,
  type PromotionBatchItem,
} from '../utils/promote';

export type PromoteTab = 'students' | 'sections' | 'classes';

interface PromoteModalProps {
  open: boolean;
  initialTab?: PromoteTab;
  initialStudentIds?: string[];
  initialSectionIds?: string[];
  initialGradeLevels?: string[];
  bundle: InstituteBundle;
  onClose: () => void;
  onCommitBatch: (items: PromotionBatchItem[], notice: string) => void;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
}

export const PromoteModal: React.FC<PromoteModalProps> = ({
  open,
  initialTab = 'students',
  initialStudentIds = [],
  initialSectionIds = [],
  initialGradeLevels = [],
  bundle,
  onClose,
  onCommitBatch,
  onQuickAdd,
}) => {
  const [activeTab, setActiveTab] = useState<PromoteTab>(initialTab);

  // Ordered class catalog labels
  const orderedClasses = useMemo(
    () => getOrderedClassLabels(bundle.institute.classCatalog, bundle.classes),
    [bundle.institute.classCatalog, bundle.classes]
  );

  // --- STUDENTS TAB STATE ---
  const [stuSourceClassId, setStuSourceClassId] = useState<string>('all');
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [stuTargetGrade, setStuTargetGrade] = useState<string>('');
  const [stuTargetClassId, setStuTargetClassId] = useState<string>('');
  const [stuTargetYear, setStuTargetYear] = useState<string>('');

  // --- SECTIONS TAB STATE ---
  const [selectedSectionIds, setSelectedSectionIds] = useState<string[]>([]);
  const [secActionMode, setSecActionMode] = useState<'move-section' | 'merge-into-section'>('move-section');
  const [secTargetGrade, setSecTargetGrade] = useState<string>('');
  const [secRenameName, setSecRenameName] = useState<string>('');
  const [secMergeTargetId, setSecMergeTargetId] = useState<string>('');
  const [secTargetYear, setSecTargetYear] = useState<string>('');

  // --- CLASSES TAB STATE ---
  const [selectedGrades, setSelectedGrades] = useState<string[]>([]);
  const [classTargetMap, setClassTargetMap] = useState<Record<string, string>>({});
  const [classTargetYear, setClassTargetYear] = useState<string>('');

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);

    // Initialize students tab
    const initStuIds = Array.from(new Set(initialStudentIds));
    setSelectedStudentIds(initStuIds);
    const firstStu = initStuIds.length > 0 ? bundle.students.find((s) => s.id === initStuIds[0]) : undefined;
    setStuSourceClassId(firstStu?.classId || 'all');
    const sourceSec = firstStu ? bundle.classes.find((c) => c.id === firstStu.classId) : bundle.classes[0];
    const nextStuGrade = sourceSec
      ? suggestNextClassLabel(sourceSec.gradeLevel, orderedClasses)
      : orderedClasses[0] || '';
    const matchingStuTarget = orderedClasses.includes(nextStuGrade)
      ? nextStuGrade
      : orderedClasses[0] || '';
    setStuTargetGrade(matchingStuTarget);
    const targetSec = bundle.classes.find(
      (c) =>
        (c.gradeLevel || '').trim().toLowerCase() === matchingStuTarget.trim().toLowerCase() &&
        c.id !== sourceSec?.id
    );
    setStuTargetClassId(targetSec?.id || '');
    setStuTargetYear(
      targetSec?.academicYear ||
        (sourceSec?.academicYear ? advanceAcademicYear(sourceSec.academicYear) : getDefaultClassYear())
    );

    // Initialize sections tab
    const initSecIds = Array.from(new Set(initialSectionIds));
    setSelectedSectionIds(initSecIds);
    const firstSec = initSecIds.length > 0 ? bundle.classes.find((c) => c.id === initSecIds[0]) : bundle.classes[0];
    const nextSecGrade = firstSec
      ? suggestNextClassLabel(firstSec.gradeLevel, orderedClasses)
      : orderedClasses[0] || '';
    setSecActionMode('move-section');
    setSecTargetGrade(orderedClasses.includes(nextSecGrade) ? nextSecGrade : orderedClasses[0] || '');
    setSecRenameName('');
    setSecMergeTargetId(bundle.classes.find((c) => !initSecIds.includes(c.id))?.id || '');
    setSecTargetYear(
      firstSec?.academicYear ? advanceAcademicYear(firstSec.academicYear) : getDefaultClassYear()
    );

    // Initialize classes tab
    const initGrades = initialGradeLevels.length > 0 ? Array.from(new Set(initialGradeLevels)) : [...orderedClasses];
    setSelectedGrades(initGrades);
    const initialMap: Record<string, string> = {};
    for (const g of orderedClasses) {
      const suggested = suggestNextClassLabel(g, orderedClasses);
      initialMap[g] = orderedClasses.includes(suggested) ? suggested : g;
    }
    setClassTargetMap(initialMap);
    const sampleYear = bundle.classes.find((c) => c.academicYear)?.academicYear;
    setClassTargetYear(sampleYear ? advanceAcademicYear(sampleYear) : getDefaultClassYear());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  const stuFilteredStudents = useMemo(() => {
    const base =
      stuSourceClassId === 'all'
        ? bundle.students
        : bundle.students.filter((s) => s.classId === stuSourceClassId);
    return [...base].sort(sortStudentsByRollNo);
  }, [bundle.students, stuSourceClassId]);

  const stuTargetSections = useMemo(() => {
    if (!stuTargetGrade) return [];
    const key = stuTargetGrade.trim().toLowerCase();
    return bundle.classes.filter((c) => (c.gradeLevel || c.name).trim().toLowerCase() === key);
  }, [bundle.classes, stuTargetGrade]);

  const classGroups = useMemo(() => {
    return [...orderedClasses]
      .sort(sortClassLabels)
      .map((gradeLevel) => {
        const key = gradeLevel.trim().toLowerCase();
        const sections = bundle.classes.filter(
          (c) => (c.gradeLevel || c.name).trim().toLowerCase() === key
        );
        const secIds = new Set(sections.map((s) => s.id));
        const studentCount = bundle.students.filter((s) => secIds.has(s.classId)).length;
        return {
          gradeLevel,
          sections,
          studentCount,
          yearLabel: getClassYearLabel(sections),
        };
      });
  }, [orderedClasses, bundle.classes, bundle.students]);

  const studentPlan = useMemo(
    () =>
      planPromoteStudents({
        students: bundle.students,
        classes: bundle.classes,
        studentIds: selectedStudentIds,
        targetClassId: stuTargetClassId,
        targetYear: stuTargetYear,
      }),
    [bundle.students, bundle.classes, selectedStudentIds, stuTargetClassId, stuTargetYear]
  );

  const sectionPlan = useMemo(
    () =>
      planPromoteSections({
        classes: bundle.classes,
        students: bundle.students,
        classCatalog: bundle.institute.classCatalog,
        sectionIds: selectedSectionIds,
        mode: secActionMode,
        targetGradeLevel: secTargetGrade,
        newSectionName: secRenameName,
        targetClassId: secMergeTargetId,
        targetYear: secTargetYear,
      }),
    [
      bundle.classes,
      bundle.students,
      bundle.institute.classCatalog,
      selectedSectionIds,
      secActionMode,
      secTargetGrade,
      secRenameName,
      secMergeTargetId,
      secTargetYear,
    ]
  );

  const classPlan = useMemo(
    () =>
      planPromoteClasses({
        classCatalog: bundle.institute.classCatalog,
        classes: bundle.classes,
        students: bundle.students,
        sourceGradeLevels: selectedGrades,
        targetMap: classTargetMap,
        targetYear: classTargetYear,
      }),
    [bundle.institute.classCatalog, bundle.classes, bundle.students, selectedGrades, classTargetMap, classTargetYear]
  );

  const toggleStudent = (id: string) =>
    setSelectedStudentIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );

  const allVisibleStudentsSelected =
    stuFilteredStudents.length > 0 &&
    stuFilteredStudents.every((s) => selectedStudentIds.includes(s.id));

  const toggleAllVisibleStudents = () => {
    if (allVisibleStudentsSelected) {
      const visibleSet = new Set(stuFilteredStudents.map((s) => s.id));
      setSelectedStudentIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedStudentIds((prev) =>
        Array.from(new Set([...prev, ...stuFilteredStudents.map((s) => s.id)]))
      );
    }
  };

  const toggleSection = (id: string) =>
    setSelectedSectionIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );

  const allSectionsSelected =
    bundle.classes.length > 0 &&
    bundle.classes.every((c) => selectedSectionIds.includes(c.id));

  const toggleAllSections = () =>
    setSelectedSectionIds(allSectionsSelected ? [] : bundle.classes.map((c) => c.id));

  const toggleGrade = (grade: string) =>
    setSelectedGrades((prev) =>
      prev.includes(grade) ? prev.filter((x) => x !== grade) : [...prev, grade]
    );

  const allGradesSelected =
    orderedClasses.length > 0 && orderedClasses.every((g) => selectedGrades.includes(g));

  const toggleAllGrades = () =>
    setSelectedGrades(allGradesSelected ? [] : [...orderedClasses]);

  const classById = useMemo(
    () => new Map<string, ClassSection>(bundle.classes.map((c) => [c.id, c])),
    [bundle.classes]
  );

  const handleConfirmPromote = () => {
    if (activeTab === 'students') {
      if (studentPlan.batchItems.length === 0) return;
      const targetName = studentPlan.targetSection?.name || 'target section';
      const notice =
        studentPlan.movedCount > 0
          ? `Promoted ${studentPlan.movedCount} student${studentPlan.movedCount === 1 ? '' : 's'} to ${targetName}.`
          : `Updated year for ${targetName}.`;
      onCommitBatch(studentPlan.batchItems, notice);
      onClose();
      return;
    }
    if (activeTab === 'sections') {
      if (sectionPlan.batchItems.length === 0) return;
      const notice =
        secActionMode === 'merge-into-section'
          ? `Moved ${sectionPlan.movedStudents} student${sectionPlan.movedStudents === 1 ? '' : 's'} from ${sectionPlan.movedSections} section${sectionPlan.movedSections === 1 ? '' : 's'}.`
          : `Promoted ${sectionPlan.movedSections} section${sectionPlan.movedSections === 1 ? '' : 's'}.`;
      onCommitBatch(sectionPlan.batchItems, notice);
      onClose();
      return;
    }
    if (classPlan.batchItems.length === 0) return;
    onCommitBatch(
      classPlan.batchItems,
      `Promoted ${classPlan.promotedClasses} class${classPlan.promotedClasses === 1 ? '' : 'es'} (${classPlan.movedSections} section${classPlan.movedSections === 1 ? '' : 's'}).`
    );
    onClose();
  };

  const canSubmit =
    activeTab === 'students'
      ? studentPlan.batchItems.length > 0
      : activeTab === 'sections'
      ? sectionPlan.batchItems.length > 0
      : classPlan.batchItems.length > 0;

  return (
    <FormModal
      open={open}
      onClose={onClose}
      title="Promote Students, Sections & Classes"
      subtitle="Bulk promote selected students, move or merge sections, or advance classes to the next year."
      size="xl"
    >
      <div className="space-y-4">
        {/* Segmented Mode Tabs */}
        <div className="grid grid-cols-3 gap-1 p-1 bg-[#F3EFE6] rounded-xl">
          {[
            { id: 'students' as const, label: 'Students', icon: Users },
            { id: 'sections' as const, label: 'Sections', icon: Layers },
            { id: 'classes' as const, label: 'Classes', icon: ArrowUpCircle },
          ].map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
                  active
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* ==================== STUDENTS BULK PROMOTE ==================== */}
        {activeTab === 'students' && (
          <div key="promote-tab-students" className="space-y-4 edunex-tab-enter">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Target Class
                </label>
                <select
                  value={stuTargetGrade}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__add_class__' && onQuickAdd) {
                      onQuickAdd('class', {
                        onCreated: (res) => {
                          setStuTargetGrade(res.gradeLevel || res.label);
                          setStuTargetClassId('');
                        },
                      });
                      return;
                    }
                    setStuTargetGrade(val);
                    const secs = bundle.classes.filter(
                      (c) => (c.gradeLevel || c.name).trim().toLowerCase() === val.trim().toLowerCase()
                    );
                    setStuTargetClassId(secs[0]?.id || '');
                  }}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                >
                  <option value="">Select Class...</option>
                  {orderedClasses.map((g) => (
                    <option key={g} value={g}>
                      {g}
                    </option>
                  ))}
                  {onQuickAdd && <option value="__add_class__">+ Add Class...</option>}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Target Section
                </label>
                <select
                  value={stuTargetClassId}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__add_section__' && onQuickAdd) {
                      onQuickAdd('section', {
                        presetGradeLevel: stuTargetGrade || undefined,
                        onCreated: (res) => {
                          if (res.gradeLevel) setStuTargetGrade(res.gradeLevel);
                          setStuTargetClassId(res.id);
                        },
                      });
                      return;
                    }
                    setStuTargetClassId(val);
                    const picked = bundle.classes.find((c) => c.id === val);
                    if (picked?.academicYear) setStuTargetYear(picked.academicYear);
                  }}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                >
                  <option value="">
                    {!stuTargetGrade
                      ? 'Select Class First'
                      : stuTargetSections.length === 0
                      ? `No sections in ${stuTargetGrade}`
                      : 'Select Section...'}
                  </option>
                  {stuTargetSections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.section}
                      {sec.academicYear ? ` (${sec.academicYear})` : ''}
                    </option>
                  ))}
                  {onQuickAdd && (
                    <option value="__add_section__">
                      {stuTargetGrade ? `+ Add Section to ${stuTargetGrade}...` : '+ Add Section...'}
                    </option>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  Target Section Year (Optional)
                </label>
                <input
                  type="text"
                  value={stuTargetYear}
                  onChange={(e) => setStuTargetYear(e.target.value)}
                  placeholder="2027–2028"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <select
                  value={stuSourceClassId}
                  onChange={(e) => setStuSourceClassId(e.target.value)}
                  className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs font-medium"
                >
                  <option value="all">Filter: All Sections ({bundle.students.length})</option>
                  {bundle.classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({bundle.students.filter((s) => s.classId === c.id).length})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={toggleAllVisibleStudents}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
                >
                  {allVisibleStudentsSelected ? (
                    <CheckSquare className="w-3.5 h-3.5 text-[#1B4332]" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-[#526071]" />
                  )}
                  <span>{allVisibleStudentsSelected ? 'Deselect All' : 'Select All'}</span>
                </button>
              </div>
              <span className="text-xs font-mono text-[#526071] tabular-nums">
                {selectedStudentIds.length} selected
              </span>
            </div>

            <div className="max-h-60 overflow-y-auto rounded-xl border border-[#E5DFD3] bg-white divide-y divide-[#E5DFD3]">
              {stuFilteredStudents.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#526071]">
                  No students in this section.
                </div>
              ) : (
                stuFilteredStudents.map((stu) => {
                  const checked = selectedStudentIds.includes(stu.id);
                  const cls = classById.get(stu.classId);
                  return (
                    <label
                      key={stu.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer hover:bg-[#FAF8F4]"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleStudent(stu.id)}
                          className="w-4 h-4 accent-[#1B4332]"
                        />
                        <span className="font-semibold text-[#1E293B] truncate">
                          {stu.fullName}
                        </span>
                      </span>
                      <span className="font-mono text-[#526071] shrink-0 tabular-nums">
                        {cls?.name || stu.section} · Roll {stu.rollNo}
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            {studentPlan.targetSection && (
              <div className="rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/5 px-4 py-3 text-xs text-[#1E293B]">
                {studentPlan.movedCount > 0 ? (
                  <>
                    Moves <strong>{studentPlan.movedCount}</strong>{' '}
                    {studentPlan.movedCount === 1 ? 'student' : 'students'} to{' '}
                    <strong>{studentPlan.targetSection.name}</strong> with sequential rolls{' '}
                    <span className="font-mono font-semibold">
                      {studentPlan.firstRollNo}–{studentPlan.lastRollNo}
                    </span>
                    .
                  </>
                ) : (
                  'Select students from another section to promote them.'
                )}
              </div>
            )}
          </div>
        )}

        {/* ==================== SECTIONS BULK PROMOTE ==================== */}
        {activeTab === 'sections' && (
          <div key="promote-tab-sections" className="space-y-4 edunex-tab-enter">
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3EFE6] rounded-xl">
              <button
                type="button"
                onClick={() => setSecActionMode('move-section')}
                className={`py-1.5 px-3 rounded-lg text-xs font-semibold ${
                  secActionMode === 'move-section'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071]'
                }`}
              >
                Move Section(s) to Class
              </button>
              <button
                type="button"
                onClick={() => setSecActionMode('merge-into-section')}
                className={`py-1.5 px-3 rounded-lg text-xs font-semibold ${
                  secActionMode === 'merge-into-section'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071]'
                }`}
              >
                Move Students into Section
              </button>
            </div>

            {secActionMode === 'move-section' ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Target Class
                  </label>
                  <select
                    value={secTargetGrade}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__add_class__' && onQuickAdd) {
                        onQuickAdd('class', {
                          onCreated: (res) => setSecTargetGrade(res.gradeLevel || res.label),
                        });
                        return;
                      }
                      setSecTargetGrade(val);
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select Class...</option>
                    {orderedClasses.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                    {onQuickAdd && <option value="__add_class__">+ Add Class...</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    {selectedSectionIds.length === 1 ? 'New Section Name (Optional)' : 'Section Names'}
                  </label>
                  <input
                    type="text"
                    disabled={selectedSectionIds.length !== 1}
                    value={secRenameName}
                    onChange={(e) => setSecRenameName(e.target.value)}
                    placeholder={
                      selectedSectionIds.length === 1 ? 'Keep current' : 'Preserved per section'
                    }
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white disabled:bg-[#F3EFE6]/60 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    New Year
                  </label>
                  <input
                    type="text"
                    value={secTargetYear}
                    onChange={(e) => setSecTargetYear(e.target.value)}
                    placeholder="2027–2028"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Destination Section
                  </label>
                  <select
                    value={secMergeTargetId}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__add_section__' && onQuickAdd) {
                        onQuickAdd('section', {
                          onCreated: (res) => setSecMergeTargetId(res.id),
                        });
                        return;
                      }
                      setSecMergeTargetId(val);
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  >
                    <option value="">Select Destination Section...</option>
                    {bundle.classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                        {c.academicYear ? ` (${c.academicYear})` : ''}
                      </option>
                    ))}
                    {onQuickAdd && <option value="__add_section__">+ Add Section...</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Destination Year (Optional)
                  </label>
                  <input
                    type="text"
                    value={secTargetYear}
                    onChange={(e) => setSecTargetYear(e.target.value)}
                    placeholder="2027–2028"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={toggleAllSections}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
              >
                {allSectionsSelected ? (
                  <CheckSquare className="w-3.5 h-3.5 text-[#1B4332]" />
                ) : (
                  <Square className="w-3.5 h-3.5 text-[#526071]" />
                )}
                <span>{allSectionsSelected ? 'Deselect All' : 'Select All Sections'}</span>
              </button>
              <span className="text-xs font-mono text-[#526071] tabular-nums">
                {selectedSectionIds.length} selected
              </span>
            </div>

            <div className="max-h-60 overflow-y-auto rounded-xl border border-[#E5DFD3] bg-white divide-y divide-[#E5DFD3]">
              {bundle.classes.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#526071]">
                  No sections created yet.
                </div>
              ) : (
                bundle.classes.map((sec) => {
                  const checked = selectedSectionIds.includes(sec.id);
                  const count = bundle.students.filter((s) => s.classId === sec.id).length;
                  return (
                    <label
                      key={sec.id}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs cursor-pointer hover:bg-[#FAF8F4]"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSection(sec.id)}
                          className="w-4 h-4 accent-[#1B4332]"
                        />
                        <span className="font-semibold text-[#1E293B] truncate">{sec.name}</span>
                      </span>
                      <span className="font-mono text-[#526071] shrink-0 tabular-nums">
                        {sec.academicYear || 'No year'} · {count} stu
                      </span>
                    </label>
                  );
                })
              )}
            </div>

            <div className="rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/5 px-4 py-3 text-xs text-[#1E293B]">
              {sectionPlan.movedSections > 0 ? (
                <>
                  Will update <strong>{sectionPlan.movedSections}</strong>{' '}
                  {sectionPlan.movedSections === 1 ? 'section' : 'sections'} affecting{' '}
                  <strong>{sectionPlan.movedStudents}</strong>{' '}
                  {sectionPlan.movedStudents === 1 ? 'student' : 'students'}.
                </>
              ) : (
                'Select one or more sections and pick a destination class or section.'
              )}
            </div>
          </div>
        )}

        {/* ==================== CLASSES BULK PROMOTE ==================== */}
        {activeTab === 'classes' && (
          <div key="promote-tab-classes" className="space-y-4 edunex-tab-enter">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  New Year for Promoted Classes
                </label>
                <input
                  type="text"
                  value={classTargetYear}
                  onChange={(e) => setClassTargetYear(e.target.value)}
                  placeholder="2027–2028"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const nextMap: Record<string, string> = {};
                    for (const g of orderedClasses) {
                      nextMap[g] = suggestNextClassLabel(g, orderedClasses);
                    }
                    setClassTargetMap(nextMap);
                  }}
                  className="rounded-xl border border-[#1B4332]/30 bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1B4332]"
                >
                  Auto-Advance Classes (+1)
                </button>
                <button
                  type="button"
                  onClick={toggleAllGrades}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#1E293B]"
                >
                  {allGradesSelected ? (
                    <CheckSquare className="w-3.5 h-3.5 text-[#1B4332]" />
                  ) : (
                    <Square className="w-3.5 h-3.5 text-[#526071]" />
                  )}
                  <span>{allGradesSelected ? 'Clear All' : 'Select All'}</span>
                </button>
              </div>
            </div>

            <div className="max-h-64 overflow-y-auto rounded-xl border border-[#E5DFD3] bg-white divide-y divide-[#E5DFD3]">
              {classGroups.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#526071]">
                  No classes created yet.
                </div>
              ) : (
                classGroups.map((group) => {
                  const checked = selectedGrades.includes(group.gradeLevel);
                  const currentTarget = classTargetMap[group.gradeLevel] || group.gradeLevel;
                  const targetOptions = Array.from(
                    new Set([
                      ...orderedClasses,
                      suggestNextClassLabel(group.gradeLevel, orderedClasses),
                      currentTarget,
                    ])
                  ).sort(sortClassLabels);
                  return (
                    <div
                      key={group.gradeLevel}
                      className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 px-3.5 py-2.5 text-xs"
                    >
                      <label className="flex items-center gap-2.5 min-w-0 flex-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleGrade(group.gradeLevel)}
                          className="w-4 h-4 accent-[#1B4332]"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1E293B] truncate">
                            {group.gradeLevel}
                          </div>
                          <div className="font-mono text-[11px] text-[#526071] tabular-nums">
                            {group.sections.length} sec · {group.studentCount} stu
                            {group.yearLabel ? ` · ${group.yearLabel}` : ''}
                          </div>
                        </div>
                      </label>
                      <ArrowRight className="w-3.5 h-3.5 text-[#526071] hidden sm:block shrink-0" />
                      <select
                        value={currentTarget}
                        disabled={!checked}
                        onChange={(e) => {
                          const val = e.target.value;
                          if (val === '__add_class__' && onQuickAdd) {
                            onQuickAdd('class', {
                              onCreated: (res) => {
                                const label = res.gradeLevel || res.label;
                                setClassTargetMap((prev) => ({ ...prev, [group.gradeLevel]: label }));
                              },
                            });
                            return;
                          }
                          setClassTargetMap((prev) => ({ ...prev, [group.gradeLevel]: val }));
                        }}
                        className="rounded-lg border border-[#E5DFD3] bg-white disabled:bg-[#F3EFE6]/60 px-2.5 py-1.5 text-xs font-medium min-w-[140px]"
                      >
                        {targetOptions.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt === group.gradeLevel ? `${opt} (Keep)` : opt}
                          </option>
                        ))}
                        {onQuickAdd && <option value="__add_class__">+ Add Class...</option>}
                      </select>
                    </div>
                  );
                })
              )}
            </div>

            <div className="rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/5 px-4 py-3 text-xs text-[#1E293B]">
              {classPlan.promotedClasses > 0 ? (
                <>
                  Will promote <strong>{classPlan.promotedClasses}</strong>{' '}
                  {classPlan.promotedClasses === 1 ? 'class' : 'classes'} (
                  <strong>{classPlan.movedSections}</strong>{' '}
                  {classPlan.movedSections === 1 ? 'section' : 'sections'},{' '}
                  <strong>{classPlan.affectedStudents}</strong>{' '}
                  {classPlan.affectedStudents === 1 ? 'student' : 'students'}).
                </>
              ) : (
                'Select classes and set a new target class or academic year.'
              )}
            </div>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleConfirmPromote}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 text-xs font-semibold text-[#FAF8F4]"
          >
            <ArrowUpCircle className="w-4 h-4" />
            <span>Promote Now</span>
          </button>
        </div>
      </div>
    </FormModal>
  );
};
