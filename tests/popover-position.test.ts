import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeHeaderPopoverPosition } from '../src/utils/popoverPosition.ts';

describe('computeHeaderPopoverPosition', () => {
  it('spans cleanly inside mobile viewport even when trigger is near the middle', () => {
    // Regression test for Sync popover sitting 120px left of right edge on a 360px phone
    const pos = computeHeaderPopoverPosition({
      triggerRect: { top: 8, bottom: 46, left: 140, right: 225 },
      viewportWidth: 360,
      viewportHeight: 740,
      panelWidth: 340,
    });
    assert.equal(pos.left, 12);
    assert.equal(pos.width, 336);
    assert.equal(pos.top, 54);
    assert.ok(pos.left + pos.width <= 360 - 12);
    assert.ok(pos.maxHeight <= 740 - pos.top - 12);
  });

  it('right-aligns with trigger on desktop without overflowing left or right edges', () => {
    const pos = computeHeaderPopoverPosition({
      triggerRect: { top: 10, bottom: 48, left: 1180, right: 1260 },
      viewportWidth: 1440,
      viewportHeight: 900,
      panelWidth: 420,
    });
    assert.equal(pos.width, 420);
    assert.equal(pos.left + pos.width, 1260);
    assert.equal(pos.top, 56);
    assert.equal(pos.maxHeight, 640);
  });

  it('clamps left edge if trigger is near the left side on tablet', () => {
    const pos = computeHeaderPopoverPosition({
      triggerRect: { top: 10, bottom: 48, left: 120, right: 200 },
      viewportWidth: 768,
      viewportHeight: 1024,
      panelWidth: 420,
    });
    assert.equal(pos.left, 12);
    assert.equal(pos.width, 420);
  });

  it('caps maxHeight on short landscape screens', () => {
    const pos = computeHeaderPopoverPosition({
      triggerRect: { top: 8, bottom: 48, left: 500, right: 600 },
      viewportWidth: 667,
      viewportHeight: 375,
      panelWidth: 420,
    });
    assert.equal(pos.top, 56);
    assert.equal(pos.maxHeight, 375 - 56 - 12);
  });
});
