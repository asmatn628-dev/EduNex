import fs from 'fs';
import path from 'path';
import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { fetchInstituteShard, probeR2WorkerHealth, putInstituteShard } from '../R2/r2Client.ts';
import { getR2Config, type R2ShardName } from '../R2/r2Config.ts';
import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  ClassSection,
  FeeInvoice,
  GradeRecord,
  HomeworkAssignment,
  Institute,
  PayrollRecord,
  StudentRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
} from '../src/types/school.ts';
import { normalizePhone, phonesMatch } from '../src/utils/credentials.ts';
import type { InstituteDataBucket, StoredUser } from './seedData.ts';
import { loadStore as loadLocalStore, saveStore as saveLocalStore } from './store.ts';

interface FirebaseAppletConfigFile {
  projectId: string;
  firestoreDatabaseId?: string;
}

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
  storageBackend: 'r2-worker' | 'firestore-shards';
  updatedAt: string;
}

interface RosterShard {
  institute: Institute;
  classes: ClassSection[];
  teachers: TeacherProfile[];
  students: StudentRecord[];
}

interface AttendanceShard {
  attendance: AttendanceRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
}

interface GradesShard {
  grades: GradeRecord[];
  homework: HomeworkAssignment[];
}

interface FinanceShard {
  fees: FeeInvoice[];
  payroll: PayrollRecord[];
}

interface NoticesShard {
  calendarEvents: CalendarEvent[];
  announcements: Announcement[];
}

interface AccountsShard {
  users: StoredUser[];
}

interface CachedInstituteState {
  versions: ShardVersions;
  bucket: InstituteDataBucket;
  users: StoredUser[];
  lastCheckedAt: number;
}

export interface AuditEventInput {
  action: 'INSTITUTE_CREATED' | 'ADMIN_ADDED' | 'ADMIN_REMOVED' | 'PASSWORD_CHANGED' | 'PASSWORD_RESET';
  actorId: string;
  summary: string;
}

export interface CloudPersistenceStatus {
  firestoreConfigured: boolean;
  firestoreReachable: boolean;
  iamGrantPending: boolean;
  r2Configured: boolean;
  r2Reachable: boolean;
  r2Error?: string;
  persistenceMode: 'firestore-r2' | 'firestore-shards' | 'local-fallback';
}

const DEFAULT_VERSIONS: ShardVersions = {
  roster: 1,
  attendance: 1,
  grades: 1,
  finance: 1,
  notices: 1,
  accounts: 1,
};

const CACHE_TTL_MS = 15_000;
const IAM_RETRY_COOLDOWN_MS = 20_000;

let adminDbInstance: Firestore | null | undefined;
let iamGrantPending = false;
let lastIamFailureAt = 0;

const instituteCache = new Map<string, CachedInstituteState>();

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

function getAdminFirestore(): Firestore | null {
  if (adminDbInstance !== undefined) {
    return adminDbInstance;
  }
  const cfg = readAppletConfig();
  if (!cfg) {
    adminDbInstance = null;
    return null;
  }
  try {
    let app;
    if (getApps().length) {
      app = getApp();
    } else {
      const rawSa = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
      if (rawSa.startsWith('{')) {
        try {
          const parsedSa = JSON.parse(rawSa) as ServiceAccount;
          app = initializeApp({
            credential: cert(parsedSa),
            projectId: cfg.projectId,
          });
        } catch {
          app = initializeApp({ projectId: cfg.projectId });
        }
      } else {
        app = initializeApp({ projectId: cfg.projectId });
      }
    }
    const dbId = cfg.firestoreDatabaseId?.trim();
    const db =
      dbId && dbId !== '(default)' && !dbId.includes('remixed-')
        ? getFirestore(app, dbId)
        : getFirestore(app);
    try {
      db.settings({ ignoreUndefinedProperties: true });
    } catch {
      // settings() can only be called once on a Firestore instance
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

export function getAuthKeysForUser(u: Pick<StoredUser, 'phone' | 'email' | 'firebaseUid'>): string[] {
  const keys: string[] = [];
  const digits = normalizePhone(u.phone || '');
  if (digits) {
    keys.push(digits.length >= 10 ? `p10_${digits.slice(-10)}` : `p_${digits}`);
  }
  const email = (u.email || '').trim().toLowerCase();
  if (email && email.includes('@')) {
    keys.push(`e_${Buffer.from(email, 'utf8').toString('base64url')}`);
  }
  if (u.firebaseUid) {
    keys.push(`g_${u.firebaseUid.replace(/[^a-zA-Z0-9_.-]/g, '_')}`);
  }
  return Array.from(new Set(keys));
}

function buildLookupKey(rawIdentifier: string): string | null {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) {
    return `e_${Buffer.from(trimmed.toLowerCase(), 'utf8').toString('base64url')}`;
  }
  const digits = normalizePhone(trimmed);
  if (!digits) return null;
  return digits.length >= 10 ? `p10_${digits.slice(-10)}` : `p_${digits}`;
}

async function writeShard(
  db: Firestore,
  instituteId: string,
  shardName: R2ShardName,
  data: unknown
): Promise<'r2-worker' | 'firestore-shards'> {
  if (getR2Config().isConfigured) {
    try {
      const res = await putInstituteShard({ instituteId, shardName, data });
      if (res.storedInR2) return 'r2-worker';
    } catch (err) {
      console.warn(
        `[cloudStore] R2 write failed for ${instituteId}/${shardName}, falling back to Firestore shard:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  await db
    .collection('institutes')
    .doc(instituteId)
    .collection('shards')
    .doc(shardName)
    .set({
      payloadJson: JSON.stringify(data),
      updatedAt: new Date().toISOString(),
    });
  return 'firestore-shards';
}

async function readShard<T>(
  db: Firestore,
  instituteId: string,
  shardName: R2ShardName
): Promise<T | null> {
  if (getR2Config().isConfigured) {
    try {
      const fromR2 = await fetchInstituteShard<T>({ instituteId, shardName });
      if (fromR2) return fromR2;
    } catch (err) {
      console.warn(
        `[cloudStore] R2 read failed for ${instituteId}/${shardName}, trying Firestore shard:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  const snap = await db
    .collection('institutes')
    .doc(instituteId)
    .collection('shards')
    .doc(shardName)
    .get();
  if (!snap.exists) return null;
  const payloadJson = snap.data()?.payloadJson;
  if (typeof payloadJson === 'string') {
    return JSON.parse(payloadJson) as T;
  }
  return null;
}

async function upsertUserInAuthKey(db: Firestore, key: string, user: StoredUser): Promise<void> {
  const ref = db.collection('authIndex').doc(key);
  const snap = await ref.get();
  const existing = snap.exists ? ((snap.data()?.accounts || []) as StoredUser[]) : [];
  const filtered = existing.filter(
    (item) => !(item.id === user.id && item.instituteId === user.instituteId)
  );
  filtered.push(user);
  await ref.set({
    key,
    accounts: filtered,
    updatedAt: new Date().toISOString(),
  });
}

async function removeUserFromAuthKey(
  db: Firestore,
  key: string,
  userId: string,
  instituteId: string
): Promise<void> {
  const ref = db.collection('authIndex').doc(key);
  const snap = await ref.get();
  if (!snap.exists) return;
  const existing = (snap.data()?.accounts || []) as StoredUser[];
  const next = existing.filter((item) => !(item.id === userId && item.instituteId === instituteId));
  if (next.length === existing.length) return;
  if (next.length === 0) {
    await ref.delete();
  } else {
    await ref.set({
      key,
      accounts: next,
      updatedAt: new Date().toISOString(),
    });
  }
}

async function syncAuthIndexForInstitute(
  db: Firestore,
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

  const allUserIds = new Set([...prevMap.keys(), ...nextMap.keys()]);
  for (const uid of allUserIds) {
    const prev = prevMap.get(uid);
    const next = nextMap.get(uid);
    if (prev && next && JSON.stringify(prev) === JSON.stringify(next)) {
      continue;
    }

    const prevKeys = prev ? getAuthKeysForUser(prev) : [];
    const nextKeys = next ? getAuthKeysForUser(next) : [];
    const nextKeySet = new Set(nextKeys);

    for (const oldKey of prevKeys) {
      if (!next || !nextKeySet.has(oldKey)) {
        await removeUserFromAuthKey(db, oldKey, uid, instituteId);
      }
    }
    if (next) {
      for (const k of nextKeys) {
        await upsertUserInAuthKey(db, k, next);
      }
    }
  }
}

export async function getCloudStorageStatus(): Promise<CloudPersistenceStatus> {
  const cfg = readAppletConfig();
  const r2Configured = getR2Config().isConfigured;
  const db = getAdminFirestore();
  const r2Probe = r2Configured
    ? await probeR2WorkerHealth()
    : { configured: false, reachable: false };

  if (!cfg || !db) {
    return {
      firestoreConfigured: false,
      firestoreReachable: false,
      iamGrantPending: false,
      r2Configured,
      r2Reachable: r2Probe.reachable,
      ...(r2Probe.error ? { r2Error: r2Probe.error } : {}),
      persistenceMode: 'local-fallback',
    };
  }

  try {
    await db.collection('institutes').limit(1).get();
    markCloudOk();
    return {
      firestoreConfigured: true,
      firestoreReachable: true,
      iamGrantPending: false,
      r2Configured,
      r2Reachable: r2Probe.reachable,
      ...(r2Probe.error ? { r2Error: r2Probe.error } : {}),
      persistenceMode: r2Probe.reachable ? 'firestore-r2' : 'firestore-shards',
    };
  } catch (err) {
    markCloudError(err);
    return {
      firestoreConfigured: true,
      firestoreReachable: false,
      iamGrantPending: isFirestoreAccessError(err),
      r2Configured,
      r2Reachable: r2Probe.reachable,
      ...(r2Probe.error ? { r2Error: r2Probe.error } : {}),
      persistenceMode: 'local-fallback',
    };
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

  const local = loadLocalStore();
  return Object.values(local.institutes)
    .slice(0, limitCount)
    .map((b) => ({
      institute: b.institute,
      counts: {
        students: b.students.length,
        teachers: b.teachers.length,
        classes: b.classes.length,
      },
      versions: { ...DEFAULT_VERSIONS },
      processedMutationIds: b.processedMutationIds,
      storageBackend: 'firestore-shards',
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
  const local = loadLocalStore();
  return Object.values(local.institutes).some((b) => b.institute.code === upper);
}

export async function lookupAuthAccountsByIdentifier(rawIdentifier: string): Promise<StoredUser[]> {
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    const key = buildLookupKey(rawIdentifier);
    if (!key) return [];
    try {
      const doc = await db.collection('authIndex').doc(key).get();
      markCloudOk();
      if (doc.exists) {
        const accounts = (doc.data()?.accounts || []) as StoredUser[];
        const normEmail = rawIdentifier.trim().toLowerCase();
        const matches = accounts.filter((u) => {
          if (rawIdentifier.includes('@')) {
            return Boolean(u.email && u.email.toLowerCase() === normEmail);
          }
          return Boolean(u.phone && phonesMatch(rawIdentifier, u.phone));
        });
        if (matches.length > 0) return matches;
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  const normEmail = rawIdentifier.trim().toLowerCase();
  return local.users.filter((u) => {
    if (!local.institutes[u.instituteId]) return false;
    const emailMatches = Boolean(u.email && u.email.toLowerCase() === normEmail);
    const phoneMatches = Boolean(u.phone && phonesMatch(rawIdentifier, u.phone));
    return emailMatches || phoneMatches;
  });
}

export async function lookupAdminAccountsByGoogle(
  firebaseUid: string,
  email: string
): Promise<StoredUser[]> {
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const [uidSnap, emailSnap] = await Promise.all([
        db.collection('authIndex').doc(`g_${firebaseUid.replace(/[^a-zA-Z0-9_.-]/g, '_')}`).get(),
        db
          .collection('authIndex')
          .doc(`e_${Buffer.from(email.trim().toLowerCase(), 'utf8').toString('base64url')}`)
          .get(),
      ]);
      markCloudOk();
      const combined = [
        ...((uidSnap.exists ? uidSnap.data()?.accounts : []) as StoredUser[]),
        ...((emailSnap.exists ? emailSnap.data()?.accounts : []) as StoredUser[]),
      ];
      const byKey = new Map<string, StoredUser>();
      for (const u of combined) {
        if (u.role === 'admin') {
          byKey.set(`${u.instituteId}:${u.id}`, u);
        }
      }
      if (byKey.size > 0) {
        return Array.from(byKey.values());
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  const normEmail = email.trim().toLowerCase();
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
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const snap = await db.collection('institutes').doc(instituteId).get();
      markCloudOk();
      if (snap.exists) {
        return (snap.data() as InstituteMetaDoc).institute;
      }
    } catch (err) {
      markCloudError(err);
    }
  }
  const local = loadLocalStore();
  return local.institutes[instituteId]?.institute || null;
}

export async function loadInstituteSnapshot(
  instituteId: string
): Promise<{ bucket: InstituteDataBucket; users: StoredUser[] } | null> {
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const metaSnap = await db.collection('institutes').doc(instituteId).get();
      markCloudOk();
      if (metaSnap.exists) {
        const meta = metaSnap.data() as InstituteMetaDoc;
        const cached = instituteCache.get(instituteId);

        if (
          cached &&
          cached.versions.roster === meta.versions.roster &&
          cached.versions.attendance === meta.versions.attendance &&
          cached.versions.grades === meta.versions.grades &&
          cached.versions.finance === meta.versions.finance &&
          cached.versions.notices === meta.versions.notices &&
          cached.versions.accounts === meta.versions.accounts
        ) {
          cached.lastCheckedAt = Date.now();
          return { bucket: cached.bucket, users: cached.users };
        }

        const [roster, attendance, grades, finance, notices, accounts] = await Promise.all([
          readShard<RosterShard>(db, instituteId, 'roster'),
          readShard<AttendanceShard>(db, instituteId, 'attendance'),
          readShard<GradesShard>(db, instituteId, 'grades'),
          readShard<FinanceShard>(db, instituteId, 'finance'),
          readShard<NoticesShard>(db, instituteId, 'notices'),
          readShard<AccountsShard>(db, instituteId, 'accounts'),
        ]);

        const bucket: InstituteDataBucket = {
          institute: roster?.institute || meta.institute,
          classes: roster?.classes || [],
          teachers: roster?.teachers || [],
          students: roster?.students || [],
          attendance: attendance?.attendance || [],
          teacherAttendance: attendance?.teacherAttendance || [],
          grades: grades?.grades || [],
          homework: grades?.homework || [],
          fees: finance?.fees || [],
          payroll: finance?.payroll || [],
          calendarEvents: notices?.calendarEvents || [],
          announcements: notices?.announcements || [],
          processedMutationIds: meta.processedMutationIds || [],
        };
        const users = accounts?.users || [];

        instituteCache.set(instituteId, {
          versions: { ...meta.versions },
          bucket,
          users,
          lastCheckedAt: Date.now(),
        });
        return { bucket, users };
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  const bucket = local.institutes[instituteId];
  if (!bucket) return null;
  return {
    bucket,
    users: local.users.filter((u) => u.instituteId === instituteId),
  };
}

export async function createInstituteSnapshot(params: {
  institute: Institute;
  adminUser: StoredUser;
  starterClass: ClassSection;
  welcomeAnnouncement: Announcement;
}): Promise<void> {
  const bucket: InstituteDataBucket = {
    institute: params.institute,
    classes: [params.starterClass],
    students: [],
    attendance: [],
    grades: [],
    homework: [],
    fees: [],
    teachers: [],
    payroll: [],
    teacherAttendance: [],
    calendarEvents: [],
    announcements: [params.welcomeAnnouncement],
    processedMutationIds: [],
  };
  const users = [params.adminUser];

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const storageModes = await Promise.all([
        writeShard(db, params.institute.id, 'roster', {
          institute: bucket.institute,
          classes: bucket.classes,
          teachers: bucket.teachers,
          students: bucket.students,
        } satisfies RosterShard),
        writeShard(db, params.institute.id, 'attendance', {
          attendance: [],
          teacherAttendance: [],
        } satisfies AttendanceShard),
        writeShard(db, params.institute.id, 'grades', {
          grades: [],
          homework: [],
        } satisfies GradesShard),
        writeShard(db, params.institute.id, 'finance', {
          fees: [],
          payroll: [],
        } satisfies FinanceShard),
        writeShard(db, params.institute.id, 'notices', {
          calendarEvents: [],
          announcements: bucket.announcements,
        } satisfies NoticesShard),
        writeShard(db, params.institute.id, 'accounts', {
          users,
        } satisfies AccountsShard),
      ]);

      const storageBackend = storageModes.every((m) => m === 'r2-worker')
        ? 'r2-worker'
        : 'firestore-shards';

      const meta: InstituteMetaDoc = {
        institute: params.institute,
        counts: { students: 0, teachers: 0, classes: 1 },
        versions: { ...DEFAULT_VERSIONS },
        processedMutationIds: [],
        storageBackend,
        updatedAt: new Date().toISOString(),
      };

      const batch = db.batch();
      batch.set(db.collection('institutes').doc(params.institute.id), meta);
      batch.set(db.collection('codeIndex').doc(params.institute.code), {
        instituteId: params.institute.id,
        name: params.institute.name,
        instituteType: params.institute.instituteType || 'School',
        createdAt: params.institute.createdAt,
      });
      batch.set(
        db
          .collection('institutes')
          .doc(params.institute.id)
          .collection('auditLogs')
          .doc(`log-${Date.now()}`),
        {
          action: 'INSTITUTE_CREATED',
          actorId: params.adminUser.id,
          summary: `${params.institute.name} (${params.institute.code}) created`,
          createdAt: new Date().toISOString(),
        }
      );
      await batch.commit();

      await syncAuthIndexForInstitute(db, params.institute.id, [], users);

      instituteCache.set(params.institute.id, {
        versions: { ...DEFAULT_VERSIONS },
        bucket,
        users,
        lastCheckedAt: Date.now(),
      });
      markCloudOk();
      return;
    } catch (err) {
      console.error(
        '[cloudStore] createInstituteSnapshot failed, falling back to local store:',
        err instanceof Error ? err.message : err
      );
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  local.institutes[params.institute.id] = bucket;
  local.users.push(params.adminUser);
  saveLocalStore(local);
}

export async function saveInstituteSnapshot(params: {
  instituteId: string;
  prevBucket?: InstituteDataBucket;
  nextBucket: InstituteDataBucket;
  prevUsers: StoredUser[];
  nextUsers: StoredUser[];
  changedShards?: R2ShardName[];
  auditEvent?: AuditEventInput;
}): Promise<void> {
  const { instituteId, nextBucket, prevUsers, nextUsers, auditEvent } = params;

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const metaRef = db.collection('institutes').doc(instituteId);
      const metaSnap = await metaRef.get();
      const existingMeta = metaSnap.exists ? (metaSnap.data() as InstituteMetaDoc) : null;
      const nextVersions: ShardVersions = {
        ...(existingMeta?.versions || DEFAULT_VERSIONS),
      };

      const shardsToWrite = new Set<R2ShardName>(
        !existingMeta || !params.changedShards || params.changedShards.length === 0
          ? ['roster', 'attendance', 'grades', 'finance', 'notices', 'accounts']
          : params.changedShards
      );
      if (JSON.stringify(prevUsers) !== JSON.stringify(nextUsers)) {
        shardsToWrite.add('accounts');
      }

      const writeTasks: Promise<'r2-worker' | 'firestore-shards'>[] = [];
      for (const shard of shardsToWrite) {
        nextVersions[shard] = (nextVersions[shard] || 1) + 1;
        switch (shard) {
          case 'roster':
            writeTasks.push(
              writeShard(db, instituteId, 'roster', {
                institute: nextBucket.institute,
                classes: nextBucket.classes,
                teachers: nextBucket.teachers,
                students: nextBucket.students,
              } satisfies RosterShard)
            );
            break;
          case 'attendance':
            writeTasks.push(
              writeShard(db, instituteId, 'attendance', {
                attendance: nextBucket.attendance,
                teacherAttendance: nextBucket.teacherAttendance,
              } satisfies AttendanceShard)
            );
            break;
          case 'grades':
            writeTasks.push(
              writeShard(db, instituteId, 'grades', {
                grades: nextBucket.grades,
                homework: nextBucket.homework,
              } satisfies GradesShard)
            );
            break;
          case 'finance':
            writeTasks.push(
              writeShard(db, instituteId, 'finance', {
                fees: nextBucket.fees,
                payroll: nextBucket.payroll,
              } satisfies FinanceShard)
            );
            break;
          case 'notices':
            writeTasks.push(
              writeShard(db, instituteId, 'notices', {
                calendarEvents: nextBucket.calendarEvents,
                announcements: nextBucket.announcements,
              } satisfies NoticesShard)
            );
            break;
          case 'accounts':
            writeTasks.push(
              writeShard(db, instituteId, 'accounts', {
                users: nextUsers,
              } satisfies AccountsShard)
            );
            break;
        }
      }

      const modes = await Promise.all(writeTasks);
      const storageBackend =
        modes.length > 0 && modes.every((m) => m === 'r2-worker')
          ? 'r2-worker'
          : getR2Config().isConfigured
          ? 'r2-worker'
          : 'firestore-shards';

      await metaRef.set({
        institute: nextBucket.institute,
        counts: {
          students: nextBucket.students.length,
          teachers: nextBucket.teachers.length,
          classes: nextBucket.classes.length,
        },
        versions: nextVersions,
        processedMutationIds: nextBucket.processedMutationIds.slice(-300),
        storageBackend,
        updatedAt: new Date().toISOString(),
      } satisfies InstituteMetaDoc);

      if (shardsToWrite.has('accounts')) {
        await syncAuthIndexForInstitute(db, instituteId, prevUsers, nextUsers);
      }

      if (auditEvent) {
        await metaRef
          .collection('auditLogs')
          .doc(`log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
          .set({
            ...auditEvent,
            createdAt: new Date().toISOString(),
          });
      }

      instituteCache.set(instituteId, {
        versions: nextVersions,
        bucket: nextBucket,
        users: nextUsers,
        lastCheckedAt: Date.now(),
      });
      markCloudOk();
      return;
    } catch (err) {
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  local.institutes[instituteId] = nextBucket;
  local.users = [
    ...local.users.filter((u) => u.instituteId !== instituteId),
    ...nextUsers.filter((u) => u.instituteId === instituteId),
  ];
  saveLocalStore(local);
}

export async function findInstituteUserById(
  instituteId: string,
  userId: string
): Promise<StoredUser | null> {
  const snap = await loadInstituteSnapshot(instituteId);
  if (!snap) return null;
  return snap.users.find((u) => u.id === userId) || null;
}
