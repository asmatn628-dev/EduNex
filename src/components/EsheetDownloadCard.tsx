import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Palette,
  Phone,
  RotateCcw,
} from 'lucide-react';
import type { Institute } from '../types/school';
import {
  buildEsheetDownloadFilename,
  DEFAULT_ESHEET_COLORS,
  DEFAULT_ESHEET_SERIES_SUBTITLE,
  ESHEET_COLOR_PRESETS,
  ESHEET_META,
  ESHEET_SERIES_PRESETS,
  isValidHexColor,
  normalizeEsheetWatermarkMode,
  normalizeHexColor,
  sanitizeEsheetPhone,
  sanitizeEsheetSeriesSubtitle,
  type EsheetSubject,
  type EsheetWatermarkMode,
} from '../utils/esheet';

interface EsheetDownloadCardProps {
  institute: Institute;
  token: string | null;
  isOnline: boolean;
}

interface SavedEsheetPrefs {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  showLogo: boolean;
  showPhone: boolean;
  watermarkMode: EsheetWatermarkMode;
  seriesSubtitle: string;
  phone1: string;
  phone2: string;
}

function getPrefsStorageKey(instituteId: string): string {
  return `edunex_esheet_prefs_${instituteId || 'default'}`;
}

function loadSavedPrefs(institute: Institute): SavedEsheetPrefs {
  const defaults: SavedEsheetPrefs = {
    primaryColor: DEFAULT_ESHEET_COLORS.primary,
    secondaryColor: DEFAULT_ESHEET_COLORS.secondary,
    accentColor: DEFAULT_ESHEET_COLORS.accent,
    showLogo: Boolean(institute.logoKey || institute.logoUrl),
    showPhone: Boolean(institute.phone?.trim()),
    watermarkMode: 'auto',
    seriesSubtitle: DEFAULT_ESHEET_SERIES_SUBTITLE,
    phone1: institute.phone || '',
    phone2: '',
  };
  try {
    const raw = window.localStorage.getItem(getPrefsStorageKey(institute.id));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SavedEsheetPrefs>;
    return {
      primaryColor: normalizeHexColor(parsed.primaryColor, defaults.primaryColor),
      secondaryColor: normalizeHexColor(parsed.secondaryColor, defaults.secondaryColor),
      accentColor: normalizeHexColor(parsed.accentColor, defaults.accentColor),
      showLogo: typeof parsed.showLogo === 'boolean' ? parsed.showLogo : defaults.showLogo,
      showPhone: typeof parsed.showPhone === 'boolean' ? parsed.showPhone : defaults.showPhone,
      watermarkMode: normalizeEsheetWatermarkMode(parsed.watermarkMode),
      seriesSubtitle: sanitizeEsheetSeriesSubtitle(parsed.seriesSubtitle),
      phone1: typeof parsed.phone1 === 'string' ? parsed.phone1 : defaults.phone1,
      phone2: typeof parsed.phone2 === 'string' ? parsed.phone2 : defaults.phone2,
    };
  } catch {
    return defaults;
  }
}

async function blobToPngDataUrl(blob: Blob, maxDim = 512): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode logo image'));
      el.src = objectUrl;
    });
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return null;
    const scale = Math.min(1, maxDim / Math.max(w, h));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function fetchInstituteLogoAsPngDataUrl(
  institute: Institute,
  token: string | null
): Promise<{ previewUrl: string | null; pngDataUrl: string | null }> {
  if (institute.logoUrl && institute.logoUrl.startsWith('data:image/')) {
    if (/^data:image\/(png|jpeg);base64,/i.test(institute.logoUrl)) {
      return { previewUrl: institute.logoUrl, pngDataUrl: institute.logoUrl };
    }
    try {
      const res = await fetch(institute.logoUrl);
      const blob = await res.blob();
      const pngDataUrl = await blobToPngDataUrl(blob);
      return { previewUrl: institute.logoUrl, pngDataUrl };
    } catch {
      return { previewUrl: institute.logoUrl, pngDataUrl: null };
    }
  }

  if (institute.logoKey && token) {
    try {
      const res = await fetch(`/api/storage/file?key=${encodeURIComponent(institute.logoKey)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) return { previewUrl: null, pngDataUrl: null };
      const blob = await res.blob();
      const pngDataUrl = await blobToPngDataUrl(blob);
      return { previewUrl: pngDataUrl, pngDataUrl };
    } catch {
      return { previewUrl: null, pngDataUrl: null };
    }
  }

  return { previewUrl: null, pngDataUrl: null };
}

function parseFilenameFromHeader(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch) {
    try {
      return decodeURIComponent(utfMatch[1].trim());
    } catch {
      // fall through
    }
  }
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return fallback;
}

export const EsheetDownloadCard: React.FC<EsheetDownloadCardProps> = ({
  institute,
  token,
  isOnline,
}) => {
  const initialPrefs = useMemo(() => loadSavedPrefs(institute), [institute.id]);
  const [primaryColor, setPrimaryColor] = useState(initialPrefs.primaryColor);
  const [secondaryColor, setSecondaryColor] = useState(initialPrefs.secondaryColor);
  const [accentColor, setAccentColor] = useState(initialPrefs.accentColor);
  const [showLogo, setShowLogo] = useState(initialPrefs.showLogo);
  const [showPhone, setShowPhone] = useState(initialPrefs.showPhone);
  const [watermarkMode, setWatermarkMode] = useState<EsheetWatermarkMode>(
    initialPrefs.watermarkMode
  );
  const [seriesSubtitle, setSeriesSubtitle] = useState(initialPrefs.seriesSubtitle);
  const [phone1, setPhone1] = useState(initialPrefs.phone1);
  const [phone2, setPhone2] = useState(initialPrefs.phone2);

  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [logoPngDataUrl, setLogoPngDataUrl] = useState<string | null>(null);
  const [loadingLogo, setLoadingLogo] = useState(false);

  const [downloading, setDownloading] = useState<EsheetSubject | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const hasConfiguredLogo = Boolean(institute.logoKey || institute.logoUrl);

  // Sync prefs when switching institutes
  useEffect(() => {
    const next = loadSavedPrefs(institute);
    setPrimaryColor(next.primaryColor);
    setSecondaryColor(next.secondaryColor);
    setAccentColor(next.accentColor);
    setShowLogo(next.showLogo);
    setShowPhone(next.showPhone);
    setWatermarkMode(next.watermarkMode);
    setSeriesSubtitle(next.seriesSubtitle);
    setPhone1(next.phone1);
    setPhone2(next.phone2);
    setNotice(null);
  }, [institute.id]);

  // Persist prefs locally per institute
  useEffect(() => {
    try {
      const payload: SavedEsheetPrefs = {
        primaryColor: normalizeHexColor(primaryColor, DEFAULT_ESHEET_COLORS.primary),
        secondaryColor: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary),
        accentColor: normalizeHexColor(accentColor, DEFAULT_ESHEET_COLORS.accent),
        showLogo,
        showPhone,
        watermarkMode,
        seriesSubtitle: sanitizeEsheetSeriesSubtitle(seriesSubtitle),
        phone1,
        phone2,
      };
      window.localStorage.setItem(getPrefsStorageKey(institute.id), JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [
    institute.id,
    primaryColor,
    secondaryColor,
    accentColor,
    showLogo,
    showPhone,
    watermarkMode,
    seriesSubtitle,
    phone1,
    phone2,
  ]);

  // Preload institute logo as PNG data URL (also converts WebP logos cleanly)
  useEffect(() => {
    let active = true;
    if (!hasConfiguredLogo) {
      setLogoPreviewUrl(null);
      setLogoPngDataUrl(null);
      return;
    }
    setLoadingLogo(true);
    void fetchInstituteLogoAsPngDataUrl(institute, token).then((res) => {
      if (!active) return;
      setLogoPreviewUrl(res.previewUrl);
      setLogoPngDataUrl(res.pngDataUrl);
      setLoadingLogo(false);
    });
    return () => {
      active = false;
    };
  }, [hasConfiguredLogo, institute.logoKey, institute.logoUrl, token]);

  const activePresetId = useMemo(() => {
    const p = primaryColor.toUpperCase();
    const s = secondaryColor.toUpperCase();
    const a = accentColor.toUpperCase();
    const found = ESHEET_COLOR_PRESETS.find(
      (preset) => preset.primary === p && preset.secondary === s && preset.accent === a
    );
    return found?.id || 'custom';
  }, [primaryColor, secondaryColor, accentColor]);

  const handleReset = () => {
    setPrimaryColor(DEFAULT_ESHEET_COLORS.primary);
    setSecondaryColor(DEFAULT_ESHEET_COLORS.secondary);
    setAccentColor(DEFAULT_ESHEET_COLORS.accent);
    setShowLogo(hasConfiguredLogo);
    setShowPhone(Boolean(institute.phone?.trim()));
    setWatermarkMode('auto');
    setSeriesSubtitle(DEFAULT_ESHEET_SERIES_SUBTITLE);
    setPhone1(institute.phone || '');
    setPhone2('');
    setNotice(null);
  };

  const handleDownload = async (subject: EsheetSubject) => {
    if (!isOnline) {
      setNotice({ kind: 'error', text: 'Connect to the internet to generate E-Sheets.' });
      return;
    }
    if (!token) {
      setNotice({ kind: 'error', text: 'Please sign in again to download E-Sheets.' });
      return;
    }
    setDownloading(subject);
    setNotice(null);
    try {
      const useLogo = showLogo && hasConfiguredLogo;
      const sendLogo =
        hasConfiguredLogo && (useLogo || watermarkMode === 'logo' || watermarkMode === 'auto');
      let resolvedLogoDataUrl: string | undefined;
      if (sendLogo) {
        if (logoPngDataUrl) {
          resolvedLogoDataUrl = logoPngDataUrl;
        } else {
          const fresh = await fetchInstituteLogoAsPngDataUrl(institute, token);
          if (fresh.pngDataUrl) resolvedLogoDataUrl = fresh.pngDataUrl;
        }
      }

      const res = await fetch(`/api/esheet/${subject}/download`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          showLogo: useLogo,
          showPhone,
          watermarkMode,
          seriesSubtitle: sanitizeEsheetSeriesSubtitle(seriesSubtitle),
          phone1: sanitizeEsheetPhone(phone1),
          phone2: sanitizeEsheetPhone(phone2),
          primaryColor: normalizeHexColor(primaryColor, DEFAULT_ESHEET_COLORS.primary),
          secondaryColor: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary),
          accentColor: normalizeHexColor(accentColor, DEFAULT_ESHEET_COLORS.accent),
          ...(resolvedLogoDataUrl ? { logoDataUrl: resolvedLogoDataUrl } : {}),
        }),
      });

      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errPayload?.error || 'Failed to generate E-Sheet PDF.');
      }

      const blob = await res.blob();
      const fallbackName = buildEsheetDownloadFilename(institute.name, subject);
      const filename = parseFilenameFromHeader(res.headers.get('Content-Disposition'), fallbackName);
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

      setNotice({
        kind: 'success',
        text: `Downloaded ${filename} branded for ${institute.name}.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to download E-Sheet.',
      });
    } finally {
      setDownloading(null);
    }
  };

  return (
    <section
      id="esheet-downloads"
      className="scroll-mt-24 bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-[#1E293B] flex items-center gap-2">
            <FileText className="w-4 h-4 text-[#1B4332]" />
            <span>Practice E-Sheets (Matric Board Pattern)</span>
          </h2>
          <p className="text-xs text-[#526071] mt-1">
            Download print-ready answer booklets branded with{' '}
            <span className="font-semibold text-[#1E293B]">{institute.name}</span>, your logo,
            contact numbers, and color scheme. The margin credit line remains linked to EduNex.pk.
          </p>
        </div>
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-semibold text-[#526071] hover:text-[#1E293B]"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>Reset Defaults</span>
        </button>
      </div>

      {/* Live mini header preview */}
      <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-4 py-3.5">
        <div className="flex items-center gap-3">
          {showLogo && hasConfiguredLogo && (
            <div className="w-11 h-11 rounded-lg bg-white border border-[#E5DFD3] flex items-center justify-center overflow-hidden shrink-0">
              {logoPreviewUrl ? (
                <img
                  src={logoPreviewUrl}
                  alt={institute.name}
                  className="w-9 h-9 object-contain"
                />
              ) : (
                <ImageIcon className="w-4 h-4 text-[#526071]" />
              )}
            </div>
          )}
          <div className="flex-1 min-w-0 text-center">
            <div
              className="font-display font-bold text-lg sm:text-xl tracking-wide truncate"
              style={{ color: normalizeHexColor(primaryColor, DEFAULT_ESHEET_COLORS.primary) }}
            >
              {institute.name}
            </div>
            {showPhone && (sanitizeEsheetPhone(phone1) || sanitizeEsheetPhone(phone2)) && (
              <div
                className="mt-0.5 flex items-center justify-center gap-2 text-[11px] font-semibold"
                style={{ color: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary) }}
              >
                <span
                  className="h-[1px] w-8 sm:w-12"
                  style={{ backgroundColor: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary) }}
                />
                <span className="truncate">
                  {[sanitizeEsheetPhone(phone1), sanitizeEsheetPhone(phone2)].filter(Boolean).join(', ')}
                </span>
                <span
                  className="h-[1px] w-8 sm:w-12"
                  style={{ backgroundColor: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary) }}
                />
              </div>
            )}
          </div>
          {showLogo && hasConfiguredLogo && <div className="w-11 shrink-0 hidden sm:block" />}
        </div>
        <div className="mt-2.5 space-y-[2px]">
          <div
            className="h-[2.5px] w-full rounded-full"
            style={{ backgroundColor: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary) }}
          />
          <div
            className="h-[1px] w-full rounded-full"
            style={{ backgroundColor: normalizeHexColor(primaryColor, DEFAULT_ESHEET_COLORS.primary) }}
          />
        </div>
        <div className="mt-2 flex items-center justify-between text-[10px] text-[#526071]">
          <span
            className="font-semibold truncate"
            style={{ color: normalizeHexColor(primaryColor, DEFAULT_ESHEET_COLORS.primary) }}
          >
            {institute.name}
          </span>
          <span
            className="px-2 py-0.5 rounded-full border font-medium truncate max-w-[65%]"
            style={{
              borderColor: normalizeHexColor(accentColor, DEFAULT_ESHEET_COLORS.accent),
              color: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary),
            }}
          >
            For Institute Management with tests, HW, notifications, visit EduNex.pk
          </span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Color scheme presets & custom pickers */}
        <div className="space-y-3">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1E293B]">
            <Palette className="w-3.5 h-3.5 text-[#1B4332]" />
            <span>Color Scheme</span>
          </div>

          <div className="flex flex-wrap gap-2">
            {ESHEET_COLOR_PRESETS.map((preset) => {
              const active = activePresetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setPrimaryColor(preset.primary);
                    setSecondaryColor(preset.secondary);
                    setAccentColor(preset.accent);
                  }}
                  className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border-[#1B4332] bg-[#1B4332]/5 text-[#1B4332]'
                      : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:bg-[#F3EFE6] hover:text-[#1E293B]'
                  }`}
                >
                  <span className="inline-flex items-center -space-x-1">
                    <span
                      className="w-3 h-3 rounded-full border border-white"
                      style={{ backgroundColor: preset.primary }}
                    />
                    <span
                      className="w-3 h-3 rounded-full border border-white"
                      style={{ backgroundColor: preset.secondary }}
                    />
                    <span
                      className="w-3 h-3 rounded-full border border-white"
                      style={{ backgroundColor: preset.accent }}
                    />
                  </span>
                  <span>{preset.label}</span>
                  {active && <Check className="w-3 h-3 text-[#1B4332]" />}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-3 gap-2.5 pt-1">
            {(
              [
                {
                  label: 'Primary',
                  hint: 'Heading & Rules',
                  value: primaryColor,
                  setter: setPrimaryColor,
                  fallback: DEFAULT_ESHEET_COLORS.primary,
                },
                {
                  label: 'Secondary',
                  hint: 'Phone & Highlights',
                  value: secondaryColor,
                  setter: setSecondaryColor,
                  fallback: DEFAULT_ESHEET_COLORS.secondary,
                },
                {
                  label: 'Accent',
                  hint: 'Borders & Margins',
                  value: accentColor,
                  setter: setAccentColor,
                  fallback: DEFAULT_ESHEET_COLORS.accent,
                },
              ] as const
            ).map((field) => (
              <label
                key={field.label}
                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-2.5 block cursor-pointer"
              >
                <div className="text-[11px] font-semibold text-[#1E293B]">{field.label}</div>
                <div className="text-[10px] text-[#526071] truncate">{field.hint}</div>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    type="color"
                    aria-label={`${field.label} color`}
                    value={isValidHexColor(field.value) ? field.value : field.fallback}
                    onChange={(e) => field.setter(e.target.value.toUpperCase())}
                    className="w-6 h-6 rounded border border-[#E5DFD3] cursor-pointer bg-transparent p-0"
                  />
                  <span className="font-mono text-[11px] text-[#1E293B] tabular-nums">
                    {normalizeHexColor(field.value, field.fallback)}
                  </span>
                </div>
              </label>
            ))}
          </div>
        </div>

        {/* Logo, watermark, series subtitle & phone options */}
        <div className="space-y-3">
          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3.5 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2 min-w-0">
                <ImageIcon className="w-4 h-4 text-[#1B4332] shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#1E293B]">Include Institute Logo</div>
                  <div className="text-[11px] text-[#526071] truncate">
                    {hasConfiguredLogo
                      ? loadingLogo
                        ? 'Loading institute crest...'
                        : 'Placed in the top-left header of every page.'
                      : 'Upload an institute crest above to enable logo branding.'}
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={showLogo && hasConfiguredLogo}
                disabled={!hasConfiguredLogo}
                onChange={(e) => setShowLogo(e.target.checked)}
                className="w-4 h-4 accent-[#1B4332] disabled:opacity-40"
              />
            </label>

            <div className="pt-2 border-t border-[#E5DFD3] space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#1E293B]">
                <Layers className="w-3.5 h-3.5 text-[#1B4332]" />
                <span>Watermark Style</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    { id: 'auto', label: 'Auto' },
                    { id: 'text', label: 'Campus Text' },
                    { id: 'logo', label: 'Logo Crest' },
                    { id: 'none', label: 'Clean / Off' },
                  ] as const
                ).map((opt) => {
                  const disabled = opt.id === 'logo' && !hasConfiguredLogo;
                  const active = watermarkMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => setWatermarkMode(opt.id)}
                      className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer ${
                        active
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 border-t border-[#E5DFD3] space-y-1.5">
              <label className="block">
                <span className="text-[11px] font-semibold text-[#1E293B]">
                  Cover Series Label
                </span>
                <input
                  type="text"
                  value={seriesSubtitle}
                  maxLength={48}
                  onChange={(e) => setSeriesSubtitle(e.target.value)}
                  placeholder={DEFAULT_ESHEET_SERIES_SUBTITLE}
                  className="mt-1 w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25"
                />
              </label>
              <div className="flex flex-wrap gap-1">
                {ESHEET_SERIES_PRESETS.slice(0, 3).map((presetLabel) => (
                  <button
                    key={presetLabel}
                    type="button"
                    onClick={() => setSeriesSubtitle(presetLabel)}
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                      sanitizeEsheetSeriesSubtitle(seriesSubtitle) === presetLabel
                        ? 'border-[#1B4332] bg-[#1B4332]/8 text-[#1B4332]'
                        : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1E293B]'
                    }`}
                  >
                    {presetLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3.5 space-y-3">
            <label className="flex items-center justify-between gap-3 cursor-pointer">
              <div className="flex items-center gap-2 min-w-0">
                <Phone className="w-4 h-4 text-[#1B4332] shrink-0" />
                <div>
                  <div className="text-xs font-semibold text-[#1E293B]">Include Phone Numbers</div>
                  <div className="text-[11px] text-[#526071]">
                    Shown centered below your institute name on every page.
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={showPhone}
                onChange={(e) => setShowPhone(e.target.checked)}
                className="w-4 h-4 accent-[#1B4332]"
              />
            </label>

            {showPhone && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <label className="block">
                  <span className="text-[11px] font-medium text-[#526071]">Primary Phone</span>
                  <input
                    type="tel"
                    value={phone1}
                    onChange={(e) => setPhone1(e.target.value)}
                    placeholder="e.g. 0300-1234567"
                    maxLength={24}
                    className="mt-1 w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] font-medium text-[#526071]">
                    Second Phone (optional)
                  </span>
                  <input
                    type="tel"
                    value={phone2}
                    onChange={(e) => setPhone2(e.target.value)}
                    placeholder="e.g. 0321-7654321"
                    maxLength={24}
                    className="mt-1 w-full rounded-lg border border-[#E5DFD3] bg-white px-3 py-1.5 text-xs text-[#1E293B] focus:outline-none focus:ring-2 focus:ring-[#1B4332]/25"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Download buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        {(['science', 'maths'] as const).map((subject) => {
          const meta = ESHEET_META[subject];
          const isBusy = downloading === subject;
          return (
            <button
              key={subject}
              type="button"
              disabled={!isOnline || downloading !== null}
              onClick={() => void handleDownload(subject)}
              className="flex items-center justify-between gap-3 rounded-xl border border-[#1B4332] bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-4 py-3 text-left text-[#FAF8F4] transition-colors"
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold flex items-center gap-2">
                  <span>{meta.title}</span>
                  <span className="text-[11px] font-mono text-[#FAF8F4]/75 tabular-nums">
                    {meta.pages}p
                  </span>
                </div>
                <div className="text-[11px] text-[#FAF8F4]/80 truncate mt-0.5">
                  {meta.subtitle}
                </div>
              </div>
              <div className="shrink-0 w-9 h-9 rounded-lg bg-white/15 flex items-center justify-center">
                {isBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
              </div>
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
            notice.kind === 'success'
              ? 'border-[#1B4332]/25 bg-[#1B4332]/5 text-[#1B4332]'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {notice.text}
        </div>
      )}
    </section>
  );
};
