import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Building2,
  CalendarDays,
  Check,
  CheckSquare,
  CreditCard,
  FileText,
  GraduationCap,
  IdCard,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
  Users,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { DepthBevelIcon, HeroCampus3DStage, Tilt3DCard } from './Home3DShowcase';
import { PublicSiteFooter, PublicSiteHeader } from './PublicInfoPages';
import type { PublicPageId } from '../utils/publicPages';
import type { BasePlanConfig, BillingCycle, PlatformBillingConfig } from '../types/billing';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  cycleToMonths,
  formatPkr,
} from '../utils/billing';
import { unpackBillingConfig } from '../utils/billingCompact';

interface PublicHomePageProps {
  onNavigate: (
    page: PublicPageId,
    options?: { role?: 'admin' | 'teacher' | 'parent' | 'student' },
  ) => void;
  onOpenEsheets?: () => void;
  isOnline?: boolean;
}

type TermCycle = Extract<BillingCycle, '3m' | '6m' | '12m'>;

const FEATURE_GROUPS: Array<{
  id: string;
  icon: React.FC<{ className?: string }>;
  title: string;
  description: string;
  highlights: string[];
  span?: 'wide' | 'normal';
  tone?: 'forest' | 'gold';
}> = [
  {
    id: 'attendance',
    icon: CheckSquare,
    title: 'Daily Attendance & Leave Flow',
    description:
      'Opens directly on today’s date so teachers mark registers in seconds. Tracks student and faculty attendance, late arrivals, and leave approvals.',
    highlights: ['Always defaults to today', 'Bulk present / absent / leave', 'Monthly history & exports'],
    span: 'wide',
    tone: 'forest',
  },
  {
    id: 'fees',
    icon: Wallet,
    title: 'Family Fees & Discount Ledgers',
    description:
      'Group siblings under one family ledger with automatic discounts, monthly vouchers, partial payments, and clean printable receipts.',
    highlights: ['Parent phone-first linking', 'Sibling & custom discounts', 'Live overdue summaries'],
    span: 'normal',
    tone: 'gold',
  },
  {
    id: 'academics',
    icon: BookOpen,
    title: 'Tests, Homework & Report Cards',
    description:
      'Publish daily homework, record class tests and term exams, scan handwritten mark sheets, and customize branded PDF report cards.',
    highlights: ['Custom PDF report designer', 'Handwritten mark-sheet scan', 'Subject-wise mark sheets'],
    span: 'normal',
    tone: 'forest',
  },
  {
    id: 'payroll',
    icon: CreditCard,
    title: 'Faculty Payroll & Payslips',
    description:
      'Manage staff salaries, allowances, deductions, and monthly payroll cycles with printable payslips and faculty portal access.',
    highlights: ['One-click monthly runs', 'Itemized payslip PDFs', 'Teacher leave integration'],
    span: 'normal',
    tone: 'forest',
  },
  {
    id: 'offline',
    icon: WifiOff,
    title: 'Offline-First PWA & Push Alerts',
    description:
      'Install EduNex on any phone or desktop. Keep working when internet drops and receive instant Web Push alerts that trigger automatic sync.',
    highlights: ['Auto-sync on open & push', 'Queued offline mutations', 'Installable on Android & iOS'],
    span: 'wide',
    tone: 'forest',
  },
  {
    id: 'esheets',
    icon: IdCard,
    title: 'ID Cards & Branded E-Sheets',
    description:
      'Generate student ID cards directly from roster records and share customized, printable practice E-Sheets with your school name and colors.',
    highlights: ['Print-ready student cards', 'Branded public E-Sheets', 'Zero manual re-typing'],
    span: 'normal',
    tone: 'gold',
  },
];

const FeatureMiniDiagram: React.FC<{ id: string }> = ({ id }) => {
  if (id === 'attendance') {
    return (
      <div
        aria-hidden="true"
        className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3 grid grid-cols-7 gap-1.5"
      >
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, idx) => (
          <div
            key={`${d}-${idx}`}
            className={`rounded-lg py-1.5 text-center font-mono text-[10px] font-semibold tabular-nums ${
              idx === 2
                ? 'bg-[#1B4332] text-[#F0CFA0] shadow-sm'
                : idx < 5
                  ? 'bg-[#E8F1EC] text-[#1B4332]'
                  : 'bg-[#F3EFE6] text-[#94A3B8]'
            }`}
          >
            {d}
          </div>
        ))}
      </div>
    );
  }
  if (id === 'fees') {
    return (
      <div aria-hidden="true" className="relative h-14 flex items-center">
        <div className="absolute left-3 right-0 top-3 h-9 rounded-lg border border-[#E5DFD3] bg-[#F3EFE6]" />
        <div className="relative z-10 w-[92%] h-10 rounded-lg border border-[#E5DFD3] bg-white px-3 flex items-center justify-between shadow-sm">
          <span className="text-[11px] font-semibold text-[#1E293B]">Combined Family Slip</span>
          <span className="font-mono text-[10px] font-semibold text-[#1B4332]">2 Siblings</span>
        </div>
      </div>
    );
  }
  if (id === 'offline') {
    return (
      <div
        aria-hidden="true"
        className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-3 flex items-center justify-between gap-3"
      >
        <div className="flex items-center gap-2">
          <span className="h-7 w-7 rounded-lg bg-[#1B4332] text-[#F0CFA0] inline-flex items-center justify-center">
            <Bell className="w-3.5 h-3.5" />
          </span>
          <div className="text-[11px] font-semibold text-[#1E293B]">Push Received</div>
        </div>
        <div className="flex-1 h-1.5 rounded-full bg-[#E5DFD3] overflow-hidden max-w-[140px]">
          <div className="h-full w-full rounded-full bg-gradient-to-r from-[#1B4332] to-[#2D6A4F]" />
        </div>
        <div className="text-[10px] font-mono font-semibold text-[#1B4332] whitespace-nowrap">
          Auto-Sync
        </div>
      </div>
    );
  }
  return null;
};

const PORTAL_ROLES: Array<{
  id: 'admin' | 'teacher' | 'parent' | 'student';
  title: string;
  subtitle: string;
  icon: React.FC<{ className?: string }>;
  points: string[];
}> = [
  {
    id: 'admin',
    title: 'Admin & Principal',
    subtitle: 'Full campus oversight across one or multiple institutes.',
    icon: ShieldCheck,
    points: [
      'Sign in securely with Email OTP, Google, or Phone & Password',
      'Configure classes, sections, default fees, and PDF templates',
      'Monitor audit logs, billing plans, and staff permissions',
    ],
  },
  {
    id: 'teacher',
    title: 'Faculty & Teacher',
    subtitle: 'Fast classroom workflows built for mobile and desk.',
    icon: Users,
    points: [
      'Mark daily attendance for assigned classes in seconds',
      'Assign homework, grade class tests, and export mark sheets',
      'Request leave and view monthly payroll payslips',
    ],
  },
  {
    id: 'parent',
    title: 'Parent & Guardian',
    subtitle: 'Every child across every linked campus in one login.',
    icon: Building2,
    points: [
      'Live attendance, homework, exam results, and campus notices',
      'Combined family fee vouchers and verified payment history',
      'Submit leave requests and receive instant push alerts',
    ],
  },
  {
    id: 'student',
    title: 'Student Portal',
    subtitle: 'Clear visibility into classes, homework, and progress.',
    icon: GraduationCap,
    points: [
      'Check daily timetable, homework tasks, and announcements',
      'Review class test marks, term report cards, and attendance',
      'Protected private login issued directly by the school office',
    ],
  },
];

const WORKFLOW_HIGHLIGHTS = [
  {
    step: '01',
    title: 'Launch your campus in under two minutes',
    text: 'Register as Principal or Admin, choose your institution type, and create an isolated workspace for your school, academy, college, or coaching center.',
  },
  {
    step: '02',
    title: 'Onboard classes, parents & staff cleanly',
    text: 'Add classes, sections, and your first student right from Attendance — with phone-first parent auto-fill that automatically groups siblings.',
  },
  {
    step: '03',
    title: 'Run daily operations online or offline',
    text: 'Mark attendance, issue fee receipts, publish homework, and print report cards. Every update syncs across devices automatically when connected.',
  },
];

const TRUST_SIGNALS = [
  { icon: Mail, label: 'Admin Email OTP', note: '6-digit code sent from verify@edunex.pk' },
  { icon: Lock, label: 'Role-Scoped Isolation', note: 'Separate Admin, Teacher, Parent & Student views' },
  { icon: Bell, label: 'Instant Push Sync', note: 'Real-time alerts keep families informed' },
  { icon: Smartphone, label: 'Desktop & Mobile PWA', note: 'No app-store delay — install in one tap' },
];

const CYCLE_OPTIONS: Array<{ id: TermCycle; label: string }> = [
  { id: '3m', label: '3 Months' },
  { id: '6m', label: '6 Months' },
  { id: '12m', label: '12 Months' },
];

function computeSavingsPct(plan: BasePlanConfig, cycle: TermCycle): number {
  if (cycle === '3m') return 0;
  const baseMonthly = (plan.pricing['3m'] || 0) / 3;
  const cycleMonthly = (plan.pricing[cycle] || 0) / cycleToMonths(cycle);
  if (baseMonthly <= 0 || cycleMonthly >= baseMonthly) return 0;
  return Math.round(((baseMonthly - cycleMonthly) / baseMonthly) * 100);
}

export const PublicHomePage: React.FC<PublicHomePageProps> = ({
  onNavigate,
  onOpenEsheets,
  isOnline = true,
}) => {
  const [billingConfig, setBillingConfig] = useState<PlatformBillingConfig>(
    DEFAULT_PLATFORM_BILLING_CONFIG,
  );
  const [billingCycle, setBillingCycle] = useState<TermCycle>('12m');

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    fetch('/api/billing/catalog?compact=1', { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data) return;
        const unpacked = unpackBillingConfig(data.c || data.config);
        setBillingConfig(unpacked);
      })
      .catch(() => {
        // Offline or unreachable — retain default catalog safely
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, []);

  const trialPlan = useMemo(
    () => billingConfig.plans.find((p) => p.id === 'free') || DEFAULT_PLATFORM_BILLING_CONFIG.plans[0],
    [billingConfig],
  );
  const paidPlans = useMemo(
    () => billingConfig.plans.filter((p) => p.id !== 'free'),
    [billingConfig],
  );
  const trialDays = billingConfig.trialDays || DEFAULT_PLATFORM_BILLING_CONFIG.trialDays;
  const trialLimit = billingConfig.freeStudentLimit || DEFAULT_PLATFORM_BILLING_CONFIG.freeStudentLimit;
  const monthsCount = cycleToMonths(billingCycle);

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col overflow-x-clip">
      <PublicSiteHeader
        activePage="home"
        onNavigate={(page) => onNavigate(page)}
        onOpenEsheets={onOpenEsheets}
        isOnline={isOnline}
      />

      <main className="flex-1">
        {/* 3D Studio Hero Section */}
        <section className="relative border-b border-[#E5DFD3] iso-grid-bg overflow-x-clip">
          <div aria-hidden="true" className="absolute inset-0 hero-radial-wash pointer-events-none" />
          <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-10 sm:py-14 lg:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-10 items-center">
            <div className="lg:col-span-5 xl:col-span-5 space-y-6">
              <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                Schools · Academies · Colleges · Coaching
              </p>

              <h1 className="font-display text-4xl sm:text-5xl lg:text-[54px] font-semibold tracking-tight text-[#142E22] leading-[1.06] text-balance">
                Every register, fee voucher, and report card — unified in 3D clarity.
              </h1>

              <p className="text-base sm:text-lg text-[#526071] leading-relaxed max-w-xl">
                EduNex gives principals, teachers, parents, and students one fast, offline-ready workspace for daily attendance, family fee ledgers, grades, payroll, ID cards, and instant push alerts.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-6 py-3.5 text-sm font-semibold depth-button-3d min-h-[48px] cursor-pointer"
                >
                  <span>Sign In to Your Portal</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1B4332]/25 bg-[#FFFFFF] hover:bg-[#F3EFE6] text-[#1B4332] px-6 py-3.5 text-sm font-semibold depth-shadow-card min-h-[48px] cursor-pointer"
                >
                  <span>Start {trialDays}-Day Trial</span>
                </button>
              </div>

              <div className="pt-5 border-t border-[#E5DFD3] grid grid-cols-3 gap-4 sm:gap-5 text-xs">
                <div>
                  <div className="font-display text-xl sm:text-2xl font-semibold text-[#1B4332] tabular-nums">
                    4 Portals
                  </div>
                  <div className="text-[#526071] mt-0.5">Admin, Staff, Parent, Student</div>
                </div>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-semibold text-[#1B4332] tabular-nums">
                    {trialDays}-Day Trial
                  </div>
                  <div className="text-[#526071] mt-0.5">{trialLimit} students · plans to 2,000</div>
                </div>
                <div>
                  <div className="font-display text-xl sm:text-2xl font-semibold text-[#1B4332] tabular-nums">
                    Offline Ready
                  </div>
                  <div className="text-[#526071] mt-0.5">Auto-syncs on reconnect</div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7 xl:col-span-7">
              <HeroCampus3DStage />
            </div>
          </div>
        </section>

        {/* Architectural Capability Strip */}
        <section className="border-b border-[#E5DFD3] bg-[#FFFFFF]">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-7 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {TRUST_SIGNALS.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.label} className="flex items-start gap-3.5">
                  <DepthBevelIcon icon={Icon} size="sm" />
                  <div>
                    <div className="text-sm font-semibold text-[#1E293B]">{item.label}</div>
                    <div className="text-xs text-[#526071] mt-0.5 leading-relaxed">{item.note}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 3D Max Feature Suite Bento Grid */}
        <section
          id="features"
          className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-20 space-y-10"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                Complete Campus Suite
              </p>
              <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#142E22] leading-tight text-balance">
                Everything your office, teachers, and parents rely on — crafted with tactile depth.
              </h2>
            </div>
            <a
              href="#plans"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1B4332] hover:underline whitespace-nowrap shrink-0"
            >
              <span>View Student Plans</span>
              <ArrowRight className="w-4 h-4" />
            </a>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {FEATURE_GROUPS.map((feature) => {
              const isWide = feature.span === 'wide';
              return (
                <Tilt3DCard
                  key={feature.id}
                  maxTilt={isWide ? 4 : 5.5}
                  className={`rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] p-6 flex flex-col justify-between gap-5 depth-shadow-card hover:border-[#C7BFA9] ${
                    isWide ? 'lg:col-span-2' : 'lg:col-span-1'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <DepthBevelIcon
                        icon={feature.icon}
                        tone={feature.tone === 'gold' ? 'gold' : 'forest'}
                      />
                      <span className="font-mono text-[10px] font-semibold uppercase tracking-widest text-[#64748B]">
                        Module
                      </span>
                    </div>

                    <div className="space-y-2">
                      <h3 className="font-display text-xl font-semibold text-[#1E293B]">
                        {feature.title}
                      </h3>
                      <p className="text-sm text-[#526071] leading-relaxed">
                        {feature.description}
                      </p>
                    </div>

                    <FeatureMiniDiagram id={feature.id} />
                  </div>

                  <ul className="space-y-1.5 pt-4 border-t border-[#E5DFD3] text-xs text-[#334155]">
                    {feature.highlights.map((h) => (
                      <li key={h} className="flex items-center gap-2">
                        <Check className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
                        <span>{h}</span>
                      </li>
                    ))}
                  </ul>
                </Tilt3DCard>
              );
            })}
          </div>
        </section>

        {/* Live Student Plans & Free Trial Showcase */}
        <section
          id="plans"
          className="border-t border-b border-[#E5DFD3] iso-grid-bg"
        >
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-20 space-y-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                  Simple Student-Based Plans
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#142E22] leading-tight text-balance">
                  Start with a {trialDays}-day free trial, then scale by students.
                </h2>
                <p className="text-sm sm:text-base text-[#526071] leading-relaxed">
                  Test every workflow with up to {trialLimit} active students for {trialDays} days. When ready, choose a capacity tier from 100 to 2,000 students.
                </p>
              </div>

              {/* 3D Tactile Billing Cycle Segmented Control */}
              <div
                role="group"
                aria-label="Billing cycle"
                className="inline-flex items-center rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] p-1.5 depth-shadow-card self-start lg:self-auto"
              >
                {CYCLE_OPTIONS.map((opt) => {
                  const active = billingCycle === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setBillingCycle(opt.id)}
                      className={`rounded-xl px-4 py-2 text-xs font-semibold transition-all min-h-[40px] whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Free Trial Featured Slab */}
            <Tilt3DCard
              dark
              maxTilt={2.5}
              className="rounded-2xl border border-[#F0CFA0]/25 bg-[#142E22] text-[#FAF8F4] p-6 sm:p-7 flex flex-col md:flex-row md:items-center justify-between gap-6 depth-shadow-card-dark"
            >
              <div className="space-y-2 max-w-2xl">
                <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-[#F0CFA0] uppercase tracking-wider">
                  <CalendarDays className="w-4 h-4" />
                  <span>{trialPlan.name}</span>
                  <span className="text-white/40">·</span>
                  <span className="tabular-nums">Up to {trialLimit} Students</span>
                  <span className="text-white/40">·</span>
                  <span className="tabular-nums">{trialDays} Days</span>
                </div>
                <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
                  {trialPlan.tagline}. Explore attendance, sibling fee ledgers, class tests, and parent portals before purchasing a plan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('create')}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#F0CFA0] hover:bg-[#F7E1BE] text-[#142E22] px-5 py-3 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[46px] cursor-pointer"
              >
                <span>Start {trialDays}-Day Trial</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </Tilt3DCard>

            {/* 5 Paid Student Tier Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
              {paidPlans.map((plan) => {
                const isPopular = plan.id === 'tier_350';
                const totalPrice = plan.pricing[billingCycle] || 0;
                const monthlyEq = monthsCount > 0 ? Math.round(totalPrice / monthsCount) : 0;
                const savings = computeSavingsPct(plan, billingCycle);
                const perStudentMo =
                  plan.studentLimit && plan.studentLimit > 0
                    ? Math.max(1, Math.round(monthlyEq / plan.studentLimit))
                    : 0;

                return (
                  <Tilt3DCard
                    key={plan.id}
                    dark={isPopular}
                    maxTilt={5}
                    className={`rounded-2xl border p-5 flex flex-col justify-between gap-5 ${
                      isPopular
                        ? 'bg-[#142E22] text-[#FAF8F4] border-[#F0CFA0]/45 depth-shadow-card-dark'
                        : 'bg-[#FFFFFF] text-[#1E293B] border-[#E5DFD3] depth-shadow-card hover:border-[#C7BFA9]'
                    }`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div
                            className={`text-[11px] font-semibold uppercase tracking-wider ${
                              isPopular ? 'text-[#F0CFA0]' : 'text-[#1B4332]'
                            }`}
                          >
                            {isPopular ? 'Most Popular' : 'Student Tier'}
                          </div>
                          <h3
                            className={`font-display text-2xl font-semibold mt-0.5 ${
                              isPopular ? 'text-white' : 'text-[#1E293B]'
                            }`}
                          >
                            {plan.name}
                          </h3>
                        </div>
                        {savings > 0 && (
                          <span
                            className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-md tabular-nums ${
                              isPopular
                                ? 'bg-[#F0CFA0] text-[#142E22]'
                                : 'bg-[#E8F1EC] text-[#1B4332]'
                            }`}
                          >
                            -{savings}%
                          </span>
                        )}
                      </div>

                      <div className="pt-2 border-t border-current/10">
                        <div
                          className={`font-display text-2xl font-semibold tabular-nums ${
                            isPopular ? 'text-white' : 'text-[#142E22]'
                          }`}
                        >
                          {formatPkr(totalPrice)}
                        </div>
                        <div
                          className={`text-xs mt-0.5 tabular-nums ${
                            isPopular ? 'text-slate-300' : 'text-[#526071]'
                          }`}
                        >
                          for {monthsCount} months · {formatPkr(monthlyEq)}/mo
                        </div>
                        {perStudentMo > 0 && (
                          <div
                            className={`font-mono text-[10px] mt-1 tabular-nums ${
                              isPopular ? 'text-[#F0CFA0]' : 'text-[#1B4332]'
                            }`}
                          >
                            ~{formatPkr(perStudentMo)} per student/mo
                          </div>
                        )}
                      </div>

                      <p
                        className={`text-xs leading-relaxed ${
                          isPopular ? 'text-slate-200' : 'text-[#526071]'
                        }`}
                      >
                        {plan.tagline}
                      </p>

                      <ul
                        className={`space-y-1.5 text-xs ${
                          isPopular ? 'text-slate-200' : 'text-[#334155]'
                        }`}
                      >
                        {plan.features.slice(0, 3).map((feat) => (
                          <li key={feat} className="flex items-start gap-2">
                            <Check
                              className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                                isPopular ? 'text-[#F0CFA0]' : 'text-[#1B4332]'
                              }`}
                            />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      onClick={() => onNavigate('create')}
                      className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl py-2.5 px-3 text-xs font-semibold transition-colors min-h-[42px] cursor-pointer ${
                        isPopular
                          ? 'bg-[#FAF8F4] hover:bg-white text-[#142E22]'
                          : 'border border-[#1B4332]/25 bg-[#FAF8F4] hover:bg-[#1B4332] hover:text-white text-[#1B4332]'
                      }`}
                    >
                      <span>Get Started</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </Tilt3DCard>
                );
              })}
            </div>

            <p className="text-xs text-[#526071] text-center">
              All plan prices, student caps, and trial duration are adjustable live by the platform owner.
            </p>
          </div>
        </section>

        {/* Dedicated Role Portals 3D Deck */}
        <section id="portals" className="border-b border-[#E5DFD3] bg-[#FFFFFF]">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-20 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2.5">
                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                  Four Tailored Portals
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#142E22] leading-tight">
                  Choose your role to sign in immediately.
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1B4332] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Open Portal Sign In</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              {PORTAL_ROLES.map((role) => (
                <Tilt3DCard
                  key={role.id}
                  maxTilt={6}
                  className="rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4] p-6 flex flex-col justify-between gap-6 depth-shadow-card hover:border-[#C7BFA9]"
                >
                  <div className="space-y-3.5">
                    <DepthBevelIcon
                      icon={role.icon}
                      tone={role.id === 'admin' ? 'gold' : 'forest'}
                    />
                    <div>
                      <h3 className="font-display text-xl font-semibold text-[#1E293B]">
                        {role.title}
                      </h3>
                      <p className="text-xs text-[#526071] mt-1 leading-relaxed">
                        {role.subtitle}
                      </p>
                    </div>
                    <ul className="space-y-2 pt-3 border-t border-[#E5DFD3] text-xs text-[#334155] leading-relaxed">
                      {role.points.map((pt) => (
                        <li key={pt} className="flex items-start gap-2">
                          <Check className="w-3.5 h-3.5 text-[#1B4332] shrink-0 mt-0.5" />
                          <span>{pt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => onNavigate('login', { role: role.id })}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#1B4332] hover:text-white text-[#1B4332] py-2.5 px-3 text-xs font-semibold transition-colors min-h-[42px] cursor-pointer"
                  >
                    <span>Sign in as {role.title.split(' ')[0]}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </Tilt3DCard>
              ))}
            </div>
          </div>
        </section>

        {/* Elevated Isometric Onboarding Timeline */}
        <section className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-20 space-y-10">
          <div className="max-w-xl space-y-2.5">
            <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
              Simple Onboarding
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#142E22]">
              From zero to a running school portal in minutes.
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {WORKFLOW_HIGHLIGHTS.map((item) => (
              <Tilt3DCard
                key={item.step}
                maxTilt={4.5}
                className="rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] p-6 space-y-3 depth-shadow-card"
              >
                <div className="inline-flex h-10 w-10 items-center justify-center rounded-xl depth-bevel-green font-mono text-xs font-semibold text-[#F0CFA0] tabular-nums">
                  {item.step}
                </div>
                <h3 className="font-display text-xl font-semibold text-[#1E293B]">
                  {item.title}
                </h3>
                <p className="text-sm text-[#526071] leading-relaxed">{item.text}</p>
              </Tilt3DCard>
            ))}
          </div>
        </section>

        {/* Free Printable E-Sheets + Final 3D Layered Conversion Slab */}
        <section className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 pb-16 sm:pb-20 space-y-6">
          {onOpenEsheets && (
            <Tilt3DCard
              maxTilt={3}
              className="rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-5 depth-shadow-card"
            >
              <div className="space-y-1.5 max-w-2xl">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#1B4332]">
                  <FileText className="w-4 h-4" />
                  <span>Free Public Resource</span>
                </div>
                <h3 className="font-display text-2xl font-semibold text-[#1E293B]">
                  Customize &amp; download printable E-Sheets with your school name.
                </h3>
                <p className="text-sm text-[#526071]">
                  Pick your colors, add your institution header, and download ready-to-print practice PDFs instantly — no account required.
                </p>
              </div>
              <button
                type="button"
                onClick={onOpenEsheets}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-white text-[#1B4332] px-5 py-3 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[46px] cursor-pointer"
              >
                <span>Open E-Sheets</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </Tilt3DCard>
          )}

          <div className="stage-3d relative">
            <Tilt3DCard
              dark
              maxTilt={3}
              className="relative rounded-3xl border border-[#F0CFA0]/25 bg-gradient-to-br from-[#1B4332] via-[#142E22] to-[#0E2219] text-[#FAF8F4] px-6 py-10 sm:px-12 sm:py-14 flex flex-col lg:flex-row lg:items-center justify-between gap-8 depth-shadow-stage"
            >
              <div className="space-y-3 max-w-2xl">
                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#F0CFA0]">
                  Start Today
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold text-white leading-tight text-balance">
                  Ready to bring every classroom, voucher, and parent onto EduNex?
                </h2>
                <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
                  Sign in with your administrator email OTP, Google account, or phone number — or start a {trialDays}-day trial for up to {trialLimit} students and upgrade anytime (100, 350, 500, 1,000, or 2,000 students).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#FAF8F4] hover:bg-white text-[#142E22] px-6 py-3.5 text-sm font-semibold transition-colors min-h-[48px] shadow-md cursor-pointer"
                >
                  <span>Sign In Now</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#F0CFA0]/40 hover:bg-white/10 text-white px-6 py-3.5 text-sm font-semibold transition-colors min-h-[48px] cursor-pointer"
                >
                  <span>Create Admin Account</span>
                </button>
              </div>
            </Tilt3DCard>
          </div>
        </section>
      </main>

      <PublicSiteFooter onNavigate={(page) => onNavigate(page)} onOpenEsheets={onOpenEsheets} />
    </div>
  );
};
