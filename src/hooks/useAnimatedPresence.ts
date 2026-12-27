import { useEffect, useState } from 'react';
import {
  getPopupPresenceClasses,
  MOTION_TIMINGS,
  type PopupPresenceVariant,
} from '../utils/motion';

export function useAnimatedPresence(
  open: boolean,
  exitDurationMs: number = MOTION_TIMINGS.popupExitMs,
  variant: PopupPresenceVariant = 'popup'
) {
  const [mounted, setMounted] = useState(open);
  const [state, setState] = useState<'enter' | 'exit'>(open ? 'enter' : 'exit');

  useEffect(() => {
    if (open) {
      setMounted(true);
      setState('enter');
      return;
    }

    if (!mounted) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      setMounted(false);
      return;
    }

    setState('exit');
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, exitDurationMs);

    return () => window.clearTimeout(timer);
  }, [open, mounted, exitDurationMs]);

  const effectiveMounted = open || mounted;
  const effectiveState = open ? 'enter' : state;
  const { backdropClass, panelClass } = getPopupPresenceClasses(
    effectiveState,
    variant
  );

  return {
    mounted: effectiveMounted,
    state: effectiveState,
    backdropClass,
    panelClass,
  };
}

let activeScrollLocks = 0;
let savedBodyOverflow = '';

export function useBodyScrollLock(locked: boolean) {
  useEffect(() => {
    if (!locked || typeof document === 'undefined') return;
    if (activeScrollLocks === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    activeScrollLocks += 1;

    return () => {
      activeScrollLocks = Math.max(0, activeScrollLocks - 1);
      if (activeScrollLocks === 0) {
        document.body.style.overflow = savedBodyOverflow;
      }
    };
  }, [locked]);
}
