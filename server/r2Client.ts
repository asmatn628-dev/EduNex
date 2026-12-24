import fs from 'fs';
import path from 'path';
import {
  ALLOWED_R2_CATEGORIES,
  getR2Config,
  isValidR2ShardName,
  type R2Category,
  type R2ShardName,
} from './r2Config.ts';

export function sanitizeSegment(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80);
}

export function isValidCategory(category: string): category is R2Category {
  return (ALLOWED_R2_CATEGORIES as readonly string[]).includes(category);
}

export function buildTenantObjectKey(
  instituteId: string,
  category: R2Category,
  originalName: string
): string {
  const safeInst = sanitizeSegment(instituteId);
  const safeBase = sanitizeSegment(path.basename(originalName || 'file'));
  const stamp = Date.now();
  return `${safeInst}/${category}/${stamp}_${safeBase}`;
}

export function isKeyOwnedByInstitute(key: string, instituteId: string): boolean {
  if (!key || key.includes('..') || key.startsWith('/')) {
    return false;
  }
  const safeInst = sanitizeSegment(instituteId);
  return key.startsWith(`${safeInst}/`);
}

function resolveSafeLocalPath(baseDir: string, objectKey: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, objectKey);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid storage path');
  }
  return resolvedTarget;
}

export function matchesMimeMagicBytes(bytes: Uint8Array, mimeType: string): boolean {
  if (!bytes || bytes.byteLength < 4) return false;
  switch (mimeType) {
    case 'image/jpeg':
      return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/png':
      return (
        bytes.byteLength >= 8 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47 &&
        bytes[4] === 0x0d &&
        bytes[5] === 0x0a &&
        bytes[6] === 0x1a &&
        bytes[7] === 0x0a
      );
    case 'image/webp':
      return (
        bytes.byteLength >= 12 &&
        bytes[0] === 0x52 && // R
        bytes[1] === 0x49 && // I
        bytes[2] === 0x46 && // F
        bytes[3] === 0x46 && // F
        bytes[8] === 0x57 && // W
        bytes[9] === 0x45 && // E
        bytes[10] === 0x42 && // B
        bytes[11] === 0x50 // P
      );
    case 'application/pdf':
      return (
        bytes.byteLength >= 5 &&
        bytes[0] === 0x25 && // %
        bytes[1] === 0x50 && // P
        bytes[2] === 0x44 && // D
        bytes[3] === 0x46 && // F
        bytes[4] === 0x2d // -
      );
    default:
      return false;
  }
}

export async function uploadInstituteObject(params: {
  instituteId: string;
  userRole?: string;
  category: R2Category;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ key: string; storageBackend: 'r2-worker' | 'local'; size: number }> {
  const cfg = getR2Config();

  if (!cfg.allowedMimeTypes.includes(params.mimeType)) {
    throw new Error('Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.');
  }
  if (params.buffer.length === 0 || params.buffer.length > cfg.maxFileSizeBytes) {
    throw new Error('File must be between 1 byte and 5 MB.');
  }
  if (!matchesMimeMagicBytes(params.buffer, params.mimeType)) {
    throw new Error('File content does not match the declared JPEG, PNG, WebP, or PDF format.');
  }

  // Connect to Cloudflare R2 Worker via R2_URL + R2_SYNC_TOKEN
  if (cfg.isConfigured) {
    const safeName = sanitizeSegment(path.basename(params.originalName || 'file'));
    const res = await fetch(`${cfg.r2Url}/upload`, {
      method: 'POST',
      headers: {
        'Content-Type': params.mimeType,
        'X-R2-Sync-Token': cfg.r2SyncToken,
        'X-Institute-Id': params.instituteId,
        'X-User-Role': params.userRole || 'admin',
        'X-Category': params.category,
        'X-File-Name': safeName,
      },
      body: new Uint8Array(params.buffer),
    });
    const data = (await res.json().catch(() => ({}))) as { key?: string; error?: string };
    if (!res.ok || !data.key) {
      throw new Error(data.error || `R2 upload failed (${res.status})`);
    }
    return { key: data.key, storageBackend: 'r2-worker', size: params.buffer.length };
  }

  // Local disk fallback when R2_URL / R2_SYNC_TOKEN are not configured
  const key = buildTenantObjectKey(params.instituteId, params.category, params.originalName);
  const localPath = resolveSafeLocalPath(cfg.localFallbackDir, key);
  fs.mkdirSync(path.dirname(localPath), { recursive: true });
  fs.writeFileSync(localPath, params.buffer);
  fs.writeFileSync(
    `${localPath}.meta.json`,
    JSON.stringify({ mimeType: params.mimeType, size: params.buffer.length })
  );
  return { key, storageBackend: 'local', size: params.buffer.length };
}

export async function fetchInstituteObject(params: {
  instituteId: string;
  userRole?: string;
  key: string;
}): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!isKeyOwnedByInstitute(params.key, params.instituteId)) {
    throw new Error('Forbidden object key');
  }

  const cfg = getR2Config();

  if (cfg.isConfigured) {
    const res = await fetch(
      `${cfg.r2Url}/file?key=${encodeURIComponent(params.key)}`,
      {
        method: 'GET',
        headers: {
          'X-R2-Sync-Token': cfg.r2SyncToken,
          'X-Institute-Id': params.instituteId,
          'X-User-Role': params.userRole || 'student',
        },
      }
    );
    if (res.ok) {
      const arrayBuf = await res.arrayBuffer();
      return {
        buffer: Buffer.from(arrayBuf),
        mimeType: res.headers.get('Content-Type') || 'application/octet-stream',
      };
    }
  }

  const localPath = resolveSafeLocalPath(cfg.localFallbackDir, params.key);
  if (!fs.existsSync(localPath)) {
    return null;
  }
  let mimeType = 'application/octet-stream';
  if (fs.existsSync(`${localPath}.meta.json`)) {
    try {
      const meta = JSON.parse(fs.readFileSync(`${localPath}.meta.json`, 'utf8'));
      if (typeof meta.mimeType === 'string') {
        mimeType = meta.mimeType;
      }
    } catch {
      // ignore malformed meta
    }
  }
  return {
    buffer: fs.readFileSync(localPath),
    mimeType,
  };
}

export async function putInstituteShard(params: {
  instituteId: string;
  shardName: R2ShardName;
  data: unknown;
}): Promise<{ storedInR2: boolean; key?: string }> {
  if (!isValidR2ShardName(params.shardName)) {
    throw new Error(`Invalid shard name "${params.shardName}".`);
  }
  const cfg = getR2Config();
  if (!cfg.isConfigured) {
    return { storedInR2: false };
  }

  const bodyStr = JSON.stringify(params.data);
  const res = await fetch(
    `${cfg.r2Url}/shard?name=${encodeURIComponent(params.shardName)}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'X-R2-Sync-Token': cfg.r2SyncToken,
        'X-Institute-Id': params.instituteId,
        'X-User-Role': 'system',
      },
      body: bodyStr,
    }
  );
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `R2 shard write failed (${res.status})`);
  }
  const json = (await res.json().catch(() => ({}))) as { key?: string };
  return { storedInR2: true, key: json.key };
}

export async function fetchInstituteShard<T>(params: {
  instituteId: string;
  shardName: R2ShardName;
  date?: string;
}): Promise<T | null> {
  if (!isValidR2ShardName(params.shardName)) {
    throw new Error(`Invalid shard name "${params.shardName}".`);
  }
  const cfg = getR2Config();
  if (!cfg.isConfigured) {
    return null;
  }

  const qs = new URLSearchParams({ name: params.shardName });
  if (params.date && /^\d{4}-\d{2}-\d{2}$/.test(params.date)) {
    qs.set('date', params.date);
  }

  const res = await fetch(`${cfg.r2Url}/shard?${qs.toString()}`, {
    method: 'GET',
    headers: {
      'X-R2-Sync-Token': cfg.r2SyncToken,
      'X-Institute-Id': params.instituteId,
      'X-User-Role': 'system',
    },
  });
  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `R2 shard fetch failed (${res.status})`);
  }
  return (await res.json()) as T;
}

export async function deleteInstituteShard(params: {
  instituteId: string;
  shardName: R2ShardName;
}): Promise<boolean> {
  if (!isValidR2ShardName(params.shardName)) {
    throw new Error(`Invalid shard name "${params.shardName}".`);
  }
  const cfg = getR2Config();
  if (!cfg.isConfigured) return false;

  const res = await fetch(
    `${cfg.r2Url}/shard?name=${encodeURIComponent(params.shardName)}`,
    {
      method: 'DELETE',
      headers: {
        'X-R2-Sync-Token': cfg.r2SyncToken,
        'X-Institute-Id': params.instituteId,
        'X-User-Role': 'system',
      },
    }
  );
  if (!res.ok && res.status !== 404) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `R2 shard delete failed (${res.status})`);
  }
  return res.ok;
}

export async function listInstituteShards(params: {
  instituteId: string;
  prefix?: string;
}): Promise<string[]> {
  const cfg = getR2Config();
  if (!cfg.isConfigured) return [];

  const qs = new URLSearchParams();
  if (params.prefix) qs.set('prefix', params.prefix);
  const res = await fetch(`${cfg.r2Url}/shards/list?${qs.toString()}`, {
    method: 'GET',
    headers: {
      'X-R2-Sync-Token': cfg.r2SyncToken,
      'X-Institute-Id': params.instituteId,
      'X-User-Role': 'system',
    },
  });
  if (!res.ok) return [];
  const data = (await res.json().catch(() => ({}))) as { shards?: string[] };
  return Array.isArray(data.shards) ? data.shards : [];
}

export type EsheetSubject = 'science' | 'maths';

export const ESHEET_R2_KEYS: Record<EsheetSubject, string> = {
  science: 'ESheet/EduNex-Science-E-Sheet.pdf',
  maths: 'ESheet/EduNex-Maths-E-Sheet.pdf',
};

export async function fetchGlobalEsheet(subject: EsheetSubject): Promise<Buffer | null> {
  const cfg = getR2Config();
  if (!cfg.isConfigured) {
    return null;
  }
  const res = await fetch(`${cfg.r2Url}/esheet?name=${encodeURIComponent(subject)}`, {
    method: 'GET',
    headers: {
      'X-R2-Sync-Token': cfg.r2SyncToken,
      'X-Institute-Id': '_global_esheet',
      'X-User-Role': 'system',
    },
  });
  if (res.status === 404 || !res.ok) {
    return null;
  }
  const arrayBuf = await res.arrayBuffer();
  const buf = Buffer.from(arrayBuf);
  if (!matchesMimeMagicBytes(buf, 'application/pdf')) {
    return null;
  }
  return buf;
}

export async function putGlobalEsheet(
  subject: EsheetSubject,
  buffer: Buffer
): Promise<{ key: string; size: number; storageBackend: 'r2-worker' }> {
  const cfg = getR2Config();
  if (!cfg.isConfigured) {
    throw new Error('Cloudflare R2 is not configured (set R2_URL and R2_SYNC_TOKEN).');
  }
  if (!matchesMimeMagicBytes(buffer, 'application/pdf')) {
    throw new Error('Master E-Sheet must be a valid PDF file.');
  }
  const res = await fetch(`${cfg.r2Url}/esheet?name=${encodeURIComponent(subject)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/pdf',
      'X-R2-Sync-Token': cfg.r2SyncToken,
      'X-Institute-Id': '_global_esheet',
      'X-User-Role': 'system',
    },
    body: new Uint8Array(buffer),
  });
  const data = (await res.json().catch(() => ({}))) as { key?: string; error?: string };
  if (!res.ok || !data.key) {
    throw new Error(data.error || `R2 E-Sheet upload failed (${res.status})`);
  }
  return { key: data.key, size: buffer.length, storageBackend: 'r2-worker' };
}

export async function probeR2WorkerHealth(): Promise<{
  configured: boolean;
  reachable: boolean;
  status?: number;
  error?: string;
}> {
  const cfg = getR2Config();
  if (!cfg.isConfigured) {
    return { configured: false, reachable: false };
  }
  try {
    const res = await fetch(`${cfg.r2Url}/shard?name=roster`, {
      method: 'GET',
      headers: {
        'X-R2-Sync-Token': cfg.r2SyncToken,
        'X-Institute-Id': '_health_probe',
        'X-User-Role': 'system',
      },
    });
    if (res.status === 200 || res.status === 404) {
      return { configured: true, reachable: true, status: res.status };
    }
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    return {
      configured: true,
      reachable: false,
      status: res.status,
      error: err.error || `R2 Worker returned HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      configured: true,
      reachable: false,
      error: err instanceof Error ? err.message : 'Unable to reach R2 Worker',
    };
  }
}
