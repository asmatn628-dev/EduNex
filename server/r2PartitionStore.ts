import { deleteInstituteShard, fetchInstituteShard, putInstituteShard } from './r2Client.ts';
import { getR2Config, type R2ShardName } from './r2Config.ts';
import type {
  Announcement,
  CalendarEvent,
  ClassSection,
  ClassTest,
  FeeInvoice,
  GradeRecord,
  HomeworkAssignment,
  Institute,
  PayrollRecord,
  SeenReceipt,
  StudentRecord,
  SubjectRecord,
  TeacherProfile,
  TimetableSlot,
} from '../src/types/school.ts';
import { compactRecord } from '../src/utils/compact.ts';
import {
  type AuditActionName,
  type AuditTuple,
  type AuthTuple,
  authBucketForKey,
  CODE_TO_ROLE,
  extractYearMonth,
  formatChunkPart,
  groupByMonth,
  hashJsonFast,
  packAuditTuple,
  packAuthTuple,
  packPushTuple,
  packSectionHistory,
  packSeenMap,
  packShortTable,
  packSubmissionsMap,
  packTestSubjects,
  type PushTuple,
  R2_CHUNK_TARGET_BYTES,
  R2_MAX_AUDIT_PER_MONTH,
  R2_MAX_PUSH_SUBS,
  ROLE_TO_CODE,
  type ShortTable,
  SPEC_ANNOUNCEMENT,
  SPEC_CLASS,
  SPEC_CLASS_TEST,
  SPEC_EVENT,
  SPEC_FEE,
  SPEC_GRADE,
  SPEC_HOMEWORK,
  SPEC_PAYROLL,
  SPEC_STUDENT,
  SPEC_SUBJECT,
  SPEC_TEACHER,
  SPEC_TIMETABLE,
  SPEC_USER,
  splitShortTableIntoChunks,
  unpackAuditTuple,
  unpackAuthTuple,
  unpackPushTuple,
  unpackSectionHistory,
  unpackSeenMap,
  unpackShortTable,
  unpackSubmissionsMap,
  unpackTestSubjects,
} from './r2Compact.ts';
import type { InstituteDataBucket, StoredPushSubscription, StoredUser } from './seedData.ts';

export const R2_REGISTRY_TENANT = '__edunex_registry__';
const WORKER_UNSUPPORTED_COOLDOWN_MS = 5 * 60_000;

let dynamicWorkerUnsupportedUntil = 0;

function isInvalidShardNameError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /invalid shard name/i.test(msg);
}

export function isNewDynamicShardUnsupported(): boolean {
  return Date.now() < dynamicWorkerUnsupportedUntil;
}

export function assertR2ShardSizeLimit(instituteId: string, shardName: R2ShardName, data: unknown): number {
  const maxBytes = getR2Config().maxShardSizeBytes;
  const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8');
  if (bytes > maxBytes) {
    throw new Error(
      `R2 shard "${instituteId}/${shardName}" is ${(bytes / (1024 * 1024)).toFixed(2)} MB (limit ${(maxBytes / (1024 * 1024)).toFixed(0)} MB).`
    );
  }
  if (bytes > maxBytes * 0.8) {
    console.warn(
      `[r2PartitionStore] Shard "${instituteId}/${shardName}" at ${Math.round((bytes / maxBytes) * 100)}% of limit (${(bytes / (1024 * 1024)).toFixed(2)} MB).`
    );
  }
  return bytes;
}

async function putCheckedShard(instituteId: string, shardName: R2ShardName, data: unknown): Promise<void> {
  assertR2ShardSizeLimit(instituteId, shardName, data);
  const res = await putInstituteShard({ instituteId, shardName, data });
  if (!res.storedInR2) {
    throw new Error(`R2 is not configured for ${instituteId}/${shardName}`);
  }
}

async function tryPutDynamicShard(
  instituteId: string,
  shardName: R2ShardName,
  data: unknown
): Promise<boolean> {
  if (isNewDynamicShardUnsupported()) return false;
  try {
    await putCheckedShard(instituteId, shardName, data);
    return true;
  } catch (err) {
    if (isInvalidShardNameError(err)) {
      dynamicWorkerUnsupportedUntil = Date.now() + WORKER_UNSUPPORTED_COOLDOWN_MS;
      return false;
    }
    throw err;
  }
}

async function tryFetchDynamicShard<T>(instituteId: string, shardName: R2ShardName): Promise<T | null> {
  if (isNewDynamicShardUnsupported()) return null;
  try {
    return await fetchInstituteShard<T>({ instituteId, shardName });
  } catch (err) {
    if (isInvalidShardNameError(err)) {
      dynamicWorkerUnsupportedUntil = Date.now() + WORKER_UNSUPPORTED_COOLDOWN_MS;
      return null;
    }
    throw err;
  }
}

async function tryDeleteDynamicShard(instituteId: string, shardName: R2ShardName): Promise<void> {
  if (isNewDynamicShardUnsupported() || !getR2Config().isConfigured) return;
  try {
    await deleteInstituteShard({ instituteId, shardName });
  } catch {
    // Best-effort cleanup of superseded dynamic chunks
  }
}

function byteSize(obj: unknown): number {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

const R2_MAX_CONCURRENCY = 8;

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

function createKeyedMutex() {
  const chains = new Map<string, Promise<unknown>>();
  return async function withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = chains.get(key) || Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    const tail = run.catch(() => undefined);
    chains.set(key, tail);
    try {
      return await run;
    } finally {
      if (chains.get(key) === tail) {
        chains.delete(key);
      }
    }
  };
}

const withAuditMonthLock = createKeyedMutex();
const withAuthBucketLock = createKeyedMutex();

// ── Shared inline / chunked serializer helpers ───────────────────────────────────
function packUsersTable(users: StoredUser[]): ShortTable | undefined {
  const normalized = users.map((u) => ({
    ...u,
    role: ROLE_TO_CODE[u.role] || 'S',
    mustChangePassword: u.mustChangePassword ? 1 : undefined,
    tokenVersion: typeof u.tokenVersion === 'number' && u.tokenVersion > 0 ? u.tokenVersion : undefined,
  }));
  return packShortTable(normalized, SPEC_USER);
}

function unpackUsersTable(instituteId: string, tbl: ShortTable | undefined | null): StoredUser[] {
  return unpackShortTable<Record<string, unknown>>(tbl, SPEC_USER).map((u) => ({
    id: String(u.id || ''),
    instituteId,
    displayName: String(u.displayName || ''),
    ...(u.title ? { title: String(u.title) } : {}),
    email: String(u.email || ''),
    ...(u.phone ? { phone: String(u.phone) } : {}),
    passwordHash: String(u.passwordHash || ''),
    role: CODE_TO_ROLE[String(u.role || 'S')] || 'student',
    linkedStudentIds: Array.isArray(u.linkedStudentIds) ? (u.linkedStudentIds as string[]) : [],
    ...(u.teacherId ? { teacherId: String(u.teacherId) } : {}),
    ...(u.studentId ? { studentId: String(u.studentId) } : {}),
    ...(u.avatarUrl ? { avatarUrl: String(u.avatarUrl) } : {}),
    ...(u.firebaseUid ? { firebaseUid: String(u.firebaseUid) } : {}),
    ...(u.mustChangePassword ? { mustChangePassword: true } : {}),
    ...(typeof u.tokenVersion === 'number' && u.tokenVersion > 0 ? { tokenVersion: u.tokenVersion } : {}),
    createdAt: String(u.createdAt || ''),
  }));
}

function packClassTestsTable(tests: ClassTest[]): ShortTable | undefined {
  if (!tests.length) return undefined;
  const compact = tests.map((t) => ({
    ...t,
    subjects: packTestSubjects(t.subjects) as unknown as ClassTest['subjects'],
    seenBy: packSeenMap(t.seenBy) as unknown as ClassTest['seenBy'],
  }));
  return packShortTable(compact, SPEC_CLASS_TEST);
}

function unpackClassTestsTable(instituteId: string, tbl: ShortTable | undefined | null): ClassTest[] {
  return unpackShortTable<ClassTest>(tbl, SPEC_CLASS_TEST, {
    instituteId,
    subjects: [],
    status: 'scheduled',
  }).map((t) => {
    const subjects = unpackTestSubjects(t.subjects);
    const seenBy = unpackSeenMap(t.seenBy);
    if (seenBy) return { ...t, subjects, seenBy };
    if ('seenBy' in t) {
      const rest = { ...t, subjects };
      delete rest.seenBy;
      return rest;
    }
    return { ...t, subjects };
  });
}

function packHomeworkTable(items: HomeworkAssignment[]): ShortTable | undefined {
  if (!items.length) return undefined;
  const compact = items.map((h) => ({
    ...h,
    submissions: packSubmissionsMap(h.submissions) as unknown as HomeworkAssignment['submissions'],
    seenBy: packSeenMap(h.seenBy) as unknown as HomeworkAssignment['seenBy'],
  }));
  return packShortTable(compact, SPEC_HOMEWORK);
}

function unpackHomeworkTable(instituteId: string, tbl: ShortTable | undefined | null): HomeworkAssignment[] {
  return unpackShortTable<HomeworkAssignment>(tbl, SPEC_HOMEWORK, {
    instituteId,
    description: '',
    submissions: {},
  }).map((h) => {
    const submissions = unpackSubmissionsMap(h.submissions);
    const seenBy = unpackSeenMap(h.seenBy);
    if (seenBy) return { ...h, submissions, seenBy };
    if ('seenBy' in h) {
      const rest = { ...h, submissions };
      delete rest.seenBy;
      return rest;
    }
    return { ...h, submissions };
  });
}

// ── 1. ROSTER (inline if <1.5 MB; auto-chunked roster/students/pNN otherwise) ────
export interface RosterManifest {
  i: Institute;
  cls?: ShortTable;
  sub?: ShortTable;
  tch?: ShortTable;
  tt?: ShortTable;
  stu?: ShortTable; // inline students when small
  sp?: string[]; // chunk names ['p00', 'p01', ...] when chunked
  sh?: Record<string, string>; // chunk hashes to skip unchanged writes
}

interface StudentChunkDoc {
  s: ShortTable;
}

export async function saveRosterPartitioned(
  instituteId: string,
  institute: Institute,
  bucket: InstituteDataBucket,
  prevHashes?: Record<string, string>
): Promise<{ manifest: RosterManifest; hashes: Record<string, string> }> {
  const manifest: RosterManifest = {
    i: compactRecord(institute as unknown as Record<string, unknown>) as unknown as Institute,
  };
  const cls = packShortTable(bucket.classes, SPEC_CLASS);
  const sub = packShortTable(bucket.subjects || [], SPEC_SUBJECT);
  const tch = packShortTable(bucket.teachers, SPEC_TEACHER);
  const tt = packShortTable(bucket.timetable || [], SPEC_TIMETABLE);
  if (cls) manifest.cls = cls;
  if (sub) manifest.sub = sub;
  if (tch) manifest.tch = tch;
  if (tt) manifest.tt = tt;

  const packedStudents = bucket.students.map((s) =>
    s.sectionHistory?.length
      ? ({
          ...s,
          sectionHistory: packSectionHistory(s.sectionHistory) as unknown as StudentRecord['sectionHistory'],
        } satisfies StudentRecord)
      : s
  );

  const hashes: Record<string, string> = {};
  const inlineStu = packShortTable(packedStudents, SPEC_STUDENT);

  if (inlineStu && byteSize(inlineStu) > R2_CHUNK_TARGET_BYTES && !isNewDynamicShardUnsupported()) {
    const tableChunks = splitShortTableIntoChunks(inlineStu, R2_CHUNK_TARGET_BYTES);
    const partNames: string[] = [];
    const pendingWrites: Array<{ part: string; doc: StudentChunkDoc }> = [];

    for (let idx = 0; idx < tableChunks.length; idx++) {
      const part = formatChunkPart(idx);
      partNames.push(part);
      const doc: StudentChunkDoc = { s: tableChunks[idx] };
      const h = hashJsonFast(doc);
      hashes[part] = h;
      if (prevHashes?.[part] !== h) {
        pendingWrites.push({ part, doc });
      }
    }
    let allChunkedOk = true;
    await mapWithConcurrency(pendingWrites, R2_MAX_CONCURRENCY, async ({ part, doc }) => {
      const ok = await tryPutDynamicShard(instituteId, `roster/students/${part}` as R2ShardName, doc);
      if (!ok) allChunkedOk = false;
    });
    if (allChunkedOk) {
      manifest.sp = partNames;
      manifest.sh = hashes;
    } else if (inlineStu) {
      manifest.stu = inlineStu;
    }
  } else if (inlineStu) {
    manifest.stu = inlineStu;
  }

  await putCheckedShard(instituteId, 'roster', manifest);

  // Best-effort cleanup of orphaned trailing chunks when student list shrinks or flips back inline
  if (prevHashes) {
    const activeParts = new Set(manifest.sp || []);
    const staleParts = Object.keys(prevHashes).filter((part) => !activeParts.has(part));
    if (staleParts.length > 0) {
      await mapWithConcurrency(staleParts, R2_MAX_CONCURRENCY, (part) =>
        tryDeleteDynamicShard(instituteId, `roster/students/${part}` as R2ShardName)
      );
    }
  }

  return { manifest, hashes };
}

export async function loadRosterPartitioned(
  instituteId: string,
  fallbackMetaInst: Institute,
  manifest: RosterManifest | null
): Promise<{
  institute: Institute;
  classes: ClassSection[];
  subjects: SubjectRecord[];
  teachers: TeacherProfile[];
  students: StudentRecord[];
  timetable: TimetableSlot[];
  studentHashes: Record<string, string>;
}> {
  const decodeStudentsTable = (tbl: ShortTable | undefined | null): StudentRecord[] =>
    unpackShortTable<StudentRecord>(tbl, SPEC_STUDENT, {
      instituteId,
      guardianRelation: 'parent',
      guardianEmail: '',
      guardianPhone: '',
      address: '',
      status: 'active',
    }).map((s) => {
      if (!('sectionHistory' in s)) return s;
      const sectionHistory = unpackSectionHistory(s.sectionHistory);
      if (sectionHistory) return { ...s, sectionHistory };
      const rest = { ...s };
      delete rest.sectionHistory;
      return rest;
    });

  let students: StudentRecord[] = [];
  if (Array.isArray(manifest?.sp) && manifest.sp.length > 0) {
    const loaded = await mapWithConcurrency(manifest.sp, R2_MAX_CONCURRENCY, (part) =>
      tryFetchDynamicShard<StudentChunkDoc>(instituteId, `roster/students/${part}` as R2ShardName)
    );
    for (const doc of loaded) {
      if (doc?.s) {
        students.push(...decodeStudentsTable(doc.s));
      }
    }
  } else {
    students = decodeStudentsTable(manifest?.stu);
  }

  const rawInst = manifest?.i || fallbackMetaInst;
  const restoredInst: Institute = {
    ...rawInst,
    tagline: rawInst.tagline ?? '',
    address: rawInst.address ?? '',
    phone: rawInst.phone ?? '',
    email: rawInst.email ?? '',
  };

  return {
    institute: restoredInst,
    classes: unpackShortTable<ClassSection>(manifest?.cls, SPEC_CLASS, { instituteId, subjects: [] }),
    subjects: unpackShortTable<SubjectRecord>(manifest?.sub, SPEC_SUBJECT, {
      instituteId,
      teacherIds: [],
      classIds: [],
      status: 'active',
    }),
    teachers: unpackShortTable<TeacherProfile>(manifest?.tch, SPEC_TEACHER, {
      instituteId,
      email: '',
      phone: '',
      subjects: [],
      allowances: 0,
      deductions: 0,
      status: 'active',
    }),
    students,
    timetable: unpackShortTable<TimetableSlot>(manifest?.tt, SPEC_TIMETABLE, { instituteId }),
    studentHashes: manifest?.sh || {},
  };
}

// ── 2. ACCOUNTS (inline if <1.5 MB; auto-chunked accounts/pNN otherwise) ─────────
export interface AccountsManifest {
  ps?: PushTuple[];
  usr?: ShortTable; // inline users when small
  up?: string[]; // chunk names ['p00', 'p01', ...] when chunked
  uh?: Record<string, string>; // chunk hashes
}

interface AccountChunkDoc {
  u: ShortTable;
}

export async function saveAccountsPartitioned(
  instituteId: string,
  users: StoredUser[],
  pushSubscriptions?: StoredPushSubscription[],
  prevHashes?: Record<string, string>
): Promise<{ manifest: AccountsManifest; hashes: Record<string, string> }> {
  const manifest: AccountsManifest = {};
  if (Array.isArray(pushSubscriptions) && pushSubscriptions.length > 0) {
    manifest.ps = pushSubscriptions.slice(-R2_MAX_PUSH_SUBS).map(packPushTuple);
  }
  const hashes: Record<string, string> = {};
  const inlineUsr = packUsersTable(users);

  if (inlineUsr && byteSize(inlineUsr) > R2_CHUNK_TARGET_BYTES && !isNewDynamicShardUnsupported()) {
    const tableChunks = splitShortTableIntoChunks(inlineUsr, R2_CHUNK_TARGET_BYTES);
    const partNames: string[] = [];
    const pendingWrites: Array<{ part: string; doc: AccountChunkDoc }> = [];

    for (let idx = 0; idx < tableChunks.length; idx++) {
      const part = formatChunkPart(idx);
      partNames.push(part);
      const doc: AccountChunkDoc = { u: tableChunks[idx] };
      const h = hashJsonFast(doc);
      hashes[part] = h;
      if (prevHashes?.[part] !== h) {
        pendingWrites.push({ part, doc });
      }
    }
    let allOk = true;
    await mapWithConcurrency(pendingWrites, R2_MAX_CONCURRENCY, async ({ part, doc }) => {
      const ok = await tryPutDynamicShard(instituteId, `accounts/${part}` as R2ShardName, doc);
      if (!ok) allOk = false;
    });
    if (allOk) {
      manifest.up = partNames;
      manifest.uh = hashes;
    } else if (inlineUsr) {
      manifest.usr = inlineUsr;
    }
  } else if (inlineUsr) {
    manifest.usr = inlineUsr;
  }

  await putCheckedShard(instituteId, 'accounts', manifest);

  if (prevHashes) {
    const activeParts = new Set(manifest.up || []);
    const staleParts = Object.keys(prevHashes).filter((part) => !activeParts.has(part));
    if (staleParts.length > 0) {
      await mapWithConcurrency(staleParts, R2_MAX_CONCURRENCY, (part) =>
        tryDeleteDynamicShard(instituteId, `accounts/${part}` as R2ShardName)
      );
    }
  }

  return { manifest, hashes };
}

export async function loadAccountsPartitioned(
  instituteId: string,
  manifest: AccountsManifest | null
): Promise<{ users: StoredUser[]; pushSubscriptions: StoredPushSubscription[]; userHashes: Record<string, string> }> {
  let users: StoredUser[] = [];
  if (Array.isArray(manifest?.up) && manifest.up.length > 0) {
    const loaded = await mapWithConcurrency(manifest.up, R2_MAX_CONCURRENCY, (part) =>
      tryFetchDynamicShard<AccountChunkDoc>(instituteId, `accounts/${part}` as R2ShardName)
    );
    for (const doc of loaded) {
      if (doc?.u) users.push(...unpackUsersTable(instituteId, doc.u));
    }
  } else {
    users = unpackUsersTable(instituteId, manifest?.usr);
  }
  const pushSubscriptions = Array.isArray(manifest?.ps)
    ? manifest.ps
        .map((t) => unpackPushTuple(instituteId, t))
        .filter((s): s is StoredPushSubscription => Boolean(s))
    : [];
  return { users, pushSubscriptions, userHashes: manifest?.uh || {} };
}

// ── 3. GRADES (date-partitioned YYYY-MM, auto-chunked /pNN if >1.5 MB) ───────────
interface GradesChunkDoc {
  grd?: ShortTable;
  tst?: ShortTable;
  hw?: ShortTable;
}

export interface GradesManifest extends GradesChunkDoc {
  m?: Record<string, string[]>; // { '2026-12': ['grades/2026-12'] or ['grades/2026-12/p00', ...] }
  h?: Record<string, string>; // shard hashes to skip unchanged writes
}

function splitCompactRowsIntoChunkBuckets<K extends string, R>(
  entries: Array<{ kind: K; row: R; rowBytes: number }>,
  headerReserveBytes: number,
  targetBytes: number = R2_CHUNK_TARGET_BYTES
): Array<Map<K, R[]>> {
  const buckets: Array<Map<K, R[]>> = [];
  let current = new Map<K, R[]>();
  let currentCount = 0;
  let currentBytes = headerReserveBytes;

  for (const item of entries) {
    if (currentCount > 0 && currentBytes + item.rowBytes > targetBytes) {
      buckets.push(current);
      current = new Map<K, R[]>();
      currentCount = 0;
      currentBytes = headerReserveBytes;
    }
    const list = current.get(item.kind);
    if (list) list.push(item.row);
    else current.set(item.kind, [item.row]);
    currentCount += 1;
    currentBytes += item.rowBytes;
  }
  if (currentCount > 0) {
    buckets.push(current);
  }
  return buckets;
}

function buildGradesChunksForMonth(
  ym: string,
  grades: GradeRecord[],
  classTests: ClassTest[],
  homework: HomeworkAssignment[]
): Array<{ shardName: R2ShardName; doc: GradesChunkDoc }> {
  const fullDoc: GradesChunkDoc = {};
  const gTbl = packShortTable(grades, SPEC_GRADE);
  const tTbl = packClassTestsTable(classTests);
  const hTbl = packHomeworkTable(homework);
  if (gTbl) fullDoc.grd = gTbl;
  if (tTbl) fullDoc.tst = tTbl;
  if (hTbl) fullDoc.hw = hTbl;

  if (Object.keys(fullDoc).length === 0) return [];
  if (byteSize(fullDoc) <= R2_CHUNK_TARGET_BYTES) {
    return [{ shardName: `grades/${ym}` as R2ShardName, doc: fullDoc }];
  }

  // Split large month into multiple chunks using compact packed row sizes
  const entries: Array<{ kind: 'g' | 't' | 'h'; row: unknown[]; rowBytes: number }> = [];
  if (tTbl) {
    for (const row of tTbl.r) {
      entries.push({ kind: 't', row, rowBytes: Buffer.byteLength(JSON.stringify(row), 'utf8') + 1 });
    }
  }
  if (hTbl) {
    for (const row of hTbl.r) {
      entries.push({ kind: 'h', row, rowBytes: Buffer.byteLength(JSON.stringify(row), 'utf8') + 1 });
    }
  }
  if (gTbl) {
    for (const row of gTbl.r) {
      entries.push({ kind: 'g', row, rowBytes: Buffer.byteLength(JSON.stringify(row), 'utf8') + 1 });
    }
  }

  const headerReserve = 512;
  const groups = splitCompactRowsIntoChunkBuckets(entries, headerReserve, R2_CHUNK_TARGET_BYTES);
  return groups.map((grp, idx) => {
    const doc: GradesChunkDoc = {};
    const gRows = grp.get('g');
    const tRows = grp.get('t');
    const hRows = grp.get('h');
    if (gRows?.length && gTbl) doc.grd = { c: gTbl.c, r: gRows };
    if (tRows?.length && tTbl) doc.tst = { c: tTbl.c, r: tRows };
    if (hRows?.length && hTbl) doc.hw = { c: hTbl.c, r: hRows };
    return {
      shardName: `grades/${ym}/${formatChunkPart(idx)}` as R2ShardName,
      doc,
    };
  });
}

export async function saveGradesPartitioned(
  instituteId: string,
  bucket: InstituteDataBucket,
  prevHashes?: Record<string, string>
): Promise<{ manifest: GradesManifest; hashes: Record<string, string> }> {
  const gByMonth = groupByMonth(bucket.grades, (g) => g.gradedAt);
  const tByMonth = groupByMonth(bucket.classTests || [], (t) => t.testDate || t.createdAt);
  const hByMonth = groupByMonth(bucket.homework, (h) => h.dueDate || h.createdAt);
  const months = new Set([...gByMonth.keys(), ...tByMonth.keys(), ...hByMonth.keys()]);

  const manifest: GradesManifest = {};
  const hashes: Record<string, string> = {};

  if (months.size > 0 && !isNewDynamicShardUnsupported()) {
    const monthMap: Record<string, string[]> = {};
    const pendingWrites: Array<{ shardName: R2ShardName; doc: GradesChunkDoc }> = [];

    for (const ym of Array.from(months).sort()) {
      const chunks = buildGradesChunksForMonth(
        ym,
        gByMonth.get(ym) || [],
        tByMonth.get(ym) || [],
        hByMonth.get(ym) || []
      );
      if (chunks.length === 0) continue;
      monthMap[ym] = chunks.map((c) => c.shardName);
      for (const ch of chunks) {
        const h = hashJsonFast(ch.doc);
        hashes[ch.shardName] = h;
        if (prevHashes?.[ch.shardName] !== h) {
          pendingWrites.push(ch);
        }
      }
    }

    let allOk = true;
    await mapWithConcurrency(pendingWrites, R2_MAX_CONCURRENCY, async (ch) => {
      const ok = await tryPutDynamicShard(instituteId, ch.shardName, ch.doc);
      if (!ok) allOk = false;
    });
    if (allOk) {
      manifest.m = monthMap;
      manifest.h = hashes;
      await putCheckedShard(instituteId, 'grades', manifest);
      if (prevHashes) {
        const staleShards = Object.keys(prevHashes).filter((s) => !(s in hashes));
        if (staleShards.length > 0) {
          await mapWithConcurrency(staleShards, R2_MAX_CONCURRENCY, (s) =>
            tryDeleteDynamicShard(instituteId, s as R2ShardName)
          );
        }
      }
      return { manifest, hashes };
    }
  }

  // Fallback for older deployed R2 Worker without dynamic grades/{YYYY-MM} pattern
  const grd = packShortTable(bucket.grades, SPEC_GRADE);
  const tst = packClassTestsTable(bucket.classTests || []);
  const hw = packHomeworkTable(bucket.homework);
  if (grd) manifest.grd = grd;
  if (tst) manifest.tst = tst;
  if (hw) manifest.hw = hw;
  await putCheckedShard(instituteId, 'grades', manifest);
  return { manifest, hashes: {} };
}

export async function loadGradesPartitioned(
  instituteId: string,
  manifest: GradesManifest | null
): Promise<{
  grades: GradeRecord[];
  classTests: ClassTest[];
  homework: HomeworkAssignment[];
  hashes: Record<string, string>;
}> {
  if (!manifest) return { grades: [], classTests: [], homework: [], hashes: {} };

  if (manifest.m && typeof manifest.m === 'object') {
    const shardNames = Object.values(manifest.m).flat();
    const docs = await mapWithConcurrency(shardNames, R2_MAX_CONCURRENCY, (name) =>
      tryFetchDynamicShard<GradesChunkDoc>(instituteId, name as R2ShardName)
    );
    const grades: GradeRecord[] = [];
    const classTests: ClassTest[] = [];
    const homework: HomeworkAssignment[] = [];
    for (const doc of docs) {
      if (!doc) continue;
      grades.push(
        ...unpackShortTable<GradeRecord>(doc.grd, SPEC_GRADE, {
          instituteId,
          classId: '',
          remarks: '',
        })
      );
      classTests.push(...unpackClassTestsTable(instituteId, doc.tst));
      homework.push(...unpackHomeworkTable(instituteId, doc.hw));
    }
    return { grades, classTests, homework, hashes: manifest.h || {} };
  }

  return {
    grades: unpackShortTable<GradeRecord>(manifest.grd, SPEC_GRADE, {
      instituteId,
      classId: '',
      remarks: '',
    }),
    classTests: unpackClassTestsTable(instituteId, manifest.tst),
    homework: unpackHomeworkTable(instituteId, manifest.hw),
    hashes: {},
  };
}

// ── 4. FINANCE (date-partitioned YYYY-MM, auto-chunked /pNN if >1.5 MB) ──────────
interface FinanceChunkDoc {
  fee?: ShortTable;
  pay?: ShortTable;
}

export interface FinanceManifest extends FinanceChunkDoc {
  m?: Record<string, string[]>;
  h?: Record<string, string>;
}

function buildFinanceChunksForMonth(
  ym: string,
  fees: FeeInvoice[],
  payroll: PayrollRecord[]
): Array<{ shardName: R2ShardName; doc: FinanceChunkDoc }> {
  const fullDoc: FinanceChunkDoc = {};
  const fTbl = packShortTable(fees, SPEC_FEE);
  const pTbl = packShortTable(payroll, SPEC_PAYROLL);
  if (fTbl) fullDoc.fee = fTbl;
  if (pTbl) fullDoc.pay = pTbl;

  if (Object.keys(fullDoc).length === 0) return [];
  if (byteSize(fullDoc) <= R2_CHUNK_TARGET_BYTES) {
    return [{ shardName: `finance/${ym}` as R2ShardName, doc: fullDoc }];
  }

  const entries: Array<{ kind: 'f' | 'p'; row: unknown[]; rowBytes: number }> = [];
  if (pTbl) {
    for (const row of pTbl.r) {
      entries.push({ kind: 'p', row, rowBytes: Buffer.byteLength(JSON.stringify(row), 'utf8') + 1 });
    }
  }
  if (fTbl) {
    for (const row of fTbl.r) {
      entries.push({ kind: 'f', row, rowBytes: Buffer.byteLength(JSON.stringify(row), 'utf8') + 1 });
    }
  }

  const groups = splitCompactRowsIntoChunkBuckets(entries, 384, R2_CHUNK_TARGET_BYTES);
  return groups.map((grp, idx) => {
    const doc: FinanceChunkDoc = {};
    const fRows = grp.get('f');
    const pRows = grp.get('p');
    if (fRows?.length && fTbl) doc.fee = { c: fTbl.c, r: fRows };
    if (pRows?.length && pTbl) doc.pay = { c: pTbl.c, r: pRows };
    return {
      shardName: `finance/${ym}/${formatChunkPart(idx)}` as R2ShardName,
      doc,
    };
  });
}

export async function saveFinancePartitioned(
  instituteId: string,
  bucket: InstituteDataBucket,
  prevHashes?: Record<string, string>
): Promise<{ manifest: FinanceManifest; hashes: Record<string, string> }> {
  const fByMonth = groupByMonth(bucket.fees, (f) => f.month || f.dueDate || f.paidAt);
  const pByMonth = groupByMonth(bucket.payroll, (p) => p.month || p.paidAt);
  const months = new Set([...fByMonth.keys(), ...pByMonth.keys()]);

  const manifest: FinanceManifest = {};
  const hashes: Record<string, string> = {};

  if (months.size > 0 && !isNewDynamicShardUnsupported()) {
    const monthMap: Record<string, string[]> = {};
    const pendingWrites: Array<{ shardName: R2ShardName; doc: FinanceChunkDoc }> = [];

    for (const ym of Array.from(months).sort()) {
      const chunks = buildFinanceChunksForMonth(
        ym,
        fByMonth.get(ym) || [],
        pByMonth.get(ym) || []
      );
      if (chunks.length === 0) continue;
      monthMap[ym] = chunks.map((c) => c.shardName);
      for (const ch of chunks) {
        const h = hashJsonFast(ch.doc);
        hashes[ch.shardName] = h;
        if (prevHashes?.[ch.shardName] !== h) {
          pendingWrites.push(ch);
        }
      }
    }

    let allOk = true;
    await mapWithConcurrency(pendingWrites, R2_MAX_CONCURRENCY, async (ch) => {
      const ok = await tryPutDynamicShard(instituteId, ch.shardName, ch.doc);
      if (!ok) allOk = false;
    });
    if (allOk) {
      manifest.m = monthMap;
      manifest.h = hashes;
      await putCheckedShard(instituteId, 'finance', manifest);
      if (prevHashes) {
        const staleShards = Object.keys(prevHashes).filter((s) => !(s in hashes));
        if (staleShards.length > 0) {
          await mapWithConcurrency(staleShards, R2_MAX_CONCURRENCY, (s) =>
            tryDeleteDynamicShard(instituteId, s as R2ShardName)
          );
        }
      }
      return { manifest, hashes };
    }
  }

  // Fallback for older deployed R2 Worker without dynamic finance/{YYYY-MM} pattern
  const fee = packShortTable(bucket.fees, SPEC_FEE);
  const pay = packShortTable(bucket.payroll, SPEC_PAYROLL);
  if (fee) manifest.fee = fee;
  if (pay) manifest.pay = pay;
  await putCheckedShard(instituteId, 'finance', manifest);
  return { manifest, hashes: {} };
}

export async function loadFinancePartitioned(
  instituteId: string,
  manifest: FinanceManifest | null
): Promise<{
  fees: FeeInvoice[];
  payroll: PayrollRecord[];
  hashes: Record<string, string>;
}> {
  if (!manifest) return { fees: [], payroll: [], hashes: {} };

  if (manifest.m && typeof manifest.m === 'object') {
    const shardNames = Object.values(manifest.m).flat();
    const docs = await mapWithConcurrency(shardNames, R2_MAX_CONCURRENCY, (name) =>
      tryFetchDynamicShard<FinanceChunkDoc>(instituteId, name as R2ShardName)
    );
    const fees: FeeInvoice[] = [];
    const payroll: PayrollRecord[] = [];
    for (const doc of docs) {
      if (!doc) continue;
      fees.push(...unpackShortTable<FeeInvoice>(doc.fee, SPEC_FEE, { instituteId }));
      payroll.push(
        ...unpackShortTable<PayrollRecord>(doc.pay, SPEC_PAYROLL, {
          instituteId,
          allowances: 0,
          deductions: 0,
        })
      );
    }
    return { fees, payroll, hashes: manifest.h || {} };
  }

  return {
    fees: unpackShortTable<FeeInvoice>(manifest.fee, SPEC_FEE, { instituteId }),
    payroll: unpackShortTable<PayrollRecord>(manifest.pay, SPEC_PAYROLL, {
      instituteId,
      allowances: 0,
      deductions: 0,
    }),
    hashes: {},
  };
}

// ── 5. NOTICES (minimal short keys) ──────────────────────────────────────────────
export interface NoticesCompactShard {
  ev?: ShortTable;
  an?: ShortTable;
}

export function packNoticesCompact(bucket: InstituteDataBucket): NoticesCompactShard {
  const out: NoticesCompactShard = {};
  const ev = packShortTable(bucket.calendarEvents, SPEC_EVENT);
  const an = packShortTable(bucket.announcements, SPEC_ANNOUNCEMENT);
  if (ev) out.ev = ev;
  if (an) out.an = an;
  return out;
}

export function unpackNoticesCompact(instituteId: string, shard: NoticesCompactShard | null): {
  calendarEvents: CalendarEvent[];
  announcements: Announcement[];
} {
  return {
    calendarEvents: unpackShortTable<CalendarEvent>(shard?.ev, SPEC_EVENT, {
      instituteId,
      description: '',
    }),
    announcements: unpackShortTable<Announcement>(shard?.an, SPEC_ANNOUNCEMENT, { instituteId }),
  };
}

// ── 6. AUDIT LOGS (date-partitioned YYYY-MM pure tuple arrays) ───────────────────
export interface AuditMonthShard {
  l: AuditTuple[];
}

export interface CompactAuditEntryObj {
  id: string;
  action: AuditActionName;
  actorId: string;
  actorName?: string;
  actorRole?: string;
  category?: string;
  summary: string;
  createdAt: string;
}

const auditMonthCache = new Map<string, { tuples: AuditTuple[]; loadedAt: number }>();
const AUDIT_CACHE_TTL_MS = 30_000;

export async function saveAuditEntryToR2Monthly(
  instituteId: string,
  entry: CompactAuditEntryObj
): Promise<boolean> {
  if (!getR2Config().isConfigured || isNewDynamicShardUnsupported()) {
    return false;
  }
  const ym = extractYearMonth(entry.createdAt);
  const shardName = `audit-logs/${ym}` as R2ShardName;
  const cacheKey = `${instituteId}::${ym}`;
  return withAuditMonthLock(cacheKey, async () => {
    const cached = auditMonthCache.get(cacheKey);
    let prevList: AuditTuple[];
    if (cached && Date.now() - cached.loadedAt < AUDIT_CACHE_TTL_MS) {
      prevList = cached.tuples;
    } else {
      const existing = await tryFetchDynamicShard<AuditMonthShard>(instituteId, shardName);
      if (isNewDynamicShardUnsupported()) return false;
      prevList = Array.isArray(existing?.l) ? existing.l : [];
    }

    const nextList = [
      packAuditTuple(entry),
      ...prevList.filter((t) => Array.isArray(t) && t[0] !== entry.id),
    ].slice(0, R2_MAX_AUDIT_PER_MONTH);
    const ok = await tryPutDynamicShard(instituteId, shardName, { l: nextList } satisfies AuditMonthShard);
    if (ok) {
      auditMonthCache.set(cacheKey, { tuples: nextList, loadedAt: Date.now() });
    }
    return ok;
  });
}

export async function readAuditLogsFromR2Monthly(
  instituteId: string,
  maxItems: number
): Promise<CompactAuditEntryObj[] | null> {
  if (!getR2Config().isConfigured || isNewDynamicShardUnsupported()) {
    return null;
  }
  const now = new Date();
  const curYm = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const cur = await tryFetchDynamicShard<AuditMonthShard>(instituteId, `audit-logs/${curYm}` as R2ShardName);
  if (isNewDynamicShardUnsupported()) return null;

  const entries: CompactAuditEntryObj[] = [];
  if (Array.isArray(cur?.l)) {
    for (const tuple of cur.l) {
      const u = unpackAuditTuple(tuple);
      if (u) entries.push(u);
    }
  }
  if (entries.length < maxItems) {
    const prevDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    const prevYm = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;
    const prev = await tryFetchDynamicShard<AuditMonthShard>(instituteId, `audit-logs/${prevYm}` as R2ShardName);
    if (Array.isArray(prev?.l)) {
      for (const tuple of prev.l) {
        const u = unpackAuditTuple(tuple);
        if (u) entries.push(u);
      }
    }
  }
  return entries.slice(0, maxItems);
}

// ── 7. 256-BUCKET HASH-SHARDED AUTH INDEX (auth-idx/{00..ff} pure tuples) ────────
interface AuthBucketDoc {
  a: Record<string, AuthTuple[]>;
}

const bucketCache = new Map<string, { doc: AuthBucketDoc; loadedAt: number }>();
const BUCKET_CACHE_TTL_MS = 30_000;

export async function lookupAuthInR2Buckets(key: string): Promise<StoredUser[]> {
  if (!getR2Config().isConfigured) return [];
  const bucketShard = authBucketForKey(key);

  if (!isNewDynamicShardUnsupported()) {
    try {
      const cached = bucketCache.get(bucketShard);
      let doc: AuthBucketDoc | null =
        cached && Date.now() - cached.loadedAt < BUCKET_CACHE_TTL_MS ? cached.doc : null;
      if (!doc) {
        const fetched = await tryFetchDynamicShard<AuthBucketDoc>(R2_REGISTRY_TENANT, bucketShard);
        if (!isNewDynamicShardUnsupported()) {
          doc = fetched || { a: {} };
          bucketCache.set(bucketShard, { doc, loadedAt: Date.now() });
        }
      }
      if (isNewDynamicShardUnsupported()) {
        // Fall through to compact single-shard fallback for older deployed Worker
      } else {
        const tuples = doc?.a?.[key] || [];
        return tuples.map(unpackAuthTuple).filter((u): u is StoredUser => Boolean(u));
      }
    } catch (err) {
      console.warn('[r2PartitionStore] auth bucket read failed:', err instanceof Error ? err.message : err);
    }
  }

  // Fallback for older deployed Worker without auth-idx/{hh} dynamic pattern
  const fallbackDoc = await fetchInstituteShard<AuthBucketDoc>({
    instituteId: R2_REGISTRY_TENANT,
    shardName: 'accounts',
  });
  const tuples = fallbackDoc?.a?.[key] || [];
  return tuples.map(unpackAuthTuple).filter((u): u is StoredUser => Boolean(u));
}

export interface AuthBucketMutation {
  key: string;
  removeUserId?: string;
  removeInstituteId?: string;
  upsertUser?: StoredUser;
}

export async function applyAuthBucketMutations(mutations: AuthBucketMutation[]): Promise<void> {
  if (!mutations.length || !getR2Config().isConfigured) return;

  if (!isNewDynamicShardUnsupported()) {
    const byBucket = new Map<string, AuthBucketMutation[]>();
    for (const m of mutations) {
      const b = authBucketForKey(m.key);
      const list = byBucket.get(b);
      if (list) list.push(m);
      else byBucket.set(b, [m]);
    }

    let fallbackNeeded = false;
    await mapWithConcurrency(
      Array.from(byBucket.entries()),
      R2_MAX_CONCURRENCY,
      async ([bucketShard, ops]) => {
        await withAuthBucketLock(bucketShard, async () => {
          if (isNewDynamicShardUnsupported()) {
            fallbackNeeded = true;
            return;
          }
          const existing =
            (await tryFetchDynamicShard<AuthBucketDoc>(R2_REGISTRY_TENANT, bucketShard as R2ShardName)) ||
            { a: {} };
          if (isNewDynamicShardUnsupported()) {
            fallbackNeeded = true;
            return;
          }
          const map: Record<string, AuthTuple[]> = { ...(existing.a || {}) };
          let dirty = false;

          for (const op of ops) {
            const cur = Array.isArray(map[op.key]) ? [...map[op.key]] : [];
            const rmId = op.removeUserId || op.upsertUser?.id;
            const rmInst = op.removeInstituteId || op.upsertUser?.instituteId;
            const seenInBucket = new Set<string>();
            const filtered: AuthTuple[] = [];
            for (const t of cur) {
              if (!Array.isArray(t) || !t[0] || !t[1]) continue;
              if (rmId && rmInst && t[0] === rmId && t[1] === rmInst) continue;
              const dedupKey = `${t[0]}::${t[1]}`;
              if (seenInBucket.has(dedupKey)) continue;
              seenInBucket.add(dedupKey);
              filtered.push(t);
            }
            if (op.upsertUser) {
              filtered.push(packAuthTuple(op.upsertUser));
              if (JSON.stringify(cur) !== JSON.stringify(filtered)) {
                map[op.key] = filtered;
                dirty = true;
              }
            } else if (filtered.length !== cur.length) {
              if (filtered.length === 0) delete map[op.key];
              else map[op.key] = filtered;
              dirty = true;
            }
          }

          if (dirty) {
            const nextDoc: AuthBucketDoc = { a: map };
            const ok = await tryPutDynamicShard(R2_REGISTRY_TENANT, bucketShard as R2ShardName, nextDoc);
            if (!ok) {
              fallbackNeeded = true;
            } else {
              bucketCache.set(bucketShard, { doc: nextDoc, loadedAt: Date.now() });
            }
          }
        });
      }
    );

    if (!fallbackNeeded) return;
  }

  // Fallback for older deployed Worker: compact tuple map in __edunex_registry__/accounts
  await withAuthBucketLock('__fallback_accounts__', async () => {
    const existing =
      (await fetchInstituteShard<AuthBucketDoc>({
        instituteId: R2_REGISTRY_TENANT,
        shardName: 'accounts',
      })) || { a: {} };
    const map: Record<string, AuthTuple[]> = { ...(existing.a || {}) };
    let dirty = false;

    for (const op of mutations) {
      const cur = Array.isArray(map[op.key]) ? [...map[op.key]] : [];
      const rmId = op.removeUserId || op.upsertUser?.id;
      const rmInst = op.removeInstituteId || op.upsertUser?.instituteId;
      const seenInBucket = new Set<string>();
      const filtered: AuthTuple[] = [];
      for (const t of cur) {
        if (!Array.isArray(t) || !t[0] || !t[1]) continue;
        if (rmId && rmInst && t[0] === rmId && t[1] === rmInst) continue;
        const dedupKey = `${t[0]}::${t[1]}`;
        if (seenInBucket.has(dedupKey)) continue;
        seenInBucket.add(dedupKey);
        filtered.push(t);
      }
      if (op.upsertUser) {
        filtered.push(packAuthTuple(op.upsertUser));
        if (JSON.stringify(cur) !== JSON.stringify(filtered)) {
          map[op.key] = filtered;
          dirty = true;
        }
      } else if (filtered.length !== cur.length) {
        if (filtered.length === 0) delete map[op.key];
        else map[op.key] = filtered;
        dirty = true;
      }
    }

    if (dirty) {
      await putCheckedShard(R2_REGISTRY_TENANT, 'accounts', { a: map });
    }
  });
}

export function clearR2PartitionCaches(): void {
  bucketCache.clear();
  auditMonthCache.clear();
  dynamicWorkerUnsupportedUntil = 0;
}

export type { SeenReceipt };
