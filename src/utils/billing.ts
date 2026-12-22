import type {
  BasePlanConfig,
  BillingCycle,
  BillingQuoteInput,
  BillingQuoteSummary,
  InstituteSubscription,
  PlanId,
  PlatformBillingConfig,
  StudentLimitCheck,
} from '../types/billing';

export const FREE_STUDENT_LIMIT = 50;

export const DEFAULT_PLATFORM_BILLING_CONFIG: PlatformBillingConfig = {
  currency: 'PKR',
  freeStudentLimit: FREE_STUDENT_LIMIT,
  plans: [
    {
      id: 'free',
      name: 'Free Starter',
      tagline: 'Core campus tools for small schools and academies',
      studentLimit: 50,
      pricing: { '3m': 0, '6m': 0, '12m': 0 },
      features: [
        'Up to 50 active students',
        'Attendance, classes & grading',
        'Manual mark sheets included',
        'Standard PDF exports & backups',
      ],
    },
    {
      id: 'standard',
      name: 'Standard',
      tagline: 'Built for growing private schools',
      studentLimit: 250,
      pricing: { '3m': 2500, '6m': 4500, '12m': 8000 },
      features: [
        'Up to 250 active students',
        'Full fees, ledgers & reporting',
        'Role-based teacher & staff access',
        'Cloud sync & Android app support',
      ],
    },
    {
      id: 'growth',
      name: 'Growth',
      tagline: 'Multi-section campuses with high volume',
      studentLimit: 750,
      pricing: { '3m': 5000, '6m': 9000, '12m': 16000 },
      features: [
        'Up to 750 active students',
        'All Standard campus features',
        'Priority support & onboarding help',
        'Bulk CSV import & exports',
      ],
    },
    {
      id: 'unlimited',
      name: 'Unlimited Campus',
      tagline: 'Large schools & college networks',
      studentLimit: null,
      pricing: { '3m': 9000, '6m': 16200, '12m': 28800 },
      features: [
        'Unlimited active students',
        'All Growth campus features',
        'Dedicated support assistance',
        'Best value per student',
      ],
    },
  ],
  smsPacks: [
    { id: 'sms_500', label: '500 SMS Pack', credits: 500, pricePkr: 1500 },
    { id: 'sms_1500', label: '1,500 SMS Pack', credits: 1500, pricePkr: 4000 },
    { id: 'sms_5000', label: '5,000 SMS Pack', credits: 5000, pricePkr: 12000 },
  ],
  aiScanPacks: [
    { id: 'ai_100', label: '100 AI Scans', credits: 100, pricePkr: 1500 },
    { id: 'ai_300', label: '300 AI Scans', credits: 300, pricePkr: 3600 },
    { id: 'ai_1000', label: '1,000 AI Scans', credits: 1000, pricePkr: 9500 },
  ],
  proDesign: {
    name: 'Pro Design',
    tagline: 'Custom PDF themes, colors, branding & watermarks',
    pricing: { '3m': 1500, '6m': 2700, '12m': 4800 },
    features: [
      'Unlock Pro mode in PDF Designer',
      'Custom school palettes & typography',
      'Watermarks & custom document branding',
      'Save reusable campus PDF themes',
    ],
  },
  paymentAccounts: [
    {
      method: 'jazzcash',
      label: 'JazzCash',
      accountTitle: 'Update in Super Admin Settings',
      accountNumber: '0300-0000000',
      instructions: 'Send exact PKR total and copy the 11–12 digit TID from the SMS receipt.',
    },
    {
      method: 'easypaisa',
      label: 'EasyPaisa',
      accountTitle: 'Update in Super Admin Settings',
      accountNumber: '0345-0000000',
      instructions: 'Transfer via EasyPaisa app and enter the transaction ID (TID) below.',
    },
    {
      method: 'bank',
      label: 'Bank Transfer',
      bankName: 'Update Bank Name in Super Admin Settings',
      accountTitle: 'Update in Super Admin Settings',
      accountNumber: '00000000000000',
      iban: 'PK00XXXX0000000000000000',
      instructions: 'Use Raast or IBFT transfer and attach your screenshot or PDF receipt.',
    },
  ],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export function cycleToMonths(cycle: BillingCycle): number {
  if (cycle === '3m') return 3;
  if (cycle === '6m') return 6;
  if (cycle === '12m') return 12;
  return 0;
}

export function formatCycleLabel(cycle: BillingCycle): string {
  if (cycle === '3m') return '3 Months';
  if (cycle === '6m') return '6 Months';
  if (cycle === '12m') return '12 Months';
  return 'One-Time Add-On';
}

export function formatPkr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return `Rs ${safe.toLocaleString('en-PK')}`;
}

export function getPlanConfig(
  planId: PlanId,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): BasePlanConfig {
  const found = config.plans.find((p) => p.id === planId);
  if (found) return found;
  return (
    config.plans.find((p) => p.id === 'free') ||
    DEFAULT_PLATFORM_BILLING_CONFIG.plans[0]
  );
}

export function normalizeSubscription(
  raw?: Partial<InstituteSubscription> | null,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): InstituteSubscription {
  const freeLimit =
    Number.isFinite(config.freeStudentLimit) && config.freeStudentLimit > 0
      ? Math.floor(config.freeStudentLimit)
      : FREE_STUDENT_LIMIT;

  if (!raw || typeof raw !== 'object') {
    return {
      planId: 'free',
      studentLimit: freeLimit,
      expiresAt: null,
      proDesignExpiresAt: null,
      smsCredits: 0,
      aiScanCredits: 0,
      totalSmsCreditsIssued: 0,
      totalAiScanCreditsIssued: 0,
      updatedAt: new Date(0).toISOString(),
    };
  }

  const validPlans: PlanId[] = ['free', 'standard', 'growth', 'unlimited'];
  const planId: PlanId =
    raw.planId && validPlans.includes(raw.planId) ? raw.planId : 'free';
  const planCfg = getPlanConfig(planId, config);

  let studentLimit: number | null;
  if (raw.studentLimit === null) {
    studentLimit = null;
  } else if (
    typeof raw.studentLimit === 'number' &&
    Number.isFinite(raw.studentLimit) &&
    raw.studentLimit > 0
  ) {
    studentLimit = Math.floor(raw.studentLimit);
  } else {
    studentLimit = planId === 'free' ? freeLimit : planCfg.studentLimit;
  }

  const expiresAt =
    typeof raw.expiresAt === 'string' && raw.expiresAt.trim() && !Number.isNaN(Date.parse(raw.expiresAt))
      ? new Date(raw.expiresAt).toISOString()
      : null;

  const proDesignExpiresAt =
    typeof raw.proDesignExpiresAt === 'string' &&
    raw.proDesignExpiresAt.trim() &&
    !Number.isNaN(Date.parse(raw.proDesignExpiresAt))
      ? new Date(raw.proDesignExpiresAt).toISOString()
      : null;

  const smsCredits =
    typeof raw.smsCredits === 'number' && Number.isFinite(raw.smsCredits)
      ? Math.max(0, Math.floor(raw.smsCredits))
      : 0;

  const aiScanCredits =
    typeof raw.aiScanCredits === 'number' && Number.isFinite(raw.aiScanCredits)
      ? Math.max(0, Math.floor(raw.aiScanCredits))
      : 0;

  const totalSmsCreditsIssued =
    typeof raw.totalSmsCreditsIssued === 'number' && Number.isFinite(raw.totalSmsCreditsIssued)
      ? Math.max(0, Math.floor(raw.totalSmsCreditsIssued))
      : smsCredits;

  const totalAiScanCreditsIssued =
    typeof raw.totalAiScanCreditsIssued === 'number' && Number.isFinite(raw.totalAiScanCreditsIssued)
      ? Math.max(0, Math.floor(raw.totalAiScanCreditsIssued))
      : aiScanCredits;

  return {
    planId,
    studentLimit,
    expiresAt,
    proDesignExpiresAt,
    smsCredits,
    aiScanCredits,
    totalSmsCreditsIssued,
    totalAiScanCreditsIssued,
    lastBillingCycle: raw.lastBillingCycle,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt
        : new Date(0).toISOString(),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
  };
}

export function isIsoActive(iso: string | null | undefined, nowMs: number = Date.now()): boolean {
  if (!iso) return false;
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) && parsed > nowMs;
}

export function isPaidPlanActive(
  sub: Partial<InstituteSubscription> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const norm = normalizeSubscription(sub);
  if (norm.planId === 'free') return false;
  if (!norm.expiresAt) return true; // Manual override with no expiry
  return isIsoActive(norm.expiresAt, nowMs);
}

export function isExpiredPaidPlan(
  sub: Partial<InstituteSubscription> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const norm = normalizeSubscription(sub);
  if (norm.planId === 'free') return false;
  if (!norm.expiresAt) return false;
  return !isIsoActive(norm.expiresAt, nowMs);
}

export function getEffectiveStudentLimit(
  sub: Partial<InstituteSubscription> | null | undefined,
  nowMs: number = Date.now(),
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): number | null {
  const freeLimit =
    Number.isFinite(config.freeStudentLimit) && config.freeStudentLimit > 0
      ? Math.floor(config.freeStudentLimit)
      : FREE_STUDENT_LIMIT;
  const norm = normalizeSubscription(sub, config);
  if (norm.planId === 'free') {
    return norm.studentLimit && norm.studentLimit > 0 ? norm.studentLimit : freeLimit;
  }
  if (norm.expiresAt && !isIsoActive(norm.expiresAt, nowMs)) {
    return freeLimit;
  }
  return norm.studentLimit;
}

export function isProDesignActive(
  sub: Partial<InstituteSubscription> | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  const norm = normalizeSubscription(sub);
  return isIsoActive(norm.proDesignExpiresAt, nowMs);
}

export function getDaysRemaining(
  iso: string | null | undefined,
  nowMs: number = Date.now(),
): number | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (!Number.isFinite(parsed)) return null;
  const diff = parsed - nowMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

export function canAddNewStudents(
  sub: Partial<InstituteSubscription> | null | undefined,
  currentCount: number,
  addingCount: number = 1,
  nowMs: number = Date.now(),
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): StudentLimitCheck {
  const norm = normalizeSubscription(sub, config);
  const expiredPaid = isExpiredPaidPlan(norm, nowMs);
  const effectivePlanId: PlanId = expiredPaid ? 'free' : norm.planId;
  const limit = getEffectiveStudentLimit(norm, nowMs, config);
  const safeCurrent = Math.max(0, Math.floor(currentCount));
  const safeAdding = Math.max(1, Math.floor(addingCount));

  if (limit === null) {
    return {
      allowed: true,
      limit: null,
      currentCount: safeCurrent,
      remaining: null,
      isExpiredPaidPlan: expiredPaid,
      effectivePlanId,
    };
  }

  const remaining = Math.max(0, limit - safeCurrent);
  const allowed = safeCurrent + safeAdding <= limit;
  if (allowed) {
    return {
      allowed: true,
      limit,
      currentCount: safeCurrent,
      remaining,
      isExpiredPaidPlan: expiredPaid,
      effectivePlanId,
    };
  }

  const planLabel = expiredPaid
    ? 'expired plan (reverted to 50-student Free limit)'
    : `${getPlanConfig(effectivePlanId, config).name} plan`;

  return {
    allowed: false,
    limit,
    currentCount: safeCurrent,
    remaining,
    isExpiredPaidPlan: expiredPaid,
    effectivePlanId,
    reason: `Student limit reached (${safeCurrent}/${limit} on ${planLabel}). Existing records stay readable. Upgrade your plan in Settings -> Plan & Billing to add more students.`,
  };
}

/**
 * Adds calendar months safely from either the existing future expiry timestamp
 * (early renewal stacking) or `nowMs` when expired/inactive.
 */
export function addMonthsIso(
  baseIsoOrNull: string | null | undefined,
  months: number,
  nowMs: number = Date.now(),
): string {
  const safeMonths = Math.max(0, Math.floor(months));
  const existingMs = baseIsoOrNull ? Date.parse(baseIsoOrNull) : NaN;
  const startMs =
    Number.isFinite(existingMs) && existingMs > nowMs ? existingMs : nowMs;
  const date = new Date(startMs);
  const originalDay = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + safeMonths);
  const daysInTargetMonth = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  date.setUTCDate(Math.min(originalDay, daysInTargetMonth));
  return date.toISOString();
}

export function computeBillingQuote(
  config: PlatformBillingConfig,
  input: BillingQuoteInput,
): BillingQuoteSummary {
  const validTermCycle: Exclude<BillingCycle, 'none'> | null =
    input.billingCycle === '3m' ||
    input.billingCycle === '6m' ||
    input.billingCycle === '12m'
      ? input.billingCycle
      : null;

  let planId: Exclude<PlanId, 'free'> | null = null;
  let planName: string | null = null;
  let baseAmountPkr = 0;
  let months = 0;

  if (input.planId) {
    const planCfg = config.plans.find((p) => p.id === input.planId);
    if (planCfg) {
      const cycleToUse = validTermCycle || '3m';
      planId = planCfg.id as Exclude<PlanId, 'free'>;
      planName = planCfg.name;
      months = cycleToMonths(cycleToUse);
      baseAmountPkr = Math.max(0, Math.round(planCfg.pricing[cycleToUse] || 0));
    }
  }

  let includeProDesign = false;
  let proDesignMonths = 0;
  let proDesignAmountPkr = 0;

  if (input.includeProDesign) {
    const cycleToUse = validTermCycle || '3m';
    includeProDesign = true;
    proDesignMonths = cycleToMonths(cycleToUse);
    proDesignAmountPkr = Math.max(
      0,
      Math.round(config.proDesign.pricing[cycleToUse] || 0),
    );
  }

  let smsPackId: string | null = null;
  let smsCreditsAdded = 0;
  let smsAmountPkr = 0;
  if (input.smsPackId) {
    const pack = config.smsPacks.find((p) => p.id === input.smsPackId);
    if (pack) {
      smsPackId = pack.id;
      smsCreditsAdded = Math.max(0, Math.floor(pack.credits));
      smsAmountPkr = Math.max(0, Math.round(pack.pricePkr));
    }
  }

  let aiScanPackId: string | null = null;
  let aiScanCreditsAdded = 0;
  let aiScanAmountPkr = 0;
  if (input.aiScanPackId) {
    const pack = config.aiScanPacks.find((p) => p.id === input.aiScanPackId);
    if (pack) {
      aiScanPackId = pack.id;
      aiScanCreditsAdded = Math.max(0, Math.floor(pack.credits));
      aiScanAmountPkr = Math.max(0, Math.round(pack.pricePkr));
    }
  }

  const effectiveCycle: BillingCycle =
    planId || includeProDesign ? validTermCycle || '3m' : 'none';

  const totalAmountPkr =
    baseAmountPkr + smsAmountPkr + proDesignAmountPkr + aiScanAmountPkr;

  return {
    planId,
    planName,
    billingCycle: effectiveCycle,
    months,
    baseAmountPkr,
    smsPackId,
    smsCreditsAdded,
    smsAmountPkr,
    includeProDesign,
    proDesignMonths,
    proDesignAmountPkr,
    aiScanPackId,
    aiScanCreditsAdded,
    aiScanAmountPkr,
    totalAmountPkr,
    isEmpty:
      !planId && !includeProDesign && !smsPackId && !aiScanPackId,
  };
}

export function applyApprovedQuoteToSubscription(
  current: Partial<InstituteSubscription> | null | undefined,
  quote: BillingQuoteSummary,
  config: PlatformBillingConfig,
  reviewedByEmail: string,
  nowMs: number = Date.now(),
): InstituteSubscription {
  const norm = normalizeSubscription(current, config);
  const next: InstituteSubscription = {
    ...norm,
    updatedAt: new Date(nowMs).toISOString(),
    updatedBy: reviewedByEmail,
  };

  if (quote.planId && quote.months > 0) {
    const targetPlan = getPlanConfig(quote.planId, config);
    // Keep existing future expiry when renewing/upgrading an active paid plan
    const stackBase =
      norm.planId !== 'free' && isIsoActive(norm.expiresAt, nowMs)
        ? norm.expiresAt
        : null;
    next.planId = quote.planId;
    next.studentLimit = targetPlan.studentLimit;
    next.expiresAt = addMonthsIso(stackBase, quote.months, nowMs);
    next.lastBillingCycle = quote.billingCycle;
  }

  if (quote.includeProDesign && quote.proDesignMonths > 0) {
    const stackBase = isIsoActive(norm.proDesignExpiresAt, nowMs)
      ? norm.proDesignExpiresAt
      : null;
    next.proDesignExpiresAt = addMonthsIso(stackBase, quote.proDesignMonths, nowMs);
  }

  if (quote.smsCreditsAdded > 0) {
    next.smsCredits = Math.max(0, norm.smsCredits) + quote.smsCreditsAdded;
    next.totalSmsCreditsIssued =
      (norm.totalSmsCreditsIssued ?? norm.smsCredits) + quote.smsCreditsAdded;
  }

  if (quote.aiScanCreditsAdded > 0) {
    next.aiScanCredits = Math.max(0, norm.aiScanCredits) + quote.aiScanCreditsAdded;
    next.totalAiScanCreditsIssued =
      (norm.totalAiScanCreditsIssued ?? norm.aiScanCredits) +
      quote.aiScanCreditsAdded;
  }

  return next;
}
