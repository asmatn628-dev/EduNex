/**
 * Cloudflare Worker — Dedicated R2 Storage Gateway & Access Rules
 *
 * Connects directly to the bound Cloudflare R2 bucket (`R2_BUCKET`)
 * and authorizes requests using `R2_SYNC_TOKEN`.
 * Enforces role checks, tenant prefix isolation, allowed categories,
 * MIME types, 5 MB file size limit, 15 MB shard limit, partitioned monthly
 * attendance shards with edge date slicing, and CORS rules.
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
const VALID_STATUS_CHARS = new Set(['P', 'L', 'A', 'E']);

function isAllowedShardName(shardName: string): boolean {
  if (!shardName || shardName.includes('..') || shardName.startsWith('/') || shardName.includes('\\') || shardName.includes('\0')) {
    return false;
  }
  if (ALLOWED_BASE_SHARDS.has(shardName)) return true;
  return DYNAMIC_SHARD_PATTERNS.some((re) => re.test(shardName));
}

function sliceSectionAttendanceJsonForDate(rawJson: string, date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const reqMonth = date.slice(0, 7);
  const reqDay = Number.parseInt(date.slice(8, 10), 10);
  if (!Number.isFinite(reqDay) || reqDay < 1 || reqDay > 31) return null;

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
  if (!parsed || parsed.m !== reqMonth || !parsed.r || typeof parsed.r !== 'object') {
    return null;
  }

  const dayKey = String(reqDay);
  const r: Record<string, string> = {};
  const n: Record<string, string> = {};
  const ov: Record<string, [string, number?]> = {};

  for (const [studentId, dayStr] of Object.entries(parsed.r)) {
    if (typeof dayStr !== 'string' || dayStr.length < reqDay) continue;
    const ch = dayStr[reqDay - 1];
    if (!VALID_STATUS_CHARS.has(ch)) continue;
    r[studentId] = '.'.repeat(reqDay - 1) + ch;
    const k = `${studentId}:${reqDay}`;
    if (parsed.n?.[k]) n[k] = parsed.n[k];
    if (parsed.ov?.[k]) ov[k] = parsed.ov[k];
  }

  const sliced: Record<string, unknown> = {
    v: parsed.v ?? 2,
    c: parsed.c,
    m: parsed.m,
    ...(parsed.g ? { g: parsed.g } : {}),
    ...(parsed.s ? { s: parsed.s } : {}),
    ...(parsed.y ? { y: parsed.y } : {}),
    by: parsed.by?.[dayKey] ? { [dayKey]: parsed.by[dayKey] } : {},
    r,
  };
  if (Object.keys(n).length > 0) sliced.n = n;
  if (Object.keys(ov).length > 0) sliced.ov = ov;
  return JSON.stringify(sliced);
}

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB rule for user media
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

function getCorsHeaders(request: Request, env: WorkerEnv): Record<string, string> {
  const configuredOrigin = (env.ALLOWED_ORIGIN || '').trim();
  const requestOrigin = request.headers.get('Origin') || '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Authorization, Content-Type, X-R2-Sync-Token, X-Institute-Id, X-User-Role, X-Category, X-File-Name',
    'Access-Control-Max-Age': '3600',
    'X-Content-Type-Options': 'nosniff',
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

function authorizeCaller(
  request: Request,
  url: URL,
  env: WorkerEnv
): { ok: true; instituteId: string; role: string } | { ok: false; status: number; error: string } {
  const expectedToken = (env.R2_SYNC_TOKEN || '').trim();
  if (!expectedToken) {
    return { ok: false, status: 503, error: 'R2_SYNC_TOKEN secret is not configured on Worker.' };
  }

  const headerToken = (request.headers.get('X-R2-Sync-Token') || '').trim();
  const authHeader = request.headers.get('Authorization') || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const providedToken = headerToken || bearerToken;

  if (!providedToken || !timingSafeEqualStr(providedToken, expectedToken)) {
    return { ok: false, status: 401, error: 'Invalid or missing R2 Sync Token.' };
  }

  const instituteId = (
    request.headers.get('X-Institute-Id') ||
    url.searchParams.get('instituteId') ||
    ''
  ).trim();
  const role = (request.headers.get('X-User-Role') || '').trim().toLowerCase();

  if (!instituteId) {
    return { ok: false, status: 400, error: 'X-Institute-Id header is required.' };
  }
  if (!ALL_ROLES.has(role)) {
    return { ok: false, status: 403, error: 'Invalid or missing X-User-Role header.' };
  }

  return { ok: true, instituteId, role };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const cors = getCorsHeaders(request, env);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const { pathname } = url;
    const r2Configured = Boolean(env.R2_BUCKET);

    if ((pathname === '/' || pathname === '/health' || pathname === '/api/storage/status') && request.method === 'GET') {
      return jsonResponse(
        {
          ok: true,
          service: 'r2-storage-worker',
          r2Configured,
          syncTokenConfigured: Boolean(env.R2_SYNC_TOKEN),
          rules: {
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
            tenantIsolation: '{instituteId}/{category}/{timestamp}_{filename}',
          },
        },
        200,
        cors
      );
    }

    const auth = authorizeCaller(request, url, env);
    if (!auth.ok) {
      return jsonResponse({ error: auth.error }, auth.status, cors);
    }

    if (!env.R2_BUCKET) {
      return jsonResponse(
        { error: 'R2_BUCKET binding is missing in wrangler.jsonc.' },
        503,
        cors
      );
    }

    // Upload object with Worker validation rules
    if (
      (pathname === '/upload' || pathname === '/api/storage/upload') &&
      (request.method === 'POST' || request.method === 'PUT')
    ) {
      if (!UPLOAD_ROLES.has(auth.role)) {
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

      if (!matchesMimeMagicBytes(bytes, mimeType)) {
        return jsonResponse(
          {
            error: 'Rule violation: file signature does not match the declared JPEG, PNG, WebP, or PDF MIME type.',
          },
          400,
          cors
        );
      }

      const safeInst = sanitizeSegment(auth.instituteId);
      const safeName = sanitizeSegment(originalName.split('/').pop() || 'file');
      const key = `${safeInst}/${category as R2Category}/${Date.now()}_${safeName}`;

      await env.R2_BUCKET.put(key, bytes, {
        httpMetadata: { contentType: mimeType },
        customMetadata: {
          instituteId: safeInst,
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

    // Read object with strict tenant prefix isolation
    if ((pathname === '/file' || pathname === '/api/storage/file') && request.method === 'GET') {
      const key = (url.searchParams.get('key') || '').trim();
      if (!isValidKeyForInstitute(key, auth.instituteId)) {
        return jsonResponse(
          { error: 'Rule violation: access denied for requested object key.' },
          403,
          cors
        );
      }

      const obj = await env.R2_BUCKET.get(key);
      if (!obj) {
        return jsonResponse({ error: 'Object not found.' }, 404, cors);
      }
      const buf = await obj.arrayBuffer();
      const safeFileName = sanitizeSegment(key.split('/').pop() || 'file');
      return new Response(buf, {
        status: 200,
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
          'Content-Security-Policy': 'sandbox',
          'Content-Disposition': `inline; filename="${safeFileName}"`,
          'Cache-Control': 'private, max-age=3600',
          ...cors,
        },
      });
    }

    // Delete object (admin or teacher within tenant only)
    if ((pathname === '/file' || pathname === '/api/storage/file') && request.method === 'DELETE') {
      if (!UPLOAD_ROLES.has(auth.role)) {
        return jsonResponse(
          { error: 'Rule violation: only admin or teacher roles may delete objects.' },
          403,
          cors
        );
      }
      const key = (url.searchParams.get('key') || '').trim();
      if (!isValidKeyForInstitute(key, auth.instituteId)) {
        return jsonResponse(
          { error: 'Rule violation: access denied for requested object key.' },
          403,
          cors
        );
      }
      await env.R2_BUCKET.delete(key);
      return jsonResponse({ deleted: true, key }, 200, cors);
    }

    // List shards under an institute prefix (server system role only)
    if ((pathname === '/shards/list' || pathname === '/api/storage/shards/list') && request.method === 'GET') {
      if (auth.role !== 'system') {
        return jsonResponse(
          { error: 'Rule violation: shard listing requires server system role.' },
          403,
          cors
        );
      }
      if (typeof env.R2_BUCKET.list !== 'function') {
        return jsonResponse({ shards: [] }, 200, cors);
      }
      const safeInst = sanitizeSegment(auth.instituteId);
      const rawPrefix = (url.searchParams.get('prefix') || '').trim().replace(/^\/+/, '');
      if (rawPrefix.includes('..') || rawPrefix.includes('\\') || rawPrefix.includes('\0')) {
        return jsonResponse({ error: 'Invalid prefix.' }, 400, cors);
      }
      const basePrefix = `${safeInst}/data/`;
      const fullPrefix = `${basePrefix}${rawPrefix}`;
      const listed = await env.R2_BUCKET.list({ prefix: fullPrefix, limit: 1000 });
      const shards = (listed.objects || [])
        .map((obj) => obj.key)
        .filter((k) => k.startsWith(basePrefix) && k.endsWith('.json'))
        .map((k) => k.slice(basePrefix.length, -'.json'.length));
      return jsonResponse({ shards, truncated: Boolean(listed.truncated) }, 200, cors);
    }

    // Server-only JSON data shard routes ({instituteId}/data/{shardName}.json)
    if (pathname === '/shard' || pathname === '/api/storage/shard') {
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
      const safeInst = sanitizeSegment(auth.instituteId);
      const shardKey = `${safeInst}/data/${shardName}.json`;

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
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_SHARD_BYTES) {
          return jsonResponse(
            { error: `Shard size must be between 1 byte and ${MAX_SHARD_BYTES} bytes.` },
            400,
            cors
          );
        }
        await env.R2_BUCKET.put(shardKey, bytes, {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
          customMetadata: {
            instituteId: safeInst,
            shardName,
          },
        });
        return jsonResponse(
          { key: shardKey, size: bytes.byteLength, storageBackend: 'r2-worker' },
          200,
          cors
        );
      }

      if (request.method === 'DELETE') {
        await env.R2_BUCKET.delete(shardKey);
        return jsonResponse({ deleted: true, key: shardKey }, 200, cors);
      }
    }

    // Global master B&W E-Sheet PDF routes (ESheet/EduNex-{Science|Maths}-E-Sheet.pdf)
    if (pathname === '/esheet' || pathname === '/api/storage/esheet') {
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
            'Content-Security-Policy': 'sandbox',
            'Content-Disposition': `inline; filename="${fileName}"`,
            'Cache-Control': 'private, max-age=3600',
            ...cors,
          },
        });
      }

      if (request.method === 'PUT' || request.method === 'POST') {
        if (auth.role !== 'system') {
          return jsonResponse(
            { error: 'Rule violation: uploading master E-Sheets requires server system role.' },
            403,
            cors
          );
        }
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.byteLength === 0 || bytes.byteLength > MAX_ESHEET_BYTES) {
          return jsonResponse(
            { error: `Rule violation: E-Sheet size must be between 1 byte and ${MAX_ESHEET_BYTES} bytes.` },
            400,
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
    }

    return jsonResponse({ error: 'R2 Worker route not found.' }, 404, cors);
  },
};
