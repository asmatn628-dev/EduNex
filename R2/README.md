# Cloudflare R2 Storage Worker & Vercel Setup

The web app and `/api/*` backend run on **Vercel** (`/vercel.json`, `/api/index.ts`).
The **Cloudflare Worker** (`/R2/worker.ts`) handles **only R2 storage and access rules** using just two environment variables: **`R2_URL`** and **`R2_SYNC_TOKEN`**.

## Worker Rules Enforced by `/R2/worker.ts`
1. **Sync Token Auth**: Validates `X-R2-Sync-Token` (or Bearer token) against `R2_SYNC_TOKEN`.
2. **Role Rules**: Only `admin` and `teacher` roles may upload (`POST /upload`) or delete (`DELETE /file`). Authenticated campus roles can fetch (`GET /file`) within their own institute.
3. **Tenant Prefix Isolation**: Every key follows `{instituteId}/{category}/{timestamp}_{filename}`. Traversal (`..`) and cross-tenant reads are rejected with `403`.
4. **Category, MIME & Size Rules**: Restricts uploads to `logos`, `students`, `homework`, `reports`, `receipts`, MIME types (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), and a `5 MB` cap.

## Configuration
1. **Cloudflare Worker** (deploy `/R2/worker.ts` via `wrangler.jsonc`):
   - Bind your R2 bucket as `R2_BUCKET` in `wrangler.jsonc`.
   - Set Worker secret: `npx wrangler secret put R2_SYNC_TOKEN`
   - Deploy: `npx wrangler deploy` (gives you your `R2_URL`, e.g. `https://campus-r2-storage-worker.<subdomain>.workers.dev`)
2. **Vercel / App Environment Variables**:
   - `R2_URL=https://campus-r2-storage-worker.<subdomain>.workers.dev`
   - `R2_SYNC_TOKEN=<same token set on Worker>`
   - `SESSION_SECRET=<random 32+ char string>`
