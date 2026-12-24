import React, { useCallback, useEffect, useRef } from 'react';
import {
  ArrowRight,
  Bell,
  BookOpen,
  Building2,
  Check,
  CheckSquare,
  CreditCard,
  FileText,
  GraduationCap,
  IdCard,
  Lock,
  ShieldCheck,
  Smartphone,
  Users,
  Wallet,
  WifiOff,
} from 'lucide-react';
import home3dHeroBg from '../assets/images/home_3d_hero_bg.jpg';
import home3dAmbientTexture from '../assets/images/home_3d_ambient_texture.jpg';
import home3dPortalsBg from '../assets/images/home_3d_portals_bg.jpg';
import { DepthBevelIcon, HeroCampus3DStage, Tilt3DCard } from './Home3DShowcase';
import { PublicSiteFooter, PublicSiteHeader } from './PublicInfoPages';
import { PWAInstallButton } from './PWAInstallButton';
import type { PublicPageId } from '../utils/publicPages';

interface PublicHomePageProps {
  onNavigate: (
    page: PublicPageId,
    options?: { role?: 'admin' | 'teacher' | 'parent' | 'student' },
  ) => void;
  onOpenEsheets?: () => void;
  isOnline?: boolean;
}

const FEATURE_GROUPS: Array<{
  id: string;
  index: string;
  icon: React.FC<{ className?: string }>;
  title: string;
  description: string;
  highlights: string[];
  span?: 'wide' | 'normal';
  tone?: 'forest' | 'gold';
}> = [
  {
    id: 'attendance',
    index: '01',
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
    index: '02',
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
    index: '03',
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
    index: '04',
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
    index: '05',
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
    index: '06',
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
        className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/90 p-3 grid grid-cols-7 gap-1.5"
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
        className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/90 p-3 flex items-center justify-between gap-3"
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
  if (id === 'academics') {
    return (
      <div
        aria-hidden="true"
        className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/90 p-3 space-y-2"
      >
        <div className="flex items-center justify-between text-[10px] font-semibold text-[#526071]">
          <span>Term Mark Sheet</span>
          <span className="font-mono text-[#1B4332]">PDF Ready</span>
        </div>
        <div className="space-y-1.5">
          <div className="h-1.5 rounded-full bg-[#E5DFD3] overflow-hidden">
            <div className="h-full w-4/5 rounded-full bg-[#1B4332]" />
          </div>
          <div className="h-1.5 rounded-full bg-[#E5DFD3] overflow-hidden">
            <div className="h-full w-3/5 rounded-full bg-[#2D6A4F]" />
          </div>
        </div>
      </div>
    );
  }
  if (id === 'payroll') {
    return (
      <div
        aria-hidden="true"
        className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/90 p-3 flex items-center justify-between gap-2"
      >
        <div className="space-y-0.5">
          <div className="text-[10px] font-semibold text-[#1E293B]">Monthly Payslip</div>
          <div className="text-[10px] text-[#526071]">Allowances · Deductions</div>
        </div>
        <span className="font-mono text-[10px] font-semibold text-[#1B4332] rounded-md bg-[#E8F1EC] px-2 py-1">
          Itemized
        </span>
      </div>
    );
  }
  if (id === 'esheets') {
    return (
      <div
        aria-hidden="true"
        className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/90 p-3 flex items-center gap-2.5"
      >
        <span className="h-8 w-8 rounded-lg bg-[#142E22] text-[#F0CFA0] inline-flex items-center justify-center font-display text-xs font-semibold shrink-0">
          ID
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <div className="h-1.5 w-3/4 rounded-full bg-[#1B4332]/70" />
          <div className="h-1.5 w-1/2 rounded-full bg-[#D6CFC0]" />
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
      'Secure administrator access with multi-campus oversight',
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
  { icon: ShieldCheck, label: 'Private Campus Access', note: 'Isolated workspaces protected for every school' },
  { icon: Lock, label: 'Role-Scoped Security', note: 'Separate Admin, Teacher, Parent & Student views' },
  { icon: Bell, label: 'Instant Push Sync', note: 'Real-time alerts keep families informed' },
  { icon: Smartphone, label: 'Desktop & Mobile PWA', note: 'No app-store delay — install in one tap' },
];

export const PublicHomePage: React.FC<PublicHomePageProps> = ({
  onNavigate,
  onOpenEsheets,
  isOnline = true,
}) => {
  const heroSectionRef = useRef<HTMLElement>(null);
  const heroBgRef = useRef<HTMLDivElement>(null);
  const pointerRafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const canParallaxRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');

    const syncCapabilities = () => {
      canParallaxRef.current = fine.matches && !reduced.matches;
      if (reduced.matches && heroBgRef.current) {
        heroBgRef.current.style.setProperty('--bg-tx', '0px');
        heroBgRef.current.style.setProperty('--bg-ty', '0px');
        heroBgRef.current.style.setProperty('--bg-sy', '0px');
      }
    };
    syncCapabilities();
    reduced.addEventListener?.('change', syncCapabilities);
    fine.addEventListener?.('change', syncCapabilities);

    const handleScroll = () => {
      if (reduced.matches || !heroSectionRef.current || !heroBgRef.current) return;
      if (scrollRafRef.current !== null) return;
      scrollRafRef.current = requestAnimationFrame(() => {
        scrollRafRef.current = null;
        const heroEl = heroSectionRef.current;
        const bgEl = heroBgRef.current;
        if (!heroEl || !bgEl) return;
        const rect = heroEl.getBoundingClientRect();
        if (rect.bottom < -120) return;
        const offset = Math.max(-40, Math.min(72, -rect.top * 0.12));
        bgEl.style.setProperty('--bg-sy', `${offset.toFixed(1)}px`);
      });
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      reduced.removeEventListener?.('change', syncCapabilities);
      fine.removeEventListener?.('change', syncCapabilities);
      window.removeEventListener('scroll', handleScroll);
      if (pointerRafRef.current !== null) cancelAnimationFrame(pointerRafRef.current);
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

  const handleHeroPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (!canParallaxRef.current || !heroSectionRef.current || !heroBgRef.current) return;
    const rect = heroSectionRef.current.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    const tx = -nx * 18;
    const ty = -ny * 12;

    if (pointerRafRef.current !== null) cancelAnimationFrame(pointerRafRef.current);
    pointerRafRef.current = requestAnimationFrame(() => {
      const bg = heroBgRef.current;
      if (!bg) return;
      bg.dataset.pointer = 'true';
      bg.style.setProperty('--bg-tx', `${tx.toFixed(1)}px`);
      bg.style.setProperty('--bg-ty', `${ty.toFixed(1)}px`);
    });
  }, []);

  const handleHeroPointerLeave = useCallback(() => {
    if (pointerRafRef.current !== null) cancelAnimationFrame(pointerRafRef.current);
    const bg = heroBgRef.current;
    if (!bg) return;
    bg.dataset.pointer = 'false';
    bg.style.setProperty('--bg-tx', '0px');
    bg.style.setProperty('--bg-ty', '0px');
  }, []);

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col overflow-x-clip">
      <PublicSiteHeader
        activePage="home"
        onNavigate={(page) => onNavigate(page)}
        onOpenEsheets={onOpenEsheets}
        isOnline={isOnline}
      />

      <main className="flex-1">
        {/* Executive 3D Studio Hero with Sunlit Architectural Parallax Courtyard */}
        <section
          ref={heroSectionRef}
          onPointerMove={handleHeroPointerMove}
          onPointerLeave={handleHeroPointerLeave}
          className="relative border-b border-[#E5DFD3] bg-[#EAE4D7] overflow-hidden"
        >
          {/* Multi-layer 3D architectural background (zero-rerender parallax) */}
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none overflow-hidden">
            <div
              ref={heroBgRef}
              data-pointer="false"
              className="hero-bg-parallax absolute inset-0"
            >
              <img
                src={home3dHeroBg}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover object-[70%_45%]"
              />
            </div>

            {/* Subtle volumetric morning sunlight shaft sweeping across the arches */}
            <div className="hero-light-beam absolute -top-24 left-[36%] h-[160%] w-[220px] sm:w-[320px]" />

            {/* Receding 3D perspective architectural floor grid for spatial depth */}
            <div className="hero-floor-grid-3d hidden sm:block absolute left-0 right-0 bottom-0 h-[44%]" />

            {/* Mobile full-bleed calm readability wash */}
            <div className="absolute inset-0 bg-[#FAF8F4]/75 sm:hidden" />

            {/* Measured warm-ivory readability scrims: crisp typography left, vibrant 3D arches right */}
            <div className="hidden sm:block absolute inset-0 bg-gradient-to-r from-[#FAF8F4]/95 via-[#FAF8F4]/70 to-[#FAF8F4]/15" />
            <div className="absolute inset-0 bg-gradient-to-b from-[#FAF8F4]/50 via-transparent to-[#FAF8F4]/60" />
            <div className="absolute inset-0 hero-radial-wash opacity-70" />
          </div>

          <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-12 sm:py-16 lg:py-22 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
            <div className="lg:col-span-5 space-y-6">
              <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                Schools · Academies · Colleges · Coaching
              </p>

              <h1 className="font-display text-4xl sm:text-5xl lg:text-[54px] font-semibold tracking-tight text-[#142E22] leading-[1.06] text-balance">
                Every register, fee voucher, and report card — in one calm campus workspace.
              </h1>

              <p className="text-base sm:text-lg text-[#334155] leading-relaxed max-w-xl">
                EduNex unites principals, teachers, parents, and students in a fast, offline-ready platform for daily attendance, sibling fee ledgers, grades, payroll, ID cards, and instant push alerts.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-6 py-3.5 text-sm font-semibold depth-button-3d min-h-[48px] whitespace-nowrap cursor-pointer"
                >
                  <span>Sign In to Your Portal</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('plans')}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#1B4332]/25 bg-white/95 backdrop-blur-md hover:bg-[#F3EFE6] text-[#1B4332] px-6 py-3.5 text-sm font-semibold depth-shadow-card min-h-[48px] whitespace-nowrap cursor-pointer"
                >
                  <span>View Plans</span>
                </button>
                <PWAInstallButton variant="hero" hideWhenUnavailable />
              </div>

              <div className="rounded-2xl border border-[#142E22]/15 bg-[#FAF8F4]/90 backdrop-blur-md shadow-[0_14px_30px_-16px_rgba(20,46,34,0.28)] px-4 py-4 sm:px-5 grid grid-cols-3 gap-3 sm:gap-5 text-xs">
                <div className="min-w-0">
                  <div className="font-display text-lg sm:text-xl font-semibold text-[#1B4332] tabular-nums leading-tight">
                    4 Portals
                  </div>
                  <div className="text-[#475569] mt-1 leading-snug">Admin, Staff, Parent, Student</div>
                </div>
                <div className="min-w-0">
                  <div className="font-display text-lg sm:text-xl font-semibold text-[#1B4332] leading-tight">
                    Offline Ready
                  </div>
                  <div className="text-[#475569] mt-1 leading-snug">Auto-syncs on reconnect</div>
                </div>
                <div className="min-w-0">
                  <div className="font-display text-lg sm:text-xl font-semibold text-[#1B4332] leading-tight">
                    Isolated Data
                  </div>
                  <div className="text-[#475569] mt-1 leading-snug">Strict role-based access</div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-7">
              <HeroCampus3DStage />
            </div>
          </div>
        </section>

        {/* Architectural Capability Strip */}
        <section className="relative border-b border-[#E5DFD3] bg-[#FFFFFF]/95 backdrop-blur-md">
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

        {/* 3D Max Feature Suite Bento Grid over Sculpted Architectural Relief */}
        <section id="features" className="relative scroll-mt-20 overflow-hidden bg-[#FAF8F4]">
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
            <img
              src={home3dAmbientTexture}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center opacity-75"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#FAF8F4] via-[#FAF8F4]/35 to-[#FAF8F4]" />
          </div>

          <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-20 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl space-y-3">
                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                  Complete Campus Suite
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#142E22] leading-tight text-balance">
                  Everything your office, teachers, and parents rely on — without switching apps.
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('plans')}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1B4332] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>Compare Plans</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
              {FEATURE_GROUPS.map((feature) => {
                const isWide = feature.span === 'wide';
                return (
                  <Tilt3DCard
                    key={feature.id}
                    maxTilt={isWide ? 4 : 5.5}
                    className={`rounded-2xl border border-[#DED7C7] bg-white/95 backdrop-blur-md p-6 flex flex-col justify-between gap-5 shadow-[0_18px_36px_-18px_rgba(20,46,34,0.18),0_4px_12px_-4px_rgba(20,46,34,0.08)] hover:border-[#B9B09E] ${
                      isWide ? 'lg:col-span-2' : 'lg:col-span-1'
                    }`}
                  >
                    <div className="space-y-4">
                      <div className="flex items-start justify-between gap-3">
                        <DepthBevelIcon
                          icon={feature.icon}
                          tone={feature.tone === 'gold' ? 'gold' : 'forest'}
                        />
                        <span className="font-mono text-xs font-semibold tabular-nums text-[#64748B]">
                          {feature.index}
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
          </div>
        </section>

        {/* Dedicated Role Portals 3D Deck inside Forest Colonnade Gallery */}
        <section
          id="portals"
          className="relative scroll-mt-20 border-t border-b border-[#142E22]/30 bg-[#10261C] text-[#FAF8F4] overflow-hidden"
        >
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
            <img
              src={home3dPortalsBg}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center opacity-90"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#0E2219]/85 via-[#0E2219]/45 to-[#0B1B14]/88" />
          </div>

          <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-16 sm:py-22 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
              <div className="max-w-2xl space-y-2.5">
                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#F0CFA0]">
                  Four Tailored Portals
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-white leading-tight text-balance">
                  Choose your role to sign in immediately.
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#F0CFA0] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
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
                  className="rounded-2xl border border-[#F0CFA0]/30 bg-[#FAF8F4]/95 backdrop-blur-md shadow-[0_24px_48px_-16px_rgba(6,18,12,0.58),0_6px_16px_-8px_rgba(6,18,12,0.36)] p-6 flex flex-col justify-between gap-6 text-[#1E293B] hover:border-[#F0CFA0]/70"
                >
                  <div className="space-y-3.5">
                    <DepthBevelIcon
                      icon={role.icon}
                      tone={role.id === 'admin' ? 'gold' : 'forest'}
                    />
                    <div>
                      <h3 className="font-display text-xl font-semibold text-[#142E22]">
                        {role.title}
                      </h3>
                      <p className="text-xs text-[#475569] mt-1 leading-relaxed">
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
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#1B4332]/25 bg-white hover:bg-[#1B4332] hover:text-white text-[#1B4332] py-2.5 px-3 text-xs font-semibold transition-colors min-h-[42px] whitespace-nowrap cursor-pointer"
                  >
                    <span>Sign in as {role.title.split(' ')[0]}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </Tilt3DCard>
              ))}
            </div>
          </div>
        </section>

        {/* Elevated Isometric Onboarding Timeline & Conversion Zone */}
        <section className="relative bg-[#FAF8F4] overflow-hidden">
          <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
            <img
              src={home3dAmbientTexture}
              alt=""
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center opacity-55 scale-x-[-1] scale-y-[-1]"
            />
            <div className="absolute inset-0 bg-gradient-to-b from-[#FAF8F4] via-[#FAF8F4]/35 to-[#FAF8F4]" />
          </div>

          <div className="relative max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-14 sm:py-20 space-y-12">
            <div className="space-y-10">
              <div className="max-w-xl space-y-2.5">
                <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#1B4332]">
                  Simple Onboarding
                </p>
                <h2 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[#142E22]">
                  From zero to a running school portal in minutes.
                </h2>
              </div>

              <div className="relative grid grid-cols-1 md:grid-cols-3 gap-6">
                <div
                  aria-hidden="true"
                  className="hidden md:block absolute top-11 left-[12%] right-[12%] h-px bg-gradient-to-r from-[#1B4332]/25 via-[#1B4332]/45 to-[#1B4332]/25"
                />
                {WORKFLOW_HIGHLIGHTS.map((item) => (
                  <Tilt3DCard
                    key={item.step}
                    maxTilt={4.5}
                    className="rounded-2xl border border-[#DED7C7] bg-white/95 backdrop-blur-md p-6 space-y-3 shadow-[0_18px_36px_-18px_rgba(20,46,34,0.18),0_4px_12px_-4px_rgba(20,46,34,0.08)]"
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
            </div>

            <div className="space-y-6">
              {onOpenEsheets && (
                <Tilt3DCard
                  maxTilt={3}
                  className="rounded-2xl border border-[#DED7C7] bg-white/95 backdrop-blur-md p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-5 shadow-[0_18px_36px_-18px_rgba(20,46,34,0.18),0_4px_12px_-4px_rgba(20,46,34,0.08)]"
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
                  className="relative overflow-hidden rounded-3xl border border-[#F0CFA0]/28 bg-[#10261C] text-[#FAF8F4] px-6 py-10 sm:px-12 sm:py-14 flex flex-col lg:flex-row lg:items-center justify-between gap-8 depth-shadow-stage"
                >
                  <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none">
                    <img
                      src={home3dPortalsBg}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover object-bottom opacity-35"
                    />
                    <div className="absolute inset-0 bg-gradient-to-br from-[#1B4332]/92 via-[#142E22]/86 to-[#0E2219]/95" />
                  </div>

                  <div className="relative space-y-3 max-w-2xl">
                    <p className="text-xs font-semibold tracking-[0.14em] uppercase text-[#F0CFA0]">
                      Start Today
                    </p>
                    <h2 className="font-display text-3xl sm:text-4xl font-semibold text-white leading-tight text-balance">
                      Ready to bring every classroom, voucher, and parent onto EduNex?
                    </h2>
                    <p className="text-sm sm:text-base text-slate-200 leading-relaxed">
                      Sign in to your school portal from any phone or desktop — or explore flexible plans built for growing campuses.
                    </p>
                  </div>
                  <div className="relative flex flex-wrap items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => onNavigate('login')}
                      className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#FAF8F4] hover:bg-white text-[#142E22] px-6 py-3.5 text-sm font-semibold transition-colors min-h-[48px] shadow-md whitespace-nowrap cursor-pointer"
                    >
                      <span>Sign In Now</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onNavigate('plans')}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#F0CFA0]/45 hover:bg-white/10 text-white px-6 py-3.5 text-sm font-semibold transition-colors min-h-[48px] whitespace-nowrap cursor-pointer"
                    >
                      <span>Explore Plans</span>
                    </button>
                  </div>
                </Tilt3DCard>
              </div>
            </div>
          </div>
        </section>
      </main>

      <PublicSiteFooter onNavigate={(page) => onNavigate(page)} onOpenEsheets={onOpenEsheets} />
    </div>
  );
};
