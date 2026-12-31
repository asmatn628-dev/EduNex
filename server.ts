import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import {
  fetchInstituteObject,
  isKeyOwnedByInstitute,
  isValidCategory,
  sanitizeSegment,
  uploadInstituteObject,
} from './server/r2Client.ts';
import { getR2Config } from './server/r2Config.ts';
import { customizeEsheetPdf, loadMasterEsheetPdf } from './server/esheetPdf.ts';
import {
  buildEsheetDownloadFilename,
  DEFAULT_ESHEET_COLORS,
  ESHEET_META,
  normalizeHexColor,
  validatePublicEsheetInstituteName,
  type EsheetSubject,
} from './src/utils/esheet.ts';
import {
  normalizeParentPhoneKey,
  resetAccountToTempPassword,
  syncInstituteAccounts,
  type SharedParentCredential,
  type SyncAccountHints,
} from './server/accountSync.ts';
import {
  type CoreShardName,
  createInstituteSnapshot,
  deactivateOwnerFcmTokens,
  deleteOtpChallengeRecord,
  findInstituteUserById,
  flushPendingReceiptSaves,
  getAdminMessaging,
  getCloudStorageStatus,
  getInstituteMetaOnly,
  getOtpChallengeRecord,
  getOwnerFcmStorageStatus,
  isInstituteCodeTaken,
  listAuditLogs,
  listInstitutePushSubscriptions,
  listOwnerWebPushSubscriptions,
  listParentFamilyInstitutes,
  listPublicInstitutes,
  loadAttendanceOnDemand,
  loadInstituteSnapshot,
  loadOwnerAlertsSnapshot,
  lookupAdminAccountsByGoogle,
  lookupAuthAccountsByEmail,
  lookupAuthAccountsByIdentifier,
  lookupCampusRegistrationConflict,
  lookupParentProfileByPhone,
  markOwnerFcmTokensNotified,
  type OwnerFcmPlatform,
  queueDeferredReceiptSave,
  removeInstitutePushSubscriptions,
  removeOwnerFcmTokenById,
  removeOwnerWebPushSubscriptions,
  saveInstituteSnapshot,
  saveOtpChallengeRecord,
  upsertOwnerFcmToken,
  upsertOwnerWebPushSubscription,
  upsertUserPushSubscription,
  withInstituteLock,
} from './server/cloudStore.ts';
import {
  applyInstituteMutation,
  buildRoleScopedBundle,
  toSessionUser,
} from './server/mutations.ts';
import {
  ADMIN_OTP_RESEND_COOLDOWN_MS,
  ADMIN_OTP_TTL_MS,
  buildForgotPasswordOtpEmail,
  buildRegistrationOtpEmail,
  FORGOT_PASSWORD_RESET_TTL_MS,
  getResendConfig,
  isValidEmail,
  isValidOtpCode,
  maskEmail,
  normalizeEmail,
  type OtpChallengeStore,
  prepareAdminOtpChallenge,
  REGISTER_EMAIL_VERIFICATION_TTL_MS,
  sendEmailViaResend,
  signEmailVerificationToken,
  signPasswordResetToken,
  verifyAdminOtpChallenge,
  verifyEmailVerificationToken,
  verifyPasswordResetToken,
} from './server/emailOtp.ts';
import {
  clampResendLimit,
  getResendEmailDetail,
  getResendReceivedAttachment,
  listResendDomains,
  listResendEmails,
  parseResendBox,
  sendOwnerEmailViaResend,
} from './server/resendInbox.ts';
import {
  buildResendEventFcmNotification,
  EmailWebhookDedupeCache,
  getResendWebhookConfig,
  isValidFcmToken,
  parseResendWebhookAlertEvent,
  sendFcmMulticastNotification,
  verifyResendWebhookSignature,
} from './server/resendWebhook.ts';
import { sanitizeSafeMediaUrl } from './src/utils/compact.ts';
import type { InstituteDataBucket, PersistedStore, StoredUser } from './server/seedData.ts';
import { hashPassword, verifyPassword } from './server/store.ts';
import {
  MarksheetVisionError,
  detectHandwrittenMarksheet,
} from './server/marksheetVision.ts';
import {
  buildPushJobsFromSyncMutations,
  getWebPushConfig,
  sendWebPushToSubscriptions,
  validatePushSubscriptionInput,
} from './server/webPush.ts';
import type {
  Institute,
  PendingSyncMutation,
  UserRole,
} from './src/types/school.ts';
import {
  DEFAULT_PORTAL_LOGIN_ACCESS,
  getLoginDisabledMessage,
  isAccountLoginEnabled,
} from './src/utils/portalAccess.ts';
import {
  extractYearMonth,
  isValidIsoDate,
  isValidYearMonth,
  resolveStudentSectionIdsForMonth,
} from './src/utils/attendanceShards.ts';
import { phonesMatch } from './src/utils/credentials.ts';
import {
  getTeacherAssignedClassIds,
  getTeacherInchargeClassIds,
} from './src/utils/teacherScope.ts';
import {
  applyWaFlowVerificationResult,
  approveBillingRequest,
  buildSuperAdminBillingOverview,
  consumeInstituteAiScanCredit,
  createBillingRequest,
  getBillingRequestById,
  getBillingStateSnapshot,
  getOwnerInstituteDetails,
  getPlatformBillingConfig,
  isAccountAutoVerifyEnabled,
  isSuperAdminEmail,
  listBillingRequests,
  overrideInstituteSubscription,
  PLATFORM_OWNER_INSTITUTE_ID,
  refundInstituteAiScanCredit,
  rejectBillingRequest,
  updatePlatformBillingConfig,
} from './server/billingStore.ts';
import {
  checkPaymentStatusWithWaFlow,
  classifyWaFlowResponse,
  getWaFlowConfig,
  resolveWaFlowCallbackUrl,
  verifyPaymentScreenshotWithWaFlow,
  verifyWaFlowSignature,
} from './server/waflow.ts';
import {
  type AntiBotAction,
  createAntiBotChallengeToken,
  getAntiBotPublicConfig,
  isValidAntiBotAction,
  verifyAntiBotRequest,
} from './server/antibot.ts';
import {
  addDaysIso,
  AUTO_VERIFY_PENDING_MESSAGE,
  getEffectiveStudentLimit,
  getFeatureUnavailableMessage,
  getSubscriptionAccessState,
  isExpiredPaidPlan,
  isFeatureEnabled,
  isProDesignActive,
  normalizeSubscription,
  VALID_PLAN_IDS,
} from './src/utils/billing.ts';
import {
  CODE_TO_CYCLE,
  CODE_TO_METHOD,
  CODE_TO_PLAN,
  packBillingConfig,
  packBillingRequest,
  packBillingRequestsTable,
  packInstituteSummaryTable,
  packOverviewStats,
  packSubscription,
  unpackBillingConfig,
  type CompactBillingConfig,
  type CompactBillingMeResponse,
  type CompactSuperAdminOverviewResponse,
} from './src/utils/billingCompact.ts';
import type {
  BillingCycle,
  BillingRequestStatus,
  PaymentMethod,
  PlanId,
} from './src/types/billing.ts';

dotenv.config();

const PORT = 3000;
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 90; // 90 days persistent login session
const SESSION_COOKIE_NAME = 'edunex_sid';
const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 90;
const RUNTIME_DEPLOY_ID =
  process.env.EDUNEX_RUNTIME_DEPLOY_ID ||
  process.env.VERCEL_DEPLOYMENT_ID ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  'dev-local';
const RUNTIME_DEPLOY_TIME =
  process.env.EDUNEX_RUNTIME_DEPLOY_TIME ||
  process.env.VERCEL_DEPLOYMENT_CREATED_AT ||
  new Date().toISOString();

if (process.env.NODE_ENV !== 'production') {
  process.env.EDUNEX_RUNTIME_DEPLOY_ID = RUNTIME_DEPLOY_ID;
  process.env.EDUNEX_RUNTIME_DEPLOY_TIME = RUNTIME_DEPLOY_TIME;
}

interface BuildVersionMeta {
  deploymentId: string;
  deployedAt: string;
  commitSha?: string;
  env?: string;
}

let cachedBuildMeta: BuildVersionMeta | null | undefined;
let cachedVercelDeployTime: { id: string; deployedAt: string } | null = null;

function readStaticBuildMeta(): BuildVersionMeta | null {
  if (process.env.NODE_ENV !== 'production') {
    return null;
  }
  if (cachedBuildMeta !== undefined) {
    return cachedBuildMeta;
  }
  const candidates = [
    path.resolve(process.cwd(), 'dist', 'version.json'),
    path.resolve(process.cwd(), 'version.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as Partial<BuildVersionMeta>;
        if (parsed && (parsed.deploymentId || parsed.deployedAt)) {
          cachedBuildMeta = {
            deploymentId: String(parsed.deploymentId || ''),
            deployedAt: String(parsed.deployedAt || ''),
            commitSha: parsed.commitSha ? String(parsed.commitSha) : '',
            env: parsed.env ? String(parsed.env) : '',
          };
          return cachedBuildMeta;
        }
      }
    } catch {
      // Try next candidate
    }
  }
  cachedBuildMeta = null;
  return null;
}

async function resolveVercelDeploymentTime(deploymentId: string): Promise<string | null> {
  const token = process.env.VERCEL_TOKEN;
  if (!token || !deploymentId || deploymentId === 'dev-local' || deploymentId.startsWith('build-')) {
    return null;
  }
  if (cachedVercelDeployTime?.id === deploymentId) {
    return cachedVercelDeployTime.deployedAt;
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`https://api.vercel.com/v13/deployments/${encodeURIComponent(deploymentId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) return null;
    const data = (await res.json()) as { createdAt?: number };
    if (typeof data.createdAt === 'number' && Number.isFinite(data.createdAt)) {
      const iso = new Date(data.createdAt).toISOString();
      cachedVercelDeployTime = { id: deploymentId, deployedAt: iso };
      return iso;
    }
  } catch {
    // Fall back to static build timestamp when Vercel API is unavailable
  }
  return null;
}

async function resolveVersionPayload() {
  const buildMeta = readStaticBuildMeta();
  const vercelDeploymentId = process.env.VERCEL_DEPLOYMENT_ID || '';
  const deploymentId =
    vercelDeploymentId ||
    buildMeta?.deploymentId ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    RUNTIME_DEPLOY_ID;
  const vercelApiTime = vercelDeploymentId ? await resolveVercelDeploymentTime(vercelDeploymentId) : null;
  const deployedAt =
    vercelApiTime ||
    process.env.VERCEL_DEPLOYMENT_CREATED_AT ||
    buildMeta?.deployedAt ||
    (process.env.NODE_ENV !== 'production' ? RUNTIME_DEPLOY_TIME : '');
  return {
    deploymentId,
    deployedAt,
    commitSha: (process.env.VERCEL_GIT_COMMIT_SHA || buildMeta?.commitSha || '').slice(0, 12),
    env: process.env.VERCEL_ENV || buildMeta?.env || process.env.NODE_ENV || 'development',
    source: vercelApiTime ? 'vercel' : buildMeta ? 'build' : 'runtime',
  };
}

function readFirebaseConfigApiKey(): string {
  const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  try {
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
      if (typeof cfg.apiKey === 'string' && cfg.apiKey.trim()) {
        return cfg.apiKey.trim();
      }
    }
  } catch {
    // Ignore config read issues
  }
  return '';
}

function deriveFallbackSessionSecret(): string {
  const r2Token = (process.env.R2_SYNC_TOKEN || '').trim();
  if (r2Token.length >= 16) {
    return crypto
      .createHmac('sha256', r2Token)
      .update('edunex-session-key-v2')
      .digest('hex');
  }
  if (process.env.NODE_ENV === 'production') {
    console.warn(
      '[security] SESSION_SECRET is not set. Using an ephemeral runtime secret; sessions will reset on restart. Set SESSION_SECRET (32+ chars) in production.'
    );
  }
  return crypto.randomBytes(32).toString('hex');
}

function resolveSessionSecrets(): { primary: string; verifyKeys: string[] } {
  const primary =
    process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
      ? process.env.SESSION_SECRET
      : deriveFallbackSessionSecret();

  const keys = new Set<string>([primary]);
  const legacyPaths = [
    path.resolve(process.cwd(), 'data', '.session_secret'),
    '/tmp/campus-data/.session_secret',
  ];
  for (const filePath of legacyPaths) {
    try {
      if (fs.existsSync(filePath)) {
        const existing = fs.readFileSync(filePath, 'utf8').trim();
        if (existing.length >= 32) {
          keys.add(existing);
        }
      }
    } catch {
      // Ignore unreadable legacy file
    }
  }
  return { primary, verifyKeys: Array.from(keys) };
}

const { primary: SESSION_SECRET, verifyKeys: VERIFY_SESSION_SECRETS } = resolveSessionSecrets();

interface TokenPayload {
  uid: string;
  instituteId: string;
  role: UserRole;
  tv?: number;
  ownerScope?: boolean;
  googleVerified?: boolean;
  email?: string;
  displayName?: string;
  photoUrl?: string;
  exp: number;
}

const OWNER_SHELL_INSTITUTE: Institute = {
  id: PLATFORM_OWNER_INSTITUTE_ID,
  name: 'EduNex Platform Owner',
  instituteType: 'Platform',
  code: 'OWNER',
  tagline: 'Global Institutes, Billing & Analytics Console',
  address: '',
  phone: '',
  email: '',
  academicYear: '',
  createdAt: new Date(0).toISOString(),
};

function buildOwnerStoredUser(params: {
  uid: string;
  email: string;
  displayName?: string;
  photoUrl?: string;
}): StoredUser {
  const email = params.email.trim().toLowerCase();
  const displayName =
    params.displayName?.trim() || email.split('@')[0] || 'Platform Owner';
  return {
    id: `owner_${params.uid.slice(0, 32)}`,
    instituteId: PLATFORM_OWNER_INSTITUTE_ID,
    displayName,
    title: 'Platform Owner',
    email,
    role: 'admin',
    linkedStudentIds: [],
    avatarUrl: sanitizeSafeMediaUrl(params.photoUrl),
    passwordHash: '',
    firebaseUid: params.uid,
    createdAt: new Date(0).toISOString(),
  };
}

interface SelectionTokenPayload {
  kind: 'institute-select';
  choices: Array<{ userId: string; instituteId: string }>;
  googleVerified?: boolean;
  email?: string;
  exp: number;
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
  authTokenPayload?: TokenPayload;
}

function signToken(payload: TokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function issueSessionToken(
  user: StoredUser,
  options?: boolean | { ownerScope?: boolean; googleVerified?: boolean; verifiedEmail?: string },
): string {
  const ownerScope = typeof options === 'boolean' ? options : Boolean(options?.ownerScope);
  const googleVerified =
    typeof options === 'boolean' ? options : Boolean(options?.googleVerified);
  const verifiedEmail =
    typeof options === 'object' && options?.verifiedEmail ? options.verifiedEmail : user.email;
  return signToken({
    uid: user.id,
    instituteId: user.instituteId,
    role: user.role,
    tv: user.tokenVersion ?? 0,
    ...(googleVerified ? { googleVerified: true, email: verifiedEmail } : {}),
    ...(ownerScope
      ? {
          ownerScope: true,
          googleVerified: true,
          email: verifiedEmail,
          displayName: user.displayName,
          photoUrl: user.avatarUrl,
        }
      : {}),
    exp: Date.now() + SESSION_TTL_MS,
  });
}

function isVerifiedSuperAdminRequest(
  user: StoredUser | undefined,
  payload: TokenPayload | undefined,
): boolean {
  if (!user || !payload?.googleVerified) return false;
  return isSuperAdminEmail(payload.email || user.email);
}

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_SECTION_ID_RE = /^[a-zA-Z0-9._-]{1,80}$/;

function matchesAnySecret(encoded: string, sig: string): boolean {
  const a = Buffer.from(sig);
  for (const secret of VERIFY_SESSION_SECRETS) {
    const expectedSig = crypto.createHmac('sha256', secret).update(encoded).digest('base64url');
    const b = Buffer.from(expectedSig);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!matchesAnySecret(encoded, sig)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!decoded || typeof decoded.uid !== 'string' || typeof decoded.exp !== 'number') return null;
    if (Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

function signSelectionToken(
  choices: Array<{ userId: string; instituteId: string }>,
  options?: { googleVerified?: boolean; email?: string },
): string {
  const payload: SelectionTokenPayload = {
    kind: 'institute-select',
    choices,
    ...(options?.googleVerified ? { googleVerified: true, email: options.email } : {}),
    exp: Date.now() + 1000 * 60 * 5,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySelectionToken(token: string): SelectionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!matchesAnySecret(encoded, sig)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SelectionTokenPayload;
    if (
      !decoded ||
      decoded.kind !== 'institute-select' ||
      !Array.isArray(decoded.choices) ||
      typeof decoded.exp !== 'number'
    ) {
      return null;
    }
    if (Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!name) continue;
    try {
      out[name] = decodeURIComponent(val);
    } catch {
      out[name] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  const protoHeader = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || protoHeader.includes('https');
}

function setSessionCookie(req: Request, res: Response, token: string): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_COOKIE_MAX_AGE_SECONDS}`,
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req: Request, res: Response): void {
  const secure = isHttpsRequest(req);
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    ...(secure ? ['Secure'] : []),
  ];
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function mapMutationToShard(type: PendingSyncMutation['type']): CoreShardName {
  switch (type) {
    case 'UPSERT_ATTENDANCE':
    case 'UPSERT_BATCH_ATTENDANCE':
    case 'UPSERT_TEACHER_ATTENDANCE':
    case 'SUBMIT_LEAVE_REQUEST':
    case 'REVIEW_LEAVE_REQUEST':
      return 'attendance';
    case 'UPSERT_GRADE':
    case 'UPSERT_BATCH_GRADES':
    case 'DELETE_GRADE':
    case 'UPSERT_CLASS_TEST':
    case 'DELETE_CLASS_TEST':
    case 'MARK_CLASS_TEST_SEEN':
    case 'UPSERT_HOMEWORK':
    case 'TOGGLE_HOMEWORK_SUBMISSION':
    case 'MARK_HOMEWORK_SEEN':
      return 'grades';
    case 'UPSERT_FEE':
    case 'RECORD_FEE_PAYMENT':
    case 'REVOKE_FEE':
    case 'DELETE_FEE':
    case 'GENERATE_MONTHLY_FEES':
    case 'ISSUE_FAMILY_FEES':
    case 'RECORD_FAMILY_FEE_PAYMENT':
    case 'UPSERT_PAYROLL':
      return 'finance';
    case 'UPSERT_CALENDAR_EVENT':
    case 'DELETE_CALENDAR_EVENT':
    case 'CREATE_ANNOUNCEMENT':
      return 'notices';
    default:
      return 'roster';
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] || '';
  const token = bearerToken || cookieToken;
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  try {
    if (
      payload.ownerScope &&
      payload.instituteId === PLATFORM_OWNER_INSTITUTE_ID &&
      payload.role === 'admin' &&
      isSuperAdminEmail(payload.email)
    ) {
      req.authUser = buildOwnerStoredUser({
        uid: payload.uid.replace(/^owner_/, ''),
        email: payload.email!,
        displayName: payload.displayName,
        photoUrl: payload.photoUrl,
      });
      req.authTokenPayload = payload;
      next();
      return;
    }
    const user = await findInstituteUserById(payload.instituteId, payload.uid);
    if (
      user &&
      (payload.tv ?? 0) === (user.tokenVersion ?? 0) &&
      payload.role === user.role
    ) {
      if (user.role !== 'admin') {
        const snap = await loadInstituteSnapshot(user.instituteId);
        const allowed = snap
          ? isAccountLoginEnabled(user, {
              students: snap.bucket.students,
              teachers: snap.bucket.teachers,
            })
          : false;
        if (!allowed) {
          clearSessionCookie(req, res);
          res.status(403).json({
            error: getLoginDisabledMessage(user.role),
            code: 'PORTAL_LOGIN_DISABLED',
          });
          return;
        }
      }
      req.authUser = user;
      req.authTokenPayload = payload;
      next();
      return;
    }
    res.status(401).json({ error: 'User session no longer valid' });
  } catch (err) {
    console.error('[auth] Failed to validate user session:', err);
    res.status(500).json({ error: 'Unable to validate user session. Please try again.' });
  }
}

async function requireSuperAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  await requireAuth(req, res, () => {
    if (!isVerifiedSuperAdminRequest(req.authUser, req.authTokenPayload)) {
      res.status(403).json({
        error: 'Verified Google Owner / Super Admin sign-in is required.',
      });
      return;
    }
    next();
  });
}

interface RateBucket {
  count: number;
  resetAt: number;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function createRateLimiter(options: {
  windowMs: number;
  max: number;
  message: string;
  keyFn?: (req: AuthedRequest) => string;
  maxEntries?: number;
}) {
  const buckets = new Map<string, RateBucket>();
  const maxEntries = options.maxEntries ?? 10_000;
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const now = Date.now();
    if (buckets.size >= 2000) {
      for (const [k, v] of buckets) {
        if (v.resetAt <= now) buckets.delete(k);
      }
    }
    const key = options.keyFn ? options.keyFn(req) : getClientIp(req);
    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      if (!existing && buckets.size >= maxEntries) {
        const overflow = buckets.size - maxEntries + 1;
        let removed = 0;
        for (const k of buckets.keys()) {
          buckets.delete(k);
          removed += 1;
          if (removed >= overflow) break;
        }
      }
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }
    if (existing.count >= options.max) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: options.message });
      return;
    }
    existing.count += 1;
    next();
  };
}

export function createApiApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Baseline security headers (omit X-Frame-Options to preserve preview embedding)
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    }
    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    if (process.env.NODE_ENV === 'production' && isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (
      req.path.startsWith('/api/institute') ||
      req.path.startsWith('/api/auth') ||
      req.path.startsWith('/api/billing') ||
      req.path.startsWith('/api/super-admin') ||
      req.path.startsWith('/api/antibot') ||
      req.path === '/api/attendance'
    ) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  // Cross-site request forgery guard on state-changing /api requests
  app.use('/api', (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const originHeader = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    const secFetchSite =
      typeof req.headers['sec-fetch-site'] === 'string'
        ? req.headers['sec-fetch-site'].trim().toLowerCase()
        : '';
    const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
    const hasBearerToken = authHeader.startsWith('Bearer ') && authHeader.length > 7;

    if (secFetchSite === 'cross-site' && !hasBearerToken) {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return;
    }

    if (originHeader) {
      let originHost = '';
      try {
        originHost = new URL(originHeader).host.toLowerCase();
      } catch {
        res.status(403).json({ error: 'Invalid request origin.' });
        return;
      }
      const allowedHosts = new Set<string>();
      const xfHost = req.headers['x-forwarded-host'];
      if (typeof xfHost === 'string') {
        for (const h of xfHost.split(',')) {
          if (h.trim()) allowedHosts.add(h.trim().toLowerCase());
        }
      }
      if (typeof req.headers.host === 'string' && req.headers.host.trim()) {
        allowedHosts.add(req.headers.host.trim().toLowerCase());
      }
      if (allowedHosts.size > 0 && !allowedHosts.has(originHost)) {
        res.status(403).json({ error: 'Cross-origin request rejected.' });
        return;
      }
    }
    next();
  });

  const loginLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: 'Too many sign-in attempts. Please wait a few minutes and try again.',
  });
  const registerLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many institute registration attempts. Please try again later.',
  });
  const googleAuthLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 25,
    message: 'Too many Google sign-in attempts. Please wait a moment and try again.',
  });
  const passwordChangeLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: 'Too many password update attempts. Please try again later.',
    keyFn: (req) => `pw:${req.authUser?.id || getClientIp(req)}`,
  });
  const adminResetLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 20,
    message: 'Too many password reset requests. Please wait a few minutes.',
    keyFn: (req) => `reset:${req.authUser?.id || getClientIp(req)}`,
  });
  const detectSheetLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 15,
    message: 'Scan rate limit reached. Please wait a few minutes before scanning more sheets.',
    keyFn: (req) => `scan:${req.authUser?.id || getClientIp(req)}`,
  });
  const testPushLimiter = createRateLimiter({
    windowMs: 5 * 60 * 1000,
    max: 12,
    message: 'Too many test notifications sent. Please wait a few minutes.',
    keyFn: (req) => `push-test:${req.authUser?.id || getClientIp(req)}`,
  });
  const publicEsheetLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 25,
    message: 'Download limit reached for now. Please wait a few minutes and try again.',
    keyFn: (req) => `public-esheet:${getClientIp(req)}`,
  });
  const publicEsheetPreviewLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 150,
    message: 'Preview refresh limit reached for now. Please wait a few minutes and try again.',
    keyFn: (req) => `public-esheet-preview:${getClientIp(req)}`,
  });
  const registerOtpSendLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 12,
    message: 'Too many signup OTP requests. Please wait a few minutes before requesting another code.',
    keyFn: (req) => `reg-otp-send:${getClientIp(req)}`,
  });
  const registerOtpVerifyLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 25,
    message: 'Too many signup OTP verification attempts. Please wait a few minutes and try again.',
    keyFn: (req) => `reg-otp-verify:${getClientIp(req)}`,
  });
  const forgotPasswordSendLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 12,
    message: 'Too many password reset OTP requests. Please wait a few minutes before trying again.',
    keyFn: (req) => `forgot-send:${getClientIp(req)}`,
  });
  const forgotPasswordVerifyLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 25,
    message: 'Too many password reset verification attempts. Please wait a few minutes and try again.',
    keyFn: (req) => `forgot-verify:${getClientIp(req)}`,
  });
  const forgotPasswordResetLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 15,
    message: 'Too many password reset attempts. Please wait a few minutes and try again.',
    keyFn: (req) => `forgot-reset:${getClientIp(req)}`,
  });
  const healthLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many health checks. Please slow down.',
    keyFn: (req) => `health:${getClientIp(req)}`,
  });
  const publicInstitutesLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many directory requests. Please wait a moment and try again.',
    keyFn: (req) => `pub-inst:${getClientIp(req)}`,
  });
  const billingCatalogLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 90,
    message: 'Too many pricing catalog requests. Please wait a moment and try again.',
    keyFn: (req) => `bill-cat:${getClientIp(req)}`,
  });
  const billingRequestLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 12,
    message: 'Too many payment submissions. Please wait a few minutes before trying again.',
    keyFn: (req) => `bill-req:${(req as AuthedRequest).authUser?.id || getClientIp(req)}`,
  });
  const storageUploadLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 40,
    message: 'Too many file uploads. Please wait a few minutes before uploading again.',
    keyFn: (req) => `upload:${(req as AuthedRequest).authUser?.id || getClientIp(req)}`,
  });
  const antibotChallengeLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 40,
    message: 'Too many verification token requests. Please wait a moment.',
    keyFn: (req) => `ab-ch:${getClientIp(req)}`,
  });
  const otpChallengeStore: OtpChallengeStore = {
    get: getOtpChallengeRecord,
    set: saveOtpChallengeRecord,
    delete: deleteOtpChallengeRecord,
  };

  async function enforceAntiBot(
    req: express.Request,
    res: Response,
    action: AntiBotAction,
  ): Promise<boolean> {
    const check = await verifyAntiBotRequest({
      action,
      body: (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>,
      userAgent: req.headers['user-agent'],
      remoteIp: getClientIp(req),
      secrets: VERIFY_SESSION_SECRETS,
    });
    if (!check.ok) {
      res.status(check.status).json({ error: check.error, code: check.code });
      return false;
    }
    return true;
  }

  const defaultJsonParser = express.json({ limit: '2mb' });
  app.use((req, res, next) => {
    const normalizedPath = req.path.replace(/\/+$/, '');
    if (
      normalizedPath === '/api/marks/detect-sheet' ||
      normalizedPath.startsWith('/api/esheet/') ||
      normalizedPath === '/api/webhooks/resend' ||
      normalizedPath === '/api/payments/waflow-callback'
    ) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  });

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: getR2Config().maxFileSizeBytes },
  });

  app.get('/api/antibot/challenge', antibotChallengeLimiter, (req, res) => {
    const rawAction = String(req.query.action || 'login').trim();
    if (!isValidAntiBotAction(rawAction)) {
      res.status(400).json({ error: 'Invalid anti-bot action.' });
      return;
    }
    const token = createAntiBotChallengeToken({
      action: rawAction,
      secret: SESSION_SECRET,
    });
    res.json({
      token,
      ...getAntiBotPublicConfig(),
    });
  });

  app.get('/api/version', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.setHeader('Surrogate-Control', 'no-store');
    const info = await resolveVersionPayload();
    res.json(info);
  });

  app.get('/api/health', healthLimiter, async (_req, res) => {
    const status = await getCloudStorageStatus();
    res.json({
      ok: true,
      r2Configured: status.r2Configured,
      r2Reachable: status.r2Reachable,
      r2Mode: status.r2Reachable ? 'r2-worker' : status.r2Configured ? 'r2-error' : 'local-fallback',
      persistenceMode: status.persistenceMode,
      firestoreReachable: status.firestoreReachable,
      iamGrantPending: status.iamGrantPending,
    });
  });

  // Public institute directory (rate-limited, capped query, names & join codes only, zero PII)
  app.get('/api/auth/institutes', publicInstitutesLimiter, async (_req, res) => {
    const list = await listPublicInstitutes(25);
    res.json({
      institutes: list.map((b) => ({
        id: b.institute.id,
        name: b.institute.name,
        instituteType: b.institute.instituteType || 'School',
        code: b.institute.code,
        tagline: b.institute.tagline,
        academicYear: b.institute.academicYear,
        logoUrl: b.institute.logoUrl,
        studentCount: b.counts?.students ?? 0,
      })),
    });
  });

  async function verifyFirebaseIdToken(idToken: string): Promise<{
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    photoUrl: string;
  } | null> {
    const apiKey =
      (process.env.FIREBASE_WEB_API_KEY || '').trim() ||
      (process.env.VITE_FIREBASE_API_KEY || '').trim() ||
      readFirebaseConfigApiKey();
    if (!apiKey) return null;
    try {
      const verifyRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        }
      );
      if (!verifyRes.ok) return null;
      const verifyData = (await verifyRes.json()) as {
        users?: Array<{
          localId?: string;
          email?: string;
          emailVerified?: boolean;
          displayName?: string;
          photoUrl?: string;
        }>;
      };
      const fbUser = verifyData.users?.[0];
      if (!fbUser?.localId || !fbUser.email) return null;
      return {
        uid: fbUser.localId,
        email: fbUser.email.trim().toLowerCase(),
        emailVerified: Boolean(fbUser.emailVerified),
        displayName: (fbUser.displayName || '').trim(),
        photoUrl: (fbUser.photoUrl || '').trim(),
      };
    } catch {
      return null;
    }
  }

  // Campus Registration Email OTP: Step 1 — send 6-digit verification code via Resend
  app.post('/api/auth/register-otp/send', registerOtpSendLimiter, async (req, res) => {
    if (!(await enforceAntiBot(req, res, 'register_otp'))) return;
    const email = normalizeEmail(req.body?.email);
    const recipientName =
      typeof req.body?.adminName === 'string' ? req.body.adminName.trim().slice(0, 80) : undefined;
    const instituteName =
      typeof req.body?.instituteName === 'string'
        ? req.body.instituteName.trim().slice(0, 80)
        : undefined;

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    if (isSuperAdminEmail(email)) {
      res.status(403).json({
        error: 'Reserved owner email addresses require verified Google Sign-In.',
      });
      return;
    }

    if (!getResendConfig().configured) {
      res.status(503).json({
        error:
          'Email OTP verification is not configured yet. Please verify with Google or add RESEND_API_KEY in your server environment variables.',
        code: 'RESEND_NOT_CONFIGURED',
      });
      return;
    }

    const prepared = await prepareAdminOtpChallenge({
      email,
      secret: SESSION_SECRET,
      store: otpChallengeStore,
      scope: 'register',
    });
    if (!prepared.ok) {
      res.status(prepared.status).json({
        error: prepared.error,
        ...(prepared.retryAfterSeconds ? { retryAfterSeconds: prepared.retryAfterSeconds } : {}),
      });
      return;
    }

    const mail = buildRegistrationOtpEmail({
      otp: prepared.code,
      recipientName,
      instituteName,
      expiresMinutes: Math.round(ADMIN_OTP_TTL_MS / 60_000),
    });

    const delivery = await sendEmailViaResend({
      to: email,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
    if (!delivery.ok) {
      await otpChallengeStore.delete(prepared.challengeId);
      res.status(delivery.status).json({ error: delivery.error });
      return;
    }

    res.json({
      ok: true,
      maskedEmail: maskEmail(email),
      expiresInSeconds: prepared.expiresInSeconds,
      cooldownSeconds: prepared.cooldownSeconds,
      message: `A 6-digit verification code has been sent to ${maskEmail(email)}.`,
    });
  });

  // Campus Registration Email OTP: Step 2 — verify code and issue short-lived verification token
  app.post('/api/auth/register-otp/verify', registerOtpVerifyLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = String(req.body?.code || '').trim();
    if (!isValidEmail(email) || !isValidOtpCode(code)) {
      res.status(400).json({ error: 'Enter your email address and the 6-digit verification code.' });
      return;
    }

    if (isSuperAdminEmail(email)) {
      res.status(403).json({
        error: 'Reserved owner email addresses require verified Google Sign-In.',
      });
      return;
    }

    const verification = await verifyAdminOtpChallenge({
      email,
      code,
      secret: SESSION_SECRET,
      store: otpChallengeStore,
      scope: 'register',
    });
    if (!verification.ok) {
      res.status(verification.status).json({
        error: verification.error,
        ...(typeof verification.remainingAttempts === 'number'
          ? { remainingAttempts: verification.remainingAttempts }
          : {}),
      });
      return;
    }

    const conflict = await lookupCampusRegistrationConflict({ email });
    if (conflict.emailExists) {
      res.status(409).json({
        error: 'Email is already exist. Please login or reset password.',
        code: 'EMAIL_ALREADY_EXISTS',
        emailExists: true,
      });
      return;
    }

    const emailVerificationToken = signEmailVerificationToken({
      email,
      secret: SESSION_SECRET,
      ttlMs: REGISTER_EMAIL_VERIFICATION_TTL_MS,
    });
    res.json({
      ok: true,
      verifiedEmail: email,
      emailVerificationToken,
      expiresInSeconds: Math.round(REGISTER_EMAIL_VERIFICATION_TTL_MS / 1000),
    });
  });

  // Register a brand-new school / academy / institute + founding Principal / Admin
  app.post('/api/auth/register-institute', registerLimiter, async (req, res) => {
    if (!(await enforceAntiBot(req, res, 'register'))) return;
    const {
      instituteName,
      instituteType,
      instituteCode,
      academicYear,
      adminName,
      adminTitle,
      email,
      phone,
      password,
      firebaseIdToken,
      emailVerificationToken,
      emailOtpCode,
    } = req.body || {};

    let verifiedGoogle: Awaited<ReturnType<typeof verifyFirebaseIdToken>> = null;
    if (typeof firebaseIdToken === 'string' && firebaseIdToken.trim()) {
      verifiedGoogle = await verifyFirebaseIdToken(firebaseIdToken.trim());
      if (!verifiedGoogle) {
        res.status(401).json({
          error: 'Invalid or expired Google sign-in token. Please sign in with Google again.',
        });
        return;
      }
    }

    const resolvedEmail = verifiedGoogle
      ? normalizeEmail(verifiedGoogle.email)
      : normalizeEmail(email);
    const resolvedPhone = typeof phone === 'string' ? phone.trim().slice(0, 40) : '';

    if (
      typeof instituteName !== 'string' ||
      instituteName.trim().length < 2 ||
      typeof adminName !== 'string' ||
      adminName.trim().length < 2 ||
      !isValidEmail(resolvedEmail) ||
      !resolvedPhone ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      res.status(400).json({
        error:
          'Provide institute name, admin name, phone number, a valid required email address, and password (min 6 chars).',
      });
      return;
    }

    const isGoogleEmailVerified = Boolean(
      verifiedGoogle?.emailVerified && normalizeEmail(verifiedGoogle.email) === resolvedEmail,
    );

    if (isSuperAdminEmail(resolvedEmail) && !isGoogleEmailVerified) {
      res.status(403).json({
        error: 'Reserved owner email addresses require verified Google Sign-In.',
      });
      return;
    }

    if (!isGoogleEmailVerified) {
      const tokenCheck = verifyEmailVerificationToken({
        token: emailVerificationToken,
        expectedEmail: resolvedEmail,
        secrets: VERIFY_SESSION_SECRETS,
      });
      if (!tokenCheck.ok) {
        const directOtp = typeof emailOtpCode === 'string' ? emailOtpCode.trim() : '';
        if (directOtp && isValidOtpCode(directOtp)) {
          const otpCheck = await verifyAdminOtpChallenge({
            email: resolvedEmail,
            code: directOtp,
            secret: SESSION_SECRET,
            store: otpChallengeStore,
            scope: 'register',
          });
          if (!otpCheck.ok) {
            res.status(otpCheck.status).json({
              error: otpCheck.error,
              code: 'EMAIL_VERIFICATION_REQUIRED',
            });
            return;
          }
        } else {
          res.status(403).json({
            error:
              tokenCheck.error === 'Email verification expired. Please request and verify a new OTP.'
                ? tokenCheck.error
                : 'Email verification is required to create a campus account. Please verify your email with the 6-digit OTP or Google Sign-In.',
            code: 'EMAIL_VERIFICATION_REQUIRED',
          });
          return;
        }
      }
    }

    const campusConflict = await lookupCampusRegistrationConflict({
      email: resolvedEmail,
      phone: resolvedPhone,
    });
    if (campusConflict.emailExists) {
      res.status(409).json({
        error: 'Email is already exist. Please login or reset password.',
        code: 'EMAIL_ALREADY_EXISTS',
      });
      return;
    }
    if (campusConflict.phoneExists) {
      res.status(409).json({
        error: 'A campus account with this phone number already exists. Please login or reset password.',
        code: 'PHONE_ALREADY_EXISTS',
      });
      return;
    }

    const code = (
      typeof instituteCode === 'string' && instituteCode.trim()
        ? instituteCode.trim().toUpperCase()
        : `${instituteName.trim().slice(0, 4).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`
    ).replace(/[^A-Z0-9-]/g, '');

    if (await isInstituteCodeTaken(code)) {
      res.status(409).json({ error: `Institute code ${code} already exists.` });
      return;
    }

    const nowIso = new Date().toISOString();
    const billingCfg = await getPlatformBillingConfig();
    const trialEndsAt = addDaysIso(nowIso, billingCfg.trialDays, Date.parse(nowIso));
    const instituteId = `inst-${Date.now()}`;
    const newInstitute: Institute = {
      id: instituteId,
      name: instituteName.trim().slice(0, 80),
      instituteType:
        typeof instituteType === 'string' && instituteType.trim()
          ? instituteType.trim().slice(0, 40)
          : 'School',
      code,
      tagline: 'One Platform. Every Institution.',
      address: 'Campus Main Building',
      phone: resolvedPhone,
      email: resolvedEmail,
      academicYear:
        typeof academicYear === 'string' && academicYear.trim()
          ? academicYear.trim()
          : '2026–2027',
      logoUrl: '/edunex-logo.png',
      portalLoginAccess: { ...DEFAULT_PORTAL_LOGIN_ACCESS },
      createdAt: nowIso,
      subscription: {
        planId: 'free',
        studentLimit: billingCfg.freeStudentLimit,
        expiresAt: trialEndsAt,
        proDesignExpiresAt: null,
        smsCredits: 0,
        aiScanCredits: 0,
        totalSmsCreditsIssued: 0,
        totalAiScanCreditsIssued: 0,
        updatedAt: nowIso,
        updatedBy: 'trial_start',
      },
    };

    const userId = `usr-${Date.now()}`;
    const newUser: StoredUser = {
      id: userId,
      instituteId,
      displayName: adminName.trim().slice(0, 80),
      title:
        typeof adminTitle === 'string' && adminTitle.trim()
          ? adminTitle.trim().slice(0, 40)
          : 'Principal',
      email: resolvedEmail,
      phone: resolvedPhone,
      passwordHash: hashPassword(password),
      role: 'admin',
      linkedStudentIds: [],
      ...(sanitizeSafeMediaUrl(verifiedGoogle?.photoUrl)
        ? { avatarUrl: sanitizeSafeMediaUrl(verifiedGoogle?.photoUrl) }
        : {}),
      ...(verifiedGoogle?.uid ? { firebaseUid: verifiedGoogle.uid } : {}),
      mustChangePassword: false,
      createdAt: nowIso,
    };

    await createInstituteSnapshot({
      institute: newInstitute,
      adminUser: newUser,
    });

    const token = issueSessionToken(newUser, {
      googleVerified: Boolean(verifiedGoogle?.emailVerified && verifiedGoogle.email === resolvedEmail),
    });
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: toSessionUser(newUser),
      institute: newInstitute,
      isSuperAdmin: Boolean(
        verifiedGoogle?.emailVerified &&
          verifiedGoogle.email === resolvedEmail &&
          isSuperAdminEmail(resolvedEmail),
      ),
    });
  });

  // Self-registration for students, teachers, and parents is disabled
  app.post('/api/auth/register-user', (_req, res) => {
    res.status(403).json({
      error:
        'Self-registration is disabled. Students, teachers, and parents must be created by an Administrator or Principal and sign in with their phone number and temporary password.',
    });
  });

  // O(1) Email or Phone + Password login
  app.post('/api/auth/login', loginLimiter, async (req, res) => {
    if (!(await enforceAntiBot(req, res, 'login'))) return;
    const { instituteId, identifier, email, password, role } = req.body || {};
    const rawIdentifier = String(identifier ?? email ?? '').trim();
    if (!rawIdentifier || typeof password !== 'string' || !password) {
      res.status(400).json({ error: 'Registered email or phone number and password are required.' });
      return;
    }
    const isEmailIdentifier = rawIdentifier.includes('@');
    const phoneDigits = rawIdentifier.replace(/\D/g, '');
    if (isEmailIdentifier ? !isValidEmail(rawIdentifier) : !phoneDigits) {
      res.status(400).json({
        error: 'Please enter a valid registered email address or phone number.',
      });
      return;
    }

    const scopeByInstitute =
      typeof instituteId === 'string' && instituteId.trim() && instituteId !== 'all';
    const scopeByRole =
      typeof role === 'string' && ['admin', 'teacher', 'parent', 'student'].includes(role)
        ? (role as UserRole)
        : null;

    const candidates = isEmailIdentifier
      ? await lookupAuthAccountsByEmail(rawIdentifier)
      : await lookupAuthAccountsByIdentifier(rawIdentifier);
    const matchedUsers = candidates.filter((u) => {
      if (scopeByRole && u.role !== scopeByRole) return false;
      if (scopeByInstitute && u.instituteId !== instituteId) return false;
      return verifyPassword(password, u.passwordHash);
    });

    if (matchedUsers.length === 0) {
      res.status(401).json({
        error: scopeByRole
          ? `Invalid credentials for the ${scopeByRole} portal. Verify your email or phone number, password, and selected role.`
          : 'Invalid email, phone number, or password. Check your temporary password format if signing in for the first time.',
      });
      return;
    }

    const uniqueChoices: Array<{ user: StoredUser; institute: Institute }> = [];
    const seenInst = new Set<string>();
    for (const u of matchedUsers) {
      if (seenInst.has(u.instituteId)) continue;
      const inst = await getInstituteMetaOnly(u.instituteId);
      if (inst) {
        seenInst.add(u.instituteId);
        uniqueChoices.push({ user: u, institute: inst });
      }
    }

    if (uniqueChoices.length === 0) {
      res.status(404).json({ error: 'Institute workspace not found.' });
      return;
    }

    const enabledChoices: Array<{ user: StoredUser; institute: Institute }> = [];
    for (const choice of uniqueChoices) {
      if (choice.user.role === 'admin') {
        enabledChoices.push(choice);
        continue;
      }
      const snap = await loadInstituteSnapshot(choice.institute.id);
      if (
        snap &&
        isAccountLoginEnabled(choice.user, {
          students: snap.bucket.students,
          teachers: snap.bucket.teachers,
        })
      ) {
        enabledChoices.push(choice);
      }
    }
    if (enabledChoices.length === 0) {
      const blockedRole = uniqueChoices[0].user.role;
      res.status(403).json({
        error: getLoginDisabledMessage(blockedRole),
        code: 'PORTAL_LOGIN_DISABLED',
      });
      return;
    }

    if (enabledChoices.length > 1 && !scopeByInstitute) {
      const selectionToken = signSelectionToken(
        enabledChoices.map((c) => ({ userId: c.user.id, instituteId: c.institute.id }))
      );
      res.json({
        requiresInstituteSelection: true,
        selectionToken,
        institutes: enabledChoices.map((c) => ({
          instituteId: c.institute.id,
          name: c.institute.name,
          instituteType: c.institute.instituteType || 'School',
          code: c.institute.code,
          academicYear: c.institute.academicYear,
          role: c.user.role,
          displayName: c.user.displayName,
        })),
      });
      return;
    }

    const chosen = enabledChoices[0];
    const token = issueSessionToken(chosen.user);
    setSessionCookie(req, res, token);
    const parentFamilyInstitutes =
      chosen.user.role === 'parent' ? await listParentFamilyInstitutes(chosen.user) : undefined;
    res.json({
      token,
      user: toSessionUser(chosen.user),
      institute: chosen.institute,
      ...(parentFamilyInstitutes ? { parentFamilyInstitutes } : {}),
    });
  });

  // Forgot Password: Step 1 — verify email exists and send 6-digit OTP via Resend
  app.post('/api/auth/forgot-password/send', forgotPasswordSendLimiter, async (req, res) => {
    if (!(await enforceAntiBot(req, res, 'forgot_password'))) return;
    const email = normalizeEmail(req.body?.email);
    const rawRole = req.body?.role;
    const scopeByRole =
      typeof rawRole === 'string' && ['admin', 'teacher', 'parent', 'student'].includes(rawRole)
        ? (rawRole as UserRole)
        : null;

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid registered email address.' });
      return;
    }

    const candidates = await lookupAuthAccountsByEmail(email);
    if (candidates.length === 0) {
      if (isSuperAdminEmail(email)) {
        res.status(403).json({
          error: 'Reserved owner email addresses require verified Google Sign-In.',
        });
        return;
      }
      res.status(404).json({
        error: 'Email does not exist. No account is registered with this email address.',
        code: 'EMAIL_NOT_FOUND',
      });
      return;
    }

    const matched = scopeByRole ? candidates.filter((u) => u.role === scopeByRole) : candidates;
    if (matched.length === 0) {
      res.status(404).json({
        error: `No ${scopeByRole} account found with this email address.`,
        code: 'EMAIL_NOT_FOUND',
      });
      return;
    }

    if (!getResendConfig().configured) {
      res.status(503).json({
        error:
          'Password reset via Email OTP is not configured yet. Add RESEND_API_KEY in your server environment variables.',
        code: 'RESEND_NOT_CONFIGURED',
      });
      return;
    }

    const prepared = await prepareAdminOtpChallenge({
      email,
      secret: SESSION_SECRET,
      store: otpChallengeStore,
      scope: 'forgot-password',
    });
    if (!prepared.ok) {
      res.status(prepared.status).json({
        error: prepared.error,
        ...(prepared.retryAfterSeconds ? { retryAfterSeconds: prepared.retryAfterSeconds } : {}),
      });
      return;
    }

    const primaryAccount = matched[0];
    const primaryInstitute = await getInstituteMetaOnly(primaryAccount.instituteId);
    const uniqueInstitutes = new Set(matched.map((u) => u.instituteId));
    const mail = buildForgotPasswordOtpEmail({
      otp: prepared.code,
      recipientName: primaryAccount.displayName,
      instituteName:
        uniqueInstitutes.size > 1
          ? `${primaryInstitute?.name || 'your campuses'} & linked institutes`
          : primaryInstitute?.name || 'EduNex',
      expiresMinutes: Math.round(ADMIN_OTP_TTL_MS / 60_000),
    });

    const delivery = await sendEmailViaResend({
      to: email,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
    });
    if (!delivery.ok) {
      await otpChallengeStore.delete(prepared.challengeId);
      res.status(delivery.status).json({ error: delivery.error });
      return;
    }

    res.json({
      ok: true,
      maskedEmail: maskEmail(email),
      expiresInSeconds: prepared.expiresInSeconds,
      cooldownSeconds: prepared.cooldownSeconds,
      message: `A 6-digit password reset code has been sent to ${maskEmail(email)}.`,
    });
  });

  // Forgot Password: Step 2 — verify 6-digit OTP and issue signed reset token
  app.post('/api/auth/forgot-password/verify', forgotPasswordVerifyLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const code = String(req.body?.code || '').trim();
    const rawRole = req.body?.role;
    const scopeByRole =
      typeof rawRole === 'string' && ['admin', 'teacher', 'parent', 'student'].includes(rawRole)
        ? (rawRole as UserRole)
        : null;

    if (!isValidEmail(email) || !isValidOtpCode(code)) {
      res.status(400).json({ error: 'Enter your email address and the 6-digit verification code.' });
      return;
    }

    const candidates = await lookupAuthAccountsByEmail(email);
    const matched = scopeByRole ? candidates.filter((u) => u.role === scopeByRole) : candidates;
    if (matched.length === 0) {
      res.status(404).json({
        error: scopeByRole
          ? `No ${scopeByRole} account found with this email address.`
          : 'Email does not exist. No account is registered with this email address.',
        code: 'EMAIL_NOT_FOUND',
      });
      return;
    }

    const verification = await verifyAdminOtpChallenge({
      email,
      code,
      secret: SESSION_SECRET,
      store: otpChallengeStore,
      scope: 'forgot-password',
    });
    if (!verification.ok) {
      res.status(verification.status).json({
        error: verification.error,
        ...(typeof verification.remainingAttempts === 'number'
          ? { remainingAttempts: verification.remainingAttempts }
          : {}),
      });
      return;
    }

    const resetToken = signPasswordResetToken({
      email,
      secret: SESSION_SECRET,
      ttlMs: FORGOT_PASSWORD_RESET_TTL_MS,
    });
    res.json({
      ok: true,
      verifiedEmail: email,
      resetToken,
      expiresInSeconds: Math.round(FORGOT_PASSWORD_RESET_TTL_MS / 1000),
    });
  });

  // Forgot Password: Step 3 — update password after OTP verification
  app.post('/api/auth/forgot-password/reset', forgotPasswordResetLimiter, async (req, res) => {
    const email = normalizeEmail(req.body?.email);
    const resetToken = req.body?.resetToken;
    const newPassword = req.body?.newPassword;
    const rawRole = req.body?.role;
    const scopeByRole =
      typeof rawRole === 'string' && ['admin', 'teacher', 'parent', 'student'].includes(rawRole)
        ? (rawRole as UserRole)
        : null;

    if (!isValidEmail(email)) {
      res.status(400).json({ error: 'Please enter a valid registered email address.' });
      return;
    }
    if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      return;
    }

    const tokenCheck = verifyPasswordResetToken({
      token: resetToken,
      expectedEmail: email,
      secrets: VERIFY_SESSION_SECRETS,
    });
    if (!tokenCheck.ok) {
      res.status(403).json({
        error: tokenCheck.error,
        code: 'RESET_VERIFICATION_REQUIRED',
      });
      return;
    }

    const candidates = await lookupAuthAccountsByEmail(email);
    const matched = scopeByRole ? candidates.filter((u) => u.role === scopeByRole) : candidates;
    if (matched.length === 0) {
      res.status(404).json({
        error: scopeByRole
          ? `No ${scopeByRole} account found with this email address.`
          : 'Email does not exist. No account is registered with this email address.',
        code: 'EMAIL_NOT_FOUND',
      });
      return;
    }

    const trimmedNew = newPassword.trim();
    const newHash = hashPassword(trimmedNew);
    const targetInstituteIds = Array.from(new Set(matched.map((u) => u.instituteId)));
    let updatedCount = 0;
    const updatedParentPhones = new Set<string>();

    for (const instId of targetInstituteIds) {
      await withInstituteLock(instId, async () => {
        const snap = await loadInstituteSnapshot(instId);
        if (!snap) return;
        const prevUsers = structuredClone(snap.users);
        let changed = false;
        let actorId = '';
        let actorSummary = '';

        for (const u of snap.users) {
          if (
            u.email &&
            normalizeEmail(u.email) === email &&
            (!scopeByRole || u.role === scopeByRole)
          ) {
            u.passwordHash = newHash;
            u.mustChangePassword = false;
            u.tokenVersion = (u.tokenVersion ?? 0) + 1;
            changed = true;
            updatedCount += 1;
            actorId = actorId || u.id;
            actorSummary = actorSummary || `${u.displayName} (${u.role})`;
            if (u.role === 'parent' && u.phone) {
              updatedParentPhones.add(u.phone);
            }
          }
        }

        if (changed) {
          await saveInstituteSnapshot({
            instituteId: instId,
            nextBucket: snap.bucket,
            prevUsers,
            nextUsers: snap.users,
            changedShards: ['accounts'],
            auditEvent: {
              action: 'PASSWORD_CHANGED',
              actorId,
              summary: `Password reset via verified email OTP for ${actorSummary}`,
            },
          });
        }
      });
    }

    // Keep linked parent institutes synced by phone if another campus lacked email on the parent record
    if (updatedParentPhones.size > 0) {
      const handledInstIds = new Set(targetInstituteIds);
      for (const phone of updatedParentPhones) {
        try {
          const linkedParents = (await lookupAuthAccountsByIdentifier(phone)).filter(
            (acc) => acc.role === 'parent' && acc.instituteId && !handledInstIds.has(acc.instituteId)
          );
          const extraInstIds = Array.from(new Set(linkedParents.map((a) => a.instituteId)));
          for (const otherInstId of extraInstIds) {
            handledInstIds.add(otherInstId);
            await withInstituteLock(otherInstId, async () => {
              const otherSnap = await loadInstituteSnapshot(otherInstId);
              if (!otherSnap) return;
              const prevOtherUsers = structuredClone(otherSnap.users);
              let updatedAny = false;
              for (const otherUser of otherSnap.users) {
                if (otherUser.role === 'parent' && otherUser.phone && phonesMatch(otherUser.phone, phone)) {
                  otherUser.passwordHash = newHash;
                  otherUser.mustChangePassword = false;
                  otherUser.tokenVersion = (otherUser.tokenVersion ?? 0) + 1;
                  updatedAny = true;
                }
              }
              if (updatedAny) {
                await saveInstituteSnapshot({
                  instituteId: otherInstId,
                  nextBucket: otherSnap.bucket,
                  prevUsers: prevOtherUsers,
                  nextUsers: otherSnap.users,
                  changedShards: ['accounts'],
                  auditEvent: {
                    action: 'PASSWORD_CHANGED',
                    actorId: 'forgot-password',
                    summary: 'Parent password reset synced across linked institute',
                  },
                });
              }
            });
          }
        } catch (err) {
          console.warn(
            '[auth/forgot-password/reset] parent cross-institute sync failed:',
            err instanceof Error ? err.message : err
          );
        }
      }
    }

    if (updatedCount === 0) {
      res.status(404).json({ error: 'No matching account found to update.' });
      return;
    }

    res.json({
      ok: true,
      updatedCount,
      message: 'Password reset successfully. Sign in with your new password.',
    });
  });

  // Complete sign-in after selecting a campus for multi-institute accounts
  app.post('/api/auth/select-institute', loginLimiter, async (req, res) => {
    const { selectionToken, instituteId } = req.body || {};
    if (
      typeof selectionToken !== 'string' ||
      typeof instituteId !== 'string' ||
      !instituteId.trim()
    ) {
      res.status(400).json({ error: 'Selection token and campus ID are required.' });
      return;
    }
    const payload = verifySelectionToken(selectionToken.trim());
    if (!payload) {
      res.status(401).json({ error: 'Campus selection session expired. Please sign in again.' });
      return;
    }
    const chosen = payload.choices.find((c) => c.instituteId === instituteId.trim());
    if (!chosen) {
      res.status(403).json({ error: 'Selected campus is not authorized for this account.' });
      return;
    }

    const [matchedUser, institute] = await Promise.all([
      findInstituteUserById(chosen.instituteId, chosen.userId),
      getInstituteMetaOnly(chosen.instituteId),
    ]);

    if (!matchedUser || !institute) {
      res.status(404).json({ error: 'Institute workspace or user account not found.' });
      return;
    }
    if (matchedUser.role !== 'admin') {
      const snap = await loadInstituteSnapshot(chosen.instituteId);
      const allowed = snap
        ? isAccountLoginEnabled(matchedUser, {
            students: snap.bucket.students,
            teachers: snap.bucket.teachers,
          })
        : false;
      if (!allowed) {
        res.status(403).json({
          error: getLoginDisabledMessage(matchedUser.role),
          code: 'PORTAL_LOGIN_DISABLED',
        });
        return;
      }
    }

    const googleVerified = Boolean(payload.googleVerified);
    const verifiedEmail = googleVerified ? payload.email || matchedUser.email : undefined;
    const token = issueSessionToken(matchedUser, { googleVerified, verifiedEmail });
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: toSessionUser(matchedUser),
      institute,
      isSuperAdmin: googleVerified && isSuperAdminEmail(verifiedEmail),
    });
  });

  // Mandatory password update after temporary password login (or voluntary password change)
  app.post('/api/auth/change-password', requireAuth, passwordChangeLimiter, async (req: AuthedRequest, res) => {
    const sessionUser = req.authUser!;
    if (sessionUser.passwordHash === '') {
      res.status(400).json({ error: 'Password changes are managed by Firebase for this account.' });
      return;
    }

    const { currentPassword, newPassword } = req.body || {};
    if (typeof newPassword !== 'string' || newPassword.trim().length < 6) {
      res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      return;
    }

    const trimmedNew = newPassword.trim();
    const outcome = await withInstituteLock(sessionUser.instituteId, async () => {
      const snap = await loadInstituteSnapshot(sessionUser.instituteId);
      if (!snap) return { status: 404 as const, error: 'Account workspace not found.' };

      const prevUsers = structuredClone(snap.users);
      const user = snap.users.find(
        (u) => u.id === sessionUser.id && u.instituteId === sessionUser.instituteId
      );
      if (!user) return { status: 404 as const, error: 'Account not found.' };

      if (!user.mustChangePassword) {
        if (typeof currentPassword !== 'string' || !verifyPassword(currentPassword, user.passwordHash)) {
          return { status: 401 as const, error: 'Current password is incorrect.' };
        }
      } else if (typeof currentPassword === 'string' && currentPassword.length > 0) {
        if (!verifyPassword(currentPassword, user.passwordHash)) {
          return { status: 401 as const, error: 'Temporary password does not match.' };
        }
      }

      if (verifyPassword(trimmedNew, user.passwordHash)) {
        return {
          status: 400 as const,
          error: 'Please choose a new password that is different from your temporary password.',
        };
      }

      user.passwordHash = hashPassword(trimmedNew);
      user.mustChangePassword = false;
      user.tokenVersion = (user.tokenVersion ?? 0) + 1;

      await saveInstituteSnapshot({
        instituteId: sessionUser.instituteId,
        nextBucket: snap.bucket,
        prevUsers,
        nextUsers: snap.users,
        changedShards: ['accounts'],
        auditEvent: {
          action: 'PASSWORD_CHANGED',
          actorId: user.id,
          summary: `Password updated for ${user.displayName} (${user.role})`,
        },
      });
      return { status: 200 as const, user };
    });

    if (outcome.status !== 200) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }

    // Keep a parent's single chosen password synced across all linked institutes
    // using the existing R2/local auth index (only runs on password change).
    if (outcome.user.role === 'parent' && outcome.user.phone) {
      try {
        const linkedAccounts = (await lookupAuthAccountsByIdentifier(outcome.user.phone)).filter(
          (acc) =>
            acc.role === 'parent' &&
            acc.instituteId &&
            acc.instituteId !== outcome.user.instituteId &&
            (acc.mustChangePassword || acc.passwordHash !== outcome.user.passwordHash)
        );
        const targetInstituteIds = Array.from(new Set(linkedAccounts.map((a) => a.instituteId)));
        for (const otherInstId of targetInstituteIds) {
          await withInstituteLock(otherInstId, async () => {
            const otherSnap = await loadInstituteSnapshot(otherInstId);
            if (!otherSnap) return;
            const prevOtherUsers = structuredClone(otherSnap.users);
            let updatedAny = false;
            for (const otherUser of otherSnap.users) {
              if (
                otherUser.role === 'parent' &&
                otherUser.phone &&
                phonesMatch(otherUser.phone, outcome.user.phone) &&
                (otherUser.mustChangePassword ||
                  otherUser.passwordHash !== outcome.user.passwordHash)
              ) {
                otherUser.passwordHash = outcome.user.passwordHash;
                otherUser.mustChangePassword = false;
                otherUser.tokenVersion = (otherUser.tokenVersion ?? 0) + 1;
                updatedAny = true;
              }
            }
            if (updatedAny) {
              await saveInstituteSnapshot({
                instituteId: otherInstId,
                nextBucket: otherSnap.bucket,
                prevUsers: prevOtherUsers,
                nextUsers: otherSnap.users,
                changedShards: ['accounts'],
                auditEvent: {
                  action: 'PASSWORD_CHANGED',
                  actorId: outcome.user.id,
                  summary: `Parent password synced across linked institute (${outcome.user.displayName})`,
                },
              });
            }
          });
        }
      } catch (err) {
        console.warn(
          '[auth/change-password] cross-institute parent sync failed:',
          err instanceof Error ? err.message : err
        );
      }
    }

    const refreshedToken = issueSessionToken(outcome.user);
    setSessionCookie(req, res, refreshedToken);
    res.json({ token: refreshedToken, user: toSessionUser(outcome.user) });
  });

  // Firebase Google Sign-In for Principals & Administrators
  app.post('/api/auth/firebase-google', googleAuthLimiter, async (req, res) => {
    try {
      const { idToken, instituteId } = req.body || {};
      if (typeof idToken !== 'string' || !idToken.trim()) {
        res.status(400).json({ error: 'Firebase idToken is required.' });
        return;
      }

      const fb = await verifyFirebaseIdToken(idToken.trim());
      if (!fb) {
        res.status(401).json({ error: 'Google verification failed or expired. Please try again.' });
        return;
      }
      if (!fb.emailVerified) {
        res.status(403).json({ error: 'Your Google account email must be verified.' });
        return;
      }

      const scopeByInstitute =
        typeof instituteId === 'string' && instituteId.trim() && instituteId !== 'all';

      const matchedAdmins = (await lookupAdminAccountsByGoogle(fb.uid, fb.email)).filter(
        (u) => !scopeByInstitute || u.instituteId === instituteId
      );

      if (matchedAdmins.length > 0) {
        const uniqueChoices: Array<{ user: StoredUser; institute: Institute }> = [];
        const seenInst = new Set<string>();

        for (const candidate of matchedAdmins) {
          if (seenInst.has(candidate.instituteId)) continue;
          const inst = await getInstituteMetaOnly(candidate.instituteId);
          if (!inst) continue;

          seenInst.add(candidate.instituteId);
          // Link firebaseUid / avatarUrl if first Google login for this admin
          if (!candidate.firebaseUid || (!candidate.avatarUrl && fb.photoUrl)) {
            const linked = await withInstituteLock(candidate.instituteId, async () => {
              const snap = await loadInstituteSnapshot(candidate.instituteId);
              if (!snap) return null;
              const prevUsers = structuredClone(snap.users);
              const target = snap.users.find((u) => u.id === candidate.id);
              if (!target) return null;
              target.firebaseUid = target.firebaseUid || fb.uid;
              const safeGooglePhoto = sanitizeSafeMediaUrl(fb.photoUrl);
              if (!target.avatarUrl && safeGooglePhoto) target.avatarUrl = safeGooglePhoto;
              await saveInstituteSnapshot({
                instituteId: candidate.instituteId,
                nextBucket: snap.bucket,
                prevUsers,
                nextUsers: snap.users,
                changedShards: ['accounts'],
              });
              return target;
            });
            if (linked) {
              uniqueChoices.push({ user: linked, institute: inst });
              continue;
            }
          }
          uniqueChoices.push({ user: candidate, institute: inst });
        }

        if (uniqueChoices.length > 1 && !scopeByInstitute) {
          const selectionToken = signSelectionToken(
            uniqueChoices.map((c) => ({ userId: c.user.id, instituteId: c.institute.id })),
            { googleVerified: true, email: fb.email },
          );
          res.json({
            matched: true,
            requiresInstituteSelection: true,
            selectionToken,
            institutes: uniqueChoices.map((c) => ({
              instituteId: c.institute.id,
              name: c.institute.name,
              instituteType: c.institute.instituteType || 'School',
              code: c.institute.code,
              academicYear: c.institute.academicYear,
              role: c.user.role,
              displayName: c.user.displayName,
            })),
          });
          return;
        }

        if (uniqueChoices.length >= 1) {
          const chosen = uniqueChoices[0];
          const token = issueSessionToken(chosen.user, {
            googleVerified: true,
            verifiedEmail: fb.email,
          });
          setSessionCookie(req, res, token);
          res.json({
            matched: true,
            token,
            user: toSessionUser(chosen.user),
            institute: chosen.institute,
            isSuperAdmin: isSuperAdminEmail(fb.email || chosen.user.email),
          });
          return;
        }
      }

      if (isSuperAdminEmail(fb.email)) {
        const ownerUser = buildOwnerStoredUser({
          uid: fb.uid,
          email: fb.email,
          displayName: fb.displayName,
          photoUrl: fb.photoUrl,
        });
        const ownerToken = issueSessionToken(ownerUser, true);
        setSessionCookie(req, res, ownerToken);
        res.json({
          matched: true,
          isOwnerSession: true,
          isSuperAdmin: true,
          token: ownerToken,
          user: toSessionUser(ownerUser),
          institute: OWNER_SHELL_INSTITUTE,
        });
        return;
      }

      res.json({
        matched: false,
        needsInstituteSetup: true,
        googleProfile: {
          uid: fb.uid,
          email: fb.email,
          displayName: fb.displayName || fb.email.split('@')[0],
          photoUrl: fb.photoUrl,
        },
      });
    } catch (err) {
      console.error('[auth] /api/auth/firebase-google failed:', err);
      res.status(500).json({
        error: 'Server error while verifying Google account. Please try again shortly.',
      });
    }
  });

  // Firebase ID token -> verified institute account session bridge (bound strictly to stored account membership/role)
  app.post('/api/auth/firebase-bridge', googleAuthLimiter, async (req, res) => {
    const { idToken, instituteId } = req.body || {};
    if (typeof idToken !== 'string' || !idToken.trim() || typeof instituteId !== 'string' || !instituteId.trim()) {
      res.status(400).json({ error: 'idToken and instituteId are required.' });
      return;
    }
    const fbUser = await verifyFirebaseIdToken(idToken.trim());
    if (!fbUser) {
      res.status(401).json({ error: 'Invalid Firebase ID token' });
      return;
    }
    if (!fbUser.emailVerified) {
      res.status(403).json({ error: 'Verified Google email is required.' });
      return;
    }
    const snap = await loadInstituteSnapshot(instituteId.trim());
    if (!snap) {
      res.status(404).json({ error: 'Institute workspace not found.' });
      return;
    }
    const matchedUser = snap.users.find(
      (u) =>
        (u.firebaseUid && u.firebaseUid === fbUser.uid) ||
        (u.role === 'admin' && u.email && u.email.toLowerCase() === fbUser.email)
    );
    if (!matchedUser) {
      res.status(403).json({ error: 'Account is not registered or authorized for this institute.' });
      return;
    }
    if (
      matchedUser.role !== 'admin' &&
      !isAccountLoginEnabled(matchedUser, {
        students: snap.bucket.students,
        teachers: snap.bucket.teachers,
      })
    ) {
      res.status(403).json({
        error: getLoginDisabledMessage(matchedUser.role),
        code: 'PORTAL_LOGIN_DISABLED',
      });
      return;
    }
    const token = issueSessionToken(matchedUser, {
      googleVerified: true,
      verifiedEmail: fbUser.email,
    });
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: toSessionUser(matchedUser),
      institute: snap.bucket.institute,
      isSuperAdmin: isSuperAdminEmail(fbUser.email || matchedUser.email),
    });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const isOwnerSession = Boolean(
      req.authTokenPayload?.ownerScope && user.instituteId === PLATFORM_OWNER_INSTITUTE_ID,
    );
    const googleVerified = Boolean(req.authTokenPayload?.googleVerified);
    const verifiedEmail = googleVerified ? req.authTokenPayload?.email || user.email : undefined;
    const institute = isOwnerSession
      ? OWNER_SHELL_INSTITUTE
      : await getInstituteMetaOnly(user.instituteId);
    const refreshedToken = issueSessionToken(user, {
      ownerScope: isOwnerSession,
      googleVerified,
      verifiedEmail,
    });
    setSessionCookie(req, res, refreshedToken);
    res.json({
      token: refreshedToken,
      user: toSessionUser(user),
      institute: institute || undefined,
      isSuperAdmin: isVerifiedSuperAdminRequest(user, req.authTokenPayload),
      isOwnerSession,
    });
  });

  app.get('/api/auth/session', async (req, res) => {
    try {
      const authHeader = req.headers.authorization || '';
      const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const cookieToken = parseCookies(req.headers.cookie)[SESSION_COOKIE_NAME] || '';
      const token = bearerToken || cookieToken;
      if (!token) {
        res.json({ authenticated: false });
        return;
      }
      const payload = verifyToken(token);
      if (!payload) {
        res.json({ authenticated: false });
        return;
      }
      if (
        payload.ownerScope &&
        payload.instituteId === PLATFORM_OWNER_INSTITUTE_ID &&
        payload.role === 'admin' &&
        isSuperAdminEmail(payload.email)
      ) {
        const ownerUser = buildOwnerStoredUser({
          uid: payload.uid.replace(/^owner_/, ''),
          email: payload.email!,
          displayName: payload.displayName,
          photoUrl: payload.photoUrl,
        });
        const refreshedToken = issueSessionToken(ownerUser, true);
        setSessionCookie(req, res, refreshedToken);
        res.json({
          authenticated: true,
          token: refreshedToken,
          user: toSessionUser(ownerUser),
          institute: OWNER_SHELL_INSTITUTE,
          isSuperAdmin: true,
          isOwnerSession: true,
        });
        return;
      }
      const user = await findInstituteUserById(payload.instituteId, payload.uid);
      if (
        !user ||
        (payload.tv ?? 0) !== (user.tokenVersion ?? 0) ||
        payload.role !== user.role
      ) {
        clearSessionCookie(req, res);
        res.json({ authenticated: false });
        return;
      }
      const institute = await getInstituteMetaOnly(user.instituteId);
      if (user.role !== 'admin') {
        const snap = await loadInstituteSnapshot(user.instituteId);
        const allowed = snap
          ? isAccountLoginEnabled(user, {
              students: snap.bucket.students,
              teachers: snap.bucket.teachers,
            })
          : false;
        if (!allowed) {
          clearSessionCookie(req, res);
          res.json({
            authenticated: false,
            code: 'PORTAL_LOGIN_DISABLED',
            error: getLoginDisabledMessage(user.role),
          });
          return;
        }
      }
      const googleVerified = Boolean(payload.googleVerified);
      const refreshedToken = issueSessionToken(user, {
        googleVerified,
        verifiedEmail: googleVerified ? payload.email || user.email : undefined,
      });
      setSessionCookie(req, res, refreshedToken);
      const parentFamilyInstitutes =
        user.role === 'parent' ? await listParentFamilyInstitutes(user) : undefined;
      res.json({
        authenticated: true,
        token: refreshedToken,
        user: toSessionUser(user),
        institute: institute || undefined,
        isSuperAdmin: isVerifiedSuperAdminRequest(user, payload),
        ...(parentFamilyInstitutes ? { parentFamilyInstitutes } : {}),
      });
    } catch {
      res.json({ authenticated: false });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Role-scoped multi-institute workspace data bundle (supports ?version= conditional check)
  app.get('/api/institute/bundle', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      if (req.authTokenPayload?.ownerScope && user.instituteId === PLATFORM_OWNER_INSTITUTE_ID) {
        res.json({
          institute: OWNER_SHELL_INSTITUTE,
          classes: [],
          subjects: [],
          teachers: [],
          students: [],
          attendance: [],
          teacherAttendance: [],
          leaves: [],
          timetable: [],
          grades: [],
          classTests: [],
          homework: [],
          fees: [],
          payroll: [],
          calendar: [],
          announcements: [],
          adminAccounts: [],
          credentialStatuses: [],
          syncVersion: 'owner-shell',
        });
        return;
      }
      const clientVersion = typeof req.query.version === 'string' ? req.query.version : '';
      const forceRefresh =
        !clientVersion || req.query.force === '1' || req.query.force === 'true';
      const snap = await loadInstituteSnapshot(user.instituteId, { forceRefresh });
      if (!snap) {
        res.status(404).json({ error: 'Institute workspace not found' });
        return;
      }
      if (clientVersion && snap.versionKey && clientVersion === snap.versionKey) {
        res.json({
          unchanged: true,
          syncVersion: snap.versionKey,
          lastSyncedAt: new Date().toISOString(),
        });
        return;
      }
      const scopedStore: PersistedStore = {
        schemaVersion: 3,
        institutes: { [user.instituteId]: snap.bucket },
        users: snap.users,
      };
      res.json(
        buildRoleScopedBundle(
          snap.bucket,
          user,
          getR2Config().isConfigured,
          scopedStore,
          snap.versionKey
        )
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to load institute workspace.';
      console.error('[bundle] Failed to load workspace:', err);
      const isStorageError =
        /Cloudflare R2|R2 shard|R2 not configured|fetch failed|ECONNRESET|ETIMEDOUT|UNAVAILABLE|DEADLINE_EXCEEDED/i.test(
          msg
        );
      res.status(isStorageError ? 503 : 500).json({ error: msg });
    }
  });

  // Lookup existing parent/guardian profile by phone for fast auto-fill during enrollment (staff/admin only)
  app.get('/api/parents/lookup', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'admin' && user.role !== 'teacher') {
      res.status(403).json({ error: 'Staff privileges required' });
      return;
    }
    const rawPhone = typeof req.query.phone === 'string' ? req.query.phone.trim() : '';
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 7) {
      res.json({ found: false });
      return;
    }
    try {
      const match = await lookupParentProfileByPhone(rawPhone, user.instituteId);
      if (!match) {
        res.json({ found: false });
        return;
      }
      res.json(match);
    } catch (err) {
      console.warn('[parents/lookup] error:', err instanceof Error ? err.message : err);
      res.json({ found: false });
    }
  });

  // Return all institutes and children linked to the signed-in parent account
  app.get('/api/parent/family-institutes', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'parent') {
      res.json({ institutes: [] });
      return;
    }
    try {
      const institutes = await listParentFamilyInstitutes(user);
      res.json({ institutes });
    } catch (err) {
      console.warn('[parent/family-institutes] error:', err instanceof Error ? err.message : err);
      res.status(500).json({ error: 'Failed to load linked family institutes' });
    }
  });

  // Switch active institute session for a parent whose children span multiple institutes
  app.post('/api/auth/switch-institute', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'parent') {
      res.status(403).json({ error: 'Institute switching is available for linked parent accounts.' });
      return;
    }
    const targetInstituteId = String(req.body?.instituteId || '').trim();
    if (!targetInstituteId) {
      res.status(400).json({ error: 'Target instituteId is required.' });
      return;
    }
    const institutes = await listParentFamilyInstitutes(user);
    const target = institutes.find((i) => i.instituteId === targetInstituteId);
    if (!target) {
      res.status(403).json({ error: 'No linked student found in the selected institute.' });
      return;
    }
    const [targetUser, institute] = await Promise.all([
      findInstituteUserById(target.instituteId, target.userId),
      getInstituteMetaOnly(target.instituteId),
    ]);
    if (!targetUser || !institute) {
      res.status(404).json({ error: 'Target institute account not found.' });
      return;
    }
    if (targetUser.role !== 'admin') {
      const snap = await loadInstituteSnapshot(target.instituteId);
      const allowed = snap
        ? isAccountLoginEnabled(targetUser, {
            students: snap.bucket.students,
            teachers: snap.bucket.teachers,
          })
        : false;
      if (!allowed) {
        res.status(403).json({
          error: getLoginDisabledMessage(targetUser.role),
          code: 'PORTAL_LOGIN_DISABLED',
        });
        return;
      }
    }
    const token = issueSessionToken(targetUser);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: toSessionUser(targetUser),
      institute,
      parentFamilyInstitutes: institutes,
    });
  });

  // On-demand attendance reader backed by partitioned section+month R2/local shards
  app.get('/api/attendance', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const rawDate = typeof req.query.date === 'string' ? req.query.date.trim() : '';
    const rawMonth = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const rawSectionId = typeof req.query.sectionId === 'string' ? req.query.sectionId.trim() : '';
    const includeTeachersParam = req.query.includeTeachers === 'true' || req.query.includeTeachers === '1';
    const includeLeavesParam = req.query.includeLeaves === 'true' || req.query.includeLeaves === '1';

    if (rawSectionId && rawSectionId !== 'all' && !SAFE_SECTION_ID_RE.test(rawSectionId)) {
      res.status(400).json({ error: 'Invalid sectionId parameter.' });
      return;
    }
    if (rawDate && !isValidIsoDate(rawDate)) {
      res.status(400).json({ error: 'Invalid date parameter. Expected YYYY-MM-DD.' });
      return;
    }
    const targetMonth = rawDate
      ? extractYearMonth(rawDate) || ''
      : rawMonth || new Date().toISOString().slice(0, 7);
    if (!isValidYearMonth(targetMonth)) {
      res.status(400).json({ error: 'Invalid month parameter. Expected YYYY-MM.' });
      return;
    }

    const snap = await loadInstituteSnapshot(user.instituteId);
    if (!snap) {
      res.status(404).json({ error: 'Institute workspace not found' });
      return;
    }

    const activeStudentIds = new Set(snap.bucket.students.map((s) => s.id));
    let sectionIds: string[] | undefined;
    let allowedStudentIds: Set<string> | undefined;
    let allowedTeacherIds: Set<string> | undefined;
    let includeTeachers = false;
    let includeLeaves = false;

    if (user.role === 'admin') {
      sectionIds =
        rawSectionId && rawSectionId !== 'all' ? [rawSectionId] : undefined;
      allowedStudentIds = activeStudentIds;
      includeTeachers = includeTeachersParam;
      includeLeaves = includeLeavesParam;
    } else if (user.role === 'teacher') {
      const assigned = getTeacherAssignedClassIds({
        teacherId: user.teacherId,
        classes: snap.bucket.classes,
        timetable: snap.bucket.timetable,
        subjects: snap.bucket.subjects,
      });
      const incharge = getTeacherInchargeClassIds(user.teacherId, snap.bucket.classes);
      const accessible = new Set([...assigned, ...incharge]);
      if (rawSectionId && rawSectionId !== 'all') {
        if (!accessible.has(rawSectionId)) {
          res.status(403).json({ error: 'Not authorized to view attendance for this section.' });
          return;
        }
        sectionIds = [rawSectionId];
      } else {
        sectionIds = Array.from(accessible);
      }
      allowedStudentIds = new Set(
        snap.bucket.students
          .filter((s) => accessible.has(s.classId) || resolveStudentSectionIdsForMonth(s, targetMonth).some((id) => accessible.has(id)))
          .map((s) => s.id)
      );
      allowedTeacherIds = user.teacherId ? new Set([user.teacherId]) : new Set();
      includeTeachers = includeTeachersParam && Boolean(user.teacherId);
      includeLeaves = includeLeavesParam;
    } else {
      const ownIds = new Set<string>(
        [
          ...(user.studentId ? [user.studentId] : []),
          ...(user.linkedStudentIds || []),
        ].filter((sid) => activeStudentIds.has(sid))
      );
      if (ownIds.size === 0) {
        res.json({
          month: targetMonth,
          ...(rawDate ? { date: rawDate } : {}),
          attendance: [],
          teacherAttendance: [],
          leaveRequests: [],
          availableMonths: [],
          source: 'bucket-fallback',
        });
        return;
      }
      allowedStudentIds = ownIds;
      const derivedSections = new Set<string>();
      for (const s of snap.bucket.students) {
        if (!ownIds.has(s.id)) continue;
        for (const secId of resolveStudentSectionIdsForMonth(s, targetMonth)) {
          derivedSections.add(secId);
        }
      }
      sectionIds = Array.from(derivedSections);
      includeTeachers = false;
      includeLeaves = includeLeavesParam;
    }

    try {
      const result = await loadAttendanceOnDemand({
        instituteId: user.instituteId,
        month: targetMonth,
        date: rawDate || undefined,
        sectionIds,
        allowedStudentIds,
        allowedTeacherIds,
        includeTeachers,
        includeLeaves,
        fallbackBucket: snap.bucket,
      });
      res.json(result);
    } catch (err) {
      res.status(503).json({
        error: err instanceof Error ? err.message : 'Unable to load attendance shards.',
      });
    }
  });

  const ACCOUNT_AFFECTING_MUTATIONS = new Set<PendingSyncMutation['type']>([
    'UPSERT_STUDENT',
    'DELETE_STUDENT',
    'UPSERT_TEACHER',
    'DELETE_TEACHER',
    'UPSERT_CLASS',
    'DELETE_CLASS',
  ]);

  function cloneBucketForSync(
    bucket: InstituteDataBucket,
    batch: PendingSyncMutation[]
  ): InstituteDataBucket {
    const shards = new Set<CoreShardName>();
    let cloneStudents = false;
    let cloneFees = false;
    let cloneAttendance = false;
    let cloneGrades = false;
    let cloneRosterMeta = false;
    for (const m of batch) {
      if (!m) continue;
      shards.add(mapMutationToShard(m.type));
      if (m.type === 'UPSERT_STUDENT' || m.type === 'DELETE_STUDENT') {
        cloneStudents = true;
        cloneFees = true;
        if (m.type === 'DELETE_STUDENT') {
          cloneAttendance = true;
          cloneGrades = true;
        }
      } else if (
        m.type === 'UPSERT_TEACHER' ||
        m.type === 'DELETE_TEACHER' ||
        m.type === 'UPSERT_CLASS' ||
        m.type === 'DELETE_CLASS' ||
        m.type === 'UPSERT_SUBJECT' ||
        m.type === 'DELETE_SUBJECT' ||
        m.type === 'UPSERT_TIMETABLE_SLOT' ||
        m.type === 'DELETE_TIMETABLE_SLOT' ||
        m.type === 'UPDATE_INSTITUTE'
      ) {
        cloneRosterMeta = true;
        if (m.type === 'DELETE_CLASS') cloneGrades = true;
      }
    }

    const next: InstituteDataBucket = {
      ...bucket,
      processedMutationIds: [...(bucket.processedMutationIds || [])],
    };

    if (cloneRosterMeta) {
      next.institute = structuredClone(bucket.institute);
      next.classes = structuredClone(bucket.classes);
      next.subjects = structuredClone(bucket.subjects || []);
      next.teachers = structuredClone(bucket.teachers);
      next.timetable = structuredClone(bucket.timetable || []);
    }
    if (cloneStudents) {
      next.students = bucket.students.map((s) =>
        s.sectionHistory
          ? { ...s, sectionHistory: s.sectionHistory.map((h) => ({ ...h })) }
          : { ...s }
      );
    }
    if (shards.has('attendance') || cloneAttendance) {
      next.attendance = bucket.attendance.map((a) => ({ ...a }));
      next.leaveRequests = (bucket.leaveRequests || []).map((l) => ({ ...l }));
      next.teacherAttendance = bucket.teacherAttendance.map((t) => ({ ...t }));
    }
    if (shards.has('grades') || cloneGrades) {
      next.grades = bucket.grades.map((g) => ({ ...g }));
      next.classTests = (bucket.classTests || []).map((t) => ({
        ...t,
        subjects: t.subjects.map((sub) => ({ ...sub })),
        ...(t.seenBy ? { seenBy: { ...t.seenBy } } : {}),
      }));
      next.homework = bucket.homework.map((h) => ({
        ...h,
        submissions: { ...h.submissions },
        ...(h.seenBy ? { seenBy: { ...h.seenBy } } : {}),
      }));
    }
    if (shards.has('finance') || cloneFees) {
      next.fees = bucket.fees.map((f) => ({ ...f }));
      next.payroll = bucket.payroll.map((p) => ({ ...p }));
    }
    if (shards.has('notices')) {
      next.calendarEvents = bucket.calendarEvents.map((e) => ({ ...e }));
      next.announcements = bucket.announcements.map((a) => ({ ...a }));
    }
    return next;
  }

  // Offline-first mutation sync batch endpoint (updates ONLY changed R2/Firestore shards)
  app.post('/api/institute/sync', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { mutations } = (req.body || {}) as { mutations?: PendingSyncMutation[] };
    if (!Array.isArray(mutations)) {
      res.status(400).json({ error: 'mutations array required' });
      return;
    }

    try {
      const billingCfg = await getPlatformBillingConfig();
      const outcome = await withInstituteLock(user.instituteId, async () => {
        const snap = await loadInstituteSnapshot(user.instituteId, { forceRefresh: true });
        if (!snap) {
          return { status: 404 as const, error: 'Institute workspace not found' };
        }

        const isOwner = isVerifiedSuperAdminRequest(user, req.authTokenPayload);
        if (!isOwner) {
          const access = getSubscriptionAccessState(
            snap.bucket.institute.subscription,
            snap.bucket.institute.createdAt,
            Date.now(),
            billingCfg,
          );
          if (access.accessBlocked) {
            return {
              status: 402 as const,
              error: access.isTrialExpired
                ? `Your ${billingCfg.trialDays}-day free trial has expired. Please buy a plan in Plan & Billing to continue.`
                : 'Your paid plan has expired. Please renew or buy a plan in Plan & Billing to continue.',
            };
          }
        }

        const batch = mutations.slice(0, 100);
        const nextBucket = cloneBucketForSync(snap.bucket, batch);
        const prevUsers = snap.users;
        let nextUsers = snap.users;

        const ackedIds: string[] = [];
        const appliedMutations: PendingSyncMutation[] = [];
        const touchedShards = new Set<CoreShardName>();
        let mutated = false;

        const prevAttendanceLen = nextBucket.attendance.length;
        const prevLeaveLen = (nextBucket.leaveRequests || []).length;
        const prevGradesLen = nextBucket.grades.length;
        const prevClassTestsLen = (nextBucket.classTests || []).length;
        const prevStudentsLen = nextBucket.students.length;
        const prevTeachersLen = nextBucket.teachers.length;
        const prevClassesLen = nextBucket.classes.length;

        const touchedStudentIds = new Set<string>();
        const touchedTeacherIds = new Set<string>();
        const touchedClassIds = new Set<string>();
        let scanNewStudents = false;
        let scanNewTeachers = false;
        let scanNewClasses = false;

        for (const m of batch) {
          if (!m || typeof m.mutationId !== 'string') continue;
          if (nextBucket.processedMutationIds.includes(m.mutationId)) {
            ackedIds.push(m.mutationId);
            continue;
          }
          const feeCountBefore = nextBucket.fees.length;
          applyInstituteMutation(nextBucket, user, m);
          touchedShards.add(mapMutationToShard(m.type));
          if (nextBucket.fees.length !== feeCountBefore) {
            touchedShards.add('finance');
          }
          const mp = (m.payload || {}) as Record<string, unknown>;
          if (m.type === 'UPSERT_STUDENT' || m.type === 'DELETE_STUDENT') {
            if (typeof mp.id === 'string' && mp.id.trim()) touchedStudentIds.add(mp.id.trim());
            else scanNewStudents = true;
          } else if (m.type === 'UPSERT_TEACHER' || m.type === 'DELETE_TEACHER') {
            if (typeof mp.id === 'string' && mp.id.trim()) touchedTeacherIds.add(mp.id.trim());
            else scanNewTeachers = true;
          } else if (m.type === 'UPSERT_CLASS' || m.type === 'DELETE_CLASS') {
            if (typeof mp.id === 'string' && mp.id.trim()) touchedClassIds.add(mp.id.trim());
            else scanNewClasses = true;
          }
          nextBucket.processedMutationIds.push(m.mutationId);
          if (nextBucket.processedMutationIds.length > 128) {
            nextBucket.processedMutationIds = nextBucket.processedMutationIds.slice(-64);
          }
          ackedIds.push(m.mutationId);
          appliedMutations.push(m);
          mutated = true;
        }

        if (!mutated) {
          return {
            status: 200 as const,
            body: {
              ackedIds,
              unchanged: true,
              syncVersion: snap.versionKey,
            },
          };
        }

        if (
          nextBucket.attendance.length !== prevAttendanceLen ||
          (nextBucket.leaveRequests || []).length !== prevLeaveLen
        ) {
          touchedShards.add('attendance');
        }
        if (
          nextBucket.grades.length !== prevGradesLen ||
          (nextBucket.classTests || []).length !== prevClassTestsLen
        ) {
          touchedShards.add('grades');
        }

        const hasAccountAffectingRosterOps = appliedMutations.some((m) =>
          ACCOUNT_AFFECTING_MUTATIONS.has(m.type)
        );
        if (hasAccountAffectingRosterOps) {
          if (scanNewStudents && nextBucket.students.length > prevStudentsLen) {
            for (const s of nextBucket.students.slice(prevStudentsLen)) touchedStudentIds.add(s.id);
          }
          if (scanNewTeachers && nextBucket.teachers.length > prevTeachersLen) {
            for (const t of nextBucket.teachers.slice(prevTeachersLen)) touchedTeacherIds.add(t.id);
          }
          if (scanNewClasses && nextBucket.classes.length > prevClassesLen) {
            for (const c of nextBucket.classes.slice(prevClassesLen)) touchedClassIds.add(c.id);
          }
          nextUsers = snap.users.map((u) => ({
            ...u,
            linkedStudentIds: [...u.linkedStudentIds],
          }));
        }

        const scopedStore: PersistedStore = {
          schemaVersion: 3,
          institutes: { [user.instituteId]: nextBucket },
          users: nextUsers,
        };

        // Only reconcile user accounts when teachers/students/classes changed
        if (hasAccountAffectingRosterOps) {
          let existingParentPasswords: Map<string, SharedParentCredential> | undefined;
          if (touchedStudentIds.size > 0) {
            const localSettledParentKeys = new Set<string>();
            for (const u of scopedStore.users) {
              if (u.instituteId === user.instituteId && u.role === 'parent' && !u.mustChangePassword) {
                const pk = normalizeParentPhoneKey(u.phone);
                if (pk) localSettledParentKeys.add(pk);
              }
            }
            const candidatePhones = new Map<string, string>();
            for (const s of nextBucket.students) {
              if (!touchedStudentIds.has(s.id) || !s.guardianPhone) continue;
              const pk = normalizeParentPhoneKey(s.guardianPhone);
              if (!pk || pk.length < 7 || localSettledParentKeys.has(pk) || candidatePhones.has(pk)) {
                continue;
              }
              candidatePhones.set(pk, s.guardianPhone);
            }
            if (candidatePhones.size > 0) {
              const resolvedMap = new Map<string, SharedParentCredential>();
              for (const [pk, rawPhone] of candidatePhones.entries()) {
                try {
                  const matches = await lookupAuthAccountsByIdentifier(rawPhone);
                  const settled = matches.find(
                    (acc) => acc.role === 'parent' && !acc.mustChangePassword && acc.passwordHash
                  );
                  if (settled) {
                    resolvedMap.set(pk, {
                      passwordHash: settled.passwordHash,
                      mustChangePassword: false,
                    });
                  }
                } catch {
                  // Non-fatal: falls back to local temp password if auth lookup is unavailable
                }
              }
              if (resolvedMap.size > 0) {
                existingParentPasswords = resolvedMap;
              }
            }
          }
          const hints: SyncAccountHints = {
            touchedStudentIds,
            touchedTeacherIds,
            touchedClassIds,
            existingParentPasswords,
          };
          syncInstituteAccounts(scopedStore, nextBucket, hashPassword, hints);
        }

        const appliedTypes = mutations
          .filter((m) => m && ackedIds.includes(m.mutationId))
          .map((m) => m.type);
        const uniqueTypes = Array.from(new Set(appliedTypes));
        const auditCategory =
          uniqueTypes.some((t) => t.includes('FEE') || t.includes('PAYROLL'))
            ? 'Finance'
            : uniqueTypes.some((t) => t.includes('GRADE') || t.includes('TEST') || t.includes('HOMEWORK'))
            ? 'Academics'
            : uniqueTypes.some((t) => t.includes('ATTENDANCE') || t.includes('LEAVE'))
            ? 'Attendance'
            : uniqueTypes.some((t) => t === 'UPDATE_INSTITUTE')
            ? 'Settings'
            : 'Campus';
        const labelFor = (t: string) =>
          t
            .replace(/^UPSERT_/, 'updated ')
            .replace(/^DELETE_/, 'removed ')
            .replace(/^RECORD_/, 'recorded ')
            .replace(/^CREATE_/, 'created ')
            .replace(/^UPDATE_/, 'updated ')
            .replace(/^SUBMIT_/, 'submitted ')
            .replace(/^REVIEW_/, 'reviewed ')
            .replace(/^TOGGLE_/, 'updated ')
            .toLowerCase()
            .replace(/_/g, ' ');
        const auditSummary =
          appliedTypes.length === 1
            ? `${user.displayName} ${labelFor(appliedTypes[0])}`
            : `${user.displayName} saved ${appliedTypes.length} updates (${uniqueTypes
                .slice(0, 3)
                .map(labelFor)
                .join(', ')}${uniqueTypes.length > 3 ? ', ...' : ''})`;

        const hasNonReceiptMutation = uniqueTypes.some(
          (t) => t !== 'MARK_HOMEWORK_SEEN' && t !== 'MARK_CLASS_TEST_SEEN'
        );

        const nextVersion = hasNonReceiptMutation
          ? await saveInstituteSnapshot({
              instituteId: user.instituteId,
              prevBucket: snap.bucket,
              nextBucket,
              prevUsers,
              nextUsers: scopedStore.users,
              changedShards: Array.from(touchedShards),
              auditEvent: {
                action: 'DATA_UPDATED' as const,
                actorId: user.id,
                actorName: user.displayName,
                actorRole: user.role,
                category: auditCategory,
                summary: auditSummary.slice(0, 220),
              },
            })
          : await queueDeferredReceiptSave({
              instituteId: user.instituteId,
              nextBucket,
              users: scopedStore.users,
              count: appliedMutations.length,
            });

        return {
          status: 200 as const,
          prevBucket: snap.bucket,
          nextBucket,
          scopedStore,
          appliedMutations,
          body: {
            ackedIds,
            bundle: buildRoleScopedBundle(
              nextBucket,
              user,
              getR2Config().isConfigured,
              scopedStore,
              nextVersion || snap.versionKey
            ),
          },
        };
      });

      if (outcome.status !== 200) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      if ('appliedMutations' in outcome && outcome.appliedMutations) {
        // Best-effort Web Push delivery outside the write lock
        try {
          const pushCfg = getWebPushConfig();
          const subscriptions = outcome.nextBucket.pushSubscriptions || [];
          if (pushCfg.configured && subscriptions.length > 0 && outcome.appliedMutations.length > 0) {
            const jobs = buildPushJobsFromSyncMutations({
              mutations: outcome.appliedMutations,
              prevBucket: outcome.prevBucket,
              nextBucket: outcome.nextBucket,
              users: outcome.scopedStore.users,
              actorUser: user,
            });
            if (jobs.length > 0) {
              const expiredSet = new Set<string>();
              await Promise.all(
                jobs.map(async (job) => {
                  const targetSet = new Set(job.targetUserIds);
                  const matchingSubs = subscriptions.filter((sub) => targetSet.has(sub.userId));
                  if (matchingSubs.length === 0) return;
                  const delivery = await sendWebPushToSubscriptions(matchingSubs, job.payload);
                  delivery.expiredEndpoints.forEach((ep) => expiredSet.add(ep));
                })
              );
              if (expiredSet.size > 0) {
                await removeInstitutePushSubscriptions({
                  instituteId: user.instituteId,
                  endpoints: Array.from(expiredSet),
                });
              }
            }
          }
        } catch {
          // Non-blocking: Web Push failures never reject sync
        }
      }

      res.json(outcome.body);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sync mutation rejected';
      console.error('[sync] Failed to sync institute mutations:', err);
      const isStorageError =
        /Cloudflare R2|R2 shard|R2 not configured|fetch failed|ECONNRESET|ETIMEDOUT|UNAVAILABLE|DEADLINE_EXCEEDED/i.test(
          msg
        );
      const isPermissionOrValidation =
        /privileges required|can only|cannot |not allowed|invalid |required|already in use|exceeds|must be/i.test(
          msg
        );
      const status = isStorageError ? 503 : isPermissionOrValidation ? 403 : 500;
      res.status(status).json({ error: msg });
    }
  });

  // Admin: Add or update an Administrator / Principal account
  app.post('/api/admin/admins', requireAuth, async (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const { id, displayName, title, email, phone, password } = req.body || {};
    if (typeof displayName !== 'string' || displayName.trim().length < 2) {
      res.status(400).json({ error: 'Admin name is required.' });
      return;
    }
    if (typeof id === 'string' && id.trim() && !SAFE_ID_RE.test(id.trim())) {
      res.status(400).json({ error: 'Invalid administrator ID.' });
      return;
    }
    const normEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const normPhone = typeof phone === 'string' ? phone.trim() : '';
    if (!normPhone) {
      res.status(400).json({ error: 'Phone number is required for administrator login.' });
      return;
    }

    const outcome = await withInstituteLock(actor.instituteId, async () => {
      const snap = await loadInstituteSnapshot(actor.instituteId);
      if (!snap) return { status: 404 as const, error: 'Institute workspace not found.' };

      const prevUsers = snap.users;
      const nextUsers = snap.users.map((u) => ({
        ...u,
        linkedStudentIds: [...u.linkedStudentIds],
      }));

      if (typeof id === 'string' && id.trim()) {
        const existing = nextUsers.find(
          (u) => u.id === id && u.instituteId === actor.instituteId && u.role === 'admin'
        );
        if (!existing) return { status: 404 as const, error: 'Administrator account not found.' };

        existing.displayName = displayName.trim().slice(0, 80);
        existing.title =
          typeof title === 'string' && title.trim() ? title.trim().slice(0, 40) : existing.title;
        if (normEmail) existing.email = normEmail;
        if (normPhone !== undefined) existing.phone = normPhone;
        let rotatedActorToken: string | undefined;
        if (typeof password === 'string' && password.trim().length >= 6) {
          existing.passwordHash = hashPassword(password.trim());
          existing.mustChangePassword = existing.id !== actor.id;
          existing.tokenVersion = (existing.tokenVersion ?? 0) + 1;
          if (existing.id === actor.id) {
            rotatedActorToken = issueSessionToken(existing);
          }
        }

        await saveInstituteSnapshot({
          instituteId: actor.instituteId,
          nextBucket: snap.bucket,
          prevUsers,
          nextUsers,
          changedShards: ['accounts'],
        });

        const scopedStore: PersistedStore = {
          schemaVersion: 3,
          institutes: { [actor.instituteId]: snap.bucket },
          users: nextUsers,
        };
        return {
          status: 200 as const,
          ...(rotatedActorToken ? { token: rotatedActorToken } : {}),
          bundle: buildRoleScopedBundle(snap.bucket, actor, getR2Config().isConfigured, scopedStore),
        };
      }

      if (typeof password !== 'string' || password.trim().length < 6) {
        return {
          status: 400 as const,
          error: 'Initial password (min 6 characters) is required for a new admin.',
        };
      }

      const duplicate = nextUsers.find(
        (u) =>
          u.instituteId === actor.instituteId &&
          ((normEmail && u.email === normEmail) || (normPhone && phonesMatch(u.phone, normPhone)))
      );
      if (duplicate) {
        return {
          status: 409 as const,
          error: 'An account with this email or phone already exists in this institute.',
        };
      }

      const newAdminName = displayName.trim().slice(0, 80);
      nextUsers.push({
        id: `usr-adm-${Date.now()}`,
        instituteId: actor.instituteId,
        displayName: newAdminName,
        title: typeof title === 'string' && title.trim() ? title.trim().slice(0, 40) : 'Administrator',
        email: normEmail,
        phone: normPhone,
        passwordHash: hashPassword(password.trim()),
        role: 'admin',
        linkedStudentIds: [],
        mustChangePassword: true,
        createdAt: new Date().toISOString(),
      });

      await saveInstituteSnapshot({
        instituteId: actor.instituteId,
        nextBucket: snap.bucket,
        prevUsers,
        nextUsers,
        changedShards: ['accounts'],
        auditEvent: {
          action: 'ADMIN_ADDED',
          actorId: actor.id,
          summary: `Added administrator ${newAdminName}`,
        },
      });

      const scopedStore: PersistedStore = {
        schemaVersion: 3,
        institutes: { [actor.instituteId]: snap.bucket },
        users: nextUsers,
      };
      return {
        status: 200 as const,
        bundle: buildRoleScopedBundle(snap.bucket, actor, getR2Config().isConfigured, scopedStore),
      };
    });

    if (outcome.status !== 200) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }
    if ('token' in outcome && outcome.token) {
      setSessionCookie(req, res, outcome.token);
      res.json({ token: outcome.token, bundle: outcome.bundle });
      return;
    }
    res.json({ bundle: outcome.bundle });
  });

  // Admin: Remove another Administrator account
  app.delete('/api/admin/admins/:adminId', requireAuth, async (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const adminId = String(req.params.adminId || '').trim();
    if (!SAFE_ID_RE.test(adminId)) {
      res.status(400).json({ error: 'Invalid administrator ID.' });
      return;
    }
    if (adminId === actor.id) {
      res.status(400).json({ error: 'You cannot remove your own currently signed-in admin account.' });
      return;
    }

    const outcome = await withInstituteLock(actor.instituteId, async () => {
      const snap = await loadInstituteSnapshot(actor.instituteId);
      if (!snap) return { status: 404 as const, error: 'Institute workspace not found.' };

      const prevUsers = snap.users;
      const instituteAdmins = prevUsers.filter(
        (u) => u.instituteId === actor.instituteId && u.role === 'admin'
      );
      if (instituteAdmins.length <= 1) {
        return { status: 400 as const, error: 'Institute must retain at least one administrator account.' };
      }

      const nextUsers = prevUsers.filter(
        (u) => !(u.id === adminId && u.instituteId === actor.instituteId && u.role === 'admin')
      );

      await saveInstituteSnapshot({
        instituteId: actor.instituteId,
        nextBucket: snap.bucket,
        prevUsers,
        nextUsers,
        changedShards: ['accounts'],
        auditEvent: {
          action: 'ADMIN_REMOVED',
          actorId: actor.id,
          summary: `Removed administrator ${adminId}`,
        },
      });

      const scopedStore: PersistedStore = {
        schemaVersion: 3,
        institutes: { [actor.instituteId]: snap.bucket },
        users: nextUsers,
      };
      return {
        status: 200 as const,
        bundle: buildRoleScopedBundle(snap.bucket, actor, getR2Config().isConfigured, scopedStore),
      };
    });

    if (outcome.status !== 200) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }
    res.json({ bundle: outcome.bundle });
  });

  // Admin: Reset a student, parent, or teacher password back to their temporary formula password
  app.post('/api/admin/reset-temp-password', requireAuth, adminResetLimiter, async (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const { targetRole, targetId } = req.body || {};
    if (
      !['student', 'parent', 'teacher'].includes(targetRole) ||
      typeof targetId !== 'string' ||
      !SAFE_ID_RE.test(targetId.trim())
    ) {
      res.status(400).json({ error: 'Valid targetRole and targetId are required.' });
      return;
    }

    const outcome = await withInstituteLock(actor.instituteId, async () => {
      const snap = await loadInstituteSnapshot(actor.instituteId);
      if (!snap) return { status: 404 as const, error: 'Institute workspace not found.' };

      const prevUsers = snap.users;
      const nextUsers = snap.users.map((u) => ({
        ...u,
        linkedStudentIds: [...u.linkedStudentIds],
      }));
      const scopedStore: PersistedStore = {
        schemaVersion: 3,
        institutes: { [actor.instituteId]: snap.bucket },
        users: nextUsers,
      };

      const result = resetAccountToTempPassword(
        scopedStore,
        snap.bucket,
        targetRole as 'student' | 'parent' | 'teacher',
        targetId,
        hashPassword
      );
      if (!result) return { status: 404 as const, error: 'Target account not found.' };

      await saveInstituteSnapshot({
        instituteId: actor.instituteId,
        nextBucket: snap.bucket,
        prevUsers,
        nextUsers: scopedStore.users,
        changedShards: ['accounts'],
        auditEvent: {
          action: 'PASSWORD_RESET',
          actorId: actor.id,
          summary: `Reset temporary password for ${targetRole} ${targetId}`,
        },
      });
      return {
        status: 200 as const,
        payload: {
          tempPassword: result.tempPassword,
          phone: result.user.phone || '',
          bundle: buildRoleScopedBundle(snap.bucket, actor, getR2Config().isConfigured, scopedStore),
        },
      };
    });

    if (outcome.status !== 200) {
      res.status(outcome.status).json({ error: outcome.error });
      return;
    }
    res.json(outcome.payload);
  });

  // Admin: Activity Audit Log (recent account, grade, fee, payroll, and campus edits)
  app.get('/api/admin/audit-logs', requireAuth, async (req: AuthedRequest, res) => {
    const actor = req.authUser!;
    if (actor.role !== 'admin') {
      res.status(403).json({ error: 'Administrator privileges required.' });
      return;
    }
    const rawLimit = Number(req.query.limit || 60);
    const logs = await listAuditLogs(
      actor.instituteId,
      Number.isFinite(rawLimit) ? rawLimit : 60
    );
    res.json({ logs });
  });

  // Web Push Notifications Status & Device Subscription Endpoints
  const resolvePushScope = (
    req: AuthedRequest,
    user: StoredUser,
    requestedScope: unknown
  ): { ok: true; isOwnerScope: boolean } | { ok: false; status: number; error: string } => {
    if (user.instituteId === PLATFORM_OWNER_INSTITUTE_ID) {
      return { ok: true, isOwnerScope: true };
    }
    const raw = typeof requestedScope === 'string' ? requestedScope.trim().toLowerCase() : '';
    if (raw === 'owner') {
      if (!isVerifiedSuperAdminRequest(user, req.authTokenPayload)) {
        return { ok: false, status: 403, error: 'Verified Super admin sign-in required for owner alert scope.' };
      }
      return { ok: true, isOwnerScope: true };
    }
    return { ok: true, isOwnerScope: false };
  };

  app.get('/api/notifications/status', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const scopeRes = resolvePushScope(req, user, req.query.scope);
    if (!scopeRes.ok) {
      res.status(scopeRes.status).json({ error: scopeRes.error });
      return;
    }
    const isOwnerScope = scopeRes.isOwnerScope;
    const cfg = getWebPushConfig();
    const endpointParam = typeof req.query.endpoint === 'string' ? req.query.endpoint.trim() : '';
    const subs = isOwnerScope
      ? await listOwnerWebPushSubscriptions()
      : await listInstitutePushSubscriptions(user.instituteId, true);
    const userSubs = isOwnerScope ? subs : subs.filter((s) => s.userId === user.id);
    res.json({
      scope: isOwnerScope ? 'owner' : 'institute',
      vapidConfigured: cfg.configured,
      vapidPublicKey: cfg.configured ? cfg.publicKey : '',
      subscribedCount: userSubs.length,
      currentDeviceSubscribed: Boolean(
        endpointParam && userSubs.some((s) => s.endpoint === endpointParam)
      ),
    });
  });

  app.post('/api/notifications/subscribe', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const scopeRes = resolvePushScope(req, user, req.body?.scope);
    if (!scopeRes.ok) {
      res.status(scopeRes.status).json({ error: scopeRes.error });
      return;
    }
    const isOwnerScope = scopeRes.isOwnerScope;
    const validated = validatePushSubscriptionInput(req.body);
    if (!validated) {
      res.status(400).json({ error: 'Valid HTTPS Web Push subscription and keys are required.' });
      return;
    }
    if (isOwnerScope) {
      try {
        const allOwnerSubs = await upsertOwnerWebPushSubscription({
          instituteId: PLATFORM_OWNER_INSTITUTE_ID,
          userId: user.id,
          role: 'admin',
          endpoint: validated.endpoint,
          keys: validated.keys,
        });
        const persisted = allOwnerSubs.some((s) => s.endpoint === validated.endpoint);
        if (!persisted) {
          res.status(502).json({ error: 'Owner push subscription could not be verified after saving.' });
          return;
        }
        res.json({
          ok: true,
          scope: 'owner',
          subscribedCount: allOwnerSubs.length,
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Could not persist owner push subscription.',
        });
      }
      return;
    }
    const userAgent =
      typeof req.body?.userAgent === 'string' ? req.body.userAgent.slice(0, 140) : '';
    try {
      const allSubs = await upsertUserPushSubscription({
        instituteId: user.instituteId,
        userId: user.id,
        role: user.role,
        endpoint: validated.endpoint,
        keys: validated.keys,
        userAgent,
      });
      const userSubs = allSubs.filter((s) => s.userId === user.id);
      const persisted = userSubs.some((s) => s.endpoint === validated.endpoint);
      if (!persisted) {
        res.status(502).json({ error: 'Push subscription could not be verified after saving.' });
        return;
      }
      res.json({
        ok: true,
        scope: 'institute',
        subscribedCount: userSubs.length,
      });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Could not persist device push subscription.',
      });
    }
  });

  app.post('/api/notifications/unsubscribe', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const scopeRes = resolvePushScope(req, user, req.body?.scope);
    if (!scopeRes.ok) {
      res.status(scopeRes.status).json({ error: scopeRes.error });
      return;
    }
    const isOwnerScope = scopeRes.isOwnerScope;
    const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint.trim() : '';
    if (!endpoint) {
      res.status(400).json({ error: 'Subscription endpoint is required.' });
      return;
    }
    const removed = isOwnerScope
      ? await removeOwnerWebPushSubscriptions({ endpoints: [endpoint] })
      : await removeInstitutePushSubscriptions({
          instituteId: user.instituteId,
          userId: user.id,
          endpoints: [endpoint],
        });
    res.json({ ok: true, scope: isOwnerScope ? 'owner' : 'institute', removed });
  });

  app.post(
    '/api/notifications/test',
    requireAuth,
    testPushLimiter,
    async (req: AuthedRequest, res) => {
      const user = req.authUser!;
      const scopeRes = resolvePushScope(req, user, req.body?.scope);
      if (!scopeRes.ok) {
        res.status(scopeRes.status).json({ error: scopeRes.error });
        return;
      }
      const isOwnerScope = scopeRes.isOwnerScope;
      const cfg = getWebPushConfig();
      if (!cfg.configured) {
        res.status(400).json({
          error:
            'Web Push server keys (VAPID_PUBLIC_KEY & VAPID_PRIVATE_KEY) are not set on the server yet.',
        });
        return;
      }
      const subs = isOwnerScope
        ? await listOwnerWebPushSubscriptions()
        : (await listInstitutePushSubscriptions(user.instituteId, true)).filter(
            (s) => s.userId === user.id
          );
      if (subs.length === 0) {
        res.status(404).json({
          error:
            'No registered push device found for this account yet. Click Enable Alerts first.',
        });
        return;
      }
      const rawTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
      const rawBody = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
      const result = await sendWebPushToSubscriptions(subs, {
        title: rawTitle.slice(0, 80) || 'EduNex Push Alerts Active',
        body:
          rawBody.slice(0, 180) ||
          (isOwnerScope
            ? 'Owner browser alerts are active. You will receive email and platform alerts here.'
            : `Notifications are working for ${user.displayName}. You will receive notices, fee updates, and attendance alerts.`),
        tab: isOwnerScope ? 'owner_emails' : 'calendar',
        tag: `edunex-test-${user.id}`,
      });
      if (result.expiredEndpoints.length > 0) {
        if (isOwnerScope) {
          await removeOwnerWebPushSubscriptions({ endpoints: result.expiredEndpoints });
        } else {
          await removeInstitutePushSubscriptions({
            instituteId: user.instituteId,
            userId: user.id,
            endpoints: result.expiredEndpoints,
          });
        }
      }
      res.json({
        ok: result.sent > 0,
        sent: result.sent,
        failed: result.failed,
      });
    }
  );

  // Cloudflare R2 Storage Proxy Endpoints (configured in /R2)
  app.get('/api/storage/status', requireAuth, async (_req, res) => {
    const cfg = getR2Config();
    const status = await getCloudStorageStatus();
    res.json({
      r2Configured: cfg.isConfigured,
      bucket: cfg.isConfigured ? 'Cloudflare Worker R2 Gateway' : null,
      endpointConfigured: Boolean(cfg.r2Url),
      fallbackMode: cfg.isConfigured ? 'cloudflare_r2_worker' : 'local_disk_fallback',
      persistenceMode: status.persistenceMode,
      firestoreReachable: status.firestoreReachable,
    });
  });

  app.post('/api/storage/upload', requireAuth, storageUploadLimiter, upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      if (user.role !== 'admin' && user.role !== 'teacher') {
        res.status(403).json({ error: 'Only administrators and teachers may upload files.' });
        return;
      }
      const categoryRaw = String(req.body?.category || 'homework');
      if (!isValidCategory(categoryRaw)) {
        res.status(400).json({ error: 'Invalid upload category.' });
        return;
      }
      if ((categoryRaw === 'logos' || categoryRaw === 'receipts') && user.role !== 'admin') {
        res.status(403).json({ error: 'Only institute administrators may upload logos or payment receipts.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file attached.' });
        return;
      }
      const result = await uploadInstituteObject({
        instituteId: user.instituteId,
        userRole: user.role,
        category: categoryRaw,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        buffer: req.file.buffer,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Upload failed',
      });
    }
  });

  app.get('/api/storage/file', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const key = String(req.query.key || '').trim();
      if (!key) {
        res.status(400).json({ error: 'Missing key query parameter' });
        return;
      }
      const parts = key.split('/');
      if (
        !isKeyOwnedByInstitute(key, user.instituteId) ||
        parts.length !== 3 ||
        !isValidCategory(parts[1]) ||
        !parts[2] ||
        parts[2].startsWith('.')
      ) {
        res.status(403).json({ error: 'Access denied for requested object key.' });
        return;
      }

      const category = parts[1];
      if (category === 'receipts' && user.role !== 'admin') {
        res.status(403).json({ error: 'Only institute administrators may access payment receipts.' });
        return;
      }
      if (user.role === 'student' || user.role === 'parent') {
        if (category === 'reports') {
          res.status(403).json({ error: 'Access denied for this file category.' });
          return;
        }
        if (category === 'students' || category === 'homework') {
          const snap = await loadInstituteSnapshot(user.instituteId);
          if (!snap) {
            res.status(404).json({ error: 'Institute workspace not found.' });
            return;
          }
          const allowedIds = new Set(
            user.role === 'student' && user.studentId ? [user.studentId] : user.linkedStudentIds
          );
          if (user.role === 'parent' && user.phone) {
            for (const s of snap.bucket.students) {
              if (s.guardianPhone && phonesMatch(user.phone, s.guardianPhone)) {
                allowedIds.add(s.id);
              }
            }
          }
          if (category === 'students') {
            const matchesStudentPhoto = snap.bucket.students.some(
              (s) => allowedIds.has(s.id) && s.photoKey === key
            );
            if (!matchesStudentPhoto) {
              res.status(403).json({ error: 'Access denied for requested student photo.' });
              return;
            }
          } else {
            const myClassIds = new Set(
              snap.bucket.students.filter((s) => allowedIds.has(s.id)).map((s) => s.classId)
            );
            const matchesHomeworkAttachment = snap.bucket.homework.some(
              (h) => myClassIds.has(h.classId) && h.attachmentKey === key
            );
            if (!matchesHomeworkAttachment) {
              res.status(403).json({ error: 'Access denied for requested homework attachment.' });
              return;
            }
          }
        }
      }

      const obj = await fetchInstituteObject({
        instituteId: user.instituteId,
        userRole: user.role,
        key,
      });
      if (!obj) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      const safeFileName = sanitizeSegment(parts[2] || 'file');
      res.setHeader('Content-Type', obj.mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(obj.buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/Forbidden|Invalid storage path/i.test(msg)) {
        res.status(403).json({ error: 'Access denied' });
        return;
      }
      res.status(500).json({ error: 'Unable to retrieve file.' });
    }
  });

  function parseValidatedLogoDataUrl(raw: unknown): {
    logo: { buffer: Buffer; mimeType: string } | null;
    error?: string;
  } {
    if (typeof raw !== 'string' || !raw.trim()) {
      return { logo: null };
    }
    if (!raw.startsWith('data:image/')) {
      return { logo: null, error: 'Logo must be a valid PNG or JPEG image.' };
    }
    const match = raw.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      return { logo: null, error: 'Only PNG and JPEG logos are supported.' };
    }
    const rawBuf = Buffer.from(match[2], 'base64');
    if (rawBuf.length === 0 || rawBuf.length > 2 * 1024 * 1024) {
      return { logo: null, error: 'Logo image must be under 2 MB.' };
    }
    const isPng =
      rawBuf.length >= 8 &&
      rawBuf[0] === 0x89 &&
      rawBuf[1] === 0x50 &&
      rawBuf[2] === 0x4e &&
      rawBuf[3] === 0x47 &&
      rawBuf[4] === 0x0d &&
      rawBuf[5] === 0x0a &&
      rawBuf[6] === 0x1a &&
      rawBuf[7] === 0x0a;
    const isJpeg = rawBuf.length >= 3 && rawBuf[0] === 0xff && rawBuf[1] === 0xd8 && rawBuf[2] === 0xff;
    if (!isPng && !isJpeg) {
      return { logo: null, error: 'Logo file content does not match a valid PNG or JPEG image.' };
    }
    return {
      logo: { buffer: rawBuf, mimeType: isPng ? 'image/png' : 'image/jpeg' },
    };
  }

  // Public E-Sheet catalog & PDF generator (accessible to everyone without sign-in)
  app.get('/api/esheet/public/status', async (_req, res) => {
    try {
      const cfg = await getPlatformBillingConfig();
      if (!isFeatureEnabled(cfg, 'esheets')) {
        res.status(503).json({
          code: 'FEATURE_TEMP_UNAVAILABLE',
          error: getFeatureUnavailableMessage('esheets'),
          disabled: true,
        });
        return;
      }
      res.json({
        sheets: (['science', 'maths'] as const).map((id) => ({
          id,
          title: ESHEET_META[id].title,
          subtitle: ESHEET_META[id].subtitle,
          pages: ESHEET_META[id].pages,
          paperSize: ESHEET_META[id].paperSize,
        })),
      });
    } catch {
      res.status(500).json({ error: 'Unable to load E-Sheets status.' });
    }
  });

  async function handlePublicEsheetRender(
    req: express.Request,
    res: express.Response,
    opts: { allowDefaultNameFallback: boolean; disposition: 'attachment' | 'inline' }
  ) {
    try {
      const cfg = await getPlatformBillingConfig();
      if (!isFeatureEnabled(cfg, 'esheets')) {
        res.status(503).json({
          code: 'FEATURE_TEMP_UNAVAILABLE',
          error: getFeatureUnavailableMessage('esheets'),
        });
        return;
      }
      const rawSubject = String(req.params.subject || '').trim().toLowerCase();
      if (rawSubject !== 'science' && rawSubject !== 'maths') {
        res.status(400).json({ error: 'Invalid E-Sheet subject. Choose science or maths.' });
        return;
      }
      const subject = rawSubject as EsheetSubject;

      const body = (req.body || {}) as {
        instituteName?: unknown;
        phone1?: unknown;
        phone2?: unknown;
        showPhone?: unknown;
        showLogo?: unknown;
        watermarkMode?: unknown;
        seriesSubtitle?: unknown;
        primaryColor?: unknown;
        secondaryColor?: unknown;
        accentColor?: unknown;
        logoDataUrl?: unknown;
      };

      const nameCheck = validatePublicEsheetInstituteName(
        typeof body.instituteName === 'string' ? body.instituteName : undefined
      );
      if (!nameCheck.ok && !opts.allowDefaultNameFallback) {
        res.status(400).json({ error: nameCheck.error });
        return;
      }
      const resolvedInstituteName = nameCheck.ok ? nameCheck.value : 'EduNex';

      const showPhone = body.showPhone !== false;
      const showLogo = body.showLogo !== false;
      const phone1 = typeof body.phone1 === 'string' ? body.phone1 : '';
      const phone2 = typeof body.phone2 === 'string' ? body.phone2 : '';

      let logo: { buffer: Buffer; mimeType: string } | null = null;
      if (body.logoDataUrl !== undefined && body.logoDataUrl !== null && body.logoDataUrl !== '') {
        const parsedLogo = parseValidatedLogoDataUrl(body.logoDataUrl);
        if (parsedLogo.error) {
          res.status(400).json({ error: parsedLogo.error });
          return;
        }
        logo = parsedLogo.logo;
      }

      const watermarkMode =
        typeof body.watermarkMode === 'string'
          ? (body.watermarkMode as 'auto' | 'logo' | 'text' | 'none')
          : 'auto';
      const needsLogo = Boolean(logo) && (showLogo || watermarkMode === 'logo');
      const { buffer: masterPdf, source } = await loadMasterEsheetPdf(subject);
      const customized = customizeEsheetPdf(masterPdf, {
        instituteName: resolvedInstituteName,
        phone1,
        phone2,
        showPhone,
        showLogo: showLogo && Boolean(logo),
        watermarkMode,
        seriesSubtitle:
          typeof body.seriesSubtitle === 'string' ? body.seriesSubtitle : undefined,
        primaryColor: normalizeHexColor(
          typeof body.primaryColor === 'string' ? body.primaryColor : undefined,
          DEFAULT_ESHEET_COLORS.primary
        ),
        secondaryColor: normalizeHexColor(
          typeof body.secondaryColor === 'string' ? body.secondaryColor : undefined,
          DEFAULT_ESHEET_COLORS.secondary
        ),
        accentColor: normalizeHexColor(
          typeof body.accentColor === 'string' ? body.accentColor : undefined,
          DEFAULT_ESHEET_COLORS.accent
        ),
        logo: needsLogo ? logo : null,
      });

      const fileName = buildEsheetDownloadFilename(resolvedInstituteName, subject);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('X-ESheet-Source', source);
      res.setHeader('Content-Disposition', `${opts.disposition}; filename="${fileName}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.send(customized);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to generate E-Sheet PDF.',
      });
    }
  }

  app.post(
    '/api/esheet/public/:subject/download',
    publicEsheetLimiter,
    express.json({ limit: '4mb' }),
    async (req, res) => {
      if (!(await enforceAntiBot(req, res, 'esheet'))) return;
      await handlePublicEsheetRender(req, res, { allowDefaultNameFallback: false, disposition: 'attachment' });
    }
  );

  app.post(
    '/api/esheet/public/:subject/preview',
    publicEsheetPreviewLimiter,
    express.json({ limit: '4mb' }),
    (req, res) => void handlePublicEsheetRender(req, res, { allowDefaultNameFallback: true, disposition: 'inline' })
  );

  // Admin E-Sheet PDF download endpoints (customizes clean B&W master stored in R2 /ESheet)
  app.get('/api/esheet/status', requireAuth, async (req: AuthedRequest, res) => {
    const user = req.authUser!;
    if (user.role !== 'admin') {
      res.status(403).json({ error: 'Only institute administrators may access E-Sheets.' });
      return;
    }
    const billingCfg = await getPlatformBillingConfig();
    if (!isFeatureEnabled(billingCfg, 'esheets')) {
      res.status(503).json({
        code: 'FEATURE_TEMP_UNAVAILABLE',
        error: getFeatureUnavailableMessage('esheets'),
        disabled: true,
      });
      return;
    }
    const cfg = getR2Config();
    res.json({
      r2Configured: cfg.isConfigured,
      sheets: (['science', 'maths'] as const).map((id) => ({
        id,
        title: ESHEET_META[id].title,
        subtitle: ESHEET_META[id].subtitle,
        pages: ESHEET_META[id].pages,
      })),
    });
  });

  app.post(
    '/api/esheet/:subject/download',
    requireAuth,
    express.json({ limit: '4mb' }),
    async (req: AuthedRequest, res) => {
      try {
        const user = req.authUser!;
        if (user.role !== 'admin') {
          res.status(403).json({ error: 'Only institute administrators may download E-Sheets.' });
          return;
        }
        const billingCfg = await getPlatformBillingConfig();
        if (!isFeatureEnabled(billingCfg, 'esheets')) {
          res.status(503).json({
            code: 'FEATURE_TEMP_UNAVAILABLE',
            error: getFeatureUnavailableMessage('esheets'),
          });
          return;
        }
        const rawSubject = String(req.params.subject || '').trim().toLowerCase();
        if (rawSubject !== 'science' && rawSubject !== 'maths') {
          res.status(400).json({ error: 'Invalid E-Sheet subject. Choose science or maths.' });
          return;
        }
        const subject = rawSubject as EsheetSubject;

        const snap = await loadInstituteSnapshot(user.instituteId);
        if (!snap) {
          res.status(404).json({ error: 'Institute workspace not found.' });
          return;
        }

        const body = (req.body || {}) as {
          phone1?: unknown;
          phone2?: unknown;
          showPhone?: unknown;
          showLogo?: unknown;
          watermarkMode?: unknown;
          seriesSubtitle?: unknown;
          primaryColor?: unknown;
          secondaryColor?: unknown;
          accentColor?: unknown;
          logoDataUrl?: unknown;
        };

        const showPhone = body.showPhone !== false;
        const showLogo = body.showLogo !== false;
        const watermarkMode =
          typeof body.watermarkMode === 'string'
            ? (body.watermarkMode as 'auto' | 'logo' | 'text' | 'none')
            : 'auto';
        const needsLogoBinary = showLogo || watermarkMode === 'logo' || watermarkMode === 'auto';
        const inst = snap.bucket.institute;
        const phone1 = typeof body.phone1 === 'string' ? body.phone1 : inst.phone;
        const phone2 = typeof body.phone2 === 'string' ? body.phone2 : '';

        let logo: { buffer: Buffer; mimeType: string } | null = null;
        if (needsLogoBinary) {
          if (typeof body.logoDataUrl === 'string' && body.logoDataUrl.startsWith('data:image/')) {
            const match = body.logoDataUrl.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/);
            if (match) {
              const rawBuf = Buffer.from(match[2], 'base64');
              const isPng = rawBuf.length >= 8 && rawBuf[0] === 0x89 && rawBuf[1] === 0x50;
              const isJpeg = rawBuf.length >= 3 && rawBuf[0] === 0xff && rawBuf[1] === 0xd8;
              if (rawBuf.length > 0 && rawBuf.length <= 2 * 1024 * 1024 && (isPng || isJpeg)) {
                logo = { buffer: rawBuf, mimeType: isPng ? 'image/png' : 'image/jpeg' };
              }
            }
          }
          if (!logo && inst.logoKey && isKeyOwnedByInstitute(inst.logoKey, user.instituteId)) {
            const stored = await fetchInstituteObject({
              instituteId: user.instituteId,
              userRole: user.role,
              key: inst.logoKey,
            }).catch(() => null);
            if (stored && (stored.mimeType === 'image/png' || stored.mimeType === 'image/jpeg')) {
              logo = stored;
            }
          }
          if (!logo && typeof inst.logoUrl === 'string' && inst.logoUrl.startsWith('data:image/')) {
            const match = inst.logoUrl.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=\s]+)$/);
            if (match) {
              const rawBuf = Buffer.from(match[2], 'base64');
              if (rawBuf.length > 0 && rawBuf.length <= 2 * 1024 * 1024) {
                logo = { buffer: rawBuf, mimeType: match[1] };
              }
            }
          }
        }

        const { buffer: masterPdf, source } = await loadMasterEsheetPdf(subject);
        const customized = customizeEsheetPdf(masterPdf, {
          instituteName: inst.name,
          phone1,
          phone2,
          showPhone,
          showLogo,
          watermarkMode,
          seriesSubtitle:
            typeof body.seriesSubtitle === 'string' ? body.seriesSubtitle : undefined,
          primaryColor: normalizeHexColor(
            typeof body.primaryColor === 'string' ? body.primaryColor : undefined,
            DEFAULT_ESHEET_COLORS.primary
          ),
          secondaryColor: normalizeHexColor(
            typeof body.secondaryColor === 'string' ? body.secondaryColor : undefined,
            DEFAULT_ESHEET_COLORS.secondary
          ),
          accentColor: normalizeHexColor(
            typeof body.accentColor === 'string' ? body.accentColor : undefined,
            DEFAULT_ESHEET_COLORS.accent
          ),
          logo,
        });

        const fileName = buildEsheetDownloadFilename(inst.name, subject);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('X-ESheet-Source', source);
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Cache-Control', 'no-store');
        res.send(customized);
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to generate E-Sheet PDF.',
        });
      }
    }
  );

  app.post(
    '/api/marks/detect-sheet',
    requireAuth,
    detectSheetLimiter,
    express.json({ limit: '12mb' }),
    async (req: AuthedRequest, res) => {
      try {
        const user = req.authUser!;
        if (user.role !== 'admin' && user.role !== 'teacher') {
          res.status(403).json({
            error: 'Only administrators and teachers can scan filled mark sheets.',
          });
          return;
        }
        const billingCfg = await getPlatformBillingConfig();
        if (!isFeatureEnabled(billingCfg, 'aiScan')) {
          res.status(503).json({
            code: 'FEATURE_TEMP_UNAVAILABLE',
            error: getFeatureUnavailableMessage('aiScan'),
          });
          return;
        }
        const body = (req.body || {}) as {
          imageBase64?: unknown;
          mimeType?: unknown;
          classLabel?: unknown;
          sheetTitle?: unknown;
          students?: unknown;
          subjects?: unknown;
        };

        const imageBase64 = typeof body.imageBase64 === 'string' ? body.imageBase64 : '';
        const mimeType = typeof body.mimeType === 'string' ? body.mimeType : '';
        const classLabel = typeof body.classLabel === 'string' ? body.classLabel.trim().slice(0, 100) : 'Class';
        const sheetTitle = typeof body.sheetTitle === 'string' ? body.sheetTitle.trim().slice(0, 120) : undefined;

        const studentsRaw = Array.isArray(body.students) ? body.students : [];
        const students = studentsRaw
          .slice(0, 250)
          .map((item) => {
            const obj = (item || {}) as Record<string, unknown>;
            return {
              id: String(obj.id || '').slice(0, 100),
              rollNo: String(obj.rollNo || '').slice(0, 32),
              fullName: String(obj.fullName || '').slice(0, 120),
              section: obj.section ? String(obj.section).slice(0, 40) : undefined,
            };
          })
          .filter((s) => s.fullName.trim().length > 0 || s.rollNo.trim().length > 0);

        const subjectsRaw = Array.isArray(body.subjects) ? body.subjects : [];
        const subjects = subjectsRaw
          .slice(0, 40)
          .map((item) => {
            const obj = (item || {}) as Record<string, unknown>;
            const maxVal = Number(obj.maxScore);
            return {
              name: String(obj.name || '').trim().slice(0, 80),
              maxScore: Number.isFinite(maxVal) && maxVal > 0 ? Math.round(maxVal) : null,
            };
          })
          .filter((s) => s.name.length > 0);

        let remainingAiScanCredits = 0;
        try {
          const reserved = await consumeInstituteAiScanCredit(user.instituteId);
          remainingAiScanCredits = reserved.remainingCredits;
        } catch (creditErr) {
          if (creditErr instanceof Error && creditErr.message === 'FEATURE_TEMP_UNAVAILABLE') {
            res.status(503).json({
              code: 'FEATURE_TEMP_UNAVAILABLE',
              error: getFeatureUnavailableMessage('aiScan'),
            });
            return;
          }
          if (creditErr instanceof Error && creditErr.message === 'NO_AI_SCAN_CREDITS') {
            res.status(402).json({
              code: 'NO_AI_SCAN_CREDITS',
              error:
                'No AI Mark Sheet scan credits remaining. Purchase an AI Scan Pack in Settings -> Plan & Billing. Manual mark sheets remain free.',
            });
            return;
          }
          if (creditErr instanceof Error && /not found/i.test(creditErr.message)) {
            res.status(404).json({ error: 'Institute workspace not found.' });
            return;
          }
          throw creditErr;
        }

        let detected;
        try {
          detected = await detectHandwrittenMarksheet({
            imageBase64,
            mimeType,
            classLabel,
            sheetTitle,
            students,
            subjects,
          });
        } catch (scanErr) {
          await refundInstituteAiScanCredit(user.instituteId).catch(() => undefined);
          throw scanErr;
        }
        res.json({ ok: true, detected, remainingAiScanCredits });
      } catch (err) {
        if (err instanceof MarksheetVisionError) {
          res.status(err.status).json({ error: err.message });
          return;
        }
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to detect marks from sheet.',
        });
      }
    }
  );

  // ── Subscription Plans, Add-Ons & Manual PKR Billing ────────────────────────
  app.get('/api/billing/catalog', billingCatalogLimiter, async (req, res) => {
    try {
      const config = await getPlatformBillingConfig();
      const { updatedBy: _omitOwnerEmail, ...publicConfig } = config;
      if (req.query.compact === '1') {
        res.json({ c: packBillingConfig(publicConfig) });
        return;
      }
      res.json({ config: publicConfig });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load billing catalog.',
      });
    }
  });

  app.get('/api/billing/me', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const [billingSnap, snap] = await Promise.all([
        getBillingStateSnapshot(
          user.role === 'admin' ? { instituteId: user.instituteId } : undefined,
        ),
        loadInstituteSnapshot(user.instituteId),
      ]);
      if (!snap) {
        res.status(404).json({ error: 'Institute workspace not found.' });
        return;
      }
      const config = billingSnap.config;
      const subscription = normalizeSubscription(snap.bucket.institute.subscription, config);
      const studentCount = snap.bucket.students.length;
      const requests = user.role === 'admin' ? billingSnap.requests : [];
      const nowMs = Date.now();
      const access = getSubscriptionAccessState(
        subscription,
        snap.bucket.institute.createdAt,
        nowMs,
        config,
      );
      const effectiveStudentLimit = access.effectiveStudentLimit;
      const proDesignActive = isProDesignActive(subscription, nowMs);
      const expiredPaid = access.isPaidExpired;
      const trialExpired = access.isTrialExpired;
      const isSuperAdmin = isVerifiedSuperAdminRequest(user, req.authTokenPayload);

      if (req.query.compact === '1') {
        const payload: CompactBillingMeResponse = {
          c: packBillingConfig(config),
          s: packSubscription(subscription, config),
          n: studentCount,
          l: effectiveStudentLimit,
          pd: proDesignActive ? 1 : 0,
          ex: expiredPaid ? 1 : 0,
          te: trialExpired ? 1 : 0,
          ...(snap.bucket.institute.createdAt ? { ca: snap.bucket.institute.createdAt } : {}),
          rq: packBillingRequestsTable(requests),
          sa: isSuperAdmin ? 1 : 0,
        };
        res.json(payload);
        return;
      }

      res.json({
        config,
        subscription,
        studentCount,
        effectiveStudentLimit,
        proDesignActive,
        isExpiredPaidPlan: expiredPaid,
        isTrialExpired: trialExpired,
        accessState: access,
        instituteCreatedAt: snap.bucket.institute.createdAt,
        requests,
        isSuperAdmin,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load billing information.',
      });
    }
  });

  app.post('/api/billing/requests', requireAuth, billingRequestLimiter, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      if (user.role !== 'admin') {
        res.status(403).json({ error: 'Only institute administrators can submit billing payments.' });
        return;
      }
      const snap = await loadInstituteSnapshot(user.instituteId);
      if (!snap) {
        res.status(404).json({ error: 'Institute workspace not found.' });
        return;
      }
      const body = (req.body || {}) as Record<string, unknown>;
      const compactMode = req.query.compact === '1';

      const validPaidPlans = new Set<string>(VALID_PLAN_IDS.filter((id) => id !== 'free'));
      const rawPlan = typeof body.p === 'string' ? CODE_TO_PLAN[body.p] || body.p : body.planId;
      const planIdRaw = typeof rawPlan === 'string' ? rawPlan.trim() : '';
      const planId = validPaidPlans.has(planIdRaw)
        ? (planIdRaw as Exclude<PlanId, 'free'>)
        : null;

      const validCycles = new Set(['none', '3m', '6m', '12m']);
      const rawCycle =
        typeof body.cy === 'string' ? CODE_TO_CYCLE[body.cy] || body.cy : body.billingCycle;
      const cycleRaw = typeof rawCycle === 'string' ? rawCycle.trim() : '3m';
      const billingCycle = (validCycles.has(cycleRaw) ? cycleRaw : '3m') as BillingCycle;

      const validMethods = new Set(['jazzcash', 'easypaisa', 'bank']);
      const rawMethod =
        typeof body.m === 'string' ? CODE_TO_METHOD[body.m] || body.m : body.paymentMethod;
      const methodRaw = typeof rawMethod === 'string' ? rawMethod.trim() : '';
      if (!validMethods.has(methodRaw)) {
        res.status(400).json({ error: 'Select a valid payment method (JazzCash, EasyPaisa, or Bank).' });
        return;
      }

      const rawProofKey = body.pk ?? body.proofKey;
      let proofKey: string | undefined;
      if (typeof rawProofKey === 'string' && rawProofKey.trim()) {
        const candidate = rawProofKey.trim();
        const parts = candidate.split('/');
        if (
          !isKeyOwnedByInstitute(candidate, user.instituteId) ||
          parts.length !== 3 ||
          parts[1] !== 'receipts' ||
          !parts[2] ||
          parts[2].startsWith('.') ||
          parts[2].includes('\\')
        ) {
          res.status(400).json({ error: 'Invalid receipt proof file reference.' });
          return;
        }
        proofKey = candidate;
      }

      const paRaw = body.pa ?? body.paymentAccountId;
      const smsRaw = body.sm ?? body.smsPackId;
      const aiRaw = body.ai ?? body.aiScanPackId;
      const pdRaw = body.pd ?? body.includeProDesign;
      const txRaw = body.t ?? body.transactionRef;
      const rnRaw = body.rn ?? body.senderName;
      const rpRaw = body.rp ?? body.senderPhone;
      const l4Raw = body.l4 ?? body.senderAccountLast4;
      const sbkRaw = body.sbk ?? body.senderBank;
      const taRaw = body.ta ?? body.transactionAt;
      const nRaw = body.n ?? body.note;
      const pmRaw = body.pm ?? body.proofMimeType;
      const pfRaw = body.pf ?? body.proofFileName;

      const request = await createBillingRequest({
        instituteId: user.instituteId,
        instituteName: snap.bucket.institute.name,
        instituteCode: snap.bucket.institute.code,
        submittedByUserId: user.id,
        submittedByName: user.displayName,
        submittedByEmail: user.email,
        quoteInput: {
          planId,
          billingCycle,
          smsPackId: typeof smsRaw === 'string' && smsRaw.trim() ? smsRaw.trim() : null,
          includeProDesign: pdRaw === true || pdRaw === 1,
          aiScanPackId: typeof aiRaw === 'string' && aiRaw.trim() ? aiRaw.trim() : null,
        },
        paymentMethod: methodRaw as PaymentMethod,
        paymentAccountId: typeof paRaw === 'string' && paRaw.trim() ? paRaw.trim() : undefined,
        transactionRef: typeof txRaw === 'string' ? txRaw : '',
        senderName: typeof rnRaw === 'string' ? rnRaw : '',
        senderPhone: typeof rpRaw === 'string' ? rpRaw : undefined,
        senderAccountLast4: typeof l4Raw === 'string' ? l4Raw : undefined,
        senderBank: typeof sbkRaw === 'string' ? sbkRaw : undefined,
        transactionAt: typeof taRaw === 'string' ? taRaw : undefined,
        note: typeof nRaw === 'string' ? nRaw : undefined,
        proofKey,
        proofMimeType: typeof pmRaw === 'string' ? pmRaw : undefined,
        proofFileName: typeof pfRaw === 'string' ? pfRaw : undefined,
      });

      const billingCfg = await getPlatformBillingConfig();
      const autoVerifyEnabled = isAccountAutoVerifyEnabled(
        billingCfg,
        request.paymentMethod,
        request.paymentAccountId,
      );

      let finalRequest = request;
      let activatedSubscription = null;
      let verificationMessage: string | undefined;

      const mimeCandidate = (request.proofMimeType || '').split(';')[0].trim().toLowerCase();
      const isImageProof =
        Boolean(request.proofKey) &&
        (mimeCandidate === 'image/webp' ||
          mimeCandidate === 'image/jpeg' ||
          mimeCandidate === 'image/jpg' ||
          mimeCandidate === 'image/png');

      if (autoVerifyEnabled && isImageProof && request.proofKey && getWaFlowConfig().configured) {
        try {
          const proofObj = await fetchInstituteObject({
            instituteId: user.instituteId,
            userRole: 'admin',
            key: request.proofKey,
          });
          if (proofObj && proofObj.buffer.length > 0) {
            const wf = await verifyPaymentScreenshotWithWaFlow({
              orderId: request.id,
              expectedAmount: request.quote.totalAmountPkr,
              imageBase64: proofObj.buffer.toString('base64'),
              mimeType:
                (proofObj.mimeType || '').split(';')[0].trim().toLowerCase() ||
                mimeCandidate ||
                'image/webp',
              phone: (request.senderPhone || user.phone || '').trim(),
              callbackUrl: resolveWaFlowCallbackUrl(req),
            });
            const resolvedMessage =
              wf.result.action === 'pending'
                ? AUTO_VERIFY_PENDING_MESSAGE
                : wf.result.message;
            const applied = await applyWaFlowVerificationResult({
              orderId: request.id,
              action: wf.result.action,
              verificationStatus: wf.result.verificationStatus,
              message: resolvedMessage,
              reportedAmount: wf.result.reportedAmount,
            });
            finalRequest = applied.request;
            activatedSubscription = applied.subscription;
            verificationMessage = applied.request.verificationReason || resolvedMessage;
          }
        } catch (wfErr) {
          const fallbackMsg =
            wfErr instanceof Error
              ? `${wfErr.message} Saved for Super Admin approval.`
              : 'Automatic verification unavailable; saved for Super Admin approval.';
          const applied = await applyWaFlowVerificationResult({
            orderId: request.id,
            action: 'manual_review',
            verificationStatus: 'error',
            message: fallbackMsg,
          }).catch(() => null);
          if (applied) finalRequest = applied.request;
          verificationMessage = fallbackMsg;
        }
      } else if (autoVerifyEnabled) {
        const applied = await applyWaFlowVerificationResult({
          orderId: request.id,
          action: 'pending',
          verificationStatus: 'pending',
          message: AUTO_VERIFY_PENDING_MESSAGE,
        }).catch(() => null);
        if (applied) finalRequest = applied.request;
        verificationMessage = AUTO_VERIFY_PENDING_MESSAGE;
      }

      if (compactMode) {
        res.status(201).json({
          r: packBillingRequest(finalRequest),
          av: autoVerifyEnabled ? 1 : 0,
          ...(activatedSubscription ? { s: packSubscription(activatedSubscription) } : {}),
          ...(verificationMessage ? { vm: verificationMessage } : {}),
        });
        return;
      }

      res.status(201).json({
        request: finalRequest,
        autoVerifyEnabled,
        ...(activatedSubscription ? { subscription: activatedSubscription } : {}),
        ...(verificationMessage ? { verificationMessage } : {}),
        requests: await listBillingRequests({ instituteId: user.instituteId }),
      });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to submit payment request.',
      });
    }
  });

  const waflowStatusLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 30,
    message: 'Too many verification status checks. Please wait a moment and try again.',
    keyFn: (req) => `waflow-status:${(req as AuthedRequest).authUser?.id || getClientIp(req)}`,
  });

  app.get(
    '/api/billing/requests/:orderId/verification-status',
    requireAuth,
    waflowStatusLimiter,
    async (req: AuthedRequest, res) => {
      try {
        const user = req.authUser!;
        const orderId = String(req.params.orderId || '').trim();
        if (!orderId) {
          res.status(400).json({ error: 'Order ID is required.' });
          return;
        }
        const existing = await getBillingRequestById(orderId);
        if (!existing) {
          res.status(404).json({ error: 'Payment request not found.' });
          return;
        }
        const owner = isVerifiedSuperAdminRequest(user, req.authTokenPayload);
        if (!owner && (user.role !== 'admin' || existing.instituteId !== user.instituteId)) {
          res.status(403).json({ error: 'Only institute admins or platform owners can check payment status.' });
          return;
        }

        if (existing.status === 'approved') {
          const message = existing.verificationReason || 'Payment verified and activated.';
          if (req.query.compact === '1') {
            res.json({ r: packBillingRequest(existing), vm: message });
            return;
          }
          res.json({ request: existing, message, status: existing.status, verificationStatus: existing.verificationStatus || 'verified' });
          return;
        }

        if (existing.status === 'rejected') {
          const message = existing.rejectionReason || 'Payment request was rejected.';
          if (req.query.compact === '1') {
            res.json({ r: packBillingRequest(existing), vm: message });
            return;
          }
          res.json({ request: existing, message, status: existing.status });
          return;
        }

        const wfCfg = getWaFlowConfig();
        if (!wfCfg.configured) {
          res.status(503).json({
            error: 'Automatic payment verification is not configured on the server.',
            code: 'WAFLOW_NOT_CONFIGURED',
          });
          return;
        }

        const check = await checkPaymentStatusWithWaFlow(orderId);
        if (!check.ok) {
          res.status(502).json({ error: check.error });
          return;
        }

        const applied = await applyWaFlowVerificationResult({
          orderId,
          action: check.result.action,
          verificationStatus: check.result.verificationStatus,
          message: check.result.message,
          reportedAmount: check.result.reportedAmount,
        });
        const responseMessage = applied.request.verificationReason || check.result.message;

        if (req.query.compact === '1') {
          res.json({
            r: packBillingRequest(applied.request),
            ...(applied.subscription ? { s: packSubscription(applied.subscription) } : {}),
            vm: responseMessage,
          });
          return;
        }
        res.json({
          request: applied.request,
          ...(applied.subscription ? { subscription: applied.subscription } : {}),
          status: applied.request.status,
          verificationStatus: applied.request.verificationStatus,
          message: responseMessage,
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Unable to check payment verification status.',
        });
      }
    },
  );

  const waflowCallbackLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 120,
    message: 'Too many WaFlow callbacks.',
    keyFn: (req) => `waflow-cb:${getClientIp(req)}`,
  });

  app.post(
    '/api/payments/waflow-callback',
    waflowCallbackLimiter,
    express.raw({ type: ['application/json', 'application/*+json'], limit: '1mb' }),
    async (req: Request, res: Response) => {
      const secret = (process.env.PAYMENT_RECEIPT_SECRET || '').trim();
      if (!secret) {
        res.status(503).json({
          error: 'PAYMENT_RECEIPT_SECRET is not configured on the server.',
          code: 'WAFLOW_SECRET_NOT_CONFIGURED',
        });
        return;
      }
      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Expected raw JSON request body.' });
        return;
      }
      if (!verifyWaFlowSignature(req.body, req.headers['x-waflow-signature'], secret)) {
        res.status(401).json({ error: 'Invalid X-WaFlow-Signature header.' });
        return;
      }

      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(req.body.toString('utf8')) as Record<string, unknown>;
      } catch {
        res.status(400).json({ error: 'Invalid JSON payload.' });
        return;
      }

      const source = typeof payload.source === 'string' ? payload.source.trim().toLowerCase() : 'edunex';
      if (source && source !== 'edunex') {
        res.status(400).json({ error: 'Unsupported payment source.' });
        return;
      }

      const orderId = typeof payload.orderId === 'string' ? payload.orderId.trim() : '';
      if (!orderId) {
        res.status(400).json({ error: 'orderId is required.' });
        return;
      }

      const classified = classifyWaFlowResponse(payload, {
        requireVerifiedFlag: false,
        expectedOrderId: orderId,
      });
      try {
        const applied = await applyWaFlowVerificationResult({
          orderId,
          action: classified.action,
          verificationStatus: classified.verificationStatus,
          message: classified.message,
          reportedAmount: classified.reportedAmount,
        });
        res.json({
          ok: true,
          orderId,
          status: applied.request.status,
          verificationStatus: applied.request.verificationStatus,
          activated: Boolean(applied.newlyApproved),
          alreadyApproved: Boolean(applied.alreadyApproved),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to process callback.';
        if (/not found/i.test(msg)) {
          res.status(404).json({ error: msg });
          return;
        }
        res.status(500).json({ error: msg });
      }
    },
  );

  app.get('/api/super-admin/billing/overview', requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const overview = await buildSuperAdminBillingOverview();
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
      const validStatuses: BillingRequestStatus[] = ['pending', 'approved', 'rejected'];
      const filteredRequests = validStatuses.includes(statusFilter as BillingRequestStatus)
        ? overview.requests.filter((r) => r.status === statusFilter)
        : overview.requests;

      if (req.query.compact === '1') {
        const payload: CompactSuperAdminOverviewResponse = {
          st: packOverviewStats(overview.stats),
          c: packBillingConfig(overview.config),
          rq: packBillingRequestsTable(filteredRequests),
          ins: packInstituteSummaryTable(overview.institutes, overview.config),
        };
        res.json(payload);
        return;
      }

      res.json({
        ...overview,
        requests: filteredRequests,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load Super Admin billing console.',
      });
    }
  });

  app.get('/api/super-admin/billing/proof/:requestId', requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const request = await getBillingRequestById(String(req.params.requestId || ''));
      if (!request || !request.proofKey) {
        res.status(404).json({ error: 'Receipt proof not found for this request.' });
        return;
      }
      const parts = request.proofKey.split('/');
      if (
        !isKeyOwnedByInstitute(request.proofKey, request.instituteId) ||
        parts.length !== 3 ||
        parts[1] !== 'receipts'
      ) {
        res.status(403).json({ error: 'Receipt key ownership verification failed.' });
        return;
      }
      const obj = await fetchInstituteObject({
        instituteId: request.instituteId,
        userRole: 'admin',
        key: request.proofKey,
      });
      if (!obj) {
        res.status(404).json({ error: 'Receipt proof file not found in storage.' });
        return;
      }
      const safeName = sanitizeSegment(request.proofFileName || parts[2] || 'receipt');
      res.setHeader('Content-Type', obj.mimeType || request.proofMimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Cache-Control', 'private, max-age=120');
      res.send(obj.buffer);
    } catch (err) {
      res.status(404).json({
        error: err instanceof Error ? err.message : 'Unable to load proof file.',
      });
    }
  });

  app.get('/api/super-admin/institutes/:instituteId/details', requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const instituteId = String(req.params.instituteId || '').trim();
      if (!instituteId) {
        res.status(400).json({ error: 'Institute ID is required.' });
        return;
      }
      const details = await getOwnerInstituteDetails(instituteId);
      if (!details) {
        res.status(404).json({ error: 'Institute workspace not found.' });
        return;
      }
      res.json({ details });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Unable to load institute details.',
      });
    }
  });

  app.post('/api/super-admin/billing/requests/:requestId/approve', requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const reviewer = req.authUser!;
      const result = await approveBillingRequest(
        String(req.params.requestId || ''),
        reviewer.email,
        reviewer.id,
      );
      if (req.query.compact === '1') {
        res.json({
          r: packBillingRequest(result.request),
          s: packSubscription(result.subscription),
        });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to approve payment request.',
      });
    }
  });

  app.post('/api/super-admin/billing/requests/:requestId/reject', requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const reviewer = req.authUser!;
      const body = (req.body || {}) as { reason?: unknown; rr?: unknown };
      const reasonRaw = body.rr ?? body.reason;
      const reason = typeof reasonRaw === 'string' ? reasonRaw : '';
      const request = await rejectBillingRequest(
        String(req.params.requestId || ''),
        reason,
        reviewer.email,
      );
      if (req.query.compact === '1') {
        res.json({ r: packBillingRequest(request) });
        return;
      }
      res.json({ request });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to reject payment request.',
      });
    }
  });

  app.patch('/api/super-admin/billing/institutes/:instituteId', requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const reviewer = req.authUser!;
      const instituteId = String(req.params.instituteId || '').trim();
      if (!instituteId) {
        res.status(400).json({ error: 'Institute ID is required.' });
        return;
      }
      const body = (req.body || {}) as {
        p?: string;
        sl?: number | null;
        ex?: string | null;
        pe?: string | null;
        sd?: number;
        ad?: number;
        planId?: PlanId;
        studentLimit?: number | null;
        expiresAt?: string | null;
        proDesignExpiresAt?: string | null;
        smsCredits?: number;
        smsCreditsDelta?: number;
        aiScanCredits?: number;
        aiScanCreditsDelta?: number;
      };
      const planId =
        typeof body.p === 'string'
          ? (CODE_TO_PLAN[body.p] || body.p) as PlanId
          : body.planId;
      const subscription = await overrideInstituteSubscription({
        instituteId,
        reviewedByEmail: reviewer.email,
        reviewedByUserId: reviewer.id,
        planId,
        studentLimit: body.sl !== undefined ? body.sl : body.studentLimit,
        expiresAt: body.ex !== undefined ? body.ex : body.expiresAt,
        proDesignExpiresAt: body.pe !== undefined ? body.pe : body.proDesignExpiresAt,
        smsCredits: body.smsCredits,
        smsCreditsDelta: body.sd !== undefined ? body.sd : body.smsCreditsDelta,
        aiScanCredits: body.aiScanCredits,
        aiScanCreditsDelta: body.ad !== undefined ? body.ad : body.aiScanCreditsDelta,
      });
      if (req.query.compact === '1') {
        res.json({ s: packSubscription(subscription) });
        return;
      }
      res.json({ subscription });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to update institute subscription.',
      });
    }
  });

  app.put('/api/super-admin/billing/config', requireSuperAdmin, async (req: AuthedRequest, res) => {
    try {
      const reviewer = req.authUser!;
      const rawBody = (req.body || {}) as Record<string, unknown>;
      const patch =
        'fl' in rawBody && Array.isArray(rawBody.p)
          ? unpackBillingConfig(rawBody as unknown as CompactBillingConfig)
          : rawBody;
      const config = await updatePlatformBillingConfig(patch, reviewer.email);
      if (req.query.compact === '1') {
        res.json({ c: packBillingConfig(config) });
        return;
      }
      res.json({ config });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to save billing configuration.',
      });
    }
  });

  // Owner / Super Admin Resend Emails Console
  const ownerEmailSendLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 30,
    message: 'Too many emails sent in a short time. Please wait a minute before sending more.',
    keyFn: (req) => `owner-email:${req.authUser?.id || getClientIp(req)}`,
  });

  app.get('/api/super-admin/emails/status', requireSuperAdmin, async (_req: AuthedRequest, res) => {
    const cfg = getResendConfig();
    if (!cfg.configured) {
      res.json({
        configured: false,
        defaultFrom: cfg.fromEmail,
        domains: [],
      });
      return;
    }
    const domainsResult = await listResendDomains();
    res.json({
      configured: true,
      defaultFrom: cfg.fromEmail,
      domains: domainsResult.ok ? domainsResult.data : [],
      domainsError: domainsResult.ok ? null : domainsResult.error,
    });
  });

  app.get('/api/super-admin/emails', requireSuperAdmin, async (req: AuthedRequest, res) => {
    const box = parseResendBox(req.query.box);
    const limit = clampResendLimit(req.query.limit);
    const after = typeof req.query.after === 'string' ? req.query.after : undefined;
    const before = typeof req.query.before === 'string' ? req.query.before : undefined;

    const result = await listResendEmails({ box, limit, after, before });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json(result.data);
  });

  app.get('/api/super-admin/emails/:box/:id', requireSuperAdmin, async (req: AuthedRequest, res) => {
    const rawBox = String(req.params.box || '');
    if (rawBox !== 'sent' && rawBox !== 'received' && rawBox !== 'inbox') {
      res.status(400).json({ error: 'Invalid mailbox type. Use "sent" or "received".' });
      return;
    }
    const box = parseResendBox(rawBox);
    const id = String(req.params.id || '').trim();
    const result = await getResendEmailDetail({ box, id });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error, code: result.code });
      return;
    }
    res.json({ email: result.data });
  });

  app.get(
    '/api/super-admin/emails/received/:id/attachments/:attachmentId',
    requireSuperAdmin,
    async (req: AuthedRequest, res) => {
      const emailId = String(req.params.id || '').trim();
      const attachmentId = String(req.params.attachmentId || '').trim();
      const result = await getResendReceivedAttachment({ emailId, attachmentId });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.json({ attachment: result.data });
    },
  );

  app.post(
    '/api/super-admin/emails/send',
    requireSuperAdmin,
    ownerEmailSendLimiter,
    async (req: AuthedRequest, res) => {
      const body = (req.body || {}) as {
        from?: unknown;
        to?: unknown;
        cc?: unknown;
        bcc?: unknown;
        replyTo?: unknown;
        subject?: unknown;
        text?: unknown;
        inReplyTo?: unknown;
        useBrandedTemplate?: unknown;
      };
      const result = await sendOwnerEmailViaResend({
        from: body.from,
        to: body.to,
        cc: body.cc,
        bcc: body.bcc,
        replyTo: body.replyTo,
        subject: body.subject,
        text: body.text,
        inReplyTo: body.inReplyTo,
        useBrandedTemplate:
          typeof body.useBrandedTemplate === 'boolean' ? body.useBrandedTemplate : true,
      });
      if (!result.ok) {
        res.status(result.status).json({ error: result.error, code: result.code });
        return;
      }
      res.status(201).json({ email: result.data });
    },
  );

  // Owner FCM Device Token & Web Push Management (for Resend new-email push alerts)
  app.get('/api/super-admin/emails/fcm-status', requireSuperAdmin, async (_req: AuthedRequest, res) => {
    const webhookCfg = getResendWebhookConfig();
    const messaging = getAdminMessaging();
    const webPushCfg = getWebPushConfig();
    const { tokens, webPushSubs, storage } = await loadOwnerAlertsSnapshot();
    res.json({
      webhookConfigured: webhookCfg.configured,
      messagingReady: Boolean(messaging),
      storageMode: storage.storageMode,
      r2Configured: storage.r2Configured,
      r2Healthy: storage.r2Healthy,
      firestoreAvailable: storage.firestoreAvailable,
      lastCloudError: storage.lastCloudError,
      webPushConfigured: webPushCfg.configured,
      webPushPublicKey: webPushCfg.configured ? webPushCfg.publicKey : '',
      webPushCount: webPushSubs.length,
      activeCount: tokens.filter((t) => t.active).length,
      tokens,
    });
  });

  app.post('/api/super-admin/emails/fcm-token', requireSuperAdmin, async (req: AuthedRequest, res) => {
    const body = (req.body || {}) as {
      token?: unknown;
      platform?: unknown;
      deviceLabel?: unknown;
    };
    if (!isValidFcmToken(body.token)) {
      res.status(400).json({ error: 'Please provide a valid FCM device registration token.' });
      return;
    }
    const rawPlatform = typeof body.platform === 'string' ? body.platform.toLowerCase().trim() : 'android';
    const platform: OwnerFcmPlatform =
      rawPlatform === 'web' || rawPlatform === 'ios' ? rawPlatform : 'android';
    const deviceLabel = typeof body.deviceLabel === 'string' ? body.deviceLabel : undefined;

    try {
      const summary = await upsertOwnerFcmToken({
        token: body.token,
        ownerEmail: req.authUser?.email || '',
        ownerUid: req.authUser?.firebaseUid || req.authUser?.id || 'owner',
        platform,
        deviceLabel,
      });
      const storage = getOwnerFcmStorageStatus();
      res.status(201).json({ token: summary, storageMode: storage.storageMode });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to persist FCM device token.',
      });
    }
  });

  app.delete('/api/super-admin/emails/fcm-token/:id', requireSuperAdmin, async (req: AuthedRequest, res) => {
    const id = String(req.params.id || '').trim();
    if (!/^fcm_[a-f0-9]{16,64}$/.test(id)) {
      res.status(400).json({ error: 'Invalid FCM token ID.' });
      return;
    }
    try {
      const removed = await removeOwnerFcmTokenById(id);
      if (!removed) {
        res.status(404).json({ error: 'FCM device token not found.' });
        return;
      }
      res.json({ ok: true, id });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Failed to remove FCM device token.',
      });
    }
  });

  // Resend Inbound Email Webhook -> FCM Push to Active Owner Token(s)
  const resendWebhookLimiter = createRateLimiter({
    windowMs: 60_000,
    max: 120,
    message: 'Too many webhook requests.',
    keyFn: (req) => `resend-webhook:${getClientIp(req)}`,
  });
  const resendWebhookDedupe = new EmailWebhookDedupeCache({
    ttlMs: 10 * 60 * 1000,
    maxEntries: 2000,
  });

  app.post(
    '/api/webhooks/resend',
    resendWebhookLimiter,
    express.raw({ type: ['application/json', 'application/*+json'], limit: '2mb' }),
    async (req: Request, res: Response) => {
      const cfg = getResendWebhookConfig();
      if (!cfg.configured) {
        res.status(503).json({
          error: 'Resend webhook secret is not configured on the server.',
          code: 'WEBHOOK_SECRET_NOT_CONFIGURED',
        });
        return;
      }

      if (!Buffer.isBuffer(req.body)) {
        res.status(400).json({ error: 'Expected raw JSON webhook body.' });
        return;
      }

      const verify = verifyResendWebhookSignature({
        rawBody: req.body,
        headers: {
          svixId: req.headers['svix-id'],
          svixTimestamp: req.headers['svix-timestamp'],
          svixSignature: req.headers['svix-signature'],
          webhookId: req.headers['webhook-id'],
          webhookTimestamp: req.headers['webhook-timestamp'],
          webhookSignature: req.headers['webhook-signature'],
        },
        secret: cfg.secret,
      });
      if (!verify.ok) {
        res.status(verify.status).json({ error: verify.error, code: verify.code });
        return;
      }

      let payload: unknown;
      try {
        payload = JSON.parse(req.body.toString('utf8'));
      } catch {
        res.status(400).json({ error: 'Invalid JSON webhook payload.' });
        return;
      }

      const eventType =
        payload && typeof payload === 'object' && 'type' in payload
          ? String((payload as { type?: unknown }).type || '')
          : '';
      const alertEvent = parseResendWebhookAlertEvent(payload);
      if (!alertEvent) {
        res.json({ ok: true, ignored: true, type: eventType || 'unknown' });
        return;
      }

      const dedupeKey = alertEvent.emailId
        ? `email:${alertEvent.type}:${alertEvent.emailId}`
        : `svix:${verify.msgId}`;
      if (resendWebhookDedupe.checkAndMark(dedupeKey)) {
        res.json({
          ok: true,
          duplicate: true,
          type: alertEvent.type,
          emailId: alertEvent.emailId || null,
        });
        return;
      }

      const {
        activeTokens,
        webPushSubs: ownerWebPushSubs,
        storage,
      } = await loadOwnerAlertsSnapshot();
      const webPushCfg = getWebPushConfig();

      if (activeTokens.length === 0 && ownerWebPushSubs.length === 0) {
        resendWebhookDedupe.remove(dedupeKey);
        res.json({
          ok: true,
          handled: true,
          skipped: true,
          reason: 'no_active_owner_fcm_tokens',
          storageMode: storage.storageMode,
          type: alertEvent.type,
          emailId: alertEvent.emailId || null,
          activeTokens: 0,
          sent: 0,
          failed: 0,
          deactivated: 0,
          webPushSubscriptions: 0,
          webPushSent: 0,
          webPushFailed: 0,
          webPushExpired: 0,
        });
        return;
      }

      const messaging = activeTokens.length > 0 ? getAdminMessaging() : null;
      const canSendFcm = Boolean(activeTokens.length > 0 && messaging);
      const canSendWebPush = Boolean(ownerWebPushSubs.length > 0 && webPushCfg.configured);

      if (!canSendFcm && !canSendWebPush) {
        resendWebhookDedupe.remove(dedupeKey);
        res.json({
          ok: true,
          handled: true,
          skipped: true,
          reason: activeTokens.length > 0 ? 'fcm_messaging_unavailable' : 'web_push_unavailable',
          storageMode: storage.storageMode,
          type: alertEvent.type,
          emailId: alertEvent.emailId || null,
          activeTokens: activeTokens.length,
          sent: 0,
          failed: 0,
          deactivated: 0,
          webPushSubscriptions: ownerWebPushSubs.length,
          webPushSent: 0,
          webPushFailed: 0,
          webPushExpired: 0,
        });
        return;
      }

      try {
        const alertPayload = buildResendEventFcmNotification(alertEvent);

        let fcmTotal = activeTokens.length;
        let fcmSent = 0;
        let fcmFailed = 0;
        let fcmDeactivated = 0;

        let webPushSent = 0;
        let webPushFailed = 0;
        let webPushExpired = 0;

        if (canSendFcm && messaging) {
          const delivery = await sendFcmMulticastNotification({
            tokens: activeTokens,
            payload: alertPayload,
            messaging,
          });
          fcmTotal = delivery.totalTokens;
          fcmSent = delivery.sent;
          fcmFailed = delivery.failed;
          fcmDeactivated = delivery.invalidTokens.length;

          if (delivery.invalidTokens.length > 0) {
            await deactivateOwnerFcmTokens(
              delivery.invalidTokens,
              delivery.firstErrorCode || 'unregistered'
            );
          }
          if (delivery.sentTokens.length > 0) {
            await markOwnerFcmTokensNotified(delivery.sentTokens);
          }
        }

        if (canSendWebPush) {
          const isUrgent =
            alertEvent.type === 'email.bounced' ||
            alertEvent.type === 'email.complained' ||
            alertEvent.type === 'email.failed';
          const wpDelivery = await sendWebPushToSubscriptions(ownerWebPushSubs, {
            title: alertPayload.title,
            body: alertPayload.body,
            tab: 'owner_emails',
            itemId: alertEvent.emailId || '',
            url: '/?tab=owner_emails',
            tag: alertPayload.tag,
            priority: isUrgent ? 'urgent' : 'normal',
            renotify: isUrgent,
          });
          webPushSent = wpDelivery.sent;
          webPushFailed = wpDelivery.failed;
          webPushExpired = wpDelivery.expiredEndpoints.length;
          if (wpDelivery.expiredEndpoints.length > 0) {
            await removeOwnerWebPushSubscriptions({
              endpoints: wpDelivery.expiredEndpoints,
            });
          }
        }

        const totalSent = fcmSent + webPushSent;
        const totalFailed = fcmFailed + webPushFailed;
        const totalInvalidated = fcmDeactivated + webPushExpired;
        if (totalSent === 0 && totalFailed > 0 && totalInvalidated === 0) {
          resendWebhookDedupe.remove(dedupeKey);
        }

        res.json({
          ok: true,
          handled: true,
          storageMode: storage.storageMode,
          type: alertEvent.type,
          emailId: alertEvent.emailId || null,
          activeTokens: fcmTotal,
          sent: fcmSent,
          failed: fcmFailed,
          deactivated: fcmDeactivated,
          webPushSubscriptions: ownerWebPushSubs.length,
          webPushSent,
          webPushFailed,
          webPushExpired,
        });
      } catch (err) {
        resendWebhookDedupe.remove(dedupeKey);
        console.error('[webhook/resend] Failed to dispatch push alerts:', err);
        res.status(500).json({ error: 'Failed to dispatch push alert notification.' });
      }
    },
  );

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api] Unhandled server error:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: 'Server error occurred. Please try again.' });
    }
  });

  return app;
}

async function startServer() {
  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    app.get('/version.json', async (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      const info = await resolveVersionPayload();
      res.json(info);
    });
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders(res, filePath) {
          if (filePath.endsWith('index.html') || filePath.endsWith('version.json')) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    fs.mkdirSync(path.resolve(process.cwd(), 'data'), { recursive: true });
    console.log(`Campus server running on http://0.0.0.0:${PORT}`);
  });

  for (const sig of ['SIGTERM', 'SIGINT'] as const) {
    process.once(sig, () => {
      void flushPendingReceiptSaves().finally(() => process.exit(0));
    });
  }
}

if (!process.env.VERCEL && process.env.DISABLE_SERVER_LISTEN !== 'true') {
  void startServer();
}
