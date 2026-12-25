import React, { useEffect, useState } from 'react';
import { Bell, Download, ExternalLink, Share, WifiOff, X } from 'lucide-react';
import { shouldAutoShowInstallPopup, usePWAInstall } from '../hooks/usePWAInstall';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';

export const PWAInstallPrompt: React.FC = () => {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isInIframe,
    isPromptDismissed,
    installing,
    install,
    dismissPrompt,
  } = usePWAInstall();

  const eligible = shouldAutoShowInstallPopup({
    isInstalled,
    isInstallable,
    isIOS,
    isPromptDismissed,
  });

  const [readyToShow, setReadyToShow] = useState(false);

  useEffect(() => {
    if (!eligible) {
      setReadyToShow(false);
      return;
    }
    // Show gently after browser signals installability (slightly longer delay on iOS Safari).
    const delayMs = isInstallable ? 500 : 1600;
    const timer = window.setTimeout(() => setReadyToShow(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [eligible, isInstallable]);

  const isVisible = eligible && readyToShow;
  const { mounted, panelClass } = useAnimatedPresence(isVisible, 150);

  useEffect(() => {
    if (!mounted || !isVisible) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        dismissPrompt();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mounted, isVisible, dismissPrompt]);

  if (!mounted) return null;

  const handleInstallClick = async () => {
    const accepted = await install();
    if (!accepted) {
      dismissPrompt();
    }
  };

  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-labelledby="pwa-popup-title"
      className={`fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] sm:inset-x-auto sm:right-5 sm:bottom-5 z-[48] sm:w-[376px] rounded-2xl border border-[#1B4332]/20 bg-[#FAF8F4] p-4 shadow-[0_20px_50px_-16px_rgba(20,46,34,0.34)] no-print ${panelClass}`}
    >
      <div className="flex items-start gap-3">
        <img
          src="/pwa-192x192.png"
          alt="EduNex"
          className="w-11 h-11 rounded-xl border border-[#E5DFD3] bg-white shrink-0 shadow-sm"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <h2
              id="pwa-popup-title"
              className="font-display text-base font-semibold text-[#142E22] leading-tight"
            >
              Install EduNex App
            </h2>
            <button
              type="button"
              onClick={dismissPrompt}
              aria-label="Dismiss install prompt"
              className="rounded-lg p-1.5 -m-1 text-[#526071] hover:bg-[#EFECE4] hover:text-[#1E293B] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <p className="mt-1 text-xs text-[#526071] leading-snug">
            {isInstallable
              ? 'Add to your home screen for faster access, offline sync, and instant alerts.'
              : 'Install EduNex on your iPhone or iPad for full-screen access and push alerts.'}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#334155]">
            <span className="inline-flex items-center gap-1">
              <WifiOff className="w-3.5 h-3.5 text-[#1B4332]" />
              Offline ready
            </span>
            <span className="inline-flex items-center gap-1">
              <Bell className="w-3.5 h-3.5 text-[#1B4332]" />
              Push alerts
            </span>
          </div>
        </div>
      </div>

      {isInIframe && !isInstallable && typeof window !== 'undefined' ? (
        <div className="mt-3 pt-3 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-[#526071]">
            Open in a full browser tab to install.
          </span>
          <div className="flex items-center gap-2 ml-auto">
            <a
              href={window.location.href}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-3 py-2 text-xs font-semibold min-h-[38px]"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Tab</span>
            </a>
            <button
              type="button"
              onClick={dismissPrompt}
              className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#526071] px-3 py-2 text-xs font-semibold min-h-[38px] cursor-pointer"
            >
              Not now
            </button>
          </div>
        </div>
      ) : isInstallable ? (
        <div className="mt-3 pt-3 border-t border-[#E5DFD3] flex items-center gap-2">
          <button
            type="button"
            disabled={installing}
            onClick={() => void handleInstallClick()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-3.5 py-2 text-xs font-semibold transition-colors min-h-[40px] disabled:opacity-60 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>{installing ? 'Opening...' : 'Install Now'}</span>
          </button>
          <button
            type="button"
            onClick={dismissPrompt}
            className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#526071] px-3.5 py-2 text-xs font-semibold transition-colors min-h-[40px] cursor-pointer"
          >
            Not now
          </button>
        </div>
      ) : (
        <div className="mt-3 rounded-xl border border-[#E5DFD3] bg-white p-3 text-xs text-[#334155] leading-relaxed">
          Tap <Share className="w-3.5 h-3.5 inline text-[#1B4332] mx-0.5" /> <strong>Share</strong> in Safari, then choose{' '}
          <strong>Add to Home Screen</strong>.
          <div className="mt-2.5 flex justify-end">
            <button
              type="button"
              onClick={dismissPrompt}
              className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-3.5 py-1.5 text-xs font-semibold transition-colors min-h-[34px] cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </aside>
  );
};
