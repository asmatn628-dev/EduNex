import type {
  BasePlanConfig,
  BillingCycle,
  BillingQuoteInput,
  BillingQuoteSummary,
  InstituteSubscription,
  PaymentAccountConfig,
  PaymentMethod,
  PlanId,
  PlatformBillingConfig,
  PlatformFeatureKey,
  StudentLimitCheck,
  SubscriptionAccessState,
} from '../types/billing';

export const FREE_STUDENT_LIMIT = 10;
export const FREE_TRIAL_DAYS = 7;

export interface PlatformFeatureDefinition {
  key: PlatformFeatureKey;
  shortCode: string;
  label: string;
  category: 'addon' | 'module';
  description: string;
}

export const PLATFORM_FEATURE_CATALOG: ReadonlyArray<PlatformFeatureDefinition> = [
  {
    key: 'sms',
    shortCode: 'sm',
    label: 'SMS Alert Packs',
    category: 'addon',
    description: 'Prepaid SMS credits & alerts across plans, billing, and campus notifications.',
  },
  {
    key: 'aiScan',
    shortCode: 'ai',
    label: 'AI Mark Sheet Scans',
    category: 'addon',
    description: 'Handwritten mark-sheet OCR scanning and AI scan credit packs.',
  },
  {
    key: 'proDesign',
    shortCode: 'pd',
    label: 'Pro PDF Design',
    category: 'addon',
    description: 'Custom multi-color themes, watermarks, and branded PDF export mode.',
  },
  {
    key: 'attendance',
    shortCode: 'at',
    label: 'Attendance & Leave Flow',
    category: 'module',
    description: 'Daily student & faculty attendance marking and leave approvals.',
  },
  {
    key: 'fees',
    shortCode: 'fe',
    label: 'Family Fee Ledgers & Receipts',
    category: 'module',
    description: 'Fee invoicing, collections, waivers, and printable fee receipts.',
  },
  {
    key: 'grades',
    shortCode: 'gr',
    label: 'Tests, Homework & Report Cards',
    category: 'module',
    description: 'Class tests, gradebooks, homework assignments, mark sheets, and report cards.',
  },
  {
    key: 'calendar',
    shortCode: 'ca',
    label: 'Calendar & Schedule',
    category: 'module',
    description: 'Academic events, campus announcements, and weekly timetables.',
  },
  {
    key: 'analytics',
    shortCode: 'an',
    label: 'Campus Analytics',
    category: 'module',
    description: 'Performance, attendance trends, and fee insights dashboards.',
  },
  {
    key: 'studentCards',
    shortCode: 'sc',
    label: 'Student ID Cards',
    category: 'module',
    description: 'Printable student ID card generator and custom card templates.',
  },
  {
    key: 'payroll',
    shortCode: 'pr',
    label: 'Staff Payroll & Payslips',
    category: 'module',
    description: 'Monthly staff salary disbursement, allowances, and payslip PDFs.',
  },
  {
    key: 'esheets',
    shortCode: 'es',
    label: 'E-Sheets Library',
    category: 'module',
    description: 'Public and campus-branded printable Science & Maths E-Sheets.',
  },
];

export const VALID_PLATFORM_FEATURE_KEYS: PlatformFeatureKey[] =
  PLATFORM_FEATURE_CATALOG.map((f) => f.key);

const VALID_FEATURE_SET = new Set<string>(VALID_PLATFORM_FEATURE_KEYS);

const CODE_OR_KEY_TO_FEATURE = new Map<string, PlatformFeatureKey>();
for (const def of PLATFORM_FEATURE_CATALOG) {
  CODE_OR_KEY_TO_FEATURE.set(def.key, def.key);
  CODE_OR_KEY_TO_FEATURE.set(def.shortCode, def.key);
}

export function resolvePlatformFeatureKey(raw: unknown): PlatformFeatureKey | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return CODE_OR_KEY_TO_FEATURE.get(trimmed) || (VALID_FEATURE_SET.has(trimmed) ? (trimmed as PlatformFeatureKey) : null);
}

export function normalizeDisabledFeatures(raw: unknown): PlatformFeatureKey[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const selected = new Set<PlatformFeatureKey>();
  for (const entry of raw) {
    const resolved = resolvePlatformFeatureKey(entry);
    if (resolved) selected.add(resolved);
  }
  return VALID_PLATFORM_FEATURE_KEYS.filter((key) => selected.has(key));
}

export function getDisabledFeaturesSet(
  config: Pick<PlatformBillingConfig, 'disabledFeatures'> | null | undefined,
): Set<PlatformFeatureKey> {
  return new Set(normalizeDisabledFeatures(config?.disabledFeatures));
}

export function isFeatureEnabled(
  config: Pick<PlatformBillingConfig, 'disabledFeatures'> | null | undefined,
  key: PlatformFeatureKey,
): boolean {
  return !normalizeDisabledFeatures(config?.disabledFeatures).includes(key);
}

export function getFeatureDefinition(key: PlatformFeatureKey): PlatformFeatureDefinition {
  return (
    PLATFORM_FEATURE_CATALOG.find((item) => item.key === key) || PLATFORM_FEATURE_CATALOG[0]
  );
}

export function getFeatureLabel(key: PlatformFeatureKey): string {
  return getFeatureDefinition(key).label;
}

export function getFeatureUnavailableMessage(key: PlatformFeatureKey): string {
  return `${getFeatureLabel(key)} is temporarily unavailable.`;
}

export function findDisabledAddonInQuote(
  config: Pick<PlatformBillingConfig, 'disabledFeatures'> | null | undefined,
  input: BillingQuoteInput,
): PlatformFeatureKey | null {
  if (input.smsPackId && !isFeatureEnabled(config, 'sms')) return 'sms';
  if (input.includeProDesign && !isFeatureEnabled(config, 'proDesign')) return 'proDesign';
  if (input.aiScanPackId && !isFeatureEnabled(config, 'aiScan')) return 'aiScan';
  return null;
}

export const VALID_PLAN_IDS: PlanId[] = [
  'free',
  'tier_100',
  'tier_350',
  'tier_500',
  'tier_1000',
  'tier_2000',
];

const LEGACY_PLAN_MAP: Record<string, PlanId> = {
  standard: 'tier_350',
  growth: 'tier_1000',
  unlimited: 'tier_2000',
};

export function resolvePlanId(raw: string | undefined | null): PlanId {
  if (!raw) return 'free';
  const cleaned = String(raw).trim();
  if ((VALID_PLAN_IDS as string[]).includes(cleaned)) return cleaned as PlanId;
  return LEGACY_PLAN_MAP[cleaned] || 'free';
}

export const DEFAULT_PLATFORM_BILLING_CONFIG: PlatformBillingConfig = {
  currency: 'PKR',
  freeStudentLimit: FREE_STUDENT_LIMIT,
  trialDays: FREE_TRIAL_DAYS,
  plans: [
    {
      id: 'free',
      name: '7-Day Free Trial',
      tagline: 'Try EduNex with up to 10 students for 7 days',
      studentLimit: FREE_STUDENT_LIMIT,
      pricing: { '3m': 0, '6m': 0, '12m': 0 },
      features: [
        'Up to 10 active students',
        'Full access for 7 days',
        'Attendance, classes & grading',
        'Upgrade anytime to keep your campus live',
      ],
    },
    {
      id: 'tier_100',
      name: '100 Students',
      tagline: 'For academies, coaching centers, and small schools',
      studentLimit: 100,
      pricing: { '3m': 1500, '6m': 2700, '12m': 4800 },
      features: [
        'Up to 100 active students',
        'Attendance, fees, grades & payroll',
        'Parent, student & teacher portals',
        'Cloud sync & offline support',
      ],
    },
    {
      id: 'tier_350',
      name: '350 Students',
      tagline: 'Built for growing private schools',
      studentLimit: 350,
      pricing: { '3m': 3000, '6m': 5400, '12m': 9600 },
      features: [
        'Up to 350 active students',
        'Full family fee ledgers & vouchers',
        'Role-based teacher & staff access',
        'Automated PDF exports & backups',
      ],
    },
    {
      id: 'tier_500',
      name: '500 Students',
      tagline: 'Ideal for established single-campus schools',
      studentLimit: 500,
      pricing: { '3m': 4200, '6m': 7500, '12m': 13500 },
      features: [
        'Up to 500 active students',
        'All 350 Students plan features',
        'Bulk CSV import & report cards',
        'Priority onboarding assistance',
      ],
    },
    {
      id: 'tier_1000',
      name: '1,000 Students',
      tagline: 'Multi-section schools and colleges',
      studentLimit: 1000,
      pricing: { '3m': 7000, '6m': 12600, '12m': 22500 },
      features: [
        'Up to 1,000 active students',
        'All 500 Students plan features',
        'High-volume exams & mark sheets',
        'Priority campus support',
      ],
    },
    {
      id: 'tier_2000',
      name: '2,000 Students',
      tagline: 'Large campuses and multi-shift institutions',
      studentLimit: 2000,
      pricing: { '3m': 11000, '6m': 19800, '12m': 36000 },
      features: [
        'Up to 2,000 active students',
        'All 1,000 Students plan features',
        'Dedicated support assistance',
        'Lowest cost per student',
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
      id: 'jazzcash',
      method: 'jazzcash',
      label: 'JazzCash',
      accountTitle: 'Update in Super Admin Settings',
      accountNumber: '0300-0000000',
      instructions: 'Send exact PKR total and copy the 11–12 digit TID from the SMS receipt.',
      enabled: true,
    },
    {
      id: 'easypaisa',
      method: 'easypaisa',
      label: 'EasyPaisa',
      accountTitle: 'Update in Super Admin Settings',
      accountNumber: '0345-0000000',
      instructions: 'Transfer via EasyPaisa app and enter the transaction ID (TID) below.',
      enabled: true,
    },
    {
      id: 'bank',
      method: 'bank',
      label: 'Bank Transfer',
      bankName: 'Update Bank Name in Super Admin Settings',
      accountTitle: 'Update in Super Admin Settings',
      accountNumber: '00000000000000',
      iban: 'PK00XXXX0000000000000000',
      instructions: 'Use Raast or IBFT transfer and attach your screenshot or PDF receipt.',
      enabled: true,
    },
  ],
  disabledFeatures: [],
  updatedAt: '2026-01-01T00:00:00.000Z',
};

export const MAX_BANK_ACCOUNTS = 10;
export const MAX_PAYMENT_LOGO_URL_LENGTH = 140_000;

const SAFE_PAYMENT_LOGO_DATA_URI_RE =
  /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

const WALLET_METHODS: PaymentMethod[] = ['jazzcash', 'easypaisa'];

/**
 * Validates wallet/bank logo URLs so dangerous schemes (SVG data URIs,
 * javascript:, vbscript:, protocol-relative //, credentials) cannot be stored.
 */
export function sanitizePaymentLogoUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_PAYMENT_LOGO_URL_LENGTH) return undefined;

  if (SAFE_PAYMENT_LOGO_DATA_URI_RE.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      if (parsed.username || parsed.password) return undefined;
      return parsed.toString().slice(0, 1024);
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function sanitizePaymentAccountId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 48);
}

export function getPaymentAccountId(
  acct: Pick<PaymentAccountConfig, 'id' | 'method'>,
  bankIndex: number = 0,
): string {
  const cleaned = sanitizePaymentAccountId(acct.id);
  if (cleaned) return cleaned;
  if (acct.method === 'jazzcash') return 'jazzcash';
  if (acct.method === 'easypaisa') return 'easypaisa';
  return bankIndex <= 0 ? 'bank' : `bank_${bankIndex + 1}`;
}

export function isPaymentAccountEnabled(
  acct: Pick<PaymentAccountConfig, 'enabled'> | null | undefined,
): boolean {
  return Boolean(acct && acct.enabled !== false);
}

export function isPaymentAccountAutoVerifyEnabled(
  acct: Pick<PaymentAccountConfig, 'enabled' | 'autoVerify'> | null | undefined,
): boolean {
  return Boolean(acct && acct.enabled !== false && acct.autoVerify === true);
}

export const COMMON_SENDER_BANKS: readonly string[] = [
  'JazzCash',
  'EasyPaisa',
  'SadaPay',
  'NayaPay',
  'Meezan Bank',
  'HBL',
  'UBL',
  'MCB',
  'Allied Bank',
  'Bank Alfalah',
  'Faysal Bank',
  'Askari Bank',
  'Bank of Punjab',
  'Standard Chartered',
  'HabibMetro',
  'Raast',
];

export const AUTO_VERIFY_PENDING_MESSAGE =
  'Auto-verifying within 2 minutes after submission. If it cannot be verified automatically, it will stay saved for Super Admin approval.';

export function sanitizeLast4Digits(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\D/g, '').slice(-4);
}

export function validatePaymentSubmissionInput(input: {
  proofKey?: string | null;
  transactionRef?: string | null;
  senderName?: string | null;
  senderAccountLast4?: string | null;
}): { ok: true; hasProof: boolean; hasDetails: boolean } | { ok: false; error: string } {
  const hasProof = Boolean(input.proofKey && input.proofKey.trim());
  const txRef = (input.transactionRef || '').trim();
  const senderName = (input.senderName || '').trim();
  const last4Raw = (input.senderAccountLast4 || '').trim();
  const hasDetails = txRef.length >= 4 && senderName.length >= 2;

  if (last4Raw && sanitizeLast4Digits(last4Raw).length !== 4) {
    return { ok: false, error: 'Enter exactly the last 4 digits of the sender account number.' };
  }
  if (!hasProof && !hasDetails) {
    return {
      ok: false,
      error:
        'Attach a payment screenshot/PDF OR enter your Transaction ID (TID) and Sender Account Name.',
    };
  }
  if (txRef.length > 0 && txRef.length < 4) {
    return { ok: false, error: 'Transaction ID (TID) must be at least 4 characters.' };
  }
  if (senderName.length > 0 && senderName.length < 2) {
    return { ok: false, error: 'Sender account name must be at least 2 characters.' };
  }
  return { ok: true, hasProof, hasDetails };
}

export function getEnabledPaymentAccounts(
  config: Pick<PlatformBillingConfig, 'paymentAccounts'>,
): PaymentAccountConfig[] {
  if (!Array.isArray(config.paymentAccounts)) return [];
  return config.paymentAccounts.filter(isPaymentAccountEnabled);
}

export function getPaymentAccountDisplayLabel(acct: PaymentAccountConfig): string {
  if (acct.method === 'bank') {
    const label = acct.label?.trim();
    const bankName = acct.bankName?.trim();
    if (label && label.toLowerCase() !== 'bank transfer') return label;
    if (bankName && !bankName.toLowerCase().startsWith('update bank name')) return bankName;
    return label || bankName || 'Bank Transfer';
  }
  return acct.label?.trim() || (acct.method === 'jazzcash' ? 'JazzCash' : 'EasyPaisa');
}

export function normalizePaymentAccounts(raw: unknown): PaymentAccountConfig[] {
  const defaults = DEFAULT_PLATFORM_BILLING_CONFIG.paymentAccounts;
  if (!Array.isArray(raw) || raw.length === 0) {
    return defaults.map((d) => ({ ...d }));
  }

  const out: PaymentAccountConfig[] = [];
  for (const method of WALLET_METHODS) {
    const fallback = defaults.find((d) => d.method === method)!;
    const found = raw.find(
      (item): item is Partial<PaymentAccountConfig> =>
        Boolean(item && typeof item === 'object' && (item as PaymentAccountConfig).method === method),
    );
    if (!found) {
      out.push({ ...fallback });
      continue;
    }
    const logoUrl = sanitizePaymentLogoUrl(found.logoUrl);
    out.push({
      id: method,
      method,
      label: typeof found.label === 'string' && found.label.trim() ? found.label.trim() : fallback.label,
      accountTitle: typeof found.accountTitle === 'string' ? found.accountTitle.trim() : fallback.accountTitle,
      accountNumber: typeof found.accountNumber === 'string' ? found.accountNumber.trim() : fallback.accountNumber,
      instructions:
        typeof found.instructions === 'string'
          ? found.instructions.trim()
          : fallback.instructions || '',
      enabled: found.enabled !== false,
      autoVerify: found.autoVerify === true,
      ...(logoUrl ? { logoUrl } : {}),
    });
  }

  const seenBankIds = new Set<string>(['jazzcash', 'easypaisa']);
  const incomingBanks = raw.filter(
    (item): item is Partial<PaymentAccountConfig> =>
      Boolean(item && typeof item === 'object' && (item as PaymentAccountConfig).method === 'bank'),
  );
  incomingBanks.slice(0, MAX_BANK_ACCOUNTS).forEach((bank, idx) => {
    let id = sanitizePaymentAccountId(bank.id);
    if (!id || seenBankIds.has(id)) {
      id = idx === 0 && !seenBankIds.has('bank') ? 'bank' : `bank_${idx + 1}`;
      let suffix = 2;
      while (seenBankIds.has(id)) {
        id = `bank_${idx + 1}_${suffix}`;
        suffix += 1;
      }
    }
    seenBankIds.add(id);
    const logoUrl = sanitizePaymentLogoUrl(bank.logoUrl);
    out.push({
      id,
      method: 'bank',
      label:
        typeof bank.label === 'string' && bank.label.trim()
          ? bank.label.trim()
          : typeof bank.bankName === 'string' && bank.bankName.trim()
            ? bank.bankName.trim()
            : 'Bank Transfer',
      bankName: typeof bank.bankName === 'string' ? bank.bankName.trim() : '',
      accountTitle: typeof bank.accountTitle === 'string' ? bank.accountTitle.trim() : '',
      accountNumber: typeof bank.accountNumber === 'string' ? bank.accountNumber.trim() : '',
      iban: typeof bank.iban === 'string' ? bank.iban.trim() : '',
      instructions: typeof bank.instructions === 'string' ? bank.instructions.trim() : '',
      enabled: bank.enabled !== false,
      autoVerify: bank.autoVerify === true,
      ...(logoUrl ? { logoUrl } : {}),
    });
  });

  return out;
}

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

  const planId: PlanId = resolvePlanId(raw.planId);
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

export function addDaysIso(
  baseIsoOrNull: string | null | undefined,
  days: number,
  nowMs: number = Date.now(),
): string {
  const safeDays = Math.max(0, Math.floor(days));
  const existingMs = baseIsoOrNull ? Date.parse(baseIsoOrNull) : NaN;
  const startMs = Number.isFinite(existingMs) ? existingMs : nowMs;
  return new Date(startMs + safeDays * 86_400_000).toISOString();
}

export function getTrialExpiresAt(
  sub: Partial<InstituteSubscription> | null | undefined,
  instituteCreatedAt?: string | null,
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): string | null {
  const norm = normalizeSubscription(sub, config);
  if (norm.planId !== 'free') return null;
  if (norm.expiresAt) return norm.expiresAt;
  if (instituteCreatedAt && !Number.isNaN(Date.parse(instituteCreatedAt))) {
    const trialDays =
      Number.isFinite(config.trialDays) && config.trialDays > 0
        ? Math.floor(config.trialDays)
        : FREE_TRIAL_DAYS;
    return addDaysIso(instituteCreatedAt, trialDays);
  }
  return null;
}

export function getSubscriptionAccessState(
  sub: Partial<InstituteSubscription> | null | undefined,
  instituteCreatedAt?: string | null,
  nowMs: number = Date.now(),
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
): SubscriptionAccessState {
  const norm = normalizeSubscription(sub, config);
  const freeLimit =
    Number.isFinite(config.freeStudentLimit) && config.freeStudentLimit > 0
      ? Math.floor(config.freeStudentLimit)
      : FREE_STUDENT_LIMIT;

  if (norm.planId === 'free') {
    const trialExpiresAt = getTrialExpiresAt(norm, instituteCreatedAt, config);
    const isTrialExpired = Boolean(trialExpiresAt) && !isIsoActive(trialExpiresAt, nowMs);
    const effectiveStudentLimit =
      norm.studentLimit && norm.studentLimit > 0 ? norm.studentLimit : freeLimit;
    return {
      isTrial: true,
      isTrialActive: !isTrialExpired,
      isTrialExpired,
      isPaidActive: false,
      isPaidExpired: false,
      accessBlocked: isTrialExpired,
      expiresAt: trialExpiresAt,
      daysRemaining: getDaysRemaining(trialExpiresAt, nowMs),
      effectiveStudentLimit,
    };
  }

  const isPaidExpired = Boolean(norm.expiresAt) && !isIsoActive(norm.expiresAt, nowMs);
  return {
    isTrial: false,
    isTrialActive: false,
    isTrialExpired: false,
    isPaidActive: !isPaidExpired,
    isPaidExpired,
    accessBlocked: isPaidExpired,
    expiresAt: norm.expiresAt,
    daysRemaining: getDaysRemaining(norm.expiresAt, nowMs),
    effectiveStudentLimit: isPaidExpired ? freeLimit : norm.studentLimit,
  };
}

export function canAddNewStudents(
  sub: Partial<InstituteSubscription> | null | undefined,
  currentCount: number,
  addingCount: number = 1,
  nowMs: number = Date.now(),
  config: PlatformBillingConfig = DEFAULT_PLATFORM_BILLING_CONFIG,
  instituteCreatedAt?: string | null,
): StudentLimitCheck {
  const norm = normalizeSubscription(sub, config);
  const access = getSubscriptionAccessState(norm, instituteCreatedAt, nowMs, config);
  const expiredPaid = access.isPaidExpired;
  const expiredTrial = access.isTrialExpired;
  const effectivePlanId: PlanId = expiredPaid ? 'free' : norm.planId;
  const limit = access.effectiveStudentLimit;
  const safeCurrent = Math.max(0, Math.floor(currentCount));
  const safeAdding = Math.max(1, Math.floor(addingCount));
  const trialDays =
    Number.isFinite(config.trialDays) && config.trialDays > 0
      ? Math.floor(config.trialDays)
      : FREE_TRIAL_DAYS;

  if (expiredTrial || expiredPaid) {
    return {
      allowed: false,
      limit,
      currentCount: safeCurrent,
      remaining: 0,
      isExpiredPaidPlan: expiredPaid,
      isTrialExpired: expiredTrial,
      effectivePlanId,
      reason: expiredTrial
        ? `Your ${trialDays}-day free trial has expired. Please buy a plan in Settings -> Plan & Billing to continue adding students and using your campus workspace.`
        : 'Your paid plan has expired. Please renew or buy a plan in Settings -> Plan & Billing to continue adding students and using your campus workspace.',
    };
  }

  if (limit === null) {
    return {
      allowed: true,
      limit: null,
      currentCount: safeCurrent,
      remaining: null,
      isExpiredPaidPlan: false,
      isTrialExpired: false,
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
      isExpiredPaidPlan: false,
      isTrialExpired: false,
      effectivePlanId,
    };
  }

  const planLabel =
    effectivePlanId === 'free'
      ? `${trialDays}-day Free Trial (${limit} students max)`
      : `${getPlanConfig(effectivePlanId, config).name} plan`;

  return {
    allowed: false,
    limit,
    currentCount: safeCurrent,
    remaining,
    isExpiredPaidPlan: false,
    isTrialExpired: false,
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

  const proDesignAllowed = isFeatureEnabled(config, 'proDesign');
  const smsAllowed = isFeatureEnabled(config, 'sms');
  const aiScanAllowed = isFeatureEnabled(config, 'aiScan');

  let includeProDesign = false;
  let proDesignMonths = 0;
  let proDesignAmountPkr = 0;

  if (input.includeProDesign && proDesignAllowed) {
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
  if (input.smsPackId && smsAllowed) {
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
  if (input.aiScanPackId && aiScanAllowed) {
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
