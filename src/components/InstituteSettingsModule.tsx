import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  Building2,
  Check,
  Copy,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileJson,
  HardDrive,
  History,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type {
  Institute,
  InstituteBundle,
  PendingSyncMutation,
  SessionUser,
} from '../types/school';
import {
  CURRENT_APP_VERSION,
  checkForNewDeployment,
  performHardRefresh,
} from '../services/versionCheck';
import {
  buildBackupFilename,
  buildInstituteBackupPayload,
  downloadJsonFile,
} from '../utils/backupExport';
import { downloadCsv } from '../utils/csv';
import { getFeeDiscount, getFeeRemaining } from '../utils/familyFees';
import type {
  NotificationDiagnostics,
  ServerPushStatus,
} from '../services/notifications';
import { FormModal } from './FormModal';
import { BillingAndPlansPanel } from './BillingAndPlansPanel';
import { normalizePortalLoginAccess, type NonAdminRole } from '../utils/portalAccess';

interface AuditLogEntry {
  id: string;
  action: string;
  actorId: string;
  actorName?: string;
  actorRole?: string;
  category?: string;
  summary: string;
  createdAt: string;
}

interface InstituteSettingsModuleProps {
  bundle: InstituteBundle;
  user?: SessionUser;
  token: string | null;
  pendingMutations: PendingSyncMutation[];
  isOnline: boolean;
  notificationDiagnostics?: NotificationDiagnostics | null;
  serverPushStatus?: ServerPushStatus | null;
  onEnablePush?: () => Promise<void>;
  onSendTestPush?: () => Promise<void>;
  onUpdateInstitute: (patch: Partial<Institute>) => void;
  onUserUpdated?: (updatedUser: SessionUser, newToken?: string) => void;
  onForceSync: () => void;
  initialSection?: 'general' | 'billing';
  onSubscriptionSync?: (subscription: NonNullable<Institute['subscription']>) => void;
  onOpenSuperAdmin?: () => void;
}

export const InstituteSettingsModule: React.FC<InstituteSettingsModuleProps> = ({
  bundle,
  user,
  token,
  pendingMutations,
  isOnline,
  notificationDiagnostics,
  serverPushStatus,
  onEnablePush,
  onSendTestPush,
  onUpdateInstitute,
  onUserUpdated,
  onForceSync,
  initialSection = 'general',
  onSubscriptionSync,
  onOpenSuperAdmin,
}) => {
  const [settingsSection, setSettingsSection] = useState<'general' | 'billing'>(initialSection);
  useEffect(() => {
    setSettingsSection(initialSection);
  }, [initialSection]);
  const [showEditModal, setShowEditModal] = useState(false);
  const [name, setName] = useState(bundle.institute.name);
  const [instituteType, setInstituteType] = useState(bundle.institute.instituteType || 'School');
  const [tagline, setTagline] = useState(bundle.institute.tagline);
  const [phone, setPhone] = useState(bundle.institute.phone);
  const [address, setAddress] = useState(bundle.institute.address);
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [logoStatus, setLogoStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(
    null
  );
  const [copiedCode, setCopiedCode] = useState(false);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const [checkingVersion, setCheckingVersion] = useState(false);
  const [versionNotice, setVersionNotice] = useState<string | null>(null);
  const isAdmin = user?.role === 'admin';
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<string>('all');
  const [backupNotice, setBackupNotice] = useState<string | null>(null);

  const loadAuditLogs = useCallback(async () => {
    if (!isAdmin || !token || !isOnline) return;
    setLoadingAudit(true);
    setAuditError(null);
    try {
      const res = await fetch('/api/admin/audit-logs?limit=60', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not load activity log.');
      }
      setAuditLogs(Array.isArray(data.logs) ? data.logs : []);
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Unable to load activity log.');
    } finally {
      setLoadingAudit(false);
    }
  }, [isAdmin, token, isOnline]);

  useEffect(() => {
    if (isAdmin && token && isOnline) {
      void loadAuditLogs();
    }
  }, [isAdmin, token, isOnline, loadAuditLogs]);

  const filteredAuditLogs = useMemo(() => {
    if (auditCategoryFilter === 'all') return auditLogs;
    return auditLogs.filter(
      (entry) => (entry.category || entry.action).toLowerCase() === auditCategoryFilter.toLowerCase()
    );
  }, [auditLogs, auditCategoryFilter]);

  const handleFullJsonBackup = () => {
    const payload = buildInstituteBackupPayload(bundle);
    const filename = buildBackupFilename(bundle.institute.name, 'full-backup', 'json', payload.exportedAt);
    downloadJsonFile(filename, payload);
    setBackupNotice(`Downloaded ${filename}`);
    window.setTimeout(() => setBackupNotice(null), 3500);
  };

  const handleExportDatasetCsv = (dataset: 'students' | 'teachers' | 'fees' | 'attendance' | 'grades' | 'payroll') => {
    const dateStamp = new Date().toISOString();
    const classNameById = new Map(bundle.classes.map((c) => [c.id, c.name]));
    const studentNameById = new Map(bundle.students.map((s) => [s.id, s.fullName]));
    const teacherNameById = new Map(bundle.teachers.map((t) => [t.id, t.fullName]));
    const filename = buildBackupFilename(bundle.institute.name, dataset, 'csv', dateStamp);

    if (dataset === 'students') {
      downloadCsv(
        filename,
        ['Admission No', 'Roll No', 'Full Name', 'Class', 'Section', 'Guardian', 'Guardian Phone', 'Phone', 'Monthly Fee', 'Status'],
        bundle.students.map((s) => [
          s.admissionNo,
          s.rollNo,
          s.fullName,
          classNameById.get(s.classId) || '',
          s.section,
          s.guardianName,
          s.guardianPhone,
          s.phone || '',
          s.monthlyFee ?? '',
          s.status,
        ])
      );
    } else if (dataset === 'teachers') {
      downloadCsv(
        filename,
        ['Employee Code', 'Full Name', 'Department', 'Subjects', 'Phone', 'Email', 'Base Salary', 'Status'],
        bundle.teachers.map((t) => [
          t.employeeNo,
          t.fullName,
          t.department,
          (t.subjects || []).join('; '),
          t.phone,
          t.email,
          t.baseSalary,
          t.status,
        ])
      );
    } else if (dataset === 'fees') {
      downloadCsv(
        filename,
        ['Invoice ID', 'Student', 'Title', 'Term', 'Amount Due', 'Discount', 'Amount Paid', 'Balance', 'Paid By', 'Due Date', 'Status'],
        bundle.fees.map((f) => [
          f.id,
          studentNameById.get(f.studentId) || f.studentId,
          f.title,
          f.term,
          f.amountDue,
          getFeeDiscount(f),
          f.amountPaid,
          getFeeRemaining(f),
          f.paidBy || '',
          f.dueDate,
          f.status,
        ])
      );
    } else if (dataset === 'attendance') {
      downloadCsv(
        filename,
        ['Date', 'Student', 'Class', 'Status', 'Note'],
        bundle.attendance.map((a) => [
          a.date,
          studentNameById.get(a.studentId) || a.studentId,
          classNameById.get(a.classId) || a.classId,
          a.status,
          a.note || '',
        ])
      );
    } else if (dataset === 'grades') {
      downloadCsv(
        filename,
        ['Date', 'Student', 'Class', 'Subject', 'Assessment', 'Type', 'Term', 'Score', 'Max Score'],
        bundle.grades.map((g) => [
          g.gradedAt || '',
          studentNameById.get(g.studentId) || g.studentId,
          classNameById.get(g.classId) || g.classId,
          g.subject,
          g.assessmentName,
          g.assessmentType,
          g.term,
          g.score,
          g.maxScore,
        ])
      );
    } else {
      downloadCsv(
        filename,
        ['Month', 'Faculty', 'Base Salary', 'Allowance', 'Deduction', 'Net Salary', 'Status', 'Paid Date'],
        bundle.payroll.map((p) => [
          p.month,
          teacherNameById.get(p.teacherId) || p.teacherId,
          p.baseSalary,
          p.allowances,
          p.deductions,
          p.netPay,
          p.paymentStatus,
          p.paidAt || '',
        ])
      );
    }
    setBackupNotice(`Exported ${filename}`);
    window.setTimeout(() => setBackupNotice(null), 3500);
  };

  const handleCheckVersion = async () => {
    setCheckingVersion(true);
    setVersionNotice(null);
    try {
      const result = await checkForNewDeployment({ force: true, autoRefresh: true });
      if (result.changed) {
        setVersionNotice('New deployment detected. Performing hard refresh...');
      } else {
        setVersionNotice('Up to date with the latest Vercel deployment.');
      }
    } finally {
      setCheckingVersion(false);
    }
  };

  const openEditProfile = () => {
    setName(bundle.institute.name);
    setInstituteType(bundle.institute.instituteType || 'School');
    setTagline(bundle.institute.tagline);
    setPhone(bundle.institute.phone);
    setAddress(bundle.institute.address);
    setShowEditModal(true);
  };

  const handleSaveProfile = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateInstitute({
      name: name.trim(),
      instituteType: instituteType.trim() || 'School',
      tagline: tagline.trim(),
      phone: phone.trim(),
      address: address.trim(),
    });
    setShowEditModal(false);
  };

  const handleCopyCode = () => {
    navigator.clipboard?.writeText(bundle.institute.code).catch(() => {});
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setUploadingLogo(true);
    setLogoStatus(null);
    try {
      const form = new FormData();
      form.append('category', 'logos');
      form.append('file', file);
      const res = await fetch('/api/storage/upload', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not upload institute crest');
      }
      if (data.key) {
        onUpdateInstitute({ logoKey: data.key });
        setLogoStatus({ kind: 'success', text: 'Institute crest updated.' });
      }
    } catch (err) {
      setLogoStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Crest upload failed.',
      });
    } finally {
      setUploadingLogo(false);
    }
  };

  const handlePasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setPasswordStatus(null);

    if (newPassword.trim().length < 6) {
      setPasswordStatus({ kind: 'error', text: 'New password must be at least 6 characters.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordStatus({
        kind: 'error',
        text: 'New password and confirmation do not match.',
      });
      return;
    }

    setSavingPassword(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          currentPassword,
          newPassword: newPassword.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not update password');
      }
      if (data.user && onUserUpdated) {
        onUserUpdated(data.user, typeof data.token === 'string' ? data.token : undefined);
      }
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordForm(false);
      setPasswordStatus({ kind: 'success', text: 'Login password updated successfully.' });
    } catch (err) {
      setPasswordStatus({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Password update failed.',
      });
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#E5DFD3] pb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#526071]">
            Institution Profile · Branding &amp; Media · Plan &amp; Billing
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Institute Settings
          </h1>
        </div>
        {isAdmin && (
          <div className="inline-flex rounded-xl bg-[#F3EFE6] p-1">
            <button
              type="button"
              onClick={() => setSettingsSection('general')}
              className={`whitespace-nowrap px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
                settingsSection === 'general'
                  ? 'bg-white text-[#1E293B] border border-[#E5DFD3]'
                  : 'text-[#526071] hover:text-[#1E293B]'
              }`}
            >
              General Settings
            </button>
            <button
              type="button"
              onClick={() => setSettingsSection('billing')}
              className={`whitespace-nowrap px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
                settingsSection === 'billing'
                  ? 'bg-[#1B4332] text-[#FAF8F4]'
                  : 'text-[#526071] hover:text-[#1E293B]'
              }`}
            >
              Plan &amp; Billing
            </button>
          </div>
        )}
      </div>

      {isAdmin && settingsSection === 'billing' ? (
        <BillingAndPlansPanel
          token={token}
          instituteName={bundle.institute.name}
          currentStudentCount={bundle.students.length}
          initialSubscription={bundle.institute.subscription}
          onSubscriptionSync={onSubscriptionSync}
          onOpenSuperAdmin={onOpenSuperAdmin}
        />
      ) : (
      <>

      <FormModal
        open={showEditModal}
        onClose={() => setShowEditModal(false)}
        title="Edit Institute Profile"
        subtitle={`Join Code: ${bundle.institute.code}`}
        size="lg"
      >
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Institution Type
              </label>
              <input
                type="text"
                value={instituteType}
                onChange={(e) => setInstituteType(e.target.value)}
                placeholder="School, Academy, College..."
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Institute Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">Tagline</label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowEditModal(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2 text-xs font-semibold text-[#FAF8F4]"
            >
              Save Institute Settings
            </button>
          </div>
        </form>
      </FormModal>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Institute Profile
              </h2>
              <div className="mt-1 flex items-center gap-2">
                <span className="font-mono text-xs font-semibold text-[#1B4332]">
                  Join Code: {bundle.institute.code}
                </span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#526071] hover:text-[#1B4332]"
                  title="Copy campus join code"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span className="text-[#16A34A]">Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
            <button
              type="button"
              onClick={openEditProfile}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
            >
              <Edit3 className="w-3.5 h-3.5" />
              <span>Edit Profile</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
            <div className="rounded-xl bg-[#FAF8F4] p-3.5 sm:col-span-2">
              <div className="text-[11px] font-medium text-[#526071]">Institution Type &amp; Name</div>
              <div className="mt-1 font-semibold text-[#1E293B]">
                {bundle.institute.instituteType || 'School'} · {bundle.institute.name}
              </div>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3.5 sm:col-span-2">
              <div className="text-[11px] font-medium text-[#526071]">Tagline</div>
              <div className="mt-1 text-[#1E293B]">{bundle.institute.tagline || '—'}</div>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3.5">
              <div className="text-[11px] font-medium text-[#526071]">Phone</div>
              <div className="mt-1 font-mono text-[#1E293B] tabular-nums">{bundle.institute.phone || '—'}</div>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3.5">
              <div className="text-[11px] font-medium text-[#526071]">Address</div>
              <div className="mt-1 text-[#1E293B]">{bundle.institute.address || '—'}</div>
            </div>
          </div>

          <div className="pt-1 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-[#1B4332]" />
                <span>{uploadingLogo ? 'Uploading...' : 'Upload Institute Crest'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoUpload}
                  className="sr-only"
                />
              </label>
              <span className="text-xs text-[#526071]">
                {bundle.institute.logoKey ? 'Custom crest active' : 'Default campus crest active'}
              </span>
            </div>
            {logoStatus && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs font-medium flex items-center justify-between gap-2 animate-slide-down ${
                  logoStatus.kind === 'error'
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                }`}
              >
                <span>{logoStatus.text}</span>
                <button
                  type="button"
                  onClick={() => setLogoStatus(null)}
                  className="font-semibold hover:underline shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="lg:col-span-5 space-y-6">
          {/* Account & Password Security Card */}
          {user && (
            <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <KeyRound className="w-5 h-5 text-[#1B4332] mt-0.5 shrink-0" />
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                      Account &amp; Password
                    </h2>
                    <p className="text-xs text-[#526071] mt-0.5">
                      {user.displayName} · {user.title || 'Administrator'}
                    </p>
                    <p className="text-xs font-mono text-[#526071] mt-0.5">
                      {user.phone || user.email}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPasswordStatus(null);
                    setCurrentPassword('');
                    setNewPassword('');
                    setConfirmPassword('');
                    setShowPasswords(false);
                    setShowPasswordForm(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1B4332] min-h-[40px]"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Edit Password</span>
                </button>
              </div>

              {passwordStatus?.kind === 'success' && (
                <div
                  role="status"
                  className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2 animate-popup-in"
                >
                  <span>{passwordStatus.text}</span>
                  <button
                    type="button"
                    onClick={() => setPasswordStatus(null)}
                    className="font-semibold hover:underline shrink-0"
                  >
                    Dismiss
                  </button>
                </div>
              )}

              <FormModal
                open={showPasswordForm}
                title="Edit Account Password"
                subtitle={`${user.displayName} · ${user.phone || user.email}`}
                size="md"
                onClose={() => {
                  setShowPasswordForm(false);
                  setPasswordStatus(null);
                }}
              >
                <form onSubmit={handlePasswordUpdate} className="space-y-3.5">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Current Password
                    </label>
                    <input
                      type={showPasswords ? 'text' : 'password'}
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm min-h-[40px]"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-[#526071]">
                        New Password (min 6 characters)
                      </label>
                      <button
                        type="button"
                        onClick={() => setShowPasswords((v) => !v)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#1B4332] hover:underline"
                      >
                        {showPasswords ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                        <span>{showPasswords ? 'Hide' : 'Show'}</span>
                      </button>
                    </div>
                    <input
                      type={showPasswords ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm min-h-[40px]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Confirm New Password
                    </label>
                    <input
                      type={showPasswords ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-sm min-h-[40px]"
                    />
                  </div>

                  {passwordStatus?.kind === 'error' && (
                    <div
                      role="alert"
                      className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 animate-popup-in"
                    >
                      {passwordStatus.text}
                    </div>
                  )}

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        setShowPasswordForm(false);
                        setPasswordStatus(null);
                      }}
                      className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-xs font-semibold text-[#526071] min-h-[40px]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingPassword}
                      className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] min-h-[40px] disabled:opacity-60"
                    >
                      {savingPassword ? 'Updating...' : 'Update Password'}
                    </button>
                  </div>
                </form>
              </FormModal>
            </div>
          )}

          {/* Portal Login Access (Default OFF for Teachers, Parents, and Students) */}
          {isAdmin && (() => {
            const access = normalizePortalLoginAccess(bundle.institute.portalLoginAccess);
            const items: Array<{ key: NonAdminRole; label: string; desc: string }> = [
              {
                key: 'teacher',
                label: 'Teacher Login',
                desc: 'Allow teachers to sign in with their registered phone number.',
              },
              {
                key: 'parent',
                label: 'Parent Login',
                desc: 'Allow parents and guardians to sign in and view child updates.',
              },
              {
                key: 'student',
                label: 'Student Login',
                desc: 'Allow students to sign in to check homework, tests, and ID cards.',
              },
            ];
            return (
              <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#1B4332] mt-0.5 shrink-0" />
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                      Portal Login Access
                    </h2>
                    <p className="text-xs text-[#526071] mt-0.5">
                      Turn login on or off for each portal. Off by default for teachers, parents, and students.
                    </p>
                  </div>
                </div>
                <div className="space-y-2.5">
                  {items.map((item) => {
                    const enabled = access[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                          enabled
                            ? 'border-[#1B4332]/30 bg-emerald-50/40'
                            : 'border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6]/70'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(e) => {
                              const nextChecked = e.target.checked;
                              onUpdateInstitute({
                                portalLoginAccess: {
                                  ...access,
                                  [item.key]: nextChecked,
                                },
                              });
                            }}
                            className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#1E293B]">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-[#526071] mt-0.5">
                              {item.desc}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 pt-0.5 ${
                            enabled ? 'text-[#16A34A]' : 'text-[#526071]'
                          }`}
                        >
                          {enabled ? 'Enabled' : 'Off'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Portal Login Access (Default OFF for Teachers, Parents, and Students) */}
          {isAdmin && (() => {
            const access = normalizePortalLoginAccess(bundle.institute.portalLoginAccess);
            const items: Array<{ key: NonAdminRole; label: string; desc: string }> = [
              {
                key: 'teacher',
                label: 'Teacher Login',
                desc: 'Allow teachers to sign in with their registered phone number.',
              },
              {
                key: 'parent',
                label: 'Parent Login',
                desc: 'Allow parents and guardians to sign in and view child updates.',
              },
              {
                key: 'student',
                label: 'Student Login',
                desc: 'Allow students to sign in to check homework, tests, and ID cards.',
              },
            ];
            return (
              <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-5 h-5 text-[#1B4332] mt-0.5 shrink-0" />
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                      Portal Login Access
                    </h2>
                    <p className="text-xs text-[#526071] mt-0.5">
                      Turn login on or off for each portal. Off by default for teachers, parents, and students.
                    </p>
                  </div>
                </div>
                <div className="space-y-2.5">
                  {items.map((item) => {
                    const enabled = access[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                          enabled
                            ? 'border-[#1B4332]/30 bg-emerald-50/40'
                            : 'border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6]/70'
                        }`}
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={(e) => {
                              const nextChecked = e.target.checked;
                              onUpdateInstitute({
                                portalLoginAccess: {
                                  ...access,
                                  [item.key]: nextChecked,
                                },
                              });
                            }}
                            className="mt-0.5 h-4 w-4 rounded border-[#CBD5E1] accent-[#1B4332] cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-[#1E293B]">
                              {item.label}
                            </div>
                            <div className="text-[11px] text-[#526071] mt-0.5">
                              {item.desc}
                            </div>
                          </div>
                        </div>
                        <span
                          className={`text-[11px] font-semibold shrink-0 pt-0.5 ${
                            enabled ? 'text-[#16A34A]' : 'text-[#526071]'
                          }`}
                        >
                          {enabled ? 'Enabled' : 'Off'}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* Campus Summary Card */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-3">
            <div className="flex items-center gap-2.5">
              <Building2 className="w-5 h-5 text-[#1B4332]" />
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Campus Overview
              </h2>
            </div>
            <p className="text-xs text-[#526071] leading-relaxed">
              Manage your campus identity, official academic year, and uploaded student photos, worksheets, and report card assets in one workspace.
            </p>
            <div className="rounded-xl bg-[#FAF8F4] p-3.5 grid grid-cols-3 gap-2 text-xs">
              <div>
                <div className="text-[11px] text-[#526071]">Classes</div>
                <div className="font-mono font-semibold text-[#1E293B] tabular-nums">{bundle.classes.length}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#526071]">Students</div>
                <div className="font-mono font-semibold text-[#1E293B] tabular-nums">{bundle.students.length}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#526071]">Faculty</div>
                <div className="font-mono font-semibold text-[#1E293B] tabular-nums">{bundle.teachers.length}</div>
              </div>
            </div>

            {/* Push Notifications Status */}
            {(onEnablePush || onSendTestPush) && (
              <div className="pt-2 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[#1E293B] flex items-center gap-1.5">
                    <BellRing className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>Campus Push Notifications</span>
                  </div>
                  <div className="text-[11px] text-[#526071]">
                    {notificationDiagnostics?.permission === 'granted'
                      ? serverPushStatus?.currentDeviceSubscribed
                        ? 'Subscribed for background Web Push alerts.'
                        : serverPushStatus?.vapidConfigured === false
                        ? 'Browser alerts ready. Set VAPID keys on server for closed-tab push.'
                        : 'Browser notifications enabled.'
                      : notificationDiagnostics?.permission === 'denied'
                      ? 'Blocked in browser settings — allow notifications for this site.'
                      : 'Enable notifications to receive instant notice & fee alerts.'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {notificationDiagnostics?.permission !== 'granted' && onEnablePush && (
                    <button
                      type="button"
                      onClick={() => void onEnablePush()}
                      className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
                    >
                      Enable Alerts
                    </button>
                  )}
                  {notificationDiagnostics?.permission === 'granted' && onSendTestPush && (
                    <button
                      type="button"
                      onClick={() => void onSendTestPush()}
                      className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-1.5 text-xs font-semibold text-[#1B4332]"
                    >
                      Test Alert
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Offline Sync Queue Inspector */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <HardDrive className="w-5 h-5 text-[#1B4332]" />
                <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                  Offline Sync Queue
                </h2>
              </div>
              <button
                type="button"
                disabled={!isOnline || pendingMutations.length === 0}
                onClick={onForceSync}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] px-3 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-40"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Sync Now</span>
              </button>
            </div>
            <div className="text-xs text-[#526071] tabular-nums">
              Connection: <strong>{isOnline ? 'Online' : 'Offline Mode'}</strong> · Pending changes:{' '}
              <strong className="font-mono">{pendingMutations.length}</strong> · Last synced:{' '}
              <span className="font-mono">{bundle.lastSyncedAt.slice(0, 19).replace('T', ' ')}</span>
            </div>
            {pendingMutations.length > 0 ? (
              <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] divide-y divide-[#E5DFD3] max-h-40 overflow-y-auto">
                {pendingMutations.map((mut) => (
                  <div
                    key={mut.mutationId}
                    className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-medium text-[#1E293B] truncate">
                      {mut.type.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}
                    </span>
                    <span className="font-mono text-[#526071] tabular-nums shrink-0">
                      {mut.queuedAt.slice(11, 19)}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-[#526071]">
                All local changes are synced with the campus workspace.
              </div>
            )}

            <div className="pt-3 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-[#526071] font-mono tabular-nums min-w-0">
                <div className="truncate">
                  Deploy: {CURRENT_APP_VERSION.deploymentId}
                </div>
                {CURRENT_APP_VERSION.deployedAt && (
                  <div className="text-[11px]">
                    Built: {CURRENT_APP_VERSION.deployedAt.slice(0, 19).replace('T', ' ')} UTC
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!isOnline || checkingVersion}
                  onClick={handleCheckVersion}
                  className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-semibold text-[#1E293B] disabled:opacity-40"
                >
                  {checkingVersion ? 'Checking...' : 'Check Updates'}
                </button>
                <button
                  type="button"
                  onClick={() => void performHardRefresh()}
                  className="rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332]"
                >
                  Hard Refresh
                </button>
              </div>
            </div>
            {versionNotice && (
              <div className="text-xs font-medium text-[#1B4332] animate-slide-down">{versionNotice}</div>
            )}
          </div>
        </section>
      </div>

      {isAdmin && (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
          {/* Backup & Export Center */}
          <section className="scroll-mt-24 bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#1E293B] flex items-center gap-2">
                  <FileJson className="w-4 h-4 text-[#1B4332]" />
                  <span>Backup & Export Center</span>
                </h2>
                <p className="text-xs text-[#526071] mt-1">
                  Download a complete JSON snapshot or individual CSV spreadsheets for offline archives.
                </p>
              </div>
              <button
                type="button"
                onClick={handleFullJsonBackup}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Full JSON Backup</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              {(
                [
                  { key: 'students', label: 'Students', count: bundle.students.length },
                  { key: 'teachers', label: 'Faculty', count: bundle.teachers.length },
                  { key: 'fees', label: 'Fee Ledger', count: bundle.fees.length },
                  { key: 'attendance', label: 'Attendance', count: bundle.attendance.length },
                  { key: 'grades', label: 'Grades', count: bundle.grades.length },
                  { key: 'payroll', label: 'Payroll', count: bundle.payroll.length },
                ] as const
              ).map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleExportDatasetCsv(item.key)}
                  className="text-left rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] p-3 transition-colors"
                >
                  <div className="font-semibold text-[#1E293B] flex items-center justify-between gap-2">
                    <span>{item.label}</span>
                    <Download className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-[#526071] tabular-nums">
                    {item.count} {item.count === 1 ? 'record' : 'records'} · CSV
                  </div>
                </button>
              ))}
            </div>

            {backupNotice && (
              <div className="text-xs font-medium text-[#1B4332]">{backupNotice}</div>
            )}
          </section>

          {/* Activity Audit Log */}
          <section className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-semibold text-[#1E293B] flex items-center gap-2">
                  <History className="w-4 h-4 text-[#1B4332]" />
                  <span>Activity Audit Log</span>
                </h2>
                <p className="text-xs text-[#526071] mt-1">
                  Recent account, grading, fee, payroll, and campus edits recorded on the server.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  aria-label="Filter activity category"
                  value={auditCategoryFilter}
                  onChange={(e) => setAuditCategoryFilter(e.target.value)}
                  className="rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs text-[#1E293B]"
                >
                  <option value="all">All</option>
                  <option value="Finance">Finance</option>
                  <option value="Academics">Academics</option>
                  <option value="Attendance">Attendance</option>
                  <option value="Campus">Campus</option>
                  <option value="Settings">Settings</option>
                </select>
                <button
                  type="button"
                  disabled={!isOnline || loadingAudit}
                  onClick={() => void loadAuditLogs()}
                  className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332] disabled:opacity-40"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            {auditError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                {auditError}
              </div>
            )}

            <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] divide-y divide-[#E5DFD3] max-h-64 overflow-y-auto">
              {loadingAudit && auditLogs.length === 0 ? (
                <div className="p-4 text-xs text-[#526071]">Loading recent activity...</div>
              ) : filteredAuditLogs.length === 0 ? (
                <div className="p-4 text-xs text-[#526071]">
                  {isOnline
                    ? 'No activity entries recorded for this filter yet.'
                    : 'Connect to the internet to load the server activity log.'}
                </div>
              ) : (
                filteredAuditLogs.map((entry) => (
                  <div key={entry.id} className="px-3.5 py-2.5 text-xs flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-medium text-[#1E293B]">{entry.summary}</div>
                      <div className="text-[11px] text-[#526071] mt-0.5">
                        {entry.category || entry.action.replace(/_/g, ' ')}
                        {entry.actorRole ? ` · ${entry.actorRole}` : ''}
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-[#526071] tabular-nums shrink-0">
                      {entry.createdAt.slice(0, 16).replace('T', ' ')}
                    </span>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}
      </>
      )}
    </div>
  );
};
