import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type {
  BillingInstituteSummary,
  BillingOverviewStats,
  BillingPaymentRequest,
  BillingQuoteInput,
  BillingRequestStatus,
  InstituteSubscription,
  OwnerInstituteDetails,
  PaymentAccountConfig,
  PaymentMethod,
  PlanId,
  PlatformBillingConfig,
} from '../src/types/billing.ts';
import {
  applyApprovedQuoteToSubscription,
  computeBillingQuote,
  cycleToMonths,
  DEFAULT_PLATFORM_BILLING_CONFIG,
  getEffectiveStudentLimit,
  isExpiredPaidPlan,
  isPaidPlanActive,
  isProDesignActive,
  normalizeSubscription,
} from '../src/utils/billing.ts';
import {
  listPublicInstitutes,
  loadInstituteSnapshot,
  saveInstituteSnapshot,
  withInstituteLock,
} from './cloudStore.ts';

interface PlatformBillingState {
  schemaVersion: 1;
  config: PlatformBillingConfig;
  requests: BillingPaymentRequest[];
  updatedAt: string;
}

function getBillingDataDir(): string {
  return process.env.STORE_DIR
    ? path.resolve(process.env.STORE_DIR)
    : process.env.VERCEL
      ? path.join(os.tmpdir(), 'campus-data')
      : path.resolve(process.cwd(), 'data');
}

function getBillingFilePath(): string {
  return path.resolve(getBillingDataDir(), 'platform-billing.json');
}

let memoryBillingState: PlatformBillingState | null = null;
let loadedBillingFilePath: string | null = null;
let billingLockQueue: Promise<unknown> = Promise.resolve();

function withBillingLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = billingLockQueue.then(fn, fn);
  billingLockQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function cloneDefaultConfig(): PlatformBillingConfig {
  return JSON.parse(JSON.stringify(DEFAULT_PLATFORM_BILLING_CONFIG)) as PlatformBillingConfig;
}

export const DEFAULT_OWNER_EMAILS = [
  'asmatullah9327@gmail.com',
  'asmatdevad@gmail.com',
] as const;

export const PLATFORM_OWNER_INSTITUTE_ID = '__platform_owner__';

function normalizeEmailList(raw: string | undefined): Set<string> {
  const set = new Set<string>(DEFAULT_OWNER_EMAILS);
  if (!raw) return set;
  for (const part of raw.split(/[,\s;]+/)) {
    const cleaned = part.trim().toLowerCase();
    if (cleaned && cleaned.includes('@')) {
      set.add(cleaned);
    }
  }
  return set;
}

export function getSuperAdminStatus(email: string | undefined | null): {
  isSuperAdmin: boolean;
  configured: boolean;
} {
  const allowlist = normalizeEmailList(process.env.SUPER_ADMIN_EMAILS);
  if (allowlist.size === 0) {
    return { isSuperAdmin: false, configured: false };
  }
  const normalized = (email || '').trim().toLowerCase();
  if (!normalized) {
    return { isSuperAdmin: false, configured: true };
  }
  return { isSuperAdmin: allowlist.has(normalized), configured: true };
}

export function isSuperAdminEmail(email: string | undefined | null): boolean {
  return getSuperAdminStatus(email).isSuperAdmin;
}

function loadBillingState(): PlatformBillingState {
  const billingFile = getBillingFilePath();
  if (memoryBillingState && loadedBillingFilePath === billingFile) return memoryBillingState;
  loadedBillingFilePath = billingFile;
  try {
    if (fs.existsSync(billingFile)) {
      const raw = fs.readFileSync(billingFile, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PlatformBillingState>;
      if (parsed && parsed.config && Array.isArray(parsed.requests)) {
        memoryBillingState = {
          schemaVersion: 1,
          config: sanitizeLoadedConfig(parsed.config),
          requests: parsed.requests,
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        };
        return memoryBillingState;
      }
    }
  } catch {
    // Fall back to default catalog if file is unreadable or corrupt
  }
  memoryBillingState = {
    schemaVersion: 1,
    config: cloneDefaultConfig(),
    requests: [],
    updatedAt: new Date().toISOString(),
  };
  saveBillingState(memoryBillingState);
  return memoryBillingState;
}

function saveBillingState(state: PlatformBillingState): void {
  const dataDir = getBillingDataDir();
  const billingFile = path.resolve(dataDir, 'platform-billing.json');
  state.updatedAt = new Date().toISOString();
  memoryBillingState = state;
  loadedBillingFilePath = billingFile;
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmpFile = `${billingFile}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmpFile, billingFile);
  } catch {
    // Serverless read-only filesystems keep in-memory state across warm calls
  }
}

function sanitizeLoadedConfig(raw: PlatformBillingConfig): PlatformBillingConfig {
  const defaults = cloneDefaultConfig();
  return {
    currency: 'PKR',
    freeStudentLimit:
      typeof raw.freeStudentLimit === 'number' && Number.isFinite(raw.freeStudentLimit) && raw.freeStudentLimit > 0
        ? Math.floor(raw.freeStudentLimit)
        : defaults.freeStudentLimit,
    plans: Array.isArray(raw.plans) && raw.plans.length === 4 ? raw.plans : defaults.plans,
    smsPacks: Array.isArray(raw.smsPacks) && raw.smsPacks.length > 0 ? raw.smsPacks : defaults.smsPacks,
    aiScanPacks:
      Array.isArray(raw.aiScanPacks) && raw.aiScanPacks.length > 0 ? raw.aiScanPacks : defaults.aiScanPacks,
    proDesign: raw.proDesign?.pricing ? raw.proDesign : defaults.proDesign,
    paymentAccounts:
      Array.isArray(raw.paymentAccounts) && raw.paymentAccounts.length > 0
        ? raw.paymentAccounts
        : defaults.paymentAccounts,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : defaults.updatedAt,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

function sanitizePositiveInt(value: unknown, fallback: number, min = 0, max = 100_000_000): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function sanitizeShortText(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

export function getPlatformBillingConfig(): PlatformBillingConfig {
  const state = loadBillingState();
  return JSON.parse(JSON.stringify(state.config)) as PlatformBillingConfig;
}

export async function updatePlatformBillingConfig(
  patch: Partial<PlatformBillingConfig>,
  updatedByEmail: string,
): Promise<PlatformBillingConfig> {
  return withBillingLock(async () => {
    const state = loadBillingState();
    const current = state.config;

    const freeStudentLimit = sanitizePositiveInt(
      patch.freeStudentLimit,
      current.freeStudentLimit,
      1,
      10000,
    );

    const plans = current.plans.map((existing) => {
      const incoming = Array.isArray(patch.plans)
        ? patch.plans.find((p) => p && p.id === existing.id)
        : undefined;
      if (!incoming) return existing;
      const studentLimit =
        existing.id === 'free'
          ? freeStudentLimit
          : incoming.studentLimit === null
            ? null
            : sanitizePositiveInt(incoming.studentLimit, existing.studentLimit ?? 250, 1, 100000);
      return {
        ...existing,
        name: sanitizeShortText(incoming.name, 60) || existing.name,
        tagline: sanitizeShortText(incoming.tagline, 140) || existing.tagline,
        studentLimit,
        pricing:
          existing.id === 'free'
            ? { '3m': 0, '6m': 0, '12m': 0 }
            : {
                '3m': sanitizePositiveInt(incoming.pricing?.['3m'], existing.pricing['3m'], 0),
                '6m': sanitizePositiveInt(incoming.pricing?.['6m'], existing.pricing['6m'], 0),
                '12m': sanitizePositiveInt(incoming.pricing?.['12m'], existing.pricing['12m'], 0),
              },
        features: Array.isArray(incoming.features)
          ? incoming.features
              .map((f) => sanitizeShortText(f, 120))
              .filter(Boolean)
              .slice(0, 8)
          : existing.features,
      };
    });

    const smsPacks = Array.isArray(patch.smsPacks) && patch.smsPacks.length > 0
      ? patch.smsPacks.slice(0, 6).map((pack, idx) => {
          const fallback = current.smsPacks[idx] || current.smsPacks[0];
          const credits = sanitizePositiveInt(pack?.credits, fallback.credits, 1, 1_000_000);
          return {
            id: sanitizeShortText(pack?.id, 32).replace(/[^a-zA-Z0-9_-]/g, '') || `sms_${credits}`,
            label: sanitizeShortText(pack?.label, 60) || `${credits.toLocaleString('en-PK')} SMS Pack`,
            credits,
            pricePkr: sanitizePositiveInt(pack?.pricePkr, fallback.pricePkr, 0),
          };
        })
      : current.smsPacks;

    const aiScanPacks = Array.isArray(patch.aiScanPacks) && patch.aiScanPacks.length > 0
      ? patch.aiScanPacks.slice(0, 6).map((pack, idx) => {
          const fallback = current.aiScanPacks[idx] || current.aiScanPacks[0];
          const credits = sanitizePositiveInt(pack?.credits, fallback.credits, 1, 1_000_000);
          return {
            id: sanitizeShortText(pack?.id, 32).replace(/[^a-zA-Z0-9_-]/g, '') || `ai_${credits}`,
            label: sanitizeShortText(pack?.label, 60) || `${credits.toLocaleString('en-PK')} AI Scans`,
            credits,
            pricePkr: sanitizePositiveInt(pack?.pricePkr, fallback.pricePkr, 0),
          };
        })
      : current.aiScanPacks;

    const proDesign = patch.proDesign
      ? {
          name: sanitizeShortText(patch.proDesign.name, 60) || current.proDesign.name,
          tagline: sanitizeShortText(patch.proDesign.tagline, 140) || current.proDesign.tagline,
          pricing: {
            '3m': sanitizePositiveInt(patch.proDesign.pricing?.['3m'], current.proDesign.pricing['3m'], 0),
            '6m': sanitizePositiveInt(patch.proDesign.pricing?.['6m'], current.proDesign.pricing['6m'], 0),
            '12m': sanitizePositiveInt(patch.proDesign.pricing?.['12m'], current.proDesign.pricing['12m'], 0),
          },
          features: Array.isArray(patch.proDesign.features)
            ? patch.proDesign.features
                .map((f) => sanitizeShortText(f, 120))
                .filter(Boolean)
                .slice(0, 8)
            : current.proDesign.features,
        }
      : current.proDesign;

    const allowedMethods: PaymentMethod[] = ['jazzcash', 'easypaisa', 'bank'];
    const paymentAccounts: PaymentAccountConfig[] = allowedMethods.map((method) => {
      const existing =
        current.paymentAccounts.find((a) => a.method === method) ||
        DEFAULT_PLATFORM_BILLING_CONFIG.paymentAccounts.find((a) => a.method === method)!;
      const incoming = Array.isArray(patch.paymentAccounts)
        ? patch.paymentAccounts.find((a) => a && a.method === method)
        : undefined;
      if (!incoming) return existing;
      return {
        method,
        label: sanitizeShortText(incoming.label, 40) || existing.label,
        accountTitle: sanitizeShortText(incoming.accountTitle, 100) || existing.accountTitle,
        accountNumber: sanitizeShortText(incoming.accountNumber, 60) || existing.accountNumber,
        ...(method === 'bank'
          ? {
              bankName: sanitizeShortText(incoming.bankName, 80) || existing.bankName || '',
              iban: sanitizeShortText(incoming.iban, 60) || existing.iban || '',
            }
          : {}),
        instructions: sanitizeShortText(incoming.instructions, 240) || existing.instructions || '',
      };
    });

    const nextConfig: PlatformBillingConfig = {
      currency: 'PKR',
      freeStudentLimit,
      plans,
      smsPacks,
      aiScanPacks,
      proDesign,
      paymentAccounts,
      updatedAt: new Date().toISOString(),
      updatedBy: updatedByEmail,
    };

    state.config = nextConfig;
    saveBillingState(state);
    return JSON.parse(JSON.stringify(nextConfig)) as PlatformBillingConfig;
  });
}

export function listBillingRequests(filters?: {
  instituteId?: string;
  status?: BillingRequestStatus;
}): BillingPaymentRequest[] {
  const state = loadBillingState();
  return state.requests
    .filter((req) => {
      if (filters?.instituteId && req.instituteId !== filters.instituteId) return false;
      if (filters?.status && req.status !== filters.status) return false;
      return true;
    })
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export function getBillingRequestById(requestId: string): BillingPaymentRequest | null {
  const state = loadBillingState();
  return state.requests.find((r) => r.id === requestId) || null;
}

export async function createBillingRequest(params: {
  instituteId: string;
  instituteName: string;
  instituteCode: string;
  submittedByUserId: string;
  submittedByName: string;
  submittedByEmail?: string;
  quoteInput: BillingQuoteInput;
  paymentMethod: PaymentMethod;
  transactionRef: string;
  senderName: string;
  senderPhone?: string;
  note?: string;
  proofKey?: string;
  proofMimeType?: string;
  proofFileName?: string;
}): Promise<BillingPaymentRequest> {
  return withBillingLock(async () => {
    const state = loadBillingState();
    const quote = computeBillingQuote(state.config, params.quoteInput);
    if (quote.isEmpty || quote.totalAmountPkr <= 0) {
      throw new Error('Select a paid plan or at least one add-on before submitting a payment request.');
    }

    const txRef = sanitizeShortText(params.transactionRef, 80);
    if (txRef.length < 4) {
      throw new Error('Enter a valid transaction reference / TID (at least 4 characters).');
    }

    const senderName = sanitizeShortText(params.senderName, 100);
    if (senderName.length < 2) {
      throw new Error('Enter the sender account name.');
    }

    const txRefLower = txRef.toLowerCase();
    const duplicate = state.requests.find(
      (r) =>
        r.status !== 'rejected' &&
        r.paymentMethod === params.paymentMethod &&
        r.transactionRef.trim().toLowerCase() === txRefLower,
    );
    if (duplicate) {
      throw new Error(
        `Transaction ID "${txRef}" has already been submitted (${duplicate.status}). Contact support if this is a separate transfer.`,
      );
    }

    const request: BillingPaymentRequest = {
      id: `pay_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      instituteId: params.instituteId,
      instituteName: sanitizeShortText(params.instituteName, 120),
      instituteCode: sanitizeShortText(params.instituteCode, 24),
      submittedByUserId: params.submittedByUserId,
      submittedByName: sanitizeShortText(params.submittedByName, 100),
      submittedByEmail: params.submittedByEmail ? sanitizeShortText(params.submittedByEmail, 120) : undefined,
      quote,
      paymentMethod: params.paymentMethod,
      transactionRef: txRef,
      senderName,
      senderPhone: params.senderPhone ? sanitizeShortText(params.senderPhone, 40) : undefined,
      note: params.note ? sanitizeShortText(params.note, 400) : undefined,
      proofKey: params.proofKey ? sanitizeShortText(params.proofKey, 240) : undefined,
      proofMimeType: params.proofMimeType ? sanitizeShortText(params.proofMimeType, 80) : undefined,
      proofFileName: params.proofFileName ? sanitizeShortText(params.proofFileName, 120) : undefined,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    state.requests.unshift(request);
    saveBillingState(state);
    return request;
  });
}

export async function approveBillingRequest(
  requestId: string,
  reviewedByEmail: string,
  reviewedByUserId: string,
): Promise<{ request: BillingPaymentRequest; subscription: InstituteSubscription }> {
  return withBillingLock(async () => {
    const state = loadBillingState();
    const request = state.requests.find((r) => r.id === requestId);
    if (!request) {
      throw new Error('Payment request not found.');
    }
    if (request.status !== 'pending') {
      throw new Error(`Request has already been ${request.status}.`);
    }

    const appliedSub = await withInstituteLock(request.instituteId, async () => {
      const snap = await loadInstituteSnapshot(request.instituteId);
      if (!snap) {
        throw new Error('Target institute workspace could not be found.');
      }
      const prevBucket = structuredClone(snap.bucket);
      const nextSub = applyApprovedQuoteToSubscription(
        snap.bucket.institute.subscription,
        request.quote,
        state.config,
        reviewedByEmail,
      );
      snap.bucket.institute.subscription = nextSub;
      await saveInstituteSnapshot({
        instituteId: request.instituteId,
        prevBucket,
        nextBucket: snap.bucket,
        prevUsers: snap.users,
        nextUsers: snap.users,
        changedShards: ['roster'],
        auditEvent: {
          action: 'DATA_UPDATED',
          actorId: reviewedByUserId,
          actorName: reviewedByEmail,
          actorRole: 'super_admin',
          category: 'billing',
          summary: `Approved payment ${request.transactionRef} (${request.quote.totalAmountPkr.toLocaleString('en-PK')} PKR)`,
        },
      });
      return nextSub;
    });

    request.status = 'approved';
    request.reviewedAt = new Date().toISOString();
    request.reviewedByEmail = reviewedByEmail;
    request.appliedSubscription = appliedSub;
    saveBillingState(state);

    return { request, subscription: appliedSub };
  });
}

export async function rejectBillingRequest(
  requestId: string,
  reason: string,
  reviewedByEmail: string,
): Promise<BillingPaymentRequest> {
  return withBillingLock(async () => {
    const state = loadBillingState();
    const request = state.requests.find((r) => r.id === requestId);
    if (!request) {
      throw new Error('Payment request not found.');
    }
    if (request.status !== 'pending') {
      throw new Error(`Request has already been ${request.status}.`);
    }
    const cleanReason = sanitizeShortText(reason, 300);
    if (cleanReason.length < 3) {
      throw new Error('Provide a clear reason for rejecting this payment proof.');
    }
    request.status = 'rejected';
    request.rejectionReason = cleanReason;
    request.reviewedAt = new Date().toISOString();
    request.reviewedByEmail = reviewedByEmail;
    saveBillingState(state);
    return request;
  });
}

export async function overrideInstituteSubscription(params: {
  instituteId: string;
  reviewedByEmail: string;
  reviewedByUserId: string;
  planId?: PlanId;
  studentLimit?: number | null;
  expiresAt?: string | null;
  proDesignExpiresAt?: string | null;
  smsCredits?: number;
  smsCreditsDelta?: number;
  aiScanCredits?: number;
  aiScanCreditsDelta?: number;
}): Promise<InstituteSubscription> {
  const config = getPlatformBillingConfig();
  return withInstituteLock(params.instituteId, async () => {
    const snap = await loadInstituteSnapshot(params.instituteId);
    if (!snap) {
      throw new Error('Institute workspace not found.');
    }
    const current = normalizeSubscription(snap.bucket.institute.subscription, config);
    const next: InstituteSubscription = {
      ...current,
      updatedAt: new Date().toISOString(),
      updatedBy: params.reviewedByEmail,
    };

    const validPlans: PlanId[] = ['free', 'standard', 'growth', 'unlimited'];
    if (params.planId && validPlans.includes(params.planId)) {
      next.planId = params.planId;
      const planCfg = config.plans.find((p) => p.id === params.planId);
      if (params.studentLimit === undefined && planCfg) {
        next.studentLimit = planCfg.studentLimit;
      }
      if (params.planId === 'free' && params.expiresAt === undefined) {
        next.expiresAt = null;
      }
    }

    if (params.studentLimit !== undefined) {
      next.studentLimit =
        params.studentLimit === null
          ? null
          : sanitizePositiveInt(params.studentLimit, current.studentLimit ?? 50, 1, 100000);
    }

    if (params.expiresAt !== undefined) {
      if (params.expiresAt === null || params.expiresAt === '') {
        next.expiresAt = null;
      } else if (!Number.isNaN(Date.parse(params.expiresAt))) {
        next.expiresAt = new Date(params.expiresAt).toISOString();
      }
    }

    if (params.proDesignExpiresAt !== undefined) {
      if (params.proDesignExpiresAt === null || params.proDesignExpiresAt === '') {
        next.proDesignExpiresAt = null;
      } else if (!Number.isNaN(Date.parse(params.proDesignExpiresAt))) {
        next.proDesignExpiresAt = new Date(params.proDesignExpiresAt).toISOString();
      }
    }

    if (typeof params.smsCreditsDelta === 'number' && Number.isFinite(params.smsCreditsDelta)) {
      const delta = Math.round(params.smsCreditsDelta);
      next.smsCredits = Math.max(0, next.smsCredits + delta);
      if (delta > 0) {
        next.totalSmsCreditsIssued = (next.totalSmsCreditsIssued ?? current.smsCredits) + delta;
      }
    } else if (typeof params.smsCredits === 'number' && Number.isFinite(params.smsCredits)) {
      const absolute = Math.max(0, Math.round(params.smsCredits));
      const diff = absolute - next.smsCredits;
      next.smsCredits = absolute;
      if (diff > 0) {
        next.totalSmsCreditsIssued = (next.totalSmsCreditsIssued ?? current.smsCredits) + diff;
      }
    }

    if (typeof params.aiScanCreditsDelta === 'number' && Number.isFinite(params.aiScanCreditsDelta)) {
      const delta = Math.round(params.aiScanCreditsDelta);
      next.aiScanCredits = Math.max(0, next.aiScanCredits + delta);
      if (delta > 0) {
        next.totalAiScanCreditsIssued =
          (next.totalAiScanCreditsIssued ?? current.aiScanCredits) + delta;
      }
    } else if (typeof params.aiScanCredits === 'number' && Number.isFinite(params.aiScanCredits)) {
      const absolute = Math.max(0, Math.round(params.aiScanCredits));
      const diff = absolute - next.aiScanCredits;
      next.aiScanCredits = absolute;
      if (diff > 0) {
        next.totalAiScanCreditsIssued =
          (next.totalAiScanCreditsIssued ?? current.aiScanCredits) + diff;
      }
    }

    const prevBucket = structuredClone(snap.bucket);
    snap.bucket.institute.subscription = next;
    await saveInstituteSnapshot({
      instituteId: params.instituteId,
      prevBucket,
      nextBucket: snap.bucket,
      prevUsers: snap.users,
      nextUsers: snap.users,
      changedShards: ['roster'],
      auditEvent: {
        action: 'DATA_UPDATED',
        actorId: params.reviewedByUserId,
        actorName: params.reviewedByEmail,
        actorRole: 'super_admin',
        category: 'billing',
        summary: `Updated subscription override (${next.planId})`,
      },
    });
    return next;
  });
}

export async function consumeInstituteAiScanCredit(
  instituteId: string,
): Promise<{ remainingCredits: number }> {
  const config = getPlatformBillingConfig();
  return withInstituteLock(instituteId, async () => {
    const snap = await loadInstituteSnapshot(instituteId);
    if (!snap) {
      throw new Error('Institute workspace not found.');
    }
    const current = normalizeSubscription(snap.bucket.institute.subscription, config);
    if (current.aiScanCredits < 1) {
      throw new Error('NO_AI_SCAN_CREDITS');
    }
    const prevBucket = structuredClone(snap.bucket);
    const next: InstituteSubscription = {
      ...current,
      aiScanCredits: current.aiScanCredits - 1,
      updatedAt: new Date().toISOString(),
    };
    snap.bucket.institute.subscription = next;
    await saveInstituteSnapshot({
      instituteId,
      prevBucket,
      nextBucket: snap.bucket,
      prevUsers: snap.users,
      nextUsers: snap.users,
      changedShards: ['roster'],
    });
    return { remainingCredits: next.aiScanCredits };
  });
}

export async function buildSuperAdminBillingOverview(): Promise<{
  stats: BillingOverviewStats;
  config: PlatformBillingConfig;
  requests: BillingPaymentRequest[];
  institutes: BillingInstituteSummary[];
}> {
  const config = getPlatformBillingConfig();
  const requests = listBillingRequests();
  const metas = await listPublicInstitutes(500);
  const nowMs = Date.now();

  const pendingByInst = new Map<string, number>();
  let pendingRequests = 0;
  let approvedRequests = 0;
  let rejectedRequests = 0;
  let totalApprovedRevenuePkr = 0;
  let estimatedMrrPkr = 0;

  for (const r of requests) {
    if (r.status === 'pending') {
      pendingRequests += 1;
      pendingByInst.set(r.instituteId, (pendingByInst.get(r.instituteId) || 0) + 1);
    } else if (r.status === 'approved') {
      approvedRequests += 1;
      totalApprovedRevenuePkr += r.quote.totalAmountPkr || 0;
    } else if (r.status === 'rejected') {
      rejectedRequests += 1;
    }
  }

  const institutes: BillingInstituteSummary[] = [];
  let activePaidInstitutes = 0;
  let totalStudents = 0;
  let totalTeachers = 0;
  let totalClasses = 0;
  let totalSmsCreditsIssued = 0;
  let totalAiScanCreditsIssued = 0;

  for (const meta of metas) {
    const sub = normalizeSubscription(meta.institute.subscription, config);
    const paidActive = isPaidPlanActive(sub, nowMs);
    if (paidActive) {
      activePaidInstitutes += 1;
      const planCfg = config.plans.find((p) => p.id === sub.planId);
      const months = cycleToMonths(sub.lastBillingCycle || '3m') || 3;
      const cyclePrice =
        planCfg?.pricing[
          sub.lastBillingCycle === '6m' || sub.lastBillingCycle === '12m'
            ? sub.lastBillingCycle
            : '3m'
        ] || 0;
      estimatedMrrPkr += Math.round(cyclePrice / months);
    }
    const studentCount = meta.counts?.students ?? 0;
    const teacherCount = meta.counts?.teachers ?? 0;
    const classCount = meta.counts?.classes ?? 0;
    totalStudents += studentCount;
    totalTeachers += teacherCount;
    totalClasses += classCount;
    totalSmsCreditsIssued += sub.totalSmsCreditsIssued ?? sub.smsCredits;
    totalAiScanCreditsIssued += sub.totalAiScanCreditsIssued ?? sub.aiScanCredits;

    institutes.push({
      instituteId: meta.institute.id,
      name: meta.institute.name,
      code: meta.institute.code,
      instituteType: meta.institute.instituteType || 'School',
      academicYear: meta.institute.academicYear,
      email: meta.institute.email,
      phone: meta.institute.phone,
      createdAt: meta.institute.createdAt,
      studentCount,
      teacherCount,
      classCount,
      effectiveStudentLimit: getEffectiveStudentLimit(sub, nowMs, config),
      proDesignActive: isProDesignActive(sub, nowMs),
      isExpiredPaidPlan: isExpiredPaidPlan(sub, nowMs),
      subscription: sub,
      pendingRequestCount: pendingByInst.get(meta.institute.id) || 0,
      lastUpdatedAt: meta.updatedAt || sub.updatedAt,
    });
  }

  institutes.sort((a, b) => {
    if (b.pendingRequestCount !== a.pendingRequestCount) {
      return b.pendingRequestCount - a.pendingRequestCount;
    }
    return b.studentCount - a.studentCount;
  });

  return {
    stats: {
      pendingRequests,
      approvedRequests,
      rejectedRequests,
      activePaidInstitutes,
      totalInstitutes: institutes.length,
      totalStudents,
      totalTeachers,
      totalClasses,
      estimatedMrrPkr,
      totalApprovedRevenuePkr,
      totalSmsCreditsIssued,
      totalAiScanCreditsIssued,
    },
    config,
    requests,
    institutes,
  };
}

export async function getOwnerInstituteDetails(
  instituteId: string,
): Promise<OwnerInstituteDetails | null> {
  const config = getPlatformBillingConfig();
  const snap = await loadInstituteSnapshot(instituteId);
  if (!snap) return null;
  const b = snap.bucket;

  const classStudentCounts = new Map<string, number>();
  for (const stu of b.students) {
    classStudentCounts.set(stu.classId, (classStudentCounts.get(stu.classId) || 0) + 1);
  }

  let totalBilledPkr = 0;
  let totalCollectedPkr = 0;
  let paidCount = 0;
  let unpaidOrPartialCount = 0;
  for (const inv of b.fees) {
    const netAmount = Math.max(0, (inv.amountDue || 0) - (inv.discount || 0));
    const paid = Math.max(0, inv.amountPaid || 0);
    totalBilledPkr += netAmount;
    totalCollectedPkr += paid;
    if (inv.status === 'paid' || (netAmount > 0 && paid >= netAmount)) {
      paidCount += 1;
    } else {
      unpaidOrPartialCount += 1;
    }
  }

  return {
    instituteId: b.institute.id,
    name: b.institute.name,
    code: b.institute.code,
    instituteType: b.institute.instituteType || 'School',
    academicYear: b.institute.academicYear,
    address: b.institute.address,
    phone: b.institute.phone,
    email: b.institute.email,
    createdAt: b.institute.createdAt,
    counts: {
      students: b.students.length,
      teachers: b.teachers.length,
      classes: b.classes.length,
      subjects: b.subjects.length,
      attendanceRecords: b.attendance.length,
      classTests: (b.classTests || []).length,
      grades: b.grades.length,
      announcements: b.announcements.length,
      calendarEvents: b.calendarEvents.length,
      feeInvoices: b.fees.length,
      payrollRecords: b.payroll.length,
    },
    fees: {
      totalBilledPkr: Math.round(totalBilledPkr),
      totalCollectedPkr: Math.round(totalCollectedPkr),
      totalPendingPkr: Math.max(0, Math.round(totalBilledPkr - totalCollectedPkr)),
      paidCount,
      unpaidOrPartialCount,
    },
    classes: b.classes.map((cls) => ({
      id: cls.id,
      name: cls.name,
      gradeLevel: cls.gradeLevel,
      section: cls.section,
      studentCount: classStudentCounts.get(cls.id) || 0,
    })),
    teachers: b.teachers.map((t) => ({
      id: t.id,
      fullName: t.fullName,
      phone: t.phone,
      email: t.email,
      subjectFocus: Array.isArray(t.subjects) ? t.subjects.join(', ') : undefined,
    })),
    subscription: normalizeSubscription(b.institute.subscription, config),
  };
}
