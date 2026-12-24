import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Lock,
  Mail,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import {
  PUBLIC_INFO_NAV,
  PUBLIC_PAGE_PATHS,
  type PublicPageId,
} from '../utils/publicPages';

interface PublicHeaderProps {
  activePage: PublicPageId;
  onNavigate: (page: PublicPageId) => void;
  onOpenEsheets?: () => void;
  isOnline?: boolean;
}

export const PublicSiteHeader: React.FC<PublicHeaderProps> = ({
  activePage,
  onNavigate,
  onOpenEsheets,
  isOnline = true,
}) => {
  return (
    <header className="sticky top-0 z-30 border-b border-[#E5DFD3] bg-[#FAF8F4]/95 backdrop-blur-md">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-4">
        <a
          href={PUBLIC_PAGE_PATHS.home}
          onClick={(e) => {
            e.preventDefault();
            onNavigate('home');
          }}
          className="font-display text-xl font-semibold tracking-tight text-[#1B4332] whitespace-nowrap shrink-0 flex items-center gap-2"
        >
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#1B4332] text-[#FAF8F4] font-display text-sm font-semibold">
            E
          </span>
          <span>EduNex</span>
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-[#526071]"
        >
          <a
            href={PUBLIC_PAGE_PATHS.home}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('home');
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activePage === 'home'
                ? 'border-[#1B4332] text-[#1B4332]'
                : 'border-transparent hover:text-[#1E293B]'
            }`}
          >
            Home
          </a>
          <a
            href={PUBLIC_PAGE_PATHS.plans}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('plans');
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activePage === 'plans'
                ? 'border-[#1B4332] text-[#1B4332]'
                : 'border-transparent hover:text-[#1E293B]'
            }`}
          >
            Plans
          </a>
          {onOpenEsheets && (
            <button
              type="button"
              onClick={onOpenEsheets}
              className="whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:text-[#1E293B] transition-colors cursor-pointer"
            >
              E-Sheets
            </button>
          )}
          <a
            href={PUBLIC_PAGE_PATHS.about}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('about');
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activePage === 'about'
                ? 'border-[#1B4332] text-[#1B4332]'
                : 'border-transparent hover:text-[#1E293B]'
            }`}
          >
            About
          </a>
          <a
            href={PUBLIC_PAGE_PATHS.privacy}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('privacy');
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activePage === 'privacy'
                ? 'border-[#1B4332] text-[#1B4332]'
                : 'border-transparent hover:text-[#1E293B]'
            }`}
          >
            Privacy
          </a>
          <a
            href={PUBLIC_PAGE_PATHS.terms}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('terms');
            }}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              activePage === 'terms'
                ? 'border-[#1B4332] text-[#1B4332]'
                : 'border-transparent hover:text-[#1E293B]'
            }`}
          >
            Terms
          </a>
        </nav>

        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          {!isOnline && (
            <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
              <WifiOff className="w-3.5 h-3.5" />
              Offline
            </span>
          )}
          <div className="lg:hidden">
            <PWAInstallButton iconOnly />
          </div>
          <div className="hidden lg:block">
            <PWAInstallButton compact />
          </div>
          <a
            href={PUBLIC_PAGE_PATHS.plans}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('plans');
            }}
            className={`md:hidden text-xs font-semibold px-2 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activePage === 'plans'
                ? 'text-[#1B4332] bg-[#E8EFEA]'
                : 'text-[#526071] hover:bg-[#EFECE4]'
            }`}
          >
            Plans
          </a>
          <a
            href={PUBLIC_PAGE_PATHS.login}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('login');
            }}
            className={`text-xs sm:text-sm font-semibold px-2.5 sm:px-3 py-2 rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              activePage === 'login'
                ? 'text-[#1B4332] bg-[#E8EFEA]'
                : 'text-[#1E293B] hover:bg-[#EFECE4]'
            }`}
          >
            Sign In
          </a>
          <a
            href={PUBLIC_PAGE_PATHS.create}
            onClick={(e) => {
              e.preventDefault();
              onNavigate('create');
            }}
            className="text-xs sm:text-sm font-semibold px-3 sm:px-4 py-2 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] transition-colors whitespace-nowrap shrink-0"
          >
            Create Campus
          </a>
        </div>
      </div>
    </header>
  );
};

interface PublicFooterProps {
  onNavigate: (page: PublicPageId) => void;
  onOpenEsheets?: () => void;
}

export const PublicSiteFooter: React.FC<PublicFooterProps> = ({ onNavigate, onOpenEsheets }) => {
  const year = new Date().getFullYear();
  return (
    <footer className="border-t border-[#E5DFD3] bg-[#FFFFFF] text-[#526071]">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-12 grid grid-cols-1 md:grid-cols-12 gap-8">
        <div className="md:col-span-5 space-y-3">
          <div className="font-display text-lg font-semibold text-[#1B4332] flex items-center gap-2">
            <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#1B4332] text-[#FAF8F4] text-xs font-semibold">
              E
            </span>
            <span>EduNex</span>
          </div>
          <p className="text-sm leading-relaxed max-w-sm">
            A calm, offline-ready operating workspace built for schools, academies, colleges, and coaching centers to manage attendance, fees, grades, payroll, and family communication in one place.
          </p>
        </div>

        <div className="md:col-span-3 space-y-2.5 text-sm">
          <p className="text-xs font-semibold text-[#1E293B] tracking-wide uppercase">Platform</p>
          <ul className="space-y-2">
            <li>
              <a
                href={PUBLIC_PAGE_PATHS.home}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('home');
                }}
                className="hover:text-[#1B4332] transition-colors"
              >
                Home &amp; Features
              </a>
            </li>
            <li>
              <a
                href={PUBLIC_PAGE_PATHS.plans}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('plans');
                }}
                className="hover:text-[#1B4332] transition-colors"
              >
                Plans &amp; Pricing
              </a>
            </li>
            <li>
              <a
                href={PUBLIC_PAGE_PATHS.login}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('login');
                }}
                className="hover:text-[#1B4332] transition-colors"
              >
                Portal Sign In
              </a>
            </li>
            <li>
              <a
                href={PUBLIC_PAGE_PATHS.create}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('create');
                }}
                className="hover:text-[#1B4332] transition-colors"
              >
                Create Admin Workspace
              </a>
            </li>
            {onOpenEsheets && (
              <li>
                <button
                  type="button"
                  onClick={onOpenEsheets}
                  className="hover:text-[#1B4332] transition-colors cursor-pointer"
                >
                  Free Printable E-Sheets
                </button>
              </li>
            )}
          </ul>
        </div>

        <div className="md:col-span-4 space-y-2.5 text-sm">
          <p className="text-xs font-semibold text-[#1E293B] tracking-wide uppercase">
            Company &amp; Policies
          </p>
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {PUBLIC_INFO_NAV.map((item) => (
              <li key={item.id}>
                <a
                  href={PUBLIC_PAGE_PATHS[item.id]}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(item.id);
                  }}
                  className="hover:text-[#1B4332] transition-colors inline-block py-1"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="border-t border-[#E5DFD3] bg-[#FAF8F4]">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-10 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-[#526071]">
          <span>&copy; {year} EduNex. All rights reserved.</span>
          <span>Isolated multi-institute workspaces · Role-scoped security</span>
        </div>
      </div>
    </footer>
  );
};

interface PublicInfoPageProps {
  page: 'about' | 'privacy' | 'terms' | 'contact';
  onNavigate: (page: PublicPageId) => void;
  onOpenEsheets?: () => void;
  isOnline?: boolean;
}

const LAST_UPDATED = 'December 2026';

interface InfoSection {
  heading: string;
  paragraphs: string[];
  bullets?: string[];
}

const PAGE_COPY: Record<
  'about' | 'privacy' | 'terms' | 'contact',
  {
    eyebrow: string;
    title: string;
    lead: string;
    sections: InfoSection[];
  }
> = {
  about: {
    eyebrow: 'About EduNex',
    title: 'Built for everyday clarity inside real schools and academies.',
    lead: 'EduNex replaces scattered spreadsheets, paper registers, and disconnected WhatsApp threads with one calm, fast, offline-first campus system designed for principals, teachers, parents, and students.',
    sections: [
      {
        heading: 'Why we built EduNex',
        paragraphs: [
          'Running a school, academy, college, or coaching center means coordinating hundreds of small daily decisions: who arrived on time today, which families have pending vouchers, how a class performed on a weekly test, and whether faculty payslips are accurate.',
          'Traditional ERPs bury these tasks behind cluttered menus and require fast internet on every desk. EduNex is built to open instantaneously, default to today’s register, keep working when the connection drops, and sync automatically whenever you come back online.',
        ],
      },
      {
        heading: 'Who EduNex serves',
        paragraphs: [
          'Each institution gets a strictly isolated workspace with four dedicated portals tailored to its community:',
        ],
        bullets: [
          'Administrators & Principals configure classes, onboard staff and students, oversee family fee ledgers, run payroll, and monitor audit trails across one or more campuses.',
          'Teachers mark daily attendance, assign homework, record class test and term exam marks, scan handwritten mark sheets, and view monthly payslips.',
          'Parents track attendance alerts, homework, exam results, announcements, and combined family fee vouchers for all enrolled children — even across linked institutes.',
          'Students access their schedule, homework updates, report cards, ID card details, and academic progress from any phone or desktop.',
        ],
      },
      {
        heading: 'Offline-first & mobile-ready',
        paragraphs: [
          'EduNex installs directly as a Progressive Web App (PWA) on Android, iOS, and desktop browsers. Changes made during power or internet outages stay safely queued locally and sync automatically when the app opens or a push notification arrives.',
        ],
      },
    ],
  },
  privacy: {
    eyebrow: 'Privacy Policy',
    title: 'How EduNex protects institutional, student, and family data.',
    lead: 'Schools trust us with sensitive records. We treat every campus workspace as strictly private, limit access strictly by role, and never sell student or parent information.',
    sections: [
      {
        heading: '1. Information collected by your institution',
        paragraphs: [
          'When an authorized administrator creates or manages a campus workspace on EduNex, the platform processes institutional records required to operate academic and administrative workflows:',
        ],
        bullets: [
          'Institute details: name, institution type, campus code, academic year, and branding settings.',
          'Student & family records: name, roll/admission number, class/section, guardian contact details, optional profile photo, and attendance/leave history.',
          'Academic & finance records: homework, class test and exam marks, fee vouchers, payment receipts, discounts, and faculty payroll entries.',
          'Account & notification identifiers: phone numbers, admin email addresses (used for one-time sign-in codes and important updates), salted password hashes, and optional push notification subscriptions.',
        ],
      },
      {
        heading: '2. Tenant isolation & role-based access',
        paragraphs: [
          'Every school, academy, or coaching center operates inside its own logically isolated data space. Teachers only view classes assigned to them, parents only access their linked children, and students only see their own records.',
          'We do not allow public self-registration for student, parent, or teacher accounts; only verified administrators can issue or reset those accounts.',
        ],
      },
      {
        heading: '3. Email OTP & authentication security',
        paragraphs: [
          'When an administrator requests an email verification code (OTP), the code is sent from verify@edunex.pk solely to complete sign-in. Verification codes are never stored in plain text — only short-lived cryptographic HMAC hashes with strict attempt limits and automatic expiration after 10 minutes.',
          'Passwords are stored using salted cryptographic hashing. Sessions use signed tokens and HttpOnly cookies with SameSite protection.',
        ],
      },
      {
        heading: '4. Local offline caching & browser storage',
        paragraphs: [
          'To support offline attendance and instant page loads, EduNex caches authorized workspace snapshots and pending edits inside the user’s browser storage. Signing out clears the active local session token.',
        ],
      },
      {
        heading: '5. Data retention & deletion requests',
        paragraphs: [
          'Institutional data belongs to the respective school or academy. Administrators can update, archive, or remove student, faculty, and class records at any time from Campus Management. For full workspace export or permanent deletion requests, contact the EduNex team through our Contact & Security page.',
        ],
      },
      {
        heading: '6. Changes to this policy',
        paragraphs: [
          'We may update this Privacy Policy as EduNex introduces new capabilities. Significant updates will be reflected by the revision date below.',
        ],
      },
    ],
  },
  terms: {
    eyebrow: 'Terms of Service',
    title: 'Clear, fair terms for using the EduNex platform.',
    lead: 'These Terms of Service govern access to EduNex websites, portals, printable E-Sheet tools, and institutional workspaces operated by schools, academies, and authorized members.',
    sections: [
      {
        heading: '1. Account authority & workspace creation',
        paragraphs: [
          'Only authorized principals, owners, or institutional administrators may register a new campus workspace on EduNex. By creating a workspace, you confirm that you have permission to manage the school’s records and issue role-scoped logins for staff, parents, and students.',
        ],
      },
      {
        heading: '2. Acceptable use & credential stewardship',
        paragraphs: [
          'Users agree to keep login credentials, temporary passwords, and one-time email verification codes confidential, and to use EduNex solely for legitimate educational administration.',
        ],
        bullets: [
          'Staff, parents, and students should replace temporary passwords immediately upon first sign-in.',
          'Users must not attempt to access records outside their authorized role or campus workspace.',
          'Automated scraping, abuse of OTP/notification endpoints, or interference with service availability is prohibited.',
        ],
      },
      {
        heading: '3. Institutional data accuracy',
        paragraphs: [
          'Each institution retains ownership and responsibility for the accuracy of student records, attendance logs, examination results, fee ledgers, receipts, and payroll entries entered into its workspace. EduNex provides calculation and formatting tools to assist school offices, which should review official vouchers and report cards before distribution.',
        ],
      },
      {
        heading: '4. Free trial, plans & limits',
        paragraphs: [
          'New campuses start with a 7-day free trial supporting up to 10 active students. After the trial period ends (or if a paid plan expires), an active paid plan is required to continue using the workspace. Paid plans are available for 100, 350, 500, 1,000, and 2,000 students, along with optional add-ons such as SMS packs, AI scan packs, and Pro PDF design. Your existing data stays safe so you can resume immediately after purchasing a plan.',
        ],
      },
      {
        heading: '5. Availability, offline mode & updates',
        paragraphs: [
          'We work to maintain high availability and reliable cloud synchronization. While offline mode lets teams continue recording work during temporary connectivity interruptions, users should allow pending edits to sync once online so all staff and families see up-to-date records.',
        ],
      },
      {
        heading: '6. Limitation of liability & termination',
        paragraphs: [
          'To the fullest extent permitted by applicable law, EduNex is provided on an “as is” and “as available” basis without warranties beyond those explicitly stated. We may suspend accounts that violate security rules or misuse platform resources after reasonable notice where practical.',
        ],
      },
    ],
  },
  contact: {
    eyebrow: 'Contact & Security',
    title: 'Support for campuses, administrators, and families.',
    lead: 'Need help onboarding a school, configuring email OTP delivery, migrating class rosters, or reporting a security issue? Here is how to reach the right place.',
    sections: [
      {
        heading: 'For parents, students & teachers',
        paragraphs: [
          'Because EduNex does not allow self-registration or unverified resets for non-admin accounts, please contact your school office or principal directly for:',
        ],
        bullets: [
          'First-time temporary password assistance or phone number updates.',
          'Password resets or portal access toggles.',
          'Corrections to attendance, fee vouchers, homework, or exam marks.',
        ],
      },
      {
        heading: 'For principals & campus administrators',
        paragraphs: [
          'Administrators can manage staff logins, billing plans, PDF templates, push notifications, and audit logs directly inside Settings and Campus Management. For onboarding assistance, multi-campus linking, or institutional inquiries, reach out via the support channel configured by your EduNex deployment administrator.',
        ],
      },
      {
        heading: 'Security practices at a glance',
        paragraphs: [
          'We apply defense-in-depth protections across authentication, data storage, and browser sessions:',
        ],
        bullets: [
          'Email OTP verification codes use 6-digit CSPRNG generation, HMAC-SHA256 hashing with per-challenge salts, constant-time comparison, 10-minute expiration, 45-second resend cooldown, and 5-attempt lockout.',
          'Rate limiting protects login, OTP send/verify, password change, and public download routes against automated abuse.',
          'Audit logging tracks key administrative mutations across roster, fee, grade, and payroll workflows.',
          'HTML escaping and strict URL validation prevent cross-site scripting and unsafe redirects.',
        ],
      },
    ],
  },
};

export const PublicInfoPage: React.FC<PublicInfoPageProps> = ({
  page,
  onNavigate,
  onOpenEsheets,
  isOnline = true,
}) => {
  const copy = PAGE_COPY[page];

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col">
      <PublicSiteHeader
        activePage={page}
        onNavigate={onNavigate}
        onOpenEsheets={onOpenEsheets}
        isOnline={isOnline}
      />

      <main className="flex-1">
        <section className="border-b border-[#E5DFD3] bg-[#FFFFFF]">
          <div className="max-w-[920px] mx-auto px-4 sm:px-6 lg:px-10 py-12 sm:py-16">
            <button
              type="button"
              onClick={() => onNavigate('home')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526071] hover:text-[#1B4332] transition-colors mb-6 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to EduNex Home</span>
            </button>

            <p className="text-xs font-semibold tracking-wide uppercase text-[#1B4332]">
              {copy.eyebrow}
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl lg:text-5xl font-semibold tracking-tight text-[#1E293B] leading-tight text-balance">
              {copy.title}
            </h1>
            <p className="mt-4 text-base sm:text-lg text-[#526071] leading-relaxed max-w-2xl">
              {copy.lead}
            </p>
            <p className="mt-5 text-xs text-[#64748B]">
              Last updated: {LAST_UPDATED}
            </p>
          </div>
        </section>

        <section className="max-w-[920px] mx-auto px-4 sm:px-6 lg:px-10 py-12 sm:py-14 grid grid-cols-1 lg:grid-cols-12 gap-10">
          <aside className="lg:col-span-3">
            <div className="lg:sticky lg:top-24 space-y-1.5">
              <p className="text-xs font-semibold uppercase tracking-wide text-[#64748B] mb-2.5">
                On this site
              </p>
              {PUBLIC_INFO_NAV.map((item) => {
                const isActive = item.id === page;
                return (
                  <a
                    key={item.id}
                    href={PUBLIC_PAGE_PATHS[item.id]}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(item.id);
                    }}
                    className={`block py-1.5 text-sm transition-colors ${
                      isActive
                        ? 'text-[#1B4332] font-semibold'
                        : 'text-[#526071] hover:text-[#1E293B]'
                    }`}
                  >
                    {item.label}
                  </a>
                );
              })}
            </div>
          </aside>

          <article className="lg:col-span-9 space-y-10">
            {copy.sections.map((section) => (
              <div key={section.heading} className="space-y-3 border-b border-[#E5DFD3] pb-8 last:border-b-0">
                <h2 className="font-display text-xl sm:text-2xl font-semibold text-[#1E293B]">
                  {section.heading}
                </h2>
                {section.paragraphs.map((p) => (
                  <p key={p} className="text-sm sm:text-[15px] text-[#334155] leading-relaxed">
                    {p}
                  </p>
                ))}
                {section.bullets && (
                  <ul className="pt-1 space-y-2.5 text-sm sm:text-[15px] text-[#334155] leading-relaxed">
                    {section.bullets.map((b) => (
                      <li key={b} className="flex items-start gap-2.5">
                        <span className="mt-2 h-1.5 w-1.5 rounded-full bg-[#1B4332] shrink-0" aria-hidden="true" />
                        <span>{b}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}

            {page === 'contact' && (
              <div className="rounded-2xl border border-[#E5DFD3] bg-[#FFFFFF] p-6 grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1B4332]">
                    <Mail className="w-4 h-4" />
                    <span>Email Verification &amp; Updates</span>
                  </div>
                  <p className="text-xs text-[#526071] leading-relaxed">
                    Admin sign-in codes are sent from <span className="font-mono font-medium text-[#1E293B]">verify@edunex.pk</span> to the email linked to your administrator workspace.
                  </p>
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#1B4332]">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Workspace Security</span>
                  </div>
                  <p className="text-xs text-[#526071] leading-relaxed">
                    If you suspect unauthorized access, sign out from active devices, rotate your password, and review your campus audit log.
                  </p>
                </div>
              </div>
            )}

            <div className="rounded-2xl bg-[#142E22] text-[#FAF8F4] p-7 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F0CFA0]">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Ready to access your campus?</span>
                </div>
                <p className="font-display text-xl sm:text-2xl font-semibold text-white">
                  Sign in to EduNex or launch a new workspace.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#FAF8F4] hover:bg-white text-[#142E22] px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer"
                >
                  <span>Portal Sign In</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('create')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 hover:bg-white/10 text-white px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer"
                >
                  <span>Create Campus</span>
                </button>
              </div>
            </div>
          </article>
        </section>
      </main>

      <PublicSiteFooter onNavigate={onNavigate} onOpenEsheets={onOpenEsheets} />
    </div>
  );
};
