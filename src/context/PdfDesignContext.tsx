import React, { createContext, useCallback, useContext, useState } from 'react';
import {
  type PdfDesignSettings,
  loadPdfDesignSettings,
  savePdfDesignSettings,
} from '../types/pdfTheme';
import { PdfDesignerModal } from '../components/PdfDesignerModal';

interface OpenDesignerOptions {
  title?: string;
  instituteName?: string;
  onExport?: (settings: PdfDesignSettings) => void;
}

interface PdfDesignContextValue {
  settings: PdfDesignSettings;
  isProEnabled: boolean;
  proDesignActive: boolean;
  proDesignEnabled: boolean;
  openPdfDesigner: (options?: OpenDesignerOptions) => void;
  updateSettings: (next: PdfDesignSettings) => void;
}

const PdfDesignContext = createContext<PdfDesignContextValue>({
  settings: loadPdfDesignSettings(),
  isProEnabled: false,
  proDesignActive: false,
  proDesignEnabled: true,
  openPdfDesigner: () => {},
  updateSettings: () => {},
});

export const PdfDesignProvider: React.FC<{
  instituteName?: string;
  proDesignActive?: boolean;
  proDesignEnabled?: boolean;
  onOpenBilling?: () => void;
  children: React.ReactNode;
}> = ({
  instituteName,
  proDesignActive = false,
  proDesignEnabled = true,
  onOpenBilling,
  children,
}) => {
  const [settings, setSettings] = useState<PdfDesignSettings>(() => loadPdfDesignSettings());
  const [isOpen, setIsOpen] = useState(false);
  const [options, setOptions] = useState<OpenDesignerOptions>({});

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
        instituteName={options.instituteName || instituteName}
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
