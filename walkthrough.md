# Security Summary

**Reviewed Files**: 17
**Issues Resolved**: 10

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Firebase Token Bridge & Auth Bypass | `server.ts` | 435, 1185 | `/api/auth/firebase-bridge` accepted any Firebase ID token and allowed the client to pick any `instituteId` and `role` (including `admin`), while `requireAuth` and `/api/auth/session` accepted synthetic bridge users without matching a stored account. | Critical | Fixed | Restricted `/api/auth/firebase-bridge` to verified-email tokens linked to an existing institute user record, ignored client-supplied roles, and removed synthetic fallback authentication in `requireAuth` and `/api/auth/session`. |
| Cross-Site Request Forgery (CSRF) | `server.ts` | 524 | Cookie-authenticated `POST`/`PUT`/`PATCH`/`DELETE` API routes lacked Origin and `Sec-Fetch-Site` verification despite using `SameSite=None; Secure` preview cookies. | High | Fixed | Added `/api` middleware blocking state-changing requests whose `Origin` host mismatches `Host`/`X-Forwarded-Host` or whose `Sec-Fetch-Site` is `cross-site` without a Bearer token. |
| Session Token Revocation on Password Change & Reset | `server.ts`, `server/accountSync.ts`, `server/seedData.ts` | 435, 1027, 274 | Signed session tokens stayed valid for 90 days even after a user changed their password or an administrator reset their temporary password. | High | Fixed | Added per-user `tokenVersion` persisted across R2/local storage, incremented on password changes and admin resets, validated on every request, and rotated seamlessly for the active user. |
| Storage Download Authorization & Active Content Serving | `server.ts`, `R2/worker.ts` | 2144, 396 | Any authenticated member within an institute could download another student's files or staff receipts/reports by guessing object keys, and downloads lacked sandbox/disposition hardening headers. | High | Fixed | Enforced category, linked-student, and class-homework checks for student/parent downloads and added `X-Content-Type-Options: nosniff`, `Content-Security-Policy: sandbox`, and safe `Content-Disposition` headers. |
| Upload Magic-Byte Spoofing & Cross-Tenant Keys | `R2/r2Client.ts`, `R2/worker.ts`, `server/mutations.ts` | 47, 208, 654 | Uploads trusted client-supplied MIME headers without verifying file signatures, and mutations did not verify custom R2 keys or entity IDs matched expected tenant prefixes and safe character sets. | Medium | Fixed | Enforced strict JPEG/PNG/WebP/PDF header byte validation on upload, required institute-owned R2 key prefixes for attachments/photos/logos, and added safe entity ID and class-membership checks in mutations. |
| Stored Media URL Injection | `server/mutations.ts`, `src/services/offlineSync.ts`, `src/components/AvatarBox.tsx` | 1143, 1522, 1566 | Student photos, teacher avatars, and institute logos accepted unvalidated URI strings (`javascript:`, `data:text/html`, `data:image/svg+xml`). | Medium | Fixed | Added `sanitizeSafeMediaUrl` allowing only safe relative asset paths, HTTP(S) URLs without embedded credentials, and raster `data:image/*` base64 images. |
| Internal Worker Endpoint Disclosure & Auth Rate Limits | `server.ts` | 943, 996, 2131 | `/api/storage/status` returned the raw `R2_URL` endpoint to any signed-in user, and `/api/auth/select-institute` and `/api/auth/change-password` lacked dedicated rate limits. | Medium | Fixed | Replaced `endpoint` with boolean `endpointConfigured` in `/api/storage/status`, applied `loginLimiter` to `/api/auth/select-institute`, and added `passwordChangeLimiter` to `/api/auth/change-password`. |
| Cloudflare R2 Worker CORS Wildcard | `R2/worker.ts` | 144 | When `ALLOWED_ORIGIN` was unset, the R2 gateway defaulted to `Access-Control-Allow-Origin: *`. | Medium | Fixed | Configured CORS headers to fail closed (omitting `Access-Control-Allow-Origin` when `ALLOWED_ORIGIN` is unset) and added `X-Content-Type-Options: nosniff`. |
| Firestore Institute Discovery & Teacher Profile Scope | `firestore.rules` | 210, 456 | Signed-in Firebase users could list all `/institutes` documents and non-staff members could read `/teachers` documents containing payroll fields if written directly. | Medium | Fixed | Scoped `/institutes` reads to verified owners/members, required verified emails on creation, restricted `/teachers` reads to institute staff, and redeployed rules. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Passwords & Session Signing | `server/store.ts`, `server.ts` | Uses per-user random salts with `crypto.scryptSync` (`timingSafeEqual` verification) and HMAC-SHA256 signed `HttpOnly` session tokens. |
| Secrets & API Keys | `.env.example`, `server/marksheetVision.ts`, `R2/r2Client.ts` | `GEMINI_API_KEY`, `R2_SYNC_TOKEN`, `SESSION_SECRET`, and `VAPID_PRIVATE_KEY` stay strictly on the server via `process.env` and never enter client bundles. |
| Tenant & Role Authorization | `server/mutations.ts`, `server.ts` | Every `/api/institute/*` and `/api/admin/*` route enforces `requireAuth`, per-portal login toggles, role checks, and Class Incharge section scoping. |
| R2 Storage Isolation | `R2/worker.ts`, `R2/r2Client.ts` | Enforces `timingSafeEqual` on `R2_SYNC_TOKEN`, `{instituteId}/` key prefix confinement, path-traversal checks, 5 MB file / 15 MB shard caps, MIME allowlists, and `system`-role guards on JSON shards. |
| Client & Build Security | `src/`, `package.json` | Zero raw HTML injection (`dangerouslySetInnerHTML`/`eval`) in app code and zero production dependency vulnerabilities (`bun audit`). |

## PoC Verification

### Forged Privilege Escalation via Firebase Bridge Token

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Account Binding & Synthetic Privilege Escalation |
| Impact | Critical |
| Affected File | `server.ts:1148` |
| Test Scenario | `POST /api/auth/firebase-bridge` with `{ idToken, instituteId, role: "admin" }` for an unlinked Google account, or calling `/api/auth/me` with an `isFirebaseBridge: true` token payload not backed by a stored user |

#### How It Was Fixed
Removed synthetic fallback user construction in `requireAuth` and `/api/auth/session`, and updated `/api/auth/firebase-bridge` to require verified email ownership tied to an existing account in the target institute and ignore any client-supplied `role`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request enters `POST /api/auth/firebase-bridge` (`server.ts:1149`) | Verified Google account must match a stored user in `snap.users` (`firebaseUid` or linked admin email); otherwise returns `403` |
| 2 | Any token reaches `requireAuth` (`server.ts:436`) or `/api/auth/session` (`server.ts:1219`) | `findInstituteUserById(payload.instituteId, payload.uid)` must resolve a real stored account |
| 3 | Missing user in institute store | Returns `401 User session no longer valid` (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Attackers can no longer mint or use synthetic administrator sessions for arbitrary institutes.

### Cross-Origin Cookie CSRF on State-Changing API Routes

#### Summary
| Field | Value |
|---|---|
| Issue Type | Cross-Site Request Forgery (CSRF) |
| Impact | High |
| Affected File | `server.ts:547` |
| Test Scenario | Cross-site browser `POST /api/institute/sync` carrying an `edunex_sid` cookie with `Origin: https://attacker.example` or `Sec-Fetch-Site: cross-site` |

#### How It Was Fixed
Added an `/api` middleware on non-safe HTTP methods (`POST`, `PUT`, `PATCH`, `DELETE`) that blocks mismatching `Origin` hosts and `Sec-Fetch-Site: cross-site` requests lacking a Bearer authorization header.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | `POST /api/institute/sync` hits `/api` CSRF guard (`server.ts:547`) | Evaluates `Origin` and `Sec-Fetch-Site` headers |
| 2 | `Sec-Fetch-Site` equals `cross-site` without Bearer header, or `Origin` host differs from `Host`/`X-Forwarded-Host` | Guard immediately aborts the request before route handlers run |
| 3 | Response returned | HTTP `403` error (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Cross-origin cookie-forged mutations are blocked before any workspace data is accessed or modified.

### Stored Media URL Injection in Student, Teacher, and Institute Profiles

#### Summary
| Field | Value |
|---|---|
| Issue Type | Unsafe URL Scheme Persistence |
| Impact | Medium |
| Affected File | `server/mutations.ts:1159` |
| Test Scenario | Submitting `UPSERT_STUDENT` with `photoUrl: "javascript:alert(1)"` or `UPSERT_TEACHER` with `avatarUrl: "data:image/svg+xml;base64,PHN2Zz4="` |

#### How It Was Fixed
Introduced `sanitizeSafeMediaUrl` in `src/utils/compact.ts` and enforced it in server mutations, offline optimistic updates, and the `AvatarBox` UI renderer.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Payload arrives in `applyInstituteMutation` (`server/mutations.ts:1159`) | Calls `sanitizeSafeMediaUrl(rec.photoUrl)` |
| 2 | Scheme is neither relative `/...`, `http(s)://` without credentials, nor raster `data:image/(png\|jpeg\|jpg\|webp\|gif);base64,...` | Function returns `undefined` |
| 3 | Stored profile record & `AvatarBox` | Unsafe URI is stripped before persistence and rendering (**Handled Safely**) |

#### Conclusion
**Fix Verified** - Executable URL schemes and inline SVG scripts cannot be stored or rendered through profile media fields.
