import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getMarksInputDataKey,
  getNextMarksCell,
  isAdvanceMarksKey,
  isShiftKeyEvent,
  sanitizeMarksInputValue,
} from '../src/utils/marksNavigation.ts';

describe('getNextMarksCell', () => {
  it('advances to the next student in the same subject first', () => {
    const next = getNextMarksCell({
      studentIndex: 0,
      subjectIndex: 1,
      studentCount: 3,
      subjectCount: 2,
    });
    assert.deepEqual(next, { studentIndex: 1, subjectIndex: 1 });
  });

  it('moves to the first student of the next subject after finishing a subject column', () => {
    const next = getNextMarksCell({
      studentIndex: 2,
      subjectIndex: 0,
      studentCount: 3,
      subjectCount: 3,
    });
    assert.deepEqual(next, { studentIndex: 0, subjectIndex: 1 });
  });

  it('wraps to the first student of the first subject after the final cell by default', () => {
    const next = getNextMarksCell({
      studentIndex: 2,
      subjectIndex: 1,
      studentCount: 3,
      subjectCount: 2,
    });
    assert.deepEqual(next, { studentIndex: 0, subjectIndex: 0 });
  });

  it('returns null at the end when wrap is disabled', () => {
    const next = getNextMarksCell({
      studentIndex: 2,
      subjectIndex: 1,
      studentCount: 3,
      subjectCount: 2,
      wrap: false,
    });
    assert.equal(next, null);
  });

  it('handles single-subject multi-student lists and wraps cleanly', () => {
    assert.deepEqual(
      getNextMarksCell({ studentIndex: 0, subjectIndex: 0, studentCount: 2, subjectCount: 1 }),
      { studentIndex: 1, subjectIndex: 0 }
    );
    assert.deepEqual(
      getNextMarksCell({ studentIndex: 1, subjectIndex: 0, studentCount: 2, subjectCount: 1 }),
      { studentIndex: 0, subjectIndex: 0 }
    );
  });

  it('returns null for empty student or subject dimensions', () => {
    assert.equal(
      getNextMarksCell({ studentIndex: 0, subjectIndex: 0, studentCount: 0, subjectCount: 2 }),
      null
    );
    assert.equal(
      getNextMarksCell({ studentIndex: 0, subjectIndex: 0, studentCount: 2, subjectCount: 0 }),
      null
    );
  });

  it('normalizes subject keys case-insensitively', () => {
    assert.equal(
      getMarksInputDataKey('stu-1', ' Mathematics '),
      'stu-1::mathematics'
    );
  });

  it('recognizes desktop Shift keys and mobile keyboard advance keys', () => {
    assert.equal(isShiftKeyEvent('Shift', ''), true);
    assert.equal(isShiftKeyEvent('Unidentified', 'ShiftLeft'), true);
    assert.equal(isShiftKeyEvent('Unidentified', 'ShiftRight'), true);
    assert.equal(isShiftKeyEvent('a', 'KeyA'), false);

    assert.equal(isAdvanceMarksKey('Enter', 'Enter', 13), true);
    assert.equal(isAdvanceMarksKey('Unidentified', 'NumpadEnter', 0), true);
    assert.equal(isAdvanceMarksKey('Next', '', 0), true);
    assert.equal(isAdvanceMarksKey('Go', '', 0), true);
    assert.equal(isAdvanceMarksKey('Unidentified', '', 13), true);
    assert.equal(isAdvanceMarksKey('5', 'Digit5', 53), false);
  });

  it('sanitizes decimal marks input cleanly without extra dots or letters', () => {
    assert.equal(sanitizeMarksInputValue('85.5'), '85.5');
    assert.equal(sanitizeMarksInputValue('92.5.3'), '92.53');
    assert.equal(sanitizeMarksInputValue('abc74e+1'), '741');
    assert.equal(sanitizeMarksInputValue(''), '');
  });
});
