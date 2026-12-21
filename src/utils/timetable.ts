import type { DayOfWeek, TimetableSlot } from '../types/school';

export const TIMETABLE_WEEKDAYS: Array<{ key: DayOfWeek; label: string }> = [
  { key: 'Mon', label: 'Monday' },
  { key: 'Tue', label: 'Tuesday' },
  { key: 'Wed', label: 'Wednesday' },
  { key: 'Thu', label: 'Thursday' },
  { key: 'Fri', label: 'Friday' },
  { key: 'Sat', label: 'Saturday' },
];

const DAY_ORDER: Record<DayOfWeek, number> = {
  Mon: 0,
  Tue: 1,
  Wed: 2,
  Thu: 3,
  Fri: 4,
  Sat: 5,
};

export interface TimetablePeriodRowDraft {
  key: string;
  slotId?: string;
  periodNumber: string;
  startTime: string;
  endTime: string;
  subject: string;
  teacherId: string;
  room: string;
}

export function sortWeekdays(days: ReadonlyArray<DayOfWeek>): DayOfWeek[] {
  const unique = Array.from(new Set(days.filter((d): d is DayOfWeek => d in DAY_ORDER)));
  return unique.sort((a, b) => DAY_ORDER[a] - DAY_ORDER[b]);
}

export function getNextPeriodDefaults(params: {
  timetable: ReadonlyArray<TimetableSlot>;
  classId: string;
  dayOfWeek: DayOfWeek;
  addMinutes: (hhmm: string, minutes: number) => string;
}): { periodNumber: number; startTime: string; endTime: string } {
  const { timetable, classId, dayOfWeek, addMinutes } = params;
  const classDaySlots = timetable
    .filter((s) => s.classId === classId && s.dayOfWeek === dayOfWeek)
    .sort((a, b) => (a.periodNumber - b.periodNumber) || a.startTime.localeCompare(b.startTime));
  const lastSlot = classDaySlots[classDaySlots.length - 1];
  const periodNumber = lastSlot
    ? Math.min(12, Math.max(1, (Number(lastSlot.periodNumber) || classDaySlots.length) + 1))
    : 1;
  const startTime = lastSlot?.endTime || '08:30';
  const endTime = addMinutes(startTime, 45);
  return { periodNumber, startTime, endTime };
}

/**
 * Expands the period form rows × selected days into concrete TimetableSlot upserts:
 * - Preserves an edited row's original slotId on its original day if still selected,
 *   or moves that slotId to the first selected day when the original day was unchecked.
 * - For additional/new days, reuses an existing slot's id if the exact
 *   (classId, dayOfWeek, periodNumber) already exists so duplicate periods are not created.
 * - Uses deterministic-safe unique ids for brand-new slots.
 */
export function buildTimetableUpserts(params: {
  existingSlots: ReadonlyArray<TimetableSlot>;
  classId: string;
  selectedDays: ReadonlyArray<DayOfWeek>;
  rows: ReadonlyArray<TimetablePeriodRowDraft>;
  fallbackDay: DayOfWeek;
  idSeed?: number;
}): Array<Partial<TimetableSlot>> {
  const {
    existingSlots,
    classId,
    selectedDays,
    rows,
    fallbackDay,
    idSeed = Date.now(),
  } = params;

  const sortedDays = sortWeekdays(selectedDays.length > 0 ? selectedDays : [fallbackDay]);
  const validRows = rows.filter((r) => r.subject.trim().length > 0);
  if (!classId || sortedDays.length === 0 || validRows.length === 0) {
    return [];
  }

  const slotById = new Map(existingSlots.map((s) => [s.id, s]));
  const claimedIds = new Set<string>();
  const results: Array<Partial<TimetableSlot>> = [];

  // Map each edited row's slotId to the day that should retain it
  const retainedDayByRowKey = new Map<string, DayOfWeek>();
  for (const row of validRows) {
    if (!row.slotId) continue;
    const orig = slotById.get(row.slotId);
    const preferredDay =
      orig && sortedDays.includes(orig.dayOfWeek) ? orig.dayOfWeek : sortedDays[0];
    retainedDayByRowKey.set(row.key, preferredDay);
    claimedIds.add(row.slotId);
  }

  let seq = 0;
  for (const day of sortedDays) {
    for (const row of validRows) {
      const periodNumber = Math.max(1, Math.min(12, Math.trunc(Number(row.periodNumber || 1))));
      const retainedDay = retainedDayByRowKey.get(row.key);

      let targetId: string;
      if (row.slotId && retainedDay === day) {
        targetId = row.slotId;
      } else {
        const colliding = existingSlots.find(
          (s) =>
            s.classId === classId &&
            s.dayOfWeek === day &&
            s.periodNumber === periodNumber &&
            !claimedIds.has(s.id)
        );
        if (colliding) {
          targetId = colliding.id;
          claimedIds.add(colliding.id);
        } else {
          seq += 1;
          targetId = `tt-${idSeed}-${seq}-${Math.random().toString(36).slice(2, 6)}`;
          claimedIds.add(targetId);
        }
      }

      results.push({
        id: targetId,
        classId,
        dayOfWeek: day,
        periodNumber,
        startTime: row.startTime,
        endTime: row.endTime,
        subject: row.subject.trim(),
        teacherId: row.teacherId || undefined,
        room: row.room.trim() || undefined,
      });
    }
  }

  return results;
}
