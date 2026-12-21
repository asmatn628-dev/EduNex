import { useEffect, useRef } from 'react';

interface BackHandlerEntry {
  id: number;
  priority: number;
  onBack: () => void;
}

const handlers = new Map<number, BackHandlerEntry>();
let nextHandlerId = 1;
let listenerAttached = false;
let guardArmed = false;
let ignoringPop = 0;
let syncScheduled = false;

function scheduleGuardSync() {
  if (typeof window === 'undefined' || syncScheduled) return;
  syncScheduled = true;
  window.setTimeout(() => {
    syncScheduled = false;
    syncHistoryGuard();
  }, 0);
}

function syncHistoryGuard() {
  if (typeof window === 'undefined') return;
  if (ignoringPop > 0) return;

  if (handlers.size > 0 && !guardArmed) {
    try {
      window.history.pushState({ edunexBackGuard: true }, '', window.location.href);
      guardArmed = true;
    } catch {
      // Ignore restricted history environments
    }
  } else if (handlers.size === 0 && guardArmed) {
    const state = window.history.state as { edunexBackGuard?: boolean } | null;
    guardArmed = false;
    if (state?.edunexBackGuard) {
      ignoringPop += 1;
      try {
        window.history.back();
      } catch {
        ignoringPop = Math.max(0, ignoringPop - 1);
      }
    }
  }
}

function handlePopState() {
  if (ignoringPop > 0) {
    ignoringPop -= 1;
    scheduleGuardSync();
    return;
  }

  guardArmed = false;
  if (handlers.size === 0) return;

  let top: BackHandlerEntry | null = null;
  for (const entry of handlers.values()) {
    if (
      !top ||
      entry.priority > top.priority ||
      (entry.priority === top.priority && entry.id > top.id)
    ) {
      top = entry;
    }
  }

  if (top) {
    top.onBack();
  }
  scheduleGuardSync();
}

function ensureGlobalListener() {
  if (typeof window === 'undefined' || listenerAttached) return;
  window.addEventListener('popstate', handlePopState);
  listenerAttached = true;
}

/**
 * Registers an active back-navigation layer that intercepts browser/system Back (popstate)
 * in priority order before exiting the application.
 */
export function useSystemBack(
  enabled: boolean,
  onBack: () => void,
  priority = 0
): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    ensureGlobalListener();
    const id = nextHandlerId++;
    handlers.set(id, {
      id,
      priority,
      onBack: () => onBackRef.current(),
    });
    scheduleGuardSync();

    return () => {
      handlers.delete(id);
      scheduleGuardSync();
    };
  }, [enabled, priority]);
}
