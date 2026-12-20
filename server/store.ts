import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  buildEmptyStore,
  type InstituteDataBucket,
  type PersistedStore,
  type StoredUser,
} from './seedData.ts';

export type { InstituteDataBucket, PersistedStore, StoredUser };

const DATA_DIR = process.env.STORE_DIR
  ? path.resolve(process.env.STORE_DIR)
  : process.env.VERCEL
  ? path.join(os.tmpdir(), 'campus-data')
  : path.resolve(process.cwd(), 'data');
const STORE_FILE = path.resolve(DATA_DIR, 'school-store.json');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

let memoryStore: PersistedStore | null = null;

export function loadStore(): PersistedStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      const parsed = JSON.parse(raw) as PersistedStore;
      if (parsed && parsed.schemaVersion === 3 && parsed.institutes && Array.isArray(parsed.users)) {
        memoryStore = parsed;
        return memoryStore;
      }
    }
  } catch {
    // Fall back to clean empty store if corrupted or older schema
  }
  memoryStore = buildEmptyStore();
  saveStore(memoryStore);
  return memoryStore;
}

export function saveStore(store: PersistedStore): void {
  memoryStore = store;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpFile = `${STORE_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmpFile, STORE_FILE);
  } catch {
    // In read-only serverless edge environments, in-memory store still persists for warm invocations
  }
}
