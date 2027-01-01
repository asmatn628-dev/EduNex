import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { cert, getApp, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { fetchInstituteShard, probeR2WorkerHealth, putInstituteShard } from './r2Client.ts';
import { getR2Config } from './r2Config.ts';
import {
  isR2PartitionedWorkerUnsupported,
  loadPartitionedAttendanceForSnapshot,
  queryAttendanceOnDemand,
  syncPartitionedAttendanceShards,
} from './attendanceShardStore.ts';
import type {
  Announcement,
  AttendanceRecord,
  ClassSection,
  Institute,
  LeaveRequest,
  SubjectRecord,
  TeacherAttendanceRecord,
  TimetableSlot,
  UserRole,
} from '../src/types/school.ts';
import { compactRecord, packTable, type PackedTable, unpackTable } from '../src/utils/compact.ts';
import { normalizePhone, phonesMatch } from '../src/utils/credentials.ts';
import {
  type AuditActionName,
  type CompactInstituteTuple,
  packInstituteMetaTuple,
  R2_MAX_AUDIT_PER_MONTH,
  R2_MAX_MUTATION_IDS,
  R2_MAX_PUSH_SUBS,
  unpackInstituteMetaTuple,
} from './r2Compact.ts';
import {
  type AccountsManifest,
  applyAuthBucketMutations,
  assertR2ShardSizeLimit,
  type AuthBucketMutation,
  type FinanceManifest,
  type GradesManifest,
  loadAccountsPartitioned,
  loadFinancePartitioned,
  loadGradesPartitioned,
  loadRosterPartitioned,
  lookupAuthInR2Buckets,
  type NoticesCompactShard,
  packNoticesCompact,
  R2_REGISTRY_TENANT,
  readAuditLogsFromR2Monthly,
  type RosterManifest,
  saveAccountsPartitioned,
  saveAuditEntryToR2Monthly,
  saveFinancePartitioned,
  saveGradesPartitioned,
  saveRosterPartitioned,
  unpackNoticesCompact,
} from './r2PartitionStore.ts';
import {
  compareIsoAsc,
  loadOwnerAlertsDocFromR2,
  mergeOwnerFcmRecords,
  normalizeDeletedFcmTombstones,
  normalizeOwnerAlertsDoc,
  OWNER_FCM_MAX_TOKENS,
  OWNER_WEB_PUSH_MAX_SUBS,
  type OwnerAlertsR2Doc,
  type OwnerAlertsStorageMode,
  type OwnerFcmPlatform,
  removeOwnerWebPushFromList,
  sanitizeCloudErrorMessage,
  sanitizeOwnerFcmRecord,
  sanitizeOwnerWebPushSubscription,
  saveOwnerAlertsDocToR2,
  type StoredOwnerFcmToken,
  upsertOwnerWebPushInList,
} from './ownerAlertsStore.ts';
import type { StoredOtpChallenge } from './emailOtp.ts';
import type {
  InstituteDataBucket,
  StoredPushSubscription,
  StoredUser,
} from './seedData.ts';
import { loadStore as loadLocalStore, saveStore as saveLocalStore } from './store.ts';

interface FirebaseAppletConfigFile {
  projectId: string;
  firestoreDatabaseId?: string;
}

export type CoreShardName =
  | 'roster'
  | 'attendance'
  | 'grades'
  | 'finance'
  | 'notices'
  | 'accounts';

interface ShardVersions {
  roster: number;
  attendance: number;
  grades: number;
  finance: number;
  notices: number;
  accounts: number;
}

interface InstituteMetaDoc {
  institute: Institute;
  counts: {
    students: number;
    teachers: number;
    classes: number;
  };
  versions: ShardVersions;
  processedMutationIds: string[];
  storageBackend: 'r2-worker';
  updatedAt: string;
}

interface AttendanceShard {
  att?: PackedTable;
  tatt?: PackedTable;
  lv?: PackedTable;
}

interface CachedInstituteState {
  versions: ShardVersions;
  bucket: InstituteDataBucket;
  users: StoredUser[];
  userById: Map<string, StoredUser>;
  lastCheckedAt: number;
  studentHashes?: Record<string, string>;
  userHashes?: Record<string, string>;
  gradesHashes?: Record<string, string>;
  financeHashes?: Record<string, string>;
}

function buildUserIndex(users: StoredUser[]): Map<string, StoredUser> {
  const map = new Map<string, StoredUser>();
  for (const u of users) map.set(u.id, u);
  return map;
}

export interface AuditEventInput {
  action: AuditActionName;
  actorId: string;
  actorName?: string;
  actorRole?: string;
  category?: string;
  summary: string;
}

export interface StoredAuditLog extends AuditEventInput {
  id: string;
  createdAt: string;
}

export interface CloudPersistenceStatus {
  firestoreConfigured: boolean;
  firestoreReachable: boolean;
  iamGrantPending: boolean;
  r2Configured: boolean;
  r2Reachable: boolean;
  r2Error?: string;
  persistenceMode: 'firestore-r2' | 'r2-worker' | 'local-fallback';
}

interface R2RegistryDoc {
  institutes: Record<string, InstituteMetaDoc>;
  codeIndex: Record<string, { instituteId: string; name: string; instituteType: string }>;
  updatedAt: string;
}

interface CompactR2RegistryShard {
  ins: Record<string, CompactInstituteTuple>;
  c: Record<string, [string, string, string]>;
}

const DEFAULT_VERSIONS: ShardVersions = {
  roster: 1,
  attendance: 0,
  grades: 0,
  finance: 0,
  notices: 1,
  accounts: 1,
};

const CACHE_TTL_MS = 15_000;
const SNAPSHOT_FRESH_TTL_MS = 3_000;
const HEALTH_CACHE_TTL_MS = 60_000;
const IAM_RETRY_COOLDOWN_MS = 20_000;

const COLS_ATTENDANCE = ['id', 'studentId', 'classId', 'date', 'status', 'markedBy', 'note', 'updatedAt'];
const COLS_TEACHER_ATT = ['id', 'teacherId', 'date', 'status', 'checkInTime', 'note', 'markedBy', 'updatedAt'];
const COLS_LEAVE = ['id', 'requesterRole', 'studentId', 'teacherId', 'applicantName', 'category', 'startDate', 'endDate', 'reason', 'status', 'reviewedBy', 'reviewedAt', 'reviewNote', 'createdAt'];

const auditMemoryCache = new Map<string, StoredAuditLog[]>();
const instituteCache = new Map<string, CachedInstituteState>();
const inFlightSnapshots = new Map<
  string,
  Promise<{ bucket: InstituteDataBucket; users: StoredUser[]; versionKey: string } | null>
>();
const inFlightMetaOnly = new Map<string, Promise<Institute | null>>();

const instituteWriteLocks = new Map<string, Promise<unknown>>();
export async function withInstituteLock<T>(
  instituteId: string,
  fn: () => Promise<T>
): Promise<T> {
  const prev = instituteWriteLocks.get(instituteId) || Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  instituteWriteLocks.set(instituteId, tail);
  try {
    return await run;
  } finally {
    if (instituteWriteLocks.get(instituteId) === tail) {
      instituteWriteLocks.delete(instituteId);
    }
  }
}

const DEFERRED_RECEIPT_FLUSH_MS = 5_000;
const DEFERRED_RECEIPT_BATCH_LIMIT = 250;
interface PendingReceiptFlush {
  bucket: InstituteDataBucket;
  users: StoredUser[];
  queuedCount: number;
  timer: ReturnType<typeof setTimeout>;
}
const pendingDeferredReceipts = new Map<string, PendingReceiptFlush>();

let adminAppInstance: App | null | undefined;
let adminDbInstance: Firestore | null | undefined;
let adminMessagingInstance: Messaging | null | undefined;
let iamGrantPending = false;
let lastIamFailureAt = 0;
let cachedHealth: { status: CloudPersistenceStatus; checkedAt: number } | null = null;
let r2RegistryCache: { doc: R2RegistryDoc; loadedAt: number } | null = null;

export function formatVersionsKey(v: ShardVersions): string {
  return `${v.roster}.${v.attendance}.${v.grades}.${v.finance}.${v.notices}.${v.accounts}`;
}

export function getCachedInstituteSyncVersion(instituteId: string): string | undefined {
  const cached = instituteCache.get(instituteId);
  return cached ? formatVersionsKey(cached.versions) : undefined;
}

// ── Local audit cache (fallback when R2 Worker is older or disabled) ─────────────
function getSafeAuditFilePath(instituteId: string): string {
  const safeId = instituteId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96) || 'default';
  const baseDir = process.env.STORE_DIR
    ? path.resolve(process.env.STORE_DIR)
    : process.env.VERCEL
    ? '/tmp/campus-data'
    : path.resolve(process.cwd(), 'data');
  return path.join(baseDir, `audit_${safeId}.json`);
}

function readLocalAuditLogs(instituteId: string): StoredAuditLog[] {
  const mem = auditMemoryCache.get(instituteId);
  if (mem) return mem;
  try {
    const filePath = getSafeAuditFilePath(instituteId);
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (Array.isArray(parsed)) {
        const logs = parsed.slice(0, R2_MAX_AUDIT_PER_MONTH) as StoredAuditLog[];
        auditMemoryCache.set(instituteId, logs);
        return logs;
      }
    }
  } catch {
    // Ignore unreadable local cache
  }
  return [];
}

function appendLocalAuditLog(instituteId: string, event: AuditEventInput): StoredAuditLog {
  const entry: StoredAuditLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...event,
    summary: String(event.summary || '').slice(0, 160),
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...readLocalAuditLogs(instituteId)].slice(0, R2_MAX_AUDIT_PER_MONTH);
  auditMemoryCache.set(instituteId, next);
  try {
    const filePath = getSafeAuditFilePath(instituteId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(next), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
  return entry;
}

// ── Firestore Admin (ONLY institutes/{id} metadata & codeIndex) ──────────────────
function readAppletConfig(): FirebaseAppletConfigFile | null {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseAppletConfigFile;
    if (!parsed?.projectId || parsed.projectId.includes('remixed-')) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getAdminFirebaseApp(): App | null {
  if (adminAppInstance !== undefined) return adminAppInstance;
  const cfg = readAppletConfig();
  if (!cfg) {
    adminAppInstance = null;
    return null;
  }
  try {
    let app: App;
    if (getApps().length) {
      app = getApp();
    } else {
      const rawSa = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
      if (rawSa.startsWith('{')) {
        try {
          app = initializeApp({
            credential: cert(JSON.parse(rawSa) as ServiceAccount),
            projectId: cfg.projectId,
          });
        } catch {
          app = initializeApp({ projectId: cfg.projectId });
        }
      } else {
        app = initializeApp({ projectId: cfg.projectId });
      }
    }
    adminAppInstance = app;
    return adminAppInstance;
  } catch {
    adminAppInstance = null;
    return null;
  }
}

export function getAdminMessaging(): Messaging | null {
  if (adminMessagingInstance !== undefined) return adminMessagingInstance;
  const app = getAdminFirebaseApp();
  if (!app) {
    adminMessagingInstance = null;
    return null;
  }
  try {
    adminMessagingInstance = getMessaging(app);
    return adminMessagingInstance;
  } catch {
    adminMessagingInstance = null;
    return null;
  }
}

function getAdminFirestore(): Firestore | null {
  if (adminDbInstance !== undefined) return adminDbInstance;
  const cfg = readAppletConfig();
  const app = getAdminFirebaseApp();
  if (!cfg || !app) {
    adminDbInstance = null;
    return null;
  }
  try {
    const dbId = cfg.firestoreDatabaseId?.trim();
    const db =
      dbId && dbId !== '(default)' && !dbId.includes('remixed-')
        ? getFirestore(app, dbId)
        : getFirestore(app);
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {
      // settings() can only be called once
    }
    adminDbInstance = db;
    return adminDbInstance;
  } catch {
    adminDbInstance = null;
    return null;
  }
}

function isFirestoreAccessError(err: unknown): boolean {
  const code = (err as { code?: unknown })?.code;
  const msg = err instanceof Error ? err.message : String(err || '');
  return (
    code === 7 ||
    code === 'PERMISSION_DENIED' ||
    msg.includes('PERMISSION_DENIED') ||
    msg.includes('Could not load the default credentials') ||
    msg.includes('UNAUTHENTICATED') ||
    msg.includes('NOT_FOUND')
  );
}

function canUseCloud(): boolean {
  if (process.env.DISABLE_FIRESTORE === 'true') return false;
  const db = getAdminFirestore();
  if (!db) return false;
  if (iamGrantPending && Date.now() - lastIamFailureAt < IAM_RETRY_COOLDOWN_MS) {
    return false;
  }
  return true;
}

function markCloudError(err: unknown): void {
  if (isFirestoreAccessError(err)) {
    iamGrantPending = true;
    lastIamFailureAt = Date.now();
  }
}

function markCloudOk(): void {
  iamGrantPending = false;
}

// ── Auth Key & Hash-Bucket Sync ──────────────────────────────────────────────────
function buildLookupKey(rawIdentifier: string): string | null {
  const digits = normalizePhone(rawIdentifier);
  if (!digits) return null;
  return digits.length >= 10 ? `p10_${digits.slice(-10)}` : `p_${digits}`;
}

export function getAuthKeysForUser(
  u: Pick<StoredUser, 'phone' | 'email' | 'firebaseUid'> & { role?: StoredUser['role'] }
): string[] {
  const keys: string[] = [];
  const digits = normalizePhone(u.phone || '');
  if (digits) {
    keys.push(digits.length >= 10 ? `p10_${digits.slice(-10)}` : `p_${digits}`);
  }
  if (u.firebaseUid) {
    keys.push(`g_${u.firebaseUid.replace(/[^a-zA-Z0-9_.-]/g, '_')}`);
  }
  if (u.email) {
    const normEmail = u.email.trim().toLowerCase();
    if (normEmail) {
      keys.push(`em_${normEmail}`);
    }
  }
  return Array.from(new Set(keys));
}

function authIdentitySignature(u: StoredUser): string {
  return JSON.stringify([
    u.displayName,
    u.email,
    u.phone || '',
    u.passwordHash,
    u.role,
    u.linkedStudentIds,
    u.teacherId || '',
    u.studentId || '',
    u.firebaseUid || '',
    Boolean(u.mustChangePassword),
    u.tokenVersion || 0,
  ]);
}

async function syncR2AuthIndexForInstitute(
  instituteId: string,
  prevUsers: StoredUser[],
  nextUsers: StoredUser[]
): Promise<void> {
  const prevMap = new Map<string, StoredUser>();
  for (const u of prevUsers) {
    if (u.instituteId === instituteId) prevMap.set(u.id, u);
  }
  const nextMap = new Map<string, StoredUser>();
  for (const u of nextUsers) {
    if (u.instituteId === instituteId) nextMap.set(u.id, u);
  }

  const mutations: AuthBucketMutation[] = [];
  const allUserIds = new Set([...prevMap.keys(), ...nextMap.keys()]);

  for (const uid of allUserIds) {
    const prev = prevMap.get(uid);
    const next = nextMap.get(uid);
    if (prev && next && authIdentitySignature(prev) === authIdentitySignature(next)) {
      continue;
    }
    const prevKeys = prev ? getAuthKeysForUser(prev) : [];
    const nextKeys = next ? getAuthKeysForUser(next) : [];
    const nextKeySet = new Set(nextKeys);

    // Also prune any legacy duplicate ea_{email} keys for synced users
    const legacyAdminKeys = new Set<string>();
    if (prev?.email && prev.email.trim()) legacyAdminKeys.add(`ea_${prev.email.trim().toLowerCase()}`);
    if (next?.email && next.email.trim()) legacyAdminKeys.add(`ea_${next.email.trim().toLowerCase()}`);

    for (const oldKey of prevKeys) {
      if (!next || !nextKeySet.has(oldKey)) {
        mutations.push({ key: oldKey, removeUserId: uid, removeInstituteId: instituteId });
      }
    }
    for (const legacyKey of legacyAdminKeys) {
      mutations.push({ key: legacyKey, removeUserId: uid, removeInstituteId: instituteId });
    }
    if (next) {
      for (const k of nextKeys) {
        mutations.push({ key: k, upsertUser: next });
      }
    }
  }

  if (mutations.length > 0) {
    await applyAuthBucketMutations(mutations);
  }
}

// ── Compact R2 Registry (used when Firestore is unreachable / disabled) ──────────
function packR2Registry(doc: R2RegistryDoc): CompactR2RegistryShard {
  const ins: Record<string, CompactInstituteTuple> = {};
  for (const [id, meta] of Object.entries(doc.institutes)) {
    ins[id] = packInstituteMetaTuple(
      meta.institute,
      meta.counts,
      [
        meta.versions.roster || 0,
        meta.versions.attendance || 0,
        meta.versions.grades || 0,
        meta.versions.finance || 0,
        meta.versions.notices || 0,
        meta.versions.accounts || 0,
      ],
      meta.processedMutationIds || [],
      meta.updatedAt
    );
  }
  const c: Record<string, [string, string, string]> = {};
  for (const [code, entry] of Object.entries(doc.codeIndex)) {
    c[code] = [entry.instituteId, entry.name, entry.instituteType || 'School'];
  }
  return { ins, c };
}

function unpackR2Registry(raw: CompactR2RegistryShard | null): R2RegistryDoc {
  const institutes: Record<string, InstituteMetaDoc> = {};
  if (raw?.ins) {
    for (const [id, tuple] of Object.entries(raw.ins)) {
      if (Array.isArray(tuple)) {
        institutes[id] = unpackInstituteMetaTuple(id, tuple);
      }
    }
  }
  const codeIndex: Record<string, { instituteId: string; name: string; instituteType: string }> = {};
  if (raw?.c) {
    for (const [code, tuple] of Object.entries(raw.c)) {
      if (Array.isArray(tuple) && tuple[0]) {
        codeIndex[code] = {
          instituteId: tuple[0],
          name: tuple[1] || '',
          instituteType: tuple[2] || 'School',
        };
      }
    }
  }
  return { institutes, codeIndex, updatedAt: new Date().toISOString() };
}

async function loadR2Registry(forceRefresh = false): Promise<R2RegistryDoc> {
  if (
    !forceRefresh &&
    r2RegistryCache &&
    Date.now() - r2RegistryCache.loadedAt < SNAPSHOT_FRESH_TTL_MS
  ) {
    return r2RegistryCache.doc;
  }
  const raw = await fetchInstituteShard<CompactR2RegistryShard>({
    instituteId: R2_REGISTRY_TENANT,
    shardName: 'roster',
  });
  const doc = unpackR2Registry(raw);
  r2RegistryCache = { doc, loadedAt: Date.now() };
  return doc;
}

async function saveR2Registry(doc: R2RegistryDoc): Promise<void> {
  doc.updatedAt = new Date().toISOString();
  const payload = packR2Registry(doc);
  assertR2ShardSizeLimit(R2_REGISTRY_TENANT, 'roster', payload);
  await putInstituteShard({
    instituteId: R2_REGISTRY_TENANT,
    shardName: 'roster',
    data: payload,
  });
  r2RegistryCache = { doc, loadedAt: Date.now() };
}

// ── Legacy Attendance Shard Helper (used only if Worker lacks dynamic attendance) ─
function packLegacyAttendance(bucket: InstituteDataBucket): AttendanceShard {
  return compactRecord({
    att: packTable(bucket.attendance, COLS_ATTENDANCE),
    tatt: packTable(bucket.teacherAttendance, COLS_TEACHER_ATT),
    lv: packTable(bucket.leaveRequests || [], COLS_LEAVE),
  }) as unknown as AttendanceShard;
}

function unpackAttendance(instituteId: string, shard: AttendanceShard | null) {
  return {
    attendance: unpackTable<AttendanceRecord>(shard?.att, { instituteId }),
    teacherAttendance: unpackTable<TeacherAttendanceRecord>(shard?.tatt, { instituteId }),
    leaveRequests: unpackTable<LeaveRequest>(shard?.lv, { instituteId }),
  };
}

async function loadAttendanceBucketPreferPartitioned(params: {
  instituteId: string;
  useR2: boolean;
  readLegacyShard: () => Promise<AttendanceShard | null>;
}): Promise<{
  attendance: AttendanceRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  leaveRequests: LeaveRequest[];
  found: boolean;
}> {
  const partitioned = await loadPartitionedAttendanceForSnapshot({
    instituteId: params.instituteId,
    useR2: params.useR2,
    maxRecentMonths: 3,
  });
  if (partitioned.found) {
    return {
      attendance: partitioned.attendance,
      teacherAttendance: partitioned.teacherAttendance,
      leaveRequests: partitioned.leaveRequests,
      found: true,
    };
  }
  const legacyRaw = await params.readLegacyShard();
  const unpacked = unpackAttendance(params.instituteId, legacyRaw);
  return { ...unpacked, found: Boolean(legacyRaw) };
}

const localStoreRevisions = new Map<string, number>();

function dedupeTailIds(ids: string[], limitCount: number = R2_MAX_MUTATION_IDS): string[] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const seen = new Set<string>();
  const reversed: string[] = [];
  for (let i = ids.length - 1; i >= 0; i--) {
    const id = ids[i];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    reversed.push(id);
    if (reversed.length >= limitCount) break;
  }
  return reversed.reverse();
}

function shouldMirrorLocalWhenCloudActive(): boolean {
  return (
    process.env.DISABLE_R2 === 'true' ||
    !getR2Config().isConfigured ||
    process.env.MIRROR_LOCAL_STORE === 'true'
  );
}

function mirrorLocalStoreSnapshot(
  instituteId: string,
  bucket: InstituteDataBucket,
  users: StoredUser[]
): void {
  localStoreRevisions.set(instituteId, (localStoreRevisions.get(instituteId) || 0) + 1);
  if (!shouldMirrorLocalWhenCloudActive()) return;
  try {
    const local = loadLocalStore();
    local.institutes[instituteId] = {
      ...bucket,
      processedMutationIds: dedupeTailIds(bucket.processedMutationIds),
    };
    local.users = [
      ...local.users.filter((u) => u.instituteId !== instituteId),
      ...users.map((u) => ({ ...u, instituteId })),
    ];
    saveLocalStore(local);
  } catch {
    // Ignore read-only environments
  }
}

function compactInstituteMetaFields(inst: Institute): Institute {
  return compactRecord({
    id: inst.id,
    name: inst.name,
    instituteType: inst.instituteType,
    code: inst.code,
    tagline: inst.tagline,
    academicYear: inst.academicYear,
    portalLoginAccess: inst.portalLoginAccess,
    subscription: inst.subscription,
    createdAt: inst.createdAt,
  }) as unknown as Institute;
}

// ── Public API ───────────────────────────────────────────────────────────────────
export async function getCloudStorageStatus(): Promise<CloudPersistenceStatus> {
  if (cachedHealth && Date.now() - cachedHealth.checkedAt < HEALTH_CACHE_TTL_MS) {
    return cachedHealth.status;
  }

  const cfg = readAppletConfig();
  const r2Configured = getR2Config().isConfigured;
  const db = getAdminFirestore();
  const r2Probe = r2Configured
    ? await probeR2WorkerHealth()
    : { configured: false, reachable: false };

  if (!cfg || !db) {
    const status: CloudPersistenceStatus = {
      firestoreConfigured: false,
      firestoreReachable: false,
      iamGrantPending: false,
      r2Configured,
      r2Reachable: r2Probe.reachable,
      ...(r2Probe.error ? { r2Error: r2Probe.error } : {}),
      persistenceMode: r2Probe.reachable ? 'r2-worker' : 'local-fallback',
    };
    cachedHealth = { status, checkedAt: Date.now() };
    return status;
  }

  try {
    await db.collection('institutes').limit(1).get();
    markCloudOk();
    const status: CloudPersistenceStatus = {
      firestoreConfigured: true,
      firestoreReachable: true,
      iamGrantPending: false,
      r2Configured,
      r2Reachable: r2Probe.reachable,
      ...(r2Probe.error ? { r2Error: r2Probe.error } : {}),
      persistenceMode: r2Probe.reachable ? 'firestore-r2' : 'local-fallback',
    };
    cachedHealth = { status, checkedAt: Date.now() };
    return status;
  } catch (err) {
    markCloudError(err);
    const status: CloudPersistenceStatus = {
      firestoreConfigured: true,
      firestoreReachable: false,
      iamGrantPending: isFirestoreAccessError(err),
      r2Configured,
      r2Reachable: r2Probe.reachable,
      ...(r2Probe.error ? { r2Error: r2Probe.error } : {}),
      persistenceMode: r2Probe.reachable ? 'r2-worker' : 'local-fallback',
    };
    cachedHealth = { status, checkedAt: Date.now() };
    return status;
  }
}

export async function listPublicInstitutes(limitCount = 25): Promise<InstituteMetaDoc[]> {
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const snap = await db.collection('institutes').limit(limitCount).get();
      markCloudOk();
      return snap.docs.map((d) => d.data() as InstituteMetaDoc);
    } catch (err) {
      markCloudError(err);
    }
  }
  if (getR2Config().isConfigured) {
    try {
      const reg = await loadR2Registry();
      const list = Object.values(reg.institutes).slice(0, limitCount);
      if (list.length > 0) return list;
    } catch (err) {
      console.warn('[cloudStore] R2 listPublicInstitutes failed:', err instanceof Error ? err.message : err);
    }
  }
  const local = loadLocalStore();
  return Object.values(local.institutes)
    .slice(0, limitCount)
    .map((b) => ({
      institute: b.institute,
      counts: { students: b.students.length, teachers: b.teachers.length, classes: b.classes.length },
      versions: { ...DEFAULT_VERSIONS },
      processedMutationIds: b.processedMutationIds.slice(-R2_MAX_MUTATION_IDS),
      storageBackend: 'r2-worker',
      updatedAt: b.institute.createdAt,
    }));
}

export async function isInstituteCodeTaken(code: string): Promise<boolean> {
  const upper = code.trim().toUpperCase();
  if (!upper) return false;
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const doc = await db.collection('codeIndex').doc(upper).get();
      markCloudOk();
      return doc.exists;
    } catch (err) {
      markCloudError(err);
    }
  }
  if (getR2Config().isConfigured) {
    try {
      const reg = await loadR2Registry();
      if (
        Boolean(reg.codeIndex[upper]) ||
        Object.values(reg.institutes).some((m) => m.institute?.code === upper)
      ) {
        return true;
      }
    } catch (err) {
      console.warn('[cloudStore] R2 isInstituteCodeTaken failed:', err instanceof Error ? err.message : err);
    }
  }
  const local = loadLocalStore();
  return Object.values(local.institutes).some((b) => b.institute.code === upper);
}

export async function lookupAuthAccountsByIdentifier(rawIdentifier: string): Promise<StoredUser[]> {
  const key = buildLookupKey(rawIdentifier);
  if (!key) return [];

  if (getR2Config().isConfigured) {
    try {
      const accounts = await lookupAuthInR2Buckets(key);
      const matches = accounts.filter((u) => Boolean(u.phone && phonesMatch(rawIdentifier, u.phone)));
      if (matches.length > 0) return matches;
    } catch (err) {
      console.warn('[cloudStore] R2 auth lookup failed:', err instanceof Error ? err.message : err);
    }
  }

  const local = loadLocalStore();
  return local.users.filter((u) => {
    if (!local.institutes[u.instituteId]) return false;
    return Boolean(u.phone && phonesMatch(rawIdentifier, u.phone));
  });
}

export interface ParentCrossInstituteLookupResult {
  found: boolean;
  guardianRelation?: 'parent' | 'guardian';
  guardianName: string;
  guardianPhone: string;
  guardianEmail: string;
  guardianCnic?: string;
  guardianOccupation?: string;
  guardianEducation?: string;
  guardianCaste?: string;
  guardianMotherTongue?: string;
  guardianAddress?: string;
  address?: string;
  siblingNames: string[];
  matchedStudentCount: number;
  otherInstituteCount: number;
  passwordAlreadySet: boolean;
}

export async function lookupParentProfileByPhone(
  rawPhone: string,
  currentInstituteId: string
): Promise<ParentCrossInstituteLookupResult | null> {
  const digits = normalizePhone(rawPhone);
  if (digits.length < 7) return null;

  const currentSnap = await loadInstituteSnapshot(currentInstituteId);
  const currentMatches = (currentSnap?.bucket.students || []).filter((s) =>
    phonesMatch(s.guardianPhone, rawPhone)
  );
  const matchingAccounts = (await lookupAuthAccountsByIdentifier(rawPhone)).filter(
    (u) => u.role === 'parent'
  );
  const otherInstituteIds = new Set<string>();
  for (const acc of matchingAccounts) {
    if (acc.instituteId && acc.instituteId !== currentInstituteId) {
      otherInstituteIds.add(acc.instituteId);
    }
  }

  let fallbackName = '';
  let fallbackEmail = '';
  let fallbackPhone = rawPhone.trim();
  const extraFields: Partial<ParentCrossInstituteLookupResult> = {};

  if (currentMatches.length === 0 && matchingAccounts.length > 0) {
    const firstAcc = matchingAccounts[0];
    fallbackName = firstAcc.displayName || '';
    fallbackEmail = firstAcc.email || '';
    fallbackPhone = firstAcc.phone || rawPhone.trim();
    try {
      const otherSnap = await loadInstituteSnapshot(firstAcc.instituteId);
      const otherStu = otherSnap?.bucket.students.find((s) => phonesMatch(s.guardianPhone, rawPhone));
      if (otherStu) {
        if (!fallbackName && otherStu.guardianName) fallbackName = otherStu.guardianName;
        if (!fallbackEmail && otherStu.guardianEmail) fallbackEmail = otherStu.guardianEmail;
        extraFields.guardianRelation = otherStu.guardianRelation;
        extraFields.guardianCnic = otherStu.guardianCnic;
        extraFields.guardianOccupation = otherStu.guardianOccupation;
        extraFields.guardianEducation = otherStu.guardianEducation;
        extraFields.guardianCaste = otherStu.guardianCaste;
        extraFields.guardianMotherTongue = otherStu.guardianMotherTongue;
        extraFields.guardianAddress = otherStu.guardianAddress;
        extraFields.address = otherStu.address;
      }
    } catch {
      // Non-fatal
    }
  }

  if (currentMatches.length === 0 && !fallbackName && otherInstituteIds.size === 0) {
    return null;
  }

  const pick = (getter: (s: NonNullable<typeof currentSnap>['bucket']['students'][number]) => string | undefined) => {
    for (const s of currentMatches) {
      const v = getter(s);
      if (v && v.trim()) return v.trim();
    }
    return undefined;
  };

  return {
    found: true,
    guardianRelation: currentMatches.find((s) => s.guardianRelation)?.guardianRelation || extraFields.guardianRelation,
    guardianName: pick((s) => s.guardianName) || fallbackName,
    guardianPhone: pick((s) => s.guardianPhone) || fallbackPhone,
    guardianEmail: pick((s) => s.guardianEmail) || fallbackEmail,
    guardianCnic: pick((s) => s.guardianCnic) || extraFields.guardianCnic,
    guardianOccupation: pick((s) => s.guardianOccupation) || extraFields.guardianOccupation,
    guardianEducation: pick((s) => s.guardianEducation) || extraFields.guardianEducation,
    guardianCaste: pick((s) => s.guardianCaste) || extraFields.guardianCaste,
    guardianMotherTongue: pick((s) => s.guardianMotherTongue) || extraFields.guardianMotherTongue,
    guardianAddress: pick((s) => s.guardianAddress) || extraFields.guardianAddress,
    address: pick((s) => s.address) || extraFields.address,
    siblingNames: currentMatches.map((s) => s.fullName).filter(Boolean),
    matchedStudentCount: currentMatches.length,
    otherInstituteCount: otherInstituteIds.size,
    passwordAlreadySet: matchingAccounts.some((acc) => !acc.mustChangePassword),
  };
}

export async function listParentFamilyInstitutes(
  parentUser: StoredUser
): Promise<Array<{
  instituteId: string;
  instituteName: string;
  instituteCode: string;
  academicYear?: string;
  role: StoredUser['role'];
  userId: string;
  studentCount: number;
  children: Array<{
    id: string;
    fullName: string;
    admissionNo: string;
    classLabel: string;
    rollNo: string;
  }>;
}>> {
  const candidates: StoredUser[] = [parentUser];
  if (parentUser.phone) {
    const byPhone = await lookupAuthAccountsByIdentifier(parentUser.phone);
    for (const acc of byPhone) {
      if (acc.role === 'parent') candidates.push(acc);
    }
  }
  const uniqueByInstitute = new Map<string, StoredUser>();
  for (const u of candidates) {
    if (!uniqueByInstitute.has(u.instituteId)) uniqueByInstitute.set(u.instituteId, u);
  }
  const results = [];
  for (const [instId, acc] of uniqueByInstitute.entries()) {
    const snap = await loadInstituteSnapshot(instId);
    if (!snap) continue;
    const linkedSet = new Set(acc.linkedStudentIds || []);
    const matchedStudents = snap.bucket.students.filter(
      (s) =>
        linkedSet.has(s.id) ||
        Boolean(parentUser.phone && s.guardianPhone && phonesMatch(parentUser.phone, s.guardianPhone))
    );
    if (matchedStudents.length === 0 && instId !== parentUser.instituteId) continue;
    const classById = new Map(snap.bucket.classes.map((c) => [c.id, c]));
    results.push({
      instituteId: instId,
      instituteName: snap.bucket.institute.name,
      instituteCode: snap.bucket.institute.code,
      academicYear: snap.bucket.institute.academicYear,
      role: acc.role,
      userId: acc.id,
      studentCount: matchedStudents.length,
      children: matchedStudents.map((s) => {
        const cls = classById.get(s.classId);
        return {
          id: s.id,
          fullName: s.fullName,
          admissionNo: s.admissionNo,
          classLabel: cls ? `${cls.gradeLevel || cls.name}${cls.section ? ` - ${cls.section}` : ''}` : s.section,
          rollNo: s.rollNo,
        };
      }),
    });
  }
  return results;
}

export async function lookupAuthAccountsByEmail(email: string): Promise<StoredUser[]> {
  const normEmail = email.trim().toLowerCase();
  if (!normEmail) return [];

  if (getR2Config().isConfigured) {
    try {
      const byCanonicalEmail = await lookupAuthInR2Buckets(`em_${normEmail}`);
      const matches = byCanonicalEmail.filter(
        (u) => u.email && u.email.trim().toLowerCase() === normEmail
      );
      if (matches.length > 0) {
        const dedup = new Map<string, StoredUser>();
        for (const u of matches) dedup.set(`${u.instituteId}:${u.id}`, u);
        return Array.from(dedup.values());
      }
      // Fallback for legacy pre-optimization admin keys (`ea_{email}`) not yet re-synced
      const byLegacyAdminEmail = await lookupAuthInR2Buckets(`ea_${normEmail}`);
      const dedup = new Map<string, StoredUser>();
      for (const u of byLegacyAdminEmail) {
        if (u.email && u.email.trim().toLowerCase() === normEmail) {
          dedup.set(`${u.instituteId}:${u.id}`, u);
        }
      }
      if (dedup.size > 0) return Array.from(dedup.values());
    } catch (err) {
      console.warn('[cloudStore] R2 email lookup failed:', err instanceof Error ? err.message : err);
    }
  }

  const local = loadLocalStore();
  return local.users.filter(
    (u) =>
      Boolean(local.institutes[u.instituteId]) &&
      Boolean(u.email && u.email.trim().toLowerCase() === normEmail)
  );
}

export async function lookupAdminAccountsByEmail(email: string): Promise<StoredUser[]> {
  const matches = await lookupAuthAccountsByEmail(email);
  return matches.filter((u) => u.role === 'admin');
}

export async function lookupCampusRegistrationConflict(params: {
  email?: string;
  phone?: string;
}): Promise<{ emailExists: boolean; phoneExists: boolean }> {
  const normEmail = (params.email || '').trim().toLowerCase();
  const rawPhone = (params.phone || '').trim();
  const phoneDigits = normalizePhone(rawPhone);

  const [emailAccounts, phoneAccounts] = await Promise.all([
    normEmail ? lookupAuthAccountsByEmail(normEmail) : Promise.resolve([]),
    phoneDigits.length >= 7 ? lookupAuthAccountsByIdentifier(rawPhone) : Promise.resolve([]),
  ]);

  const emailExists = emailAccounts.some((u) => u.role === 'admin');
  const phoneExists = phoneAccounts.some((u) => u.role === 'admin');
  return { emailExists, phoneExists };
}

export async function lookupAdminAccountsByGoogle(
  firebaseUid: string,
  email: string
): Promise<StoredUser[]> {
  const uidKey = `g_${firebaseUid.replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  const normEmail = email.trim().toLowerCase();
  if (getR2Config().isConfigured) {
    try {
      const byUid = (await lookupAuthInR2Buckets(uidKey)).filter(
        (u) => u.role === 'admin' && u.firebaseUid === firebaseUid
      );
      if (byUid.length > 0) return byUid;
      if (normEmail) {
        const byCanonicalEmail = (await lookupAuthInR2Buckets(`em_${normEmail}`)).filter(
          (u) => u.role === 'admin' && u.email && u.email.toLowerCase() === normEmail
        );
        if (byCanonicalEmail.length > 0) return byCanonicalEmail;
        const byLegacyEmail = (await lookupAuthInR2Buckets(`ea_${normEmail}`)).filter(
          (u) => u.role === 'admin' && u.email && u.email.toLowerCase() === normEmail
        );
        if (byLegacyEmail.length > 0) return byLegacyEmail;
      }
    } catch (err) {
      console.warn('[cloudStore] R2 Google admin lookup failed:', err instanceof Error ? err.message : err);
    }
  }
  const local = loadLocalStore();
  return local.users.filter(
    (u) =>
      Boolean(local.institutes[u.instituteId]) &&
      u.role === 'admin' &&
      (u.firebaseUid === firebaseUid || (u.email && u.email.toLowerCase() === normEmail))
  );
}

export async function getInstituteMetaOnly(instituteId: string): Promise<Institute | null> {
  const cached = instituteCache.get(instituteId);
  if (cached && Date.now() - cached.lastCheckedAt < CACHE_TTL_MS) {
    return cached.bucket.institute;
  }
  const existingFlight = inFlightMetaOnly.get(instituteId);
  if (existingFlight) return existingFlight;

  const task = (async (): Promise<Institute | null> => {
    if (canUseCloud()) {
      const db = getAdminFirestore()!;
      try {
        const snap = await db.collection('institutes').doc(instituteId).get();
        markCloudOk();
        if (snap.exists) {
          const meta = snap.data() as InstituteMetaDoc;
          if (cached) {
            cached.bucket.institute = { ...cached.bucket.institute, ...meta.institute };
            cached.lastCheckedAt = Date.now();
          }
          return meta.institute;
        }
      } catch (err) {
        markCloudError(err);
      }
    }
    if (getR2Config().isConfigured) {
      try {
        const reg = await loadR2Registry();
        if (reg.institutes[instituteId]?.institute) return reg.institutes[instituteId].institute;
        const rosterRaw = await fetchInstituteShard<RosterManifest>({ instituteId, shardName: 'roster' });
        if (rosterRaw?.i) return rosterRaw.i;
      } catch (err) {
        console.warn('[cloudStore] R2 getInstituteMetaOnly failed:', err instanceof Error ? err.message : err);
      }
    }
    const local = loadLocalStore();
    return local.institutes[instituteId]?.institute || null;
  })().finally(() => {
    inFlightMetaOnly.delete(instituteId);
  });

  inFlightMetaOnly.set(instituteId, task);
  return task;
}

async function hydrateFromR2(
  instituteId: string,
  metaInstitute: Institute,
  v: ShardVersions,
  processedMutationIds: string[],
  prevCached?: CachedInstituteState
): Promise<CachedInstituteState> {
  const reuseRoster = Boolean(prevCached && prevCached.versions.roster === v.roster);
  const reuseAttendance = Boolean(prevCached && prevCached.versions.attendance === v.attendance);
  const reuseGrades = Boolean(prevCached && prevCached.versions.grades === v.grades);
  const reuseFinance = Boolean(prevCached && prevCached.versions.finance === v.finance);
  const reuseNotices = Boolean(prevCached && prevCached.versions.notices === v.notices);
  const reuseAccounts = Boolean(prevCached && prevCached.versions.accounts === v.accounts);

  const [rosterRaw, attendance, gradesRaw, financeRaw, noticesRaw, accountsRaw] = await Promise.all([
    !reuseRoster && v.roster !== 0
      ? fetchInstituteShard<RosterManifest>({ instituteId, shardName: 'roster' })
      : Promise.resolve(null),
    reuseAttendance
      ? Promise.resolve({
          attendance: prevCached!.bucket.attendance,
          teacherAttendance: prevCached!.bucket.teacherAttendance,
          leaveRequests: prevCached!.bucket.leaveRequests || [],
          found: true,
        })
      : v.attendance !== 0
      ? loadAttendanceBucketPreferPartitioned({
          instituteId,
          useR2: true,
          readLegacyShard: () => fetchInstituteShard<AttendanceShard>({ instituteId, shardName: 'attendance' }),
        })
      : Promise.resolve({
          attendance: [] as AttendanceRecord[],
          teacherAttendance: [] as TeacherAttendanceRecord[],
          leaveRequests: [] as LeaveRequest[],
          found: false,
        }),
    !reuseGrades && v.grades !== 0
      ? fetchInstituteShard<GradesManifest>({ instituteId, shardName: 'grades' })
      : Promise.resolve(null),
    !reuseFinance && v.finance !== 0
      ? fetchInstituteShard<FinanceManifest>({ instituteId, shardName: 'finance' })
      : Promise.resolve(null),
    !reuseNotices && v.notices !== 0
      ? fetchInstituteShard<NoticesCompactShard>({ instituteId, shardName: 'notices' })
      : Promise.resolve(null),
    !reuseAccounts && v.accounts !== 0
      ? fetchInstituteShard<AccountsManifest>({ instituteId, shardName: 'accounts' })
      : Promise.resolve(null),
  ]);

  const [roster, grades, finance, accounts] = await Promise.all([
    reuseRoster
      ? Promise.resolve({
          institute: prevCached!.bucket.institute,
          classes: prevCached!.bucket.classes,
          subjects: prevCached!.bucket.subjects,
          teachers: prevCached!.bucket.teachers,
          students: prevCached!.bucket.students,
          timetable: prevCached!.bucket.timetable || [],
          studentHashes: prevCached!.studentHashes || {},
        })
      : loadRosterPartitioned(instituteId, metaInstitute, rosterRaw),
    reuseGrades
      ? Promise.resolve({
          grades: prevCached!.bucket.grades,
          classTests: prevCached!.bucket.classTests || [],
          homework: prevCached!.bucket.homework,
          hashes: prevCached!.gradesHashes || {},
        })
      : loadGradesPartitioned(instituteId, gradesRaw),
    reuseFinance
      ? Promise.resolve({
          fees: prevCached!.bucket.fees,
          payroll: prevCached!.bucket.payroll,
          hashes: prevCached!.financeHashes || {},
        })
      : loadFinancePartitioned(instituteId, financeRaw),
    reuseAccounts
      ? Promise.resolve({
          users: prevCached!.users,
          pushSubscriptions: prevCached!.bucket.pushSubscriptions || [],
          userHashes: prevCached!.userHashes || {},
        })
      : loadAccountsPartitioned(instituteId, accountsRaw),
  ]);
  const notices = reuseNotices
    ? {
        calendarEvents: prevCached!.bucket.calendarEvents,
        announcements: prevCached!.bucket.announcements,
      }
    : unpackNoticesCompact(instituteId, noticesRaw);

  const bucket: InstituteDataBucket = {
    institute: roster.institute,
    classes: roster.classes,
    subjects: roster.subjects,
    timetable: roster.timetable,
    teachers: roster.teachers,
    students: roster.students,
    attendance: attendance.attendance,
    teacherAttendance: attendance.teacherAttendance,
    leaveRequests: attendance.leaveRequests,
    grades: grades.grades,
    classTests: grades.classTests,
    homework: grades.homework,
    fees: finance.fees,
    payroll: finance.payroll,
    calendarEvents: notices.calendarEvents,
    announcements: notices.announcements,
    ...(accounts.pushSubscriptions.length > 0 ? { pushSubscriptions: accounts.pushSubscriptions } : {}),
    processedMutationIds: processedMutationIds.slice(-R2_MAX_MUTATION_IDS),
  };

  const state: CachedInstituteState = {
    versions: { ...v },
    bucket,
    users: accounts.users,
    userById: reuseAccounts && prevCached ? prevCached.userById : buildUserIndex(accounts.users),
    lastCheckedAt: Date.now(),
    studentHashes: roster.studentHashes,
    userHashes: accounts.userHashes,
    gradesHashes: grades.hashes,
    financeHashes: finance.hashes,
  };
  const pending = pendingDeferredReceipts.get(instituteId);
  if (pending) {
    const curCached = instituteCache.get(instituteId);
    if (curCached) return curCached;
  }
  instituteCache.set(instituteId, state);
  return state;
}

export async function loadInstituteSnapshot(
  instituteId: string,
  options?: { forceRefresh?: boolean }
): Promise<{ bucket: InstituteDataBucket; users: StoredUser[]; versionKey: string } | null> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const existingCached = instituteCache.get(instituteId);
  if (
    existingCached &&
    (pendingDeferredReceipts.has(instituteId) ||
      (!forceRefresh && Date.now() - existingCached.lastCheckedAt < SNAPSHOT_FRESH_TTL_MS))
  ) {
    return {
      bucket: existingCached.bucket,
      users: existingCached.users,
      versionKey: formatVersionsKey(existingCached.versions),
    };
  }

  const existingFlight = !forceRefresh ? inFlightSnapshots.get(instituteId) : undefined;
  if (existingFlight) return existingFlight;

  const versionsMatch = (a: ShardVersions, b: ShardVersions) =>
    a.roster === b.roster &&
    a.attendance === b.attendance &&
    a.grades === b.grades &&
    a.finance === b.finance &&
    a.notices === b.notices &&
    a.accounts === b.accounts;

  const task = (async (): Promise<{
    bucket: InstituteDataBucket;
    users: StoredUser[];
    versionKey: string;
  } | null> => {
    if (canUseCloud()) {
      const db = getAdminFirestore()!;
      try {
        const metaSnap = await db.collection('institutes').doc(instituteId).get();
        markCloudOk();
        if (metaSnap.exists) {
          const meta = metaSnap.data() as InstituteMetaDoc;
          const v = meta.versions || DEFAULT_VERSIONS;
          if (existingCached && versionsMatch(existingCached.versions, v)) {
            existingCached.lastCheckedAt = Date.now();
            return {
              bucket: existingCached.bucket,
              users: existingCached.users,
              versionKey: formatVersionsKey(v),
            };
          }
          const state = await hydrateFromR2(
            instituteId,
            meta.institute,
            v,
            meta.processedMutationIds || [],
            existingCached
          );
          return { bucket: state.bucket, users: state.users, versionKey: formatVersionsKey(v) };
        }
      } catch (err) {
        markCloudError(err);
      }
    }

    if (getR2Config().isConfigured) {
      try {
        const reg = await loadR2Registry(forceRefresh);
        const meta = reg.institutes[instituteId];
        if (meta) {
          const v = meta.versions || DEFAULT_VERSIONS;
          if (existingCached && versionsMatch(existingCached.versions, v)) {
            existingCached.lastCheckedAt = Date.now();
            return {
              bucket: existingCached.bucket,
              users: existingCached.users,
              versionKey: formatVersionsKey(v),
            };
          }
          const state = await hydrateFromR2(
            instituteId,
            meta.institute,
            v,
            meta.processedMutationIds || [],
            existingCached
          );
          return { bucket: state.bucket, users: state.users, versionKey: formatVersionsKey(v) };
        }

        const rosterRaw = await fetchInstituteShard<RosterManifest>({ instituteId, shardName: 'roster' });
        if (rosterRaw?.i) {
          const v: ShardVersions = { roster: 1, attendance: 1, grades: 1, finance: 1, notices: 1, accounts: 1 };
          const state = await hydrateFromR2(instituteId, rosterRaw.i, v, [], existingCached);
          return { bucket: state.bucket, users: state.users, versionKey: formatVersionsKey(v) };
        }
      } catch (err) {
        console.warn('[cloudStore] R2 loadInstituteSnapshot failed:', err instanceof Error ? err.message : err);
      }
    }

    const local = loadLocalStore();
    const bucket = local.institutes[instituteId];
    if (!bucket) return null;
    if (!Array.isArray(bucket.subjects)) bucket.subjects = [];
    if (!Array.isArray(bucket.timetable)) bucket.timetable = [];
    if (!Array.isArray(bucket.leaveRequests)) bucket.leaveRequests = [];
    if (!Array.isArray(bucket.classTests)) bucket.classTests = [];
    const lastMutId =
      bucket.processedMutationIds[bucket.processedMutationIds.length - 1] || '0';
    const localRev = localStoreRevisions.get(instituteId) || 0;
    return {
      bucket,
      users: local.users.filter((u) => u.instituteId === instituteId),
      versionKey: [
        'local',
        localRev,
        bucket.students.length,
        bucket.teachers.length,
        bucket.classes.length,
        bucket.subjects.length,
        bucket.fees.length,
        bucket.attendance.length,
        bucket.grades.length,
        bucket.classTests.length,
        bucket.processedMutationIds.length,
        lastMutId,
      ].join('-'),
    };
  })().finally(() => {
    if (!forceRefresh) {
      inFlightSnapshots.delete(instituteId);
    }
  });

  if (!forceRefresh) {
    inFlightSnapshots.set(instituteId, task);
  }
  return task;
}

export async function createInstituteSnapshot(params: {
  institute: Institute;
  adminUser: StoredUser;
  starterClass?: ClassSection;
  starterSubjects?: SubjectRecord[];
  starterTimetable?: TimetableSlot[];
  welcomeAnnouncement?: Announcement;
}): Promise<void> {
  const bucket: InstituteDataBucket = {
    institute: params.institute,
    classes: params.starterClass ? [params.starterClass] : [],
    subjects: params.starterSubjects || [],
    timetable: params.starterTimetable || [],
    students: [],
    attendance: [],
    leaveRequests: [],
    grades: [],
    classTests: [],
    homework: [],
    fees: [],
    teachers: [],
    payroll: [],
    teacherAttendance: [],
    calendarEvents: [],
    announcements: params.welcomeAnnouncement ? [params.welcomeAnnouncement] : [],
    processedMutationIds: [],
  };
  const users = [params.adminUser];
  const hasNotices = bucket.announcements.length > 0 || bucket.calendarEvents.length > 0;
  const versions: ShardVersions = {
    roster: 1,
    attendance: 0,
    grades: 0,
    finance: 0,
    notices: hasNotices ? 1 : 0,
    accounts: 1,
  };
  const compactMetaInstitute = compactInstituteMetaFields(params.institute);

  if (process.env.DISABLE_R2 === 'true') {
    mirrorLocalStoreSnapshot(params.institute.id, bucket, users);
    return;
  }

  if (!getR2Config().isConfigured) {
    throw new Error('Cloudflare R2 is not configured (set R2_URL and R2_SYNC_TOKEN).');
  }

  const tasks: Array<Promise<unknown>> = [
    saveRosterPartitioned(params.institute.id, params.institute, bucket),
    saveAccountsPartitioned(params.institute.id, users),
  ];
  if (hasNotices) {
    const noticesDoc = packNoticesCompact(bucket);
    assertR2ShardSizeLimit(params.institute.id, 'notices', noticesDoc);
    tasks.push(putInstituteShard({ instituteId: params.institute.id, shardName: 'notices', data: noticesDoc }));
  }
  await Promise.all(tasks);

  let savedToFirestore = false;
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const meta: InstituteMetaDoc = {
        institute: compactMetaInstitute,
        counts: { students: 0, teachers: 0, classes: bucket.classes.length },
        versions,
        processedMutationIds: [],
        storageBackend: 'r2-worker',
        updatedAt: new Date().toISOString(),
      };
      const batch = db.batch();
      batch.set(db.collection('institutes').doc(params.institute.id), meta);
      batch.set(db.collection('codeIndex').doc(params.institute.code), {
        instituteId: params.institute.id,
        name: params.institute.name,
        instituteType: params.institute.instituteType || 'School',
      });
      await batch.commit();
      savedToFirestore = true;
      markCloudOk();
    } catch (err) {
      if (!isFirestoreAccessError(err)) throw err;
      markCloudError(err);
    }
  }

  if (!savedToFirestore) {
    await withInstituteLock('__edunex_registry__', async () => {
      const reg = await loadR2Registry(true);
      reg.institutes[params.institute.id] = {
        institute: compactMetaInstitute,
        counts: { students: 0, teachers: 0, classes: bucket.classes.length },
        versions,
        processedMutationIds: [],
        storageBackend: 'r2-worker',
        updatedAt: new Date().toISOString(),
      };
      reg.codeIndex[params.institute.code] = {
        instituteId: params.institute.id,
        name: params.institute.name,
        instituteType: params.institute.instituteType || 'School',
      };
      await saveR2Registry(reg);
    });
  }

  await syncR2AuthIndexForInstitute(params.institute.id, [], users);

  instituteCache.set(params.institute.id, {
    versions,
    bucket,
    users,
    userById: buildUserIndex(users),
    lastCheckedAt: Date.now(),
  });
  mirrorLocalStoreSnapshot(params.institute.id, bucket, users);
}

export async function saveInstituteSnapshot(params: {
  instituteId: string;
  prevBucket?: InstituteDataBucket;
  nextBucket: InstituteDataBucket;
  prevUsers: StoredUser[];
  nextUsers: StoredUser[];
  changedShards?: CoreShardName[];
  auditEvent?: AuditEventInput;
}): Promise<string | undefined> {
  const { instituteId, nextBucket, prevUsers, nextUsers, auditEvent } = params;
  const compactMetaInstitute = compactInstituteMetaFields(nextBucket.institute);

  if (process.env.DISABLE_R2 === 'true') {
    mirrorLocalStoreSnapshot(instituteId, nextBucket, nextUsers);
    if (!params.changedShards || params.changedShards.includes('attendance')) {
      await syncPartitionedAttendanceShards({
        instituteId,
        prevBucket: params.prevBucket,
        nextBucket,
        useR2: false,
      });
    }
    if (auditEvent) appendLocalAuditLog(instituteId, auditEvent);
    return undefined;
  }

  if (!getR2Config().isConfigured) {
    throw new Error('Cloudflare R2 is not configured (set R2_URL and R2_SYNC_TOKEN).');
  }

  const cached = instituteCache.get(instituteId);
  let existingMetaVersions: ShardVersions | undefined = cached?.versions;
  let useFirestoreMeta = false;

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      if (!existingMetaVersions) {
        const metaSnap = await db.collection('institutes').doc(instituteId).get();
        existingMetaVersions = metaSnap.exists ? (metaSnap.data() as InstituteMetaDoc).versions : undefined;
      }
      useFirestoreMeta = true;
      markCloudOk();
    } catch (err) {
      if (!isFirestoreAccessError(err)) throw err;
      markCloudError(err);
    }
  }

  if (!useFirestoreMeta && !existingMetaVersions) {
    const reg = await loadR2Registry(true);
    existingMetaVersions = reg.institutes[instituteId]?.versions;
  }

  const pendingReceipt = pendingDeferredReceipts.get(instituteId);
  if (pendingReceipt) {
    clearTimeout(pendingReceipt.timer);
    pendingDeferredReceipts.delete(instituteId);
  }

  const nextVersions: ShardVersions = { ...(existingMetaVersions || DEFAULT_VERSIONS) };
  const shardsToWrite = new Set<CoreShardName>(
    !existingMetaVersions || !params.changedShards
      ? ['roster', 'attendance', 'grades', 'finance', 'notices', 'accounts']
      : params.changedShards
  );
  if (pendingReceipt) {
    shardsToWrite.add('grades');
  }
  if (prevUsers !== nextUsers && JSON.stringify(prevUsers) !== JSON.stringify(nextUsers)) {
    shardsToWrite.add('accounts');
  }

  if (shardsToWrite.size === 0) {
    if (auditEvent) {
      const entry = appendLocalAuditLog(instituteId, auditEvent);
      await saveAuditEntryToR2Monthly(instituteId, entry).catch((err) => {
        console.warn('[cloudStore] R2 monthly audit write failed:', err instanceof Error ? err.message : err);
      });
    }
    if (cached) {
      cached.lastCheckedAt = Date.now();
      cached.bucket = nextBucket;
    }
    return formatVersionsKey(nextVersions);
  }

  let nextStudentHashes = cached?.studentHashes;
  let nextUserHashes = cached?.userHashes;
  let nextGradesHashes = cached?.gradesHashes;
  let nextFinanceHashes = cached?.financeHashes;

  const writeTasks: Array<Promise<void>> = [];
  for (const shard of shardsToWrite) {
    nextVersions[shard] = Math.max(1, (nextVersions[shard] || 0) + 1);
    switch (shard) {
      case 'roster':
        writeTasks.push(
          saveRosterPartitioned(instituteId, nextBucket.institute, nextBucket, cached?.studentHashes).then((res) => {
            nextStudentHashes = res.hashes;
          })
        );
        break;
      case 'attendance':
        writeTasks.push(
          syncPartitionedAttendanceShards({
            instituteId,
            prevBucket: params.prevBucket || cached?.bucket,
            nextBucket,
            useR2: true,
          }).then(async () => {
            if (isR2PartitionedWorkerUnsupported()) {
              const legacyAtt = packLegacyAttendance(nextBucket);
              assertR2ShardSizeLimit(instituteId, 'attendance', legacyAtt);
              await putInstituteShard({ instituteId, shardName: 'attendance', data: legacyAtt });
            }
          })
        );
        break;
      case 'grades':
        writeTasks.push(
          saveGradesPartitioned(instituteId, nextBucket, cached?.gradesHashes).then((res) => {
            nextGradesHashes = res.hashes;
          })
        );
        break;
      case 'finance':
        writeTasks.push(
          saveFinancePartitioned(instituteId, nextBucket, cached?.financeHashes).then((res) => {
            nextFinanceHashes = res.hashes;
          })
        );
        break;
      case 'notices': {
        const noticesDoc = packNoticesCompact(nextBucket);
        assertR2ShardSizeLimit(instituteId, 'notices', noticesDoc);
        writeTasks.push(
          putInstituteShard({ instituteId, shardName: 'notices', data: noticesDoc }).then(() => undefined)
        );
        break;
      }
      case 'accounts':
        writeTasks.push(
          saveAccountsPartitioned(
            instituteId,
            nextUsers,
            nextBucket.pushSubscriptions ??
              params.prevBucket?.pushSubscriptions ??
              cached?.bucket.pushSubscriptions,
            cached?.userHashes
          ).then((res) => {
            nextUserHashes = res.hashes;
          })
        );
        break;
    }
  }

  await Promise.all(writeTasks);

  const metaDoc: InstituteMetaDoc = {
    institute: compactMetaInstitute,
    counts: {
      students: nextBucket.students.length,
      teachers: nextBucket.teachers.length,
      classes: nextBucket.classes.length,
    },
    versions: nextVersions,
    processedMutationIds: dedupeTailIds(nextBucket.processedMutationIds),
    storageBackend: 'r2-worker',
    updatedAt: new Date().toISOString(),
  };

  const prevCode = (params.prevBucket?.institute?.code || cached?.bucket.institute?.code || '')
    .trim()
    .toUpperCase();
  const nextCode = (nextBucket.institute.code || '').trim().toUpperCase();

  if (useFirestoreMeta) {
    try {
      const db = getAdminFirestore()!;
      if (nextCode && prevCode !== nextCode) {
        const batch = db.batch();
        batch.set(db.collection('institutes').doc(instituteId), metaDoc);
        batch.set(db.collection('codeIndex').doc(nextCode), {
          instituteId,
          name: nextBucket.institute.name,
          instituteType: nextBucket.institute.instituteType || 'School',
        });
        if (prevCode) {
          batch.delete(db.collection('codeIndex').doc(prevCode));
        }
        await batch.commit();
      } else {
        await db.collection('institutes').doc(instituteId).set(metaDoc);
      }
    } catch (err) {
      if (!isFirestoreAccessError(err)) throw err;
      markCloudError(err);
      useFirestoreMeta = false;
    }
  }

  if (!useFirestoreMeta) {
    await withInstituteLock('__edunex_registry__', async () => {
      const reg = await loadR2Registry(true);
      reg.institutes[instituteId] = metaDoc;
      if (prevCode && nextCode && prevCode !== nextCode) {
        delete reg.codeIndex[prevCode];
      }
      if (nextCode) {
        reg.codeIndex[nextCode] = {
          instituteId,
          name: nextBucket.institute.name,
          instituteType: nextBucket.institute.instituteType || 'School',
        };
      }
      await saveR2Registry(reg);
    });
  }

  if (shardsToWrite.has('accounts')) {
    await syncR2AuthIndexForInstitute(instituteId, prevUsers, nextUsers);
  }

  if (auditEvent) {
    const entry = appendLocalAuditLog(instituteId, auditEvent);
    await saveAuditEntryToR2Monthly(instituteId, entry).catch((err) => {
      console.warn('[cloudStore] R2 monthly audit write failed:', err instanceof Error ? err.message : err);
    });
  }

  instituteCache.set(instituteId, {
    versions: nextVersions,
    bucket: nextBucket,
    users: nextUsers,
    userById: buildUserIndex(nextUsers),
    lastCheckedAt: Date.now(),
    studentHashes: nextStudentHashes,
    userHashes: nextUserHashes,
    gradesHashes: nextGradesHashes,
    financeHashes: nextFinanceHashes,
  });
  mirrorLocalStoreSnapshot(instituteId, nextBucket, nextUsers);
  return formatVersionsKey(nextVersions);
}

/**
 * Coalesces high-frequency student/parent read-receipts (`seenBy`) into batched
 * R2 + Firestore flushes (5s window or 250 receipts), slashing daily write volume
 * by 10x–50x for 50K+ student campuses while updating in-memory state immediately.
 */
export async function queueDeferredReceiptSave(params: {
  instituteId: string;
  nextBucket: InstituteDataBucket;
  users: StoredUser[];
  count?: number;
}): Promise<string | undefined> {
  const { instituteId, nextBucket, users, count = 1 } = params;

  if (process.env.DISABLE_R2 === 'true') {
    mirrorLocalStoreSnapshot(instituteId, nextBucket, users);
    return getCachedInstituteSyncVersion(instituteId);
  }

  const cached = instituteCache.get(instituteId);
  const nextVersions: ShardVersions = {
    ...(cached?.versions || DEFAULT_VERSIONS),
    grades: Math.max(1, (cached?.versions.grades || 0) + 1),
  };

  instituteCache.set(instituteId, {
    versions: nextVersions,
    bucket: nextBucket,
    users,
    userById: cached ? cached.userById : buildUserIndex(users),
    lastCheckedAt: Date.now(),
    studentHashes: cached?.studentHashes,
    userHashes: cached?.userHashes,
    gradesHashes: cached?.gradesHashes,
    financeHashes: cached?.financeHashes,
  });
  mirrorLocalStoreSnapshot(instituteId, nextBucket, users);

  const existing = pendingDeferredReceipts.get(instituteId);
  const nextCount = (existing?.queuedCount || 0) + count;
  if (existing) {
    clearTimeout(existing.timer);
  }

  if (nextCount >= DEFERRED_RECEIPT_BATCH_LIMIT) {
    pendingDeferredReceipts.delete(instituteId);
    return saveInstituteSnapshot({
      instituteId,
      nextBucket,
      prevUsers: users,
      nextUsers: users,
      changedShards: ['grades'],
    });
  }

  const timer = setTimeout(() => {
    void flushPendingReceiptSaves(instituteId).catch((err) => {
      console.warn('[cloudStore] Deferred receipt flush failed:', err instanceof Error ? err.message : err);
    });
  }, DEFERRED_RECEIPT_FLUSH_MS);
  if (typeof timer.unref === 'function') timer.unref();

  pendingDeferredReceipts.set(instituteId, {
    bucket: nextBucket,
    users,
    queuedCount: nextCount,
    timer,
  });

  return formatVersionsKey(nextVersions);
}

export async function flushPendingReceiptSaves(instituteId?: string): Promise<void> {
  const ids = instituteId ? [instituteId] : Array.from(pendingDeferredReceipts.keys());
  for (const id of ids) {
    await withInstituteLock(id, async () => {
      const pending = pendingDeferredReceipts.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      pendingDeferredReceipts.delete(id);
      const cached = instituteCache.get(id);
      await saveInstituteSnapshot({
        instituteId: id,
        nextBucket: cached?.bucket || pending.bucket,
        prevUsers: cached?.users || pending.users,
        nextUsers: cached?.users || pending.users,
        changedShards: ['grades'],
      });
    });
  }
}

export async function findInstituteUserById(
  instituteId: string,
  userId: string
): Promise<StoredUser | null> {
  const cached = instituteCache.get(instituteId);
  if (cached && Date.now() - cached.lastCheckedAt < CACHE_TTL_MS) {
    return cached.userById.get(userId) || null;
  }
  const snap = await loadInstituteSnapshot(instituteId);
  if (snap) {
    const refreshed = instituteCache.get(instituteId);
    if (refreshed) return refreshed.userById.get(userId) || null;
    return snap.users.find((u) => u.id === userId) || null;
  }
  if (getR2Config().isConfigured) {
    try {
      const accountsRaw = await fetchInstituteShard<AccountsManifest>({
        instituteId,
        shardName: 'accounts',
      });
      if (accountsRaw) {
        const { users } = await loadAccountsPartitioned(instituteId, accountsRaw);
        const match = users.find((u) => u.id === userId);
        if (match) return match;
      }
    } catch (err) {
      console.warn('[cloudStore] R2 findInstituteUserById failed:', err instanceof Error ? err.message : err);
    }
  }
  const local = loadLocalStore();
  return local.users.find((u) => u.instituteId === instituteId && u.id === userId) || null;
}

export async function loadAttendanceOnDemand(
  params: Parameters<typeof queryAttendanceOnDemand>[0]
) {
  return queryAttendanceOnDemand(params);
}

export async function listAuditLogs(
  instituteId: string,
  maxItems: number = 80
): Promise<StoredAuditLog[]> {
  const limitCount = Math.max(1, Math.min(R2_MAX_AUDIT_PER_MONTH, Math.floor(maxItems)));
  const r2Logs = await readAuditLogsFromR2Monthly(instituteId, limitCount);
  if (r2Logs && r2Logs.length > 0) {
    auditMemoryCache.set(instituteId, r2Logs);
    return r2Logs;
  }
  return readLocalAuditLogs(instituteId).slice(0, limitCount);
}

export async function listInstitutePushSubscriptions(
  instituteId: string,
  forceRefresh = false
): Promise<StoredPushSubscription[]> {
  const snap = await loadInstituteSnapshot(instituteId, forceRefresh ? { forceRefresh: true } : undefined);
  return snap?.bucket.pushSubscriptions || [];
}

export async function upsertUserPushSubscription(params: {
  instituteId: string;
  userId: string;
  role: UserRole;
  endpoint: string;
  keys: { p256dh: string; auth: string };
  userAgent?: string;
}): Promise<StoredPushSubscription[]> {
  return withInstituteLock(params.instituteId, async () => {
    const snap = await loadInstituteSnapshot(params.instituteId, { forceRefresh: true });
    if (!snap) {
      throw new Error('Institute data could not be loaded; push subscription was not saved.');
    }
    const prevSubs = [...(snap.bucket.pushSubscriptions || [])];
    const nowIso = new Date().toISOString();
    const existing = prevSubs.find((s) => s.endpoint === params.endpoint);

    const nextSub: StoredPushSubscription = {
      id: existing?.id || `ps-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      instituteId: params.instituteId,
      userId: params.userId,
      role: params.role,
      endpoint: params.endpoint,
      keys: params.keys,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    const nextSubs = [...prevSubs.filter((s) => s.endpoint !== params.endpoint), nextSub].slice(-R2_MAX_PUSH_SUBS);
    await saveInstituteSnapshot({
      instituteId: params.instituteId,
      prevBucket: snap.bucket,
      nextBucket: { ...snap.bucket, pushSubscriptions: nextSubs },
      prevUsers: snap.users,
      nextUsers: snap.users,
      changedShards: ['accounts'],
    });
    return nextSubs;
  });
}

export async function removeInstitutePushSubscriptions(params: {
  instituteId: string;
  userId?: string;
  endpoints: string[];
}): Promise<number> {
  if (params.endpoints.length === 0) return 0;
  return withInstituteLock(params.instituteId, async () => {
    const snap = await loadInstituteSnapshot(params.instituteId, { forceRefresh: true });
    if (!snap) return 0;
    const prevSubs = [...(snap.bucket.pushSubscriptions || [])];
    const endpointSet = new Set(params.endpoints);
    const nextSubs = prevSubs.filter((s) => {
      if (!endpointSet.has(s.endpoint)) return true;
      if (params.userId && s.userId !== params.userId) return true;
      return false;
    });
    if (nextSubs.length === prevSubs.length) return 0;

    await saveInstituteSnapshot({
      instituteId: params.instituteId,
      prevBucket: snap.bucket,
      nextBucket: { ...snap.bucket, pushSubscriptions: nextSubs },
      prevUsers: snap.users,
      nextUsers: snap.users,
      changedShards: ['accounts'],
    });
    return prevSubs.length - nextSubs.length;
  });
}

// ── Admin Email OTP Challenge Store (Firestore private collection + local fallback) ──
const otpMemoryCache = new Map<string, StoredOtpChallenge>();

function getSafeOtpFilePath(): string {
  const baseDir = process.env.STORE_DIR
    ? path.resolve(process.env.STORE_DIR)
    : process.env.VERCEL
    ? '/tmp/campus-data'
    : path.resolve(process.cwd(), 'data');
  return path.join(baseDir, 'email_otp_challenges.json');
}

function readLocalOtpMap(): Record<string, StoredOtpChallenge> {
  try {
    const filePath = getSafeOtpFilePath();
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, StoredOtpChallenge>;
    }
  } catch {
    // Ignore unreadable local cache
  }
  return {};
}

function writeLocalOtpMap(map: Record<string, StoredOtpChallenge>): void {
  try {
    const now = Date.now();
    const pruned: Record<string, StoredOtpChallenge> = {};
    for (const [k, v] of Object.entries(map)) {
      if (v && typeof v.expiresAt === 'number' && v.expiresAt > now) {
        pruned[k] = v;
      }
    }
    const filePath = getSafeOtpFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(pruned), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

export async function getOtpChallengeRecord(challengeId: string): Promise<StoredOtpChallenge | null> {
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const snap = await db.collection('auth_otp_challenges').doc(challengeId).get();
      markCloudOk();
      if (snap.exists) {
        const data = snap.data() as StoredOtpChallenge;
        otpMemoryCache.set(challengeId, data);
        return data;
      }
      otpMemoryCache.delete(challengeId);
      return null;
    } catch (err) {
      markCloudError(err);
    }
  }
  const mem = otpMemoryCache.get(challengeId);
  if (mem) return mem;
  const localMap = readLocalOtpMap();
  const localRecord = localMap[challengeId] || null;
  if (localRecord) otpMemoryCache.set(challengeId, localRecord);
  return localRecord;
}

export async function saveOtpChallengeRecord(
  challengeId: string,
  record: StoredOtpChallenge
): Promise<void> {
  otpMemoryCache.set(challengeId, record);
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      await db.collection('auth_otp_challenges').doc(challengeId).set(record);
      markCloudOk();
      return;
    } catch (err) {
      markCloudError(err);
    }
  }
  const localMap = readLocalOtpMap();
  localMap[challengeId] = record;
  writeLocalOtpMap(localMap);
}

export async function deleteOtpChallengeRecord(challengeId: string): Promise<void> {
  otpMemoryCache.delete(challengeId);
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      await db.collection('auth_otp_challenges').doc(challengeId).delete();
      markCloudOk();
    } catch (err) {
      markCloudError(err);
    }
  }
  const localMap = readLocalOtpMap();
  if (localMap[challengeId]) {
    delete localMap[challengeId];
    writeLocalOtpMap(localMap);
  }
}

// ── Owner FCM Device Token & Web Push Store (Cloudflare R2 durable + Firestore mirror + local fallback) ──
export type { OwnerAlertsStorageMode, OwnerFcmPlatform, StoredOwnerFcmToken };

export interface OwnerFcmTokenSummary {
  id: string;
  tokenMask: string;
  ownerEmail: string;
  platform: OwnerFcmPlatform;
  deviceLabel: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  lastNotifiedAt: string | null;
  lastFailureCode: string | null;
}

export interface OwnerFcmStorageStatus {
  storageMode: OwnerAlertsStorageMode;
  r2Configured: boolean;
  r2Healthy: boolean | null;
  firestoreAvailable: boolean;
  lastCloudError: string | null;
}

export interface OwnerAlertsSnapshot {
  tokens: OwnerFcmTokenSummary[];
  activeTokens: string[];
  webPushSubs: StoredPushSubscription[];
  storage: OwnerFcmStorageStatus;
}

const OWNER_FCM_COLLECTION = 'owner_fcm_tokens';
const ownerFcmMemoryCache = new Map<string, StoredOwnerFcmToken>();
let ownerWebPushMemoryCache: StoredPushSubscription[] = [];
let ownerDeletedFcmTombstones: Record<string, string> = {};
let ownerAlertsLockQueue: Promise<unknown> = Promise.resolve();
let lastR2AlertsError: string | null = null;
let lastFirestoreAlertsError: string | null = null;
let lastR2AlertsHealthy: boolean | null = null;

function withOwnerAlertsLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = ownerAlertsLockQueue.then(fn, fn);
  ownerAlertsLockQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function getSafeOwnerFcmFilePath(): string {
  const baseDir = process.env.STORE_DIR
    ? path.resolve(process.env.STORE_DIR)
    : process.env.VERCEL
    ? '/tmp/campus-data'
    : path.resolve(process.cwd(), 'data');
  return path.join(baseDir, 'owner_fcm_tokens.json');
}

function getSafeOwnerWebPushFilePath(): string {
  const baseDir = process.env.STORE_DIR
    ? path.resolve(process.env.STORE_DIR)
    : process.env.VERCEL
    ? '/tmp/campus-data'
    : path.resolve(process.cwd(), 'data');
  return path.join(baseDir, 'owner_web_push.json');
}

function hashOwnerFcmToken(token: string): string {
  const digest = crypto.createHash('sha256').update(token).digest('hex').slice(0, 32);
  return `fcm_${digest}`;
}

function maskOwnerFcmToken(token: string): string {
  const trimmed = String(token || '').trim();
  if (trimmed.length <= 10) return '****';
  return `...${trimmed.slice(-8)}`;
}

function toOwnerFcmSummary(rec: StoredOwnerFcmToken): OwnerFcmTokenSummary {
  return {
    id: rec.id,
    tokenMask: maskOwnerFcmToken(rec.token),
    ownerEmail: rec.ownerEmail,
    platform: rec.platform,
    deviceLabel: rec.deviceLabel || `${rec.platform.toUpperCase()} device`,
    active: Boolean(rec.active),
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    lastNotifiedAt: rec.lastNotifiedAt || null,
    lastFailureCode: rec.lastFailureCode || null,
  };
}

function readLocalOwnerFcmMap(): Record<string, StoredOwnerFcmToken> {
  try {
    const filePath = getSafeOwnerFcmFilePath();
    if (!fs.existsSync(filePath)) return {};
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object') {
      return parsed as Record<string, StoredOwnerFcmToken>;
    }
  } catch {
    // Ignore unreadable local cache
  }
  return {};
}

function writeLocalOwnerFcmMap(map: Record<string, StoredOwnerFcmToken>): void {
  try {
    const entries = Object.entries(map)
      .filter(([, v]) => v && typeof v.id === 'string' && typeof v.token === 'string')
      .sort((a, b) => compareIsoAsc(String(b[1].updatedAt || ''), String(a[1].updatedAt || '')))
      .slice(0, OWNER_FCM_MAX_TOKENS);
    const pruned: Record<string, StoredOwnerFcmToken> = {};
    for (const [k, v] of entries) {
      pruned[k] = v;
    }
    const filePath = getSafeOwnerFcmFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(pruned), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

function readLocalOwnerWebPushList(): StoredPushSubscription[] {
  try {
    const filePath = getSafeOwnerWebPushFilePath();
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => sanitizeOwnerWebPushSubscription(item as Partial<StoredPushSubscription>))
        .filter((item): item is StoredPushSubscription => Boolean(item));
    }
  } catch {
    // Ignore unreadable local cache
  }
  return [];
}

function writeLocalOwnerWebPushList(subs: StoredPushSubscription[]): void {
  try {
    const pruned = subs.slice(0, OWNER_WEB_PUSH_MAX_SUBS);
    const filePath = getSafeOwnerWebPushFilePath();
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(pruned), 'utf8');
  } catch {
    // Non-fatal in read-only runtimes
  }
}

function recordOwnerR2Error(err: unknown): void {
  lastR2AlertsHealthy = false;
  lastR2AlertsError = `R2: ${sanitizeCloudErrorMessage(err)}`.slice(0, 220);
}

function clearOwnerR2Error(): void {
  lastR2AlertsHealthy = true;
  lastR2AlertsError = null;
}

function recordOwnerFirestoreError(err: unknown): void {
  lastFirestoreAlertsError = `Firestore: ${sanitizeCloudErrorMessage(err)}`.slice(0, 220);
}

function clearOwnerFirestoreError(): void {
  lastFirestoreAlertsError = null;
}

function hydrateMemoryFromOwnerAlertsDoc(doc: OwnerAlertsR2Doc): void {
  ownerFcmMemoryCache.clear();
  for (const rec of doc.fcm) {
    ownerFcmMemoryCache.set(rec.id, rec);
  }
  ownerWebPushMemoryCache = [...doc.webPush];
  ownerDeletedFcmTombstones = normalizeDeletedFcmTombstones(doc.deletedFcmIds);
}

async function readOwnerAlertsFromR2Safe(): Promise<OwnerAlertsR2Doc | null> {
  if (!getR2Config().isConfigured) return null;
  try {
    const doc = await loadOwnerAlertsDocFromR2();
    hydrateMemoryFromOwnerAlertsDoc(doc);
    clearOwnerR2Error();
    return doc;
  } catch (err) {
    recordOwnerR2Error(err);
    return null;
  }
}

async function readOwnerFcmFromFirestoreSafe(): Promise<StoredOwnerFcmToken[] | null> {
  if (!canUseCloud()) return null;
  const db = getAdminFirestore()!;
  try {
    const snap = await db
      .collection(OWNER_FCM_COLLECTION)
      .limit(OWNER_FCM_MAX_TOKENS)
      .get();
    markCloudOk();
    clearOwnerFirestoreError();
    const records: StoredOwnerFcmToken[] = [];
    for (const doc of snap.docs) {
      const rec = sanitizeOwnerFcmRecord(doc.data() as Partial<StoredOwnerFcmToken>, doc.id);
      if (rec) {
        records.push(rec);
      }
    }
    return records;
  } catch (err) {
    markCloudError(err);
    recordOwnerFirestoreError(err);
    return null;
  }
}

export function getOwnerFcmStorageStatus(): OwnerFcmStorageStatus {
  const r2Configured = getR2Config().isConfigured;
  const firestoreAvailable = canUseCloud();
  const storageMode: OwnerAlertsStorageMode = r2Configured
    ? 'r2'
    : firestoreAvailable
    ? 'firestore'
    : 'local';
  const combinedError =
    r2Configured
      ? lastR2AlertsError || lastFirestoreAlertsError
      : lastFirestoreAlertsError || lastR2AlertsError;
  return {
    storageMode,
    r2Configured,
    r2Healthy: r2Configured ? lastR2AlertsHealthy : null,
    firestoreAvailable,
    lastCloudError: combinedError,
  };
}

export async function loadOwnerAlertsSnapshot(): Promise<OwnerAlertsSnapshot> {
  const r2Configured = getR2Config().isConfigured;
  const [r2Doc, firestoreRecords] = await Promise.all([
    r2Configured ? readOwnerAlertsFromR2Safe() : Promise.resolve(null),
    readOwnerFcmFromFirestoreSafe(),
  ]);

  let fcmRecords: StoredOwnerFcmToken[];
  if (r2Doc || firestoreRecords) {
    const tombstones = r2Doc?.deletedFcmIds || ownerDeletedFcmTombstones;
    fcmRecords = mergeOwnerFcmRecords(r2Doc?.fcm || [], firestoreRecords || [], tombstones);
    ownerFcmMemoryCache.clear();
    for (const rec of fcmRecords) {
      ownerFcmMemoryCache.set(rec.id, rec);
    }
  } else {
    const localMap = readLocalOwnerFcmMap();
    for (const [k, v] of Object.entries(localMap)) {
      const sanitized = sanitizeOwnerFcmRecord(v, k);
      if (sanitized && !ownerFcmMemoryCache.has(sanitized.id)) {
        ownerFcmMemoryCache.set(sanitized.id, sanitized);
      }
    }
    fcmRecords = Array.from(ownerFcmMemoryCache.values())
      .sort((a, b) => compareIsoAsc(b.updatedAt, a.updatedAt))
      .slice(0, OWNER_FCM_MAX_TOKENS);
  }

  let webPushSubs: StoredPushSubscription[];
  if (r2Doc) {
    webPushSubs = r2Doc.webPush;
  } else {
    const localSubs = readLocalOwnerWebPushList();
    if (localSubs.length > 0 && ownerWebPushMemoryCache.length === 0) {
      ownerWebPushMemoryCache = localSubs;
    }
    webPushSubs = ownerWebPushMemoryCache;
  }

  const activeSet = new Set<string>();
  for (const rec of fcmRecords) {
    if (rec.active && rec.token.trim()) {
      activeSet.add(rec.token.trim());
    }
  }

  return {
    tokens: fcmRecords.map(toOwnerFcmSummary),
    activeTokens: Array.from(activeSet),
    webPushSubs,
    storage: getOwnerFcmStorageStatus(),
  };
}

export async function listActiveOwnerFcmTokens(): Promise<string[]> {
  const snapshot = await loadOwnerAlertsSnapshot();
  return snapshot.activeTokens;
}

export async function listOwnerFcmTokenSummaries(): Promise<OwnerFcmTokenSummary[]> {
  const snapshot = await loadOwnerAlertsSnapshot();
  return snapshot.tokens;
}

export async function upsertOwnerFcmToken(params: {
  token: string;
  ownerEmail: string;
  ownerUid: string;
  platform: OwnerFcmPlatform;
  deviceLabel?: string;
}): Promise<OwnerFcmTokenSummary> {
  return withOwnerAlertsLock(async () => {
    const cleanToken = params.token.trim();
    const id = hashOwnerFcmToken(cleanToken);
    const nowIso = new Date().toISOString();
    const cleanLabel = params.deviceLabel
      ? params.deviceLabel.replace(/[\r\n\0<>]/g, '').trim().slice(0, 60)
      : undefined;

    const r2Configured = getR2Config().isConfigured;
    let currentDoc: OwnerAlertsR2Doc = normalizeOwnerAlertsDoc({
      fcm: Array.from(ownerFcmMemoryCache.values()),
      webPush: ownerWebPushMemoryCache,
      deletedFcmIds: ownerDeletedFcmTombstones,
    });
    if (r2Configured) {
      try {
        currentDoc = await loadOwnerAlertsDocFromR2();
        clearOwnerR2Error();
      } catch (err) {
        recordOwnerR2Error(err);
        throw new Error(`Failed to read owner alerts from Cloudflare R2: ${sanitizeCloudErrorMessage(err)}`);
      }
    } else {
      const localMap = readLocalOwnerFcmMap();
      currentDoc = normalizeOwnerAlertsDoc({
        fcm: Object.values(localMap),
        webPush: readLocalOwnerWebPushList(),
        deletedFcmIds: ownerDeletedFcmTombstones,
      });
    }

    const existing =
      currentDoc.fcm.find((r) => r.id === id) ||
      ownerFcmMemoryCache.get(id) ||
      readLocalOwnerFcmMap()[id];

    const record: StoredOwnerFcmToken = {
      id,
      token: cleanToken,
      ownerEmail: params.ownerEmail.trim().toLowerCase(),
      ownerUid: params.ownerUid.trim().slice(0, 128),
      platform: params.platform,
      ...(cleanLabel
        ? { deviceLabel: cleanLabel }
        : existing?.deviceLabel
        ? { deviceLabel: existing.deviceLabel }
        : {}),
      active: true,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
      ...(existing?.lastNotifiedAt ? { lastNotifiedAt: existing.lastNotifiedAt } : {}),
    };

    const nextTombstones = { ...(currentDoc.deletedFcmIds || {}) };
    delete nextTombstones[id];
    const nextFcm = [record, ...currentDoc.fcm.filter((r) => r.id !== id)].slice(
      0,
      OWNER_FCM_MAX_TOKENS
    );

    if (r2Configured) {
      try {
        const saved = await saveOwnerAlertsDocToR2({
          ...currentDoc,
          fcm: nextFcm,
          deletedFcmIds: nextTombstones,
        });
        hydrateMemoryFromOwnerAlertsDoc(saved);
        clearOwnerR2Error();
      } catch (err) {
        recordOwnerR2Error(err);
        throw new Error(`Failed to persist FCM token to Cloudflare R2: ${sanitizeCloudErrorMessage(err)}`);
      }
    }

    if (canUseCloud()) {
      const db = getAdminFirestore()!;
      try {
        await db.collection(OWNER_FCM_COLLECTION).doc(id).set(record);
        markCloudOk();
        clearOwnerFirestoreError();
      } catch (err) {
        markCloudError(err);
        recordOwnerFirestoreError(err);
      }
    }

    ownerFcmMemoryCache.set(id, record);
    delete ownerDeletedFcmTombstones[id];
    if (!r2Configured) {
      const localMap = readLocalOwnerFcmMap();
      localMap[id] = record;
      writeLocalOwnerFcmMap(localMap);
    }
    return toOwnerFcmSummary(record);
  });
}

export async function deactivateOwnerFcmTokens(
  tokens: string[],
  failureCode = 'unregistered'
): Promise<number> {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => t.trim()).filter(Boolean)));
  if (uniqueTokens.length === 0) return 0;

  return withOwnerAlertsLock(async () => {
    const nowIso = new Date().toISOString();
    const safeCode = String(failureCode || 'unregistered').slice(0, 80);
    const idSet = new Set(uniqueTokens.map(hashOwnerFcmToken));
    const r2Configured = getR2Config().isConfigured;
    let updated = 0;

    if (r2Configured) {
      try {
        const doc = await loadOwnerAlertsDocFromR2();
        const seenIds = new Set<string>();
        const nextFcm = doc.fcm.map((rec) => {
          seenIds.add(rec.id);
          if (idSet.has(rec.id) && rec.active) {
            updated++;
            return {
              ...rec,
              active: false,
              invalidatedAt: nowIso,
              updatedAt: nowIso,
              lastFailureCode: safeCode,
            };
          }
          return rec;
        });
        for (const id of idSet) {
          if (seenIds.has(id)) continue;
          const cached = ownerFcmMemoryCache.get(id);
          if (cached && cached.active && !doc.deletedFcmIds?.[id]) {
            updated++;
            nextFcm.unshift({
              ...cached,
              active: false,
              invalidatedAt: nowIso,
              updatedAt: nowIso,
              lastFailureCode: safeCode,
            });
          }
        }
        if (updated > 0) {
          const saved = await saveOwnerAlertsDocToR2({ ...doc, fcm: nextFcm });
          hydrateMemoryFromOwnerAlertsDoc(saved);
        }
        clearOwnerR2Error();
      } catch (err) {
        recordOwnerR2Error(err);
      }
    }

    const localMap = readLocalOwnerFcmMap();
    for (const id of idSet) {
      const cached = ownerFcmMemoryCache.get(id) || localMap[id];
      if (cached && cached.active) {
        const next: StoredOwnerFcmToken = {
          ...cached,
          active: false,
          invalidatedAt: nowIso,
          updatedAt: nowIso,
          lastFailureCode: safeCode,
        };
        ownerFcmMemoryCache.set(id, next);
        localMap[id] = next;
        if (!r2Configured) updated++;
      }
      if (canUseCloud()) {
        const db = getAdminFirestore()!;
        try {
          await db.collection(OWNER_FCM_COLLECTION).doc(id).set(
            {
              active: false,
              invalidatedAt: nowIso,
              updatedAt: nowIso,
              lastFailureCode: safeCode,
            },
            { merge: true }
          );
          markCloudOk();
          clearOwnerFirestoreError();
        } catch (err) {
          markCloudError(err);
          recordOwnerFirestoreError(err);
        }
      }
    }
    if (!r2Configured) {
      writeLocalOwnerFcmMap(localMap);
    }
    return updated;
  });
}

export async function markOwnerFcmTokensNotified(tokens: string[]): Promise<void> {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => t.trim()).filter(Boolean)));
  if (uniqueTokens.length === 0) return;

  await withOwnerAlertsLock(async () => {
    const nowIso = new Date().toISOString();
    const idSet = new Set(uniqueTokens.map(hashOwnerFcmToken));
    const r2Configured = getR2Config().isConfigured;

    if (r2Configured) {
      try {
        const doc = await loadOwnerAlertsDocFromR2();
        let changed = false;
        const nextFcm = doc.fcm.map((rec) => {
          if (idSet.has(rec.id)) {
            changed = true;
            return { ...rec, lastNotifiedAt: nowIso };
          }
          return rec;
        });
        if (changed) {
          const saved = await saveOwnerAlertsDocToR2({ ...doc, fcm: nextFcm });
          hydrateMemoryFromOwnerAlertsDoc(saved);
        }
        clearOwnerR2Error();
      } catch (err) {
        recordOwnerR2Error(err);
      }
    }

    const localMap = readLocalOwnerFcmMap();
    for (const id of idSet) {
      const cached = ownerFcmMemoryCache.get(id) || localMap[id];
      if (cached) {
        const next: StoredOwnerFcmToken = { ...cached, lastNotifiedAt: nowIso };
        ownerFcmMemoryCache.set(id, next);
        localMap[id] = next;
      }
      if (canUseCloud()) {
        const db = getAdminFirestore()!;
        try {
          await db
            .collection(OWNER_FCM_COLLECTION)
            .doc(id)
            .set({ lastNotifiedAt: nowIso }, { merge: true });
          markCloudOk();
          clearOwnerFirestoreError();
        } catch (err) {
          markCloudError(err);
          recordOwnerFirestoreError(err);
        }
      }
    }
    if (!r2Configured) {
      writeLocalOwnerFcmMap(localMap);
    }
  });
}

export async function removeOwnerFcmTokenById(id: string): Promise<boolean> {
  const cleanId = String(id || '').trim();
  if (!/^fcm_[a-f0-9]{16,64}$/.test(cleanId)) return false;

  return withOwnerAlertsLock(async () => {
    const nowIso = new Date().toISOString();
    const r2Configured = getR2Config().isConfigured;
    let removed = false;

    if (r2Configured) {
      try {
        const doc = await loadOwnerAlertsDocFromR2();
        const nextFcm = doc.fcm.filter((r) => r.id !== cleanId);
        const existedInR2 = nextFcm.length !== doc.fcm.length;
        const existedInMemory = ownerFcmMemoryCache.has(cleanId);
        if (existedInR2 || existedInMemory) {
          const nextTombstones = normalizeDeletedFcmTombstones({
            ...(doc.deletedFcmIds || {}),
            [cleanId]: nowIso,
          });
          const saved = await saveOwnerAlertsDocToR2({
            ...doc,
            fcm: nextFcm,
            deletedFcmIds: nextTombstones,
          });
          hydrateMemoryFromOwnerAlertsDoc(saved);
          removed = existedInR2 || existedInMemory;
        }
        clearOwnerR2Error();
      } catch (err) {
        recordOwnerR2Error(err);
        throw new Error(`Failed to remove FCM token from Cloudflare R2: ${sanitizeCloudErrorMessage(err)}`);
      }
    } else if (ownerFcmMemoryCache.delete(cleanId)) {
      removed = true;
    }

    const localMap = readLocalOwnerFcmMap();
    if (localMap[cleanId]) {
      delete localMap[cleanId];
      if (!r2Configured) writeLocalOwnerFcmMap(localMap);
      removed = true;
    }
    if (canUseCloud()) {
      const db = getAdminFirestore()!;
      try {
        const ref = db.collection(OWNER_FCM_COLLECTION).doc(cleanId);
        const snap = await ref.get();
        if (snap.exists) {
          await ref.delete();
          removed = true;
        }
        markCloudOk();
        clearOwnerFirestoreError();
      } catch (err) {
        markCloudError(err);
        recordOwnerFirestoreError(err);
      }
    }
    ownerDeletedFcmTombstones = normalizeDeletedFcmTombstones({
      ...ownerDeletedFcmTombstones,
      [cleanId]: nowIso,
    });
    return removed;
  });
}

export async function listOwnerWebPushSubscriptions(): Promise<StoredPushSubscription[]> {
  const snapshot = await loadOwnerAlertsSnapshot();
  return snapshot.webPushSubs;
}

export async function upsertOwnerWebPushSubscription(params: {
  instituteId: string;
  userId: string;
  role: UserRole;
  endpoint: string;
  keys: { p256dh: string; auth: string };
}): Promise<StoredPushSubscription[]> {
  return withOwnerAlertsLock(async () => {
    const r2Configured = getR2Config().isConfigured;
    let currentDoc: OwnerAlertsR2Doc = normalizeOwnerAlertsDoc({
      fcm: Array.from(ownerFcmMemoryCache.values()),
      webPush: ownerWebPushMemoryCache,
      deletedFcmIds: ownerDeletedFcmTombstones,
    });
    if (r2Configured) {
      try {
        currentDoc = await loadOwnerAlertsDocFromR2();
        clearOwnerR2Error();
      } catch (err) {
        recordOwnerR2Error(err);
        throw new Error(`Failed to read owner alerts from Cloudflare R2: ${sanitizeCloudErrorMessage(err)}`);
      }
    } else {
      currentDoc = normalizeOwnerAlertsDoc({
        fcm: Object.values(readLocalOwnerFcmMap()),
        webPush: readLocalOwnerWebPushList(),
        deletedFcmIds: ownerDeletedFcmTombstones,
      });
    }

    const nextSubs = upsertOwnerWebPushInList(currentDoc.webPush, params);
    if (r2Configured) {
      try {
        const saved = await saveOwnerAlertsDocToR2({
          ...currentDoc,
          webPush: nextSubs,
        });
        hydrateMemoryFromOwnerAlertsDoc(saved);
        clearOwnerR2Error();
        return saved.webPush;
      } catch (err) {
        recordOwnerR2Error(err);
        throw new Error(`Failed to persist owner push subscription to Cloudflare R2: ${sanitizeCloudErrorMessage(err)}`);
      }
    }

    ownerWebPushMemoryCache = nextSubs;
    writeLocalOwnerWebPushList(nextSubs);
    return nextSubs;
  });
}

export async function removeOwnerWebPushSubscriptions(params: {
  userId?: string;
  endpoints: string[];
}): Promise<number> {
  if (params.endpoints.length === 0) return 0;

  return withOwnerAlertsLock(async () => {
    const r2Configured = getR2Config().isConfigured;
    if (r2Configured) {
      try {
        const doc = await loadOwnerAlertsDocFromR2();
        const { nextSubs, removed } = removeOwnerWebPushFromList(
          doc.webPush,
          params.endpoints,
          params.userId
        );
        if (removed > 0) {
          const saved = await saveOwnerAlertsDocToR2({ ...doc, webPush: nextSubs });
          hydrateMemoryFromOwnerAlertsDoc(saved);
        }
        clearOwnerR2Error();
        return removed;
      } catch (err) {
        recordOwnerR2Error(err);
        return 0;
      }
    }

    const current =
      ownerWebPushMemoryCache.length > 0 ? ownerWebPushMemoryCache : readLocalOwnerWebPushList();
    const { nextSubs, removed } = removeOwnerWebPushFromList(
      current,
      params.endpoints,
      params.userId
    );
    if (removed > 0) {
      ownerWebPushMemoryCache = nextSubs;
      writeLocalOwnerWebPushList(nextSubs);
    }
    return removed;
  });
}


