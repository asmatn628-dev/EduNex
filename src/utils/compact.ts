import type { PendingSyncMutation } from '../types/school';

export interface PackedTable {
  c: string[];
  r: unknown[][];
}

/**
 * Strips undefined, null, and empty string fields from flat records so
 * Firestore documents, shards, API payloads, and localStorage stay compact.
 */
export function compactRecord<T extends Record<string, unknown>>(
  input: T,
  options?: { keepEmptyStrings?: string[]; omitKeys?: string[] }
): Record<string, unknown> {
  const keepSet = new Set(options?.keepEmptyStrings || []);
  const omitSet = new Set(options?.omitKeys || []);
  const out: Record<string, unknown> = {};

  for (const [k, v] of Object.entries(input)) {
    if (omitSet.has(k) || v === undefined || v === null) continue;
    if (typeof v === 'string' && v === '' && !keepSet.has(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Encodes an array of homogeneous objects into a compact column/row table
 * (`{ c: [...keys], r: [[...vals]] }`) with shared `instituteId` removed and
 * trailing null cells trimmed to eliminate repeated JSON keys in shards.
 */
export function packTable<T extends object>(
  items: T[],
  columns: string[]
): PackedTable | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const rows = items.map((item) => {
    const rec = item as Record<string, unknown>;
    const row = columns.map((col) => {
      const val = rec[col];
      return val === undefined || val === '' ? null : val;
    });
    while (row.length > 0 && row[row.length - 1] === null) {
      row.pop();
    }
    return row;
  });
  return { c: columns, r: rows };
}

/**
 * Decodes either a PackedTable (`{ c, r }`) or a legacy object array back into
 * full typed records, restoring shared `instituteId` and any default values.
 */
export function unpackTable<T extends object>(
  raw: unknown,
  defaults: Partial<T> = {}
): T[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => ({ ...defaults, ...(item as T) }));
  }
  const packed = raw as Partial<PackedTable>;
  if (!Array.isArray(packed.c) || !Array.isArray(packed.r)) return [];
  const cols = packed.c;
  return packed.r.map((row) => {
    const obj: Record<string, unknown> = { ...defaults };
    for (let i = 0; i < cols.length; i++) {
      const v = row[i];
      if (v !== undefined && v !== null) {
        obj[cols[i]] = v;
      }
    }
    return obj as T;
  });
}

function getCoalesceKey(m: PendingSyncMutation): string | null {
  const p = (m.payload || {}) as Record<string, unknown>;
  switch (m.type) {
    case 'UPSERT_ATTENDANCE':
      return p.studentId && p.date ? `att:${p.studentId}:${p.date}` : null;
    case 'UPSERT_TEACHER_ATTENDANCE':
      return p.teacherId && p.date ? `tatt:${p.teacherId}:${p.date}` : null;
    case 'TOGGLE_HOMEWORK_SUBMISSION':
      return p.homeworkId && p.studentId ? `hwsub:${p.homeworkId}:${p.studentId}` : null;
    case 'UPSERT_TIMETABLE_SLOT':
      return p.id ? `tt:${p.id}` : null;
    case 'UPSERT_SUBJECT':
      return p.id ? `sub:${p.id}` : null;
    case 'UPSERT_CLASS':
      return p.id ? `cls:${p.id}` : null;
    case 'UPSERT_STUDENT':
      return p.id ? `stu:${p.id}` : null;
    case 'UPSERT_TEACHER':
      return p.id ? `tch:${p.id}` : null;
    case 'UPSERT_GRADE':
      return p.id ? `grd:${p.id}` : null;
    case 'UPSERT_CLASS_TEST':
      return p.id ? `tst:${p.id}` : null;
    case 'DELETE_CLASS_TEST':
      return p.id ? `tstdel:${p.id}` : null;
    case 'UPSERT_FEE':
      return p.id ? `fee:${p.id}` : null;
    case 'REVOKE_FEE':
      return p.id ? `feerev:${p.id}:${p.mode || 'waive'}` : null;
    case 'DELETE_FEE':
      return p.id ? `feedel:${p.id}` : null;
    case 'GENERATE_MONTHLY_FEES':
      return p.month ? `feegen:${p.month}` : null;
    case 'UPSERT_PAYROLL':
      return p.teacherId && p.month ? `pay:${p.teacherId}:${p.month}` : null;
    case 'UPSERT_CALENDAR_EVENT':
      return p.id ? `evt:${p.id}` : null;
    case 'REVIEW_LEAVE_REQUEST':
      return p.id ? `lvr:${p.id}` : null;
    case 'UPDATE_INSTITUTE':
      return 'inst:profile';
    default:
      return null;
  }
}

/**
 * Coalesces repeated mutations targeting the same entity in the offline queue
 * so rapid toggles or edits result in a single minimal write.
 */
export function coalesceMutationQueue(queue: PendingSyncMutation[]): PendingSyncMutation[] {
  if (queue.length <= 1) return queue;
  const out: PendingSyncMutation[] = [];
  const keyIndex = new Map<string, number>();

  for (const m of queue) {
    const key = getCoalesceKey(m);
    if (!key) {
      out.push(m);
      continue;
    }
    const existingIdx = keyIndex.get(key);
    if (existingIdx !== undefined) {
      const prevPayloadRaw = out[existingIdx].payload;
      const nextPayloadRaw = m.payload;
      if (
        prevPayloadRaw &&
        nextPayloadRaw &&
        typeof prevPayloadRaw === 'object' &&
        typeof nextPayloadRaw === 'object' &&
        !Array.isArray(prevPayloadRaw) &&
        !Array.isArray(nextPayloadRaw)
      ) {
        const prevPayload = prevPayloadRaw as Record<string, unknown>;
        const nextPayload = nextPayloadRaw as Record<string, unknown>;
        const mergedPayload: Record<string, unknown> = { ...prevPayload };
        for (const [k, v] of Object.entries(nextPayload)) {
          if (v !== undefined) {
            mergedPayload[k] = v;
          }
        }
        if (m.type === 'UPDATE_INSTITUTE') {
          const mergedPortalAccess =
            prevPayload.portalLoginAccess && nextPayload.portalLoginAccess
              ? {
                  ...(prevPayload.portalLoginAccess as Record<string, unknown>),
                  ...(nextPayload.portalLoginAccess as Record<string, unknown>),
                }
              : nextPayload.portalLoginAccess ?? prevPayload.portalLoginAccess;
          if (mergedPortalAccess !== undefined) {
            mergedPayload.portalLoginAccess = mergedPortalAccess;
          }
        }
        out[existingIdx] = {
          ...m,
          payload: mergedPayload,
        };
      } else {
        out[existingIdx] = m;
      }
    } else {
      keyIndex.set(key, out.length);
      out.push(m);
    }
  }
  return out;
}

const SAFE_RASTER_DATA_URI_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

/**
 * Validates avatar, student photo, and institute logo URLs so dangerous schemes
 * (`javascript:`, `vbscript:`, `data:text/html`, `data:image/svg+xml`, protocol-relative `//`)
 * cannot be stored or rendered.
 */
export function sanitizeSafeMediaUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2_000_000) return undefined;

  if (SAFE_RASTER_DATA_URI_RE.test(trimmed)) {
    return trimmed;
  }

  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return trimmed.slice(0, 512);
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      if (parsed.username || parsed.password) return undefined;
      return parsed.toString().slice(0, 1024);
    }
  } catch {
    return undefined;
  }

  return undefined;
}

