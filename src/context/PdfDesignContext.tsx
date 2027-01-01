import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { Institute } from '../types/school';
import {
  type PdfDesignSettings,
  loadPdfDesignSettings,
  savePdfDesignSettings,
} from '../types/pdfTheme';
import { PdfDesignerModal } from '../components/PdfDesignerModal';
import {
  resolveInstituteLogoDataUrl,
  setCachedInstituteLogoDataUrl,
} from '../services/pdfGenerator';

interface OpenDesignerOptions {
  title?: string;
  instituteName?: string;
  logoDataUrl?: string | null;
  onExport?: (settings: PdfDesignSettings) => void;
}

interface PdfDesignContextValue {
  settings: PdfDesignSettings;
  isProEnabled: boolean;
  proDesignActive: boolean;
  proDesignEnabled: boolean;
  logoDataUrl: string | null;
  setLogoPreview: (dataUrl: string | null) => void;
  openPdfDesigner: (options?: OpenDesignerOptions) => void;
  updateSettings: (next: PdfDesignSettings) => void;
}

const PdfDesignContext = createContext<PdfDesignContextValue>({
  settings: loadPdfDesignSettings(),
  isProEnabled: false,
  proDesignActive: false,
  proDesignEnabled: true,
  logoDataUrl: null,
  setLogoPreview: () => {},
  openPdfDesigner: () => {},
  updateSettings: () => {},
});

export const PdfDesignProvider: React.FC<{
  instituteName?: string;
  institute?: Pick<Institute, 'id' | 'name' | 'logoUrl' | 'logoKey' | 'code' | 'phone'> | null;
  token?: string | null;
  proDesignActive?: boolean;
  proDesignEnabled?: boolean;
  onOpenBilling?: () => void;
  children: React.ReactNode;
}> = ({
  instituteName,
  institute,
  token,
  proDesignActive = false,
  proDesignEnabled = true,
  onOpenBilling,
  children,
}) => {
  const [settings, setSettings] = useState<PdfDesignSettings>(() => loadPdfDesignSettings());
  const [isOpen, setIsOpen] = useState(false);
  const [options, setOptions] = useState<OpenDesignerOptions>({});
  const [logoDataUrl, setLogoDataUrl] = useState<string | null>(null);

  const instId = institute?.id || '';
  const instLogoKey = institute?.logoKey || '';
  const instLogoUrl = institute?.logoUrl || '';

  useEffect(() => {
    let active = true;
    if (!instId && !instLogoKey && !instLogoUrl) {
      setLogoDataUrl(null);
      return;
    }
    void resolveInstituteLogoDataUrl(
      { logoKey: instLogoKey || undefined, logoUrl: instLogoUrl || undefined },
      token || undefined,
      null
    ).then((resolved) => {
      if (!active) return;
      setLogoDataUrl(resolved);
      if (instId) {
        setCachedInstituteLogoDataUrl(instId, resolved);
      }
    });
    return () => {
      active = false;
    };
  }, [instId, instLogoKey, instLogoUrl, token]);

  const setLogoPreview = useCallback(
    (dataUrl: string | null) => {
      setLogoDataUrl(dataUrl);
      if (instId) {
        setCachedInstituteLogoDataUrl(instId, dataUrl);
      }
    },
    [instId]
  );

  const updateSettings = useCallback((next: PdfDesignSettings) => {
    const saved = savePdfDesignSettings(next);
    setSettings(saved);
  }, []);

  const openPdfDesigner = useCallback((opts?: OpenDesignerOptions) => {
    setOptions(opts || {});
    setIsOpen(true);
  }, []);

  return (
    <PdfDesignContext.Provider
      value={{
        settings,
        isProEnabled: proDesignEnabled && proDesignActive && settings.mode === 'pro',
        proDesignActive,
        proDesignEnabled,
        logoDataUrl,
        setLogoPreview,
        openPdfDesigner,
        updateSettings,
      }}
    >
      {children}
      <PdfDesignerModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        settings={settings}
        onSaveSettings={updateSettings}
        contextTitle={options.title}
        instituteName={options.instituteName || institute?.name || instituteName}
        logoDataUrl={options.logoDataUrl !== undefined ? options.logoDataUrl : logoDataUrl}
        proDesignActive={proDesignActive}
        proDesignEnabled={proDesignEnabled}
        onOpenBilling={onOpenBilling}
        onExportNow={options.onExport}
      />
    </PdfDesignContext.Provider>
  );
};

export function usePdfDesign(): PdfDesignContextValue {
  return useContext(PdfDesignContext);
}
