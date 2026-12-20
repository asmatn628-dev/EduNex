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
} from 'lucide-react';
import type {
  InstituteBundle,
  SubjectRecord,
  UserRole,
} from '../types/school';

interface SubjectsModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  embedded?: boolean;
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
  onSaveSubject,
  onDeleteSubject,
  onOpenTestForSubject,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const canCreateTest = effectiveRole === 'admin' || effectiveRole === 'teacher';

  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState('all');
  const [filterClassId, setFilterClassId] = useState('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'active' | 'archived'>('active');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Create / Edit Subject Form State
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [department, setDepartment] = useState('Mathematics & Logic');
  const [description, setDescription] = useState('');
  const [credits, setCredits] = useState('3');
  const [weeklyPeriods, setWeeklyPeriods] = useState('4');
  const [passingScore, setPassingScore] = useState('60');
  const [maxScore, setMaxScore] = useState('100');
  const [status, setStatus] = useState<'active' | 'archived'>('active');
  const [selectedTeacherIds, setSelectedTeacherIds] = useState<string[]>([]);
  const [selectedClassIds, setSelectedClassIds] = useState<string[]>([]);

  const subjects = bundle.subjects || [];

  const departments = useMemo(() => {
    const set = new Set<string>(DEPARTMENT_OPTIONS);
    for (const s of subjects) {
      if (s.department) set.add(s.department);
    }
    return Array.from(set).sort();
  }, [subjects]);

  const filteredSubjects = useMemo(() => {
    return subjects.filter((sub) => {
      if (filterStatus !== 'all' && sub.status !== filterStatus) return false;
      if (filterDept !== 'all' && sub.department !== filterDept) return false;
      if (filterClassId !== 'all' && !sub.classIds.includes(filterClassId)) return false;
      if (search.trim()) {
        const q = search.trim().toLowerCase();
        const matches =
          sub.name.toLowerCase().includes(q) ||
          sub.code.toLowerCase().includes(q) ||
          sub.department.toLowerCase().includes(q) ||
          sub.description.toLowerCase().includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [subjects, filterStatus, filterDept, filterClassId, search]);

  const activeSubjects = useMemo(
    () => subjects.filter((s) => s.status === 'active'),
    [subjects]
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
    for (const sub of subjects) {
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
  }, [subjects, bundle.grades]);

  const overallPassRate = useMemo(() => {
    const subjectThreshold = new Map(
      subjects.map((s) => [s.name.trim().toLowerCase(), s.passingScore])
    );
    if (bundle.grades.length === 0) return 100;
    const passed = bundle.grades.filter((g) => {
      const threshold = subjectThreshold.get(g.subject.trim().toLowerCase()) ?? 60;
      return g.percentage >= threshold;
    }).length;
    return Math.round((passed / bundle.grades.length) * 100);
  }, [subjects, bundle.grades]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setCode('');
    setDepartment('Mathematics & Logic');
    setDescription('');
    setCredits('3');
    setWeeklyPeriods('4');
    setPassingScore('60');
    setMaxScore('100');
    setStatus('active');
    setSelectedTeacherIds(bundle.teachers[0]?.id ? [bundle.teachers[0].id] : []);
    setSelectedClassIds(bundle.classes.map((c) => c.id));
    setShowForm(true);
  };

  const openEdit = (sub: SubjectRecord) => {
    setEditingId(sub.id);
    setName(sub.name);
    setCode(sub.code);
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

  const toggleSelection = (list: string[], id: string, setter: (next: string[]) => void) => {
    if (list.includes(id)) setter(list.filter((item) => item !== id));
    else setter([...list, id]);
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
    setStatusNotice(`Saved subject "${cleanName}" (${suggestedCode}).`);
  };

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
          <div>
            <p className="text-xs text-[#526071]">
              Curriculum Catalog · Credits · Teacher & Class Assignments · Test Pass Thresholds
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
            Define subjects, credit hours, passing scores, and assign faculty and classes. Changes sync automatically to class rosters and testing forms.
          </p>
          {isAdmin && (
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Subject</span>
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
            {subjects.length - activeSubjects.length} archived
          </div>
        </div>
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-5">
          <div className="text-xs text-[#526071]">Weekly Teaching Load</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#1B4332] tabular-nums">
            {totalWeeklyPeriods} hrs
          </div>
          <div className="mt-1 text-xs text-[#526071]">
            Across {bundle.classes.length} sections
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
            {bundle.grades.length} assessments evaluated
          </div>
        </div>
      </section>

      {/* Create / Edit Subject Form */}
      {showForm && isAdmin && (
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              {editingId ? 'Edit Subject Configuration' : 'Create New Subject'}
            </h2>
            <span className="font-mono text-xs text-[#526071]">
              {bundle.institute.name} · {bundle.institute.academicYear}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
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
                placeholder="Auto-generated (e.g. CHEM-201)"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono uppercase"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Department
              </label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Status</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value as 'active' | 'archived')}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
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
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-4">
              <div className="text-xs font-semibold text-[#1E293B] mb-2">
                Assign to Classes & Sections ({selectedClassIds.length} selected)
              </div>
              {bundle.classes.length === 0 ? (
                <p className="text-xs text-[#526071]">No classes created yet.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {bundle.classes.map((cls) => {
                    const checked = selectedClassIds.includes(cls.id);
                    return (
                      <button
                        key={cls.id}
                        type="button"
                        onClick={() =>
                          toggleSelection(selectedClassIds, cls.id, setSelectedClassIds)
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          checked
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
                        }`}
                      >
                        {cls.name}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-4">
              <div className="text-xs font-semibold text-[#1E293B] mb-2">
                Assign Faculty Teachers ({selectedTeacherIds.length} selected)
              </div>
              {bundle.teachers.length === 0 ? (
                <p className="text-xs text-[#526071]">
                  No teachers added yet. Add teachers in Manage Campus to assign them here.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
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
                            : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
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

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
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
      )}

      {/* Search & Filters */}
      <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search subject name, code, or syllabus..."
            className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
          />
        </div>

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

        {bundle.classes.length > 0 && (
          <select
            value={filterClassId}
            onChange={(e) => setFilterClassId(e.target.value)}
            className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
          >
            <option value="all">All Classes</option>
            {bundle.classes.map((c) => (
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
        <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-2">
          <BookOpen className="w-7 h-7 text-[#526071] mx-auto" />
          <div className="text-sm font-semibold text-[#1E293B]">
            No subjects match your current filter
          </div>
          <p className="text-xs text-[#526071]">
            {isAdmin
              ? 'Click "Add Subject" above to create a curriculum subject with credits, teachers, and passing thresholds.'
              : 'Ask your school administrator to assign subjects to your section.'}
          </p>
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
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono text-[11px] font-semibold text-[#1B4332] bg-[#F3EFE6] px-2 py-0.5 rounded">
                          {sub.code}
                        </span>
                        <span className="text-[11px] text-[#526071] truncate">
                          {sub.department}
                        </span>
                        {sub.status === 'archived' && (
                          <span className="text-[10px] font-semibold uppercase text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                            Archived
                          </span>
                        )}
                      </div>
                      <h3 className="font-display text-lg font-semibold text-[#1E293B] mt-1.5 truncate">
                        {sub.name}
                      </h3>
                    </div>

                    {isAdmin && (
                      <div className="flex items-center gap-1 shrink-0">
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
                            setStatusNotice(
                              `${nextStatus === 'archived' ? 'Archived' : 'Restored'} subject "${sub.name}".`
                            );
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
                          onClick={() => {
                            onDeleteSubject(sub.id);
                            setStatusNotice(`Deleted subject "${sub.name}".`);
                          }}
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
                      Classes:{' '}
                      <strong className="text-[#1E293B]">
                        {assignedClasses.length > 0
                          ? assignedClasses.map((c) => c.name).join(', ')
                          : 'Unassigned'}
                      </strong>
                    </div>
                    <div>
                      Faculty:{' '}
                      <strong className="text-[#1E293B]">
                        {assignedTeachers.length > 0
                          ? assignedTeachers.map((t) => t.fullName).join(', ')
                          : 'Not assigned'}
                      </strong>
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
