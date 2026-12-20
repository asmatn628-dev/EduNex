# Cloudflare R2 Storage Worker & Vercel Architecture

The web frontend and `/api/*` backend run on **Vercel** (configured via `/vercel.json` and `/api/index.ts`).
The **Cloudflare Worker** (`/R2/worker.ts`) is dedicated **strictly to Cloudflare R2 storage with access rules**.

## Worker Rules Enforced by `/R2/worker.ts`
1. **Authentication**: Validates `X-Worker-Secret` (`R2_WORKER_SECRET`) or signed Bearer session token.
2. **Role Authorization**: Only `admin` and `teacher` roles can upload (`POST /upload`) or delete (`DELETE /file`). Authenticated campus users may read (`GET /file`) within their own institute.
3. **Tenant Prefix Isolation**: Every object key is validated against `{instituteId}/{category}/{timestamp}_{filename}`. Path traversal (`..`) and cross-institute reads are blocked with `403`.
4. **Category & File Rules**: Restricts uploads to `logos`, `students`, `homework`, `reports`, `receipts`, MIME types (`image/jpeg`, `image/png`, `image/webp`, `application/pdf`), and a `5 MB` cap.
5. **CORS Rules**: Configurable via `ALLOWED_ORIGIN` env var on the Worker.

## Deployment Setup
1. Deploy the R2 Worker from `/R2` (or root):
   - Set `R2_BUCKET` binding in `wrangler.jsonc` (replace `campus-storage` with your bucket name).
   - Set Worker secret `R2_WORKER_SECRET` via `wrangler secret put R2_WORKER_SECRET`.
   - Deploy with `npx wrangler deploy`.
2. Configure Vercel Environment Variables:
   - `R2_WORKER_URL=https://campus-r2-storage-worker.<your-subdomain>.workers.dev`
   - `R2_WORKER_SECRET=<matching secret>`
   - `SESSION_SECRET=<random 32+ char string>`
