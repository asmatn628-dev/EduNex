import crypto from 'node:crypto';

export type AntiBotAction =
  | 'login'
  | 'register'
  | 'register_otp'
  | 'forgot_password'
  | 'esheet';

export const VALID_ANTIBOT_ACTIONS: readonly AntiBotAction[] = [
  'login',
  'register',
  'register_otp',
  'forgot_password',
  'esheet',
];

export const DEFAULT_ANTIBOT_MIN_SUBMIT_MS = 600;
export const DEFAULT_ANTIBOT_MAX_AGE_MS = 30 * 60 * 1000;
const CLOCK_SKEW_MS = 5_000;
const MAX_REPLAY_ENTRIES = 10_000;
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

const HONEYPOT_KEYS = [
  'antibotHp',
  'website',
  'companyUrl',
  'company_url',
  'fax',
  'hp',
] as const;

const SCANNER_UA_RE =
  /\b(sqlmap|nikto|masscan|zgrab|nmap|acunetix|nessus|dirbuster|gobuster|wpscan|burpsuite|openvas|havij|hydra)\b/i;

export class AntiBotReplayCache {
  private readonly used = new Map<string, number>();
  private readonly maxEntries: number;

  constructor(maxEntries = MAX_REPLAY_ENTRIES) {
    this.maxEntries = maxEntries;
  }

  /**
   * Returns true if nonce was already seen (replay), otherwise records it and returns false.
   */
  checkAndMark(nonce: string, expiresAtMs: number, nowMs = Date.now()): boolean {
    if (this.used.size >= this.maxEntries) {
      for (const [key, exp] of this.used) {
        if (exp <= nowMs) this.used.delete(key);
      }
      if (this.used.size >= this.maxEntries) {
        const overflow = this.used.size - this.maxEntries + 1;
        let removed = 0;
        for (const key of this.used.keys()) {
          this.used.delete(key);
          removed += 1;
          if (removed >= overflow) break;
        }
      }
    }

    const existingExp = this.used.get(nonce);
    if (existingExp && existingExp > nowMs) {
      return true;
    }
    this.used.set(nonce, expiresAtMs);
    return false;
  }

  get size(): number {
    return this.used.size;
  }

  clear(): void {
    this.used.clear();
  }
}

const defaultReplayCache = new AntiBotReplayCache();

export function isValidAntiBotAction(raw: unknown): raw is AntiBotAction {
  return (
    typeof raw === 'string' &&
    (VALID_ANTIBOT_ACTIONS as readonly string[]).includes(raw)
  );
}

export function isTurnstileConfigured(): boolean {
  return Boolean((process.env.TURNSTILE_SECRET_KEY || '').trim());
}

export function isChallengeRequired(): boolean {
  const flag = (process.env.ANTIBOT_REQUIRE_CHALLENGE || '').trim().toLowerCase();
  return flag === 'true' || flag === '1' || flag === 'yes';
}

export function getAntiBotPublicConfig() {
  return {
    turnstileEnabled: isTurnstileConfigured(),
    challengeRequired: isChallengeRequired(),
    minSubmitMs: DEFAULT_ANTIBOT_MIN_SUBMIT_MS,
  };
}

export function hasFilledHoneypot(body: Record<string, unknown> | null | undefined): boolean {
  if (!body || typeof body !== 'object') return false;
  for (const key of HONEYPOT_KEYS) {
    const val = body[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return true;
    }
  }
  return false;
}

export function isObviousScannerUserAgent(userAgent: unknown): boolean {
  if (typeof userAgent !== 'string' || !userAgent.trim()) return false;
  return SCANNER_UA_RE.test(userAgent);
}

interface ChallengePayload {
  a: AntiBotAction;
  t: number;
  n: string;
}

function signPayload(encoded: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function createAntiBotChallengeToken(params: {
  action: AntiBotAction;
  secret: string;
  nowMs?: number;
  nonce?: string;
}): string {
  const payload: ChallengePayload = {
    a: params.action,
    t: params.nowMs ?? Date.now(),
    n: params.nonce ?? crypto.randomBytes(12).toString('base64url'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded, params.secret);
  return `${encoded}.${sig}`;
}

export function verifyAntiBotChallengeToken(params: {
  token: unknown;
  expectedAction: AntiBotAction;
  secrets: string[];
  nowMs?: number;
  minSubmitMs?: number;
  maxAgeMs?: number;
  replayCache?: AntiBotReplayCache;
  consumeNonce?: boolean;
}): { ok: true } | { ok: false; status: number; code: string; error: string } {
  if (typeof params.token !== 'string' || !params.token.includes('.')) {
    return {
      ok: false,
      status: 400,
      code: 'ANTIBOT_INVALID_TOKEN',
      error: 'Security check token is missing or invalid. Please refresh the page and try again.',
    };
  }
  const parts = params.token.trim().split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      ok: false,
      status: 400,
      code: 'ANTIBOT_INVALID_TOKEN',
      error: 'Security check token is invalid. Please refresh the page and try again.',
    };
  }
  const [encoded, sig] = parts;
  const sigValid = params.secrets.some((secret) =>
    Boolean(secret) && safeEqualString(signPayload(encoded, secret), sig),
  );
  if (!sigValid) {
    return {
      ok: false,
      status: 403,
      code: 'ANTIBOT_BAD_SIGNATURE',
      error: 'Security check failed. Please refresh the page and try again.',
    };
  }

  let parsed: ChallengePayload;
  try {
    parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as ChallengePayload;
  } catch {
    return {
      ok: false,
      status: 400,
      code: 'ANTIBOT_INVALID_TOKEN',
      error: 'Security check token could not be verified.',
    };
  }

  if (
    !parsed ||
    parsed.a !== params.expectedAction ||
    typeof parsed.t !== 'number' ||
    !Number.isFinite(parsed.t) ||
    typeof parsed.n !== 'string' ||
    parsed.n.length < 8
  ) {
    return {
      ok: false,
      status: 403,
      code: 'ANTIBOT_SCOPE_MISMATCH',
      error: 'Security check does not match this form. Please try again.',
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const minSubmitMs = params.minSubmitMs ?? DEFAULT_ANTIBOT_MIN_SUBMIT_MS;
  const maxAgeMs = params.maxAgeMs ?? DEFAULT_ANTIBOT_MAX_AGE_MS;

  if (parsed.t > nowMs + CLOCK_SKEW_MS) {
    return {
      ok: false,
      status: 403,
      code: 'ANTIBOT_INVALID_TIMESTAMP',
      error: 'Security check timestamp is invalid. Please refresh and try again.',
    };
  }

  const elapsedMs = nowMs - parsed.t;
  if (elapsedMs > maxAgeMs) {
    return {
      ok: false,
      status: 403,
      code: 'ANTIBOT_EXPIRED',
      error: 'Security check expired. Please submit again.',
    };
  }
  if (elapsedMs < minSubmitMs) {
    return {
      ok: false,
      status: 429,
      code: 'ANTIBOT_TOO_FAST',
      error: 'Submission was too fast. Please wait a second and try again.',
    };
  }

  if (params.consumeNonce !== false) {
    const cache = params.replayCache ?? defaultReplayCache;
    if (cache.checkAndMark(`${parsed.a}:${parsed.n}`, parsed.t + maxAgeMs, nowMs)) {
      return {
        ok: false,
        status: 403,
        code: 'ANTIBOT_REPLAY',
        error: 'This security token was already used. Please refresh and try again.',
      };
    }
  }

  return { ok: true };
}

export async function verifyTurnstileToken(params: {
  token: unknown;
  remoteIp?: string;
  secret?: string;
  fetchImpl?: typeof fetch;
}): Promise<{ ok: true } | { ok: false; status: number; code: string; error: string }> {
  const secret = (params.secret ?? process.env.TURNSTILE_SECRET_KEY ?? '').trim();
  if (!secret) {
    return { ok: true };
  }
  const token = typeof params.token === 'string' ? params.token.trim() : '';
  if (!token) {
    return {
      ok: false,
      status: 400,
      code: 'TURNSTILE_REQUIRED',
      error: 'Please complete the human verification challenge before submitting.',
    };
  }

  const body = new URLSearchParams({
    secret,
    response: token,
  });
  if (params.remoteIp && params.remoteIp !== 'unknown') {
    body.set('remoteip', params.remoteIp);
  }

  const fetchFn = params.fetchImpl ?? fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let res: globalThis.Response;
    try {
      res = await fetchFn(TURNSTILE_VERIFY_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (!res.ok) {
      return {
        ok: false,
        status: 503,
        code: 'TURNSTILE_UNAVAILABLE',
        error: 'Human verification service is temporarily unavailable. Please try again.',
      };
    }
    const data = (await res.json()) as { success?: boolean };
    if (!data?.success) {
      return {
        ok: false,
        status: 403,
        code: 'TURNSTILE_FAILED',
        error: 'Human verification failed. Please retry the check and submit again.',
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      status: 503,
      code: 'TURNSTILE_UNAVAILABLE',
      error: 'Could not verify human check right now. Please try again.',
    };
  }
}

export async function verifyAntiBotRequest(params: {
  action: AntiBotAction;
  body: Record<string, unknown> | null | undefined;
  userAgent?: unknown;
  remoteIp?: string;
  secrets: string[];
  requireChallenge?: boolean;
  turnstileSecret?: string;
  replayCache?: AntiBotReplayCache;
  fetchImpl?: typeof fetch;
  nowMs?: number;
  minSubmitMs?: number;
}): Promise<{ ok: true } | { ok: false; status: number; code: string; error: string }> {
  if (isObviousScannerUserAgent(params.userAgent)) {
    return {
      ok: false,
      status: 403,
      code: 'BOT_BLOCKED',
      error: 'Automated request blocked.',
    };
  }

  if (hasFilledHoneypot(params.body)) {
    return {
      ok: false,
      status: 400,
      code: 'BOT_DETECTED',
      error: 'Request blocked by spam protection.',
    };
  }

  const turnstileCheck = await verifyTurnstileToken({
    token: params.body?.turnstileToken,
    remoteIp: params.remoteIp,
    secret: params.turnstileSecret,
    fetchImpl: params.fetchImpl,
  });
  if (!turnstileCheck.ok) {
    return turnstileCheck;
  }

  const rawToken = params.body?.antibotToken;
  const mustVerifyChallenge =
    Boolean(params.requireChallenge ?? isChallengeRequired()) ||
    (typeof rawToken === 'string' && rawToken.trim().length > 0);

  if (mustVerifyChallenge) {
    return verifyAntiBotChallengeToken({
      token: rawToken,
      expectedAction: params.action,
      secrets: params.secrets,
      nowMs: params.nowMs,
      minSubmitMs: params.minSubmitMs,
      replayCache: params.replayCache,
    });
  }

  return { ok: true };
}
