import path from 'path';

export interface R2EnvironmentConfig {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
  endpoint: string;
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
  const accountId = (process.env.R2_ACCOUNT_ID || '').trim();
  const accessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
  const secretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
  const bucketName = (process.env.R2_BUCKET_NAME || '').trim();

  const isConfigured = Boolean(accountId && accessKeyId && secretAccessKey && bucketName);

  return {
    accountId,
    accessKeyId,
    secretAccessKey,
    bucketName,
    endpoint: accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '',
    isConfigured,
    maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB cap per upload
    allowedMimeTypes: [
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
    ],
    localFallbackDir: path.resolve(process.cwd(), 'data', 'uploads'),
  };
}
