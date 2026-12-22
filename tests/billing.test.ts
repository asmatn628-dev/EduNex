import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  addMonthsIso,
  applyApprovedQuoteToSubscription,
  canAddNewStudents,
  computeBillingQuote,
  getEffectiveStudentLimit,
  isProDesignActive,
  normalizeSubscription,
} from '../src/utils/billing.ts';

test('default billing catalog matches approved PKR pricing', () => {
  const std = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'standard');
  const growth = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'growth');
  const unlimited = DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === 'unlimited');
  assert.ok(std && growth && unlimited);
  assert.deepEqual(std.pricing, { '3m': 2500, '6m': 4500, '12m': 8000 });
  assert.deepEqual(growth.pricing, { '3m': 5000, '6m': 9000, '12m': 16000 });
  assert.deepEqual(unlimited.pricing, { '3m': 9000, '6m': 16200, '12m': 28800 });
  assert.equal(DEFAULT_PLATFORM_BILLING_CONFIG.freeStudentLimit, 50);
  assert.deepEqual(DEFAULT_PLATFORM_BILLING_CONFIG.proDesign.pricing, {
    '3m': 1500,
    '6m': 2700,
    '12m': 4800,
  });
});

test('computeBillingQuote calculates base plans, add-ons, and add-on-only orders', () => {
  const fullQuote = computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
    planId: 'standard',
    billingCycle: '6m',
    smsPackId: 'sms_1500',
    includeProDesign: true,
    aiScanPackId: 'ai_300',
  });
  assert.equal(fullQuote.isEmpty, false);
  assert.equal(fullQuote.baseAmountPkr, 4500);
  assert.equal(fullQuote.smsAmountPkr, 4000);
  assert.equal(fullQuote.smsCreditsAdded, 1500);
  assert.equal(fullQuote.proDesignAmountPkr, 2700);
  assert.equal(fullQuote.proDesignMonths, 6);
  assert.equal(fullQuote.aiScanAmountPkr, 3600);
  assert.equal(fullQuote.aiScanCreditsAdded, 300);
  assert.equal(fullQuote.totalAmountPkr, 4500 + 4000 + 2700 + 3600);

  const addOnOnly = computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
    planId: null,
    billingCycle: 'none',
    smsPackId: 'sms_500',
    includeProDesign: false,
    aiScanPackId: 'ai_100',
  });
  assert.equal(addOnOnly.isEmpty, false);
  assert.equal(addOnOnly.baseAmountPkr, 0);
  assert.equal(addOnOnly.totalAmountPkr, 3000);
});

test('canAddNewStudents enforces 50-student limit on Free and expired paid plans', () => {
  const now = Date.parse('2026-06-15T12:00:00.000Z');
  const freeSub = normalizeSubscription(null);
  assert.equal(canAddNewStudents(freeSub, 49, 1, now).allowed, true);
  assert.equal(canAddNewStudents(freeSub, 50, 1, now).allowed, false);
  assert.equal(canAddNewStudents(freeSub, 50, 1, now).limit, 50);

  const expiredPaid = normalizeSubscription({
    planId: 'growth',
    studentLimit: 750,
    expiresAt: '2026-06-01T00:00:00.000Z',
    proDesignExpiresAt: '2026-06-01T00:00:00.000Z',
    smsCredits: 100,
    aiScanCredits: 25,
  });
  assert.equal(getEffectiveStudentLimit(expiredPaid, now), 50);
  assert.equal(isProDesignActive(expiredPaid, now), false);
  assert.equal(canAddNewStudents(expiredPaid, 50, 1, now).allowed, false);
  assert.equal(canAddNewStudents(expiredPaid, 50, 1, now).isExpiredPaidPlan, true);
  // Existing students under 50 remain allowed
  assert.equal(canAddNewStudents(expiredPaid, 45, 1, now).allowed, true);

  const activeUnlimited = normalizeSubscription({
    planId: 'unlimited',
    studentLimit: null,
    expiresAt: '2026-12-01T00:00:00.000Z',
  });
  assert.equal(canAddNewStudents(activeUnlimited, 5000, 1, now).allowed, true);
  assert.equal(canAddNewStudents(activeUnlimited, 5000, 1, now).limit, null);
});

test('early renewal stacks months onto existing future expiry for plan and Pro Design', () => {
  const now = Date.parse('2026-06-01T00:00:00.000Z');
  const existingExpiry = '2026-08-01T00:00:00.000Z';
  const stacked = addMonthsIso(existingExpiry, 3, now);
  assert.equal(stacked, '2026-11-01T00:00:00.000Z');

  const currentSub = normalizeSubscription({
    planId: 'standard',
    studentLimit: 250,
    expiresAt: existingExpiry,
    proDesignExpiresAt: '2026-07-15T00:00:00.000Z',
    smsCredits: 200,
    aiScanCredits: 50,
  });

  const quote = computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
    planId: 'growth',
    billingCycle: '6m',
    smsPackId: 'sms_500',
    includeProDesign: true,
    aiScanPackId: 'ai_100',
  });

  const next = applyApprovedQuoteToSubscription(
    currentSub,
    quote,
    DEFAULT_PLATFORM_BILLING_CONFIG,
    'admin@example.com',
    now,
  );
  assert.equal(next.planId, 'growth');
  assert.equal(next.studentLimit, 750);
  assert.equal(next.expiresAt, '2027-02-01T00:00:00.000Z');
  assert.equal(next.proDesignExpiresAt, '2027-01-15T00:00:00.000Z');
  assert.equal(next.smsCredits, 700);
  assert.equal(next.aiScanCredits, 150);
  assert.equal(isProDesignActive(next, now), true);
});

test('designated owner Google emails are recognized as Super Admins', async () => {
  const { isSuperAdminEmail } = await import('../server/billingStore.ts');
  assert.equal(isSuperAdminEmail('asmatullah9327@gmail.com'), true);
  assert.equal(isSuperAdminEmail('AsmatDevAd@gmail.com'), true);
  assert.equal(isSuperAdminEmail('random.school@example.com'), false);
  assert.equal(isSuperAdminEmail(''), false);
});
