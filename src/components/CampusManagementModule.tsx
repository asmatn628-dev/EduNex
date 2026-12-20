import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  BookOpen,
  Building2,
  Check,
  ChevronRight,
  Copy,
  Edit3,
  GraduationCap,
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
  InstituteBundle,
  SessionUser,
  StudentRecord,
  SubjectRecord,
  TeacherProfile,
} from '../types/school';
import { ConfirmActionModal, type ConfirmActionState } from './ConfirmActionModal';
import { FormModal } from './FormModal';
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
  onSaveClass: (
    cls: Partial<ClassSection> & { linkSubjectIds?: string[]; syncLinkedSubjects?: boolean }
  ) => void;
  onDeleteClass: (id: string) => void;
  onSaveSubject: (sub: Partial<SubjectRecord>) => void;
  onDeleteSubject: (id: string) => void;
  onSaveStudent: (stu: Partial<StudentRecord>) => void;
  onDeleteStudent: (id: string) => void;
  onSaveTeacher: (tch: Partial<TeacherProfile>) => void;
  onDeleteTeacher: (id: string) => void;
  onBundleUpdated: (nextBundle: InstituteBundle) => void;
  onOpenTestForSubject?: (subjectName: string) => void;
  onOpenChangePassword?: () => void;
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
  onOpenChangePassword,
}) => {
  const [tab, setTab] = useState<MgmtTab>('classes');
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Drilldown state inside Classes tab
  const [selectedClassGroup, setSelectedClassGroup] = useState<string | null>(null);
  const [classViewMode, setClassViewMode] = useState<'sections' | 'subjects'>('sections');
  const [managingSectionId, setManagingSectionId] = useState<string | null>(null);

  // Class & Section form state
  const [showClassForm, setShowClassForm] = useState(false);
  const [editingClassId, setEditingClassId] = useState<string | null>(null);
  const [clsGradeLevel, setClsGradeLevel] = useState('');
  const [clsSection, setClsSection] = useState('');
  const [clsName, setClsName] = useState('');
  const [clsRoom, setClsRoom] = useState('');
  const [clsTeacherId, setClsTeacherId] = useState('');
  const [clsSubjectsText, setClsSubjectsText] = useState('');
  const [clsLinkSubjectIds, setClsLinkSubjectIds] = useState<string[]>([]);

  // Section Settings & Subjects Pop-Up state
  const [settingsSection, setSettingsSection] = useState<ClassSection | null>(null);
  const [secSetName, setSecSetName] = useState('');
  const [secSetRoom, setSecSetRoom] = useState('');
  const [secSetTeacherId, setSecSetTeacherId] = useState('');
  const [secSetSubjectIds, setSecSetSubjectIds] = useState<string[]>([]);
  const [secSetCustomSubjects, setSecSetCustomSubjects] = useState('');

  // Student form state
  const [showStudentForm, setShowStudentForm] = useState(false);
  const [editingStudentId, setEditingStudentId] = useState<string | null>(null);
  const [stuSearch, setStuSearch] = useState('');
  const [stuFilterClassId, setStuFilterClassId] = useState('all');
  const [stuFullName, setStuFullName] = useState('');
  const [stuAdmissionNo, setStuAdmissionNo] = useState('');
  const [stuGradeLevel, setStuGradeLevel] = useState(bundle.classes[0]?.gradeLevel || '');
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
  const [tchSearch, setTchSearch] = useState('');
  const [showTeacherForm, setShowTeacherForm] = useState(false);
  const [editingTeacherId, setEditingTeacherId] = useState<string | null>(null);
  const [tchFullName, setTchFullName] = useState('');
  const [tchEmployeeNo, setTchEmployeeNo] = useState('');
  const [tchPhone, setTchPhone] = useState('');
  const [tchEmail, setTchEmail] = useState('');
  const [tchDepartment, setTchDepartment] = useState('');
  const [tchSubjectsText, setTchSubjectsText] = useState('');
  const [tchBaseSalary, setTchBaseSalary] = useState('4500');
  const [tchAllowances, setTchAllowances] = useState('0');
  const [tchDeductions, setTchDeductions] = useState('0');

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
    const map = new Map<string, ClassSection[]>();
    for (const cls of bundle.classes) {
      const label = (cls.gradeLevel || cls.name || 'Class').trim();
      const list = map.get(label) || [];
      list.push(cls);
      map.set(label, list);
    }
    return Array.from(map.entries())
      .map(([gradeLevel, sections]) => ({
        gradeLevel,
        sections: [...sections].sort((a, b) => a.section.localeCompare(b.section)),
      }))
      .sort((a, b) => a.gradeLevel.localeCompare(b.gradeLevel));
  }, [bundle.classes]);

  const activeClassGroupObj = useMemo(() => {
    if (!selectedClassGroup) return null;
    const key = selectedClassGroup.trim().toLowerCase();
    const sections = bundle.classes
      .filter((c) => (c.gradeLevel || c.name || '').trim().toLowerCase() === key)
      .sort((a, b) => a.section.localeCompare(b.section));
    return sections.length > 0 ? { gradeLevel: selectedClassGroup, sections } : null;
  }, [bundle.classes, selectedClassGroup]);

  const managingSection = useMemo(
    () =>
      managingSectionId
        ? bundle.classes.find((c) => c.id === managingSectionId) || null
        : null,
    [bundle.classes, managingSectionId]
  );

  // --- Class Handlers ---
  const openCreateClass = (defaultGradeLevel?: string) => {
    setEditingClassId(null);
    setClsGradeLevel(defaultGradeLevel || '');
    setClsSection('');
    setClsName('');
    setClsRoom('');
    setClsTeacherId('');
    setClsSubjectsText('');
    setClsLinkSubjectIds([]);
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
    setClsLinkSubjectIds(
      (bundle.subjects || [])
        .filter((s) => s.classIds.includes(cls.id))
        .map((s) => s.id)
    );
    setShowClassForm(true);
  };

  const openSectionSettings = (cls: ClassSection) => {
    setSettingsSection(cls);
    setSecSetName(cls.name);
    setSecSetRoom(cls.room);
    setSecSetTeacherId(cls.classTeacherId);
    const linkedSubs = (bundle.subjects || []).filter((s) => s.classIds.includes(cls.id));
    setSecSetSubjectIds(linkedSubs.map((s) => s.id));
    const catalogNames = new Set(
      (bundle.subjects || []).map((s) => s.name.trim().toLowerCase())
    );
    const extraManual = cls.subjects.filter(
      (sName) => !catalogNames.has(sName.trim().toLowerCase())
    );
    setSecSetCustomSubjects(extraManual.join(', '));
  };

  const handleSectionSettingsSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsSection) return;
    const extraManual = secSetCustomSubjects
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    onSaveClass({
      id: settingsSection.id,
      gradeLevel: settingsSection.gradeLevel,
      section: settingsSection.section,
      name:
        secSetName.trim() || `${settingsSection.gradeLevel} - Section ${settingsSection.section}`,
      room: secSetRoom.trim(),
      classTeacherId: secSetTeacherId,
      subjects: extraManual,
      linkSubjectIds: secSetSubjectIds,
      syncLinkedSubjects: true,
      academicYear: settingsSection.academicYear || bundle.institute.academicYear,
    });
    setSettingsSection(null);
  };

  const settingsCandidateSubjects = useMemo(() => {
    if (!settingsSection) return [];
    const gradeKey = (settingsSection.gradeLevel || '').trim().toLowerCase();
    const siblingIds = new Set(
      bundle.classes
        .filter((c) => (c.gradeLevel || '').trim().toLowerCase() === gradeKey)
        .map((c) => c.id)
    );
    return (bundle.subjects || []).filter((sub) => {
      if (sub.status !== 'active') return false;
      const matchesGrade = (sub.gradeLevel || '').trim().toLowerCase() === gradeKey;
      const matchesAnySibling = sub.classIds.some((cid) => siblingIds.has(cid));
      const noGradeSpecified = !(sub.gradeLevel || '').trim();
      return matchesGrade || matchesAnySibling || noGradeSpecified;
    });
  }, [bundle.classes, bundle.subjects, settingsSection]);

  const sameClassSharedSubjects = useMemo(() => {
    const gradeKey = clsGradeLevel.trim().toLowerCase();
    if (!gradeKey) return [];
    const siblingClassIds = new Set(
      bundle.classes
        .filter((c) => c.gradeLevel.trim().toLowerCase() === gradeKey)
        .map((c) => c.id)
    );
    return (bundle.subjects || []).filter((sub) => {
      if (sub.status !== 'active') return false;
      const matchesGrade = (sub.gradeLevel || '').trim().toLowerCase() === gradeKey;
      const matchesSibling = sub.classIds.some((cid) => siblingClassIds.has(cid));
      return matchesGrade || matchesSibling;
    });
  }, [bundle.classes, bundle.subjects, clsGradeLevel]);

  const handleClassSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const grade = clsGradeLevel.trim();
    const sec = clsSection.trim();
    if (!grade || !sec) return;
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
      room: clsRoom.trim(),
      classTeacherId: clsTeacherId,
      subjects,
      ...(editingClassId
        ? { linkSubjectIds: clsLinkSubjectIds, syncLinkedSubjects: true }
        : clsLinkSubjectIds.length > 0
        ? { linkSubjectIds: clsLinkSubjectIds }
        : {}),
      academicYear: bundle.institute.academicYear,
    });
    setShowClassForm(false);
  };

  // --- Student Handlers ---
  const studentClassGrades = useMemo(
    () =>
      Array.from(
        new Set(bundle.classes.map((c) => (c.gradeLevel || '').trim()).filter(Boolean))
      ).sort(),
    [bundle.classes]
  );

  const studentSectionOptions = useMemo(() => {
    const g = stuGradeLevel.trim().toLowerCase();
    if (!g) return bundle.classes;
    const filtered = bundle.classes.filter(
      (c) => (c.gradeLevel || '').trim().toLowerCase() === g
    );
    return filtered.length > 0 ? filtered : bundle.classes;
  }, [bundle.classes, stuGradeLevel]);

  const openCreateStudent = (preselectedClassId?: string) => {
    const targetCls =
      (preselectedClassId && bundle.classes.find((c) => c.id === preselectedClassId)) ||
      bundle.classes[0];
    setEditingStudentId(null);
    setStuFullName('');
    setStuAdmissionNo('');
    setStuGradeLevel(targetCls?.gradeLevel || '');
    setStuClassId(targetCls?.id || '');
    const countInTarget = targetCls
      ? bundle.students.filter((s) => s.classId === targetCls.id).length
      : bundle.students.length;
    setStuRollNo(String(countInTarget + 1).padStart(2, '0'));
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
    const stuCls = bundle.classes.find((c) => c.id === stu.classId);
    setEditingStudentId(stu.id);
    setStuFullName(stu.fullName);
    setStuAdmissionNo(stu.admissionNo);
    setStuGradeLevel(stuCls?.gradeLevel || bundle.classes[0]?.gradeLevel || '');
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
    setTchDepartment('');
    setTchSubjectsText('');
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
      if (data.bundle) onBundleUpdated(data.bundle);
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
    setConfirmDialog({
      variant: 'save',
      title: editingAdminId ? 'Update Administrator?' : 'Create Administrator?',
      description: `Confirm saving administrator account for "${admName.trim()}"?`,
      confirmLabel: 'Save Admin',
      run: executeSaveAdmin,
    });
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
          if (data.bundle) onBundleUpdated(data.bundle);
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

      {/* TAB 1: CLASSES -> SECTIONS & SUBJECTS DRILLDOWN */}
      {tab === 'classes' && (
        <div className="space-y-5">
          {/* LEVEL 1: CLASSES LIST */}
          {!activeClassGroupObj && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-[#526071]">
                  Open a Class to view and manage its Sections, Students, Subjects, and Faculty assignments.
                </p>
                <button
                  type="button"
                  onClick={() => openCreateClass()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Class / Section</span>
                </button>
              </div>

              {classGroups.length === 0 ? (
                <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-3">
                  <BookOpen className="w-7 h-7 text-[#526071] mx-auto" />
                  <p className="text-sm font-semibold text-[#1E293B]">
                    No classes or sections added yet
                  </p>
                  <p className="text-xs text-[#526071]">
                    Create your first class and section to enroll students, link subjects, and track attendance.
                  </p>
                  <button
                    type="button"
                    onClick={() => openCreateClass()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Class / Section</span>
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {classGroups.map(({ gradeLevel, sections }) => {
                    const secIds = new Set(sections.map((s) => s.id));
                    const totalStudents = bundle.students.filter((s) =>
                      secIds.has(s.classId)
                    ).length;
                    const gradeKey = gradeLevel.trim().toLowerCase();
                    const groupSubjects = (bundle.subjects || []).filter((sub) => {
                      if (sub.status !== 'active') return false;
                      return (
                        (sub.gradeLevel || '').trim().toLowerCase() === gradeKey ||
                        sub.classIds.some((cid) => secIds.has(cid))
                      );
                    });

                    return (
                      <div
                        key={gradeLevel}
                        className="bg-white rounded-2xl border border-[#E5DFD3] hover:border-[#1B4332]/50 transition-colors p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <span className="font-mono text-[11px] font-semibold text-[#1B4332]">
                                {sections.length}{' '}
                                {sections.length === 1 ? 'Section' : 'Sections'}
                              </span>
                              <h3 className="font-display text-xl font-semibold text-[#1E293B] mt-0.5">
                                {gradeLevel}
                              </h3>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedClassGroup(gradeLevel);
                                setClassViewMode('sections');
                                setManagingSectionId(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                            >
                              <span>Open</span>
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="text-xs font-mono text-[#526071] truncate">
                            {sections.map((sec) => `Sec ${sec.section}`).join(' · ')}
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
            </>
          )}

          {/* LEVEL 2: OPENED CLASS -> SECTIONS + SUBJECTS */}
          {activeClassGroupObj && !managingSection && (
            <div className="space-y-5">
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
                    Manage section students, adjust subjects per section, or assign subject teachers.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
                    <button
                      type="button"
                      onClick={() => setClassViewMode('sections')}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                        classViewMode === 'sections'
                          ? 'bg-white text-[#1B4332] shadow-sm'
                          : 'text-[#526071]'
                      }`}
                    >
                      Sections ({activeClassGroupObj.sections.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setClassViewMode('subjects')}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
                        classViewMode === 'subjects'
                          ? 'bg-white text-[#1B4332] shadow-sm'
                          : 'text-[#526071]'
                      }`}
                    >
                      Subjects
                    </button>
                  </div>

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

              {classViewMode === 'sections' ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {activeClassGroupObj.sections.map((cls) => {
                    const teacher = bundle.teachers.find((t) => t.id === cls.classTeacherId);
                    const studentCount = bundle.students.filter(
                      (s) => s.classId === cls.id
                    ).length;
                    const linkedSubjects = (bundle.subjects || []).filter(
                      (sub) => sub.status === 'active' && sub.classIds.includes(cls.id)
                    );
                    const displaySubjects =
                      linkedSubjects.length > 0
                        ? linkedSubjects.map((s) => s.name)
                        : cls.subjects;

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
                                title="Edit section"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  onDeleteClass(cls.id);
                                  setStatusNotice(`Removed section "${cls.name}".`);
                                }}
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
                            </div>
                            <div>
                              Class Teacher:{' '}
                              <strong className="text-[#1E293B]">
                                {teacher?.fullName || 'Not assigned'}
                              </strong>
                            </div>
                            <div className="pt-1 text-[11px] leading-relaxed">
                              Subjects:{' '}
                              {displaySubjects.length > 0
                                ? displaySubjects.join(', ')
                                : 'None assigned'}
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
                            <span>Manage Students ({studentCount})</span>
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
              ) : (
                <SubjectsModule
                  bundle={bundle}
                  effectiveRole="admin"
                  embedded
                  lockedGradeLevel={activeClassGroupObj.gradeLevel}
                  onSaveSubject={onSaveSubject}
                  onDeleteSubject={onDeleteSubject}
                  onOpenTestForSubject={onOpenTestForSubject}
                />
              )}
            </div>
          )}

          {/* LEVEL 3: SECTION -> MANAGE STUDENTS ROSTER */}
          {activeClassGroupObj && managingSection && (
            <div className="space-y-5">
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
                    Room {managingSection.room || '—'} ·{' '}
                    {bundle.students.filter((s) => s.classId === managingSection.id).length}{' '}
                    enrolled · Edit student details or move between Classes & Sections.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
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
                        <th className="py-3 px-4">Guardian</th>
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
                                  <div className="font-semibold text-[#1E293B]">
                                    {stu.fullName}
                                  </div>
                                  <div className="font-mono text-xs text-[#526071]">
                                    {stu.admissionNo}
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 font-mono text-xs font-semibold text-[#1E293B]">
                                  {stu.rollNo}
                                </td>
                                <td className="py-3.5 px-4 text-xs space-y-1">
                                  <div className="font-mono text-[#1E293B]">
                                    {stu.phone || stu.guardianPhone || 'No phone'}
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <span
                                      className={`font-mono ${
                                        stuStatus && !stuStatus.mustChangePassword
                                          ? 'text-emerald-700 font-medium'
                                          : 'text-amber-800'
                                      }`}
                                    >
                                      {stuStatus && !stuStatus.mustChangePassword
                                        ? 'Custom password set'
                                        : `Temp: ${stuTemp}`}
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
                                  </div>
                                </td>
                                <td className="py-3.5 px-4 text-xs">
                                  <div className="font-medium text-[#1E293B]">
                                    {stu.guardianName}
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
        </div>
      )}

      {/* SHARED CLASS/SECTION CREATE & EDIT MODAL */}
      <FormModal
        open={showClassForm}
        onClose={() => setShowClassForm(false)}
        title={editingClassId ? 'Edit Class & Section' : 'Create New Class & Section'}
        subtitle="Subjects under the same Class can be shared across multiple Sections."
        size="lg"
      >
        <form onSubmit={handleClassSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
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
                placeholder={
                  clsGradeLevel && clsSection
                    ? `${clsGradeLevel} - Section ${clsSection}`
                    : 'Grade 10 - Section A'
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Class Teacher
              </label>
              <select
                value={clsTeacherId}
                onChange={(e) => setClsTeacherId(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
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
                Additional Subjects (comma separated, optional)
              </label>
              <input
                type="text"
                value={clsSubjectsText}
                onChange={(e) => setClsSubjectsText(e.target.value)}
                placeholder="Mathematics, Physics, English"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          {sameClassSharedSubjects.length > 0 && (
            <div className="rounded-xl border border-[#E5DFD3] bg-white p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#1E293B]">
                  Optional: Link Shared Subjects in {clsGradeLevel.trim()}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const allIds = sameClassSharedSubjects.map((s) => s.id);
                    const allPicked = allIds.every((id) => clsLinkSubjectIds.includes(id));
                    setClsLinkSubjectIds(allPicked ? [] : allIds);
                  }}
                  className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                >
                  {sameClassSharedSubjects.every((s) => clsLinkSubjectIds.includes(s.id))
                    ? 'Clear selection'
                    : 'Select all class subjects'}
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {sameClassSharedSubjects.map((sub) => {
                  const picked = clsLinkSubjectIds.includes(sub.id);
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() =>
                        setClsLinkSubjectIds((prev) =>
                          prev.includes(sub.id)
                            ? prev.filter((id) => id !== sub.id)
                            : [...prev, sub.id]
                        )
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                        picked
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      {sub.name} ({sub.code})
                    </button>
                  );
                })}
              </div>
            </div>
          )}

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
              Save Class & Section
            </button>
          </div>
        </form>
      </FormModal>

      {/* SECTION SETTINGS & SUBJECTS POP-UP MODAL */}
      <FormModal
        open={Boolean(settingsSection)}
        onClose={() => setSettingsSection(null)}
        title={`Section Settings · ${settingsSection?.name || ''}`}
        subtitle="Adjust active subjects, room assignment, and class teacher for this section."
        size="lg"
      >
        <form onSubmit={handleSectionSettingsSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
              <label className="block text-xs font-medium text-[#526071] mb-1">Class Teacher</label>
              <select
                value={secSetTeacherId}
                onChange={(e) => setSecSetTeacherId(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                <option value="">Unassigned</option>
                {bundle.teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5DFD3] bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1E293B]">
                Active Subjects for {settingsSection?.name} ({secSetSubjectIds.length} selected)
              </span>
              {settingsCandidateSubjects.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const allIds = settingsCandidateSubjects.map((s) => s.id);
                    const allPicked = allIds.every((id) => secSetSubjectIds.includes(id));
                    setSecSetSubjectIds(allPicked ? [] : allIds);
                  }}
                  className="text-[11px] font-semibold text-[#1B4332] hover:underline"
                >
                  {settingsCandidateSubjects.every((s) => secSetSubjectIds.includes(s.id))
                    ? 'Clear all'
                    : 'Select all class subjects'}
                </button>
              )}
            </div>

            {settingsCandidateSubjects.length === 0 ? (
              <p className="text-xs text-[#526071]">
                No subjects created yet for {settingsSection?.gradeLevel}. Open the Subjects tab under{' '}
                {settingsSection?.gradeLevel} to add subjects first.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
                {settingsCandidateSubjects.map((sub) => {
                  const picked = secSetSubjectIds.includes(sub.id);
                  const teacherNames = bundle.teachers
                    .filter((t) => sub.teacherIds.includes(t.id))
                    .map((t) => t.fullName)
                    .join(', ');
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() =>
                        setSecSetSubjectIds((prev) =>
                          prev.includes(sub.id)
                            ? prev.filter((id) => id !== sub.id)
                            : [...prev, sub.id]
                        )
                      }
                      className={`rounded-xl border px-3 py-2 text-left transition-colors ${
                        picked
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:bg-[#F3EFE6]'
                      }`}
                    >
                      <div className="text-xs font-semibold truncate">
                        {sub.name} ({sub.code})
                      </div>
                      <div
                        className={`text-[11px] truncate ${
                          picked ? 'text-[#D4A373]' : 'text-[#526071]'
                        }`}
                      >
                        {teacherNames || 'No teacher assigned'}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">
              Additional Subject Tags (comma separated, optional)
            </label>
            <input
              type="text"
              value={secSetCustomSubjects}
              onChange={(e) => setSecSetCustomSubjects(e.target.value)}
              placeholder="Optional extra subject names"
              className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
            />
          </div>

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
              onClick={() => openCreateStudent()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Student & Parent</span>
            </button>
          </div>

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
                      <td colSpan={5} className="py-10 px-4 text-center space-y-2">
                        <div className="text-xs font-semibold text-[#1E293B]">
                          {bundle.students.length === 0
                            ? 'No students enrolled yet'
                            : 'No students match your current search or class filter'}
                        </div>
                        {(stuSearch || stuFilterClassId !== 'all') ? (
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
                        ) : bundle.classes.length > 0 ? (
                          <button
                            type="button"
                            onClick={() => openCreateStudent()}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Enroll First Student</span>
                          </button>
                        ) : null}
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
                                className={`font-mono ${
                                  stuStatus && !stuStatus.mustChangePassword
                                    ? 'text-emerald-700 font-medium'
                                    : 'text-amber-800'
                                }`}
                              >
                                {stuStatus && !stuStatus.mustChangePassword
                                  ? 'Custom password set'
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
                                className={`font-mono ${
                                  parStatus && !parStatus.mustChangePassword
                                    ? 'text-emerald-700 font-medium'
                                    : 'text-amber-800'
                                }`}
                              >
                                {parStatus && !parStatus.mustChangePassword
                                  ? 'Custom password set'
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

          <FormModal
            open={showTeacherForm}
            onClose={() => setShowTeacherForm(false)}
            title={editingTeacherId ? 'Edit Teacher Profile' : 'Add Teacher & Provision Login'}
            subtitle={
              previewTeacherTempPw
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
                    Login Phone Number
                  </label>
                  <input
                    type="text"
                    required
                    value={tchPhone}
                    onChange={(e) => setTchPhone(e.target.value)}
                    placeholder="+16175550131"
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

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Department</label>
                  <input
                    type="text"
                    value={tchDepartment}
                    onChange={(e) => setTchDepartment(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">Subjects</label>
                  <input
                    type="text"
                    value={tchSubjectsText}
                    onChange={(e) => setTchSubjectsText(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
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
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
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
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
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
                    className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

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
                                className={`font-mono ${
                                  status && !status.mustChangePassword
                                    ? 'text-emerald-700 font-medium'
                                    : 'text-amber-800'
                                }`}
                              >
                                {status && !status.mustChangePassword
                                  ? 'Custom password set'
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
                    placeholder="+16175550122"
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
            ? 'Edit Student & Guardian Account'
            : 'Enroll Student & Provision Login'
        }
        subtitle={
          previewStuTempPw
            ? `Temp Passwords → Student: ${previewStuTempPw}${
                previewParentTempPw ? ` · Parent: ${previewParentTempPw}` : ''
              }`
            : 'Student and Guardian login portals provision automatically with temporary passwords.'
        }
        size="xl"
      >
        <form onSubmit={handleStudentSubmit} className="space-y-4">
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
                  setStuGradeLevel(nextGrade);
                  const firstSec = bundle.classes.find(
                    (c) => (c.gradeLevel || '').trim().toLowerCase() === nextGrade.toLowerCase()
                  );
                  if (firstSec) setStuClassId(firstSec.id);
                }}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                {studentClassGrades.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Section</label>
              <select
                required
                value={stuClassId}
                onChange={(e) => setStuClassId(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              >
                {studentSectionOptions.map((c) => (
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
                value={stuRollNo}
                onChange={(e) => setStuRollNo(e.target.value)}
                placeholder="01"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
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
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Admission No (Optional)
              </label>
              <input
                type="text"
                value={stuAdmissionNo}
                onChange={(e) => setStuAdmissionNo(e.target.value)}
                placeholder="Auto-generated"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Blood Group</label>
              <input
                type="text"
                value={stuBloodGroup}
                onChange={(e) => setStuBloodGroup(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Date of Birth</label>
              <input
                type="date"
                value={stuDob}
                onChange={(e) => setStuDob(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Address</label>
              <input
                type="text"
                value={stuAddress}
                onChange={(e) => setStuAddress(e.target.value)}
                placeholder="Home address"
                className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm"
              />
            </div>
          </div>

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
              className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
            >
              {editingStudentId ? 'Update Student' : 'Save Student & Provision Accounts'}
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
    </div>
  );
};
