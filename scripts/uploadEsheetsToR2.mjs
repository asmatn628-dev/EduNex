/**
 * Uploads the EduNex-branded master Science and Maths E-Sheet PDFs
 * from public/ESheet/ to Cloudflare R2 under ESheet/.
 *
 * Requires R2_URL and R2_SYNC_TOKEN in the environment (or .env.local).
 * Usage:
 *   node scripts/uploadEsheetsToR2.mjs
 */
import fs from 'fs';
import path from 'path';
import dotenv from 'dotenv';

dotenv.config({ path: '.env.local' });
dotenv.config();

const rawUrl = (process.env.R2_URL || process.env.R2_WORKER_URL || '').trim().replace(/\/+$/, '');
const r2Url = rawUrl && !/^https?:\/\//i.test(rawUrl) ? `https://${rawUrl}` : rawUrl;
const token = (process.env.R2_SYNC_TOKEN || process.env.R2_WORKER_SECRET || '').trim();

if (!r2Url || !token) {
  console.error('Error: R2_URL and R2_SYNC_TOKEN must be set before uploading E-Sheets.');
  process.exit(1);
}

const SHEETS = [
  { name: 'science', file: path.resolve('public/ESheet/EduNex-Science-E-Sheet.pdf') },
  { name: 'maths', file: path.resolve('public/ESheet/EduNex-Maths-E-Sheet.pdf') },
];

for (const sheet of SHEETS) {
  if (!fs.existsSync(sheet.file)) {
    console.error(`Missing file: ${sheet.file}`);
    process.exit(1);
  }
  const bytes = fs.readFileSync(sheet.file);
  const res = await fetch(`${r2Url}/esheet?name=${encodeURIComponent(sheet.name)}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/pdf',
      'X-R2-Sync-Token': token,
      'X-Institute-Id': '_global_esheet',
      'X-User-Role': 'system',
    },
    body: new Uint8Array(bytes),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error(`Failed uploading ${sheet.name} (${res.status}):`, data.error || res.statusText);
    process.exit(1);
  }
  console.log(`Uploaded ${sheet.name} -> ${data.key} (${data.size} bytes)`);
}
