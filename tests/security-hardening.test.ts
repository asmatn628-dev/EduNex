import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import worker from '../R2/worker.ts';
import { signEmailVerificationToken } from '../server/emailOtp.ts';
import { applyInstituteMutation } from '../server/mutations.ts';
import type { InstituteDataBucket, StoredUser } from '../server/seedData.ts';
import { sanitizeSafeMediaUrl } from '../src/utils/compact.ts';

function makeTestBucketAndAdmin(): { bucket: InstituteDataBucket; admin: StoredUser } {
  const instituteId = 'inst-sec-1';
  const admin: StoredUser = {
    id: 'usr-sec-admin',
    instituteId,
    displayName: 'Principal Security',
    email: 'principal@sec.edu',
    phone: '+923009998888',
    passwordHash: 'salt:hash',
    role: 'admin',
    linkedStudentIds: [],
  };
  const bucket: InstituteDataBucket = {
    institute: {
      id: instituteId,
      name: 'Sec Test Academy',
      instituteType: 'School',
      code: 'SEC-1',
      tagline: '',
      address: '',
      phone: '',
      email: '',
      academicYear: '2026-2027',
      logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
      createdAt: new Date().toISOString(),
    },
    classes: [
      {
        id: 'cls-1',
        instituteId,
        name: 'Class 1 - A',
        gradeLevel: 'Class 1',
        section: 'A',
        classTeacherId: '',
        room: '101',
        subjects: ['Math'],
        academicYear: '2026-2027',
      },
    ],
    subjects: [],
    teachers: [],
    students: [],
    attendance: [],
    grades: [],
    homework: [],
    fees: [],
    payroll: [],
    teacherAttendance: [],
    timetable: [],
    leaveRequests: [],
    calendarEvents: [],
    announcements: [],
    processedMutationIds: [],
  };
  return { bucket, admin };
}

test('sanitizeSafeMediaUrl rejects dangerous schemes and preserves valid assets, HTTPS, and raster data URIs', () => {
  assert.equal(sanitizeSafeMediaUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeSafeMediaUrl('  JavaScript:alert(document.cookie) '), undefined);
  assert.equal(sanitizeSafeMediaUrl('vbscript:msgbox(1)'), undefined);
  assert.equal(sanitizeSafeMediaUrl('data:text/html,<script>alert(1)</script>'), undefined);
  assert.equal(sanitizeSafeMediaUrl('data:image/svg+xml;base64,PHN2Zz4='), undefined);
  assert.equal(sanitizeSafeMediaUrl('//evil.example/payload.png'), undefined);
  assert.equal(sanitizeSafeMediaUrl('https://user:pass@example.com/a.png'), undefined);

  assert.equal(
    sanitizeSafeMediaUrl('/src/assets/images/school_crest_emblem_1797767946279.jpg'),
    '/src/assets/images/school_crest_emblem_1797767946279.jpg'
  );
  assert.equal(sanitizeSafeMediaUrl('https://cdn.example.edu/avatar.webp'), 'https://cdn.example.edu/avatar.webp');
  assert.equal(
    sanitizeSafeMediaUrl('data:image/png;base64,iVBORw0KGgo='),
    'data:image/png;base64,iVBORw0KGgo='
  );
});

test('applyInstituteMutation strips unsafe photoUrl, avatarUrl, and logoUrl values', () => {
  const { bucket, admin } = makeTestBucketAndAdmin();

  applyInstituteMutation(bucket, admin, {
    mutationId: 'sec-m1',
    type: 'UPSERT_STUDENT',
    payload: {
      id: 'stu-1',
      fullName: 'Sara Khan',
      classId: 'cls-1',
      rollNo: '01',
      photoUrl: 'javascript:alert(1)',
    },
    queuedAt: new Date().toISOString(),
  });
  assert.equal(bucket.students[0].photoUrl, undefined);

  applyInstituteMutation(bucket, admin, {
    mutationId: 'sec-m2',
    type: 'UPSERT_TEACHER',
    payload: {
      id: 'tch-1',
      fullName: 'Tariq Mahmood',
      avatarUrl: 'data:image/svg+xml;base64,PHN2Zz4=',
    },
    queuedAt: new Date().toISOString(),
  });
  assert.equal(bucket.teachers[0].avatarUrl, undefined);

  applyInstituteMutation(bucket, admin, {
    mutationId: 'sec-m3',
    type: 'UPDATE_INSTITUTE',
    payload: {
      logoUrl: 'javascript:alert(2)',
    },
    queuedAt: new Date().toISOString(),
  });
  assert.equal(bucket.institute.logoUrl, '/src/assets/images/school_crest_emblem_1797767946279.jpg');
});

test('R2 worker omits wildcard CORS header when ALLOWED_ORIGIN is unset and enforces allowlist when configured', async () => {
  const noOriginRes = await worker.fetch(
    new Request('https://worker.example.com/health', {
      headers: { Origin: 'https://untrusted.example' },
    }),
    {}
  );
  assert.equal(noOriginRes.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(noOriginRes.headers.get('X-Content-Type-Options'), 'nosniff');

  const allowedRes = await worker.fetch(
    new Request('https://worker.example.com/health', {
      headers: { Origin: 'https://school.edunex.app' },
    }),
    { ALLOWED_ORIGIN: 'https://school.edunex.app' }
  );
  assert.equal(allowedRes.headers.get('Access-Control-Allow-Origin'), 'https://school.edunex.app');

  const blockedRes = await worker.fetch(
    new Request('https://worker.example.com/health', {
      headers: { Origin: 'https://evil.example' },
    }),
    { ALLOWED_ORIGIN: 'https://school.edunex.app' }
  );
  assert.equal(blockedRes.headers.get('Access-Control-Allow-Origin'), null);
});

test('Express API blocks cross-origin CSRF mutations, rejects synthetic bridge tokens, and hides raw R2 endpoint', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-sec-api-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevListen = process.env.DISABLE_SERVER_LISTEN;
  const prevSessionSecret = process.env.SESSION_SECRET;
  const prevR2Url = process.env.R2_URL;

  const testSecret = 'unit-test-session-secret-32-chars-ok';
  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = testSecret;
  process.env.R2_URL = 'https://secret-internal-worker.example.workers.dev';

  const { createApiApp } = await import('../server.ts');
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // 0. Unverified non-Google registration is rejected (403 EMAIL_VERIFICATION_REQUIRED)
    const unverifiedRegRes = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Unverified School',
        adminName: 'Unverified Admin',
        email: 'unverified@audit.edu',
        phone: '+923007771110',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(unverifiedRegRes.status, 403);
    const unverifiedData = (await unverifiedRegRes.json()) as { code?: string };
    assert.equal(unverifiedData.code, 'EMAIL_VERIFICATION_REQUIRED');

    // Register a test institute + admin with verified email token
    const regRes = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Security Audit School',
        adminName: 'Amina Admin',
        email: 'amina@audit.edu',
        emailVerificationToken: signEmailVerificationToken({
          email: 'amina@audit.edu',
          secret: testSecret,
        }),
        phone: '+923007771111',
        password: 'StrongPassword123',
      }),
    });
    assert.equal(regRes.status, 200);
    const regData = (await regRes.json()) as {
      token: string;
      user: { id: string; instituteId: string };
    };
    const setCookie = regRes.headers.get('set-cookie') || '';
    const sidCookie = setCookie.split(';')[0];
    assert.ok(sidCookie.startsWith('edunex_sid='));

    // 1. Forged firebase-bridge token (referencing non-existent user even if signed with secret) is rejected
    const forgedPayload = Buffer.from(
      JSON.stringify({
        uid: 'attacker-uid',
        instituteId: regData.user.instituteId,
        role: 'admin',
        exp: Date.now() + 60_000,
        isFirebaseBridge: true,
      }),
      'utf8'
    ).toString('base64url');
    const forgedSig = crypto
      .createHmac('sha256', testSecret)
      .update(forgedPayload)
      .digest('base64url');
    const forgedToken = `${forgedPayload}.${forgedSig}`;

    const forgedMe = await fetch(`${base}/api/auth/me`, {
      headers: { Authorization: `Bearer ${forgedToken}` },
    });
    assert.equal(forgedMe.status, 401);

    const forgedSession = await fetch(`${base}/api/auth/session`, {
      headers: { Authorization: `Bearer ${forgedToken}` },
    });
    assert.equal(forgedSession.status, 200);
    const forgedSessionData = (await forgedSession.json()) as { authenticated: boolean };
    assert.equal(forgedSessionData.authenticated, false);

    // 2. Legacy /api/auth/firebase-bridge rejects missing instituteId or invalid idToken
    const badBridgeRes = await fetch(`${base}/api/auth/firebase-bridge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken: 'fake-token', instituteId: regData.user.instituteId, role: 'admin' }),
    });
    assert.equal(badBridgeRes.status, 401);

    // 3. Cross-origin cookie CSRF attempt on mutating endpoint is rejected (403)
    const csrfRes = await fetch(`${base}/api/institute/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'https://attacker.example',
        Cookie: sidCookie,
      },
      body: JSON.stringify({ mutations: [] }),
    });
    assert.equal(csrfRes.status, 403);

    const secFetchCrossRes = await fetch(`${base}/api/institute/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Sec-Fetch-Site': 'cross-site',
        Cookie: sidCookie,
      },
      body: JSON.stringify({ mutations: [] }),
    });
    assert.equal(secFetchCrossRes.status, 403);

    // Same-origin cookie mutation succeeds
    const sameOriginRes = await fetch(`${base}/api/institute/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: base,
        'Sec-Fetch-Site': 'same-origin',
        Cookie: sidCookie,
      },
      body: JSON.stringify({ mutations: [] }),
    });
    assert.equal(sameOriginRes.status, 200);

    // 4. /api/storage/status does not expose internal R2 Worker URL
    const statusRes = await fetch(`${base}/api/storage/status`, {
      headers: { Authorization: `Bearer ${regData.token}` },
    });
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as Record<string, unknown>;
    assert.equal('endpoint' in statusBody, false);
    assert.equal(typeof statusBody.endpointConfigured, 'boolean');
    assert.equal(JSON.stringify(statusBody).includes('secret-internal-worker'), false);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.STORE_DIR = prevStoreDir;
    process.env.DISABLE_FIRESTORE = prevDisableFs;
    process.env.DISABLE_R2 = prevDisableR2;
    process.env.DISABLE_SERVER_LISTEN = prevListen;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Revision 2: magic-byte upload checks, storage download RBAC & sandbox headers, session revocation, and mutation validation', async () => {
  const { matchesMimeMagicBytes, uploadInstituteObject } = await import('../server/r2Client.ts');

  // 1. Magic-byte validation rejects spoofed payloads and accepts genuine file headers
  const fakeHtmlAsPng = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
  assert.equal(matchesMimeMagicBytes(fakeHtmlAsPng, 'image/png'), false);

  const realPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const realPdfHeader = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n', 'utf8');
  assert.equal(matchesMimeMagicBytes(realPngHeader, 'image/png'), true);
  assert.equal(matchesMimeMagicBytes(realPdfHeader, 'application/pdf'), true);

  await assert.rejects(
    () =>
      uploadInstituteObject({
        instituteId: 'inst-magic-test',
        userRole: 'admin',
        category: 'homework',
        originalName: 'payload.png',
        mimeType: 'image/png',
        buffer: fakeHtmlAsPng,
      }),
    /does not match/i
  );

  // Worker /upload rejects spoofed magic bytes and /file returns sandbox + nosniff + Content-Disposition
  const bucketMap = new Map<string, { buf: ArrayBuffer; ct: string }>();
  const mockEnv = {
    R2_SYNC_TOKEN: 'worker-secret-ok',
    R2_BUCKET: {
      async put(key: string, value: ArrayBuffer | Uint8Array | string, opts?: { httpMetadata?: { contentType?: string } }) {
        const bytes =
          typeof value === 'string'
            ? new TextEncoder().encode(value)
            : value instanceof Uint8Array
            ? value
            : new Uint8Array(value);
        bucketMap.set(key, {
          buf: new Uint8Array(bytes).buffer,
          ct: opts?.httpMetadata?.contentType || 'application/octet-stream',
        });
      },
      async get(key: string) {
        const hit = bucketMap.get(key);
        if (!hit) return null;
        return {
          httpMetadata: { contentType: hit.ct },
          async arrayBuffer() {
            return hit.buf;
          },
        };
      },
      async delete(key: string) {
        bucketMap.delete(key);
      },
    },
  };

  const spoofRes = await worker.fetch(
    new Request('https://worker.example.com/upload', {
      method: 'POST',
      headers: {
        'X-R2-Sync-Token': 'worker-secret-ok',
        'X-Institute-Id': 'inst-w1',
        'X-User-Role': 'teacher',
        'X-Category': 'homework',
        'X-File-Name': 'evil.png',
        'Content-Type': 'image/png',
      },
      body: fakeHtmlAsPng,
    }),
    mockEnv
  );
  assert.equal(spoofRes.status, 400);

  const okUploadRes = await worker.fetch(
    new Request('https://worker.example.com/upload', {
      method: 'POST',
      headers: {
        'X-R2-Sync-Token': 'worker-secret-ok',
        'X-Institute-Id': 'inst-w1',
        'X-User-Role': 'teacher',
        'X-Category': 'homework',
        'X-File-Name': 'notes.pdf',
        'Content-Type': 'application/pdf',
      },
      body: realPdfHeader,
    }),
    mockEnv
  );
  assert.equal(okUploadRes.status, 200);
  const uploadedMeta = (await okUploadRes.json()) as { key: string };

  const workerFileRes = await worker.fetch(
    new Request(`https://worker.example.com/file?key=${encodeURIComponent(uploadedMeta.key)}`, {
      headers: {
        'X-R2-Sync-Token': 'worker-secret-ok',
        'X-Institute-Id': 'inst-w1',
        'X-User-Role': 'student',
      },
    }),
    mockEnv
  );
  assert.equal(workerFileRes.status, 200);
  assert.equal(workerFileRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(workerFileRes.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");
  assert.ok((workerFileRes.headers.get('Content-Disposition') || '').includes('inline; filename='));

  // 2. Mutation hardening: cross-tenant R2 keys, unsafe IDs, and cross-class TOGGLE_HOMEWORK_SUBMISSION
  const { bucket, admin } = makeTestBucketAndAdmin();
  bucket.classes.push({
    id: 'cls-2',
    instituteId: bucket.institute.id,
    name: 'Class 2 - B',
    gradeLevel: 'Class 2',
    section: 'B',
    classTeacherId: '',
    room: '102',
    subjects: ['Science'],
    academicYear: '2026-2027',
  });
  bucket.students.push(
    {
      id: 'stu-c1',
      instituteId: bucket.institute.id,
      admissionNo: 'ADM-1',
      fullName: 'Student Class 1',
      classId: 'cls-1',
      section: 'A',
      rollNo: '1',
      guardianRelation: 'parent',
      guardianName: 'Parent 1',
      guardianEmail: '',
      guardianPhone: '+923001110001',
      bloodGroup: 'A+',
      dob: '2012-01-01',
      address: '',
      status: 'active',
    },
    {
      id: 'stu-c2',
      instituteId: bucket.institute.id,
      admissionNo: 'ADM-2',
      fullName: 'Student Class 2',
      classId: 'cls-2',
      section: 'B',
      rollNo: '1',
      guardianRelation: 'parent',
      guardianName: 'Parent 2',
      guardianEmail: '',
      guardianPhone: '+923001110002',
      bloodGroup: 'B+',
      dob: '2012-02-02',
      address: '',
      status: 'active',
    }
  );
  bucket.homework.push({
    id: 'hw-c1',
    instituteId: bucket.institute.id,
    classId: 'cls-1',
    subject: 'Math',
    title: 'Sheet 1',
    description: '',
    dueDate: '2026-12-25',
    teacherId: 'tch-1',
    teacherName: 'Teacher 1',
    submissions: {},
    createdAt: '2026-12-21',
  });

  assert.throws(
    () =>
      applyInstituteMutation(bucket, admin, {
        mutationId: 'm-bad-hw-key',
        type: 'UPSERT_HOMEWORK',
        payload: {
          id: 'hw-evil',
          classId: 'cls-1',
          subject: 'Math',
          title: 'Bad Key',
          attachmentKey: 'other-institute/homework/1_stolen.pdf',
        },
        queuedAt: new Date().toISOString(),
      }),
    /Invalid homework attachment storage key/i
  );

  assert.throws(
    () =>
      applyInstituteMutation(bucket, admin, {
        mutationId: 'm-bad-id',
        type: 'UPSERT_STUDENT',
        payload: {
          id: '../escape',
          fullName: 'Bad ID',
          classId: 'cls-1',
          rollNo: '5',
        },
        queuedAt: new Date().toISOString(),
      }),
    /Invalid record ID/i
  );

  assert.throws(
    () =>
      applyInstituteMutation(bucket, admin, {
        mutationId: 'm-wrong-class-hw',
        type: 'TOGGLE_HOMEWORK_SUBMISSION',
        payload: {
          homeworkId: 'hw-c1',
          studentId: 'stu-c2',
          status: 'submitted',
        },
        queuedAt: new Date().toISOString(),
      }),
    /does not belong to this homework class/i
  );

  // 3. Full Express API test: Storage download RBAC + session token revocation on change/reset password
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-sec-rev2-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevListen = process.env.DISABLE_SERVER_LISTEN;
  const prevSessionSecret = process.env.SESSION_SECRET;

  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = 'unit-test-rev2-secret-32-chars-ok';

  const { createApiApp } = await import('../server.ts');
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // Register institute
    const regRes = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Rev2 Security Campus',
        adminName: 'Admin One',
        email: 'admin@rev2.edu',
        emailVerificationToken: signEmailVerificationToken({
          email: 'admin@rev2.edu',
          secret: 'unit-test-session-secret-32-chars-ok',
        }),
        phone: '+923009991111',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(regRes.status, 200);
    const { token: adminToken, user: adminUser } = (await regRes.json()) as {
      token: string;
      user: { instituteId: string };
    };

    // Upload real PNG for student 1, student 2, receipt, and PNG homework files for cls-1 & cls-2
    const uploadFile = async (category: string, name: string) => {
      const form = new FormData();
      form.append('category', category);
      form.append('file', new Blob([realPngHeader], { type: 'image/png' }), name);
      const up = await fetch(`${base}/api/storage/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      assert.equal(up.status, 200);
      return ((await up.json()) as { key: string }).key;
    };

    const stu1PhotoKey = await uploadFile('students', 'stu1.png');
    const stu2PhotoKey = await uploadFile('students', 'stu2.png');
    const receiptKey = await uploadFile('receipts', 'fee-rcp.png');
    const hw1Key = await uploadFile('homework', 'hw1.png');
    const hw2Key = await uploadFile('homework', 'hw2.png');
    const logoKey = await uploadFile('logos', 'crest.png');

    // Sync two classes, two students, two homeworks, and enable student portal login
    const syncRes = await fetch(`${base}/api/institute/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        mutations: [
          {
            mutationId: 'r2-inst',
            type: 'UPDATE_INSTITUTE',
            payload: {
              logoKey,
              portalLoginAccess: { teacher: true, parent: false, student: true },
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-cls1',
            type: 'UPSERT_CLASS',
            payload: { id: 'cls-a', gradeLevel: 'Grade 1', section: 'A' },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-cls2',
            type: 'UPSERT_CLASS',
            payload: { id: 'cls-b', gradeLevel: 'Grade 2', section: 'A' },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-stu1',
            type: 'UPSERT_STUDENT',
            payload: {
              id: 'stu-a1',
              fullName: 'Bilal Ahmad',
              classId: 'cls-a',
              rollNo: '1',
              phone: '+923008880001',
              photoKey: stu1PhotoKey,
              loginEnabled: true,
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-stu2',
            type: 'UPSERT_STUDENT',
            payload: {
              id: 'stu-b1',
              fullName: 'Hina Tariq',
              classId: 'cls-b',
              rollNo: '1',
              phone: '+923008880002',
              photoKey: stu2PhotoKey,
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-hw1',
            type: 'UPSERT_HOMEWORK',
            payload: {
              id: 'hw-a1',
              classId: 'cls-a',
              subject: 'Math',
              title: 'Class A HW',
              attachmentKey: hw1Key,
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-hw2',
            type: 'UPSERT_HOMEWORK',
            payload: {
              id: 'hw-b1',
              classId: 'cls-b',
              subject: 'Science',
              title: 'Class B HW',
              attachmentKey: hw2Key,
            },
            queuedAt: new Date().toISOString(),
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);

    // Log in as student 1 (temp password = 101Bilal -> Grade 1, roll 01, Bilal)
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteId: adminUser.instituteId,
        identifier: '+923008880001',
        password: '101Bilal',
        role: 'student',
      }),
    });
    assert.equal(loginRes.status, 200);
    const { token: initialStuToken } = (await loginRes.json()) as { token: string };

    // Storage download authorization checks for student 1
    const getFile = (k: string, tok: string) =>
      fetch(`${base}/api/storage/file?key=${encodeURIComponent(k)}`, {
        headers: { Authorization: `Bearer ${tok}` },
      });

    const ownPhotoRes = await getFile(stu1PhotoKey, initialStuToken);
    assert.equal(ownPhotoRes.status, 200);
    assert.equal(ownPhotoRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(ownPhotoRes.headers.get('Content-Security-Policy'), 'sandbox');
    assert.ok((ownPhotoRes.headers.get('Content-Disposition') || '').includes('inline; filename='));

    assert.equal((await getFile(hw1Key, initialStuToken)).status, 200);
    assert.equal((await getFile(logoKey, initialStuToken)).status, 200);
    assert.equal((await getFile(stu2PhotoKey, initialStuToken)).status, 403);
    assert.equal((await getFile(hw2Key, initialStuToken)).status, 403);
    assert.equal((await getFile(receiptKey, initialStuToken)).status, 403);

    // Password change rotates session token and immediately revokes old token
    const chgRes = await fetch(`${base}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initialStuToken}`,
      },
      body: JSON.stringify({
        currentPassword: '101Bilal',
        newPassword: 'StudentNewPassword99',
      }),
    });
    assert.equal(chgRes.status, 200);
    const chgData = (await chgRes.json()) as { token?: string };
    assert.ok(chgData.token && chgData.token !== initialStuToken);

    assert.equal(
      (await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${initialStuToken}` } })).status,
      401
    );
    const oldSess = (await (
      await fetch(`${base}/api/auth/session`, { headers: { Authorization: `Bearer ${initialStuToken}` } })
    ).json()) as { authenticated: boolean };
    assert.equal(oldSess.authenticated, false);

    assert.equal(
      (await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${chgData.token}` } })).status,
      200
    );

    // Admin temp password reset revokes the rotated student token too
    const resetRes = await fetch(`${base}/api/admin/reset-temp-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        targetRole: 'student',
        targetId: 'stu-a1',
      }),
    });
    assert.equal(resetRes.status, 200);

    assert.equal(
      (await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${chgData.token}` } })).status,
      401
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.STORE_DIR = prevStoreDir;
    process.env.DISABLE_FIRESTORE = prevDisableFs;
    process.env.DISABLE_R2 = prevDisableR2;
    process.env.DISABLE_SERVER_LISTEN = prevListen;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Revision 2: magic-byte upload checks, storage download RBAC & sandbox headers, session revocation, and mutation validation', async () => {
  const { matchesMimeMagicBytes, uploadInstituteObject } = await import('../server/r2Client.ts');

  // 1. Magic-byte validation rejects spoofed payloads and accepts genuine file headers
  const fakeHtmlAsPng = Buffer.from('<html><script>alert(1)</script></html>', 'utf8');
  assert.equal(matchesMimeMagicBytes(fakeHtmlAsPng, 'image/png'), false);

  const realPngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
  const realPdfHeader = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n', 'utf8');
  assert.equal(matchesMimeMagicBytes(realPngHeader, 'image/png'), true);
  assert.equal(matchesMimeMagicBytes(realPdfHeader, 'application/pdf'), true);

  await assert.rejects(
    () =>
      uploadInstituteObject({
        instituteId: 'inst-magic-test',
        userRole: 'admin',
        category: 'homework',
        originalName: 'payload.png',
        mimeType: 'image/png',
        buffer: fakeHtmlAsPng,
      }),
    /does not match/i
  );

  // Worker /upload rejects spoofed magic bytes and /file returns sandbox + nosniff + Content-Disposition
  const bucketMap = new Map<string, { buf: ArrayBuffer; ct: string }>();
  const mockEnv = {
    R2_SYNC_TOKEN: 'worker-secret-ok',
    R2_BUCKET: {
      async put(key: string, value: ArrayBuffer | Uint8Array | string, opts?: { httpMetadata?: { contentType?: string } }) {
        const bytes =
          typeof value === 'string'
            ? new TextEncoder().encode(value)
            : value instanceof Uint8Array
            ? value
            : new Uint8Array(value);
        bucketMap.set(key, {
          buf: new Uint8Array(bytes).buffer,
          ct: opts?.httpMetadata?.contentType || 'application/octet-stream',
        });
      },
      async get(key: string) {
        const hit = bucketMap.get(key);
        if (!hit) return null;
        return {
          httpMetadata: { contentType: hit.ct },
          async arrayBuffer() {
            return hit.buf;
          },
        };
      },
      async delete(key: string) {
        bucketMap.delete(key);
      },
    },
  };

  const spoofRes = await worker.fetch(
    new Request('https://worker.example.com/upload', {
      method: 'POST',
      headers: {
        'X-R2-Sync-Token': 'worker-secret-ok',
        'X-Institute-Id': 'inst-w1',
        'X-User-Role': 'teacher',
        'X-Category': 'homework',
        'X-File-Name': 'evil.png',
        'Content-Type': 'image/png',
      },
      body: fakeHtmlAsPng,
    }),
    mockEnv
  );
  assert.equal(spoofRes.status, 400);

  const okUploadRes = await worker.fetch(
    new Request('https://worker.example.com/upload', {
      method: 'POST',
      headers: {
        'X-R2-Sync-Token': 'worker-secret-ok',
        'X-Institute-Id': 'inst-w1',
        'X-User-Role': 'teacher',
        'X-Category': 'homework',
        'X-File-Name': 'notes.pdf',
        'Content-Type': 'application/pdf',
      },
      body: realPdfHeader,
    }),
    mockEnv
  );
  assert.equal(okUploadRes.status, 200);
  const uploadedMeta = (await okUploadRes.json()) as { key: string };

  const workerFileRes = await worker.fetch(
    new Request(`https://worker.example.com/file?key=${encodeURIComponent(uploadedMeta.key)}`, {
      headers: {
        'X-R2-Sync-Token': 'worker-secret-ok',
        'X-Institute-Id': 'inst-w1',
        'X-User-Role': 'student',
      },
    }),
    mockEnv
  );
  assert.equal(workerFileRes.status, 200);
  assert.equal(workerFileRes.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.equal(workerFileRes.headers.get('Content-Security-Policy'), "default-src 'none'; sandbox");
  assert.ok((workerFileRes.headers.get('Content-Disposition') || '').includes('inline; filename='));

  // 2. Mutation hardening: cross-tenant R2 keys, unsafe IDs, and cross-class TOGGLE_HOMEWORK_SUBMISSION
  const { bucket, admin } = makeTestBucketAndAdmin();
  bucket.classes.push({
    id: 'cls-2',
    instituteId: bucket.institute.id,
    name: 'Class 2 - B',
    gradeLevel: 'Class 2',
    section: 'B',
    classTeacherId: '',
    room: '102',
    subjects: ['Science'],
    academicYear: '2026-2027',
  });
  bucket.students.push(
    {
      id: 'stu-c1',
      instituteId: bucket.institute.id,
      admissionNo: 'ADM-1',
      fullName: 'Student Class 1',
      classId: 'cls-1',
      section: 'A',
      rollNo: '1',
      guardianRelation: 'parent',
      guardianName: 'Parent 1',
      guardianEmail: '',
      guardianPhone: '+923001110001',
      bloodGroup: 'A+',
      dob: '2012-01-01',
      address: '',
      status: 'active',
    },
    {
      id: 'stu-c2',
      instituteId: bucket.institute.id,
      admissionNo: 'ADM-2',
      fullName: 'Student Class 2',
      classId: 'cls-2',
      section: 'B',
      rollNo: '1',
      guardianRelation: 'parent',
      guardianName: 'Parent 2',
      guardianEmail: '',
      guardianPhone: '+923001110002',
      bloodGroup: 'B+',
      dob: '2012-02-02',
      address: '',
      status: 'active',
    }
  );
  bucket.homework.push({
    id: 'hw-c1',
    instituteId: bucket.institute.id,
    classId: 'cls-1',
    subject: 'Math',
    title: 'Sheet 1',
    description: '',
    dueDate: '2026-12-25',
    teacherId: 'tch-1',
    teacherName: 'Teacher 1',
    submissions: {},
    createdAt: '2026-12-21',
  });

  assert.throws(
    () =>
      applyInstituteMutation(bucket, admin, {
        mutationId: 'm-bad-hw-key',
        type: 'UPSERT_HOMEWORK',
        payload: {
          id: 'hw-evil',
          classId: 'cls-1',
          subject: 'Math',
          title: 'Bad Key',
          attachmentKey: 'other-institute/homework/1_stolen.pdf',
        },
        queuedAt: new Date().toISOString(),
      }),
    /Invalid homework attachment storage key/i
  );

  assert.throws(
    () =>
      applyInstituteMutation(bucket, admin, {
        mutationId: 'm-bad-id',
        type: 'UPSERT_STUDENT',
        payload: {
          id: '../escape',
          fullName: 'Bad ID',
          classId: 'cls-1',
          rollNo: '5',
        },
        queuedAt: new Date().toISOString(),
      }),
    /Invalid record ID/i
  );

  assert.throws(
    () =>
      applyInstituteMutation(bucket, admin, {
        mutationId: 'm-wrong-class-hw',
        type: 'TOGGLE_HOMEWORK_SUBMISSION',
        payload: {
          homeworkId: 'hw-c1',
          studentId: 'stu-c2',
          status: 'submitted',
        },
        queuedAt: new Date().toISOString(),
      }),
    /does not belong to this homework class/i
  );

  // 3. Full Express API test: Storage download RBAC + session token revocation on change/reset password
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-sec-rev2-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevListen = process.env.DISABLE_SERVER_LISTEN;
  const prevSessionSecret = process.env.SESSION_SECRET;

  process.env.STORE_DIR = tmpDir;
  process.env.DISABLE_FIRESTORE = 'true';
  process.env.DISABLE_R2 = 'true';
  process.env.DISABLE_SERVER_LISTEN = 'true';
  process.env.SESSION_SECRET = 'unit-test-rev2-secret-32-chars-ok';

  const { createApiApp } = await import('../server.ts');
  const app = createApiApp();
  const server = await new Promise<import('node:http').Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const addr = server.address() as import('node:net').AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    // Register institute
    const regRes = await fetch(`${base}/api/auth/register-institute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteName: 'Rev2 Security Campus',
        adminName: 'Admin One',
        email: 'admin@rev2.edu',
        emailVerificationToken: signEmailVerificationToken({
          email: 'admin@rev2.edu',
          secret: 'unit-test-session-secret-32-chars-ok',
        }),
        phone: '+923009991111',
        password: 'AdminPassword123',
      }),
    });
    assert.equal(regRes.status, 200);
    const { token: adminToken, user: adminUser } = (await regRes.json()) as {
      token: string;
      user: { instituteId: string };
    };

    // Upload real PNG for student 1, student 2, receipt, and PNG homework files for cls-1 & cls-2
    const uploadFile = async (category: string, name: string) => {
      const form = new FormData();
      form.append('category', category);
      form.append('file', new Blob([realPngHeader], { type: 'image/png' }), name);
      const up = await fetch(`${base}/api/storage/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: form,
      });
      assert.equal(up.status, 200);
      return ((await up.json()) as { key: string }).key;
    };

    const stu1PhotoKey = await uploadFile('students', 'stu1.png');
    const stu2PhotoKey = await uploadFile('students', 'stu2.png');
    const receiptKey = await uploadFile('receipts', 'fee-rcp.png');
    const hw1Key = await uploadFile('homework', 'hw1.png');
    const hw2Key = await uploadFile('homework', 'hw2.png');
    const logoKey = await uploadFile('logos', 'crest.png');

    // Sync two classes, two students, two homeworks, and enable student portal login
    const syncRes = await fetch(`${base}/api/institute/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        mutations: [
          {
            mutationId: 'r2-inst',
            type: 'UPDATE_INSTITUTE',
            payload: {
              logoKey,
              portalLoginAccess: { teacher: true, parent: false, student: true },
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-cls1',
            type: 'UPSERT_CLASS',
            payload: { id: 'cls-a', gradeLevel: 'Grade 1', section: 'A' },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-cls2',
            type: 'UPSERT_CLASS',
            payload: { id: 'cls-b', gradeLevel: 'Grade 2', section: 'A' },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-stu1',
            type: 'UPSERT_STUDENT',
            payload: {
              id: 'stu-a1',
              fullName: 'Bilal Ahmad',
              classId: 'cls-a',
              rollNo: '1',
              phone: '+923008880001',
              photoKey: stu1PhotoKey,
              loginEnabled: true,
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-stu2',
            type: 'UPSERT_STUDENT',
            payload: {
              id: 'stu-b1',
              fullName: 'Hina Tariq',
              classId: 'cls-b',
              rollNo: '1',
              phone: '+923008880002',
              photoKey: stu2PhotoKey,
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-hw1',
            type: 'UPSERT_HOMEWORK',
            payload: {
              id: 'hw-a1',
              classId: 'cls-a',
              subject: 'Math',
              title: 'Class A HW',
              attachmentKey: hw1Key,
            },
            queuedAt: new Date().toISOString(),
          },
          {
            mutationId: 'r2-hw2',
            type: 'UPSERT_HOMEWORK',
            payload: {
              id: 'hw-b1',
              classId: 'cls-b',
              subject: 'Science',
              title: 'Class B HW',
              attachmentKey: hw2Key,
            },
            queuedAt: new Date().toISOString(),
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);

    // Log in as student 1 (temp password = 101Bilal -> Grade 1, roll 01, Bilal)
    const loginRes = await fetch(`${base}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instituteId: adminUser.instituteId,
        identifier: '+923008880001',
        password: '101Bilal',
        role: 'student',
      }),
    });
    assert.equal(loginRes.status, 200);
    const { token: initialStuToken } = (await loginRes.json()) as { token: string };

    // Storage download authorization checks for student 1
    const getFile = (k: string, tok: string) =>
      fetch(`${base}/api/storage/file?key=${encodeURIComponent(k)}`, {
        headers: { Authorization: `Bearer ${tok}` },
      });

    const ownPhotoRes = await getFile(stu1PhotoKey, initialStuToken);
    assert.equal(ownPhotoRes.status, 200);
    assert.equal(ownPhotoRes.headers.get('X-Content-Type-Options'), 'nosniff');
    assert.equal(ownPhotoRes.headers.get('Content-Security-Policy'), 'sandbox');
    assert.ok((ownPhotoRes.headers.get('Content-Disposition') || '').includes('inline; filename='));

    assert.equal((await getFile(hw1Key, initialStuToken)).status, 200);
    assert.equal((await getFile(logoKey, initialStuToken)).status, 200);
    assert.equal((await getFile(stu2PhotoKey, initialStuToken)).status, 403);
    assert.equal((await getFile(hw2Key, initialStuToken)).status, 403);
    assert.equal((await getFile(receiptKey, initialStuToken)).status, 403);

    // Password change rotates session token and immediately revokes old token
    const chgRes = await fetch(`${base}/api/auth/change-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${initialStuToken}`,
      },
      body: JSON.stringify({
        currentPassword: '101Bilal',
        newPassword: 'StudentNewPassword99',
      }),
    });
    assert.equal(chgRes.status, 200);
    const chgData = (await chgRes.json()) as { token?: string };
    assert.ok(chgData.token && chgData.token !== initialStuToken);

    assert.equal(
      (await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${initialStuToken}` } })).status,
      401
    );
    const oldSess = (await (
      await fetch(`${base}/api/auth/session`, { headers: { Authorization: `Bearer ${initialStuToken}` } })
    ).json()) as { authenticated: boolean };
    assert.equal(oldSess.authenticated, false);

    assert.equal(
      (await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${chgData.token}` } })).status,
      200
    );

    // Admin temp password reset revokes the rotated student token too
    const resetRes = await fetch(`${base}/api/admin/reset-temp-password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        targetRole: 'student',
        targetId: 'stu-a1',
      }),
    });
    assert.equal(resetRes.status, 200);

    assert.equal(
      (await fetch(`${base}/api/auth/me`, { headers: { Authorization: `Bearer ${chgData.token}` } })).status,
      401
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    process.env.STORE_DIR = prevStoreDir;
    process.env.DISABLE_FIRESTORE = prevDisableFs;
    process.env.DISABLE_R2 = prevDisableR2;
    process.env.DISABLE_SERVER_LISTEN = prevListen;
    if (prevSessionSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = prevSessionSecret;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
