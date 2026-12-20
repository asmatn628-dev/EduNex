import React, { useState } from 'react';
import { KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import type { SessionUser } from '../types/school';

interface ForcePasswordChangeModalProps {
  user: SessionUser;
  token: string;
  mandatory: boolean;
  onPasswordUpdated: (updatedUser: SessionUser) => void;
  onCancelOrLogout: () => void;
}

export const ForcePasswordChangeModal: React.FC<ForcePasswordChangeModalProps> = ({
  user,
  token,
  mandatory,
  onPasswordUpdated,
  onCancelOrLogout,
}) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.trim().length < 6) {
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
      onPasswordUpdated(data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password update failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-2xl border border-[#E5DFD3] p-6 sm:p-8 space-y-5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#F3EFE6] border border-[#E5DFD3] flex items-center justify-center shrink-0">
            {mandatory ? (
              <ShieldAlert className="w-5 h-5 text-amber-700" />
            ) : (
              <KeyRound className="w-5 h-5 text-[#1B4332]" />
            )}
          </div>
          <div>
            <p className="text-xs font-mono uppercase text-[#1B4332]">
              {user.role} · {user.phone || user.email}
            </p>
            <h1 className="font-display text-xl font-semibold text-[#1E293B] mt-0.5">
              {mandatory ? 'Set Your New Password' : 'Update Account Password'}
            </h1>
            <p className="text-xs text-[#526071] mt-1 leading-relaxed">
              {mandatory
                ? `Welcome, ${user.displayName}. You signed in using a temporary default password. For security, please create a new personal password before entering the campus portal.`
                : `Update the login password for ${user.displayName}.`}
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800">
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
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">
              New Password (min 6 characters)
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Enter a strong new password"
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">
              Confirm New Password
            </label>
            <input
              type="password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
            />
          </div>

          <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
            <button
              type="submit"
              disabled={loading}
              className="flex-1 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-2.5 px-4 text-sm font-semibold transition-colors min-h-[42px]"
            >
              {loading ? 'Saving Password...' : 'Save New Password & Continue'}
            </button>
            <button
              type="button"
              onClick={onCancelOrLogout}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E5DFD3] px-4 py-2.5 text-xs font-semibold text-[#526071] hover:bg-[#FAF8F4]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{mandatory ? 'Sign Out' : 'Cancel'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
