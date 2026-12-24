import type { StoredPushSubscription } from './seedData.ts';
import type { UserRole } from '../src/types/school.ts';
import { fetchInstituteShard, putInstituteShard } from './r2Client.ts';
import { assertR2ShardSizeLimit, R2_REGISTRY_TENANT } from './r2PartitionStore.ts';

export type OwnerFcmPlatform = 'android' | 'web' | 'ios';
export type OwnerAlertsStorageMode = 'r2' | 'firestore' | 'local';

export interface StoredOwnerFcmToken {
  id: string;
  token: string;
  ownerEmail: string;
  ownerUid: string;
  platform: OwnerFcmPlatform;
  deviceLabel?: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
  lastNotifiedAt?: string;
  invalidatedAt?: string;
  lastFailureCode?: string;
}

export interface OwnerAlertsR2Doc {
  v: 1;
  updatedAt: string;
  fcm: StoredOwnerFcmToken[];
  webPush: StoredPushSubscription[];
  /** Tombstones (`fcmId -> deletedAt ISO`) preventing stale Firestore records from resurrecting deleted tokens. */
  deletedFcmIds?: Record<string, string>;
}

export const OWNER_ALERTS_R2_SHARD = 'notices' as const;
export const OWNER_FCM_MAX_TOKENS = 200;
export const OWNER_FCM_MAX_TOMBSTONES = 200;
export const OWNER_WEB_PUSH_MAX_SUBS = 50;

export function compareIsoAsc(a: string, b: string): number {
  const sa = String(a || '');
  const sb = String(b || '');
  return sa < sb ? -1 : sa > sb ? 1 : 0;
}

export function sanitizeOwnerFcmRecord(
  raw: Partial<StoredOwnerFcmToken> | null | undefined,
  fallbackId = ''
): StoredOwnerFcmToken | null {
  if (!raw || typeof raw !== 'object') return null;
  const token = typeof raw.token === 'string' ? raw.token.trim() : '';
  if (!token) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : fallbackId.trim();
  if (!id) return null;
  const platform: OwnerFcmPlatform =
    raw.platform === 'web' || raw.platform === 'ios' ? raw.platform : 'android';
  const deviceLabel =
    typeof raw.deviceLabel === 'string' && raw.deviceLabel.trim()
      ? raw.deviceLabel.replace(/[\r\n\0<>]/g, '').trim().slice(0, 60)
      : undefined;

  return {
    id,
    token,
    ownerEmail: String(raw.ownerEmail || '').trim().toLowerCase(),
    ownerUid: String(raw.ownerUid || '').trim().slice(0, 128),
    platform,
    ...(deviceLabel ? { deviceLabel } : {}),
    active: Boolean(raw.active),
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
    ...(typeof raw.lastNotifiedAt === 'string' && raw.lastNotifiedAt
      ? { lastNotifiedAt: raw.lastNotifiedAt }
      : {}),
    ...(typeof raw.invalidatedAt === 'string' && raw.invalidatedAt
      ? { invalidatedAt: raw.invalidatedAt }
      : {}),
    ...(typeof raw.lastFailureCode === 'string' && raw.lastFailureCode
      ? { lastFailureCode: raw.lastFailureCode.slice(0, 80) }
      : {}),
  };
}

export function sanitizeOwnerWebPushSubscription(
  raw: Partial<StoredPushSubscription> | null | undefined
): StoredPushSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const endpoint = typeof raw.endpoint === 'string' ? raw.endpoint.trim() : '';
  const p256dh = typeof raw.keys?.p256dh === 'string' ? raw.keys.p256dh.trim() : '';
  const auth = typeof raw.keys?.auth === 'string' ? raw.keys.auth.trim() : '';
  if (!endpoint || !endpoint.startsWith('https://') || !p256dh || !auth) return null;
  const role: UserRole =
    raw.role === 'teacher' || raw.role === 'student' || raw.role === 'parent'
      ? raw.role
      : 'admin';

  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `ops-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    instituteId: String(raw.instituteId || '__platform_owner__').trim() || '__platform_owner__',
    userId: String(raw.userId || 'owner').trim().slice(0, 128) || 'owner',
    role,
    endpoint,
    keys: { p256dh, auth },
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
  };
}

export function normalizeDeletedFcmTombstones(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object') return {};
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(
      ([id, ts]) =>
        /^fcm_[a-f0-9]{16,64}$/.test(id) && typeof ts === 'string' && ts.trim().length > 0
    )
    .map(([id, ts]) => [id, (ts as string).trim()] as const)
    .sort((a, b) => compareIsoAsc(b[1], a[1]))
    .slice(0, OWNER_FCM_MAX_TOMBSTONES);
  const out: Record<string, string> = {};
  for (const [id, ts] of entries) {
    out[id] = ts;
  }
  return out;
}

export function normalizeOwnerAlertsDoc(raw: unknown): OwnerAlertsR2Doc {
  if (!raw || typeof raw !== 'object') {
    return { v: 1, updatedAt: '', fcm: [], webPush: [] };
  }
  const obj = raw as {
    updatedAt?: unknown;
    fcm?: unknown;
    webPush?: unknown;
    deletedFcmIds?: unknown;
  };
  const deletedFcmIds = normalizeDeletedFcmTombstones(obj.deletedFcmIds);
  const fcmMap = new Map<string, StoredOwnerFcmToken>();
  if (Array.isArray(obj.fcm)) {
    for (const item of obj.fcm) {
      const rec = sanitizeOwnerFcmRecord(item as Partial<StoredOwnerFcmToken>);
      if (!rec) continue;
      const deletedAt = deletedFcmIds[rec.id];
      if (deletedAt && compareIsoAsc(rec.updatedAt, deletedAt) <= 0) continue;
      const prev = fcmMap.get(rec.id);
      if (!prev || compareIsoAsc(rec.updatedAt, prev.updatedAt) >= 0) {
        fcmMap.set(rec.id, rec);
      }
    }
  }
  const webPushMap = new Map<string, StoredPushSubscription>();
  if (Array.isArray(obj.webPush)) {
    for (const item of obj.webPush) {
      const sub = sanitizeOwnerWebPushSubscription(item as Partial<StoredPushSubscription>);
      if (!sub) continue;
      const prev = webPushMap.get(sub.endpoint);
      if (!prev || compareIsoAsc(sub.updatedAt, prev.updatedAt) >= 0) {
        webPushMap.set(sub.endpoint, sub);
      }
    }
  }

  return {
    v: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    fcm: Array.from(fcmMap.values())
      .sort((a, b) => compareIsoAsc(b.updatedAt, a.updatedAt))
      .slice(0, OWNER_FCM_MAX_TOKENS),
    webPush: Array.from(webPushMap.values())
      .sort((a, b) => compareIsoAsc(b.updatedAt, a.updatedAt))
      .slice(0, OWNER_WEB_PUSH_MAX_SUBS),
    ...(Object.keys(deletedFcmIds).length > 0 ? { deletedFcmIds } : {}),
  };
}

export function mergeOwnerFcmRecords(
  primary: StoredOwnerFcmToken[],
  secondary: StoredOwnerFcmToken[],
  deletedFcmIds: Record<string, string> = {}
): StoredOwnerFcmToken[] {
  const byId = new Map<string, StoredOwnerFcmToken>();
  for (const item of [...secondary, ...primary]) {
    const rec = sanitizeOwnerFcmRecord(item);
    if (!rec) continue;
    const deletedAt = deletedFcmIds[rec.id];
    if (deletedAt && compareIsoAsc(rec.updatedAt, deletedAt) <= 0) {
      continue;
    }
    const prev = byId.get(rec.id);
    if (!prev) {
      byId.set(rec.id, rec);
      continue;
    }
    const newer = compareIsoAsc(rec.updatedAt, prev.updatedAt) >= 0 ? rec : prev;
    const older = newer === rec ? prev : rec;
    const mergedNotified =
      compareIsoAsc(newer.lastNotifiedAt || '', older.lastNotifiedAt || '') >= 0
        ? newer.lastNotifiedAt || older.lastNotifiedAt
        : older.lastNotifiedAt;
    byId.set(rec.id, {
      ...newer,
      createdAt: newer.createdAt || older.createdAt,
      ...(mergedNotified ? { lastNotifiedAt: mergedNotified } : {}),
    });
  }
  return Array.from(byId.values())
    .sort((a, b) => compareIsoAsc(b.updatedAt, a.updatedAt))
    .slice(0, OWNER_FCM_MAX_TOKENS);
}

export function upsertOwnerWebPushInList(
  prevSubs: StoredPushSubscription[],
  next: {
    instituteId: string;
    userId: string;
    role: UserRole;
    endpoint: string;
    keys: { p256dh: string; auth: string };
    nowIso?: string;
  }
): StoredPushSubscription[] {
  const nowIso = next.nowIso || new Date().toISOString();
  const existing = prevSubs.find((s) => s.endpoint === next.endpoint);
  const entry: StoredPushSubscription = {
    id: existing?.id || `ops-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    instituteId: next.instituteId,
    userId: next.userId,
    role: next.role,
    endpoint: next.endpoint,
    keys: next.keys,
    createdAt: existing?.createdAt || nowIso,
    updatedAt: nowIso,
  };
  return [entry, ...prevSubs.filter((s) => s.endpoint !== next.endpoint)].slice(
    0,
    OWNER_WEB_PUSH_MAX_SUBS
  );
}

export function removeOwnerWebPushFromList(
  prevSubs: StoredPushSubscription[],
  endpoints: string[],
  userId?: string
): { nextSubs: StoredPushSubscription[]; removed: number } {
  const endpointSet = new Set(endpoints.map((e) => e.trim()).filter(Boolean));
  if (endpointSet.size === 0) {
    return { nextSubs: prevSubs, removed: 0 };
  }
  const nextSubs = prevSubs.filter((s) => {
    if (!endpointSet.has(s.endpoint)) return true;
    if (userId && s.userId !== userId) return true;
    return false;
  });
  return {
    nextSubs,
    removed: prevSubs.length - nextSubs.length,
  };
}

export function sanitizeCloudErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown storage error');
  return raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [redacted]')
    .replace(/X-R2-Sync-Token[:=]\s*\S+/gi, 'X-R2-Sync-Token=[redacted]')
    .replace(/\b(whsec|re)_[A-Za-z0-9_+/=-]{6,}/gi, '$1_[redacted]')
    .replace(/\bAIza[0-9A-Za-z_-]{10,}/g, 'AIza[redacted]')
    .trim()
    .slice(0, 180);
}

export interface OwnerAlertsR2IO {
  fetchShard: typeof fetchInstituteShard;
  putShard: typeof putInstituteShard;
}

const defaultR2IO: OwnerAlertsR2IO = {
  fetchShard: fetchInstituteShard,
  putShard: putInstituteShard,
};

export async function loadOwnerAlertsDocFromR2(
  io: OwnerAlertsR2IO = defaultR2IO
): Promise<OwnerAlertsR2Doc> {
  const raw = await io.fetchShard<unknown>({
    instituteId: R2_REGISTRY_TENANT,
    shardName: OWNER_ALERTS_R2_SHARD,
  });
  return normalizeOwnerAlertsDoc(raw);
}

export async function saveOwnerAlertsDocToR2(
  doc: OwnerAlertsR2Doc,
  io: OwnerAlertsR2IO = defaultR2IO
): Promise<OwnerAlertsR2Doc> {
  const normalized = normalizeOwnerAlertsDoc({
    ...doc,
    v: 1,
    updatedAt: new Date().toISOString(),
  });
  assertR2ShardSizeLimit(R2_REGISTRY_TENANT, OWNER_ALERTS_R2_SHARD, normalized);
  const putRes = await io.putShard({
    instituteId: R2_REGISTRY_TENANT,
    shardName: OWNER_ALERTS_R2_SHARD,
    data: normalized,
  });
  if (!putRes.storedInR2) {
    throw new Error('Cloudflare R2 did not confirm saving owner alert tokens.');
  }
  return normalized;
}
