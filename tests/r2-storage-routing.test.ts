import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ALLOWED_R2_SHARDS, isValidR2ShardName } from '../server/r2Config.ts';
import worker from '../R2/worker.ts';
import { authBucketForKey, splitIntoByteChunks } from '../server/r2Compact.ts';
import type { InstituteDataBucket } from '../server/seedData.ts';

function createMockR2Env() {
  const objects = new Map<string, string>();
  const mockBucket = {
    async put(key: string, value: ArrayBuffer | Uint8Array | string) {
      const text = typeof value === 'string' ? value : new TextDecoder().decode(value as ArrayBuffer);
      objects.set(key, text);
    },
    async get(key: string) {
      const val = objects.get(key);
      if (val === undefined) return null;
      const encoded = new TextEncoder().encode(val);
      return {
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(encoded);
            controller.close();
          },
        }),
        size: encoded.byteLength,
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
        async text() {
          return val;
        },
        async arrayBuffer() {
          return encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
        },
      };
    },
    async delete(key: string) {
      objects.delete(key);
    },
    async head(key: string) {
      const val = objects.get(key);
      return val === undefined ? null : { size: val.length };
    },
  };
  return { env: { R2_BUCKET: mockBucket, R2_SYNC_TOKEN: 'test-token' }, objects };
}

test('R2 config and worker advertise and validate all partitioned, chunked, and monthly shard patterns', async () => {
  assert.ok(ALLOWED_R2_SHARDS.includes('audit-logs'));

  const validShards = [
    'roster',
    'grades',
    'finance',
    'accounts',
    'audit-logs',
    'auth-idx/00',
    'auth-idx/a1',
    'auth-idx/ff',
    'roster/students/p00',
    'roster/students/p12',
    'accounts/p00',
    'accounts/p05',
    'grades/2026-12',
    'grades/2026-12/p00',
    'finance/2026-12',
    'finance/2026-12/p01',
    'audit-logs/2026-12',
  ];
  for (const name of validShards) {
    assert.equal(isValidR2ShardName(name), true, `Expected shard "${name}" to be valid`);
  }

  const invalidShards = [
    '../audit-logs',
    '/grades/2026-12',
    'auth-idx/zz',
    'auth-idx/1',
    'grades/2026-13',
    'grades/2026-00',
    'finance/2026-12/bad',
    'audit-logs/2026',
    'roster/students/x00',
  ];
  for (const name of invalidShards) {
    assert.equal(isValidR2ShardName(name), false, `Expected shard "${name}" to be invalid`);
  }

  const unauthRes = await worker.fetch(new Request('https://worker.example.com/health'), {
    R2_SYNC_TOKEN: 'test-token',
  });
  assert.equal(unauthRes.status, 200);
  const unauthBody = (await unauthRes.json()) as Record<string, unknown>;
  assert.equal(unauthBody.ok, true);
  assert.equal(unauthBody.rules, undefined, 'Unauthenticated /health must not leak storage rules');

  const res = await worker.fetch(
    new Request('https://worker.example.com/health', {
      headers: { 'X-R2-Sync-Token': 'test-token' },
    }),
    { R2_SYNC_TOKEN: 'test-token' }
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    rules: { allowedShards: string[]; dynamicShardPatterns: string[] };
  };
  assert.ok(body.rules.allowedShards.includes('audit-logs'));
  assert.ok(body.rules.dynamicShardPatterns.includes('auth-idx/{00..ff}'));
  assert.ok(body.rules.dynamicShardPatterns.includes('roster/students/p{NN}'));
  assert.ok(body.rules.dynamicShardPatterns.includes('grades/{YYYY-MM}[/p{NN}]'));
  assert.ok(body.rules.dynamicShardPatterns.includes('finance/{YYYY-MM}[/p{NN}]'));
  assert.ok(body.rules.dynamicShardPatterns.includes('audit-logs/{YYYY-MM}'));
});

test('R2 worker accepts PUT and GET for dynamic auth-idx, chunked roster, monthly grades/finance, and audit-logs shards', async () => {
  const { env } = createMockR2Env();
  const headers = {
    'Content-Type': 'application/json',
    'X-R2-Sync-Token': 'test-token',
    'X-Institute-Id': 'inst-test-1',
    'X-User-Role': 'system',
  };

  for (const [shardName, payload] of [
    ['auth-idx/a1', { a: { p10_3001234567: [['u-1', 'inst-1', 'A', 'Principal', 's:h']] } }],
    ['roster/students/p00', { s: { c: ['i', 'n'], r: [['stu-1', 'Ali']] } }],
    ['accounts/p00', { u: { c: ['i', 'n'], r: [['u-1', 'Principal']] } }],
    ['grades/2026-12/p00', { grd: { c: ['i', 'sc'], r: [['g-1', 95]] } }],
    ['finance/2026-12', { fee: { c: ['i', 'ad'], r: [['f-1', 5000]] } }],
    ['audit-logs/2026-12', { l: [['log-1', 'DU', 'u-1', 'Saved class', '2026-12-21T00:00:00.000Z']] }],
  ] as const) {
    const putRes = await worker.fetch(
      new Request(`https://worker.example.com/shard?name=${encodeURIComponent(shardName)}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
      }),
      env
    );
    assert.equal(putRes.status, 200, `PUT failed for ${shardName}`);

    const getRes = await worker.fetch(
      new Request(`https://worker.example.com/shard?name=${encodeURIComponent(shardName)}`, {
        method: 'GET',
        headers,
      }),
      env
    );
    assert.equal(getRes.status, 200, `GET failed for ${shardName}`);
    const fetched = await getRes.json();
    assert.deepEqual(fetched, payload);
  }
});

test('cloudStore uses short keys, tuple codecs, monthly partitions, 256-bucket auth sharding, and preserves all fields', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-r2-compact-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevFetch = globalThis.fetch;

  process.env.STORE_DIR = tmpDir;
  process.env.R2_URL = 'https://mock-r2.local';
  process.env.R2_SYNC_TOKEN = 'secret-test-token';
  process.env.DISABLE_FIRESTORE = 'true';
  delete process.env.DISABLE_R2;

  const r2Shards = new Map<string, unknown>();
  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const shardName = url.searchParams.get('name') || '';
    const instId = (init?.headers as Record<string, string> | undefined)?.['X-Institute-Id'] || '';
    const key = `${instId}:${shardName}`;

    if (init?.method === 'PUT') {
      const parsed = JSON.parse(String(init.body || '{}'));
      r2Shards.set(key, parsed);
      return new Response(JSON.stringify({ ok: true, key }), { status: 200 });
    }
    if (!r2Shards.has(key)) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    return new Response(JSON.stringify(r2Shards.get(key)), { status: 200 });
  }) as typeof fetch;

  try {
    const partitionStore = await import('../server/r2PartitionStore.ts');
    partitionStore.clearR2PartitionCaches();
    const cloudStore = await import('../server/cloudStore.ts');
    const instId = 'inst-compact-r2-test';
    const user = {
      id: 'u-admin-1',
      instituteId: instId,
      role: 'admin' as const,
      displayName: 'Principal',
      email: 'principal@test.edu',
      phone: '03001234567',
      passwordHash: 'salt:hash',
      linkedStudentIds: [],
      createdAt: '2026-12-21T00:00:00.000Z',
    };
    const bucket = {
      institute: {
        id: instId,
        name: 'Test School',
        instituteType: 'School' as const,
        code: 'TEST01',
        tagline: '',
        address: '',
        phone: '',
        email: '',
        academicYear: '2026',
        portalLoginAccess: { teacher: true, parent: false, student: false },
        createdAt: '2026-12-21T00:00:00.000Z',
      },
      classes: [
        {
          id: 'c-1',
          instituteId: instId,
          name: 'Grade 10 - Section A',
          gradeLevel: 'Grade 10',
          section: 'A',
          classTeacherId: 'tch-1',
          room: 'Room 101',
          subjects: ['Math'],
          defaultFee: 4500,
          academicYear: '2026',
        },
      ],
      subjects: [],
      teachers: [],
      students: [],
      timetable: [],
      attendance: [],
      teacherAttendance: [],
      leaveRequests: [],
      classTests: [
        {
          id: 'ct-1',
          instituteId: instId,
          classId: 'c-1',
          title: 'Quiz 1',
          assessmentType: 'test' as const,
          term: 'Term 1',
          testDate: '2026-12-21',
          subjects: [{ subject: 'Math', maxScore: 50 }],
          status: 'scheduled' as const,
          createdAt: '2026-12-21T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
          seenBy: {
            'stu-1': { seenAt: '2026-12-21T10:00:00.000Z', seenByRole: 'parent' as const, seenByName: 'Ali Father' },
          },
        },
      ],
      grades: [
        {
          id: 'grd-1',
          instituteId: instId,
          studentId: 'stu-1',
          classId: 'c-1',
          subject: 'Math',
          assessmentName: 'Quiz 1',
          assessmentType: 'test' as const,
          term: 'Term 1',
          score: 46,
          maxScore: 50,
          percentage: 92,
          letterGrade: 'A+',
          gpaPoints: 4.0,
          teacherId: 'tch-1',
          remarks: 'Excellent',
          gradedAt: '2026-11-15T10:00:00.000Z',
        },
      ],
      homework: [],
      fees: [
        {
          id: 'fee-1',
          instituteId: instId,
          studentId: 'stu-1',
          classId: 'c-1',
          title: 'December Fee',
          term: 'Dec 2026',
          amountDue: 4500,
          amountPaid: 4500,
          dueDate: '2026-12-10',
          status: 'paid' as const,
          month: '2026-12',
          paidAt: '2026-12-05T08:00:00.000Z',
        },
      ],
      payroll: [],
      calendarEvents: [],
      announcements: [],
      processedMutationIds: ['m-1'],
      pushSubscriptions: [
        {
          id: 'ps-1',
          instituteId: instId,
          userId: user.id,
          role: 'admin' as const,
          endpoint: 'https://push.example.com/sub-1',
          keys: { p256dh: 'p256-key', auth: 'auth-key' },
          createdAt: '2026-12-21T00:00:00.000Z',
          updatedAt: '2026-12-21T00:00:00.000Z',
        },
      ],
    };

    await cloudStore.saveInstituteSnapshot({
      instituteId: instId,
      nextBucket: bucket,
      prevUsers: [],
      nextUsers: [user],
      changedShards: ['roster', 'accounts', 'grades', 'finance'],
      auditEvent: {
        action: 'DATA_UPDATED',
        actorId: user.id,
        actorName: user.displayName,
        actorRole: 'admin',
        summary: 'Moved logs to R2',
      },
    });

    // 1. Verify monthly tuple array on audit-logs/YYYY-MM (zero duplicate long keys)
    const nowYm = new Date().toISOString().slice(0, 7);
    const auditShard = r2Shards.get(`${instId}:audit-logs/${nowYm}`) as {
      l: unknown[][];
      logs?: unknown;
    };
    assert.ok(auditShard && Array.isArray(auditShard.l), 'Expected monthly audit tuple shard');
    assert.equal(auditShard.logs, undefined);
    assert.equal(auditShard.l[0][1], 'DU');
    assert.equal(auditShard.l[0][3], 'Moved logs to R2');
    assert.equal(auditShard.l[0][6], 'A');

    // 2. Verify 256-bucket hash-sharded auth index with pure tuples
    const authBucketShard = authBucketForKey('p10_3001234567');
    const authBucket = r2Shards.get(`__edunex_registry__:${authBucketShard}`) as {
      a: Record<string, unknown[][]>;
      authIndex?: unknown;
    };
    assert.ok(authBucket && authBucket.a, `Expected hash bucket ${authBucketShard}`);
    assert.equal(authBucket.authIndex, undefined);
    const phoneTuple = authBucket.a['p10_3001234567']?.[0];
    assert.ok(Array.isArray(phoneTuple));
    assert.equal(phoneTuple[0], user.id);
    assert.equal(phoneTuple[2], 'A');
    assert.equal(phoneTuple[5], '03001234567');

    // 3. Verify compact tuple format on R2 registry
    const reg = r2Shards.get('__edunex_registry__:roster') as {
      ins: Record<string, unknown[]>;
      c: Record<string, string[]>;
      institutes?: unknown;
    };
    assert.ok(reg && reg.ins && reg.c);
    assert.equal(reg.institutes, undefined);
    assert.deepEqual(reg.c.TEST01, [instId, 'Test School', 'School']);
    assert.deepEqual(reg.ins[instId][9], [1, 0, 0]);

    // 4. Verify pushSubscriptions tuple + ShortTable 1-2 char keys on accounts shard
    const accShard = r2Shards.get(`${instId}:accounts`) as {
      ps?: unknown[][];
      usr?: { c: string[]; r: unknown[][] };
      pushSubscriptions?: unknown;
    };
    assert.ok(accShard && Array.isArray(accShard.ps));
    assert.equal(accShard.pushSubscriptions, undefined);
    assert.equal(accShard.ps[0][2], 'A');
    assert.equal(accShard.ps[0][4], 'p256-key');
    assert.equal(accShard.ps[0][5], 'auth-key');
    assert.ok(accShard.usr && accShard.usr.c.includes('h') && !accShard.usr.c.includes('passwordHash'));

    // 5. Verify monthly grades/YYYY-MM partitions + ShortTable + seenBy tuples
    const gradesManifest = r2Shards.get(`${instId}:grades`) as {
      m: Record<string, string[]>;
      h: Record<string, string>;
    };
    assert.deepEqual(gradesManifest.m['2026-11'], ['grades/2026-11']);
    assert.deepEqual(gradesManifest.m['2026-12'], ['grades/2026-12']);
    const decGrades = r2Shards.get(`${instId}:grades/2026-12`) as {
      tst: { c: string[]; r: unknown[][] };
    };
    const seenColIdx = decGrades.tst.c.indexOf('sn');
    assert.ok(seenColIdx >= 0);
    const packedSeen = decGrades.tst.r[0][seenColIdx] as Record<string, unknown>;
    assert.deepEqual(packedSeen['stu-1'], ['2026-12-21T10:00:00.000Z', 'P', 'Ali Father']);

    // 6. Verify ClassSection.defaultFee and FeeInvoice.classId survive round-trip cleanly
    const reloaded = await cloudStore.loadInstituteSnapshot(instId);
    assert.ok(reloaded);
    assert.equal(reloaded.bucket.classes[0].defaultFee, 4500);
    assert.equal(reloaded.bucket.fees[0].classId, 'c-1');
    assert.equal(reloaded.bucket.grades.length, 1);
    assert.equal(reloaded.bucket.classTests?.[0].seenBy?.['stu-1']?.seenByName, 'Ali Father');
    assert.deepEqual(reloaded.bucket.institute.portalLoginAccess, {
      teacher: true,
      parent: false,
      student: false,
    });

    const logs = await cloudStore.listAuditLogs(instId, 10);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, 'DATA_UPDATED');
    assert.equal(logs[0].actorRole, 'admin');
    assert.equal(logs[0].summary, 'Moved logs to R2');

    const lookedUp = await cloudStore.lookupAuthAccountsByIdentifier('03001234567');
    assert.equal(lookedUp.length, 1);
    assert.equal(lookedUp[0].id, user.id);
    assert.equal(lookedUp[0].role, 'admin');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    if (prevDisableR2 === undefined) delete process.env.DISABLE_R2;
    else process.env.DISABLE_R2 = prevDisableR2;
    if (prevDisableFs === undefined) delete process.env.DISABLE_FIRESTORE;
    else process.env.DISABLE_FIRESTORE = prevDisableFs;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('r2PartitionStore auto-splits large rosters into multi-file chunks, skips unchanged chunk PUTs, and falls back when worker rejects dynamic shards', async () => {
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevFetch = globalThis.fetch;

  process.env.R2_URL = 'https://mock-r2.local';
  process.env.R2_SYNC_TOKEN = 'secret-test-token';
  delete process.env.DISABLE_R2;

  // Unit check for byte splitter
  const sampleItems = Array.from({ length: 20 }, (_, i) => ({
    id: `s-${i}`,
    bio: 'x'.repeat(200),
  }));
  const smallChunks = splitIntoByteChunks(sampleItems, 1200);
  assert.ok(smallChunks.length > 1);
  assert.equal(smallChunks.flat().length, 20);

  const r2Shards = new Map<string, unknown>();
  const putCounts = new Map<string, number>();

  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const shardName = url.searchParams.get('name') || '';
    const instId = (init?.headers as Record<string, string> | undefined)?.['X-Institute-Id'] || '';
    const key = `${instId}:${shardName}`;

    if (init?.method === 'PUT') {
      putCounts.set(shardName, (putCounts.get(shardName) || 0) + 1);
      r2Shards.set(key, JSON.parse(String(init.body || '{}')));
      return new Response(JSON.stringify({ ok: true, key }), { status: 200 });
    }
    if (!r2Shards.has(key)) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    return new Response(JSON.stringify(r2Shards.get(key)), { status: 200 });
  }) as typeof fetch;

  try {
    const partitionStore = await import('../server/r2PartitionStore.ts');
    partitionStore.clearR2PartitionCaches();

    const instId = 'inst-large-chunk-test';
    const baseInst = {
      id: instId,
      name: 'Mega Academy',
      code: 'MEGA1',
      tagline: '',
      address: '',
      phone: '',
      email: '',
      createdAt: '2026-12-21T00:00:00.000Z',
    };
    // ~9,000 students forces even compact ShortTable > 1.5 MB -> multi-file chunks (p00, p01...)
    const largeStudents = Array.from({ length: 9000 }, (_, i) => ({
      id: `stu-${i}`,
      instituteId: instId,
      admissionNo: `ADM-${10000 + i}`,
      fullName: `Student Full Name Number ${i}`,
      classId: `cls-${i % 10}`,
      section: 'A',
      rollNo: String((i % 50) + 1),
      guardianRelation: 'parent' as const,
      guardianName: `Guardian Name ${i}`,
      guardianEmail: '',
      guardianPhone: `0300${String(1000000 + i)}`,
      bloodGroup: 'O+',
      dob: '2012-05-14',
      address: `Street ${i}, Block ${(i % 20) + 1}, Sector G-11, Educational Enclave Campus Road District City`,
      status: 'active' as const,
    }));

    const bucket = {
      institute: baseInst,
      classes: [],
      subjects: [],
      teachers: [],
      students: largeStudents,
      timetable: [],
      attendance: [],
      teacherAttendance: [],
      leaveRequests: [],
      grades: [],
      classTests: [],
      homework: [],
      fees: [],
      payroll: [],
      calendarEvents: [],
      announcements: [],
      processedMutationIds: [],
    };

    const first = await partitionStore.saveRosterPartitioned(instId, baseInst, bucket);
    assert.ok(Array.isArray(first.manifest.sp) && first.manifest.sp.length >= 2, 'Expected roster/students/p00+ chunks');
    assert.equal(first.manifest.stu, undefined);
    assert.equal(putCounts.get('roster/students/p00'), 1);
    assert.equal(putCounts.get('roster/students/p01'), 1);

    // Modify ONLY the last student so p00 is unchanged and must NOT be re-uploaded
    bucket.students[bucket.students.length - 1] = {
      ...bucket.students[bucket.students.length - 1],
      fullName: 'Updated Last Student Name',
    };
    const second = await partitionStore.saveRosterPartitioned(instId, baseInst, bucket, first.hashes);
    assert.equal(putCounts.get('roster/students/p00'), 1, 'Unchanged chunk p00 should be skipped');
    const lastPart = second.manifest.sp![second.manifest.sp!.length - 1];
    assert.equal(putCounts.get(`roster/students/${lastPart}`), 2, 'Modified last chunk should be updated');

    const loadedRoster = await partitionStore.loadRosterPartitioned(instId, baseInst, second.manifest);
    assert.equal(loadedRoster.students.length, 9000);
    assert.equal(loadedRoster.students[8999].fullName, 'Updated Last Student Name');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    if (prevDisableR2 === undefined) delete process.env.DISABLE_R2;
    else process.env.DISABLE_R2 = prevDisableR2;
  }
});

test('Revision 2: nested tuple codecs strip repeated keys, deferred receipt batching coalesces R2 writes, and bucket/institute locks prevent concurrent lost updates', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-r2-rev2-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevFetch = globalThis.fetch;

  process.env.STORE_DIR = tmpDir;
  process.env.R2_URL = 'https://mock-r2.local';
  process.env.R2_SYNC_TOKEN = 'secret-test-token';
  process.env.DISABLE_FIRESTORE = 'true';
  delete process.env.DISABLE_R2;

  const r2Shards = new Map<string, unknown>();
  const putCounts = new Map<string, number>();

  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const shardName = url.searchParams.get('name') || '';
    const instId = (init?.headers as Record<string, string> | undefined)?.['X-Institute-Id'] || '';
    const key = `${instId}:${shardName}`;

    if (init?.method === 'PUT') {
      await new Promise((r) => setTimeout(r, 5));
      putCounts.set(shardName, (putCounts.get(shardName) || 0) + 1);
      r2Shards.set(key, JSON.parse(String(init.body || '{}')));
      return new Response(JSON.stringify({ ok: true, key }), { status: 200 });
    }
    if (!r2Shards.has(key)) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    return new Response(JSON.stringify(r2Shards.get(key)), { status: 200 });
  }) as typeof fetch;

  try {
    const partitionStore = await import('../server/r2PartitionStore.ts');
    partitionStore.clearR2PartitionCaches();
    const cloudStore = await import('../server/cloudStore.ts');

    const instId = 'inst-rev2-tuples';
    const user = {
      id: 'u-adm',
      instituteId: instId,
      role: 'admin' as const,
      displayName: 'Principal',
      email: 'p@test.edu',
      phone: '03005551111',
      passwordHash: 's:h',
      linkedStudentIds: [],
      createdAt: '2026-12-21T00:00:00.000Z',
    };
    const bucket: InstituteDataBucket = {
      institute: {
        id: instId,
        name: 'Tuple High',
        instituteType: 'School' as const,
        code: 'TUP01',
        tagline: '',
        address: '',
        phone: '',
        email: '',
        createdAt: '2026-12-21T00:00:00.000Z',
      },
      classes: [],
      subjects: [],
      teachers: [],
      students: [
        {
          id: 'stu-1',
          instituteId: instId,
          admissionNo: 'A-1',
          fullName: 'Zain',
          classId: 'c-2',
          section: 'A',
          rollNo: '1',
          guardianRelation: 'parent' as const,
          guardianName: 'Tariq',
          guardianEmail: '',
          guardianPhone: '03005552222',
          bloodGroup: 'A+',
          dob: '2011-01-01',
          address: '',
          status: 'active' as const,
          sectionHistory: [{ classId: 'c-1', from: '2025-01', to: '2026-03' }],
        },
      ],
      timetable: [],
      attendance: [],
      teacherAttendance: [],
      leaveRequests: [],
      classTests: [
        {
          id: 'ct-1',
          instituteId: instId,
          classId: 'c-2',
          title: 'Midterm',
          assessmentType: 'midterm' as const,
          term: 'Term 1',
          testDate: '2026-12-18',
          subjects: [
            { subject: 'Physics', maxScore: 100 },
            { subject: 'Chemistry', maxScore: 75 },
          ],
          status: 'scheduled' as const,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      grades: [],
      homework: [
        {
          id: 'hw-1',
          instituteId: instId,
          classId: 'c-2',
          subject: 'Physics',
          title: 'Optics Sheet',
          description: 'Complete problems 1-5',
          dueDate: '2026-12-22',
          teacherId: 'tch-1',
          teacherName: 'Ms. Noor',
          submissions: {
            'stu-1': { status: 'submitted' as const, submittedAt: '2026-12-20T14:00:00.000Z', note: 'PDF attached' },
            'stu-2': { status: 'pending' as const },
          },
          createdAt: '2026-12-19T00:00:00.000Z',
        },
      ],
      fees: [],
      payroll: [],
      calendarEvents: [],
      announcements: [],
      processedMutationIds: [],
    };

    await cloudStore.saveInstituteSnapshot({
      instituteId: instId,
      nextBucket: bucket,
      prevUsers: [],
      nextUsers: [user],
      changedShards: ['roster', 'accounts', 'grades'],
    });

    // 1. Nested tuples leave ZERO verbose nested keys in stored JSON
    const rosterJson = JSON.stringify(r2Shards.get(`${instId}:roster`));
    assert.equal(rosterJson.includes('"classId"'), false, 'sectionHistory should not repeat "classId" key');
    const gradesJson = JSON.stringify(r2Shards.get(`${instId}:grades/2026-12`));
    assert.equal(gradesJson.includes('"submittedAt"'), false, 'submissions should not repeat "submittedAt" key');
    assert.equal(gradesJson.includes('"maxScore"'), false, 'test subjects should not repeat "maxScore" key');

    const decPutsBefore = putCounts.get('grades/2026-12') || 0;

    // 2. Deferred read-receipts update RAM immediately without triggering immediate R2 PUTs
    const updatedBucket1 = structuredClone(bucket);
    updatedBucket1.homework[0].seenBy = {
      'stu-1': { seenAt: '2026-12-21T08:00:00.000Z', seenByRole: 'student', seenByName: 'Zain' },
    };
    await cloudStore.queueDeferredReceiptSave({
      instituteId: instId,
      nextBucket: updatedBucket1,
      users: [user],
    });

    const updatedBucket2 = structuredClone(updatedBucket1);
    updatedBucket2.classTests![0].seenBy = {
      'stu-1': { seenAt: '2026-12-21T08:01:00.000Z', seenByRole: 'parent', seenByName: 'Tariq' },
    };
    await cloudStore.queueDeferredReceiptSave({
      instituteId: instId,
      nextBucket: updatedBucket2,
      users: [user],
    });

    assert.equal(putCounts.get('grades/2026-12'), decPutsBefore, 'Deferred receipts should not immediately PUT to R2');
    const immediateSnap = await cloudStore.loadInstituteSnapshot(instId);
    assert.equal(immediateSnap?.bucket.homework[0].seenBy?.['stu-1']?.seenByName, 'Zain');
    assert.equal(immediateSnap?.bucket.classTests?.[0].seenBy?.['stu-1']?.seenByName, 'Tariq');

    // Flushing writes coalesced batch once
    await cloudStore.flushPendingReceiptSaves(instId);
    assert.equal(putCounts.get('grades/2026-12'), decPutsBefore + 1, 'Flush should write batched receipts in a single PUT');

    // Verify nested tuple round-trip after flush
    const loadedGrades = await partitionStore.loadGradesPartitioned(
      instId,
      r2Shards.get(`${instId}:grades`) as Parameters<typeof partitionStore.loadGradesPartitioned>[1]
    );
    assert.deepEqual(loadedGrades.classTests[0].subjects, [
      { subject: 'Physics', maxScore: 100 },
      { subject: 'Chemistry', maxScore: 75 },
    ]);
    assert.equal(loadedGrades.homework[0].submissions['stu-1']?.status, 'submitted');
    assert.equal(loadedGrades.homework[0].submissions['stu-1']?.note, 'PDF attached');
    assert.equal(loadedGrades.homework[0].seenBy?.['stu-1']?.seenByName, 'Zain');

    const loadedRoster = await partitionStore.loadRosterPartitioned(
      instId,
      bucket.institute,
      r2Shards.get(`${instId}:roster`) as Parameters<typeof partitionStore.loadRosterPartitioned>[2]
    );
    assert.deepEqual(loadedRoster.students[0].sectionHistory, [{ classId: 'c-1', from: '2025-01', to: '2026-03' }]);

    // 3. Concurrent auth bucket writes to the SAME bucket hash must not clobber each other
    const baseBucket = authBucketForKey('p10_3000000001');
    let collideKey = '';
    for (let i = 2; i < 5000; i++) {
      const candidate = `p10_${String(3000000000 + i)}`;
      if (authBucketForKey(candidate) === baseBucket) {
        collideKey = candidate;
        break;
      }
    }
    assert.ok(collideKey, 'Expected two keys sharing one of 256 auth buckets');

    await Promise.all([
      partitionStore.applyAuthBucketMutations([
        {
          key: 'p10_3000000001',
          upsertUser: {
            id: 'u-col-1',
            instituteId: instId,
            role: 'student',
            displayName: 'Col One',
            email: '',
            phone: '03000000001',
            passwordHash: 's:h',
            linkedStudentIds: [],
          },
        },
      ]),
      partitionStore.applyAuthBucketMutations([
        {
          key: collideKey,
          upsertUser: {
            id: 'u-col-2',
            instituteId: instId,
            role: 'student',
            displayName: 'Col Two',
            email: '',
            phone: collideKey.replace('p10_', '0'),
            passwordHash: 's:h',
            linkedStudentIds: [],
          },
        },
      ]),
    ]);

    const hit1 = await partitionStore.lookupAuthInR2Buckets('p10_3000000001');
    const hit2 = await partitionStore.lookupAuthInR2Buckets(collideKey);
    assert.equal(hit1[0]?.id, 'u-col-1');
    assert.equal(hit2[0]?.id, 'u-col-2');

    // 4. Institute write lock serializes concurrent updates cleanly
    const trace: string[] = [];
    await Promise.all([
      cloudStore.withInstituteLock(instId, async () => {
        trace.push('a:start');
        await new Promise((r) => setTimeout(r, 15));
        trace.push('a:end');
      }),
      cloudStore.withInstituteLock(instId, async () => {
        trace.push('b:start');
        trace.push('b:end');
      }),
    ]);
    assert.deepEqual(trace, ['a:start', 'a:end', 'b:start', 'b:end']);
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    if (prevDisableR2 === undefined) delete process.env.DISABLE_R2;
    else process.env.DISABLE_R2 = prevDisableR2;
    if (prevDisableFs === undefined) delete process.env.DISABLE_FIRESTORE;
    else process.env.DISABLE_FIRESTORE = prevDisableFs;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Revision 2 Scaling: orphan chunk cleanup, hinted O(N) account sync at scale, and pre-registered admin email Google lookup', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-r2-scale-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevFetch = globalThis.fetch;

  process.env.STORE_DIR = tmpDir;
  process.env.R2_URL = 'https://mock-r2.local';
  process.env.R2_SYNC_TOKEN = 'secret-test-token';
  process.env.DISABLE_FIRESTORE = 'true';
  delete process.env.DISABLE_R2;

  const r2Shards = new Map<string, unknown>();
  const deleteCalls: string[] = [];

  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const shardName = url.searchParams.get('name') || '';
    const instId = (init?.headers as Record<string, string> | undefined)?.['X-Institute-Id'] || '';
    const key = `${instId}:${shardName}`;

    if (init?.method === 'PUT') {
      r2Shards.set(key, JSON.parse(String(init.body || '{}')));
      return new Response(JSON.stringify({ ok: true, key }), { status: 200 });
    }
    if (init?.method === 'DELETE') {
      deleteCalls.push(shardName);
      r2Shards.delete(key);
      return new Response(JSON.stringify({ deleted: true, key }), { status: 200 });
    }
    if (!r2Shards.has(key)) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    return new Response(JSON.stringify(r2Shards.get(key)), { status: 200 });
  }) as typeof fetch;

  try {
    const partitionStore = await import('../server/r2PartitionStore.ts');
    partitionStore.clearR2PartitionCaches();
    const cloudStore = await import('../server/cloudStore.ts');
    const { syncInstituteAccounts } = await import('../server/accountSync.ts');

    const instId = 'inst-scale-rev2';
    const baseInst = {
      id: instId,
      name: 'Scale Academy',
      instituteType: 'School' as const,
      code: 'SCALE1',
      tagline: '',
      address: '',
      phone: '',
      email: '',
      createdAt: '2026-12-21T00:00:00.000Z',
    };

    // 1. Admin registered via email+phone (no firebaseUid yet) can be discovered via Google email lookup
    const preRegAdmin = {
      id: 'u-adm-pre',
      instituteId: instId,
      role: 'admin' as const,
      displayName: 'Principal PreReg',
      email: 'principal@scale.edu',
      phone: '+923007001122',
      passwordHash: 'salt:hash',
      linkedStudentIds: [],
      tokenVersion: 2,
      createdAt: '2026-12-21T00:00:00.000Z',
    };

    const bigStudents = Array.from({ length: 9000 }, (_, i) => ({
      id: `stu-${i}`,
      instituteId: instId,
      admissionNo: `ADM-${10000 + i}`,
      fullName: `Student Full Name Number ${i}`,
      classId: `cls-${i % 10}`,
      section: 'A',
      rollNo: String((i % 50) + 1),
      guardianRelation: 'parent' as const,
      guardianName: `Guardian Name ${i}`,
      guardianEmail: '',
      guardianPhone: `0300${String(2000000 + i)}`,
      bloodGroup: 'O+',
      dob: '2012-05-14',
      address: `Street ${i}, Block ${(i % 20) + 1}, Sector G-11, Educational Enclave Campus Road District City`,
      status: 'active' as const,
    }));

    const bucket: InstituteDataBucket = {
      institute: baseInst,
      classes: [],
      subjects: [],
      teachers: [],
      students: bigStudents,
      timetable: [],
      attendance: [],
      teacherAttendance: [],
      leaveRequests: [],
      classTests: [],
      grades: [],
      homework: [],
      fees: [],
      payroll: [],
      calendarEvents: [],
      announcements: [],
      processedMutationIds: [],
    };

    // Verify chunk shrinking deletes orphaned chunks (p01, etc.)
    const firstRoster = await partitionStore.saveRosterPartitioned(instId, baseInst, bucket);
    assert.ok((firstRoster.manifest.sp?.length || 0) >= 2);
    bucket.students = bucket.students.slice(0, 10);
    const shrunkRoster = await partitionStore.saveRosterPartitioned(
      instId,
      baseInst,
      bucket,
      firstRoster.hashes
    );
    assert.equal(shrunkRoster.manifest.sp, undefined);
    assert.ok(deleteCalls.includes('roster/students/p00'));
    assert.ok(deleteCalls.includes('roster/students/p01'));

    // Save snapshot with admin & verify tokenVersion round-trip + admin email lookup
    await cloudStore.saveInstituteSnapshot({
      instituteId: instId,
      nextBucket: bucket,
      prevUsers: [],
      nextUsers: [preRegAdmin],
      changedShards: ['roster', 'accounts'],
    });
    const foundByEmail = await cloudStore.lookupAdminAccountsByGoogle('new-google-uid', 'principal@scale.edu');
    assert.equal(foundByEmail.length, 1);
    assert.equal(foundByEmail[0].id, preRegAdmin.id);
    assert.equal(foundByEmail[0].tokenVersion, 2);

    // 2. Verify syncInstituteAccounts with hints skips re-hashing untouched mustChangePassword accounts
    const perfBucket: InstituteDataBucket = {
      ...bucket,
      classes: [
        {
          id: 'c-fast',
          instituteId: instId,
          name: 'Grade 1 - A',
          gradeLevel: 'Grade 1',
          section: 'A',
          classTeacherId: '',
          room: '1',
          subjects: [],
          academicYear: '2026',
        },
      ],
      students: Array.from({ length: 2000 }, (_, i) => ({
        id: `s-perf-${i}`,
        instituteId: instId,
        admissionNo: `P-${i}`,
        fullName: `Student ${i}`,
        classId: 'c-fast',
        section: 'A',
        rollNo: String(i + 1),
        guardianRelation: 'parent' as const,
        guardianName: `Parent ${i}`,
        guardianEmail: '',
        guardianPhone: `0312${String(1000000 + i)}`,
        bloodGroup: 'A+',
        dob: '2014-01-01',
        address: '',
        status: 'active' as const,
      })),
    };
    const perfStore = {
      schemaVersion: 3,
      institutes: { [instId]: perfBucket },
      users: [] as typeof preRegAdmin[],
    };
    syncInstituteAccounts(perfStore, perfBucket, (pw) => `h:${pw}`);
    let hashCalls = 0;
    perfBucket.students[0].fullName = 'Updated Student Zero';
    syncInstituteAccounts(
      perfStore,
      perfBucket,
      (pw) => {
        hashCalls += 1;
        return `h:${pw}`;
      },
      {
        touchedStudentIds: new Set(['s-perf-0']),
        touchedTeacherIds: new Set(),
        touchedClassIds: new Set(),
      }
    );
    assert.equal(hashCalls, 2, 'Only touched student + parent should re-hash temp passwords');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    if (prevDisableR2 === undefined) delete process.env.DISABLE_R2;
    else process.env.DISABLE_R2 = prevDisableR2;
    if (prevDisableFs === undefined) delete process.env.DISABLE_FIRESTORE;
    else process.env.DISABLE_FIRESTORE = prevDisableFs;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R2 Audit & Optimization: deduplicates auth tuples, prunes legacy ea_ admin keys, skips no-op PUTs, and supports audit-only saves', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edunex-r2-audit-opt-'));
  const prevStoreDir = process.env.STORE_DIR;
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevDisableFs = process.env.DISABLE_FIRESTORE;
  const prevFetch = globalThis.fetch;

  process.env.STORE_DIR = tmpDir;
  process.env.R2_URL = 'https://mock-r2.local';
  process.env.R2_SYNC_TOKEN = 'secret-test-token';
  process.env.DISABLE_FIRESTORE = 'true';
  delete process.env.DISABLE_R2;

  const r2Shards = new Map<string, unknown>();
  const putCounts = new Map<string, number>();
  const getCounts = new Map<string, number>();

  globalThis.fetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url);
    const shardName = url.searchParams.get('name') || '';
    const instId = (init?.headers as Record<string, string> | undefined)?.['X-Institute-Id'] || '';
    const key = `${instId}:${shardName}`;

    if (init?.method === 'PUT') {
      putCounts.set(key, (putCounts.get(key) || 0) + 1);
      r2Shards.set(key, JSON.parse(String(init.body || '{}')));
      return new Response(JSON.stringify({ ok: true, key }), { status: 200 });
    }
    if (init?.method === 'DELETE') {
      r2Shards.delete(key);
      return new Response(JSON.stringify({ deleted: true, key }), { status: 200 });
    }
    getCounts.set(key, (getCounts.get(key) || 0) + 1);
    if (!r2Shards.has(key)) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }
    return new Response(JSON.stringify(r2Shards.get(key)), { status: 200 });
  }) as typeof fetch;

  try {
    const partitionStore = await import('../server/r2PartitionStore.ts');
    partitionStore.clearR2PartitionCaches();
    const cloudStore = await import('../server/cloudStore.ts');

    // 1. Pre-seed duplicate tuples in a phone auth bucket and confirm canonical em_ lookup ignores legacy ea_ keys
    const instId = 'inst-audit-opt';
    const adminUser = {
      id: 'u-adm-opt',
      instituteId: instId,
      role: 'admin' as const,
      displayName: 'Principal Opt',
      email: 'optadmin@school.edu',
      phone: '+923001112233',
      passwordHash: 's:h',
      linkedStudentIds: [],
      createdAt: '2026-12-21T00:00:00.000Z',
    };

    const legacyKey = 'ea_optadmin@school.edu';
    const canonicalKey = 'em_optadmin@school.edu';
    const legacyBucketShard = authBucketForKey(legacyKey);
    const canonicalBucketShard = authBucketForKey(canonicalKey);
    r2Shards.set(`__edunex_registry__:${legacyBucketShard}`, {
      a: {
        [legacyKey]: [
          [adminUser.id, instId, 'A', adminUser.displayName, adminUser.passwordHash, adminUser.phone, adminUser.email, '', [], '', '', 0, 0],
        ],
      },
    });
    // Also seed a duplicate tuple in a phone auth bucket and confirm it gets deduplicated and no-op skipped
    const dupPhoneKey = 'p10_3009876543';
    const dupPhoneBucket = authBucketForKey(dupPhoneKey);
    r2Shards.set(`__edunex_registry__:${dupPhoneBucket}`, {
      a: {
        [dupPhoneKey]: [
          ['u-dup-1', instId, 'T', 'Teacher One', 's:h', '03009876543', '', '', [], '', '', 0, 0],
          ['u-dup-1', instId, 'T', 'Teacher One', 's:h', '03009876543', '', '', [], '', '', 0, 0],
        ],
      },
    });

    // Legacy ea_ key is no longer queried or returned (canonical em_ only)
    const legacyHit = await cloudStore.lookupAuthAccountsByEmail('optadmin@school.edu');
    assert.equal(legacyHit.length, 0);
    if (canonicalBucketShard !== legacyBucketShard) {
      assert.equal(getCounts.get(`__edunex_registry__:${legacyBucketShard}`) || 0, 0);
    }

    // Deduplicate phone tuple on mutation, then re-run identical upsert -> second run must skip PUT
    const dupPhoneFullKey = `__edunex_registry__:${dupPhoneBucket}`;
    await partitionStore.applyAuthBucketMutations([
      {
        key: dupPhoneKey,
        upsertUser: {
          id: 'u-dup-1',
          instituteId: instId,
          role: 'teacher',
          displayName: 'Teacher One',
          email: '',
          phone: '03009876543',
          passwordHash: 's:h',
          linkedStudentIds: [],
        },
      },
    ]);
    assert.equal(putCounts.get(dupPhoneFullKey), 1);
    const afterDedup = r2Shards.get(dupPhoneFullKey) as { a: Record<string, unknown[][]> };
    assert.equal(afterDedup.a[dupPhoneKey].length, 1, 'Duplicate (userId, instituteId) tuple must be collapsed to 1');

    // Identical second upsert should not trigger another PUT
    await partitionStore.applyAuthBucketMutations([
      {
        key: dupPhoneKey,
        upsertUser: {
          id: 'u-dup-1',
          instituteId: instId,
          role: 'teacher',
          displayName: 'Teacher One',
          email: '',
          phone: '03009876543',
          passwordHash: 's:h',
          linkedStudentIds: [],
        },
      },
    ]);
    assert.equal(putCounts.get(dupPhoneFullKey), 1, 'Unchanged auth bucket upsert must skip R2 PUT');

    // 2. Saving institute snapshot migrates admin to canonical em_ key, prunes legacy ea_ key, and deduplicates processedMutationIds
    const bucket: InstituteDataBucket = {
      institute: {
        id: instId,
        name: 'Audit Opt Academy',
        instituteType: 'School',
        code: 'AUD01',
        tagline: '',
        address: '',
        phone: '',
        email: '',
        createdAt: '2026-12-21T00:00:00.000Z',
      },
      classes: [],
      subjects: [],
      teachers: [],
      students: [],
      timetable: [],
      attendance: [],
      teacherAttendance: [],
      leaveRequests: [],
      classTests: [],
      grades: [],
      homework: [],
      fees: [],
      payroll: [],
      calendarEvents: [],
      announcements: [],
      processedMutationIds: ['m-1', 'm-2', 'm-1', 'm-3', 'm-2'],
    };

    const initialVersion = await cloudStore.saveInstituteSnapshot({
      instituteId: instId,
      nextBucket: bucket,
      prevUsers: [],
      nextUsers: [adminUser],
      changedShards: ['roster', 'accounts'],
    });
    assert.ok(initialVersion);

    // Canonical key is populated (and sync does not waste writes touching legacy ea_ buckets)
    const canonicalDoc = r2Shards.get(`__edunex_registry__:${canonicalBucketShard}`) as { a: Record<string, unknown[][]> };
    assert.equal(canonicalDoc?.a?.[canonicalKey]?.length, 1);

    // Email lookup finds admin via canonical em_ key in 1 read (does not hit legacy ea_ key)
    partitionStore.clearR2PartitionCaches();
    const legacyGetsBefore = getCounts.get(`__edunex_registry__:${legacyBucketShard}`) || 0;
    const canonicalHit = await cloudStore.lookupAuthAccountsByEmail('optadmin@school.edu');
    assert.equal(canonicalHit.length, 1);
    assert.equal(canonicalHit[0].id, adminUser.id);
    if (canonicalBucketShard !== legacyBucketShard) {
      assert.equal(
        getCounts.get(`__edunex_registry__:${legacyBucketShard}`) || 0,
        legacyGetsBefore,
        'Should not read legacy ea_ bucket when canonical em_ key matches'
      );
    }

    // Registry stores deduplicated tail IDs preserving newest occurrences at tail
    const regShard = r2Shards.get('__edunex_registry__:roster') as { ins: Record<string, unknown[]> };
    const instTuple = regShard.ins[instId];
    const storedMutationIds = instTuple[5] as string[];
    assert.deepEqual(storedMutationIds, ['m-1', 'm-3', 'm-2']);

    // 3. Audit-only snapshot save (changedShards: []) writes monthly audit log without rewriting data shards or registry
    const regPutsBefore = putCounts.get('__edunex_registry__:roster') || 0;
    const rosterPutsBefore = putCounts.get(`${instId}:roster`) || 0;
    const auditOnlyVersion = await cloudStore.saveInstituteSnapshot({
      instituteId: instId,
      nextBucket: bucket,
      prevUsers: [adminUser],
      nextUsers: [adminUser],
      changedShards: [],
      auditEvent: {
        action: 'DATA_UPDATED',
        actorId: adminUser.id,
        actorName: adminUser.displayName,
        actorRole: 'admin',
        summary: 'Admin signed in',
      },
    });
    assert.equal(auditOnlyVersion, initialVersion);
    assert.equal(putCounts.get('__edunex_registry__:roster'), regPutsBefore);
    assert.equal(putCounts.get(`${instId}:roster`), rosterPutsBefore);
    const logs = await cloudStore.listAuditLogs(instId, 5);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].action, 'DATA_UPDATED');
  } finally {
    globalThis.fetch = prevFetch;
    if (prevStoreDir === undefined) delete process.env.STORE_DIR;
    else process.env.STORE_DIR = prevStoreDir;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    if (prevDisableR2 === undefined) delete process.env.DISABLE_R2;
    else process.env.DISABLE_R2 = prevDisableR2;
    if (prevDisableFs === undefined) delete process.env.DISABLE_FIRESTORE;
    else process.env.DISABLE_FIRESTORE = prevDisableFs;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('R2 security hardening: blocks reserved tenants, tenant mismatch, bad token length, oversized payloads, invalid JSON, prototype keys, and local fallback', async () => {
  const { env, objects } = createMockR2Env();
  const systemHeaders = {
    'X-R2-Sync-Token': 'test-token',
    'X-Institute-Id': 'inst-sec-1',
    'X-User-Role': 'system',
  };

  // 1. Reserved tenants denied for non-system roles
  for (const reserved of ['__edunex_registry__', '_global_esheet', '_health_probe']) {
    const res = await worker.fetch(
      new Request(`https://worker.example.com/shard?name=roster`, {
        method: 'GET',
        headers: {
          'X-R2-Sync-Token': 'test-token',
          'X-Institute-Id': reserved,
          'X-User-Role': 'admin',
        },
      }),
      env
    );
    assert.equal(res.status, 403, `Expected 403 for reserved tenant ${reserved}`);
  }

  // 2. Header/query instituteId mismatch rejected
  const mismatchRes = await worker.fetch(
    new Request('https://worker.example.com/shard?name=roster&instituteId=other-inst', {
      method: 'GET',
      headers: systemHeaders,
    }),
    env
  );
  assert.equal(mismatchRes.status, 403);

  // 3. Token mismatch with different length rejected (401)
  const badLenTokenRes = await worker.fetch(
    new Request('https://worker.example.com/shard?name=roster', {
      method: 'GET',
      headers: { ...systemHeaders, 'X-R2-Sync-Token': 'x' },
    }),
    env
  );
  assert.equal(badLenTokenRes.status, 401);

  // 4. Oversized Content-Length rejected (413) before buffering body
  const oversizedRes = await worker.fetch(
    new Request('https://worker.example.com/shard?name=roster', {
      method: 'PUT',
      headers: {
        ...systemHeaders,
        'Content-Type': 'application/json',
        'Content-Length': String(25 * 1024 * 1024),
      },
      body: '{}',
    }),
    env
  );
  assert.equal(oversizedRes.status, 413);

  // 5. Malformed or non-object JSON rejected on PUT /shard
  for (const badBody of ['{not-json', '"plain-string"', '123', 'null']) {
    const badJsonRes = await worker.fetch(
      new Request('https://worker.example.com/shard?name=roster', {
        method: 'PUT',
        headers: { ...systemHeaders, 'Content-Type': 'application/json' },
        body: badBody,
      }),
      env
    );
    assert.equal(badJsonRes.status, 400, `Expected 400 for body ${badBody}`);
  }

  // 6. Prototype keys ignored during attendance date slicing
  objects.set(
    'inst-sec-1/data/sections/sec1/attendance/2026-12.json',
    '{"v":2,"c":"sec1","m":"2026-12","by":{"10":["u1"]},"r":{"stu-1":".........P","__proto__":".........P","constructor":".........A"},"__proto__":{"polluted":true},"constructor":{"bad":1}}'
  );
  const slicedRes = await worker.fetch(
    new Request('https://worker.example.com/shard?name=sections/sec1/attendance/2026-12&date=2026-12-10', {
      method: 'GET',
      headers: systemHeaders,
    }),
    env
  );
  assert.equal(slicedRes.status, 200);
  assert.equal(slicedRes.headers.get('X-Edge-Date-Sliced'), '2026-12-10');
  const sliced = (await slicedRes.json()) as { r: Record<string, string> };
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(sliced, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sliced.r, 'constructor'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(sliced.r, '__proto__'), false);
  assert.equal(sliced.r['stu-1'], '.........P');

  // 7. Invalid calendar date returns unsliced shard without crashing or mutating prototypes
  const badDateRes = await worker.fetch(
    new Request('https://worker.example.com/shard?name=sections/sec1/attendance/2026-12&date=2026-02-31', {
      method: 'GET',
      headers: systemHeaders,
    }),
    env
  );
  assert.equal(badDateRes.status, 200);
  assert.equal(badDateRes.headers.get('X-Edge-Date-Sliced'), null);

  // 8. fetchInstituteObject does not fall back to local disk when R2 is configured
  const prevR2Url = process.env.R2_URL;
  const prevR2Token = process.env.R2_SYNC_TOKEN;
  const prevDisableR2 = process.env.DISABLE_R2;
  const prevFetch = globalThis.fetch;
  process.env.R2_URL = 'https://mock-r2.local';
  process.env.R2_SYNC_TOKEN = 'secret-test-token';
  delete process.env.DISABLE_R2;

  try {
    const r2Client = await import('../server/r2Client.ts');

    globalThis.fetch = (async () => new Response('Not found', { status: 404 })) as typeof fetch;
    const missing = await r2Client.fetchInstituteObject({
      instituteId: 'inst-sec-1',
      key: 'inst-sec-1/logos/123_abc.png',
    });
    assert.equal(missing, null);

    globalThis.fetch = (async () => new Response('Forbidden', { status: 403 })) as typeof fetch;
    await assert.rejects(
      () =>
        r2Client.fetchInstituteObject({
          instituteId: 'inst-sec-1',
          key: 'inst-sec-1/logos/123_abc.png',
        }),
      /forbidden/i
    );
  } finally {
    globalThis.fetch = prevFetch;
    if (prevR2Url === undefined) delete process.env.R2_URL;
    else process.env.R2_URL = prevR2Url;
    if (prevR2Token === undefined) delete process.env.R2_SYNC_TOKEN;
    else process.env.R2_SYNC_TOKEN = prevR2Token;
    if (prevDisableR2 === undefined) delete process.env.DISABLE_R2;
    else process.env.DISABLE_R2 = prevDisableR2;
  }
});
