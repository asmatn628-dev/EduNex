# Cloudflare Workers & R2 Storage Configuration

All Cloudflare deployment and R2 storage files live in `/R2`:
- `/R2/worker.ts` — Cloudflare Worker handling `/api/*` (auth, Firebase token bridge, workspace sync, and R2 upload/download) plus SPA static asset fallback (`./dist`).
- `/R2/wrangler.jsonc` and root `/wrangler.jsonc` — Wrangler deployment configurations targeting `./dist` static assets and `R2/worker.ts`.
- `/R2/r2Config.ts` and `/R2/r2Client.ts` — Express/Node server R2 S3 client and local disk fallback.

## Tenant Key Isolation
Objects are stored under strict per-institute prefixes:
- `{instituteId}/logos/{timestamp}_{filename}`
- `{instituteId}/students/{timestamp}_{filename}`
- `{instituteId}/homework/{timestamp}_{filename}`
- `{instituteId}/reports/{timestamp}_{filename}`
- `{instituteId}/receipts/{timestamp}_{filename}`

## Required Environment Variables / Worker Secrets
Set these secrets in your server environment or Cloudflare Worker **Variables and Secrets** (never prefix with `VITE_`):
- `R2_ACCOUNT_ID` — Cloudflare Account ID
- `R2_ACCESS_KEY_ID` — R2 API Token Access Key ID
- `R2_SECRET_ACCESS_KEY` — R2 API Token Secret Access Key
- `R2_BUCKET_NAME` — Target Cloudflare R2 bucket name
- `SESSION_SECRET` — Random 32+ character signing secret for session tokens

Alternatively, bind an R2 bucket directly in Cloudflare Workers with the binding name `R2_BUCKET`.
