import React, { useEffect, useState } from 'react';
import {
  Building2,
  Lock,
  Phone,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { Institute, SessionUser } from '../types/school';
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

interface AuthGateProps {
  onAuthenticated: (payload: {
    token: string;
    user: SessionUser;
    institute: Institute;
    authMode?: 'firebase' | 'server';
  }) => void;
}

const INSTITUTE_TYPES = ['School', 'Academy', 'College', 'Coaching Center', 'Training Institute', 'Other'];

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const isOnline = useOnlineStatus();
  const [institutes, setInstitutes] = useState<PublicInstituteSummary[]>([]);
  const [institutesLoaded, setInstitutesLoaded] = useState(false);
  const [selectedInstituteId, setSelectedInstituteId] = useState<string>('all');
  const [mode, setMode] = useState<'login' | 'create'>('login');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Login state (phone number or admin email + password)
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');

  // Create new school / academy / institute state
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
          email: newAdminEmail,
          password: newAdminPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create institute');
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Institute creation failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col">
      {/* Top Bar */}
      <header className="border-b border-[#E5DFD3] bg-white/80 backdrop-blur-md px-5 lg:px-10 py-3.5 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          <img
            src="/src/assets/images/school_crest_emblem_1797767946279.jpg"
            alt="Campus Emblem"
            referrerPolicy="no-referrer"
            className="w-8 h-8 rounded-lg object-cover border border-[#E5DFD3]"
          />
          <span className="font-display text-lg font-semibold tracking-tight text-[#1E293B] whitespace-nowrap">
            Oakridge Campus
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-sm text-[#526071]">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError(null);
            }}
            className={`whitespace-nowrap hover:text-[#1E293B] transition-colors ${
              mode === 'login' ? 'text-[#1B4332] font-semibold' : ''
            }`}
          >
            Sign In (Phone / Email)
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('create');
              setError(null);
            }}
            className={`whitespace-nowrap hover:text-[#1E293B] transition-colors ${
              mode === 'create' ? 'text-[#1B4332] font-semibold' : ''
            }`}
          >
            Create School / Academy
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          {!isOnline && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
              <WifiOff className="w-3.5 h-3.5" />
              Offline
            </span>
          )}
          <PWAInstallButton compact />
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-10 py-8 lg:py-12 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Editorial Hero Column */}
        <section className="lg:col-span-5 relative rounded-2xl overflow-hidden border border-[#E5DFD3] min-h-[300px] lg:min-h-[600px] flex flex-col justify-end">
          <img
            src="/src/assets/images/campus_hero_banner_1797767946228.jpg"
            alt="Sunlit school campus courtyard"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-slate-950/15" />

          <div className="relative z-10 p-6 sm:p-8 text-[#FAF8F4]">
            <p className="text-xs font-medium tracking-wide text-[#D4A373]">
              Admin-Managed Campus Platform · Multi-Institute · Installable PWA
            </p>
            <h1 className="mt-3 font-display text-3xl font-semibold leading-tight text-balance">
              Create your school or academy and manage every class, teacher, student & parent.
            </h1>
            <p className="mt-3 text-sm text-slate-200 leading-relaxed">
              Principals and administrators provision classes, sections, staff, students, fees, and payroll. Students, teachers, and parents sign in securely using their phone number and temporary password, then set a personal password.
            </p>

            <div className="mt-6 pt-5 border-t border-white/15 space-y-2 text-xs text-slate-200">
              <div className="flex items-center justify-between gap-3">
                <span>Student Temporary Password</span>
                <span className="font-mono text-white">ClassRollNoFirstName</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span>Parent Temporary Password</span>
                <span className="font-mono text-white">ClassRollNoParentFirstName</span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span>Teacher Temporary Password</span>
                <span className="font-mono text-white">AmountofpayrollFirstname</span>
              </div>
            </div>
          </div>
        </section>

        {/* Right Interactive Auth & Create School Panel */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E5DFD3] p-6 sm:p-8 flex flex-col justify-between">
          <div>
            {/* Segmented Mode Tabs: Sign In | Create School / Academy */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3EFE6] rounded-xl mb-6">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[40px] ${
                  mode === 'login'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                Sign In (Phone / Email)
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('create');
                  setError(null);
                }}
                className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[40px] ${
                  mode === 'create'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                Create School / Academy
              </button>
            </div>

            {error && (
              <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {error}
              </div>
            )}

            {mode === 'login' && (
              <form onSubmit={handlePasswordLogin} className="space-y-4">
                <div>
                  <h2 className="font-display text-2xl font-semibold text-[#1E293B]">
                    Campus Sign In
                  </h2>
                  <p className="mt-1 text-xs text-[#526071]">
                    Students, teachers, and parents sign in with their registered phone number and password. Principals and admins may use phone or email.
                  </p>
                </div>

                {institutesLoaded && institutes.length === 0 && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <span>No schools or academies have been registered yet.</span>
                    <button
                      type="button"
                      onClick={() => setMode('create')}
                      className="font-semibold text-[#1B4332] underline"
                    >
                      Register first school
                    </button>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1.5">
                    School / Academy Workspace
                  </label>
                  <select
                    value={selectedInstituteId}
                    onChange={(e) => setSelectedInstituteId(e.target.value)}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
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
                    Phone Number or Admin Email
                  </label>
                  <div className="relative">
                    <Phone className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="+15550101234 or principal@school.edu"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#526071] mb-1.5">
                    Password (or First-Time Temporary Password)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 text-sm font-semibold transition-colors min-h-[44px]"
                >
                  {loading ? 'Verifying Credentials...' : 'Sign In'}
                </button>

                <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] p-4">
                  <div className="flex items-start gap-2.5 text-xs text-[#526071]">
                    <ShieldCheck className="w-4 h-4 text-[#1B4332] shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-[#1E293B]">Admin-controlled accounts:</strong>{' '}
                      Students, teachers, and parents cannot self-register. Your Principal or Administrator adds your record and assigns your phone number & temporary password. You will be prompted to set a new personal password immediately on first sign-in.
                    </span>
                  </div>
                </div>
              </form>
            )}

            {mode === 'create' && (
              <form onSubmit={handleCreateInstitute} className="space-y-4">
                <div className="flex items-start gap-2.5">
                  <Building2 className="w-5 h-5 text-[#1B4332] shrink-0 mt-1" />
                  <div>
                    <h2 className="font-display text-2xl font-semibold text-[#1E293B]">
                      Create Your School, Academy, or Institute
                    </h2>
                    <p className="mt-0.5 text-xs text-[#526071]">
                      Set up an isolated workspace as Principal or Administrator. Manage admins, teachers, students, classes, sections, attendance, fees, and payroll.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Institution Type
                    </label>
                    <select
                      value={instType}
                      onChange={(e) => setInstType(e.target.value)}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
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
                      placeholder="Enter school or academy name"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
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
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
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
                      placeholder="e.g. CAMPUS-26"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:border-[#1B4332]"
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
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                </div>

                <div className="pt-2 border-t border-[#E5DFD3]">
                  <p className="text-xs font-semibold text-[#1E293B] mb-2.5">
                    Principal / Founding Administrator Account
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Full Name
                      </label>
                      <input
                        type="text"
                        required
                        value={newAdminName}
                        onChange={(e) => setNewAdminName(e.target.value)}
                        placeholder="Full name"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Designation / Title
                      </label>
                      <input
                        type="text"
                        value={newAdminTitle}
                        onChange={(e) => setNewAdminTitle(e.target.value)}
                        placeholder="Principal"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Phone Number
                    </label>
                    <input
                      type="text"
                      required
                      value={newAdminPhone}
                      onChange={(e) => setNewAdminPhone(e.target.value)}
                      placeholder="+15550101234"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Admin Email
                    </label>
                    <input
                      type="email"
                      required
                      value={newAdminEmail}
                      onChange={(e) => setNewAdminEmail(e.target.value)}
                      placeholder="principal@school.edu"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Password (min 6 chars)
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={newAdminPassword}
                      onChange={(e) => setNewAdminPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 text-sm font-semibold transition-colors min-h-[44px]"
                >
                  {loading ? 'Provisioning Campus...' : 'Create School / Academy & Sign In'}
                </button>
              </form>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs text-[#526071]">
            <span>Each school/academy runs in an isolated tenant namespace.</span>
            <span className="font-mono">Offline-First · R2 Worker Storage</span>
          </div>
        </section>
      </main>
    </div>
  );
};
