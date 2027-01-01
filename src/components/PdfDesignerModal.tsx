import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, FileDown, Palette, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_PDF_DESIGN,
  PDF_BORDER_OPTIONS,
  PDF_COLOR_PALETTES,
  PDF_DENSITY_OPTIONS,
  PDF_FONT_OPTIONS,
  PDF_LAYOUT_OPTIONS,
  PDF_LOGO_SIZE_OPTIONS,
  PDF_LOGO_STYLE_OPTIONS,
  type PdfDesignSettings,
  applyPaletteToSettings,
  normalizeHex,
} from '../types/pdfTheme';
import { PDF_STUDENT_SORT_OPTIONS, getPdfSortLabel, sortPdfRows } from '../utils/pdfSorting';
import { FeatureUnavailableBanner } from './FeatureUnavailableBanner';
import { getFeatureUnavailableMessage } from '../utils/billing';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

interface PdfDesignerModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: PdfDesignSettings;
  onSaveSettings: (next: PdfDesignSettings) => void;
  contextTitle?: string;
  instituteName?: string;
  logoDataUrl?: string | null;
  proDesignActive?: boolean;
  proDesignEnabled?: boolean;
  onOpenBilling?: () => void;
  onExportNow?: (activeSettings: PdfDesignSettings) => void;
}

const COLOR_SLOTS: ReadonlyArray<{
  key: 'primaryColor' | 'secondaryColor' | 'accentColor' | 'tintColor' | 'headerTextColor';
  label: string;
}> = [
  { key: 'primaryColor', label: 'Primary' },
  { key: 'secondaryColor', label: 'Secondary' },
  { key: 'accentColor', label: 'Accent' },
  { key: 'tintColor', label: 'Surface Tint' },
  { key: 'headerTextColor', label: 'Header Text' },
];

export const PdfDesignerModal: React.FC<PdfDesignerModalProps> = ({
  isOpen,
  onClose,
  settings,
  onSaveSettings,
  contextTitle,
  instituteName = 'EduNex Campus',
  logoDataUrl = null,
  proDesignActive = false,
  proDesignEnabled = true,
  onOpenBilling,
  onExportNow,
}) => {
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(isOpen);
  useBodyScrollLock(isOpen);
  useSystemBack(isOpen, onClose, 68);

  const [draft, setDraft] = useState<PdfDesignSettings>(settings);
  const [previewDoc, setPreviewDoc] = useState<'report' | 'slip' | 'receipt'>('report');

  React.useEffect(() => {
    if (isOpen) {
      setDraft(settings);
    }
  }, [isOpen, settings]);

  const effective = useMemo<PdfDesignSettings>(
    () =>
      draft.mode === 'pro'
        ? draft
        : {
            ...DEFAULT_PDF_DESIGN,
            mode: 'standard',
            showLogo: draft.showLogo,
            logoStyle: draft.logoStyle,
            logoSize: draft.logoSize,
            showHeaderDate: draft.showHeaderDate,
            showPageNumbers: draft.showPageNumbers,
            showSignatures: draft.showSignatures,
            studentSortBy: draft.studentSortBy,
            showHeaderSubtitle: draft.showHeaderSubtitle,
            showHeaderMeta: draft.showHeaderMeta,
            showSummaryCards: draft.showSummaryCards,
            showFooterText: draft.showFooterText,
            showStudentPhoto: draft.showStudentPhoto,
            showRollColumn: draft.showRollColumn,
            showAdmissionNoColumn: draft.showAdmissionNoColumn,
            showClassColumn: draft.showClassColumn,
            showGuardianColumn: draft.showGuardianColumn,
            showPhoneColumn: draft.showPhoneColumn,
            showBloodGroupColumn: draft.showBloodGroupColumn,
            showSubjectScores: draft.showSubjectScores,
            showGradeColumn: draft.showGradeColumn,
            showGpaColumn: draft.showGpaColumn,
            showStandingColumn: draft.showStandingColumn,
            showRemarksColumn: draft.showRemarksColumn,
            density: 'comfortable',
            multiColorRibbon: false,
            showCornerShapes: false,
            showWatermark: false,
            headerBadgeText: '',
            customHeaderTagline: '',
            customFooterText: '',
            showStudentPositions: false,
            highlightFailedRed: false,
          },
    [draft]
  );

  const previewReportRows = useMemo(() => {
    const sample = [
      { pos: '1st', roll: '04', name: 'Zainab Noor', score: 94, pct: '94%', grade: 'A+', status: 'PASS', fail: false },
      { pos: '2nd', roll: '01', name: 'Ayaan Tariq', score: 88, pct: '88%', grade: 'A', status: 'PASS', fail: false },
      { pos: '3rd', roll: '03', name: 'Hamza Ali', score: 78, pct: '78%', grade: 'B+', status: 'PASS', fail: false },
      { pos: '4th', roll: '02', name: 'Sara Siddiqui', score: 42, pct: '42%', grade: 'F', status: 'FAIL', fail: true },
    ];
    return sortPdfRows(sample, effective.studentSortBy, {
      getRoll: (r) => r.roll,
      getScore: (r) => r.score,
      getName: (r) => r.name,
    });
  }, [effective.studentSortBy]);

  const initials = useMemo(() => {
    const parts = (instituteName || 'EN').split(/\s+/).filter(Boolean).slice(0, 2);
    return parts.map((w) => w[0]?.toUpperCase() || '').join('') || 'EN';
  }, [instituteName]);

  const renderPreviewLogo = (sizePx: number, isSimple: boolean) => {
    if (!effective.showLogo) return null;
    const radiusClass =
      effective.logoStyle === 'circle'
        ? 'rounded-full'
        : effective.logoStyle === 'square'
          ? 'rounded-none'
          : 'rounded-lg';
    return (
      <div
        className={`shrink-0 flex items-center justify-center overflow-hidden ${radiusClass} ${
          isSimple ? 'border border-[#CBD5E1] bg-white' : 'bg-white'
        }`}
        style={{ width: sizePx, height: sizePx }}
      >
        {logoDataUrl ? (
          <img
            src={logoDataUrl}
            alt={instituteName}
            className="w-full h-full object-contain p-0.5"
          />
        ) : (
          <span
            className="font-bold leading-none"
            style={{
              fontSize: Math.max(8, Math.round(sizePx * 0.36)),
              color: isSimple ? '#1E293B' : effective.primaryColor,
            }}
          >
            {initials}
          </span>
        )}
      </div>
    );
  };

  const previewLogoPx =
    effective.logoSize === 'sm' ? 28 : effective.logoSize === 'lg' ? 44 : 36;
  const previewRowPadClass =
    effective.density === 'compact'
      ? 'py-1'
      : effective.density === 'spacious'
        ? 'py-2.5'
        : 'py-1.5';

  if (!mounted) return null;

  const fontClass =
    effective.fontFamily === 'times'
      ? 'font-serif'
      : effective.fontFamily === 'courier'
        ? 'font-mono'
        : 'font-sans';

  const updateColor = (
    key: 'primaryColor' | 'secondaryColor' | 'accentColor' | 'tintColor' | 'headerTextColor',
    value: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      mode: 'pro',
      paletteId: 'custom',
      [key]: normalizeHex(value, prev[key]),
    }));
  };

  const isProLocked = draft.mode === 'pro' && (!proDesignEnabled || !proDesignActive);

  const handleUnlockClick = () => {
    if (!proDesignEnabled) return;
    onClose();
    onOpenBilling?.();
  };

  const handleSave = () => {
    if (isProLocked) {
      if (!proDesignEnabled) {
        onSaveSettings({ ...draft, mode: 'standard' });
        onClose();
        return;
      }
      handleUnlockClick();
      return;
    }
    onSaveSettings(draft);
    onClose();
  };

  const handleExport = () => {
    if (isProLocked) {
      if (!proDesignEnabled) {
        const standardFallback: PdfDesignSettings = { ...draft, mode: 'standard' };
        onSaveSettings(standardFallback);
        onExportNow?.(standardFallback);
        onClose();
        return;
      }
      handleUnlockClick();
      return;
    }
    onSaveSettings(draft);
    onExportNow?.(draft);
    onClose();
  };

  return createPortal(
    <div
      className={`fixed inset-0 z-[70] bg-slate-900/55 backdrop-blur-sm flex items-start sm:items-center justify-center p-2.5 sm:p-5 overflow-y-auto no-print ${backdropClass}`}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="PDF Export Designer"
    >
      <div
        className={`w-full max-w-5xl rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] shadow-2xl overflow-hidden my-auto ${panelClass}`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 bg-white border-b border-[#E5DFD3]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1B4332] text-[#FAF8F4] flex items-center justify-center shrink-0">
              <Palette className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="font-display text-base sm:text-lg font-semibold text-[#1E293B] truncate">
                  PDF Export Studio
                </h2>
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                  <Sparkles className="w-2.5 h-2.5" />
                  Optional Pro
                </span>
              </div>
              <p className="text-xs text-[#526071] truncate">
                {contextTitle
                  ? `Customize layout & multi-color styling for ${contextTitle}`
                  : 'Redesign all exported PDFs with custom multi-color themes & layouts'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close PDF Designer"
            className="p-2 rounded-xl text-[#526071] hover:bg-[#F3EFE6] hover:text-[#1E293B]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content Split: Controls + Live Preview */}
        <div className="grid grid-cols-1 lg:grid-cols-12 max-h-[75vh] overflow-y-auto">
          {/* Left Controls */}
          <div className="lg:col-span-7 p-5 space-y-5 border-b lg:border-b-0 lg:border-r border-[#E5DFD3]">
            {/* Mode Switch */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5DFD3] bg-white p-3">
              <div>
                <div className="text-xs font-semibold text-[#1E293B]">Export Design Mode</div>
                <div className="text-[11px] text-[#526071]">
                  Keep classic free PDF or enable custom Pro multi-color redesign
                </div>
              </div>
              <div className="inline-flex rounded-lg bg-[#F3EFE6] p-1">
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, mode: 'standard' }))}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    !proDesignEnabled || draft.mode === 'standard'
                      ? 'bg-white text-[#1E293B] shadow-sm'
                      : 'text-[#526071]'
                  }`}
                >
                  Standard
                </button>
                <button
                  type="button"
                  disabled={!proDesignEnabled}
                  onClick={() => setDraft((prev) => ({ ...prev, mode: 'pro' }))}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                    proDesignEnabled && draft.mode === 'pro'
                      ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                      : 'text-[#526071]'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>{proDesignEnabled ? 'Pro Design' : 'Pro (Unavailable)'}</span>
                </button>
              </div>
            </div>

            {!proDesignEnabled ? (
              <FeatureUnavailableBanner
                title="Pro PDF Design is Temporarily Unavailable"
                message={`${getFeatureUnavailableMessage('proDesign')} Standard PDF exports continue to work normally.`}
              />
            ) : (
              isProLocked && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-amber-950">
                      Pro Design Add-On Required
                    </div>
                    <div className="text-[11px] text-amber-900 mt-0.5">
                      You can preview custom palettes and layouts freely. Unlock Pro Design in Plan &amp; Billing to save or export Pro PDFs.
                    </div>
                  </div>
                  {onOpenBilling && (
                    <button
                      type="button"
                      onClick={handleUnlockClick}
                      className="whitespace-nowrap shrink-0 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4]"
                    >
                      Unlock Pro Design
                    </button>
                  )}
                </div>
              )
            )}

            {/* Institute Logo Controls (works in BOTH Standard & Pro modes) */}
            <div className="rounded-xl border border-[#E5DFD3] bg-white p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-9 h-9 shrink-0 flex items-center justify-center overflow-hidden border border-[#E5DFD3] bg-[#FAF8F4] ${
                      draft.logoStyle === 'circle'
                        ? 'rounded-full'
                        : draft.logoStyle === 'square'
                          ? 'rounded-none'
                          : 'rounded-lg'
                    }`}
                  >
                    {logoDataUrl ? (
                      <img src={logoDataUrl} alt="" className="w-full h-full object-contain p-0.5" />
                    ) : (
                      <span className="text-[11px] font-bold text-[#1B4332]">{initials}</span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#1E293B]">Institute Crest &amp; Logo</div>
                    <div className="text-[11px] text-[#526071]">
                      Applied to Standard &amp; Pro PDFs · Change logo in Settings
                    </div>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1E293B] cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={draft.showLogo}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, showLogo: e.target.checked }))
                    }
                    className="accent-[#1B4332]"
                  />
                  Show Logo
                </label>
              </div>
              {draft.showLogo && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 border-t border-[#F0EAE0]">
                  <div className="space-y-1">
                    <span className="text-[10.5px] font-semibold text-[#526071]">Frame Shape</span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {PDF_LOGO_STYLE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, logoStyle: opt.id }))}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            draft.logoStyle === opt.id
                              ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                              : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:border-[#1B4332]/50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <span className="text-[10.5px] font-semibold text-[#526071]">Logo Size</span>
                    <div className="grid grid-cols-3 gap-1.5">
                      {PDF_LOGO_SIZE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDraft((prev) => ({ ...prev, logoSize: opt.id }))}
                          className={`rounded-lg border px-2 py-1.5 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                            draft.logoSize === opt.id
                              ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                              : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:border-[#1B4332]/50'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Customize Sorting & Content (works in BOTH Standard & Pro modes) */}
            <div className="rounded-xl border border-[#E5DFD3] bg-white p-3.5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-[#1E293B]">
                    Sort Order &amp; What to Include
                  </div>
                  <div className="text-[11px] text-[#526071]">
                    Works in Standard &amp; Pro PDFs · Choose exactly which sections and columns appear
                  </div>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-semibold">
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        showHeaderSubtitle: true,
                        showHeaderMeta: true,
                        showSummaryCards: true,
                        showHeaderDate: true,
                        showSignatures: true,
                        showFooterText: true,
                        showPageNumbers: true,
                        showStudentPhoto: true,
                        showRollColumn: true,
                        showAdmissionNoColumn: true,
                        showClassColumn: true,
                        showGuardianColumn: true,
                        showPhoneColumn: true,
                        showBloodGroupColumn: true,
                        showSubjectScores: true,
                        showGradeColumn: true,
                        showGpaColumn: true,
                        showStandingColumn: true,
                        showRemarksColumn: true,
                      }))
                    }
                    className="text-[#1B4332] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Show All
                  </button>
                  <span className="text-[#CBD5E1]">·</span>
                  <button
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        showHeaderSubtitle: false,
                        showHeaderMeta: false,
                        showSummaryCards: false,
                        showHeaderDate: true,
                        showSignatures: false,
                        showFooterText: false,
                        showPageNumbers: true,
                        showStudentPhoto: false,
                        showRollColumn: true,
                        showAdmissionNoColumn: false,
                        showClassColumn: false,
                        showGuardianColumn: false,
                        showPhoneColumn: false,
                        showBloodGroupColumn: false,
                        showSubjectScores: true,
                        showGradeColumn: true,
                        showGpaColumn: false,
                        showStandingColumn: false,
                        showRemarksColumn: false,
                      }))
                    }
                    className="text-[#526071] hover:text-[#1E293B] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Minimal
                  </button>
                </div>
              </div>

              {/* Student Row Sorting */}
              <div className="space-y-1.5">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#526071]">
                  Sort Students By
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  {PDF_STUDENT_SORT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, studentSortBy: opt.id }))}
                      className={`rounded-lg border px-2 py-2 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        draft.studentSortBy === opt.id
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:border-[#1B4332]/50'
                      }`}
                      title={opt.description}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="text-[10.5px] text-[#526071]">
                  {PDF_STUDENT_SORT_OPTIONS.find((o) => o.id === draft.studentSortBy)?.description}
                </p>
              </div>

              {/* Header, Summary & Footer */}
              <div className="space-y-1.5 pt-2 border-t border-[#F0EAE0]">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#526071]">
                  Header, Summary &amp; Footer
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[11px]">
                  {(
                    [
                      { key: 'showHeaderSubtitle', label: 'Subtitle' },
                      { key: 'showHeaderMeta', label: 'Meta Line' },
                      { key: 'showSummaryCards', label: 'Summary Box' },
                      { key: 'showHeaderDate', label: 'Issue Date' },
                      { key: 'showSignatures', label: 'Signatures' },
                      { key: 'showFooterText', label: 'Footer Text' },
                      { key: 'showPageNumbers', label: 'Page Numbers' },
                      { key: 'showStudentPhoto', label: 'Student Photo' },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors ${
                        draft[item.key]
                          ? 'border-[#1B4332]/40 bg-[#FAF8F4] text-[#1E293B]'
                          : 'border-[#E5DFD3] bg-white text-[#64748B]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={draft[item.key]}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            [item.key]: e.target.checked,
                          }))
                        }
                        className="accent-[#1B4332]"
                      />
                      <span className="font-medium truncate">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Table Columns & Fields */}
              <div className="space-y-1.5 pt-2 border-t border-[#F0EAE0]">
                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-[#526071]">
                  Table Columns &amp; Student Fields
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 text-[11px]">
                  {(
                    [
                      { key: 'showRollColumn', label: 'Roll No' },
                      { key: 'showAdmissionNoColumn', label: 'Admission No' },
                      { key: 'showClassColumn', label: 'Class / Section' },
                      { key: 'showGuardianColumn', label: 'Parent / Guardian' },
                      { key: 'showPhoneColumn', label: 'Phone Numbers' },
                      { key: 'showBloodGroupColumn', label: 'Blood Group' },
                      { key: 'showSubjectScores', label: 'Subject Scores' },
                      { key: 'showGradeColumn', label: 'Letter Grade' },
                      { key: 'showGpaColumn', label: 'GPA' },
                      { key: 'showStandingColumn', label: 'Standing / Status' },
                      { key: 'showRemarksColumn', label: 'Remarks / Notes' },
                    ] as const
                  ).map((item) => (
                    <label
                      key={item.key}
                      className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 cursor-pointer transition-colors ${
                        draft[item.key]
                          ? 'border-[#1B4332]/40 bg-[#FAF8F4] text-[#1E293B]'
                          : 'border-[#E5DFD3] bg-white text-[#64748B]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={draft[item.key]}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            [item.key]: e.target.checked,
                          }))
                        }
                        className="accent-[#1B4332]"
                      />
                      <span className="font-medium truncate">{item.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {/* Multi-Color Palettes */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[#1E293B]">
                  Multi-Color Theme Palettes
                </label>
                {draft.mode === 'standard' && (
                  <span className="text-[11px] text-[#526071]">
                    Pick any palette to enable Pro Design
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {PDF_COLOR_PALETTES.map((palette) => {
                  const active = draft.mode === 'pro' && draft.paletteId === palette.id;
                  return (
                    <button
                      key={palette.id}
                      type="button"
                      onClick={() => setDraft((prev) => applyPaletteToSettings(prev, palette))}
                      className={`group rounded-xl border p-2 text-left transition-all ${
                        active
                          ? 'border-[#1B4332] bg-white ring-1 ring-[#1B4332]'
                          : 'border-[#E5DFD3] bg-white hover:border-[#1B4332]/50'
                      }`}
                    >
                      <div className="flex h-5 w-full overflow-hidden rounded-md mb-1.5">
                        <span className="flex-1" style={{ backgroundColor: palette.primaryColor }} />
                        <span className="flex-1" style={{ backgroundColor: palette.secondaryColor }} />
                        <span className="flex-1" style={{ backgroundColor: palette.accentColor }} />
                        <span className="flex-1" style={{ backgroundColor: palette.tintColor }} />
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-semibold text-[#1E293B] truncate">
                          {palette.name}
                        </span>
                        {active && <Check className="w-3 h-3 text-[#1B4332] shrink-0" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom 5-Color Pickers */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-[#1E293B]">
                  Custom Multi-Color Controls
                </label>
                {draft.paletteId === 'custom' && draft.mode === 'pro' && (
                  <span className="text-[11px] font-medium text-[#1B4332]">Custom Palette</span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {COLOR_SLOTS.map((slot) => (
                  <label
                    key={slot.key}
                    className="rounded-xl border border-[#E5DFD3] bg-white p-2 flex flex-col gap-1.5 cursor-pointer"
                  >
                    <span className="text-[10px] font-semibold text-[#526071]">{slot.label}</span>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="color"
                        value={draft[slot.key]}
                        onChange={(e) => updateColor(slot.key, e.target.value)}
                        className="w-6 h-6 rounded border border-[#E5DFD3] cursor-pointer bg-transparent p-0"
                      />
                      <span className="text-[10px] font-mono text-[#1E293B] uppercase">
                        {draft[slot.key]}
                      </span>
                    </div>
                  </label>
                ))}
              </div>
            </div>

            {/* Layout Presets */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-[#1E293B]">Header & Page Layout</label>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {PDF_LAYOUT_OPTIONS.map((opt) => {
                  const active = draft.layout === opt.id && draft.mode === 'pro';
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, mode: 'pro', layout: opt.id }))
                      }
                      className={`rounded-xl border p-2.5 text-left transition-colors ${
                        active
                          ? 'border-[#1B4332] bg-white ring-1 ring-[#1B4332]'
                          : 'border-[#E5DFD3] bg-white hover:border-[#1B4332]/50'
                      }`}
                    >
                      <div className="text-xs font-semibold text-[#1E293B]">{opt.label}</div>
                      <div className="text-[10px] text-[#526071] mt-0.5 leading-snug">
                        {opt.description}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Typography & Borders */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#1E293B]">Typography</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {PDF_FONT_OPTIONS.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, mode: 'pro', fontFamily: f.id }))
                      }
                      className={`rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors ${f.previewClass} ${
                        draft.fontFamily === f.id && draft.mode === 'pro'
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-white text-[#1E293B]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-[#1E293B]">Table Borders</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {PDF_BORDER_OPTIONS.map((b) => (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, mode: 'pro', borderStyle: b.id }))
                      }
                      className={`rounded-lg border px-2 py-2 text-[11px] font-semibold transition-colors ${
                        draft.borderStyle === b.id && draft.mode === 'pro'
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-white text-[#1E293B]'
                      }`}
                    >
                      {b.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="sm:col-span-2 space-y-1.5">
                <label className="text-xs font-semibold text-[#1E293B]">Table Spacing Density</label>
                <div className="grid grid-cols-3 gap-1.5">
                  {PDF_DENSITY_OPTIONS.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() =>
                        setDraft((prev) => ({ ...prev, mode: 'pro', density: d.id }))
                      }
                      className={`rounded-lg border px-2.5 py-2 text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                        draft.density === d.id && draft.mode === 'pro'
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]/50'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Custom Text Fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#526071] mb-1">
                  Header Badge Text
                </label>
                <input
                  type="text"
                  maxLength={24}
                  value={draft.headerBadgeText}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, mode: 'pro', headerBadgeText: e.target.value }))
                  }
                  placeholder="OFFICIAL"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#526071] mb-1">
                  Custom Tagline
                </label>
                <input
                  type="text"
                  maxLength={90}
                  value={draft.customHeaderTagline}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      mode: 'pro',
                      customHeaderTagline: e.target.value,
                    }))
                  }
                  placeholder="Excellence in Education"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#526071] mb-1">
                  Custom Footer Text
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={draft.customFooterText}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, mode: 'pro', customFooterText: e.target.value }))
                  }
                  placeholder="Confidential academic record — verified by campus office"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>

            {/* Results & Ranking (Optional Pro) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[#1E293B]">
                  Student Results & Ranking
                </label>
                <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                  <Sparkles className="w-2.5 h-2.5" />
                  Pro Optional
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 cursor-pointer hover:border-[#1B4332]/50">
                  <input
                    type="checkbox"
                    checked={draft.showStudentPositions}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        mode: 'pro',
                        showStudentPositions: e.target.checked,
                      }))
                    }
                    className="accent-[#1B4332] mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#1E293B]">
                      Show 1st, 2nd, 3rd Positions
                    </div>
                    <div className="text-[10.5px] text-[#526071] leading-snug">
                      Rank students by % on result sheets, section reports & report cards
                    </div>
                  </div>
                </label>
                <label className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 cursor-pointer hover:border-red-300">
                  <input
                    type="checkbox"
                    checked={draft.highlightFailedRed}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        mode: 'pro',
                        highlightFailedRed: e.target.checked,
                      }))
                    }
                    className="accent-red-700 mt-0.5"
                  />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#1E293B]">
                      Highlight Failed Students in Red
                    </div>
                    <div className="text-[10.5px] text-[#526071] leading-snug">
                      Color failing rows and grades red on exported PDFs
                    </div>
                  </div>
                </label>
              </div>
            </div>

            {/* Pro Styling Effects */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-[#526071]">Pro Visual Effects</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                {(
                  [
                    { key: 'multiColorRibbon', label: 'Color Ribbon' },
                    { key: 'showCornerShapes', label: 'Accent Shapes' },
                    { key: 'stripedRows', label: 'Striped Rows' },
                    { key: 'showWatermark', label: 'Watermark' },
                  ] as const
                ).map((item) => (
                  <label
                    key={item.key}
                    className="flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={draft[item.key]}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          mode: 'pro',
                          [item.key]: e.target.checked,
                        }))
                      }
                      className="accent-[#1B4332]"
                    />
                    <span className="font-medium text-[#1E293B] truncate">{item.label}</span>
                  </label>
                ))}
              </div>
            </div>

            {draft.showWatermark && draft.mode === 'pro' && (
              <div>
                <label className="block text-xs font-semibold text-[#526071] mb-1">
                  Watermark Text
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={draft.watermarkText}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, mode: 'pro', watermarkText: e.target.value }))
                  }
                  placeholder="OFFICIAL COPY"
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs uppercase tracking-wider"
                />
              </div>
            )}
          </div>

          {/* Right Live Preview */}
          <div className="lg:col-span-5 p-5 bg-[#F3EFE6]/60 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#1E293B]">Live PDF Preview</span>
              <span className="text-[11px] font-medium text-[#526071]">
                {draft.mode === 'pro' ? 'Pro Design' : 'Standard'} · Sort: {getPdfSortLabel(effective.studentSortBy)}
              </span>
            </div>

            {/* Segmented Preview Document Switcher */}
            <div className="inline-flex rounded-lg bg-white border border-[#E5DFD3] p-0.5 self-start">
              {(
                [
                  { id: 'report', label: 'Report Table' },
                  { id: 'slip', label: 'Roll Slip' },
                  { id: 'receipt', label: 'Fee Receipt' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPreviewDoc(tab.id)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                    previewDoc === tab.id
                      ? 'bg-[#1B4332] text-[#FAF8F4]'
                      : 'text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Simulated A4 Paper */}
            <div
              className={`relative rounded-xl bg-white shadow-md overflow-hidden flex flex-col min-h-[340px] ${fontClass}`}
              style={{
                border:
                  effective.mode === 'pro' && effective.layout === 'executive'
                    ? `3px solid ${effective.primaryColor}`
                    : '1px solid #E5DFD3',
              }}
            >
              {/* Watermark */}
              {effective.mode === 'pro' && effective.showWatermark && effective.watermarkText.trim() && (
                <div
                  className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-10 select-none text-2xl font-bold tracking-widest -rotate-25"
                  style={{ color: effective.primaryColor }}
                >
                  {effective.watermarkText.toUpperCase()}
                </div>
              )}

              {/* Header Preview: crisp ink-friendly white header in Standard mode */}
              {effective.mode !== 'pro' ? (
                <div className="px-4 pt-3 pb-2.5 bg-white">
                  <div className="h-[2px] w-full bg-[#1E293B] mb-2.5" />
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {renderPreviewLogo(Math.min(34, previewLogoPx), true)}
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold text-[#0F172A] leading-tight truncate">
                          {instituteName}
                        </div>
                        {effective.showHeaderSubtitle && (
                          <div className="text-[9px] text-[#526071] mt-0.5 truncate">
                            {previewDoc === 'receipt'
                              ? 'Official Fee Payment Receipt'
                              : previewDoc === 'slip'
                                ? 'Examination Roll Number Slip'
                                : contextTitle || 'Academic Summary Report'}
                          </div>
                        )}
                        {effective.showHeaderMeta && (
                          <div className="text-[7.5px] text-[#64748B] mt-0.5 truncate">
                            Session 2026–27 · Sorted by {getPdfSortLabel(effective.studentSortBy)}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-[8.5px] font-bold uppercase tracking-wider text-[#1E293B]">
                        {previewDoc === 'receipt'
                          ? 'Fee Receipt'
                          : previewDoc === 'slip'
                            ? 'Roll Slip'
                            : 'Report'}
                      </div>
                      {effective.showHeaderDate && (
                        <div className="text-[7.5px] text-[#64748B] font-mono mt-0.5">
                          {new Date().toLocaleDateString()}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="h-px w-full bg-[#CBD5E1] mt-2.5" />
                </div>
              ) : effective.layout === 'minimal' ? (
                <div className="p-4 bg-white">
                  {effective.multiColorRibbon && (
                    <div className="flex h-1 w-full rounded overflow-hidden mb-2.5">
                      <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {renderPreviewLogo(previewLogoPx, false)}
                      <div className="min-w-0">
                        <div className="text-sm font-bold truncate" style={{ color: effective.primaryColor }}>
                          {instituteName}
                        </div>
                        {effective.showHeaderSubtitle && (
                          <div className="text-[10px] text-[#526071] mt-0.5 truncate">
                            {effective.customHeaderTagline || contextTitle || 'Official Academic Document'}
                          </div>
                        )}
                      </div>
                    </div>
                    {effective.headerBadgeText.trim() && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[8px] font-bold uppercase text-white shrink-0"
                        style={{ backgroundColor: effective.primaryColor }}
                      >
                        {effective.headerBadgeText}
                      </span>
                    )}
                  </div>
                  <div
                    className="h-0.5 w-14 mt-2.5 rounded"
                    style={{ backgroundColor: effective.accentColor }}
                  />
                </div>
              ) : effective.layout === 'modern-split' ? (
                <div>
                  <div className="flex min-h-[70px]">
                    <div
                      className="flex-[2.2] p-3.5 flex items-center gap-2.5 min-w-0"
                      style={{
                        backgroundColor: effective.primaryColor,
                        color: effective.headerTextColor,
                      }}
                    >
                      {renderPreviewLogo(previewLogoPx, false)}
                      <div className="min-w-0">
                        <div className="text-sm font-bold leading-tight truncate">{instituteName}</div>
                        {effective.showHeaderSubtitle && (
                          <div className="text-[10px] opacity-85 mt-1 truncate">
                            {effective.customHeaderTagline || contextTitle || 'Official Academic Document'}
                          </div>
                        )}
                      </div>
                    </div>
                    <div className="w-1.5" style={{ backgroundColor: effective.accentColor }} />
                    <div
                      className="flex-1 p-3 text-right flex flex-col justify-center shrink-0"
                      style={{
                        backgroundColor: effective.secondaryColor,
                        color: effective.headerTextColor,
                      }}
                    >
                      <div className="text-[8px] font-bold uppercase">
                        {effective.headerBadgeText || 'REPORT'}
                      </div>
                      {effective.showHeaderDate && (
                        <div className="text-[8px] opacity-80 mt-0.5">
                          {new Date().toLocaleDateString()}
                        </div>
                      )}
                    </div>
                  </div>
                  {effective.multiColorRibbon && (
                    <div className="flex h-1 w-full">
                      <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                    </div>
                  )}
                </div>
              ) : (
                <div>
                  <div
                    className={`relative p-4 overflow-hidden ${
                      effective.layout === 'bold-ribbon' ? 'pb-5' : ''
                    }`}
                    style={{
                      backgroundColor: effective.primaryColor,
                      color: effective.headerTextColor,
                      borderLeft:
                        effective.layout === 'executive'
                          ? `6px solid ${effective.accentColor}`
                          : undefined,
                    }}
                  >
                    {effective.showCornerShapes && (
                      <div
                        className="absolute -right-6 -top-6 w-20 h-20 rounded-full opacity-75"
                        style={{ backgroundColor: effective.secondaryColor }}
                      />
                    )}
                    {effective.showCornerShapes && (
                      <div
                        className="absolute -right-2 top-8 w-10 h-10 rounded-full opacity-80"
                        style={{ backgroundColor: effective.accentColor }}
                      />
                    )}
                    <div className="relative flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {renderPreviewLogo(previewLogoPx, false)}
                        <div className="min-w-0">
                          <div className="text-sm font-bold leading-tight truncate">{instituteName}</div>
                          {effective.showHeaderSubtitle && (
                            <div className="text-[10px] opacity-85 mt-1 truncate">
                              {effective.customHeaderTagline || contextTitle || 'Official Academic Document'}
                            </div>
                          )}
                        </div>
                      </div>
                      {effective.headerBadgeText.trim() && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[8px] font-bold uppercase text-white shrink-0"
                          style={{ backgroundColor: effective.accentColor }}
                        >
                          {effective.headerBadgeText}
                        </span>
                      )}
                    </div>
                  </div>
                  {effective.multiColorRibbon && (
                    <div className="flex h-1.5 w-full">
                      <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                    </div>
                  )}
                </div>
              )}

              {/* Preview Body */}
              {previewDoc === 'report' ? (
                <div className="p-3.5 flex-1 space-y-2.5 relative">
                  {/* Hairline Summary Strip (Standard) or Tinted KPI Cards (Pro) */}
                  {effective.showSummaryCards && (
                    <div
                      className={`grid grid-cols-3 ${
                        effective.mode === 'pro'
                          ? 'gap-2'
                          : 'border border-[#CBD5E1] divide-x divide-[#CBD5E1]'
                      }`}
                    >
                      {[
                        { label: 'Students', value: '42', color: effective.primaryColor },
                        { label: 'Class Mean', value: '86%', color: effective.secondaryColor },
                        { label: 'Pass Rate', value: '95%', color: effective.accentColor },
                      ].map((card) => (
                        <div
                          key={card.label}
                          className={
                            effective.mode === 'pro'
                              ? 'rounded-lg border px-2 py-1.5'
                              : 'px-2 py-1.5 bg-white'
                          }
                          style={
                            effective.mode === 'pro'
                              ? {
                                  backgroundColor: effective.tintColor,
                                  borderColor: `${card.color}40`,
                                  borderTop: `2px solid ${card.color}`,
                                }
                              : undefined
                          }
                        >
                          <div className="text-[7px] uppercase tracking-wider font-semibold text-[#64748B]">
                            {card.label}
                          </div>
                          <div
                            className="text-xs font-bold font-mono tabular-nums mt-0.5"
                            style={{
                              color: effective.mode === 'pro' ? card.color : '#0F172A',
                            }}
                          >
                            {card.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Report Table */}
                  <div className="rounded-md border border-[#E2E8F0] overflow-hidden bg-white">
                    <div
                      className="flex items-center px-2.5 py-1.5 text-[7.5px] font-bold uppercase tracking-wide gap-1"
                      style={
                        effective.mode === 'pro'
                          ? {
                              backgroundColor: effective.primaryColor,
                              color: effective.headerTextColor,
                            }
                          : {
                              backgroundColor: '#F8FAFC',
                              color: '#0F172A',
                              borderBottom: '1px solid #1E293B',
                            }
                      }
                    >
                      {effective.showStudentPositions && <span className="w-7 shrink-0">Pos</span>}
                      {effective.showRollColumn && <span className="w-7 shrink-0">Roll</span>}
                      <span className="flex-1 min-w-0 truncate">Student</span>
                      <span className="w-9 text-right shrink-0">%</span>
                      {effective.showGradeColumn && <span className="w-7 text-center shrink-0">Grd</span>}
                      {effective.showStandingColumn && <span className="w-9 text-right shrink-0">Stat</span>}
                    </div>
                    <div className="divide-y divide-[#E2E8F0] text-[8px]">
                      {previewReportRows.map((row, idx) => {
                        const redRow =
                          effective.mode === 'pro' && row.fail && effective.highlightFailedRed;
                        const isTop =
                          effective.mode === 'pro' && !row.fail && effective.showStudentPositions && row.pos === '1st';
                        return (
                          <div
                            key={row.roll}
                            className={`flex items-center px-2.5 gap-1 ${previewRowPadClass}`}
                            style={{
                              backgroundColor: redRow
                                ? '#FEF2F2'
                                : isTop
                                  ? '#FFFBEB'
                                  : effective.mode === 'pro' && effective.stripedRows && idx % 2 === 1
                                    ? effective.tintColor
                                    : '#FFFFFF',
                              color: redRow ? '#B91C1C' : '#1E293B',
                            }}
                          >
                            {effective.showStudentPositions && (
                              <span className="w-7 shrink-0 font-mono font-semibold text-[#526071]">
                                {row.pos}
                              </span>
                            )}
                            {effective.showRollColumn && (
                              <span className="w-7 shrink-0 font-mono font-semibold text-[#526071]">
                                {row.roll}
                              </span>
                            )}
                            <span className={`flex-1 min-w-0 truncate ${isTop || redRow ? 'font-semibold' : ''}`}>
                              {row.name}
                            </span>
                            <span className="w-9 text-right shrink-0 font-mono tabular-nums font-semibold">
                              {row.pct}
                            </span>
                            {effective.showGradeColumn && (
                              <span className="w-7 text-center shrink-0 font-semibold">
                                {row.grade}
                              </span>
                            )}
                            {effective.showStandingColumn && (
                              <span
                                className={`w-9 text-right shrink-0 font-bold text-[7px] ${
                                  row.fail ? 'text-[#B91C1C]' : 'text-[#166534]'
                                }`}
                              >
                                {row.status}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {effective.showSignatures && (
                    <div className="flex justify-between pt-4 text-[7px] text-[#526071]">
                      <div className="border-t border-[#94A3B8] pt-0.5 w-24">Class Teacher</div>
                      <div className="border-t border-[#94A3B8] pt-0.5 w-24 text-right">Principal</div>
                    </div>
                  )}
                </div>
              ) : previewDoc === 'receipt' ? (
                <div className="p-3.5 flex-1 space-y-2.5 relative">
                  <div className="grid grid-cols-3 border border-[#CBD5E1] divide-x divide-[#CBD5E1] bg-white">
                    {[
                      { label: 'Net Fee', value: 'Rs 4,500' },
                      { label: 'Paid', value: 'Rs 4,500' },
                      { label: 'Balance', value: 'Rs 0' },
                    ].map((cell) => (
                      <div key={cell.label} className="px-2 py-1.5">
                        <div className="text-[7px] uppercase tracking-wider font-semibold text-[#64748B]">
                          {cell.label}
                        </div>
                        <div
                          className="text-[11px] font-bold font-mono tabular-nums mt-0.5"
                          style={{
                            color: effective.mode === 'pro' ? effective.primaryColor : '#0F172A',
                          }}
                        >
                          {cell.value}
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="rounded-md border border-[#E2E8F0] divide-y divide-[#E2E8F0] text-[8px] bg-white">
                    {[
                      ['Invoice No', 'INV-2026-104'],
                      ['Student', effective.showRollColumn ? 'Ayaan Tariq · Roll 01' : 'Ayaan Tariq'],
                      ...(effective.showClassColumn ? [['Class / Section', 'Grade 10 - A']] : []),
                      ['Payment Method', 'Bank Transfer'],
                      ...(effective.showStandingColumn ? [['Status', 'PAID']] : []),
                    ].map(([k, v], idx) => (
                      <div
                        key={k}
                        className={`flex items-center justify-between px-2.5 ${previewRowPadClass}`}
                        style={{
                          backgroundColor:
                            effective.mode === 'pro' && effective.stripedRows && idx % 2 === 1
                              ? effective.tintColor
                              : '#FFFFFF',
                        }}
                      >
                        <span className="font-semibold text-[#526071]">{k}</span>
                        <span
                          className={`font-mono ${
                            v === 'PAID' ? 'font-bold text-[#166534]' : 'text-[#1E293B]'
                          }`}
                        >
                          {v}
                        </span>
                      </div>
                    ))}
                  </div>
                  {effective.showSignatures && (
                    <div className="flex justify-between pt-4 text-[7px] text-[#526071]">
                      <div className="border-t border-[#94A3B8] pt-0.5 w-24">Parent Signature</div>
                      <div className="border-t border-[#94A3B8] pt-0.5 w-24 text-right">Accounts Officer</div>
                    </div>
                  )}
                </div>
              ) : (
              <div className="p-3.5 flex-1 space-y-2.5 relative">
                {/* Primary Detailed Roll Number Slip */}
                <div
                  className="rounded-lg bg-white overflow-hidden"
                  style={{
                    border:
                      effective.mode !== 'pro'
                        ? '1px solid #CBD5E1'
                        : effective.borderStyle === 'none'
                          ? '1px solid #E2E8F0'
                          : `1.5px solid ${effective.primaryColor}`,
                  }}
                >
                  {/* Slip Header Band */}
                  <div
                    className="relative px-3 py-2 flex items-center justify-between gap-2 overflow-hidden"
                    style={
                      effective.mode === 'pro'
                        ? {
                            backgroundColor: effective.primaryColor,
                            color: effective.headerTextColor,
                            borderLeft:
                              effective.layout === 'executive'
                                ? `4px solid ${effective.accentColor}`
                                : undefined,
                          }
                        : {
                            backgroundColor: '#FFFFFF',
                            color: '#0F172A',
                            borderBottom: '1px solid #1E293B',
                          }
                    }
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {renderPreviewLogo(24, effective.mode !== 'pro')}
                      <div className="min-w-0">
                        <div className="text-[10px] font-bold leading-tight truncate">
                          {instituteName}
                        </div>
                        <div className="text-[7.5px] opacity-80 truncate">
                          {effective.mode === 'pro' && effective.headerBadgeText.trim()
                            ? `${effective.headerBadgeText.trim().toUpperCase()} · `
                            : ''}
                          Examination Roll Number Slip
                        </div>
                      </div>
                    </div>
                    <div
                      className="rounded-md px-2 py-1 text-[8.5px] font-bold font-mono shrink-0"
                      style={
                        effective.mode === 'pro'
                          ? { backgroundColor: effective.accentColor, color: '#FFFFFF' }
                          : {
                              backgroundColor: '#F8FAFC',
                              color: '#0F172A',
                              border: '1px solid #1E293B',
                            }
                      }
                    >
                      ROLL: C10A-01
                    </div>
                  </div>

                  {effective.mode === 'pro' && effective.multiColorRibbon && (
                    <div className="flex h-0.5 w-full">
                      <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                    </div>
                  )}

                  {/* Slip Content Area (Strict Non-Overlap Photo + Right Details) */}
                  <div className="p-2.5 space-y-2">
                    <div className="flex items-start gap-2.5">
                      {effective.showStudentPhoto && (
                        <div
                          className="relative z-10 w-11 h-[52px] rounded-md shrink-0 flex flex-col items-center justify-center overflow-hidden"
                          style={{
                            backgroundColor: effective.mode === 'pro' ? effective.tintColor : '#F8FAFC',
                            border:
                              effective.mode === 'pro'
                                ? `1.5px solid ${effective.primaryColor}`
                                : '1px solid #CBD5E1',
                          }}
                        >
                          <svg viewBox="0 0 36 40" className="w-7 h-8" aria-hidden="true">
                            <circle
                              cx="18"
                              cy="13"
                              r="6.5"
                              fill={effective.mode === 'pro' ? effective.primaryColor : '#64748B'}
                              opacity="0.85"
                            />
                            <path
                              d="M6 34c0-6.5 5.4-11 12-11s12 4.5 12 11"
                              fill={effective.mode === 'pro' ? effective.secondaryColor : '#94A3B8'}
                              opacity="0.8"
                            />
                          </svg>
                          <span
                            className="text-[6px] font-bold tracking-wider uppercase leading-none"
                            style={{
                              color: effective.mode === 'pro' ? effective.primaryColor : '#475569',
                            }}
                          >
                            AT
                          </span>
                        </div>
                      )}

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-1.5 border-b border-[#E2E8F0] pb-1">
                          <span className="text-[10.5px] font-bold text-[#1E293B] truncate">
                            Ayaan Tariq
                          </span>
                          <span
                            className="text-[6.5px] font-bold uppercase tracking-wider shrink-0"
                            style={{
                              color: effective.mode === 'pro' ? effective.secondaryColor : '#64748B',
                            }}
                          >
                            Admit Card
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[7.8px]">
                          {effective.showClassColumn && (
                            <div className="truncate">
                              <span className="font-semibold text-[#526071]">Class: </span>
                              <span className="text-[#1E293B]">Grade 10 - A</span>
                            </div>
                          )}
                          {effective.showAdmissionNoColumn && (
                            <div className="truncate">
                              <span className="font-semibold text-[#526071]">Adm No: </span>
                              <span className="font-mono text-[#1E293B]">301</span>
                            </div>
                          )}
                          {effective.showGuardianColumn && (
                            <div className="truncate">
                              <span className="font-semibold text-[#526071]">Parent: </span>
                              <span className="text-[#1E293B]">Tariq Mehmood</span>
                            </div>
                          )}
                          {effective.showPhoneColumn && (
                            <div className="truncate">
                              <span className="font-semibold text-[#526071]">Contact: </span>
                              <span className="font-mono text-[#1E293B]">0300-1234567</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {effective.showSignatures && (
                      <div className="flex justify-between pt-2 text-[7px] text-[#526071]">
                        <div className="border-t border-[#94A3B8] pt-0.5 w-20">
                          Candidate Signature
                        </div>
                        <div className="border-t border-[#94A3B8] pt-0.5 w-24 text-right">
                          Controller of Exams
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 text-[6.5px] uppercase tracking-widest text-[#94A3B8]">
                  <span className="flex-1 border-t border-dashed border-[#CBD5E1]" />
                  <span>Cut Here</span>
                  <span className="flex-1 border-t border-dashed border-[#CBD5E1]" />
                </div>

                <div className="rounded-lg border border-dashed border-[#CBD5E1] px-3 py-2 text-[8px] text-[#64748B] flex items-center justify-between">
                  <span className="font-semibold text-[#1E293B]">Sara Siddiqui</span>
                  <span className="font-mono">ROLL: C10A-02</span>
                </div>
              </div>
              )}

              {/* Footer */}
              <div className="px-4 pb-3">
                {effective.mode === 'pro' && effective.multiColorRibbon && (
                  <div className="flex h-0.5 w-full mb-1.5">
                    <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                    <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                    <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                  </div>
                )}
                {(effective.showFooterText || effective.showPageNumbers) && (
                  <div className="flex items-center justify-between text-[8px] text-[#526071]">
                    <span className="truncate">
                      {effective.showFooterText
                        ? effective.customFooterText || `${instituteName} · Verified Document`
                        : ''}
                    </span>
                    {effective.showPageNumbers && <span className="shrink-0">Page 1 of 1</span>}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5 text-[10px] text-[#526071]">
              <span className="inline-flex items-center gap-1 rounded-md bg-white border border-[#E5DFD3] px-2 py-1">
                <span
                  className="w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: effective.primaryColor }}
                />
                Primary
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-white border border-[#E5DFD3] px-2 py-1">
                <span
                  className="w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: effective.secondaryColor }}
                />
                Secondary
              </span>
              <span className="inline-flex items-center gap-1 rounded-md bg-white border border-[#E5DFD3] px-2 py-1">
                <span
                  className="w-2.5 h-2.5 rounded-sm"
                  style={{ backgroundColor: effective.accentColor }}
                />
                Accent
              </span>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3.5 bg-white border-t border-[#E5DFD3]">
          <button
            type="button"
            onClick={() => setDraft({ ...DEFAULT_PDF_DESIGN })}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3 py-2 text-xs font-semibold text-[#526071]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            {isProLocked ? (
              <>
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, mode: 'standard' }))}
                  className="whitespace-nowrap shrink-0 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B]"
                >
                  Use Free Standard
                </button>
                {onOpenBilling && (
                  <button
                    type="button"
                    onClick={handleUnlockClick}
                    className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Unlock Pro Design</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleSave}
                  className="whitespace-nowrap shrink-0 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B]"
                >
                  Save Default
                </button>
                {onExportNow && (
                  <button
                    type="button"
                    onClick={handleExport}
                    className="whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
                  >
                    <FileDown className="w-3.5 h-3.5" />
                    <span>{draft.mode === 'pro' ? 'Export Pro PDF' : 'Export Standard PDF'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
