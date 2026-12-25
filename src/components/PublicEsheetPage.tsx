import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Download,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  Phone,
  Printer,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { EduNexLogo } from './EduNexLogo';
import { PublicSiteFooter, PublicSiteHeader } from './PublicInfoPages';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { Institute } from '../types/school';
import type { PublicPageId } from '../utils/publicPages';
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
  sanitizeEsheetText,
  validatePublicEsheetInstituteName,
  type EsheetSubject,
  type EsheetWatermarkMode,
} from '../utils/esheet';

interface PublicEsheetPageProps {
  isAuthenticated: boolean;
  activeInstitute?: Institute | null;
  authToken?: string | null;
  onGoToPortal: (mode?: 'login' | 'create') => void;
  onNavigate?: (page: PublicPageId) => void;
}

const PREFS_KEY = 'edunex_public_esheet_prefs_v1';
const ACCEPTED_LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_UPLOAD_BYTES = 3 * 1024 * 1024;

interface SavedPublicPrefs {
  subject: EsheetSubject;
  instituteName: string;
  phone1: string;
  phone2: string;
  showPhone: boolean;
  showLogo: boolean;
  watermarkMode: EsheetWatermarkMode;
  seriesSubtitle: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
}

function loadSavedPublicPrefs(fallbackInstitute?: Institute | null): SavedPublicPrefs {
  const defaults: SavedPublicPrefs = {
    subject: 'science',
    instituteName: fallbackInstitute?.name || 'Bright Future Academy',
    phone1: fallbackInstitute?.phone || '0300-1234567',
    phone2: '',
    showPhone: true,
    showLogo: true,
    watermarkMode: 'auto',
    seriesSubtitle: DEFAULT_ESHEET_SERIES_SUBTITLE,
    primaryColor: DEFAULT_ESHEET_COLORS.primary,
    secondaryColor: DEFAULT_ESHEET_COLORS.secondary,
    accentColor: DEFAULT_ESHEET_COLORS.accent,
  };
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<SavedPublicPrefs>;
    return {
      subject: parsed.subject === 'maths' ? 'maths' : 'science',
      instituteName:
        typeof parsed.instituteName === 'string' && parsed.instituteName.trim()
          ? parsed.instituteName
          : defaults.instituteName,
      phone1: typeof parsed.phone1 === 'string' ? parsed.phone1 : defaults.phone1,
      phone2: typeof parsed.phone2 === 'string' ? parsed.phone2 : defaults.phone2,
      showPhone: typeof parsed.showPhone === 'boolean' ? parsed.showPhone : defaults.showPhone,
      showLogo: typeof parsed.showLogo === 'boolean' ? parsed.showLogo : defaults.showLogo,
      watermarkMode: normalizeEsheetWatermarkMode(parsed.watermarkMode),
      seriesSubtitle: sanitizeEsheetSeriesSubtitle(parsed.seriesSubtitle),
      primaryColor: normalizeHexColor(parsed.primaryColor, defaults.primaryColor),
      secondaryColor: normalizeHexColor(parsed.secondaryColor, defaults.secondaryColor),
      accentColor: normalizeHexColor(parsed.accentColor, defaults.accentColor),
    };
  } catch {
    return defaults;
  }
}

async function convertFileOrBlobToPngDataUrl(blob: Blob, maxDim = 512): Promise<string | null> {
  if (typeof document === 'undefined') return null;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read logo image.'));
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

export const PublicEsheetPage: React.FC<PublicEsheetPageProps> = ({
  isAuthenticated,
  activeInstitute,
  authToken,
  onGoToPortal,
  onNavigate,
}) => {
  const isOnline = useOnlineStatus();
  const initialPrefs = useMemo(() => loadSavedPublicPrefs(activeInstitute), []);

  const [subject, setSubject] = useState<EsheetSubject>(initialPrefs.subject);
  const [previewMode, setPreviewMode] = useState<'cover' | 'inside'>('cover');
  const [instituteName, setInstituteName] = useState(initialPrefs.instituteName);
  const [phone1, setPhone1] = useState(initialPrefs.phone1);
  const [phone2, setPhone2] = useState(initialPrefs.phone2);
  const [showPhone, setShowPhone] = useState(initialPrefs.showPhone);
  const [showLogo, setShowLogo] = useState(initialPrefs.showLogo);
  const [watermarkMode, setWatermarkMode] = useState<EsheetWatermarkMode>(
    initialPrefs.watermarkMode
  );
  const [seriesSubtitle, setSeriesSubtitle] = useState(initialPrefs.seriesSubtitle);
  const [primaryColor, setPrimaryColor] = useState(initialPrefs.primaryColor);
  const [secondaryColor, setSecondaryColor] = useState(initialPrefs.secondaryColor);
  const [accentColor, setAccentColor] = useState(initialPrefs.accentColor);

  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);
  const [logoFileName, setLogoFileName] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [loadingSampleCrest, setLoadingSampleCrest] = useState(false);

  const [nameError, setNameError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<EsheetSubject | null>(null);
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  // Save lightweight preferences locally (exclude logo data URL to respect quota)
  useEffect(() => {
    try {
      const payload: SavedPublicPrefs = {
        subject,
        instituteName,
        phone1,
        phone2,
        showPhone,
        showLogo,
        watermarkMode,
        seriesSubtitle: sanitizeEsheetSeriesSubtitle(seriesSubtitle),
        primaryColor: normalizeHexColor(primaryColor, DEFAULT_ESHEET_COLORS.primary),
        secondaryColor: normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary),
        accentColor: normalizeHexColor(accentColor, DEFAULT_ESHEET_COLORS.accent),
      };
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    subject,
    instituteName,
    phone1,
    phone2,
    showPhone,
    showLogo,
    watermarkMode,
    seriesSubtitle,
    primaryColor,
    secondaryColor,
    accentColor,
  ]);

  // If signed in and no custom logo uploaded yet, preload campus logo cleanly
  useEffect(() => {
    let active = true;
    if (!activeInstitute || logoDataUrl) return;

    const loadCampusLogo = async () => {
      if (activeInstitute.logoUrl) {
        if (/^data:image\/(png|jpeg);base64,/i.test(activeInstitute.logoUrl)) {
          if (active) {
            setLogoDataUrl(activeInstitute.logoUrl);
            setLogoFileName(`${activeInstitute.name} logo`);
          }
          return;
        }
        try {
          const res = await fetch(activeInstitute.logoUrl);
          if (res.ok) {
            const blob = await res.blob();
            const png = await convertFileOrBlobToPngDataUrl(blob);
            if (active && png) {
              setLogoDataUrl(png);
              setLogoFileName(`${activeInstitute.name} logo`);
              return;
            }
          }
        } catch {
          // Try logoKey fallback below
        }
      }
      if (activeInstitute.logoKey && authToken) {
        try {
          const res = await fetch(
            `/api/storage/file?key=${encodeURIComponent(activeInstitute.logoKey)}`,
            { headers: { Authorization: `Bearer ${authToken}` } }
          );
          if (!res.ok) return;
          const blob = await res.blob();
          const png = await convertFileOrBlobToPngDataUrl(blob);
          if (active && png) {
            setLogoDataUrl(png);
            setLogoFileName(`${activeInstitute.name} logo`);
          }
        } catch {
          // Non-fatal fallback
        }
      }
    };
    void loadCampusLogo();
    return () => {
      active = false;
    };
  }, [activeInstitute, authToken, logoDataUrl]);

  const activeMeta = ESHEET_META[subject];
  const otherSubject: EsheetSubject = subject === 'science' ? 'maths' : 'science';
  const otherMeta = ESHEET_META[otherSubject];

  const safePrimary = normalizeHexColor(primaryColor, DEFAULT_ESHEET_COLORS.primary);
  const safeSecondary = normalizeHexColor(secondaryColor, DEFAULT_ESHEET_COLORS.secondary);
  const safeAccent = normalizeHexColor(accentColor, DEFAULT_ESHEET_COLORS.accent);
  const previewName = sanitizeEsheetText(instituteName, 'Your Institute Name', 64);
  const previewSeriesSubtitle = sanitizeEsheetSeriesSubtitle(seriesSubtitle);
  const showLogoWatermarkPreview =
    Boolean(logoDataUrl) &&
    (watermarkMode === 'logo' || (watermarkMode === 'auto' && showLogo));
  const showTextWatermarkPreview =
    watermarkMode === 'text' ||
    (watermarkMode === 'auto' && (!showLogo || !logoDataUrl));
  const formattedPhones = useMemo(
    () => [sanitizeEsheetPhone(phone1), sanitizeEsheetPhone(phone2)].filter(Boolean).join(', '),
    [phone1, phone2]
  );

  const activePresetId = useMemo(() => {
    const found = ESHEET_COLOR_PRESETS.find(
      (p) => p.primary === safePrimary && p.secondary === safeSecondary && p.accent === safeAccent
    );
    return found?.id || 'custom';
  }, [safePrimary, safeSecondary, safeAccent]);

  const handleLogoFile = useCallback(async (file: File | null | undefined) => {
    if (!file) return;
    setNotice(null);
    if (!ACCEPTED_LOGO_TYPES.includes(file.type)) {
      setNotice({
        kind: 'error',
        text: 'Upload a PNG, JPEG, or WebP logo image.',
      });
      return;
    }
    if (file.size === 0 || file.size > MAX_UPLOAD_BYTES) {
      setNotice({
        kind: 'error',
        text: 'Logo image must be smaller than 3 MB.',
      });
      return;
    }
    const pngDataUrl = await convertFileOrBlobToPngDataUrl(file);
    if (!pngDataUrl) {
      setNotice({
        kind: 'error',
        text: 'Could not read that image. Try another PNG or JPEG file.',
      });
      return;
    }
    setLogoDataUrl(pngDataUrl);
    setLogoFileName(file.name);
    setShowLogo(true);
  }, []);

  const handleUseSampleCrest = async () => {
    setLoadingSampleCrest(true);
    setNotice(null);
    try {
      const res = await fetch('/edunex-logo.png');
      if (!res.ok) throw new Error('Sample crest unavailable');
      const blob = await res.blob();
      const pngDataUrl = await convertFileOrBlobToPngDataUrl(blob);
      if (!pngDataUrl) throw new Error('Could not convert sample crest');
      setLogoDataUrl(pngDataUrl);
      setLogoFileName('EduNex Sample Crest');
      setShowLogo(true);
    } catch {
      setNotice({ kind: 'error', text: 'Could not load the sample crest right now.' });
    } finally {
      setLoadingSampleCrest(false);
    }
  };

  const handleReset = () => {
    setInstituteName(activeInstitute?.name || 'Bright Future Academy');
    setPhone1(activeInstitute?.phone || '0300-1234567');
    setPhone2('');
    setShowPhone(true);
    setWatermarkMode('auto');
    setSeriesSubtitle(DEFAULT_ESHEET_SERIES_SUBTITLE);
    setPrimaryColor(DEFAULT_ESHEET_COLORS.primary);
    setSecondaryColor(DEFAULT_ESHEET_COLORS.secondary);
    setAccentColor(DEFAULT_ESHEET_COLORS.accent);
    setLogoDataUrl(null);
    setLogoFileName(null);
    setShowLogo(true);
    setNameError(null);
    setNotice(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleDownload = async (targetSubject: EsheetSubject) => {
    const check = validatePublicEsheetInstituteName(instituteName);
    if (!check.ok) {
      setNameError(check.error || 'Enter your institute name.');
      setNotice({ kind: 'error', text: check.error || 'Enter your institute name.' });
      nameInputRef.current?.focus();
      return;
    }
    setNameError(null);

    if (!isOnline) {
      setNotice({ kind: 'error', text: 'Connect to the internet to generate your PDF.' });
      return;
    }

    setDownloading(targetSubject);
    setNotice(null);

    try {
      const includeHeaderLogo = showLogo && Boolean(logoDataUrl);
      const sendLogoBinary = Boolean(logoDataUrl) && (includeHeaderLogo || watermarkMode === 'logo');
      const res = await fetch(`/api/esheet/public/${targetSubject}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteName: check.value,
          showPhone,
          showLogo: includeHeaderLogo,
          watermarkMode,
          seriesSubtitle: previewSeriesSubtitle,
          phone1: sanitizeEsheetPhone(phone1),
          phone2: sanitizeEsheetPhone(phone2),
          primaryColor: safePrimary,
          secondaryColor: safeSecondary,
          accentColor: safeAccent,
          ...(sendLogoBinary && logoDataUrl ? { logoDataUrl } : {}),
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(errBody?.error || 'Could not generate the E-Sheet PDF.');
      }

      const blob = await res.blob();
      const fallbackName = buildEsheetDownloadFilename(check.value, targetSubject);
      const fileName = parseFilenameFromHeader(res.headers.get('Content-Disposition'), fallbackName);
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

      setNotice({
        kind: 'success',
        text: `Downloaded ${fileName} (${ESHEET_META[targetSubject].pages} pages) ready for printing.`,
      });
    } catch (err) {
      setNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to generate PDF right now.',
      });
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col">
      {onNavigate && !isAuthenticated ? (
        <PublicSiteHeader
          activePage="home"
          esheetActive
          onNavigate={onNavigate}
          onOpenEsheets={() =>
            document.getElementById('studio')?.scrollIntoView({ behavior: 'smooth' })
          }
          isOnline={isOnline}
        />
      ) : (
        <header className="sticky top-0 z-30 border-b border-[#E5DFD3] bg-white/95 backdrop-blur-md no-print">
          <div className="max-w-[1280px] mx-auto px-3 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-3 sm:gap-6">
            <button
              type="button"
              onClick={() => onGoToPortal('login')}
              className="whitespace-nowrap shrink-0 cursor-pointer flex items-center min-w-0"
            >
              <EduNexLogo size="sm" wordmarkClassName="text-lg text-[#1E293B]" />
            </button>

            <nav
              aria-label="E-Sheet navigation"
              className="hidden md:flex items-center gap-6 lg:gap-7 text-sm font-medium text-[#526071]"
            >
              <a
                href="#studio"
                className="whitespace-nowrap shrink-0 py-1 border-b-2 border-[#1B4332] text-[#1B4332]"
              >
                Customizer
              </a>
              <a
                href="#booklets"
                className="whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:text-[#1E293B]"
              >
                Booklets
              </a>
              <a
                href="#how-it-works"
                className="whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:text-[#1E293B]"
              >
                How It Works
              </a>
            </nav>

            <div className="flex items-center gap-2 sm:gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onGoToPortal('login')}
                className="inline-flex items-center gap-2 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 sm:px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isAuthenticated ? 'Open Workspace' : 'Portal Sign In'}
              </button>
            </div>
          </div>
        </header>
      )}

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-10 space-y-12">
        {/* Editorial Intro + Metadata */}
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-6 no-print animate-subview-enter">
          <div className="max-w-2xl space-y-2.5">
            <p className="text-xs font-medium text-[#526071]">
              Free for all schools &amp; academies · No account required · Print-ready A4 PDFs
            </p>
            <h1 className="font-display text-3xl sm:text-4xl lg:text-[2.65rem] font-semibold leading-[1.12] tracking-tight text-[#1E293B]">
              Board pattern E-Sheets, branded for your campus.
            </h1>
            <p className="text-sm sm:text-[15px] text-[#526071] leading-relaxed max-w-[65ch]">
              Add your institute name, optional logo, watermark mode, series tagline, phone numbers,
              and ink palette. Download clean Science and Mathematics booklets ready for photocopiers.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-[#526071] shrink-0">
            <button
              type="button"
              onClick={() => onGoToPortal('login')}
              className="inline-flex items-center gap-1.5 font-medium text-[#526071] hover:text-[#1B4332] whitespace-nowrap cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              {isAuthenticated ? 'Back to Workspace' : 'Back to Sign In'}
            </button>
          </div>
        </section>

        {/* Two-Zone Studio Workspace */}
        <section
          id="studio"
          aria-label="E-Sheet Customizer Studio"
          className="scroll-mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start"
        >
          {/* Left Zone: Controls Deck */}
          <div className="lg:col-span-5 bg-white rounded-2xl border border-[#E5DFD3] p-5 sm:p-6 space-y-5 no-print animate-subview-enter">
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                Customize Booklet
              </h2>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#526071] hover:text-[#1E293B] whitespace-nowrap cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>

            {/* Subject Segmented Selector */}
            <div className="space-y-1.5">
              <span className="block text-xs font-semibold text-[#1E293B]">Answer Booklet</span>
              <div
                role="tablist"
                aria-label="Select E-Sheet subject"
                className="grid grid-cols-2 gap-1 p-1 bg-[#F3EFE6] rounded-xl"
              >
                {(['science', 'maths'] as const).map((id) => {
                  const meta = ESHEET_META[id];
                  const active = subject === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setSubject(id)}
                      className={`px-3 py-2.5 rounded-lg text-xs font-semibold transition-all whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-white text-[#1B4332] shadow-sm'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      {meta.shortTitle}{' '}
                      <span className="font-mono tabular-nums text-[11px] opacity-75">
                        {meta.pages}p
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[#526071]">{activeMeta.subtitle}</p>
            </div>

            {/* Institute Name */}
            <div className="space-y-1.5">
              <label
                htmlFor="esheet-institute-name"
                className="block text-xs font-semibold text-[#1E293B]"
              >
                Institute or Academy Name
              </label>
              <input
                ref={nameInputRef}
                id="esheet-institute-name"
                type="text"
                value={instituteName}
                maxLength={64}
                onChange={(e) => {
                  setInstituteName(e.target.value);
                  if (nameError) setNameError(null);
                  if (notice?.kind === 'error') setNotice(null);
                }}
                placeholder="e.g. Bright Future Academy"
                aria-invalid={Boolean(nameError)}
                aria-describedby={nameError ? 'esheet-name-error' : undefined}
                className={`w-full rounded-xl border bg-[#FAF8F4] px-3.5 py-2.5 text-sm text-[#1E293B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20 ${
                  nameError ? 'border-red-400' : 'border-[#E5DFD3]'
                }`}
              />
              {nameError && (
                <p id="esheet-name-error" className="text-xs font-medium text-red-700" role="alert">
                  {nameError}
                </p>
              )}
            </div>

            {/* Booklet Header / Exam Series Subtitle */}
            <div className="border-t border-[#E5DFD3] pt-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="esheet-series-subtitle"
                  className="text-xs font-semibold text-[#1E293B]"
                >
                  Cover Series Label
                </label>
                <span className="text-[11px] text-[#526071]">Shown under Practice E-Sheet</span>
              </div>
              <input
                id="esheet-series-subtitle"
                type="text"
                value={seriesSubtitle}
                maxLength={48}
                onChange={(e) => setSeriesSubtitle(e.target.value)}
                placeholder={DEFAULT_ESHEET_SERIES_SUBTITLE}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-xs text-[#1E293B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20"
              />
              <div className="flex flex-wrap gap-1.5">
                {ESHEET_SERIES_PRESETS.map((presetLabel) => {
                  const selected =
                    sanitizeEsheetText(seriesSubtitle, DEFAULT_ESHEET_SERIES_SUBTITLE, 48) ===
                    presetLabel;
                  return (
                    <button
                      key={presetLabel}
                      type="button"
                      onClick={() => setSeriesSubtitle(presetLabel)}
                      className={`rounded-lg border px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#1B4332] bg-[#1B4332]/8 text-[#1B4332]'
                          : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      {presetLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Phone Numbers */}
            <div className="border-t border-[#E5DFD3] pt-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="esheet-show-phone"
                  className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E293B] cursor-pointer"
                >
                  <Phone className="w-3.5 h-3.5 text-[#1B4332]" />
                  Show Phone Numbers on Header
                </label>
                <input
                  id="esheet-show-phone"
                  type="checkbox"
                  checked={showPhone}
                  onChange={(e) => setShowPhone(e.target.checked)}
                  className="w-4 h-4 accent-[#1B4332] cursor-pointer"
                />
              </div>

              {showPhone && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="esheet-phone-1"
                      className="block text-[11px] font-medium text-[#526071] mb-1"
                    >
                      Primary Phone
                    </label>
                    <input
                      id="esheet-phone-1"
                      type="tel"
                      value={phone1}
                      maxLength={24}
                      onChange={(e) => setPhone1(e.target.value)}
                      placeholder="0300-1234567"
                      className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-xs text-[#1E293B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="esheet-phone-2"
                      className="block text-[11px] font-medium text-[#526071] mb-1"
                    >
                      Second Phone (optional)
                    </label>
                    <input
                      id="esheet-phone-2"
                      type="tel"
                      value={phone2}
                      maxLength={24}
                      onChange={(e) => setPhone2(e.target.value)}
                      placeholder="0321-7654321"
                      className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-xs text-[#1E293B] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#1B4332]/20"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Optional Logo Upload */}
            <div className="border-t border-[#E5DFD3] pt-4 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="esheet-show-logo"
                  className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E293B] cursor-pointer"
                >
                  <ImageIcon className="w-3.5 h-3.5 text-[#1B4332]" />
                  Campus Logo &amp; Watermark
                </label>
                <input
                  id="esheet-show-logo"
                  type="checkbox"
                  checked={showLogo}
                  disabled={!logoDataUrl}
                  onChange={(e) => setShowLogo(e.target.checked)}
                  className="w-4 h-4 accent-[#1B4332] disabled:opacity-40 cursor-pointer"
                />
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="sr-only"
                aria-label="Upload campus logo"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  void handleLogoFile(file);
                }}
              />

              {logoDataUrl ? (
                <div className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF8F4] px-3.5 py-2.5 border border-[#E5DFD3]">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={logoDataUrl}
                      alt="Uploaded campus logo preview"
                      className="w-9 h-9 rounded-md object-contain bg-white border border-[#E5DFD3] p-0.5 shrink-0"
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#1E293B] truncate">
                        {logoFileName || 'Custom logo'}
                      </p>
                      <p className="text-[11px] text-[#526071]">
                        Header crest &amp; center watermark
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-medium text-[#1B4332] hover:underline cursor-pointer"
                    >
                      Replace
                    </button>
                    <button
                      type="button"
                      aria-label="Remove logo"
                      onClick={() => {
                        setLogoDataUrl(null);
                        setLogoFileName(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                      className="p-1.5 text-[#526071] hover:text-red-700 rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragActive(true);
                    }}
                    onDragLeave={() => setDragActive(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragActive(false);
                      void handleLogoFile(e.dataTransfer.files?.[0]);
                    }}
                    className={`w-full rounded-xl border border-dashed px-4 py-4 flex flex-col items-center justify-center gap-1.5 text-center transition-colors cursor-pointer ${
                      dragActive
                        ? 'border-[#1B4332] bg-[#1B4332]/5'
                        : 'border-[#CFC8B9] bg-[#FAF8F4] hover:border-[#1B4332]/60 hover:bg-[#F3EFE6]/60'
                    }`}
                  >
                    <Upload className="w-4 h-4 text-[#1B4332]" />
                    <span className="text-xs font-semibold text-[#1E293B]">
                      Upload optional crest or logo
                    </span>
                    <span className="text-[11px] text-[#526071]">
                      PNG, JPEG, or WebP up to 3 MB
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingSampleCrest}
                    onClick={() => void handleUseSampleCrest()}
                    className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1B4332] hover:underline disabled:opacity-60 cursor-pointer"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>{loadingSampleCrest ? 'Loading sample crest...' : 'Try with EduNex Sample Crest'}</span>
                  </button>
                </div>
              )}

              {/* Page Watermark Mode */}
              <div className="pt-2 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#1E293B]">
                    <Layers className="w-3.5 h-3.5 text-[#1B4332]" />
                    Center Watermark Style
                  </span>
                  <span className="text-[10px] text-[#526071]">Applied to all pages</span>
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
                    const disabled = opt.id === 'logo' && !logoDataUrl;
                    const active = watermarkMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={disabled}
                        aria-pressed={active}
                        onClick={() => setWatermarkMode(opt.id)}
                        className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap disabled:opacity-40 cursor-pointer ${
                          active
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                            : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:text-[#1E293B]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Color Scheme */}
            <div className="border-t border-[#E5DFD3] pt-4 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-xs font-semibold text-[#1E293B]">Ink Color Scheme</span>
                <span className="text-[11px] text-[#526071]">
                  Pick B&amp;W to save toner
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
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
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap cursor-pointer ${
                        active
                          ? 'border-[#1B4332] bg-[#1B4332]/5 text-[#1B4332]'
                          : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      <span className="inline-flex items-center -space-x-1" aria-hidden="true">
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white"
                          style={{ backgroundColor: preset.primary }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white"
                          style={{ backgroundColor: preset.secondary }}
                        />
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white"
                          style={{ backgroundColor: preset.accent }}
                        />
                      </span>
                      <span>{preset.label}</span>
                      {active && <Check className="w-3 h-3" />}
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'primary',
                      label: 'Primary',
                      value: primaryColor,
                      fallback: DEFAULT_ESHEET_COLORS.primary,
                      onChange: setPrimaryColor,
                    },
                    {
                      id: 'secondary',
                      label: 'Secondary',
                      value: secondaryColor,
                      fallback: DEFAULT_ESHEET_COLORS.secondary,
                      onChange: setSecondaryColor,
                    },
                    {
                      id: 'accent',
                      label: 'Accent',
                      value: accentColor,
                      fallback: DEFAULT_ESHEET_COLORS.accent,
                      onChange: setAccentColor,
                    },
                  ] as const
                ).map((field) => (
                  <label
                    key={field.id}
                    className="rounded-lg bg-[#FAF8F4] border border-[#E5DFD3] px-2.5 py-2 flex items-center gap-2 cursor-pointer"
                  >
                    <input
                      type="color"
                      aria-label={`${field.label} ink color`}
                      value={isValidHexColor(field.value) ? field.value : field.fallback}
                      onChange={(e) => field.onChange(e.target.value.toUpperCase())}
                      className="w-5 h-5 rounded border border-[#E5DFD3] bg-transparent p-0 shrink-0 cursor-pointer"
                    />
                    <span className="min-w-0">
                      <span className="block text-[10px] font-semibold text-[#526071] leading-none">
                        {field.label}
                      </span>
                      <span className="block font-mono text-[10px] text-[#1E293B] tabular-nums mt-0.5 truncate">
                        {normalizeHexColor(field.value, field.fallback)}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {/* Download Actions */}
            <div className="border-t border-[#E5DFD3] pt-4 space-y-2.5">
              <button
                type="button"
                disabled={downloading !== null || !isOnline}
                onClick={() => void handleDownload(subject)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-5 py-3 text-sm font-semibold text-[#FAF8F4] whitespace-nowrap cursor-pointer"
              >
                {downloading === subject ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Preparing PDF...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4 shrink-0" />
                    <span>
                      Download {activeMeta.shortTitle} PDF{' '}
                      <span className="font-mono tabular-nums font-normal opacity-80">
                        · {activeMeta.pages}p
                      </span>
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={downloading !== null || !isOnline}
                onClick={() => void handleDownload(otherSubject)}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] disabled:opacity-50 px-4 py-2.5 text-xs font-semibold text-[#1E293B] whitespace-nowrap cursor-pointer"
              >
                {downloading === otherSubject ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Preparing PDF...</span>
                  </>
                ) : (
                  <>
                    <FileText className="w-3.5 h-3.5 text-[#526071] shrink-0" />
                    <span>
                      Download {otherMeta.shortTitle} PDF{' '}
                      <span className="font-mono tabular-nums font-normal text-[#526071]">
                        · {otherMeta.pages}p
                      </span>
                    </span>
                  </>
                )}
              </button>

              {notice && (
                <p
                  role={notice.kind === 'error' ? 'alert' : 'status'}
                  className={`rounded-xl px-3.5 py-2.5 text-xs font-medium ${
                    notice.kind === 'success'
                      ? 'bg-[#1B4332]/8 text-[#1B4332]'
                      : 'bg-red-50 text-red-700'
                  }`}
                >
                  {notice.text}
                </p>
              )}
            </div>
          </div>

          {/* Right Zone: Live A4 Booklet Preview Stage */}
          <div className="lg:col-span-7 lg:sticky lg:top-24 bg-[#EDE8DC] rounded-2xl border border-[#DED7C7] p-4 sm:p-6 lg:p-8 flex flex-col justify-start gap-4 print:bg-white print:border-none print:p-0">
            {/* Stage Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 no-print">
              <div className="flex items-center gap-1 p-1 bg-white/90 rounded-lg border border-[#DED7C7]">
                {(
                  [
                    { id: 'cover', label: 'Cover Page' },
                    { id: 'inside', label: 'Inside Sheet' },
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={previewMode === mode.id}
                    onClick={() => setPreviewMode(mode.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer ${
                      previewMode === mode.id
                        ? 'bg-[#1B4332] text-[#FAF8F4]'
                        : 'text-[#526071] hover:text-[#1E293B]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSubject(otherSubject)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DED7C7] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] hover:bg-[#FAF8F4] whitespace-nowrap cursor-pointer"
                  title={`Switch to ${otherMeta.title}`}
                >
                  <ArrowLeftRight className="w-3 h-3 text-[#1B4332]" />
                  <span>{otherMeta.shortTitle}</span>
                </button>
                <button
                  type="button"
                  onClick={() => typeof window !== 'undefined' && window.print()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#DED7C7] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#1E293B] hover:bg-[#FAF8F4] whitespace-nowrap cursor-pointer"
                  title="Print current preview page"
                >
                  <Printer className="w-3 h-3 text-[#1B4332]" />
                  <span className="hidden sm:inline">Print Sheet</span>
                </button>
                <p className="hidden xl:block text-xs text-[#526071] font-mono tabular-nums">
                  {activeMeta.paperSize}
                </p>
              </div>
            </div>

            {/* Proportioned A4 Sheet */}
            <div className="w-full max-w-[540px] mx-auto">
              <article
                key={`${subject}-${previewMode}`}
                aria-label={`${activeMeta.title} ${previewMode} live preview`}
                className="animate-card-swap relative bg-white aspect-[210/297] w-full rounded-[4px] shadow-[0_18px_40px_-18px_rgba(30,41,59,0.28),0_2px_6px_rgba(30,41,59,0.08)] print:shadow-none overflow-hidden flex flex-col justify-between p-[6.2%] select-none"
              >
                {/* Right Vertical Margin Line on Inside Sheet */}
                {previewMode === 'inside' && (
                  <span
                    aria-hidden="true"
                    className="absolute top-[13%] bottom-[9.5%] right-[4.2%] w-[1.5px]"
                    style={{ backgroundColor: safeAccent }}
                  />
                )}

                {/* Soft Center Watermark (Logo, Campus Text, or Clean Off) */}
                {(showLogoWatermarkPreview || showTextWatermarkPreview) && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 flex items-center justify-center p-10"
                  >
                    {showLogoWatermarkPreview && logoDataUrl ? (
                      <img
                        src={logoDataUrl}
                        alt=""
                        className="w-[54%] h-[54%] object-contain opacity-[0.11]"
                      />
                    ) : (
                      <span
                        className="font-display text-3xl sm:text-4xl font-bold tracking-wide text-center leading-tight opacity-[0.06] -rotate-[38deg] max-w-[90%] break-words"
                        style={{ color: safePrimary }}
                      >
                        {previewName}
                      </span>
                    )}
                  </div>
                )}

                {/* Sheet Top Header */}
                <div className="relative z-10">
                  <div className="flex items-center gap-3">
                    {showLogo && logoDataUrl && (
                      <img
                        src={logoDataUrl}
                        alt={previewName}
                        className="w-11 h-11 sm:w-12 sm:h-12 object-contain shrink-0"
                      />
                    )}
                    <div className="flex-1 min-w-0 text-center">
                      <div
                        className="font-display font-bold leading-tight tracking-wide truncate"
                        style={{
                          color: safePrimary,
                          fontSize:
                            previewName.length > 34
                              ? 'clamp(0.85rem, 1.4vw, 1.05rem)'
                              : previewName.length > 22
                              ? 'clamp(1rem, 1.8vw, 1.35rem)'
                              : 'clamp(1.15rem, 2.2vw, 1.6rem)',
                        }}
                      >
                        {previewName}
                      </div>
                      {showPhone && formattedPhones && (
                        <div className="mt-1 flex items-center justify-center gap-1.5 text-[9px] sm:text-[10px] font-semibold">
                          <span
                            className="h-[1px] w-5 sm:w-8"
                            style={{ backgroundColor: safeSecondary }}
                          />
                          <span
                            className="w-1.5 h-1.5 rotate-45 inline-block shrink-0"
                            style={{ backgroundColor: safeSecondary }}
                          />
                          <span
                            className="inline-flex items-center justify-center w-3.5 h-3.5 rounded-full text-white shrink-0"
                            style={{ backgroundColor: safeSecondary }}
                          >
                            <Phone className="w-2 h-2" />
                          </span>
                          <span className="font-mono tabular-nums text-[#1E293B] truncate">
                            {formattedPhones}
                          </span>
                          <span
                            className="w-1.5 h-1.5 rotate-45 inline-block shrink-0"
                            style={{ backgroundColor: safeSecondary }}
                          />
                          <span
                            className="h-[1px] w-5 sm:w-8"
                            style={{ backgroundColor: safeSecondary }}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 space-y-[2.5px]">
                    <div className="h-[2.5px] w-full" style={{ backgroundColor: safeSecondary }} />
                    <div className="h-[1px] w-full" style={{ backgroundColor: safePrimary }} />
                  </div>
                </div>

                {/* Sheet Center Content */}
                {previewMode === 'cover' ? (
                  <div className="relative z-10 flex-1 flex flex-col justify-between py-3 sm:py-7 gap-2.5 sm:gap-4 min-h-0">
                    <div className="text-center space-y-0.5 sm:space-y-1.5">
                      <p
                        className="font-display text-lg sm:text-[28px] font-bold tracking-wider leading-tight"
                        style={{ color: safePrimary }}
                      >
                        PRACTICE E-SHEET
                      </p>
                      <p
                        className="text-[9px] sm:text-xs font-medium tracking-wide"
                        style={{ color: safeSecondary }}
                      >
                        {previewSeriesSubtitle} · Matric · All Punjab Boards
                      </p>
                      <p
                        className="pt-0.5 sm:pt-2 text-[9px] sm:text-sm font-bold tracking-wider"
                        style={{ color: safePrimary }}
                      >
                        {activeMeta.coverHeading}
                      </p>
                    </div>

                    {/* Student Info Fill Lines */}
                    <div className="space-y-1.5 sm:space-y-3 text-[7.5px] sm:text-[11px] text-[#334155]">
                      {[
                        { left: 'Roll No.', right: 'Date' },
                        { left: 'Student Name', right: 'Class' },
                        { left: "Father's Name", right: 'Time' },
                      ].map((row) => (
                        <div key={row.left} className="grid grid-cols-12 gap-2 sm:gap-3 items-end">
                          <div className="col-span-7 flex items-end gap-1">
                            <span className="font-semibold shrink-0 whitespace-nowrap">{row.left}:</span>
                            <span className="flex-1 border-b border-[#94A3B8] h-2 sm:h-3" />
                          </div>
                          <div className="col-span-5 flex items-end gap-1">
                            <span className="font-semibold shrink-0 whitespace-nowrap">{row.right}:</span>
                            <span className="flex-1 border-b border-[#94A3B8] h-2 sm:h-3" />
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Marks Tally Grid */}
                    <div className="border border-[#475569] rounded-[2px] overflow-hidden text-[7px] sm:text-[10px]">
                      <div
                        className="grid grid-cols-5 text-white font-semibold text-center"
                        style={{ backgroundColor: safePrimary }}
                      >
                        <div className="py-1 sm:py-1.5 border-r border-white/25">Section</div>
                        <div className="py-1 sm:py-1.5 border-r border-white/25">Q. No.</div>
                        <div className="py-1 sm:py-1.5 border-r border-white/25">Total</div>
                        <div className="py-1 sm:py-1.5 border-r border-white/25">Obtained</div>
                        <div className="py-1 sm:py-1.5">Sign</div>
                      </div>
                      {(subject === 'science'
                        ? ['MCQs', 'Short Qs', 'Long Qs']
                        : ['MCQs', 'Short Qs', 'Theorems']
                      ).map((sec) => (
                        <div
                          key={sec}
                          className="grid grid-cols-5 text-center border-t border-[#94A3B8] h-5 sm:h-8 items-center text-[#334155]"
                        >
                          <div className="border-r border-[#CBD5E1] h-full flex items-center justify-center font-medium">
                            {sec}
                          </div>
                          <div className="border-r border-[#CBD5E1] h-full" />
                          <div className="border-r border-[#CBD5E1] h-full" />
                          <div className="border-r border-[#CBD5E1] h-full" />
                          <div className="h-full" />
                        </div>
                      ))}
                      <div className="grid grid-cols-5 text-center border-t border-[#475569] h-5 sm:h-7 items-center font-semibold bg-[#F8FAFC]">
                        <div className="col-span-2 border-r border-[#CBD5E1] h-full flex items-center justify-center">
                          Grand Total
                        </div>
                        <div className="border-r border-[#CBD5E1] h-full" />
                        <div className="border-r border-[#CBD5E1] h-full" />
                        <div className="h-full" />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="relative z-10 flex-1 flex flex-col justify-between py-4 pr-3">
                    <div className="flex items-center justify-between text-[9px] text-[#526071] font-mono tabular-nums pb-2">
                      <span>{subject === 'science' ? 'SHORT / LONG QUESTIONS' : 'STEP-BY-STEP SOLUTION'}</span>
                      <span>Page 02 / {activeMeta.pages}</span>
                    </div>

                    {subject === 'science' ? (
                      <div className="flex-1 flex flex-col justify-between">
                        {Array.from({ length: 18 }).map((_, idx) => (
                          <div
                            key={idx}
                            className="border-b border-[#CBD5E1] flex-1 min-h-[14px]"
                          />
                        ))}
                      </div>
                    ) : (
                      <div className="flex-1 grid grid-cols-12 border border-[#CBD5E1]">
                        <div className="col-span-9 border-r border-[#94A3B8] flex flex-col justify-between">
                          {Array.from({ length: 14 }).map((_, idx) => (
                            <div
                              key={idx}
                              className="border-b border-dashed border-[#CBD5E1]/90 flex-1 min-h-[16px]"
                            />
                          ))}
                        </div>
                        <div className="col-span-3 flex flex-col justify-between bg-[#FAFAF9]/60">
                          <div className="text-[8px] font-semibold text-center py-1 border-b border-[#CBD5E1] text-[#526071]">
                            Rough Work
                          </div>
                          {Array.from({ length: 13 }).map((_, idx) => (
                            <div
                              key={idx}
                              className="border-b border-dotted border-[#E2E8F0] flex-1"
                            />
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Sheet Bottom Footer */}
                <div className="relative z-10 pt-2">
                  <div className="space-y-[2px]">
                    <div className="h-[1px] w-full" style={{ backgroundColor: safeSecondary }} />
                    <div className="h-[1.8px] w-full" style={{ backgroundColor: safePrimary }} />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[8px] sm:text-[9px]">
                    <span className="font-semibold truncate max-w-[42%]" style={{ color: safePrimary }}>
                      {previewName}
                    </span>
                    <span className="font-medium shrink-0" style={{ color: safeSecondary }}>
                      Sample Practice E-Sheet
                    </span>
                  </div>
                  <div className="mt-1.5 flex justify-center">
                    <div
                      className="text-[7px] sm:text-[8px] px-2.5 py-0.5 rounded-full border text-[#475569] truncate max-w-full"
                      style={{ borderColor: safeAccent }}
                    >
                      For Institute Management with tests, HW, notifications, visit{' '}
                      <span className="font-semibold" style={{ color: safeSecondary }}>
                        EduNex.pk
                      </span>
                    </div>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Subject Comparison Section */}
        <section
          id="booklets"
          className="scroll-mt-8 border-t border-[#E5DFD3] pt-10 space-y-6 no-print"
        >
          <div className="max-w-xl">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#1E293B]">
              Two ready-to-print board booklets.
            </h2>
            <p className="text-sm text-[#526071] mt-1.5">
              Select either booklet to preview it in the studio above or download directly with your
              current campus branding.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {(['science', 'maths'] as const).map((id) => {
              const meta = ESHEET_META[id];
              const isSelected = subject === id;
              return (
                <div
                  key={id}
                  className={`rounded-2xl border p-6 flex flex-col justify-between gap-5 transition-colors ${
                    isSelected
                      ? 'bg-white border-[#1B4332]/40'
                      : 'bg-white border-[#E5DFD3]'
                  }`}
                >
                  <div className="space-y-3">
                    <p className="text-xs font-mono tabular-nums text-[#526071]">
                      {meta.pages} pages · {meta.paperSize}
                    </p>
                    <h3 className="font-display text-2xl font-semibold text-[#1E293B]">
                      {meta.title}
                    </h3>
                    <p className="text-sm text-[#526071]">{meta.subtitle}</p>
                    <ul className="space-y-2 pt-2 border-t border-[#E5DFD3] text-sm text-[#334155]">
                      {meta.highlights.map((item) => (
                        <li key={item} className="flex items-start gap-2.5">
                          <Check className="w-4 h-4 text-[#1B4332] shrink-0 mt-0.5" />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={downloading !== null || !isOnline}
                      onClick={() => {
                        setSubject(id);
                        void handleDownload(id);
                      }}
                      className="inline-flex items-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] disabled:opacity-50 px-4 py-2.5 text-xs font-semibold text-[#FAF8F4] cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download {meta.shortTitle} PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSubject(id);
                        setPreviewMode('inside');
                        document.getElementById('studio')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="text-xs font-semibold text-[#526071] hover:text-[#1B4332] cursor-pointer"
                    >
                      Preview Inside Pages
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* How It Works */}
        <section
          id="how-it-works"
          className="scroll-mt-8 border-t border-[#E5DFD3] pt-10 grid grid-cols-1 md:grid-cols-3 gap-8 no-print"
        >
          {[
            {
              num: '01.',
              title: 'Add Campus Details',
              body: 'Enter your school or academy name, optional contact numbers, and a transparent PNG or JPEG logo.',
            },
            {
              num: '02.',
              title: 'Pick Your Ink Palette',
              body: 'Choose Black & White for fast low-cost photocopying or match your uniform with custom brand colors.',
            },
            {
              num: '03.',
              title: 'Download & Print',
              body: 'Every page receives your header, double rules, and watermark automatically in a single A4 PDF file.',
            },
          ].map((step) => (
            <div key={step.num} className="space-y-2">
              <p className="font-mono text-xs font-semibold text-[#1B4332] tabular-nums">
                {step.num}
              </p>
              <h3 className="font-display text-lg font-semibold text-[#1E293B]">{step.title}</h3>
              <p className="text-sm text-[#526071] leading-relaxed">{step.body}</p>
            </div>
          ))}
        </section>
      </main>

      {onNavigate && !isAuthenticated ? (
        <div className="mt-12 no-print">
          <PublicSiteFooter
            onNavigate={onNavigate}
            onOpenEsheets={() =>
              document.getElementById('studio')?.scrollIntoView({ behavior: 'smooth' })
            }
          />
        </div>
      ) : (
        <footer className="border-t border-[#E5DFD3] bg-white px-5 sm:px-6 lg:px-12 py-6 mt-12 no-print">
          <div className="max-w-[1280px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#526071]">
            <div className="flex items-center gap-3">
              <EduNexLogo size="xs" wordmarkClassName="text-sm text-[#1E293B]" />
              <span aria-hidden="true">·</span>
              <span>One Platform. Every Institution.</span>
            </div>
            <div className="flex items-center gap-6">
              <button
                type="button"
                onClick={() => onGoToPortal('login')}
                className="hover:text-[#1E293B] cursor-pointer"
              >
                {isAuthenticated ? 'Open Workspace' : 'Portal Sign In'}
              </button>
              {!isAuthenticated && (
                <button
                  type="button"
                  onClick={() => onGoToPortal('create')}
                  className="hover:text-[#1E293B] cursor-pointer"
                >
                  Create Admin Account
                </button>
              )}
            </div>
          </div>
        </footer>
      )}
    </div>
  );
};
