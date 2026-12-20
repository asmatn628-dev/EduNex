import React, { useEffect, useState } from 'react';
import { Cloud, HardDrive, RefreshCw, Upload } from 'lucide-react';
import type { Institute, InstituteBundle, PendingSyncMutation } from '../types/school';

interface InstituteSettingsModuleProps {
  bundle: InstituteBundle;
  token: string | null;
  pendingMutations: PendingSyncMutation[];
  isOnline: boolean;
  onUpdateInstitute: (patch: Partial<Institute>) => void;
  onForceSync: () => void;
}

export const InstituteSettingsModule: React.FC<InstituteSettingsModuleProps> = ({
  bundle,
  token,
  pendingMutations,
  isOnline,
  onUpdateInstitute,
  onForceSync,
}) => {
  const [name, setName] = useState(bundle.institute.name);
  const [instituteType, setInstituteType] = useState(bundle.institute.instituteType || 'School');
  const [tagline, setTagline] = useState(bundle.institute.tagline);
  const [academicYear, setAcademicYear] = useState(bundle.institute.academicYear);
  const [phone, setPhone] = useState(bundle.institute.phone);
  const [address, setAddress] = useState(bundle.institute.address);
  const [r2Status, setR2Status] = useState<{
    r2Configured: boolean;
    bucket: string | null;
    fallbackMode: string;
  } | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  useEffect(() => {
    if (!token) return;
    fetch('/api/storage/status', {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) setR2Status(d);
      })
      .catch(() => {});
  }, [token]);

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
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setUploadingLogo(true);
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
      if (res.ok && data.key) {
        onUpdateInstitute({ logoKey: data.key });
      }
    } finally {
      setUploadingLogo(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#E5DFD3] pb-5">
        <p className="text-xs text-[#526071]">
          Multi-Institute Configuration · Cloudflare R2 (/R2) · Offline Sync Queue
        </p>
        <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
          Institute Settings & Storage
        </h1>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSaveProfile}
          className="lg:col-span-7 bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              Institute Profile
            </h2>
            <span className="font-mono text-xs font-semibold text-[#1B4332]">
              Join Code: {bundle.institute.code}
            </span>
          </div>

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

          <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>{uploadingLogo ? 'Uploading...' : 'Upload Institute Crest to R2'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleLogoUpload}
                className="sr-only"
              />
            </label>

            <button
              type="submit"
              className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-5 py-2.5 text-xs font-semibold text-[#FAF8F4]"
            >
              Save Institute Settings
            </button>
          </div>
        </form>

        <section className="lg:col-span-5 space-y-6">
          {/* Cloudflare R2 Status Card */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-3">
            <div className="flex items-center gap-2.5">
              <Cloud className="w-5 h-5 text-[#1B4332]" />
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Cloudflare R2 Storage (/R2)
              </h2>
            </div>
            <p className="text-xs text-[#526071] leading-relaxed">
              Media assets (student photos, homework worksheets, logos) are isolated by tenant prefix{' '}
              <span className="font-mono text-[#1E293B]">{bundle.institute.id}/</span>.
            </p>
            <div className="rounded-xl bg-[#FAF8F4] border border-[#E5DFD3] p-3.5 text-xs space-y-1">
              <div>
                <strong className="text-[#1E293B]">Mode:</strong>{' '}
                {r2Status?.r2Configured
                  ? r2Status.fallbackMode === 'cloudflare_r2_worker'
                    ? 'Connected via Cloudflare Worker R2 Gateway (Rules Active)'
                    : `Connected to R2 bucket (${r2Status.bucket})`
                  : 'Local Disk Fallback (Set R2_WORKER_URL + R2_WORKER_SECRET or R2 S3 keys in Secrets to activate Cloudflare R2)'}
              </div>
              <div>
                <strong className="text-[#1E293B]">Client Companion:</strong>{' '}
                <span className="font-mono">/android</span> (Kotlin + Jetpack Compose)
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
          </div>
        </section>
      </div>
    </div>
  );
};
