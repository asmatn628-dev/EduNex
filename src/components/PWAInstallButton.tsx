import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, MonitorSmartphone, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(showInstallGuide);
  useBodyScrollLock(mounted);
  useSystemBack(showInstallGuide, () => setShowInstallGuide(false), 65);

  useEffect(() => {
    if (!showInstallGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowInstallGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showInstallGuide]);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowInstallGuide(true);
  };

  const modalContent =
    mounted && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-title"
            className={`fixed inset-0 z-50 flex items-start sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4 overflow-y-auto no-print ${backdropClass}`}
            onClick={() => setShowInstallGuide(false)}
          >
            <div
              className={`w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] p-6 shadow-xl my-auto ${panelClass}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <MonitorSmartphone className="w-5 h-5 text-[#1B4332] shrink-0" />
                  <h3
                    id="pwa-install-title"
                    className="font-display text-lg font-semibold text-[#1E293B]"
                  >
                    {isIOS ? 'Install on iPhone or iPad' : 'Install EduNex App (PWA)'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowInstallGuide(false)}
                  className="rounded-lg p-2 text-[#526071] hover:bg-[#F3EFE6] shrink-0"
                  aria-label="Close install guide"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isIOS ? (
                <ol className="mt-3 space-y-2 text-sm leading-relaxed text-[#526071] list-decimal pl-5">
                  <li>
                    Tap the <strong>Share</strong> icon in the Safari toolbar.
                  </li>
                  <li>
                    Scroll down and tap <strong>Add to Home Screen</strong>.
                  </li>
                  <li>
                    Tap <strong>Add</strong> to launch directly as a standalone app.
                  </li>
                </ol>
              ) : (
                <ol className="mt-3 space-y-2 text-sm leading-relaxed text-[#526071] list-decimal pl-5">
                  <li>
                    Open the app in Chrome, Edge, or Android browser over HTTPS.
                  </li>
                  <li>
                    Click the <strong>Install</strong> icon in the address bar or open browser menu →{' '}
                    <strong>Install app / Add to Home Screen</strong>.
                  </li>
                  <li>
                    Works offline with automatic sync when reconnected.
                  </li>
                </ol>
              )}

              <button
                type="button"
                onClick={() => setShowInstallGuide(false)}
                className="mt-5 w-full rounded-lg bg-[#1B4332] py-2.5 text-sm font-semibold text-[#FAF8F4] hover:bg-[#2D6A4F] transition-colors"
              >
                Got it
              </button>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={
          isInstallable
            ? 'inline-flex items-center justify-center gap-2 rounded-lg bg-[#1B4332] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#2D6A4F] transition-colors whitespace-nowrap shrink-0 min-h-[40px]'
            : 'inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#F3EFE6] transition-colors whitespace-nowrap shrink-0 min-h-[40px]'
        }
      >
        {isIOS ? <Smartphone className="w-4 h-4 text-[#1B4332]" /> : <Download className="w-4 h-4 text-current" />}
        <span>{compact ? 'Install' : isIOS ? 'Install on iOS' : 'Install App'}</span>
      </button>

      {modalContent}
    </>
  );
};
