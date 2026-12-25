import { useEffect, useState } from 'react';

export function useAnimatedPresence(
  open: boolean,
  exitDurationMs = 150,
  variant: 'popup' | 'command' = 'popup'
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

  const panelEnter = variant === 'command' ? 'animate-command-in' : 'animate-popup-in';
  const panelExit = variant === 'command' ? 'animate-command-out' : 'animate-popup-out';

  return {
    mounted: effectiveMounted,
    state: effectiveState,
    backdropClass:
      effectiveState === 'enter' ? 'animate-popup-backdrop-in' : 'animate-popup-backdrop-out',
    panelClass: effectiveState === 'enter' ? panelEnter : panelExit,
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
