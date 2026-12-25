import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  PWA_DISMISS_COOLDOWN_MS,
  consumeBufferedInstallState,
  isInstallPromptDismissed,
  shouldAutoShowInstallPopup,
} from '../src/hooks/usePWAInstall.ts';

describe('PWA install prompt helpers', () => {
  it('adopts and clears buffered pre-boot install events safely', () => {
    assert.deepEqual(consumeBufferedInstallState(undefined), {
      deferredPrompt: null,
      isInstallable: false,
      isInstalled: false,
    });

    const fakePrompt = {
      prompt: async () => {},
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    } as unknown as import('../src/hooks/usePWAInstall.ts').BeforeInstallPromptEvent;

    const winWithPrompt = { __edunexDeferredPrompt: fakePrompt, __edunexInstalled: false };
    const adopted = consumeBufferedInstallState(winWithPrompt);
    assert.equal(adopted.deferredPrompt, fakePrompt);
    assert.equal(adopted.isInstallable, true);
    assert.equal(adopted.isInstalled, false);
    assert.equal(winWithPrompt.__edunexDeferredPrompt, null);

    const winInstalled = { __edunexDeferredPrompt: fakePrompt, __edunexInstalled: true };
    const installedState = consumeBufferedInstallState(winInstalled);
    assert.equal(installedState.deferredPrompt, null);
    assert.equal(installedState.isInstallable, false);
    assert.equal(installedState.isInstalled, true);
    assert.equal(winInstalled.__edunexDeferredPrompt, null);
  });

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
