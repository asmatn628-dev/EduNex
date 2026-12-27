import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_OTP_MAX_ATTEMPTS,
  ADMIN_OTP_RESEND_COOLDOWN_MS,
  ADMIN_OTP_TTL_MS,
  buildAdminOtpEmail,
  buildRegistrationOtpEmail,
  computeEmailChallengeId,
  DEFAULT_RESEND_FROM_EMAIL,
  escapeHtml,
  generateOtpCode,
  generateOtpSalt,
  getResendConfig,
  hashOtpCode,
  isValidEmail,
  isValidOtpCode,
  maskEmail,
  normalizeEmail,
  type OtpChallengeStore,
  prepareAdminOtpChallenge,
  sendEmailViaResend,
  signEmailVerificationToken,
  type StoredOtpChallenge,
  verifyAdminOtpChallenge,
  verifyEmailVerificationToken,
  verifyOtpHash,
} from '../server/emailOtp.ts';
import {
  isLegalOrInfoPage,
  resolvePublicPageFromPathname,
} from '../src/utils/publicPages.ts';

function createMemoryOtpStore(): OtpChallengeStore {
  const map = new Map<string, StoredOtpChallenge>();
  return {
    async get(id) {
      return map.get(id) ?? null;
    },
    async set(id, record) {
      map.set(id, { ...record });
    },
    async delete(id) {
      map.delete(id);
    },
  };
}

test('emailOtp normalizes, validates, and masks emails safely', () => {
  assert.equal(normalizeEmail('  Principal@School.EDU '), 'principal@school.edu');
  assert.equal(isValidEmail('principal@school.edu'), true);
  assert.equal(isValidEmail('not-an-email'), false);
  assert.equal(isValidEmail(''), false);
  assert.equal(isValidOtpCode('123456'), true);
  assert.equal(isValidOtpCode('12345'), false);
  assert.equal(isValidOtpCode('12345a'), false);
  assert.equal(maskEmail('principal@school.edu'), 'pr***l@school.edu');
  assert.equal(maskEmail('ab@school.edu'), 'a***@school.edu');
  assert.equal(escapeHtml('<script>"x\'&'), '&lt;script&gt;&quot;x&#39;&amp;');
});

test('OTP generation and HMAC verification enforce exact match and salt isolation', () => {
  const code = generateOtpCode();
  assert.match(code, /^\d{6}$/);
  const salt1 = generateOtpSalt();
  const salt2 = generateOtpSalt();
  const secret = 'test-secret-key';

  const hash1 = hashOtpCode(code, salt1, secret);
  assert.equal(verifyOtpHash(code, salt1, hash1, secret), true);
  assert.equal(verifyOtpHash('000000', salt1, hash1, secret), false);
  assert.equal(verifyOtpHash(code, salt2, hash1, secret), false);
  assert.equal(verifyOtpHash(code, salt1, hash1, 'wrong-secret'), false);
});

test('buildAdminOtpEmail escapes untrusted display and institute names', () => {
  const mail = buildAdminOtpEmail({
    otp: '482913',
    recipientName: '<img src=x onerror=alert(1)>',
    instituteName: 'Beacon & "Rising" School',
    expiresMinutes: 10,
  });
  assert.ok(mail.subject.includes('482913'));
  assert.ok(mail.text.includes('482913'));
  assert.ok(mail.html.includes('482913'));
  assert.ok(!mail.html.includes('<img src=x'));
  assert.ok(mail.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(mail.html.includes('Beacon &amp; &quot;Rising&quot; School'));
  assert.ok(mail.text.includes('verify@edunex.pk'));
  assert.ok(mail.html.includes('verify@edunex.pk'));
});

test('prepare and verify OTP enforce cooldown, single-use, expiry, and attempt lockout', async () => {
  const store = createMemoryOtpStore();
  const secret = 'server-otp-secret';
  const email = 'admin@academy.edu';
  const baseTime = 1_700_000_000_000;

  const issued = await prepareAdminOtpChallenge({
    email,
    secret,
    store,
    now: baseTime,
    codeOverride: '654321',
  });
  assert.equal(issued.ok, true);
  if (!issued.ok) return;

  // Immediate resend hits cooldown
  const tooSoon = await prepareAdminOtpChallenge({
    email,
    secret,
    store,
    now: baseTime + 5_000,
    codeOverride: '111111',
  });
  assert.equal(tooSoon.ok, false);
  if (!tooSoon.ok) {
    assert.equal(tooSoon.status, 429);
    assert.ok((tooSoon.retryAfterSeconds ?? 0) > 0);
  }

  // Wrong code decrements remaining attempts
  const bad = await verifyAdminOtpChallenge({
    email,
    code: '123456',
    secret,
    store,
    now: baseTime + 2_000,
  });
  assert.equal(bad.ok, false);
  if (!bad.ok) {
    assert.equal(bad.status, 401);
    assert.equal(bad.remainingAttempts, ADMIN_OTP_MAX_ATTEMPTS - 1);
  }

  // Valid code succeeds and consumes challenge (single-use)
  const good = await verifyAdminOtpChallenge({
    email,
    code: '654321',
    secret,
    store,
    now: baseTime + 3_000,
  });
  assert.equal(good.ok, true);

  const replay = await verifyAdminOtpChallenge({
    email,
    code: '654321',
    secret,
    store,
    now: baseTime + 4_000,
  });
  assert.equal(replay.ok, false);
  if (!replay.ok) assert.equal(replay.status, 401);

  // Expiry check
  const nextIssue = await prepareAdminOtpChallenge({
    email,
    secret,
    store,
    now: baseTime + ADMIN_OTP_RESEND_COOLDOWN_MS + 1_000,
    codeOverride: '222333',
  });
  assert.equal(nextIssue.ok, true);
  const expired = await verifyAdminOtpChallenge({
    email,
    code: '222333',
    secret,
    store,
    now: baseTime + ADMIN_OTP_RESEND_COOLDOWN_MS + ADMIN_OTP_TTL_MS + 5_000,
  });
  assert.equal(expired.ok, false);
  if (!expired.ok) assert.equal(expired.status, 401);

  // Lockout after max invalid attempts
  const lockIssue = await prepareAdminOtpChallenge({
    email,
    secret,
    store,
    now: baseTime + ADMIN_OTP_RESEND_COOLDOWN_MS * 3,
    codeOverride: '999888',
  });
  assert.equal(lockIssue.ok, true);
  for (let i = 1; i <= ADMIN_OTP_MAX_ATTEMPTS; i += 1) {
    const attempt = await verifyAdminOtpChallenge({
      email,
      code: '000001',
      secret,
      store,
      now: baseTime + ADMIN_OTP_RESEND_COOLDOWN_MS * 3 + i * 100,
    });
    assert.equal(attempt.ok, false);
    if (!attempt.ok) {
      if (i === ADMIN_OTP_MAX_ATTEMPTS) {
        assert.equal(attempt.status, 429);
        assert.equal(attempt.remainingAttempts, 0);
      } else {
        assert.equal(attempt.status, 401);
      }
    }
  }
  assert.equal(await store.get(computeEmailChallengeId(email)), null);
});

test('sendEmailViaResend defaults sender to verify@edunex.pk, checks API key, and sanitizes errors', async () => {
  assert.equal(DEFAULT_RESEND_FROM_EMAIL, 'EduNex <verify@edunex.pk>');
  assert.equal(getResendConfig({}).configured, false);
  assert.equal(getResendConfig({}).fromEmail, 'EduNex <verify@edunex.pk>');
  assert.equal(getResendConfig({ RESEND_API_KEY: 're_test_123' }).configured, true);
  assert.equal(
    getResendConfig({ RESEND_API_KEY: 're_test_123' }).fromEmail,
    'EduNex <verify@edunex.pk>'
  );
  assert.equal(
    getResendConfig({ RESEND_API_KEY: 're_test_123', RESEND_FROM_EMAIL: 'Custom <otp@edunex.pk>' })
      .fromEmail,
    'Custom <otp@edunex.pk>'
  );

  const unconfigured = await sendEmailViaResend({
    to: 'admin@school.edu',
    subject: 'Code',
    html: '<p>Code</p>',
    text: 'Code',
    env: {},
  });
  assert.equal(unconfigured.ok, false);
  if (!unconfigured.ok) {
    assert.equal(unconfigured.status, 503);
    assert.ok(unconfigured.error.includes('verify@edunex.pk'));
  }

  let capturedUrl = '';
  let capturedAuth = '';
  let capturedBody: Record<string, unknown> = {};
  const okRes = await sendEmailViaResend({
    to: 'admin@school.edu',
    subject: 'Your code',
    html: '<p>123456</p>',
    text: '123456',
    env: { RESEND_API_KEY: 're_test_123' },
    fetchImpl: (async (url, init) => {
      capturedUrl = String(url);
      capturedAuth = String((init?.headers as Record<string, string>)?.Authorization || '');
      capturedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(JSON.stringify({ id: 'email_abc' }), { status: 200 });
    }) as typeof fetch,
  });
  assert.equal(okRes.ok, true);
  assert.equal(capturedUrl, 'https://api.resend.com/emails');
  assert.equal(capturedAuth, 'Bearer re_test_123');
  assert.equal(capturedBody.from, 'EduNex <verify@edunex.pk>');
  assert.deepEqual(capturedBody.to, ['admin@school.edu']);

  const failRes = await sendEmailViaResend({
    to: 'admin@school.edu',
    subject: 'Your code',
    html: '<p>123456</p>',
    text: '123456',
    env: { RESEND_API_KEY: 're_test_123' },
    fetchImpl: (async () =>
      new Response(JSON.stringify({ message: 'Invalid key re_secret_token_999' }), {
        status: 403,
      })) as typeof fetch,
  });
  assert.equal(failRes.ok, false);
  if (!failRes.ok) {
    assert.equal(failRes.status, 502);
    assert.ok(!failRes.error.includes('re_secret_token_999'));
    assert.ok(failRes.error.includes('[redacted]'));
  }
});

test('public page route resolver maps home, login, register, and legal/info routes cleanly', () => {
  assert.equal(resolvePublicPageFromPathname('/'), 'home');
  assert.equal(resolvePublicPageFromPathname('/plans'), 'plans');
  assert.equal(resolvePublicPageFromPathname('/pricing/'), 'plans');
  assert.equal(resolvePublicPageFromPathname('/billing-plans'), 'plans');
  assert.equal(resolvePublicPageFromPathname('/login'), 'login');
  assert.equal(resolvePublicPageFromPathname('/sign-in/'), 'login');
  assert.equal(resolvePublicPageFromPathname('/register'), 'create');
  assert.equal(resolvePublicPageFromPathname('/about'), 'about');
  assert.equal(resolvePublicPageFromPathname('/privacy-policy'), 'privacy');
  assert.equal(resolvePublicPageFromPathname('/terms'), 'terms');
  assert.equal(resolvePublicPageFromPathname('/contact'), 'contact');
  assert.equal(resolvePublicPageFromPathname('/security'), 'contact');
  assert.equal(isLegalOrInfoPage('about'), true);
  assert.equal(isLegalOrInfoPage('privacy'), true);
  assert.equal(isLegalOrInfoPage('terms'), true);
  assert.equal(isLegalOrInfoPage('contact'), true);
  assert.equal(isLegalOrInfoPage('home'), false);
  assert.equal(isLegalOrInfoPage('plans'), false);
  assert.equal(isLegalOrInfoPage('login'), false);
});

test('registration email OTP isolates challenge scope and signs email verification tokens securely', async () => {
  const store = createMemoryOtpStore();
  const secret = 'registration-otp-secret-key';
  const email = 'founder@newcampus.edu';
  const now = 1_750_000_000_000;

  assert.notEqual(
    computeEmailChallengeId(email, 'login'),
    computeEmailChallengeId(email, 'register')
  );

  const issued = await prepareAdminOtpChallenge({
    email,
    secret,
    store,
    scope: 'register',
    now,
    codeOverride: '246810',
  });
  assert.equal(issued.ok, true);

  // Login scope cannot verify a registration OTP
  const wrongScope = await verifyAdminOtpChallenge({
    email,
    code: '246810',
    secret,
    store,
    scope: 'login',
    now: now + 1000,
  });
  assert.equal(wrongScope.ok, false);

  // Registration scope verifies and consumes the OTP
  const okScope = await verifyAdminOtpChallenge({
    email,
    code: '246810',
    secret,
    store,
    scope: 'register',
    now: now + 1000,
  });
  assert.equal(okScope.ok, true);

  const mail = buildRegistrationOtpEmail({
    otp: '246810',
    recipientName: '<b>Owner</b>',
    instituteName: 'Crescent & "Star" College',
    expiresMinutes: 10,
  });
  assert.ok(mail.subject.includes('246810'));
  assert.ok(!mail.html.includes('<b>Owner</b>'));
  assert.ok(mail.html.includes('&lt;b&gt;Owner&lt;/b&gt;'));
  assert.ok(mail.html.includes('Crescent &amp; &quot;Star&quot; College'));

  // Signed verification token binds to email and expiry
  const token = signEmailVerificationToken({ email, secret, now, ttlMs: 60_000 });
  assert.equal(
    verifyEmailVerificationToken({ token, expectedEmail: email, secrets: [secret], now: now + 10_000 }).ok,
    true
  );
  assert.equal(
    verifyEmailVerificationToken({ token, expectedEmail: 'other@newcampus.edu', secrets: [secret], now: now + 10_000 }).ok,
    false
  );
  assert.equal(
    verifyEmailVerificationToken({ token, expectedEmail: email, secrets: ['wrong-secret'], now: now + 10_000 }).ok,
    false
  );
  assert.equal(
    verifyEmailVerificationToken({ token, expectedEmail: email, secrets: [secret], now: now + 61_000 }).ok,
    false
  );
});
