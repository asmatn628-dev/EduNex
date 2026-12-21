import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, FileDown, Palette, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  DEFAULT_PDF_DESIGN,
  PDF_BORDER_OPTIONS,
  PDF_COLOR_PALETTES,
  PDF_FONT_OPTIONS,
  PDF_LAYOUT_OPTIONS,
  type PdfDesignSettings,
  applyPaletteToSettings,
  normalizeHex,
} from '../types/pdfTheme';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

interface PdfDesignerModalProps {
  isOpen: boolean;
  onClose: () => void;
  settings: PdfDesignSettings;
  onSaveSettings: (next: PdfDesignSettings) => void;
  contextTitle?: string;
  instituteName?: string;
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
  onExportNow,
}) => {
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(isOpen, 180);
  useBodyScrollLock(isOpen);
  useSystemBack(isOpen, onClose, 68);

  const [draft, setDraft] = useState<PdfDesignSettings>(settings);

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
            multiColorRibbon: false,
            showCornerShapes: false,
            showWatermark: false,
            headerBadgeText: '',
            customHeaderTagline: '',
            customFooterText: '',
          },
    [draft]
  );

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

  const handleSave = () => {
    onSaveSettings(draft);
    onClose();
  };

  const handleExport = () => {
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
                    draft.mode === 'standard'
                      ? 'bg-white text-[#1E293B] shadow-sm'
                      : 'text-[#526071]'
                  }`}
                >
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, mode: 'pro' }))}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                    draft.mode === 'pro'
                      ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                      : 'text-[#526071]'
                  }`}
                >
                  <Sparkles className="w-3 h-3" />
                  <span>Pro Design</span>
                </button>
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

            {/* Toggles */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
              {(
                [
                  { key: 'multiColorRibbon', label: 'Multi-Color Ribbon' },
                  { key: 'showCornerShapes', label: 'Accent Shapes' },
                  { key: 'stripedRows', label: 'Striped Table Rows' },
                  { key: 'showSignatures', label: 'Signature Lines' },
                  { key: 'showHeaderDate', label: 'Issue Date' },
                  { key: 'showPageNumbers', label: 'Page Numbers' },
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
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#1E293B]">Live PDF Preview</span>
              <span className="text-[11px] font-medium text-[#526071]">
                {draft.mode === 'pro' ? 'Pro Design Active' : 'Standard Free Layout'}
              </span>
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

              {/* Header Preview */}
              {effective.layout === 'minimal' && effective.mode === 'pro' ? (
                <div className="p-4 bg-white">
                  {effective.multiColorRibbon && (
                    <div className="flex h-1 w-full rounded overflow-hidden mb-2.5">
                      <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                    </div>
                  )}
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold" style={{ color: effective.primaryColor }}>
                        {instituteName}
                      </div>
                      <div className="text-[10px] text-[#526071] mt-0.5">
                        {effective.customHeaderTagline || contextTitle || 'Academic & Ledger Report'}
                      </div>
                    </div>
                    {effective.headerBadgeText.trim() && (
                      <span
                        className="rounded-full px-2 py-0.5 text-[8px] font-bold uppercase text-white"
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
              ) : effective.layout === 'modern-split' && effective.mode === 'pro' ? (
                <div>
                  <div className="flex min-h-[70px]">
                    <div
                      className="flex-[2.2] p-3.5"
                      style={{
                        backgroundColor: effective.primaryColor,
                        color: effective.headerTextColor,
                      }}
                    >
                      <div className="text-sm font-bold leading-tight">{instituteName}</div>
                      <div className="text-[10px] opacity-85 mt-1">
                        {effective.customHeaderTagline || contextTitle || 'Academic Report'}
                      </div>
                    </div>
                    <div className="w-1.5" style={{ backgroundColor: effective.accentColor }} />
                    <div
                      className="flex-1 p-3 text-right flex flex-col justify-center"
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
                      effective.layout === 'bold-ribbon' && effective.mode === 'pro'
                        ? 'pb-6'
                        : ''
                    }`}
                    style={{
                      backgroundColor: effective.primaryColor,
                      color: effective.headerTextColor,
                      borderLeft:
                        effective.mode === 'pro' && effective.layout === 'executive'
                          ? `6px solid ${effective.accentColor}`
                          : undefined,
                    }}
                  >
                    {effective.mode === 'pro' && effective.showCornerShapes && (
                      <div
                        className="absolute -right-6 -top-6 w-20 h-20 rounded-full opacity-75"
                        style={{ backgroundColor: effective.secondaryColor }}
                      />
                    )}
                    {effective.mode === 'pro' && effective.showCornerShapes && (
                      <div
                        className="absolute -right-2 top-8 w-10 h-10 rounded-full opacity-80"
                        style={{ backgroundColor: effective.accentColor }}
                      />
                    )}
                    <div className="relative flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold leading-tight">{instituteName}</div>
                        <div className="text-[10px] opacity-85 mt-1">
                          {effective.customHeaderTagline || contextTitle || 'Academic & Ledger Report'}
                        </div>
                      </div>
                      {effective.mode === 'pro' && effective.headerBadgeText.trim() && (
                        <span
                          className="rounded-full px-2 py-0.5 text-[8px] font-bold uppercase text-white shrink-0"
                          style={{ backgroundColor: effective.accentColor }}
                        >
                          {effective.headerBadgeText}
                        </span>
                      )}
                    </div>
                  </div>
                  {effective.mode === 'pro' && effective.multiColorRibbon && (
                    <div className="flex h-1.5 w-full">
                      <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                      <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                    </div>
                  )}
                </div>
              )}

              {/* Preview Body */}
              <div className="p-4 flex-1 space-y-3 relative">
                {effective.mode === 'pro' && (
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { label: 'Total', value: 'Rs 24k', color: effective.primaryColor },
                      { label: 'Paid', value: 'Rs 18k', color: effective.secondaryColor },
                      { label: 'Due', value: 'Rs 6k', color: effective.accentColor },
                    ].map((card) => (
                      <div
                        key={card.label}
                        className="rounded-md overflow-hidden border border-[#E5DFD3]"
                        style={{ backgroundColor: effective.tintColor }}
                      >
                        <div className="h-1" style={{ backgroundColor: card.color }} />
                        <div className="px-2 py-1.5">
                          <div className="text-[8px] uppercase text-[#526071]">{card.label}</div>
                          <div className="text-[11px] font-bold" style={{ color: card.color }}>
                            {card.value}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Sample Table */}
                <div
                  className="rounded-md overflow-hidden text-[9px]"
                  style={{
                    border:
                      effective.borderStyle === 'none' && effective.mode === 'pro'
                        ? 'none'
                        : '1px solid #CBD5E1',
                  }}
                >
                  <div
                    className="grid grid-cols-4 font-bold px-2 py-1.5"
                    style={{
                      backgroundColor: effective.primaryColor,
                      color: effective.headerTextColor,
                    }}
                  >
                    <span>Item</span>
                    <span>Class</span>
                    <span>Amount</span>
                    <span>Status</span>
                  </div>
                  {[
                    ['Ali Hassan', 'Grade 10-A', 'Rs 3,500', 'PAID'],
                    ['Sara Khan', 'Grade 10-A', 'Rs 3,500', 'PARTIAL'],
                    ['Zain Ahmed', 'Grade 9-B', 'Rs 3,000', 'PAID'],
                  ].map((row, i) => (
                    <div
                      key={row[0]}
                      className="grid grid-cols-4 px-2 py-1.5 text-[#1E293B]"
                      style={{
                        backgroundColor:
                          effective.stripedRows && i % 2 === 1 ? effective.tintColor : '#FFFFFF',
                        borderTop:
                          effective.borderStyle === 'none' && effective.mode === 'pro'
                            ? 'none'
                            : '1px solid #E2E8F0',
                      }}
                    >
                      <span className="truncate">{row[0]}</span>
                      <span className="truncate">{row[1]}</span>
                      <span className="font-semibold">{row[2]}</span>
                      <span style={{ color: effective.secondaryColor }} className="font-bold">
                        {row[3]}
                      </span>
                    </div>
                  ))}
                </div>

                {effective.showSignatures && (
                  <div className="flex justify-between pt-6 text-[8px] text-[#526071]">
                    <div className="border-t border-[#94A3B8] pt-1 w-24">Prepared By</div>
                    <div className="border-t border-[#94A3B8] pt-1 w-24 text-right">Principal</div>
                  </div>
                )}
              </div>

              {/* Footer */}
              <div className="px-4 pb-3">
                {effective.mode === 'pro' && effective.multiColorRibbon && (
                  <div className="flex h-0.5 w-full mb-1.5">
                    <span className="flex-1" style={{ backgroundColor: effective.primaryColor }} />
                    <span className="flex-1" style={{ backgroundColor: effective.secondaryColor }} />
                    <span className="flex-1" style={{ backgroundColor: effective.accentColor }} />
                  </div>
                )}
                <div className="flex items-center justify-between text-[8px] text-[#526071]">
                  <span className="truncate">
                    {effective.customFooterText || `${instituteName} · Verified Document`}
                  </span>
                  {effective.showPageNumbers && <span>Page 1 of 1</span>}
                </div>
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
            <button
              type="button"
              onClick={handleSave}
              className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-4 py-2 text-xs font-semibold text-[#1E293B]"
            >
              Save Default
            </button>
            {onExportNow && (
              <button
                type="button"
                onClick={handleExport}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
              >
                <FileDown className="w-3.5 h-3.5" />
                <span>{draft.mode === 'pro' ? 'Export Pro PDF' : 'Export Standard PDF'}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
};
