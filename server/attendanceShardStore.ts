import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  fetchInstituteShard,
  putInstituteShard,
  sanitizeSegment,
} from '../R2/r2Client.ts';
import { getR2Config, isValidR2ShardName, type R2ShardName } from '../R2/r2Config.ts';
import type {
  AttendanceRecord,
  ClassSection,
  LeaveRequest,
  TeacherAttendanceRecord,
} from '../src/types/school.ts';
import {
  type AttendanceMonthlySummaryShard,
  type AttendanceShardIndex,
  buildMonthlySummaryShard,
  extractYearMonth,
  leaveShardName,
  type MonthlyLeaveShard,
  packLeaveMonthRecords,
  packSectionMonthAttendance,
  packTeacherMonthAttendance,
  partitionAttendanceBySectionMonth,
  partitionLeavesByMonth,
  partitionTeacherAttendanceByMonth,
  sectionAttendanceShardName,
  type SectionMonthlyAttendanceShard,
  sliceSectionShardForDate,
  summaryShardName,
  teacherAttendanceShardName,
  type TeacherMonthlyAttendanceShard,
  unpackLeaveMonthRecords,
  unpackSectionMonthAttendance,
  unpackTeacherMonthAttendance,
} from '../src/utils/attendanceShards.ts';
import type { InstituteDataBucket } from './seedData.ts';

function getLocalShardBaseDir(): string {
  if (process.env.STORE_DIR) return path.resolve(process.env.STORE_DIR, 'shards');
  if (process.env.VERCEL) return path.join(os.tmpdir(), 'campus-data', 'shards');
  return path.resolve(process.cwd(), 'data', 'shards');
}

function resolveLocalShardPath(instituteId: string, shardName: R2ShardName): string {
  if (!isValidR2ShardName(shardName)) {
    throw new Error(`Invalid shard name "${shardName}".`);
  }
  const baseDir = path.resolve(getLocalShardBaseDir());
  const safeInst = sanitizeSegment(instituteId);
  const target = path.resolve(baseDir, safeInst, `${shardName}.json`);
  if (!target.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid local shard path');
  }
  return target;
}

function writeLocalShard(instituteId: string, shardName: R2ShardName, data: unknown): void {
  try {
    const target = resolveLocalShardPath(instituteId, shardName);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    // Ignore read-only disk errors in ephemeral runtimes
  }
}

function readLocalShard<T>(instituteId: string, shardName: R2ShardName, date?: string): T | null {
  try {
    const target = resolveLocalShardPath(instituteId, shardName);
    if (!fs.existsSync(target)) return null;
    const raw = JSON.parse(fs.readFileSync(target, 'utf8')) as T;
    if (
      date &&
      shardName.startsWith('sections/') &&
      shardName.includes('/attendance/') &&
      raw &&
      typeof raw === 'object'
    ) {
      const sliced = sliceSectionShardForDate(
        raw as unknown as SectionMonthlyAttendanceShard,
        date
      );
      if (sliced) return sliced as unknown as T;
    }
    return raw;
  } catch {
    return null;
  }
}

let legacyWorkerUnsupportedUntil = 0;

function isLegacyWorkerUnsupportedShardError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /invalid shard name/i.test(msg);
}

export function isR2PartitionedWorkerUnsupported(): boolean {
  return Date.now() < legacyWorkerUnsupportedUntil;
}

async function writeDynamicShard(params: {
  instituteId: string;
  shardName: R2ShardName;
  data: unknown;
  useR2: boolean;
}): Promise<void> {
  writeLocalShard(params.instituteId, params.shardName, params.data);
  if (params.useR2 && Date.now() >= legacyWorkerUnsupportedUntil) {
    try {
      const res = await putInstituteShard({
        instituteId: params.instituteId,
        shardName: params.shardName,
        data: params.data,
      });
      if (!res.storedInR2) {
        throw new Error(`Cloudflare R2 write failed for ${params.instituteId}/${params.shardName}`);
      }
    } catch (err) {
      if (isLegacyWorkerUnsupportedShardError(err)) {
        legacyWorkerUnsupportedUntil = Date.now() + 60_000;
        console.warn(
          '[attendanceShardStore] Remote R2 Worker does not support partitioned attendance shards yet (deploy R2/worker.ts via wrangler deploy); mirroring locally and falling back to legacy attendance shard.'
        );
        return;
      }
      throw err;
    }
  }
}

async function readDynamicShard<T>(params: {
  instituteId: string;
  shardName: R2ShardName;
  useR2: boolean;
  date?: string;
}): Promise<T | null> {
  if (params.useR2 && Date.now() >= legacyWorkerUnsupportedUntil) {
    try {
      const remote = await fetchInstituteShard<T>({
        instituteId: params.instituteId,
        shardName: params.shardName,
        date: params.date,
      });
      if (remote !== null) return remote;
    } catch (err) {
      if (isLegacyWorkerUnsupportedShardError(err)) {
        legacyWorkerUnsupportedUntil = Date.now() + 60_000;
        console.warn(
          '[attendanceShardStore] Remote R2 Worker does not support partitioned attendance shards yet (deploy R2/worker.ts via wrangler deploy); falling back to local/legacy attendance.'
        );
      } else {
        throw err;
      }
    }
  }
  return readLocalShard<T>(params.instituteId, params.shardName, params.date);
}

function addUniqueSorted(list: string[] | undefined, value: string): string[] {
  const set = new Set(list || []);
  set.add(value);
  return Array.from(set).sort();
}

const ATTENDANCE_MAX_CONCURRENCY = 8;
const ATTENDANCE_INDEX_TTL_MS = 30_000;
const attendanceIndexCache = new Map<string, { index: AttendanceShardIndex; loadedAt: number }>();

function sectionAttendanceListsEqual(a: AttendanceRecord[], b: AttendanceRecord[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (
      x.studentId !== y.studentId ||
      x.date !== y.date ||
      x.status !== y.status ||
      (x.note || '') !== (y.note || '') ||
      (x.markedBy || '') !== (y.markedBy || '')
    ) {
      return false;
    }
  }
  return true;
}

function teacherAttendanceListsEqual(a: TeacherAttendanceRecord[], b: TeacherAttendanceRecord[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (
      x.teacherId !== y.teacherId ||
      x.date !== y.date ||
      x.status !== y.status ||
      (x.checkInTime || '') !== (y.checkInTime || '') ||
      (x.note || '') !== (y.note || '') ||
      (x.markedBy || '') !== (y.markedBy || '')
    ) {
      return false;
    }
  }
  return true;
}

function leaveListsEqual(a: LeaveRequest[], b: LeaveRequest[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (
      x.id !== y.id ||
      x.status !== y.status ||
      x.startDate !== y.startDate ||
      x.endDate !== y.endDate ||
      (x.reviewedBy || '') !== (y.reviewedBy || '') ||
      (x.reviewNote || '') !== (y.reviewNote || '')
    ) {
      return false;
    }
  }
  return true;
}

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

export async function readAttendanceIndex(
  instituteId: string,
  useR2: boolean
): Promise<AttendanceShardIndex | null> {
  const cacheKey = `${instituteId}:${useR2 ? 'r2' : 'local'}`;
  const cached = attendanceIndexCache.get(cacheKey);
  if (cached && Date.now() - cached.loadedAt < ATTENDANCE_INDEX_TTL_MS) {
    return cached.index;
  }
  const index = await readDynamicShard<AttendanceShardIndex>({
    instituteId,
    shardName: 'attendance-index',
    useR2,
  });
  if (index) {
    attendanceIndexCache.set(cacheKey, { index, loadedAt: Date.now() });
  }
  return index;
}

/**
 * Persists only the modified monthly section/teacher/leave shards, plus daily rollups
 * and `attendance-index.json`, keeping untouched historical months immutable on R2/disk.
 */
export async function syncPartitionedAttendanceShards(params: {
  instituteId: string;
  prevBucket?: Pick<InstituteDataBucket, 'attendance' | 'teacherAttendance' | 'leaveRequests' | 'classes'>;
  nextBucket: Pick<InstituteDataBucket, 'attendance' | 'teacherAttendance' | 'leaveRequests' | 'classes'>;
  useR2: boolean;
}): Promise<AttendanceShardIndex> {
  const { instituteId, prevBucket, nextBucket, useR2 } = params;
  const existingIndex = (await readAttendanceIndex(instituteId, useR2)) || {
    sectionMonths: {},
    teacherMonths: [],
    leaveMonths: [],
    summaryMonths: [],
  };

  const nextIndex: AttendanceShardIndex = {
    sectionMonths: { ...existingIndex.sectionMonths },
    teacherMonths: [...(existingIndex.teacherMonths || [])],
    leaveMonths: [...(existingIndex.leaveMonths || [])],
    summaryMonths: [...(existingIndex.summaryMonths || [])],
  };

  const classMap = new Map<string, ClassSection>();
  for (const cls of nextBucket.classes || []) {
    classMap.set(cls.id, cls);
  }

  const nextSecMonths = partitionAttendanceBySectionMonth(nextBucket.attendance || []);
  const prevSecMonths = prevBucket
    ? partitionAttendanceBySectionMonth(prevBucket.attendance || [])
    : null;

  const allSecMonthKeys = new Set<string>(nextSecMonths.keys());
  if (prevSecMonths) {
    for (const k of prevSecMonths.keys()) allSecMonthKeys.add(k);
  }

  const dirtyMonths = new Set<string>();
  const writeJobs: Array<() => Promise<void>> = [];

  for (const key of allSecMonthKeys) {
    const nextEntry = nextSecMonths.get(key);
    const prevEntry = prevSecMonths?.get(key);
    const [sectionId, month] = key.split('::');
    if (!sectionId || !month) continue;

    let mergedRecords = nextEntry?.records || [];
    const existedInIndex = Boolean(existingIndex.sectionMonths?.[sectionId]?.includes(month));
    if (prevEntry && existedInIndex && sectionAttendanceListsEqual(prevEntry.records, mergedRecords)) {
      nextIndex.sectionMonths[sectionId] = addUniqueSorted(nextIndex.sectionMonths[sectionId], month);
      continue;
    }
    if (!prevEntry && existedInIndex) {
      const existingShard = await readDynamicShard<SectionMonthlyAttendanceShard>({
        instituteId,
        shardName: sectionAttendanceShardName(sectionId, month) as R2ShardName,
        useR2,
      });
      if (existingShard) {
        const existingRecs = unpackSectionMonthAttendance({ instituteId, shard: existingShard });
        const byKey = new Map<string, AttendanceRecord>();
        for (const r of existingRecs) byKey.set(`${r.studentId}::${r.date}`, r);
        for (const r of mergedRecords) byKey.set(`${r.studentId}::${r.date}`, r);
        mergedRecords = Array.from(byKey.values());
      }
    }

    const nextPacked = packSectionMonthAttendance({
      sectionId,
      month,
      records: mergedRecords,
      sectionMeta: classMap.get(sectionId),
    });

    if (prevEntry) {
      const prevPacked = packSectionMonthAttendance({
        sectionId,
        month,
        records: prevEntry.records,
        sectionMeta: classMap.get(sectionId),
      });
      if (JSON.stringify(nextPacked) === JSON.stringify(prevPacked)) {
        nextIndex.sectionMonths[sectionId] = addUniqueSorted(nextIndex.sectionMonths[sectionId], month);
        continue;
      }
    }

    dirtyMonths.add(month);
    nextIndex.sectionMonths[sectionId] = addUniqueSorted(nextIndex.sectionMonths[sectionId], month);
    const targetShardName = sectionAttendanceShardName(sectionId, month) as R2ShardName;
    writeJobs.push(() =>
      writeDynamicShard({
        instituteId,
        shardName: targetShardName,
        data: nextPacked,
        useR2,
      })
    );
  }

  for (const month of dirtyMonths) {
    const summary = buildMonthlySummaryShard(month, nextBucket.attendance || []);
    nextIndex.summaryMonths = addUniqueSorted(nextIndex.summaryMonths, month);
    const targetSummaryName = summaryShardName(month) as R2ShardName;
    writeJobs.push(() =>
      writeDynamicShard({
        instituteId,
        shardName: targetSummaryName,
        data: summary,
        useR2,
      })
    );
  }

  const nextTeacherMonths = partitionTeacherAttendanceByMonth(nextBucket.teacherAttendance || []);
  const prevTeacherMonths = prevBucket
    ? partitionTeacherAttendanceByMonth(prevBucket.teacherAttendance || [])
    : null;
  const allTeacherMonths = new Set<string>(nextTeacherMonths.keys());
  if (prevTeacherMonths) {
    for (const m of prevTeacherMonths.keys()) allTeacherMonths.add(m);
  }

  for (const month of allTeacherMonths) {
    let nextRecs = nextTeacherMonths.get(month) || [];
    const prevRecs = prevTeacherMonths?.get(month);
    if (prevRecs && (existingIndex.teacherMonths || []).includes(month) && teacherAttendanceListsEqual(prevRecs, nextRecs)) {
      nextIndex.teacherMonths = addUniqueSorted(nextIndex.teacherMonths, month);
      continue;
    }
    if (!prevRecs && (existingIndex.teacherMonths || []).includes(month)) {
      const existingShard = await readDynamicShard<TeacherMonthlyAttendanceShard>({
        instituteId,
        shardName: teacherAttendanceShardName(month) as R2ShardName,
        useR2,
      });
      if (existingShard) {
        const existingRecs = unpackTeacherMonthAttendance({ instituteId, shard: existingShard });
        const byKey = new Map<string, TeacherAttendanceRecord>();
        for (const r of existingRecs) byKey.set(`${r.teacherId}::${r.date}`, r);
        for (const r of nextRecs) byKey.set(`${r.teacherId}::${r.date}`, r);
        nextRecs = Array.from(byKey.values());
      }
    }
    const nextPacked = packTeacherMonthAttendance(month, nextRecs);
    if (prevRecs && JSON.stringify(nextPacked) === JSON.stringify(packTeacherMonthAttendance(month, prevRecs))) {
      nextIndex.teacherMonths = addUniqueSorted(nextIndex.teacherMonths, month);
      continue;
    }
    nextIndex.teacherMonths = addUniqueSorted(nextIndex.teacherMonths, month);
    const targetTeacherShard = teacherAttendanceShardName(month) as R2ShardName;
    writeJobs.push(() =>
      writeDynamicShard({
        instituteId,
        shardName: targetTeacherShard,
        data: nextPacked,
        useR2,
      })
    );
  }

  const nextLeaveMonths = partitionLeavesByMonth(nextBucket.leaveRequests || []);
  const prevLeaveMonths = prevBucket
    ? partitionLeavesByMonth(prevBucket.leaveRequests || [])
    : null;
  const allLeaveMonths = new Set<string>(nextLeaveMonths.keys());
  if (prevLeaveMonths) {
    for (const m of prevLeaveMonths.keys()) allLeaveMonths.add(m);
  }

  for (const month of allLeaveMonths) {
    let nextLeaves = nextLeaveMonths.get(month) || [];
    const prevLeaves = prevLeaveMonths?.get(month);
    if (prevLeaves && (existingIndex.leaveMonths || []).includes(month) && leaveListsEqual(prevLeaves, nextLeaves)) {
      nextIndex.leaveMonths = addUniqueSorted(nextIndex.leaveMonths, month);
      continue;
    }
    if (!prevLeaves && (existingIndex.leaveMonths || []).includes(month)) {
      const existingShard = await readDynamicShard<MonthlyLeaveShard>({
        instituteId,
        shardName: leaveShardName(month) as R2ShardName,
        useR2,
      });
      if (existingShard) {
        const existingRecs = unpackLeaveMonthRecords(instituteId, existingShard);
        const byId = new Map<string, LeaveRequest>();
        for (const r of existingRecs) byId.set(r.id, r);
        for (const r of nextLeaves) byId.set(r.id, r);
        nextLeaves = Array.from(byId.values());
      }
    }
    const nextPacked = packLeaveMonthRecords(month, nextLeaves);
    if (prevLeaves && JSON.stringify(nextPacked) === JSON.stringify(packLeaveMonthRecords(month, prevLeaves))) {
      nextIndex.leaveMonths = addUniqueSorted(nextIndex.leaveMonths, month);
      continue;
    }
    nextIndex.leaveMonths = addUniqueSorted(nextIndex.leaveMonths, month);
    const targetLeaveShard = leaveShardName(month) as R2ShardName;
    writeJobs.push(() =>
      writeDynamicShard({
        instituteId,
        shardName: targetLeaveShard,
        data: nextPacked,
        useR2,
      })
    );
  }

  if (writeJobs.length > 0 || !existingIndex.sectionMonths) {
    await mapWithConcurrency(writeJobs, ATTENDANCE_MAX_CONCURRENCY, (job) => job());
    await writeDynamicShard({
      instituteId,
      shardName: 'attendance-index',
      data: nextIndex,
      useR2,
    });
    attendanceIndexCache.set(`${instituteId}:${useR2 ? 'r2' : 'local'}`, {
      index: nextIndex,
      loadedAt: Date.now(),
    });
  }

  return nextIndex;
}

/**
 * Loads recent months (or all months when small) from partitioned shards so initial
 * workspace hydration stays fast even across multi-year 10K-student histories.
 */
export async function loadPartitionedAttendanceForSnapshot(params: {
  instituteId: string;
  useR2: boolean;
  maxRecentMonths?: number;
}): Promise<{
  found: boolean;
  attendance: AttendanceRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  leaveRequests: LeaveRequest[];
  index: AttendanceShardIndex | null;
}> {
  const { instituteId, useR2, maxRecentMonths = 3 } = params;
  const index = await readAttendanceIndex(instituteId, useR2);
  if (!index) {
    return {
      found: false,
      attendance: [],
      teacherAttendance: [],
      leaveRequests: [],
      index: null,
    };
  }

  const totalSections = Object.keys(index.sectionMonths || {}).length;
  const effectiveRecentMonths =
    totalSections > 150 && maxRecentMonths > 1 ? 1 : maxRecentMonths;

  const allMonthsSet = new Set<string>([
    ...Object.values(index.sectionMonths || {}).flat(),
    ...(index.teacherMonths || []),
    ...(index.leaveMonths || []),
  ]);
  const sortedMonths = Array.from(allMonthsSet).sort();
  const recentMonths = new Set(
    effectiveRecentMonths > 0 ? sortedMonths.slice(-effectiveRecentMonths) : sortedMonths
  );

  const secTargets: Array<{ secId: string; month: string }> = [];
  for (const [secId, months] of Object.entries(index.sectionMonths || {})) {
    for (const month of months) {
      if (!recentMonths.has(month)) continue;
      secTargets.push({ secId, month });
    }
  }

  const teacherMonthsToLoad = (index.teacherMonths || []).filter((m) => recentMonths.has(m));
  const leaveMonthsToLoad = (index.leaveMonths || []).filter((m) => recentMonths.has(m));

  const [secShards, teacherShards, leaveShards] = await Promise.all([
    mapWithConcurrency(secTargets, ATTENDANCE_MAX_CONCURRENCY, ({ secId, month }) =>
      readDynamicShard<SectionMonthlyAttendanceShard>({
        instituteId,
        shardName: sectionAttendanceShardName(secId, month) as R2ShardName,
        useR2,
      })
    ),
    mapWithConcurrency(teacherMonthsToLoad, ATTENDANCE_MAX_CONCURRENCY, (m) =>
      readDynamicShard<TeacherMonthlyAttendanceShard>({
        instituteId,
        shardName: teacherAttendanceShardName(m) as R2ShardName,
        useR2,
      })
    ),
    mapWithConcurrency(leaveMonthsToLoad, ATTENDANCE_MAX_CONCURRENCY, (m) =>
      readDynamicShard<MonthlyLeaveShard>({
        instituteId,
        shardName: leaveShardName(m) as R2ShardName,
        useR2,
      })
    ),
  ]);

  const attendance: AttendanceRecord[] = [];
  for (const shard of secShards) {
    if (shard) {
      attendance.push(...unpackSectionMonthAttendance({ instituteId, shard }));
    }
  }

  const teacherAttendance: TeacherAttendanceRecord[] = [];
  for (const shard of teacherShards) {
    if (shard) {
      teacherAttendance.push(...unpackTeacherMonthAttendance({ instituteId, shard }));
    }
  }

  const leaveRequests: LeaveRequest[] = [];
  for (const shard of leaveShards) {
    if (shard) {
      leaveRequests.push(...unpackLeaveMonthRecords(instituteId, shard));
    }
  }

  return {
    found: true,
    attendance,
    teacherAttendance,
    leaveRequests,
    index,
  };
}

/**
 * Fetches on-demand attendance directly from partitioned section+month shards
 * (or Cloudflare Worker edge date slices when `date` is specified).
 */
export async function queryAttendanceOnDemand(params: {
  instituteId: string;
  month: string;
  date?: string;
  sectionIds?: string[];
  allowedStudentIds?: ReadonlySet<string>;
  allowedTeacherIds?: ReadonlySet<string>;
  includeTeachers?: boolean;
  includeLeaves?: boolean;
  fallbackBucket?: Pick<InstituteDataBucket, 'attendance' | 'teacherAttendance' | 'leaveRequests' | 'classes'>;
}): Promise<{
  month: string;
  date?: string;
  attendance: AttendanceRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  leaveRequests: LeaveRequest[];
  summary?: AttendanceMonthlySummaryShard | null;
  availableMonths: string[];
  source: 'r2-partitioned' | 'local-partitioned' | 'bucket-fallback';
}> {
  const {
    instituteId,
    month,
    date,
    sectionIds,
    allowedStudentIds,
    allowedTeacherIds,
    includeTeachers = false,
    includeLeaves = false,
    fallbackBucket,
  } = params;

  const useR2 = process.env.DISABLE_R2 !== 'true' && getR2Config().isConfigured;
  const index = await readAttendanceIndex(instituteId, useR2);

  if (index) {
    const allMonths = Array.from(
      new Set<string>([
        ...Object.values(index.sectionMonths || {}).flat(),
        ...(index.teacherMonths || []),
        ...(index.leaveMonths || []),
      ])
    ).sort();

    const targetSections =
      sectionIds && sectionIds.length > 0
        ? sectionIds
        : Object.entries(index.sectionMonths || {})
            .filter(([, months]) => months.includes(month))
            .map(([secId]) => secId);

    const secShards = await mapWithConcurrency(
      targetSections,
      ATTENDANCE_MAX_CONCURRENCY,
      (secId) =>
        readDynamicShard<SectionMonthlyAttendanceShard>({
          instituteId,
          shardName: sectionAttendanceShardName(secId, month) as R2ShardName,
          useR2,
          date,
        })
    );

    const attendance: AttendanceRecord[] = [];
    for (const shard of secShards) {
      if (!shard) continue;
      attendance.push(
        ...unpackSectionMonthAttendance({
          instituteId,
          shard,
          filterDate: date,
          allowedStudentIds,
        })
      );
    }

    let teacherAttendance: TeacherAttendanceRecord[] = [];
    if (includeTeachers && (!index.teacherMonths.length || index.teacherMonths.includes(month))) {
      const tShard = await readDynamicShard<TeacherMonthlyAttendanceShard>({
        instituteId,
        shardName: teacherAttendanceShardName(month) as R2ShardName,
        useR2,
      });
      if (tShard) {
        teacherAttendance = unpackTeacherMonthAttendance({
          instituteId,
          shard: tShard,
          filterDate: date,
          allowedTeacherIds,
        });
      }
    }

    let leaveRequests: LeaveRequest[] = [];
    if (includeLeaves && (!index.leaveMonths.length || index.leaveMonths.includes(month))) {
      const lShard = await readDynamicShard<MonthlyLeaveShard>({
        instituteId,
        shardName: leaveShardName(month) as R2ShardName,
        useR2,
      });
      if (lShard) {
        leaveRequests = unpackLeaveMonthRecords(instituteId, lShard).filter((lv) => {
          if (allowedStudentIds && lv.studentId) return allowedStudentIds.has(lv.studentId);
          if (allowedTeacherIds && lv.teacherId) return allowedTeacherIds.has(lv.teacherId);
          return true;
        });
      }
    }

    return {
      month,
      ...(date ? { date } : {}),
      attendance,
      teacherAttendance,
      leaveRequests,
      availableMonths: allMonths,
      source: useR2 ? 'r2-partitioned' : 'local-partitioned',
    };
  }

  // Fallback for legacy single-shard / pre-migration institutes
  const bucketAtt = (fallbackBucket?.attendance || []).filter((a) => {
    if (date ? a.date !== date : extractYearMonth(a.date) !== month) return false;
    if (sectionIds && sectionIds.length > 0 && !sectionIds.includes(a.classId)) return false;
    if (allowedStudentIds && !allowedStudentIds.has(a.studentId)) return false;
    return true;
  });
  const bucketTeacherAtt = includeTeachers
    ? (fallbackBucket?.teacherAttendance || []).filter((t) => {
        if (date ? t.date !== date : extractYearMonth(t.date) !== month) return false;
        if (allowedTeacherIds && !allowedTeacherIds.has(t.teacherId)) return false;
        return true;
      })
    : [];
  const bucketLeaves = includeLeaves
    ? (fallbackBucket?.leaveRequests || []).filter((lv) => {
        const lvMonth = extractYearMonth(lv.startDate) || extractYearMonth(lv.createdAt);
        if (lvMonth && lvMonth !== month) return false;
        if (allowedStudentIds && lv.studentId && !allowedStudentIds.has(lv.studentId)) return false;
        if (allowedTeacherIds && lv.teacherId && !allowedTeacherIds.has(lv.teacherId)) return false;
        return true;
      })
    : [];

  return {
    month,
    ...(date ? { date } : {}),
    attendance: bucketAtt,
    teacherAttendance: bucketTeacherAtt,
    leaveRequests: bucketLeaves,
    availableMonths: Array.from(
      new Set(
        (fallbackBucket?.attendance || [])
          .map((a) => extractYearMonth(a.date))
          .filter((m): m is string => Boolean(m))
      )
    ).sort(),
    source: 'bucket-fallback',
  };
}
