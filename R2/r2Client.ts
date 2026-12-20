import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { ALLOWED_R2_CATEGORIES, getR2Config, type R2Category } from './r2Config.ts';

let cachedClient: S3Client | null = null;
let cachedEndpoint = '';

function getS3Client(): S3Client | null {
  const cfg = getR2Config();
  if (!cfg.isConfigured) {
    return null;
  }
  if (!cachedClient || cachedEndpoint !== cfg.endpoint) {
    cachedEndpoint = cfg.endpoint;
    cachedClient = new S3Client({
      region: 'auto',
      endpoint: cfg.endpoint,
      credentials: {
        accessKeyId: cfg.accessKeyId,
        secretAccessKey: cfg.secretAccessKey,
      },
    });
  }
  return cachedClient;
}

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

export async function uploadInstituteObject(params: {
  instituteId: string;
  category: R2Category;
  originalName: string;
  mimeType: string;
  buffer: Buffer;
}): Promise<{ key: string; storageBackend: 'r2' | 'local'; size: number }> {
  const cfg = getR2Config();

  if (!cfg.allowedMimeTypes.includes(params.mimeType)) {
    throw new Error('Unsupported file type. Allowed: JPEG, PNG, WebP, PDF.');
  }
  if (params.buffer.length === 0 || params.buffer.length > cfg.maxFileSizeBytes) {
    throw new Error('File must be between 1 byte and 5 MB.');
  }

  const key = buildTenantObjectKey(params.instituteId, params.category, params.originalName);
  const client = getS3Client();

  if (client && cfg.isConfigured) {
    await client.send(
      new PutObjectCommand({
        Bucket: cfg.bucketName,
        Key: key,
        Body: params.buffer,
        ContentType: params.mimeType,
        Metadata: {
          instituteId: sanitizeSegment(params.instituteId),
          category: params.category,
        },
      })
    );
    return { key, storageBackend: 'r2', size: params.buffer.length };
  }

  // Safe local fallback when R2 secrets are not yet configured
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
  key: string;
}): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (!isKeyOwnedByInstitute(params.key, params.instituteId)) {
    throw new Error('Forbidden object key');
  }

  const cfg = getR2Config();
  const client = getS3Client();

  if (client && cfg.isConfigured) {
    try {
      const response = await client.send(
        new GetObjectCommand({
          Bucket: cfg.bucketName,
          Key: params.key,
        })
      );
      if (!response.Body) return null;
      const chunks: Buffer[] = [];
      const stream = response.Body as Readable;
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      return {
        buffer: Buffer.concat(chunks),
        mimeType: response.ContentType || 'application/octet-stream',
      };
    } catch {
      // Fall through to local check if key was stored before R2 was enabled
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
