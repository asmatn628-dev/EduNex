import os from 'os';
import path from 'path';

export interface R2EnvironmentConfig {
  workerUrl: string;
  workerSecret: string;
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint: string;
  hasWorkerGateway: boolean;
  hasDirectS3: boolean;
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
  const workerUrl = (process.env.R2_WORKER_URL || '').trim().replace(/\/+$/, '');
  const workerSecret = (process.env.R2_WORKER_SECRET || '').trim();
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || '').trim();

  const hasWorkerGateway = Boolean(workerUrl);
  const hasDirectS3 = Boolean(accountId && accessKeyId && secretAccessKey && bucketName);
  const isConfigured = hasWorkerGateway || hasDirectS3;

  return {
    workerUrl,
    workerSecret,
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint: accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '',
    hasWorkerGateway,
    hasDirectS3,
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
