import React, { useEffect, useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import type { SessionUser } from '../types/school';
import { FormModal } from './FormModal';

interface ForcePasswordChangeModalProps {
  open?: boolean;
  user: SessionUser;
  token: string;
  mandatory: boolean;
  onPasswordUpdated: (updatedUser: SessionUser, newToken?: string) => void;
  onCancelOrLogout: () => void;
}

export const ForcePasswordChangeModal: React.FC<ForcePasswordChangeModalProps> = ({
  open = true,
  user,
  token,
  mandatory,
  onPasswordUpdated,
  onCancelOrLogout,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswords(false);
      setError(null);
      setLoading(false);
    }
  }, [open]);

  const lengthOk = newPassword.trim().length >= 6;
  const matchesOk = confirmPassword.length > 0 && newPassword === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!lengthOk) {
      setError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('New password and confirmation do not match.');
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          currentPassword: mandatory ? undefined : currentPassword,
          newPassword: newPassword.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not update password');
      }
      onPasswordUpdated(data.user, typeof data.token === 'string' ? data.token : undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password update failed');
    } finally {
      setLoading(false);
    }
  };

  const formContent = (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <div className="w-10 h-10 rounded-xl bg-[#F3EFE6] border border-[#E5DFD3] flex items-center justify-center shrink-0">
          {mandatory ? (
            <ShieldAlert className="w-5 h-5 text-amber-700" />
          ) : (
            <KeyRound className="w-5 h-5 text-[#1B4332]" />
          )}
        </div>
        <div>
          <p className="text-xs font-mono text-[#1B4332] capitalize">
            {user.role} · {user.phone || user.email}
          </p>
          <p className="text-xs text-[#526071] mt-1 leading-relaxed">
            {mandatory
              ? `Welcome, ${user.displayName}. You signed in using a temporary default password. For security, please create a new personal password before entering the campus portal.`
              : `Update the login password for ${user.displayName}.`}
          </p>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800 animate-popup-in"
        >
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3.5">
        {!mandatory && (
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
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
            />
          </div>
        )}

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
              {showPasswords ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPasswords ? 'Hide' : 'Show'}</span>
            </button>
          </div>
          <input
            type={showPasswords ? 'text' : 'password'}
            required
            minLength={6}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            placeholder="Enter a strong new password"
            className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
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
            className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
          />
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#526071] pt-0.5">
          <span
            className={`inline-flex items-center gap-1.5 ${
              lengthOk ? 'text-[#1B4332] font-semibold' : ''
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            <span>6+ characters</span>
          </span>
          <span
            className={`inline-flex items-center gap-1.5 ${
              matchesOk ? 'text-[#1B4332] font-semibold' : ''
            }`}
          >
            <Check className="w-3.5 h-3.5" />
            <span>Passwords match</span>
          </span>
        </div>

        <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
          <button
            type="submit"
            disabled={loading}
            className="flex-1 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-2.5 px-4 text-sm font-semibold transition-colors min-h-[42px] disabled:opacity-60"
          >
            {loading ? 'Saving Password...' : mandatory ? 'Save New Password & Continue' : 'Update Password'}
          </button>
          <button
            type="button"
            onClick={onCancelOrLogout}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DFD3] px-4 py-2.5 text-xs font-semibold text-[#526071] hover:bg-[#FAF8F4] min-h-[42px]"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{mandatory ? 'Sign Out' : 'Cancel'}</span>
          </button>
        </div>
      </form>
    </div>
  );

  if (!mandatory) {
    return (
      <FormModal
        open={open}
        title="Update Account Password"
        subtitle="Keep your campus login credentials secure"
        onClose={onCancelOrLogout}
        size="md"
      >
        {formContent}
      </FormModal>
    );
  }

  if (!open) return null;

  return (
    <div className="min-h-screen bg-[#FAF8F4] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-[#E5DFD3] p-6 sm:p-8 space-y-5 shadow-[0_24px_60px_-15px_rgba(30,41,59,0.22)] animate-popup-in">
        <h1 className="font-display text-xl font-semibold text-[#1E293B]">
          Set Your New Password
        </h1>
        {formContent}
      </div>
    </div>
  );
};
