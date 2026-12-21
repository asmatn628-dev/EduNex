import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStudentPositions,
  formatOrdinal,
  isFailingResult,
} from '../src/utils/pdfRanking.ts';
import {
  DEFAULT_PDF_DESIGN,
  resolveEffectivePdfDesign,
  sanitizePdfDesignSettings,
} from '../src/types/pdfTheme.ts';

describe('Pro PDF ranking (1st, 2nd, 3rd) and fail-red options', () => {
  test('formats ordinal ranks accurately including teens and 20+', () => {
    assert.equal(formatOrdinal(0), '—');
    assert.equal(formatOrdinal(-1), '—');
    assert.equal(formatOrdinal(1), '1st');
    assert.equal(formatOrdinal(2), '2nd');
    assert.equal(formatOrdinal(3), '3rd');
    assert.equal(formatOrdinal(4), '4th');
    assert.equal(formatOrdinal(11), '11th');
    assert.equal(formatOrdinal(12), '12th');
    assert.equal(formatOrdinal(13), '13th');
    assert.equal(formatOrdinal(21), '21st');
    assert.equal(formatOrdinal(22), '22nd');
    assert.equal(formatOrdinal(23), '23rd');
    assert.equal(formatOrdinal(111), '111th');
    assert.equal(formatOrdinal(112), '112th');
    assert.equal(formatOrdinal(113), '113th');
  });

  test('computes competition rankings by descending percentage with ties and ineligible rows', () => {
    const rows = [
      { id: 'c', pct: 78.4, graded: true },
      { id: 'a', pct: 95.0, graded: true },
      { id: 'd', pct: 42.0, graded: true },
      { id: 'b', pct: 95.0, graded: true },
      { id: 'u', pct: 0, graded: false },
    ];
    const map = computeStudentPositions(
      rows,
      (r) => r.pct,
      (r) => r.graded
    );

    assert.deepEqual(map.get(rows[1]), { rank: 1, ordinal: '1st', isTopThree: true });
    assert.deepEqual(map.get(rows[3]), { rank: 1, ordinal: '1st', isTopThree: true });
    assert.deepEqual(map.get(rows[0]), { rank: 3, ordinal: '3rd', isTopThree: true });
    assert.deepEqual(map.get(rows[2]), { rank: 4, ordinal: '4th', isTopThree: false });
    assert.equal(map.get(rows[4]), null);
  });

  test('detects failing results from passed flag, letter grade, or passingScore threshold', () => {
    assert.equal(isFailingResult({ passed: false, percentage: 90 }), true);
    assert.equal(isFailingResult({ passed: true, percentage: 30 }), false);
    assert.equal(isFailingResult({ letterGrade: 'F', percentage: 65 }), true);
    assert.equal(isFailingResult({ letterGrade: 'fail', percentage: 50 }), true);
    assert.equal(isFailingResult({ percentage: 59.9, passingScore: 60 }), true);
    assert.equal(isFailingResult({ percentage: 60, passingScore: 60 }), false);
    assert.equal(isFailingResult({ percentage: 45, passingScore: 40 }), false);
    assert.equal(isFailingResult({ percentage: 39.5, passingScore: 40 }), true);
  });

  test('disables Pro optional position and red-fail flags in Standard mode and honors them in Pro mode', () => {
    assert.equal(DEFAULT_PDF_DESIGN.mode, 'standard');
    assert.equal(DEFAULT_PDF_DESIGN.showStudentPositions, true);
    assert.equal(DEFAULT_PDF_DESIGN.highlightFailedRed, true);

    const standardEff = resolveEffectivePdfDesign({
      mode: 'standard',
      showStudentPositions: true,
      highlightFailedRed: true,
    });
    assert.equal(standardEff.showStudentPositions, false);
    assert.equal(standardEff.highlightFailedRed, false);

    const proOnlyPositions = resolveEffectivePdfDesign({
      mode: 'pro',
      showStudentPositions: true,
      highlightFailedRed: false,
    });
    assert.equal(proOnlyPositions.showStudentPositions, true);
    assert.equal(proOnlyPositions.highlightFailedRed, false);

    const proOnlyRed = resolveEffectivePdfDesign({
      mode: 'pro',
      showStudentPositions: false,
      highlightFailedRed: true,
    });
    assert.equal(proOnlyRed.showStudentPositions, false);
    assert.equal(proOnlyRed.highlightFailedRed, true);

    const sanitizedLegacy = sanitizePdfDesignSettings({ mode: 'pro' });
    assert.equal(sanitizedLegacy.showStudentPositions, true);
    assert.equal(sanitizedLegacy.highlightFailedRed, true);
  });
});
