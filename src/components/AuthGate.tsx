import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  GraduationCap,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Users,
  WifiOff,
} from 'lucide-react';
import { signInWithPopup, signOut } from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useSystemBack } from '../hooks/useSystemBack';
import type {
  Institute,
  ParentFamilyInstituteSummary,
  SessionUser,
  UserRole,
} from '../types/school';
import campusHeroBanner from '../assets/images/campus_hero_banner_1797767946228.jpg';
import { PublicSiteFooter, PublicSiteHeader } from './PublicInfoPages';
import type { PublicPageId } from '../utils/publicPages';
import { EduNexLogo } from './EduNexLogo';
import { PWAInstallButton } from './PWAInstallButton';

export interface GoogleVerifiedProfile {
  idToken: string;
  email: string;
  displayName: string;
  autoAdvancedFromLogin?: boolean;
  existingMatch?: {
    token: string;
    user: SessionUser;
    institute: Institute;
  };
}

interface InstituteChoice {
  instituteId: string;
  name: string;
  instituteType: string;
  code: string;
  academicYear: string;
  role: UserRole;
  displayName: string;
}

interface PendingInstituteSelection {
  selectionToken: string;
  institutes: InstituteChoice[];
}

interface AuthGateProps {
  initialMode?: 'login' | 'create';
  initialRole?: UserRole;
  initialGoogleProfile?: GoogleVerifiedProfile | null;
  onClearPendingGoogleSetup?: () => void;
  onOpenEsheets?: () => void;
  onNavigatePage?: (page: PublicPageId, options?: { role?: UserRole }) => void;
  onAuthenticated: (payload: {
    token: string;
    user: SessionUser;
    institute: Institute;
    authMode?: 'firebase' | 'server';
    isSuperAdmin?: boolean;
    isOwnerSession?: boolean;
    parentFamilyInstitutes?: ParentFamilyInstituteSummary[];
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
  formula?: {
    label: string;
    pattern: string;
    parts: Array<{ part: string; sample: string }>;
    result: string;
  };
  policyNote: string;
  icon: React.FC<{ className?: string }>;
}

const ROLE_GUIDES: Record<UserRole, RoleGuide> = {
  admin: {
    id: 'admin',
    label: 'Admin',
    portalTitle: 'Principal & Administrator Portal',
    identifierLabel: 'Registered Admin Email or Phone Number',
    identifierPlaceholder: 'principal@school.edu or 03001234567',
    heroSummary:
      'Full institutional oversight: configure classes and sections, onboard teachers and students, manage fee ledgers, and run faculty payroll.',
    steps: [
      'Sign in quickly with a 6-digit Email OTP, or switch to Email / Phone & Password anytime.',
      'Co-administrators added inside Manage Campus can sign in with their registered email OTP, email, or phone number.',
      'Multiple schools linked to the same account open a campus selector right after verification.',
    ],
    policyNote:
      'Only Principals and Administrators can register a new school workspace or issue staff and student accounts.',
    icon: ShieldCheck,
  },
  teacher: {
    id: 'teacher',
    label: 'Teacher',
    portalTitle: 'Faculty & Teacher Portal',
    identifierLabel: 'Registered Faculty Email or Phone Number',
    identifierPlaceholder: 'teacher@school.edu or 03001234567',
    heroSummary:
      'Mark daily classroom attendance, assign homework, record term grades, export student report cards, and view monthly payslips.',
    steps: [
      'Enter the email address or phone number added to your faculty profile by your School Administrator.',
      'On your first sign-in, enter your temporary payroll password shown below.',
      'Immediately choose a personal password after signing in so your temporary password is retired.',
    ],
    formula: {
      label: 'First-Time Temporary Password',
      pattern: 'AmountofpayrollFirstname',
      parts: [
        { part: 'Net Pay', sample: '5630' },
        { part: 'First Name', sample: 'Elena' },
      ],
      result: '5630Elena',
    },
    policyNote:
      'Teacher accounts cannot be self-created. Contact your Principal or Admin if your phone number or email changed.',
    icon: BookOpen,
  },
  parent: {
    id: 'parent',
    label: 'Parent',
    portalTitle: 'Parent & Guardian Portal',
    identifierLabel: 'Registered Guardian Email or Phone Number',
    identifierPlaceholder: 'parent@example.com or 03001234567',
    heroSummary:
      'Follow your child’s daily attendance alerts, exam marks, homework deadlines, tuition fee invoices, and printable report cards.',
    steps: [
      'Enter the guardian email address or phone number saved on your child’s enrollment profile.',
      'For first-time access, combine your child’s numeric class, roll number, and your first name.',
      'You will be prompted right away to set a private password for all future logins.',
    ],
    formula: {
      label: 'First-Time Temporary Password',
      pattern: 'ClassRollNoParentFirstName',
      parts: [
        { part: 'Class', sample: '10' },
        { part: 'Roll No', sample: '01' },
        { part: 'Parent First Name', sample: 'Grace' },
      ],
      result: '1001Grace',
    },
    policyNote:
      'Guardian access is provisioned automatically when the school enrolls your child.',
    icon: Users,
  },
  student: {
    id: 'student',
    label: 'Student',
    portalTitle: 'Student Portal',
    identifierLabel: 'Registered Student Phone Number or Email',
    identifierPlaceholder: '03001234567 or student@school.edu',
    heroSummary:
      'Check daily attendance records, homework assignments, upcoming school notices, exam report cards, and your digital Student ID card.',
    steps: [
      'Enter the student phone number or email listed on your campus directory record.',
      'On your first login, build your temporary password from your numeric class, roll number, and first name.',
      'Replace the temporary password with your own private password as soon as you enter.',
    ],
    formula: {
      label: 'First-Time Temporary Password',
      pattern: 'ClassRollNoFirstName',
      parts: [
        { part: 'Class', sample: '10' },
        { part: 'Roll No', sample: '01' },
        { part: 'First Name', sample: 'Maya' },
      ],
      result: '1001Maya',
    },
    policyNote:
      'Student accounts cannot be self-registered. Ask your school office if you need a password reset.',
    icon: GraduationCap,
  },
};

const ADMIN_SETUP_STEPS = [
  'Create an isolated workspace for your School, Academy, College, or Coaching Center.',
  'Provide a valid email address and verify it with Google or a 6-digit Email OTP.',
  'Set your phone number and password so you can sign in with email or phone and password anytime.',
];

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

export const AuthGate: React.FC<AuthGateProps> = ({
  initialMode = 'login',
  initialRole = 'admin',
  initialGoogleProfile = null,
  onClearPendingGoogleSetup,
  onOpenEsheets,
  onNavigatePage,
  onAuthenticated,
}) => {
  const isOnline = useOnlineStatus();
  const [mode, setMode] = useState<'login' | 'create'>(
    initialGoogleProfile ? 'create' : initialMode
  );
  const [loginRole, setLoginRole] = useState<UserRole>(initialRole);
  const [adminLoginMethod, setAdminLoginMethod] = useState<'otp' | 'password'>('otp');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [googleProfile, setGoogleProfile] = useState<GoogleVerifiedProfile | null>(
    initialGoogleProfile
  );
  const [pendingSelection, setPendingSelection] = useState<PendingInstituteSelection | null>(null);
  const [selectingInstituteId, setSelectingInstituteId] = useState<string | null>(null);
  const [showMobileFormula, setShowMobileFormula] = useState(false);
  const instNameInputRef = useRef<HTMLInputElement | null>(null);

  // Admin Email OTP login state
  const [otpEmail, setOtpEmail] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [otpStage, setOtpStage] = useState<'email' | 'code'>('email');
  const [otpMaskedEmail, setOtpMaskedEmail] = useState('');
  const [otpInfoMessage, setOtpInfoMessage] = useState<string | null>(null);
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const otpCodeInputRef = useRef<HTMLInputElement | null>(null);

  // Login form state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [loginSuccessBanner, setLoginSuccessBanner] = useState<string | null>(null);

  // Forgot password state (available for both email and phone login)
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotStage, setForgotStage] = useState<'email' | 'otp' | 'reset'>('email');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotCode, setForgotCode] = useState('');
  const [forgotMaskedEmail, setForgotMaskedEmail] = useState('');
  const [forgotInfo, setForgotInfo] = useState<string | null>(null);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotCooldown, setForgotCooldown] = useState(0);
  const [forgotSending, setForgotSending] = useState(false);
  const [forgotVerifying, setForgotVerifying] = useState(false);
  const [forgotResetting, setForgotResetting] = useState(false);
  const [forgotResetToken, setForgotResetToken] = useState<string | null>(null);
  const [forgotVerifiedEmail, setForgotVerifiedEmail] = useState<string | null>(null);
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const forgotOtpInputRef = useRef<HTMLInputElement | null>(null);

  // Admin account & institute setup state
  const [instType, setInstType] = useState('School');
  const [customInstType, setCustomInstType] = useState('');
  const [newInstName, setNewInstName] = useState('');
  const [newInstCode, setNewInstCode] = useState('');
  const [newAdminName, setNewAdminName] = useState(initialGoogleProfile?.displayName || '');
  const [newAdminTitle, setNewAdminTitle] = useState('Principal');
  const [newAdminPhone, setNewAdminPhone] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState(initialGoogleProfile?.email || '');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [confirmAdminPassword, setConfirmAdminPassword] = useState('');
  const [showAdminPassword, setShowAdminPassword] = useState(false);

  // Registration Email OTP verification state (required when not Google-verified)
  const [regOtpStage, setRegOtpStage] = useState<'idle' | 'sent' | 'verified'>('idle');
  const [regOtpCode, setRegOtpCode] = useState('');
  const [regOtpCooldown, setRegOtpCooldown] = useState(0);
  const [regOtpSending, setRegOtpSending] = useState(false);
  const [regOtpVerifying, setRegOtpVerifying] = useState(false);
  const [regOtpMaskedEmail, setRegOtpMaskedEmail] = useState('');
  const [regOtpInfo, setRegOtpInfo] = useState<string | null>(null);
  const [regOtpError, setRegOtpError] = useState<string | null>(null);
  const [regEmailVerificationToken, setRegEmailVerificationToken] = useState<string | null>(null);
  const [regVerifiedEmail, setRegVerifiedEmail] = useState<string | null>(null);
  const [regDuplicateConflict, setRegDuplicateConflict] = useState<'email' | 'phone' | null>(null);
  const regOtpInputRef = useRef<HTMLInputElement | null>(null);

  const activeGuide = ROLE_GUIDES[loginRole];
  const ActiveRoleIcon = activeGuide.icon;

  // Hydrate verified Google profile restored from active Firebase session without re-authorizing
  useEffect(() => {
    if (!initialGoogleProfile) return;
    setGoogleProfile((prev) => prev || initialGoogleProfile);
    setNewAdminEmail((prev) => prev || initialGoogleProfile.email);
    setNewAdminName((prev) => (prev.trim() ? prev : initialGoogleProfile.displayName || ''));
    setMode('create');
    setError(null);
  }, [initialGoogleProfile]);

  useEffect(() => {
    if (mode === 'create' && googleProfile?.autoAdvancedFromLogin && !newInstName.trim()) {
      const timer = window.setTimeout(() => {
        instNameInputRef.current?.focus();
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [mode, googleProfile?.autoAdvancedFromLogin, newInstName]);

  useEffect(() => {
    if (!initialGoogleProfile) {
      setMode(initialMode);
    }
  }, [initialMode, initialGoogleProfile]);

  useEffect(() => {
    setLoginRole(initialRole);
  }, [initialRole]);

  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = window.setTimeout(() => setOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [otpCooldown]);

  useEffect(() => {
    if (otpStage === 'code' && adminLoginMethod === 'otp' && loginRole === 'admin') {
      const timer = window.setTimeout(() => otpCodeInputRef.current?.focus(), 80);
      return () => window.clearTimeout(timer);
    }
  }, [otpStage, adminLoginMethod, loginRole]);

  useEffect(() => {
    if (regOtpCooldown <= 0) return;
    const timer = window.setTimeout(() => setRegOtpCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [regOtpCooldown]);

  useEffect(() => {
    if (regOtpStage === 'sent' && mode === 'create' && !googleProfile) {
      const timer = window.setTimeout(() => regOtpInputRef.current?.focus(), 80);
      return () => window.clearTimeout(timer);
    }
  }, [regOtpStage, mode, googleProfile]);

  useEffect(() => {
    if (forgotCooldown <= 0) return;
    const timer = window.setTimeout(() => setForgotCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [forgotCooldown]);

  useEffect(() => {
    if (forgotOpen && forgotStage === 'otp' && mode === 'login') {
      const timer = window.setTimeout(() => forgotOtpInputRef.current?.focus(), 80);
      return () => window.clearTimeout(timer);
    }
  }, [forgotOpen, forgotStage, mode]);

  const closeForgotPassword = () => {
    setForgotOpen(false);
    setForgotStage('email');
    setForgotCode('');
    setForgotMaskedEmail('');
    setForgotInfo(null);
    setForgotError(null);
    setForgotResetToken(null);
    setForgotVerifiedEmail(null);
    setForgotNewPassword('');
    setForgotConfirmPassword('');
  };

  const openForgotPassword = (targetRole: UserRole = loginRole, prefillEmailOrIdentifier = '') => {
    const cleaned = prefillEmailOrIdentifier.trim();
    const initialEmail = cleaned.includes('@') ? cleaned.toLowerCase() : '';
    setMode('login');
    setLoginRole(targetRole);
    setPendingSelection(null);
    setError(null);
    setLoginSuccessBanner(null);
    setForgotOpen(true);
    setForgotStage('email');
    setForgotEmail(initialEmail);
    setForgotCode('');
    setForgotMaskedEmail('');
    setForgotInfo(null);
    setForgotError(null);
    setForgotResetToken(null);
    setForgotVerifiedEmail(null);
    setForgotNewPassword('');
    setForgotConfirmPassword('');
    if (onNavigatePage) {
      onNavigatePage('login', { role: targetRole });
    }
  };

  const jumpToLoginFromConflict = (opts: {
    prefillValue?: string;
    openForgot?: boolean;
  }) => {
    const cleaned = (opts.prefillValue || '').trim();
    handleResetRegistrationEmailVerification();
    setError(null);
    if (opts.openForgot) {
      openForgotPassword('admin', cleaned);
      return;
    }
    setMode('login');
    setLoginRole('admin');
    setAdminLoginMethod('password');
    setPendingSelection(null);
    setForgotOpen(false);
    if (cleaned) setIdentifier(cleaned);
    setPassword('');
    if (onNavigatePage) {
      onNavigatePage('login', { role: 'admin' });
    }
  };

  const switchMode = (nextMode: 'login' | 'create') => {
    setMode(nextMode);
    setPendingSelection(null);
    setError(null);
    setLoginSuccessBanner(null);
    if (nextMode !== 'login') {
      closeForgotPassword();
    }
    if (onNavigatePage) {
      onNavigatePage(nextMode);
    }
  };

  useSystemBack(Boolean(pendingSelection), () => setPendingSelection(null), 60);
  useSystemBack(showMobileFormula, () => setShowMobileFormula(false), 55);
  useSystemBack(
    mode === 'login' && !pendingSelection && forgotOpen,
    () => closeForgotPassword(),
    50
  );
  useSystemBack(
    mode === 'login' &&
      !pendingSelection &&
      !forgotOpen &&
      loginRole === 'admin' &&
      adminLoginMethod === 'otp' &&
      otpStage === 'code',
    () => {
      setOtpStage('email');
      setOtpCode('');
      setError(null);
      setOtpInfoMessage(null);
    },
    45
  );
  useSystemBack(
    mode === 'create' && !pendingSelection && !showMobileFormula,
    () => switchMode('login'),
    20
  );

  const selectRole = (role: UserRole) => {
    setLoginRole(role);
    setPendingSelection(null);
    setShowMobileFormula(false);
    setError(null);
    setLoginSuccessBanner(null);
    setOtpInfoMessage(null);
    closeForgotPassword();
  };

  const handleSendAdminOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = otpEmail.trim().toLowerCase();
    if (!cleaned || !cleaned.includes('@')) {
      setError('Please enter a valid administrator email address.');
      return;
    }
    setError(null);
    setOtpInfoMessage(null);
    setOtpSending(true);
    try {
      const res = await fetch('/api/auth/admin-otp/send', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleaned }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0) {
          setOtpCooldown(data.retryAfterSeconds);
        }
        throw new Error(data.error || 'Could not send verification code.');
      }
      setOtpMaskedEmail(data.maskedEmail || cleaned);
      setOtpInfoMessage(
        data.message ||
          'If an administrator account is registered with this email, a 6-digit verification code has been sent.'
      );
      setOtpCooldown(typeof data.cooldownSeconds === 'number' ? data.cooldownSeconds : 45);
      setOtpCode('');
      setOtpStage('code');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyAdminOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedEmail = otpEmail.trim().toLowerCase();
    const cleanedCode = otpCode.replace(/\D/g, '').slice(0, 6);
    if (!cleanedEmail || cleanedCode.length !== 6) {
      setError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setError(null);
    setOtpVerifying(true);
    try {
      const res = await fetch('/api/auth/admin-otp/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanedEmail, code: cleanedCode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Invalid or expired verification code.');
      }
      if (data.requiresInstituteSelection && data.selectionToken && Array.isArray(data.institutes)) {
        setPendingSelection({
          selectionToken: data.selectionToken,
          institutes: data.institutes,
        });
        return;
      }
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setOtpVerifying(false);
    }
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = identifier.trim();
    const isEmailInput = cleaned.includes('@');
    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned.toLowerCase());
    const phoneDigits = cleaned.replace(/\D/g, '');
    if (!cleaned || (isEmailInput ? !validEmail : !phoneDigits)) {
      setError('Please enter a valid registered email address or phone number.');
      return;
    }
    setError(null);
    setLoginSuccessBanner(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identifier: cleaned,
          password,
          role: loginRole,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Invalid credentials');
      if (data.requiresInstituteSelection && data.selectionToken && Array.isArray(data.institutes)) {
        setPendingSelection({
          selectionToken: data.selectionToken,
          institutes: data.institutes,
        });
        return;
      }
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleSendForgotOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = forgotEmail.trim().toLowerCase();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) {
      setForgotError('Please enter a valid registered email address.');
      return;
    }
    setForgotError(null);
    setForgotInfo(null);
    setForgotSending(true);
    try {
      const res = await fetch('/api/auth/forgot-password/send', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleaned, role: loginRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0) {
          setForgotCooldown(data.retryAfterSeconds);
        }
        throw new Error(data.error || 'Could not send password reset code.');
      }
      setForgotMaskedEmail(data.maskedEmail || cleaned);
      setForgotInfo(
        data.message || `A 6-digit password reset code has been sent to ${data.maskedEmail || cleaned}.`
      );
      setForgotCooldown(typeof data.cooldownSeconds === 'number' ? data.cooldownSeconds : 45);
      setForgotCode('');
      setForgotStage('otp');
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Failed to send reset OTP.');
    } finally {
      setForgotSending(false);
    }
  };

  const handleVerifyForgotOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedEmail = forgotEmail.trim().toLowerCase();
    const cleanedCode = forgotCode.replace(/\D/g, '').slice(0, 6);
    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanedEmail)) {
      setForgotError('Please enter a valid email address.');
      return;
    }
    if (cleanedCode.length !== 6) {
      setForgotError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setForgotError(null);
    setForgotVerifying(true);
    try {
      const res = await fetch('/api/auth/forgot-password/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: cleanedEmail, code: cleanedCode, role: loginRole }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.resetToken) {
        throw new Error(data.error || 'Invalid or expired verification code.');
      }
      setForgotResetToken(data.resetToken);
      setForgotVerifiedEmail(data.verifiedEmail || cleanedEmail);
      setForgotStage('reset');
      setForgotCode('');
      setForgotInfo(null);
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setForgotVerifying(false);
    }
  };

  const handleCompleteForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedEmail = (forgotVerifiedEmail || forgotEmail).trim().toLowerCase();
    if (!forgotResetToken || !cleanedEmail) {
      setForgotError('Verification expired. Please request a new OTP.');
      setForgotStage('email');
      return;
    }
    if (forgotNewPassword.trim().length < 6) {
      setForgotError('New password must be at least 6 characters long.');
      return;
    }
    if (forgotNewPassword !== forgotConfirmPassword) {
      setForgotError('Passwords do not match.');
      return;
    }
    setForgotError(null);
    setForgotResetting(true);
    try {
      const res = await fetch('/api/auth/forgot-password/reset', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanedEmail,
          resetToken: forgotResetToken,
          newPassword: forgotNewPassword,
          role: loginRole,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'RESET_VERIFICATION_REQUIRED') {
          setForgotStage('email');
          setForgotResetToken(null);
        }
        throw new Error(data.error || 'Could not reset password.');
      }
      const targetEmail = cleanedEmail;
      closeForgotPassword();
      if (loginRole === 'admin') {
        setAdminLoginMethod('password');
      }
      setIdentifier(targetEmail);
      setPassword('');
      setLoginSuccessBanner(
        data.message || 'Password reset successfully. Sign in with your new password.'
      );
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Password reset failed.');
    } finally {
      setForgotResetting(false);
    }
  };

  const handleSelectInstitute = async (instituteId: string) => {
    if (!pendingSelection) return;
    setError(null);
    setSelectingInstituteId(instituteId);
    try {
      const res = await fetch('/api/auth/select-institute', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          selectionToken: pendingSelection.selectionToken,
          instituteId,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not open selected campus');
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Campus selection failed');
      setPendingSelection(null);
    } finally {
      setSelectingInstituteId(null);
    }
  };

  const handleClearGoogleProfile = async () => {
    setGoogleProfile(null);
    setNewAdminEmail('');
    onClearPendingGoogleSetup?.();
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }
  };

  const handleFirebaseGoogleAdmin = async (
    intent: 'login' | 'create',
    options?: { forcePopup?: boolean }
  ) => {
    setError(null);
    setGoogleLoading(true);
    try {
      const verifyWithServer = async (idToken: string) => {
        const res = await fetch('/api/auth/firebase-google', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken }),
        });
        const data = await res.json().catch(() => ({}));
        return { res, data };
      };

      let fbUser = options?.forcePopup ? null : auth.currentUser;
      let idToken = '';
      let res: Response | null = null;
      let data: Record<string, any> = {};

      // Reuse existing verified Google session without forcing a second OAuth popup
      if (fbUser && fbUser.email) {
        try {
          idToken = await fbUser.getIdToken(false);
          const attempt = await verifyWithServer(idToken);
          if (attempt.res.ok) {
            res = attempt.res;
            data = attempt.data;
          } else if (attempt.res.status === 401) {
            idToken = await fbUser.getIdToken(true);
            const retryAttempt = await verifyWithServer(idToken);
            if (retryAttempt.res.ok) {
              res = retryAttempt.res;
              data = retryAttempt.data;
            }
          }
        } catch {
          // Fall through to interactive Google sign-in popup if silent reuse fails
        }
      }

      if (!res || !fbUser) {
        const cred = await signInWithPopup(auth, googleProvider);
        fbUser = cred.user;
        idToken = await cred.user.getIdToken();
        const freshAttempt = await verifyWithServer(idToken);
        res = freshAttempt.res;
        data = freshAttempt.data;
      }

      if (!res.ok) {
        throw new Error(
          data.error ||
            (res.status >= 500
              ? `Server is temporarily unavailable (HTTP ${res.status}). Please try again shortly.`
              : 'Unable to verify Google account.')
        );
      }

      if (data.matched && intent === 'login') {
        onClearPendingGoogleSetup?.();
        if (data.requiresInstituteSelection && data.selectionToken && Array.isArray(data.institutes)) {
          setPendingSelection({
            selectionToken: data.selectionToken,
            institutes: data.institutes,
          });
          return;
        }
        onAuthenticated({
          token: data.token,
          user: data.user,
          institute: data.institute,
          authMode: 'server',
          isSuperAdmin: Boolean(data.isSuperAdmin),
          isOwnerSession: Boolean(data.isOwnerSession),
        });
        return;
      }

      const verifiedEmail =
        data.matched && !data.requiresInstituteSelection
          ? data.user.email
          : data.googleProfile?.email || fbUser.email || '';
      const verifiedName =
        data.matched && !data.requiresInstituteSelection
          ? data.user.displayName
          : data.googleProfile?.displayName || fbUser.displayName || '';

      setGoogleProfile({
        idToken,
        email: verifiedEmail,
        displayName: verifiedName,
        autoAdvancedFromLogin: intent === 'login' && !data.matched,
        existingMatch:
          data.matched && !data.requiresInstituteSelection
            ? { token: data.token, user: data.user, institute: data.institute }
            : undefined,
      });
      setNewAdminEmail(verifiedEmail);
      if (!newAdminName.trim() && verifiedName) {
        setNewAdminName(verifiedName);
      }
      setError(null);
      setMode('create');
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      const rawMessage = err instanceof Error ? err.message : '';
      if (code === 'auth/configuration-not-found' || rawMessage.includes('configuration-not-found')) {
        setError(
          'Google sign-in is not configured for this domain yet. Sign in or register directly with Phone & Password below.'
        );
      } else if (code === 'auth/operation-not-allowed') {
        setError(
          'Google sign-in is currently unavailable. Please sign in using Phone & Password below.'
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setError('Google sign-in popup was closed before completing verification.');
      } else if (code === 'auth/popup-blocked') {
        setError('Browser blocked the Google sign-in popup. Allow popups for this site and try again.');
      } else if (code === 'auth/unauthorized-domain') {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
        setError(
          `Google sign-in is not enabled for "${host}". Use Phone & Password below.`
        );
      } else {
        setError(rawMessage || 'Google sign-in failed.');
      }
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleResetRegistrationEmailVerification = () => {
    setRegOtpStage('idle');
    setRegOtpCode('');
    setRegOtpMaskedEmail('');
    setRegOtpInfo(null);
    setRegOtpError(null);
    setRegEmailVerificationToken(null);
    setRegVerifiedEmail(null);
    setRegDuplicateConflict(null);
  };

  const handleSendRegistrationOtp = async () => {
    const cleaned = newAdminEmail.trim().toLowerCase();
    if (!cleaned || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned)) {
      setRegOtpError('Enter a valid email address before requesting a verification code.');
      return;
    }
    setRegOtpError(null);
    setRegOtpInfo(null);
    setRegDuplicateConflict(null);
    setError(null);
    setRegOtpSending(true);
    try {
      const res = await fetch('/api/auth/register-otp/send', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleaned,
          adminName: newAdminName.trim() || undefined,
          instituteName: newInstName.trim() || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0) {
          setRegOtpCooldown(data.retryAfterSeconds);
        }
        throw new Error(data.error || 'Could not send verification code to your email.');
      }
      setNewAdminEmail(cleaned);
      setRegOtpMaskedEmail(data.maskedEmail || cleaned);
      setRegOtpInfo(
        data.message || `A 6-digit verification code has been sent to ${data.maskedEmail || cleaned}.`
      );
      setRegOtpCooldown(typeof data.cooldownSeconds === 'number' ? data.cooldownSeconds : 45);
      setRegOtpCode('');
      setRegOtpStage('sent');
    } catch (err) {
      setRegOtpError(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      setRegOtpSending(false);
    }
  };

  const handleVerifyRegistrationOtp = async () => {
    const cleanedEmail = newAdminEmail.trim().toLowerCase();
    const cleanedCode = regOtpCode.replace(/\D/g, '').slice(0, 6);
    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanedEmail)) {
      setRegOtpError('Enter a valid email address.');
      return;
    }
    if (cleanedCode.length !== 6) {
      setRegOtpError('Enter the 6-digit verification code sent to your email.');
      return;
    }
    setRegOtpError(null);
    setRegDuplicateConflict(null);
    setError(null);
    setRegOtpVerifying(true);
    try {
      const res = await fetch('/api/auth/register-otp/verify', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanedEmail,
          code: cleanedCode,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.emailVerificationToken) {
        if (data.code === 'EMAIL_ALREADY_EXISTS' || data.emailExists) {
          setRegDuplicateConflict('email');
          setRegOtpInfo(null);
          setRegOtpCode('');
        }
        throw new Error(data.error || 'Invalid or expired verification code.');
      }
      setRegEmailVerificationToken(data.emailVerificationToken);
      setRegVerifiedEmail(data.verifiedEmail || cleanedEmail);
      setRegOtpStage('verified');
      setRegOtpCode('');
      setRegOtpInfo(null);
    } catch (err) {
      setRegOtpError(err instanceof Error ? err.message : 'Could not verify code.');
    } finally {
      setRegOtpVerifying(false);
    }
  };

  const isRegEmailOtpVerified = Boolean(
    !googleProfile &&
      regOtpStage === 'verified' &&
      regEmailVerificationToken &&
      regVerifiedEmail &&
      regVerifiedEmail === newAdminEmail.trim().toLowerCase()
  );
  const isRegEmailLocked = Boolean(
    googleProfile || regOtpSending || regOtpStage === 'sent' || regOtpStage === 'verified'
  );
  const isRegEmailVerified = Boolean(googleProfile || isRegEmailOtpVerified);

  const handleCreateInstitute = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRegDuplicateConflict(null);

    const cleanedEmail = googleProfile ? googleProfile.email : newAdminEmail.trim().toLowerCase();
    if (!cleanedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanedEmail)) {
      setError('A valid email address is required to create a campus account.');
      return;
    }

    if (!isRegEmailVerified) {
      setError(
        'Please verify your email address first — click "Send OTP" to verify with a 6-digit code, or click "Verify Email with Google".'
      );
      return;
    }

    if (newAdminPassword !== confirmAdminPassword) {
      setError('Passwords do not match. Confirm the exact password for your admin account.');
      return;
    }

    setLoading(true);
    const resolvedType = instType === 'Other' ? customInstType.trim() || 'Institute' : instType;
    try {
      const submitRegistration = async (firebaseIdToken?: string) => {
        const res = await fetch('/api/auth/register-institute', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instituteName: newInstName.trim(),
            instituteType: resolvedType,
            instituteCode: newInstCode.trim(),
            adminName: newAdminName.trim(),
            adminTitle: newAdminTitle.trim(),
            phone: newAdminPhone.trim(),
            email: cleanedEmail,
            password: newAdminPassword,
            firebaseIdToken,
            ...(!googleProfile && regEmailVerificationToken
              ? { emailVerificationToken: regEmailVerificationToken }
              : {}),
          }),
        });
        const data = await res.json().catch(() => ({}));
        return { res, data };
      };

      // Refresh token silently from active Firebase session so users never have to re-authorize
      let activeIdToken = googleProfile?.idToken;
      if (googleProfile && auth.currentUser) {
        try {
          activeIdToken = await auth.currentUser.getIdToken(false);
        } catch {
          // Keep existing verified token if SDK refresh fails
        }
      }

      let { res, data } = await submitRegistration(activeIdToken);

      if (res.status === 401 && googleProfile && auth.currentUser) {
        try {
          const refreshedToken = await auth.currentUser.getIdToken(true);
          if (refreshedToken) {
            setGoogleProfile((prev) => (prev ? { ...prev, idToken: refreshedToken } : prev));
            ({ res, data } = await submitRegistration(refreshedToken));
          }
        } catch {
          // Fall through to normal error handling
        }
      }

      if (!res.ok) {
        if (data.code === 'EMAIL_VERIFICATION_REQUIRED') {
          handleResetRegistrationEmailVerification();
        } else if (data.code === 'EMAIL_ALREADY_EXISTS') {
          setRegDuplicateConflict('email');
        } else if (data.code === 'PHONE_ALREADY_EXISTS') {
          setRegDuplicateConflict('phone');
        }
        throw new Error(data.error || 'Could not create institute');
      }
      handleResetRegistrationEmailVerification();
      onClearPendingGoogleSetup?.();
      onAuthenticated({ ...data, authMode: 'server' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin setup failed');
    } finally {
      setLoading(false);
    }
  };

  const passwordsMatch =
    confirmAdminPassword.length > 0 && newAdminPassword === confirmAdminPassword;
  const passwordLengthOk = newAdminPassword.length >= 6;

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col">
      {onNavigatePage ? (
        <PublicSiteHeader
          activePage={mode}
          onNavigate={(page) => onNavigatePage(page)}
          onOpenEsheets={onOpenEsheets}
          isOnline={isOnline}
        />
      ) : (
        <header className="sticky top-0 z-30 border-b border-[#E5DFD3] bg-white/95 backdrop-blur-md">
          <div className="max-w-[1280px] mx-auto px-3 sm:px-6 lg:px-10 h-16 flex items-center justify-between gap-3 sm:gap-6">
            <EduNexLogo size="sm" wordmarkClassName="text-lg text-[#1E293B]" />

            <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-[#526071]">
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
                Create Admin Account
              </button>
              {onOpenEsheets && (
                <button
                  type="button"
                  onClick={onOpenEsheets}
                  className="whitespace-nowrap shrink-0 py-1 border-b-2 border-transparent hover:text-[#1E293B] transition-colors cursor-pointer"
                >
                  E-Sheets
                </button>
              )}
            </nav>

            <div className="flex items-center gap-2 shrink-0">
              {!isOnline && (
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 whitespace-nowrap shrink-0">
                  <WifiOff className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Offline</span>
                </span>
              )}
              <div className="hidden sm:block">
                <PWAInstallButton compact />
              </div>
              <div className="sm:hidden">
                <PWAInstallButton iconOnly />
              </div>
            </div>
          </div>
        </header>
      )}

      {/* Main Split Workspace (Desktop 12-Col Balanced Height) */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Panel: Architectural Campus Visual + Contextual Role / Onboarding Guide */}
        <aside className="lg:col-span-5 order-2 lg:order-1 rounded-2xl overflow-hidden border border-[#E5DFD3] bg-[#142E22] text-[#FAF8F4] flex flex-col">
          {/* Campus Photo Header */}
          <div className="relative h-48 sm:h-56 lg:h-64 shrink-0 bg-slate-900">
            <img
              src={campusHeroBanner}
              alt="Sunlit school campus courtyard"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#142E22] via-[#142E22]/75 to-[#142E22]/20" />
            <div className="absolute inset-x-0 bottom-0 p-6 pb-4">
              <p className="text-xs font-semibold text-[#F0CFA0]">
                {mode === 'create'
                  ? 'Institution Onboarding · Principals & Administrators'
                  : `${activeGuide.label} Access Guide · Role-Scoped Security`}
              </p>
              <h1 className="mt-1.5 font-display text-2xl sm:text-3xl font-semibold leading-tight text-balance text-[#FAF8F4]">
                {mode === 'create'
                  ? 'Launch your school or academy workspace.'
                  : activeGuide.portalTitle}
              </h1>
            </div>
          </div>

          {/* Contextual Guide Body (Seamless Dark Forest Surface, No Nested Cards) */}
          <div
            key={`aside-${mode}-${mode === 'login' ? loginRole : 'create'}`}
            className="p-6 sm:p-8 pt-4 flex-1 flex flex-col justify-between gap-6 animate-subview-enter"
          >
            <div className="space-y-5">
              <p className="text-sm text-slate-200 leading-relaxed">
                {mode === 'create'
                  ? 'Provision an isolated campus workspace with classes, attendance tracking, automated PDF report cards, fees, and payroll.'
                  : activeGuide.heroSummary}
              </p>

              {/* Step-by-Step Instructions */}
              <div className="border-t border-white/15 pt-4 space-y-2.5">
                <p className="text-xs font-semibold text-[#D4A373]">
                  {mode === 'create' ? 'Setup Checklist' : 'Quick Access'}
                </p>
                <ol className="space-y-2 text-xs sm:text-[13px] text-slate-200 leading-relaxed">
                  {(mode === 'create' ? ADMIN_SETUP_STEPS : activeGuide.steps).map((step, idx) => (
                    <li key={step} className="flex items-start gap-2.5">
                      <span className="font-mono tabular-nums text-[#D4A373] font-semibold shrink-0 pt-0.5">
                        0{idx + 1}.
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              {/* Temporary Password Formula Breakdown (Shown Exclusively for Teacher, Parent, Student) */}
              {mode === 'login' && activeGuide.formula && (
                <div className="border-t border-white/15 pt-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#D4A373]">
                      {activeGuide.formula.label}
                    </span>
                    <span className="font-mono text-xs text-white font-semibold">
                      {activeGuide.formula.pattern}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                    {activeGuide.formula.parts.map((item) => (
                      <div key={item.part} className="border-t border-white/15 pt-2">
                        <div className="text-slate-300 text-[11px]">{item.part}</div>
                        <div className="font-mono text-white font-semibold mt-0.5">
                          {item.sample}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between text-xs pt-1 text-slate-200">
                    <span>Example first password</span>
                    <span className="font-mono font-semibold text-[#D4A373]">
                      {activeGuide.formula.result}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-white/15 text-xs text-slate-300 leading-relaxed">
              {mode === 'create'
                ? 'Staff, parents, and students are added by an Admin inside Manage Campus.'
                : activeGuide.policyNote}
            </div>
          </div>
        </aside>

        {/* Right Panel: Focused Sign-In or Admin Registration Form */}
        <section className="lg:col-span-7 order-1 lg:order-2 bg-white rounded-2xl border border-[#E5DFD3] p-6 sm:p-8 lg:p-10 flex flex-col justify-between">
          <div>
            {/* Mobile-Only Mode Switcher (Desktop uses Top Bar Nav) */}
            <div className="md:hidden grid grid-cols-2 gap-1 p-1 bg-[#F3EFE6] rounded-xl mb-6">
              <button
                type="button"
                onClick={() => switchMode('login')}
                className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[42px] ${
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
                className={`py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[42px] ${
                  mode === 'create'
                    ? 'bg-white text-[#1B4332] shadow-sm'
                    : 'text-[#526071] hover:text-[#1E293B]'
                }`}
              >
                Create Admin Account
              </button>
            </div>

            {/* ==================== PORTAL SIGN IN VIEW ==================== */}
            {mode === 'login' && pendingSelection && (
              <div key="campus-selection" className="space-y-6 animate-view-enter">
                <div className="border-b border-[#E5DFD3] pb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-[#1B4332]">
                      Multiple Campuses Linked
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
                      Choose Your School / Academy
                    </h2>
                    <p className="mt-1 text-xs text-[#526071]">
                      Your {activeGuide.label.toLowerCase()} account is registered across multiple institutions. Select which workspace to open.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setPendingSelection(null);
                      setError(null);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526071] hover:text-[#1E293B] whitespace-nowrap"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign In</span>
                  </button>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in"
                  >
                    {error}
                  </div>
                )}

                <div className="divide-y divide-[#E5DFD3] border-t border-b border-[#E5DFD3]">
                  {pendingSelection.institutes.map((inst) => {
                    const isOpening = selectingInstituteId === inst.instituteId;
                    return (
                      <button
                        key={inst.instituteId}
                        type="button"
                        disabled={Boolean(selectingInstituteId)}
                        onClick={() => handleSelectInstitute(inst.instituteId)}
                        className="w-full py-4 px-2 flex items-center justify-between gap-4 text-left hover:bg-[#FAF8F4] transition-colors disabled:opacity-60"
                      >
                        <div className="flex items-start gap-3.5 min-w-0">
                          <Building2 className="w-5 h-5 text-[#1B4332] shrink-0 mt-0.5" />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#1E293B] truncate">
                              {inst.name}
                            </p>
                            <p className="text-xs text-[#526071] mt-0.5 flex flex-wrap items-center gap-x-2">
                              <span>{inst.instituteType}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{inst.code}</span>
                            </p>
                            <p className="text-xs text-[#526071] mt-1">
                              Signed in as <span className="font-medium text-[#1E293B]">{inst.displayName}</span>
                            </p>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B4332] whitespace-nowrap shrink-0">
                          <span>{isOpening ? 'Opening...' : 'Open'}</span>
                          <ArrowRight className="w-4 h-4" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {mode === 'login' && !pendingSelection && (
              <div key="auth-login-view" className="space-y-6 animate-view-enter">
                {/* 4-Role Selector */}
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 mb-2">
                    <span className="text-xs font-semibold text-[#526071] whitespace-nowrap">
                      Select Your Portal Role
                    </span>
                    {loginRole === 'admin' && (
                      <button
                        type="button"
                        onClick={() => switchMode('create')}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                      >
                        <span>New school? Set up as Admin</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <div
                    role="tablist"
                    aria-label="Portal roles"
                    className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 bg-[#F3EFE6] rounded-xl"
                  >
                    {ROLE_ORDER.map((roleKey) => {
                      const guide = ROLE_GUIDES[roleKey];
                      const Icon = guide.icon;
                      const isActive = loginRole === roleKey;
                      return (
                        <button
                          key={roleKey}
                          role="tab"
                          aria-selected={isActive}
                          type="button"
                          onClick={() => selectRole(roleKey)}
                          className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[42px] ${
                            isActive
                              ? 'bg-[#1B4332] text-[#FAF8F4]'
                              : 'text-[#526071] hover:text-[#1E293B] hover:bg-white/70'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{guide.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Role Context Header */}
                <div
                  key={`role-header-${loginRole}`}
                  className="flex items-start justify-between gap-4 border-b border-[#E5DFD3] pb-4 animate-subview-enter"
                >
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-semibold text-[#1E293B] flex items-start gap-2.5 leading-snug">
                      <ActiveRoleIcon className="w-5 h-5 text-[#1B4332] shrink-0 mt-1" />
                      <span>{activeGuide.portalTitle}</span>
                    </h2>
                    <p className="text-xs text-[#526071]">
                      {activeGuide.formula
                        ? `First login temporary password: ${activeGuide.formula.pattern} (example: ${activeGuide.formula.result})`
                        : loginRole === 'admin' && adminLoginMethod === 'otp'
                        ? 'Enter your registered admin email to receive a one-time 6-digit code from verify@edunex.pk.'
                        : 'Sign in using your registered email or phone number and password.'}
                    </p>
                  </div>
                </div>

                {/* Admin Sign-In Method Toggle (Starts on Email OTP) */}
                {loginRole === 'admin' && !forgotOpen && (
                  <div
                    role="tablist"
                    aria-label="Administrator sign-in method"
                    className="grid grid-cols-2 gap-1 p-1 bg-[#F3EFE6] rounded-xl"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adminLoginMethod === 'otp'}
                      onClick={() => {
                        setAdminLoginMethod('otp');
                        setError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors min-h-[40px] ${
                        adminLoginMethod === 'otp'
                          ? 'bg-white text-[#1B4332] shadow-sm'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      <Mail className="w-3.5 h-3.5 shrink-0" />
                      <span>Email OTP</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adminLoginMethod === 'password'}
                      onClick={() => {
                        setAdminLoginMethod('password');
                        setError(null);
                      }}
                      className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg text-xs font-semibold transition-colors min-h-[40px] ${
                        adminLoginMethod === 'password'
                          ? 'bg-white text-[#1B4332] shadow-sm'
                          : 'text-[#526071] hover:text-[#1E293B]'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5 shrink-0" />
                      <span>Email / Phone &amp; Password</span>
                    </button>
                  </div>
                )}

                {activeGuide.formula && (
                  <div
                    key={`mobile-formula-${loginRole}`}
                    className="lg:hidden rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-xs animate-subview-enter"
                  >
                    <button
                      type="button"
                      onClick={() => setShowMobileFormula((v) => !v)}
                      className="w-full flex items-center justify-between gap-2 font-semibold text-[#1B4332]"
                    >
                      <span>First-time temporary password format</span>
                      <span className="font-mono text-[11px] text-[#526071]">
                        {showMobileFormula ? 'Hide' : activeGuide.formula.result}
                      </span>
                    </button>
                    {showMobileFormula && (
                      <div className="mt-2.5 pt-2.5 border-t border-[#E5DFD3] space-y-2 text-[#526071] animate-slide-down">
                        <div className="font-mono text-[#1E293B] font-semibold">
                          {activeGuide.formula.pattern}
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          {activeGuide.formula.parts.map((item) => (
                            <span key={item.part}>
                              {item.part}:{' '}
                              <strong className="font-mono text-[#1E293B]">{item.sample}</strong>
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Forgot Password Inline Flow (works for both Email & Phone users via registered Email OTP) */}
                {forgotOpen ? (
                  <div className="rounded-2xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-4 sm:p-5 space-y-4 animate-subview-enter">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DFD3] pb-3">
                      <div>
                        <p className="text-xs font-semibold text-[#1B4332]">
                          {activeGuide.label} Account Recovery
                        </p>
                        <h3 className="text-base font-semibold text-[#1E293B]">
                          Reset Password via Email OTP
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={closeForgotPassword}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#526071] hover:text-[#1E293B] whitespace-nowrap"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        <span>Back to Sign In</span>
                      </button>
                    </div>

                    {forgotStage === 'email' && (
                      <form onSubmit={handleSendForgotOtp} className="space-y-4">
                        <div>
                          <label
                            htmlFor="forgot-email"
                            className="block text-xs font-semibold text-[#526071] mb-1.5"
                          >
                            Registered Email Address
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="forgot-email"
                              type="email"
                              required
                              autoComplete="email"
                              disabled={forgotSending}
                              value={forgotEmail}
                              onChange={(e) => setForgotEmail(e.target.value)}
                              placeholder="name@school.edu"
                              className="w-full rounded-xl border border-[#E5DFD3] bg-white pl-10 pr-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[44px] disabled:bg-[#F3EFE6] disabled:text-[#526071] disabled:cursor-not-allowed"
                            />
                          </div>
                          <p className="mt-1.5 text-[11px] text-[#526071]">
                            Whether you sign in with email or phone, enter the email registered on your {activeGuide.label.toLowerCase()} account to verify and reset your password.
                          </p>
                        </div>

                        {forgotError && (
                          <div
                            role="alert"
                            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in"
                          >
                            {forgotError}
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={forgotSending || !isOnline}
                          className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[46px] disabled:opacity-60"
                        >
                          {forgotSending ? 'Checking Email & Sending OTP...' : 'Send Reset OTP'}
                        </button>
                      </form>
                    )}

                    {forgotStage === 'otp' && (
                      <form onSubmit={handleVerifyForgotOtp} className="space-y-4">
                        <div>
                          <label
                            htmlFor="forgot-email-locked"
                            className="block text-xs font-semibold text-[#526071] mb-1.5"
                          >
                            Registered Email Address
                          </label>
                          <div className="relative">
                            <Mail className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="forgot-email-locked"
                              type="email"
                              disabled
                              readOnly
                              value={forgotEmail}
                              className="w-full rounded-xl border border-[#E5DFD3] bg-[#F3EFE6] text-[#526071] cursor-not-allowed pl-10 pr-3.5 py-2.5 text-sm min-h-[42px]"
                            />
                          </div>
                        </div>

                        {forgotInfo && (
                          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 leading-relaxed flex items-start gap-2.5">
                            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                            <div>
                              <p className="font-medium">{forgotInfo}</p>
                              {forgotMaskedEmail && (
                                <p className="mt-0.5 text-emerald-800">
                                  Check <span className="font-mono font-semibold">{forgotMaskedEmail}</span> for a code from <span className="font-mono font-semibold">verify@edunex.pk</span>.
                                </p>
                              )}
                            </div>
                          </div>
                        )}

                        <div>
                          <label
                            htmlFor="forgot-otp-code"
                            className="block text-xs font-semibold text-[#526071] mb-1.5"
                          >
                            6-Digit Verification Code
                          </label>
                          <input
                            ref={forgotOtpInputRef}
                            id="forgot-otp-code"
                            type="text"
                            inputMode="numeric"
                            pattern="[0-9]*"
                            maxLength={6}
                            required
                            autoComplete="one-time-code"
                            value={forgotCode}
                            onChange={(e) => setForgotCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="000000"
                            className="w-full rounded-xl border border-[#E5DFD3] bg-white px-4 py-3 text-center text-2xl font-mono font-semibold tracking-[0.35em] text-[#1B4332] focus:outline-none focus:border-[#1B4332] min-h-[52px]"
                          />
                        </div>

                        {forgotError && (
                          <div
                            role="alert"
                            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in"
                          >
                            {forgotError}
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={forgotVerifying || forgotCode.length !== 6 || !isOnline}
                          className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[46px] disabled:opacity-60"
                        >
                          {forgotVerifying ? 'Verifying OTP...' : 'Verify OTP'}
                        </button>

                        <div className="flex items-center justify-between text-xs text-[#526071] pt-1">
                          <span>Didn&apos;t receive the code?</span>
                          <button
                            type="button"
                            disabled={forgotSending || forgotCooldown > 0 || !isOnline}
                            onClick={() => void handleSendForgotOtp()}
                            className="font-semibold text-[#1B4332] hover:underline disabled:opacity-50 disabled:no-underline whitespace-nowrap shrink-0 ml-2"
                          >
                            {forgotSending
                              ? 'Sending...'
                              : forgotCooldown > 0
                              ? `Resend in ${forgotCooldown}s`
                              : 'Resend OTP'}
                          </button>
                        </div>
                      </form>
                    )}

                    {forgotStage === 'reset' && (
                      <form onSubmit={handleCompleteForgotReset} className="space-y-4">
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs font-semibold text-emerald-900 flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span>Email verified: {forgotVerifiedEmail || forgotEmail}</span>
                        </div>

                        <div>
                          <label
                            htmlFor="forgot-new-password"
                            className="block text-xs font-semibold text-[#526071] mb-1.5"
                          >
                            New Password
                          </label>
                          <div className="relative">
                            <Lock className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              id="forgot-new-password"
                              type={showForgotPassword ? 'text' : 'password'}
                              required
                              minLength={6}
                              autoComplete="new-password"
                              value={forgotNewPassword}
                              onChange={(e) => setForgotNewPassword(e.target.value)}
                              placeholder="Minimum 6 characters"
                              className="w-full rounded-xl border border-[#E5DFD3] bg-white pl-10 pr-11 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[44px]"
                            />
                            <button
                              type="button"
                              onClick={() => setShowForgotPassword((prev) => !prev)}
                              aria-label={showForgotPassword ? 'Hide password' : 'Show password'}
                              className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#526071] hover:text-[#1E293B] focus:outline-none"
                            >
                              {showForgotPassword ? (
                                <EyeOff className="w-4 h-4" />
                              ) : (
                                <Eye className="w-4 h-4" />
                              )}
                            </button>
                          </div>
                        </div>

                        <div>
                          <label
                            htmlFor="forgot-confirm-password"
                            className="block text-xs font-semibold text-[#526071] mb-1.5"
                          >
                            Confirm New Password
                          </label>
                          <input
                            id="forgot-confirm-password"
                            type={showForgotPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            autoComplete="new-password"
                            value={forgotConfirmPassword}
                            onChange={(e) => setForgotConfirmPassword(e.target.value)}
                            placeholder="Re-enter new password"
                            className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[44px]"
                          />
                        </div>

                        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#526071]">
                          <span
                            className={`inline-flex items-center gap-1.5 ${
                              forgotNewPassword.trim().length >= 6 ? 'text-[#1B4332] font-medium' : ''
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            At least 6 characters
                          </span>
                          <span
                            className={`inline-flex items-center gap-1.5 ${
                              forgotConfirmPassword.length > 0 &&
                              forgotNewPassword === forgotConfirmPassword
                                ? 'text-[#1B4332] font-medium'
                                : ''
                            }`}
                          >
                            <Check className="w-3.5 h-3.5" />
                            Passwords match
                          </span>
                        </div>

                        {forgotError && (
                          <div
                            role="alert"
                            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in"
                          >
                            {forgotError}
                          </div>
                        )}

                        <button
                          type="submit"
                          disabled={forgotResetting || !isOnline}
                          className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[46px] disabled:opacity-60"
                        >
                          {forgotResetting ? 'Updating Password...' : 'Reset Password'}
                        </button>
                      </form>
                    )}
                  </div>
                ) : loginRole === 'admin' && adminLoginMethod === 'otp' ? (
                  otpStage === 'email' ? (
                    <form onSubmit={handleSendAdminOtp} className="space-y-4">
                      <div>
                        <label
                          htmlFor="admin-otp-email"
                          className="block text-xs font-semibold text-[#526071] mb-1.5"
                        >
                          Registered Admin Email
                        </label>
                        <div className="relative">
                          <Mail className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="admin-otp-email"
                            type="email"
                            required
                            autoComplete="email"
                            value={otpEmail}
                            onChange={(e) => setOtpEmail(e.target.value)}
                            placeholder="principal@school.edu"
                            className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[44px]"
                          />
                        </div>
                        <p className="mt-1.5 text-[11px] text-[#526071]">
                          We&apos;ll email a single-use 6-digit code valid for 10 minutes.
                        </p>
                      </div>

                      {error && (
                        <div
                          role="alert"
                          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in"
                        >
                          {error}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={otpSending || !isOnline}
                        className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[46px] disabled:opacity-60"
                      >
                        {otpSending ? 'Sending Verification Code...' : 'Send OTP Code'}
                      </button>

                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={() => openForgotPassword('admin', otpEmail)}
                          className="text-xs font-semibold text-[#1B4332] hover:underline"
                        >
                          Forgot password?
                        </button>
                      </div>
                    </form>
                  ) : (
                    <form onSubmit={handleVerifyAdminOtp} className="space-y-4">
                      {otpInfoMessage && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-950 leading-relaxed flex items-start gap-2.5">
                          <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                          <div>
                            <p className="font-medium">{otpInfoMessage}</p>
                            {otpMaskedEmail && (
                              <p className="mt-0.5 text-emerald-800">
                                Check <span className="font-mono font-semibold">{otpMaskedEmail}</span> for an email from <span className="font-mono font-semibold">verify@edunex.pk</span>.
                              </p>
                            )}
                          </div>
                        </div>
                      )}

                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1.5">
                          <label
                            htmlFor="admin-otp-code"
                            className="block text-xs font-semibold text-[#526071]"
                          >
                            6-Digit Verification Code
                          </label>
                          <button
                            type="button"
                            onClick={() => {
                              setOtpStage('email');
                              setOtpCode('');
                              setError(null);
                              setOtpInfoMessage(null);
                            }}
                            className="text-xs font-semibold text-[#1B4332] hover:underline"
                          >
                            Change email
                          </button>
                        </div>
                        <input
                          ref={otpCodeInputRef}
                          id="admin-otp-code"
                          type="text"
                          inputMode="numeric"
                          pattern="[0-9]*"
                          maxLength={6}
                          required
                          autoComplete="one-time-code"
                          value={otpCode}
                          onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                          placeholder="000000"
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-4 py-3 text-center text-2xl font-mono font-semibold tracking-[0.35em] text-[#1B4332] focus:outline-none focus:border-[#1B4332] min-h-[52px]"
                        />
                      </div>

                      {error && (
                        <div
                          role="alert"
                          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in"
                        >
                          {error}
                        </div>
                      )}

                      <button
                        type="submit"
                        disabled={otpVerifying || otpCode.length !== 6 || !isOnline}
                        className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[46px] disabled:opacity-60"
                      >
                        {otpVerifying ? 'Verifying Code...' : 'Verify OTP & Sign In'}
                      </button>

                      <div className="flex items-center justify-between text-xs text-[#526071] pt-1">
                        <span>Didn&apos;t receive the email? Check spam or resend.</span>
                        <button
                          type="button"
                          disabled={otpSending || otpCooldown > 0 || !isOnline}
                          onClick={() => void handleSendAdminOtp()}
                          className="font-semibold text-[#1B4332] hover:underline disabled:opacity-50 disabled:no-underline whitespace-nowrap shrink-0 ml-2"
                        >
                          {otpSending
                            ? 'Sending...'
                            : otpCooldown > 0
                            ? `Resend in ${otpCooldown}s`
                            : 'Resend OTP'}
                        </button>
                      </div>
                    </form>
                  )
                ) : (
                  /* Email or Phone + Password Credentials Form */
                  <form onSubmit={handlePasswordLogin} className="space-y-4">
                    {loginSuccessBanner && (
                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900 flex items-start gap-2.5 animate-popup-in">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                        <span>{loginSuccessBanner}</span>
                      </div>
                    )}

                    <div>
                      <label
                        htmlFor="login-identifier"
                        className="block text-xs font-semibold text-[#526071] mb-1.5"
                      >
                        {activeGuide.identifierLabel}
                      </label>
                      <div className="relative">
                        {identifier.includes('@') ? (
                          <Mail className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        ) : (
                          <Phone className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        )}
                        <input
                          id="login-identifier"
                          type="text"
                          inputMode="email"
                          required
                          autoComplete="username"
                          value={identifier}
                          onChange={(e) => setIdentifier(e.target.value)}
                          placeholder={activeGuide.identifierPlaceholder}
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[44px]"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="login-password"
                          className="block text-xs font-semibold text-[#526071]"
                        >
                          {loginRole === 'admin'
                            ? 'Password'
                            : 'Password (or First-Time Temporary Password)'}
                        </label>
                        <button
                          type="button"
                          onClick={() => openForgotPassword(loginRole, identifier)}
                          className="text-xs font-semibold text-[#1B4332] hover:underline whitespace-nowrap"
                        >
                          Forgot password?
                        </button>
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="login-password"
                          type={showLoginPassword ? 'text' : 'password'}
                          required
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter your password"
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-11 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[44px]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowLoginPassword((prev) => !prev)}
                          aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#526071] hover:text-[#1E293B] focus:outline-none"
                        >
                          {showLoginPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {error && (
                      <div
                        role="alert"
                        className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in"
                      >
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[46px] disabled:opacity-60"
                    >
                      {loading ? 'Signing In...' : `Sign In to ${activeGuide.label} Portal`}
                    </button>
                  </form>
                )}

                {/* Google Sign-In strictly for Administrators */}
                {loginRole === 'admin' && (
                  <div className="space-y-3 pt-2 animate-subview-enter">
                    <div className="relative flex items-center">
                      <div className="flex-grow border-t border-[#E5DFD3]" />
                      <span className="mx-3 text-xs text-[#526071]">
                        Or continue with verified Google email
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

            {/* ==================== CREATE ADMIN ACCOUNT VIEW ==================== */}
            {mode === 'create' && (
              <form
                key="auth-create-view"
                onSubmit={handleCreateInstitute}
                className="space-y-6 animate-view-enter"
              >
                <div className="border-b border-[#E5DFD3] pb-4 flex flex-wrap items-end justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold text-[#1B4332]">
                      Principals & Administrators Only
                    </p>
                    <h2 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
                      Create Admin Account
                    </h2>
                  </div>

                  {!googleProfile && (
                    <button
                      type="button"
                      disabled={googleLoading || !isOnline}
                      onClick={() => handleFirebaseGoogleAdmin('create')}
                      className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[#1E293B] py-2 px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px] disabled:opacity-50"
                    >
                      <GoogleMark />
                      <span>{googleLoading ? 'Verifying...' : 'Verify Email with Google'}</span>
                    </button>
                  )}
                </div>

                {googleProfile && (
                  <div className="border border-emerald-200 bg-emerald-50/70 rounded-xl px-4 py-3 space-y-2 animate-popup-in">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs font-semibold text-emerald-900">
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                        <span>Google verified: {googleProfile.email}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleClearGoogleProfile()}
                        className="text-xs font-semibold text-emerald-800 underline"
                      >
                        Use a different account
                      </button>
                    </div>
                    {!googleProfile.existingMatch && googleProfile.autoAdvancedFromLogin && (
                      <p className="text-xs text-emerald-900 leading-relaxed pt-1 border-t border-emerald-200">
                        No admin account exists for this Google email yet. You&apos;re already verified — complete the details below to create your workspace without signing in with Google again.
                      </p>
                    )}
                    {googleProfile.existingMatch && (
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900 pt-1.5 border-t border-emerald-200">
                        <span>
                          Already linked to{' '}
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
                          className="rounded-lg bg-[#1B4332] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#2D6A4F]"
                        >
                          Open existing workspace
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Section 01: Institution Details */}
                <div className="space-y-3.5">
                  <h3 className="text-xs font-semibold text-[#1E293B]">
                    01. School or Academy Details
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                    <div>
                      <label
                        htmlFor="inst-type"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Institution Type
                      </label>
                      <select
                        id="inst-type"
                        value={instType}
                        onChange={(e) => setInstType(e.target.value)}
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      >
                        {INSTITUTE_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="inst-name"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Institution Name
                      </label>
                      <input
                        ref={instNameInputRef}
                        id="inst-name"
                        type="text"
                        required
                        minLength={2}
                        value={newInstName}
                        onChange={(e) => setNewInstName(e.target.value)}
                        placeholder="e.g. Horizon International Academy"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      />
                    </div>
                  </div>

                  {instType === 'Other' && (
                    <div className="animate-slide-down">
                      <label
                        htmlFor="custom-inst-type"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Custom Institution Type
                      </label>
                      <input
                        id="custom-inst-type"
                        type="text"
                        required
                        value={customInstType}
                        onChange={(e) => setCustomInstType(e.target.value)}
                        placeholder="e.g. Conservatory, Coding Bootcamp, Seminary"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      />
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="inst-code"
                      className="block text-xs font-medium text-[#526071] mb-1.5"
                    >
                      Campus Code (Optional)
                    </label>
                    <input
                      id="inst-code"
                      type="text"
                      value={newInstCode}
                      onChange={(e) => setNewInstCode(e.target.value.toUpperCase())}
                      placeholder="Auto-generated if left blank"
                      className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm font-mono uppercase focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                    />
                  </div>
                </div>

                {/* Section 02: Administrator Credentials */}
                <div className="pt-5 border-t border-[#E5DFD3] space-y-3.5">
                  <h3 className="text-xs font-semibold text-[#1E293B]">
                    02. Administrator Credentials
                  </h3>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="admin-name"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Administrator Full Name
                      </label>
                      <input
                        id="admin-name"
                        type="text"
                        required
                        minLength={2}
                        value={newAdminName}
                        onChange={(e) => setNewAdminName(e.target.value)}
                        placeholder="Full name"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="admin-title"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Designation
                      </label>
                      <input
                        id="admin-title"
                        type="text"
                        value={newAdminTitle}
                        onChange={(e) => setNewAdminTitle(e.target.value)}
                        placeholder="Principal"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="admin-phone"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Admin Phone Number
                      </label>
                      <div className="relative">
                        <Phone className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="admin-phone"
                          type="tel"
                          required
                          value={newAdminPhone}
                          onChange={(e) => setNewAdminPhone(e.target.value)}
                          placeholder="03001234567"
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-3.5 py-2.5 text-sm font-mono focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="admin-email"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        {googleProfile
                          ? 'Admin Email (Verified by Google)'
                          : isRegEmailOtpVerified
                          ? 'Admin Email (Verified by OTP)'
                          : 'Admin Email * (Verification required)'}
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="admin-email"
                          type="email"
                          required
                          disabled={isRegEmailLocked}
                          readOnly={isRegEmailLocked}
                          value={googleProfile ? googleProfile.email : newAdminEmail}
                          onChange={(e) => {
                            if (isRegEmailLocked) return;
                            setNewAdminEmail(e.target.value);
                            if (regOtpError) setRegOtpError(null);
                            if (regDuplicateConflict) setRegDuplicateConflict(null);
                          }}
                          placeholder="principal@school.edu"
                          className={`w-full rounded-xl border border-[#E5DFD3] pl-10 pr-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px] ${
                            googleProfile || isRegEmailOtpVerified
                              ? 'bg-emerald-50/70 text-emerald-950 font-medium cursor-not-allowed'
                              : isRegEmailLocked
                              ? 'bg-[#F3EFE6] text-[#526071] cursor-not-allowed'
                              : 'bg-[#FAF8F4]'
                          }`}
                        />
                      </div>
                    </div>
                  </div>

                  {!googleProfile && (
                    <div className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4]/70 p-3.5 space-y-2.5">
                      {isRegEmailOtpVerified ? (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 font-semibold text-emerald-900">
                            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                            <span>Email verified: {regVerifiedEmail}</span>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs text-[#526071] leading-relaxed">
                              Verify your email with a 6-digit OTP code (or click{' '}
                              <span className="font-semibold text-[#1E293B]">
                                Verify Email with Google
                              </span>{' '}
                              above).
                            </div>
                            <button
                              type="button"
                              disabled={regOtpSending || regOtpCooldown > 0 || !isOnline}
                              onClick={() => void handleSendRegistrationOtp()}
                              className="whitespace-nowrap shrink-0 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-3.5 py-2 text-xs font-semibold transition-colors min-h-[36px] disabled:opacity-50"
                            >
                              {regOtpSending
                                ? 'Sending OTP...'
                                : regOtpCooldown > 0
                                ? `Resend OTP (${regOtpCooldown}s)`
                                : regOtpStage === 'sent'
                                ? 'Resend OTP'
                                : 'Send OTP'}
                            </button>
                          </div>

                          {regOtpInfo && (
                            <p className="text-xs text-emerald-900 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
                              {regOtpInfo}
                            </p>
                          )}

                          {regOtpStage === 'sent' && (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                              <input
                                ref={regOtpInputRef}
                                type="text"
                                inputMode="numeric"
                                autoComplete="one-time-code"
                                maxLength={6}
                                value={regOtpCode}
                                onChange={(e) =>
                                  setRegOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                                }
                                placeholder="6-digit OTP"
                                aria-label="Email verification OTP code"
                                className="flex-1 min-w-[140px] rounded-lg border border-[#E5DFD3] bg-white px-3.5 py-2 text-sm font-mono tracking-[0.25em] text-center focus:outline-none focus:border-[#1B4332] min-h-[40px]"
                              />
                              <button
                                type="button"
                                disabled={
                                  regOtpVerifying ||
                                  regOtpCode.replace(/\D/g, '').length !== 6 ||
                                  !isOnline
                                }
                                onClick={() => void handleVerifyRegistrationOtp()}
                                className="whitespace-nowrap rounded-lg border border-[#1B4332] bg-white hover:bg-[#1B4332] hover:text-white text-[#1B4332] px-4 py-2 text-xs font-semibold transition-colors min-h-[40px] disabled:opacity-50"
                              >
                                {regOtpVerifying ? 'Verifying...' : 'Verify OTP'}
                              </button>
                              {regOtpMaskedEmail && (
                                <span className="w-full text-[11px] text-[#526071]">
                                  Enter the code sent to <strong className="font-mono">{regOtpMaskedEmail}</strong>.
                                </span>
                              )}
                            </div>
                          )}

                          {regOtpError && (
                            <div
                              role="alert"
                              className="text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2.5 space-y-2"
                            >
                              <p>{regOtpError}</p>
                              {regDuplicateConflict === 'email' && (
                                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      jumpToLoginFromConflict({
                                        prefillValue: newAdminEmail,
                                        openForgot: false,
                                      })
                                    }
                                    className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] text-white px-3 py-1.5 text-xs font-semibold transition-colors"
                                  >
                                    Go to Login
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      jumpToLoginFromConflict({
                                        prefillValue: newAdminEmail,
                                        openForgot: true,
                                      })
                                    }
                                    className="rounded-lg border border-[#1B4332] bg-white hover:bg-[#FAF8F4] text-[#1B4332] px-3 py-1.5 text-xs font-semibold transition-colors"
                                  >
                                    Reset Password
                                  </button>
                                </div>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label
                        htmlFor="admin-password"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Password
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#526071] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="admin-password"
                          type={showAdminPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          value={newAdminPassword}
                          onChange={(e) => setNewAdminPassword(e.target.value)}
                          placeholder="Minimum 6 characters"
                          className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] pl-10 pr-11 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowAdminPassword((prev) => !prev)}
                          aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-lg text-[#526071] hover:text-[#1E293B] focus:outline-none"
                        >
                          {showAdminPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="admin-confirm-password"
                        className="block text-xs font-medium text-[#526071] mb-1.5"
                      >
                        Confirm Password
                      </label>
                      <input
                        id="admin-confirm-password"
                        type={showAdminPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={confirmAdminPassword}
                        onChange={(e) => setConfirmAdminPassword(e.target.value)}
                        placeholder="Re-enter password"
                        className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#1B4332] min-h-[42px]"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[#526071]">
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        passwordLengthOk ? 'text-[#1B4332] font-medium' : ''
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      At least 6 characters
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 ${
                        passwordsMatch ? 'text-[#1B4332] font-medium' : ''
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      Passwords match
                    </span>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 leading-relaxed animate-popup-in space-y-2"
                  >
                    <p>{error}</p>
                    {regDuplicateConflict && (
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            jumpToLoginFromConflict({
                              prefillValue:
                                regDuplicateConflict === 'phone'
                                  ? newAdminPhone
                                  : googleProfile?.email || newAdminEmail,
                              openForgot: false,
                            })
                          }
                          className="rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] text-white px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          Go to Login
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            jumpToLoginFromConflict({
                              prefillValue: googleProfile?.email || newAdminEmail,
                              openForgot: true,
                            })
                          }
                          className="rounded-lg border border-[#1B4332] bg-white hover:bg-[#FAF8F4] text-[#1B4332] px-3 py-1.5 text-xs font-semibold transition-colors"
                        >
                          Reset Password
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-2">
                  {!isRegEmailVerified && (
                    <p className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2">
                      Email verification required: verify your email with the 6-digit OTP above or Google Sign-In before launching your campus.
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] py-3 px-4 text-sm font-semibold transition-colors min-h-[46px] disabled:opacity-60"
                  >
                    {loading
                      ? 'Provisioning Campus...'
                      : 'Create Admin Account & Launch Workspace'}
                  </button>
                </div>
              </form>
            )}
          </div>

          <div className="mt-8 pt-4 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-2 text-xs text-[#526071]">
            <span>Isolated multi-institute workspaces</span>
            <span>Offline Sync · Role-Scoped Portals</span>
          </div>
        </section>
      </main>

      {onNavigatePage && (
        <PublicSiteFooter
          onNavigate={(page) => onNavigatePage(page)}
          onOpenEsheets={onOpenEsheets}
        />
      )}
    </div>
  );
};
