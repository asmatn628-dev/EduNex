import type {
  BasePlanConfig,
  BillingCycle,
  BillingInstituteSummary,
  BillingOverviewStats,
  BillingPaymentRequest,
  BillingQuoteSummary,
  BillingRequestStatus,
  InstituteSubscription,
  PaymentAccountConfig,
  PaymentMethod,
  PaymentVerificationStatus,
  PlanId,
  PlatformBillingConfig,
} from '../types/billing.ts';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  PLATFORM_FEATURE_CATALOG,
  cycleToMonths,
  getPaymentAccountId,
  normalizeDisabledFeatures,
  normalizePaymentAccounts,
  normalizeSubscription,
  sanitizePaymentLogoUrl,
} from './billing.ts';

export type PlanCode = 'F' | '1' | '2' | '3' | '4' | '5';
export type CycleCode = '0' | '3' | '6' | '12';
export type MethodCode = 'J' | 'E' | 'B';
export type ReqStatusCode = 'p' | 'a' | 'r';

export const PLAN_TO_CODE: Record<PlanId, PlanCode> = {
  free: 'F',
  tier_100: '1',
  tier_350: '2',
  tier_500: '3',
  tier_1000: '4',
  tier_2000: '5',
};

export const CODE_TO_PLAN: Record<string, PlanId> = {
  F: 'free',
  '1': 'tier_100',
  '2': 'tier_350',
  '3': 'tier_500',
  '4': 'tier_1000',
  '5': 'tier_2000',
  // Legacy shard compatibility
  S: 'tier_350',
  G: 'tier_1000',
  U: 'tier_2000',
};

export const CYCLE_TO_CODE: Record<BillingCycle, CycleCode> = {
  none: '0',
  '3m': '3',
  '6m': '6',
  '12m': '12',
};

export const CODE_TO_CYCLE: Record<string, BillingCycle> = {
  '0': 'none',
  '3': '3m',
  '6': '6m',
  '12': '12m',
};

export const METHOD_TO_CODE: Record<PaymentMethod, MethodCode> = {
  jazzcash: 'J',
  easypaisa: 'E',
  bank: 'B',
};

export const CODE_TO_METHOD: Record<string, PaymentMethod> = {
  J: 'jazzcash',
  E: 'easypaisa',
  B: 'bank',
};

export const REQ_STATUS_TO_CODE: Record<BillingRequestStatus, ReqStatusCode> = {
  pending: 'p',
  approved: 'a',
  rejected: 'r',
};

export const CODE_TO_REQ_STATUS: Record<string, BillingRequestStatus> = {
  p: 'pending',
  a: 'approved',
  r: 'rejected',
};

/**
 * Compact column/row table using 1–2 char short keys.
 * Trailing null cells are trimmed on every row.
 */
export interface CompactTable {
  c: string[];
  r: unknown[][];
}

/**
 * [planCode, limit|null, expiresAt|null, proDesignExpiresAt|null, smsCredits, aiScanCredits,
 *  totalSmsIssued?, totalAiIssued?, lastCycleCode?, updatedAt?, updatedBy?]
 */
export type CompactSubTuple = [
  PlanCode,
  number | null,
  string | null,
  string | null,
  number,
  number,
  (number | null)?,
  (number | null)?,
  (CycleCode | null)?,
  (string | null)?,
  (string | null)?,
];

export function packSubscription(
  sub: Partial<InstituteSubscription> | null | undefined,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): CompactSubTuple {
  const s = normalizeSubscription(sub, config);
  const row: unknown[] = [
    PLAN_TO_CODE[s.planId] || 'F',
    s.studentLimit,
    s.expiresAt || null,
    s.proDesignExpiresAt || null,
    s.smsCredits || 0,
    s.aiScanCredits || 0,
    typeof s.totalSmsCreditsIssued === 'number' && s.totalSmsCreditsIssued !== s.smsCredits
      ? s.totalSmsCreditsIssued
      : null,
    typeof s.totalAiScanCreditsIssued === 'number' && s.totalAiScanCreditsIssued !== s.aiScanCredits
      ? s.totalAiScanCreditsIssued
      : null,
    s.lastBillingCycle ? CYCLE_TO_CODE[s.lastBillingCycle] || null : null,
    s.updatedAt && s.updatedAt !== new Date(0).toISOString() ? s.updatedAt : null,
    s.updatedBy || null,
  ];
  while (row.length > 6 && (row[row.length - 1] === null || row[row.length - 1] === undefined)) {
    row.pop();
  }
  return row as CompactSubTuple;
}

export function unpackSubscription(
  raw: CompactSubTuple | Partial<InstituteSubscription> | null | undefined,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): InstituteSubscription {
  if (!raw) return normalizeSubscription(null, config);
  if (Array.isArray(raw)) {
    const sms = typeof raw[4] === 'number' && Number.isFinite(raw[4]) ? raw[4] : 0;
    const ai = typeof raw[5] === 'number' && Number.isFinite(raw[5]) ? raw[5] : 0;
    return normalizeSubscription(
      {
        planId: CODE_TO_PLAN[String(raw[0] || 'F')] || 'free',
        studentLimit: raw[1] === null ? null : typeof raw[1] === 'number' ? raw[1] : undefined,
        expiresAt: typeof raw[2] === 'string' ? raw[2] : null,
        proDesignExpiresAt: typeof raw[3] === 'string' ? raw[3] : null,
        smsCredits: sms,
        aiScanCredits: ai,
        totalSmsCreditsIssued: typeof raw[6] === 'number' ? raw[6] : sms,
        totalAiScanCreditsIssued: typeof raw[7] === 'number' ? raw[7] : ai,
        lastBillingCycle: typeof raw[8] === 'string' ? CODE_TO_CYCLE[raw[8]] : undefined,
        updatedAt: typeof raw[9] === 'string' ? raw[9] : new Date(0).toISOString(),
        updatedBy: typeof raw[10] === 'string' ? raw[10] : undefined,
      },
      config,
    );
  }
  return normalizeSubscription(raw, config);
}

/**
 * [planCode|null, cycleCode, basePkr, smsPackId|null, smsCredits, smsPkr,
 *  proInc(0|1), proMonths, proPkr, aiPackId|null, aiCredits, aiPkr, totalPkr]
 */
export type CompactQuoteTuple = [
  PlanCode | null,
  CycleCode,
  number,
  string | null,
  number,
  number,
  0 | 1,
  number,
  number,
  string | null,
  number,
  number,
  number,
];

export function packQuote(q: BillingQuoteSummary): CompactQuoteTuple {
  return [
    q.planId ? PLAN_TO_CODE[q.planId] || null : null,
    CYCLE_TO_CODE[q.billingCycle] || '0',
    q.baseAmountPkr || 0,
    q.smsPackId || null,
    q.smsCreditsAdded || 0,
    q.smsAmountPkr || 0,
    q.includeProDesign ? 1 : 0,
    q.proDesignMonths || 0,
    q.proDesignAmountPkr || 0,
    q.aiScanPackId || null,
    q.aiScanCreditsAdded || 0,
    q.aiScanAmountPkr || 0,
    q.totalAmountPkr || 0,
  ];
}

export function unpackQuote(
  raw: CompactQuoteTuple | BillingQuoteSummary,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): BillingQuoteSummary {
  if (!Array.isArray(raw)) return raw;
  const planIdRaw = raw[0] ? CODE_TO_PLAN[String(raw[0])] : undefined;
  const planId =
    planIdRaw && planIdRaw !== 'free' ? (planIdRaw as Exclude<PlanId, 'free'>) : null;
  const planName = planId
    ? config.plans.find((p) => p.id === planId)?.name ||
      DEFAULT_PLATFORM_BILLING_CONFIG.plans.find((p) => p.id === planId)?.name ||
      planId
    : null;
  const billingCycle = CODE_TO_CYCLE[String(raw[1] || '0')] || 'none';
  const smsPackId = typeof raw[3] === 'string' && raw[3] ? raw[3] : null;
  const includeProDesign = raw[6] === 1;
  const aiScanPackId = typeof raw[9] === 'string' && raw[9] ? raw[9] : null;
  const totalAmountPkr = Number(raw[12] || 0);
  return {
    planId,
    planName,
    billingCycle,
    months: planId ? cycleToMonths(billingCycle) : 0,
    baseAmountPkr: Number(raw[2] || 0),
    smsPackId,
    smsCreditsAdded: Number(raw[4] || 0),
    smsAmountPkr: Number(raw[5] || 0),
    includeProDesign,
    proDesignMonths: Number(raw[7] || 0),
    proDesignAmountPkr: Number(raw[8] || 0),
    aiScanPackId,
    aiScanCreditsAdded: Number(raw[10] || 0),
    aiScanAmountPkr: Number(raw[11] || 0),
    totalAmountPkr,
    isEmpty: !planId && !includeProDesign && !smsPackId && !aiScanPackId,
  };
}

export type CompactPaymentAccountTuple = [
  MethodCode,
  string,
  string,
  string,
  (string | null)?,
  (string | null)?,
  (string | null)?,
  (string | null)?,
  (0 | 1 | null)?,
  (string | null)?,
  (0 | 1 | null)?,
];

export interface CompactBillingConfig {
  fl: number;
  td?: number;
  p: Array<[PlanCode, string, string, number | null, [number, number, number], string[]]>;
  sm: Array<[string, string, number, number]>;
  ai: Array<[string, string, number, number]>;
  pd: [string, string, [number, number, number], string[]];
  pa: CompactPaymentAccountTuple[];
  /** Disabled PlatformFeatureKey short codes */
  df?: string[];
  u: string;
  ub?: string;
}

const FEATURE_KEY_TO_SHORT_CODE = new Map(
  PLATFORM_FEATURE_CATALOG.map((def) => [def.key, def.shortCode]),
);

export function packBillingConfig(cfg: PlatformBillingConfig): CompactBillingConfig {
  const disabledFeatures = normalizeDisabledFeatures(cfg.disabledFeatures);
  const disabledCodes = disabledFeatures
    .map((key) => FEATURE_KEY_TO_SHORT_CODE.get(key) || key)
    .filter(Boolean);
  return {
    fl: cfg.freeStudentLimit,
    td: cfg.trialDays || DEFAULT_PLATFORM_BILLING_CONFIG.trialDays,
    p: cfg.plans.map((pl) => [
      PLAN_TO_CODE[pl.id] || 'F',
      pl.name,
      pl.tagline,
      pl.studentLimit,
      [pl.pricing['3m'] || 0, pl.pricing['6m'] || 0, pl.pricing['12m'] || 0],
      pl.features,
    ]),
    sm: cfg.smsPacks.map((pk) => [pk.id, pk.label, pk.credits, pk.pricePkr]),
    ai: cfg.aiScanPacks.map((pk) => [pk.id, pk.label, pk.credits, pk.pricePkr]),
    pd: [
      cfg.proDesign.name,
      cfg.proDesign.tagline,
      [
        cfg.proDesign.pricing['3m'] || 0,
        cfg.proDesign.pricing['6m'] || 0,
        cfg.proDesign.pricing['12m'] || 0,
      ],
      cfg.proDesign.features,
    ],
    pa: (() => {
      let bankIdx = 0;
      return cfg.paymentAccounts.map((ac) => {
        const isBank = ac.method === 'bank';
        const defaultId = isBank ? (bankIdx === 0 ? 'bank' : `bank_${bankIdx + 1}`) : ac.method;
        const resolvedId = getPaymentAccountId(ac, bankIdx);
        if (isBank) bankIdx += 1;
        const safeLogo = sanitizePaymentLogoUrl(ac.logoUrl);
        const disabled = ac.enabled === false;
        const row: unknown[] = [
          METHOD_TO_CODE[ac.method] || 'J',
          ac.label,
          ac.accountTitle,
          ac.accountNumber,
          ac.instructions || null,
          ac.bankName || null,
          ac.iban || null,
          resolvedId !== defaultId ? resolvedId : null,
          disabled ? 0 : null,
          safeLogo || null,
          ac.autoVerify === true ? 1 : null,
        ];
        while (row.length > 4 && (row[row.length - 1] === null || row[row.length - 1] === undefined)) {
          row.pop();
        }
        return row as CompactPaymentAccountTuple;
      });
    })(),
    ...(disabledCodes.length > 0 ? { df: disabledCodes } : {}),
    u: cfg.updatedAt,
    ...(cfg.updatedBy ? { ub: cfg.updatedBy } : {}),
  };
}

export function unpackBillingConfig(
  raw: CompactBillingConfig | Partial<PlatformBillingConfig> | null | undefined,
): PlatformBillingConfig {
  const defaults = DEFAULT_PLATFORM_BILLING_CONFIG;
  if (!raw || typeof raw !== 'object') {
    return JSON.parse(JSON.stringify(defaults)) as PlatformBillingConfig;
  }
  if ('fl' in raw && Array.isArray((raw as CompactBillingConfig).p)) {
    const c = raw as CompactBillingConfig;
    const plans: BasePlanConfig[] = c.p.map((row) => ({
      id: CODE_TO_PLAN[String(row[0] || 'F')] || 'free',
      name: String(row[1] || ''),
      tagline: String(row[2] || ''),
      studentLimit: row[3] === null ? null : Number(row[3] ?? defaults.freeStudentLimit),
      pricing: {
        '3m': Number(row[4]?.[0] || 0),
        '6m': Number(row[4]?.[1] || 0),
        '12m': Number(row[4]?.[2] || 0),
      },
      features: Array.isArray(row[5]) ? row[5].map(String) : [],
    }));
    const rawPaymentAccounts: PaymentAccountConfig[] = Array.isArray(c.pa)
      ? c.pa.map((row) => {
          const method = CODE_TO_METHOD[String(row[0] || 'J')] || 'jazzcash';
          const logoUrl = sanitizePaymentLogoUrl(row[9]);
          return {
            ...(typeof row[7] === 'string' && row[7].trim() ? { id: row[7].trim() } : {}),
            method,
            label: String(row[1] || method),
            accountTitle: String(row[2] || ''),
            accountNumber: String(row[3] || ''),
            ...(row[4] ? { instructions: String(row[4]) } : {}),
            ...(row[5] ? { bankName: String(row[5]) } : {}),
            ...(row[6] ? { iban: String(row[6]) } : {}),
            enabled: row[8] !== 0,
            autoVerify: row[10] === 1,
            ...(logoUrl ? { logoUrl } : {}),
          };
        })
      : defaults.paymentAccounts;
    const paymentAccounts = normalizePaymentAccounts(rawPaymentAccounts);
    const validExpectedIds = new Set<PlanId>(defaults.plans.map((pl) => pl.id));
    const hasCurrentCatalog =
      plans.length === defaults.plans.length &&
      plans.every((pl) => validExpectedIds.has(pl.id));
    const trialDays =
      hasCurrentCatalog &&
      typeof c.td === 'number' &&
      Number.isFinite(c.td) &&
      c.td >= 1
        ? Math.min(365, Math.floor(c.td))
        : defaults.trialDays;
    return {
      currency: 'PKR',
      freeStudentLimit:
        hasCurrentCatalog &&
        typeof c.fl === 'number' &&
        Number.isFinite(c.fl) &&
        c.fl > 0
          ? Math.floor(c.fl)
          : defaults.freeStudentLimit,
      trialDays,
      plans: hasCurrentCatalog ? plans : defaults.plans,
      smsPacks: Array.isArray(c.sm)
        ? c.sm.map((pk) => ({
            id: String(pk[0] || ''),
            label: String(pk[1] || ''),
            credits: Number(pk[2] || 0),
            pricePkr: Number(pk[3] || 0),
          }))
        : defaults.smsPacks,
      aiScanPacks: Array.isArray(c.ai)
        ? c.ai.map((pk) => ({
            id: String(pk[0] || ''),
            label: String(pk[1] || ''),
            credits: Number(pk[2] || 0),
            pricePkr: Number(pk[3] || 0),
          }))
        : defaults.aiScanPacks,
      proDesign: Array.isArray(c.pd)
        ? {
            name: String(c.pd[0] || defaults.proDesign.name),
            tagline: String(c.pd[1] || defaults.proDesign.tagline),
            pricing: {
              '3m': Number(c.pd[2]?.[0] || 0),
              '6m': Number(c.pd[2]?.[1] || 0),
              '12m': Number(c.pd[2]?.[2] || 0),
            },
            features: Array.isArray(c.pd[3]) ? c.pd[3].map(String) : defaults.proDesign.features,
          }
        : defaults.proDesign,
      paymentAccounts: paymentAccounts.length > 0 ? paymentAccounts : defaults.paymentAccounts,
      disabledFeatures: normalizeDisabledFeatures(c.df),
      updatedAt: typeof c.u === 'string' ? c.u : defaults.updatedAt,
      ...(typeof c.ub === 'string' && c.ub ? { updatedBy: c.ub } : {}),
    };
  }
  const legacy = raw as Partial<PlatformBillingConfig>;
  const validExpectedIds = new Set<PlanId>(defaults.plans.map((pl) => pl.id));
  const legacyHasCurrentCatalog =
    Array.isArray(legacy.plans) &&
    legacy.plans.length === defaults.plans.length &&
    legacy.plans.every((pl) => validExpectedIds.has(pl.id));
  return {
    currency: 'PKR',
    freeStudentLimit:
      legacyHasCurrentCatalog &&
      typeof legacy.freeStudentLimit === 'number' &&
      legacy.freeStudentLimit > 0
        ? Math.floor(legacy.freeStudentLimit)
        : defaults.freeStudentLimit,
    trialDays:
      legacyHasCurrentCatalog &&
      typeof legacy.trialDays === 'number' &&
      Number.isFinite(legacy.trialDays) &&
      legacy.trialDays >= 1
        ? Math.min(365, Math.floor(legacy.trialDays))
        : defaults.trialDays,
    plans: legacyHasCurrentCatalog ? legacy.plans! : defaults.plans,
    smsPacks:
      Array.isArray(legacy.smsPacks) && legacy.smsPacks.length > 0
        ? legacy.smsPacks
        : defaults.smsPacks,
    aiScanPacks:
      Array.isArray(legacy.aiScanPacks) && legacy.aiScanPacks.length > 0
        ? legacy.aiScanPacks
        : defaults.aiScanPacks,
    proDesign: legacy.proDesign?.pricing ? legacy.proDesign : defaults.proDesign,
    paymentAccounts:
      Array.isArray(legacy.paymentAccounts) && legacy.paymentAccounts.length > 0
        ? normalizePaymentAccounts(legacy.paymentAccounts)
        : defaults.paymentAccounts,
    disabledFeatures: normalizeDisabledFeatures(legacy.disabledFeatures),
    updatedAt: typeof legacy.updatedAt === 'string' ? legacy.updatedAt : defaults.updatedAt,
    ...(typeof legacy.updatedBy === 'string' && legacy.updatedBy
      ? { updatedBy: legacy.updatedBy }
      : {}),
  };
}

export interface CompactBillingRequest {
  i: string;
  ii: string;
  in: string;
  ic: string;
  sb: string;
  sn: string;
  se?: string;
  q: CompactQuoteTuple;
  m: MethodCode;
  t: string;
  rn: string;
  rp?: string;
  n?: string;
  pk?: string;
  pm?: string;
  pf?: string;
  st: ReqStatusCode;
  ca: string;
  ra?: string;
  rb?: string;
  rr?: string;
  pa?: string;
  pl?: string;
  vs?: PaymentVerificationStatus;
  vr?: string;
  va?: string;
  vf?: 'waflow' | 'manual';
  l4?: string;
  sbk?: string;
  ta?: string;
}

const REQ_COLS = [
  'i',
  'ii',
  'in',
  'ic',
  'sb',
  'sn',
  'se',
  'q',
  'm',
  't',
  'rn',
  'rp',
  'n',
  'pk',
  'pm',
  'pf',
  'st',
  'ca',
  'ra',
  'rb',
  'rr',
  'pa',
  'pl',
  'vs',
  'vr',
  'va',
  'vf',
  'l4',
  'sbk',
  'ta',
] as const;

export function packBillingRequest(req: BillingPaymentRequest): CompactBillingRequest {
  const out: CompactBillingRequest = {
    i: req.id,
    ii: req.instituteId,
    in: req.instituteName,
    ic: req.instituteCode,
    sb: req.submittedByUserId,
    sn: req.submittedByName,
    q: packQuote(req.quote),
    m: METHOD_TO_CODE[req.paymentMethod] || 'J',
    t: req.transactionRef,
    rn: req.senderName,
    st: REQ_STATUS_TO_CODE[req.status] || 'p',
    ca: req.createdAt,
  };
  if (req.submittedByEmail) out.se = req.submittedByEmail;
  if (req.senderPhone) out.rp = req.senderPhone;
  if (req.note) out.n = req.note;
  if (req.proofKey) out.pk = req.proofKey;
  if (req.proofMimeType) out.pm = req.proofMimeType;
  if (req.proofFileName) out.pf = req.proofFileName;
  if (req.reviewedAt) out.ra = req.reviewedAt;
  if (req.reviewedByEmail) out.rb = req.reviewedByEmail;
  if (req.rejectionReason) out.rr = req.rejectionReason;
  if (req.paymentAccountId) out.pa = req.paymentAccountId;
  if (req.paymentAccountLabel) out.pl = req.paymentAccountLabel;
  if (req.verificationStatus) out.vs = req.verificationStatus;
  if (req.verificationReason) out.vr = req.verificationReason;
  if (req.verifiedAt) out.va = req.verifiedAt;
  if (req.verificationSource) out.vf = req.verificationSource;
  if (req.senderAccountLast4) out.l4 = req.senderAccountLast4;
  if (req.senderBank) out.sbk = req.senderBank;
  if (req.transactionAt) out.ta = req.transactionAt;
  return out;
}

export function unpackBillingRequest(
  raw: CompactBillingRequest | BillingPaymentRequest,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): BillingPaymentRequest {
  if ('instituteId' in raw && 'transactionRef' in raw) {
    return raw;
  }
  const r = raw as CompactBillingRequest;
  return {
    id: r.i,
    instituteId: r.ii,
    instituteName: r.in,
    instituteCode: r.ic,
    submittedByUserId: r.sb,
    submittedByName: r.sn,
    ...(r.se ? { submittedByEmail: r.se } : {}),
    quote: unpackQuote(r.q, config),
    paymentMethod: CODE_TO_METHOD[r.m] || 'jazzcash',
    ...(r.pa ? { paymentAccountId: r.pa } : {}),
    ...(r.pl ? { paymentAccountLabel: r.pl } : {}),
    transactionRef: r.t,
    senderName: r.rn,
    ...(r.rp ? { senderPhone: r.rp } : {}),
    ...(r.n ? { note: r.n } : {}),
    ...(r.pk ? { proofKey: r.pk } : {}),
    ...(r.pm ? { proofMimeType: r.pm } : {}),
    ...(r.pf ? { proofFileName: r.pf } : {}),
    status: CODE_TO_REQ_STATUS[r.st] || 'pending',
    createdAt: r.ca,
    ...(r.ra ? { reviewedAt: r.ra } : {}),
    ...(r.rb ? { reviewedByEmail: r.rb } : {}),
    ...(r.rr ? { rejectionReason: r.rr } : {}),
    ...(r.vs ? { verificationStatus: r.vs } : {}),
    ...(r.vr ? { verificationReason: r.vr } : {}),
    ...(r.va ? { verifiedAt: r.va } : {}),
    ...(r.vf ? { verificationSource: r.vf } : {}),
    ...(r.l4 ? { senderAccountLast4: r.l4 } : {}),
    ...(r.sbk ? { senderBank: r.sbk } : {}),
    ...(r.ta ? { transactionAt: r.ta } : {}),
  };
}

export function packBillingRequestsTable(reqs: BillingPaymentRequest[]): CompactTable {
  const rows = reqs.map((req) => {
    const c = packBillingRequest(req) as unknown as Record<string, unknown>;
    const row = REQ_COLS.map((k) => {
      const v = c[k];
      return v === undefined || v === null || v === '' ? null : v;
    });
    while (row.length > 0 && row[row.length - 1] === null) row.pop();
    return row;
  });
  return { c: [...REQ_COLS], r: rows };
}

export function unpackBillingRequestsTable(
  raw: CompactTable | BillingPaymentRequest[] | null | undefined,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): BillingPaymentRequest[] {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.map((item) => unpackBillingRequest(item, config));
  }
  if (!Array.isArray(raw.c) || !Array.isArray(raw.r)) return [];
  return raw.r
    .map((row) => {
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < raw.c.length; i++) {
        const val = row[i];
        if (val !== undefined && val !== null) {
          obj[raw.c[i]] = val;
        }
      }
      if (!obj.i || !obj.ii) return null;
      return unpackBillingRequest(obj as unknown as CompactBillingRequest, config);
    })
    .filter((item): item is BillingPaymentRequest => item !== null);
}

const INST_COLS = [
  'i',
  'n',
  'cd',
  'ty',
  'ay',
  'em',
  'ph',
  'ca',
  'sc',
  'tc',
  'cc',
  'sl',
  'pd',
  'ex',
  'sb',
  'pr',
  'ua',
  'te',
] as const;

export function packInstituteSummaryTable(
  list: BillingInstituteSummary[],
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): CompactTable {
  const rows = list.map((it) => {
    const rec: Record<string, unknown> = {
      i: it.instituteId,
      n: it.name,
      cd: it.code,
      ty: it.instituteType || null,
      ay: it.academicYear || null,
      em: it.email || null,
      ph: it.phone || null,
      ca: it.createdAt || null,
      sc: it.studentCount || 0,
      tc: it.teacherCount || 0,
      cc: it.classCount || 0,
      sl: it.effectiveStudentLimit,
      pd: it.proDesignActive ? 1 : 0,
      ex: it.isExpiredPaidPlan ? 1 : 0,
      sb: packSubscription(it.subscription, config),
      pr: it.pendingRequestCount || 0,
      ua: it.lastUpdatedAt || null,
      te: it.isTrialExpired ? 1 : 0,
    };
    const row = INST_COLS.map((k) => {
      const v = rec[k];
      return v === undefined || v === null || v === '' ? null : v;
    });
    while (row.length > 0 && row[row.length - 1] === null) row.pop();
    return row;
  });
  return { c: [...INST_COLS], r: rows };
}

export function unpackInstituteSummaryTable(
  raw: CompactTable | BillingInstituteSummary[] | null | undefined,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): BillingInstituteSummary[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  if (!Array.isArray(raw.c) || !Array.isArray(raw.r)) return [];
  return raw.r
    .map((row): BillingInstituteSummary | null => {
      const o: Record<string, unknown> = {};
      for (let i = 0; i < raw.c.length; i++) {
        const val = row[i];
        if (val !== undefined && val !== null) o[raw.c[i]] = val;
      }
      if (!o.i) return null;
      return {
        instituteId: String(o.i),
        name: String(o.n || ''),
        code: String(o.cd || ''),
        ...(o.ty ? { instituteType: String(o.ty) } : {}),
        ...(o.ay ? { academicYear: String(o.ay) } : {}),
        ...(o.em ? { email: String(o.em) } : {}),
        ...(o.ph ? { phone: String(o.ph) } : {}),
        ...(o.ca ? { createdAt: String(o.ca) } : {}),
        studentCount: Number(o.sc || 0),
        teacherCount: Number(o.tc || 0),
        classCount: Number(o.cc || 0),
        effectiveStudentLimit: o.sl === undefined || o.sl === null ? null : Number(o.sl),
        proDesignActive: o.pd === 1,
        isExpiredPaidPlan: o.ex === 1,
        isTrialExpired: o.te === 1,
        subscription: unpackSubscription(o.sb as CompactSubTuple | undefined, config),
        pendingRequestCount: Number(o.pr || 0),
        ...(o.ua ? { lastUpdatedAt: String(o.ua) } : {}),
      };
    })
    .filter((item): item is BillingInstituteSummary => item !== null);
}

export interface CompactOverviewStats {
  p: number; // pendingRequests
  a: number; // approvedRequests
  r: number; // rejectedRequests
  ap: number; // activePaidInstitutes
  ti: number; // totalInstitutes
  ts: number; // totalStudents
  tt: number; // totalTeachers
  tc: number; // totalClasses
  mr: number; // estimatedMrrPkr
  rv: number; // totalApprovedRevenuePkr
  sm: number; // totalSmsCreditsIssued
  ai: number; // totalAiScanCreditsIssued
}

export function packOverviewStats(s: BillingOverviewStats): CompactOverviewStats {
  return {
    p: s.pendingRequests || 0,
    a: s.approvedRequests || 0,
    r: s.rejectedRequests || 0,
    ap: s.activePaidInstitutes || 0,
    ti: s.totalInstitutes || 0,
    ts: s.totalStudents || 0,
    tt: s.totalTeachers || 0,
    tc: s.totalClasses || 0,
    mr: s.estimatedMrrPkr || 0,
    rv: s.totalApprovedRevenuePkr || 0,
    sm: s.totalSmsCreditsIssued || 0,
    ai: s.totalAiScanCreditsIssued || 0,
  };
}

export function unpackOverviewStats(
  raw: CompactOverviewStats | BillingOverviewStats,
): BillingOverviewStats {
  if ('pendingRequests' in raw) return raw;
  return {
    pendingRequests: Number(raw.p || 0),
    approvedRequests: Number(raw.a || 0),
    rejectedRequests: Number(raw.r || 0),
    activePaidInstitutes: Number(raw.ap || 0),
    totalInstitutes: Number(raw.ti || 0),
    totalStudents: Number(raw.ts || 0),
    totalTeachers: Number(raw.tt || 0),
    totalClasses: Number(raw.tc || 0),
    estimatedMrrPkr: Number(raw.mr || 0),
    totalApprovedRevenuePkr: Number(raw.rv || 0),
    totalSmsCreditsIssued: Number(raw.sm || 0),
    totalAiScanCreditsIssued: Number(raw.ai || 0),
  };
}

/**
 * Compact persisted billing shard document stored in R2 (`__edunex_registry__/finance`)
 * and local fallback (`platform-billing.json`).
 */
export interface CompactBillingShardDoc {
  v: 2;
  u: string;
  c: CompactBillingConfig;
  r: CompactTable;
}

export interface CompactBillingMeResponse {
  c: CompactBillingConfig;
  s: CompactSubTuple;
  n: number; // studentCount
  l: number | null; // effectiveStudentLimit
  pd: 0 | 1; // proDesignActive
  ex: 0 | 1; // isExpiredPaidPlan
  te?: 0 | 1; // isTrialExpired
  ca?: string; // instituteCreatedAt
  rq: CompactTable; // requests
  sa: 0 | 1; // isSuperAdmin
}

export interface CompactSuperAdminOverviewResponse {
  st: CompactOverviewStats;
  c: CompactBillingConfig;
  rq: CompactTable;
  ins: CompactTable;
}
