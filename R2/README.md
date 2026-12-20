# Cloudflare R2 Storage Configuration

All multi-institute file storage (student ID photos, institute logos, homework attachments, and archived PDF report cards/receipts) is routed through `/R2/r2Config.ts` and `/R2/r2Client.ts` on the Express server.

## Tenant Key Isolation
Objects are stored under strict per-institute prefixes:
- `{instituteId}/logos/{timestamp}_{filename}`
- `{instituteId}/students/{timestamp}_{filename}`
- `{instituteId}/homework/{timestamp}_{filename}`
- `{instituteId}/reports/{timestamp}_{filename}`
- `{instituteId}/receipts/{timestamp}_{filename}`

## Required Environment Variables
Set these secrets in your server environment (never prefix with `VITE_`):
- `R2_ACCOUNT_ID` — Cloudflare Account ID
- `R2_ACCESS_KEY_ID` — R2 API Token Access Key ID
- `R2_SECRET_ACCESS_KEY` — R2 API Token Secret Access Key
- `R2_BUCKET_NAME` — Target Cloudflare R2 bucket name

When these variables are unset, uploads automatically fall back to local disk storage inside `data/uploads/` with identical tenant isolation checks.
