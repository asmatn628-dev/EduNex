import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_LOGO_CROP_STATE,
  MAX_LOGO_UPLOAD_BYTES,
  clampLogoCropOffset,
  computeLogoDrawRect,
  getEffectiveImageSize,
  normalizeRotationDeg,
  validateLogoFile,
} from '../src/utils/logoCrop.ts';
import {
  DEFAULT_PDF_DESIGN,
  resolveEffectivePdfDesign,
  sanitizePdfDesignSettings,
} from '../src/types/pdfTheme.ts';
import {
  getCachedInstituteLogoDataUrl,
  setCachedInstituteLogoDataUrl,
} from '../src/services/pdfGenerator.ts';
import { applyOptimisticMutation } from '../src/services/offlineSync.ts';
import type { InstituteBundle } from '../src/types/school.ts';

describe('logo crop geometry and validation', () => {
  test('normalizes rotations to 0, 90, 180, 270', () => {
    assert.equal(normalizeRotationDeg(0), 0);
    assert.equal(normalizeRotationDeg(90), 90);
    assert.equal(normalizeRotationDeg(-90), 270);
    assert.equal(normalizeRotationDeg(450), 90);
    assert.equal(normalizeRotationDeg(360), 0);
    assert.equal(normalizeRotationDeg(179), 180);
  });

  test('swaps effective dimensions at 90 and 270 degrees', () => {
    assert.deepEqual(getEffectiveImageSize(800, 400, 0), { width: 800, height: 400 });
    assert.deepEqual(getEffectiveImageSize(800, 400, 180), { width: 800, height: 400 });
    assert.deepEqual(getEffectiveImageSize(800, 400, 90), { width: 400, height: 800 });
    assert.deepEqual(getEffectiveImageSize(800, 400, 270), { width: 400, height: 800 });
  });

  test('clamps cover offsets so no blank edges appear', () => {
    const res = clampLogoCropOffset({
      naturalW: 1000,
      naturalH: 500,
      frameSize: 200,
      zoom: 1,
      rotation: 0,
      fitMode: 'cover',
      offsetX: 500,
      offsetY: 500,
    });
    // Rendered size is 400x200 => maxX = 100, maxY = 0
    assert.equal(res.offsetX, 100);
    assert.equal(res.offsetY, 0);
  });

  test('clamps contain offsets smoothly with zoom', () => {
    const res = clampLogoCropOffset({
      naturalW: 1000,
      naturalH: 500,
      frameSize: 200,
      zoom: 2,
      rotation: 0,
      fitMode: 'contain',
      offsetX: -999,
      offsetY: 999,
    });
    assert.equal(res.offsetX, -180);
    assert.equal(res.offsetY, 180);
  });

  test('computes draw rect for cover and contain with flip/rotation', () => {
    const coverRect = computeLogoDrawRect({
      naturalW: 800,
      naturalH: 400,
      frameSize: 200,
      state: { ...DEFAULT_LOGO_CROP_STATE, fitMode: 'cover', zoom: 1, rotation: 90, flipX: true },
    });
    // Rotated effective size is 400x800 => baseScale = max(200/400, 200/800) = 0.5
    assert.equal(coverRect.drawW, 400);
    assert.equal(coverRect.drawH, 200);
    assert.equal(coverRect.flipX, true);
    assert.ok(Math.abs(coverRect.rotationRad - Math.PI / 2) < 1e-6);

    const containRect = computeLogoDrawRect({
      naturalW: 800,
      naturalH: 400,
      frameSize: 200,
      state: { ...DEFAULT_LOGO_CROP_STATE, fitMode: 'contain', zoom: 1 },
    });
    // 0.88 * 200 = 176 target box => scale = 176/800 = 0.22
    assert.ok(Math.abs(containRect.drawW - 176) < 1e-6);
    assert.ok(Math.abs(containRect.drawH - 88) < 1e-6);
  });

  test('validates logo file type and size limits', () => {
    assert.equal(validateLogoFile({ type: 'image/png', size: 12000 }), null);
    assert.equal(validateLogoFile({ type: 'image/jpeg', size: 50000 }), null);
    assert.equal(validateLogoFile({ type: 'image/webp', size: 50000 }), null);
    assert.equal(validateLogoFile({ type: 'image/svg+xml', size: 4096 }), null);
    assert.ok(validateLogoFile({ type: 'application/pdf', size: 12000 }));
    assert.ok(validateLogoFile({ type: 'image/png', size: 0 }));
    assert.ok(validateLogoFile({ type: 'image/png', size: MAX_LOGO_UPLOAD_BYTES + 1 }));
  });
});

describe('PDF theme logo and density settings', () => {
  test('sanitizes showLogo, logoStyle, logoSize, and density safely', () => {
    const sanitized = sanitizePdfDesignSettings({
      mode: 'pro',
      showLogo: false,
      logoStyle: 'circle',
      logoSize: 'lg',
      density: 'compact',
    });
    assert.equal(sanitized.showLogo, false);
    assert.equal(sanitized.logoStyle, 'circle');
    assert.equal(sanitized.logoSize, 'lg');
    assert.equal(sanitized.density, 'compact');

    const fallback = sanitizePdfDesignSettings({
      logoStyle: 'hexagon' as never,
      logoSize: 'giant' as never,
      density: 'ultra' as never,
    });
    assert.equal(fallback.showLogo, true);
    assert.equal(fallback.logoStyle, 'rounded');
    assert.equal(fallback.logoSize, 'md');
    assert.equal(fallback.density, 'comfortable');
  });

  test('Standard mode preserves logo preferences and clamps density to comfortable', () => {
    const effective = resolveEffectivePdfDesign({
      ...DEFAULT_PDF_DESIGN,
      mode: 'standard',
      showLogo: true,
      logoStyle: 'circle',
      logoSize: 'lg',
      density: 'compact',
      showWatermark: true,
      multiColorRibbon: true,
    });
    assert.equal(effective.mode, 'standard');
    assert.equal(effective.showLogo, true);
    assert.equal(effective.logoStyle, 'circle');
    assert.equal(effective.logoSize, 'lg');
    assert.equal(effective.density, 'comfortable');
    assert.equal(effective.showWatermark, false);
    assert.equal(effective.multiColorRibbon, false);
  });

  test('Pro mode preserves all logo and density settings', () => {
    const effective = resolveEffectivePdfDesign({
      ...DEFAULT_PDF_DESIGN,
      mode: 'pro',
      showLogo: false,
      logoStyle: 'square',
      logoSize: 'sm',
      density: 'spacious',
    });
    assert.equal(effective.mode, 'pro');
    assert.equal(effective.showLogo, false);
    assert.equal(effective.logoStyle, 'square');
    assert.equal(effective.logoSize, 'sm');
    assert.equal(effective.density, 'spacious');
  });
});

describe('institute logo cache and clearing mutation', () => {
  test('caches valid data URLs and clears on null', () => {
    const id = 'inst-cache-test';
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    setCachedInstituteLogoDataUrl(id, dataUrl);
    assert.equal(getCachedInstituteLogoDataUrl({ id }), dataUrl);

    setCachedInstituteLogoDataUrl(id, null);
    assert.equal(getCachedInstituteLogoDataUrl({ id }), null);
  });

  test('falls back to institute.logoUrl when it is a data URL', () => {
    const dataUrl = 'data:image/png;base64,AAAA';
    assert.equal(
      getCachedInstituteLogoDataUrl({ id: 'inst-uncached', logoUrl: dataUrl }),
      dataUrl
    );
    assert.equal(
      getCachedInstituteLogoDataUrl({ id: 'inst-uncached', logoUrl: '/edunex-logo.png' }),
      null
    );
  });

  test('UPDATE_INSTITUTE clears logoKey and logoUrl when empty strings are sent', () => {
    const baseBundle = {
      institute: {
        id: 'inst-1',
        name: 'Crescent Academy',
        code: 'CA',
        tagline: '',
        phone: '',
        address: '',
        logoUrl: '/edunex-logo.png',
        logoKey: 'institutes/inst-1/logos/custom.png',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      classes: [],
      students: [],
      teachers: [],
      attendance: [],
      teacherAttendance: [],
      grades: [],
      classTests: [],
      homework: [],
      homeworkSubmissions: [],
      fees: [],
      payroll: [],
      calendarEvents: [],
      announcements: [],
      notifications: [],
    } as unknown as InstituteBundle;

    const updated = applyOptimisticMutation(
      baseBundle,
      {
        mutationId: 'm1',
        type: 'UPDATE_INSTITUTE',
        payload: { logoKey: '', logoUrl: '' },
        queuedAt: '2026-01-02T00:00:00.000Z',
      },
      'Admin'
    );

    assert.equal(updated.institute.logoKey, '');
    assert.equal(updated.institute.logoUrl, '');
  });
});
