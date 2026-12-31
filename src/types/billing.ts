export type PlanId =
  | 'free'
  | 'tier_100'
  | 'tier_350'
  | 'tier_500'
  | 'tier_1000'
  | 'tier_2000';

export type LegacyPlanId = 'standard' | 'growth' | 'unlimited';

export type BillingCycle = 'none' | '3m' | '6m' | '12m';

export type PaymentMethod = 'jazzcash' | 'easypaisa' | 'bank';

export type BillingRequestStatus = 'pending' | 'approved' | 'rejected';

export type PaymentVerificationStatus =
  | 'verified'
  | 'pending'
  | 'amount_mismatch'
  | 'already_claimed'
  | 'invalid'
  | 'manual_review'
  | 'error';

export interface PlanPricing {
  '3m': number;
  '6m': number;
  '12m': number;
}

export interface BasePlanConfig {
  id: PlanId;
  name: string;
  tagline: string;
  /** Maximum active students allowed; null means unlimited (owner override). */
  studentLimit: number | null;
  pricing: PlanPricing;
  features: string[];
}

export interface SmsPackConfig {
  id: string;
  label: string;
  credits: number;
  pricePkr: number;
}

export interface AiScanPackConfig {
  id: string;
  label: string;
  credits: number;
  pricePkr: number;
}

export interface ProDesignPricing {
  name: string;
  tagline: string;
  pricing: PlanPricing;
  features: string[];
}

export interface PaymentAccountConfig {
  id?: string;
  method: PaymentMethod;
  label: string;
  accountTitle: string;
  accountNumber: string;
  bankName?: string;
  iban?: string;
  instructions?: string;
  enabled?: boolean;
  /** When enabled alongside server-side WaFlow configuration, screenshot proofs auto-verify within ~2 minutes. */
  autoVerify?: boolean;
  logoUrl?: string;
}

export type PlatformFeatureKey =
  | 'sms'
  | 'aiScan'
  | 'proDesign'
  | 'attendance'
  | 'fees'
  | 'grades'
  | 'calendar'
  | 'analytics'
  | 'studentCards'
  | 'payroll'
  | 'esheets';

export interface PlatformBillingConfig {
  currency: 'PKR';
  /** Maximum active students allowed during the free trial. */
  freeStudentLimit: number;
  /** Number of days the free trial remains usable before a paid plan is required. */
  trialDays: number;
  plans: BasePlanConfig[];
  smsPacks: SmsPackConfig[];
  aiScanPacks: AiScanPackConfig[];
  proDesign: ProDesignPricing;
  paymentAccounts: PaymentAccountConfig[];
  /** Globally disabled add-ons or modules that appear as "Temporarily Unavailable" across app & plans. */
  disabledFeatures?: PlatformFeatureKey[];
  updatedAt: string;
  updatedBy?: string;
}

export interface InstituteSubscription {
  planId: PlanId;
  /** Active student limit snapshot for the active plan; null = unlimited. */
  studentLimit: number | null;
  /** ISO date string when the active trial or paid base plan expires; null only for manual no-expiry override. */
  expiresAt: string | null;
  /** ISO date string when Pro Design add-on expires; null if inactive. */
  proDesignExpiresAt: string | null;
  /** Prepaid SMS alert credits (never expire). */
  smsCredits: number;
  /** Prepaid AI mark sheet scan credits (never expire). */
  aiScanCredits: number;
  /** Cumulative SMS credits issued across approved orders/overrides. */
  totalSmsCreditsIssued?: number;
  /** Cumulative AI scan credits issued across approved orders/overrides. */
  totalAiScanCreditsIssued?: number;
  /** Optional last approved billing cycle metadata. */
  lastBillingCycle?: BillingCycle;
  updatedAt: string;
  updatedBy?: string;
}

export interface BillingQuoteInput {
  /** Base plan to purchase/renew, or null for add-on-only order. */
  planId: Exclude<PlanId, 'free'> | null;
  /** Billing cycle for base plan and/or Pro Design add-on. */
  billingCycle: BillingCycle;
  /** Optional prepaid SMS pack ID. */
  smsPackId: string | null;
  /** Whether to purchase/renew Pro Design add-on for `billingCycle`. */
  includeProDesign: boolean;
  /** Optional prepaid AI mark sheet scan pack ID. */
  aiScanPackId: string | null;
}

export interface BillingQuoteSummary {
  planId: Exclude<PlanId, 'free'> | null;
  planName: string | null;
  billingCycle: BillingCycle;
  months: number;
  baseAmountPkr: number;
  smsPackId: string | null;
  smsCreditsAdded: number;
  smsAmountPkr: number;
  includeProDesign: boolean;
  proDesignMonths: number;
  proDesignAmountPkr: number;
  aiScanPackId: string | null;
  aiScanCreditsAdded: number;
  aiScanAmountPkr: number;
  totalAmountPkr: number;
  isEmpty: boolean;
}

export interface BillingPaymentRequest {
  id: string;
  instituteId: string;
  instituteName: string;
  instituteCode: string;
  submittedByUserId: string;
  submittedByName: string;
  submittedByEmail?: string;
  quote: BillingQuoteSummary;
  paymentMethod: PaymentMethod;
  paymentAccountId?: string;
  paymentAccountLabel?: string;
  transactionRef: string;
  senderName: string;
  senderPhone?: string;
  /** Last 4 digits of sender wallet/bank account number. */
  senderAccountLast4?: string;
  /** Sender bank or mobile wallet name. */
  senderBank?: string;
  /** Date and time when the sender made the transfer. */
  transactionAt?: string;
  note?: string;
  proofKey?: string;
  proofMimeType?: string;
  proofFileName?: string;
  status: BillingRequestStatus;
  createdAt: string;
  reviewedAt?: string;
  reviewedByEmail?: string;
  rejectionReason?: string;
  appliedSubscription?: InstituteSubscription;
  verificationStatus?: PaymentVerificationStatus;
  verificationReason?: string;
  verifiedAt?: string;
  verificationSource?: 'waflow' | 'manual';
}

export interface SubscriptionAccessState {
  isTrial: boolean;
  isTrialActive: boolean;
  isTrialExpired: boolean;
  isPaidActive: boolean;
  isPaidExpired: boolean;
  /** True when either the 7-day trial or a paid plan has expired and a plan purchase is required. */
  accessBlocked: boolean;
  expiresAt: string | null;
  daysRemaining: number | null;
  effectiveStudentLimit: number | null;
}

export interface StudentLimitCheck {
  allowed: boolean;
  limit: number | null;
  currentCount: number;
  remaining: number | null;
  isExpiredPaidPlan: boolean;
  isTrialExpired?: boolean;
  effectivePlanId: PlanId;
  reason?: string;
}

export interface BillingInstituteSummary {
  instituteId: string;
  name: string;
  code: string;
  instituteType?: string;
  academicYear?: string;
  email?: string;
  phone?: string;
  createdAt?: string;
  studentCount: number;
  teacherCount: number;
  classCount: number;
  effectiveStudentLimit: number | null;
  proDesignActive: boolean;
  isExpiredPaidPlan: boolean;
  isTrialExpired?: boolean;
  subscription: InstituteSubscription;
  pendingRequestCount: number;
  lastUpdatedAt?: string;
}

export interface BillingOverviewStats {
  pendingRequests: number;
  approvedRequests: number;
  rejectedRequests: number;
  activePaidInstitutes: number;
  totalInstitutes: number;
  totalStudents: number;
  totalTeachers: number;
  totalClasses: number;
  estimatedMrrPkr: number;
  totalApprovedRevenuePkr: number;
  totalSmsCreditsIssued: number;
  totalAiScanCreditsIssued: number;
}

export interface OwnerInstituteDetails {
  instituteId: string;
  name: string;
  code: string;
  instituteType: string;
  academicYear?: string;
  address?: string;
  phone?: string;
  email?: string;
  createdAt?: string;
  counts: {
    students: number;
    teachers: number;
    classes: number;
    subjects: number;
    attendanceRecords: number;
    classTests: number;
    grades: number;
    announcements: number;
    calendarEvents: number;
    feeInvoices: number;
    payrollRecords: number;
  };
  fees: {
    totalBilledPkr: number;
    totalCollectedPkr: number;
    totalPendingPkr: number;
    paidCount: number;
    unpaidOrPartialCount: number;
  };
  classes: Array<{
    id: string;
    name: string;
    gradeLevel: string;
    section: string;
    studentCount: number;
  }>;
  teachers: Array<{
    id: string;
    fullName: string;
    phone?: string;
    email?: string;
    subjectFocus?: string;
  }>;
  subscription: InstituteSubscription;
}
