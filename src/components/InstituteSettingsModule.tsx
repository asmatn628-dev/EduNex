import React, { useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Edit3,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  RefreshCw,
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
import { FormModal } from './FormModal';

interface InstituteSettingsModuleProps {
  bundle: InstituteBundle;
  user?: SessionUser;
  token: string | null;
  pendingMutations: PendingSyncMutation[];
  isOnline: boolean;
  onUpdateInstitute: (patch: Partial<Institute>) => void;
  onUserUpdated?: (updatedUser: SessionUser) => void;
  onForceSync: () => void;
}

export const InstituteSettingsModule: React.FC<InstituteSettingsModuleProps> = ({
  bundle,
  user,
  token,
  pendingMutations,
  isOnline,
  onUpdateInstitute,
  onUserUpdated,
  onForceSync,
}) => {
  const [showEditModal, setShowEditModal] = useState(false);
  const [name, setName] = useState(bundle.institute.name);
  const [instituteType, setInstituteType] = useState(bundle.institute.instituteType || 'School');
  const [tagline, setTagline] = useState(bundle.institute.tagline);
  const [academicYear, setAcademicYear] = useState(bundle.institute.academicYear);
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
    setAcademicYear(bundle.institute.academicYear);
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
      academicYear: academicYear.trim(),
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
        onUserUpdated(data.user);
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
      <div className="border-b border-[#E5DFD3] pb-5">
        <p className="text-xs text-[#526071]">
          Institution Profile · Branding & Media · Offline Sync
        </p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
          Institute Settings
        </h1>
      </div>

      <FormModal
        open={showEditModal}
        onClose={() => setShowEditModal(false)}
        title="Edit Institute Profile"
        subtitle={`Join Code: ${bundle.institute.code}`}
        size="lg"
      >
        <form onSubmit={handleSaveProfile} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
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
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">
                Academic Year
              </label>
              <input
                type="text"
                required
                value={academicYear}
                onChange={(e) => setAcademicYear(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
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
            <div className="rounded-xl bg-[#FAF8F4] p-3.5">
              <div className="text-[11px] font-medium text-[#526071]">Institution Type &amp; Name</div>
              <div className="mt-1 font-semibold text-[#1E293B]">
                {bundle.institute.instituteType || 'School'} · {bundle.institute.name}
              </div>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3.5">
              <div className="text-[11px] font-medium text-[#526071]">Academic Year</div>
              <div className="mt-1 font-mono font-semibold text-[#1E293B] tabular-nums">
                {bundle.institute.academicYear || '—'}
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
    </div>
  );
};
