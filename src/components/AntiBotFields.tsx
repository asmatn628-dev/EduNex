import React, { useEffect, useRef } from 'react';

declare global {
  interface Window {
    turnstile?: {
      render: (
        el: HTMLElement,
        opts: {
          sitekey: string;
          theme?: 'auto' | 'light' | 'dark';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        },
      ) => string;
      reset?: (widgetId?: string) => void;
      remove?: (widgetId?: string) => void;
    };
  }
}

const TURNSTILE_SCRIPT_ID = 'cf-turnstile-script';
const TURNSTILE_SITE_KEY =
  (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() || '';

function ensureTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.turnstile) return Promise.resolve();
  return new Promise((resolve) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => resolve(), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => resolve();
    document.head.appendChild(script);
  });
}

interface AntiBotFieldsProps {
  honeypot: string;
  onHoneypotChange: (value: string) => void;
  onTurnstileToken?: (token: string) => void;
  resetNonce?: number;
  fieldId?: string;
}

export const AntiBotFields: React.FC<AntiBotFieldsProps> = ({
  honeypot,
  onHoneypotChange,
  onTurnstileToken,
  resetNonce = 0,
  fieldId = 'company-website-field',
}) => {
  const widgetRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTurnstileTokenRef = useRef(onTurnstileToken);
  onTurnstileTokenRef.current = onTurnstileToken;
  const hasTurnstileHandler = Boolean(onTurnstileToken);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !hasTurnstileHandler) return;
    let cancelled = false;
    void ensureTurnstileScript().then(() => {
      if (cancelled || !widgetRef.current || !window.turnstile) return;
      if (widgetIdRef.current && window.turnstile.remove) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup errors
        }
        widgetIdRef.current = null;
      }
      widgetIdRef.current = window.turnstile.render(widgetRef.current, {
        sitekey: TURNSTILE_SITE_KEY,
        theme: 'auto',
        callback: (token) => onTurnstileTokenRef.current?.(token),
        'expired-callback': () => onTurnstileTokenRef.current?.(''),
        'error-callback': () => onTurnstileTokenRef.current?.(''),
      });
    });

    return () => {
      cancelled = true;
      if (widgetIdRef.current && window.turnstile?.remove) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [hasTurnstileHandler]);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || !resetNonce || !widgetIdRef.current) return;
    if (window.turnstile?.reset) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // ignore reset errors
      }
    }
  }, [resetNonce]);

  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-[9999px] h-px w-px overflow-hidden opacity-0"
      >
        <label htmlFor={fieldId}>Website</label>
        <input
          id={fieldId}
          name="website"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={honeypot}
          onChange={(e) => onHoneypotChange(e.target.value)}
        />
      </div>
      {TURNSTILE_SITE_KEY && onTurnstileToken ? (
        <div className="my-2 flex justify-center">
          <div ref={widgetRef} />
        </div>
      ) : null}
    </>
  );
};
