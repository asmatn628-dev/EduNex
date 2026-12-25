import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, ExternalLink, MonitorSmartphone, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

interface PWAInstallButtonProps {
  compact?: boolean;
  iconOnly?: boolean;
  hideWhenUnavailable?: boolean;
  variant?: 'default' | 'hero' | 'hero-secondary';
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  iconOnly = false,
  hideWhenUnavailable = false,
  variant = 'default',
  className = '',
}) => {
  const { isInstallable, isInstalled, isIOS, isAndroid, isInIframe, installing, install } =
    usePWAInstall();
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const { mounted, backdropClass, panelClass } = useAnimatedPresence(showInstallGuide);
  useBodyScrollLock(mounted);
  useSystemBack(showInstallGuide, () => setShowInstallGuide(false), 65);

  useEffect(() => {
    if (!showInstallGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowInstallGuide(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showInstallGuide]);

  if (isInstalled) {
    return null;
  }

  if (hideWhenUnavailable && !isInstallable && !isIOS) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) return;
    }
    setShowInstallGuide(true);
  };

  const label = compact ? 'Install' : isIOS ? 'Install on iOS' : 'Install App';
  const ariaLabel = isInstallable
    ? 'Install EduNex App'
    : isIOS
      ? 'How to install EduNex on iPhone or iPad'
      : 'Install EduNex App';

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
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src="/pwa-192x192.png"
                    alt="EduNex icon"
                    className="w-11 h-11 rounded-xl border border-[#E5DFD3] shrink-0"
                  />
                  <div>
                    <h3
                      id="pwa-install-title"
                      className="font-display text-lg font-semibold text-[#142E22] leading-tight"
                    >
                      {isIOS ? 'Install on iPhone or iPad' : 'Install EduNex App'}
                    </h3>
                    <p className="text-xs text-[#526071] mt-0.5">
                      Fast home-screen launch · Offline access · Push alerts
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowInstallGuide(false)}
                  className="rounded-lg p-2 text-[#526071] hover:bg-[#F3EFE6] shrink-0 cursor-pointer"
                  aria-label="Close install guide"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isIOS ? (
                <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#334155]">
                  <li className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white p-3">
                    <span className="font-mono text-xs font-semibold text-[#1B4332] bg-[#E8EFEA] rounded-md px-2 py-0.5 shrink-0">
                      1
                    </span>
                    <span className="inline-flex flex-wrap items-center gap-1">
                      Tap the <strong>Share</strong> icon <Share className="w-3.5 h-3.5 inline text-[#1B4332]" /> in Safari&apos;s toolbar.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white p-3">
                    <span className="font-mono text-xs font-semibold text-[#1B4332] bg-[#E8EFEA] rounded-md px-2 py-0.5 shrink-0">
                      2
                    </span>
                    <span>
                      Scroll down and tap <strong>Add to Home Screen</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white p-3">
                    <span className="font-mono text-xs font-semibold text-[#1B4332] bg-[#E8EFEA] rounded-md px-2 py-0.5 shrink-0">
                      3
                    </span>
                    <span>
                      Tap <strong>Add</strong> to launch EduNex like a native app.
                    </span>
                  </li>
                </ol>
              ) : (
                <ol className="mt-4 space-y-2.5 text-sm leading-relaxed text-[#334155]">
                  <li className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white p-3">
                    <span className="font-mono text-xs font-semibold text-[#1B4332] bg-[#E8EFEA] rounded-md px-2 py-0.5 shrink-0">
                      1
                    </span>
                    <span>
                      {isAndroid
                        ? 'Open the Chrome/Edge menu (⋮) in the top-right corner.'
                        : 'Click the Install icon in the address bar or open your browser menu (⋮).'}
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white p-3">
                    <span className="font-mono text-xs font-semibold text-[#1B4332] bg-[#E8EFEA] rounded-md px-2 py-0.5 shrink-0">
                      2
                    </span>
                    <span>
                      Tap <strong>Install app</strong> or <strong>Add to Home Screen</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5 rounded-xl border border-[#E5DFD3] bg-white p-3">
                    <CheckCircle2 className="w-4 h-4 text-[#1B4332] shrink-0 mt-0.5" />
                    <span>
                      Works offline with automatic sync and instant notification alerts.
                    </span>
                  </li>
                </ol>
              )}

              {isInIframe && !isInstallable && typeof window !== 'undefined' && (
                <div className="mt-4 rounded-xl border border-[#1B4332]/20 bg-white p-3 text-xs text-[#334155] flex flex-wrap items-center justify-between gap-2.5">
                  <span>Browsers disable app installation inside embedded frames.</span>
                  <a
                    href={window.location.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4] shrink-0"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open in Browser Tab</span>
                  </a>
                </div>
              )}

              <div className="mt-5 flex items-center gap-2.5">
                {isInstallable && (
                  <button
                    type="button"
                    disabled={installing}
                    onClick={() => void handleClick()}
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] py-2.5 px-4 text-sm font-semibold text-[#FAF8F4] hover:bg-[#2D6A4F] transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>{installing ? 'Opening...' : 'Install Now'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowInstallGuide(false)}
                  className={`${
                    isInstallable
                      ? 'rounded-xl border border-[#E5DFD3] bg-white px-4 py-2.5 text-sm font-semibold text-[#1E293B] hover:bg-[#F3EFE6]'
                      : 'w-full rounded-xl bg-[#1B4332] py-2.5 text-sm font-semibold text-[#FAF8F4] hover:bg-[#2D6A4F]'
                  } transition-colors cursor-pointer`}
                >
                  {isInstallable ? 'Close' : 'Got it'}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  const baseClass =
    variant === 'hero'
      ? isInstallable
        ? 'inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-5 py-3.5 text-sm font-semibold depth-button-3d min-h-[48px] whitespace-nowrap cursor-pointer'
        : 'inline-flex items-center justify-center gap-2 rounded-xl border border-[#1B4332]/25 bg-white/95 backdrop-blur-md hover:bg-[#F3EFE6] text-[#1B4332] px-5 py-3.5 text-sm font-semibold depth-shadow-card min-h-[48px] whitespace-nowrap cursor-pointer'
      : variant === 'hero-secondary'
        ? 'inline-flex items-center justify-center gap-2 rounded-xl border border-[#1B4332]/25 bg-white/90 backdrop-blur-md hover:bg-[#F3EFE6] text-[#1B4332] px-5 py-3.5 text-sm font-semibold min-h-[48px] whitespace-nowrap transition-colors cursor-pointer'
        : iconOnly
        ? isInstallable
          ? 'inline-flex items-center justify-center rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] w-9 h-9 min-h-[38px] min-w-[38px] transition-colors shrink-0 cursor-pointer'
          : 'inline-flex items-center justify-center rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#1B4332] w-9 h-9 min-h-[38px] min-w-[38px] transition-colors shrink-0 cursor-pointer'
        : isInstallable
          ? 'inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] hover:bg-[#2D6A4F] transition-colors whitespace-nowrap shrink-0 min-h-[38px] shadow-sm cursor-pointer'
          : 'inline-flex items-center justify-center gap-2 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] hover:bg-[#F3EFE6] transition-colors whitespace-nowrap shrink-0 min-h-[38px] cursor-pointer';

  const Icon = isIOS ? Smartphone : isInstallable ? Download : MonitorSmartphone;

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={installing}
        aria-label={ariaLabel}
        title={ariaLabel}
        className={`${baseClass} disabled:opacity-70 ${className}`.trim()}
      >
        <Icon
          className={`w-4 h-4 shrink-0 ${
            isInstallable && variant !== 'hero-secondary' ? 'text-current' : 'text-[#1B4332]'
          }`}
        />
        {!iconOnly && <span>{installing ? 'Opening...' : label}</span>}
      </button>

      {modalContent}
    </>
  );
};
