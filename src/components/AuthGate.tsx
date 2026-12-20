import React, { useEffect, useState } from 'react';
import {
  Building2,
  GraduationCap,
  ShieldCheck,
  UserCheck,
  Users,
  WifiOff,
} from 'lucide-react';
import { signInWithPopup, type User as FirebaseUser } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import {
  createInstituteInFirestore,
  joinOrLoadInstituteInFirestore,
  loadUserActiveMembership,
} from '../services/firebaseSync';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import type { Institute, SessionUser, UserRole } from '../types/school';
import { PWAInstallButton } from './PWAInstallButton';

interface PublicInstituteSummary {
  id: string;
  name: string;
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

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated }) => {
  const isOnline = useOnlineStatus();
  const [institutes, setInstitutes] = useState<PublicInstituteSummary[]>([]);
  const [selectedInstituteId, setSelectedInstituteId] = useState<string>('inst-oakridge');
  const [mode, setMode] = useState<'portal' | 'login' | 'join' | 'create' | 'firebase_setup'>('portal');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingFbUser, setPendingFbUser] = useState<FirebaseUser | null>(null);
  const [fbSetupType, setFbSetupType] = useState<'create' | 'join'>('create');
  const [fbInstName, setFbInstName] = useState('');
  const [fbInstCode, setFbInstCode] = useState('');
  const [fbJoinRole, setFbJoinRole] = useState<'teacher' | 'parent' | 'student'>('teacher');

  // Login state
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Join existing institute state
  const [joinCode, setJoinCode] = useState('OAK-2026');
  const [joinName, setJoinName] = useState('');
  const [joinEmail, setJoinEmail] = useState('');
  const [joinPassword, setJoinPassword] = useState('');
  const [joinRole, setJoinRole] = useState<'teacher' | 'parent' | 'student'>('student');
  const [joinAdmissionNo, setJoinAdmissionNo] = useState('');

  // Create new institute state
  const [newInstName, setNewInstName] = useState('');
  const [newInstCode, setNewInstCode] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');

  useEffect(() => {
    fetch('/api/auth/institutes')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.institutes?.length) {
          setInstitutes(data.institutes);
          setSelectedInstituteId(data.institutes[0].id);
        }
      })
      .catch(() => {
        // Offline fallback directory for previously visited shell
        setInstitutes([
          {
            id: 'inst-oakridge',
            name: 'Oakridge Academy',
            code: 'OAK-2026',
            tagline: 'Wisdom, Character & Inquiry',
            academicYear: '2026–2027',
            studentCount: 6,
          },
        ]);
      });
  }, []);

  const selectedInstitute =
    institutes.find((i) => i.id === selectedInstituteId) || institutes[0];

  const bridgeFirebaseStorageToken = async (
    fbUser: FirebaseUser,
    instituteId: string,
    role: UserRole
  ): Promise<string> => {
    try {
      const idToken = await fbUser.getIdToken();
      const res = await fetch('/api/auth/firebase-bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken, instituteId, role }),
      });
      if (res.ok) {
        const d = await res.json();
        if (d.token) return d.token;
      }
    } catch {
      // Fallback to Firebase ID token if offline
    }
    return fbUser.getIdToken();
  };

  const handleFirebaseGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const fbUser = cred.user;
      const existing = await loadUserActiveMembership(fbUser.uid);
      if (existing) {
        const token = await bridgeFirebaseStorageToken(
          fbUser,
          existing.institute.id,
          existing.user.role
        );
        onAuthenticated({
          token,
          user: existing.user,
          institute: existing.institute,
          authMode: 'firebase',
        });
      } else {
        setPendingFbUser(fbUser);
        setMode('firebase_setup');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? `${err.message} (Ensure Google Sign-In & Firestore 'edunex' rules are enabled in Firebase Console, or use the Portals below.)`
          : 'Firebase sign-in failed'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCompleteFirebaseSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFbUser) return;
    setError(null);
    setLoading(true);
    try {
      const result =
        fbSetupType === 'create'
          ? await createInstituteInFirestore({
              uid: pendingFbUser.uid,
              adminName: pendingFbUser.displayName || pendingFbUser.email || 'Admin',
              adminEmail: pendingFbUser.email || '',
              instituteName: fbInstName,
              instituteCode: fbInstCode,
            })
          : await joinOrLoadInstituteInFirestore({
              uid: pendingFbUser.uid,
              displayName: pendingFbUser.displayName || pendingFbUser.email || 'Member',
              email: pendingFbUser.email || '',
              instituteCode: fbInstCode,
              requestedRole: fbJoinRole,
            });
      const token = await bridgeFirebaseStorageToken(
        pendingFbUser,
        result.institute.id,
        result.user.role
      );
      onAuthenticated({
        token,
        user: result.user,
        institute: result.institute,
        authMode: 'firebase',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to initialize Firestore workspace');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (role: UserRole) => {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/demo-login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instituteId: selectedInstituteId, role }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Unable to open portal');
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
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
          email: loginEmail,
          password: loginPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid credentials');
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleJoinInstitute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register-user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteCode: joinCode,
          displayName: joinName,
          email: joinEmail,
          password: joinPassword,
          role: joinRole,
          admissionNo: joinAdmissionNo,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed');
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateInstitute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/register-institute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instituteName: newInstName,
          instituteCode: newInstCode,
          adminName: newAdminName,
          email: newAdminEmail,
          password: newAdminPassword,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not create institute');
      onAuthenticated(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Institute creation failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col">
      {/* Top Bar Contract: Brand — Quiet Context — Primary Install Action */}
      <header className="border-b border-[#E5DFD3] bg-white/80 backdrop-blur-md px-5 lg:px-10 py-3.5 flex items-center justify-between gap-8">
        <div className="flex items-center gap-3 shrink-0">
          <img
            src="/src/assets/images/school_crest_emblem_1797767946279.jpg"
            alt="Oakridge Campus Crest"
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
            onClick={() => setMode('portal')}
            className={`whitespace-nowrap hover:text-[#1E293B] transition-colors ${mode === 'portal' ? 'text-[#1B4332] font-semibold' : ''}`}
          >
            Demo Portals
          </button>
          <button
            type="button"
            onClick={() => setMode('login')}
            className={`whitespace-nowrap hover:text-[#1E293B] transition-colors ${mode === 'login' ? 'text-[#1B4332] font-semibold' : ''}`}
          >
            Member Sign In
          </button>
          <button
            type="button"
            onClick={() => setMode('join')}
            className={`whitespace-nowrap hover:text-[#1E293B] transition-colors ${mode === 'join' ? 'text-[#1B4332] font-semibold' : ''}`}
          >
            Join Institute
          </button>
          <button
            type="button"
            onClick={() => setMode('create')}
            className={`whitespace-nowrap hover:text-[#1E293B] transition-colors ${mode === 'create' ? 'text-[#1B4332] font-semibold' : ''}`}
          >
            Register School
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
        <section className="lg:col-span-6 relative rounded-2xl overflow-hidden border border-[#E5DFD3] min-h-[300px] lg:min-h-[580px] flex flex-col justify-end">
          <img
            src="/src/assets/images/campus_hero_banner_1797767946228.jpg"
            alt="Sunlit school campus courtyard"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/15" />

          <div className="relative z-10 p-6 sm:p-8 lg:p-10 text-[#FAF8F4]">
            <p className="text-xs font-medium tracking-wide text-[#D4A373]">
              Multi-Institute Academic Platform · Offline Ready · Cloudflare R2 Storage
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl font-semibold leading-tight text-balance">
              One calm campus hub for grading, attendance, fees, and families.
            </h1>
            <p className="mt-3 text-sm text-slate-200 max-w-xl leading-relaxed">
              Manage multiple independent institutes with isolated records, automated A–F and 4.0 GPA PDF report cards, teacher payroll, WhatsApp parent alerts, and offline-first sync.
            </p>

            <div className="mt-6 pt-5 border-t border-white/15 grid grid-cols-3 gap-4 text-xs">
              <div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums">4</div>
                <div className="text-slate-300 mt-0.5">Role Portals</div>
              </div>
              <div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums">A–F · 4.0</div>
                <div className="text-slate-300 mt-0.5">Automated PDF Cards</div>
              </div>
              <div>
                <div className="font-mono text-lg font-semibold text-white tabular-nums">R2 + Sync</div>
                <div className="text-slate-300 mt-0.5">Offline & Cloud Ready</div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Interactive Auth & Institute Panel */}
        <section className="lg:col-span-6 bg-white rounded-2xl border border-[#E5DFD3] p-6 sm:p-8 flex flex-col justify-between">
          <div>
            {/* Segmented Mode Tabs (Mobile + Desktop) */}
            <div className="grid grid-cols-4 gap-1 p-1 bg-[#F3EFE6] rounded-xl mb-6">
              {(
                [
                  { id: 'portal', label: 'Portals' },
                  { id: 'login', label: 'Sign In' },
                  { id: 'join', label: 'Join' },
                  { id: 'create', label: 'New School' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setMode(tab.id);
                    setError(null);
                  }}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                    mode === tab.id
                      ? 'bg-white text-[#1B4332] shadow-sm'
                      : 'text-[#526071] hover:text-[#1E293B]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {error && (
              <div className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
                {error}
              </div>
            )}

            {(mode === 'portal' || mode === 'login') && (
              <div className="mb-6">
                <label className="block text-xs font-semibold text-[#526071] mb-2">
                  Select Institute Workspace
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {institutes.map((inst) => (
                    <button
                      key={inst.id}
                      type="button"
                      onClick={() => setSelectedInstituteId(inst.id)}
                      className={`text-left rounded-xl border p-3.5 transition-colors min-h-[64px] ${
                        selectedInstituteId === inst.id
                          ? 'border-[#1B4332] bg-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-white hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#1E293B] truncate">
                          {inst.name}
                        </span>
                        <span className="font-mono text-[11px] text-[#1B4332] shrink-0">
                          {inst.code}
                        </span>
                      </div>
                      <div className="mt-1 text-xs text-[#526071] truncate">
                        {inst.academicYear} · {inst.studentCount} students
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {mode === 'portal' && (
              <div>
                <div className="mb-5">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={handleFirebaseGoogleSignIn}
                    className="w-full rounded-xl border border-[#1B4332] bg-white hover:bg-[#FAF8F4] text-[#1B4332] py-3 px-4 text-sm font-semibold transition-colors flex items-center justify-center gap-2 min-h-[44px]"
                  >
                    <span>Sign in with Google (Firebase · edunex)</span>
                  </button>
                </div>

                <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                  Open {selectedInstitute?.name || 'Institute'} Portal
                </h2>
                <p className="mt-1 text-xs text-[#526071]">
                  Choose a role below to launch the live workspace with isolated institute records.
                </p>

                <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemoLogin('admin')}
                    className="group text-left rounded-xl border border-[#E5DFD3] hover:border-[#1B4332] bg-[#FAF8F4] hover:bg-white p-4 transition-all min-h-[92px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#1E293B]">Administrator</span>
                      <ShieldCheck className="w-4 h-4 text-[#1B4332]" />
                    </div>
                    <p className="mt-1.5 text-xs text-[#526071] leading-relaxed">
                      Testing reports, attendance, fees, teacher payroll, ID cards & R2 setup.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemoLogin('teacher')}
                    className="group text-left rounded-xl border border-[#E5DFD3] hover:border-[#1B4332] bg-[#FAF8F4] hover:bg-white p-4 transition-all min-h-[92px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#1E293B]">Teacher</span>
                      <UserCheck className="w-4 h-4 text-[#1B4332]" />
                    </div>
                    <p className="mt-1.5 text-xs text-[#526071] leading-relaxed">
                      Gradebook, attendance alerts, WhatsApp parent notices & homework.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemoLogin('parent')}
                    className="group text-left rounded-xl border border-[#E5DFD3] hover:border-[#1B4332] bg-[#FAF8F4] hover:bg-white p-4 transition-all min-h-[92px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#1E293B]">Parent Portal</span>
                      <Users className="w-4 h-4 text-[#1B4332]" />
                    </div>
                    <p className="mt-1.5 text-xs text-[#526071] leading-relaxed">
                      Real-time child attendance, report card PDFs, fees & school calendar.
                    </p>
                  </button>

                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemoLogin('student')}
                    className="group text-left rounded-xl border border-[#E5DFD3] hover:border-[#1B4332] bg-[#FAF8F4] hover:bg-white p-4 transition-all min-h-[92px]"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-[#1E293B]">Student Portal</span>
                      <GraduationCap className="w-4 h-4 text-[#1B4332]" />
                    </div>
                    <p className="mt-1.5 text-xs text-[#526071] leading-relaxed">
                      Homework tracker, personal grades, GPA analytics & Student ID card.
                    </p>
                  </button>
                </div>
              </div>
            )}

            {mode === 'firebase_setup' && pendingFbUser && (
              <form onSubmit={handleCompleteFirebaseSetup} className="space-y-4">
                <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                  Connect {pendingFbUser.displayName || pendingFbUser.email} to Firestore (edunex)
                </h2>
                <div className="grid grid-cols-2 gap-1 p-1 bg-[#F3EFE6] rounded-xl">
                  <button
                    type="button"
                    onClick={() => setFbSetupType('create')}
                    className={`py-2 rounded-lg text-xs font-semibold ${
                      fbSetupType === 'create' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                    }`}
                  >
                    Create Institute
                  </button>
                  <button
                    type="button"
                    onClick={() => setFbSetupType('join')}
                    className={`py-2 rounded-lg text-xs font-semibold ${
                      fbSetupType === 'join' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
                    }`}
                  >
                    Join by Code
                  </button>
                </div>

                {fbSetupType === 'create' ? (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Institute Name
                      </label>
                      <input
                        type="text"
                        required
                        value={fbInstName}
                        onChange={(e) => setFbInstName(e.target.value)}
                        placeholder="Edunex Academy"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Join Code
                      </label>
                      <input
                        type="text"
                        value={fbInstCode}
                        onChange={(e) => setFbInstCode(e.target.value)}
                        placeholder="EDU-2026"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm font-mono uppercase"
                      />
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">
                        Institute Code
                      </label>
                      <input
                        type="text"
                        required
                        value={fbInstCode}
                        onChange={(e) => setFbInstCode(e.target.value)}
                        placeholder="EDU-2026"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm font-mono uppercase"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#526071] mb-1">Role</label>
                      <select
                        value={fbJoinRole}
                        onChange={(e) => setFbJoinRole(e.target.value as 'teacher' | 'parent' | 'student')}
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm"
                      >
                        <option value="teacher">Teacher</option>
                        <option value="parent">Parent</option>
                        <option value="student">Student</option>
                      </select>
                    </div>
                  </>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 text-sm font-semibold min-h-[44px]"
                >
                  {loading ? 'Connecting to Firestore...' : 'Enter Workspace'}
                </button>
              </form>
            )}

            {mode === 'login' && (
              <form onSubmit={handlePasswordLogin} className="space-y-4">
                <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                  Sign In to {selectedInstitute?.name}
                </h2>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Registered Email
                  </label>
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@school.edu"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 text-sm font-semibold transition-colors min-h-[44px]"
                >
                  {loading ? 'Signing in...' : 'Sign In'}
                </button>
              </form>
            )}

            {mode === 'join' && (
              <form onSubmit={handleJoinInstitute} className="space-y-3.5">
                <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                  Join an Existing Institute
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Institute Code
                    </label>
                    <input
                      type="text"
                      required
                      value={joinCode}
                      onChange={(e) => setJoinCode(e.target.value)}
                      placeholder="OAK-2026"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Portal Role
                    </label>
                    <select
                      value={joinRole}
                      onChange={(e) => setJoinRole(e.target.value as 'teacher' | 'parent' | 'student')}
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                    >
                      <option value="student">Student</option>
                      <option value="parent">Parent / Guardian</option>
                      <option value="teacher">Teacher</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">Full Name</label>
                    <input
                      type="text"
                      required
                      value={joinName}
                      onChange={(e) => setJoinName(e.target.value)}
                      placeholder="Jordan Rivera"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Student Admission No (Optional)
                    </label>
                    <input
                      type="text"
                      value={joinAdmissionNo}
                      onChange={(e) => setJoinAdmissionNo(e.target.value)}
                      placeholder="OAK-2026-001"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">Email</label>
                    <input
                      type="email"
                      required
                      value={joinEmail}
                      onChange={(e) => setJoinEmail(e.target.value)}
                      placeholder="name@example.com"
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
                      value={joinPassword}
                      onChange={(e) => setJoinPassword(e.target.value)}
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
                  {loading ? 'Creating Account...' : 'Create Account & Join'}
                </button>
              </form>
            )}

            {mode === 'create' && (
              <form onSubmit={handleCreateInstitute} className="space-y-3.5">
                <div className="flex items-center gap-2">
                  <Building2 className="w-5 h-5 text-[#1B4332]" />
                  <h2 className="font-display text-xl font-semibold text-[#1E293B]">
                    Register New Institute
                  </h2>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Institute / School Name
                    </label>
                    <input
                      type="text"
                      required
                      value={newInstName}
                      onChange={(e) => setNewInstName(e.target.value)}
                      placeholder="Willowbrook High"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Join Code (e.g. WILLOW-26)
                    </label>
                    <input
                      type="text"
                      value={newInstCode}
                      onChange={(e) => setNewInstCode(e.target.value)}
                      placeholder="WILLOW-26"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono uppercase focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Administrator Full Name
                  </label>
                  <input
                    type="text"
                    required
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    placeholder="Dr. Samuel Vance"
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">Admin Email</label>
                    <input
                      type="email"
                      required
                      value={newAdminEmail}
                      onChange={(e) => setNewAdminEmail(e.target.value)}
                      placeholder="principal@willowbrook.edu"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#526071] mb-1">
                      Admin Password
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
                  {loading ? 'Provisioning Institute...' : 'Create Isolated Institute'}
                </button>
              </form>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs text-[#526071]">
            <span>Each institute runs in an isolated tenant namespace.</span>
            <span className="font-mono">Android Kotlin app in /android</span>
          </div>
        </section>
      </main>
    </div>
  );
};
