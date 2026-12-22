import type { CalendarEvent } from '../types/school';

export interface DateHolidayInfo {
  date: string;
  isHoliday: boolean;
  isSunday: boolean;
  label: string;
  source: 'sunday' | 'event' | null;
  event?: CalendarEvent;
}

/**
 * Checks whether an ISO date string (YYYY-MM-DD) falls on Sunday using UTC
 * so local timezone offsets never shift the calendar day.
 */
export function isSundayIso(dateIso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec((dateIso || '').trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const dt = new Date(Date.UTC(year, month, day));
  return dt.getUTCDay() === 0;
}

/**
 * Determines whether a given YYYY-MM-DD date is a campus holiday.
 * Priority: explicit calendar holiday event > default Sunday weekly holiday.
 */
export function getHolidayForDate(
  dateIso: string,
  calendarEvents?: ReadonlyArray<CalendarEvent>
): DateHolidayInfo {
  const clean = (dateIso || '').trim().slice(0, 10);
  const sunday = isSundayIso(clean);
  const matchedEvent = calendarEvents?.find(
    (ev) => ev.category === 'holiday' && (ev.date || '').slice(0, 10) === clean
  );

  if (matchedEvent) {
    return {
      date: clean,
      isHoliday: true,
      isSunday: sunday,
      label: matchedEvent.title || 'Campus Holiday',
      source: 'event',
      event: matchedEvent,
    };
  }

  if (sunday) {
    return {
      date: clean,
      isHoliday: true,
      isSunday: true,
      label: 'Sunday — Weekly Holiday',
      source: 'sunday',
    };
  }

  return {
    date: clean,
    isHoliday: false,
    isSunday: false,
    label: '',
    source: null,
  };
}

/**
 * Lists all holidays (Sundays + calendar events with category === 'holiday')
 * within an inclusive ISO date range [startDate, endDate].
 */
export function getHolidaysInRange(
  startDate: string,
  endDate: string,
  calendarEvents?: ReadonlyArray<CalendarEvent>
): Array<{ date: string; label: string; source: 'sunday' | 'event' }> {
  const sMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((startDate || '').trim().slice(0, 10));
  const eMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec((endDate || '').trim().slice(0, 10));
  if (!sMatch || !eMatch) return [];

  const start = Date.UTC(Number(sMatch[1]), Number(sMatch[2]) - 1, Number(sMatch[3]));
  const end = Date.UTC(Number(eMatch[1]), Number(eMatch[2]) - 1, Number(eMatch[3]));
  if (end < start) return [];

  const eventByDate = new Map<string, CalendarEvent>();
  if (calendarEvents) {
    for (const ev of calendarEvents) {
      if (ev.category === 'holiday' && ev.date) {
        eventByDate.set(ev.date.slice(0, 10), ev);
      }
    }
  }

  const results: Array<{ date: string; label: string; source: 'sunday' | 'event' }> = [];
  const DAY_MS = 86400000;
  const maxDays = 366;
  let steps = 0;

  for (let ts = start; ts <= end && steps < maxDays; ts += DAY_MS, steps++) {
    const dt = new Date(ts);
    const iso = dt.toISOString().slice(0, 10);
    const ev = eventByDate.get(iso);
    if (ev) {
      results.push({ date: iso, label: ev.title || 'Campus Holiday', source: 'event' });
    } else if (dt.getUTCDay() === 0) {
      results.push({ date: iso, label: 'Sunday — Weekly Holiday', source: 'sunday' });
    }
  }

  return results;
}

/**
 * Adds minutes to an HH:MM 24-hour time string (clamped within the same day).
 */
export function addMinutesToTime(time: string, minutes: number): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec((time || '').trim());
  const baseMinutes = match ? Number(match[1]) * 60 + Number(match[2]) : 8 * 60 + 30;
  const next = Math.max(0, Math.min(23 * 60 + 59, baseMinutes + minutes));
  const hh = String(Math.floor(next / 60)).padStart(2, '0');
  const mm = String(next % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/**
 * Returns today's calendar date (YYYY-MM-DD) in the local timezone rather than UTC,
 * so late-evening or early-morning sessions always match the user's real calendar day.
 */
export function getLocalTodayIso(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
