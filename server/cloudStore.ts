import fs from 'fs';
import path from 'path';
import { cert, getApp, getApps, initializeApp, type ServiceAccount } from 'firebase-admin/app';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { fetchInstituteShard, probeR2WorkerHealth, putInstituteShard } from '../R2/r2Client.ts';
import { getR2Config, type R2ShardName } from '../R2/r2Config.ts';
import {
  isR2PartitionedWorkerUnsupported,
  loadPartitionedAttendanceForSnapshot,
  queryAttendanceOnDemand,
  syncPartitionedAttendanceShards,
} from './attendanceShardStore.ts';
import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  ClassSection,
  ClassTest,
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
  UserRole,
} from '../src/types/school.ts';
import { compactRecord, packTable, type PackedTable, unpackTable } from '../src/utils/compact.ts';
import { normalizePhone, phonesMatch } from '../src/utils/credentials.ts';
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
  classTests?: ClassTest[];
  homework?: HomeworkAssignment[];
  // Compacted tabular keys
  grd?: PackedTable;
  tst?: PackedTable;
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
  pushSubscriptions?: StoredPushSubscription[];
}

interface CachedInstituteState {
  versions: ShardVersions;
  bucket: InstituteDataBucket;
  users: StoredUser[];
  lastCheckedAt: number;
}

export interface AuditEventInput {
  action:
    | 'INSTITUTE_CREATED'
    | 'ADMIN_ADDED'
    | 'ADMIN_REMOVED'
    | 'PASSWORD_CHANGED'
    | 'PASSWORD_RESET'
    | 'DATA_UPDATED';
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

const AUDIT_RING_LIMIT = 200;
const auditMemoryCache = new Map<string, StoredAuditLog[]>();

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
        const logs = parsed.slice(0, AUDIT_RING_LIMIT) as StoredAuditLog[];
        auditMemoryCache.set(instituteId, logs);
        return logs;
      }
    }
  } catch {
    // Ignore unreadable local audit cache
  }
  return [];
}

function appendLocalAuditLog(instituteId: string, event: AuditEventInput): StoredAuditLog {
  const entry: StoredAuditLog = {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...event,
    createdAt: new Date().toISOString(),
  };
  const next = [entry, ...readLocalAuditLogs(instituteId)].slice(0, AUDIT_RING_LIMIT);
  auditMemoryCache.set(instituteId, next);
  try {
    const filePath = getSafeAuditFilePath(instituteId);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // Non-fatal in read-only environments
  }
  return entry;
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

interface R2AuthRegistryDoc {
  authIndex: Record<string, StoredUser[]>;
  updatedAt: string;
}

const DEFAULT_VERSIONS: ShardVersions = {
  roster: 1,
  attendance: 0,
  grades: 0,
  finance: 0,
  notices: 1,
  accounts: 1,
};

const R2_REGISTRY_TENANT = '__edunex_registry__';
const CACHE_TTL_MS = 15_000;
const SNAPSHOT_FRESH_TTL_MS = 5_000;
const HEALTH_CACHE_TTL_MS = 60_000;
const IAM_RETRY_COOLDOWN_MS = 20_000;

let adminDbInstance: Firestore | null | undefined;
let iamGrantPending = false;
let lastIamFailureAt = 0;
let cachedHealth: { status: CloudPersistenceStatus; checkedAt: number } | null = null;
let r2RegistryCache: { doc: R2RegistryDoc; loadedAt: number } | null = null;
let r2AuthCache: { doc: R2AuthRegistryDoc; loadedAt: number } | null = null;

const instituteCache = new Map<string, CachedInstituteState>();

const COLS_CLASS = ['id', 'name', 'gradeLevel', 'section', 'classTeacherId', 'room', 'subjects', 'academicYear'];
const COLS_SUBJECT = ['id', 'code', 'name', 'gradeLevel', 'department', 'description', 'credits', 'weeklyPeriods', 'passingScore', 'maxScore', 'teacherIds', 'classIds', 'status', 'createdAt'];
const COLS_TEACHER = ['id', 'employeeNo', 'fullName', 'email', 'phone', 'department', 'subjects', 'avatarUrl', 'baseSalary', 'allowances', 'deductions', 'status'];
const COLS_STUDENT = [
  'id', 'admissionNo', 'fullName', 'classId', 'section', 'rollNo', 'phone',
  'guardianRelation', 'guardianName', 'guardianEmail', 'guardianPhone',
  'bloodGroup', 'dob', 'address', 'photoUrl', 'photoKey', 'monthlyFee',
  'sectionHistory', 'status',
  'cnic', 'caste', 'motherTongue', 'religion', 'gender', 'nationality', 'birthPlace',
  'guardianCnic', 'guardianOccupation', 'guardianEducation', 'guardianCaste',
  'guardianMotherTongue', 'guardianAddress',
];
const COLS_TIMETABLE = ['id', 'classId', 'dayOfWeek', 'periodNumber', 'startTime', 'endTime', 'subject', 'teacherId', 'room'];
const COLS_ATTENDANCE = ['id', 'studentId', 'classId', 'date', 'status', 'markedBy', 'note', 'updatedAt'];
const COLS_TEACHER_ATT = ['id', 'teacherId', 'date', 'status', 'checkInTime', 'note'];
const COLS_LEAVE = ['id', 'requesterRole', 'studentId', 'teacherId', 'applicantName', 'category', 'startDate', 'endDate', 'reason', 'status', 'reviewedBy', 'reviewedAt', 'reviewNote', 'createdAt'];
const COLS_GRADE = ['id', 'studentId', 'classId', 'subject', 'assessmentName', 'assessmentType', 'term', 'score', 'maxScore', 'percentage', 'letterGrade', 'gpaPoints', 'teacherId', 'remarks', 'gradedAt'];
const COLS_CLASS_TEST = ['id', 'classId', 'title', 'assessmentType', 'term', 'testDate', 'subjects', 'passingScore', 'status', 'notes', 'seenBy', 'createdBy', 'createdAt', 'updatedAt'];
const COLS_HOMEWORK = ['id', 'classId', 'subject', 'title', 'description', 'dueDate', 'teacherId', 'teacherName', 'attachmentKey', 'attachmentName', 'submissions', 'seenBy', 'createdAt'];
const COLS_FEE = [
  'id', 'studentId', 'title', 'term', 'amountDue', 'amountPaid', 'dueDate',
  'status', 'receiptNo', 'paymentMethod', 'paidAt',
  'discount', 'paidBy', 'recordedBy', 'paymentNote', 'month', 'familyKey',
];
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

function legacyEmailAuthKey(email?: string): string | null {
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized || !normalized.includes('@')) return null;
  return `e_${Buffer.from(normalized, 'utf8').toString('base64url')}`;
}

export function getAuthKeysForUser(u: Pick<StoredUser, 'phone' | 'email' | 'firebaseUid'>): string[] {
  const keys: string[] = [];
  const digits = normalizePhone(u.phone || '');
  if (digits) {
    keys.push(digits.length >= 10 ? `p10_${digits.slice(-10)}` : `p_${digits}`);
  }
  if (u.firebaseUid) {
    keys.push(`g_${u.firebaseUid.replace(/[^a-zA-Z0-9_.-]/g, '_')}`);
  }
  return Array.from(new Set(keys));
}

function buildLookupKey(rawIdentifier: string): string | null {
  const trimmed = rawIdentifier.trim();
  if (!trimmed || trimmed.includes('@')) return null;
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
      guardianRelation: 'parent',
      guardianEmail: '',
      guardianPhone: '',
      address: '',
      status: 'active',
    }),
    timetable: unpackTable<TimetableSlot>(shard?.tt ?? shard?.timetable, { instituteId }),
  };
}

function packLegacyAttendance(bucket: InstituteDataBucket): AttendanceShard {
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
  return {
    ...unpacked,
    found: Boolean(legacyRaw),
  };
}

function packGrades(bucket: InstituteDataBucket): GradesShard {
  return compactRecord({
    grd: packTable(bucket.grades, COLS_GRADE),
    tst: packTable(bucket.classTests || [], COLS_CLASS_TEST),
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
    classTests: unpackTable<ClassTest>(shard?.tst ?? shard?.classTests, {
      instituteId,
      subjects: [],
      status: 'scheduled',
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

function packAccounts(
  users: StoredUser[],
  pushSubscriptions?: StoredPushSubscription[]
): AccountsShard {
  return compactRecord({
    usr: packTable(users, COLS_USER),
    ...(Array.isArray(pushSubscriptions) && pushSubscriptions.length > 0
      ? { pushSubscriptions: pushSubscriptions.slice(-200) }
      : {}),
  }) as unknown as AccountsShard;
}

function unpackAccounts(instituteId: string, shard: AccountsShard | null): StoredUser[] {
  return unpackTable<StoredUser>(shard?.usr ?? shard?.users, {
    instituteId,
    email: '',
    linkedStudentIds: [],
  });
}

function unpackPushSubscriptions(
  instituteId: string,
  shard: AccountsShard | null
): StoredPushSubscription[] {
  const list = shard?.pushSubscriptions;
  if (!Array.isArray(list)) return [];
  return list
    .filter(
      (item): item is StoredPushSubscription =>
        Boolean(item && typeof item.endpoint === 'string' && item.keys?.p256dh && item.keys?.auth)
    )
    .map((item) => ({
      ...item,
      instituteId,
    }));
}

async function writeShard(
  instituteId: string,
  shardName: R2ShardName,
  data: unknown
): Promise<'r2-worker'> {
  if (!getR2Config().isConfigured) {
    throw new Error(
      `Cloudflare R2 is not configured (set R2_URL and R2_SYNC_TOKEN). Firestore shard fallback is disabled for ${instituteId}/${shardName}.`
    );
  }
  const res = await putInstituteShard({ instituteId, shardName, data });
  if (!res.storedInR2) {
    throw new Error(
      `Cloudflare R2 write failed for ${instituteId}/${shardName}. Firestore shard fallback is disabled.`
    );
  }
  return 'r2-worker';
}

async function readShard<T>(
  instituteId: string,
  shardName: R2ShardName
): Promise<T | null> {
  if (!getR2Config().isConfigured) {
    console.warn(
      `[cloudStore] R2 is not configured (cannot read ${instituteId}/${shardName}; Firestore shard fallback is disabled).`
    );
    return null;
  }
  return fetchInstituteShard<T>({ instituteId, shardName });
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
  _isBrandNewInstitute = false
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

    // Also prune any legacy e_<email> index docs so login stays phone-only
    const legacyKeys = [legacyEmailAuthKey(prev?.email), legacyEmailAuthKey(next?.email)].filter(
      (k): k is string => Boolean(k)
    );
    const keysToRemove = new Set([
      ...prevKeys.filter((oldKey) => !next || !nextKeySet.has(oldKey)),
      ...legacyKeys,
    ]);

    for (const oldKey of keysToRemove) {
      await removeUserFromAuthKey(db, oldKey, uid, instituteId);
    }
    if (next) {
      for (const k of nextKeys) {
        await upsertUserInAuthKey(db, k, next);
      }
    }
  }
}

async function loadR2Registry(forceRefresh = false): Promise<R2RegistryDoc> {
  if (
    !forceRefresh &&
    r2RegistryCache &&
    Date.now() - r2RegistryCache.loadedAt < SNAPSHOT_FRESH_TTL_MS
  ) {
    return r2RegistryCache.doc;
  }
  const existing = await fetchInstituteShard<Partial<R2RegistryDoc>>({
    instituteId: R2_REGISTRY_TENANT,
    shardName: 'roster',
  });
  const doc: R2RegistryDoc = {
    institutes: existing?.institutes || {},
    codeIndex: existing?.codeIndex || {},
    updatedAt: existing?.updatedAt || new Date().toISOString(),
  };
  r2RegistryCache = { doc, loadedAt: Date.now() };
  return doc;
}

async function saveR2Registry(doc: R2RegistryDoc): Promise<void> {
  doc.updatedAt = new Date().toISOString();
  await putInstituteShard({
    instituteId: R2_REGISTRY_TENANT,
    shardName: 'roster',
    data: doc,
  });
  r2RegistryCache = { doc, loadedAt: Date.now() };
}

async function loadR2AuthRegistry(forceRefresh = false): Promise<R2AuthRegistryDoc> {
  if (
    !forceRefresh &&
    r2AuthCache &&
    Date.now() - r2AuthCache.loadedAt < SNAPSHOT_FRESH_TTL_MS
  ) {
    return r2AuthCache.doc;
  }
  const existing = await fetchInstituteShard<Partial<R2AuthRegistryDoc>>({
    instituteId: R2_REGISTRY_TENANT,
    shardName: 'accounts',
  });
  const doc: R2AuthRegistryDoc = {
    authIndex: existing?.authIndex || {},
    updatedAt: existing?.updatedAt || new Date().toISOString(),
  };
  r2AuthCache = { doc, loadedAt: Date.now() };
  return doc;
}

async function saveR2AuthRegistry(doc: R2AuthRegistryDoc): Promise<void> {
  doc.updatedAt = new Date().toISOString();
  await putInstituteShard({
    instituteId: R2_REGISTRY_TENANT,
    shardName: 'accounts',
    data: doc,
  });
  r2AuthCache = { doc, loadedAt: Date.now() };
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

  let dirty = false;
  const authReg = await loadR2AuthRegistry(true);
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

    const legacyKeys = [legacyEmailAuthKey(prev?.email), legacyEmailAuthKey(next?.email)].filter(
      (k): k is string => Boolean(k)
    );
    const keysToRemove = new Set([
      ...prevKeys.filter((oldKey) => !next || !nextKeySet.has(oldKey)),
      ...legacyKeys,
    ]);

    for (const oldKey of keysToRemove) {
      const list = authReg.authIndex[oldKey] || [];
      const filtered = list.filter((item) => !(item.id === uid && item.instituteId === instituteId));
      if (filtered.length !== list.length) {
        if (filtered.length === 0) {
          delete authReg.authIndex[oldKey];
        } else {
          authReg.authIndex[oldKey] = filtered;
        }
        dirty = true;
      }
    }

    if (next) {
      for (const k of nextKeys) {
        const list = authReg.authIndex[k] || [];
        const filtered = list.filter((item) => !(item.id === next.id && item.instituteId === next.instituteId));
        filtered.push(compactAuthUser(next) as unknown as StoredUser);
        authReg.authIndex[k] = filtered;
        dirty = true;
      }
    }
  }

  if (dirty) {
    await saveR2AuthRegistry(authReg);
  }
}

function mirrorLocalStoreSnapshot(
  instituteId: string,
  bucket: InstituteDataBucket,
  users: StoredUser[]
): void {
  try {
    const local = loadLocalStore();
    local.institutes[instituteId] = {
      ...bucket,
      processedMutationIds: bucket.processedMutationIds.slice(-64),
    };
    local.users = [
      ...local.users.filter((u) => u.instituteId !== instituteId),
      ...users.filter((u) => u.instituteId === instituteId),
    ];
    saveLocalStore(local);
  } catch {
    // Ignore mirror failures on read-only environments
  }
}

async function writeShardR2Only(
  instituteId: string,
  shardName: R2ShardName,
  data: unknown
): Promise<void> {
  const res = await putInstituteShard({ instituteId, shardName, data });
  if (!res.storedInR2) {
    throw new Error(`R2 not configured for ${instituteId}/${shardName}`);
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
      counts: {
        students: b.students.length,
        teachers: b.teachers.length,
        classes: b.classes.length,
      },
      versions: { ...DEFAULT_VERSIONS },
      processedMutationIds: b.processedMutationIds.slice(-64),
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

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const doc = await db.collection('authIndex').doc(key).get();
      markCloudOk();
      if (doc.exists) {
        const accounts = (doc.data()?.accounts || []) as StoredUser[];
        const matches = accounts.filter((u) => Boolean(u.phone && phonesMatch(rawIdentifier, u.phone)));
        if (matches.length > 0) return matches;
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  if (getR2Config().isConfigured) {
    try {
      const authReg = await loadR2AuthRegistry();
      const accounts = authReg.authIndex[key] || [];
      const matches = accounts.filter((u) => Boolean(u.phone && phonesMatch(rawIdentifier, u.phone)));
      if (matches.length > 0) return matches;
    } catch (err) {
      console.warn('[cloudStore] R2 authIndex lookup failed:', err instanceof Error ? err.message : err);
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

  // Check indexed auth accounts across institutes (O(1) lookup)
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
    // Enrich parent-only optional fields from the matched institute (never expose other institute student names)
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
      // Non-fatal: still return auth account name/email
    }
  }

  if (currentMatches.length === 0 && !fallbackName && otherInstituteIds.size === 0) {
    return null;
  }

  const pick = (getter: (s: NonNullable<typeof currentSnap>['bucket']['students'][number]) => string | undefined): string | undefined => {
    for (const s of currentMatches) {
      const v = getter(s);
      if (v && v.trim()) return v.trim();
    }
    return undefined;
  };

  return {
    found: true,
    guardianRelation:
      currentMatches.find((s) => s.guardianRelation)?.guardianRelation ||
      extraFields.guardianRelation,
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
      if (acc.role === 'parent') {
        candidates.push(acc);
      }
    }
  }

  const uniqueByInstitute = new Map<string, StoredUser>();
  for (const u of candidates) {
    if (!uniqueByInstitute.has(u.instituteId)) {
      uniqueByInstitute.set(u.instituteId, u);
    }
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

export async function lookupAdminAccountsByGoogle(
  firebaseUid: string,
  email: string
): Promise<StoredUser[]> {
  const uidKey = `g_${firebaseUid.replace(/[^a-zA-Z0-9_.-]/g, '_')}`;
  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      const uidSnap = await db.collection('authIndex').doc(uidKey).get();
      markCloudOk();
      const accounts = ((uidSnap.exists ? uidSnap.data()?.accounts : []) as StoredUser[]).filter(
        (u) => u.role === 'admin'
      );
      if (accounts.length > 0) {
        return accounts;
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  if (getR2Config().isConfigured) {
    try {
      const authReg = await loadR2AuthRegistry();
      const accounts = (authReg.authIndex[uidKey] || []).filter((u) => u.role === 'admin');
      if (accounts.length > 0) {
        return accounts;
      }
    } catch (err) {
      console.warn('[cloudStore] R2 Google admin lookup failed:', err instanceof Error ? err.message : err);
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

  if (getR2Config().isConfigured) {
    try {
      const reg = await loadR2Registry();
      if (reg.institutes[instituteId]?.institute) {
        return reg.institutes[instituteId].institute;
      }
      const rosterRaw = await fetchInstituteShard<RosterShard>({ instituteId, shardName: 'roster' });
      const inst = rosterRaw?.i || rosterRaw?.institute;
      if (inst) return inst;
    } catch (err) {
      console.warn('[cloudStore] R2 getInstituteMetaOnly failed:', err instanceof Error ? err.message : err);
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

        // Only read populated shards from Cloudflare R2 (Firestore shard fallback disabled)
        const [rosterRaw, attendance, gradesRaw, financeRaw, noticesRaw, accountsRaw] =
          await Promise.all([
            v.roster !== 0 ? readShard<RosterShard>(instituteId, 'roster') : Promise.resolve(null),
            v.attendance !== 0
              ? loadAttendanceBucketPreferPartitioned({
                  instituteId,
                  useR2: true,
                  readLegacyShard: () => readShard<AttendanceShard>(instituteId, 'attendance'),
                })
              : Promise.resolve({
                  attendance: [] as AttendanceRecord[],
                  teacherAttendance: [] as TeacherAttendanceRecord[],
                  leaveRequests: [] as LeaveRequest[],
                  found: false,
                }),
            v.grades !== 0 ? readShard<GradesShard>(instituteId, 'grades') : Promise.resolve(null),
            v.finance !== 0 ? readShard<FinanceShard>(instituteId, 'finance') : Promise.resolve(null),
            v.notices !== 0 ? readShard<NoticesShard>(instituteId, 'notices') : Promise.resolve(null),
            v.accounts !== 0 ? readShard<AccountsShard>(instituteId, 'accounts') : Promise.resolve(null),
          ]);

        const roster = unpackRoster(instituteId, meta.institute, rosterRaw);
        const grades = unpackGrades(instituteId, gradesRaw);
        const finance = unpackFinance(instituteId, financeRaw);
        const notices = unpackNotices(instituteId, noticesRaw);
        const users = unpackAccounts(instituteId, accountsRaw);
        const pushSubscriptions = unpackPushSubscriptions(instituteId, accountsRaw);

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
          ...(pushSubscriptions.length > 0 ? { pushSubscriptions } : {}),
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

  if (getR2Config().isConfigured) {
    try {
      const reg = await loadR2Registry();
      const meta = reg.institutes[instituteId];
      if (meta) {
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

        const [rosterRaw, attendance, gradesRaw, financeRaw, noticesRaw, accountsRaw] =
          await Promise.all([
            v.roster !== 0 ? fetchInstituteShard<RosterShard>({ instituteId, shardName: 'roster' }) : Promise.resolve(null),
            v.attendance !== 0
              ? loadAttendanceBucketPreferPartitioned({
                  instituteId,
                  useR2: true,
                  readLegacyShard: () =>
                    fetchInstituteShard<AttendanceShard>({ instituteId, shardName: 'attendance' }),
                })
              : Promise.resolve({
                  attendance: [] as AttendanceRecord[],
                  teacherAttendance: [] as TeacherAttendanceRecord[],
                  leaveRequests: [] as LeaveRequest[],
                  found: false,
                }),
            v.grades !== 0 ? fetchInstituteShard<GradesShard>({ instituteId, shardName: 'grades' }) : Promise.resolve(null),
            v.finance !== 0 ? fetchInstituteShard<FinanceShard>({ instituteId, shardName: 'finance' }) : Promise.resolve(null),
            v.notices !== 0 ? fetchInstituteShard<NoticesShard>({ instituteId, shardName: 'notices' }) : Promise.resolve(null),
            v.accounts !== 0 ? fetchInstituteShard<AccountsShard>({ instituteId, shardName: 'accounts' }) : Promise.resolve(null),
          ]);

        const roster = unpackRoster(instituteId, meta.institute, rosterRaw);
        const grades = unpackGrades(instituteId, gradesRaw);
        const finance = unpackFinance(instituteId, financeRaw);
        const notices = unpackNotices(instituteId, noticesRaw);
        const users = unpackAccounts(instituteId, accountsRaw);
        const pushSubscriptions = unpackPushSubscriptions(instituteId, accountsRaw);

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
          ...(pushSubscriptions.length > 0 ? { pushSubscriptions } : {}),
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

      // Direct shard fallback if institute shards exist in R2 without registry metadata
      const rosterRaw = await fetchInstituteShard<RosterShard>({ instituteId, shardName: 'roster' });
      const fallbackInst = rosterRaw?.i || rosterRaw?.institute;
      if (fallbackInst) {
        const [attendance, gradesRaw, financeRaw, noticesRaw, accountsRaw] = await Promise.all([
          loadAttendanceBucketPreferPartitioned({
            instituteId,
            useR2: true,
            readLegacyShard: () =>
              fetchInstituteShard<AttendanceShard>({ instituteId, shardName: 'attendance' }),
          }),
          fetchInstituteShard<GradesShard>({ instituteId, shardName: 'grades' }),
          fetchInstituteShard<FinanceShard>({ instituteId, shardName: 'finance' }),
          fetchInstituteShard<NoticesShard>({ instituteId, shardName: 'notices' }),
          fetchInstituteShard<AccountsShard>({ instituteId, shardName: 'accounts' }),
        ]);
        const roster = unpackRoster(instituteId, fallbackInst, rosterRaw);
        const grades = unpackGrades(instituteId, gradesRaw);
        const finance = unpackFinance(instituteId, financeRaw);
        const notices = unpackNotices(instituteId, noticesRaw);
        const users = unpackAccounts(instituteId, accountsRaw);
        const pushSubscriptions = unpackPushSubscriptions(instituteId, accountsRaw);
        const v: ShardVersions = {
          roster: 1,
          attendance: attendance.found ? 1 : 0,
          grades: gradesRaw ? 1 : 0,
          finance: financeRaw ? 1 : 0,
          notices: noticesRaw ? 1 : 0,
          accounts: 1,
        };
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
          ...(pushSubscriptions.length > 0 ? { pushSubscriptions } : {}),
          processedMutationIds: [],
        };
        instituteCache.set(instituteId, {
          versions: v,
          bucket,
          users,
          lastCheckedAt: Date.now(),
        });
        return { bucket, users, versionKey: formatVersionsKey(v) };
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
  return {
    bucket,
    users: local.users.filter((u) => u.instituteId === instituteId),
    versionKey: `local-${bucket.processedMutationIds.length}-${bucket.attendance.length}-${bucket.grades.length}-${bucket.classTests.length}-${(bucket.timetable || []).length}-${(bucket.leaveRequests || []).length}`,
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
  const compactMetaInstitute = compactRecord({
    id: params.institute.id,
    name: params.institute.name,
    instituteType: params.institute.instituteType,
    code: params.institute.code,
    tagline: params.institute.tagline,
    academicYear: params.institute.academicYear,
    portalLoginAccess: params.institute.portalLoginAccess,
    createdAt: params.institute.createdAt,
  }) as unknown as Institute;

  if (process.env.DISABLE_R2 === 'true') {
    mirrorLocalStoreSnapshot(params.institute.id, bucket, users);
    return;
  }

  if (canUseCloud()) {
    const db = getAdminFirestore()!;
    try {
      // Sparse initialization: write populated shards strictly to Cloudflare R2
      const writes: Array<Promise<'r2-worker'>> = [
        writeShard(params.institute.id, 'roster', packRoster(params.institute, bucket)),
        writeShard(params.institute.id, 'accounts', packAccounts(users)),
      ];
      if (hasNotices) {
        writes.push(writeShard(params.institute.id, 'notices', packNotices(bucket)));
      }
      await Promise.all(writes);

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

      await syncAuthIndexForInstitute(db, params.institute.id, [], users, true);

      instituteCache.set(params.institute.id, {
        versions,
        bucket,
        users,
        lastCheckedAt: Date.now(),
      });
      markCloudOk();
      mirrorLocalStoreSnapshot(params.institute.id, bucket, users);
      return;
    } catch (err) {
      if (!isFirestoreAccessError(err)) {
        throw err;
      }
      console.error(
        '[cloudStore] createInstituteSnapshot Firestore metadata write failed, trying R2-only registry:',
        err instanceof Error ? err.message : err
      );
      markCloudError(err);
    }
  }

  if (getR2Config().isConfigured) {
    try {
      const shardWrites: Promise<void>[] = [
        writeShardR2Only(params.institute.id, 'roster', packRoster(params.institute, bucket)),
        writeShardR2Only(params.institute.id, 'accounts', packAccounts(users)),
      ];
      if (hasNotices) {
        shardWrites.push(writeShardR2Only(params.institute.id, 'notices', packNotices(bucket)));
      }
      await Promise.all(shardWrites);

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
      await Promise.all([
        saveR2Registry(reg),
        syncR2AuthIndexForInstitute(params.institute.id, [], users),
      ]);

      instituteCache.set(params.institute.id, {
        versions,
        bucket,
        users,
        lastCheckedAt: Date.now(),
      });
      mirrorLocalStoreSnapshot(params.institute.id, bucket, users);
      return;
    } catch (err) {
      throw new Error(
        `Cloudflare R2 create failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  throw new Error(
    'Cloudflare R2 is not configured (set R2_URL and R2_SYNC_TOKEN). Firestore shard fallback is disabled.'
  );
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
  const compactMetaInstitute = compactRecord({
    id: nextBucket.institute.id,
    name: nextBucket.institute.name,
    instituteType: nextBucket.institute.instituteType,
    code: nextBucket.institute.code,
    tagline: nextBucket.institute.tagline,
    academicYear: nextBucket.institute.academicYear,
    portalLoginAccess: nextBucket.institute.portalLoginAccess,
    createdAt: nextBucket.institute.createdAt,
  }) as unknown as Institute;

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
    return undefined;
  }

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

      const shardsToWrite = new Set<CoreShardName>(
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

      const writeTasks: Promise<'r2-worker'>[] = [];
      for (const shard of shardsToWrite) {
        nextVersions[shard] = Math.max(1, (nextVersions[shard] || 0) + 1);
        switch (shard) {
          case 'roster':
            writeTasks.push(
              writeShard(instituteId, 'roster', packRoster(nextBucket.institute, nextBucket))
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
                  return writeShard(instituteId, 'attendance', packLegacyAttendance(nextBucket));
                }
                return 'r2-worker' as const;
              })
            );
            break;
          case 'grades':
            writeTasks.push(writeShard(instituteId, 'grades', packGrades(nextBucket)));
            break;
          case 'finance':
            writeTasks.push(writeShard(instituteId, 'finance', packFinance(nextBucket)));
            break;
          case 'notices':
            writeTasks.push(writeShard(instituteId, 'notices', packNotices(nextBucket)));
            break;
          case 'accounts':
            writeTasks.push(
              writeShard(
                instituteId,
                'accounts',
                packAccounts(
                  nextUsers,
                  nextBucket.pushSubscriptions ??
                    params.prevBucket?.pushSubscriptions ??
                    cached?.bucket.pushSubscriptions
                )
              )
            );
            break;
        }
      }

      await Promise.all(writeTasks);

      await metaRef.set({
        institute: compactMetaInstitute,
        counts: {
          students: nextBucket.students.length,
          teachers: nextBucket.teachers.length,
          classes: nextBucket.classes.length,
        },
        versions: nextVersions,
        processedMutationIds: nextBucket.processedMutationIds.slice(-64),
        storageBackend: 'r2-worker',
        updatedAt: new Date().toISOString(),
      } satisfies InstituteMetaDoc);

      if (shardsToWrite.has('accounts')) {
        await syncAuthIndexForInstitute(db, instituteId, prevUsers, nextUsers);
      }

      if (auditEvent) {
        const savedEntry = appendLocalAuditLog(instituteId, auditEvent);
        await metaRef
          .collection('auditLogs')
          .doc(savedEntry.id)
          .set({
            ...auditEvent,
            createdAt: savedEntry.createdAt,
          });
      }

      instituteCache.set(instituteId, {
        versions: nextVersions,
        bucket: nextBucket,
        users: nextUsers,
        lastCheckedAt: Date.now(),
      });
      markCloudOk();
      mirrorLocalStoreSnapshot(instituteId, nextBucket, nextUsers);
      return formatVersionsKey(nextVersions);
    } catch (err) {
      if (!isFirestoreAccessError(err)) {
        throw err;
      }
      markCloudError(err);
    }
  }

  if (getR2Config().isConfigured) {
    try {
      const cached = instituteCache.get(instituteId);
      const reg = await loadR2Registry(true);
      const existingMetaVersions = cached?.versions || reg.institutes[instituteId]?.versions;
      const nextVersions: ShardVersions = {
        ...(existingMetaVersions || DEFAULT_VERSIONS),
      };

      const shardsToWrite = new Set<CoreShardName>(
        !existingMetaVersions || !params.changedShards
          ? ['roster', 'attendance', 'grades', 'finance', 'notices', 'accounts']
          : params.changedShards
      );
      if (JSON.stringify(prevUsers) !== JSON.stringify(nextUsers)) {
        shardsToWrite.add('accounts');
      }

      if (shardsToWrite.size === 0 && !auditEvent) {
        if (cached) {
          cached.lastCheckedAt = Date.now();
          cached.bucket = nextBucket;
        }
        return formatVersionsKey(nextVersions);
      }

      const writeTasks: Promise<void>[] = [];
      for (const shard of shardsToWrite) {
        nextVersions[shard] = Math.max(1, (nextVersions[shard] || 0) + 1);
        switch (shard) {
          case 'roster':
            writeTasks.push(
              writeShardR2Only(instituteId, 'roster', packRoster(nextBucket.institute, nextBucket))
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
                  await writeShardR2Only(instituteId, 'attendance', packLegacyAttendance(nextBucket));
                }
              })
            );
            break;
          case 'grades':
            writeTasks.push(writeShardR2Only(instituteId, 'grades', packGrades(nextBucket)));
            break;
          case 'finance':
            writeTasks.push(writeShardR2Only(instituteId, 'finance', packFinance(nextBucket)));
            break;
          case 'notices':
            writeTasks.push(writeShardR2Only(instituteId, 'notices', packNotices(nextBucket)));
            break;
          case 'accounts':
            writeTasks.push(
              writeShardR2Only(
                instituteId,
                'accounts',
                packAccounts(
                  nextUsers,
                  nextBucket.pushSubscriptions ??
                    params.prevBucket?.pushSubscriptions ??
                    cached?.bucket.pushSubscriptions
                )
              )
            );
            break;
        }
      }

      await Promise.all(writeTasks);

      reg.institutes[instituteId] = {
        institute: compactMetaInstitute,
        counts: {
          students: nextBucket.students.length,
          teachers: nextBucket.teachers.length,
          classes: nextBucket.classes.length,
        },
        versions: nextVersions,
        processedMutationIds: nextBucket.processedMutationIds.slice(-64),
        storageBackend: 'r2-worker',
        updatedAt: new Date().toISOString(),
      };
      if (nextBucket.institute.code) {
        reg.codeIndex[nextBucket.institute.code] = {
          instituteId,
          name: nextBucket.institute.name,
          instituteType: nextBucket.institute.instituteType || 'School',
        };
      }

      const postTasks: Promise<void>[] = [saveR2Registry(reg)];
      if (shardsToWrite.has('accounts')) {
        postTasks.push(syncR2AuthIndexForInstitute(instituteId, prevUsers, nextUsers));
      }
      await Promise.all(postTasks);

      instituteCache.set(instituteId, {
        versions: nextVersions,
        bucket: nextBucket,
        users: nextUsers,
        lastCheckedAt: Date.now(),
      });
      if (auditEvent) {
        appendLocalAuditLog(instituteId, auditEvent);
      }
      mirrorLocalStoreSnapshot(instituteId, nextBucket, nextUsers);
      return formatVersionsKey(nextVersions);
    } catch (err) {
      throw new Error(
        `Cloudflare R2 save failed: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }

  throw new Error(
    'Cloudflare R2 is not configured (set R2_URL and R2_SYNC_TOKEN). Firestore shard fallback is disabled.'
  );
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
    try {
      const accountsRaw = await readShard<AccountsShard>(instituteId, 'accounts');
      markCloudOk();
      if (accountsRaw) {
        const users = unpackAccounts(instituteId, accountsRaw);
        return users.find((u) => u.id === userId) || null;
      }
    } catch (err) {
      markCloudError(err);
    }
  }

  if (getR2Config().isConfigured) {
    try {
      const accountsRaw = await fetchInstituteShard<AccountsShard>({
        instituteId,
        shardName: 'accounts',
      });
      if (accountsRaw) {
        const users = unpackAccounts(instituteId, accountsRaw);
        const match = users.find((u) => u.id === userId);
        if (match) return match;
      }
    } catch (err) {
      console.warn('[cloudStore] R2 findInstituteUserById failed:', err instanceof Error ? err.message : err);
    }
  }

  const local = loadLocalStore();
  return (
    local.users.find((u) => u.instituteId === instituteId && u.id === userId) || null
  );
}

/**
 * Fetches on-demand attendance for a single month or date directly from partitioned
 * section+month shards (with edge date slicing when backed by Cloudflare R2 Worker).
 */
export async function loadAttendanceOnDemand(
  params: Parameters<typeof queryAttendanceOnDemand>[0]
) {
  return queryAttendanceOnDemand(params);
}

export async function listAuditLogs(
  instituteId: string,
  maxItems: number = 80
): Promise<StoredAuditLog[]> {
  const limitCount = Math.max(1, Math.min(200, Math.floor(maxItems)));
  if (canUseCloud()) {
    try {
      const db = getAdminFirestore();
      if (db) {
        const snap = await db
          .collection('institutes')
          .doc(instituteId)
          .collection('auditLogs')
          .orderBy('createdAt', 'desc')
          .limit(limitCount)
          .get();
        if (!snap.empty) {
          const cloudLogs = snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<StoredAuditLog, 'id'>),
          }));
          auditMemoryCache.set(instituteId, cloudLogs);
          return cloudLogs;
        }
      }
    } catch (err) {
      if (!isFirestoreAccessError(err)) {
        console.warn(
          '[cloudStore] listAuditLogs failed:',
          err instanceof Error ? err.message : err
        );
      }
    }
  }
  return readLocalAuditLogs(instituteId).slice(0, limitCount);
}

export async function listInstitutePushSubscriptions(
  instituteId: string
): Promise<StoredPushSubscription[]> {
  const snap = await loadInstituteSnapshot(instituteId);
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
  const snap = await loadInstituteSnapshot(params.instituteId);
  if (!snap) return [];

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
    ...(params.userAgent ? { userAgent: params.userAgent.slice(0, 140) } : {}),
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };

  const nextSubs = [...prevSubs.filter((s) => s.endpoint !== params.endpoint), nextSub].slice(-200);
  const nextBucket: InstituteDataBucket = {
    ...snap.bucket,
    pushSubscriptions: nextSubs,
  };

  await saveInstituteSnapshot({
    instituteId: params.instituteId,
    prevBucket: snap.bucket,
    nextBucket,
    prevUsers: snap.users,
    nextUsers: snap.users,
    changedShards: ['accounts'],
  });
  return nextSubs;
}

export async function removeInstitutePushSubscriptions(params: {
  instituteId: string;
  userId?: string;
  endpoints: string[];
}): Promise<number> {
  if (params.endpoints.length === 0) return 0;
  const snap = await loadInstituteSnapshot(params.instituteId);
  if (!snap) return 0;

  const prevSubs = [...(snap.bucket.pushSubscriptions || [])];
  const endpointSet = new Set(params.endpoints);
  const nextSubs = prevSubs.filter((s) => {
    if (!endpointSet.has(s.endpoint)) return true;
    if (params.userId && s.userId !== params.userId) return true;
    return false;
  });

  if (nextSubs.length === prevSubs.length) return 0;

  const nextBucket: InstituteDataBucket = {
    ...snap.bucket,
    pushSubscriptions: nextSubs,
  };
  await saveInstituteSnapshot({
    instituteId: params.instituteId,
    prevBucket: snap.bucket,
    nextBucket,
    prevUsers: snap.users,
    nextUsers: snap.users,
    changedShards: ['accounts'],
  });
  return prevSubs.length - nextSubs.length;
}

