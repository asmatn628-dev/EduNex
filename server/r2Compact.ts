import crypto from 'node:crypto';
import type {
  Institute,
  SeenReceipt,
  UserRole,
} from '../src/types/school.ts';
import {
  type CompactSubTuple,
  packSubscription,
  unpackSubscription,
} from '../src/utils/billingCompact.ts';
import type { StoredPushSubscription, StoredUser } from './seedData.ts';

export const R2_CHUNK_TARGET_BYTES = 1_500_000; // 1.5 MB target per chunk (10x safety margin under 15 MB limit)
export const R2_MAX_MUTATION_IDS = 32;
export const R2_MAX_AUDIT_PER_MONTH = 200;
export const R2_MAX_PUSH_SUBS = 200;

export type RoleCode = 'A' | 'T' | 'P' | 'S';
export type AuditActionName =
  | 'INSTITUTE_CREATED'
  | 'ADMIN_ADDED'
  | 'ADMIN_REMOVED'
  | 'PASSWORD_CHANGED'
  | 'PASSWORD_RESET'
  | 'DATA_UPDATED';
export type AuditActionCode = 'IC' | 'AA' | 'AR' | 'PC' | 'PR' | 'DU';

export const ROLE_TO_CODE: Record<UserRole, RoleCode> = {
  admin: 'A',
  teacher: 'T',
  parent: 'P',
  student: 'S',
};

export const CODE_TO_ROLE: Record<string, UserRole> = {
  A: 'admin',
  T: 'teacher',
  P: 'parent',
  S: 'student',
};

export const AUDIT_ACTION_TO_CODE: Record<AuditActionName, AuditActionCode> = {
  INSTITUTE_CREATED: 'IC',
  ADMIN_ADDED: 'AA',
  ADMIN_REMOVED: 'AR',
  PASSWORD_CHANGED: 'PC',
  PASSWORD_RESET: 'PR',
  DATA_UPDATED: 'DU',
};

export const CODE_TO_AUDIT_ACTION: Record<string, AuditActionName> = {
  IC: 'INSTITUTE_CREATED',
  AA: 'ADMIN_ADDED',
  AR: 'ADMIN_REMOVED',
  PC: 'PASSWORD_CHANGED',
  PR: 'PASSWORD_RESET',
  DU: 'DATA_UPDATED',
};

/**
 * Compact column/row table using ONLY 1–2 char short keys (no duplicate long keys).
 * Trailing null cells are trimmed on every row.
 */
export interface ShortTable {
  c: string[];
  r: unknown[][];
}

export type FieldSpec = ReadonlyArray<readonly [fullKey: string, shortKey: string]>;

export const SPEC_CLASS: FieldSpec = [
  ['id', 'i'],
  ['name', 'n'],
  ['gradeLevel', 'gl'],
  ['section', 's'],
  ['classTeacherId', 'ct'],
  ['room', 'rm'],
  ['subjects', 'sb'],
  ['defaultFee', 'df'],
  ['academicYear', 'ay'],
];

export const SPEC_SUBJECT: FieldSpec = [
  ['id', 'i'],
  ['code', 'cd'],
  ['name', 'n'],
  ['gradeLevel', 'gl'],
  ['department', 'd'],
  ['description', 'ds'],
  ['credits', 'cr'],
  ['weeklyPeriods', 'wp'],
  ['passingScore', 'ps'],
  ['maxScore', 'ms'],
  ['teacherIds', 't'],
  ['classIds', 'c'],
  ['status', 'st'],
  ['createdAt', 'ca'],
];

export const SPEC_TEACHER: FieldSpec = [
  ['id', 'i'],
  ['employeeNo', 'e'],
  ['fullName', 'n'],
  ['email', 'em'],
  ['phone', 'p'],
  ['department', 'd'],
  ['subjects', 'sb'],
  ['avatarUrl', 'av'],
  ['baseSalary', 'bs'],
  ['allowances', 'al'],
  ['deductions', 'dd'],
  ['loginEnabled', 'le'],
  ['status', 'st'],
];

export const SPEC_STUDENT: FieldSpec = [
  ['id', 'i'],
  ['admissionNo', 'a'],
  ['fullName', 'n'],
  ['classId', 'c'],
  ['section', 's'],
  ['rollNo', 'r'],
  ['phone', 'p'],
  ['guardianRelation', 'gr'],
  ['guardianName', 'gn'],
  ['guardianEmail', 'ge'],
  ['guardianPhone', 'gp'],
  ['bloodGroup', 'bg'],
  ['dob', 'd'],
  ['address', 'ad'],
  ['photoUrl', 'pu'],
  ['photoKey', 'pk'],
  ['monthlyFee', 'mf'],
  ['sectionHistory', 'sh'],
  ['status', 'st'],
  ['cnic', 'cn'],
  ['caste', 'ca'],
  ['motherTongue', 'mt'],
  ['religion', 'rl'],
  ['gender', 'g'],
  ['nationality', 'na'],
  ['birthPlace', 'bp'],
  ['guardianCnic', 'gc'],
  ['guardianOccupation', 'go'],
  ['guardianEducation', 'ged'],
  ['guardianCaste', 'gca'],
  ['guardianMotherTongue', 'gm'],
  ['guardianAddress', 'ga'],
  ['loginEnabled', 'le'],
  ['parentLoginEnabled', 'ple'],
];

export const SPEC_TIMETABLE: FieldSpec = [
  ['id', 'i'],
  ['classId', 'c'],
  ['dayOfWeek', 'dw'],
  ['periodNumber', 'pn'],
  ['startTime', 'st'],
  ['endTime', 'et'],
  ['subject', 'sb'],
  ['teacherId', 't'],
  ['room', 'rm'],
];

export const SPEC_GRADE: FieldSpec = [
  ['id', 'i'],
  ['studentId', 's'],
  ['classId', 'c'],
  ['subject', 'sb'],
  ['assessmentName', 'an'],
  ['assessmentType', 'at'],
  ['term', 'tm'],
  ['score', 'sc'],
  ['maxScore', 'ms'],
  ['percentage', 'pc'],
  ['letterGrade', 'lg'],
  ['gpaPoints', 'gp'],
  ['teacherId', 't'],
  ['remarks', 'rm'],
  ['gradedAt', 'ga'],
];

export const SPEC_CLASS_TEST: FieldSpec = [
  ['id', 'i'],
  ['classId', 'c'],
  ['title', 'ti'],
  ['assessmentType', 'at'],
  ['term', 'tm'],
  ['testDate', 'td'],
  ['subjects', 'sb'],
  ['passingScore', 'ps'],
  ['status', 'st'],
  ['notes', 'nt'],
  ['seenBy', 'sn'],
  ['createdBy', 'cb'],
  ['createdAt', 'ca'],
  ['updatedAt', 'ua'],
];

export const SPEC_HOMEWORK: FieldSpec = [
  ['id', 'i'],
  ['classId', 'c'],
  ['subject', 'sb'],
  ['title', 'ti'],
  ['description', 'd'],
  ['dueDate', 'dd'],
  ['teacherId', 't'],
  ['teacherName', 'tn'],
  ['attachmentKey', 'ak'],
  ['attachmentName', 'an'],
  ['submissions', 'su'],
  ['seenBy', 'sn'],
  ['createdAt', 'ca'],
];

export const SPEC_FEE: FieldSpec = [
  ['id', 'i'],
  ['studentId', 's'],
  ['classId', 'c'],
  ['title', 'ti'],
  ['term', 'tm'],
  ['amountDue', 'ad'],
  ['amountPaid', 'ap'],
  ['dueDate', 'dd'],
  ['status', 'st'],
  ['receiptNo', 'rn'],
  ['paymentMethod', 'pm'],
  ['paidAt', 'pa'],
  ['discount', 'dc'],
  ['paidBy', 'pb'],
  ['recordedBy', 'rb'],
  ['paymentNote', 'pn'],
  ['month', 'm'],
  ['familyKey', 'fk'],
];

export const SPEC_PAYROLL: FieldSpec = [
  ['id', 'i'],
  ['teacherId', 't'],
  ['month', 'm'],
  ['baseSalary', 'bs'],
  ['allowances', 'al'],
  ['deductions', 'dd'],
  ['netPay', 'np'],
  ['paymentStatus', 'ps'],
  ['paidAt', 'pa'],
  ['referenceNo', 'rn'],
];

export const SPEC_EVENT: FieldSpec = [
  ['id', 'i'],
  ['title', 'ti'],
  ['date', 'd'],
  ['endDate', 'ed'],
  ['category', 'c'],
  ['audience', 'au'],
  ['location', 'lo'],
  ['description', 'ds'],
];

export const SPEC_ANNOUNCEMENT: FieldSpec = [
  ['id', 'i'],
  ['title', 'ti'],
  ['body', 'b'],
  ['priority', 'pr'],
  ['targetRole', 'tr'],
  ['authorName', 'au'],
  ['createdAt', 'ca'],
];

export const SPEC_USER: FieldSpec = [
  ['id', 'i'],
  ['displayName', 'n'],
  ['title', 'ti'],
  ['email', 'e'],
  ['phone', 'p'],
  ['passwordHash', 'h'],
  ['role', 'r'],
  ['linkedStudentIds', 'l'],
  ['teacherId', 't'],
  ['studentId', 's'],
  ['avatarUrl', 'av'],
  ['firebaseUid', 'f'],
  ['mustChangePassword', 'm'],
  ['createdAt', 'ca'],
  ['tokenVersion', 'tv'],
];

export function encodeShortTableRow<T extends object>(item: T, spec: FieldSpec): unknown[] {
  const rec = item as Record<string, unknown>;
  const row = spec.map(([fullKey]) => {
    const val = rec[fullKey];
    if (val === undefined || val === null || val === '') return null;
    if (Array.isArray(val) && val.length === 0) return null;
    if (val === false) return null;
    return val;
  });
  while (row.length > 0 && row[row.length - 1] === null) {
    row.pop();
  }
  return row;
}

export function packShortTable<T extends object>(
  items: T[],
  spec: FieldSpec
): ShortTable | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const cols = spec.map(([, shortKey]) => shortKey);
  const rows = items.map((item) => encodeShortTableRow(item, spec));
  return { c: cols, r: rows };
}

/**
 * Splits an already-packed ShortTable into multiple ShortTable chunks whose JSON
 * representation stays under `targetBytes` (default 1.5 MB). Measuring already-packed
 * rows instead of verbose objects packs ~3x more records per chunk.
 */
export function splitShortTableIntoChunks(
  table: ShortTable,
  targetBytes: number = R2_CHUNK_TARGET_BYTES
): ShortTable[] {
  if (!table || !Array.isArray(table.r) || table.r.length === 0) return [];
  const colsOverhead = Buffer.byteLength(JSON.stringify({ c: table.c, r: [] }), 'utf8');
  const chunks: ShortTable[] = [];
  let currentRows: unknown[][] = [];
  let currentBytes = colsOverhead;

  for (const row of table.r) {
    const rowSize = Buffer.byteLength(JSON.stringify(row), 'utf8') + 1;
    if (currentRows.length > 0 && currentBytes + rowSize > targetBytes) {
      chunks.push({ c: table.c, r: currentRows });
      currentRows = [row];
      currentBytes = colsOverhead + rowSize;
    } else {
      currentRows.push(row);
      currentBytes += rowSize;
    }
  }
  if (currentRows.length > 0) {
    chunks.push({ c: table.c, r: currentRows });
  }
  return chunks;
}

export function unpackShortTable<T extends object>(
  raw: ShortTable | undefined | null,
  spec: FieldSpec,
  defaults: Partial<T> = {}
): T[] {
  if (!raw || !Array.isArray(raw.c) || !Array.isArray(raw.r)) return [];
  const shortToFull = new Map<string, string>();
  for (const [fullKey, shortKey] of spec) {
    shortToFull.set(shortKey, fullKey);
  }
  return raw.r.map((row) => {
    const obj: Record<string, unknown> = { ...defaults };
    for (let i = 0; i < raw.c.length; i++) {
      const val = row[i];
      if (val === undefined || val === null) continue;
      const fullKey = shortToFull.get(raw.c[i]);
      if (fullKey) {
        obj[fullKey] = val;
      }
    }
    return obj as T;
  });
}

// ── SeenBy Tuple Map: { [studentId]: [seenAt, 'S'|'P', name?] } ──────────────────
export type SeenTuple = [string, 'S' | 'P'] | [string, 'S' | 'P', string];

export function packSeenMap(
  seenBy?: Record<string, SeenReceipt>
): Record<string, SeenTuple> | undefined {
  if (!seenBy) return undefined;
  const out: Record<string, SeenTuple> = {};
  for (const [sid, r] of Object.entries(seenBy)) {
    if (!r?.seenAt) continue;
    const rc: 'S' | 'P' = r.seenByRole === 'parent' ? 'P' : 'S';
    out[sid] = r.seenByName ? [r.seenAt, rc, r.seenByName] : [r.seenAt, rc];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function unpackSeenMap(raw: unknown): Record<string, SeenReceipt> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, SeenReceipt> = {};
  for (const [sid, val] of Object.entries(raw as Record<string, unknown>)) {
    if (!Array.isArray(val) || typeof val[0] !== 'string') continue;
    out[sid] = {
      seenAt: val[0],
      seenByRole: val[1] === 'P' ? 'parent' : 'student',
      ...(typeof val[2] === 'string' && val[2] ? { seenByName: val[2] } : {}),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

// ── Homework Submission Tuple: [statusCode('P'|'S'|'R'), submittedAt?, note?] ─────
type SubmissionStatusCode = 'P' | 'S' | 'R';
export type SubmissionTuple = [SubmissionStatusCode, (string | null)?, (string | null)?];

export function packSubmissionsMap(
  submissions?: Record<string, { status: 'pending' | 'submitted' | 'reviewed'; submittedAt?: string; note?: string }>
): Record<string, SubmissionTuple> | undefined {
  if (!submissions) return undefined;
  const out: Record<string, SubmissionTuple> = {};
  for (const [sid, sub] of Object.entries(submissions)) {
    if (!sub) continue;
    const sc: SubmissionStatusCode =
      sub.status === 'reviewed' ? 'R' : sub.status === 'submitted' ? 'S' : 'P';
    const row: SubmissionTuple = [sc];
    if (sub.submittedAt || sub.note) row.push(sub.submittedAt || null);
    if (sub.note) row.push(sub.note);
    out[sid] = row;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function unpackSubmissionsMap(
  raw: unknown
): Record<string, { status: 'pending' | 'submitted' | 'reviewed'; submittedAt?: string; note?: string }> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, { status: 'pending' | 'submitted' | 'reviewed'; submittedAt?: string; note?: string }> = {};
  for (const [sid, val] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(val)) {
      const status = val[0] === 'R' ? 'reviewed' : val[0] === 'S' ? 'submitted' : 'pending';
      out[sid] = {
        status,
        ...(typeof val[1] === 'string' && val[1] ? { submittedAt: val[1] } : {}),
        ...(typeof val[2] === 'string' && val[2] ? { note: val[2] } : {}),
      };
    } else if (val && typeof val === 'object') {
      const obj = val as { status?: 'pending' | 'submitted' | 'reviewed'; submittedAt?: string; note?: string };
      out[sid] = {
        status: obj.status || 'pending',
        ...(obj.submittedAt ? { submittedAt: obj.submittedAt } : {}),
        ...(obj.note ? { note: obj.note } : {}),
      };
    }
  }
  return out;
}

// ── ClassTest Subject Tuple: [subject, maxScore] ─────────────────────────────────
export type TestSubjectTuple = [string, number];

export function packTestSubjects(
  subjects?: Array<{ subject: string; maxScore: number }>
): TestSubjectTuple[] | undefined {
  if (!Array.isArray(subjects) || subjects.length === 0) return undefined;
  return subjects.map((s) => [s.subject, s.maxScore]);
}

export function unpackTestSubjects(raw: unknown): Array<{ subject: string; maxScore: number }> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{ subject: string; maxScore: number }> = [];
  for (const item of raw) {
    if (Array.isArray(item) && typeof item[0] === 'string') {
      out.push({ subject: item[0], maxScore: Number(item[1] ?? 100) });
    } else if (item && typeof item === 'object') {
      const obj = item as { subject?: string; maxScore?: number };
      if (obj.subject) out.push({ subject: obj.subject, maxScore: Number(obj.maxScore ?? 100) });
    }
  }
  return out;
}

// ── Student SectionHistory Tuple: [classId, from, to?] ───────────────────────────
export type SectionHistoryTuple = [string, string] | [string, string, string];

export function packSectionHistory(
  history?: Array<{ classId: string; from: string; to?: string }>
): SectionHistoryTuple[] | undefined {
  if (!Array.isArray(history) || history.length === 0) return undefined;
  return history.map((h) => (h.to ? [h.classId, h.from || '', h.to] : [h.classId, h.from || '']));
}

export function unpackSectionHistory(
  raw: unknown
): Array<{ classId: string; from: string; to?: string }> | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: Array<{ classId: string; from: string; to?: string }> = [];
  for (const item of raw) {
    if (Array.isArray(item) && typeof item[0] === 'string') {
      out.push({
        classId: item[0],
        from: typeof item[1] === 'string' ? item[1] : '',
        ...(typeof item[2] === 'string' && item[2] ? { to: item[2] } : {}),
      });
    } else if (item && typeof item === 'object') {
      const obj = item as { classId?: string; from?: string; to?: string };
      if (obj.classId) {
        out.push({
          classId: obj.classId,
          from: obj.from || '',
          ...(obj.to ? { to: obj.to } : {}),
        });
      }
    }
  }
  return out.length > 0 ? out : undefined;
}

// ── Push Subscription Tuple: [id, userId, roleCode, endpoint, p256dh, auth, updatedAt] ──
export type PushTuple = [string, string, RoleCode, string, string, string, string];

export function packPushTuple(sub: StoredPushSubscription): PushTuple {
  return [
    sub.id,
    sub.userId,
    ROLE_TO_CODE[sub.role] || 'S',
    sub.endpoint,
    sub.keys.p256dh,
    sub.keys.auth,
    sub.updatedAt || sub.createdAt,
  ];
}

export function unpackPushTuple(instituteId: string, raw: PushTuple): StoredPushSubscription | null {
  if (!Array.isArray(raw) || raw.length < 6 || !raw[3] || !raw[4] || !raw[5]) return null;
  const ts = raw[6] || '';
  return {
    id: raw[0] || '',
    instituteId,
    userId: raw[1] || '',
    role: CODE_TO_ROLE[raw[2]] || 'student',
    endpoint: raw[3],
    keys: { p256dh: raw[4], auth: raw[5] },
    createdAt: ts,
    updatedAt: ts,
  };
}

// ── Audit Entry Tuple: [id, actionCode, actorId, summary, createdAt, actorName?, roleCode?, category?] ──
export type AuditTuple = [
  string,
  AuditActionCode,
  string,
  string,
  string,
  (string | null)?,
  (string | null)?,
  (string | null)?,
];

export function packAuditTuple(entry: {
  id: string;
  action: AuditActionName;
  actorId: string;
  summary: string;
  createdAt: string;
  actorName?: string;
  actorRole?: string;
  category?: string;
}): AuditTuple {
  const row: AuditTuple = [
    entry.id,
    AUDIT_ACTION_TO_CODE[entry.action] || 'DU',
    entry.actorId,
    String(entry.summary || '').slice(0, 160),
    entry.createdAt,
  ];
  const rCode = entry.actorRole ? ROLE_TO_CODE[entry.actorRole as UserRole] || entry.actorRole : null;
  if (entry.actorName || rCode || entry.category) row.push(entry.actorName || null);
  if (rCode || entry.category) row.push(rCode);
  if (entry.category) row.push(entry.category);
  return row;
}

export function unpackAuditTuple(raw: AuditTuple): {
  id: string;
  action: AuditActionName;
  actorId: string;
  summary: string;
  createdAt: string;
  actorName?: string;
  actorRole?: string;
  category?: string;
} | null {
  if (!Array.isArray(raw) || raw.length < 5 || !raw[0] || !raw[4]) return null;
  const roleRaw = raw[6] || undefined;
  return {
    id: raw[0],
    action: CODE_TO_AUDIT_ACTION[raw[1]] || 'DATA_UPDATED',
    actorId: raw[2] || '',
    summary: raw[3] || '',
    createdAt: raw[4],
    ...(raw[5] ? { actorName: raw[5] } : {}),
    ...(roleRaw ? { actorRole: CODE_TO_ROLE[roleRaw] || roleRaw } : {}),
    ...(raw[7] ? { category: raw[7] } : {}),
  };
}

// ── Auth Entry Tuple: [id, instId, roleCode, name, pwdHash, phone?, email?, linkedIds?, teacherId?, studentId?, fbUid?, mustChange?, avatar?, tokenVersion?] ──
export type AuthTuple = [
  string,
  string,
  RoleCode,
  string,
  string,
  (string | null)?,
  (string | null)?,
  (string[] | null)?,
  (string | null)?,
  (string | null)?,
  (string | null)?,
  (1 | null)?,
  (string | null)?,
  (number | null)?,
];

export function packAuthTuple(user: StoredUser): AuthTuple {
  const tv = typeof user.tokenVersion === 'number' && user.tokenVersion > 0 ? user.tokenVersion : null;
  const row: unknown[] = [
    user.id,
    user.instituteId,
    ROLE_TO_CODE[user.role] || 'S',
    user.displayName,
    user.passwordHash,
    user.phone || null,
    user.email || null,
    user.linkedStudentIds?.length ? user.linkedStudentIds : null,
    user.teacherId || null,
    user.studentId || null,
    user.firebaseUid || null,
    user.mustChangePassword ? 1 : null,
    user.avatarUrl || null,
    tv,
  ];
  while (row.length > 5 && row[row.length - 1] === null) {
    row.pop();
  }
  return row as AuthTuple;
}

export function unpackAuthTuple(raw: AuthTuple): StoredUser | null {
  if (!Array.isArray(raw) || raw.length < 5 || !raw[0] || !raw[1]) return null;
  return {
    id: raw[0],
    instituteId: raw[1],
    role: CODE_TO_ROLE[raw[2]] || 'student',
    displayName: raw[3] || '',
    passwordHash: raw[4] || '',
    ...(raw[5] ? { phone: raw[5] } : {}),
    email: raw[6] || '',
    linkedStudentIds: Array.isArray(raw[7]) ? raw[7] : [],
    ...(raw[8] ? { teacherId: raw[8] } : {}),
    ...(raw[9] ? { studentId: raw[9] } : {}),
    ...(raw[10] ? { firebaseUid: raw[10] } : {}),
    ...(raw[11] === 1 ? { mustChangePassword: true } : {}),
    ...(raw[12] ? { avatarUrl: raw[12] } : {}),
    ...(typeof raw[13] === 'number' && raw[13] > 0 ? { tokenVersion: raw[13] } : {}),
    createdAt: '',
  };
}

// ── Institute Meta Compact Tuple for R2 Registry ─────────────────────────────────
export type CompactInstituteTuple = [
  name: string,
  instituteType: string,
  code: string,
  counts: [number, number, number],
  versions: [number, number, number, number, number, number],
  mutIds: string[],
  updatedAt: string,
  tagline?: string | null,
  academicYear?: string | null,
  portalLoginAccess?: [0 | 1, 0 | 1, 0 | 1] | null, // [teacher, parent, student]
  subscription?: CompactSubTuple | Institute['subscription'] | null,
];

export function packInstituteMetaTuple(
  inst: Institute,
  counts: { students: number; teachers: number; classes: number },
  versions: [number, number, number, number, number, number],
  mutIds: string[],
  updatedAt: string
): CompactInstituteTuple {
  const pla = inst.portalLoginAccess;
  const plaTuple: [0 | 1, 0 | 1, 0 | 1] | null = pla
    ? [pla.teacher ? 1 : 0, pla.parent ? 1 : 0, pla.student ? 1 : 0]
    : null;
  const sub = inst.subscription ? packSubscription(inst.subscription) : null;
  const row: CompactInstituteTuple = [
    inst.name,
    inst.instituteType || 'School',
    inst.code,
    [counts.students, counts.teachers, counts.classes],
    versions,
    mutIds.slice(-16),
    updatedAt,
  ];
  if (inst.tagline || inst.academicYear || plaTuple || sub) row.push(inst.tagline || null);
  if (inst.academicYear || plaTuple || sub) row.push(inst.academicYear || null);
  if (plaTuple || sub) row.push(plaTuple);
  if (sub) row.push(sub);
  return row;
}

export function unpackInstituteMetaTuple(id: string, raw: CompactInstituteTuple): {
  institute: Institute;
  counts: { students: number; teachers: number; classes: number };
  versions: {
    roster: number;
    attendance: number;
    grades: number;
    finance: number;
    notices: number;
    accounts: number;
  };
  processedMutationIds: string[];
  storageBackend: 'r2-worker';
  updatedAt: string;
} {
  const v = raw[4] || [1, 0, 0, 0, 1, 1];
  const pla = raw[9];
  const sub = raw[10];
  return {
    institute: {
      id,
      name: raw[0] || '',
      instituteType: (raw[1] as Institute['instituteType']) || 'School',
      code: raw[2] || '',
      tagline: raw[7] || '',
      academicYear: raw[8] || '',
      address: '',
      phone: '',
      email: '',
      ...(pla
        ? {
            portalLoginAccess: {
              teacher: Boolean(pla[0]),
              parent: Boolean(pla[1]),
              student: Boolean(pla[2]),
            },
          }
        : {}),
      ...(sub ? { subscription: unpackSubscription(sub) } : {}),
      createdAt: raw[6] || '',
    },
    counts: {
      students: raw[3]?.[0] || 0,
      teachers: raw[3]?.[1] || 0,
      classes: raw[3]?.[2] || 0,
    },
    versions: {
      roster: v[0] || 0,
      attendance: v[1] || 0,
      grades: v[2] || 0,
      finance: v[3] || 0,
      notices: v[4] || 0,
      accounts: v[5] || 0,
    },
    processedMutationIds: Array.isArray(raw[5]) ? raw[5] : [],
    storageBackend: 'r2-worker',
    updatedAt: raw[6] || '',
  };
}

// ── 256-Bucket Deterministic Hash for Auth Index ─────────────────────────────────
export function authBucketForKey(lookupKey: string): `auth-idx/${string}` {
  const hex = crypto.createHash('sha256').update(lookupKey).digest('hex').slice(0, 2);
  return `auth-idx/${hex}`;
}

// ── Date Partition Key (YYYY-MM) ─────────────────────────────────────────────────
export function extractYearMonth(raw?: string | null): string {
  if (typeof raw === 'string') {
    const match = /^(\d{4})-(0[1-9]|1[0-2])/.exec(raw.trim());
    if (match) return `${match[1]}-${match[2]}`;
  }
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function formatChunkPart(index: number): string {
  return `p${String(index).padStart(2, '0')}`;
}

/**
 * Intelligently splits an array of records into chunks whose JSON representation
 * stays under `targetBytes` (default 1.5 MB), so large institutes (50K+ students)
 * automatically spill across multiple R2 files instead of hitting file limits.
 */
export function splitIntoByteChunks<T>(
  items: T[],
  targetBytes: number = R2_CHUNK_TARGET_BYTES
): T[][] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const chunks: T[][] = [];
  let current: T[] = [];
  let currentBytes = 2; // "[]"

  for (const item of items) {
    const size = Buffer.byteLength(JSON.stringify(item), 'utf8') + 1;
    if (current.length > 0 && currentBytes + size > targetBytes) {
      chunks.push(current);
      current = [item];
      currentBytes = 2 + size;
    } else {
      current.push(item);
      currentBytes += size;
    }
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}

export function hashJsonFast(data: unknown): string {
  return crypto.createHash('sha1').update(JSON.stringify(data)).digest('hex').slice(0, 12);
}

export function groupByMonth<T>(
  items: T[],
  getDate: (item: T) => string | undefined | null
): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const ym = extractYearMonth(getDate(item));
    const list = map.get(ym);
    if (list) list.push(item);
    else map.set(ym, [item]);
  }
  return map;
}
