import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PWA_DISMISS_COOLDOWN_MS,
  isInstallPromptDismissed,
  shouldAutoShowInstallPopup,
} from '../src/hooks/usePWAInstall.ts';

describe('PWA install prompt helpers', () => {
  it('evaluates dismissal cooldown accurately', () => {
    const now = 1_700_000_000_000;
    assert.equal(isInstallPromptDismissed(null, now), false);
    assert.equal(isInstallPromptDismissed('', now), false);
    assert.equal(isInstallPromptDismissed('invalid', now), false);
    assert.equal(isInstallPromptDismissed('0', now), false);
    assert.equal(isInstallPromptDismissed(String(now - 1000), now), true);
    assert.equal(
      isInstallPromptDismissed(String(now - PWA_DISMISS_COOLDOWN_MS + 1), now),
      true
    );
    assert.equal(
      isInstallPromptDismissed(String(now - PWA_DISMISS_COOLDOWN_MS), now),
      false
    );
  });

  it('shows auto popup only when not installed, not dismissed, and installable or iOS', () => {
    assert.equal(
      shouldAutoShowInstallPopup({
        isInstalled: false,
        isInstallable: true,
        isIOS: false,
        isPromptDismissed: false,
      }),
      true
    );
    assert.equal(
      shouldAutoShowInstallPopup({
        isInstalled: false,
        isInstallable: false,
        isIOS: true,
        isPromptDismissed: false,
      }),
      true
    );
    assert.equal(
      shouldAutoShowInstallPopup({
        isInstalled: false,
        isInstallable: false,
        isIOS: false,
        isPromptDismissed: false,
      }),
      false
    );
    assert.equal(
      shouldAutoShowInstallPopup({
        isInstalled: true,
        isInstallable: true,
        isIOS: true,
        isPromptDismissed: false,
      }),
      false
    );
    assert.equal(
      shouldAutoShowInstallPopup({
        isInstalled: false,
        isInstallable: true,
        isIOS: false,
        isPromptDismissed: true,
      }),
      false
    );
  });
});
