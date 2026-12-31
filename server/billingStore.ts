import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fetchInstituteShard, putInstituteShard } from './r2Client.ts';
import { getR2Config } from './r2Config.ts';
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
  PaymentVerificationStatus,
  PlanId,
  PlatformBillingConfig,
} from '../src/types/billing.ts';
import {
  applyApprovedQuoteToSubscription,
  computeBillingQuote,
  cycleToMonths,
  DEFAULT_PLATFORM_BILLING_CONFIG,
  findDisabledAddonInQuote,
  getEffectiveStudentLimit,
  getFeatureLabel,
  getPaymentAccountDisplayLabel,
  getPaymentAccountId,
  getSubscriptionAccessState,
  isExpiredPaidPlan,
  isFeatureEnabled,
  isPaidPlanActive,
  isPaymentAccountAutoVerifyEnabled,
  isPaymentAccountEnabled,
  isProDesignActive,
  MAX_BANK_ACCOUNTS,
  normalizeDisabledFeatures,
  normalizePaymentAccounts,
  normalizeSubscription,
  sanitizeLast4Digits,
  sanitizePaymentAccountId,
  sanitizePaymentLogoUrl,
  validatePaymentSubmissionInput,
  VALID_PLAN_IDS,
} from '../src/utils/billing.ts';
import {
  type CompactBillingShardDoc,
  packBillingConfig,
  packBillingRequestsTable,
  unpackBillingConfig,
  unpackBillingRequestsTable,
} from '../src/utils/billingCompact.ts';
import {
  listPublicInstitutes,
  loadInstituteSnapshot,
  saveInstituteSnapshot,
  withInstituteLock,
} from './cloudStore.ts';
import { assertR2ShardSizeLimit, R2_REGISTRY_TENANT } from './r2PartitionStore.ts';

interface PlatformBillingState {
  schemaVersion: 2;
  config: PlatformBillingConfig;
  requests: BillingPaymentRequest[];
  updatedAt: string;
}

const BILLING_CACHE_TTL_MS = 25_000;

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
let loadedBillingKey: string | null = null;
let loadedBillingAt = 0;
let inFlightBillingLoad: Promise<PlatformBillingState> | null = null;
let billingLockQueue: Promise<unknown> = Promise.resolve();

function getBillingCacheKey(): string {
  const r2 = getR2Config();
  return r2.isConfigured ? `r2:${r2.r2Url}` : `fs:${getBillingFilePath()}`;
}

export function invalidateBillingCache(): void {
  memoryBillingState = null;
  loadedBillingKey = null;
  loadedBillingAt = 0;
  inFlightBillingLoad = null;
}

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

function sanitizeLoadedConfig(raw: PlatformBillingConfig): PlatformBillingConfig {
  const defaults = cloneDefaultConfig();
  const expectedIds = new Set<PlanId>(defaults.plans.map((p) => p.id));
  const hasCurrentCatalog =
    Array.isArray(raw.plans) &&
    raw.plans.length === defaults.plans.length &&
    raw.plans.every((p) => expectedIds.has(p.id));
  return {
    currency: 'PKR',
    freeStudentLimit:
      hasCurrentCatalog &&
      typeof raw.freeStudentLimit === 'number' &&
      Number.isFinite(raw.freeStudentLimit) &&
      raw.freeStudentLimit > 0
        ? Math.floor(raw.freeStudentLimit)
        : defaults.freeStudentLimit,
    trialDays:
      hasCurrentCatalog &&
      typeof raw.trialDays === 'number' &&
      Number.isFinite(raw.trialDays) &&
      raw.trialDays >= 1
        ? Math.min(365, Math.floor(raw.trialDays))
        : defaults.trialDays,
    plans: hasCurrentCatalog ? raw.plans : defaults.plans,
    smsPacks: Array.isArray(raw.smsPacks) && raw.smsPacks.length > 0 ? raw.smsPacks : defaults.smsPacks,
    aiScanPacks:
      Array.isArray(raw.aiScanPacks) && raw.aiScanPacks.length > 0 ? raw.aiScanPacks : defaults.aiScanPacks,
    proDesign: raw.proDesign?.pricing ? raw.proDesign : defaults.proDesign,
    paymentAccounts: normalizePaymentAccounts(raw.paymentAccounts),
    disabledFeatures: normalizeDisabledFeatures(raw.disabledFeatures),
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : defaults.updatedAt,
    ...(typeof raw.updatedBy === 'string' && raw.updatedBy ? { updatedBy: raw.updatedBy } : {}),
  };
}

function packBillingDoc(state: PlatformBillingState): CompactBillingShardDoc {
  return {
    v: 2,
    u: state.updatedAt,
    c: packBillingConfig(state.config),
    r: packBillingRequestsTable(state.requests),
  };
}

function unpackBillingDoc(raw: unknown): PlatformBillingState | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  // Compact v2 format (short keys)
  if (obj.v === 2 && obj.c && typeof obj.c === 'object') {
    const doc = obj as unknown as CompactBillingShardDoc;
    const config = sanitizeLoadedConfig(unpackBillingConfig(doc.c));
    const requests = unpackBillingRequestsTable(doc.r, config);
    return {
      schemaVersion: 2,
      config,
      requests,
      updatedAt: typeof doc.u === 'string' ? doc.u : new Date().toISOString(),
    };
  }

  // Legacy v1 verbose format migration
  if (obj.config && typeof obj.config === 'object' && Array.isArray(obj.requests)) {
    const config = sanitizeLoadedConfig(unpackBillingConfig(obj.config as PlatformBillingConfig));
    const requests = unpackBillingRequestsTable(
      obj.requests as BillingPaymentRequest[],
      config,
    );
    return {
      schemaVersion: 2,
      config,
      requests,
      updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date().toISOString(),
    };
  }

  return null;
}

function readLocalBillingFile(): PlatformBillingState | null {
  const billingFile = getBillingFilePath();
  try {
    if (!fs.existsSync(billingFile)) return null;
    const raw = fs.readFileSync(billingFile, 'utf8');
    return unpackBillingDoc(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeLocalBillingFile(doc: CompactBillingShardDoc): void {
  const dataDir = getBillingDataDir();
  const billingFile = path.resolve(dataDir, 'platform-billing.json');
  fs.mkdirSync(dataDir, { recursive: true });
  const tmpFile = `${billingFile}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(doc), 'utf8');
  fs.renameSync(tmpFile, billingFile);
}

async function loadBillingState(forceRefresh = false): Promise<PlatformBillingState> {
  const cacheKey = getBillingCacheKey();
  if (
    !forceRefresh &&
    memoryBillingState &&
    loadedBillingKey === cacheKey &&
    Date.now() - loadedBillingAt < BILLING_CACHE_TTL_MS
  ) {
    return memoryBillingState;
  }

  if (!forceRefresh && inFlightBillingLoad && loadedBillingKey === cacheKey) {
    return inFlightBillingLoad;
  }

  const doLoad = async (): Promise<PlatformBillingState> => {
    const useR2 = getR2Config().isConfigured;

    if (useR2) {
      const remote = await fetchInstituteShard<unknown>({
        instituteId: R2_REGISTRY_TENANT,
        shardName: 'finance',
      });
      const unpacked = unpackBillingDoc(remote);
      if (unpacked) {
        memoryBillingState = unpacked;
        loadedBillingKey = cacheKey;
        loadedBillingAt = Date.now();
        return unpacked;
      }

      // One-time migration if local file has existing requests and R2 shard does not exist yet
      const localExisting = readLocalBillingFile();
      if (localExisting) {
        const doc = packBillingDoc(localExisting);
        assertR2ShardSizeLimit(R2_REGISTRY_TENANT, 'finance', doc);
        await putInstituteShard({
          instituteId: R2_REGISTRY_TENANT,
          shardName: 'finance',
          data: doc,
        });
        memoryBillingState = localExisting;
        loadedBillingKey = cacheKey;
        loadedBillingAt = Date.now();
        return localExisting;
      }
    } else {
      const local = readLocalBillingFile();
      if (local) {
        memoryBillingState = local;
        loadedBillingKey = cacheKey;
        loadedBillingAt = Date.now();
        return local;
      }
    }

    const fresh: PlatformBillingState = {
      schemaVersion: 2,
      config: cloneDefaultConfig(),
      requests: [],
      updatedAt: new Date().toISOString(),
    };
    memoryBillingState = fresh;
    loadedBillingKey = cacheKey;
    loadedBillingAt = Date.now();
    try {
      if (!useR2) {
        writeLocalBillingFile(packBillingDoc(fresh));
      }
    } catch {
      // Read-only filesystem fallback keeps in-memory state
    }
    return fresh;
  };

  loadedBillingKey = cacheKey;
  if (!forceRefresh) {
    inFlightBillingLoad = doLoad().finally(() => {
      inFlightBillingLoad = null;
    });
    return inFlightBillingLoad;
  }
  return doLoad();
}

async function saveBillingState(state: PlatformBillingState): Promise<void> {
  state.schemaVersion = 2;
  state.updatedAt = new Date().toISOString();
  const doc = packBillingDoc(state);
  const useR2 = getR2Config().isConfigured;

  if (useR2) {
    assertR2ShardSizeLimit(R2_REGISTRY_TENANT, 'finance', doc);
    const putRes = await putInstituteShard({
      instituteId: R2_REGISTRY_TENANT,
      shardName: 'finance',
      data: doc,
    });
    if (!putRes.storedInR2) {
      throw new Error('Failed to persist billing data to R2 storage.');
    }
  } else {
    try {
      writeLocalBillingFile(doc);
    } catch (err) {
      // Allow read-only serverless environments without R2 to keep warm memory state,
      // while surfacing errors in normal writable environments.
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== 'EROFS' && code !== 'EACCES') {
        throw err;
      }
    }
  }

  memoryBillingState = state;
  loadedBillingKey = getBillingCacheKey();
  loadedBillingAt = Date.now();
}

function sanitizePositiveInt(value: unknown, fallback: number, min = 0, max = 100_000_000): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function sanitizeShortText(value: unknown, maxLen: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLen) : '';
}

export async function getPlatformBillingConfig(): Promise<PlatformBillingConfig> {
  const state = await loadBillingState();
  return JSON.parse(JSON.stringify(state.config)) as PlatformBillingConfig;
}

export async function updatePlatformBillingConfig(
  patch: Partial<PlatformBillingConfig>,
  updatedByEmail: string,
): Promise<PlatformBillingConfig> {
  return withBillingLock(async () => {
    const state = await loadBillingState(true);
    const current = state.config;

    const freeStudentLimit = sanitizePositiveInt(
      patch.freeStudentLimit,
      current.freeStudentLimit,
      1,
      10000,
    );
    const trialDays = sanitizePositiveInt(
      patch.trialDays,
      current.trialDays || DEFAULT_PLATFORM_BILLING_CONFIG.trialDays,
      1,
      365,
    );

    const plans = current.plans.map((existing) => {
      const incoming = Array.isArray(patch.plans)
        ? patch.plans.find((p) => p && p.id === existing.id)
        : undefined;
      if (!incoming) {
        return existing.id === 'free'
          ? { ...existing, studentLimit: freeStudentLimit }
          : existing;
      }
      const studentLimit =
        existing.id === 'free'
          ? freeStudentLimit
          : incoming.studentLimit === null
            ? null
            : sanitizePositiveInt(incoming.studentLimit, existing.studentLimit ?? 100, 1, 100000);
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

    let paymentAccounts: PaymentAccountConfig[];
    if (Array.isArray(patch.paymentAccounts)) {
      const walletMethods: PaymentMethod[] = ['jazzcash', 'easypaisa'];
      const nextAccounts: PaymentAccountConfig[] = [];

      for (const method of walletMethods) {
        const existing =
          current.paymentAccounts.find((a) => a.method === method) ||
          DEFAULT_PLATFORM_BILLING_CONFIG.paymentAccounts.find((a) => a.method === method)!;
        const incoming = patch.paymentAccounts.find((a) => a && a.method === method);
        if (!incoming) {
          nextAccounts.push({ ...existing, id: method, enabled: isPaymentAccountEnabled(existing) });
          continue;
        }
        const safeLogo = sanitizePaymentLogoUrl(incoming.logoUrl);
        nextAccounts.push({
          id: method,
          method,
          label: sanitizeShortText(incoming.label, 40) || existing.label,
          accountTitle:
            typeof incoming.accountTitle === 'string'
              ? sanitizeShortText(incoming.accountTitle, 100)
              : existing.accountTitle,
          accountNumber:
            typeof incoming.accountNumber === 'string'
              ? sanitizeShortText(incoming.accountNumber, 60)
              : existing.accountNumber,
          instructions:
            typeof incoming.instructions === 'string'
              ? sanitizeShortText(incoming.instructions, 240)
              : existing.instructions || '',
          enabled: incoming.enabled !== false,
          autoVerify: incoming.autoVerify === true,
          ...(safeLogo ? { logoUrl: safeLogo } : {}),
        });
      }

      const incomingBanks = patch.paymentAccounts.filter((a) => a && a.method === 'bank');
      if (incomingBanks.length > MAX_BANK_ACCOUNTS) {
        throw new Error(`You can configure up to ${MAX_BANK_ACCOUNTS} bank accounts.`);
      }
      const seenIds = new Set<string>(['jazzcash', 'easypaisa']);
      incomingBanks.forEach((bank, idx) => {
        let id = sanitizePaymentAccountId(bank.id);
        if (!id || seenIds.has(id)) {
          id = idx === 0 && !seenIds.has('bank') ? 'bank' : `bank_${idx + 1}`;
          let suffix = 2;
          while (seenIds.has(id)) {
            id = `bank_${idx + 1}_${suffix}`;
            suffix += 1;
          }
        }
        seenIds.add(id);
        const safeLogo = sanitizePaymentLogoUrl(bank.logoUrl);
        const bankName = sanitizeShortText(bank.bankName, 80);
        const label = sanitizeShortText(bank.label, 40) || bankName || 'Bank Transfer';
        nextAccounts.push({
          id,
          method: 'bank',
          label,
          bankName,
          accountTitle: sanitizeShortText(bank.accountTitle, 100),
          accountNumber: sanitizeShortText(bank.accountNumber, 60),
          iban: sanitizeShortText(bank.iban, 60),
          instructions: sanitizeShortText(bank.instructions, 240),
          enabled: bank.enabled !== false,
          autoVerify: bank.autoVerify === true,
          ...(safeLogo ? { logoUrl: safeLogo } : {}),
        });
      });

      paymentAccounts = nextAccounts;
    } else {
      paymentAccounts = normalizePaymentAccounts(current.paymentAccounts);
    }

    if (!paymentAccounts.some((a) => isPaymentAccountEnabled(a))) {
      throw new Error('Keep at least one wallet or bank account enabled for payments.');
    }

    const disabledFeatures = Array.isArray(patch.disabledFeatures)
      ? normalizeDisabledFeatures(patch.disabledFeatures)
      : normalizeDisabledFeatures(current.disabledFeatures);

    const nextConfig: PlatformBillingConfig = {
      currency: 'PKR',
      freeStudentLimit,
      trialDays,
      plans,
      smsPacks,
      aiScanPacks,
      proDesign,
      paymentAccounts,
      disabledFeatures,
      updatedAt: new Date().toISOString(),
      updatedBy: updatedByEmail,
    };

    state.config = nextConfig;
    await saveBillingState(state);
    return JSON.parse(JSON.stringify(nextConfig)) as PlatformBillingConfig;
  });
}

export async function listBillingRequests(filters?: {
  instituteId?: string;
  status?: BillingRequestStatus;
}): Promise<BillingPaymentRequest[]> {
  const state = await loadBillingState();
  return state.requests
    .filter((req) => {
      if (filters?.instituteId && req.instituteId !== filters.instituteId) return false;
      if (filters?.status && req.status !== filters.status) return false;
      return true;
    })
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

export async function getBillingStateSnapshot(filters?: {
  instituteId?: string;
  status?: BillingRequestStatus;
}): Promise<{ config: PlatformBillingConfig; requests: BillingPaymentRequest[] }> {
  const state = await loadBillingState();
  const requests = state.requests
    .filter((req) => {
      if (filters?.instituteId && req.instituteId !== filters.instituteId) return false;
      if (filters?.status && req.status !== filters.status) return false;
      return true;
    })
    .slice()
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  return {
    config: JSON.parse(JSON.stringify(state.config)) as PlatformBillingConfig,
    requests,
  };
}

export async function getBillingRequestById(
  requestId: string,
): Promise<BillingPaymentRequest | null> {
  const state = await loadBillingState();
  return state.requests.find((r) => r.id === requestId) || null;
}

export function isAccountAutoVerifyEnabled(
  config: Pick<PlatformBillingConfig, 'paymentAccounts'>,
  paymentMethod: PaymentMethod,
  paymentAccountId?: string,
): boolean {
  const accounts = normalizePaymentAccounts(config.paymentAccounts);
  const requestedId = sanitizePaymentAccountId(paymentAccountId);
  let bankCursor = 0;
  const indexed = accounts.map((acct) => {
    const id = getPaymentAccountId(acct, acct.method === 'bank' ? bankCursor++ : 0);
    return { acct, id };
  });
  const matched = requestedId
    ? indexed.find((entry) => entry.id === requestedId)
    : indexed.find((entry) => entry.acct.method === paymentMethod && isPaymentAccountEnabled(entry.acct)) ||
      indexed.find((entry) => entry.acct.method === paymentMethod);
  return isPaymentAccountAutoVerifyEnabled(matched?.acct);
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
  paymentAccountId?: string;
  transactionRef: string;
  senderName: string;
  senderPhone?: string;
  senderAccountLast4?: string;
  senderBank?: string;
  transactionAt?: string;
  note?: string;
  proofKey?: string;
  proofMimeType?: string;
  proofFileName?: string;
}): Promise<BillingPaymentRequest> {
  return withBillingLock(async () => {
    const state = await loadBillingState(true);
    const disabledAddon = findDisabledAddonInQuote(state.config, params.quoteInput);
    if (disabledAddon) {
      throw new Error(`${getFeatureLabel(disabledAddon)} is temporarily unavailable.`);
    }
    const quote = computeBillingQuote(state.config, params.quoteInput);
    if (quote.isEmpty || quote.totalAmountPkr <= 0) {
      throw new Error('Select a paid plan or at least one add-on before submitting a payment request.');
    }

    const accounts = normalizePaymentAccounts(state.config.paymentAccounts);
    const requestedAccountId = sanitizePaymentAccountId(params.paymentAccountId);
    let bankCursor = 0;
    const indexedAccounts = accounts.map((acct) => {
      const id = getPaymentAccountId(acct, acct.method === 'bank' ? bankCursor++ : 0);
      return { acct, id };
    });

    const matched = requestedAccountId
      ? indexedAccounts.find((entry) => entry.id === requestedAccountId)
      : indexedAccounts.find(
          (entry) => entry.acct.method === params.paymentMethod && isPaymentAccountEnabled(entry.acct),
        ) || indexedAccounts.find((entry) => entry.acct.method === params.paymentMethod);

    if (!matched || matched.acct.method !== params.paymentMethod) {
      throw new Error('Selected payment account was not found. Refresh the page and try again.');
    }
    if (!isPaymentAccountEnabled(matched.acct)) {
      throw new Error('This payment method is currently disabled. Please choose an active wallet or bank account.');
    }

    const submissionCheck = validatePaymentSubmissionInput({
      proofKey: params.proofKey,
      transactionRef: params.transactionRef,
      senderName: params.senderName,
      senderAccountLast4: params.senderAccountLast4,
    });
    if (!submissionCheck.ok) {
      throw new Error(submissionCheck.error);
    }

    const txRef = sanitizeShortText(params.transactionRef, 80);
    const senderName = sanitizeShortText(params.senderName, 100);
    const senderAccountLast4 = sanitizeLast4Digits(params.senderAccountLast4);
    const senderBank = sanitizeShortText(params.senderBank, 80);
    const rawTxAt = typeof params.transactionAt === 'string' ? params.transactionAt.trim() : '';
    const transactionAt =
      rawTxAt && !Number.isNaN(Date.parse(rawTxAt))
        ? new Date(rawTxAt).toISOString()
        : undefined;

    if (txRef.length >= 4) {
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
    }

    const request: BillingPaymentRequest = {
      id: `pay_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      instituteId: params.instituteId,
      instituteName: sanitizeShortText(params.instituteName, 120),
      instituteCode: sanitizeShortText(params.instituteCode, 24),
      submittedByUserId: params.submittedByUserId,
      submittedByName: sanitizeShortText(params.submittedByName, 100),
      ...(params.submittedByEmail ? { submittedByEmail: sanitizeShortText(params.submittedByEmail, 120) } : {}),
      quote,
      paymentMethod: params.paymentMethod,
      paymentAccountId: matched.id,
      paymentAccountLabel: sanitizeShortText(getPaymentAccountDisplayLabel(matched.acct), 60),
      transactionRef: txRef,
      senderName,
      ...(params.senderPhone ? { senderPhone: sanitizeShortText(params.senderPhone, 40) } : {}),
      ...(senderAccountLast4 ? { senderAccountLast4 } : {}),
      ...(senderBank ? { senderBank } : {}),
      ...(transactionAt ? { transactionAt } : {}),
      ...(params.note ? { note: sanitizeShortText(params.note, 400) } : {}),
      ...(params.proofKey ? { proofKey: sanitizeShortText(params.proofKey, 240) } : {}),
      ...(params.proofMimeType ? { proofMimeType: sanitizeShortText(params.proofMimeType, 80) } : {}),
      ...(params.proofFileName ? { proofFileName: sanitizeShortText(params.proofFileName, 120) } : {}),
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    state.requests.unshift(request);
    await saveBillingState(state);
    return request;
  });
}

async function activateInstituteSubscriptionForRequest(params: {
  request: BillingPaymentRequest;
  config: PlatformBillingConfig;
  reviewedByEmail: string;
  reviewedByUserId: string;
  actorRole: 'super_admin' | 'system';
  summaryPrefix: string;
}): Promise<InstituteSubscription> {
  const { request, config, reviewedByEmail, reviewedByUserId, actorRole, summaryPrefix } = params;
  return withInstituteLock(request.instituteId, async () => {
    const snap = await loadInstituteSnapshot(request.instituteId);
    if (!snap) {
      throw new Error('Target institute workspace could not be found.');
    }
    const prevBucket = structuredClone(snap.bucket);
    const nextSub = applyApprovedQuoteToSubscription(
      snap.bucket.institute.subscription,
      request.quote,
      config,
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
        actorRole,
        category: 'billing',
        summary: `${summaryPrefix} payment ${request.transactionRef} (${request.quote.totalAmountPkr.toLocaleString('en-PK')} PKR)`,
      },
    });
    return nextSub;
  });
}

export async function approveBillingRequest(
  requestId: string,
  reviewedByEmail: string,
  reviewedByUserId: string,
): Promise<{ request: BillingPaymentRequest; subscription: InstituteSubscription }> {
  return withBillingLock(async () => {
    const state = await loadBillingState(true);
    const request = state.requests.find((r) => r.id === requestId);
    if (!request) {
      throw new Error('Payment request not found.');
    }
    if (request.status !== 'pending') {
      throw new Error(`Request has already been ${request.status}.`);
    }

    const appliedSub = await activateInstituteSubscriptionForRequest({
      request,
      config: state.config,
      reviewedByEmail,
      reviewedByUserId,
      actorRole: 'super_admin',
      summaryPrefix: 'Approved',
    });

    const nowIso = new Date().toISOString();
    request.status = 'approved';
    request.reviewedAt = nowIso;
    request.reviewedByEmail = reviewedByEmail;
    if (!request.verificationSource) {
      request.verificationSource = 'manual';
    }
    if (!request.verifiedAt) {
      request.verifiedAt = nowIso;
    }
    await saveBillingState(state);

    return { request, subscription: appliedSub };
  });
}

export async function applyWaFlowVerificationResult(params: {
  orderId: string;
  action: 'approve' | 'pending' | 'manual_review';
  verificationStatus: PaymentVerificationStatus;
  message: string;
  reportedAmount?: number;
}): Promise<{
  request: BillingPaymentRequest;
  subscription: InstituteSubscription | null;
  alreadyApproved?: boolean;
  alreadyRejected?: boolean;
  newlyApproved?: boolean;
}> {
  return withBillingLock(async () => {
    const state = await loadBillingState(true);
    const request = state.requests.find((r) => r.id === params.orderId);
    if (!request) {
      throw new Error('Payment request not found.');
    }
    if (request.status === 'approved') {
      return { request, subscription: null, alreadyApproved: true };
    }
    if (request.status === 'rejected') {
      return { request, subscription: null, alreadyRejected: true };
    }

    const nowIso = new Date().toISOString();
    const cleanMsg = sanitizeShortText(params.message, 300);

    // Defense-in-depth: never auto-approve if upstream reported a different amount than expected
    if (
      params.action === 'approve' &&
      typeof params.reportedAmount === 'number' &&
      Number.isFinite(params.reportedAmount) &&
      Math.round(params.reportedAmount) !== Math.round(request.quote.totalAmountPkr)
    ) {
      request.verificationStatus = 'amount_mismatch';
      request.verificationReason = sanitizeShortText(
        `Amount mismatch: received Rs ${Math.round(params.reportedAmount).toLocaleString('en-PK')} but expected Rs ${Math.round(request.quote.totalAmountPkr).toLocaleString('en-PK')}. Held for manual review.`,
        300,
      );
      request.verificationSource = 'waflow';
      await saveBillingState(state);
      return { request, subscription: null };
    }

    if (params.action === 'approve' && params.verificationStatus === 'verified') {
      const appliedSub = await activateInstituteSubscriptionForRequest({
        request,
        config: state.config,
        reviewedByEmail: 'waflow-auto-verify',
        reviewedByUserId: 'system:waflow',
        actorRole: 'system',
        summaryPrefix: 'Auto-verified via WaFlow',
      });
      request.status = 'approved';
      request.reviewedAt = nowIso;
      request.reviewedByEmail = 'waflow-auto-verify';
      request.verificationStatus = 'verified';
      request.verificationReason = cleanMsg || 'Payment verified automatically.';
      request.verifiedAt = nowIso;
      request.verificationSource = 'waflow';
      await saveBillingState(state);
      return { request, subscription: appliedSub, newlyApproved: true };
    }

    request.verificationStatus = params.verificationStatus;
    request.verificationReason =
      cleanMsg ||
      (params.action === 'pending'
        ? 'Waiting for bank confirmation'
        : 'Held for manual review by Super Admin.');
    request.verificationSource = 'waflow';
    await saveBillingState(state);
    return { request, subscription: null };
  });
}

export async function rejectBillingRequest(
  requestId: string,
  reason: string,
  reviewedByEmail: string,
): Promise<BillingPaymentRequest> {
  return withBillingLock(async () => {
    const state = await loadBillingState(true);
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
    await saveBillingState(state);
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
  const config = await getPlatformBillingConfig();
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

    if (params.planId && VALID_PLAN_IDS.includes(params.planId)) {
      next.planId = params.planId;
      const planCfg = config.plans.find((p) => p.id === params.planId);
      if (params.studentLimit === undefined && planCfg) {
        next.studentLimit = planCfg.studentLimit;
      }
      if (params.planId === 'free' && params.expiresAt === undefined) {
        next.expiresAt = new Date(Date.now() + (config.trialDays || 7) * 86_400_000).toISOString();
      }
    }

    if (params.studentLimit !== undefined) {
      next.studentLimit =
        params.studentLimit === null
          ? null
          : sanitizePositiveInt(
              params.studentLimit,
              current.studentLimit ?? config.freeStudentLimit,
              1,
              100000,
            );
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
  const config = await getPlatformBillingConfig();
  if (!isFeatureEnabled(config, 'aiScan')) {
    throw new Error('FEATURE_TEMP_UNAVAILABLE');
  }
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

export async function refundInstituteAiScanCredit(
  instituteId: string,
): Promise<{ remainingCredits: number }> {
  const config = await getPlatformBillingConfig();
  return withInstituteLock(instituteId, async () => {
    const snap = await loadInstituteSnapshot(instituteId);
    if (!snap) {
      throw new Error('Institute workspace not found.');
    }
    const current = normalizeSubscription(snap.bucket.institute.subscription, config);
    const prevBucket = structuredClone(snap.bucket);
    const next: InstituteSubscription = {
      ...current,
      aiScanCredits: current.aiScanCredits + 1,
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
  // Single read of billing state + single read of public institute registry in parallel
  const [{ config, requests }, metas] = await Promise.all([
    getBillingStateSnapshot(),
    listPublicInstitutes(500),
  ]);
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

    const access = getSubscriptionAccessState(sub, meta.institute.createdAt, nowMs, config);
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
      isTrialExpired: access.isTrialExpired,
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
  const [config, snap] = await Promise.all([
    getPlatformBillingConfig(),
    loadInstituteSnapshot(instituteId),
  ]);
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
