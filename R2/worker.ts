/**
 * Cloudflare Worker — Dedicated R2 Storage Gateway & Access Rules
 *
 * This worker is used EXCLUSIVELY for connecting to Cloudflare R2 storage
 * and enforcing storage security rules (auth, role checks, tenant prefix isolation,
 * allowed categories, MIME types, file size cap, and CORS).
 * The web application and API run on Vercel / Node.js.
 */

interface WorkerR2Object {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
  size?: number;
}

interface WorkerR2Bucket {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    }
  ): Promise<unknown>;
  get(key: string): Promise<WorkerR2Object | null>;
  delete(key: string): Promise<void>;
}

export interface WorkerEnv {
  R2_BUCKET?: WorkerR2Bucket;
  R2_WORKER_SECRET?: string;
  SESSION_SECRET?: string;
  ALLOWED_ORIGIN?: string;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
}

const ALLOWED_CATEGORIES = ['logos', 'students', 'homework', 'reports', 'receipts'] as const;
type R2Category = (typeof ALLOWED_CATEGORIES)[number];

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB rule
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
const UPLOAD_ROLES = new Set(['admin', 'teacher']);
const ALL_ROLES = new Set(['admin', 'teacher', 'parent', 'student']);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function getCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const configuredOrigin = (env.ALLOWED_ORIGIN || '*').trim();
  const requestOrigin = request.headers.get('Origin') || '';
  let allowOrigin = '*';
  if (configuredOrigin !== '*') {
    const allowedList = configuredOrigin.split(',').map((o) => o.trim()).filter(Boolean);
    allowOrigin = allowedList.includes(requestOrigin) ? requestOrigin : allowedList[0] || '*';
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, X-Worker-Secret, X-Institute-Id, X-User-Role, X-Category, X-File-Name',
    'Access-Control-Max-Age': '3600',
  };
}

function jsonResponse(
  data: unknown,
  status: number,
  corsHeaders: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
    },
  });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

function isValidKeyForInstitute(key: string, instituteId: string): boolean {
  if (!key || !instituteId) return false;
  if (key.includes('..') || key.startsWith('/') || key.includes('\\') || key.includes('\0')) {
    return false;
  }
  const safeInst = sanitizeSegment(instituteId);
  const parts = key.split('/');
  if (parts.length !== 3) return false;
  const [keyInst, category, fileName] = parts;
  if (keyInst !== safeInst) return false;
  if (!(ALLOWED_CATEGORIES as readonly string[]).includes(category)) return false;
  if (!fileName || fileName.startsWith('.')) return false;
  return true;
}

interface CallerContext {
  instituteId: string;
  role: string;
}

function fromBase64Url(str: string): Uint8Array<ArrayBuffer> {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function timingSafeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

async function hmacSha256(
  keyBytes: Uint8Array<ArrayBuffer>,
  message: string
): Promise<Uint8Array<ArrayBuffer>> {
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const msgBytes = textEncoder.encode(message);
  const msgBuf = new Uint8Array(new ArrayBuffer(msgBytes.byteLength));
  msgBuf.set(msgBytes);
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, msgBuf);
  return new Uint8Array(sig);
}

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = new Uint8Array(new ArrayBuffer(data.byteLength));
  buf.set(data);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return toHex(new Uint8Array(digest));
}

async function authorizeCaller(
  request: Request,
  url: URL,
  env: WorkerEnv
): Promise<{ ok: true; caller: CallerContext } | { ok: false; status: number; error: string }> {
  const workerSecret = (env.R2_WORKER_SECRET || '').trim();
  const providedSecret = (request.headers.get('X-Worker-Secret') || '').trim();
  const authHeader = request.headers.get('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  // Rule 1: Verify shared worker secret (used by Vercel/Node backend proxy) or signed session token
  if (workerSecret) {
    if (providedSecret && timingSafeEqualStr(providedSecret, workerSecret)) {
      const instituteId = (
        request.headers.get('X-Institute-Id') ||
        url.searchParams.get('instituteId') ||
        ''
      ).trim();
      const role = (request.headers.get('X-User-Role') || 'admin').trim().toLowerCase();
      if (!instituteId) {
        return { ok: false, status: 400, error: 'X-Institute-Id header is required.' };
      }
      if (!ALL_ROLES.has(role)) {
        return { ok: false, status: 403, error: 'Invalid caller role.' };
      }
      return { ok: true, caller: { instituteId, role } };
    }
  }

  // Optional direct Bearer token verification if SESSION_SECRET is also configured on the Worker
  if (bearerToken && env.SESSION_SECRET && env.SESSION_SECRET.length >= 16) {
    const parts = bearerToken.split('.');
    if (parts.length === 2) {
      const [encoded, sigStr] = parts;
      const secretRaw = textEncoder.encode(env.SESSION_SECRET);
      const keyBuf = new Uint8Array(new ArrayBuffer(secretRaw.byteLength));
      keyBuf.set(secretRaw);
      const expectedSig = await hmacSha256(keyBuf, encoded);
      const actualSig = fromBase64Url(sigStr);
      if (timingSafeEqualBytes(actualSig, expectedSig)) {
        try {
          const decoded = JSON.parse(textDecoder.decode(fromBase64Url(encoded))) as {
            instituteId?: string;
            role?: string;
            exp?: number;
          };
          if (
            decoded.instituteId &&
            decoded.role &&
            ALL_ROLES.has(decoded.role) &&
            typeof decoded.exp === 'number' &&
            Date.now() <= decoded.exp
          ) {
            return {
              ok: true,
              caller: { instituteId: decoded.instituteId, role: decoded.role },
            };
          }
        } catch {
          // fall through
        }
      }
    }
    return { ok: false, status: 401, error: 'Invalid or expired authorization token.' };
  }

  if (workerSecret) {
    return { ok: false, status: 401, error: 'Missing or invalid X-Worker-Secret.' };
  }

  // When worker secret is not set (open internal binding), still enforce institute & role headers
  const instituteId = (
    request.headers.get('X-Institute-Id') ||
    url.searchParams.get('instituteId') ||
    ''
  ).trim();
  const role = (request.headers.get('X-User-Role') || '').trim().toLowerCase();
  if (!instituteId || !ALL_ROLES.has(role)) {
    return {
      ok: false,
      status: 401,
      error: 'Configure R2_WORKER_SECRET or provide valid X-Institute-Id and X-User-Role headers.',
    };
  }
  return { ok: true, caller: { instituteId, role } };
}

function getS3FallbackConfig(env: WorkerEnv) {
  const accountId = (env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (env.R2_BUCKET_NAME || '').trim();
  const hasS3Creds = Boolean(accountId && accessKeyId && secretAccessKey && bucketName);
  return { accountId, accessKeyId, secretAccessKey, bucketName, hasS3Creds };
}

async function signS3Request(params: {
  method: 'PUT' | 'GET' | 'DELETE';
  accountId: string;
  bucketName: string;
  key: string;
  accessKeyId: string;
  secretAccessKey: string;
  payload: Uint8Array;
  contentType?: string;
}): Promise<{ url: string; headers: Record<string, string> }> {
  const host = `${params.accountId}.r2.cloudflarestorage.com`;
  const encodedKey = params.key
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');
  const canonicalUri = `/${encodeURIComponent(params.bucketName)}/${encodedKey}`;
  const url = `https://${host}${canonicalUri}`;

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = await sha256Hex(params.payload);

  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    headersToSign['content-type'] = params.contentType;
  }

  const sortedKeys = Object.keys(headersToSign).sort();
  const canonicalHeaders = sortedKeys.map((k) => `${k}:${headersToSign[k]}\n`).join('');
  const signedHeaders = sortedKeys.join(';');

  const canonicalRequest = [
    params.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(textEncoder.encode(canonicalRequest)),
  ].join('\n');

  const kSecretRaw = textEncoder.encode(`AWS4${params.secretAccessKey}`);
  const kSecret = new Uint8Array(new ArrayBuffer(kSecretRaw.byteLength));
  kSecret.set(kSecretRaw);

  const kDate = await hmacSha256(kSecret, dateStamp);
  const kRegion = await hmacSha256(kDate, 'auto');
  const kService = await hmacSha256(kRegion, 's3');
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  return {
    url,
    headers: {
      ...headersToSign,
      Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const cors = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const { pathname } = url;
    const s3 = getS3FallbackConfig(env);
    const r2Configured = Boolean(env.R2_BUCKET || s3.hasS3Creds);

    // Public health check showing active R2 rules
    if ((pathname === '/' || pathname === '/health' || pathname === '/api/storage/status') && request.method === 'GET') {
      return jsonResponse(
        {
          ok: true,
          service: 'r2-storage-worker',
          r2Configured,
          mode: env.R2_BUCKET ? 'r2-binding' : s3.hasS3Creds ? 'r2-s3-api' : 'unconfigured',
          rules: {
            maxFileSizeBytes: MAX_FILE_BYTES,
            allowedCategories: ALLOWED_CATEGORIES,
            allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
            uploadRoles: Array.from(UPLOAD_ROLES),
            tenantIsolation: '{instituteId}/{category}/{timestamp}_{filename}',
          },
        },
        200,
        cors
      );
    }

    // All storage operations below require authorization & rule checks
    const auth = await authorizeCaller(request, url, env);
    if (!auth.ok) {
      return jsonResponse({ error: auth.error }, auth.status, cors);
    }
    const { caller } = auth;

    if (!r2Configured) {
      return jsonResponse(
        { error: 'R2 bucket is not bound. Add R2_BUCKET binding in wrangler.jsonc.' },
        503,
        cors
      );
    }

    // Upload object with Worker validation rules
    if (
      (pathname === '/upload' || pathname === '/api/storage/upload') &&
      (request.method === 'POST' || request.method === 'PUT')
    ) {
      if (!UPLOAD_ROLES.has(caller.role)) {
        return jsonResponse(
          { error: 'Rule violation: only admin or teacher roles may upload objects.' },
          403,
          cors
        );
      }

      const contentTypeHeader = request.headers.get('Content-Type') || '';
      let category = '';
      let originalName = 'file';
      let mimeType = '';
      let bytes: Uint8Array;

      if (contentTypeHeader.includes('multipart/form-data')) {
        const form = await request.formData();
        category = String(form.get('category') || '').trim();
        const fileEntry = form.get('file');
        if (!(fileEntry instanceof File)) {
          return jsonResponse({ error: 'Multipart field "file" is required.' }, 400, cors);
        }
        originalName = fileEntry.name || 'file';
        mimeType = fileEntry.type || 'application/octet-stream';
        bytes = new Uint8Array(await fileEntry.arrayBuffer());
      } else {
        category = (request.headers.get('X-Category') || url.searchParams.get('category') || '').trim();
        originalName = (
          request.headers.get('X-File-Name') ||
          url.searchParams.get('fileName') ||
          'file'
        ).trim();
        mimeType = contentTypeHeader.split(';')[0].trim() || 'application/octet-stream';
        bytes = new Uint8Array(await request.arrayBuffer());
      }

      if (!(ALLOWED_CATEGORIES as readonly string[]).includes(category)) {
        return jsonResponse(
          { error: `Rule violation: invalid category "${category}".` },
          400,
          cors
        );
      }

      if (!ALLOWED_MIME_TYPES.has(mimeType)) {
        return jsonResponse(
          {
            error: `Rule violation: unsupported MIME type "${mimeType}". Allowed: JPEG, PNG, WebP, PDF.`,
          },
          400,
          cors
        );
      }

      if (bytes.byteLength === 0 || bytes.byteLength > MAX_FILE_BYTES) {
        return jsonResponse(
          { error: `Rule violation: file size must be between 1 byte and ${MAX_FILE_BYTES} bytes.` },
          400,
          cors
        );
      }

      const safeInst = sanitizeSegment(caller.instituteId);
      const safeName = sanitizeSegment(originalName.split('/').pop() || 'file');
      const key = `${safeInst}/${category as R2Category}/${Date.now()}_${safeName}`;

      if (env.R2_BUCKET) {
        await env.R2_BUCKET.put(key, bytes, {
          httpMetadata: { contentType: mimeType },
          customMetadata: {
            instituteId: safeInst,
            category,
            uploadedByRole: caller.role,
          },
        });
      } else {
        const signed = await signS3Request({
          method: 'PUT',
          accountId: s3.accountId,
          bucketName: s3.bucketName,
          key,
          accessKeyId: s3.accessKeyId,
          secretAccessKey: s3.secretAccessKey,
          payload: bytes,
          contentType: mimeType,
        });
        const putRes = await fetch(signed.url, {
          method: 'PUT',
          headers: signed.headers,
          body: new Uint8Array(bytes),
        });
        if (!putRes.ok) {
          return jsonResponse({ error: `Upstream R2 PUT failed (${putRes.status})` }, 502, cors);
        }
      }

      return jsonResponse(
        {
          key,
          size: bytes.byteLength,
          mimeType,
          storageBackend: 'r2',
        },
        200,
        cors
      );
    }

    // Fetch object with strict tenant prefix isolation
    if ((pathname === '/file' || pathname === '/api/storage/file') && request.method === 'GET') {
      const key = (url.searchParams.get('key') || '').trim();
      if (!isValidKeyForInstitute(key, caller.instituteId)) {
        return jsonResponse(
          { error: 'Rule violation: access denied for requested object key.' },
          403,
          cors
        );
      }

      if (env.R2_BUCKET) {
        const obj = await env.R2_BUCKET.get(key);
        if (!obj) {
          return jsonResponse({ error: 'Object not found.' }, 404, cors);
        }
        const buf = await obj.arrayBuffer();
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
            'Cache-Control': 'private, max-age=3600',
            ...cors,
          },
        });
      }

      const signed = await signS3Request({
        method: 'GET',
        accountId: s3.accountId,
        bucketName: s3.bucketName,
        key,
        accessKeyId: s3.accessKeyId,
        secretAccessKey: s3.secretAccessKey,
        payload: new Uint8Array(0),
      });
      const getRes = await fetch(signed.url, { method: 'GET', headers: signed.headers });
      if (!getRes.ok) {
        return jsonResponse({ error: 'Object not found.' }, getRes.status === 404 ? 404 : 502, cors);
      }
      return new Response(getRes.body, {
        status: 200,
        headers: {
          'Content-Type': getRes.headers.get('Content-Type') || 'application/octet-stream',
          'Cache-Control': 'private, max-age=3600',
          ...cors,
        },
      });
    }

    // Delete object (admin or teacher within tenant only)
    if ((pathname === '/file' || pathname === '/api/storage/file') && request.method === 'DELETE') {
      if (!UPLOAD_ROLES.has(caller.role)) {
        return jsonResponse(
          { error: 'Rule violation: only admin or teacher roles may delete objects.' },
          403,
          cors
        );
      }
      const key = (url.searchParams.get('key') || '').trim();
      if (!isValidKeyForInstitute(key, caller.instituteId)) {
        return jsonResponse(
          { error: 'Rule violation: access denied for requested object key.' },
          403,
          cors
        );
      }
      if (env.R2_BUCKET) {
        await env.R2_BUCKET.delete(key);
        return jsonResponse({ deleted: true, key }, 200, cors);
      }
      const signed = await signS3Request({
        method: 'DELETE',
        accountId: s3.accountId,
        bucketName: s3.bucketName,
        key,
        accessKeyId: s3.accessKeyId,
        secretAccessKey: s3.secretAccessKey,
        payload: new Uint8Array(0),
      });
      const delRes = await fetch(signed.url, { method: 'DELETE', headers: signed.headers });
      if (!delRes.ok) {
        return jsonResponse({ error: `Upstream R2 DELETE failed (${delRes.status})` }, 502, cors);
      }
      return jsonResponse({ deleted: true, key }, 200, cors);
    }

    return jsonResponse({ error: 'R2 Worker route not found.' }, 404, cors);
  },
};
