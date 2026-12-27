/**
 * Unified GPU-composited animation tokens & class helpers for EduNex.
 * Three shared channels keep transitions fast (<= 150ms) and consistent:
 *  - Page transitions (route / full-view changes)
 *  - Tab transitions (sidebar modules & inline sub-tabs)
 *  - Pop-up transitions (modals, drawers, popovers, command palette, toasts)
 */

export const MOTION_TIMINGS = {
  pageEnterMs: 150,
  tabEnterMs: 120,
  popupEnterMs: 135,
  popupBackdropEnterMs: 110,
  popupExitMs: 100,
  navIndicatorMs: 110,
  interactionMs: 120,
} as const;

export const MOTION_EASING = {
  out: 'cubic-bezier(0.22, 1, 0.36, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
} as const;

export const MOTION_CLASS = {
  pageEnter: 'edunex-page-enter',
  tabEnter: 'edunex-tab-enter',
  tabIndicator: 'animate-nav-indicator',
  popupBackdropEnter: 'animate-popup-backdrop-in',
  popupBackdropExit: 'animate-popup-backdrop-out',
  popupEnter: 'animate-popup-in',
  popupExit: 'animate-popup-out',
  commandEnter: 'animate-command-in',
  commandExit: 'animate-command-out',
} as const;

export type PopupPresenceVariant = 'popup' | 'command';
export type PopupPresenceState = 'enter' | 'exit';

export function getPopupPresenceClasses(
  state: PopupPresenceState,
  variant: PopupPresenceVariant = 'popup'
): { backdropClass: string; panelClass: string } {
  const backdropClass =
    state === 'enter'
      ? MOTION_CLASS.popupBackdropEnter
      : MOTION_CLASS.popupBackdropExit;

  if (variant === 'command') {
    return {
      backdropClass,
      panelClass:
        state === 'enter' ? MOTION_CLASS.commandEnter : MOTION_CLASS.commandExit,
    };
  }

  return {
    backdropClass,
    panelClass:
      state === 'enter' ? MOTION_CLASS.popupEnter : MOTION_CLASS.popupExit,
  };
}
