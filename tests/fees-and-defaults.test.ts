import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TEACHER_BASE_SALARY,
  getDefaultStudentFeeForClass,
  resolveStudentFeePrefill,
} from '../src/utils/studentFee.ts';
import type { StudentRecord } from '../src/types/school.ts';

function makeStudent(overrides: Partial<StudentRecord> & { id: string; classId: string }): StudentRecord {
  return {
    instituteId: 'inst-1',
    admissionNo: 'ADM-1',
    rollNo: '01',
    fullName: 'Student',
    phone: '03001234567',
    section: 'A',
    guardianName: 'Parent',
    guardianPhone: '03001234567',
    guardianEmail: '',
    bloodGroup: 'Not Set',
    dob: '2010-01-01',
    address: '',
    status: 'active',
    ...overrides,
  };
}

describe('Default teacher payroll and class-tier student fees', () => {
  test('sets default teacher payroll to 50000', () => {
    assert.equal(DEFAULT_TEACHER_BASE_SALARY, 50000);
  });

  test('maps class levels to requested default monthly fees', () => {
    // 11, 12 -> 3000
    assert.equal(getDefaultStudentFeeForClass('Class 11'), 3000);
    assert.equal(getDefaultStudentFeeForClass('Grade 12'), 3000);
    assert.equal(getDefaultStudentFeeForClass('11'), 3000);
    assert.equal(getDefaultStudentFeeForClass('12th'), 3000);

    // 9, 10 -> 2000
    assert.equal(getDefaultStudentFeeForClass('Class 9'), 2000);
    assert.equal(getDefaultStudentFeeForClass('Class 10'), 2000);
    assert.equal(getDefaultStudentFeeForClass('9 - A'), 2000);

    // 5–8 -> 1500
    assert.equal(getDefaultStudentFeeForClass('Class 5'), 1500);
    assert.equal(getDefaultStudentFeeForClass('Class 6'), 1500);
    assert.equal(getDefaultStudentFeeForClass('Class 7'), 1500);
    assert.equal(getDefaultStudentFeeForClass('Class 8'), 1500);

    // Lower classes -> 1000
    assert.equal(getDefaultStudentFeeForClass('PG'), 1000);
    assert.equal(getDefaultStudentFeeForClass('Nursery'), 1000);
    assert.equal(getDefaultStudentFeeForClass('Prep'), 1000);
    assert.equal(getDefaultStudentFeeForClass('KG-1'), 1000);
    assert.equal(getDefaultStudentFeeForClass('Class 1'), 1000);
    assert.equal(getDefaultStudentFeeForClass('Class 4'), 1000);

    // Other classes -> 5000
    assert.equal(getDefaultStudentFeeForClass('O-Level'), 5000);
    assert.equal(getDefaultStudentFeeForClass('A-Level'), 5000);
    assert.equal(getDefaultStudentFeeForClass('Diploma IT'), 5000);
    assert.equal(getDefaultStudentFeeForClass('Class 13'), 5000);
    assert.equal(getDefaultStudentFeeForClass(''), 5000);
  });

  test('prefers previous student fee in section and falls back to class default', () => {
    const students = [
      makeStudent({ id: 's1', classId: 'c10a', monthlyFee: 2400 }),
    ];

    const prevHit = resolveStudentFeePrefill({
      students,
      classId: 'c10a',
      gradeLevel: 'Class 10',
    });
    assert.deepEqual(prevHit, { amount: 2400, source: 'previous' });

    const defaultHit = resolveStudentFeePrefill({
      students,
      classId: 'c11a',
      gradeLevel: 'Class 11',
    });
    assert.deepEqual(defaultHit, { amount: 3000, source: 'default' });
  });
});
