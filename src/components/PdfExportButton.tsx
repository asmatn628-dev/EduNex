import React from 'react';
import { FileDown, Palette } from 'lucide-react';
import type { PdfDesignSettings } from '../types/pdfTheme';
import { usePdfDesign } from '../context/PdfDesignContext';

interface PdfExportButtonProps {
  label?: string;
  designerTitle: string;
  instituteName?: string;
  onExport: (designOverride?: PdfDesignSettings) => void;
  disabled?: boolean;
  compact?: boolean;
  className?: string;
}

/**
 * Split PDF export control:
 * - Main click exports immediately using the user's saved theme (Standard or Pro).
 * - Palette icon opens the optional Pro PDF Export Studio to redesign colors, layout & options.
 */
export const PdfExportButton: React.FC<PdfExportButtonProps> = ({
  label = 'Export PDF',
  designerTitle,
  instituteName,
  onExport,
  disabled = false,
  compact = false,
  className = '',
}) => {
  const { settings, isProEnabled, openPdfDesigner } = usePdfDesign();

  const heightCls = compact ? 'min-h-[36px] py-1.5' : 'min-h-[42px] py-2.5';

  return (
    <div
      className={`inline-flex items-stretch rounded-xl border border-[#E5DFD3] bg-white overflow-hidden shadow-xs ${
        disabled ? 'opacity-50 pointer-events-none' : ''
      } ${className}`}
    >
      <button
        type="button"
        disabled={disabled}
        onClick={() => onExport(settings)}
        className={`inline-flex items-center gap-1.5 px-3.5 ${heightCls} text-xs font-semibold text-[#1E293B] hover:bg-[#F3EFE6] whitespace-nowrap transition-colors`}
      >
        <FileDown className="w-3.5 h-3.5 text-[#1B4332]" />
        <span>{label}</span>
      </button>
      <button
        type="button"
        disabled={disabled}
        title="Customize PDF colors & layout (Optional Pro)"
        aria-label={`Customize ${designerTitle} PDF style`}
        onClick={() =>
          openPdfDesigner({
            title: designerTitle,
            instituteName,
            onExport: (active) => onExport(active),
          })
        }
        className={`inline-flex items-center gap-1.5 px-2.5 ${heightCls} border-l border-[#E5DFD3] text-[11px] font-semibold text-[#1B4332] hover:bg-[#F3EFE6] whitespace-nowrap transition-colors`}
      >
        {isProEnabled ? (
          <span className="inline-flex items-center -space-x-0.5" aria-hidden="true">
            <span
              className="w-2.5 h-2.5 rounded-full border border-white"
              style={{ backgroundColor: settings.primaryColor }}
            />
            <span
              className="w-2.5 h-2.5 rounded-full border border-white"
              style={{ backgroundColor: settings.secondaryColor }}
            />
            <span
              className="w-2.5 h-2.5 rounded-full border border-white"
              style={{ backgroundColor: settings.accentColor }}
            />
          </span>
        ) : (
          <Palette className="w-3.5 h-3.5 text-[#1B4332]" />
        )}
        <span className="hidden sm:inline">{isProEnabled ? 'Pro' : 'Style'}</span>
      </button>
    </div>
  );
};
