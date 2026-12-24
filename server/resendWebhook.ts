import crypto from 'crypto';
import type { BatchResponse, MulticastMessage } from 'firebase-admin/messaging';

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;
export const FCM_MULTICAST_BATCH_LIMIT = 500;
export const INVALID_FCM_ERROR_CODES = new Set<string>([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export interface ResendWebhookConfig {
  configured: boolean;
  secret: string;
}

export interface ResendWebhookHeaders {
  svixId?: string | string[];
  svixTimestamp?: string | string[];
  svixSignature?: string | string[];
  webhookId?: string | string[];
  webhookTimestamp?: string | string[];
  webhookSignature?: string | string[];
}

export type WebhookSignatureResult =
  | { ok: true; msgId: string; timestamp: number }
  | { ok: false; status: number; code: string; error: string };

export interface ResendEmailReceivedEvent {
  emailId: string;
  from: string;
  to: string[];
  subject: string;
  createdAt: string;
  attachmentCount: number;
}

export interface FcmEmailAlertPayload {
  title: string;
  body: string;
  data: Record<string, string>;
  tag: string;
}

export interface FcmMulticastClient {
  sendEachForMulticast(message: MulticastMessage): Promise<BatchResponse>;
}

export interface FcmSendSummary {
  totalTokens: number;
  sent: number;
  failed: number;
  invalidTokens: string[];
  sentTokens: string[];
  firstErrorCode: string | null;
}

export function getResendWebhookConfig(env: NodeJS.ProcessEnv = process.env): ResendWebhookConfig {
  const secret = String(env.RESEND_WEBHOOK_SECRET || '').trim();
  return {
    configured: parseSvixSecret(secret) !== null,
    secret,
  };
}

export function parseSvixSecret(rawSecret: string): Buffer | null {
  const trimmed = String(rawSecret || '').trim();
  if (!trimmed) return null;
  const encoded = trimmed.startsWith('whsec_') ? trimmed.slice(6) : trimmed;
  if (!encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
    return null;
  }
  const key = Buffer.from(encoded, 'base64');
  if (key.length < 16) return null;
  return key;
}

function readHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return String(value[0] || '').trim();
  return String(value || '').trim();
}

export function computeSvixSignature(
  secretKey: Buffer,
  msgId: string,
  timestamp: string,
  rawBody: Buffer | string
): string {
  const bodyStr = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : rawBody;
  const signedContent = `${msgId}.${timestamp}.${bodyStr}`;
  return crypto.createHmac('sha256', secretKey).update(signedContent, 'utf8').digest('base64');
}

export function verifyResendWebhookSignature(params: {
  rawBody: Buffer | string;
  headers: ResendWebhookHeaders;
  secret: string;
  nowMs?: number;
  toleranceSeconds?: number;
}): WebhookSignatureResult {
  const secretKey = parseSvixSecret(params.secret);
  if (!secretKey) {
    return {
      ok: false,
      status: 503,
      code: 'WEBHOOK_SECRET_NOT_CONFIGURED',
      error: 'Resend webhook secret is not configured on the server.',
    };
  }

  const msgId =
    readHeaderValue(params.headers.svixId) || readHeaderValue(params.headers.webhookId);
  const timestampStr =
    readHeaderValue(params.headers.svixTimestamp) ||
    readHeaderValue(params.headers.webhookTimestamp);
  const signatureHeader =
    readHeaderValue(params.headers.svixSignature) ||
    readHeaderValue(params.headers.webhookSignature);

  if (!msgId || !timestampStr || !signatureHeader) {
    return {
      ok: false,
      status: 401,
      code: 'MISSING_SIGNATURE_HEADERS',
      error: 'Missing required webhook signature headers.',
    };
  }

  if (msgId.length > 200 || /[\r\n\0]/.test(msgId) || !/^\d+$/.test(timestampStr)) {
    return {
      ok: false,
      status: 401,
      code: 'INVALID_SIGNATURE_HEADERS',
      error: 'Invalid webhook signature headers.',
    };
  }

  const timestamp = Number(timestampStr);
  const nowSec = Math.floor((params.nowMs ?? Date.now()) / 1000);
  const tolerance = params.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  if (!Number.isSafeInteger(timestamp) || Math.abs(nowSec - timestamp) > tolerance) {
    return {
      ok: false,
      status: 401,
      code: 'TIMESTAMP_OUT_OF_RANGE',
      error: 'Webhook timestamp is expired or invalid.',
    };
  }

  const expectedSig = computeSvixSignature(secretKey, msgId, timestampStr, params.rawBody);
  const expectedBuf = Buffer.from(expectedSig, 'utf8');

  const candidates = signatureHeader
    .split(/\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  for (const candidate of candidates) {
    const commaIdx = candidate.indexOf(',');
    if (commaIdx <= 0) continue;
    const version = candidate.slice(0, commaIdx);
    const sigValue = candidate.slice(commaIdx + 1).trim();
    if (version !== 'v1' || !sigValue) continue;
    const providedBuf = Buffer.from(sigValue, 'utf8');
    if (
      providedBuf.length === expectedBuf.length &&
      crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return { ok: true, msgId, timestamp };
    }
  }

  return {
    ok: false,
    status: 401,
    code: 'INVALID_SIGNATURE',
    error: 'Invalid webhook signature.',
  };
}

function sanitizeText(raw: unknown, maxLen: number): string {
  return String(raw ?? '')
    .replace(/[\r\n\t\0]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, maxLen);
}

export function isValidFcmToken(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (trimmed.length < 20 || trimmed.length > 4096) return false;
  if (/[\s\0]/.test(trimmed)) return false;
  return true;
}

export const RESEND_ALERT_EVENT_TYPES = new Set<string>([
  'email.received',
  'email.bounced',
  'email.complained',
  'email.failed',
  'email.delivery_delayed',
]);

export type ResendWebhookAlertType =
  | 'email.received'
  | 'email.bounced'
  | 'email.complained'
  | 'email.failed'
  | 'email.delivery_delayed';

export interface ResendEmailReceivedEvent {
  emailId: string;
  from: string;
  to: string[];
  subject: string;
  createdAt: string;
  attachmentCount: number;
}

export interface ResendWebhookAlertEvent extends ResendEmailReceivedEvent {
  type: ResendWebhookAlertType;
  detail: string;
}

export function parseResendWebhookAlertEvent(payload: unknown): ResendWebhookAlertEvent | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const obj = payload as {
    type?: unknown;
    created_at?: unknown;
    data?: unknown;
  };
  const eventType = typeof obj.type === 'string' ? obj.type.trim() : '';
  if (!RESEND_ALERT_EVENT_TYPES.has(eventType)) return null;

  const data = (obj.data && typeof obj.data === 'object' ? obj.data : {}) as {
    email_id?: unknown;
    id?: unknown;
    from?: unknown;
    to?: unknown;
    subject?: unknown;
    created_at?: unknown;
    attachments?: unknown;
    bounce?: unknown;
    failed?: unknown;
    error?: unknown;
    reason?: unknown;
  };

  const emailId = sanitizeText(data.email_id ?? data.id ?? '', 128);
  const from = sanitizeText(data.from ?? 'Unknown sender', 160) || 'Unknown sender';
  const subject = sanitizeText(data.subject ?? '(No subject)', 180) || '(No subject)';
  const createdAt =
    sanitizeText(data.created_at ?? obj.created_at ?? '', 64) || new Date().toISOString();

  const rawTo = Array.isArray(data.to)
    ? data.to
    : typeof data.to === 'string'
    ? [data.to]
    : [];
  const to = rawTo
    .map((entry) => sanitizeText(entry, 160))
    .filter(Boolean)
    .slice(0, 20);

  const attachmentCount = Array.isArray(data.attachments) ? data.attachments.length : 0;

  let detail = '';
  if (eventType === 'email.bounced' && data.bounce && typeof data.bounce === 'object') {
    const bounceObj = data.bounce as { message?: unknown; subType?: unknown; type?: unknown };
    detail = sanitizeText(
      bounceObj.message ?? bounceObj.subType ?? bounceObj.type ?? '',
      100
    );
  } else if (eventType === 'email.failed') {
    const failedObj =
      data.failed && typeof data.failed === 'object'
        ? (data.failed as { reason?: unknown; message?: unknown })
        : null;
    detail = sanitizeText(
      failedObj?.reason ?? failedObj?.message ?? data.reason ?? data.error ?? '',
      100
    );
  }

  return {
    type: eventType as ResendWebhookAlertType,
    emailId,
    from,
    to,
    subject,
    createdAt,
    attachmentCount,
    detail,
  };
}

export function parseResendEmailReceivedEvent(payload: unknown): ResendEmailReceivedEvent | null {
  const alert = parseResendWebhookAlertEvent(payload);
  if (!alert || alert.type !== 'email.received') return null;
  return {
    emailId: alert.emailId,
    from: alert.from,
    to: alert.to,
    subject: alert.subject,
    createdAt: alert.createdAt,
    attachmentCount: alert.attachmentCount,
  };
}

export class EmailWebhookDedupeCache {
  private readonly entries = new Map<string, number>();
  private readonly ttlMs: number;
  private readonly maxEntries: number;

  constructor(options?: { ttlMs?: number; maxEntries?: number }) {
    this.ttlMs = options?.ttlMs ?? 10 * 60 * 1000;
    this.maxEntries = options?.maxEntries ?? 2000;
  }

  private prune(nowMs: number): void {
    for (const [k, expiresAt] of this.entries) {
      if (expiresAt <= nowMs) {
        this.entries.delete(k);
      }
    }
    while (this.entries.size > this.maxEntries) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.entries.delete(oldestKey);
    }
  }

  /**
   * Returns true if the event key was already seen within TTL; otherwise marks it seen and returns false.
   */
  checkAndMark(key: string, nowMs = Date.now()): boolean {
    const cleanKey = key.trim();
    if (!cleanKey) return false;
    this.prune(nowMs);
    const existing = this.entries.get(cleanKey);
    if (existing && existing > nowMs) {
      return true;
    }
    this.entries.set(cleanKey, nowMs + this.ttlMs);
    return false;
  }

  /**
   * Removes keys from the cache (for example if transient failure should allow retry).
   */
  remove(key: string): void {
    this.entries.delete(key.trim());
  }
}

export function buildResendEventFcmNotification(
  event: ResendWebhookAlertEvent
): FcmEmailAlertPayload {
  const fromShort = event.from.length > 60 ? `${event.from.slice(0, 57)}...` : event.from;
  const toLabel = event.to.length > 0 ? event.to.slice(0, 2).join(', ') : 'recipient';
  const toShort = toLabel.length > 60 ? `${toLabel.slice(0, 57)}...` : toLabel;
  const subjectShort =
    event.subject.length > 90 ? `${event.subject.slice(0, 87)}...` : event.subject;
  const detailShort =
    event.detail && event.detail.length > 70
      ? `${event.detail.slice(0, 67)}...`
      : event.detail;

  let title = 'New email received';
  let body = '';
  let dataType = 'new_email';
  let box: 'received' | 'sent' = 'received';

  switch (event.type) {
    case 'email.bounced': {
      title = 'Email bounced';
      dataType = 'email_bounced';
      box = 'sent';
      const suffix = detailShort ? ` — ${detailShort}` : '';
      body = sanitizeText(`To ${toShort}: ${subjectShort}${suffix}`, 220);
      break;
    }
    case 'email.complained': {
      title = 'Spam complaint received';
      dataType = 'email_complained';
      box = 'sent';
      body = sanitizeText(`To ${toShort}: ${subjectShort}`, 220);
      break;
    }
    case 'email.failed': {
      title = 'Email failed to send';
      dataType = 'email_failed';
      box = 'sent';
      const suffix = detailShort ? ` — ${detailShort}` : '';
      body = sanitizeText(`To ${toShort}: ${subjectShort}${suffix}`, 220);
      break;
    }
    case 'email.delivery_delayed': {
      title = 'Email delivery delayed';
      dataType = 'email_delivery_delayed';
      box = 'sent';
      body = sanitizeText(`To ${toShort}: ${subjectShort}`, 220);
      break;
    }
    default: {
      const attSuffix =
        event.attachmentCount > 0
          ? ` (${event.attachmentCount} attachment${event.attachmentCount === 1 ? '' : 's'})`
          : '';
      body = sanitizeText(`From ${fromShort}: ${subjectShort}${attSuffix}`, 220);
      break;
    }
  }

  const tagSlug = event.type.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  const tag = event.emailId ? `edunex-${tagSlug}-${event.emailId.slice(0, 48)}` : `edunex-${tagSlug}`;

  return {
    title,
    body,
    tag,
    data: {
      type: dataType,
      eventType: event.type,
      box,
      tab: 'owner_emails',
      url: '/?tab=owner_emails',
      emailId: event.emailId,
      from: fromShort,
      to: toShort,
      subject: subjectShort,
      createdAt: event.createdAt,
      attachmentCount: String(event.attachmentCount),
      ...(detailShort ? { detail: detailShort } : {}),
    },
  };
}

export function buildNewEmailFcmNotification(
  event: ResendEmailReceivedEvent
): FcmEmailAlertPayload {
  return buildResendEventFcmNotification({
    ...event,
    type: 'email.received',
    detail: '',
  });
}

export function isInvalidFcmErrorCode(code: string | undefined | null): boolean {
  if (!code) return false;
  return INVALID_FCM_ERROR_CODES.has(code.trim());
}

export async function sendFcmMulticastNotification(params: {
  tokens: string[];
  payload: FcmEmailAlertPayload;
  messaging: FcmMulticastClient;
}): Promise<FcmSendSummary> {
  const uniqueTokens = Array.from(
    new Set(params.tokens.map((t) => String(t || '').trim()).filter(isValidFcmToken))
  );
  if (uniqueTokens.length === 0) {
    return {
      totalTokens: 0,
      sent: 0,
      failed: 0,
      invalidTokens: [],
      sentTokens: [],
      firstErrorCode: null,
    };
  }

  let sent = 0;
  let failed = 0;
  const invalidTokens: string[] = [];
  const sentTokens: string[] = [];
  let firstErrorCode: string | null = null;

  for (let i = 0; i < uniqueTokens.length; i += FCM_MULTICAST_BATCH_LIMIT) {
    const chunk = uniqueTokens.slice(i, i + FCM_MULTICAST_BATCH_LIMIT);
    const message: MulticastMessage = {
      tokens: chunk,
      notification: {
        title: params.payload.title,
        body: params.payload.body,
      },
      data: params.payload.data,
      android: {
        priority: 'high',
        notification: {
          channelId: 'edunex_alerts',
          tag: params.payload.tag,
        },
      },
      webpush: {
        headers: {
          Urgency: 'high',
        },
        notification: {
          title: params.payload.title,
          body: params.payload.body,
          icon: '/pwa-192x192.png',
          badge: '/notification-badge.png',
          tag: params.payload.tag,
        },
        fcmOptions: {
          link: '/?tab=owner_emails',
        },
      },
    };

    const response = await params.messaging.sendEachForMulticast(message);
    response.responses.forEach((item, idx) => {
      const token = chunk[idx];
      if (item.success) {
        sent++;
        sentTokens.push(token);
      } else {
        failed++;
        const code = item.error?.code || 'unknown';
        if (!firstErrorCode) firstErrorCode = code;
        if (isInvalidFcmErrorCode(code)) {
          invalidTokens.push(token);
        }
      }
    });
  }

  return {
    totalTokens: uniqueTokens.length,
    sent,
    failed,
    invalidTokens,
    sentTokens,
    firstErrorCode,
  };
}
