import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ADMIN_OTP_MAX_ATTEMPTS,
  ADMIN_OTP_RESEND_COOLDOWN_MS,
  ADMIN_OTP_TTL_MS,
  buildAdminOtpEmail,
  buildForgotPasswordOtpEmail,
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
  signPasswordResetToken,
  type StoredOtpChallenge,
  verifyAdminOtpChallenge,
  verifyEmailVerificationToken,
  verifyOtpHash,
  verifyPasswordResetToken,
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

test('forgot-password OTP scope, reset token binding, and email escaping stay strictly isolated', async () => {
  const store = createMemoryOtpStore();
  const secret = 'forgot-otp-secret-key';
  const email = 'user@campus.edu';
  const now = 1_760_000_000_000;

  assert.notEqual(
    computeEmailChallengeId(email, 'forgot-password'),
    computeEmailChallengeId(email, 'register')
  );
  assert.notEqual(
    computeEmailChallengeId(email, 'forgot-password'),
    computeEmailChallengeId(email, 'login')
  );

  const issued = await prepareAdminOtpChallenge({
    email,
    secret,
    store,
    scope: 'forgot-password',
    now,
    codeOverride: '739104',
  });
  assert.equal(issued.ok, true);

  // Register/login scopes cannot consume a forgot-password OTP
  assert.equal(
    (
      await verifyAdminOtpChallenge({
        email,
        code: '739104',
        secret,
        store,
        scope: 'register',
        now: now + 1000,
      })
    ).ok,
    false
  );

  // Valid forgot-password scope succeeds once
  assert.equal(
    (
      await verifyAdminOtpChallenge({
        email,
        code: '739104',
        secret,
        store,
        scope: 'forgot-password',
        now: now + 1000,
      })
    ).ok,
    true
  );

  const resetToken = signPasswordResetToken({ email, secret, now, ttlMs: 60_000 });
  assert.equal(
    verifyPasswordResetToken({ token: resetToken, expectedEmail: email, secrets: [secret], now: now + 5_000 }).ok,
    true
  );
  assert.equal(
    verifyPasswordResetToken({ token: resetToken, expectedEmail: 'other@campus.edu', secrets: [secret], now: now + 5_000 }).ok,
    false
  );
  assert.equal(
    verifyPasswordResetToken({ token: resetToken, expectedEmail: email, secrets: [secret], now: now + 61_000 }).ok,
    false
  );

  // Cross-purpose token rejection
  const regToken = signEmailVerificationToken({ email, secret, now, ttlMs: 60_000 });
  assert.equal(
    verifyPasswordResetToken({ token: regToken, expectedEmail: email, secrets: [secret], now: now + 5_000 }).ok,
    false
  );
  assert.equal(
    verifyEmailVerificationToken({ token: resetToken, expectedEmail: email, secrets: [secret], now: now + 5_000 }).ok,
    false
  );

  const mail = buildForgotPasswordOtpEmail({
    otp: '739104',
    recipientName: '<script>x</script>',
    instituteName: 'Horizon & "Oak" High',
    expiresMinutes: 10,
  });
  assert.ok(mail.subject.includes('739104'));
  assert.ok(!mail.html.includes('<script>x</script>'));
  assert.ok(mail.html.includes('&lt;script&gt;x&lt;/script&gt;'));
  assert.ok(mail.html.includes('Horizon &amp; &quot;Oak&quot; High'));
  assert.ok(mail.html.includes('verify@edunex.pk'));
});

test('API enforces duplicate email/phone checks on OTP verify & campus creation, dual email/phone login, and email-verified password reset', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const http = await import('node:http');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-auth-flows-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevListen = process.env.DISABLE_SERVER_LISTEN;
  const prevSecret = process.env.SESSION_SECRET;
  const prevResendKey = process.env.RESEND_API_KEY;
  const prevFetch = globalThis.fetch;

  const testSecret = 'auth-flows-test-secret-32-chars!!';
  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = testSecret;
  process.env.RESEND_API_KEY = 're_test_mock_key';

  let lastSentOtp = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.startsWith('https://api.resend.com/emails')) {
      const payload = JSON.parse(String(init?.body || '{}')) as { text?: string; subject?: string };
      const match = String(payload.subject || payload.text || '').match(/\b(\d{6})\b/);
      if (match) lastSentOtp = match[1];
      return new Response(JSON.stringify({ id: 'mock_email_1' }), { status: 200 });
    }
    return prevFetch(input, init);
  }) as typeof fetch;

  const { createApiApp } = await import('../server.ts');
  const app = createApiApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as import('node:net').AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;

  try {
    const existingEmail = 'founder@oakridge.edu.pk';
    const existingPhone = '03001239876';

    // 1. Register first campus cleanly
    const sendRegRes = await prevFetch(`${base}/api/auth/register-otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail, adminName: 'Bilal Khan', instituteName: 'Oakridge' }),
    });
    assert.equal(sendRegRes.status, 200);
    assert.match(lastSentOtp, /^\d{6}$/);

    const verifyRegRes = await prevFetch(`${base}/api/auth/register-otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail, code: lastSentOtp }),
    });
    assert.equal(verifyRegRes.status, 200);
    const verifyRegJson = (await verifyRegRes.json()) as { emailVerificationToken: string };
    assert.ok(verifyRegJson.emailVerificationToken);

    const createFirstRes = await prevFetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Oakridge Academy',
        adminName: 'Bilal Khan',
        email: existingEmail,
        phone: existingPhone,
        password: 'InitialPassword1',
        emailVerificationToken: verifyRegJson.emailVerificationToken,
      }),
    });
    assert.equal(createFirstRes.status, 200);
    const firstJson = (await createFirstRes.json()) as { token: string };

    // 2. Re-verifying OTP for the already-existing email must return 409 EMAIL_ALREADY_EXISTS after OTP passes
    const dupOtpSend = await prevFetch(`${base}/api/auth/register-otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail }),
    });
    // Expect 429 cooldown or wait? Wait: cooldown applies if within 45s of first send. Test with register-otp/verify directly via saveOtpChallengeRecord or wait — let's check both!
    assert.ok(dupOtpSend.status === 200 || dupOtpSend.status === 429);

    // 3. Seed/create a second OTP challenge past cooldown directly or check register-institute conflict for BOTH email and phone
    const dupEmailReg = await prevFetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Another Academy',
        adminName: 'Other Admin',
        email: existingEmail,
        phone: '03119998877',
        password: 'Password999',
        emailVerificationToken: verifyRegJson.emailVerificationToken,
      }),
    });
    assert.equal(dupEmailReg.status, 409);
    const dupEmailBody = (await dupEmailReg.json()) as { error: string; code: string };
    assert.equal(dupEmailBody.code, 'EMAIL_ALREADY_EXISTS');
    assert.equal(dupEmailBody.error, 'Email is already exist. Please login or reset password.');

    const secondEmail = 'second.campus@oakridge.edu.pk';
    const dupPhoneReg = await prevFetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Duplicate Phone Academy',
        adminName: 'Phone Admin',
        email: secondEmail,
        phone: '+92 300 1239876',
        password: 'Password999',
        emailVerificationToken: signEmailVerificationToken({ email: secondEmail, secret: testSecret }),
      }),
    });
    assert.equal(dupPhoneReg.status, 409);
    const dupPhoneBody = (await dupPhoneReg.json()) as { code: string };
    assert.equal(dupPhoneBody.code, 'PHONE_ALREADY_EXISTS');

    // Verify /api/auth/register-otp/verify returns 409 EMAIL_ALREADY_EXISTS when a valid OTP is submitted for existing email
    const { saveOtpChallengeRecord } = await import('../server/cloudStore.ts');
    const now = Date.now();
    const challengeId = computeEmailChallengeId(existingEmail, 'register');
    const salt = generateOtpSalt();
    await saveOtpChallengeRecord(challengeId, {
      challengeId,
      salt,
      codeHash: hashOtpCode('554433', salt, testSecret),
      expiresAt: now + 60_000,
      attempts: 0,
      createdAt: now,
      lastSentAt: now - 60_000,
      resendCount: 0,
    });
    const existingOtpVerifyRes = await prevFetch(`${base}/api/auth/register-otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail, code: '554433' }),
    });
    assert.equal(existingOtpVerifyRes.status, 409);
    const existingOtpVerifyJson = (await existingOtpVerifyRes.json()) as {
      error: string;
      code: string;
      emailExists: boolean;
    };
    assert.equal(existingOtpVerifyJson.code, 'EMAIL_ALREADY_EXISTS');
    assert.equal(existingOtpVerifyJson.emailExists, true);
    assert.equal(
      existingOtpVerifyJson.error,
      'Email is already exist. Please login or reset password.'
    );

    // 4. Add a teacher with email & phone so we also verify non-admin email+password and forgot-password login
    const syncTeacherRes = await prevFetch(`${base}/api/institute/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${firstJson.token}`,
      },
      body: JSON.stringify({
        mutations: [
          {
            mutationId: 'add-tch-email-test',
            type: 'UPSERT_TEACHER',
            payload: {
              id: 'tch-em-1',
              fullName: 'Sana Fatima',
              email: 'sana.teacher@oakridge.edu.pk',
              phone: '03214445566',
              subjects: ['English'],
              baseSalary: 5000,
              allowances: 0,
              deductions: 0,
              loginEnabled: true,
            },
            queuedAt: new Date().toISOString(),
          },
        ],
      }),
    });
    assert.equal(syncTeacherRes.status, 200);

    // Login teacher using email + temp password (5000Sana) AND phone + temp password
    const tchEmailLogin = await prevFetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'sana.teacher@oakridge.edu.pk',
        password: '5000Sana',
        role: 'teacher',
      }),
    });
    assert.equal(tchEmailLogin.status, 200);

    const tchPhoneLogin = await prevFetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: '03214445566',
        password: '5000Sana',
        role: 'teacher',
      }),
    });
    assert.equal(tchPhoneLogin.status, 200);

    // 5. Forgot Password checks email existence (404 when missing)
    const missingForgotRes = await prevFetch(`${base}/api/auth/forgot-password/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'doesnotexist@oakridge.edu.pk', role: 'admin' }),
    });
    assert.equal(missingForgotRes.status, 404);
    const missingForgotJson = (await missingForgotRes.json()) as { code: string };
    assert.equal(missingForgotJson.code, 'EMAIL_NOT_FOUND');

    // 6. Forgot Password sends OTP for existing admin email -> verify -> reset -> login by both email & phone works with new password
    lastSentOtp = '';
    const sendForgotRes = await prevFetch(`${base}/api/auth/forgot-password/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail, role: 'admin' }),
    });
    assert.equal(sendForgotRes.status, 200);
    assert.match(lastSentOtp, /^\d{6}$/);

    const verifyForgotRes = await prevFetch(`${base}/api/auth/forgot-password/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail, code: lastSentOtp, role: 'admin' }),
    });
    assert.equal(verifyForgotRes.status, 200);
    const verifyForgotJson = (await verifyForgotRes.json()) as { resetToken: string };
    assert.ok(verifyForgotJson.resetToken);

    const resetPwRes = await prevFetch(`${base}/api/auth/forgot-password/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: existingEmail,
        resetToken: verifyForgotJson.resetToken,
        newPassword: 'UpdatedPassword2026!',
        role: 'admin',
      }),
    });
    assert.equal(resetPwRes.status, 200);

    // Old password rejected, old session revoked, new password works for both email and phone
    const oldPwRes = await prevFetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: existingEmail, password: 'InitialPassword1', role: 'admin' }),
    });
    assert.equal(oldPwRes.status, 401);

    const revokedMe = await prevFetch(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${firstJson.token}` },
    });
    assert.equal(revokedMe.status, 401);

    const newEmailLogin = await prevFetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: existingEmail, password: 'UpdatedPassword2026!', role: 'admin' }),
    });
    assert.equal(newEmailLogin.status, 200);

    const newPhoneLogin = await prevFetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: existingPhone, password: 'UpdatedPassword2026!', role: 'admin' }),
    });
    assert.equal(newPhoneLogin.status, 200);

    // 7. Separate Admin Email OTP login endpoints remain removed
    const removedOtpSend = await prevFetch(`${base}/api/auth/admin-otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail }),
    });
    assert.equal(removedOtpSend.status, 404);

    const removedOtpVerify = await prevFetch(`${base}/api/auth/admin-otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: existingEmail, code: '123456' }),
    });
    assert.equal(removedOtpVerify.status, 404);
  } finally {
    globalThis.fetch = prevFetch;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.STORE_DIR = prevStoreDir;
    process.env.DISABLE_FIRESTORE = prevDisableFs;
    process.env.DISABLE_R2 = prevDisableR2;
    process.env.DISABLE_SERVER_LISTEN = prevListen;
    if (prevSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSecret;
    if (prevResendKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevResendKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

