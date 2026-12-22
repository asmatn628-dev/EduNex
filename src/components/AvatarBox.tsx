import React, { useEffect, useState } from 'react';
import { sanitizeSafeMediaUrl } from '../utils/compact';

interface AvatarBoxProps {
  name: string;
  src?: string;
  r2Key?: string;
  token?: string | null;
  sizeClass?: string;
  roundedClass?: string;
}

export const AvatarBox: React.FC<AvatarBoxProps> = ({
  name,
  src,
  r2Key,
  token,
  sizeClass = 'w-10 h-10',
  roundedClass = 'rounded-xl',
}) => {
  const safeSrc = sanitizeSafeMediaUrl(src);
  const [resolvedUrl, setResolvedUrl] = useState<string | undefined>(safeSrc);
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
    if (safeSrc) {
      setResolvedUrl(safeSrc);
      return;
    }
    if (!r2Key || !token) {
      setResolvedUrl(undefined);
      return;
    }

    let objectUrl: string | null = null;
    let active = true;

    fetch(`/api/storage/file?key=${encodeURIComponent(r2Key)}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedUrl(objectUrl);
      })
      .catch(() => {
        if (active) setErrored(true);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [safeSrc, r2Key, token]);

  const initials = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');

  if (resolvedUrl && !errored) {
    return (
      <img
        src={resolvedUrl}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setErrored(true)}
        className={`${sizeClass} ${roundedClass} object-cover border border-[#E5DFD3] shrink-0 bg-[#F3EFE6]`}
      />
    );
  }

  return (
    <div
      aria-label={name}
      className={`${sizeClass} ${roundedClass} bg-[#1B4332] text-[#FAF8F4] flex items-center justify-center font-semibold text-xs tracking-wide shrink-0 border border-[#1B4332]/20`}
    >
      {initials || 'OA'}
    </div>
  );
};
