import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  checkPaymentStatusWithWaFlow,
  classifyWaFlowResponse,
  computeWaFlowSignature,
  verifyPaymentScreenshotWithWaFlow,
  verifyWaFlowSignature,
} from '../server/waflow.ts';
import {
  applyWaFlowVerificationResult,
  createBillingRequest,
  invalidateBillingCache,
} from '../server/billingStore.ts';
import { createInstituteSnapshot, loadInstituteSnapshot } from '../server/cloudStore.ts';
import {
  packBillingRequestsTable,
  unpackBillingRequestsTable,
} from '../src/utils/billingCompact.ts';
import {
  computeResizedScreenshotDimensions,
  PAYMENT_SCREENSHOT_MAX_SIDE,
  PAYMENT_SCREENSHOT_QUALITY,
} from '../src/utils/paymentScreenshot.ts';
import {
  computeBillingQuote,
  DEFAULT_PLATFORM_BILLING_CONFIG,
} from '../src/utils/billing.ts';

test('WaFlow HMAC-SHA256 signature verification uses timing-safe compare and rejects tampered payloads', () => {
  const secret = 'test-receipt-secret-12345';
  const rawBody = Buffer.from(
    JSON.stringify({ source: 'edunex', orderId: 'pay_123', status: 'verified' }),
    'utf8',
  );
  const sig = computeWaFlowSignature(rawBody, secret);

  assert.match(sig, /^sha256=[0-9a-f]{64}$/);
  assert.equal(verifyWaFlowSignature(rawBody, sig, secret), true);
  assert.equal(verifyWaFlowSignature(rawBody, sig.toUpperCase().replace('SHA256=', 'sha256='), secret), true);

  // Tampered body, wrong secret, missing prefix, invalid length
  const tampered = Buffer.from(
    JSON.stringify({ source: 'edunex', orderId: 'pay_123', status: 'verified', amount: 1 }),
    'utf8',
  );
  assert.equal(verifyWaFlowSignature(tampered, sig, secret), false);
  assert.equal(verifyWaFlowSignature(rawBody, sig, 'wrong-secret'), false);
  assert.equal(verifyWaFlowSignature(rawBody, sig.replace('sha256=', ''), secret), false);
  assert.equal(verifyWaFlowSignature(rawBody, 'sha256=deadbeef', secret), false);
  assert.equal(verifyWaFlowSignature(rawBody, undefined, secret), false);
});

test('classifyWaFlowResponse maps verified, pending, and manual-review statuses accurately', () => {
  const verifiedStrict = classifyWaFlowResponse(
    { status: 'verified', verified: true },
    { requireVerifiedFlag: true },
  );
  assert.equal(verifiedStrict.action, 'approve');
  assert.equal(verifiedStrict.verificationStatus, 'verified');

  const unconfirmedVerified = classifyWaFlowResponse(
    { status: 'verified', verified: false },
    { requireVerifiedFlag: true },
  );
  assert.equal(unconfirmedVerified.action, 'manual_review');

  const callbackVerified = classifyWaFlowResponse(
    { status: 'verified' },
    { requireVerifiedFlag: false },
  );
  assert.equal(callbackVerified.action, 'approve');
  assert.equal(callbackVerified.verificationStatus, 'verified');

  const pending = classifyWaFlowResponse(
    { status: 'pending' },
    { requireVerifiedFlag: true },
  );
  assert.equal(pending.action, 'pending');
  assert.equal(pending.verificationStatus, 'pending');
  assert.equal(pending.message, 'Waiting for bank confirmation');

  for (const status of ['amount_mismatch', 'already_claimed', 'invalid'] as const) {
    const res = classifyWaFlowResponse(
      { status, reason: `Reason for ${status}` },
      { requireVerifiedFlag: true },
    );
    assert.equal(res.action, 'manual_review');
    assert.equal(res.verificationStatus, status);
    assert.equal(res.message, `Reason for ${status}`);
  }
});

test('screenshot dimension helper scales longest side to 1400px proportionally without upscaling or cropping', () => {
  assert.equal(PAYMENT_SCREENSHOT_MAX_SIDE, 1400);
  assert.equal(PAYMENT_SCREENSHOT_QUALITY, 0.82);

  // Portrait screenshot (e.g. phone capture 1080x2400 -> 630x1400)
  const portrait = computeResizedScreenshotDimensions(1080, 2400);
  assert.equal(portrait.resized, true);
  assert.equal(portrait.height, 1400);
  assert.equal(portrait.width, 630);

  // Landscape screenshot (2800x1400 -> 1400x700)
  const landscape = computeResizedScreenshotDimensions(2800, 1400);
  assert.equal(landscape.resized, true);
  assert.equal(landscape.width, 1400);
  assert.equal(landscape.height, 700);

  // Small image is never upscaled
  const small = computeResizedScreenshotDimensions(800, 600);
  assert.equal(small.resized, false);
  assert.equal(small.width, 800);
  assert.equal(small.height, 600);
});

test('compact billing requests table roundtrips WaFlow verification metadata', () => {
  const table = packBillingRequestsTable([
    {
      id: 'pay_wf_1',
      instituteId: 'inst_1',
      instituteName: 'Beacon School',
      instituteCode: 'BCN-1',
      submittedByUserId: 'u1',
      submittedByName: 'Admin',
      quote: computeBillingQuote(DEFAULT_PLATFORM_BILLING_CONFIG, {
        planId: 'tier_100',
        billingCycle: '3m',
        smsPackId: null,
        includeProDesign: false,
        aiScanPackId: null,
      }),
      paymentMethod: 'jazzcash',
      transactionRef: 'TID-WF-100',
      senderName: 'Beacon Admin',
      status: 'pending',
      createdAt: '2026-06-01T10:00:00.000Z',
      verificationStatus: 'amount_mismatch',
      verificationReason: 'Received Rs 1000 instead of Rs 1500',
      verificationSource: 'waflow',
    },
  ]);

  const unpacked = unpackBillingRequestsTable(table);
  assert.equal(unpacked.length, 1);
  assert.equal(unpacked[0].verificationStatus, 'amount_mismatch');
  assert.equal(unpacked[0].verificationReason, 'Received Rs 1000 instead of Rs 1500');
  assert.equal(unpacked[0].verificationSource, 'waflow');
});

test('WaFlow outbound verify & status calls send exact auth/payload and auto-activation is idempotent', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-waflow-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevWfUrl = process.env.WAFLOW_BASE_URL;
  const prevWfSecret = process.env.PAYMENT_RECEIPT_SECRET;
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;

  const receivedRequests: Array<{
    method: string;
    url: string;
    auth?: string;
    body?: Record<string, unknown>;
  }> = [];

  const r2Objects = new Map<string, string>();
  const mockServer = http.createServer((req, res) => {
    const urlObj = new URL(req.url || '/', 'http://127.0.0.1');
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');

      // Minimal mock R2 shard backend for cloudStore
      if (urlObj.pathname === '/shard') {
        const inst = String(req.headers['x-institute-id'] || '');
        const name = urlObj.searchParams.get('name') || '';
        const key = `${inst}/${name}`;
        if (req.method === 'GET') {
          const val = r2Objects.get(key);
          if (!val) {
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'not found' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(val);
          return;
        }
        if (req.method === 'PUT') {
          r2Objects.set(key, raw);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true }));
          return;
        }
      }

      receivedRequests.push({
        method: req.method || '',
        url: req.url || '',
        auth: req.headers.authorization,
        body: raw ? (JSON.parse(raw) as Record<string, unknown>) : undefined,
      });

      res.writeHead(200, { 'Content-Type': 'application/json' });
      if (req.url === '/api/internal/verify-payment-screenshot') {
        res.end(JSON.stringify({ status: 'pending' }));
        return;
      }
      if (req.url?.startsWith('/api/internal/verify-payment-status/')) {
        res.end(JSON.stringify({ status: 'verified', verified: true }));
        return;
      }
      res.end(JSON.stringify({ status: 'invalid' }));
    });
  });

  await new Promise<void>((resolve) => mockServer.listen(0, '127.0.0.1', () => resolve()));
  const addr = mockServer.address();
  assert.ok(addr && typeof addr === 'object');

  process.env.STORE_DIR = tmpDir;
  process.env.WAFLOW_BASE_URL = `http://127.0.0.1:${addr.port}`;
  process.env.PAYMENT_RECEIPT_SECRET = 'wf-secret-xyz';
  process.env.R2_URL = `http://127.0.0.1:${addr.port}`;
  process.env.R2_SYNC_TOKEN = 'test-r2-token';
  invalidateBillingCache();

  try {
    const verifyRes = await verifyPaymentScreenshotWithWaFlow({
      orderId: 'pay_test/1',
      expectedAmount: 1500,
      imageBase64: 'YWJj',
      mimeType: 'image/webp',
      phone: '03001234567',
      callbackUrl: 'https://edunex.example/api/payments/waflow-callback',
    });
    assert.equal(verifyRes.ok, true);
    assert.equal(verifyRes.result.action, 'pending');
    assert.equal(verifyRes.result.message, 'Waiting for bank confirmation');

    const statusRes = await checkPaymentStatusWithWaFlow('pay_test/1');
    assert.equal(statusRes.ok, true);
    assert.equal(statusRes.result.action, 'approve');

    assert.equal(receivedRequests.length, 2);
    assert.equal(receivedRequests[0].method, 'POST');
    assert.equal(receivedRequests[0].url, '/api/internal/verify-payment-screenshot');
    assert.equal(receivedRequests[0].auth, 'Bearer wf-secret-xyz');
    assert.equal(receivedRequests[0].body?.source, 'edunex');
    assert.equal(receivedRequests[0].body?.orderId, 'pay_test/1');
    assert.equal(receivedRequests[0].body?.expectedAmount, 1500);
    assert.equal(receivedRequests[0].body?.imageBase64, 'YWJj');
    assert.equal(receivedRequests[0].body?.mimeType, 'image/webp');
    assert.equal(receivedRequests[0].body?.phone, '03001234567');
    assert.equal(
      receivedRequests[0].body?.callbackUrl,
      'https://edunex.example/api/payments/waflow-callback',
    );
    assert.equal(receivedRequests[1].method, 'GET');
    assert.equal(
      receivedRequests[1].url,
      '/api/internal/verify-payment-status/pay_test%2F1?source=edunex',
    );
    assert.equal(receivedRequests[1].auth, 'Bearer wf-secret-xyz');

    // Create an institute + pending billing request and test idempotent activation
    const instId = 'inst_wf_idempotent';
    await createInstituteSnapshot({
      institute: {
        id: instId,
        name: 'WaFlow Academy',
        code: 'WFA-01',
        tagline: 'Quality education',
        address: 'Lahore',
        phone: '03001234567',
        email: 'admin@waflow.test',
        instituteType: 'school',
        academicYear: '2026-2027',
        createdAt: new Date().toISOString(),
        subscription: {
          planId: 'free',
          studentLimit: 10,
          expiresAt: null,
          proDesignExpiresAt: null,
          smsCredits: 0,
          aiScanCredits: 0,
          updatedAt: new Date().toISOString(),
        },
      },
      adminUser: {
        id: 'usr_wf_admin',
        instituteId: instId,
        role: 'admin',
        displayName: 'WaFlow Admin',
        email: 'admin@waflow.test',
        passwordHash: 'hash',
        linkedStudentIds: [],
        createdAt: new Date().toISOString(),
      },
    });

    const reqDoc = await createBillingRequest({
      instituteId: instId,
      instituteName: 'WaFlow Academy',
      instituteCode: 'WFA-01',
      submittedByUserId: 'usr_wf_admin',
      submittedByName: 'WaFlow Admin',
      quoteInput: {
        planId: 'tier_100',
        billingCycle: '3m',
        smsPackId: 'sms_500',
        includeProDesign: false,
        aiScanPackId: null,
      },
      paymentMethod: 'jazzcash',
      transactionRef: 'TID-WF-IDEMP-1',
      senderName: 'WaFlow Admin',
    });

    const first = await applyWaFlowVerificationResult({
      orderId: reqDoc.id,
      action: 'approve',
      verificationStatus: 'verified',
      message: 'Verified automatically',
    });
    assert.equal(first.newlyApproved, true);
    assert.equal(first.request.status, 'approved');
    assert.equal(first.subscription?.planId, 'tier_100');
    assert.equal(first.subscription?.smsCredits, 500);

    // Second duplicate callback must NOT double-credit SMS credits or extend expiry again
    const second = await applyWaFlowVerificationResult({
      orderId: reqDoc.id,
      action: 'approve',
      verificationStatus: 'verified',
      message: 'Verified automatically',
    });
    assert.equal(second.alreadyApproved, true);
    assert.equal(second.subscription, null);

    const loaded = await loadInstituteSnapshot(instId);
    assert.equal(loaded?.bucket.institute.subscription?.smsCredits, 500);
    assert.equal(loaded?.bucket.institute.subscription?.planId, 'tier_100');

    // Amount mismatch defense-in-depth: even if action==='approve', wrong reportedAmount holds for review
    const reqMismatch = await createBillingRequest({
      instituteId: instId,
      instituteName: 'WaFlow Academy',
      instituteCode: 'WFA-01',
      submittedByUserId: 'usr_wf_admin',
      submittedByName: 'WaFlow Admin',
      quoteInput: {
        planId: 'tier_100',
        billingCycle: '3m',
        smsPackId: null,
        includeProDesign: false,
        aiScanPackId: null,
      },
      paymentMethod: 'jazzcash',
      transactionRef: 'TID-WF-MISMATCH-1',
      senderName: 'WaFlow Admin',
    });
    const held = await applyWaFlowVerificationResult({
      orderId: reqMismatch.id,
      action: 'approve',
      verificationStatus: 'verified',
      message: 'Verified',
      reportedAmount: 1000, // expected 1500
    });
    assert.equal(held.request.status, 'pending');
    assert.equal(held.request.verificationStatus, 'amount_mismatch');
    assert.equal(held.subscription, null);
    assert.match(held.request.verificationReason || '', /1,000.*1,500/);
  } finally {
    mockServer.close();
    invalidateBillingCache();
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    if (prevWfUrl === undefined) delete process.env.WAFLOW_BASE_URL;
    else process.env.WAFLOW_BASE_URL = prevWfUrl;
    if (prevWfSecret === undefined) delete process.env.PAYMENT_RECEIPT_SECRET;
    else process.env.PAYMENT_RECEIPT_SECRET = prevWfSecret;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('resolveWaFlowCallbackUrl handles bare and prefixed production URLs without double-protocol', async () => {
  const { resolveWaFlowCallbackUrl } = await import('../server/waflow.ts');
  const prevPublic = process.env.PUBLIC_APP_URL;
  const prevApp = process.env.APP_URL;
  const prevVercel = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  delete process.env.PUBLIC_APP_URL;
  delete process.env.APP_URL;
  try {
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'edunex.vercel.app';
    assert.equal(
      resolveWaFlowCallbackUrl(),
      'https://edunex.vercel.app/api/payments/waflow-callback',
    );
    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'https://edunex.pk/';
    assert.equal(
      resolveWaFlowCallbackUrl(),
      'https://edunex.pk/api/payments/waflow-callback',
    );
  } finally {
    if (prevPublic === undefined) delete process.env.PUBLIC_APP_URL;
    else process.env.PUBLIC_APP_URL = prevPublic;
    if (prevApp === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevApp;
    if (prevVercel === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevVercel;
  }

  // orderId mismatch is held for manual review
  const mismatch = classifyWaFlowResponse(
    { status: 'verified', verified: true, orderId: 'pay_other_order' },
    { requireVerifiedFlag: true, expectedOrderId: 'pay_expected_order' },
  );
  assert.equal(mismatch.action, 'manual_review');
  assert.equal(mismatch.verificationStatus, 'invalid');
});

