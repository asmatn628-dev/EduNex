/**
 * Cloudflare Worker — Dedicated R2 Storage Gateway & Access Rules
 *
 * Connects directly to the bound Cloudflare R2 bucket (`R2_BUCKET`)
 * and authorizes requests using `R2_SYNC_TOKEN`.
 * Enforces role checks, strict tenant prefix isolation, reserved-tenant locks,
 * allowed categories, magic-byte MIME verification, pre-read size limits,
 * JSON shard validation, partitioned monthly attendance shards with safe edge
 * date slicing, security headers, and strict CORS rules.
 */

interface WorkerR2Object {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
}

interface WorkerR2ListResult {
  objects: Array<{ key: string; size?: number; uploaded?: Date }>;
  truncated?: boolean;
  cursor?: string;
}

interface WorkerR2Bucket {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | string,
    options?: {
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    }
  ): Promise<unknown>;
  get(key: string): Promise<WorkerR2Object | null>;
  delete(key: string): Promise<void>;
  list?(options?: { prefix?: string; limit?: number; cursor?: string }): Promise<WorkerR2ListResult>;
}

export interface WorkerEnv {
  R2_BUCKET?: WorkerR2Bucket;
  R2_SYNC_TOKEN?: string;
  ALLOWED_ORIGIN?: string;
}

const ALLOWED_CATEGORIES = ['logos', 'students', 'homework', 'reports', 'receipts'] as const;
type R2Category = (typeof ALLOWED_CATEGORIES)[number];

const ALLOWED_BASE_SHARDS = new Set([
  'roster',
  'attendance',
  'attendance-index',
  'grades',
  'finance',
  'notices',
  'accounts',
  'audit-logs',
]);

const DYNAMIC_SHARD_PATTERNS = [
  /^sections\/[a-zA-Z0-9._-]{1,80}\/attendance\/\d{4}-(0[1-9]|1[0-2])$/,
  /^teacher-attendance\/\d{4}-(0[1-9]|1[0-2])$/,
  /^leaves\/\d{4}-(0[1-9]|1[0-2])$/,
  /^attendance-summary\/\d{4}-(0[1-9]|1[0-2])$/,
  /^auth-idx\/[0-9a-f]{2}$/,
  /^roster\/students\/p\d{2,3}$/,
  /^accounts\/p\d{2,3}$/,
  /^grades\/\d{4}-(0[1-9]|1[0-2])(?:\/p\d{2,3})?$/,
  /^finance\/\d{4}-(0[1-9]|1[0-2])(?:\/p\d{2,3})?$/,
  /^audit-logs\/\d{4}-(0[1-9]|1[0-2])$/,
];

const RESERVED_TENANT_IDS = new Set([
  '__edunex_registry__',
  '_global_esheet',
  '_health_probe',
]);

const INSTITUTE_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;
const LIST_PREFIX_RE = /^[a-zA-Z0-9._/-]{0,120}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const VALID_STATUS_CHARS = new Set(['P', 'L', 'A', 'E']);

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB rule for user media
const MAX_MULTIPART_OVERHEAD_BYTES = 256 * 1024; // 256 KB allowance for multipart boundaries
const MAX_ESHEET_BYTES = 10 * 1024 * 1024; // 10 MB rule for master E-Sheet PDFs
const MAX_SHARD_BYTES = 15 * 1024 * 1024; // 15 MB rule for campus JSON data shards

const ESHEET_OBJECTS: Record<string, string> = {
  science: 'ESheet/EduNex-Science-E-Sheet.pdf',
  maths: 'ESheet/EduNex-Maths-E-Sheet.pdf',
};

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const UPLOAD_ROLES = new Set(['admin', 'teacher']);
const ALL_ROLES = new Set(['admin', 'teacher', 'parent', 'student', 'system']);

function isValidInstituteId(id: string): boolean {
  if (!id || !INSTITUTE_ID_RE.test(id)) return false;
  if (id === '.' || id === '..' || id.includes('..')) return false;
  return true;
}

function isAllowedShardName(shardName: string): boolean {
  if (!shardName || shardName.includes('..') || shardName.startsWith('/') || shardName.includes('\\') || shardName.includes('\0')) {
    return false;
  }
  if (ALLOWED_BASE_SHARDS.has(shardName)) return true;
  return DYNAMIC_SHARD_PATTERNS.some((re) => re.test(shardName));
}

function isValidCalendarDate(date: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const year = Number.parseInt(date.slice(0, 4), 10);
  const month = Number.parseInt(date.slice(5, 7), 10);
  const day = Number.parseInt(date.slice(8, 10), 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year &&
    dt.getUTCMonth() === month - 1 &&
    dt.getUTCDate() === day
  );
}

function sliceSectionAttendanceJsonForDate(rawJson: string, date: string): string | null {
  if (!isValidCalendarDate(date)) return null;
  const reqMonth = date.slice(0, 7);
  const reqDay = Number.parseInt(date.slice(8, 10), 10);

  let parsed: {
    v?: number;
    c?: string;
    m?: string;
    g?: string;
    s?: string;
    y?: string;
    by?: Record<string, [string, number?]>;
    r?: Record<string, string>;
    n?: Record<string, string>;
    ov?: Record<string, [string, number?]>;
  };
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  if (parsed.m !== reqMonth || !parsed.r || typeof parsed.r !== 'object' || Array.isArray(parsed.r)) {
    return null;
  }

  const dayKey = String(reqDay);
  const r: Record<string, string> = Object.create(null);
  const n: Record<string, string> = Object.create(null);
  const ov: Record<string, [string, number?]> = Object.create(null);

  for (const [studentId, dayStr] of Object.entries(parsed.r)) {
    if (!studentId || UNSAFE_KEYS.has(studentId)) continue;
    if (typeof dayStr !== 'string' || dayStr.length < reqDay) continue;
    const ch = dayStr[reqDay - 1];
    if (!VALID_STATUS_CHARS.has(ch)) continue;
    r[studentId] = '.'.repeat(reqDay - 1) + ch;
    const k = `${studentId}:${reqDay}`;
    if (UNSAFE_KEYS.has(k)) continue;
    if (parsed.n && Object.prototype.hasOwnProperty.call(parsed.n, k)) {
      n[k] = parsed.n[k];
    }
    if (parsed.ov && Object.prototype.hasOwnProperty.call(parsed.ov, k)) {
      ov[k] = parsed.ov[k];
    }
  }

  const byOut: Record<string, [string, number?]> = {};
  if (parsed.by && Object.prototype.hasOwnProperty.call(parsed.by, dayKey)) {
    byOut[dayKey] = parsed.by[dayKey];
  }

  const sliced: Record<string, unknown> = {
    v: parsed.v ?? 2,
    c: parsed.c,
    m: parsed.m,
    ...(parsed.g ? { g: parsed.g } : {}),
    ...(parsed.s ? { s: parsed.s } : {}),
    ...(parsed.y ? { y: parsed.y } : {}),
    by: byOut,
    r,
  };
  if (Object.keys(n).length > 0) sliced.n = n;
  if (Object.keys(ov).length > 0) sliced.ov = ov;
  return JSON.stringify(sliced);
}

function getCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const configuredOrigin = (env.ALLOWED_ORIGIN || '').trim();
  const requestOrigin = request.headers.get('Origin') || '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, X-R2-Sync-Token, X-Institute-Id, X-User-Role, X-Category, X-File-Name',
    'Access-Control-Max-Age': '3600',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'none'; sandbox",
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  };
  if (configuredOrigin && configuredOrigin !== '*') {
    const allowedList = configuredOrigin.split(',').map((o) => o.trim()).filter((o) => o && o !== '*');
    if (requestOrigin && allowedList.includes(requestOrigin)) {
      headers['Access-Control-Allow-Origin'] = requestOrigin;
      headers['Vary'] = 'Origin';
    }
  }
  return headers;
}

function jsonResponse(
  data: unknown,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
      ...(extraHeaders || {}),
    },
  });
}

async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const enc = new TextEncoder();
  const [hashA, hashB] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const bytesA = new Uint8Array(hashA);
  const bytesB = new Uint8Array(hashB);
  let diff = bytesA.length ^ bytesB.length;
  const maxLen = Math.max(bytesA.length, bytesB.length);
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0 && a.length === b.length;
}

function getProvidedToken(request: Request): string {
  const headerToken = (request.headers.get('X-R2-Sync-Token') || '').trim();
  if (headerToken) return headerToken;
  const authHeader = request.headers.get('Authorization') || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
}

function sanitizeSegment(raw: string): string {
  return raw
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^\.+/, '')
    .replace(/\.{2,}/g, '_')
    .slice(0, 80);
}

function randomHexSuffix(byteLength = 6): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseContentLength(request: Request): number | null {
  const raw = request.headers.get('Content-Length');
  if (!raw) return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return -1;
  return num;
}

function isValidKeyForInstitute(key: string, instituteId: string): boolean {
  if (!key || !isValidInstituteId(instituteId)) return false;
  if (key.includes('..') || key.startsWith('/') || key.includes('\\') || key.includes('\0')) {
    return false;
  }
  const parts = key.split('/');
  if (parts.length !== 3) return false;
  const [keyInst, category, fileName] = parts;
  if (keyInst !== instituteId) return false;
  if (!(ALLOWED_CATEGORIES as readonly string[]).includes(category)) return false;
  if (!fileName || fileName.startsWith('.') || fileName.length > 140 || /[\x00-\x1f\x7f]/.test(fileName)) {
    return false;
  }
  return true;
}

function matchesMimeMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (!bytes || bytes.byteLength < 4) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/png':
      return (
        bytes.byteLength >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case 'image/webp':
      return (
        bytes.byteLength >= 12 &&
        bytes[0] === 0x52 &&
        bytes[1] === 0x49 &&
        bytes[2] === 0x46 &&
        bytes[3] === 0x46 &&
        bytes[8] === 0x57 &&
        bytes[9] === 0x45 &&
        bytes[10] === 0x42 &&
        bytes[11] === 0x50
      );
    case 'application/pdf':
      return (
        bytes.byteLength >= 5 &&
        bytes[0] === 0x25 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x44 &&
        bytes[3] === 0x46 &&
        bytes[4] === 0x2d
      );
    default:
      return false;
  }
}

async function authorizeCaller(
  request: Request,
  url: URL,
  env: WorkerEnv
): Promise<{ ok: true; instituteId: string; role: string } | { ok: false; status: number; error: string }> {
  const expectedToken = (env.R2_SYNC_TOKEN || '').trim();
  if (!expectedToken) {
    return { ok: false, status: 503, error: 'Storage gateway secret is not configured.' };
  }

  const providedToken = getProvidedToken(request);
  if (!providedToken || !(await timingSafeEqualStr(providedToken, expectedToken))) {
    return { ok: false, status: 401, error: 'Invalid or missing storage token.' };
  }

  const headerInst = (request.headers.get('X-Institute-Id') || '').trim();
  const queryInst = (url.searchParams.get('instituteId') || '').trim();
  if (headerInst && queryInst && headerInst !== queryInst) {
    return { ok: false, status: 403, error: 'Institute identifier mismatch.' };
  }
  const instituteId = headerInst || queryInst;
  const role = (request.headers.get('X-User-Role') || '').trim().toLowerCase();

  if (!isValidInstituteId(instituteId)) {
    return { ok: false, status: 400, error: 'Valid X-Institute-Id header is required.' };
  }
  if (!ALL_ROLES.has(role)) {
    return { ok: false, status: 403, error: 'Invalid or missing X-User-Role header.' };
  }
  if (RESERVED_TENANT_IDS.has(instituteId) && role !== 'system') {
    return { ok: false, status: 403, error: 'Reserved tenant requires server system role.' };
  }

  return { ok: true, instituteId, role };
}

function buildRulesSummary() {
  return {
    maxFileSizeBytes: MAX_FILE_BYTES,
    maxEsheetBytes: MAX_ESHEET_BYTES,
    maxShardSizeBytes: MAX_SHARD_BYTES,
    esheetFiles: Object.keys(ESHEET_OBJECTS),
    allowedCategories: ALLOWED_CATEGORIES,
    allowedShards: Array.from(ALLOWED_BASE_SHARDS),
    dynamicShardPatterns: [
      'sections/{sectionId}/attendance/{YYYY-MM}',
      'teacher-attendance/{YYYY-MM}',
      'leaves/{YYYY-MM}',
      'attendance-summary/{YYYY-MM}',
      'auth-idx/{00..ff}',
      'roster/students/p{NN}',
      'accounts/p{NN}',
      'grades/{YYYY-MM}[/p{NN}]',
      'finance/{YYYY-MM}[/p{NN}]',
      'audit-logs/{YYYY-MM}',
    ],
    edgeDateSlicing: true,
    allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
    uploadRoles: Array.from(UPLOAD_ROLES),
    tenantIsolation: '{instituteId}/{category}/{timestamp}_{rand}_{filename}',
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const cors = getCorsHeaders(request, env);

    try {
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: cors });
      }

      const url = new URL(request.url);
      const { pathname } = url;
      const r2Configured = Boolean(env.R2_BUCKET);

      if (pathname === '/' || pathname === '/health' || pathname === '/api/storage/status') {
        if (request.method !== 'GET') {
          return jsonResponse({ error: 'Method not allowed.' }, 405, cors, { Allow: 'GET, OPTIONS' });
        }
        const expectedToken = (env.R2_SYNC_TOKEN || '').trim();
        const providedToken = getProvidedToken(request);
        const isAuthenticated = Boolean(
          expectedToken && providedToken && (await timingSafeEqualStr(providedToken, expectedToken))
        );
        if (isAuthenticated) {
          return jsonResponse(
            {
              ok: true,
              service: 'r2-storage-worker',
              r2Configured,
              syncTokenConfigured: Boolean(expectedToken),
              rules: buildRulesSummary(),
            },
            200,
            cors
          );
        }
        return jsonResponse(
          {
            ok: true,
            service: 'r2-storage-worker',
            r2Configured,
          },
          200,
          cors
        );
      }

      const auth = await authorizeCaller(request, url, env);
      if (!auth.ok) {
        return jsonResponse({ error: auth.error }, auth.status, cors);
      }

      if (!env.R2_BUCKET) {
        return jsonResponse({ error: 'Storage bucket binding is unavailable.' }, 503, cors);
      }

      // Upload object with Worker validation rules
      if (pathname === '/upload' || pathname === '/api/storage/upload') {
        if (request.method !== 'POST' && request.method !== 'PUT') {
          return jsonResponse({ error: 'Method not allowed.' }, 405, cors, { Allow: 'POST, PUT, OPTIONS' });
        }
        if (!UPLOAD_ROLES.has(auth.role)) {
          return jsonResponse(
            { error: 'Rule violation: only admin or teacher roles may upload objects.' },
            403,
            cors
          );
        }

        const contentTypeHeader = request.headers.get('Content-Type') || '';
        const isMultipart = contentTypeHeader.includes('multipart/form-data');
        const declaredLen = parseContentLength(request);
        const maxDeclared = isMultipart ? MAX_FILE_BYTES + MAX_MULTIPART_OVERHEAD_BYTES : MAX_FILE_BYTES;
        if (declaredLen === -1 || (declaredLen !== null && declaredLen > maxDeclared)) {
          return jsonResponse(
            { error: `Rule violation: payload exceeds maximum allowed size (${MAX_FILE_BYTES} bytes).` },
            413,
            cors
          );
        }

        let category = '';
        let originalName = 'file';
        let mimeType = '';
        let bytes: Uint8Array;

        if (isMultipart) {
          const form = await request.formData();
          category = String(form.get('category') || '').trim();
          const fileEntry = form.get('file');
          if (!(fileEntry instanceof File)) {
            return jsonResponse({ error: 'Multipart field "file" is required.' }, 400, cors);
          }
          if (fileEntry.size === 0 || fileEntry.size > MAX_FILE_BYTES) {
            return jsonResponse(
              { error: `Rule violation: file size must be between 1 byte and ${MAX_FILE_BYTES} bytes.` },
              fileEntry.size > MAX_FILE_BYTES ? 413 : 400,
              cors
            );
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
            bytes.byteLength > MAX_FILE_BYTES ? 413 : 400,
            cors
          );
        }

        if (!matchesMimeMagicBytes(bytes, mimeType)) {
          return jsonResponse(
            {
              error: 'Rule violation: file signature does not match the declared JPEG, PNG, WebP, or PDF MIME type.',
            },
            400,
            cors
          );
        }

        const baseName = originalName.split(/[/\\]/).pop() || '';
        const safeName = sanitizeSegment(baseName) || 'file';
        const key = `${auth.instituteId}/${category as R2Category}/${Date.now()}_${randomHexSuffix()}_${safeName}`;

        await env.R2_BUCKET.put(key, bytes, {
          httpMetadata: { contentType: mimeType },
          customMetadata: {
            instituteId: auth.instituteId,
            category,
            uploadedByRole: auth.role,
          },
        });

        return jsonResponse(
          {
            key,
            size: bytes.byteLength,
            mimeType,
            storageBackend: 'r2-worker',
          },
          200,
          cors
        );
      }

      // Read or delete object with strict tenant prefix isolation
      if (pathname === '/file' || pathname === '/api/storage/file') {
        if (request.method !== 'GET' && request.method !== 'DELETE') {
          return jsonResponse({ error: 'Method not allowed.' }, 405, cors, { Allow: 'GET, DELETE, OPTIONS' });
        }

        const key = (url.searchParams.get('key') || '').trim();
        if (!isValidKeyForInstitute(key, auth.instituteId)) {
          return jsonResponse(
            { error: 'Rule violation: access denied for requested object key.' },
            403,
            cors
          );
        }

        if (request.method === 'DELETE') {
          if (!UPLOAD_ROLES.has(auth.role)) {
            return jsonResponse(
              { error: 'Rule violation: only admin or teacher roles may delete objects.' },
              403,
              cors
            );
          }
          await env.R2_BUCKET.delete(key);
          return jsonResponse({ deleted: true, key }, 200, cors);
        }

        const obj = await env.R2_BUCKET.get(key);
        if (!obj) {
          return jsonResponse({ error: 'Object not found.' }, 404, cors);
        }
        const buf = await obj.arrayBuffer();
        const safeFileName = sanitizeSegment(key.split('/').pop() || 'file') || 'file';
        const rawMime = obj.httpMetadata?.contentType || 'application/octet-stream';
        const safeMime = ALLOWED_MIME_TYPES.has(rawMime) ? rawMime : 'application/octet-stream';
        return new Response(buf, {
          status: 200,
          headers: {
            'Content-Type': safeMime,
            'Content-Security-Policy': "default-src 'none'; sandbox",
            'Content-Disposition': `${safeMime === 'application/octet-stream' ? 'attachment' : 'inline'}; filename="${safeFileName}"`,
            'Cache-Control': 'private, max-age=3600',
            ...cors,
          },
        });
      }

      // List shards under an institute prefix (server system role only)
      if (pathname === '/shards/list' || pathname === '/api/storage/shards/list') {
        if (request.method !== 'GET') {
          return jsonResponse({ error: 'Method not allowed.' }, 405, cors, { Allow: 'GET, OPTIONS' });
        }
        if (auth.role !== 'system') {
          return jsonResponse(
            { error: 'Rule violation: shard listing requires server system role.' },
            403,
            cors
          );
        }
        if (typeof env.R2_BUCKET.list !== 'function') {
          return jsonResponse({ shards: [], truncated: false }, 200, cors);
        }
        const rawPrefix = (url.searchParams.get('prefix') || '').trim();
        if (
          !LIST_PREFIX_RE.test(rawPrefix) ||
          rawPrefix.startsWith('/') ||
          rawPrefix.includes('..') ||
          rawPrefix.includes('//')
        ) {
          return jsonResponse({ error: 'Invalid prefix.' }, 400, cors);
        }

        const rawLimit = Number.parseInt(url.searchParams.get('limit') || '1000', 10);
        const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(rawLimit, 1), 1000) : 1000;
        const cursor = (url.searchParams.get('cursor') || '').trim() || undefined;

        const basePrefix = `${auth.instituteId}/data/`;
        const fullPrefix = `${basePrefix}${rawPrefix}`;
        const listed = await env.R2_BUCKET.list({ prefix: fullPrefix, limit, ...(cursor ? { cursor } : {}) });
        const shards = (listed.objects || [])
          .map((obj) => obj.key)
          .filter((k) => k.startsWith(basePrefix) && k.endsWith('.json'))
          .map((k) => k.slice(basePrefix.length, -'.json'.length));
        return jsonResponse(
          {
            shards,
            truncated: Boolean(listed.truncated),
            ...(listed.truncated && listed.cursor ? { cursor: listed.cursor } : {}),
          },
          200,
          cors
        );
      }

      // Server-only JSON data shard routes ({instituteId}/data/{shardName}.json)
      if (pathname === '/shard' || pathname === '/api/storage/shard') {
        if (request.method !== 'GET' && request.method !== 'PUT' && request.method !== 'POST' && request.method !== 'DELETE') {
          return jsonResponse({ error: 'Method not allowed.' }, 405, cors, { Allow: 'GET, PUT, POST, DELETE, OPTIONS' });
        }
        if (auth.role !== 'system') {
          return jsonResponse(
            { error: 'Rule violation: data shard access requires server system role.' },
            403,
            cors
          );
        }
        const shardName = (url.searchParams.get('name') || '').trim();
        if (!isAllowedShardName(shardName)) {
          return jsonResponse({ error: `Invalid shard name "${shardName}".` }, 400, cors);
        }
        const shardKey = `${auth.instituteId}/data/${shardName}.json`;

        if (request.method === 'GET') {
          const obj = await env.R2_BUCKET.get(shardKey);
          if (!obj) {
            return jsonResponse({ error: 'Shard not found.' }, 404, cors);
          }
          const buf = await obj.arrayBuffer();
          const dateParam = (url.searchParams.get('date') || '').trim();
          if (
            dateParam &&
            shardName.startsWith('sections/') &&
            shardName.includes('/attendance/')
          ) {
            const text = new TextDecoder().decode(buf);
            const sliced = sliceSectionAttendanceJsonForDate(text, dateParam);
            if (sliced !== null) {
              return new Response(sliced, {
                status: 200,
                headers: {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Cache-Control': 'no-store',
                  'X-Edge-Date-Sliced': dateParam,
                  ...cors,
                },
              });
            }
          }
          return new Response(buf, {
            status: 200,
            headers: {
              'Content-Type': 'application/json; charset=utf-8',
              'Cache-Control': 'no-store',
              ...cors,
            },
          });
        }

        if (request.method === 'PUT' || request.method === 'POST') {
          const declaredLen = parseContentLength(request);
          if (declaredLen === -1 || (declaredLen !== null && declaredLen > MAX_SHARD_BYTES)) {
            return jsonResponse(
              { error: `Shard size must be between 1 byte and ${MAX_SHARD_BYTES} bytes.` },
              413,
              cors
            );
          }
          const bytes = new Uint8Array(await request.arrayBuffer());
          if (bytes.byteLength === 0 || bytes.byteLength > MAX_SHARD_BYTES) {
            return jsonResponse(
              { error: `Shard size must be between 1 byte and ${MAX_SHARD_BYTES} bytes.` },
              bytes.byteLength > MAX_SHARD_BYTES ? 413 : 400,
              cors
            );
          }
          let parsedJson: unknown;
          try {
            parsedJson = JSON.parse(new TextDecoder().decode(bytes));
          } catch {
            return jsonResponse({ error: 'Shard body must be valid JSON.' }, 400, cors);
          }
          if (!parsedJson || typeof parsedJson !== 'object') {
            return jsonResponse({ error: 'Shard JSON root must be an object or array.' }, 400, cors);
          }

          await env.R2_BUCKET.put(shardKey, bytes, {
            httpMetadata: { contentType: 'application/json; charset=utf-8' },
            customMetadata: {
              instituteId: auth.instituteId,
              shardName,
            },
          });
          return jsonResponse(
            { key: shardKey, size: bytes.byteLength, storageBackend: 'r2-worker' },
            200,
            cors
          );
        }

        await env.R2_BUCKET.delete(shardKey);
        return jsonResponse({ deleted: true, key: shardKey }, 200, cors);
      }

      // Global master B&W E-Sheet PDF routes (ESheet/EduNex-{Science|Maths}-E-Sheet.pdf)
      if (pathname === '/esheet' || pathname === '/api/storage/esheet') {
        if (request.method !== 'GET' && request.method !== 'PUT' && request.method !== 'POST') {
          return jsonResponse({ error: 'Method not allowed.' }, 405, cors, { Allow: 'GET, PUT, POST, OPTIONS' });
        }
        const sheetName = (url.searchParams.get('name') || '').trim().toLowerCase();
        const esheetKey = Object.prototype.hasOwnProperty.call(ESHEET_OBJECTS, sheetName)
          ? ESHEET_OBJECTS[sheetName]
          : '';
        if (!esheetKey) {
          return jsonResponse({ error: `Invalid E-Sheet name "${sheetName}". Allowed: science, maths.` }, 400, cors);
        }

        if (request.method === 'GET') {
          const obj = await env.R2_BUCKET.get(esheetKey);
          if (!obj) {
            return jsonResponse({ error: 'Master E-Sheet not found in R2.' }, 404, cors);
          }
          const buf = await obj.arrayBuffer();
          const fileName = esheetKey.split('/').pop() || 'EduNex-E-Sheet.pdf';
          return new Response(buf, {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Security-Policy': "default-src 'none'; sandbox",
              'Content-Disposition': `inline; filename="${fileName}"`,
              'Cache-Control': 'private, max-age=3600',
              ...cors,
            },
          });
        }

        if (auth.role !== 'system') {
          return jsonResponse(
            { error: 'Rule violation: uploading master E-Sheets requires server system role.' },
            403,
            cors
          );
        }
        const declaredLen = parseContentLength(request);
        if (declaredLen === -1 || (declaredLen !== null && declaredLen > MAX_ESHEET_BYTES)) {
          return jsonResponse(
            { error: `Rule violation: E-Sheet size must be between 1 byte and ${MAX_ESHEET_BYTES} bytes.` },
            413,
            cors
          );
        }
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_ESHEET_BYTES) {
          return jsonResponse(
            { error: `Rule violation: E-Sheet size must be between 1 byte and ${MAX_ESHEET_BYTES} bytes.` },
            bytes.byteLength > MAX_ESHEET_BYTES ? 413 : 400,
            cors
          );
        }
        if (!matchesMimeMagicBytes(bytes, 'application/pdf')) {
          return jsonResponse(
            { error: 'Rule violation: master E-Sheet must be a valid PDF file.' },
            400,
            cors
          );
        }
        await env.R2_BUCKET.put(esheetKey, bytes, {
          httpMetadata: { contentType: 'application/pdf' },
          customMetadata: {
            esheetName: sheetName,
            branding: 'edunex-bw-master',
          },
        });
        return jsonResponse(
          { key: esheetKey, size: bytes.byteLength, storageBackend: 'r2-worker' },
          200,
          cors
        );
      }

      return jsonResponse({ error: 'R2 Worker route not found.' }, 404, cors);
    } catch {
      return jsonResponse({ error: 'Internal storage error.' }, 500, cors);
    }
  },
};
