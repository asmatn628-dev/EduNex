import crypto from 'crypto';
import type { PaymentVerificationStatus } from '../src/types/billing.ts';

export interface WaFlowConfig {
  configured: boolean;
  baseUrl: string;
  secret: string;
}

export interface WaFlowRawResponse {
  status?: string;
  verified?: boolean;
  reason?: string;
  message?: string;
  error?: string;
  orderId?: string;
  source?: string;
  amount?: number;
  receivedAmount?: number;
  paidAmount?: number;
  transactionId?: string;
}

export interface WaFlowNormalizedResult {
  action: 'approve' | 'pending' | 'manual_review';
  verificationStatus: PaymentVerificationStatus;
  message: string;
  verified: boolean;
  rawStatus: string;
  reportedAmount?: number;
  reportedOrderId?: string;
}

const DEFAULT_MANUAL_REASONS = new Set([
  'amount_mismatch',
  'already_claimed',
  'invalid',
]);

function normalizeBaseUrl(raw: string | undefined): string {
  if (!raw) return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
    if (
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.origin + parsed.pathname.replace(/\/+$/, '');
    }
    return '';
  } catch {
    return '';
  }
}

export function getWaFlowConfig(): WaFlowConfig {
  const baseUrl = normalizeBaseUrl(process.env.WAFLOW_BASE_URL);
  const secret = (process.env.PAYMENT_RECEIPT_SECRET || '').trim();
  return {
    configured: Boolean(baseUrl && secret),
    baseUrl,
    secret,
  };
}

export function resolveWaFlowCallbackUrl(req?: {
  headers?: Record<string, unknown>;
  protocol?: string;
  get?: (name: string) => string | undefined;
}): string {
  const rawVercelProd = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim();
  const vercelProdUrl = rawVercelProd
    ? /^https?:\/\//i.test(rawVercelProd)
      ? rawVercelProd
      : `https://${rawVercelProd}`
    : '';
  const envBase = normalizeBaseUrl(
    process.env.PUBLIC_APP_URL || process.env.APP_URL || vercelProdUrl,
  );
  if (envBase) {
    return `${envBase}/api/payments/waflow-callback`;
  }

  const forwardedHost = req?.headers?.['x-forwarded-host'];
  const rawHost =
    (Array.isArray(forwardedHost) ? forwardedHost[0] : typeof forwardedHost === 'string' ? forwardedHost : '') ||
    req?.get?.('host') ||
    '';
  const host = String(rawHost).split(',')[0].trim();
  if (!host) {
    return 'https://edunex.pk/api/payments/waflow-callback';
  }
  const isLocal = host.startsWith('localhost') || host.startsWith('127.0.0.1');
  if (isLocal) {
    const proto = req?.protocol === 'https' ? 'https' : 'http';
    return `${proto}://${host}/api/payments/waflow-callback`;
  }
  return `https://${host}/api/payments/waflow-callback`;
}

export function computeWaFlowSignature(rawBody: Buffer | string, secret: string): string {
  const hex = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  return `sha256=${hex}`;
}

export function verifyWaFlowSignature(
  rawBody: Buffer,
  headerValue: unknown,
  secret: string,
): boolean {
  if (!secret || !Buffer.isBuffer(rawBody)) return false;
  const rawHeader = Array.isArray(headerValue) ? headerValue[0] : headerValue;
  if (typeof rawHeader !== 'string') return false;
  const trimmed = rawHeader.trim();
  const match = /^sha256=([0-9a-f]{64})$/i.exec(trimmed);
  if (!match) return false;

  const expectedDigest = crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest();
  const providedDigest = Buffer.from(match[1].toLowerCase(), 'hex');
  if (expectedDigest.length !== providedDigest.length) return false;

  return crypto.timingSafeEqual(expectedDigest, providedDigest);
}

export function classifyWaFlowResponse(
  payload: unknown,
  options: { requireVerifiedFlag: boolean; expectedOrderId?: string },
): WaFlowNormalizedResult {
  const data = (payload && typeof payload === 'object' ? payload : {}) as WaFlowRawResponse;
  const rawStatus = typeof data.status === 'string' ? data.status.trim().toLowerCase() : '';
  const verifiedFlag = data.verified === true;
  const reasonText =
    (typeof data.reason === 'string' && data.reason.trim()) ||
    (typeof data.message === 'string' && data.message.trim()) ||
    (typeof data.error === 'string' && data.error.trim()) ||
    '';

  const reportedOrderId =
    typeof data.orderId === 'string' && data.orderId.trim() ? data.orderId.trim() : undefined;
  const rawAmount =
    typeof data.receivedAmount === 'number'
      ? data.receivedAmount
      : typeof data.paidAmount === 'number'
        ? data.paidAmount
        : typeof data.amount === 'number'
          ? data.amount
          : undefined;
  const reportedAmount =
    typeof rawAmount === 'number' && Number.isFinite(rawAmount) ? rawAmount : undefined;

  if (options.expectedOrderId && reportedOrderId && reportedOrderId !== options.expectedOrderId) {
    return {
      action: 'manual_review',
      verificationStatus: 'invalid',
      message: 'Verification response order reference did not match this order. Held for manual review.',
      verified: false,
      rawStatus: 'order_mismatch',
      reportedAmount,
      reportedOrderId,
    };
  }

  if (
    rawStatus === 'verified' &&
    (options.requireVerifiedFlag ? verifiedFlag : data.verified !== false)
  ) {
    return {
      action: 'approve',
      verificationStatus: 'verified',
      message: reasonText || 'Payment verified automatically.',
      verified: true,
      rawStatus,
      reportedAmount,
      reportedOrderId,
    };
  }

  if (rawStatus === 'pending') {
    return {
      action: 'pending',
      verificationStatus: 'pending',
      message: 'Waiting for bank confirmation',
      verified: false,
      rawStatus,
      reportedAmount,
      reportedOrderId,
    };
  }

  if (DEFAULT_MANUAL_REASONS.has(rawStatus)) {
    const fallbackLabel =
      rawStatus === 'amount_mismatch'
        ? 'Transfer amount did not match the expected order total. Held for manual review.'
        : rawStatus === 'already_claimed'
          ? 'This payment receipt or transaction was already claimed. Held for manual review.'
          : 'Screenshot could not be verified automatically. Held for manual review.';
    return {
      action: 'manual_review',
      verificationStatus: rawStatus as PaymentVerificationStatus,
      message: reasonText || fallbackLabel,
      verified: false,
      rawStatus,
      reportedAmount,
      reportedOrderId,
    };
  }

  return {
    action: 'manual_review',
    verificationStatus: 'manual_review',
    message: reasonText || 'Held for manual review by Super Admin.',
    verified: false,
    rawStatus: rawStatus || 'unknown',
    reportedAmount,
    reportedOrderId,
  };
}

export async function verifyPaymentScreenshotWithWaFlow(params: {
  orderId: string;
  expectedAmount: number;
  imageBase64: string;
  mimeType: string;
  phone: string;
  callbackUrl: string;
}): Promise<
  | { ok: true; data: WaFlowRawResponse; result: WaFlowNormalizedResult; httpStatus: number }
  | { ok: false; error: string; result: WaFlowNormalizedResult; httpStatus?: number }
> {
  const cfg = getWaFlowConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      error: 'WaFlow automatic verification is not configured on the server.',
      result: {
        action: 'manual_review',
        verificationStatus: 'manual_review',
        message: 'Submitted for manual review.',
        verified: false,
        rawStatus: 'unconfigured',
      },
    };
  }

  try {
    const res = await fetch(`${cfg.baseUrl}/api/internal/verify-payment-screenshot`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cfg.secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        source: 'edunex',
        orderId: params.orderId,
        expectedAmount: params.expectedAmount,
        imageBase64: params.imageBase64,
        mimeType: params.mimeType.split(';')[0].trim().toLowerCase() || 'image/webp',
        phone: params.phone.trim(),
        callbackUrl: params.callbackUrl,
      }),
      signal: AbortSignal.timeout(25_000),
    });

    const data = (await res.json().catch(() => ({}))) as WaFlowRawResponse;
    if (!res.ok) {
      const errMsg =
        (typeof data.reason === 'string' && data.reason.trim()) ||
        (typeof data.error === 'string' && data.error.trim()) ||
        (typeof data.message === 'string' && data.message.trim()) ||
        `Verification service returned HTTP ${res.status}.`;
      return {
        ok: false,
        httpStatus: res.status,
        error: errMsg,
        result: {
          action: 'manual_review',
          verificationStatus: DEFAULT_MANUAL_REASONS.has(String(data.status || '').toLowerCase())
            ? (String(data.status).toLowerCase() as PaymentVerificationStatus)
            : 'error',
          message: errMsg,
          verified: false,
          rawStatus: String(data.status || 'http_error').toLowerCase(),
        },
      };
    }

    const result = classifyWaFlowResponse(data, {
      requireVerifiedFlag: true,
      expectedOrderId: params.orderId,
    });
    return { ok: true, data, result, httpStatus: res.status };
  } catch (err) {
    const msg =
      err instanceof Error && err.name === 'TimeoutError'
        ? 'Verification service timed out. Held for manual review or check status shortly.'
        : err instanceof Error
          ? err.message
          : 'Unable to reach payment verification service.';
    return {
      ok: false,
      error: msg,
      result: {
        action: 'manual_review',
        verificationStatus: 'error',
        message: msg,
        verified: false,
        rawStatus: 'network_error',
      },
    };
  }
}

export async function checkPaymentStatusWithWaFlow(orderId: string): Promise<
  | { ok: true; data: WaFlowRawResponse; result: WaFlowNormalizedResult; httpStatus: number }
  | { ok: false; error: string; httpStatus?: number }
> {
  const cfg = getWaFlowConfig();
  if (!cfg.configured) {
    return {
      ok: false,
      error: 'WaFlow automatic verification is not configured on the server.',
    };
  }

  try {
    const url = `${cfg.baseUrl}/api/internal/verify-payment-status/${encodeURIComponent(orderId)}?source=edunex`;
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${cfg.secret}`,
      },
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await res.json().catch(() => ({}))) as WaFlowRawResponse;
    if (!res.ok) {
      const errMsg =
        (typeof data.reason === 'string' && data.reason.trim()) ||
        (typeof data.error === 'string' && data.error.trim()) ||
        (typeof data.message === 'string' && data.message.trim()) ||
        `Status check returned HTTP ${res.status}.`;
      return { ok: false, httpStatus: res.status, error: errMsg };
    }

    const result = classifyWaFlowResponse(data, {
      requireVerifiedFlag: false,
      expectedOrderId: orderId,
    });
    return { ok: true, data, result, httpStatus: res.status };
  } catch (err) {
    return {
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Unable to reach payment verification service.',
    };
  }
}
