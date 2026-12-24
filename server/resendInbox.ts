import { escapeHtml, getResendConfig, isValidEmail, normalizeEmail } from './emailOtp.ts';

export type ResendEmailBox = 'sent' | 'received';

export interface ResendEmailAttachmentMeta {
  id: string;
  filename: string;
  contentType: string;
  contentDisposition: string | null;
  size: number | null;
}

export interface ResendEmailSummary {
  id: string;
  box: ResendEmailBox;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  replyTo: string[];
  subject: string;
  createdAt: string;
  lastEvent: string | null;
  scheduledAt: string | null;
  messageId: string | null;
}

export interface ResendEmailDetail extends ResendEmailSummary {
  html: string | null;
  text: string | null;
  headers: Record<string, string> | null;
  attachments: ResendEmailAttachmentMeta[];
  authentication: {
    spf?: string;
    dkim?: string;
    dmarc?: string;
  } | null;
}

export interface ResendDomainSummary {
  id: string;
  name: string;
  status: string;
  region: string | null;
  capabilities: {
    sending?: string;
    receiving?: string;
  } | null;
}

export type ResendResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; code: string; error: string };

const RESEND_ID_RE = /^[a-zA-Z0-9_-]{4,128}$/;
const DISPLAY_SENDER_RE = /^([^<>\r\n]{1,80})<\s*([^\s<>@]+@[^\s<>@]+\.[^\s<>@]{2,})\s*>$/;
const CRLF_RE = /[\r\n\0]/;
const MAX_RECIPIENTS = 50;
const MAX_SUBJECT_LEN = 250;
const MAX_BODY_LEN = 50_000;

function redactResendSecrets(raw: string): string {
  return String(raw || '')
    .replace(/re_[a-zA-Z0-9_]+/g, '[redacted]')
    .slice(0, 220);
}

export function isValidResendEmailId(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  return RESEND_ID_RE.test(raw.trim());
}

export function parseResendBox(raw: unknown): ResendEmailBox {
  return raw === 'received' || raw === 'inbox' ? 'received' : 'sent';
}

export function clampResendLimit(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 25;
  return Math.max(1, Math.min(100, Math.round(num)));
}

export function isValidSenderAddress(raw: unknown): boolean {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 260 || CRLF_RE.test(trimmed)) return false;
  if (isValidEmail(trimmed)) return true;
  const match = DISPLAY_SENDER_RE.exec(trimmed);
  if (!match) return false;
  return isValidEmail(match[2]);
}

export function parseEmailAddressList(raw: unknown): {
  emails: string[];
  invalid: string[];
} {
  let parts: string[] = [];
  if (Array.isArray(raw)) {
    parts = raw.map((item) => (typeof item === 'string' ? item : ''));
  } else if (typeof raw === 'string') {
    parts = raw.split(/[,;\n]+/);
  }

  const seen = new Set<string>();
  const emails: string[] = [];
  const invalid: string[] = [];

  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    // Allow "Name <email@domain.com>" entries and extract email
    const displayMatch = DISPLAY_SENDER_RE.exec(trimmed);
    const candidate = displayMatch ? displayMatch[2] : trimmed;
    if (CRLF_RE.test(trimmed) || !isValidEmail(candidate)) {
      invalid.push(trimmed.slice(0, 80));
      continue;
    }
    const norm = normalizeEmail(candidate);
    if (!seen.has(norm)) {
      seen.add(norm);
      emails.push(norm);
    }
  }

  return { emails, invalid };
}

export function extractEmailAddress(formatted: string): string {
  const trimmed = String(formatted || '').trim();
  const match = DISPLAY_SENDER_RE.exec(trimmed);
  if (match) return normalizeEmail(match[2]);
  return normalizeEmail(trimmed);
}

function normalizeStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean);
  }
  if (typeof raw === 'string' && raw.trim()) {
    return [raw.trim()];
  }
  return [];
}

function normalizeEmailSummary(raw: Record<string, unknown>, box: ResendEmailBox): ResendEmailSummary {
  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    box,
    from: typeof raw.from === 'string' ? raw.from : '',
    to: normalizeStringArray(raw.to),
    cc: normalizeStringArray(raw.cc),
    bcc: normalizeStringArray(raw.bcc),
    replyTo: normalizeStringArray(raw.reply_to),
    subject: typeof raw.subject === 'string' && raw.subject.trim() ? raw.subject : '(No subject)',
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
    lastEvent: typeof raw.last_event === 'string' ? raw.last_event : null,
    scheduledAt: typeof raw.scheduled_at === 'string' ? raw.scheduled_at : null,
    messageId: typeof raw.message_id === 'string' ? raw.message_id : null,
  };
}

function normalizeEmailDetail(raw: Record<string, unknown>, box: ResendEmailBox): ResendEmailDetail {
  const summary = normalizeEmailSummary(raw, box);
  const rawAttachments = Array.isArray(raw.attachments) ? raw.attachments : [];
  const attachments: ResendEmailAttachmentMeta[] = rawAttachments
    .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
    .map((a) => ({
      id: typeof a.id === 'string' ? a.id : '',
      filename: typeof a.filename === 'string' ? a.filename : 'attachment',
      contentType: typeof a.content_type === 'string' ? a.content_type : 'application/octet-stream',
      contentDisposition: typeof a.content_disposition === 'string' ? a.content_disposition : null,
      size: typeof a.size === 'number' && Number.isFinite(a.size) ? a.size : null,
    }));

  let headers: Record<string, string> | null = null;
  if (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) {
    headers = {};
    for (const [k, v] of Object.entries(raw.headers as Record<string, unknown>)) {
      if (typeof v === 'string') headers[k] = v;
    }
  }

  let authentication: ResendEmailDetail['authentication'] = null;
  if (raw.authentication && typeof raw.authentication === 'object') {
    const authObj = raw.authentication as Record<string, unknown>;
    authentication = {
      spf: typeof authObj.spf === 'string' ? authObj.spf : undefined,
      dkim: typeof authObj.dkim === 'string' ? authObj.dkim : undefined,
      dmarc: typeof authObj.dmarc === 'string' ? authObj.dmarc : undefined,
    };
  }

  return {
    ...summary,
    html: typeof raw.html === 'string' ? raw.html : null,
    text: typeof raw.text === 'string' ? raw.text : null,
    headers,
    attachments,
    authentication,
  };
}

function mapResendError(status: number, body: Record<string, unknown>, context: string): {
  status: number;
  code: string;
  error: string;
} {
  const errName = typeof body?.name === 'string' ? body.name.toLowerCase() : '';
  const rawMsg = String(body?.message || body?.error || `HTTP ${status}`);
  const detail = redactResendSecrets(rawMsg);
  const lower = `${errName} ${detail.toLowerCase()}`;

  if (
    status === 401 ||
    errName === 'restricted_api_key' ||
    lower.includes('restricted_api_key') ||
    lower.includes('only send emails')
  ) {
    const isRestricted =
      errName === 'restricted_api_key' ||
      lower.includes('restricted') ||
      lower.includes('only send');
    return {
      status: status === 401 ? 502 : 403,
      code: isRestricted ? 'RESEND_RESTRICTED_KEY' : 'RESEND_AUTH_FAILED',
      error: isRestricted
        ? 'Your RESEND_API_KEY is restricted to sending only. Switch it to a Full Access Resend API key to view sent and received emails.'
        : `Resend rejected the API key (${detail}). Check RESEND_API_KEY in server environment variables.`,
    };
  }
  if (status === 403) {
    return {
      status: 403,
      code: 'RESEND_FORBIDDEN',
      error: `Resend denied permission to ${context} (${detail}). Ensure your API key has Full Access permissions.`,
    };
  }
  if (status === 404) {
    return {
      status: 404,
      code: 'RESEND_NOT_FOUND',
      error: `Email or endpoint not found on Resend (${detail}).`,
    };
  }
  if (status === 400 || status === 422) {
    return {
      status: 400,
      code: 'RESEND_VALIDATION_ERROR',
      error: `Resend could not accept this request (${detail}).`,
    };
  }
  if (status === 429) {
    return {
      status: 429,
      code: 'RESEND_RATE_LIMITED',
      error: 'Resend API rate limit reached. Please wait a few seconds and refresh.',
    };
  }
  return {
    status: 502,
    code: 'RESEND_API_ERROR',
    error: `Resend error while trying to ${context} (${detail}).`,
  };
}

function buildPlainTextEmailHtml(text: string, subject: string): string {
  const paragraphs = text
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map(
      (p) =>
        `<p style="margin:0 0 14px;font-size:14px;line-height:1.65;color:#1E293B;">${escapeHtml(p).replace(/\n/g, '<br />')}</p>`,
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(subject)}</title>
</head>
<body style="margin:0;padding:0;background-color:#FAF8F4;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#1E293B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:28px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background-color:#FFFFFF;border:1px solid #E5DFD3;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="background-color:#1B4332;padding:18px 24px;color:#FAF8F4;">
              <div style="font-size:16px;font-weight:700;letter-spacing:-0.01em;">EduNex</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;">
              ${paragraphs || '<p style="margin:0;font-size:14px;color:#1E293B;">&nbsp;</p>'}
            </td>
          </tr>
          <tr>
            <td style="padding:14px 24px;border-top:1px solid #E5DFD3;font-size:11px;color:#64748B;">
              Sent via EduNex Platform Console
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

export async function listResendEmails(params: {
  box: ResendEmailBox;
  limit?: number;
  after?: string;
  before?: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ResendResult<{ items: ResendEmailSummary[]; hasMore: boolean; box: ResendEmailBox }>> {
  const cfg = getResendConfig(params.env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      code: 'RESEND_NOT_CONFIGURED',
      error: 'Resend is not configured yet. Add RESEND_API_KEY in server environment variables.',
    };
  }

  const limit = clampResendLimit(params.limit);
  const qs = new URLSearchParams({ limit: String(limit) });
  if (params.after && isValidResendEmailId(params.after)) {
    qs.set('after', params.after.trim());
  } else if (params.before && isValidResendEmailId(params.before)) {
    qs.set('before', params.before.trim());
  }

  const endpoint =
    params.box === 'received'
      ? `https://api.resend.com/emails/receiving?${qs.toString()}`
      : `https://api.resend.com/emails?${qs.toString()}`;

  const fetchFn = params.fetchImpl || globalThis.fetch;
  try {
    const response = await fetchFn(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(10_000)
          : undefined,
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const mapped = mapResendError(
        response.status,
        body,
        params.box === 'received' ? 'load received emails' : 'load sent emails',
      );
      return { ok: false, ...mapped };
    }
    const rawList = Array.isArray(body.data) ? body.data : [];
    const items = rawList
      .filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object'))
      .map((row) => normalizeEmailSummary(row, params.box));
    return {
      ok: true,
      data: {
        items,
        hasMore: Boolean(body.has_more),
        box: params.box,
      },
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'RESEND_UNREACHABLE',
      error: `Could not reach Resend API (${err instanceof Error ? redactResendSecrets(err.message) : 'network error'}).`,
    };
  }
}

export async function getResendEmailDetail(params: {
  box: ResendEmailBox;
  id: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ResendResult<ResendEmailDetail>> {
  const cfg = getResendConfig(params.env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      code: 'RESEND_NOT_CONFIGURED',
      error: 'Resend is not configured yet. Add RESEND_API_KEY in server environment variables.',
    };
  }

  if (!isValidResendEmailId(params.id)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_EMAIL_ID',
      error: 'Invalid email ID.',
    };
  }

  const cleanId = encodeURIComponent(params.id.trim());
  const endpoint =
    params.box === 'received'
      ? `https://api.resend.com/emails/receiving/${cleanId}`
      : `https://api.resend.com/emails/${cleanId}`;

  const fetchFn = params.fetchImpl || globalThis.fetch;
  try {
    const response = await fetchFn(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(10_000)
          : undefined,
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const mapped = mapResendError(response.status, body, 'load email message');
      return { ok: false, ...mapped };
    }
    return { ok: true, data: normalizeEmailDetail(body, params.box) };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'RESEND_UNREACHABLE',
      error: `Could not reach Resend API (${err instanceof Error ? redactResendSecrets(err.message) : 'network error'}).`,
    };
  }
}

export function isValidHttpsUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function getResendReceivedAttachment(params: {
  emailId: string;
  attachmentId: string;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<
  ResendResult<{
    id: string;
    filename: string;
    contentType: string;
    size: number | null;
    downloadUrl: string;
    expiresAt: string | null;
  }>
> {
  const cfg = getResendConfig(params.env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      code: 'RESEND_NOT_CONFIGURED',
      error: 'Resend is not configured yet. Add RESEND_API_KEY in server environment variables.',
    };
  }

  if (!isValidResendEmailId(params.emailId) || !isValidResendEmailId(params.attachmentId)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_ATTACHMENT_ID',
      error: 'Invalid email or attachment ID.',
    };
  }

  const endpoint = `https://api.resend.com/emails/receiving/${encodeURIComponent(
    params.emailId.trim(),
  )}/attachments/${encodeURIComponent(params.attachmentId.trim())}`;

  const fetchFn = params.fetchImpl || globalThis.fetch;
  try {
    const response = await fetchFn(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(10_000)
          : undefined,
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const mapped = mapResendError(response.status, body, 'retrieve email attachment');
      return { ok: false, ...mapped };
    }
    const downloadUrl = typeof body.download_url === 'string' ? body.download_url.trim() : '';
    if (!isValidHttpsUrl(downloadUrl)) {
      return {
        ok: false,
        status: 502,
        code: 'INVALID_DOWNLOAD_URL',
        error: 'Resend did not return a valid attachment download URL.',
      };
    }
    return {
      ok: true,
      data: {
        id: typeof body.id === 'string' ? body.id : params.attachmentId.trim(),
        filename: typeof body.filename === 'string' ? body.filename : 'attachment',
        contentType:
          typeof body.content_type === 'string' ? body.content_type : 'application/octet-stream',
        size: typeof body.size === 'number' && Number.isFinite(body.size) ? body.size : null,
        downloadUrl,
        expiresAt: typeof body.expires_at === 'string' ? body.expires_at : null,
      },
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'RESEND_UNREACHABLE',
      error: `Could not reach Resend API (${err instanceof Error ? redactResendSecrets(err.message) : 'network error'}).`,
    };
  }
}

export async function listResendDomains(params?: {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ResendResult<ResendDomainSummary[]>> {
  const cfg = getResendConfig(params?.env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      code: 'RESEND_NOT_CONFIGURED',
      error: 'RESEND_API_KEY is not configured.',
    };
  }

  const fetchFn = params?.fetchImpl || globalThis.fetch;
  try {
    const response = await fetchFn('https://api.resend.com/domains', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        Accept: 'application/json',
      },
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(8_000)
          : undefined,
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const mapped = mapResendError(response.status, body, 'list domains');
      return { ok: false, ...mapped };
    }
    const rawDomains = Array.isArray(body.data) ? body.data : [];
    const domains: ResendDomainSummary[] = rawDomains
      .filter((d): d is Record<string, unknown> => Boolean(d && typeof d === 'object'))
      .map((d) => ({
        id: typeof d.id === 'string' ? d.id : '',
        name: typeof d.name === 'string' ? d.name : '',
        status: typeof d.status === 'string' ? d.status : 'unknown',
        region: typeof d.region === 'string' ? d.region : null,
        capabilities:
          d.capabilities && typeof d.capabilities === 'object'
            ? {
                sending:
                  typeof (d.capabilities as Record<string, unknown>).sending === 'string'
                    ? ((d.capabilities as Record<string, unknown>).sending as string)
                    : undefined,
                receiving:
                  typeof (d.capabilities as Record<string, unknown>).receiving === 'string'
                    ? ((d.capabilities as Record<string, unknown>).receiving as string)
                    : undefined,
              }
            : null,
      }))
      .filter((d) => d.name.length > 0);
    return { ok: true, data: domains };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'RESEND_UNREACHABLE',
      error: `Could not reach Resend API (${err instanceof Error ? redactResendSecrets(err.message) : 'network error'}).`,
    };
  }
}

export async function sendOwnerEmailViaResend(params: {
  from?: unknown;
  to: unknown;
  cc?: unknown;
  bcc?: unknown;
  replyTo?: unknown;
  subject: unknown;
  text: unknown;
  inReplyTo?: unknown;
  useBrandedTemplate?: boolean;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
}): Promise<ResendResult<{ id: string; from: string; to: string[]; subject: string }>> {
  const cfg = getResendConfig(params.env);
  if (!cfg.configured) {
    return {
      ok: false,
      status: 503,
      code: 'RESEND_NOT_CONFIGURED',
      error: 'Resend is not configured yet. Add RESEND_API_KEY in server environment variables.',
    };
  }

  const fromRaw = typeof params.from === 'string' && params.from.trim() ? params.from.trim() : cfg.fromEmail;
  if (!isValidSenderAddress(fromRaw)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_FROM',
      error: 'Sender ("From") address must be a valid email or "Name <email@domain.com>".',
    };
  }

  const toParsed = parseEmailAddressList(params.to);
  if (toParsed.invalid.length > 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_TO',
      error: `Invalid recipient email address: ${toParsed.invalid[0]}`,
    };
  }
  if (toParsed.emails.length === 0) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_TO',
      error: 'Enter at least one valid recipient email address.',
    };
  }

  const ccParsed = parseEmailAddressList(params.cc);
  if (ccParsed.invalid.length > 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_CC',
      error: `Invalid CC email address: ${ccParsed.invalid[0]}`,
    };
  }

  const bccParsed = parseEmailAddressList(params.bcc);
  if (bccParsed.invalid.length > 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_BCC',
      error: `Invalid BCC email address: ${bccParsed.invalid[0]}`,
    };
  }

  const totalRecipients = toParsed.emails.length + ccParsed.emails.length + bccParsed.emails.length;
  if (totalRecipients > MAX_RECIPIENTS) {
    return {
      ok: false,
      status: 400,
      code: 'TOO_MANY_RECIPIENTS',
      error: `You can send to at most ${MAX_RECIPIENTS} recipients per email.`,
    };
  }

  const replyParsed = parseEmailAddressList(params.replyTo);
  if (replyParsed.invalid.length > 0) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_REPLY_TO',
      error: `Invalid Reply-To email address: ${replyParsed.invalid[0]}`,
    };
  }

  const subject = typeof params.subject === 'string' ? params.subject.trim() : '';
  if (!subject || CRLF_RE.test(subject)) {
    return {
      ok: false,
      status: 400,
      code: 'INVALID_SUBJECT',
      error: 'Please enter a valid email subject (single line).',
    };
  }
  if (subject.length > MAX_SUBJECT_LEN) {
    return {
      ok: false,
      status: 400,
      code: 'SUBJECT_TOO_LONG',
      error: `Subject cannot exceed ${MAX_SUBJECT_LEN} characters.`,
    };
  }

  const text = typeof params.text === 'string' ? params.text.trim() : '';
  if (!text) {
    return {
      ok: false,
      status: 400,
      code: 'MISSING_BODY',
      error: 'Please enter an email message.',
    };
  }
  if (text.length > MAX_BODY_LEN) {
    return {
      ok: false,
      status: 400,
      code: 'BODY_TOO_LONG',
      error: `Message cannot exceed ${MAX_BODY_LEN.toLocaleString('en-US')} characters.`,
    };
  }

  const html =
    params.useBrandedTemplate === false
      ? `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:14px;line-height:1.6;color:#1E293B;white-space:pre-wrap;">${escapeHtml(text)}</div>`
      : buildPlainTextEmailHtml(text, subject);

  const payload: Record<string, unknown> = {
    from: fromRaw,
    to: toParsed.emails,
    subject,
    text,
    html,
  };
  if (ccParsed.emails.length > 0) payload.cc = ccParsed.emails;
  if (bccParsed.emails.length > 0) payload.bcc = bccParsed.emails;
  if (replyParsed.emails.length > 0) payload.reply_to = replyParsed.emails;
  if (typeof params.inReplyTo === 'string') {
    const cleanReplyHeader = params.inReplyTo.trim();
    if (cleanReplyHeader && cleanReplyHeader.length <= 300 && !CRLF_RE.test(cleanReplyHeader)) {
      payload.headers = {
        'In-Reply-To': cleanReplyHeader,
        References: cleanReplyHeader,
      };
    }
  }

  const fetchFn = params.fetchImpl || globalThis.fetch;
  try {
    const response = await fetchFn('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal:
        typeof AbortSignal !== 'undefined' && AbortSignal.timeout
          ? AbortSignal.timeout(12_000)
          : undefined,
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const mapped = mapResendError(response.status, body, 'send email');
      return { ok: false, ...mapped };
    }
    return {
      ok: true,
      data: {
        id: typeof body.id === 'string' ? body.id : '',
        from: fromRaw,
        to: toParsed.emails,
        subject,
      },
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      code: 'RESEND_UNREACHABLE',
      error: `Email delivery service unreachable (${err instanceof Error ? redactResendSecrets(err.message) : 'network error'}).`,
    };
  }
}
