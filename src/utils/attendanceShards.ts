import type {
  AttendanceRecord,
  AttendanceStatus,
  ClassSection,
  LeaveRequest,
  StudentRecord,
  StudentSectionHistoryEntry,
  TeacherAttendanceRecord,
} from '../types/school.ts';
import { compactRecord, packTable, type PackedTable, unpackTable } from './compact.ts';

export const STUDENT_STATUS_TO_CHAR: Record<AttendanceStatus, string> = {
  present: 'P',
  late: 'L',
  absent: 'A',
  excused: 'E',
};

export const CHAR_TO_STUDENT_STATUS: Record<string, AttendanceStatus> = {
  P: 'present',
  L: 'late',
  A: 'absent',
  E: 'excused',
};

export const TEACHER_STATUS_TO_CHAR: Record<TeacherAttendanceRecord['status'], string> = {
  present: 'P',
  late: 'L',
  absent: 'A',
  leave: 'V',
};

export const CHAR_TO_TEACHER_STATUS: Record<string, TeacherAttendanceRecord['status']> = {
  P: 'present',
  L: 'late',
  A: 'absent',
  V: 'leave',
};

/**
 * Option B ultra-compact section+month attendance shard (~60 bytes per student/month).
 * Stored at `{instituteId}/data/sections/{sectionId}/attendance/{YYYY-MM}.json`.
 */
export interface SectionMonthlyAttendanceShard {
  v: 2;
  c: string; // sectionId (immutable ClassSection.id)
  m: string; // YYYY-MM
  g?: string; // gradeLevel snapshot
  s?: string; // section label snapshot
  y?: string; // academicYear snapshot
  /** Per-day batch metadata: day ("1".."31") -> [markedBy, unixEpochSec] */
  by: Record<string, [string, number?]>;
  /** StudentId -> up-to-31-char string indexed by (day - 1), '.' = unmarked, P/L/A/E */
  r: Record<string, string>;
  /** Optional notes keyed by `${studentId}:${day}` */
  n?: Record<string, string>;
  /** Per-student marker/time override when different from day batch: `${studentId}:${day}` -> [markedBy, epochSec] */
  ov?: Record<string, [string, number?]>;
}

/**
 * Compact monthly teacher attendance shard.
 * Stored at `{instituteId}/data/teacher-attendance/{YYYY-MM}.json`.
 */
export interface TeacherMonthlyAttendanceShard {
  v: 2;
  m: string; // YYYY-MM
  /** teacherId -> day ("1".."31") -> [char, checkInTime, markedBy?, epochSec?, note?] */
  r: Record<string, Record<string, [string, string?, string?, number?, string?]>>;
}

/**
 * Compact monthly leave shard.
 * Stored at `{instituteId}/data/leaves/{YYYY-MM}.json`.
 */
export interface MonthlyLeaveShard {
  v: 2;
  m: string;
  lv?: PackedTable;
}

/**
 * Compact monthly school attendance rollup for instant Dashboard KPIs.
 * Stored at `{instituteId}/data/attendance-summary/{YYYY-MM}.json`.
 * `d[sectionId][day]` = `[present, late, absent, excused]`
 */
export interface AttendanceMonthlySummaryShard {
  v: 2;
  m: string;
  d: Record<string, Record<string, [number, number, number, number]>>;
}

export interface AttendanceShardIndex {
  sectionMonths: Record<string, string[]>;
  teacherMonths: string[];
  leaveMonths: string[];
  summaryMonths?: string[];
}

export const COLS_LEAVE_MONTHLY = [
  'id',
  'requesterRole',
  'studentId',
  'teacherId',
  'applicantName',
  'category',
  'startDate',
  'endDate',
  'reason',
  'status',
  'reviewedBy',
  'reviewedAt',
  'reviewNote',
  'createdAt',
];

export function isValidYearMonth(month: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month);
}

export function isValidIsoDate(date: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) return false;
  const [y, m, d] = date.split('-').map((n) => Number.parseInt(n, 10));
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return (
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d
  );
}

export function extractYearMonth(dateOrMonth: string): string | null {
  const clean = String(dateOrMonth || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(clean)) return clean.slice(0, 7);
  if (/^\d{4}-\d{2}$/.test(clean)) return clean;
  return null;
}

export function extractDayNumber(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}/.test(date)) return null;
  const day = Number.parseInt(date.slice(8, 10), 10);
  if (!Number.isFinite(day) || day < 1 || day > 31) return null;
  return day;
}

export function buildDateFromMonthDay(month: string, day: number): string {
  return `${month}-${String(day).padStart(2, '0')}`;
}

function toEpochSec(iso?: string): number | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.floor(ms / 1000);
}

function fromEpochSec(epochSec?: number, fallbackDate?: string): string {
  if (typeof epochSec === 'number' && Number.isFinite(epochSec) && epochSec > 0) {
    return new Date(epochSec * 1000).toISOString();
  }
  return fallbackDate ? `${fallbackDate}T12:00:00.000Z` : new Date().toISOString();
}

export function sectionAttendanceShardName(sectionId: string, month: string): string {
  const safeSec = sectionId.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
  return `sections/${safeSec}/attendance/${month}`;
}

export function teacherAttendanceShardName(month: string): string {
  return `teacher-attendance/${month}`;
}

export function leaveShardName(month: string): string {
  return `leaves/${month}`;
}

export function summaryShardName(month: string): string {
  return `attendance-summary/${month}`;
}

/**
 * Encodes one section + month's AttendanceRecord list into the ultra-compact day-string shard.
 */
export function packSectionMonthAttendance(params: {
  sectionId: string;
  month: string;
  records: ReadonlyArray<AttendanceRecord>;
  sectionMeta?: Pick<ClassSection, 'gradeLevel' | 'section' | 'academicYear'>;
}): SectionMonthlyAttendanceShard {
  const { sectionId, month, records, sectionMeta } = params;
  const by: Record<string, [string, number?]> = {};
  const dayCharArrays: Record<string, string[]> = {};
  const notes: Record<string, string> = {};
  const overrides: Record<string, [string, number?]> = {};

  // Determine the dominant (markedBy, epochSec) per day so shared values aren't repeated
  const dayMarkerCounts = new Map<string, Map<string, { count: number; markedBy: string; epochSec?: number }>>();

  for (const rec of records) {
    const day = extractDayNumber(rec.date);
    if (!day) continue;
    const dayKey = String(day);
    const epochSec = toEpochSec(rec.updatedAt);
    const markedBy = rec.markedBy || 'staff';
    const sig = `${markedBy}|${epochSec ?? ''}`;
    let inner = dayMarkerCounts.get(dayKey);
    if (!inner) {
      inner = new Map();
      dayMarkerCounts.set(dayKey, inner);
    }
    const cur = inner.get(sig);
    if (cur) {
      cur.count += 1;
    } else {
      inner.set(sig, { count: 1, markedBy, epochSec });
    }
  }

  for (const [dayKey, counts] of dayMarkerCounts.entries()) {
    let best: { count: number; markedBy: string; epochSec?: number } | null = null;
    for (const candidate of counts.values()) {
      if (!best || candidate.count > best.count) {
        best = candidate;
      }
    }
    if (best) {
      by[dayKey] = best.epochSec !== undefined ? [best.markedBy, best.epochSec] : [best.markedBy];
    }
  }

  for (const rec of records) {
    const day = extractDayNumber(rec.date);
    if (!day) continue;
    const char = STUDENT_STATUS_TO_CHAR[rec.status] || 'P';
    const sid = String(rec.studentId);
    if (!dayCharArrays[sid]) {
      dayCharArrays[sid] = [];
    }
    const arr = dayCharArrays[sid];
    while (arr.length < day) {
      arr.push('.');
    }
    arr[day - 1] = char;

    const noteClean = rec.note ? String(rec.note).trim() : '';
    if (noteClean) {
      notes[`${sid}:${day}`] = noteClean;
    }

    const dayKey = String(day);
    const dominant = by[dayKey];
    const markedBy = rec.markedBy || 'staff';
    const epochSec = toEpochSec(rec.updatedAt);
    if (
      dominant &&
      (dominant[0] !== markedBy || (dominant[1] ?? undefined) !== epochSec)
    ) {
      overrides[`${sid}:${day}`] = epochSec !== undefined ? [markedBy, epochSec] : [markedBy];
    }
  }

  const r: Record<string, string> = {};
  for (const [sid, arr] of Object.entries(dayCharArrays)) {
    const joined = arr.join('').replace(/\.+$/, '');
    if (joined.length > 0) {
      r[sid] = joined;
    }
  }

  const shard: SectionMonthlyAttendanceShard = {
    v: 2,
    c: sectionId,
    m: month,
    ...(sectionMeta?.gradeLevel ? { g: sectionMeta.gradeLevel } : {}),
    ...(sectionMeta?.section ? { s: sectionMeta.section } : {}),
    ...(sectionMeta?.academicYear ? { y: sectionMeta.academicYear } : {}),
    by,
    r,
  };
  if (Object.keys(notes).length > 0) {
    shard.n = notes;
  }
  if (Object.keys(overrides).length > 0) {
    shard.ov = overrides;
  }
  return shard;
}

/**
 * Unpacks a SectionMonthlyAttendanceShard (or single-day Worker slice) back into AttendanceRecord[].
 */
export function unpackSectionMonthAttendance(params: {
  instituteId: string;
  shard: SectionMonthlyAttendanceShard | null | undefined;
  filterDate?: string;
  allowedStudentIds?: ReadonlySet<string>;
}): AttendanceRecord[] {
  const { instituteId, shard, filterDate, allowedStudentIds } = params;
  if (!shard || !shard.c || !shard.m || !shard.r) return [];

  const filterDay = filterDate ? extractDayNumber(filterDate) : null;
  if (filterDate && (!filterDay || extractYearMonth(filterDate) !== shard.m)) {
    return [];
  }

  const out: AttendanceRecord[] = [];
  const sectionId = shard.c;
  const month = shard.m;

  for (const [studentId, dayStr] of Object.entries(shard.r)) {
    if (allowedStudentIds && !allowedStudentIds.has(studentId)) continue;
    if (typeof dayStr !== 'string') continue;

    const startDay = filterDay ?? 1;
    const endDay = filterDay ?? dayStr.length;

    for (let day = startDay; day <= endDay && day <= dayStr.length; day += 1) {
      const ch = dayStr[day - 1];
      const status = CHAR_TO_STUDENT_STATUS[ch];
      if (!status) continue;

      const date = buildDateFromMonthDay(month, day);
      const dayKey = String(day);
      const ovKey = `${studentId}:${day}`;
      const override = shard.ov?.[ovKey];
      const baseMeta = shard.by?.[dayKey];

      const markedBy = override?.[0] ?? baseMeta?.[0] ?? 'staff';
      const epochSec = override?.[1] ?? baseMeta?.[1];
      const note = shard.n?.[ovKey];

      const rec: AttendanceRecord = {
        id: `att-${studentId}-${date}`,
        instituteId,
        studentId,
        classId: sectionId,
        date,
        status,
        markedBy,
        updatedAt: fromEpochSec(epochSec, date),
        ...(note ? { note } : {}),
      };
      out.push(rec);
    }
  }

  return out;
}

/**
 * Slices a SectionMonthlyAttendanceShard to a single day in Edge Worker / server responses.
 */
export function sliceSectionShardForDate(
  shard: SectionMonthlyAttendanceShard,
  date: string
): SectionMonthlyAttendanceShard | null {
  const month = extractYearMonth(date);
  const day = extractDayNumber(date);
  if (!month || !day || shard.m !== month) return null;

  const dayKey = String(day);
  const r: Record<string, string> = {};
  const n: Record<string, string> = {};
  const ov: Record<string, [string, number?]> = {};

  for (const [studentId, dayStr] of Object.entries(shard.r || {})) {
    if (typeof dayStr !== 'string' || dayStr.length < day) continue;
    const ch = dayStr[day - 1];
    if (!CHAR_TO_STUDENT_STATUS[ch]) continue;
    r[studentId] = '.'.repeat(day - 1) + ch;
    const k = `${studentId}:${day}`;
    if (shard.n?.[k]) n[k] = shard.n[k];
    if (shard.ov?.[k]) ov[k] = shard.ov[k];
  }

  return {
    v: 2,
    c: shard.c,
    m: shard.m,
    ...(shard.g ? { g: shard.g } : {}),
    ...(shard.s ? { s: shard.s } : {}),
    ...(shard.y ? { y: shard.y } : {}),
    by: shard.by?.[dayKey] ? { [dayKey]: shard.by[dayKey] } : {},
    r,
    ...(Object.keys(n).length > 0 ? { n } : {}),
    ...(Object.keys(ov).length > 0 ? { ov } : {}),
  };
}

export function packTeacherMonthAttendance(
  month: string,
  records: ReadonlyArray<TeacherAttendanceRecord>
): TeacherMonthlyAttendanceShard {
  const r: TeacherMonthlyAttendanceShard['r'] = {};
  for (const rec of records) {
    const day = extractDayNumber(rec.date);
    if (!day) continue;
    const tid = String(rec.teacherId);
    if (!r[tid]) r[tid] = {};
    const ch = TEACHER_STATUS_TO_CHAR[rec.status] || 'P';
    const epochSec = toEpochSec(rec.updatedAt);
    const tuple: [string, string?, string?, number?, string?] = [
      ch,
      rec.checkInTime || undefined,
      rec.markedBy || undefined,
      epochSec,
      rec.note || undefined,
    ];
    while (tuple.length > 1 && tuple[tuple.length - 1] === undefined) {
      tuple.pop();
    }
    r[tid][String(day)] = tuple;
  }
  return { v: 2, m: month, r };
}

export function unpackTeacherMonthAttendance(params: {
  instituteId: string;
  shard: TeacherMonthlyAttendanceShard | null | undefined;
  filterDate?: string;
  allowedTeacherIds?: ReadonlySet<string>;
}): TeacherAttendanceRecord[] {
  const { instituteId, shard, filterDate, allowedTeacherIds } = params;
  if (!shard || !shard.m || !shard.r) return [];

  const filterDay = filterDate ? extractDayNumber(filterDate) : null;
  if (filterDate && (!filterDay || extractYearMonth(filterDate) !== shard.m)) {
    return [];
  }

  const out: TeacherAttendanceRecord[] = [];
  for (const [teacherId, days] of Object.entries(shard.r)) {
    if (allowedTeacherIds && !allowedTeacherIds.has(teacherId)) continue;
    for (const [dayKey, tuple] of Object.entries(days || {})) {
      const day = Number.parseInt(dayKey, 10);
      if (!Number.isFinite(day) || day < 1 || day > 31) continue;
      if (filterDay && day !== filterDay) continue;
      const status = CHAR_TO_TEACHER_STATUS[tuple[0]] || 'present';
      const date = buildDateFromMonthDay(shard.m, day);
      out.push(
        compactRecord({
          id: `tatt-${teacherId}-${date}`,
          instituteId,
          teacherId,
          date,
          status,
          checkInTime: tuple[1],
          markedBy: tuple[2],
          updatedAt: tuple[3] ? fromEpochSec(tuple[3], date) : undefined,
          note: tuple[4],
        }) as unknown as TeacherAttendanceRecord
      );
    }
  }
  return out;
}

export function packLeaveMonthRecords(
  month: string,
  leaves: ReadonlyArray<LeaveRequest>
): MonthlyLeaveShard {
  const lv = packTable([...leaves], COLS_LEAVE_MONTHLY);
  return {
    v: 2,
    m: month,
    ...(lv ? { lv } : {}),
  };
}

export function unpackLeaveMonthRecords(
  instituteId: string,
  shard: MonthlyLeaveShard | null | undefined
): LeaveRequest[] {
  if (!shard?.lv) return [];
  return unpackTable<LeaveRequest>(shard.lv, { instituteId });
}

export function buildMonthlySummaryShard(
  month: string,
  records: ReadonlyArray<AttendanceRecord>
): AttendanceMonthlySummaryShard {
  const d: AttendanceMonthlySummaryShard['d'] = {};
  for (const rec of records) {
    if (extractYearMonth(rec.date) !== month) continue;
    const day = extractDayNumber(rec.date);
    if (!day) continue;
    const dayKey = String(day);
    if (!d[rec.classId]) d[rec.classId] = {};
    if (!d[rec.classId][dayKey]) d[rec.classId][dayKey] = [0, 0, 0, 0];
    const bucket = d[rec.classId][dayKey];
    if (rec.status === 'present') bucket[0] += 1;
    else if (rec.status === 'late') bucket[1] += 1;
    else if (rec.status === 'absent') bucket[2] += 1;
    else if (rec.status === 'excused') bucket[3] += 1;
  }
  return { v: 2, m: month, d };
}

export function partitionAttendanceBySectionMonth(
  records: ReadonlyArray<AttendanceRecord>
): Map<string, { sectionId: string; month: string; records: AttendanceRecord[] }> {
  const map = new Map<string, { sectionId: string; month: string; records: AttendanceRecord[] }>();
  for (const rec of records) {
    const month = extractYearMonth(rec.date);
    if (!month || !rec.classId) continue;
    const key = `${rec.classId}::${month}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { sectionId: rec.classId, month, records: [] };
      map.set(key, entry);
    }
    entry.records.push(rec);
  }
  return map;
}

export function partitionTeacherAttendanceByMonth(
  records: ReadonlyArray<TeacherAttendanceRecord>
): Map<string, TeacherAttendanceRecord[]> {
  const map = new Map<string, TeacherAttendanceRecord[]>();
  for (const rec of records) {
    const month = extractYearMonth(rec.date);
    if (!month) continue;
    const list = map.get(month) || [];
    list.push(rec);
    map.set(month, list);
  }
  return map;
}

export function partitionLeavesByMonth(
  leaves: ReadonlyArray<LeaveRequest>
): Map<string, LeaveRequest[]> {
  const map = new Map<string, LeaveRequest[]>();
  for (const lv of leaves) {
    const month = extractYearMonth(lv.startDate) || extractYearMonth(lv.createdAt) || new Date().toISOString().slice(0, 7);
    const list = map.get(month) || [];
    list.push(lv);
    map.set(month, list);
  }
  return map;
}

/**
 * Updates `student.sectionHistory` cleanly whenever a student is promoted or transferred
 * between sections, so historical attendance in old sections remains addressable on demand.
 */
export function appendStudentSectionHistory(params: {
  existingHistory?: ReadonlyArray<StudentSectionHistoryEntry>;
  previousClassId?: string;
  nextClassId: string;
  transferDate?: string; // YYYY-MM-DD or YYYY-MM
}): StudentSectionHistoryEntry[] | undefined {
  const { existingHistory, previousClassId, nextClassId, transferDate } = params;
  const history = existingHistory ? existingHistory.map((h) => ({ ...h })) : [];

  if (!previousClassId || previousClassId === nextClassId) {
    return history.length > 0 ? history : undefined;
  }

  const month =
    (transferDate && extractYearMonth(transferDate)) || new Date().toISOString().slice(0, 7);

  // Close the most recent open entry or add one for previousClassId
  const last = history[history.length - 1];
  if (last && last.classId === previousClassId && !last.to) {
    last.to = month;
  } else {
    const alreadyRecordedSameMonth =
      last && last.classId === previousClassId && last.to === month;
    if (!alreadyRecordedSameMonth) {
      history.push({
        classId: previousClassId,
        from: last?.to || '',
        to: month,
      });
    }
  }

  return history;
}

/**
 * Resolves all (sectionId, month) pairs needed to fetch a student's attendance for a given month
 * (handling both current class and mid-month / past promotions via sectionHistory).
 */
export function resolveStudentSectionIdsForMonth(
  student: Pick<StudentRecord, 'classId' | 'sectionHistory'>,
  month: string
): string[] {
  const ids = new Set<string>();
  if (student.classId) ids.add(student.classId);
  for (const h of student.sectionHistory || []) {
    if (!h.classId) continue;
    const afterStart = !h.from || month >= h.from;
    const beforeEnd = !h.to || month <= h.to;
    if (afterStart && beforeEnd) {
      ids.add(h.classId);
    }
  }
  return Array.from(ids);
}

/**
 * Deduplicates and merges newly fetched attendance records into an existing list,
 * preferring the newer `updatedAt` timestamp when both share `(studentId, date)`.
 */
export function mergeAttendanceRecords(
  existing: ReadonlyArray<AttendanceRecord>,
  incoming: ReadonlyArray<AttendanceRecord>
): AttendanceRecord[] {
  if (incoming.length === 0) return [...existing];
  const map = new Map<string, AttendanceRecord>();
  for (const rec of existing) {
    map.set(`${rec.studentId}::${rec.date}`, rec);
  }
  for (const rec of incoming) {
    const key = `${rec.studentId}::${rec.date}`;
    const prev = map.get(key);
    if (!prev || (rec.updatedAt || '') >= (prev.updatedAt || '')) {
      map.set(key, rec);
    }
  }
  return Array.from(map.values());
}

export function mergeTeacherAttendanceRecords(
  existing: ReadonlyArray<TeacherAttendanceRecord>,
  incoming: ReadonlyArray<TeacherAttendanceRecord>
): TeacherAttendanceRecord[] {
  if (incoming.length === 0) return [...existing];
  const map = new Map<string, TeacherAttendanceRecord>();
  for (const rec of existing) {
    map.set(`${rec.teacherId}::${rec.date}`, rec);
  }
  for (const rec of incoming) {
    const key = `${rec.teacherId}::${rec.date}`;
    const prev = map.get(key);
    if (!prev || (rec.updatedAt || '') >= (prev.updatedAt || '')) {
      map.set(key, rec);
    }
  }
  return Array.from(map.values());
}

export function mergeLeaveRecords(
  existing: ReadonlyArray<LeaveRequest>,
  incoming: ReadonlyArray<LeaveRequest>
): LeaveRequest[] {
  if (incoming.length === 0) return [...existing];
  const map = new Map<string, LeaveRequest>();
  for (const lv of existing) map.set(lv.id, lv);
  for (const lv of incoming) map.set(lv.id, lv);
  return Array.from(map.values()).sort((a, b) =>
    (b.createdAt || '').localeCompare(a.createdAt || '')
  );
}
