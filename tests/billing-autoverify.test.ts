import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  isPaymentAccountAutoVerifyEnabled,
  sanitizeLast4Digits,
  validatePaymentSubmissionInput,
} from '../src/utils/billing.ts';
import {
  packBillingConfig,
  packBillingRequest,
  unpackBillingConfig,
  unpackBillingRequest,
} from '../src/utils/billingCompact.ts';
import type { BillingPaymentRequest } from '../src/types/billing.ts';

test('sanitizeLast4Digits keeps only the trailing 4 numeric digits', () => {
  assert.equal(sanitizeLast4Digits('0300-1234567'), '4567');
  assert.equal(sanitizeLast4Digits('48 21'), '4821');
  assert.equal(sanitizeLast4Digits('ab9'), '9');
  assert.equal(sanitizeLast4Digits(''), '');
  assert.equal(sanitizeLast4Digits(null), '');
});

test('validatePaymentSubmissionInput accepts screenshot-only or details-only and rejects incomplete input', () => {
  assert.deepEqual(
    validatePaymentSubmissionInput({
      proofKey: 'receipts/inst1/proof.webp',
      transactionRef: '',
      senderName: '',
    }),
    { ok: true, hasProof: true, hasDetails: false },
  );

  assert.deepEqual(
    validatePaymentSubmissionInput({
      proofKey: '',
      transactionRef: 'TID12345',
      senderName: 'Ali Raza',
      senderAccountLast4: '4821',
    }),
    { ok: true, hasProof: false, hasDetails: true },
  );

  const missingBoth = validatePaymentSubmissionInput({
    proofKey: '',
    transactionRef: '',
    senderName: '',
  });
  assert.equal(missingBoth.ok, false);

  const badLast4 = validatePaymentSubmissionInput({
    proofKey: 'receipts/inst1/proof.webp',
    senderAccountLast4: '123',
  });
  assert.equal(badLast4.ok, false);

  const shortTid = validatePaymentSubmissionInput({
    proofKey: 'receipts/inst1/proof.webp',
    transactionRef: '12',
  });
  assert.equal(shortTid.ok, false);
});

test('isPaymentAccountAutoVerifyEnabled requires both enabled and autoVerify', () => {
  assert.equal(isPaymentAccountAutoVerifyEnabled({ enabled: true, autoVerify: true }), true);
  assert.equal(isPaymentAccountAutoVerifyEnabled({ enabled: true, autoVerify: false }), false);
  assert.equal(isPaymentAccountAutoVerifyEnabled({ enabled: true }), false);
  assert.equal(isPaymentAccountAutoVerifyEnabled({ enabled: false, autoVerify: true }), false);
  assert.equal(isPaymentAccountAutoVerifyEnabled(null), false);
});

test('compact billing config and request roundtrip autoVerify and optional transaction details', () => {
  const cfg = {
    ...DEFAULT_PLATFORM_BILLING_CONFIG,
    paymentAccounts: DEFAULT_PLATFORM_BILLING_CONFIG.paymentAccounts.map((acct) =>
      acct.method === 'jazzcash'
        ? { ...acct, enabled: true, autoVerify: true }
        : { ...acct, enabled: true, autoVerify: false },
    ),
  };

  const unpackedCfg = unpackBillingConfig(packBillingConfig(cfg));
  const jc = unpackedCfg.paymentAccounts.find((a) => a.method === 'jazzcash');
  const ep = unpackedCfg.paymentAccounts.find((a) => a.method === 'easypaisa');
  assert.equal(jc?.autoVerify, true);
  assert.equal(ep?.autoVerify, false);

  const txAt = '2026-06-15T14:30:00.000Z';
  const req: BillingPaymentRequest = {
    id: 'ord_test_1',
    instituteId: 'inst_1',
    instituteName: 'Beacon Model School',
    instituteCode: 'BMS100',
    submittedByUserId: 'usr_1',
    submittedByName: 'Admin User',
    quote: {
      planId: 'tier_100',
      planName: 'Starter 100',
      billingCycle: '3m',
      months: 3,
      baseAmountPkr: 1500,
      smsPackId: null,
      smsCreditsAdded: 0,
      smsAmountPkr: 0,
      includeProDesign: false,
      proDesignMonths: 0,
      proDesignAmountPkr: 0,
      aiScanPackId: null,
      aiScanCreditsAdded: 0,
      aiScanAmountPkr: 0,
      totalAmountPkr: 1500,
      isEmpty: false,
    },
    paymentMethod: 'jazzcash',
    paymentAccountId: 'jazzcash',
    paymentAccountLabel: 'JazzCash',
    transactionRef: '',
    senderName: 'Ayesha Khan',
    senderAccountLast4: '4821',
    senderBank: 'Meezan Bank',
    transactionAt: txAt,
    proofKey: 'receipts/inst_1/slip.webp',
    proofMimeType: 'image/webp',
    proofFileName: 'slip.webp',
    status: 'pending',
    createdAt: '2026-06-15T14:35:00.000Z',
  };

  const unpackedReq = unpackBillingRequest(packBillingRequest(req), unpackedCfg);
  assert.equal(unpackedReq.senderAccountLast4, '4821');
  assert.equal(unpackedReq.senderBank, 'Meezan Bank');
  assert.equal(unpackedReq.transactionAt, txAt);
  assert.equal(unpackedReq.transactionRef, '');
});

test('billingStore persists autoVerify per account and supports screenshot-only & detailed submissions', async () => {
  const prevStoreDir = process.env.STORE_DIR;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-billing-av-'));
  process.env.STORE_DIR = tmpDir;

  const billingStore = await import('../server/billingStore.ts');
  billingStore.invalidateBillingCache();

  try {
    const savedCfg = await billingStore.updatePlatformBillingConfig(
      {
        paymentAccounts: [
          {
            id: 'jazzcash',
            method: 'jazzcash',
            label: 'JazzCash',
            accountTitle: 'EduNex Pvt',
            accountNumber: '03001112233',
            enabled: true,
            autoVerify: true,
          },
          {
            id: 'easypaisa',
            method: 'easypaisa',
            label: 'EasyPaisa',
            accountTitle: 'EduNex Pvt',
            accountNumber: '03451112233',
            enabled: true,
            autoVerify: false,
          },
          {
            id: 'meezan',
            method: 'bank',
            label: 'Meezan Bank',
            bankName: 'Meezan Bank',
            accountTitle: 'EduNex Pvt',
            accountNumber: '01010101010101',
            enabled: false,
            autoVerify: true,
          },
        ],
      },
      'owner@edunex.app',
    );

    assert.equal(billingStore.isAccountAutoVerifyEnabled(savedCfg, 'jazzcash', 'jazzcash'), true);
    assert.equal(billingStore.isAccountAutoVerifyEnabled(savedCfg, 'easypaisa', 'easypaisa'), false);
    assert.equal(billingStore.isAccountAutoVerifyEnabled(savedCfg, 'bank', 'meezan'), false);

    // Screenshot-only order #1 (no TID, no sender name)
    const req1 = await billingStore.createBillingRequest({
      instituteId: 'inst_av_1',
      instituteName: 'Crescent Academy',
      instituteCode: 'CA01',
      submittedByUserId: 'u_1',
      submittedByName: 'Principal',
      quoteInput: {
        planId: 'tier_100',
        billingCycle: '3m',
        smsPackId: null,
        includeProDesign: false,
        aiScanPackId: null,
      },
      paymentMethod: 'jazzcash',
      paymentAccountId: 'jazzcash',
      transactionRef: '',
      senderName: '',
      proofKey: 'receipts/inst_av_1/shot1.webp',
      proofMimeType: 'image/webp',
      proofFileName: 'shot1.webp',
    });
    assert.equal(req1.transactionRef, '');
    assert.equal(req1.proofKey, 'receipts/inst_av_1/shot1.webp');

    // Second screenshot-only order should NOT collide on empty TID
    const req2 = await billingStore.createBillingRequest({
      instituteId: 'inst_av_1',
      instituteName: 'Crescent Academy',
      instituteCode: 'CA01',
      submittedByUserId: 'u_1',
      submittedByName: 'Principal',
      quoteInput: {
        planId: 'tier_100',
        billingCycle: '3m',
        smsPackId: null,
        includeProDesign: false,
        aiScanPackId: null,
      },
      paymentMethod: 'easypaisa',
      paymentAccountId: 'easypaisa',
      transactionRef: '',
      senderName: 'Bilal Ahmed',
      senderAccountLast4: '0345-9876',
      senderBank: 'SadaPay',
      transactionAt: '2026-06-15T10:15:00.000Z',
      proofKey: 'receipts/inst_av_1/shot2.webp',
      proofMimeType: 'image/webp',
      proofFileName: 'shot2.webp',
    });
    assert.equal(req2.senderAccountLast4, '9876');
    assert.equal(req2.senderBank, 'SadaPay');
    assert.equal(req2.transactionAt, '2026-06-15T10:15:00.000Z');
  } finally {
    billingStore.invalidateBillingCache();
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('suspendVersionAutoRefresh is ref-counted and idempotent across overlapping pauses', async () => {
  const { isVersionAutoRefreshSuspended, suspendVersionAutoRefresh } = await import(
    '../src/services/versionCheck.ts'
  );
  assert.equal(isVersionAutoRefreshSuspended(), false);

  const releaseModal = suspendVersionAutoRefresh('payment-proof-modal');
  const releasePicker = suspendVersionAutoRefresh('payment-proof-picker');
  assert.equal(isVersionAutoRefreshSuspended(), true);

  // Calling release multiple times must not decrement twice
  releasePicker(0);
  releasePicker(0);
  assert.equal(isVersionAutoRefreshSuspended(), true);

  releaseModal(0);
  assert.equal(isVersionAutoRefreshSuspended(), false);
});

test('suspendVersionAutoRefresh is ref-counted and idempotent across overlapping pauses', async () => {
  const { isVersionAutoRefreshSuspended, suspendVersionAutoRefresh } = await import(
    '../src/services/versionCheck.ts'
  );
  assert.equal(isVersionAutoRefreshSuspended(), false);

  const releaseModal = suspendVersionAutoRefresh('payment-proof-modal');
  const releasePicker = suspendVersionAutoRefresh('payment-proof-picker');
  assert.equal(isVersionAutoRefreshSuspended(), true);

  // Calling release multiple times must not decrement twice
  releasePicker(0);
  releasePicker(0);
  assert.equal(isVersionAutoRefreshSuspended(), true);

  releaseModal(0);
  assert.equal(isVersionAutoRefreshSuspended(), false);
});
