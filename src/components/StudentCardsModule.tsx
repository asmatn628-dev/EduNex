import React, { useMemo, useState } from 'react';
import { Camera, CreditCard, Edit3, Hash, Plus, RotateCcw, Search, Trash2, Upload, X } from 'lucide-react';
import type { InstituteBundle, StudentRecord, UserRole } from '../types/school';
import { exportStudentIdCardPdf, resolveStudentPhotoDataUrl } from '../services/pdfGenerator';
import {
  DEFAULT_BLOOD_GROUP,
  getBloodGroupOptions,
  normalizeBloodGroup,
} from '../utils/bloodGroups';
import { getOrderedClassLabels } from '../utils/classLevels';
import {
  computeRollNoShifts,
  formatRollNumber,
  getNextSectionRollNo,
  getSectionRollBounds,
  groupStudentsBySection,
  sortStudentsByClassAndRoll,
  validateSectionRollNo,
} from '../utils/rollNo';
import { getPreviousStudentFee } from '../utils/studentFee';
import {
  generateNextAdmissionNo,
  getGuardianRelationLabel,
  normalizeGuardianRelation,
  type GuardianRelation,
} from '../utils/studentIdentity';
import { AvatarBox } from './AvatarBox';
import { FormModal } from './FormModal';
import { PdfExportButton } from './PdfExportButton';
import { RollNumberOptionsModal } from './RollNumberOptionsModal';
import { StudentPhotoPicker } from './StudentPhotoPicker';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';

interface StudentCardsModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  token: string | null;
  focusedStudentId?: string;
  onSaveStudent: (student: Partial<StudentRecord>) => void;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
}

export const StudentCardsModule: React.FC<StudentCardsModuleProps> = ({
  bundle,
  effectiveRole,
  token,
  focusedStudentId,
  onSaveStudent,
  onQuickAdd,
}) => {
  const isAdmin = effectiveRole === 'admin';
  const canManageStudents = isAdmin || effectiveRole === 'teacher';
  const [selectedId, setSelectedId] = useState<string>(
    focusedStudentId || bundle.students[0]?.id || ''
  );
  const [template, setTemplate] = useState<'classic' | 'horizontal' | 'compact'>('classic');
  const [showBack, setShowBack] = useState(false);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [studentSearch, setStudentSearch] = useState('');
  const [showRollModal, setShowRollModal] = useState(false);

  // Add student form
  const [fullName, setFullName] = useState('');
  const [admissionNo, setAdmissionNo] = useState('');
  const [gradeLevelFilter, setGradeLevelFilter] = useState(bundle.classes[0]?.gradeLevel || '');
  const [classId, setClassId] = useState(bundle.classes[0]?.id || '');
  const [rollNo, setRollNo] = useState('01');
  const [rollAutoFilled, setRollAutoFilled] = useState(false);
  const [studentPhone, setStudentPhone] = useState('');
  const [guardianRelation, setGuardianRelation] = useState<GuardianRelation>('parent');
  const [guardianName, setGuardianName] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [guardianEmail, setGuardianEmail] = useState('');
  const [bloodGroup, setBloodGroup] = useState<string>(DEFAULT_BLOOD_GROUP);
  const [monthlyFee, setMonthlyFee] = useState('');
  const [feeAutoFilled, setFeeAutoFilled] = useState(false);
  const [photoUrl, setPhotoUrl] = useState('');
  const [photoKey, setPhotoKey] = useState('');

  const classGradeOptions = React.useMemo(
    () => getOrderedClassLabels(bundle.institute.classCatalog, bundle.classes),
    [bundle.institute.classCatalog, bundle.classes]
  );

  const sectionOptionsForGrade = React.useMemo(() => {
    const g = gradeLevelFilter.trim().toLowerCase();
    if (!g) return bundle.classes;
    return bundle.classes.filter(
      (c) => (c.gradeLevel || '').trim().toLowerCase() === g
    );
  }, [bundle.classes, gradeLevelFilter]);

  const activeStudent =
    bundle.students.find((s) => s.id === (focusedStudentId || selectedId)) || bundle.students[0];
  const activeClass = bundle.classes.find((c) => c.id === activeStudent?.classId);

  const filteredStudents = useMemo(() => {
    const classInfoMap = new Map(
      bundle.classes.map((c) => [c.id, { gradeLevel: c.gradeLevel, section: c.section, name: c.name }])
    );
    const q = studentSearch.trim().toLowerCase();
    const list = !q
      ? [...bundle.students]
      : bundle.students.filter((s) => {
          const cls = bundle.classes.find((c) => c.id === s.classId);
          return (
            s.fullName.toLowerCase().includes(q) ||
            s.admissionNo.toLowerCase().includes(q) ||
            (cls?.name || '').toLowerCase().includes(q)
          );
        });
    return list.sort((a, b) => sortStudentsByClassAndRoll(a, b, classInfoMap));
  }, [bundle.students, bundle.classes, studentSearch]);

  const groupedStudents = useMemo(
    () => groupStudentsBySection(filteredStudents, bundle.classes),
    [filteredStudents, bundle.classes]
  );

  const rollBounds = useMemo(
    () =>
      getSectionRollBounds({
        students: bundle.students,
        classId,
        excludeStudentId: editingStudentId,
      }),
    [bundle.students, classId, editingStudentId]
  );

  const rollValidation = useMemo(
    () =>
      validateSectionRollNo({
        students: bundle.students,
        classId,
        targetRollNo: rollNo,
        excludeStudentId: editingStudentId,
      }),
    [bundle.students, classId, rollNo, editingStudentId]
  );

  const rollShifts = useMemo(() => {
    if (!classId || !rollNo.trim() || !rollValidation.valid) return [];
    return computeRollNoShifts({
      students: bundle.students,
      classId,
      targetRollNo: rollNo,
      excludeStudentId: editingStudentId,
    });
  }, [bundle.students, classId, rollNo, editingStudentId, rollValidation.valid]);

  const nextRollHint = useMemo(() => {
    if (!classId) return 'Select section';
    return rollBounds.nextRollNo;
  }, [classId, rollBounds.nextRollNo]);

  const compressFallbackPhoto = async (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read image'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image format'));
        img.onload = () => {
          const scale = Math.min(1, 240 / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) return reject(new Error('Canvas unavailable'));
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        };
        img.src = String(reader.result);
      };
      reader.readAsDataURL(file);
    });

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeStudent) return;
    setUploadingPhoto(true);
    setUploadError(null);
    try {
      if (token) {
        const form = new FormData();
        form.append('category', 'students');
        form.append('file', file);
        const res = await fetch('/api/storage/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: form,
        }).catch(() => null);
        if (res && res.ok) {
          const data = await res.json().catch(() => ({}));
          if (data.key) {
            onSaveStudent({
              ...activeStudent,
              photoKey: data.key,
              photoUrl: '',
            });
            return;
          }
        }
      }
      const dataUrl = await compressFallbackPhoto(file);
      onSaveStudent({
        ...activeStudent,
        photoUrl: dataUrl,
        photoKey: '',
      });
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Photo upload failed');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const openCreateStudentModal = () => {
    setEditingStudentId(null);
    setFullName('');
    setAdmissionNo(generateNextAdmissionNo({ students: bundle.students }));
    const defaultClassId = bundle.classes[0]?.id || '';
    setGradeLevelFilter(bundle.classes[0]?.gradeLevel || '');
    setClassId(defaultClassId);
    setRollNo(
      defaultClassId
        ? getNextSectionRollNo({ students: bundle.students, classId: defaultClassId })
        : ''
    );
    setRollAutoFilled(Boolean(defaultClassId));
    setStudentPhone('');
    setGuardianRelation('parent');
    setGuardianName('');
    setGuardianPhone('');
    setGuardianEmail('');
    setBloodGroup(DEFAULT_BLOOD_GROUP);
    const prefilled = defaultClassId
      ? getPreviousStudentFee({
          students: bundle.students,
          classId: defaultClassId,
          fees: bundle.fees,
        })
      : null;
    setMonthlyFee(prefilled !== null ? String(prefilled) : '');
    setFeeAutoFilled(prefilled !== null);
    setPhotoUrl('');
    setPhotoKey('');
    setShowAddForm(true);
  };

  const openEditStudentModal = (stu: StudentRecord) => {
    const stuCls = bundle.classes.find((c) => c.id === stu.classId);
    setEditingStudentId(stu.id);
    setFullName(stu.fullName);
    setAdmissionNo(
      stu.admissionNo?.trim() ||
        generateNextAdmissionNo({ students: bundle.students, excludeStudentId: stu.id })
    );
    setGradeLevelFilter(stuCls?.gradeLevel || bundle.classes[0]?.gradeLevel || '');
    setClassId(stu.classId);
    setRollNo(stu.rollNo);
    setRollAutoFilled(false);
    setStudentPhone(stu.phone || '');
    setGuardianRelation(normalizeGuardianRelation(stu.guardianRelation));
    setGuardianName(stu.guardianName || '');
    setGuardianPhone(stu.guardianPhone || '');
    setGuardianEmail(stu.guardianEmail || '');
    setBloodGroup(normalizeBloodGroup(stu.bloodGroup));
    const existingFee = Number(stu.monthlyFee);
    if (Number.isFinite(existingFee) && existingFee > 0) {
      setMonthlyFee(String(existingFee));
      setFeeAutoFilled(false);
    } else {
      const prefilled = getPreviousStudentFee({
        students: bundle.students,
        classId: stu.classId,
        excludeStudentId: stu.id,
        fees: bundle.fees,
      });
      setMonthlyFee(prefilled !== null ? String(prefilled) : '');
      setFeeAutoFilled(prefilled !== null);
    }
    setPhotoUrl(stu.photoUrl || '');
    setPhotoKey(stu.photoKey || '');
    setShowAddForm(true);
  };

  const handleCreateStudent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim() || !classId || !rollValidation.valid) return;
    const cls = bundle.classes.find((c) => c.id === classId);
    const resolvedAdmissionNo =
      admissionNo.trim() ||
      generateNextAdmissionNo({
        students: bundle.students,
        excludeStudentId: editingStudentId,
      });
    const relLabel = getGuardianRelationLabel(guardianRelation);
    onSaveStudent({
      id: editingStudentId || undefined,
      fullName: fullName.trim(),
      admissionNo: resolvedAdmissionNo,
      classId,
      section: cls?.section || 'A',
      rollNo: rollValidation.normalizedRollNo,
      phone: studentPhone.trim(),
      guardianRelation,
      guardianName: guardianName.trim() || relLabel,
      guardianPhone: guardianPhone.trim(),
      guardianEmail: guardianEmail.trim(),
      bloodGroup: normalizeBloodGroup(bloodGroup),
      monthlyFee: monthlyFee.trim() ? Math.max(0, Number(monthlyFee)) : 0,
      photoUrl,
      photoKey,
      status: 'active',
    });
    setFullName('');
    setAdmissionNo('');
    setRollNo(
      classId
        ? getNextSectionRollNo({ students: bundle.students, classId })
        : '01'
    );
    setRollAutoFilled(Boolean(classId));
    setStudentPhone('');
    setGuardianRelation('parent');
    setGuardianName('');
    setGuardianPhone('');
    setGuardianEmail('');
    setMonthlyFee('');
    setFeeAutoFilled(false);
    setPhotoUrl('');
    setPhotoKey('');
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
          {canManageStudents && bundle.classes.length > 0 && (
            <button
              type="button"
              onClick={openCreateStudentModal}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Enroll Student</span>
            </button>
          )}
          {canManageStudents && bundle.students.length > 0 && (
            <button
              type="button"
              onClick={() => setShowRollModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
            >
              <Hash className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Roll Numbers PDF</span>
            </button>
          )}
          {activeStudent && (
            <PdfExportButton
              compact
              label="Export ID Card PDF"
              designerTitle="Student Identity Card"
              instituteName={bundle.institute.name}
              onExport={async (designOverride) => {
                const photoDataUrl = await resolveStudentPhotoDataUrl(activeStudent, token);
                exportStudentIdCardPdf({
                  institute: bundle.institute,
                  student: activeStudent,
                  classSection: activeClass,
                  template,
                  photoDataUrl,
                  designOverride,
                });
              }}
            />
          )}
        </div>
      </div>

      <FormModal
        isOpen={showAddForm && canManageStudents}
        onClose={() => {
          setShowAddForm(false);
          setEditingStudentId(null);
        }}
        title={editingStudentId ? 'Edit Student Details' : 'Enroll New Student'}
        size="xl"
      >
        <form onSubmit={handleCreateStudent} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="sm:col-span-2 lg:col-span-2">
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
                  if (nextGrade === '__add_class__' && onQuickAdd) {
                    onQuickAdd('class', {
                      onCreated: (res) => {
                        setGradeLevelFilter(res.gradeLevel || res.label);
                        setClassId('');
                      },
                    });
                    return;
                  }
                  setGradeLevelFilter(nextGrade);
                  const matches = bundle.classes.filter(
                    (c) => (c.gradeLevel || '').trim().toLowerCase() === nextGrade.toLowerCase()
                  );
                  const nextClassId = matches[0]?.id || '';
                  setClassId(nextClassId);
                  const editingOrig = editingStudentId
                    ? bundle.students.find((s) => s.id === editingStudentId)
                    : undefined;
                  if (nextClassId) {
                    if (editingOrig && editingOrig.classId === nextClassId) {
                      setRollNo(editingOrig.rollNo);
                      setRollAutoFilled(false);
                    } else {
                      setRollNo(
                        getNextSectionRollNo({
                          students: bundle.students,
                          classId: nextClassId,
                          excludeStudentId: editingStudentId,
                        })
                      );
                      setRollAutoFilled(true);
                    }
                  } else {
                    setRollNo('');
                    setRollAutoFilled(false);
                  }
                  if (!editingStudentId || feeAutoFilled || !monthlyFee.trim()) {
                    const prefilled = nextClassId
                      ? getPreviousStudentFee({
                          students: bundle.students,
                          classId: nextClassId,
                          excludeStudentId: editingStudentId,
                          fees: bundle.fees,
                        })
                      : null;
                    setMonthlyFee(prefilled !== null ? String(prefilled) : '');
                    setFeeAutoFilled(prefilled !== null);
                  }
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="">Select Class</option>
                {classGradeOptions.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
                {isAdmin && onQuickAdd && <option value="__add_class__">+ Add Class...</option>}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Section</label>
              <select
                value={classId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__add_section__' && onQuickAdd) {
                    onQuickAdd('section', {
                      presetGradeLevel: gradeLevelFilter || undefined,
                      onCreated: (res) => {
                        if (res.gradeLevel) setGradeLevelFilter(res.gradeLevel);
                        setClassId(res.id);
                      },
                    });
                    return;
                  }
                  setClassId(val);
                  const editingOrig = editingStudentId
                    ? bundle.students.find((s) => s.id === editingStudentId)
                    : undefined;
                  if (val) {
                    if (editingOrig && editingOrig.classId === val) {
                      setRollNo(editingOrig.rollNo);
                      setRollAutoFilled(false);
                    } else {
                      setRollNo(
                        getNextSectionRollNo({
                          students: bundle.students,
                          classId: val,
                          excludeStudentId: editingStudentId,
                        })
                      );
                      setRollAutoFilled(true);
                    }
                  } else {
                    setRollNo('');
                    setRollAutoFilled(false);
                  }
                  if (!editingStudentId || feeAutoFilled || !monthlyFee.trim()) {
                    const prefilled = val
                      ? getPreviousStudentFee({
                          students: bundle.students,
                          classId: val,
                          excludeStudentId: editingStudentId,
                          fees: bundle.fees,
                        })
                      : null;
                    setMonthlyFee(prefilled !== null ? String(prefilled) : '');
                    setFeeAutoFilled(prefilled !== null);
                  }
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="">Select Section</option>
                {sectionOptionsForGrade.map((c) => (
                  <option key={c.id} value={c.id}>
                    Sec {c.section} ({c.name})
                  </option>
                ))}
                {isAdmin && onQuickAdd && (
                  <option value="__add_section__">
                    {gradeLevelFilter ? `+ Add Section to ${gradeLevelFilter}...` : '+ Add Section...'}
                  </option>
                )}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Roll No</label>
              <input
                type="text"
                inputMode="numeric"
                required
                disabled={!classId}
                value={rollNo}
                onChange={(e) => {
                  setRollNo(e.target.value);
                  setRollAutoFilled(false);
                }}
                placeholder={nextRollHint}
                className={`w-full rounded-xl border bg-[#FAF8F4] disabled:bg-[#F3EFE6]/60 px-3 py-2 text-sm font-mono ${
                  classId && rollNo.trim() && !rollValidation.valid
                    ? 'border-red-500 text-red-700 focus:outline-none focus:border-red-600'
                    : 'border-[#E5DFD3]'
                }`}
              />
              {classId && rollNo.trim() && !rollValidation.valid ? (
                <p className="mt-1 text-[11px] font-medium text-red-700 leading-snug">
                  {rollValidation.error}
                </p>
              ) : rollShifts.length > 0 ? (
                <p className="mt-1 text-[11px] font-medium text-amber-700 leading-snug">
                  Roll {rollValidation.normalizedRollNo} is used — saving shifts {rollShifts.length}{' '}
                  {rollShifts.length === 1 ? 'student' : 'students'} by{' '}
                  {rollShifts[0].delta > 0 ? '+1' : '-1'} (
                  {rollShifts[0].previousRollNo}→{rollShifts[0].nextRollNo}
                  {rollShifts.length > 1
                    ? ` … ${rollShifts[rollShifts.length - 1].previousRollNo}→${rollShifts[rollShifts.length - 1].nextRollNo}`
                    : ''}
                  ).
                </p>
              ) : rollAutoFilled && classId ? (
                <p className="mt-1 text-[11px] text-[#1B4332]">
                  {rollBounds.lastRoll === 0
                    ? 'First student in section — roll 01'
                    : `Auto-filled: ${rollBounds.nextRollNo} (last roll ${formatRollNumber(rollBounds.lastRoll, rollBounds.width)} + 1)`}
                </p>
              ) : classId ? (
                <p className="mt-1 text-[11px] text-[#526071]">
                  Allowed: 01–{formatRollNumber(rollBounds.maxAllowed, rollBounds.width)}
                  {rollBounds.lastRoll > 0
                    ? ` · Last roll: ${formatRollNumber(rollBounds.lastRoll, rollBounds.width)}`
                    : ''}
                </p>
              ) : (
                <p className="mt-1 text-[11px] text-[#526071]">
                  Select class &amp; section to auto-fill roll
                </p>
              )}
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Student Phone Number (Optional for login)
              </label>
              <input
                type="text"
                value={studentPhone}
                onChange={(e) => setStudentPhone(e.target.value)}
                placeholder="03001234567"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>
          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1E293B]">Family Contact Relation</span>
              <div
                role="group"
                aria-label="Select Parent or Guardian"
                className="inline-flex items-center gap-1 rounded-xl border border-[#E5DFD3] bg-white p-1"
              >
                {(['parent', 'guardian'] as const).map((rel) => {
                  const active = guardianRelation === rel;
                  return (
                    <button
                      key={rel}
                      type="button"
                      onClick={() => setGuardianRelation(rel)}
                      aria-pressed={active}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        active
                          ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      {rel === 'parent' ? 'Parent' : 'Guardian'}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  {getGuardianRelationLabel(guardianRelation)} Name
                </label>
                <input
                  type="text"
                  required
                  value={guardianName}
                  onChange={(e) => setGuardianName(e.target.value)}
                  placeholder={guardianRelation === 'guardian' ? 'Guardian Name' : 'Parent Name'}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  {getGuardianRelationLabel(guardianRelation)} Phone Number (Use for login)
                </label>
                <input
                  type="text"
                  required
                  value={guardianPhone}
                  onChange={(e) => setGuardianPhone(e.target.value)}
                  placeholder="03001234567"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#526071] mb-1">
                  {getGuardianRelationLabel(guardianRelation)} Email
                </label>
                <input
                  type="email"
                  value={guardianEmail}
                  onChange={(e) => setGuardianEmail(e.target.value)}
                  placeholder="contact@example.com"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
            <div className="sm:col-span-5">
              <label className="block text-xs font-medium text-[#526071] mb-1">Admission No</label>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={admissionNo}
                  onChange={(e) => setAdmissionNo(e.target.value.replace(/\D+/g, ''))}
                  placeholder="Auto (e.g. 301)"
                  className="w-full min-w-[120px] rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    setAdmissionNo(
                      generateNextAdmissionNo({
                        students: bundle.students,
                        excludeStudentId: editingStudentId,
                        forceNew: true,
                      })
                    )
                  }
                  title="Auto-generate Admission No"
                  aria-label="Auto-generate Admission No"
                  className="shrink-0 rounded-xl border border-[#E5DFD3] bg-white hover:border-[#1B4332] hover:text-[#1B4332] p-2.5 text-[#526071]"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-xs font-medium text-[#526071] mb-1">Blood Group</label>
              <select
                value={bloodGroup}
                onChange={(e) => setBloodGroup(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                {getBloodGroupOptions(bloodGroup).map((bg) => (
                  <option key={bg} value={bg}>
                    {bg}
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-4">
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Monthly Fee (Rs)
              </label>
              <input
                type="number"
                min={0}
                value={monthlyFee}
                onChange={(e) => {
                  setMonthlyFee(e.target.value);
                  setFeeAutoFilled(false);
                }}
                placeholder="e.g. 2500"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
              {feeAutoFilled && monthlyFee && (
                <p className="mt-1 text-[11px] text-[#1B4332]">
                  Pre-filled from previous student in this section
                </p>
              )}
            </div>
          </div>
          <StudentPhotoPicker
            name={fullName}
            photoUrl={photoUrl}
            photoKey={photoKey}
            token={token}
            onChange={(next) => {
              setPhotoUrl(next.photoUrl);
              setPhotoKey(next.photoKey);
            }}
          />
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
              disabled={
                !fullName.trim() ||
                !classId ||
                Boolean(rollNo.trim() && !rollValidation.valid)
              }
              className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 text-xs font-semibold text-[#FAF8F4]"
            >
              {editingStudentId ? 'Update Student' : 'Save Student'}
            </button>
          </div>
        </form>
      </FormModal>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Student Selector List */}
        {(effectiveRole === 'admin' || effectiveRole === 'teacher') && (
          <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden flex flex-col">
            <div className="p-4 border-b border-[#E5DFD3] bg-[#FAF8F4] space-y-2.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#526071]">
                <span>Select Student</span>
                <span className="font-mono tabular-nums">
                  {filteredStudents.length} of {bundle.students.length}
                </span>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#526071] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={studentSearch}
                  onChange={(e) => setStudentSearch(e.target.value)}
                  placeholder="Filter by name, ID, or class..."
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white pl-8 pr-8 py-2 text-xs focus:outline-none focus:border-[#1B4332]"
                />
                {studentSearch && (
                  <button
                    type="button"
                    onClick={() => setStudentSearch('')}
                    aria-label="Clear student search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-[#526071] hover:text-[#1E293B]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="divide-y divide-[#E5DFD3] max-h-[460px] overflow-y-auto flex-1">
              {filteredStudents.length === 0 ? (
                <div className="p-8 text-center space-y-2.5">
                  <div className="text-xs font-semibold text-[#1E293B]">
                    {bundle.students.length === 0
                      ? 'No students enrolled yet'
                      : `No students matching "${studentSearch}"`}
                  </div>
                  {studentSearch ? (
                    <button
                      type="button"
                      onClick={() => setStudentSearch('')}
                      className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1E293B]"
                    >
                      Clear Search
                    </button>
                  ) : canManageStudents && bundle.classes.length > 0 ? (
                    <button
                      type="button"
                      onClick={openCreateStudentModal}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4]"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Enroll First Student</span>
                    </button>
                  ) : null}
                </div>
              ) : (
                groupedStudents.map((group) => (
                  <div key={`dir-grp-${group.classId || group.label}`}>
                    <div className="sticky top-0 z-[1] px-4 py-2 bg-[#F3EFE6]/95 border-b border-[#E5DFD3] flex items-center justify-between text-[11px] font-semibold text-[#1B4332]">
                      <span>{group.label}</span>
                      <span className="font-mono text-[#526071] font-normal">
                        {group.students.length} · Last Roll {group.lastRollNo}
                      </span>
                    </div>
                    <div className="divide-y divide-[#E5DFD3]">
                      {group.students.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => {
                            setSelectedId(s.id);
                            setUploadError(null);
                          }}
                          className={`w-full text-left p-4 flex items-center justify-between gap-3 transition-colors ${
                            activeStudent?.id === s.id ? 'bg-[#FAF8F4]' : 'hover:bg-[#FAF8F4]/70'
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
                              <div className="text-xs text-[#526071] truncate font-mono tabular-nums">
                                Roll {s.rollNo} · {s.admissionNo}
                              </div>
                            </div>
                          </div>
                          <CreditCard className="w-4 h-4 text-[#1B4332] shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}

        {/* Interactive Student ID Card Studio */}
        <section
          className={`${
            effectiveRole === 'admin' || effectiveRole === 'teacher' ? 'lg:col-span-7' : 'lg:col-span-12'
          } bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-5`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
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

              <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
                <button
                  type="button"
                  onClick={() => setShowBack(false)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    !showBack ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                  }`}
                >
                  Front
                </button>
                <button
                  type="button"
                  onClick={() => setShowBack(true)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    showBack ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                  }`}
                >
                  Back
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canManageStudents && activeStudent && (
                <>
                  <button
                    type="button"
                    onClick={() => openEditStudentModal(activeStudent)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#FAF8F4] min-h-[38px]"
                  >
                    <Edit3 className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Edit Student</span>
                  </button>
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] px-3 py-2 text-xs font-semibold text-[#1B4332] hover:bg-[#FAF8F4] cursor-pointer min-h-[38px]">
                    <Upload className="w-3.5 h-3.5" />
                    <span>{uploadingPhoto ? 'Uploading...' : 'Upload Photo'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handlePhotoUpload}
                      className="sr-only"
                    />
                  </label>
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] px-3 py-2 text-xs font-semibold text-[#1B4332] hover:bg-[#FAF8F4] cursor-pointer min-h-[38px]">
                    <Camera className="w-3.5 h-3.5" />
                    <span>Take Photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="user"
                      onChange={handlePhotoUpload}
                      className="sr-only"
                    />
                  </label>
                  {(activeStudent.photoUrl || activeStudent.photoKey) && (
                    <button
                      type="button"
                      onClick={() =>
                        onSaveStudent({
                          ...activeStudent,
                          photoUrl: '',
                          photoKey: '',
                        })
                      }
                      className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 px-3 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 min-h-[38px]"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  )}
                </>
              )}
            </div>
          </div>

          {uploadError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-center justify-between gap-2 animate-slide-down">
              <span>{uploadError}</span>
              <button
                type="button"
                onClick={() => setUploadError(null)}
                className="font-semibold hover:underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {!activeStudent ? (
            <div className="py-12 text-center space-y-3">
              <CreditCard className="w-8 h-8 text-[#526071] mx-auto" />
              <div className="text-sm font-semibold text-[#1E293B]">
                No Student Selected
              </div>
              <p className="text-xs text-[#526071]">
                Enroll a student to preview and export their digital and printable campus ID card.
              </p>
              {canManageStudents && bundle.classes.length > 0 && (
                <button
                  type="button"
                  onClick={openCreateStudentModal}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Enroll Student</span>
                </button>
              )}
            </div>
          ) : (
            <div className="flex justify-center py-4">
              <div
                key={`card-${activeStudent.id}-${template}-${showBack ? 'back' : 'front'}`}
                className="w-full flex justify-center animate-card-swap"
              >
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
                      <div className="text-[11px] font-medium text-[#D4A373]">
                        Student Identity Card
                        {activeStudent &&
                        bundle.classes.find((c) => c.id === activeStudent.classId)?.academicYear
                          ? ` · ${bundle.classes.find((c) => c.id === activeStudent.classId)?.academicYear}`
                          : ''}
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
                    {getGuardianRelationLabel(activeStudent)} &amp; Campus Verification
                  </div>
                  <div className="text-xs text-[#526071] space-y-1.5">
                    <div>
                      <strong className="text-[#1E293B]">
                        {getGuardianRelationLabel(activeStudent)}:
                      </strong>{' '}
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
            </div>
          )}
        </section>
      </div>

      <RollNumberOptionsModal
        open={showRollModal}
        onClose={() => setShowRollModal(false)}
        bundle={bundle}
        token={token}
        initialScopeMode={activeClass ? 'section' : 'all'}
        initialGradeLevel={activeClass?.gradeLevel || ''}
        initialClassId={activeClass?.id || ''}
        initialDocType="slips"
      />
    </div>
  );
};
