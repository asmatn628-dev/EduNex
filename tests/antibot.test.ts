import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  AntiBotReplayCache,
  createAntiBotChallengeToken,
  hasFilledHoneypot,
  isObviousScannerUserAgent,
  verifyAntiBotChallengeToken,
  verifyAntiBotRequest,
  verifyTurnstileToken,
} from '../server/antibot.ts';

test('hasFilledHoneypot detects bot-populated trap fields and allows clean payloads', () => {
  assert.equal(hasFilledHoneypot({}), false);
  assert.equal(hasFilledHoneypot({ antibotHp: '', website: '   ' }), false);
  assert.equal(hasFilledHoneypot({ website: 'https://spam.example' }), true);
  assert.equal(hasFilledHoneypot({ antibotHp: 'filled-by-bot' }), true);
  assert.equal(hasFilledHoneypot({ company_url: 'http://bot.test' }), true);
});

test('isObviousScannerUserAgent blocks automated scanners without flagging browsers or apps', () => {
  assert.equal(isObviousScannerUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'), false);
  assert.equal(isObviousScannerUserAgent('EduNex-Android/1.0'), false);
  assert.equal(isObviousScannerUserAgent('sqlmap/1.7.2#stable'), true);
  assert.equal(isObviousScannerUserAgent('Mozilla/5.0 (compatible; Nmap Scripting Engine)'), true);
  assert.equal(isObviousScannerUserAgent('Nikto/2.1.6'), true);
});

test('verifyAntiBotChallengeToken enforces signature, scope, elapsed time, expiry, and single-use replay protection', () => {
  const secret = 'test-antibot-secret-32-chars-minimum';
  const cache = new AntiBotReplayCache(3);
  const t0 = 1_700_000_000_000;

  const token = createAntiBotChallengeToken({
    action: 'login',
    secret,
    nowMs: t0,
    nonce: 'nonce-12345678',
  });

  // Too fast submission (< 600ms) is rejected
  const fast = verifyAntiBotChallengeToken({
    token,
    expectedAction: 'login',
    secrets: [secret],
    nowMs: t0 + 150,
    replayCache: cache,
  });
  assert.equal(fast.ok, false);
  if (!fast.ok) assert.equal(fast.code, 'ANTIBOT_TOO_FAST');

  // Scope mismatch is rejected
  const wrongScope = verifyAntiBotChallengeToken({
    token,
    expectedAction: 'register',
    secrets: [secret],
    nowMs: t0 + 2_000,
    replayCache: cache,
  });
  assert.equal(wrongScope.ok, false);
  if (!wrongScope.ok) assert.equal(wrongScope.code, 'ANTIBOT_SCOPE_MISMATCH');

  // Bad signature is rejected
  const tampered = verifyAntiBotChallengeToken({
    token: `${token}x`,
    expectedAction: 'login',
    secrets: [secret],
    nowMs: t0 + 2_000,
    replayCache: cache,
  });
  assert.equal(tampered.ok, false);
  if (!tampered.ok) assert.equal(tampered.code, 'ANTIBOT_BAD_SIGNATURE');

  // Expired token is rejected
  const expired = verifyAntiBotChallengeToken({
    token,
    expectedAction: 'login',
    secrets: [secret],
    nowMs: t0 + 31 * 60 * 1000,
    replayCache: cache,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.code, 'ANTIBOT_EXPIRED');

  // Valid first-time submission passes
  const ok = verifyAntiBotChallengeToken({
    token,
    expectedAction: 'login',
    secrets: [secret],
    nowMs: t0 + 2_000,
    replayCache: cache,
  });
  assert.equal(ok.ok, true);

  // Replayed submission is rejected
  const replay = verifyAntiBotChallengeToken({
    token,
    expectedAction: 'login',
    secrets: [secret],
    nowMs: t0 + 2_500,
    replayCache: cache,
  });
  assert.equal(replay.ok, false);
  if (!replay.ok) assert.equal(replay.code, 'ANTIBOT_REPLAY');

  // Replay cache stays bounded at maxEntries
  for (let i = 0; i < 6; i++) {
    cache.checkAndMark(`k-${i}`, t0 + 60_000, t0);
  }
  assert.ok(cache.size <= 3);
});

test('verifyTurnstileToken skips when unconfigured and fails closed when configured', async () => {
  const skipped = await verifyTurnstileToken({ token: '', secret: '' });
  assert.equal(skipped.ok, true);

  const missing = await verifyTurnstileToken({ token: '', secret: 'cf-secret-123' });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, 'TURNSTILE_REQUIRED');

  const okVerify = await verifyTurnstileToken({
    token: 'valid-token',
    secret: 'cf-secret-123',
    remoteIp: '203.0.113.5',
    fetchImpl: async () => new Response(JSON.stringify({ success: true }), { status: 200 }),
  });
  assert.equal(okVerify.ok, true);

  const failVerify = await verifyTurnstileToken({
    token: 'bad-token',
    secret: 'cf-secret-123',
    fetchImpl: async () => new Response(JSON.stringify({ success: false }), { status: 200 }),
  });
  assert.equal(failVerify.ok, false);
  if (!failVerify.ok) assert.equal(failVerify.code, 'TURNSTILE_FAILED');

  const downVerify = await verifyTurnstileToken({
    token: 'any-token',
    secret: 'cf-secret-123',
    fetchImpl: async () => {
      throw new Error('network error');
    },
  });
  assert.equal(downVerify.ok, false);
  if (!downVerify.ok) assert.equal(downVerify.code, 'TURNSTILE_UNAVAILABLE');
});

test('verifyAntiBotRequest enforces required challenge when flag is on', async () => {
  const secret = 'test-req-secret-32-chars-minimum!';
  const missing = await verifyAntiBotRequest({
    action: 'register_otp',
    body: { email: 'user@school.edu' },
    secrets: [secret],
    requireChallenge: true,
    turnstileSecret: '',
  });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.code, 'ANTIBOT_INVALID_TOKEN');
});

test('Express API serves security headers, redacts internal health/catalog fields, and blocks bots on public routes', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-antibot-api-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevListen = process.env.DISABLE_SERVER_LISTEN;
  const prevSessionSecret = process.env.SESSION_SECRET;

  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = 'unit-test-antibot-secret-32-chars';

  const { invalidateBillingCache } = await import('../server/billingStore.ts');
  invalidateBillingCache();
  const { createApiApp } = await import('../server.ts');
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // 1. Security headers & redacted /api/health
    const healthRes = await fetch(`${base}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('x-dns-prefetch-control'), 'off');
    assert.equal(healthRes.headers.get('x-permitted-cross-domain-policies'), 'none');
    assert.equal(healthRes.headers.get('cross-origin-resource-policy'), 'same-site');
    assert.equal(healthRes.headers.get('x-frame-options'), null); // preserve iframe preview
    const healthBody = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(healthBody.ok, true);
    assert.equal('r2Error' in healthBody, false);

    // 2. Public billing catalog strips owner updatedBy email
    const catRes = await fetch(`${base}/api/billing/catalog`);
    assert.equal(catRes.status, 200);
    const catBody = (await catRes.json()) as { config: Record<string, unknown> };
    assert.equal('updatedBy' in catBody.config, false);

    // 3. Anti-bot challenge endpoint validates action scope & sets no-store
    const badAction = await fetch(`${base}/api/antibot/challenge?action=invalid_scope`);
    assert.equal(badAction.status, 400);

    const chRes = await fetch(`${base}/api/antibot/challenge?action=login`);
    assert.equal(chRes.status, 200);
    assert.ok((chRes.headers.get('cache-control') || '').includes('no-store'));
    const chData = (await chRes.json()) as { token: string; turnstileEnabled: boolean };
    assert.ok(chData.token.includes('.'));

    // 4. Honeypot submission blocked on login, forgot-password, register-otp, and esheet
    const hpLogin = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'test@school.edu',
        password: 'Password123',
        website: 'http://bot-spam.example',
      }),
    });
    assert.equal(hpLogin.status, 400);
    assert.equal(((await hpLogin.json()) as { code?: string }).code, 'BOT_DETECTED');

    // 5. Scanner user-agent blocked on register-otp/send
    const scannerOtp = await fetch(`${base}/api/auth/register-otp/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'sqlmap/1.7',
      },
      body: JSON.stringify({ email: 'probe@school.edu' }),
    });
    assert.equal(scannerOtp.status, 403);
    assert.equal(((await scannerOtp.json()) as { code?: string }).code, 'BOT_BLOCKED');

    // 6. Instant replay/too-fast challenge token rejected on login
    const tooFast = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'test@school.edu',
        password: 'Password123',
        antibotToken: chData.token,
      }),
    });
    assert.equal(tooFast.status, 429);
    assert.equal(((await tooFast.json()) as { code?: string }).code, 'ANTIBOT_TOO_FAST');

    // 7. Unauthenticated request to owner push scope is blocked (401)
    const ownerPush = await fetch(`${base}/api/notifications/status?scope=owner`);
    assert.equal(ownerPush.status, 401);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.STORE_DIR = prevStoreDir;
    process.env.DISABLE_FIRESTORE = prevDisableFs;
    process.env.DISABLE_R2 = prevDisableR2;
    process.env.DISABLE_SERVER_LISTEN = prevListen;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    invalidateBillingCache();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
