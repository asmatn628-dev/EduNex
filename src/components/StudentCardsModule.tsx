import React, { useState } from 'react';
import { CreditCard, Edit3, FileDown, Plus, RotateCw, Upload } from 'lucide-react';
import type { InstituteBundle, StudentRecord, UserRole } from '../types/school';
import { exportStudentIdCardPdf } from '../services/pdfGenerator';
import { AvatarBox } from './AvatarBox';
import { FormModal } from './FormModal';

interface StudentCardsModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  token: string | null;
  focusedStudentId?: string;
  onSaveStudent: (student: Partial<StudentRecord>) => void;
}

export const StudentCardsModule: React.FC<StudentCardsModuleProps> = ({
  bundle,
  effectiveRole,
  token,
  focusedStudentId,
  onSaveStudent,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const [selectedId, setSelectedId] = useState<string>(
    focusedStudentId || bundle.students[0]?.id || ''
  );
  const [template, setTemplate] = useState<'classic' | 'horizontal' | 'compact'>('classic');
  const [showBack, setShowBack] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Add student form
  const [fullName, setFullName] = useState('');
  const [gradeLevelFilter, setGradeLevelFilter] = useState(bundle.classes[0]?.gradeLevel || '');
  const [classId, setClassId] = useState(bundle.classes[0]?.id || '');
  const [rollNo, setRollNo] = useState('01');
  const [studentPhone, setStudentPhone] = useState('');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [bloodGroup, setBloodGroup] = useState('O+');

  const classGradeOptions = React.useMemo(
    () =>
      Array.from(
        new Set(bundle.classes.map((c) => (c.gradeLevel || '').trim()).filter(Boolean))
      ).sort(),
    [bundle.classes]
  );

  const sectionOptionsForGrade = React.useMemo(() => {
    const g = gradeLevelFilter.trim().toLowerCase();
    if (!g) return bundle.classes;
    const filtered = bundle.classes.filter(
      (c) => (c.gradeLevel || '').trim().toLowerCase() === g
    );
    return filtered.length > 0 ? filtered : bundle.classes;
  }, [bundle.classes, gradeLevelFilter]);

  const activeStudent =
    bundle.students.find((s) => s.id === (focusedStudentId || selectedId)) || bundle.students[0];
  const activeClass = bundle.classes.find((c) => c.id === activeStudent?.classId);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token || !activeStudent) return;
    setUploadingPhoto(true);
    try {
      const form = new FormData();
      form.append('category', 'students');
      form.append('file', file);
      const res = await fetch('/api/storage/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (res.ok && data.key) {
        onSaveStudent({
          ...activeStudent,
          photoKey: data.key,
          photoUrl: undefined,
        });
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  const openCreateStudentModal = () => {
    setEditingStudentId(null);
    setFullName('');
    setGradeLevelFilter(bundle.classes[0]?.gradeLevel || '');
    setClassId(bundle.classes[0]?.id || '');
    setRollNo(String(bundle.students.length + 1).padStart(2, '0'));
    setStudentPhone('');
    setGuardianName('');
    setGuardianPhone('');
    setGuardianEmail('');
    setBloodGroup('O+');
    setShowAddForm(true);
  };

  const openEditStudentModal = (stu: StudentRecord) => {
    const stuCls = bundle.classes.find((c) => c.id === stu.classId);
    setEditingStudentId(stu.id);
    setFullName(stu.fullName);
    setGradeLevelFilter(stuCls?.gradeLevel || bundle.classes[0]?.gradeLevel || '');
    setClassId(stu.classId);
    setRollNo(stu.rollNo);
    setStudentPhone(stu.phone || '');
    setGuardianName(stu.guardianName || '');
    setGuardianPhone(stu.guardianPhone || '');
    setGuardianEmail(stu.guardianEmail || '');
    setBloodGroup(stu.bloodGroup || 'O+');
    setShowAddForm(true);
  };

  const handleCreateStudent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !classId) return;
    const cls = bundle.classes.find((c) => c.id === classId);
    onSaveStudent({
      id: editingStudentId || undefined,
      fullName: fullName.trim(),
      classId,
      section: cls?.section || 'A',
      rollNo: rollNo.trim() || '01',
      phone: studentPhone.trim(),
      guardianName: guardianName.trim() || 'Parent / Guardian',
      guardianPhone: guardianPhone.trim(),
      guardianEmail: guardianEmail.trim(),
      bloodGroup,
      status: 'active',
    });
    setFullName('');
    setRollNo(String(bundle.students.length + 2).padStart(2, '0'));
    setStudentPhone('');
    setGuardianName('');
    setGuardianPhone('');
    setGuardianEmail('');
    setEditingStudentId(null);
    setShowAddForm(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Digital Campus ID Cards · Printable PDF Templates · Student Photos
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Student Directory & ID Cards
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <button
              type="button"
              onClick={openCreateStudentModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Enroll Student</span>
            </button>
          )}
          {activeStudent && (
            <button
              type="button"
              onClick={() =>
                exportStudentIdCardPdf({
                  institute: bundle.institute,
                  student: activeStudent,
                  classSection: activeClass,
                  template,
                })
              }
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <FileDown className="w-4 h-4" />
              <span>Export ID Card PDF</span>
            </button>
          )}
        </div>
      </div>

      <FormModal
        isOpen={showAddForm && isAdmin}
        onClose={() => {
          setShowAddForm(false);
          setEditingStudentId(null);
        }}
        title={editingStudentId ? 'Edit Student Details' : 'Enroll New Student'}
        size="xl"
      >
        <form onSubmit={handleCreateStudent} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Full Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Chloe Bennett"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Class</label>
              <select
                value={gradeLevelFilter}
                onChange={(e) => {
                  const nextGrade = e.target.value;
                  setGradeLevelFilter(nextGrade);
                  const firstSec = bundle.classes.find(
                    (c) => (c.gradeLevel || '').trim().toLowerCase() === nextGrade.toLowerCase()
                  );
                  if (firstSec) setClassId(firstSec.id);
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                {classGradeOptions.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Section</label>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                {sectionOptionsForGrade.map((c) => (
                  <option key={c.id} value={c.id}>
                    Sec {c.section} ({c.name})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Roll No</label>
              <input
                type="text"
                required
                value={rollNo}
                onChange={(e) => setRollNo(e.target.value)}
                placeholder="01"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Student Login Phone</label>
              <input
                type="text"
                required
                value={studentPhone}
                onChange={(e) => setStudentPhone(e.target.value)}
                placeholder="+16175550199"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Guardian Name</label>
              <input
                type="text"
                required
                value={guardianName}
                onChange={(e) => setGuardianName(e.target.value)}
                placeholder="Marcus Bennett"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Guardian Login / WhatsApp Phone</label>
              <input
                type="text"
                required
                value={guardianPhone}
                onChange={(e) => setGuardianPhone(e.target.value)}
                placeholder="+16175550188"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Guardian Email</label>
              <input
                type="email"
                value={guardianEmail}
                onChange={(e) => setGuardianEmail(e.target.value)}
                placeholder="parent@example.com"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Blood Group</label>
              <input
                type="text"
                value={bloodGroup}
                onChange={(e) => setBloodGroup(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setEditingStudentId(null);
              }}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4]"
            >
              {editingStudentId ? 'Update Student' : 'Save Student'}
            </button>
          </div>
        </form>
      </FormModal>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Student Selector List */}
        {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
          <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="p-4 border-b border-[#E5DFD3] bg-[#FAF8F4] text-xs font-semibold text-[#526071]">
              Select Student ({bundle.students.length})
            </div>
            <div className="divide-y divide-[#E5DFD3] max-h-[460px] overflow-y-auto">
              {bundle.students.map((s) => {
                const cls = bundle.classes.find((c) => c.id === s.classId);
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSelectedId(s.id)}
                    className={`w-full text-left p-4 flex items-center justify-between gap-3 transition-colors ${
                      activeStudent?.id === s.id ? 'bg-[#F3EFE6]' : 'hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarBox
                        name={s.fullName}
                        src={s.photoUrl}
                        r2Key={s.photoKey}
                        token={token}
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#1E293B] truncate">
                          {s.fullName}
                        </div>
                        <div className="text-xs text-[#526071] truncate">
                          {s.admissionNo} · {cls?.name || s.section}
                        </div>
                      </div>
                    </div>
                    <CreditCard className="w-4 h-4 text-[#1B4332] shrink-0" />
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Interactive Student ID Card Studio */}
        <section
          className={`${
            effectiveRole === 'admin' || effectiveRole === 'teacher' ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-6`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
              {(['classic', 'horizontal', 'compact'] as const).map((tpl) => (
                <button
                  key={tpl}
                  type="button"
                  onClick={() => setTemplate(tpl)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                    template === tpl ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                  }`}
                >
                  {tpl}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBack((b) => !b)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#FAF8F4]"
              >
                <RotateCw className="w-3.5 h-3.5" />
                <span>{showBack ? 'Show Front' : 'Flip Card'}</span>
              </button>

              {isAdmin && activeStudent && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditStudentModal(activeStudent)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#FAF8F4]"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Edit Student</span>
                  </button>
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] px-3 py-2 text-xs font-semibold text-[#1B4332] hover:bg-[#FAF8F4] cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingPhoto ? 'Uploading...' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handlePhotoUpload}
                      className="sr-only"
                    />
                  </label>
                </>
              )}
            </div>
          </div>

          {!activeStudent ? (
            <div className="py-12 text-center text-xs text-[#526071]">
              No students enrolled yet. Enroll a student to preview and export their ID card.
            </div>
          ) : (
            <div className="flex justify-center py-4">
              {!showBack ? (
                <div
                  className={`w-full ${
                    template === 'compact' ? 'max-w-sm' : 'max-w-md'
                  } rounded-2xl border-2 border-[#1B4332] bg-[#FAF8F4] overflow-hidden shadow-sm`}
                >
                  <div className="bg-[#1B4332] px-5 py-3.5 text-[#FAF8F4] flex items-center justify-between gap-3">
                    <div>
                      <div className="font-display text-base font-semibold">
                        {bundle.institute.name}
                      </div>
                      <div className="text-[11px] text-[#D4A373]">
                        STUDENT IDENTITY CARD · {bundle.institute.academicYear}
                      </div>
                    </div>
                    <img
                      src="/src/assets/images/school_crest_emblem_1797767946279.jpg"
                      alt="Crest"
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-lg object-cover border border-white/20"
                    />
                  </div>

                  <div
                    className={`p-5 ${
                      template === 'horizontal' ? 'flex items-center gap-5' : 'flex items-start gap-4'
                    }`}
                  >
                    <AvatarBox
                      name={activeStudent.fullName}
                      src={activeStudent.photoUrl}
                      r2Key={activeStudent.photoKey}
                      token={token}
                      sizeClass={template === 'compact' ? 'w-16 h-16' : 'w-20 h-20'}
                      roundedClass="rounded-xl"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="font-display text-lg font-semibold text-[#1E293B] truncate">
                        {activeStudent.fullName}
                      </div>
                      <div className="font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                        ID: {activeStudent.admissionNo}
                      </div>
                      <div className="text-xs text-[#526071]">
                        {activeClass?.name || `Section ${activeStudent.section}`} · Roll{' '}
                        <span className="font-mono">{activeStudent.rollNo}</span>
                      </div>
                      <div className="text-xs text-[#526071] tabular-nums">
                        Blood Group: <strong className="text-[#1E293B]">{activeStudent.bloodGroup}</strong> · DOB{' '}
                        <span className="font-mono">{activeStudent.dob}</span>
                      </div>
                    </div>
                  </div>

                  <div className="px-5 py-3 border-t border-[#E5DFD3] bg-[#F3EFE6] flex items-center justify-between text-[11px] text-[#526071]">
                    <span className="font-mono tracking-widest text-[#1E293B]">
                      |||| || ||| |||| |||
                    </span>
                    <span className="font-mono tabular-nums">
                      Emergency: {activeStudent.guardianPhone || bundle.institute.phone}
                    </span>
                  </div>
                </div>
              ) : (
                <div className="w-full max-w-md rounded-2xl border border-[#E5DFD3] bg-[#F3EFE6] p-6 space-y-3">
                  <div className="font-display text-base font-semibold text-[#1E293B]">
                    Guardian & Campus Verification
                  </div>
                  <div className="text-xs text-[#526071] space-y-1.5">
                    <div>
                      <strong className="text-[#1E293B]">Guardian:</strong>{' '}
                      {activeStudent.guardianName}
                    </div>
                    <div>
                      <strong className="text-[#1E293B]">Contact:</strong>{' '}
                      <span className="font-mono">{activeStudent.guardianPhone}</span> ·{' '}
                      {activeStudent.guardianEmail}
                    </div>
                    <div>
                      <strong className="text-[#1E293B]">Home Address:</strong>{' '}
                      {activeStudent.address || 'On file at registrar'}
                    </div>
                  </div>
                  <p className="pt-3 border-t border-[#E5DFD3] text-[11px] text-[#526071] leading-relaxed">
                    This digital and printable credential identifies an enrolled student of{' '}
                    {bundle.institute.name}. Present during examinations, library checkouts, and
                    campus entry.
                  </p>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
