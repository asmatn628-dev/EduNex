import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  Check,
  ChevronDown,
  CreditCard,
  MessageSquare,
  Palette,
  ScanLine,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import home3dHeroBg from '../assets/images/home_3d_hero_bg.jpg';
import home3dAmbientTexture from '../assets/images/home_3d_ambient_texture.jpg';
import home3dPortalsBg from '../assets/images/home_3d_portals_bg.jpg';
import { DepthBevelIcon, Tilt3DCard } from './Home3DShowcase';
import { FeatureUnavailableBanner } from './FeatureUnavailableBanner';
import { PublicSiteFooter, PublicSiteHeader } from './PublicInfoPages';
import { WhatsAppSupportButton } from './WhatsAppSupportButton';
import type { PublicPageId } from '../utils/publicPages';
import type {
  BasePlanConfig,
  BillingCycle,
  PlatformBillingConfig,
  PlatformFeatureKey,
} from '../types/billing';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  cycleToMonths,
  formatPkr,
  getFeatureUnavailableMessage,
  isFeatureEnabled,
} from '../utils/billing';
import { unpackBillingConfig } from '../utils/billingCompact';

interface PublicPlansPageProps {
  onNavigate: (
    page: PublicPageId,
    options?: { role?: 'admin' | 'teacher' | 'parent' | 'student' },
  ) => void;
  onOpenEsheets?: () => void;
  isOnline?: boolean;
  initialConfig?: PlatformBillingConfig;
}

type TermCycle = Extract<BillingCycle, '3m' | '6m' | '12m'>;

const CYCLE_OPTIONS: Array<{ id: TermCycle; label: string; badge?: string }> = [
  { id: '3m', label: '3 Months' },
  { id: '6m', label: '6 Months' },
  { id: '12m', label: '12 Months', badge: 'Best Value' },
];

const FAQS = [
  {
    q: 'What happens after the free trial ends?',
    a: 'Your student records, attendance history, fee ledgers, and report cards stay safely saved. Simply choose a paid student plan inside Settings -> Plan & Billing to restore full campus access immediately.',
  },
  {
    q: 'Can I upgrade my student limit as our school grows?',
    a: 'Yes. Move seamlessly from 100 to 350, 500, 1,000, or 2,000 students at any time without losing data or resetting parent and teacher logins.',
  },
  {
    q: 'How are payments completed?',
    a: 'Schools can pay using JazzCash, EasyPaisa, or Bank Transfer (Raast / IBFT) inside the Admin Plan & Billing portal. Upload your receipt or TID and the platform activates your plan after verification.',
  },
  {
    q: 'Do SMS and AI Mark-Sheet Scan packs expire?',
    a: 'No. Prepaid SMS alert credits and AI scan credits stay in your campus balance until used, independent of your plan billing cycle.',
  },
];

function computeSavingsPct(plan: BasePlanConfig, cycle: TermCycle): number {
  if (cycle === '3m') return 0;
  const baseMonthly = (plan.pricing['3m'] || 0) / 3;
  const cycleMonthly = (plan.pricing[cycle] || 0) / cycleToMonths(cycle);
  if (baseMonthly <= 0 || cycleMonthly >= baseMonthly) return 0;
  return Math.round(((baseMonthly - cycleMonthly) / baseMonthly) * 100);
}

function formatPerStudentLabel(monthlyEq: number, limit: number | null): string {
  if (!limit || limit <= 0 || monthlyEq <= 0) return '';
  const perStudent = monthlyEq / limit;
  if (perStudent < 5) {
    return `~Rs ${perStudent.toFixed(2).replace(/\.?0+$/, '')} / student / mo`;
  }
  if (perStudent < 10) {
    return `~Rs ${perStudent.toFixed(1).replace(/\.0$/, '')} / student / mo`;
  }
  return `~${formatPkr(perStudent)} / student / mo`;
}

export const PublicPlansPage: React.FC<PublicPlansPageProps> = ({
  onNavigate,
  onOpenEsheets,
  isOnline = true,
  initialConfig,
}) => {
  const [billingConfig, setBillingConfig] = useState<PlatformBillingConfig>(
    () => initialConfig || DEFAULT_PLATFORM_BILLING_CONFIG,
  );
  const [billingCycle, setBillingCycle] = useState<TermCycle>('12m');
  const [selectedPlanId, setSelectedPlanId] = useState<string>('tier_350');

  const proDesignEnabled = isFeatureEnabled(billingConfig, 'proDesign');
  const smsEnabled = isFeatureEnabled(billingConfig, 'sms');
  const aiScanEnabled = isFeatureEnabled(billingConfig, 'aiScan');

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
    () =>
      billingConfig.plans.find((p) => p.id === 'free') ||
      DEFAULT_PLATFORM_BILLING_CONFIG.plans[0],
    [billingConfig],
  );
  const paidPlans = useMemo(
    () => billingConfig.plans.filter((p) => p.id !== 'free'),
    [billingConfig],
  );

  const trialDays = billingConfig.trialDays || DEFAULT_PLATFORM_BILLING_CONFIG.trialDays;
  const trialLimit =
    billingConfig.freeStudentLimit || DEFAULT_PLATFORM_BILLING_CONFIG.freeStudentLimit;
  const monthsCount = cycleToMonths(billingCycle);

  const activeSelection = useMemo(() => {
    if (selectedPlanId === 'free') return trialPlan;
    return paidPlans.find((p) => p.id === selectedPlanId) || paidPlans[1] || trialPlan;
  }, [paidPlans, selectedPlanId, trialPlan]);

  const maxSavingsPct = useMemo(
    () =>
      paidPlans.reduce(
        (best, plan) => Math.max(best, computeSavingsPct(plan, '12m')),
        0,
      ),
    [paidPlans],
  );

  const allComparisonPlans = useMemo(() => [trialPlan, ...paidPlans], [trialPlan, paidPlans]);

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col overflow-x-clip">
      <PublicSiteHeader
        activePage="plans"
        onNavigate={(page) => onNavigate(page)}
        onOpenEsheets={onOpenEsheets}
        isOnline={isOnline}
      />

      <main className="flex-1">
        {/* 3D Architectural Plans Hero */}
        <section className="relative border-b border-[#E5DFD3] bg-[#EAE4D7] overflow-hidden">
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
            <img
              src={home3dHeroBg}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-[72%_40%] opacity-85"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-[#FAF8F4]/96 via-[#FAF8F4]/84 via-50% to-[#FAF8F4]/45" />
            <div className="absolute inset-0 bg-gradient-to-b from-[#FAF8F4]/55 via-transparent to-[#FAF8F4]/88" />
          </div>
          <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-10 sm:py-14 lg:py-16 space-y-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-8">
              <div className="max-w-2xl space-y-4">
                <button
                  type="button"
                  onClick={() => onNavigate('home')}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526071] hover:text-[#1B4332] transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Home</span>
                </button>

                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                  EduNex Plans &amp; Capacity
                </p>

                <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-[#142E22] leading-[1.08] text-balance">
                  Clear plans built to grow with every student.
                </h1>

                <p className="text-base sm:text-lg text-[#526071] leading-relaxed">
                  Begin with a {trialDays}-day free trial for up to {trialLimit} active students, then select a predictable student tier with every portal and offline workflow included.
                </p>
              </div>

              {/* 3D Tactile Billing Cycle Switch */}
              <div className="space-y-2 self-start lg:self-auto shrink-0">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                  Select billing term
                </div>
                <div
                  role="group"
                  aria-label="Billing cycle"
                  className="inline-flex flex-wrap items-center gap-1 rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] p-1.5 depth-shadow-card"
                >
                  {CYCLE_OPTIONS.map((opt) => {
                    const active = billingCycle === opt.id;
                    const showSave = opt.id === '12m' && maxSavingsPct > 0;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setBillingCycle(opt.id)}
                        className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors min-h-[42px] whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#1B4332] text-[#FAF8F4] shadow-sm'
                            : 'text-[#526071] hover:text-[#1E293B] hover:bg-[#F3EFE6]'
                        }`}
                      >
                        <span>{opt.label}</span>
                        {showSave && (
                          <span
                            className={`font-mono text-[10px] px-1.5 py-0.5 rounded-md tabular-nums ${
                              active
                                ? 'bg-[#F0CFA0] text-[#142E22]'
                                : 'bg-[#E8F1EC] text-[#1B4332]'
                            }`}
                          >
                            Save {maxSavingsPct}%
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Easy Interactive Campus Size Selector */}
            <Tilt3DCard
              maxTilt={2}
              className="rounded-3xl border border-[#DED7C7] bg-white p-5 sm:p-6 shadow-[0_18px_36px_-18px_rgba(20,46,34,0.18),0_4px_12px_-4px_rgba(20,46,34,0.08)]"
            >
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-3 flex-1">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#1B4332]">
                    <Users className="w-4 h-4" />
                    <span>Quick Capacity Finder — how many active students?</span>
                  </div>
                  <div
                    role="group"
                    aria-label="Campus student capacity"
                    className="flex flex-wrap items-center gap-2"
                  >
                    {allComparisonPlans.map((plan) => {
                      const active = selectedPlanId === plan.id;
                      const label =
                        plan.id === 'free'
                          ? `Up to ${trialLimit} (Trial)`
                          : plan.studentLimit
                            ? `${plan.studentLimit.toLocaleString('en-PK')} students`
                            : plan.name;
                      return (
                        <button
                          key={plan.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setSelectedPlanId(plan.id)}
                          className={`rounded-xl px-3.5 py-2 text-xs font-semibold border transition-colors min-h-[40px] tabular-nums cursor-pointer ${
                            active
                              ? 'bg-[#142E22] text-[#FAF8F4] border-[#142E22] shadow-sm'
                              : 'bg-[#FAF8F4] text-[#334155] border-[#E5DFD3] hover:border-[#1B4332]/40'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="lg:border-l lg:border-[#E5DFD3] lg:pl-6 flex flex-col sm:flex-row lg:flex-col xl:flex-row sm:items-center justify-between gap-4 shrink-0">
                  <div
                    key={`estimate-${selectedPlanId}-${billingCycle}`}
                    className="edunex-tab-enter"
                  >
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-[#526071]">
                      Selected estimate
                    </div>
                    <div className="font-display text-2xl font-semibold text-[#142E22] tabular-nums mt-0.5">
                      {activeSelection.id === 'free'
                        ? `Rs 0 · ${trialDays} Days`
                        : formatPkr(activeSelection.pricing[billingCycle] || 0)}
                    </div>
                    <div className="text-xs text-[#526071] tabular-nums">
                      {activeSelection.id === 'free'
                        ? `Up to ${trialLimit} active students`
                        : `${activeSelection.name} · ${formatPkr(
                            Math.round((activeSelection.pricing[billingCycle] || 0) / monthsCount),
                          )}/mo`}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onNavigate('create')}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-5 py-3 text-sm font-semibold depth-button-3d min-h-[46px] whitespace-nowrap cursor-pointer"
                  >
                    <span>
                      {activeSelection.id === 'free' ? `Start ${trialDays}-Day Trial` : 'Get Started'}
                    </span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </Tilt3DCard>
          </div>
        </section>

        {/* 7-Day Trial Featured 3D Slab + 5 Student Tier Cards over Sculpted Relief */}
        <section className="relative bg-[#FAF8F4] overflow-hidden">
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
            <img
              src={home3dAmbientTexture}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center opacity-60"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#FAF8F4] via-[#FAF8F4]/35 to-[#FAF8F4]" />
          </div>
          <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-12 sm:py-16 space-y-8">
          <div className="stage-3d">
            <Tilt3DCard
              dark
              maxTilt={2.5}
              className="relative overflow-hidden rounded-3xl border border-[#F0CFA0]/30 bg-[#10261C] text-[#FAF8F4] p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6 depth-shadow-stage"
            >
              <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
                <img
                  src={home3dPortalsBg}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-center opacity-35"
                />
                <div className="absolute inset-0 bg-gradient-to-br from-[#1B4332]/90 via-[#142E22]/85 to-[#0E2219]/95" />
              </div>
              <div className="relative space-y-2.5 max-w-2xl">
                <div className="flex flex-wrap items-center gap-3 text-xs font-semibold text-[#F0CFA0] uppercase tracking-wider">
                  <CalendarDays className="w-4 h-4" />
                  <span>Free Trial</span>
                  <span className="text-white/35">·</span>
                  <span className="tabular-nums">Up to {trialLimit} Students</span>
                  <span className="text-white/35">·</span>
                  <span className="tabular-nums">{trialDays} Days</span>
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                  Evaluate EduNex with your real school office before committing.
                </h2>
                <p className="text-sm text-slate-200 leading-relaxed">
                  {trialPlan.tagline}. Explore daily attendance, sibling fee ledgers, class tests, homework, and parent/student portals. After {trialDays} days, upgrade to a student plan to continue.
                </p>
              </div>
              <div className="relative flex flex-col sm:flex-row md:flex-col items-stretch sm:items-center md:items-end gap-2.5 shrink-0">
                <div className="font-display text-3xl font-semibold text-white tabular-nums md:text-right">
                  Rs 0
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#F0CFA0] hover:bg-[#F7E1BE] text-[#142E22] px-6 py-3 text-sm font-semibold transition-colors whitespace-nowrap min-h-[46px] cursor-pointer"
                >
                  <span>Start {trialDays}-Day Trial</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </Tilt3DCard>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-5">
            {paidPlans.map((plan) => {
              const isHighlighted =
                selectedPlanId === plan.id || (selectedPlanId === 'free' && plan.id === 'tier_350');
              const isPopular = plan.id === 'tier_350';
              const totalPrice = plan.pricing[billingCycle] || 0;
              const monthlyEq = monthsCount > 0 ? Math.round(totalPrice / monthsCount) : 0;
              const savings = computeSavingsPct(plan, billingCycle);
              const perStudentLabel = formatPerStudentLabel(monthlyEq, plan.studentLimit);

              return (
                <Tilt3DCard
                  key={plan.id}
                  dark={isHighlighted}
                  maxTilt={5}
                  className={`rounded-2xl border p-5 flex flex-col justify-between gap-5 ${
                    isHighlighted
                      ? 'bg-[#142E22] text-[#FAF8F4] border-[#F0CFA0]/50 depth-shadow-card-dark'
                      : 'bg-[#FFFFFF] text-[#1E293B] border-[#E5DFD3] depth-shadow-card hover:border-[#C7BFA9]'
                  }`}
                >
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div
                          className={`text-[10px] font-semibold uppercase tracking-widest ${
                            isHighlighted ? 'text-[#F0CFA0]' : 'text-[#1B4332]'
                          }`}
                        >
                          {selectedPlanId === plan.id
                            ? 'Selected Tier'
                            : isPopular
                              ? 'Most Popular'
                              : 'Student Tier'}
                        </div>
                        <h3
                          className={`font-display text-2xl font-semibold mt-0.5 ${
                            isHighlighted ? 'text-white' : 'text-[#1E293B]'
                          }`}
                        >
                          {plan.name}
                        </h3>
                      </div>
                      {savings > 0 && (
                        <span
                          className={`font-mono text-[10px] font-semibold px-2 py-0.5 rounded-md tabular-nums ${
                            isHighlighted
                              ? 'bg-[#F0CFA0] text-[#142E22]'
                              : 'bg-[#E8F1EC] text-[#1B4332]'
                          }`}
                        >
                          -{savings}%
                        </span>
                      )}
                    </div>

                    <div className="pt-3 border-t border-current/10">
                      <div
                        className={`font-display text-3xl font-semibold tabular-nums ${
                          isHighlighted ? 'text-white' : 'text-[#142E22]'
                        }`}
                      >
                        {formatPkr(totalPrice)}
                      </div>
                      <div
                        className={`text-xs mt-1 tabular-nums ${
                          isHighlighted ? 'text-slate-300' : 'text-[#526071]'
                        }`}
                      >
                        {monthsCount} months · {formatPkr(monthlyEq)}/mo
                      </div>
                      {perStudentLabel && (
                        <div
                          className={`font-mono text-[10px] mt-1 tabular-nums ${
                            isHighlighted ? 'text-[#F0CFA0]' : 'text-[#1B4332]'
                          }`}
                        >
                          {perStudentLabel}
                        </div>
                      )}
                    </div>

                    <p
                      className={`text-xs leading-relaxed ${
                        isHighlighted ? 'text-slate-200' : 'text-[#526071]'
                      }`}
                    >
                      {plan.tagline}
                    </p>

                    <ul
                      className={`space-y-2 text-xs ${
                        isHighlighted ? 'text-slate-200' : 'text-[#334155]'
                      }`}
                    >
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2">
                          <Check
                            className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                              isHighlighted ? 'text-[#F0CFA0]' : 'text-[#1B4332]'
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
                      isHighlighted
                        ? 'bg-[#FAF8F4] hover:bg-white text-[#142E22]'
                        : 'border border-[#1B4332]/25 bg-[#FAF8F4] hover:bg-[#1B4332] hover:text-white text-[#1B4332]'
                    }`}
                  >
                    <span>Start With Trial</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </Tilt3DCard>
              );
            })}
          </div>

          <p className="text-xs text-[#526071] text-center">
            All prices are shown in PKR. Upgrade your student tier anytime with zero data loss.
          </p>
          </div>
        </section>

        {/* Optional Add-Ons 3D Deck */}
        <section className="border-t border-b border-[#E5DFD3] bg-[#FFFFFF]">
          <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-16 space-y-8">
            <div className="max-w-2xl space-y-2.5">
              <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                Optional Add-Ons
              </p>
              <h2 className="font-display text-3xl font-semibold tracking-tight text-[#142E22]">
                Extend your workspace only when you need it.
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Pro PDF Design */}
              <Tilt3DCard
                maxTilt={4.5}
                className={`rounded-2xl border p-6 flex flex-col justify-between gap-5 depth-shadow-card ${
                  proDesignEnabled
                    ? 'border-[#E5DFD3] bg-[#FAF8F4]'
                    : 'border-amber-200 bg-[#FAF8F4]/80'
                }`}
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <DepthBevelIcon icon={Palette} tone="gold" />
                    {!proDesignEnabled && (
                      <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                        Temporarily Unavailable
                      </span>
                    )}
                  </div>
                  <div>
                    <h3 className="font-display text-xl font-semibold text-[#1E293B]">
                      {billingConfig.proDesign.name}
                    </h3>
                    <p className="text-xs text-[#526071] mt-1 leading-relaxed">
                      {billingConfig.proDesign.tagline}
                    </p>
                  </div>
                  {!proDesignEnabled ? (
                    <FeatureUnavailableBanner
                      compact
                      message={getFeatureUnavailableMessage('proDesign')}
                    />
                  ) : (
                    <div className="font-display text-2xl font-semibold text-[#142E22] tabular-nums">
                      {formatPkr(billingConfig.proDesign.pricing[billingCycle] || 0)}
                      <span className="font-sans text-xs font-normal text-[#526071] ml-1.5">
                        / {monthsCount} months
                      </span>
                    </div>
                  )}
                  <ul className={`space-y-1.5 text-xs ${proDesignEnabled ? 'text-[#334155]' : 'text-[#526071] opacity-75'}`}>
                    {billingConfig.proDesign.features.slice(0, 3).map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <Check className="w-3.5 h-3.5 text-[#1B4332] shrink-0 mt-0.5" />
                        <span>{f}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </Tilt3DCard>

              {/* SMS Packs */}
              <Tilt3DCard
                maxTilt={4.5}
                className={`rounded-2xl border p-6 space-y-4 depth-shadow-card ${
                  smsEnabled
                    ? 'border-[#E5DFD3] bg-[#FAF8F4]'
                    : 'border-amber-200 bg-[#FAF8F4]/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <DepthBevelIcon icon={MessageSquare} />
                  {!smsEnabled && (
                    <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                      Temporarily Unavailable
                    </span>
                  )}
                </div>
                <div>
                  <h3 className="font-display text-xl font-semibold text-[#1E293B]">
                    SMS Alert Packs
                  </h3>
                  <p className="text-xs text-[#526071] mt-1">
                    One-time prepaid packs that never expire.
                  </p>
                </div>
                {!smsEnabled && (
                  <FeatureUnavailableBanner
                    compact
                    message={getFeatureUnavailableMessage('sms')}
                  />
                )}
                <div className={`divide-y divide-[#E5DFD3] text-xs ${smsEnabled ? '' : 'opacity-55'}`}>
                  {billingConfig.smsPacks.map((pack) => (
                    <div
                      key={pack.id}
                      className="py-2.5 flex items-center justify-between gap-2"
                    >
                      <span className="font-semibold text-[#1E293B]">{pack.label}</span>
                      <span className="font-mono font-semibold text-[#1B4332] tabular-nums">
                        {smsEnabled ? formatPkr(pack.pricePkr) : 'Unavailable'}
                      </span>
                    </div>
                  ))}
                </div>
              </Tilt3DCard>

              {/* AI Scan Packs */}
              <Tilt3DCard
                maxTilt={4.5}
                className={`rounded-2xl border p-6 space-y-4 depth-shadow-card ${
                  aiScanEnabled
                    ? 'border-[#E5DFD3] bg-[#FAF8F4]'
                    : 'border-amber-200 bg-[#FAF8F4]/80'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <DepthBevelIcon icon={ScanLine} />
                  {!aiScanEnabled && (
                    <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-900">
                      Temporarily Unavailable
                    </span>
                  )}
                </div>
                <div>
                  <h3 className="font-display text-xl font-semibold text-[#1E293B]">
                    Mark-Sheet Scan Packs
                  </h3>
                  <p className="text-xs text-[#526071] mt-1">
                    Digitize handwritten marksheets quickly. Credits never expire.
                  </p>
                </div>
                {!aiScanEnabled && (
                  <FeatureUnavailableBanner
                    compact
                    message={getFeatureUnavailableMessage('aiScan')}
                  />
                )}
                <div className={`divide-y divide-[#E5DFD3] text-xs ${aiScanEnabled ? '' : 'opacity-55'}`}>
                  {billingConfig.aiScanPacks.map((pack) => (
                    <div
                      key={pack.id}
                      className="py-2.5 flex items-center justify-between gap-2"
                    >
                      <span className="font-semibold text-[#1E293B]">{pack.label}</span>
                      <span className="font-mono font-semibold text-[#1B4332] tabular-nums">
                        {aiScanEnabled ? formatPkr(pack.pricePkr) : 'Unavailable'}
                      </span>
                    </div>
                  ))}
                </div>
              </Tilt3DCard>
            </div>
          </div>
        </section>

        {/* Clean Plan Comparison Table */}
        <section className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-16 space-y-6">
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
              Side-by-Side Comparison
            </p>
            <h2 className="font-display text-3xl font-semibold tracking-tight text-[#142E22]">
              Every tier includes the full campus suite.
            </h2>
          </div>

          <div className="rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] overflow-x-auto depth-shadow-card">
            <table className="w-full min-w-[700px] text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5DFD3] bg-[#FAF8F4]">
                  <th className="py-3.5 px-4 font-semibold text-[#1E293B] sticky left-0 bg-[#FAF8F4]">
                    Included Capability
                  </th>
                  {allComparisonPlans.map((plan) => (
                    <th
                      key={plan.id}
                      className={`py-3.5 px-3 font-semibold text-center whitespace-nowrap ${
                        plan.id === 'tier_350' ? 'text-[#1B4332] bg-[#E8F1EC]/55' : 'text-[#1E293B]'
                      }`}
                    >
                      {plan.id === 'free' ? `${trialDays}-Day Trial` : plan.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3]">
                <tr>
                  <td className="py-3 px-4 font-medium text-[#334155] sticky left-0 bg-white">
                    Active student limit
                  </td>
                  {allComparisonPlans.map((plan) => (
                    <td
                      key={plan.id}
                      className={`py-3 px-3 text-center font-mono font-semibold tabular-nums ${
                        plan.id === 'tier_350' ? 'text-[#1B4332] bg-[#E8F1EC]/35' : 'text-[#1E293B]'
                      }`}
                    >
                      {plan.id === 'free'
                        ? trialLimit
                        : plan.studentLimit?.toLocaleString('en-PK') || 'Custom'}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="py-3 px-4 font-medium text-[#334155] sticky left-0 bg-white">
                    Term price ({monthsCount} months)
                  </td>
                  {allComparisonPlans.map((plan) => (
                    <td
                      key={plan.id}
                      className={`py-3 px-3 text-center font-mono tabular-nums ${
                        plan.id === 'tier_350' ? 'font-semibold text-[#1B4332] bg-[#E8F1EC]/35' : 'text-[#526071]'
                      }`}
                    >
                      {plan.id === 'free' ? 'Rs 0' : formatPkr(plan.pricing[billingCycle] || 0)}
                    </td>
                  ))}
                </tr>
                {(
                  [
                    { label: 'Daily Attendance & Leave Flow', featureKey: 'attendance', isAddon: false },
                    { label: 'Family Fee Ledgers & Receipts', featureKey: 'fees', isAddon: false },
                    { label: 'Homework, Tests & Report Cards', featureKey: 'grades', isAddon: false },
                    { label: 'Calendar & Weekly Timetable', featureKey: 'calendar', isAddon: false },
                    { label: 'Campus Analytics & Insights', featureKey: 'analytics', isAddon: false },
                    { label: 'Student ID Card Designer', featureKey: 'studentCards', isAddon: false },
                    { label: 'Faculty Payroll & Payslips', featureKey: 'payroll', isAddon: false },
                    { label: 'E-Sheets Library', featureKey: 'esheets', isAddon: false },
                    { label: 'SMS Alert Packs (Prepaid)', featureKey: 'sms', isAddon: true },
                    { label: 'AI Mark-Sheet Scans (Prepaid)', featureKey: 'aiScan', isAddon: true },
                    { label: 'Pro PDF Design (Optional)', featureKey: 'proDesign', isAddon: true },
                    { label: 'Offline-First PWA & Push Sync', featureKey: null, isAddon: false },
                    { label: 'Verified Principal Access & Audit Trail', featureKey: null, isAddon: false },
                  ] as Array<{ label: string; featureKey: PlatformFeatureKey | null; isAddon: boolean }>
                ).map((row) => {
                  const enabled = row.featureKey
                    ? isFeatureEnabled(billingConfig, row.featureKey)
                    : true;
                  return (
                    <tr key={row.label}>
                      <td className="py-3 px-4 text-[#334155] sticky left-0 bg-white">
                        <div className="flex items-center gap-2">
                          <span>{row.label}</span>
                          {!enabled && (
                            <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 whitespace-nowrap">
                              Temp. Unavailable
                            </span>
                          )}
                        </div>
                      </td>
                      {allComparisonPlans.map((plan) => (
                        <td
                          key={plan.id}
                          className={`py-3 px-3 text-center ${
                            plan.id === 'tier_350' ? 'bg-[#E8F1EC]/35' : ''
                          }`}
                        >
                          {!enabled ? (
                            <span className="text-[11px] font-semibold text-amber-800 whitespace-nowrap">
                              Temp. Unavailable
                            </span>
                          ) : row.isAddon ? (
                            <span className="text-[11px] font-medium text-[#526071]">Add-On</span>
                          ) : (
                            <Check className="w-4 h-4 text-[#1B4332] mx-auto" />
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Payment Trust Strip & FAQ */}
        <section className="max-w-[960px] mx-auto px-4 sm:px-6 lg:px-10 pb-14 sm:pb-16 space-y-10">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            {[
              { icon: CreditCard, title: 'Local PKR Payments', desc: 'JazzCash, EasyPaisa, or Bank Transfer' },
              { icon: ShieldCheck, title: 'Isolated Workspaces', desc: 'Private data per school and role' },
              { icon: TrendingUp, title: 'Safe Upgrades', desc: 'Zero data loss when scaling tiers' },
            ].map((item) => (
              <div
                key={item.title}
                className="rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] p-4 flex items-start gap-3 depth-shadow-card"
              >
                <DepthBevelIcon icon={item.icon} size="sm" />
                <div>
                  <div className="font-semibold text-[#1E293B]">{item.title}</div>
                  <div className="text-[#526071] mt-0.5">{item.desc}</div>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-4">
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#142E22]">
              Frequently asked questions
            </h2>
            <div className="space-y-2.5">
              {FAQS.map((item) => (
                <details
                  key={item.q}
                  className="group rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] px-5 py-4 depth-shadow-card"
                >
                  <summary className="flex items-center justify-between gap-4 text-sm font-semibold text-[#1E293B] cursor-pointer list-none">
                    <span>{item.q}</span>
                    <ChevronDown className="w-4 h-4 text-[#526071] shrink-0 transition-transform group-open:rotate-180" />
                  </summary>
                  <p className="mt-3 text-sm text-[#526071] leading-relaxed">{item.a}</p>
                </details>
              ))}
            </div>
          </div>

          {/* Final 3D Conversion Slab */}
          <div className="stage-3d">
            <Tilt3DCard
              dark
              maxTilt={3}
              className="relative overflow-hidden rounded-3xl border border-[#F0CFA0]/25 bg-[#10261C] text-[#FAF8F4] p-8 sm:p-10 flex flex-col md:flex-row md:items-center justify-between gap-6 depth-shadow-stage"
            >
              <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
                <img
                  src={home3dPortalsBg}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover object-bottom opacity-35"
                />
                <div className="absolute inset-0 bg-gradient-to-br from-[#1B4332]/90 via-[#142E22]/85 to-[#0E2219]/95" />
              </div>
              <div className="relative space-y-2 max-w-xl">
                <h2 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                  Ready to start your {trialDays}-day free trial?
                </h2>
                <p className="text-sm text-slate-200 leading-relaxed">
                  Create your campus workspace in minutes with up to {trialLimit} active students, or sign in to manage an existing plan.
                </p>
              </div>
              <div className="relative flex flex-wrap items-center gap-3 shrink-0">
                <WhatsAppSupportButton
                  variant="dark-surface"
                  size="md"
                  label="WhatsApp Support"
                  showNumber
                  message="Assalam-o-Alaikum EduNex Support, I have a question about plans & pricing."
                  testId="plans-whatsapp-support"
                  className="min-h-[46px]"
                />
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#FAF8F4] hover:bg-white text-[#142E22] px-6 py-3 text-sm font-semibold min-h-[46px] cursor-pointer"
                >
                  <span>Create Campus</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#F0CFA0]/40 hover:bg-white/10 text-white px-5 py-3 text-sm font-semibold min-h-[46px] cursor-pointer"
                >
                  <span>Sign In</span>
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
