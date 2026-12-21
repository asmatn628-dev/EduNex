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
let ignoreClearTimer: number | null = null;
let syncScheduled = false;

function findTopHandler(minPriority = -Infinity): BackHandlerEntry | null {
  let top: BackHandlerEntry | null = null;
  for (const entry of handlers.values()) {
    if (entry.priority < minPriority) continue;
    if (
      !top ||
      entry.priority > top.priority ||
      (entry.priority === top.priority && entry.id > top.id)
    ) {
      top = entry;
    }
  }
  return top;
}

function scheduleGuardSync() {
  if (typeof window === 'undefined' || syncScheduled) return;
  syncScheduled = true;
  window.setTimeout(() => {
    syncScheduled = false;
    syncHistoryGuard();
  }, 0);
}

function clearIgnoreTimer() {
  if (ignoreClearTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(ignoreClearTimer);
    ignoreClearTimer = null;
  }
}

function syncHistoryGuard() {
  if (typeof window === 'undefined') return;
  if (ignoringPop > 0) return;

  const state = window.history.state as { edunexBackGuard?: boolean } | null;
  const actuallyOnGuard = Boolean(state?.edunexBackGuard);
  if (guardArmed && !actuallyOnGuard) {
    guardArmed = false;
  }

  if (handlers.size > 0 && !guardArmed) {
    try {
      window.history.pushState({ edunexBackGuard: true }, '', window.location.href);
      guardArmed = true;
    } catch {
      // Ignore restricted history environments
    }
  } else if (handlers.size === 0 && guardArmed) {
    guardArmed = false;
    if (actuallyOnGuard) {
      ignoringPop += 1;
      clearIgnoreTimer();
      ignoreClearTimer = window.setTimeout(() => {
        ignoringPop = 0;
        ignoreClearTimer = null;
        if (handlers.size > 0) scheduleGuardSync();
      }, 200);
      try {
        window.history.back();
      } catch {
        ignoringPop = Math.max(0, ignoringPop - 1);
        clearIgnoreTimer();
      }
    }
  }
}

function handlePopState() {
  if (ignoringPop > 0) {
    ignoringPop = Math.max(0, ignoringPop - 1);
    if (ignoringPop === 0) clearIgnoreTimer();
    scheduleGuardSync();
    return;
  }

  guardArmed = false;
  const top = findTopHandler();
  if (!top) return;

  // Re-arm immediately before state settles so rapid back presses keep
  // closing stacked pop-ups instead of leaving the current page.
  if (handlers.size > 1) {
    try {
      window.history.pushState({ edunexBackGuard: true }, '', window.location.href);
      guardArmed = true;
    } catch {
      // Ignore restricted history environments
    }
  }

  top.onBack();
  scheduleGuardSync();
}

function handleEscapeKey(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  // Only close overlay/pop-up layers (priority >= 50) on Escape
  const top = findTopHandler(50);
  if (top) {
    e.preventDefault();
    e.stopPropagation();
    top.onBack();
  }
}

function ensureGlobalListener() {
  if (typeof window === 'undefined' || listenerAttached) return;
  window.addEventListener('popstate', handlePopState);
  window.addEventListener('keydown', handleEscapeKey);
  listenerAttached = true;
}

/**
 * Manually invokes the single highest-priority active back handler
 * (for example, from an in-app Back button or Escape key).
 */
export function dispatchTopSystemBack(minPriority = -Infinity): boolean {
  const top = findTopHandler(minPriority);
  if (!top) return false;
  top.onBack();
  scheduleGuardSync();
  return true;
}

/**
 * Registers an active back-navigation layer that intercepts browser/system Back (popstate)
 * and Escape (for priority >= 50 pop-ups) strictly in LIFO priority order:
 *
 *  10: Top-level page/tab history
 *  20: Module sub-tab history
 *  30: Class drilldown
 *  40: Section roster drilldown
 *  48: Floating popovers
 *  50: Mobile navigation drawer
 *  52: Person overview drawer
 *  55: Command palette / voluntary password modal
 *  60: Add / Edit form modals
 *  65: Quick-add entity modal / PWA guide
 *  68: PDF designer modal
 *  75: Confirmation save/delete modal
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
