import os from 'os';
import path from 'path';

export interface R2EnvironmentConfig {
  r2Url: string;
  r2SyncToken: string;
  isConfigured: boolean;
  maxFileSizeBytes: number;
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
  const r2Url = (process.env.R2_URL || process.env.R2_WORKER_URL || '').trim().replace(/\/+$/, '');
  const r2SyncToken = (process.env.R2_SYNC_TOKEN || process.env.R2_WORKER_SECRET || '').trim();
  const isConfigured = Boolean(r2Url && r2SyncToken);

  return {
    r2Url,
    r2SyncToken,
    isConfigured,
    maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB cap per upload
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
