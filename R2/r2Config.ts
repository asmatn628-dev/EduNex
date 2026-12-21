import os from 'os';
import path from 'path';

export const ALLOWED_R2_SHARDS = [
  'roster',
  'attendance',
  'grades',
  'finance',
  'notices',
  'accounts',
] as const;

export type R2ShardName = (typeof ALLOWED_R2_SHARDS)[number];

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

export function getR2Config(): R2EnvironmentConfig {
  const disabled = process.env.DISABLE_R2 === 'true';
  const rawUrl = disabled
    ? ''
    : (process.env.R2_URL || process.env.R2_WORKER_URL || '').trim().replace(/\/+$/, '');
  const r2Url = rawUrl && !/^https?:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
  const r2SyncToken = disabled
    ? ''
    : (process.env.R2_SYNC_TOKEN || process.env.R2_WORKER_SECRET || '').trim();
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
