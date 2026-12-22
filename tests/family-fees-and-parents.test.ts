import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ClassSection, FeeInvoice, StudentRecord } from '../src/types/school.ts';
import { getCanonicalPhoneKey, phonesMatch } from '../src/utils/credentials.ts';
import {
  allocateFamilyPayment,
  computeFeeStatus,
  findMatchingParentInStudents,
  getFeeDiscount,
  getFeeNetDue,
  getFeeRemaining,
  groupStudentsByFamily,
  planMonthlyFeeInvoices,
} from '../src/utils/familyFees.ts';

const classes: ClassSection[] = [
  {
    id: 'cls-8a',
    instituteId: 'inst-1',
    name: 'Grade 8 - A',
    gradeLevel: 'Grade 8',
    section: 'A',
    classTeacherId: 't-1',
    room: '201',
    subjects: ['Math'],
    academicYear: '2026-2027',
  },
  {
    id: 'cls-5b',
    instituteId: 'inst-1',
    name: 'Grade 5 - B',
    gradeLevel: 'Grade 5',
    section: 'B',
    classTeacherId: 't-2',
    room: '104',
    subjects: ['English'],
    academicYear: '2026-2027',
  },
];

const makeStudent = (overrides: Partial<StudentRecord> & { id: string; fullName: string }): StudentRecord => ({
  instituteId: 'inst-1',
  admissionNo: overrides.id.toUpperCase(),
  classId: 'cls-8a',
  section: 'A',
  rollNo: '1',
  guardianRelation: 'parent',
  guardianName: 'Tariq Khan',
  guardianEmail: 'tariq@example.com',
  guardianPhone: '03001234567',
  bloodGroup: 'B+',
  dob: '2012-01-10',
  address: 'Model Town',
  monthlyFee: 4500,
  status: 'active',
  ...overrides,
});

describe('Phone matching & canonical family keys', () => {
  it('matches local leading-0 numbers with international +92 format', () => {
    assert.equal(phonesMatch('0300-123-4567', '+92 300 1234567'), true);
    assert.equal(phonesMatch('03001234567', '3001234567'), true);
    assert.equal(phonesMatch('03001234567', '03009998888'), false);
    assert.equal(getCanonicalPhoneKey('0300-123-4567'), '3001234567');
    assert.equal(getCanonicalPhoneKey('+92 300 1234567'), '3001234567');
  });
});

describe('Fee math with discount and remaining balance', () => {
  it('computes net due, remaining balance, and paid status with discount', () => {
    const inv: FeeInvoice = {
      id: 'fee-1',
      instituteId: 'inst-1',
      studentId: 's-1',
      title: 'Monthly Fee — December 2026',
      term: 'December 2026',
      amountDue: 5000,
      discount: 500,
      amountPaid: 4500,
      dueDate: '2026-12-10',
      status: 'unpaid',
    };
    assert.equal(getFeeDiscount(inv), 500);
    assert.equal(getFeeNetDue(inv), 4500);
    assert.equal(getFeeRemaining(inv), 0);
    assert.equal(computeFeeStatus(inv, '2026-12-21'), 'paid');
  });

  it('clamps discount at amountDue and marks partial or overdue accurately', () => {
    const partial = computeFeeStatus(
      { amountDue: 4000, discount: 1000, amountPaid: 1000, dueDate: '2026-12-30', status: 'unpaid' },
      '2026-12-21'
    );
    assert.equal(partial, 'partial');
    const overdue = computeFeeStatus(
      { amountDue: 4000, discount: 0, amountPaid: 0, dueDate: '2026-12-01', status: 'unpaid' },
      '2026-12-21'
    );
    assert.equal(overdue, 'overdue');
    assert.equal(getFeeDiscount({ amountDue: 1000, discount: 2500 }), 1000);
  });
});

describe('Monthly fee auto-ledger planning', () => {
  it('generates monthly invoices once per active student with monthlyFee > 0', () => {
    const s1 = makeStudent({ id: 's-1', fullName: 'Ali Khan', monthlyFee: 4500 });
    const s2 = makeStudent({ id: 's-2', fullName: 'Sara Khan', classId: 'cls-5b', monthlyFee: 3500 });
    const s3 = makeStudent({ id: 's-3', fullName: 'Inactive Stu', status: 'inactive', monthlyFee: 4000 });
    const s4 = makeStudent({ id: 's-4', fullName: 'Free Scholarship', monthlyFee: 0 });

    const firstPass = planMonthlyFeeInvoices({
      instituteId: 'inst-1',
      students: [s1, s2, s3, s4],
      existingFees: [],
      month: '2026-12',
      todayIso: '2026-12-05',
    });
    assert.equal(firstPass.length, 2);
    assert.equal(firstPass[0].amountDue, 4500);
    assert.equal(firstPass[0].status, 'unpaid');
    assert.equal(firstPass[0].familyKey, '3001234567');

    // Idempotent second pass skips students already billed for 2026-12
    const secondPass = planMonthlyFeeInvoices({
      instituteId: 'inst-1',
      students: [s1, s2, s3, s4],
      existingFees: firstPass,
      month: '2026-12',
      todayIso: '2026-12-05',
    });
    assert.equal(secondPass.length, 0);
  });
});

describe('Family grouping, sibling payment allocation & parent phone lookup', () => {
  const s1 = makeStudent({
    id: 's-1',
    fullName: 'Ali Khan',
    guardianPhone: '03001234567',
    guardianCnic: '35202-1111111-1',
    guardianMotherTongue: 'Urdu',
    guardianCaste: 'Pathan',
    monthlyFee: 4500,
  });
  const s2 = makeStudent({
    id: 's-2',
    fullName: 'Ayesha Khan',
    classId: 'cls-5b',
    guardianPhone: '+92 300 1234567',
    guardianCnic: '',
    monthlyFee: 3500,
  });
  const s3 = makeStudent({
    id: 's-3',
    fullName: 'Bilal Ahmed',
    guardianName: 'Imran Ahmed',
    guardianPhone: '03219876543',
    monthlyFee: 4000,
  });

  it('groups siblings with equivalent parent phone formats', () => {
    const groups = groupStudentsByFamily([s1, s2, s3], classes);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].students.length, 2);
    assert.equal(groups[0].totalMonthlyFee, 8000);
  });

  it('auto-fills existing parent profile and optional fields by phone', () => {
    const match = findMatchingParentInStudents([s1, s2, s3], '+92 300 1234567');
    assert.ok(match);
    assert.equal(match.guardianName, 'Tariq Khan');
    assert.equal(match.guardianCnic, '35202-1111111-1');
    assert.equal(match.guardianMotherTongue, 'Urdu');
    assert.equal(match.guardianCaste, 'Pathan');
    assert.equal(match.matchedStudentCount, 2);
  });

  it('allocates combined family discount and payment oldest-first across sibling invoices', () => {
    const inv1: FeeInvoice = {
      id: 'inv-1',
      instituteId: 'inst-1',
      studentId: 's-1',
      title: 'Nov Fee',
      term: 'November 2026',
      amountDue: 4500,
      amountPaid: 0,
      dueDate: '2026-11-10',
      status: 'overdue',
    };
    const inv2: FeeInvoice = {
      id: 'inv-2',
      instituteId: 'inst-1',
      studentId: 's-2',
      title: 'Dec Fee',
      term: 'December 2026',
      amountDue: 3500,
      amountPaid: 0,
      dueDate: '2026-12-10',
      status: 'unpaid',
    };
    const updates = allocateFamilyPayment({
      invoices: [inv2, inv1],
      totalDiscount: 1000,
      totalPayment: 5000,
      todayIso: '2026-12-21',
    });
    assert.equal(updates.length, 2);
    assert.equal(updates[0].invoiceId, 'inv-1');
    assert.equal(updates[0].addedDiscount, 1000);
    assert.equal(updates[0].addedPayment, 3500);
    assert.equal(updates[0].nextStatus, 'paid');
    assert.equal(updates[1].invoiceId, 'inv-2');
    assert.equal(updates[1].addedPayment, 1500);
    assert.equal(updates[1].nextStatus, 'partial');
  });
});
