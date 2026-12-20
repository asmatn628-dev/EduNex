import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Building2,
  CheckCircle2,
  GraduationCap,
  Lock,
  Phone,
  ShieldCheck,
  UserCheck,
  Users,
  WifiOff,
} from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { Institute, SessionUser, UserRole } from '../types/school';
import { PWAInstallButton } from './PWAInstallButton';

interface PublicInstituteSummary {
  id: string;
  name: string;
  instituteType?: string;
  code: string;
  tagline: string;
  academicYear: string;
  logoUrl?: string;
  studentCount: number;
}

interface GoogleVerifiedProfile {
  idToken: string;
  email: string;
  displayName: string;
  existingMatch?: {
    token: string;
    user: SessionUser;
    institute: Institute;
  };
}

interface AuthGateProps {
  onAuthenticated: (payload: {
    token: string;
    user: SessionUser;
    institute: Institute;
    authMode?: 'firebase' | 'server';
  }) => void;
}

const INSTITUTE_TYPES = [
  'School',
  'Academy',
  'College',
  'Coaching Center',
  'Training Institute',
  'Other',
];

interface RoleGuide {
  id: UserRole;
  label: string;
  portalTitle: string;
  identifierLabel: string;
  identifierPlaceholder: string;
  heroSummary: string;
  steps: string[];
  formatExample?: {
    label: string;
    formula: string;
    example: string;
  };
  policyNote: string;
  icon: React.FC<{ className?: string }>;
}

const ROLE_GUIDES: Record<UserRole, RoleGuide> = {
  admin: {
    id: 'admin',
    label: 'Admin',
    portalTitle: 'Principal & Administrator Sign In',
    identifierLabel: 'Admin Phone Number or Email',
    identifierPlaceholder: '+15550101234 or principal@school.edu',
    heroSummary:
      'Full institutional governance: manage classes, sections, faculty, student enrollments, tuition ledgers, and staff payroll.',
    steps: [
      'Sign in using your registered phone number, administrator email, or Firebase Google account.',
      'Co-administrators added in Manage Campus can sign in with their assigned phone number or matching Google email.',
      'New institutions must be created from the Admin Account Setup page.',
    ],
    policyNote: 'Principals and administrators manage all campus portals and issue credentials.',
    icon: ShieldCheck,
  },
  teacher: {
    id: 'teacher',
    label: 'Teacher',
    portalTitle: 'Faculty & Teacher Sign In',
    identifierLabel: 'Registered Faculty Phone Number',
    identifierPlaceholder: '+15550131000',
    heroSummary:
      'Daily attendance marking, homework publishing, grading assessments, student report PDFs, and faculty payslip access.',
    steps: [
      'Enter the phone number added to your faculty profile by your School Administrator.',
      'On your first sign-in, enter your temporary payroll password and set a private password immediately.',
      'Contact your school office if your phone number or net payroll figure was updated.',
    ],
    formatExample: {
      label: 'First-Time Default Password',
      formula: 'AmountofpayrollFirstname',
      example: 'Net Pay 5630 + Dr. Elena Vance → 5630Elena',
    },
    policyNote: 'Teacher accounts cannot be self-created; they are provisioned by your Administrator.',
    icon: BookOpen,
  },
  parent: {
    id: 'parent',
    label: 'Parent',
    portalTitle: 'Parent & Guardian Sign In',
    identifierLabel: 'Registered Guardian Phone Number',
    identifierPlaceholder: '+15550181000',
    heroSummary:
      'Real-time attendance alerts, term gradebooks, homework tracking, fee invoices, and printable report cards for your child.',
    steps: [
      'Enter the guardian phone number saved on your child’s student enrollment record.',
      'Use your first-time default password below, then create your personal password right away.',
      'Once changed, use your new password on all future logins across mobile and desktop.',
    ],
    formatExample: {
      label: 'First-Time Default Password',
      formula: 'ClassRollNoParentFirstName',
      example: 'Grade 10, Roll 01 + Grace Lin → 1001Grace',
    },
    policyNote: 'Parent access is activated automatically when your child is enrolled by the school.',
    icon: Users,
  },
  student: {
    id: 'student',
    label: 'Student',
    portalTitle: 'Student Portal Sign In',
    identifierLabel: 'Registered Student Phone Number',
    identifierPlaceholder: '+15550191000',
    heroSummary:
      'View daily attendance, class timetable notices, homework assignments, digital Student ID card, and exam results.',
    steps: [
      'Enter the student phone number listed on your school directory profile.',
      'Sign in with your temporary class-roll password, then set your personal password on first login.',
      'Keep your personal password private; ask your school admin if you ever need a reset.',
    ],
    formatExample: {
      label: 'First-Time Default Password',
      formula: 'ClassRollNoFirstName',
      example: 'Grade 10, Roll 01 + Maya Lin → 1001Maya',
    },
    policyNote: 'Student accounts cannot be self-registered; your Principal issues your credentials.',
    icon: GraduationCap,
  },
};

const ROLE_ORDER: UserRole[] = ['admin', 'teacher', 'parent', 'student'];

const GoogleMark: React.FC = () => (
  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path
      fill="#4285F4"
      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
    />
    <path
      fill="#34A853"
      d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
    />
    <path
      fill="#FBBC05"
      d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
    />
    <path
      fill="#EA4335"
      d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
    />
  </svg>
);

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const isOnline = useOnlineStatus();
  const [institutes, setInstitutes] = useState<PublicInstituteSummary[]>([]);
  const [institutesLoaded, setInstitutesLoaded] = useState(false);
  const [selectedInstituteId, setSelectedInstituteId] = useState<string>('all');
  const [mode, setMode] = useState<'login' | 'create'>('login');
  const [loginRole, setLoginRole] = useState<UserRole>('admin');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleProfile, setGoogleProfile] = useState<GoogleVerifiedProfile | null>(null);

  // Login state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Admin Create School / Account state
  const [instType, setInstType] = useState('School');
  const [customInstType, setCustomInstType] = useState('');
  const [newInstName, setNewInstName] = useState('');
  const [newInstCode, setNewInstCode] = useState('');
  const [academicYear, setAcademicYear] = useState('2026–2027');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminTitle, setNewAdminTitle] = useState('Principal');
  const [newAdminPhone, setNewAdminPhone] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');

  useEffect(() => {
    fetch('/api/auth/institutes')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const list: PublicInstituteSummary[] = Array.isArray(data?.institutes) ? data.institutes : [];
        setInstitutes(list);
        if (list.length === 0) {
          setMode('create');
        }
      })
      .catch(() => {
        setInstitutes([]);
      })
      .finally(() => {
        setInstitutesLoaded(true);
      });
  }, []);

  const activeGuide = ROLE_GUIDES[loginRole];

  const switchMode = (nextMode: 'login' | 'create') => {
    setMode(nextMode);
    setError(null);
  };

  const selectRole = (role: UserRole) => {
    setLoginRole(role);
    setError(null);
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteId: selectedInstituteId,
          identifier,
          password,
          role: loginRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid credentials');
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleFirebaseGoogleAdmin = async (intent: 'login' | 'create') => {
    setError(null);
    setGoogleLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken();
      const res = await fetch('/api/auth/firebase-google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          instituteId: selectedInstituteId,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Unable to verify Google account.');
      }

      if (data.matched && intent === 'login') {
        onAuthenticated({
          token: data.token,
          user: data.user,
          institute: data.institute,
          authMode: 'server',
        });
        return;
      }

      const verifiedEmail = data.matched
        ? data.user.email
        : data.googleProfile?.email || cred.user.email || '';
      const verifiedName = data.matched
        ? data.user.displayName
        : data.googleProfile?.displayName || cred.user.displayName || '';

      setGoogleProfile({
        idToken,
        email: verifiedEmail,
        displayName: verifiedName,
        existingMatch: data.matched
          ? { token: data.token, user: data.user, institute: data.institute }
          : undefined,
      });
      setNewAdminEmail(verifiedEmail);
      if (!newAdminName.trim() && verifiedName) {
        setNewAdminName(verifiedName);
      }
      setMode('create');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const rawMessage = err instanceof Error ? err.message : '';
      if (code === 'auth/configuration-not-found' || rawMessage.includes('configuration-not-found')) {
        setError(
          'Firebase Authentication is not enabled yet for project "edunex-d4c6f". Open Firebase Console → Build → Authentication → click "Get started", enable the Google sign-in provider, and add this domain under Settings → Authorized domains. You can still register or sign in below using Phone / Email & Password right now.'
        );
      } else if (code === 'auth/operation-not-allowed') {
        setError(
          'Google sign-in provider is disabled in Firebase project "edunex-d4c6f". Enable Google under Firebase Console → Authentication → Sign-in method, or use Phone / Email & Password below.'
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Google sign-in popup was closed before completing verification.');
      } else if (code === 'auth/popup-blocked') {
        setError('Browser blocked the Google sign-in popup. Allow popups for this site and try again.');
      } else if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setError(
          `Domain "${host}" is not yet in Firebase Authorized Domains. Add it in Firebase Console → Authentication → Settings → Authorized domains.`
        );
      } else {
        setError(rawMessage || 'Google sign-in failed.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleCreateInstitute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const resolvedType = instType === 'Other' ? customInstType.trim() || 'Institute' : instType;
    try {
      const res = await fetch('/api/auth/register-institute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteName: newInstName,
          instituteType: resolvedType,
          instituteCode: newInstCode,
          academicYear,
          adminName: newAdminName,
          adminTitle: newAdminTitle,
          phone: newAdminPhone,
          email: googleProfile ? googleProfile.email : newAdminEmail,
          password: newAdminPassword,
          firebaseIdToken: googleProfile?.idToken,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create institute');
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin setup failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col">
      {/* Three-Zone Top Bar */}
      <header className="border-b border-[#E5DFD3] bg-white/95 backdrop-blur-md px-6 lg:px-12 py-3.5 flex items-center justify-between gap-8">
        <span className="font-display text-lg font-semibold tracking-tight text-[#1E293B] whitespace-nowrap shrink-0">
          Oakridge Campus
        </span>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#526071]">
          <button
            type="button"
            onClick={() => switchMode('login')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              mode === 'login'
                ? 'border-[#1B4332] text-[#1B4332]'
                : 'border-transparent hover:text-[#1E293B]'
            }`}
          >
            Portal Sign In
          </button>
          <button
            type="button"
            onClick={() => switchMode('create')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors ${
              mode === 'create'
                ? 'border-[#1B4332] text-[#1B4332]'
                : 'border-transparent hover:text-[#1E293B]'
            }`}
          >
            Admin Account Setup
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {!isOnline && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
              <WifiOff className="w-3.5 h-3.5" />
              Offline
            </span>
          )}
          <PWAInstallButton compact />
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-10 py-8 lg:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Institutional Context Column */}
        <section className="lg:col-span-5 relative rounded-2xl overflow-hidden border border-[#E5DFD3] min-h-[300px] lg:min-h-[640px] flex flex-col justify-end bg-gradient-to-br from-[#1B4332] to-slate-900">
          <img
            src="/src/assets/images/campus_hero_banner_1797767946228.jpg"
            alt="Sunlit school campus courtyard"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-slate-950/15" />

          <div className="relative z-10 p-6 sm:p-8 text-[#FAF8F4] space-y-5">
            <div>
              <p className="text-xs font-medium text-[#D4A373]">
                Multi-Institute Academic Platform · Offline Ready
              </p>
              <h1 className="mt-2.5 font-display text-3xl font-semibold leading-tight text-balance">
                {mode === 'create'
                  ? 'Launch your school or academy workspace.'
                  : activeGuide.portalTitle}
              </h1>
              <p className="mt-3 text-sm text-slate-200 leading-relaxed">
                {mode === 'create'
                  ? 'Create an isolated campus environment as Principal or Administrator. Provision classes, sections, faculty, students, fees, and staff payroll from one console.'
                  : activeGuide.heroSummary}
              </p>
            </div>

            <div className="pt-5 border-t border-white/15 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-300">
              <span>Role-Scoped Access</span>
              <span aria-hidden="true">·</span>
              <span>Automated PDF Reports</span>
              <span aria-hidden="true">·</span>
              <span>Installable PWA</span>
            </div>
          </div>
        </section>

        {/* Right Interactive Auth & Admin Setup Panel */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E5DFD3] p-6 sm:p-8 lg:p-10 flex flex-col justify-between">
          <div>
            {/* Primary Workspace Mode Switch */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3EFE6] rounded-xl mb-7">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2.5 px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[40px] ${
                  mode === 'login'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                Portal Sign In
              </button>
              <button
                type="button"
                onClick={() => switchMode('create')}
                className={`py-2.5 px-4 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[40px] ${
                  mode === 'create'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                Create Admin Account
              </button>
            </div>

            {error && (
              <div
                role="alert"
                className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800"
              >
                {error}
              </div>
            )}

            {/* LOGIN PORTAL WITH SEPARATE ROLE OPTIONS & INSTRUCTIONS */}
            {mode === 'login' && (
              <div className="space-y-6">
                {/* Role Selection Bar: Admin | Teacher | Parent | Student */}
                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-2">
                    Select Portal Role
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-1 bg-[#F3EFE6] rounded-xl">
                    {ROLE_ORDER.map((roleKey) => {
                      const guide = ROLE_GUIDES[roleKey];
                      const Icon = guide.icon;
                      const isActive = loginRole === roleKey;
                      return (
                        <button
                          key={roleKey}
                          type="button"
                          onClick={() => selectRole(roleKey)}
                          className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[40px] ${
                            isActive
                              ? 'bg-[#1B4332] text-[#FAF8F4]'
                              : 'text-[#526071] hover:text-[#1E293B] hover:bg-white/60'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{guide.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Role-Specific Instructions (Clean Hairline Section, No Nested Clutter) */}
                <div className="border-t border-b border-[#E5DFD3] py-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                      {activeGuide.portalTitle}
                    </h2>
                    {loginRole === 'admin' && (
                      <button
                        type="button"
                        onClick={() => switchMode('create')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                      >
                        <span>Register new school</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <ol className="space-y-1.5 text-xs text-[#526071] leading-relaxed list-decimal pl-4">
                    {activeGuide.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>

                  {activeGuide.formatExample && (
                    <div className="pt-2 border-t border-[#E5DFD3]/70 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs">
                      <span className="font-semibold text-[#1E293B]">
                        {activeGuide.formatExample.label}:{' '}
                        <span className="font-mono text-[#1B4332]">
                          {activeGuide.formatExample.formula}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-[#526071]">
                        {activeGuide.formatExample.example}
                      </span>
                    </div>
                  )}

                  <p className="text-[11px] text-[#526071]">{activeGuide.policyNote}</p>
                </div>

                {institutesLoaded && institutes.length === 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <span>No schools or academies have been registered yet.</span>
                    <button
                      type="button"
                      onClick={() => switchMode('create')}
                      className="font-semibold text-[#1B4332] underline"
                    >
                      Set up first school as Admin
                    </button>
                  </div>
                )}

                {/* Sign In Credentials Form */}
                <form onSubmit={handlePasswordLogin} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-[#526071] mb-1.5">
                        School / Academy Workspace
                      </label>
                      <select
                        value={selectedInstituteId}
                        onChange={(e) => setSelectedInstituteId(e.target.value)}
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      >
                        <option value="all">Auto-detect by Phone / Email</option>
                        {institutes.map((inst) => (
                          <option key={inst.id} value={inst.id}>
                            {inst.name} ({inst.instituteType || 'School'} · {inst.code})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[#526071] mb-1.5">
                        {activeGuide.identifierLabel}
                      </label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          required
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder={activeGuide.identifierPlaceholder}
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                        />
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[#526071] mb-1.5">
                      {loginRole === 'admin'
                        ? 'Password'
                        : 'Password (or First-Time Default Password)'}
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="password"
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[44px]"
                  >
                    {loading ? 'Verifying Credentials...' : `Sign In as ${activeGuide.label}`}
                  </button>
                </form>

                {/* Google Sign-In shown exclusively on the Admin tab */}
                {loginRole === 'admin' && (
                  <div className="space-y-3 pt-1">
                    <div className="relative flex items-center">
                      <div className="flex-grow border-t border-[#E5DFD3]" />
                      <span className="mx-3 text-[11px] font-medium text-[#526071]">
                        Or continue with verified Google account
                      </span>
                      <div className="flex-grow border-t border-[#E5DFD3]" />
                    </div>

                    <button
                      type="button"
                      disabled={googleLoading || !isOnline}
                      onClick={() => handleFirebaseGoogleAdmin('login')}
                      className="w-full inline-flex items-center justify-center gap-2.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] text-[#1E293B] py-2.5 px-4 text-sm font-semibold transition-colors min-h-[44px] disabled:opacity-50"
                    >
                      <GoogleMark />
                      <span>
                        {googleLoading
                          ? 'Connecting to Google...'
                          : 'Continue with Google (Admin)'}
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* ADMIN-ONLY CREATE ACCOUNT & CAMPUS SETUP PAGE */}
            {mode === 'create' && (
              <form onSubmit={handleCreateInstitute} className="space-y-5">
                <div className="border-b border-[#E5DFD3] pb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold text-[#1B4332]">
                      <UserCheck className="w-4 h-4" />
                      <span>Administrators & Principals Only</span>
                    </div>
                    <h2 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
                      Create Admin Account & School Workspace
                    </h2>
                    <p className="mt-1 text-xs text-[#526071] leading-relaxed">
                      Teachers, parents, and students do not create accounts here. Verify your administrator email with Google or register directly with your phone number and password.
                    </p>
                  </div>
                </div>

                {/* 01. Admin Email Verification via Firebase Google */}
                {googleProfile ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>Verified Google Admin Email: {googleProfile.email}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setGoogleProfile(null)}
                        className="text-[11px] font-semibold text-emerald-800 underline"
                      >
                        Use another account
                      </button>
                    </div>
                    {googleProfile.existingMatch && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 pt-1.5 border-t border-emerald-200/70">
                        <span>
                          Existing workspace found:{' '}
                          <strong>{googleProfile.existingMatch.institute.name}</strong>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            onAuthenticated({
                              ...googleProfile.existingMatch!,
                              authMode: 'server',
                            })
                          }
                          className="rounded-lg bg-emerald-700 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                        >
                          Sign in to existing campus
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#FAF8F4] border border-[#E5DFD3] px-4 py-3">
                    <span className="text-xs text-[#526071]">
                      Verify your admin email instantly with Firebase Google Sign-In (optional).
                    </span>
                    <button
                      type="button"
                      disabled={googleLoading || !isOnline}
                      onClick={() => handleFirebaseGoogleAdmin('create')}
                      className="inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#1E293B] py-2 px-3.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[38px] disabled:opacity-50"
                    >
                      <GoogleMark />
                      <span>{googleLoading ? 'Verifying...' : 'Verify with Google'}</span>
                    </button>
                  </div>
                )}

                {/* 02. Institution Profile */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#1E293B]">
                    <Building2 className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>01. Institution Details</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Institution Type
                      </label>
                      <select
                        value={instType}
                        onChange={(e) => setInstType(e.target.value)}
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      >
                        {INSTITUTE_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        School / Academy Name
                      </label>
                      <input
                        type="text"
                        required
                        value={newInstName}
                        onChange={(e) => setNewInstName(e.target.value)}
                        placeholder="Enter institution name"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                  </div>

                  {instType === 'Other' && (
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Custom Institution Type
                      </label>
                      <input
                        type="text"
                        required
                        value={customInstType}
                        onChange={(e) => setCustomInstType(e.target.value)}
                        placeholder="e.g. Conservatory, Coding Bootcamp, Seminary"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Campus Code (Optional)
                      </label>
                      <input
                        type="text"
                        value={newInstCode}
                        onChange={(e) => setNewInstCode(e.target.value)}
                        placeholder="Auto-generated if blank"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm font-mono uppercase focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Academic Year
                      </label>
                      <input
                        type="text"
                        required
                        value={academicYear}
                        onChange={(e) => setAcademicYear(e.target.value)}
                        placeholder="2026–2027"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                  </div>
                </div>

                {/* 03. Principal / Admin Credentials */}
                <div className="pt-4 border-t border-[#E5DFD3] space-y-3">
                  <p className="text-xs font-semibold text-[#1E293B]">
                    02. Administrator Account & Phone Sign-In Credentials
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Administrator Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={newAdminName}
                        onChange={(e) => setNewAdminName(e.target.value)}
                        placeholder="Full name"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Designation
                      </label>
                      <input
                        type="text"
                        value={newAdminTitle}
                        onChange={(e) => setNewAdminTitle(e.target.value)}
                        placeholder="Principal"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Admin Phone Number
                      </label>
                      <input
                        type="text"
                        required
                        value={newAdminPhone}
                        onChange={(e) => setNewAdminPhone(e.target.value)}
                        placeholder="+15550101234"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Admin Email
                      </label>
                      <input
                        type="email"
                        required
                        readOnly={Boolean(googleProfile)}
                        value={googleProfile ? googleProfile.email : newAdminEmail}
                        onChange={(e) => setNewAdminEmail(e.target.value)}
                        placeholder="principal@school.edu"
                        className={`w-full rounded-xl border border-[#E5DFD3] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] ${
                          googleProfile
                            ? 'bg-emerald-50/70 text-emerald-950 font-medium'
                            : 'bg-[#FAF8F4]'
                        }`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Password (for Phone Login)
                      </label>
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={newAdminPassword}
                        onChange={(e) => setNewAdminPassword(e.target.value)}
                        placeholder="Min 6 chars"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[44px]"
                >
                  {loading ? 'Provisioning Campus...' : 'Create Admin Account & Launch Workspace'}
                </button>
              </form>
            )}
          </div>

          <div className="mt-8 pt-4 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs text-[#526071]">
            <span>Isolated multi-institute campus workspaces</span>
            <span>Offline Sync · R2 Storage</span>
          </div>
        </section>
      </main>
    </div>
  );
};
