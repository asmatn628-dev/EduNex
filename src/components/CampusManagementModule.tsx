import React, { useMemo, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Building2,
  Check,
  Copy,
  Edit3,
  GraduationCap,
  KeyRound,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AdminAccountSummary,
  ClassSection,
  InstituteBundle,
  SessionUser,
  StudentRecord,
  SubjectRecord,
  TeacherProfile,
} from '../types/school';
import { SubjectsModule } from './SubjectsModule';
import {
  buildParentTempPassword,
  buildStudentTempPassword,
  buildTeacherTempPassword,
} from '../utils/credentials';
import { formatCurrency } from '../utils/grading';

interface CampusManagementModuleProps {
  bundle: InstituteBundle;
  currentUser: SessionUser;
  token: string | null;
  onSaveClass: (cls: Partial<ClassSection>) => void;
  onDeleteClass: (id: string) => void;
  onSaveSubject: (sub: Partial<SubjectRecord>) => void;
  onDeleteSubject: (id: string) => void;
  onSaveStudent: (stu: Partial<StudentRecord>) => void;
  onDeleteStudent: (id: string) => void;
  onSaveTeacher: (tch: Partial<TeacherProfile>) => void;
  onDeleteTeacher: (id: string) => void;
  onBundleUpdated: (nextBundle: InstituteBundle) => void;
  onOpenTestForSubject?: (subjectName: string) => void;
}

type MgmtTab = 'classes' | 'subjects' | 'students' | 'teachers' | 'admins';

export const CampusManagementModule: React.FC<CampusManagementModuleProps> = ({
  bundle,
  currentUser,
  token,
  onSaveClass,
  onDeleteClass,
  onSaveSubject,
  onDeleteSubject,
  onSaveStudent,
  onDeleteStudent,
  onSaveTeacher,
  onDeleteTeacher,
  onBundleUpdated,
  onOpenTestForSubject,
}) => {
  const [tab, setTab] = useState<MgmtTab>('classes');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Class & Section form state
  const [showClassForm, setShowClassForm] = useState(false);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [clsGradeLevel, setClsGradeLevel] = useState('Grade 10');
  const [clsSection, setClsSection] = useState('A');
  const [clsName, setClsName] = useState('');
  const [clsRoom, setClsRoom] = useState('Room 101');
  const [clsTeacherId, setClsTeacherId] = useState('');
  const [clsSubjectsText, setClsSubjectsText] = useState(
    'Mathematics, Physics, English, Chemistry'
  );

  // Student form state
  const [showStudentForm, setShowStudentForm] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [stuSearch, setStuSearch] = useState('');
  const [stuFilterClassId, setStuFilterClassId] = useState('all');
  const [stuFullName, setStuFullName] = useState('');
  const [stuAdmissionNo, setStuAdmissionNo] = useState('');
  const [stuClassId, setStuClassId] = useState(bundle.classes[0]?.id || '');
  const [stuRollNo, setStuRollNo] = useState('01');
  const [stuPhone, setStuPhone] = useState('');
  const [stuGuardianName, setStuGuardianName] = useState('');
  const [stuGuardianPhone, setStuGuardianPhone] = useState('');
  const [stuGuardianEmail, setStuGuardianEmail] = useState('');
  const [stuBloodGroup, setStuBloodGroup] = useState('O+');
  const [stuDob, setStuDob] = useState('2010-01-15');
  const [stuAddress, setStuAddress] = useState('');

  // Teacher form state
  const [showTeacherForm, setShowTeacherForm] = useState(false);
  const [editingTeacherId, setEditingTeacherId] = useState<string | null>(null);
  const [tchFullName, setTchFullName] = useState('');
  const [tchEmployeeNo, setTchEmployeeNo] = useState('');
  const [tchPhone, setTchPhone] = useState('');
  const [tchEmail, setTchEmail] = useState('');
  const [tchDepartment, setTchDepartment] = useState('Mathematics & Science');
  const [tchSubjectsText, setTchSubjectsText] = useState('Mathematics, Physics');
  const [tchBaseSalary, setTchBaseSalary] = useState('4500');
  const [tchAllowances, setTchAllowances] = useState('500');
  const [tchDeductions, setTchDeductions] = useState('300');

  // Admin / Principal form state
  const [showAdminForm, setShowAdminForm] = useState(false);
  const [editingAdminId, setEditingAdminId] = useState<string | null>(null);
  const [admName, setAdmName] = useState('');
  const [admTitle, setAdmTitle] = useState('Vice Principal');
  const [admPhone, setAdmPhone] = useState('');
  const [admEmail, setAdmEmail] = useState('');
  const [admPassword, setAdmPassword] = useState('');
  const [savingAdmin, setSavingAdmin] = useState(false);

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  // --- Class Handlers ---
  const openCreateClass = () => {
    setEditingClassId(null);
    setClsGradeLevel('Grade 10');
    setClsSection('A');
    setClsName('');
    setClsRoom('Room 101');
    setClsTeacherId(bundle.teachers[0]?.id || '');
    setClsSubjectsText('Mathematics, Science, English, History');
    setShowClassForm(true);
  };

  const openEditClass = (cls: ClassSection) => {
    setEditingClassId(cls.id);
    setClsGradeLevel(cls.gradeLevel);
    setClsSection(cls.section);
    setClsName(cls.name);
    setClsRoom(cls.room);
    setClsTeacherId(cls.classTeacherId);
    setClsSubjectsText(cls.subjects.join(', '));
    setShowClassForm(true);
  };

  const handleClassSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const grade = clsGradeLevel.trim() || 'Grade 10';
    const sec = clsSection.trim() || 'A';
    const name = clsName.trim() || `${grade} - Section ${sec}`;
    const subjects = clsSubjectsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    onSaveClass({
      id: editingClassId || undefined,
      gradeLevel: grade,
      section: sec,
      name,
      room: clsRoom.trim() || 'Room 101',
      classTeacherId: clsTeacherId,
      subjects: subjects.length > 0 ? subjects : ['General'],
      academicYear: bundle.institute.academicYear,
    });
    setShowClassForm(false);
    setStatusNotice(`Saved class section "${name}".`);
  };

  // --- Student Handlers ---
  const openCreateStudent = () => {
    setEditingStudentId(null);
    setStuFullName('');
    setStuAdmissionNo('');
    setStuClassId(bundle.classes[0]?.id || '');
    setStuRollNo(String(bundle.students.length + 1).padStart(2, '0'));
    setStuPhone('');
    setStuGuardianName('');
    setStuGuardianPhone('');
    setStuGuardianEmail('');
    setStuBloodGroup('O+');
    setStuDob('2010-01-15');
    setStuAddress('');
    setShowStudentForm(true);
  };

  const openEditStudent = (stu: StudentRecord) => {
    setEditingStudentId(stu.id);
    setStuFullName(stu.fullName);
    setStuAdmissionNo(stu.admissionNo);
    setStuClassId(stu.classId);
    setStuRollNo(stu.rollNo);
    setStuPhone(stu.phone || '');
    setStuGuardianName(stu.guardianName);
    setStuGuardianPhone(stu.guardianPhone);
    setStuGuardianEmail(stu.guardianEmail);
    setStuBloodGroup(stu.bloodGroup);
    setStuDob(stu.dob);
    setStuAddress(stu.address);
    setShowStudentForm(true);
  };

  const selectedStuClass = bundle.classes.find((c) => c.id === stuClassId) || bundle.classes[0];
  const previewStuTempPw = stuFullName.trim()
    ? buildStudentTempPassword(
        selectedStuClass?.gradeLevel || 'Grade 10',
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

  const handleStudentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!stuFullName.trim() || !stuClassId) return;
    const cls = bundle.classes.find((c) => c.id === stuClassId);
    onSaveStudent({
      id: editingStudentId || undefined,
      fullName: stuFullName.trim(),
      admissionNo: stuAdmissionNo.trim() || undefined,
      classId: stuClassId,
      section: cls?.section || 'A',
      rollNo: stuRollNo.trim() || '01',
      phone: stuPhone.trim(),
      guardianName: stuGuardianName.trim() || 'Parent',
      guardianPhone: stuGuardianPhone.trim(),
      guardianEmail: stuGuardianEmail.trim(),
      bloodGroup: stuBloodGroup.trim() || 'O+',
      dob: stuDob,
      address: stuAddress.trim(),
      status: 'active',
    });
    setShowStudentForm(false);
    setStatusNotice(
      `Saved student "${stuFullName.trim()}". Student temp password: ${previewStuTempPw}${
        previewParentTempPw ? ` · Parent temp password: ${previewParentTempPw}` : ''
      }`
    );
  };

  // --- Teacher Handlers ---
  const openCreateTeacher = () => {
    setEditingTeacherId(null);
    setTchFullName('');
    setTchEmployeeNo('');
    setTchPhone('');
    setTchEmail('');
    setTchDepartment('Academic Faculty');
    setTchSubjectsText('Mathematics');
    setTchBaseSalary('4500');
    setTchAllowances('0');
    setTchDeductions('0');
    setShowTeacherForm(true);
  };

  const openEditTeacher = (tch: TeacherProfile) => {
    setEditingTeacherId(tch.id);
    setTchFullName(tch.fullName);
    setTchEmployeeNo(tch.employeeNo);
    setTchPhone(tch.phone);
    setTchEmail(tch.email);
    setTchDepartment(tch.department);
    setTchSubjectsText(tch.subjects.join(', '));
    setTchBaseSalary(String(tch.baseSalary));
    setTchAllowances(String(tch.allowances));
    setTchDeductions(String(tch.deductions));
    setShowTeacherForm(true);
  };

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
    onSaveTeacher({
      id: editingTeacherId || undefined,
      fullName: tchFullName.trim(),
      employeeNo: tchEmployeeNo.trim() || undefined,
      phone: tchPhone.trim(),
      email: tchEmail.trim(),
      department: tchDepartment.trim() || 'Academic Faculty',
      subjects: tchSubjectsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      baseSalary: Number(tchBaseSalary || 0),
      allowances: Number(tchAllowances || 0),
      deductions: Number(tchDeductions || 0),
      status: 'active',
    });
    setShowTeacherForm(false);
    setStatusNotice(
      `Saved teacher "${tchFullName.trim()}". Phone: ${tchPhone.trim()} · Temp password: ${previewTeacherTempPw}`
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

  const handleAdminSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      if (data.bundle) onBundleUpdated(data.bundle);
      setShowAdminForm(false);
      setStatusNotice(`Saved administrator account for "${admName.trim()}".`);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Admin save failed');
    } finally {
      setSavingAdmin(false);
    }
  };

  const handleDeleteAdmin = async (adminId: string, name: string) => {
    if (!token) return;
    setErrorNotice(null);
    try {
      const res = await fetch(`/api/admin/admins/${encodeURIComponent(adminId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not remove admin');
      if (data.bundle) onBundleUpdated(data.bundle);
      setStatusNotice(`Removed administrator "${name}".`);
    } catch (err) {
      setErrorNotice(err instanceof Error ? err.message : 'Could not remove admin');
    }
  };

  const handleResetTempPassword = async (
    targetRole: 'student' | 'parent' | 'teacher',
    targetId: string,
    label: string
  ) => {
    if (!token) return;
    setErrorNotice(null);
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
    }
  };

  const filteredStudents = useMemo(() => {
    return bundle.students.filter((s) => {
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
    });
  }, [bundle.students, stuFilterClassId, stuSearch]);

  return (
    <div className="space-y-6">
      {/* Header & Sub-Tabs */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            {bundle.institute.instituteType || 'School'} Structure · Accounts & Temporary Passwords
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Campus Management Control Center
          </h1>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl self-start">
          {(
            [
              { id: 'classes', label: `Classes & Sections (${bundle.classes.length})`, icon: BookOpen },
              { id: 'subjects', label: `Subjects (${(bundle.subjects || []).length})`, icon: BookMarked },
              { id: 'students', label: `Students & Parents (${bundle.students.length})`, icon: GraduationCap },
              { id: 'teachers', label: `Teachers (${bundle.teachers.length})`, icon: Users },
              { id: 'admins', label: `Admins & Principals (${bundle.admins?.length ?? 1})`, icon: ShieldCheck },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setStatusNotice(null);
                  setErrorNotice(null);
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                  tab === item.id ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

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

      {errorNotice && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 flex items-center justify-between gap-3">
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

      {/* TAB 1: CLASSES & SECTIONS */}
      {tab === 'classes' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#526071]">
              Create grades, classes, and sections. Class names and roll numbers automatically form student & parent temporary passwords.
            </p>
            <button
              type="button"
              onClick={openCreateClass}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Class / Section</span>
            </button>
          </div>

          {showClassForm && (
            <form
              onSubmit={handleClassSubmit}
              className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
            >
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                {editingClassId ? 'Edit Class & Section' : 'Create New Class & Section'}
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Class / Grade Level
                  </label>
                  <input
                    type="text"
                    required
                    value={clsGradeLevel}
                    onChange={(e) => setClsGradeLevel(e.target.value)}
                    placeholder="Grade 10"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Section</label>
                  <input
                    type="text"
                    required
                    value={clsSection}
                    onChange={(e) => setClsSection(e.target.value)}
                    placeholder="A"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Display Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={clsName}
                    onChange={(e) => setClsName(e.target.value)}
                    placeholder={`${clsGradeLevel} - Section ${clsSection}`}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Room</label>
                  <input
                    type="text"
                    value={clsRoom}
                    onChange={(e) => setClsRoom(e.target.value)}
                    placeholder="Hall B-204"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Class Teacher
                  </label>
                  <select
                    value={clsTeacherId}
                    onChange={(e) => setClsTeacherId(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    <option value="">Unassigned</option>
                    {bundle.teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.fullName} ({t.department})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Subjects (comma separated)
                  </label>
                  <input
                    type="text"
                    value={clsSubjectsText}
                    onChange={(e) => setClsSubjectsText(e.target.value)}
                    placeholder="Mathematics, Physics, English"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowClassForm(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
                >
                  Save Class & Section
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {bundle.classes.map((cls) => {
              const teacher = bundle.teachers.find((t) => t.id === cls.classTeacherId);
              const studentCount = bundle.students.filter((s) => s.classId === cls.id).length;
              return (
                <div
                  key={cls.id}
                  className="bg-white rounded-2xl border border-[#E5DFD3] p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="font-mono text-[11px] text-[#1B4332] font-semibold">
                          {cls.gradeLevel} · Sec {cls.section}
                        </span>
                        <h3 className="font-display text-lg font-semibold text-[#1E293B] mt-0.5">
                          {cls.name}
                        </h3>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditClass(cls)}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                          title="Edit class"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onDeleteClass(cls.id);
                            setStatusNotice(`Removed class "${cls.name}".`);
                          }}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                          title="Delete class"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 space-y-1 text-xs text-[#526071]">
                      <div>
                        Room: <strong className="text-[#1E293B]">{cls.room}</strong> ·{' '}
                        <strong className="text-[#1E293B]">{studentCount}</strong> students
                      </div>
                      <div>
                        Class Teacher:{' '}
                        <strong className="text-[#1E293B]">
                          {teacher?.fullName || 'Not assigned'}
                        </strong>
                      </div>
                      <div className="pt-1 text-[11px] leading-relaxed">
                        Subjects: {cls.subjects.join(', ')}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 1B: SUBJECTS */}
      {tab === 'subjects' && (
        <SubjectsModule
          bundle={bundle}
          effectiveRole="admin"
          embedded
          onSaveSubject={onSaveSubject}
          onDeleteSubject={onDeleteSubject}
          onOpenTestForSubject={onOpenTestForSubject}
        />
      )}

      {/* TAB 2: STUDENTS & PARENTS */}
      {tab === 'students' && (
        <div className="space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5 flex-1">
              <input
                type="text"
                value={stuSearch}
                onChange={(e) => setStuSearch(e.target.value)}
                placeholder="Search name, admission no, or phone..."
                className="w-full sm:w-64 rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2 text-sm"
              />
              <select
                value={stuFilterClassId}
                onChange={(e) => setStuFilterClassId(e.target.value)}
                className="rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                <option value="all">All Classes</option>
                {bundle.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="button"
              disabled={bundle.classes.length === 0}
              onClick={openCreateStudent}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Student & Parent</span>
            </button>
          </div>

          {showStudentForm && (
            <form
              onSubmit={handleStudentSubmit}
              className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                  {editingStudentId ? 'Edit Student & Guardian Account' : 'Enroll Student & Provision Login'}
                </h2>
                {previewStuTempPw && (
                  <span className="font-mono text-xs text-[#1B4332] bg-[#FAF8F4] border border-[#E5DFD3] px-3 py-1 rounded-lg">
                    Temp Passwords → Student: <strong>{previewStuTempPw}</strong>
                    {previewParentTempPw ? (
                      <>
                        {' '}
                        · Parent: <strong>{previewParentTempPw}</strong>
                      </>
                    ) : null}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Student Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={stuFullName}
                    onChange={(e) => setStuFullName(e.target.value)}
                    placeholder="Maya Lin"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Class & Section
                  </label>
                  <select
                    required
                    value={stuClassId}
                    onChange={(e) => setStuClassId(e.target.value)}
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
                  <label className="block text-xs font-medium text-[#526071] mb-1">Roll No</label>
                  <input
                    type="text"
                    required
                    value={stuRollNo}
                    onChange={(e) => setStuRollNo(e.target.value)}
                    placeholder="01"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Student Login Phone
                  </label>
                  <input
                    type="text"
                    required
                    value={stuPhone}
                    onChange={(e) => setStuPhone(e.target.value)}
                    placeholder="+16175550199"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Parent / Guardian Name
                  </label>
                  <input
                    type="text"
                    required
                    value={stuGuardianName}
                    onChange={(e) => setStuGuardianName(e.target.value)}
                    placeholder="Grace Lin"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Parent Login / WhatsApp Phone
                  </label>
                  <input
                    type="text"
                    required
                    value={stuGuardianPhone}
                    onChange={(e) => setStuGuardianPhone(e.target.value)}
                    placeholder="+16175550188"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Guardian Email (Optional)
                  </label>
                  <input
                    type="email"
                    value={stuGuardianEmail}
                    onChange={(e) => setStuGuardianEmail(e.target.value)}
                    placeholder="parent@example.com"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Admission No (Optional)
                  </label>
                  <input
                    type="text"
                    value={stuAdmissionNo}
                    onChange={(e) => setStuAdmissionNo(e.target.value)}
                    placeholder="Auto-generated"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Blood Group</label>
                  <input
                    type="text"
                    value={stuBloodGroup}
                    onChange={(e) => setStuBloodGroup(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Date of Birth</label>
                  <input
                    type="date"
                    value={stuDob}
                    onChange={(e) => setStuDob(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Address</label>
                  <input
                    type="text"
                    value={stuAddress}
                    onChange={(e) => setStuAddress(e.target.value)}
                    placeholder="Home address"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowStudentForm(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
                >
                  Save Student & Provision Accounts
                </button>
              </div>
            </form>
          )}

          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                    <th className="py-3 px-4">Student</th>
                    <th className="py-3 px-4">Class · Roll</th>
                    <th className="py-3 px-4">Student Login & Temp Password</th>
                    <th className="py-3 px-4">Parent Login & Temp Password</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] text-sm">
                  {filteredStudents.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-xs text-[#526071]">
                        No students enrolled yet. Click "Add Student & Parent" above to enroll one.
                      </td>
                    </tr>
                  ) : (
                    filteredStudents.map((stu) => {
                      const cls = bundle.classes.find((c) => c.id === stu.classId);
                      const stuStatus = bundle.credentialStatuses?.[`student:${stu.id}`];
                      const parStatus = bundle.credentialStatuses?.[`parent:${stu.id}`];
                      const stuTemp = buildStudentTempPassword(
                        cls?.gradeLevel || stu.section,
                        stu.rollNo,
                        stu.fullName
                      );
                      const parTemp = buildParentTempPassword(
                        cls?.gradeLevel || stu.section,
                        stu.rollNo,
                        stu.guardianName || 'Parent'
                      );

                      return (
                        <tr key={stu.id} className="hover:bg-[#FAF8F4]/70 align-top">
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#1E293B]">{stu.fullName}</div>
                            <div className="font-mono text-xs text-[#526071]">{stu.admissionNo}</div>
                          </td>
                          <td className="py-3.5 px-4 text-xs">
                            <div className="font-medium text-[#1E293B]">
                              {cls?.name || `Sec ${stu.section}`}
                            </div>
                            <div className="font-mono text-[#526071]">Roll {stu.rollNo}</div>
                          </td>
                          <td className="py-3.5 px-4 text-xs space-y-1">
                            <div className="font-mono text-[#1E293B]">
                              {stu.phone || stu.guardianPhone || 'No phone'}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-mono px-2 py-0.5 rounded border ${
                                  stuStatus && !stuStatus.mustChangePassword
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-amber-200 bg-amber-50 text-amber-800'
                                }`}
                              >
                                {stuStatus && !stuStatus.mustChangePassword
                                  ? 'Custom Password Set'
                                  : `Temp: ${stuTemp}`}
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
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-xs space-y-1">
                            <div className="font-medium text-[#1E293B]">{stu.guardianName}</div>
                            <div className="font-mono text-[#526071]">
                              {stu.guardianPhone || 'No phone'}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-mono px-2 py-0.5 rounded border ${
                                  parStatus && !parStatus.mustChangePassword
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-amber-200 bg-amber-50 text-amber-800'
                                }`}
                              >
                                {parStatus && !parStatus.mustChangePassword
                                  ? 'Custom Password Set'
                                  : `Temp: ${parTemp}`}
                              </span>
                              <button
                                type="button"
                                onClick={() => copyText(`p-${stu.id}`, parTemp)}
                                className="p-1 text-[#526071] hover:text-[#1B4332]"
                                title="Copy parent temp password"
                              >
                                {copiedKey === `p-${stu.id}` ? (
                                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                                ) : (
                                  <Copy className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  handleResetTempPassword(
                                    'parent',
                                    stu.id,
                                    `${stu.guardianName} (Parent)`
                                  )
                                }
                                className="p-1 text-[#526071] hover:text-[#1B4332]"
                                title="Reset parent password to temp default"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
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
                              onClick={() => {
                                onDeleteStudent(stu.id);
                                setStatusNotice(`Removed student "${stu.fullName}".`);
                              }}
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

      {/* TAB 3: TEACHERS */}
      {tab === 'teachers' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#526071]">
              Add faculty members, assign payroll amounts, and manage phone login credentials (Temp Password: <span className="font-mono text-[#1E293B]">AmountofpayrollFirstname</span>).
            </p>
            <button
              type="button"
              onClick={openCreateTeacher}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Teacher</span>
            </button>
          </div>

          {showTeacherForm && (
            <form
              onSubmit={handleTeacherSubmit}
              className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                  {editingTeacherId ? 'Edit Teacher Profile' : 'Add Teacher & Provision Login'}
                </h2>
                {previewTeacherTempPw && (
                  <span className="font-mono text-xs text-[#1B4332] bg-[#FAF8F4] border border-[#E5DFD3] px-3 py-1 rounded-lg">
                    Net Payroll: {formatCurrency(previewTeacherNetPay)} · Temp Password:{' '}
                    <strong>{previewTeacherTempPw}</strong>
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={tchFullName}
                    onChange={(e) => setTchFullName(e.target.value)}
                    placeholder="Dr. Elena Vance"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Login Phone Number
                  </label>
                  <input
                    type="text"
                    required
                    value={tchPhone}
                    onChange={(e) => setTchPhone(e.target.value)}
                    placeholder="+16175550131"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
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
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Department</label>
                  <input
                    type="text"
                    value={tchDepartment}
                    onChange={(e) => setTchDepartment(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Subjects</label>
                  <input
                    type="text"
                    value={tchSubjectsText}
                    onChange={(e) => setTchSubjectsText(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Base Salary ($)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={tchBaseSalary}
                    onChange={(e) => setTchBaseSalary(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Allowances ($)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={tchAllowances}
                    onChange={(e) => setTchAllowances(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Deductions ($)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={tchDeductions}
                    onChange={(e) => setTchDeductions(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowTeacherForm(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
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
          )}

          <div className="bg-white rounded-2xl border border-[#E5DFD3] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4] text-[11px] font-semibold text-[#526071]">
                    <th className="py-3 px-4">Teacher</th>
                    <th className="py-3 px-4">Department & Subjects</th>
                    <th className="py-3 px-4 text-right">Net Payroll</th>
                    <th className="py-3 px-4">Login Phone & Temp Password</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5DFD3] text-sm">
                  {bundle.teachers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-xs text-[#526071]">
                        No teachers added yet. Click "Add Teacher" above to create faculty accounts.
                      </td>
                    </tr>
                  ) : (
                    bundle.teachers.map((tch) => {
                      const netPay = Math.max(0, tch.baseSalary + tch.allowances - tch.deductions);
                      const tempPw = buildTeacherTempPassword(netPay, tch.fullName);
                      const status = bundle.credentialStatuses?.[`teacher:${tch.id}`];

                      return (
                        <tr key={tch.id} className="hover:bg-[#FAF8F4]/70">
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-[#1E293B]">{tch.fullName}</div>
                            <div className="font-mono text-xs text-[#526071]">{tch.employeeNo}</div>
                          </td>
                          <td className="py-3.5 px-4 text-xs">
                            <div className="font-medium text-[#1E293B]">{tch.department}</div>
                            <div className="text-[#526071]">{tch.subjects.join(', ')}</div>
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                            {formatCurrency(netPay)}
                          </td>
                          <td className="py-3.5 px-4 text-xs space-y-1">
                            <div className="font-mono text-[#1E293B]">{tch.phone || 'No phone'}</div>
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`font-mono px-2 py-0.5 rounded border ${
                                  status && !status.mustChangePassword
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                    : 'border-amber-200 bg-amber-50 text-amber-800'
                                }`}
                              >
                                {status && !status.mustChangePassword
                                  ? 'Custom Password Set'
                                  : `Temp: ${tempPw}`}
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
                              onClick={() => {
                                onDeleteTeacher(tch.id);
                                setStatusNotice(`Removed teacher "${tch.fullName}".`);
                              }}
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
        <div className="space-y-5">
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

          {showAdminForm && (
            <form
              onSubmit={handleAdminSubmit}
              className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#1B4332]" />
                <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                  {editingAdminId ? 'Update Administrator Account' : 'Add Administrator / Principal'}
                </h2>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={admName}
                    onChange={(e) => setAdmName(e.target.value)}
                    placeholder="Dr. Nora Sterling"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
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
                    placeholder="+16175550122"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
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
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    {editingAdminId ? 'New Temp Password (Optional)' : 'Initial Temp Password'}
                  </label>
                  <input
                    type="password"
                    required={!editingAdminId}
                    minLength={6}
                    value={admPassword}
                    onChange={(e) => setAdmPassword(e.target.value)}
                    placeholder="Min 6 chars"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAdminForm(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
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
          )}

          <div className="bg-white rounded-2xl border border-[#E5DFD3] divide-y divide-[#E5DFD3]">
            {(bundle.admins || []).map((adm) => (
              <div
                key={adm.id}
                className="p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-[#1E293B]">{adm.displayName}</span>
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#F3EFE6] text-[#1B4332]">
                      {adm.title || 'Administrator'}
                    </span>
                    {adm.id === currentUser.id && (
                      <span className="text-[11px] font-semibold text-emerald-700">(You)</span>
                    )}
                  </div>
                  <div className="text-xs text-[#526071] mt-1 font-mono">
                    {adm.phone ? `${adm.phone} · ` : ''}
                    {adm.email}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs text-[#526071]">
                    <KeyRound className="w-3.5 h-3.5" />
                    {adm.mustChangePassword ? 'Temp Password' : 'Active'}
                  </span>
                  <button
                    type="button"
                    onClick={() => openEditAdmin(adm)}
                    className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                    title="Edit admin"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  {adm.id !== currentUser.id && (bundle.admins?.length || 0) > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteAdmin(adm.id, adm.displayName)}
                      className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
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
    </div>
  );
};
