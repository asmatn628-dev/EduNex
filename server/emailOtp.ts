import crypto from 'crypto';

export const ADMIN_OTP_LENGTH = 6;
export const ADMIN_OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const ADMIN_OTP_RESEND_COOLDOWN_MS = 45 * 1000; // 45 seconds
export const ADMIN_OTP_MAX_ATTEMPTS = 5;
export const REGISTER_EMAIL_VERIFICATION_TTL_MS = 20 * 60 * 1000; // 20 minutes
export const FORGOT_PASSWORD_RESET_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_RESEND_FROM_EMAIL = 'EduNex <verify@edunex.pk>';

export type OtpChallengeScope = 'login' | 'register' | 'forgot-password';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_RE = /^\d{6}$/;

export interface StoredOtpChallenge {
  challengeId: string;
  salt: string;
  codeHash: string;
  expiresAt: number;
  attempts: number;
  createdAt: number;
  lastSentAt: number;
  resendCount: number;
}

export interface OtpChallengeStore {
  get(challengeId: string): Promise<StoredOtpChallenge | null>;
  set(challengeId: string, record: StoredOtpChallenge): Promise<void>;
  delete(challengeId: string): Promise<void>;
}

export function normalizeEmail(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

export function isValidEmail(raw: unknown): boolean {
  const email = normalizeEmail(raw);
  return email.length > 0 && email.length <= 254 && EMAIL_RE.test(email);
}

export function isValidOtpCode(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  return OTP_RE.test(raw.trim());
}

export function maskEmail(email: string): string {
  const norm = normalizeEmail(email);
  const at = norm.indexOf('@');
  if (at <= 0) return '***';
  const local = norm.slice(0, at);
  const domain = norm.slice(at + 1);
  if (local.length <= 2) {
    return `${local[0]}***@${domain}`;
  }
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

export function escapeHtml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function computeEmailChallengeId(
  email: string,
  scope: OtpChallengeScope = 'login'
): string {
  const norm = normalizeEmail(email);
  const prefix =
    scope === 'register'
      ? 'edunex-register-otp:'
      : scope === 'forgot-password'
      ? 'edunex-forgot-otp:'
      : 'edunex-email-otp:';
  return crypto.createHash('sha256').update(`${prefix}${norm}`).digest('hex').slice(0, 40);
}

export interface EmailVerificationTokenPayload {
  kind: 'register-email-verified';
  email: string;
  iat: number;
  exp: number;
}

export function signEmailVerificationToken(params: {
  email: string;
  secret: string;
  now?: number;
  ttlMs?: number;
}): string {
  const now = params.now ?? Date.now();
  const ttlMs = params.ttlMs ?? REGISTER_EMAIL_VERIFICATION_TTL_MS;
  const payload: EmailVerificationTokenPayload = {
    kind: 'register-email-verified',
    email: normalizeEmail(params.email),
    iat: now,
    exp: now + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', params.secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyEmailVerificationToken(params: {
  token: unknown;
  expectedEmail: string;
  secrets: string[];
  now?: number;
}): { ok: true; email: string } | { ok: false; error: string } {
  if (typeof params.token !== 'string' || !params.token.trim()) {
    return { ok: false, error: 'Missing email verification token.' };
  }
  const parts = params.token.trim().split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Invalid email verification token.' };
  }
  const [encoded, sig] = parts;
  const providedBuf = Buffer.from(sig);
  let signatureValid = false;
  for (const secret of params.secrets) {
    if (!secret) continue;
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const expectedBuf = Buffer.from(expectedSig);
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      signatureValid = true;
      break;
    }
  }
  if (!signatureValid) {
    return { ok: false, error: 'Invalid email verification signature.' };
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as EmailVerificationTokenPayload;
    const now = params.now ?? Date.now();
    const expectedNorm = normalizeEmail(params.expectedEmail);
    if (!decoded || decoded.kind !== 'register-email-verified' || typeof decoded.exp !== 'number') {
      return { ok: false, error: 'Invalid email verification token payload.' };
    }
    if (now > decoded.exp) {
      return { ok: false, error: 'Email verification expired. Please request and verify a new OTP.' };
    }
    if (!expectedNorm || normalizeEmail(decoded.email) !== expectedNorm) {
      return { ok: false, error: 'Verified email does not match the campus admin email.' };
    }
    return { ok: true, email: expectedNorm };
  } catch {
    return { ok: false, error: 'Malformed email verification token.' };
  }
}

export interface PasswordResetTokenPayload {
  kind: 'forgot-password-verified';
  email: string;
  iat: number;
  exp: number;
}

export function signPasswordResetToken(params: {
  email: string;
  secret: string;
  now?: number;
  ttlMs?: number;
}): string {
  const now = params.now ?? Date.now();
  const ttlMs = params.ttlMs ?? FORGOT_PASSWORD_RESET_TTL_MS;
  const payload: PasswordResetTokenPayload = {
    kind: 'forgot-password-verified',
    email: normalizeEmail(params.email),
    iat: now,
    exp: now + ttlMs,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', params.secret).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyPasswordResetToken(params: {
  token: unknown;
  expectedEmail: string;
  secrets: string[];
  now?: number;
}): { ok: true; email: string } | { ok: false; error: string } {
  if (typeof params.token !== 'string' || !params.token.trim()) {
    return { ok: false, error: 'Missing password reset verification token.' };
  }
  const parts = params.token.trim().split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Invalid password reset verification token.' };
  }
  const [encoded, sig] = parts;
  const providedBuf = Buffer.from(sig);
  let signatureValid = false;
  for (const secret of params.secrets) {
    if (!secret) continue;
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const expectedBuf = Buffer.from(expectedSig);
    if (providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf)) {
      signatureValid = true;
      break;
    }
  }
  if (!signatureValid) {
    return { ok: false, error: 'Invalid password reset verification signature.' };
  }
  try {
    const decoded = JSON.parse(
      Buffer.from(encoded, 'base64url').toString('utf8')
    ) as PasswordResetTokenPayload;
    const now = params.now ?? Date.now();
    const expectedNorm = normalizeEmail(params.expectedEmail);
    if (!decoded || decoded.kind !== 'forgot-password-verified' || typeof decoded.exp !== 'number') {
      return { ok: false, error: 'Invalid password reset token payload.' };
    }
    if (now > decoded.exp) {
      return { ok: false, error: 'Password reset verification expired. Please request a new OTP.' };
    }
    if (!expectedNorm || normalizeEmail(decoded.email) !== expectedNorm) {
      return { ok: false, error: 'Verified email does not match the password reset email.' };
    }
    return { ok: true, email: expectedNorm };
  } catch {
    return { ok: false, error: 'Malformed password reset token.' };
  }
}

export function generateOtpCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

export function generateOtpSalt(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function hashOtpCode(code: string, salt: string, secret: string): string {
  return crypto
    .createHmac('sha256', secret)
    .update(`edunex-admin-otp-v1:${salt}:${code.trim()}`)
    .digest('hex');
}

export function verifyOtpHash(
  code: string,
  salt: string,
  expectedHash: string,
  secret: string
): boolean {
  if (!isValidOtpCode(code) || !salt || !expectedHash || !secret) return false;
  const computed = hashOtpCode(code, salt, secret);
  const a = Buffer.from(computed, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function getResendConfig(env: NodeJS.ProcessEnv = process.env): {
  configured: boolean;
  apiKey: string;
  fromEmail: string;
} {
  const apiKey = (env.RESEND_API_KEY || '').trim();
  const fromEmail = (env.RESEND_FROM_EMAIL || '').trim() || DEFAULT_RESEND_FROM_EMAIL;
  return {
    configured: Boolean(apiKey),
    apiKey,
    fromEmail,
  };
}

export function buildAdminOtpEmail(params: {
  otp: string;
  recipientName?: string;
  instituteName?: string;
  expiresMinutes?: number;
}): { subject: string; html: string; text: string } {
  const safeOtp = params.otp.replace(/\D/g, '').slice(0, 6);
  const expiresMinutes = params.expiresMinutes ?? Math.round(ADMIN_OTP_TTL_MS / 60_000);
  const greetingName = params.recipientName?.trim() || 'Administrator';
  const campusLabel = params.instituteName?.trim() || 'EduNex';

  const subject = `Your EduNex Admin Sign-In Code: ${safeOtp}`;
  const text = [
    `Hello ${greetingName},`,
    '',
    `Use the verification code below to sign in to ${campusLabel} on EduNex:`,
    '',
    safeOtp,
    '',
    `This code expires in ${expiresMinutes} minutes and can only be used once.`,
    'If you did not request this sign-in code, you can safely ignore this email.',
    '',
    'Sent by EduNex (verify@edunex.pk)',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#FAF8F4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1E293B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background-color:#FFFFFF;border:1px solid #E5DFD3;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#1B4332;padding:24px 28px;color:#FAF8F4;">
              <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">EduNex</div>
              <div style="font-size:12px;color:#D8E8DF;margin-top:4px;">Administrator Sign-In Verification</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#1E293B;">
                Hello ${escapeHtml(greetingName)},
              </p>
              <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#526071;">
                Use the one-time verification code below to access your administrator portal for <strong style="color:#1E293B;">${escapeHtml(campusLabel)}</strong>.
              </p>
              <div style="background-color:#FAF8F4;border:1px solid #E5DFD3;border-radius:12px;padding:18px 20px;text-align:center;margin:0 0 22px;">
                <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#1B4332;">
                  ${escapeHtml(safeOtp)}
                </div>
              </div>
              <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#526071;">
                This code expires in <strong style="color:#1E293B;">${expiresMinutes} minutes</strong> and can only be used once.
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">
                If you did not request this code, no action is needed — your workspace remains protected.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;border-top:1px solid #E5DFD3;font-size:11px;color:#64748B;">
              EduNex Campus Management Platform · Sent from verify@edunex.pk · Do not share this verification code with anyone.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

export function buildRegistrationOtpEmail(params: {
  otp: string;
  recipientName?: string;
  instituteName?: string;
  expiresMinutes?: number;
}): { subject: string; html: string; text: string } {
  const safeOtp = params.otp.replace(/\D/g, '').slice(0, 6);
  const expiresMinutes = params.expiresMinutes ?? Math.round(ADMIN_OTP_TTL_MS / 60_000);
  const greetingName = params.recipientName?.trim() || 'Administrator';
  const campusLabel = params.instituteName?.trim() || 'your new campus';

  const subject = `Verify Your Email for EduNex Campus Setup: ${safeOtp}`;
  const text = [
    `Hello ${greetingName},`,
    '',
    `Use the verification code below to verify your email and create ${campusLabel} on EduNex:`,
    '',
    safeOtp,
    '',
    `This code expires in ${expiresMinutes} minutes and can only be used once.`,
    'If you did not request this campus setup code, you can safely ignore this email.',
    '',
    'Sent by EduNex (verify@edunex.pk)',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#FAF8F4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1E293B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background-color:#FFFFFF;border:1px solid #E5DFD3;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#1B4332;padding:24px 28px;color:#FAF8F4;">
              <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">EduNex</div>
              <div style="font-size:12px;color:#D8E8DF;margin-top:4px;">New Campus Email Verification</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#1E293B;">
                Hello ${escapeHtml(greetingName)},
              </p>
              <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#526071;">
                Enter the one-time verification code below to verify your email address and create <strong style="color:#1E293B;">${escapeHtml(campusLabel)}</strong> on EduNex.
              </p>
              <div style="background-color:#FAF8F4;border:1px solid #E5DFD3;border-radius:12px;padding:18px 20px;text-align:center;margin:0 0 22px;">
                <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#1B4332;">
                  ${escapeHtml(safeOtp)}
                </div>
              </div>
              <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#526071;">
                This code expires in <strong style="color:#1E293B;">${expiresMinutes} minutes</strong> and can only be used once.
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">
                If you did not request this code, no action is needed.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;border-top:1px solid #E5DFD3;font-size:11px;color:#64748B;">
              EduNex Campus Management Platform · Sent from verify@edunex.pk · Do not share this verification code with anyone.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

export function buildForgotPasswordOtpEmail(params: {
  otp: string;
  recipientName?: string;
  instituteName?: string;
  expiresMinutes?: number;
}): { subject: string; html: string; text: string } {
  const safeOtp = params.otp.replace(/\D/g, '').slice(0, 6);
  const expiresMinutes = params.expiresMinutes ?? Math.round(ADMIN_OTP_TTL_MS / 60_000);
  const greetingName = params.recipientName?.trim() || 'User';
  const campusLabel = params.instituteName?.trim() || 'EduNex';

  const subject = `Reset Your EduNex Password: ${safeOtp}`;
  const text = [
    `Hello ${greetingName},`,
    '',
    `Use the verification code below to reset your password for ${campusLabel} on EduNex:`,
    '',
    safeOtp,
    '',
    `This code expires in ${expiresMinutes} minutes and can only be used once.`,
    'If you did not request a password reset, you can safely ignore this email.',
    '',
    'Sent by EduNex (verify@edunex.pk)',
  ].join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#FAF8F4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1E293B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:480px;background-color:#FFFFFF;border:1px solid #E5DFD3;border-radius:16px;overflow:hidden;">
          <tr>
            <td style="background-color:#1B4332;padding:24px 28px;color:#FAF8F4;">
              <div style="font-size:18px;font-weight:700;letter-spacing:-0.01em;">EduNex</div>
              <div style="font-size:12px;color:#D8E8DF;margin-top:4px;">Password Reset Verification</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <p style="margin:0 0 12px;font-size:15px;line-height:1.5;color:#1E293B;">
                Hello ${escapeHtml(greetingName)},
              </p>
              <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#526071;">
                Enter the one-time verification code below to reset your password for <strong style="color:#1E293B;">${escapeHtml(campusLabel)}</strong>.
              </p>
              <div style="background-color:#FAF8F4;border:1px solid #E5DFD3;border-radius:12px;padding:18px 20px;text-align:center;margin:0 0 22px;">
                <div style="font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:0.28em;color:#1B4332;">
                  ${escapeHtml(safeOtp)}
                </div>
              </div>
              <p style="margin:0 0 8px;font-size:13px;line-height:1.5;color:#526071;">
                This code expires in <strong style="color:#1E293B;">${expiresMinutes} minutes</strong> and can only be used once.
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748B;">
                If you did not request a password reset, you can safely ignore this email — your password remains unchanged.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;border-top:1px solid #E5DFD3;font-size:11px;color:#64748B;">
              EduNex Campus Management Platform · Sent from verify@edunex.pk · Do not share this verification code with anyone.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  return { subject, html, text };
}

export async function sendEmailViaResend(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true; id: string } | { ok: false; status: number; error: string }> {
  const cfg = getResendConfig(params.env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      error:
        'Email verification is not configured yet. Add RESEND_API_KEY in your server environment variables (default sender: verify@edunex.pk).',
    };
  }

  const fetchFn = params.fetchImpl || globalThis.fetch;
  try {
    const response = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: cfg.fromEmail,
        to: [params.to],
        subject: params.subject,
        html: params.html,
        text: params.text,
      }),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout
        ? AbortSignal.timeout(10_000)
        : undefined,
    });
    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string; error?: string };
    if (!response.ok) {
      const rawDetail = String(body?.message || body?.error || `HTTP ${response.status}`);
      const detail = rawDetail.replace(/re_[a-zA-Z0-9_]+/g, '[redacted]').slice(0, 180);
      return {
        ok: false,
        status: 502,
        error: `Could not send verification email (${detail}).`,
      };
    }
    return { ok: true, id: body?.id || '' };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: `Email delivery service unreachable (${err instanceof Error ? err.message : 'network error'}).`,
    };
  }
}

export async function prepareAdminOtpChallenge(params: {
  email: string;
  secret: string;
  store: OtpChallengeStore;
  scope?: OtpChallengeScope;
  now?: number;
  codeOverride?: string;
}): Promise<
  | {
      ok: true;
      challengeId: string;
      code: string;
      expiresAt: number;
      expiresInSeconds: number;
      cooldownSeconds: number;
    }
  | {
      ok: false;
      status: number;
      error: string;
      retryAfterSeconds?: number;
    }
> {
  const now = params.now ?? Date.now();
  const challengeId = computeEmailChallengeId(params.email, params.scope ?? 'login');
  const existing = await params.store.get(challengeId);

  if (existing && now - existing.lastSentAt < ADMIN_OTP_RESEND_COOLDOWN_MS) {
    const waitMs = ADMIN_OTP_RESEND_COOLDOWN_MS - (now - existing.lastSentAt);
    const retryAfterSeconds = Math.max(1, Math.ceil(waitMs / 1000));
    return {
      ok: false,
      status: 429,
      error: `Please wait ${retryAfterSeconds}s before requesting another code.`,
      retryAfterSeconds,
    };
  }

  const code = params.codeOverride ?? generateOtpCode();
  const salt = generateOtpSalt();
  const codeHash = hashOtpCode(code, salt, params.secret);
  const expiresAt = now + ADMIN_OTP_TTL_MS;
  const record: StoredOtpChallenge = {
    challengeId,
    salt,
    codeHash,
    expiresAt,
    attempts: 0,
    createdAt: existing && existing.expiresAt > now ? existing.createdAt : now,
    lastSentAt: now,
    resendCount: existing && existing.expiresAt > now ? existing.resendCount + 1 : 0,
  };
  await params.store.set(challengeId, record);

  return {
    ok: true,
    challengeId,
    code,
    expiresAt,
    expiresInSeconds: Math.round(ADMIN_OTP_TTL_MS / 1000),
    cooldownSeconds: Math.round(ADMIN_OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

export async function verifyAdminOtpChallenge(params: {
  email: string;
  code: string;
  secret: string;
  store: OtpChallengeStore;
  scope?: OtpChallengeScope;
  now?: number;
}): Promise<
  | { ok: true }
  | { ok: false; status: number; error: string; remainingAttempts?: number }
> {
  const now = params.now ?? Date.now();
  const cleanCode = String(params.code || '').trim();
  if (!isValidEmail(params.email) || !isValidOtpCode(cleanCode)) {
    return {
      ok: false,
      status: 400,
      error: 'Enter a valid email address and 6-digit verification code.',
    };
  }

  const challengeId = computeEmailChallengeId(params.email, params.scope ?? 'login');
  const record = await params.store.get(challengeId);
  if (!record) {
    return {
      ok: false,
      status: 401,
      error: 'No active verification code found for this email. Request a new code.',
    };
  }

  if (now > record.expiresAt) {
    await params.store.delete(challengeId);
    return {
      ok: false,
      status: 401,
      error: 'Verification code expired. Please request a new code.',
    };
  }

  if (record.attempts >= ADMIN_OTP_MAX_ATTEMPTS) {
    await params.store.delete(challengeId);
    return {
      ok: false,
      status: 429,
      error: 'Too many invalid attempts. Please request a new verification code.',
      remainingAttempts: 0,
    };
  }

  const matched = verifyOtpHash(cleanCode, record.salt, record.codeHash, params.secret);
  if (!matched) {
    const nextAttempts = record.attempts + 1;
    if (nextAttempts >= ADMIN_OTP_MAX_ATTEMPTS) {
      await params.store.delete(challengeId);
      return {
        ok: false,
        status: 429,
        error: 'Too many invalid attempts. Please request a new verification code.',
        remainingAttempts: 0,
      };
    }
    await params.store.set(challengeId, {
      ...record,
      attempts: nextAttempts,
    });
    const remainingAttempts = ADMIN_OTP_MAX_ATTEMPTS - nextAttempts;
    return {
      ok: false,
      status: 401,
      error: `Invalid verification code. ${remainingAttempts} ${
        remainingAttempts === 1 ? 'attempt' : 'attempts'
      } remaining.`,
      remainingAttempts,
    };
  }

  await params.store.delete(challengeId);
  return { ok: true };
}
