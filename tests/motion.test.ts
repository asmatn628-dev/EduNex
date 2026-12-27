import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getPopupPresenceClasses,
  MOTION_CLASS,
  MOTION_TIMINGS,
} from '../src/utils/motion';

test('motion timings stay fast (<= 150ms) for snappy UX', () => {
  assert.ok(MOTION_TIMINGS.pageEnterMs <= 150);
  assert.ok(MOTION_TIMINGS.tabEnterMs <= 140);
  assert.ok(MOTION_TIMINGS.popupEnterMs <= 150);
  assert.ok(MOTION_TIMINGS.popupExitMs <= 120);
  assert.ok(MOTION_TIMINGS.popupBackdropEnterMs <= 130);
  assert.ok(MOTION_TIMINGS.navIndicatorMs <= 120);
  assert.ok(MOTION_TIMINGS.tabEnterMs <= MOTION_TIMINGS.pageEnterMs);
});

test('getPopupPresenceClasses returns unified popup backdrop and panel classes', () => {
  assert.deepEqual(getPopupPresenceClasses('enter', 'popup'), {
    backdropClass: MOTION_CLASS.popupBackdropEnter,
    panelClass: MOTION_CLASS.popupEnter,
  });
  assert.deepEqual(getPopupPresenceClasses('exit', 'popup'), {
    backdropClass: MOTION_CLASS.popupBackdropExit,
    panelClass: MOTION_CLASS.popupExit,
  });
});

test('getPopupPresenceClasses returns command palette panel classes with shared backdrop', () => {
  assert.deepEqual(getPopupPresenceClasses('enter', 'command'), {
    backdropClass: MOTION_CLASS.popupBackdropEnter,
    panelClass: MOTION_CLASS.commandEnter,
  });
  assert.deepEqual(getPopupPresenceClasses('exit', 'command'), {
    backdropClass: MOTION_CLASS.popupBackdropExit,
    panelClass: MOTION_CLASS.commandExit,
  });
});
