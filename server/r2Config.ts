import os from 'os';
import path from 'path';

export const ALLOWED_R2_SHARDS = [
  'roster',
  'attendance',
  'attendance-index',
  'grades',
  'finance',
  'notices',
  'accounts',
  'audit-logs',
] as const;

export type R2BaseShardName = (typeof ALLOWED_R2_SHARDS)[number];
export type R2DynamicShardName =
  | `sections/${string}/attendance/${string}`
  | `teacher-attendance/${string}`
  | `leaves/${string}`
  | `attendance-summary/${string}`
  | `auth-idx/${string}`
  | `roster/students/p${string}`
  | `accounts/p${string}`
  | `grades/${string}`
  | `finance/${string}`
  | `audit-logs/${string}`;
export type R2ShardName = R2BaseShardName | R2DynamicShardName;

const DYNAMIC_SHARD_PATTERNS = [
  /^sections\/[a-zA-Z0-9._-]{1,80}\/attendance\/\d{4}-(0[1-9]|1[0-2])$/,
  /^teacher-attendance\/\d{4}-(0[1-9]|1[0-2])$/,
  /^leaves\/\d{4}-(0[1-9]|1[0-2])$/,
  /^attendance-summary\/\d{4}-(0[1-9]|1[0-2])$/,
  /^auth-idx\/[0-9a-f]{2}$/,
  /^roster\/students\/p\d{2,3}$/,
  /^accounts\/p\d{2,3}$/,
  /^grades\/\d{4}-(0[1-9]|1[0-2])(?:\/p\d{2,3})?$/,
  /^finance\/\d{4}-(0[1-9]|1[0-2])(?:\/p\d{2,3})?$/,
  /^audit-logs\/\d{4}-(0[1-9]|1[0-2])$/,
];

const INSTITUTE_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;

export function isValidInstituteId(id: string): boolean {
  if (!id || !INSTITUTE_ID_RE.test(id)) return false;
  if (id === '.' || id === '..' || id.includes('..')) return false;
  return true;
}

export function isValidR2ShardName(name: string): name is R2ShardName {
  if (!name || name.includes('..') || name.startsWith('/') || name.includes('\\') || name.includes('\0')) {
    return false;
  }
  if ((ALLOWED_R2_SHARDS as readonly string[]).includes(name)) {
    return true;
  }
  return DYNAMIC_SHARD_PATTERNS.some((re) => re.test(name));
}

export interface R2EnvironmentConfig {
  r2Url: string;
  r2SyncToken: string;
  isConfigured: boolean;
  maxFileSizeBytes: number;
  maxShardSizeBytes: number;
  allowedMimeTypes: readonly string[];
  localFallbackDir: string;
}

export const ALLOWED_R2_CATEGORIES = [
  'logos',
  'students',
  'homework',
  'reports',
  'receipts',
] as const;

export type R2Category = (typeof ALLOWED_R2_CATEGORIES)[number];

function normalizeR2Url(raw: string): string {
  if (!raw) return '';
  const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const parsed = new URL(withProto);
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
    if (parsed.protocol !== 'https:' && !isLocalHttp) {
      return '';
    }
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function getR2Config(): R2EnvironmentConfig {
  const disabled = process.env.DISABLE_R2 === 'true';
  const rawUrl = disabled ? '' : (process.env.R2_URL || '').trim().replace(/\/+$/, '');
  const r2Url = normalizeR2Url(rawUrl);
  const r2SyncToken = disabled ? '' : (process.env.R2_SYNC_TOKEN || '').trim();
  const isConfigured = Boolean(r2Url && r2SyncToken);

  return {
    r2Url,
    r2SyncToken,
    isConfigured,
    maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB cap per media upload
    maxShardSizeBytes: 15 * 1024 * 1024, // 15 MB cap per JSON data shard
    allowedMimeTypes: [
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
    ],
    localFallbackDir: process.env.VERCEL
      ? path.join(os.tmpdir(), 'campus-uploads')
      : path.resolve(process.cwd(), 'data', 'uploads'),
  };
}
