import { useCallback, useEffect, useSyncExternalStore } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __edunexDeferredPrompt?: BeforeInstallPromptEvent | null;
    __edunexInstalled?: boolean;
  }
}

export const PWA_DISMISS_STORAGE_KEY = 'edunex_pwa_install_dismissed_at';
export const PWA_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface PWAInstallSnapshot {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstallable: boolean;
  isInstalled: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isInIframe: boolean;
  isPromptDismissed: boolean;
  installing: boolean;
}

export function isInstallPromptDismissed(
  dismissedAtRaw: string | null | undefined,
  nowMs = Date.now(),
  cooldownMs = PWA_DISMISS_COOLDOWN_MS
): boolean {
  if (!dismissedAtRaw) return false;
  const dismissedAt = Number(dismissedAtRaw);
  if (!Number.isFinite(dismissedAt) || dismissedAt <= 0) return false;
  return nowMs - dismissedAt < cooldownMs;
}

export function shouldAutoShowInstallPopup(params: {
  isInstalled: boolean;
  isInstallable: boolean;
  isIOS: boolean;
  isPromptDismissed: boolean;
}): boolean {
  if (params.isInstalled || params.isPromptDismissed) return false;
  return params.isInstallable || params.isIOS;
}

export function consumeBufferedInstallState(win?: {
  __edunexDeferredPrompt?: BeforeInstallPromptEvent | null;
  __edunexInstalled?: boolean;
}): {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstallable: boolean;
  isInstalled: boolean;
} {
  if (!win) {
    return { deferredPrompt: null, isInstallable: false, isInstalled: false };
  }
  const bufferedPrompt = win.__edunexDeferredPrompt ?? null;
  const bufferedInstalled = Boolean(win.__edunexInstalled);
  win.__edunexDeferredPrompt = null;
  return {
    deferredPrompt: bufferedInstalled ? null : bufferedPrompt,
    isInstallable: !bufferedInstalled && Boolean(bufferedPrompt),
    isInstalled: bufferedInstalled,
  };
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const matchesDisplayMode =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: window-controls-overlay)').matches;
  const iosStandalone =
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  return Boolean(matchesDisplayMode || iosStandalone);
}

function detectInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function detectPlatform(): { isIOS: boolean; isAndroid: boolean } {
  if (typeof window === 'undefined') return { isIOS: false, isAndroid: false };
  const ua = window.navigator.userAgent.toLowerCase();
  const isIPadOS =
    window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1;
  return {
    isIOS: /iphone|ipad|ipod/.test(ua) || isIPadOS,
    isAndroid: /android/.test(ua),
  };
}

function readDismissedState(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return isInstallPromptDismissed(window.localStorage.getItem(PWA_DISMISS_STORAGE_KEY));
  } catch {
    return false;
  }
}

function writeDismissedTimestamp(nowMs = Date.now()): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PWA_DISMISS_STORAGE_KEY, String(nowMs));
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

const SERVER_SNAPSHOT: PWAInstallSnapshot = {
  deferredPrompt: null,
  isInstallable: false,
  isInstalled: false,
  isIOS: false,
  isAndroid: false,
  isInIframe: false,
  isPromptDismissed: false,
  installing: false,
};

let state: PWAInstallSnapshot = SERVER_SNAPSHOT;
let initialized = false;
const listeners = new Set<() => void>();

function emit(patch: Partial<PWAInstallSnapshot>): void {
  state = { ...state, ...patch };
  listeners.forEach((listener) => listener());
}

export function initPWAInstallListener(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  const { isIOS, isAndroid } = detectPlatform();
  const buffered = consumeBufferedInstallState(window);
  state = {
    deferredPrompt: buffered.deferredPrompt,
    isInstallable: buffered.isInstallable,
    isInstalled: detectStandalone() || buffered.isInstalled,
    isIOS,
    isAndroid,
    isInIframe: detectInIframe(),
    isPromptDismissed: readDismissedState(),
    installing: false,
  };

  const handleBeforeInstallPrompt = (e: Event) => {
    e.preventDefault();
    window.__edunexDeferredPrompt = null;
    emit({
      deferredPrompt: e as BeforeInstallPromptEvent,
      isInstallable: true,
      isInstalled: false,
    });
  };

  const handleAppInstalled = () => {
    window.__edunexDeferredPrompt = null;
    window.__edunexInstalled = true;
    emit({
      deferredPrompt: null,
      isInstallable: false,
      isInstalled: true,
      installing: false,
    });
  };

  const handleDisplayModeChange = () => {
    if (detectStandalone()) {
      emit({
        deferredPrompt: null,
        isInstallable: false,
        isInstalled: true,
        installing: false,
      });
    }
  };

  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
  window.addEventListener('appinstalled', handleAppInstalled);
  window.matchMedia?.('(display-mode: standalone)').addEventListener?.(
    'change',
    handleDisplayModeChange
  );
}

function subscribe(listener: () => void): () => void {
  if (!initialized) initPWAInstallListener();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PWAInstallSnapshot {
  if (!initialized && typeof window !== 'undefined') {
    initPWAInstallListener();
  }
  return state;
}

function getServerSnapshot(): PWAInstallSnapshot {
  return SERVER_SNAPSHOT;
}

export function dismissPWAInstallPrompt(): void {
  writeDismissedTimestamp();
  emit({ isPromptDismissed: true });
}

export async function triggerPWAInstall(): Promise<boolean> {
  const promptEvent = state.deferredPrompt;
  if (!promptEvent || state.installing) return false;
  emit({ installing: true });
  try {
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      emit({
        deferredPrompt: null,
        isInstallable: false,
        isInstalled: true,
        installing: false,
      });
      return true;
    }
    // Chromium invalidates a deferred prompt after userChoice resolves.
    emit({
      deferredPrompt: null,
      isInstallable: false,
      installing: false,
    });
    return false;
  } catch {
    emit({
      deferredPrompt: null,
      isInstallable: false,
      installing: false,
    });
    return false;
  }
}

export function usePWAInstall() {
  useEffect(() => {
    initPWAInstallListener();
  }, []);

  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  const install = useCallback(() => triggerPWAInstall(), []);
  const dismissPrompt = useCallback(() => dismissPWAInstallPrompt(), []);

  return {
    isInstallable: snapshot.isInstallable,
    isInstalled: snapshot.isInstalled,
    isIOS: snapshot.isIOS,
    isAndroid: snapshot.isAndroid,
    isInIframe: snapshot.isInIframe,
    isPromptDismissed: snapshot.isPromptDismissed,
    installing: snapshot.installing,
    install,
    dismissPrompt,
  };
}
