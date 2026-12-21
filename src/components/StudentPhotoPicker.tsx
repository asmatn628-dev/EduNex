import React, { useState } from 'react';
import { Camera, Link2, Trash2, Upload } from 'lucide-react';
import { AvatarBox } from './AvatarBox';

interface StudentPhotoPickerProps {
  name: string;
  photoUrl?: string;
  photoKey?: string;
  token?: string | null;
  onChange: (next: { photoUrl: string; photoKey: string }) => void;
  compact?: boolean;
}

async function compressImageToDataUrl(file: File, maxSize = 240, quality = 0.78): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read selected image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const StudentPhotoPicker: React.FC<StudentPhotoPickerProps> = ({
  name,
  photoUrl,
  photoKey,
  token,
  onChange,
  compact = false,
}) => {
  const [uploading, setUploading] = useState(false);
  const [showUrlInput, setShowUrlInput] = useState(false);
  const [urlDraft, setUrlDraft] = useState(photoUrl && !photoUrl.startsWith('data:') ? photoUrl : '');
  const [error, setError] = useState<string | null>(null);

  const hasPhoto = Boolean((photoUrl && photoUrl.trim()) || (photoKey && photoKey.trim()));

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please select a PNG, JPG, or WebP image.');
      return;
    }
    setError(null);
    setUploading(true);
    try {
      // Try R2 storage upload first when authenticated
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
          const data = (await res.json().catch(() => ({}))) as { key?: string; url?: string };
          if (data.key) {
            onChange({ photoKey: data.key, photoUrl: '' });
            setUploading(false);
            return;
          }
        }
      }

      // Fallback: compact client-side JPEG data URL so student photo always works immediately
      const compressed = await compressImageToDataUrl(file);
      onChange({ photoUrl: compressed, photoKey: '' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setUploading(false);
    }
  };

  const applyUrl = () => {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    if (!/^https?:\/\//i.test(trimmed) && !trimmed.startsWith('data:image/')) {
      setError('Please enter a valid http(s) image link.');
      return;
    }
    setError(null);
    onChange({ photoUrl: trimmed, photoKey: '' });
    setShowUrlInput(false);
  };

  return (
    <div className={`rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] ${compact ? 'p-3' : 'p-3.5'} space-y-2.5`}>
      <div className="flex flex-wrap items-center gap-3">
        <AvatarBox
          name={name || 'Student'}
          src={photoUrl || undefined}
          r2Key={photoKey || undefined}
          token={token}
          sizeClass={compact ? 'w-11 h-11' : 'w-14 h-14'}
          roundedClass="rounded-xl"
        />
        <div className="flex-1 min-w-[180px] space-y-1.5">
          <div className="text-xs font-semibold text-[#1E293B]">
            Student Photo (Optional)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:border-[#1B4332] px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] cursor-pointer">
              <Upload className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>{uploading ? 'Saving...' : 'Upload Photo'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleFileSelected}
                className="sr-only"
              />
            </label>
            <label className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:border-[#1B4332] px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] cursor-pointer">
              <Camera className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Take Photo</span>
              <input
                type="file"
                accept="image/*"
                capture="user"
                onChange={handleFileSelected}
                className="sr-only"
              />
            </label>
            <button
              type="button"
              onClick={() => setShowUrlInput((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-white hover:border-[#1B4332] px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B]"
            >
              <Link2 className="w-3.5 h-3.5 text-[#1B4332]" />
              <span>Image URL</span>
            </button>
            {hasPhoto && (
              <button
                type="button"
                onClick={() => {
                  setUrlDraft('');
                  setError(null);
                  onChange({ photoUrl: '', photoKey: '' });
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white hover:bg-red-50 px-2.5 py-1.5 text-[11px] font-semibold text-red-700"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {showUrlInput && (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="url"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder="https://example.com/student-photo.jpg"
            className="flex-1 min-w-[200px] rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs focus:outline-none focus:border-[#1B4332]"
          />
          <button
            type="button"
            onClick={applyUrl}
            className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4]"
          >
            Apply Link
          </button>
        </div>
      )}

      {error && (
        <p className="text-[11px] font-medium text-red-700">{error}</p>
      )}
    </div>
  );
};
