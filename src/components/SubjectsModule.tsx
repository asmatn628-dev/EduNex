import React, { useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  ClipboardCheck,
  Edit3,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type {
  ClassSection,
  InstituteBundle,
  SubjectRecord,
  UserRole,
} from '../types/school';
import { FormModal } from './FormModal';

interface SubjectsModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  embedded?: boolean;
  lockedGradeLevel?: string;
  onSaveSubject: (subject: Partial<SubjectRecord>) => void;
  onDeleteSubject: (id: string) => void;
  onOpenTestForSubject?: (subjectName: string) => void;
}

const DEPARTMENT_OPTIONS = [
  'Mathematics & Logic',
  'Natural Sciences',
  'Languages & Literature',
  'Humanities',
  'Computer Science',
  'Arts & Design',
  'Physical Education',
  'Academic Core',
];

export const SubjectsModule: React.FC<SubjectsModuleProps> = ({
  bundle,
  effectiveRole,
  embedded = false,
  lockedGradeLevel,
  onSaveSubject,
  onDeleteSubject,
  onOpenTestForSubject,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const canCreateTest = effectiveRole === 'admin' || effectiveRole === 'teacher';
  const lockedGradeKey = lockedGradeLevel?.trim().toLowerCase() || '';

  const [search, setSearch] = useState('');
  const [filterGradeLevel, setFilterGradeLevel] = useState('all');
  const [filterDept, setFilterDept] = useState('all');
  const [filterClassId, setFilterClassId] = useState('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'archived'>('active');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Create / Edit Subject Form State
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [gradeLevel, setGradeLevel] = useState(lockedGradeLevel || '');
  const [department, setDepartment] = useState('Mathematics & Logic');
  const [description, setDescription] = useState('');
  const [credits, setCredits] = useState('3');
  const [weeklyPeriods, setWeeklyPeriods] = useState('4');
  const [passingScore, setPassingScore] = useState('60');
  const [maxScore, setMaxScore] = useState('100');
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);

  // Quick Assign Teachers Pop-Up State
  const [assigningTeachersSub, setAssigningTeachersSub] = useState<SubjectRecord | null>(null);
  const [quickTeacherIds, setQuickTeacherIds] = useState<string[]>([]);

  const subjects = bundle.subjects || [];

  const relevantClasses = useMemo(() => {
    if (!lockedGradeKey) return bundle.classes;
    return bundle.classes.filter(
      (c) => (c.gradeLevel || '').trim().toLowerCase() === lockedGradeKey
    );
  }, [bundle.classes, lockedGradeKey]);

  const gradeLevels = useMemo(() => {
    const set = new Set<string>();
    for (const c of bundle.classes) {
      if (c.gradeLevel?.trim()) set.add(c.gradeLevel.trim());
    }
    for (const s of subjects) {
      if (s.gradeLevel?.trim()) set.add(s.gradeLevel.trim());
    }
    return Array.from(set).sort();
  }, [bundle.classes, subjects]);

  const classSectionsByGrade = useMemo(() => {
    const map = new Map<string, ClassSection[]>();
    for (const cls of relevantClasses) {
      const key = (cls.gradeLevel || 'Other').trim();
      const list = map.get(key) || [];
      list.push(cls);
      map.set(key, list);
    }
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [relevantClasses]);

  const departments = useMemo(() => {
    const set = new Set<string>(DEPARTMENT_OPTIONS);
    for (const s of subjects) {
      if (s.department) set.add(s.department);
    }
    return Array.from(set).sort();
  }, [subjects]);

  const getSubjectEffectiveGrade = (sub: SubjectRecord): string => {
    if (sub.gradeLevel?.trim()) return sub.gradeLevel.trim();
    const linkedGrades = Array.from(
      new Set(
        bundle.classes
          .filter((c) => sub.classIds.includes(c.id))
          .map((c) => c.gradeLevel?.trim())
          .filter((g): g is string => Boolean(g))
      )
    );
    return linkedGrades.join(', ');
  };

  const scopedSubjects = useMemo(() => {
    if (!lockedGradeKey) return subjects;
    return subjects.filter((sub) => {
      const subGrade = (sub.gradeLevel || '').trim().toLowerCase();
      const matchesLinkedSection = bundle.classes.some(
        (c) =>
          sub.classIds.includes(c.id) &&
          (c.gradeLevel || '').trim().toLowerCase() === lockedGradeKey
      );
      return subGrade === lockedGradeKey || matchesLinkedSection;
    });
  }, [subjects, bundle.classes, lockedGradeKey]);

  const filteredSubjects = useMemo(() => {
    return scopedSubjects.filter((sub) => {
      if (filterStatus !== 'all' && sub.status !== filterStatus) return false;
      if (filterDept !== 'all' && sub.department !== filterDept) return false;
      if (filterClassId !== 'all' && !sub.classIds.includes(filterClassId)) return false;
      if (!lockedGradeKey && filterGradeLevel !== 'all') {
        const subGrade = sub.gradeLevel?.trim().toLowerCase();
        const matchesLinkedSection = bundle.classes.some(
          (c) =>
            sub.classIds.includes(c.id) &&
            (c.gradeLevel || '').trim().toLowerCase() === filterGradeLevel.toLowerCase()
        );
        if (subGrade !== filterGradeLevel.toLowerCase() && !matchesLinkedSection) return false;
      }
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const matches =
          sub.name.toLowerCase().includes(q) ||
          sub.code.toLowerCase().includes(q) ||
          (sub.gradeLevel || '').toLowerCase().includes(q) ||
          sub.department.toLowerCase().includes(q) ||
          sub.description.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [
    scopedSubjects,
    bundle.classes,
    filterStatus,
    filterDept,
    filterClassId,
    filterGradeLevel,
    lockedGradeKey,
    search,
  ]);

  const activeSubjects = useMemo(
    () => scopedSubjects.filter((s) => s.status === 'active'),
    [scopedSubjects]
  );

  const totalWeeklyPeriods = useMemo(
    () => activeSubjects.reduce((sum, s) => sum + (s.weeklyPeriods || 0), 0),
    [activeSubjects]
  );

  const assignedCoveragePct = useMemo(() => {
    if (activeSubjects.length === 0) return 0;
    const withTeacher = activeSubjects.filter((s) => s.teacherIds.length > 0).length;
    return Math.round((withTeacher / activeSubjects.length) * 100);
  }, [activeSubjects]);

  const subjectMetricsMap = useMemo(() => {
    const map = new Map<
      string,
      { assessmentsCount: number; meanPct: number; passRate: number }
    >();
    for (const sub of scopedSubjects) {
      const matching = bundle.grades.filter(
        (g) => g.subject.trim().toLowerCase() === sub.name.trim().toLowerCase()
      );
      if (matching.length === 0) {
        map.set(sub.id, { assessmentsCount: 0, meanPct: 0, passRate: 0 });
        continue;
      }
      const meanPct =
        Math.round(
          (matching.reduce((sum, g) => sum + g.percentage, 0) / matching.length) * 10
        ) / 10;
      const passed = matching.filter((g) => g.percentage >= sub.passingScore).length;
      const passRate = Math.round((passed / matching.length) * 100);
      map.set(sub.id, { assessmentsCount: matching.length, meanPct, passRate });
    }
    return map;
  }, [scopedSubjects, bundle.grades]);

  const overallPassRate = useMemo(() => {
    const subjectThreshold = new Map(
      scopedSubjects.map((s) => [s.name.trim().toLowerCase(), s.passingScore])
    );
    const matchingGrades = lockedGradeKey
      ? bundle.grades.filter((g) => subjectThreshold.has(g.subject.trim().toLowerCase()))
      : bundle.grades;
    if (matchingGrades.length === 0) return 100;
    const passed = matchingGrades.filter((g) => {
      const threshold = subjectThreshold.get(g.subject.trim().toLowerCase()) ?? 60;
      return g.percentage >= threshold;
    }).length;
    return Math.round((passed / matchingGrades.length) * 100);
  }, [scopedSubjects, bundle.grades, lockedGradeKey]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setCode('');
    setGradeLevel(lockedGradeLevel || (filterGradeLevel !== 'all' ? filterGradeLevel : ''));
    setDepartment('Mathematics & Logic');
    setDescription('');
    setCredits('3');
    setWeeklyPeriods('4');
    setPassingScore('60');
    setMaxScore('100');
    setStatus('active');
    setSelectedTeacherIds([]);
    setSelectedClassIds([]);
    setShowForm(true);
  };

  const openEdit = (sub: SubjectRecord) => {
    setEditingId(sub.id);
    setName(sub.name);
    setCode(sub.code);
    setGradeLevel(sub.gradeLevel || lockedGradeLevel || '');
    setDepartment(sub.department || 'Academic Core');
    setDescription(sub.description || '');
    setCredits(String(sub.credits ?? 3));
    setWeeklyPeriods(String(sub.weeklyPeriods ?? 4));
    setPassingScore(String(sub.passingScore ?? 60));
    setMaxScore(String(sub.maxScore ?? 100));
    setStatus(sub.status);
    setSelectedTeacherIds(sub.teacherIds || []);
    setSelectedClassIds(sub.classIds || []);
    setShowForm(true);
  };

  const openAssignTeachers = (sub: SubjectRecord) => {
    setAssigningTeachersSub(sub);
    setQuickTeacherIds(sub.teacherIds || []);
  };

  const handleSaveQuickTeachers = (e: React.FormEvent) => {
    e.preventDefault();
    if (!assigningTeachersSub) return;
    onSaveSubject({
      ...assigningTeachersSub,
      teacherIds: quickTeacherIds,
    });
    setAssigningTeachersSub(null);
  };

  const toggleSelection = (list: string[], id: string, setter: (next: string[]) => void) => {
    if (list.includes(id)) setter(list.filter((item) => item !== id));
    else setter([...list, id]);
  };

  const toggleGradeSections = (sections: ClassSection[]) => {
    const ids = sections.map((s) => s.id);
    const allSelected = ids.length > 0 && ids.every((id) => selectedClassIds.includes(id));
    if (allSelected) {
      setSelectedClassIds((prev) => prev.filter((id) => !ids.includes(id)));
    } else {
      setSelectedClassIds((prev) => Array.from(new Set([...prev, ...ids])));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const cleanName = name.trim();
    const suggestedCode =
      code.trim().toUpperCase() ||
      `${cleanName.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'SUB'}-${Math.floor(100 + Math.random() * 900)}`;

    onSaveSubject({
      id: editingId || undefined,
      name: cleanName,
      code: suggestedCode,
      gradeLevel: (lockedGradeLevel || gradeLevel).trim(),
      department: department.trim() || 'Academic Core',
      description: description.trim(),
      credits: Number(credits || 3),
      weeklyPeriods: Number(weeklyPeriods || 4),
      passingScore: Number(passingScore || 60),
      maxScore: Number(maxScore || 100),
      teacherIds: selectedTeacherIds,
      classIds: selectedClassIds,
      status,
    });
    setShowForm(false);
    setStatusNotice(`Prepared subject "${cleanName}" (${suggestedCode}).`);
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
          <div>
            <p className="text-xs text-[#526071]">
              Curriculum Catalog · Credits · Teacher & Section Assignments · Pass Thresholds
            </p>
            <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
              Subjects & Curriculum Management
            </h1>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[42px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Subject</span>
            </button>
          )}
        </div>
      )}

      {embedded && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-[#526071]">
            {lockedGradeLevel
              ? `Subjects for ${lockedGradeLevel}. Assign faculty teachers and share subjects across any sections in ${lockedGradeLevel}.`
              : 'Define subjects, assign faculty teachers, and share subjects across classes and sections.'}
          </p>
          {isAdmin && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>{lockedGradeLevel ? `Add ${lockedGradeLevel} Subject` : 'Add Subject'}</span>
            </button>
          )}
        </div>
      )}

      {statusNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3">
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

      {/* KPI Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Active Subjects</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {activeSubjects.length}
          </div>
          <div className="mt-1 text-xs text-[#526071]">
            {scopedSubjects.length - activeSubjects.length} archived
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Weekly Teaching Load</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
            {totalWeeklyPeriods} hrs
          </div>
          <div className="mt-1 text-xs text-[#526071]">
            Across {relevantClasses.length} sections
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Faculty Coverage</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1E293B] tabular-nums">
            {assignedCoveragePct}%
          </div>
          <div className="mt-1 text-xs text-[#526071]">
            Subjects with assigned teacher
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Test Pass Rate</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
            {overallPassRate}%
          </div>
          <div className="mt-1 text-xs text-[#526071] tabular-nums">
            Evaluated assessments
          </div>
        </div>
      </section>

      {/* Create / Edit Subject Pop-Up Modal */}
      <FormModal
        open={showForm && isAdmin}
        onClose={() => setShowForm(false)}
        title={editingId ? 'Edit Subject Configuration' : 'Create New Subject'}
        subtitle={
          lockedGradeLevel
            ? `${lockedGradeLevel} · Assign faculty teachers and link across sections`
            : `${bundle.institute.name} · Assign under a Class and share across multiple Sections`
        }
        size="xl"
      >
        <form onSubmit={handleSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Subject Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Organic Chemistry"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Subject Code
              </label>
              <input
                type="text"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="Auto-generated"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Class / Grade Level
              </label>
              <input
                type="text"
                list="edunex-subject-grade-levels"
                readOnly={Boolean(lockedGradeLevel)}
                value={lockedGradeLevel || gradeLevel}
                onChange={(e) => setGradeLevel(e.target.value)}
                placeholder="e.g. Grade 10 (or leave blank)"
                className={`w-full rounded-xl border border-[#E5DFD3] px-3 py-2 text-sm ${
                  lockedGradeLevel ? 'bg-[#F3EFE6] font-semibold text-[#1B4332]' : 'bg-white'
                }`}
              />
              <datalist id="edunex-subject-grade-levels">
                {gradeLevels.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Department
              </label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                {departments.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Credits</label>
              <input
                type="number"
                min={0}
                max={20}
                step={0.5}
                value={credits}
                onChange={(e) => setCredits(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Weekly Periods
              </label>
              <input
                type="number"
                min={1}
                max={40}
                value={weeklyPeriods}
                onChange={(e) => setWeeklyPeriods(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Passing Score (%)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={passingScore}
                onChange={(e) => setPassingScore(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Default Test Max
              </label>
              <input
                type="number"
                min={1}
                max={1000}
                value={maxScore}
                onChange={(e) => setMaxScore(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'archived')}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                <option value="active">Active</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">
              Syllabus Summary & Objectives
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Outline core topics, textbooks, or assessment structure..."
              className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-semibold text-[#1E293B]">
                  Share Across Class Sections ({selectedClassIds.length} selected)
                </div>
              </div>
              {classSectionsByGrade.length === 0 ? (
                <p className="text-xs text-[#526071]">
                  No sections created yet. Add sections under this class first.
                </p>
              ) : (
                <div className="space-y-3 max-h-52 overflow-y-auto pr-1">
                  {classSectionsByGrade.map(([grpGrade, sections]) => {
                    const allSelected = sections.every((s) => selectedClassIds.includes(s.id));
                    const isPrimaryClass =
                      (lockedGradeLevel || gradeLevel).trim().toLowerCase() ===
                      grpGrade.toLowerCase();
                    return (
                      <div
                        key={grpGrade}
                        className={`rounded-xl border p-2.5 space-y-2 ${
                          isPrimaryClass
                            ? 'border-[#1B4332]/40 bg-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-[#FAF8F4]/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              if (!lockedGradeLevel) setGradeLevel(grpGrade);
                            }}
                            className="text-xs font-semibold text-[#1E293B] hover:text-[#1B4332]"
                            title={`Use ${grpGrade} as subject class`}
                          >
                            {grpGrade} ({sections.length}{' '}
                            {sections.length === 1 ? 'section' : 'sections'})
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (!lockedGradeLevel && !gradeLevel.trim()) setGradeLevel(grpGrade);
                              toggleGradeSections(sections);
                            }}
                            className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                          >
                            {allSelected ? 'Clear all' : 'Select all sections'}
                          </button>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {sections.map((cls) => {
                            const checked = selectedClassIds.includes(cls.id);
                            return (
                              <button
                                key={cls.id}
                                type="button"
                                onClick={() =>
                                  toggleSelection(selectedClassIds, cls.id, setSelectedClassIds)
                                }
                                className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                                  checked
                                    ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                                    : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
                                }`}
                              >
                                Sec {cls.section}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 space-y-2">
              <div className="text-xs font-semibold text-[#1E293B]">
                Assign Faculty Teachers ({selectedTeacherIds.length} selected)
              </div>
              {bundle.teachers.length === 0 ? (
                <p className="text-xs text-[#526071]">
                  No teachers added yet. Add teachers in Manage Campus to assign them here.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2 max-h-52 overflow-y-auto">
                  {bundle.teachers.map((tch) => {
                    const checked = selectedTeacherIds.includes(tch.id);
                    return (
                      <button
                        key={tch.id}
                        type="button"
                        onClick={() =>
                          toggleSelection(selectedTeacherIds, tch.id, setSelectedTeacherIds)
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          checked
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:text-[#1E293B]'
                        }`}
                      >
                        {tch.fullName}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4]"
            >
              {editingId ? 'Update Subject' : 'Save Subject'}
            </button>
          </div>
        </form>
      </FormModal>

      {/* Quick Assign Teachers Pop-Up Modal */}
      <FormModal
        open={Boolean(assigningTeachersSub) && isAdmin}
        onClose={() => setAssigningTeachersSub(null)}
        title={`Assign Teachers · ${assigningTeachersSub?.name || ''}`}
        subtitle={
          assigningTeachersSub
            ? `Code ${assigningTeachersSub.code} · Select faculty members teaching this subject`
            : undefined
        }
        size="md"
      >
        <form onSubmit={handleSaveQuickTeachers} className="space-y-4">
          {bundle.teachers.length === 0 ? (
            <p className="text-xs text-[#526071]">
              No teachers added yet. Add teachers in Manage Campus → Teachers first.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-64 overflow-y-auto pr-1">
              {bundle.teachers.map((tch) => {
                const checked = quickTeacherIds.includes(tch.id);
                return (
                  <button
                    key={tch.id}
                    type="button"
                    onClick={() => toggleSelection(quickTeacherIds, tch.id, setQuickTeacherIds)}
                    className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${
                      checked
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:bg-[#F3EFE6]'
                    }`}
                  >
                    <div className="text-xs font-semibold truncate">{tch.fullName}</div>
                    <div
                      className={`text-[11px] truncate ${
                        checked ? 'text-[#D4A373]' : 'text-[#526071]'
                      }`}
                    >
                      {tch.department || 'Faculty'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E5DFD3]">
            <button
              type="button"
              onClick={() => setAssigningTeachersSub(null)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4]"
            >
              Save Teacher Assignment
            </button>
          </div>
        </form>
      </FormModal>

      {/* Search & Filters */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subject name, code, class, or syllabus..."
            className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-9 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear subject search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[#526071] hover:text-[#1E293B]"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {!lockedGradeLevel && gradeLevels.length > 0 && (
          <select
            value={filterGradeLevel}
            onChange={(e) => setFilterGradeLevel(e.target.value)}
            className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
          >
            <option value="all">All Class Levels</option>
            {gradeLevels.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>
        )}

        <select
          value={filterDept}
          onChange={(e) => setFilterDept(e.target.value)}
          className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
        >
          <option value="all">All Departments</option>
          {departments.map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>

        {relevantClasses.length > 0 && (
          <select
            value={filterClassId}
            onChange={(e) => setFilterClassId(e.target.value)}
            className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
          >
            <option value="all">
              {lockedGradeLevel ? `All Sections in ${lockedGradeLevel}` : 'All Sections'}
            </option>
            {relevantClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}

        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value as 'all' | 'active' | 'archived')}
          className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
        >
          <option value="active">Active Only</option>
          <option value="archived">Archived</option>
          <option value="all">All Statuses</option>
        </select>
      </div>

      {/* Subjects Catalog */}
      {filteredSubjects.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-3">
          <BookOpen className="w-7 h-7 text-[#526071] mx-auto" />
          <div className="text-sm font-semibold text-[#1E293B]">
            {scopedSubjects.length === 0
              ? 'No subjects configured yet'
              : 'No subjects match your current filters'}
          </div>
          <p className="text-xs text-[#526071] max-w-md mx-auto">
            {scopedSubjects.length === 0
              ? isAdmin
                ? 'Add your first curriculum subject with credits, faculty assignments, and passing thresholds.'
                : 'Ask your school administrator to assign subjects to your section.'
              : 'Try adjusting your search query, department, section, or status filter.'}
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {(search || filterGradeLevel !== 'all' || filterDept !== 'all' || filterClassId !== 'all' || filterStatus !== 'active') && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setFilterGradeLevel('all');
                  setFilterDept('all');
                  setFilterClassId('all');
                  setFilterStatus('active');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
            {isAdmin && scopedSubjects.length === 0 && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[38px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add First Subject</span>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filteredSubjects.map((sub) => {
            const assignedTeachers = bundle.teachers.filter((t) =>
              sub.teacherIds.includes(t.id)
            );
            const assignedClasses = bundle.classes.filter((c) =>
              sub.classIds.includes(c.id)
            );
            const metrics = subjectMetricsMap.get(sub.id) || {
              assessmentsCount: 0,
              meanPct: 0,
              passRate: 0,
            };

            return (
              <div
                key={sub.id}
                className={`bg-white rounded-2xl border p-5 flex flex-col justify-between gap-4 ${
                  sub.status === 'archived'
                    ? 'border-[#E5DFD3] opacity-75'
                    : 'border-[#E5DFD3]'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap text-xs text-[#526071]">
                        <span className="font-mono text-[11px] font-semibold text-[#1B4332]">
                          {sub.code}
                        </span>
                        {getSubjectEffectiveGrade(sub) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-[#1E293B]">
                              {getSubjectEffectiveGrade(sub)}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{sub.department}</span>
                        {sub.status === 'archived' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-amber-700">Archived</span>
                          </>
                        )}
                      </div>
                      <h3 className="font-display text-lg font-semibold text-[#1E293B] mt-1 truncate">
                        {sub.name}
                      </h3>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openAssignTeachers(sub)}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                          title="Assign teachers"
                        >
                          <Users className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(sub)}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                          title="Edit subject"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const nextStatus = sub.status === 'active' ? 'archived' : 'active';
                            onSaveSubject({ ...sub, status: nextStatus });
                          }}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                          title={sub.status === 'active' ? 'Archive subject' : 'Restore subject'}
                        >
                          {sub.status === 'active' ? (
                            <Archive className="w-4 h-4" />
                          ) : (
                            <RotateCcw className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSubject(sub.id)}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                          title="Delete subject"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>

                  {sub.description && (
                    <p className="mt-2 text-xs text-[#526071] leading-relaxed line-clamp-2">
                      {sub.description}
                    </p>
                  )}

                  <div className="mt-3 pt-3 border-t border-[#E5DFD3] grid grid-cols-3 gap-2 text-xs">
                    <div>
                      <div className="text-[11px] text-[#526071]">Credits</div>
                      <div className="font-mono font-semibold text-[#1E293B] tabular-nums">
                        {sub.credits}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#526071]">Periods / Wk</div>
                      <div className="font-mono font-semibold text-[#1E293B] tabular-nums">
                        {sub.weeklyPeriods}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] text-[#526071]">Pass / Max</div>
                      <div className="font-mono font-semibold text-[#1B4332] tabular-nums">
                        {sub.passingScore}% / {sub.maxScore}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 space-y-1.5 text-xs text-[#526071]">
                    <div>
                      Sections:{' '}
                      <strong className="text-[#1E293B]">
                        {assignedClasses.length > 0
                          ? assignedClasses.map((c) => c.name).join(', ')
                          : 'Unassigned'}
                      </strong>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        Faculty:{' '}
                        <strong className="text-[#1E293B]">
                          {assignedTeachers.length > 0
                            ? assignedTeachers.map((t) => t.fullName).join(', ')
                            : 'Not assigned'}
                        </strong>
                      </div>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => openAssignTeachers(sub)}
                          className="text-[11px] font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                        >
                          Assign Teachers
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-[#E5DFD3] flex items-center justify-between gap-2 text-xs">
                  <div className="font-mono text-[#526071] tabular-nums">
                    {metrics.assessmentsCount > 0
                      ? `${metrics.assessmentsCount} tests · ${metrics.meanPct}% avg · ${metrics.passRate}% pass`
                      : 'No tests logged yet'}
                  </div>

                  {canCreateTest && onOpenTestForSubject && sub.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => onOpenTestForSubject(sub.name)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#1B4332]/30 bg-[#FAF8F4] hover:bg-[#1B4332] hover:text-[#FAF8F4] px-2.5 py-1.5 font-semibold text-[#1B4332] transition-colors whitespace-nowrap"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      <span>Run Test</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
