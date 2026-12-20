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
  LeaveRequest,
  PayrollRecord,
  StudentRecord,
  SubjectRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
  TimetableSlot,
} from '../src/types/school.ts';
import { compactRecord, packTable, type PackedTable, unpackTable } from '../src/utils/compact.ts';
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
  institute?: Institute;
  classes?: ClassSection[];
  subjects?: SubjectRecord[];
  teachers?: TeacherProfile[];
  students?: StudentRecord[];
  timetable?: TimetableSlot[];
  // Compacted tabular keys
  i?: Institute;
  cls?: PackedTable;
  sub?: PackedTable;
  tch?: PackedTable;
  stu?: PackedTable;
  tt?: PackedTable;
}

interface AttendanceShard {
  attendance?: AttendanceRecord[];
  teacherAttendance?: TeacherAttendanceRecord[];
  leaveRequests?: LeaveRequest[];
  // Compacted tabular keys
  att?: PackedTable;
  tatt?: PackedTable;
  lv?: PackedTable;
}

interface GradesShard {
  grades?: GradeRecord[];
  homework?: HomeworkAssignment[];
  // Compacted tabular keys
  grd?: PackedTable;
  hw?: PackedTable;
}

interface FinanceShard {
  fees?: FeeInvoice[];
  payroll?: PayrollRecord[];
  // Compacted tabular keys
  fee?: PackedTable;
  pay?: PackedTable;
}

interface NoticesShard {
  calendarEvents?: CalendarEvent[];
  announcements?: Announcement[];
  // Compacted tabular keys
  evt?: PackedTable;
  ann?: PackedTable;
}

interface AccountsShard {
  users?: StoredUser[];
  // Compacted tabular key
  usr?: PackedTable;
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
  attendance: 0,
  grades: 0,
  finance: 0,
  notices: 1,
  accounts: 1,
};

const CACHE_TTL_MS = 15_000;
const SNAPSHOT_FRESH_TTL_MS = 5_000;
const HEALTH_CACHE_TTL_MS = 60_000;
const IAM_RETRY_COOLDOWN_MS = 20_000;

let adminDbInstance: Firestore | null | undefined;
let iamGrantPending = false;
let lastIamFailureAt = 0;
let cachedHealth: { status: CloudPersistenceStatus; checkedAt: number } | null = null;

const instituteCache = new Map<string, CachedInstituteState>();

const COLS_CLASS = ['id', 'name', 'gradeLevel', 'section', 'classTeacherId', 'room', 'subjects', 'academicYear'];
const COLS_SUBJECT = ['id', 'code', 'name', 'gradeLevel', 'department', 'description', 'credits', 'weeklyPeriods', 'passingScore', 'maxScore', 'teacherIds', 'classIds', 'status', 'createdAt'];
const COLS_TEACHER = ['id', 'employeeNo', 'fullName', 'email', 'phone', 'department', 'subjects', 'avatarUrl', 'baseSalary', 'allowances', 'deductions', 'status'];
const COLS_STUDENT = ['id', 'admissionNo', 'fullName', 'classId', 'section', 'rollNo', 'phone', 'guardianName', 'guardianEmail', 'guardianPhone', 'bloodGroup', 'dob', 'address', 'photoUrl', 'photoKey', 'status'];
const COLS_TIMETABLE = ['id', 'classId', 'dayOfWeek', 'periodNumber', 'startTime', 'endTime', 'subject', 'teacherId', 'room'];
const COLS_ATTENDANCE = ['id', 'studentId', 'classId', 'date', 'status', 'markedBy', 'note', 'updatedAt'];
const COLS_TEACHER_ATT = ['id', 'teacherId', 'date', 'status', 'checkInTime', 'note'];
const COLS_LEAVE = ['id', 'requesterRole', 'studentId', 'teacherId', 'applicantName', 'category', 'startDate', 'endDate', 'reason', 'status', 'reviewedBy', 'reviewedAt', 'reviewNote', 'createdAt'];
const COLS_GRADE = ['id', 'studentId', 'classId', 'subject', 'assessmentName', 'assessmentType', 'term', 'score', 'maxScore', 'percentage', 'letterGrade', 'gpaPoints', 'teacherId', 'remarks', 'gradedAt'];
const COLS_HOMEWORK = ['id', 'classId', 'subject', 'title', 'description', 'dueDate', 'teacherId', 'teacherName', 'attachmentKey', 'attachmentName', 'submissions', 'createdAt'];
const COLS_FEE = ['id', 'studentId', 'title', 'term', 'amountDue', 'amountPaid', 'dueDate', 'status', 'receiptNo', 'paymentMethod', 'paidAt'];
const COLS_PAYROLL = ['id', 'teacherId', 'month', 'baseSalary', 'allowances', 'deductions', 'netPay', 'paymentStatus', 'paidAt', 'referenceNo'];
const COLS_EVENT = ['id', 'title', 'date', 'endDate', 'category', 'audience', 'location', 'description'];
const COLS_ANNOUNCEMENT = ['id', 'title', 'body', 'priority', 'targetRole', 'authorName', 'createdAt'];
const COLS_USER = ['id', 'displayName', 'title', 'email', 'phone', 'passwordHash', 'role', 'linkedStudentIds', 'teacherId', 'studentId', 'avatarUrl', 'firebaseUid', 'mustChangePassword', 'createdAt'];

export function formatVersionsKey(v: ShardVersions): string {
  return `${v.roster}.${v.attendance}.${v.grades}.${v.finance}.${v.notices}.${v.accounts}`;
}

export function getCachedInstituteSyncVersion(instituteId: string): string | undefined {
  const cached = instituteCache.get(instituteId);
  return cached ? formatVersionsKey(cached.versions) : undefined;
}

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

function packRoster(institute: Institute, bucket: InstituteDataBucket): RosterShard {
  return compactRecord({
    i: compactRecord(institute as unknown as Record<string, unknown>) as unknown as Institute,
    cls: packTable(bucket.classes, COLS_CLASS),
    sub: packTable(bucket.subjects || [], COLS_SUBJECT),
    tch: packTable(bucket.teachers, COLS_TEACHER),
    stu: packTable(bucket.students, COLS_STUDENT),
    tt: packTable(bucket.timetable || [], COLS_TIMETABLE),
  }) as unknown as RosterShard;
}

function unpackRoster(instituteId: string, fallbackInstitute: Institute, shard: RosterShard | null) {
  return {
    institute: shard?.i || shard?.institute || fallbackInstitute,
    classes: unpackTable<ClassSection>(shard?.cls ?? shard?.classes, { instituteId }),
    subjects: unpackTable<SubjectRecord>(shard?.sub ?? shard?.subjects, {
      instituteId,
      teacherIds: [],
      classIds: [],
      status: 'active',
    }),
    teachers: unpackTable<TeacherProfile>(shard?.tch ?? shard?.teachers, {
      instituteId,
      email: '',
      phone: '',
      subjects: [],
      allowances: 0,
      deductions: 0,
      status: 'active',
    }),
    students: unpackTable<StudentRecord>(shard?.stu ?? shard?.students, {
      instituteId,
      guardianEmail: '',
      guardianPhone: '',
      address: '',
      status: 'active',
    }),
    timetable: unpackTable<TimetableSlot>(shard?.tt ?? shard?.timetable, { instituteId }),
  };
}

function packAttendance(bucket: InstituteDataBucket): AttendanceShard {
  return compactRecord({
    att: packTable(bucket.attendance, COLS_ATTENDANCE),
    tatt: packTable(bucket.teacherAttendance, COLS_TEACHER_ATT),
    lv: packTable(bucket.leaveRequests || [], COLS_LEAVE),
  }) as unknown as AttendanceShard;
}

function unpackAttendance(instituteId: string, shard: AttendanceShard | null) {
  return {
    attendance: unpackTable<AttendanceRecord>(shard?.att ?? shard?.attendance, { instituteId }),
    teacherAttendance: unpackTable<TeacherAttendanceRecord>(
      shard?.tatt ?? shard?.teacherAttendance,
      { instituteId }
    ),
    leaveRequests: unpackTable<LeaveRequest>(shard?.lv ?? shard?.leaveRequests, { instituteId }),
  };
}

function packGrades(bucket: InstituteDataBucket): GradesShard {
  return compactRecord({
    grd: packTable(bucket.grades, COLS_GRADE),
    hw: packTable(bucket.homework, COLS_HOMEWORK),
  }) as unknown as GradesShard;
}

function unpackGrades(instituteId: string, shard: GradesShard | null) {
  return {
    grades: unpackTable<GradeRecord>(shard?.grd ?? shard?.grades, {
      instituteId,
      classId: '',
      remarks: '',
    }),
    homework: unpackTable<HomeworkAssignment>(shard?.hw ?? shard?.homework, {
      instituteId,
      description: '',
      submissions: {},
    }),
  };
}

function packFinance(bucket: InstituteDataBucket): FinanceShard {
  return compactRecord({
    fee: packTable(bucket.fees, COLS_FEE),
    pay: packTable(bucket.payroll, COLS_PAYROLL),
  }) as unknown as FinanceShard;
}

function unpackFinance(instituteId: string, shard: FinanceShard | null) {
  return {
    fees: unpackTable<FeeInvoice>(shard?.fee ?? shard?.fees, { instituteId }),
    payroll: unpackTable<PayrollRecord>(shard?.pay ?? shard?.payroll, {
      instituteId,
      allowances: 0,
      deductions: 0,
    }),
  };
}

function packNotices(bucket: InstituteDataBucket): NoticesShard {
  return compactRecord({
    evt: packTable(bucket.calendarEvents, COLS_EVENT),
    ann: packTable(bucket.announcements, COLS_ANNOUNCEMENT),
  }) as unknown as NoticesShard;
}

function unpackNotices(instituteId: string, shard: NoticesShard | null) {
  return {
    calendarEvents: unpackTable<CalendarEvent>(shard?.evt ?? shard?.calendarEvents, {
      instituteId,
      description: '',
    }),
    announcements: unpackTable<Announcement>(shard?.ann ?? shard?.announcements, { instituteId }),
  };
}

function packAccounts(users: StoredUser[]): AccountsShard {
  return compactRecord({
    usr: packTable(users, COLS_USER),
  }) as unknown as AccountsShard;
}

function unpackAccounts(instituteId: string, shard: AccountsShard | null): StoredUser[] {
  return unpackTable<StoredUser>(shard?.usr ?? shard?.users, {
    instituteId,
    email: '',
    linkedStudentIds: [],
  });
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
      p: JSON.stringify(data),
      u: new Date().toISOString(),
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
  const docData = snap.data();
  const payloadJson = docData?.p ?? docData?.payloadJson;
  if (typeof payloadJson === 'string') {
    return JSON.parse(payloadJson) as T;
  }
  return null;
}

function compactAuthUser(user: StoredUser): Record<string, unknown> {
  return compactRecord(user as unknown as Record<string, unknown>, {
    keepEmptyStrings: ['email', 'passwordHash'],
  });
}

async function upsertUserInAuthKey(db: Firestore, key: string, user: StoredUser): Promise<void> {
  const ref = db.collection('authIndex').doc(key);
  const snap = await ref.get();
  const existing = snap.exists ? ((snap.data()?.accounts || []) as StoredUser[]) : [];
  const filtered = existing.filter(
    (item) => !(item.id === user.id && item.instituteId === user.instituteId)
  );
  filtered.push(compactAuthUser(user) as unknown as StoredUser);
  await ref.set({
    k: key,
    accounts: filtered,
    u: new Date().toISOString(),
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
      k: key,
      accounts: next,
      u: new Date().toISOString(),
    });
  }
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
  ]);
}

async function syncAuthIndexForInstitute(
  db: Firestore,
  instituteId: string,
  prevUsers: StoredUser[],
  nextUsers: StoredUser[],
  isBrandNewInstitute = false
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
    if (prev && next && authIdentitySignature(prev) === authIdentitySignature(next)) {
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
        if (isBrandNewInstitute && k.startsWith('e_') === false && nextKeys.length === 1) {
          await upsertUserInAuthKey(db, k, next);
        } else {
          await upsertUserInAuthKey(db, k, next);
        }
      }
    }
  }
}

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
      persistenceMode: 'local-fallback',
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
      persistenceMode: r2Probe.reachable ? 'firestore-r2' : 'firestore-shards',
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
      persistenceMode: 'local-fallback',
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
      processedMutationIds: b.processedMutationIds.slice(-64),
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
): Promise<{ bucket: InstituteDataBucket; users: StoredUser[]; versionKey: string } | null> {
  const existingCached = instituteCache.get(instituteId);
  if (existingCached && Date.now() - existingCached.lastCheckedAt < SNAPSHOT_FRESH_TTL_MS) {
    return {
      bucket: existingCached.bucket,
      users: existingCached.users,
      versionKey: formatVersionsKey(existingCached.versions),
    };
  }

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const metaSnap = await db.collection('institutes').doc(instituteId).get();
      markCloudOk();
      if (metaSnap.exists) {
        const meta = metaSnap.data() as InstituteMetaDoc;
        const cached = instituteCache.get(instituteId);
        const v = meta.versions || DEFAULT_VERSIONS;

        if (
          cached &&
          cached.versions.roster === v.roster &&
          cached.versions.attendance === v.attendance &&
          cached.versions.grades === v.grades &&
          cached.versions.finance === v.finance &&
          cached.versions.notices === v.notices &&
          cached.versions.accounts === v.accounts
        ) {
          cached.lastCheckedAt = Date.now();
          return {
            bucket: cached.bucket,
            users: cached.users,
            versionKey: formatVersionsKey(cached.versions),
          };
        }

        // Only read populated shards (version > 0) to minimize Firestore read units
        const [rosterRaw, attendanceRaw, gradesRaw, financeRaw, noticesRaw, accountsRaw] =
          await Promise.all([
            v.roster !== 0 ? readShard<RosterShard>(db, instituteId, 'roster') : Promise.resolve(null),
            v.attendance !== 0 ? readShard<AttendanceShard>(db, instituteId, 'attendance') : Promise.resolve(null),
            v.grades !== 0 ? readShard<GradesShard>(db, instituteId, 'grades') : Promise.resolve(null),
            v.finance !== 0 ? readShard<FinanceShard>(db, instituteId, 'finance') : Promise.resolve(null),
            v.notices !== 0 ? readShard<NoticesShard>(db, instituteId, 'notices') : Promise.resolve(null),
            v.accounts !== 0 ? readShard<AccountsShard>(db, instituteId, 'accounts') : Promise.resolve(null),
          ]);

        const roster = unpackRoster(instituteId, meta.institute, rosterRaw);
        const attendance = unpackAttendance(instituteId, attendanceRaw);
        const grades = unpackGrades(instituteId, gradesRaw);
        const finance = unpackFinance(instituteId, financeRaw);
        const notices = unpackNotices(instituteId, noticesRaw);
        const users = unpackAccounts(instituteId, accountsRaw);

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
          homework: grades.homework,
          fees: finance.fees,
          payroll: finance.payroll,
          calendarEvents: notices.calendarEvents,
          announcements: notices.announcements,
          processedMutationIds: (meta.processedMutationIds || []).slice(-64),
        };

        instituteCache.set(instituteId, {
          versions: { ...v },
          bucket,
          users,
          lastCheckedAt: Date.now(),
        });
        return { bucket, users, versionKey: formatVersionsKey(v) };
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  const bucket = local.institutes[instituteId];
  if (!bucket) return null;
  if (!Array.isArray(bucket.subjects)) bucket.subjects = [];
  if (!Array.isArray(bucket.timetable)) bucket.timetable = [];
  if (!Array.isArray(bucket.leaveRequests)) bucket.leaveRequests = [];
  return {
    bucket,
    users: local.users.filter((u) => u.instituteId === instituteId),
    versionKey: `local-${bucket.processedMutationIds.length}-${bucket.attendance.length}-${bucket.grades.length}-${(bucket.timetable || []).length}-${(bucket.leaveRequests || []).length}`,
  };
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

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      // Sparse initialization: skip writing empty shards until data is actually added
      const writes: Array<Promise<'r2-worker' | 'firestore-shards'>> = [
        writeShard(db, params.institute.id, 'roster', packRoster(params.institute, bucket)),
        writeShard(db, params.institute.id, 'accounts', packAccounts(users)),
      ];
      const hasNotices = bucket.announcements.length > 0 || bucket.calendarEvents.length > 0;
      if (hasNotices) {
        writes.push(writeShard(db, params.institute.id, 'notices', packNotices(bucket)));
      }
      const storageModes = await Promise.all(writes);

      const storageBackend = storageModes.every((m) => m === 'r2-worker')
        ? 'r2-worker'
        : 'firestore-shards';

      const versions: ShardVersions = {
        roster: 1,
        attendance: 0,
        grades: 0,
        finance: 0,
        notices: hasNotices ? 1 : 0,
        accounts: 1,
      };

      const meta: InstituteMetaDoc = {
        institute: compactRecord({
          id: params.institute.id,
          name: params.institute.name,
          instituteType: params.institute.instituteType,
          code: params.institute.code,
          tagline: params.institute.tagline,
          academicYear: params.institute.academicYear,
          createdAt: params.institute.createdAt,
        }) as unknown as Institute,
        counts: { students: 0, teachers: 0, classes: bucket.classes.length },
        versions,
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
      });
      await batch.commit();

      await syncAuthIndexForInstitute(db, params.institute.id, [], users, true);

      instituteCache.set(params.institute.id, {
        versions,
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
}): Promise<string | undefined> {
  const { instituteId, nextBucket, prevUsers, nextUsers, auditEvent } = params;

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const cached = instituteCache.get(instituteId);
      let existingMetaVersions: ShardVersions | undefined = cached?.versions;

      const metaRef = db.collection('institutes').doc(instituteId);
      if (!existingMetaVersions) {
        const metaSnap = await metaRef.get();
        existingMetaVersions = metaSnap.exists
          ? (metaSnap.data() as InstituteMetaDoc).versions
          : undefined;
      }

      const nextVersions: ShardVersions = {
        ...(existingMetaVersions || DEFAULT_VERSIONS),
      };

      const shardsToWrite = new Set<R2ShardName>(
        !existingMetaVersions || !params.changedShards
          ? ['roster', 'attendance', 'grades', 'finance', 'notices', 'accounts']
          : params.changedShards
      );
      if (JSON.stringify(prevUsers) !== JSON.stringify(nextUsers)) {
        shardsToWrite.add('accounts');
      }

      // Skip all Firestore/R2 writes when nothing changed
      if (shardsToWrite.size === 0 && !auditEvent) {
        if (cached) {
          cached.lastCheckedAt = Date.now();
          cached.bucket = nextBucket;
        }
        return formatVersionsKey(nextVersions);
      }

      const writeTasks: Promise<'r2-worker' | 'firestore-shards'>[] = [];
      for (const shard of shardsToWrite) {
        nextVersions[shard] = Math.max(1, (nextVersions[shard] || 0) + 1);
        switch (shard) {
          case 'roster':
            writeTasks.push(
              writeShard(db, instituteId, 'roster', packRoster(nextBucket.institute, nextBucket))
            );
            break;
          case 'attendance':
            writeTasks.push(writeShard(db, instituteId, 'attendance', packAttendance(nextBucket)));
            break;
          case 'grades':
            writeTasks.push(writeShard(db, instituteId, 'grades', packGrades(nextBucket)));
            break;
          case 'finance':
            writeTasks.push(writeShard(db, instituteId, 'finance', packFinance(nextBucket)));
            break;
          case 'notices':
            writeTasks.push(writeShard(db, instituteId, 'notices', packNotices(nextBucket)));
            break;
          case 'accounts':
            writeTasks.push(writeShard(db, instituteId, 'accounts', packAccounts(nextUsers)));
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
        institute: compactRecord({
          id: nextBucket.institute.id,
          name: nextBucket.institute.name,
          instituteType: nextBucket.institute.instituteType,
          code: nextBucket.institute.code,
          tagline: nextBucket.institute.tagline,
          academicYear: nextBucket.institute.academicYear,
          createdAt: nextBucket.institute.createdAt,
        }) as unknown as Institute,
        counts: {
          students: nextBucket.students.length,
          teachers: nextBucket.teachers.length,
          classes: nextBucket.classes.length,
        },
        versions: nextVersions,
        processedMutationIds: nextBucket.processedMutationIds.slice(-64),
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
      return formatVersionsKey(nextVersions);
    } catch (err) {
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  local.institutes[instituteId] = {
    ...nextBucket,
    processedMutationIds: nextBucket.processedMutationIds.slice(-64),
  };
  local.users = [
    ...local.users.filter((u) => u.instituteId !== instituteId),
    ...nextUsers.filter((u) => u.instituteId === instituteId),
  ];
  saveLocalStore(local);
  return undefined;
}

/**
 * Resolves a session user cleanly by reading ONLY the cache or the `accounts` shard
 * (instead of loading all 6 institute shards on every authenticated request).
 */
export async function findInstituteUserById(
  instituteId: string,
  userId: string
): Promise<StoredUser | null> {
  const cached = instituteCache.get(instituteId);
  if (cached && Date.now() - cached.lastCheckedAt < CACHE_TTL_MS) {
    return cached.users.find((u) => u.id === userId) || null;
  }

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const accountsRaw = await readShard<AccountsShard>(db, instituteId, 'accounts');
      markCloudOk();
      if (accountsRaw) {
        const users = unpackAccounts(instituteId, accountsRaw);
        return users.find((u) => u.id === userId) || null;
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  const local = loadLocalStore();
  return (
    local.users.find((u) => u.instituteId === instituteId && u.id === userId) || null
  );
}
