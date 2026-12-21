import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatGuardianWithName,
  generateNextAdmissionNo,
  getGuardianRelationLabel,
  normalizeGuardianRelation,
  resolveStudentAdmissionNo,
} from '../src/utils/studentIdentity.ts';
import {
  boxesOverlap,
  computeRollSlipLayoutGeometry,
  type RectBox,
} from '../src/utils/rollSlipLayout.ts';

test('guardian relation defaults to parent and normalizes guardian cleanly', () => {
  assert.equal(normalizeGuardianRelation(undefined), 'parent');
  assert.equal(normalizeGuardianRelation(''), 'parent');
  assert.equal(normalizeGuardianRelation('Parent'), 'parent');
  assert.equal(normalizeGuardianRelation('GUARDIAN'), 'guardian');
  assert.equal(normalizeGuardianRelation('guardian'), 'guardian');

  assert.equal(getGuardianRelationLabel(undefined), 'Parent');
  assert.equal(getGuardianRelationLabel({ guardianRelation: 'parent' }), 'Parent');
  assert.equal(getGuardianRelationLabel({ guardianRelation: 'guardian' }), 'Guardian');

  assert.equal(
    formatGuardianWithName({ guardianName: 'Tariq Mehmood', guardianRelation: undefined }),
    'Parent: Tariq Mehmood'
  );
  assert.equal(
    formatGuardianWithName({ guardianName: 'Ayesha Khan', guardianRelation: 'guardian' }),
    'Guardian: Ayesha Khan'
  );
});

test('generateNextAdmissionNo generates digits-only institute-wide sequential numbers', () => {
  const first = generateNextAdmissionNo({ students: [] });
  assert.equal(first, '1');

  const second = generateNextAdmissionNo({
    students: [
      { id: 's1', admissionNo: '1' },
      { id: 's2', admissionNo: '4' },
    ],
  });
  assert.equal(second, '5');

  // When an institute has 300 students, the next admission number is 301
  const threeHundred = Array.from({ length: 300 }, (_, i) => ({
    id: `s-${i + 1}`,
    admissionNo: String(i + 1),
  }));
  assert.equal(generateNextAdmissionNo({ students: threeHundred }), '301');

  // Legacy non-digit admission numbers still advance strictly by total institute student count
  const threeHundredLegacy = Array.from({ length: 300 }, (_, i) => ({
    id: `leg-${i + 1}`,
    admissionNo: `ADM-2026-${String(i + 1).padStart(3, '0')}`,
  }));
  assert.equal(generateNextAdmissionNo({ students: threeHundredLegacy }), '301');

  // Strips non-digits when provided manually
  assert.equal(
    resolveStudentAdmissionNo({
      requestedAdmissionNo: 'ADM-305',
      existingAdmissionNo: '12',
      students: [{ id: 's1', admissionNo: '12' }],
      excludeStudentId: 's1',
    }),
    '305'
  );

  // Keeps existing numeric admission number on edit when no override provided
  assert.equal(
    resolveStudentAdmissionNo({
      requestedAdmissionNo: '',
      existingAdmissionNo: '42',
      students: [{ id: 's1', admissionNo: '42' }],
      excludeStudentId: 's1',
    }),
    '42'
  );

  // Replaces empty/non-digit admission number with next numeric institute-wide ID
  assert.equal(
    resolveStudentAdmissionNo({
      requestedAdmissionNo: '',
      existingAdmissionNo: 'ADM-2026-002',
      students: [{ id: 's1', admissionNo: 'ADM-2026-002' }, { id: 's2', admissionNo: '10' }],
      excludeStudentId: 's1',
    }),
    '11'
  );
  assert.equal(
    resolveStudentAdmissionNo({
      requestedAdmissionNo: '',
      existingAdmissionNo: '',
      students: [{ id: 's1', admissionNo: '' }],
      excludeStudentId: 's1',
    }),
    '1'
  );
});

test('roll slip layout guarantees zero overlap between photo, ribbon, instructions, and signatures', () => {
  const pageH = 841.89;
  const pageW = 595.28;
  const marginX = 32;
  const marginTop = 28;
  const marginBottom = 42;
  const gap = 14;
  const slipW = pageW - marginX * 2;

  for (const perPage of [2, 3, 4] as const) {
    const availH = pageH - marginTop - marginBottom - gap * (perPage - 1);
    const slipH = availH / perPage;
    for (const hasRibbon of [false, true]) {
      for (const metaRowCount of [1, 2, 3, 4]) {
        for (const hasInstructions of [false, true]) {
          for (const showSignatures of [false, true]) {
            const g = computeRollSlipLayoutGeometry({
              slipY: marginTop,
              slipH,
              marginX,
              slipW,
              perPage,
              hasRibbon,
              showPhoto: true,
              metaRowCount,
              hasInstructions,
              showSignatures,
            });

            assert.ok(g.photoRect, 'photoRect should exist when showPhoto is true');
            const photo = g.photoRect;

            // Photo must sit strictly below header + ribbon
            assert.ok(
              photo.y >= g.ribbonY + g.ribbonH,
              `perPage=${perPage} photo.y (${photo.y}) below header+ribbon (${g.ribbonY + g.ribbonH})`
            );

            // Text column must sit strictly to the right of photo
            assert.ok(
              g.textX >= photo.x + photo.w + 8,
              `perPage=${perPage} textX (${g.textX}) right of photo (${photo.x + photo.w})`
            );

            // Instructions box must NEVER overlap student photo
            if (g.instructionsRect) {
              assert.equal(
                boxesOverlap(photo, g.instructionsRect),
                false,
                `perPage=${perPage} rows=${metaRowCount}: instructions overlaps photo! photo=${JSON.stringify(
                  photo
                )}, instr=${JSON.stringify(g.instructionsRect)}`
              );
              assert.ok(
                g.instructionsRect.y >= photo.y + photo.h,
                `perPage=${perPage}: instructions.y (${g.instructionsRect.y}) must be >= photo bottom (${
                  photo.y + photo.h
                })`
              );
            }

            // Signature line must sit below photo and instructions and inside slip
            if (g.signatureY !== null) {
              const sigLineBox: RectBox = {
                x: marginX + 14,
                y: g.signatureY - 2,
                w: slipW - 28,
                h: 12,
              };
              assert.equal(
                boxesOverlap(photo, sigLineBox),
                false,
                `perPage=${perPage}: signature line overlaps photo`
              );
              if (g.instructionsRect) {
                assert.ok(
                  g.signatureY >= g.instructionsRect.y + g.instructionsRect.h + 2,
                  `perPage=${perPage}: signatureY (${g.signatureY}) below instructions (${
                    g.instructionsRect.y + g.instructionsRect.h
                  })`
                );
              }
              assert.ok(
                g.signatureY + 10 <= marginTop + slipH,
                `perPage=${perPage}: signature fits inside slipH`
              );
            }
          }
        }
      }
    }
  }
});
