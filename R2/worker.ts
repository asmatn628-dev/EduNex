import {
  applyInstituteMutation,
  buildRoleScopedBundle,
  toSessionUser,
} from '../server/mutations.ts';
import {
  buildSeedStore,
  type InstituteDataBucket,
  type PersistedStore,
  type StoredUser,
} from '../server/seedData.ts';
import type {
  ClassSection,
  Institute,
  PendingSyncMutation,
  UserRole,
} from '../src/types/school.ts';

interface WorkerR2Object {
  arrayBuffer(): Promise<ArrayBuffer>;
  httpMetadata?: { contentType?: string };
}

interface WorkerR2Bucket {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array,
    options?: { httpMetadata?: { contentType?: string } }
  ): Promise<unknown>;
  get(key: string): Promise<WorkerR2Object | null>;
}

interface WorkerAssets {
  fetch(request: Request | string): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: WorkerAssets;
  R2_BUCKET?: WorkerR2Bucket;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET_NAME?: string;
  SESSION_SECRET?: string;
  FIREBASE_WEB_API_KEY?: string;
}

interface TokenPayload {
  uid: string;
  instituteId: string;
  role: UserRole;
  exp: number;
  isFirebaseBridge?: boolean;
  email?: string;
  displayName?: string;
}

const ALLOWED_CATEGORIES = ['logos', 'students', 'homework', 'reports', 'receipts'] as const;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

let workerStore: PersistedStore | null = null;
const memoryUploads = new Map<string, { bytes: Uint8Array; contentType: string }>();
let fallbackSecretBytes: Uint8Array<ArrayBuffer> | null = null;

function getStore(): PersistedStore {
  if (!workerStore) {
    workerStore = buildSeedStore();
  }
  return workerStore;
}

function getSecretKeyBytes(env: WorkerEnv): Uint8Array<ArrayBuffer> {
  if (env.SESSION_SECRET && env.SESSION_SECRET.length >= 16) {
    const encoded = textEncoder.encode(env.SESSION_SECRET);
    const out = new Uint8Array(new ArrayBuffer(encoded.byteLength));
    out.set(encoded);
    return out;
  }
  if (!fallbackSecretBytes) {
    fallbackSecretBytes = new Uint8Array(new ArrayBuffer(32));
    crypto.getRandomValues(fallbackSecretBytes);
  }
  return fallbackSecretBytes;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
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

function toHex(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  const len = Math.floor(hex.length / 2);
  const out = new Uint8Array(new ArrayBuffer(len));
  for (let i = 0; i < len; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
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

async function hmacSha256(keyBytes: Uint8Array<ArrayBuffer>, message: string): Promise<Uint8Array<ArrayBuffer>> {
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

async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = new Uint8Array(new ArrayBuffer(data.byteLength));
  buf.set(data);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return toHex(new Uint8Array(digest));
}

async function hashPasswordWorker(password: string): Promise<string> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const pwBytes = textEncoder.encode(password);
  const pwBuf = new Uint8Array(new ArrayBuffer(pwBytes.byteLength));
  pwBuf.set(pwBytes);
  const keyMaterial = await crypto.subtle.importKey('raw', pwBuf, 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2:${toHex(salt)}:${toHex(new Uint8Array(derived))}`;
}

async function verifyPasswordWorker(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash.startsWith('pbkdf2:')) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3) return false;
  const salt = fromHex(parts[1]);
  const expected = fromHex(parts[2]);
  const pwBytes = textEncoder.encode(password);
  const pwBuf = new Uint8Array(new ArrayBuffer(pwBytes.byteLength));
  pwBuf.set(pwBytes);
  const keyMaterial = await crypto.subtle.importKey('raw', pwBuf, 'PBKDF2', false, ['deriveBits']);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return timingSafeEqualBytes(new Uint8Array(derived), expected);
}

async function signToken(payload: TokenPayload, env: WorkerEnv): Promise<string> {
  const encoded = toBase64Url(textEncoder.encode(JSON.stringify(payload)));
  const sig = await hmacSha256(getSecretKeyBytes(env), encoded);
  return `${encoded}.${toBase64Url(sig)}`;
}

async function verifyToken(token: string, env: WorkerEnv): Promise<TokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sigStr] = parts;
  const expectedSig = await hmacSha256(getSecretKeyBytes(env), encoded);
  const actualSig = fromBase64Url(sigStr);
  if (!timingSafeEqualBytes(actualSig, expectedSig)) return null;
  try {
    const decoded = JSON.parse(textDecoder.decode(fromBase64Url(encoded))) as TokenPayload;
    if (!decoded || typeof decoded.uid !== 'string' || typeof decoded.exp !== 'number') return null;
    if (Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

async function authenticateRequest(request: Request, env: WorkerEnv): Promise<StoredUser | null> {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) return null;
  const payload = await verifyToken(token, env);
  if (!payload) return null;
  const store = getStore();
  const user = store.users.find((u) => u.id === payload.uid && u.instituteId === payload.instituteId);
  if (user) return user;
  if (payload.isFirebaseBridge) {
    return {
      id: payload.uid,
      instituteId: payload.instituteId,
      displayName: payload.displayName || 'Firebase User',
      email: payload.email || '',
      passwordHash: '',
      role: payload.role,
      linkedStudentIds: [],
    };
  }
  return null;
}

function getR2Creds(env: WorkerEnv) {
  const accountId = (env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (env.R2_BUCKET_NAME || '').trim();
  const hasS3Creds = Boolean(accountId && accessKeyId && secretAccessKey && bucketName);
  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    hasS3Creds,
    isConfigured: Boolean(env.R2_BUCKET || hasS3Creds),
  };
}

async function signS3Request(params: {
  method: 'PUT' | 'GET';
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

  const authorization = `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    headers: {
      ...headersToSign,
      Authorization: authorization,
    },
  };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function readJsonBody<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    const r2 = getR2Creds(env);

    // Health check
    if (pathname === '/api/health' && request.method === 'GET') {
      return jsonResponse({ ok: true, r2Configured: r2.isConfigured, runtime: 'cloudflare-worker' });
    }

    // Public institute directory
    if (pathname === '/api/auth/institutes' && request.method === 'GET') {
      const store = getStore();
      const list = Object.values(store.institutes).map((b) => ({
        id: b.institute.id,
        name: b.institute.name,
        code: b.institute.code,
        tagline: b.institute.tagline,
        academicYear: b.institute.academicYear,
        logoUrl: b.institute.logoUrl,
        studentCount: b.students.length,
      }));
      return jsonResponse({ institutes: list });
    }

    // Register a new independent institute workspace
    if (pathname === '/api/auth/register-institute' && request.method === 'POST') {
      const body = (await readJsonBody<Record<string, unknown>>(request)) || {};
      const instituteName = body.instituteName;
      const instituteCode = body.instituteCode;
      const adminName = body.adminName;
      const email = body.email;
      const password = body.password;
      const academicYear = body.academicYear;

      if (
        typeof instituteName !== 'string' ||
        typeof adminName !== 'string' ||
        typeof email !== 'string' ||
        typeof password !== 'string' ||
        instituteName.trim().length < 2 ||
        password.length < 6
      ) {
        return jsonResponse(
          { error: 'Valid institute name, admin name, email, and password (6+ chars) required.' },
          400
        );
      }

      const store = getStore();
      const cleanCode = (
        typeof instituteCode === 'string' && instituteCode.trim()
          ? instituteCode.trim()
          : `${instituteName.trim().slice(0, 4)}-${Math.floor(100 + Math.random() * 900)}`
      )
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '');

      const duplicate = Object.values(store.institutes).find((b) => b.institute.code === cleanCode);
      if (duplicate) {
        return jsonResponse({ error: `Institute code ${cleanCode} is already registered.` }, 409);
      }

      const instId = `inst-${Date.now()}`;
      const newInstitute: Institute = {
        id: instId,
        name: instituteName.trim(),
        code: cleanCode,
        tagline: 'Academic Excellence & Community',
        address: 'Campus Main Building',
        phone: '',
        email: email.trim().toLowerCase(),
        academicYear:
          typeof academicYear === 'string' && academicYear.trim() ? academicYear.trim() : '2026–2027',
        logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
        createdAt: new Date().toISOString(),
      };

      const starterClass: ClassSection = {
        id: `cls-${Date.now()}`,
        instituteId: instId,
        name: 'Grade 10 - Section A',
        gradeLevel: 'Grade 10',
        section: 'A',
        classTeacherId: '',
        room: 'Room 101',
        subjects: ['Mathematics', 'Science', 'English', 'History'],
        academicYear: newInstitute.academicYear,
      };

      const bucket: InstituteDataBucket = {
        institute: newInstitute,
        classes: [starterClass],
        students: [],
        attendance: [],
        grades: [],
        homework: [],
        fees: [],
        teachers: [],
        payroll: [],
        teacherAttendance: [],
        calendarEvents: [],
        announcements: [
          {
            id: `ann-${Date.now()}`,
            instituteId: instId,
            title: `Welcome to ${newInstitute.name}`,
            body: `Your isolated multi-tenant workspace (${cleanCode}) is live. Add students, classes, and staff from the tabs above.`,
            priority: 'normal',
            targetRole: 'all',
            authorName: adminName.trim(),
            createdAt: new Date().toISOString(),
          },
        ],
        processedMutationIds: [],
      };

      const adminUser: StoredUser = {
        id: `usr-${Date.now()}`,
        instituteId: instId,
        displayName: adminName.trim(),
        email: email.trim().toLowerCase(),
        passwordHash: await hashPasswordWorker(password),
        role: 'admin',
        linkedStudentIds: [],
      };

      store.institutes[instId] = bucket;
      store.users.push(adminUser);

      const token = await signToken(
        {
          uid: adminUser.id,
          instituteId: instId,
          role: 'admin',
          exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
        },
        env
      );

      return jsonResponse({ token, user: toSessionUser(adminUser), institute: newInstitute });
    }

    // Register user under existing institute code
    if (pathname === '/api/auth/register-user' && request.method === 'POST') {
      const body = (await readJsonBody<Record<string, unknown>>(request)) || {};
      const instituteCode = body.instituteCode;
      const displayName = body.displayName;
      const email = body.email;
      const password = body.password;
      const role = body.role;
      const admissionNo = body.admissionNo;

      if (
        typeof instituteCode !== 'string' ||
        typeof displayName !== 'string' ||
        typeof email !== 'string' ||
        typeof password !== 'string' ||
        !['teacher', 'parent', 'student'].includes(String(role)) ||
        password.length < 6
      ) {
        return jsonResponse(
          { error: 'Institute code, name, email, role, and 6+ char password required.' },
          400
        );
      }

      const store = getStore();
      const bucket = Object.values(store.institutes).find(
        (b) => b.institute.code === instituteCode.trim().toUpperCase()
      );
      if (!bucket) {
        return jsonResponse({ error: 'Institute code not found.' }, 404);
      }

      const normEmail = email.trim().toLowerCase();
      if (store.users.some((u) => u.instituteId === bucket.institute.id && u.email === normEmail)) {
        return jsonResponse(
          { error: 'An account with this email already exists in this institute.' },
          409
        );
      }

      let linkedStudentIds: string[] = [];
      let studentId: string | undefined;
      let teacherId: string | undefined;

      if ((role === 'student' || role === 'parent') && typeof admissionNo === 'string' && admissionNo.trim()) {
        const matched = bucket.students.find(
          (s) => s.admissionNo.toLowerCase() === admissionNo.trim().toLowerCase()
        );
        if (matched) {
          linkedStudentIds = [matched.id];
          if (role === 'student') studentId = matched.id;
        }
      } else if (role === 'student' && bucket.students[0]) {
        linkedStudentIds = [bucket.students[0].id];
        studentId = bucket.students[0].id;
      } else if (role === 'parent' && bucket.students[0]) {
        linkedStudentIds = [bucket.students[0].id];
      } else if (role === 'teacher' && bucket.teachers[0]) {
        teacherId = bucket.teachers[0].id;
      }

      const newUser: StoredUser = {
        id: `usr-${Date.now()}`,
        instituteId: bucket.institute.id,
        displayName: displayName.trim(),
        email: normEmail,
        passwordHash: await hashPasswordWorker(password),
        role: role as UserRole,
        linkedStudentIds,
        studentId,
        teacherId,
      };
      store.users.push(newUser);

      const token = await signToken(
        {
          uid: newUser.id,
          instituteId: newUser.instituteId,
          role: newUser.role,
          exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
        },
        env
      );
      return jsonResponse({ token, user: toSessionUser(newUser), institute: bucket.institute });
    }

    // Password login
    if (pathname === '/api/auth/login' && request.method === 'POST') {
      const body = (await readJsonBody<Record<string, unknown>>(request)) || {};
      const { instituteId, email, password } = body;
      if (typeof instituteId !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
        return jsonResponse({ error: 'Institute, email, and password are required.' }, 400);
      }
      const store = getStore();
      const normEmail = email.trim().toLowerCase();
      const user = store.users.find(
        (u) => u.instituteId === instituteId && u.email === normEmail && !u.isDemoAccount
      );
      if (!user || !(await verifyPasswordWorker(password, user.passwordHash))) {
        return jsonResponse({ error: 'Invalid email or password for the selected institute.' }, 401);
      }
      const bucket = store.institutes[user.instituteId];
      const token = await signToken(
        {
          uid: user.id,
          instituteId: user.instituteId,
          role: user.role,
          exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
        },
        env
      );
      return jsonResponse({ token, user: toSessionUser(user), institute: bucket?.institute });
    }

    // Demo portal login
    if (pathname === '/api/auth/demo-login' && request.method === 'POST') {
      const body = (await readJsonBody<Record<string, unknown>>(request)) || {};
      const { instituteId, role } = body;
      const store = getStore();
      const user = store.users.find(
        (u) => u.instituteId === instituteId && u.role === role && u.isDemoAccount === true
      );
      if (!user) {
        return jsonResponse(
          { error: 'Demo portal profile not available for this institute/role.' },
          404
        );
      }
      const bucket = store.institutes[user.instituteId];
      const token = await signToken(
        {
          uid: user.id,
          instituteId: user.instituteId,
          role: user.role,
          exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
        },
        env
      );
      return jsonResponse({ token, user: toSessionUser(user), institute: bucket?.institute });
    }

    // Firebase ID token -> R2 bridge token
    if (pathname === '/api/auth/firebase-bridge' && request.method === 'POST') {
      const body = (await readJsonBody<Record<string, unknown>>(request)) || {};
      const { idToken, instituteId, role } = body;
      if (
        typeof idToken !== 'string' ||
        typeof instituteId !== 'string' ||
        !['admin', 'teacher', 'parent', 'student'].includes(String(role))
      ) {
        return jsonResponse({ error: 'idToken, instituteId, and valid role are required.' }, 400);
      }
      try {
        const apiKey = env.FIREBASE_WEB_API_KEY || 'AIzaSyCUPmDnwXcSDDeMcYNmOC_KdSWAmp4Mpos';
        const verifyRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ idToken }),
          }
        );
        if (!verifyRes.ok) {
          return jsonResponse({ error: 'Invalid Firebase ID token' }, 401);
        }
        const verifyData = (await verifyRes.json()) as {
          users?: Array<{ localId?: string; email?: string; displayName?: string }>;
        };
        const fbUser = verifyData.users?.[0];
        if (!fbUser?.localId) {
          return jsonResponse({ error: 'Firebase user verification failed' }, 401);
        }
        const token = await signToken(
          {
            uid: fbUser.localId,
            instituteId,
            role: role as UserRole,
            exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
            isFirebaseBridge: true,
            email: fbUser.email || '',
            displayName: fbUser.displayName || fbUser.email || 'Campus User',
          },
          env
        );
        return jsonResponse({ token });
      } catch {
        return jsonResponse({ error: 'Unable to verify Firebase token' }, 500);
      }
    }

    // Authenticated endpoints below
    const authUser = await authenticateRequest(request, env);
    if (!authUser) {
      return jsonResponse({ error: 'Authentication required' }, 401);
    }

    if (pathname === '/api/auth/me' && request.method === 'GET') {
      const store = getStore();
      const bucket = store.institutes[authUser.instituteId];
      return jsonResponse({ user: toSessionUser(authUser), institute: bucket?.institute });
    }

    if (pathname === '/api/institute/bundle' && request.method === 'GET') {
      const store = getStore();
      const bucket = store.institutes[authUser.instituteId];
      if (!bucket) {
        return jsonResponse({ error: 'Institute workspace not found' }, 404);
      }
      return jsonResponse(buildRoleScopedBundle(bucket, authUser, r2.isConfigured));
    }

    if (pathname === '/api/institute/sync' && request.method === 'POST') {
      const body = (await readJsonBody<{ mutations?: PendingSyncMutation[] }>(request)) || {};
      if (!Array.isArray(body.mutations)) {
        return jsonResponse({ error: 'mutations array required' }, 400);
      }
      const store = getStore();
      const bucket = store.institutes[authUser.instituteId];
      if (!bucket) {
        return jsonResponse({ error: 'Institute workspace not found' }, 404);
      }

      const ackedIds: string[] = [];
      try {
        for (const m of body.mutations.slice(0, 100)) {
          if (!m || typeof m.mutationId !== 'string') continue;
          if (bucket.processedMutationIds.includes(m.mutationId)) {
            ackedIds.push(m.mutationId);
            continue;
          }
          applyInstituteMutation(bucket, authUser, m);
          bucket.processedMutationIds.push(m.mutationId);
          if (bucket.processedMutationIds.length > 500) {
            bucket.processedMutationIds = bucket.processedMutationIds.slice(-300);
          }
          ackedIds.push(m.mutationId);
        }
        return jsonResponse({
          ackedIds,
          bundle: buildRoleScopedBundle(bucket, authUser, r2.isConfigured),
        });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Sync mutation rejected' },
          403
        );
      }
    }

    if (pathname === '/api/storage/status' && request.method === 'GET') {
      return jsonResponse({
        r2Configured: r2.isConfigured,
        bucket: env.R2_BUCKET ? 'R2_BUCKET binding' : r2.hasS3Creds ? r2.bucketName : null,
        maxFileSizeBytes: MAX_FILE_BYTES,
        allowedMimeTypes: Array.from(ALLOWED_MIME_TYPES),
        configLocation: '/R2/worker.ts',
      });
    }

    if (pathname === '/api/storage/upload' && request.method === 'POST') {
      if (authUser.role !== 'admin' && authUser.role !== 'teacher') {
        return jsonResponse({ error: 'Only teachers and admins may upload files' }, 403);
      }
      try {
        const form = await request.formData();
        const category = String(form.get('category') || '');
        const fileEntry = form.get('file');
        if (!ALLOWED_CATEGORIES.includes(category as (typeof ALLOWED_CATEGORIES)[number])) {
          return jsonResponse({ error: 'Invalid storage category' }, 400);
        }
        if (!(fileEntry instanceof File)) {
          return jsonResponse({ error: 'File is required' }, 400);
        }
        if (fileEntry.size > MAX_FILE_BYTES) {
          return jsonResponse({ error: 'File exceeds 5 MB upload limit' }, 400);
        }
        const mimeType = fileEntry.type || 'application/octet-stream';
        if (!ALLOWED_MIME_TYPES.has(mimeType)) {
          return jsonResponse(
            { error: `Unsupported file type: ${mimeType}. Allowed: JPEG, PNG, WebP, PDF.` },
            400
          );
        }

        const safeName = fileEntry.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
        const key = `${authUser.instituteId}/${category}/${Date.now()}_${safeName}`;
        const buf = await fileEntry.arrayBuffer();
        const bytes = new Uint8Array(buf);

        let storage: 'r2' | 'memory-fallback' = 'memory-fallback';

        if (env.R2_BUCKET) {
          await env.R2_BUCKET.put(key, buf, { httpMetadata: { contentType: mimeType } });
          storage = 'r2';
        } else if (r2.hasS3Creds) {
          const signed = await signS3Request({
            method: 'PUT',
            accountId: r2.accountId,
            bucketName: r2.bucketName,
            key,
            accessKeyId: r2.accessKeyId,
            secretAccessKey: r2.secretAccessKey,
            payload: bytes,
            contentType: mimeType,
          });
          const putRes = await fetch(signed.url, {
            method: 'PUT',
            headers: signed.headers,
            body: bytes,
          });
          if (!putRes.ok) {
            return jsonResponse({ error: `R2 upload failed (${putRes.status})` }, 502);
          }
          storage = 'r2';
        } else {
          memoryUploads.set(key, { bytes, contentType: mimeType });
        }

        return jsonResponse({
          key,
          storage,
          url: `/api/storage/file?key=${encodeURIComponent(key)}`,
        });
      } catch (err) {
        return jsonResponse(
          { error: err instanceof Error ? err.message : 'Upload failed' },
          400
        );
      }
    }

    if (pathname === '/api/storage/file' && request.method === 'GET') {
      const key = String(url.searchParams.get('key') || '');
      if (!key || !key.startsWith(`${authUser.instituteId}/`) || key.includes('..')) {
        return jsonResponse({ error: 'Access denied to requested object key' }, 403);
      }

      if (env.R2_BUCKET) {
        const obj = await env.R2_BUCKET.get(key);
        if (!obj) return jsonResponse({ error: 'File not found' }, 404);
        const body = await obj.arrayBuffer();
        return new Response(body, {
          headers: {
            'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
            'Cache-Control': 'private, max-age=3600',
          },
        });
      }

      if (r2.hasS3Creds) {
        const signed = await signS3Request({
          method: 'GET',
          accountId: r2.accountId,
          bucketName: r2.bucketName,
          key,
          accessKeyId: r2.accessKeyId,
          secretAccessKey: r2.secretAccessKey,
          payload: new Uint8Array(0),
        });
        const getRes = await fetch(signed.url, { method: 'GET', headers: signed.headers });
        if (!getRes.ok) {
          return jsonResponse({ error: 'File not found' }, getRes.status === 404 ? 404 : 502);
        }
        return new Response(getRes.body, {
          headers: {
            'Content-Type': getRes.headers.get('Content-Type') || 'application/octet-stream',
            'Cache-Control': 'private, max-age=3600',
          },
        });
      }

      const cached = memoryUploads.get(key);
      if (!cached) return jsonResponse({ error: 'File not found' }, 404);
      const outBuf = new Uint8Array(new ArrayBuffer(cached.bytes.byteLength));
      outBuf.set(cached.bytes);
      return new Response(outBuf, {
        headers: {
          'Content-Type': cached.contentType,
          'Cache-Control': 'private, max-age=3600',
        },
      });
    }

    return jsonResponse({ error: 'API endpoint not found' }, 404);
  },
};
