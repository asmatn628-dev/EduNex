import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  PLATFORM_FEATURE_CATALOG,
  computeBillingQuote,
  findDisabledAddonInQuote,
  getFeatureUnavailableMessage,
  isFeatureEnabled,
  normalizeDisabledFeatures,
  resolvePlatformFeatureKey,
} from '../src/utils/billing.ts';
import { packBillingConfig, unpackBillingConfig } from '../src/utils/billingCompact.ts';
import type { PlatformBillingConfig } from '../src/types/billing.ts';

test('normalizeDisabledFeatures filters unknown values, deduplicates, and expands short codes', () => {
  assert.deepEqual(
    normalizeDisabledFeatures(['sms', 'sm', 'aiScan', 'ai', 'es', 'unknown_key', '', null]),
    ['sms', 'aiScan', 'esheets'],
  );
  assert.deepEqual(normalizeDisabledFeatures(undefined), []);
  assert.equal(resolvePlatformFeatureKey('pd'), 'proDesign');
  assert.equal(resolvePlatformFeatureKey('attendance'), 'attendance');
  assert.equal(resolvePlatformFeatureKey('overview'), null);
});

test('isFeatureEnabled and getFeatureUnavailableMessage reflect global toggle state', () => {
  const cfg: PlatformBillingConfig = {
    ...DEFAULT_PLATFORM_BILLING_CONFIG,
    disabledFeatures: ['sms', 'esheets'],
  };

  assert.equal(isFeatureEnabled(cfg, 'sms'), false);
  assert.equal(isFeatureEnabled(cfg, 'esheets'), false);
  assert.equal(isFeatureEnabled(cfg, 'aiScan'), true);
  assert.equal(isFeatureEnabled(cfg, 'attendance'), true);
  assert.equal(isFeatureEnabled(null, 'sms'), true);

  assert.equal(getFeatureUnavailableMessage('sms'), 'SMS Alert Packs is temporarily unavailable.');
  assert.equal(
    getFeatureUnavailableMessage('esheets'),
    'E-Sheets Library is temporarily unavailable.',
  );

  // Every catalog entry has a unique key and short code
  const shortCodes = new Set(PLATFORM_FEATURE_CATALOG.map((item) => item.shortCode));
  assert.equal(shortCodes.size, PLATFORM_FEATURE_CATALOG.length);
});

test('computeBillingQuote zeroes out disabled add-ons and findDisabledAddonInQuote detects blocked purchases', () => {
  const firstSms = DEFAULT_PLATFORM_BILLING_CONFIG.smsPacks[0];
  const firstAi = DEFAULT_PLATFORM_BILLING_CONFIG.aiScanPacks[0];
  const cfgAllOn: PlatformBillingConfig = {
    ...DEFAULT_PLATFORM_BILLING_CONFIG,
    disabledFeatures: [],
  };

  const fullQuote = computeBillingQuote(cfgAllOn, {
    planId: 'tier_100',
    billingCycle: '3m',
    smsPackId: firstSms.id,
    includeProDesign: true,
    aiScanPackId: firstAi.id,
  });
  assert.equal(fullQuote.smsCreditsAdded, firstSms.credits);
  assert.equal(fullQuote.includeProDesign, true);
  assert.equal(fullQuote.aiScanCreditsAdded, firstAi.credits);

  const cfgAddonsOff: PlatformBillingConfig = {
    ...DEFAULT_PLATFORM_BILLING_CONFIG,
    disabledFeatures: ['sms', 'proDesign', 'aiScan'],
  };

  assert.equal(
    findDisabledAddonInQuote(cfgAddonsOff, {
      planId: 'tier_100',
      billingCycle: '3m',
      smsPackId: firstSms.id,
      includeProDesign: false,
      aiScanPackId: null,
    }),
    'sms',
  );
  assert.equal(
    findDisabledAddonInQuote(cfgAddonsOff, {
      planId: 'tier_100',
      billingCycle: '3m',
      smsPackId: null,
      includeProDesign: true,
      aiScanPackId: null,
    }),
    'proDesign',
  );
  assert.equal(
    findDisabledAddonInQuote(cfgAddonsOff, {
      planId: 'tier_100',
      billingCycle: '3m',
      smsPackId: null,
      includeProDesign: false,
      aiScanPackId: firstAi.id,
    }),
    'aiScan',
  );

  const filteredQuote = computeBillingQuote(cfgAddonsOff, {
    planId: 'tier_100',
    billingCycle: '3m',
    smsPackId: firstSms.id,
    includeProDesign: true,
    aiScanPackId: firstAi.id,
  });
  assert.equal(filteredQuote.smsPackId, null);
  assert.equal(filteredQuote.smsCreditsAdded, 0);
  assert.equal(filteredQuote.smsAmountPkr, 0);
  assert.equal(filteredQuote.includeProDesign, false);
  assert.equal(filteredQuote.proDesignAmountPkr, 0);
  assert.equal(filteredQuote.aiScanPackId, null);
  assert.equal(filteredQuote.aiScanCreditsAdded, 0);
  assert.equal(filteredQuote.aiScanAmountPkr, 0);
  assert.equal(filteredQuote.totalAmountPkr, filteredQuote.baseAmountPkr);
});

test('compact billing config packs and unpacks disabledFeatures losslessly', () => {
  const cfg: PlatformBillingConfig = {
    ...DEFAULT_PLATFORM_BILLING_CONFIG,
    disabledFeatures: ['sms', 'attendance', 'payroll', 'esheets'],
  };

  const packed = packBillingConfig(cfg);
  assert.deepEqual(packed.df, ['sm', 'at', 'pr', 'es']);

  const unpacked = unpackBillingConfig(packed);
  assert.deepEqual(unpacked.disabledFeatures, ['sms', 'attendance', 'payroll', 'esheets']);

  const emptyPacked = packBillingConfig({
    ...DEFAULT_PLATFORM_BILLING_CONFIG,
    disabledFeatures: [],
  });
  assert.equal(emptyPacked.df, undefined);
  assert.deepEqual(unpackBillingConfig(emptyPacked).disabledFeatures, []);
});

test('server billingStore persists disabledFeatures and blocks disabled add-ons & AI scans', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-feature-toggle-test-'));
  const prevStoreDir = process.env.STORE_DIR;
  process.env.STORE_DIR = tmpDir;

  const billingStore = await import('../server/billingStore.ts');
  billingStore.invalidateBillingCache();

  try {
    const firstSms = DEFAULT_PLATFORM_BILLING_CONFIG.smsPacks[0];
    const updatedCfg = await billingStore.updatePlatformBillingConfig(
      { disabledFeatures: ['sms', 'aiScan', 'esheets'] },
      'owner@edunex.pk',
    );
    assert.deepEqual(updatedCfg.disabledFeatures, ['sms', 'aiScan', 'esheets']);

    // Persisted reload returns the exact disabledFeatures
    billingStore.invalidateBillingCache();
    const reloadedCfg = await billingStore.getPlatformBillingConfig();
    assert.deepEqual(reloadedCfg.disabledFeatures, ['sms', 'aiScan', 'esheets']);

    // Submitting a billing request that includes disabled SMS add-on fails with temporarily unavailable
    await assert.rejects(
      () =>
        billingStore.createBillingRequest({
          instituteId: 'inst_ft_1',
          instituteName: 'Horizon Model High',
          instituteCode: 'HMH01',
          submittedByUserId: 'usr_1',
          submittedByName: 'Admin',
          quoteInput: {
            planId: 'tier_100',
            billingCycle: '3m',
            smsPackId: firstSms.id,
            includeProDesign: false,
            aiScanPackId: null,
          },
          paymentMethod: 'jazzcash',
          paymentAccountId: 'jazzcash',
          transactionRef: 'TID998877',
          senderName: 'Admin User',
        }),
      /temporarily unavailable/i,
    );

    // AI scan credit consumption throws FEATURE_TEMP_UNAVAILABLE when aiScan is disabled
    await assert.rejects(
      () => billingStore.consumeInstituteAiScanCredit('inst_ft_1'),
      (err: Error) => err.message === 'FEATURE_TEMP_UNAVAILABLE',
    );
  } finally {
    billingStore.invalidateBillingCache();
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
