import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  BarChart3,
  BookOpen,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  Clock,
  CreditCard,
  FileText,
  GraduationCap,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Mail,
  Menu,
  MessageSquare,
  Palette,
  RefreshCw,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { AuthGate, type GoogleVerifiedProfile } from './components/AuthGate';
import { AvatarBox } from './components/AvatarBox';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { ConfirmActionModal, type ConfirmActionState } from './components/ConfirmActionModal';
import { DashboardOverview } from './components/DashboardOverview';
import { ForcePasswordChangeModal } from './components/ForcePasswordChangeModal';
import { NotificationCenterButton } from './components/NotificationCenterButton';
import { PersonOverviewModal, type OverviewTarget } from './components/PersonOverviewModal';
import { FeatureUnavailableCard } from './components/FeatureUnavailableBanner';
import { WhatsAppSupportButton } from './components/WhatsAppSupportButton';
import { PdfDesignProvider } from './context/PdfDesignContext';
import { EduNexLogo } from './components/EduNexLogo';
import { PWAInstallButton } from './components/PWAInstallButton';
import {
  QuickAddEntityModal,
  type QuickAddCreatedResult,
  type QuickAddEntityMode,
} from './components/QuickAddEntityModal';

import { onAuthStateChanged, signOut } from 'firebase/auth';
import { auth } from './firebase';
import {
  loadBundleFromFirestore,
  syncMutationToFirestore,
} from './services/firebaseSync';
import { useAnimatedPresence, useBodyScrollLock } from './hooks/useAnimatedPresence';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { dispatchTopSystemBack, useSystemBack } from './hooks/useSystemBack';
import {
  applyOptimisticMutation,
  clearSavedSession,
  didLastQueueSavePersist,
  loadCachedBundle,
  loadPendingQueue,
  loadSavedSession,
  saveCachedBundle,
  savePendingQueue,
  saveSavedSession,
} from './services/offlineSync';
import {
  appendLocalAppliedMutationIds,
  reconcileBundleWithPendingQueue,
  reconcileQueueAfterSync,
  reconcileServerSyncResponse,
} from './utils/syncReconcile';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  getDaysRemaining,
  getFeatureLabel,
  getFeatureUnavailableMessage,
  getPlanConfig,
  getSubscriptionAccessState,
  isFeatureEnabled,
  isProDesignActive,
  normalizeSubscription,
} from './utils/billing';
import {
  packBillingConfig,
  unpackBillingConfig,
  type CompactBillingConfig,
} from './utils/billingCompact';
import type { PlatformBillingConfig, PlatformFeatureKey } from './types/billing';
import { ESHEET_ROUTE_PATH, isEsheetPathname } from './utils/esheet';
import {
  computeHeaderPopoverPosition,
  type HeaderPopoverPosition,
} from './utils/popoverPosition';
import {
  isLegalOrInfoPage,
  PUBLIC_PAGE_PATHS,
  resolvePublicPageFromPathname,
  type PublicPageId,
} from './utils/publicPages';
import { applyDocumentSeo, CANONICAL_ORIGIN } from './utils/seo';
import type {
  Institute,
  InstituteBundle,
  ParentFamilyInstituteSummary,
  PendingSyncMutation,
  SessionUser,
  UserRole,
} from './types/school';
import {
  getTeacherAssignedClassIds,
  getTeacherInchargeClassIds,
} from './utils/teacherScope';
import {
  mergeAttendanceRecords,
  mergeLeaveRecords,
  mergeTeacherAttendanceRecords,
} from './utils/attendanceShards';
import {
  AUTO_SYNC_HEARTBEAT_MS,
  AUTO_SYNC_RESUME_DEBOUNCE_MS,
  evaluateAutoSyncDue,
  formatTimeRemainingShort,
  getNextAutoSyncRemainingMs,
  getOldestPendingTimestampMs,
  parseSyncTimestampMs,
  type AutoSyncImmediateTrigger,
} from './utils/autoSync';
import {
  dispatchCampusPushNotification,
  fetchServerPushStatus,
  getNotificationDiagnostics,
  hasMismatchedLocalPushSubscription,
  registerWebPushSubscription,
  requestPushPermission,
  sendServerTestPush,
  subscribeToPushSyncEvents,
  syncAppBadge,
  type NotificationDiagnostics,
  type ServerPushStatus,
} from './services/notifications';
import {
  buildNotificationFeed,
  countUnreadNotifications,
  DEFAULT_NOTIFICATION_PREFERENCES,
  diffNewNotifications,
  filterPushEligibleNotifications,
  loadNotificationPreferences,
  loadReadNotificationIds,
  saveNotificationPreferences,
  saveReadNotificationIds,
  type CampusNotificationItem,
  type NotificationPreferences,
} from './utils/notificationFeed';
import {
  getLinkedStudentsForParent,
  loadSelectedParentStudentId,
  resolveSelectedParentStudent,
  saveSelectedParentStudentId,
  scopeBundleForParentFees,
  scopeBundleForParentStudent,
} from './utils/parentPortal';

const AnalyticsModule = React.lazy(() =>
  import('./components/AnalyticsModule').then((m) => ({ default: m.AnalyticsModule }))
);
const AttendanceModule = React.lazy(() =>
  import('./components/AttendanceModule').then((m) => ({ default: m.AttendanceModule }))
);
const CalendarAndNoticesModule = React.lazy(() =>
  import('./components/CalendarAndNoticesModule').then((m) => ({
    default: m.CalendarAndNoticesModule,
  }))
);
const CampusManagementModule = React.lazy(() =>
  import('./components/CampusManagementModule').then((m) => ({
    default: m.CampusManagementModule,
  }))
);
const FeesModule = React.lazy(() =>
  import('./components/FeesModule').then((m) => ({ default: m.FeesModule }))
);
const GradesAndHomeworkModule = React.lazy(() =>
  import('./components/GradesAndHomeworkModule').then((m) => ({
    default: m.GradesAndHomeworkModule,
  }))
);
const InstituteSettingsModule = React.lazy(() =>
  import('./components/InstituteSettingsModule').then((m) => ({
    default: m.InstituteSettingsModule,
  }))
);
const PayrollModule = React.lazy(() =>
  import('./components/PayrollModule').then((m) => ({ default: m.PayrollModule }))
);
const StudentCardsModule = React.lazy(() =>
  import('./components/StudentCardsModule').then((m) => ({ default: m.StudentCardsModule }))
);
const SuperAdminBillingPanel = React.lazy(() =>
  import('./components/SuperAdminBillingPanel').then((m) => ({
    default: m.SuperAdminBillingPanel,
  }))
);
const OwnerEmailsPanel = React.lazy(() =>
  import('./components/OwnerEmailsPanel').then((m) => ({
    default: m.OwnerEmailsPanel,
  }))
);
const BillingAndPlansPanel = React.lazy(() =>
  import('./components/BillingAndPlansPanel').then((m) => ({
    default: m.BillingAndPlansPanel,
  }))
);
const PublicEsheetPage = React.lazy(() =>
  import('./components/PublicEsheetPage').then((m) => ({
    default: m.PublicEsheetPage,
  }))
);
const PublicHomePage = React.lazy(() =>
  import('./components/PublicHomePage').then((m) => ({
    default: m.PublicHomePage,
  }))
);
const PublicInfoPage = React.lazy(() =>
  import('./components/PublicInfoPages').then((m) => ({
    default: m.PublicInfoPage,
  }))
);
const PublicPlansPage = React.lazy(() =>
  import('./components/PublicPlansPage').then((m) => ({
    default: m.PublicPlansPage,
  }))
);

function ModuleLoadingFallback() {
  return (
    <div
      className="bg-white rounded-2xl border border-[#E5DFD3] p-8 flex items-center justify-center gap-3 text-sm text-[#526071] min-h-[220px]"
      role="status"
      aria-live="polite"
    >
      <span className="h-4 w-4 rounded-full border-2 border-[#1B4332]/25 border-t-[#1B4332] animate-spin" />
      <span>Loading module...</span>
    </div>
  );
}

type NavTab =
  | 'overview'
  | 'manage'
  | 'classes'
  | 'students'
  | 'teachers'
  | 'attendance'
  | 'grades'
  | 'analytics'
  | 'cards'
  | 'fees'
  | 'payroll'
  | 'calendar'
  | 'settings'
  | 'super_admin'
  | 'owner_emails';

const VALID_TABS: NavTab[] = [
  'overview',
  'manage',
  'classes',
  'students',
  'teachers',
  'attendance',
  'grades',
  'analytics',
  'cards',
  'fees',
  'payroll',
  'calendar',
  'settings',
  'super_admin',
  'owner_emails',
];

export default function App() {
  const isOnline = useOnlineStatus();
  const initialSessionRef = useRef(loadSavedSession());
  const initialSession = initialSessionRef.current;

  const [showPublicEsheet, setShowPublicEsheet] = useState<boolean>(() =>
    typeof window !== 'undefined' ? isEsheetPathname(window.location.pathname) : false
  );
  const [publicPage, setPublicPage] = useState<PublicPageId>(() =>
    typeof window !== 'undefined' ? resolvePublicPageFromPathname(window.location.pathname) : 'home'
  );
  const [preferredLoginRole, setPreferredLoginRole] = useState<UserRole>('admin');
  const [token, setToken] = useState<string | null>(() => initialSession?.token ?? null);
  const [user, setUser] = useState<SessionUser | null>(() => initialSession?.user ?? null);
  const [pendingQueue, setPendingQueue] = useState<PendingSyncMutation[]>(() =>
    initialSession
      ? loadPendingQueue(initialSession.user.instituteId, initialSession.user.id)
      : []
  );
  const [bundle, setBundle] = useState<InstituteBundle | null>(() => {
    if (!initialSession) return null;
    const cached = loadCachedBundle(initialSession.user.instituteId, initialSession.user.id);
    if (!cached) return null;
    const queued = loadPendingQueue(initialSession.user.instituteId, initialSession.user.id);
    if (queued.length === 0) return cached;
    return reconcileBundleWithPendingQueue({
      baseBundle: cached,
      pendingQueue: queued,
      actorName: initialSession.user.displayName,
      applyMutation: applyOptimisticMutation,
      isLocalCache: true,
    }).bundle;
  });
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [settingsSection, setSettingsSection] = useState<'general' | 'billing'>(() => {
    if (typeof window !== 'undefined') {
      try {
        return window.sessionStorage.getItem('edunex_settings_section_v1') === 'billing'
          ? 'billing'
          : 'general';
      } catch {
        return 'general';
      }
    }
    return 'general';
  });
  const updateSettingsSection = useCallback((section: 'general' | 'billing') => {
    setSettingsSection(section);
    try {
      window.sessionStorage.setItem('edunex_settings_section_v1', section);
    } catch {
      // Ignore storage errors
    }
  }, []);
  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    if (typeof window !== 'undefined') {
      const urlTab = new URLSearchParams(window.location.search).get('tab') as NavTab | null;
      if (urlTab && VALID_TABS.includes(urlTab)) return urlTab;
    }
    const savedTab = initialSession?.activeTab as NavTab | undefined;
    return savedTab && VALID_TABS.includes(savedTab) ? savedTab : 'overview';
  });
  const [tabHistory, setTabHistory] = useState<NavTab[]>([]);
  const [platformBillingConfig, setPlatformBillingConfig] = useState<PlatformBillingConfig>(() => {
    try {
      const raw = window.localStorage.getItem('edunex_platform_billing_config_v1');
      if (raw) {
        const parsed = JSON.parse(raw) as CompactBillingConfig | PlatformBillingConfig;
        return unpackBillingConfig(parsed);
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_PLATFORM_BILLING_CONFIG;
  });
  const applyPlatformBillingConfig = useCallback((nextCfg: PlatformBillingConfig) => {
    setPlatformBillingConfig(nextCfg);
    try {
      window.localStorage.setItem(
        'edunex_platform_billing_config_v1',
        JSON.stringify(packBillingConfig(nextCfg))
      );
    } catch {
      // ignore storage errors
    }
  }, []);
  const refreshPlatformBillingConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/billing/catalog?compact=1', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json().catch(() => null)) as {
        c?: CompactBillingConfig;
        config?: CompactBillingConfig | PlatformBillingConfig;
      } | null;
      const rawCfg = data?.c || data?.config;
      if (rawCfg) {
        applyPlatformBillingConfig(unpackBillingConfig(rawCfg));
      }
    } catch {
      // ignore transient offline fetch failures
    }
  }, [applyPlatformBillingConfig]);
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'firebase' | 'server'>(
    () => initialSession?.authMode ?? 'server'
  );
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [overviewTarget, setOverviewTarget] = useState<OverviewTarget | null>(null);
  const [pendingPopoverOpen, setPendingPopoverOpen] = useState(false);
  const [pendingPopoverPos, setPendingPopoverPos] = useState<HeaderPopoverPosition | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [parentFamilyInstitutes, setParentFamilyInstitutes] = useState<
    ParentFamilyInstituteSummary[]
  >([]);
  const [selectedParentStudentId, setSelectedParentStudentId] = useState<string>(() =>
    initialSession
      ? loadSelectedParentStudentId(initialSession.user.instituteId, initialSession.user.id)
      : ''
  );
  const [switchingInstituteId, setSwitchingInstituteId] = useState<string | null>(null);
  const parentFamilyLoadedKeyRef = useRef<string | null>(null);
  const [pendingGoogleSetup, setPendingGoogleSetup] = useState<GoogleVerifiedProfile | null>(null);
  const [pendingEditRequest, setPendingEditRequest] = useState<{
    kind: 'student' | 'teacher';
    id: string;
    nonce: number;
  } | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<
    (ConfirmActionState & {
      type: PendingSyncMutation['type'];
      payloadData: unknown;
      batch?: Array<{ type: PendingSyncMutation['type']; payloadData: unknown }>;
      notice?: string;
      onConfirmed?: () => void;
    }) | null
  >(null);
  const [quickAddState, setQuickAddState] = useState<{
    mode: QuickAddEntityMode;
    presetGradeLevel?: string;
    presetClassId?: string;
    onCreated: (res: QuickAddCreatedResult) => void;
  } | null>(null);
  const pendingPopoverRef = useRef<HTMLDivElement | null>(null);
  const pendingPopoverPanelRef = useRef<HTMLDivElement | null>(null);
  const pendingSyncRafRef = useRef<number | null>(null);

  const tokenRef = useRef<string | null>(token);
  tokenRef.current = token;
  const userRef = useRef<SessionUser | null>(user);
  userRef.current = user;
  const authModeRef = useRef<'firebase' | 'server'>(authMode);
  authModeRef.current = authMode;
  const bundleRef = useRef<InstituteBundle | null>(bundle);
  bundleRef.current = bundle;
  const pendingQueueRef = useRef<PendingSyncMutation[]>(pendingQueue);
  pendingQueueRef.current = pendingQueue;
  const syncInFlightRef = useRef(false);
  const lastAutoSyncAtRef = useRef<number | null>(null);
  const lastSyncFailedAtRef = useRef<number | null>(null);
  const prevOnlineRef = useRef<boolean>(isOnline);
  const queuedImmediateSyncRef = useRef<AutoSyncImmediateTrigger | null>(null);
  const immediateFlushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const appOpenSyncedKeyRef = useRef<string | null>(null);
  const wasHiddenRef = useRef<boolean>(
    typeof document !== 'undefined' ? document.visibilityState === 'hidden' : false
  );
  const [lastAutoSyncAtMs, setLastAutoSyncAtMs] = useState<number | null>(null);
  const [syncClockNowMs, setSyncClockNowMs] = useState<number>(() => Date.now());
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastToastRef = useRef<string | null>(null);
  if (toastMessage) lastToastRef.current = toastMessage;
  const activeTabRef = useRef<NavTab>(activeTab);
  activeTabRef.current = activeTab;
  const explicitLogoutRef = useRef(false);
  const pendingToastShownRef = useRef(false);
  const loadedAttScopesRef = useRef<Set<string>>(new Set());
  const [loadingAttendanceScope, setLoadingAttendanceScope] = useState(false);

  const [readNotificationIds, setReadNotificationIds] = useState<string[]>(() =>
    initialSession
      ? loadReadNotificationIds(initialSession.user.instituteId, initialSession.user.id)
      : []
  );
  const [notificationPrefs, setNotificationPrefs] = useState<NotificationPreferences>(() =>
    initialSession
      ? loadNotificationPreferences(initialSession.user.instituteId, initialSession.user.id)
      : { ...DEFAULT_NOTIFICATION_PREFERENCES }
  );
  const [notificationDiagnostics, setNotificationDiagnostics] =
    useState<NotificationDiagnostics | null>(null);
  const [serverPushStatus, setServerPushStatus] = useState<ServerPushStatus | null>(null);
  const [enablingPush, setEnablingPush] = useState(false);
  const [testingPush, setTestingPush] = useState(false);
  const prevNotificationFeedRef = useRef<{
    scopeKey: string;
    feed: CampusNotificationItem[];
  } | null>(null);
  const dispatchedNotificationIdsRef = useRef<Set<string>>(new Set());
  const dispatchedTagTimestampsRef = useRef<Map<string, number>>(new Map());

  const mobileMenuAnim = useAnimatedPresence(mobileMenuOpen);
  const pendingPopoverAnim = useAnimatedPresence(pendingPopoverOpen);
  const toastAnim = useAnimatedPresence(Boolean(toastMessage));
  useBodyScrollLock(mobileMenuOpen || pendingPopoverAnim.mounted);

  const navigateToTab = useCallback((nextTab: NavTab, options?: { resetHistory?: boolean }) => {
    if (options?.resetHistory) {
      setTabHistory([]);
      setActiveTab(nextTab);
      return;
    }
    const current = activeTabRef.current;
    if (nextTab === current) return;
    setTabHistory((prev) => {
      const cleaned = prev[prev.length - 1] === current ? prev : [...prev, current];
      return cleaned.slice(-20);
    });
    setActiveTab(nextTab);
  }, []);

  const goBackTab = useCallback(() => {
    setTabHistory((prev) => {
      if (prev.length === 0) {
        setActiveTab('overview');
        return prev;
      }
      const next = prev[prev.length - 1];
      setActiveTab(next);
      return prev.slice(0, -1);
    });
  }, []);

  useSystemBack(
    Boolean(token && user && !user.mustChangePassword && (tabHistory.length > 0 || activeTab !== 'overview')),
    goBackTab,
    10
  );
  useSystemBack(pendingPopoverOpen, () => setPendingPopoverOpen(false), 48);
  useSystemBack(mobileMenuOpen, () => setMobileMenuOpen(false), 50);
  useSystemBack(
    showChangePasswordModal && !user?.mustChangePassword,
    () => setShowChangePasswordModal(false),
    55
  );

  const attemptSilentGoogleRecovery = useCallback(async (preferredInstituteId?: string) => {
    try {
      const fbUser = auth.currentUser;
      if (!fbUser || explicitLogoutRef.current) return null;
      const idToken = await fbUser.getIdToken();
      if (!idToken) return null;
      const res = await fetch('/api/auth/firebase-google', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idToken,
          ...(preferredInstituteId ? { instituteId: preferredInstituteId } : {}),
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as {
        matched?: boolean;
        needsInstituteSetup?: boolean;
        requiresInstituteSelection?: boolean;
        token?: string;
        user?: SessionUser;
        institute?: Institute;
        googleProfile?: {
          email?: string;
          displayName?: string;
        };
      } | null;
      if (
        data?.matched &&
        !data.requiresInstituteSelection &&
        data.token &&
        data.user &&
        data.institute
      ) {
        return { token: data.token, user: data.user, institute: data.institute };
      }
      if (!data?.matched && data?.needsInstituteSetup) {
        setPendingGoogleSetup({
          idToken,
          email: data.googleProfile?.email || fbUser.email || '',
          displayName: data.googleProfile?.displayName || fbUser.displayName || '',
          autoAdvancedFromLogin: true,
        });
      }
      return null;
    } catch {
      return null;
    }
  }, []);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 2600);
  }, []);

  const effectiveRole: UserRole =
    user?.role === 'admin' && previewRole ? previewRole : user?.role || 'student';

  useEffect(() => {
    if (!user) {
      setSelectedParentStudentId('');
      return;
    }
    setSelectedParentStudentId(loadSelectedParentStudentId(user.instituteId, user.id));
  }, [user?.instituteId, user?.id]);

  const parentLinkedStudents = useMemo(() => {
    if (!bundle || !user) return [];
    return getLinkedStudentsForParent(bundle.students, user, effectiveRole);
  }, [bundle, user, effectiveRole]);

  const activeParentStudent = useMemo(
    () => resolveSelectedParentStudent(parentLinkedStudents, selectedParentStudentId),
    [parentLinkedStudents, selectedParentStudentId]
  );

  const handleSelectParentStudent = useCallback(
    (studentId: string, options?: { announce?: boolean }) => {
      setSelectedParentStudentId(studentId);
      if (user) {
        saveSelectedParentStudentId(user.instituteId, user.id, studentId);
      }
      if (options?.announce) {
        const picked = parentLinkedStudents.find((s) => s.id === studentId);
        if (picked) {
          showToast(`Viewing records for ${picked.fullName}`);
        }
      }
    },
    [user, parentLinkedStudents, showToast]
  );

  const focusedStudentId =
    effectiveRole === 'student'
      ? user?.role === 'student'
        ? user.studentId
        : bundle?.students[0]?.id
      : effectiveRole === 'parent'
      ? activeParentStudent?.id || user?.linkedStudentIds?.[0] || bundle?.students[0]?.id
      : bundle?.students[0]?.id;

  const activeTeacherId =
    effectiveRole === 'teacher'
      ? user?.role === 'teacher'
        ? user.teacherId
        : user?.teacherId || bundle?.teachers[0]?.id
      : undefined;

  const teacherInchargeClassIds = useMemo(() => {
    if (!bundle || effectiveRole !== 'teacher') return [];
    return getTeacherInchargeClassIds(activeTeacherId, bundle.classes);
  }, [bundle, effectiveRole, activeTeacherId]);

  const isClassIncharge = effectiveRole === 'teacher' && teacherInchargeClassIds.length > 0;
  const canAccessStudentCards =
    effectiveRole === 'admin' ||
    isClassIncharge ||
    effectiveRole === 'parent' ||
    effectiveRole === 'student';
  const canManageFees =
    effectiveRole === 'admin' ||
    isClassIncharge ||
    effectiveRole === 'parent' ||
    effectiveRole === 'student';

  const teacherAssignedClassIds = useMemo(() => {
    if (!bundle || effectiveRole !== 'teacher') return [];
    return getTeacherAssignedClassIds({
      teacherId: activeTeacherId,
      classes: bundle.classes,
      timetable: bundle.timetable,
      subjects: bundle.subjects,
    });
  }, [bundle, effectiveRole, activeTeacherId]);

  const teacherScopedBundle = useMemo<InstituteBundle | null>(() => {
    if (!bundle) return null;
    if (effectiveRole !== 'teacher') return bundle;
    const inchargeSet = new Set(teacherInchargeClassIds);
    const assignedSet = new Set(teacherAssignedClassIds);
    const viewAllForGrading = inchargeSet.size === 0 && assignedSet.size === 0;
    const scopedClasses =
      viewAllForGrading ? bundle.classes : bundle.classes.filter((c) => assignedSet.has(c.id));
    const scopedStudents =
      viewAllForGrading ? bundle.students : bundle.students.filter((s) => assignedSet.has(s.classId));
    const scopedStudentIds = new Set(scopedStudents.map((s) => s.id));
    const scopedFees =
      inchargeSet.size === 0
        ? []
        : bundle.fees.filter(
            (f) =>
              Boolean(f.classId && inchargeSet.has(f.classId)) ||
              bundle.students.some((s) => s.id === f.studentId && inchargeSet.has(s.classId))
          );
    const scopedClassIds = new Set(scopedClasses.map((c) => c.id));
    return {
      ...bundle,
      classes: scopedClasses,
      students: scopedStudents,
      fees: scopedFees,
      payroll: [],
      attendance:
        inchargeSet.size > 0
          ? bundle.attendance.filter((a) => inchargeSet.has(a.classId))
          : [],
      grades: bundle.grades.filter((g) => scopedStudentIds.has(g.studentId)),
      classTests: viewAllForGrading
        ? bundle.classTests || []
        : (bundle.classTests || []).filter((t) => scopedClassIds.has(t.classId)),
    };
  }, [bundle, effectiveRole, teacherInchargeClassIds, teacherAssignedClassIds]);

  const teacherInchargeBundle = useMemo<InstituteBundle | null>(() => {
    if (!bundle) return null;
    if (effectiveRole !== 'teacher') return bundle;
    const inchargeSet = new Set(teacherInchargeClassIds);
    const inchargeClasses = bundle.classes.filter((c) => inchargeSet.has(c.id));
    const inchargeStudents = bundle.students.filter((s) => inchargeSet.has(s.classId));
    const inchargeStudentIds = new Set(inchargeStudents.map((s) => s.id));
    const inchargeFees = bundle.fees.filter(
      (f) =>
        Boolean(f.classId && inchargeSet.has(f.classId)) ||
        inchargeStudentIds.has(f.studentId)
    );
    return {
      ...bundle,
      classes: inchargeClasses,
      students: inchargeStudents,
      fees: inchargeFees,
      payroll: [],
      attendance: bundle.attendance.filter((a) => inchargeSet.has(a.classId)),
      grades: bundle.grades.filter((g) => inchargeStudentIds.has(g.studentId)),
      classTests: (bundle.classTests || []).filter((t) => inchargeSet.has(t.classId)),
    };
  }, [bundle, effectiveRole, teacherInchargeClassIds]);

  const parentScopedBundle = useMemo<InstituteBundle | null>(() => {
    if (!bundle) return null;
    if (effectiveRole !== 'parent' || !activeParentStudent) return bundle;
    return scopeBundleForParentStudent(bundle, activeParentStudent.id, effectiveRole);
  }, [bundle, effectiveRole, activeParentStudent]);

  const parentAllChildrenFeesBundle = useMemo<InstituteBundle | null>(() => {
    if (!bundle) return null;
    if (effectiveRole !== 'parent') return bundle;
    return scopeBundleForParentFees(bundle, parentLinkedStudents, effectiveRole);
  }, [bundle, effectiveRole, parentLinkedStudents]);

  const activeWorkspaceBundle = useMemo<InstituteBundle | null>(() => {
    if (!bundle) return null;
    if (effectiveRole === 'teacher' && teacherScopedBundle) return teacherScopedBundle;
    if (effectiveRole === 'parent' && parentScopedBundle) return parentScopedBundle;
    return bundle;
  }, [bundle, effectiveRole, teacherScopedBundle, parentScopedBundle]);

  useEffect(() => {
    if (effectiveRole !== 'admin' && activeTab === 'payroll') {
      setActiveTab('overview');
    }
    if (
      effectiveRole === 'teacher' &&
      !isClassIncharge &&
      (activeTab === 'cards' || activeTab === 'students' || activeTab === 'fees')
    ) {
      setActiveTab('overview');
    }
  }, [effectiveRole, isClassIncharge, activeTab]);

  const flushSyncQueue = useCallback(
    async (
      authToken: string,
      currentUser: SessionUser,
      queueOverride?: PendingSyncMutation[],
      modeOverride?: 'firebase' | 'server',
      forceFullReload = false
    ) => {
      const queue = queueOverride ?? loadPendingQueue(currentUser.instituteId, currentUser.id);
      const activeMode = modeOverride ?? authModeRef.current;
      if (!navigator.onLine || syncInFlightRef.current) return;

      const markSyncSuccess = () => {
        const now = Date.now();
        lastAutoSyncAtRef.current = now;
        lastSyncFailedAtRef.current = null;
        setLastAutoSyncAtMs(now);
        setSyncClockNowMs(now);
        try {
          localStorage.setItem(
            `edunex_last_auto_sync_${currentUser.instituteId}_${currentUser.id}`,
            String(now)
          );
        } catch {
          // Ignore storage errors
        }
      };

      syncInFlightRef.current = true;
      setSyncing(true);
      setSyncError(null);
      try {
        if (activeMode === 'firebase') {
          const acked = new Set<string>();
          for (const m of queue) {
            await syncMutationToFirestore(currentUser.instituteId, currentUser, m);
            acked.add(m.mutationId);
          }
          if (queue.length > 0) {
            const latestQueue = loadPendingQueue(currentUser.instituteId, currentUser.id);
            const remaining = reconcileQueueAfterSync(latestQueue, Array.from(acked));
            const savedRemaining = savePendingQueue(
              currentUser.instituteId,
              currentUser.id,
              remaining
            );
            pendingQueueRef.current = savedRemaining;
            setPendingQueue(savedRemaining);
            if (savedRemaining.length === 0) {
              pendingToastShownRef.current = false;
            } else {
              queuedImmediateSyncRef.current = queuedImmediateSyncRef.current || 'pending_due';
            }
          }

          // Skip re-reading all 14+ Firestore collections when mutations succeeded on top of
          // already-loaded local optimistic state, unless an explicit full reload is requested.
          if (!forceFullReload && bundleRef.current && queue.length > 0) {
            const updated: InstituteBundle = {
              ...bundleRef.current,
              lastSyncedAt: new Date().toISOString(),
            };
            bundleRef.current = updated;
            saveCachedBundle(currentUser.instituteId, currentUser.id, updated);
            setBundle(updated);
            markSyncSuccess();
            return;
          }

          let r2Configured = false;
          try {
            const healthRes = await fetch('/api/health');
            if (healthRes.ok) {
              const healthData = await healthRes.json();
              r2Configured = Boolean(healthData?.r2Configured);
            }
          } catch {
            // Keep default when API health check is unreachable
          }
          const fresh = await loadBundleFromFirestore(
            currentUser.instituteId,
            currentUser,
            r2Configured
          );
          const liveQueue = loadPendingQueue(currentUser.instituteId, currentUser.id);
          const reconciled = reconcileBundleWithPendingQueue({
            baseBundle: fresh,
            pendingQueue: liveQueue,
            actorName: currentUser.displayName,
            applyMutation: applyOptimisticMutation,
            isLocalCache: false,
          });
          if (reconciled.remainingQueue.length > 0) {
            queuedImmediateSyncRef.current = queuedImmediateSyncRef.current || 'pending_due';
          }
          loadedAttScopesRef.current.clear();
          bundleRef.current = reconciled.bundle;
          saveCachedBundle(currentUser.instituteId, currentUser.id, reconciled.bundle);
          setBundle(reconciled.bundle);
          markSyncSuccess();
          return;
        }

        if (queue.length > 0) {
          const batchToSend = queue.slice(0, 100);
          const res = await fetch('/api/institute/sync', {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({ mutations: batchToSend }),
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            throw new Error(
              (data as { error?: string }).error ||
                (res.status === 401
                  ? 'Your session expired or is no longer valid. Please sign in again.'
                  : `Sync failed (${res.status})`)
            );
          }
          const latestQueue = loadPendingQueue(currentUser.instituteId, currentUser.id);
          const { remainingQueue, bundle: reconciledBundle } = reconcileServerSyncResponse({
            serverBundle: (data as { bundle?: InstituteBundle }).bundle,
            latestQueue,
            ackedIds: (data as { ackedIds?: string[] }).ackedIds || [],
            actorName: currentUser.displayName,
            applyMutation: applyOptimisticMutation,
          });
          const savedRemaining = savePendingQueue(
            currentUser.instituteId,
            currentUser.id,
            remainingQueue
          );
          pendingQueueRef.current = savedRemaining;
          setPendingQueue(savedRemaining);
          if (savedRemaining.length === 0) {
            pendingToastShownRef.current = false;
          } else {
            queuedImmediateSyncRef.current = queuedImmediateSyncRef.current || 'pending_due';
          }
          if (reconciledBundle) {
            bundleRef.current = reconciledBundle;
            saveCachedBundle(currentUser.instituteId, currentUser.id, reconciledBundle);
            setBundle(reconciledBundle);
          }
          markSyncSuccess();
        } else {
          const currentVersion =
            !forceFullReload && bundleRef.current?.syncVersion
              ? `?version=${encodeURIComponent(bundleRef.current.syncVersion)}`
              : '';
          const res = await fetch(`/api/institute/bundle${currentVersion}`, {
            credentials: 'include',
            headers: { Authorization: `Bearer ${authToken}` },
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            if (
              res.status === 403 &&
              (data as { code?: string }).code === 'PORTAL_LOGIN_DISABLED'
            ) {
              clearSavedSession();
              setToken(null);
              tokenRef.current = null;
              setUser(null);
              userRef.current = null;
              bundleRef.current = null;
              setBundle(null);
              showToast(
                (data as { error?: string }).error ||
                  'Login is currently disabled for your portal.'
              );
              return;
            }
            if (res.status === 401 && queue.length === 0) {
              const recovered = await attemptSilentGoogleRecovery(currentUser.instituteId);
              if (recovered) {
                setToken(recovered.token);
                tokenRef.current = recovered.token;
                setUser(recovered.user);
                userRef.current = recovered.user;
                saveSavedSession({
                  token: recovered.token,
                  user: recovered.user,
                  institute: recovered.institute,
                  authMode: 'server',
                  activeTab: activeTabRef.current,
                  savedAt: new Date().toISOString(),
                });
                const retryRes = await fetch(`/api/institute/bundle${currentVersion}`, {
                  credentials: 'include',
                  headers: { Authorization: `Bearer ${recovered.token}` },
                });
                if (retryRes.ok) {
                  const retryData = await retryRes.json().catch(() => null);
                  if (retryData && !(retryData as { unchanged?: boolean }).unchanged) {
                    const fresh = retryData as InstituteBundle;
                    const liveQueue = loadPendingQueue(
                      recovered.user.instituteId,
                      recovered.user.id
                    );
                    const reconciled = reconcileBundleWithPendingQueue({
                      baseBundle: fresh,
                      pendingQueue: liveQueue,
                      actorName: recovered.user.displayName,
                      applyMutation: applyOptimisticMutation,
                      isLocalCache: false,
                    });
                    if (reconciled.remainingQueue.length !== liveQueue.length) {
                      const saved = savePendingQueue(
                        recovered.user.instituteId,
                        recovered.user.id,
                        reconciled.remainingQueue
                      );
                      pendingQueueRef.current = saved;
                      setPendingQueue(saved);
                    }
                    if (reconciled.remainingQueue.length > 0) {
                      queuedImmediateSyncRef.current =
                        queuedImmediateSyncRef.current || 'pending_due';
                    }
                    loadedAttScopesRef.current.clear();
                    bundleRef.current = reconciled.bundle;
                    saveCachedBundle(
                      recovered.user.instituteId,
                      recovered.user.id,
                      reconciled.bundle
                    );
                    setBundle(reconciled.bundle);
                  }
                  markSyncSuccess();
                  return;
                }
              }
              clearSavedSession();
              setToken(null);
              tokenRef.current = null;
              setUser(null);
              userRef.current = null;
              bundleRef.current = null;
              setBundle(null);
              return;
            }
            throw new Error(
              (data as { error?: string }).error ||
                (res.status === 401
                  ? 'Your session expired or is no longer valid. Please sign in again.'
                  : `Unable to load workspace (${res.status})`)
            );
          }
          if ((data as { unchanged?: boolean }).unchanged && bundleRef.current) {
            const refreshed: InstituteBundle = {
              ...bundleRef.current,
              lastSyncedAt: new Date().toISOString(),
            };
            bundleRef.current = refreshed;
            saveCachedBundle(currentUser.instituteId, currentUser.id, refreshed);
            setBundle(refreshed);
            markSyncSuccess();
            return;
          }
          const fresh = data as InstituteBundle;
          const liveQueue = loadPendingQueue(currentUser.instituteId, currentUser.id);
          const reconciled = reconcileBundleWithPendingQueue({
            baseBundle: fresh,
            pendingQueue: liveQueue,
            actorName: currentUser.displayName,
            applyMutation: applyOptimisticMutation,
            isLocalCache: false,
          });
          if (reconciled.remainingQueue.length !== liveQueue.length) {
            const saved = savePendingQueue(
              currentUser.instituteId,
              currentUser.id,
              reconciled.remainingQueue
            );
            pendingQueueRef.current = saved;
            setPendingQueue(saved);
          }
          if (reconciled.remainingQueue.length > 0) {
            queuedImmediateSyncRef.current = queuedImmediateSyncRef.current || 'pending_due';
          }
          loadedAttScopesRef.current.clear();
          bundleRef.current = reconciled.bundle;
          saveCachedBundle(currentUser.instituteId, currentUser.id, reconciled.bundle);
          setBundle(reconciled.bundle);
          markSyncSuccess();
        }
      } catch (err) {
        lastSyncFailedAtRef.current = Date.now();
        setSyncError(
          err instanceof Error
            ? err.message
            : 'Unable to synchronize workspace records. Please check your connection and try again.'
        );
      } finally {
        syncInFlightRef.current = false;
        setSyncing(false);
        const queuedReason = queuedImmediateSyncRef.current;
        queuedImmediateSyncRef.current = null;
        if (queuedReason && navigator.onLine) {
          const liveToken = tokenRef.current;
          const liveUser = userRef.current;
          if (liveToken && liveUser) {
            window.setTimeout(() => {
              const latestQueue = loadPendingQueue(liveUser.instituteId, liveUser.id);
              const shouldForceReload =
                queuedReason === 'push_received' || queuedReason === 'app_open';
              void flushSyncQueueRef.current(
                liveToken,
                liveUser,
                latestQueue,
                undefined,
                shouldForceReload
              );
            }, 60);
          }
        }
      }
    },
    [attemptSilentGoogleRecovery]
  );

  const flushSyncQueueRef = useRef(flushSyncQueue);
  flushSyncQueueRef.current = flushSyncQueue;

  // Silently validate & sliding-refresh saved session (or restore via HttpOnly cookie / Firebase Auth)
  useEffect(() => {
    const restored = initialSessionRef.current;
    if (!navigator.onLine) return;
    let cancelled = false;

    const restoreSessionPayload = (data: {
      token?: string;
      user?: SessionUser;
      institute?: Institute;
      parentFamilyInstitutes?: ParentFamilyInstituteSummary[];
    }) => {
      if (!data.user || !data.token) return;
      const inst = data.institute ?? restored?.institute;
      setToken(data.token);
      tokenRef.current = data.token;
      setUser(data.user);
      setAuthMode('server');
      authModeRef.current = 'server';
      if (Array.isArray(data.parentFamilyInstitutes)) {
        setParentFamilyInstitutes(data.parentFamilyInstitutes);
        parentFamilyLoadedKeyRef.current = `${data.user.instituteId}:${data.user.id}`;
      }
      saveSavedSession({
        token: data.token,
        user: data.user,
        institute: inst,
        authMode: 'server',
        activeTab: activeTabRef.current,
        savedAt: new Date().toISOString(),
      });
      const queued = loadPendingQueue(data.user.instituteId, data.user.id);
      pendingQueueRef.current = queued;
      setPendingQueue(queued);
      if (!bundleRef.current) {
        const cached = loadCachedBundle(data.user.instituteId, data.user.id);
        if (cached) {
          const hydrated =
            queued.length > 0
              ? reconcileBundleWithPendingQueue({
                  baseBundle: cached,
                  pendingQueue: queued,
                  actorName: data.user.displayName,
                  applyMutation: applyOptimisticMutation,
                  isLocalCache: true,
                }).bundle
              : cached;
          bundleRef.current = hydrated;
          setBundle(hydrated);
        }
      }
    };

    if (restored && restored.authMode === 'server') {
      (async () => {
        try {
          const res = await fetch('/api/auth/me', {
            credentials: 'include',
            headers: { Authorization: `Bearer ${restored.token}` },
          });
          if (cancelled) return;
          if (res.status === 401) {
            const recovered = await attemptSilentGoogleRecovery(restored.user.instituteId);
            if (cancelled) return;
            if (recovered) {
              restoreSessionPayload(recovered);
              return;
            }
            clearSavedSession();
            setToken(null);
            tokenRef.current = null;
            setUser(null);
            bundleRef.current = null;
            setBundle(null);
            setPendingQueue([]);
            return;
          }
          if (res.status === 403) {
            const errData = (await res.json().catch(() => ({}))) as {
              code?: string;
              error?: string;
            };
            if (errData.code === 'PORTAL_LOGIN_DISABLED') {
              clearSavedSession();
              setToken(null);
              tokenRef.current = null;
              setUser(null);
              bundleRef.current = null;
              setBundle(null);
              setPendingQueue([]);
              showToast(
                errData.error || 'Login is currently disabled for your portal.'
              );
              return;
            }
          }
          if (res.status === 403) {
            const errData = (await res.json().catch(() => ({}))) as {
              code?: string;
              error?: string;
            };
            if (errData.code === 'PORTAL_LOGIN_DISABLED') {
              clearSavedSession();
              setToken(null);
              tokenRef.current = null;
              setUser(null);
              bundleRef.current = null;
              setBundle(null);
              setPendingQueue([]);
              showToast(
                errData.error || 'Login is currently disabled for your portal.'
              );
              return;
            }
          }
          if (!res.ok) return;
          const data = (await res.json().catch(() => null)) as {
            token?: string;
            user?: SessionUser;
            institute?: Institute;
            isSuperAdmin?: boolean;
            isOwnerSession?: boolean;
            parentFamilyInstitutes?: ParentFamilyInstituteSummary[];
          } | null;
          if (!data?.user) return;
          setIsSuperAdmin(Boolean(data.isSuperAdmin));
          if (data.isOwnerSession) {
            setActiveTab((curr) => (curr === 'owner_emails' ? curr : 'super_admin'));
          }
          restoreSessionPayload({
            token: data.token || restored.token,
            user: data.user,
            institute: data.institute,
            parentFamilyInstitutes: data.parentFamilyInstitutes,
          });
        } catch {
          // Offline or transient network error — keep restored session active
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    if (!restored) {
      let unsubscribeAuth: (() => void) | undefined;
      (async () => {
        try {
          const cookieRes = await fetch('/api/auth/session', {
            credentials: 'include',
          });
          if (!cancelled && cookieRes.ok) {
            const cookieData = (await cookieRes.json().catch(() => null)) as {
              authenticated?: boolean;
              token?: string;
              user?: SessionUser;
              institute?: Institute;
              isSuperAdmin?: boolean;
              isOwnerSession?: boolean;
              parentFamilyInstitutes?: ParentFamilyInstituteSummary[];
            } | null;
            if (
              cookieData?.authenticated &&
              cookieData?.user &&
              cookieData?.token &&
              !explicitLogoutRef.current
            ) {
              setIsSuperAdmin(Boolean(cookieData.isSuperAdmin));
              if (cookieData.isOwnerSession) {
                setActiveTab((curr) => (curr === 'owner_emails' ? curr : 'super_admin'));
              }
              restoreSessionPayload({
                token: cookieData.token,
                user: cookieData.user,
                institute: cookieData.institute,
                parentFamilyInstitutes: cookieData.parentFamilyInstitutes,
              });
              return;
            }
          }
        } catch {
          // Ignore cookie probe failure and check Firebase auth persistence
        }

        if (cancelled || tokenRef.current || explicitLogoutRef.current) return;
        unsubscribeAuth = onAuthStateChanged(auth, async (fbUser) => {
          if (cancelled || tokenRef.current || explicitLogoutRef.current || !fbUser) return;
          const recovered = await attemptSilentGoogleRecovery();
          if (!cancelled && !tokenRef.current && !explicitLogoutRef.current && recovered) {
            restoreSessionPayload(recovered);
          }
        });
      })();

      return () => {
        cancelled = true;
        if (unsubscribeAuth) unsubscribeAuth();
      };
    }

    return () => {
      cancelled = true;
    };
  }, [attemptSilentGoogleRecovery]);

  // Persist active tab in saved session
  useEffect(() => {
    if (!token || !user) return;
    saveSavedSession({
      token,
      user,
      institute: bundleRef.current?.institute ?? initialSessionRef.current?.institute,
      authMode,
      activeTab,
      savedAt: new Date().toISOString(),
    });
  }, [token, user, authMode, activeTab]);

  // Sync automatically on every app open, every incoming push/FCM alert, on reconnect, and every 3 minutes
  const hasAuthToken = Boolean(token);
  useEffect(() => {
    const currentUser = userRef.current;
    const currentToken = tokenRef.current;
    if (!hasAuthToken || !currentToken || !currentUser) {
      prevOnlineRef.current = isOnline;
      return;
    }

    const storageKey = `edunex_last_auto_sync_${currentUser.instituteId}_${currentUser.id}`;
    if (lastAutoSyncAtRef.current === null) {
      let storedMs: number | null = null;
      try {
        const raw = localStorage.getItem(storageKey);
        const parsed = raw ? Number(raw) : NaN;
        if (Number.isFinite(parsed) && parsed > 0) storedMs = parsed;
      } catch {
        // Ignore storage errors
      }
      const hydratedMs = storedMs ?? parseSyncTimestampMs(bundleRef.current?.lastSyncedAt);
      lastAutoSyncAtRef.current = hydratedMs;
      if (hydratedMs !== null) {
        setLastAutoSyncAtMs(hydratedMs);
      }
    }

    const reconnected = !prevOnlineRef.current && isOnline;
    prevOnlineRef.current = isOnline;

    const triggerSyncCheck = (options?: {
      isReconnectEvent?: boolean;
      immediateTrigger?: AutoSyncImmediateTrigger | null;
      forceFullReload?: boolean;
    }) => {
      const liveToken = tokenRef.current;
      const liveUser = userRef.current;
      if (!liveToken || !liveUser || !navigator.onLine) return;

      const immediateTrigger = options?.immediateTrigger ?? null;
      if (syncInFlightRef.current) {
        if (immediateTrigger === 'push_received') {
          queuedImmediateSyncRef.current = 'push_received';
        } else if (loadPendingQueue(liveUser.instituteId, liveUser.id).length > 0) {
          queuedImmediateSyncRef.current = queuedImmediateSyncRef.current || 'pending_due';
        }
        return;
      }

      const queued = loadPendingQueue(liveUser.instituteId, liveUser.id);
      const decision = evaluateAutoSyncDue({
        isOnline: navigator.onLine,
        hasSession: true,
        isSyncing: syncInFlightRef.current,
        pendingCount: queued.length,
        nowMs: Date.now(),
        lastSyncAtMs: lastAutoSyncAtRef.current,
        lastFailedAtMs: lastSyncFailedAtRef.current,
        oldestPendingQueuedAtMs: getOldestPendingTimestampMs(queued),
        reconnectedOnline: Boolean(options?.isReconnectEvent),
        immediateTrigger,
      });

      if (decision.shouldSync) {
        const forceFull =
          Boolean(options?.forceFullReload) ||
          decision.reason === 'app_open' ||
          decision.reason === 'push_received';
        void flushSyncQueueRef.current(liveToken, liveUser, queued, undefined, forceFull);
      }
    };

    const appOpenScopeKey = `${currentUser.instituteId}:${currentUser.id}`;
    const shouldRunAppOpenSync = appOpenSyncedKeyRef.current !== appOpenScopeKey;
    appOpenSyncedKeyRef.current = appOpenScopeKey;

    if (isOnline) {
      triggerSyncCheck({
        isReconnectEvent: reconnected,
        immediateTrigger: shouldRunAppOpenSync ? 'app_open' : null,
        forceFullReload: shouldRunAppOpenSync,
      });
    }

    const heartbeat = window.setInterval(() => {
      triggerSyncCheck();
    }, AUTO_SYNC_HEARTBEAT_MS);

    const flushPendingBeforeUnload = () => {
      if (immediateFlushTimerRef.current !== null) {
        window.clearTimeout(immediateFlushTimerRef.current);
        immediateFlushTimerRef.current = null;
      }
      const liveToken = tokenRef.current;
      const liveUser = userRef.current;
      if (!liveToken || !liveUser || !navigator.onLine || syncInFlightRef.current) return;
      const pending = loadPendingQueue(liveUser.instituteId, liveUser.id);
      if (pending.length === 0) return;

      if (authModeRef.current === 'server') {
        try {
          const batch = pending.slice(0, 100);
          const bodyStr = JSON.stringify({ mutations: batch });
          if (bodyStr.length <= 60_000) {
            void fetch('/api/institute/sync', {
              method: 'POST',
              credentials: 'include',
              keepalive: true,
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${liveToken}`,
              },
              body: bodyStr,
            }).then(async (res) => {
              if (!res.ok) return;
              const data = (await res.json().catch(() => null)) as {
                ackedIds?: string[];
                bundle?: InstituteBundle;
              } | null;
              if (!data) return;
              const latest = loadPendingQueue(liveUser.instituteId, liveUser.id);
              const { remainingQueue, bundle: nextBundle } = reconcileServerSyncResponse({
                serverBundle: data.bundle,
                latestQueue: latest,
                ackedIds: data.ackedIds || [],
                actorName: liveUser.displayName,
                applyMutation: applyOptimisticMutation,
              });
              const saved = savePendingQueue(liveUser.instituteId, liveUser.id, remainingQueue);
              pendingQueueRef.current = saved;
              setPendingQueue(saved);
              if (nextBundle) {
                bundleRef.current = nextBundle;
                saveCachedBundle(liveUser.instituteId, liveUser.id, nextBundle);
                setBundle(nextBundle);
              }
            }).catch(() => {
              // Offline / interrupted — mutations remain safely queued in localStorage
            });
            return;
          }
        } catch {
          // Fall back to regular flush below
        }
      }
      void flushSyncQueueRef.current(liveToken, liveUser, pending, undefined, false);
    };

    const onVisibilityOrResume = (evt: Event) => {
      if (evt.type === 'pagehide') {
        wasHiddenRef.current = true;
        flushPendingBeforeUnload();
        return;
      }
      if (document.visibilityState === 'hidden') {
        wasHiddenRef.current = true;
        flushPendingBeforeUnload();
        return;
      }
      const resumedFromHidden = evt.type === 'visibilitychange' && wasHiddenRef.current;
      if (evt.type === 'visibilitychange') {
        wasHiddenRef.current = false;
      }
      const elapsedSinceLastSync =
        lastAutoSyncAtRef.current === null ? Infinity : Date.now() - lastAutoSyncAtRef.current;
      const immediateOnResume =
        resumedFromHidden && elapsedSinceLastSync >= AUTO_SYNC_RESUME_DEBOUNCE_MS
          ? 'app_open'
          : null;
      triggerSyncCheck({
        isReconnectEvent: evt.type === 'online',
        immediateTrigger: immediateOnResume,
        forceFullReload: immediateOnResume !== null,
      });
    };

    const unsubscribePushSync = subscribeToPushSyncEvents((pushEvt) => {
      if (pushEvt.tab && VALID_TABS.includes(pushEvt.tab as NavTab)) {
        if (pushEvt.type === 'EDUNEX_NOTIFICATION_CLICK') {
          navigateToTab(pushEvt.tab as NavTab);
        }
      }
      triggerSyncCheck({
        immediateTrigger: 'push_received',
        forceFullReload: true,
      });
    });

    window.addEventListener('online', onVisibilityOrResume);
    window.addEventListener('focus', onVisibilityOrResume);
    window.addEventListener('pagehide', onVisibilityOrResume);
    document.addEventListener('visibilitychange', onVisibilityOrResume);

    return () => {
      window.clearInterval(heartbeat);
      if (immediateFlushTimerRef.current !== null) {
        window.clearTimeout(immediateFlushTimerRef.current);
        immediateFlushTimerRef.current = null;
      }
      unsubscribePushSync();
      window.removeEventListener('online', onVisibilityOrResume);
      window.removeEventListener('focus', onVisibilityOrResume);
      window.removeEventListener('pagehide', onVisibilityOrResume);
      document.removeEventListener('visibilitychange', onVisibilityOrResume);
    };
  }, [isOnline, hasAuthToken, user?.id, user?.instituteId, navigateToTab]);

  useEffect(() => {
    if (isOnline) {
      void refreshPlatformBillingConfig();
    }
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void refreshPlatformBillingConfig();
      }
    };
    window.addEventListener('online', onFocusOrVisible);
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('online', onFocusOrVisible);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [isOnline, refreshPlatformBillingConfig]);

  const syncPendingPopoverPosition = useCallback(() => {
    if (typeof window === 'undefined' || !pendingPopoverRef.current) return;
    const rect = pendingPopoverRef.current.getBoundingClientRect();
    const next = computeHeaderPopoverPosition({
      triggerRect: rect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      panelWidth: 336,
      maxPanelHeight: 460,
    });
    setPendingPopoverPos((prev) =>
      prev &&
      prev.top === next.top &&
      prev.left === next.left &&
      prev.width === next.width &&
      prev.maxHeight === next.maxHeight
        ? prev
        : next
    );
  }, []);

  // Live countdown ticker, responsive positioning & Escape handler while Pending Sync pop-up is open
  useEffect(() => {
    if (!pendingPopoverOpen) return;
    setSyncClockNowMs(Date.now());
    syncPendingPopoverPosition();
    const timer = window.setInterval(() => {
      setSyncClockNowMs(Date.now());
    }, 1000);
    const scheduleSync = () => {
      if (pendingSyncRafRef.current !== null) return;
      pendingSyncRafRef.current = window.requestAnimationFrame(() => {
        pendingSyncRafRef.current = null;
        syncPendingPopoverPosition();
      });
    };
    const onScroll = (e: Event) => {
      if (
        pendingPopoverPanelRef.current &&
        e.target instanceof Node &&
        pendingPopoverPanelRef.current.contains(e.target)
      ) {
        return;
      }
      scheduleSync();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setPendingPopoverOpen(false);
      }
    };
    window.addEventListener('resize', scheduleSync);
    window.addEventListener('orientationchange', scheduleSync);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('orientationchange', scheduleSync);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', onKeyDown);
      if (pendingSyncRafRef.current !== null) {
        window.cancelAnimationFrame(pendingSyncRafRef.current);
        pendingSyncRafRef.current = null;
      }
    };
  }, [pendingPopoverOpen, syncPendingPopoverPosition]);

  // Global Cmd+K / Ctrl+K shortcut for Quick Search
  useEffect(() => {
    if (!token || !user || !bundle) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [token, user, bundle]);

  useEffect(() => {
    if (!token || !user || user.role !== 'parent' || authMode !== 'server' || !isOnline) {
      return;
    }
    const key = `${user.instituteId}:${user.id}`;
    if (parentFamilyLoadedKeyRef.current === key) return;
    parentFamilyLoadedKeyRef.current = key;
    let cancelled = false;
    fetch('/api/parent/family-institutes', {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { institutes?: ParentFamilyInstituteSummary[] } | null) => {
        if (!cancelled && Array.isArray(data?.institutes)) {
          setParentFamilyInstitutes(data.institutes);
        }
      })
      .catch(() => {
        parentFamilyLoadedKeyRef.current = null;
      });
    return () => {
      cancelled = true;
    };
  }, [token, user, authMode, isOnline]);

  // Notification center feed, read state, live sync alerts, and Web Push lifecycle
  useEffect(() => {
    if (!user) {
      setReadNotificationIds([]);
      setNotificationPrefs({ ...DEFAULT_NOTIFICATION_PREFERENCES });
      prevNotificationFeedRef.current = null;
      dispatchedNotificationIdsRef.current.clear();
      dispatchedTagTimestampsRef.current.clear();
      void syncAppBadge(0);
      return;
    }
    setReadNotificationIds(loadReadNotificationIds(user.instituteId, user.id));
    setNotificationPrefs(loadNotificationPreferences(user.instituteId, user.id));
  }, [user?.instituteId, user?.id]);

  useEffect(() => {
    if (!token || !user) {
      setServerPushStatus(null);
      return;
    }
    let cancelled = false;
    let inFlight = false;
    let lastCheckedAt = 0;

    const syncDevicePush = async (force = false) => {
      if (cancelled || inFlight) return;
      const now = Date.now();
      if (!force && now - lastCheckedAt < 30_000) return;
      inFlight = true;
      lastCheckedAt = now;
      try {
        const [diag, srv] = await Promise.all([
          getNotificationDiagnostics(),
          authMode === 'server' && isOnline ? fetchServerPushStatus(token) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setNotificationDiagnostics(diag);
        setServerPushStatus(srv);

        if (
          authMode === 'server' &&
          isOnline &&
          diag.permission === 'granted' &&
          srv?.vapidConfigured &&
          srv.vapidPublicKey
        ) {
          const keyMismatch = await hasMismatchedLocalPushSubscription(srv.vapidPublicKey);
          if (cancelled) return;

          if (!srv.currentDeviceSubscribed || keyMismatch) {
            const reg = await registerWebPushSubscription(token, srv.vapidPublicKey);
            if (!cancelled && reg.subscribed) {
              const updated = await fetchServerPushStatus(token);
              if (!cancelled && updated) setServerPushStatus(updated);
            }
          }

          if (isSuperAdmin && user.instituteId !== '__platform_owner__') {
            const ownerSrv = await fetchServerPushStatus(token, 'owner');
            if (
              !cancelled &&
              ownerSrv?.vapidConfigured &&
              ownerSrv.vapidPublicKey &&
              (!ownerSrv.currentDeviceSubscribed || keyMismatch)
            ) {
              await registerWebPushSubscription(token, ownerSrv.vapidPublicKey, { scope: 'owner' });
            }
          }
        }
      } finally {
        inFlight = false;
      }
    };

    void syncDevicePush(true);

    const onOnline = () => {
      void syncDevicePush(true);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void syncDevicePush(false);
      }
    };
    const onControllerChange = () => {
      void syncDevicePush(true);
    };

    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    }

    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      }
    };
  }, [token, user?.id, user?.instituteId, authMode, isOnline, isSuperAdmin]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('tab')) {
      params.delete('tab');
      const qs = params.toString();
      window.history.replaceState(
        null,
        '',
        `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`
      );
    }

    const navigateFromNotification = (rawTab?: unknown) => {
      if (typeof rawTab === 'string' && VALID_TABS.includes(rawTab as NavTab)) {
        navigateToTab(rawTab as NavTab);
      }
    };

    const onCustomClick = (evt: Event) => {
      const detail = (evt as CustomEvent<{ tab?: string }>).detail;
      navigateFromNotification(detail?.tab);
    };
    const onSwMessage = (evt: MessageEvent) => {
      const data = evt.data as { type?: string; tab?: string } | null;
      if (data?.type === 'EDUNEX_NOTIFICATION_CLICK') {
        navigateFromNotification(data.tab);
      }
    };

    window.addEventListener('edunex:notification-click', onCustomClick);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage);
    }
    return () => {
      window.removeEventListener('edunex:notification-click', onCustomClick);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage);
      }
    };
  }, [navigateToTab]);

  const notificationFeed = useMemo(() => {
    const targetBundle = activeWorkspaceBundle || bundle;
    if (!targetBundle || !user) return [];
    return buildNotificationFeed({ bundle: targetBundle, user, effectiveRole });
  }, [activeWorkspaceBundle, bundle, user, effectiveRole]);

  const readNotificationIdSet = useMemo(() => new Set(readNotificationIds), [readNotificationIds]);

  const unreadNotificationsCount = useMemo(
    () => countUnreadNotifications(notificationFeed, readNotificationIdSet),
    [notificationFeed, readNotificationIdSet]
  );

  useEffect(() => {
    void syncAppBadge(unreadNotificationsCount);
  }, [unreadNotificationsCount]);

  useEffect(() => {
    if (!user || !bundle) return;
    const scopeKey = `${user.instituteId}:${user.id}:${effectiveRole}:${
      effectiveRole === 'parent' ? activeParentStudent?.id || '' : ''
    }`;
    const prev = prevNotificationFeedRef.current;
    if (!prev || prev.scopeKey !== scopeKey) {
      prevNotificationFeedRef.current = { scopeKey, feed: notificationFeed };
      return;
    }

    const newlyArrived = diffNewNotifications(prev.feed, notificationFeed);
    prevNotificationFeedRef.current = { scopeKey, feed: notificationFeed };
    if (newlyArrived.length === 0) return;

    const now = Date.now();
    const COOLDOWN_MS = 120_000;
    const eligible = filterPushEligibleNotifications({
      items: newlyArrived,
      readIds: readNotificationIdSet,
      prefs: notificationPrefs,
      dispatchedIds: dispatchedNotificationIdsRef.current,
    }).filter((item) => {
      const lastSent = dispatchedTagTimestampsRef.current.get(item.tag) || 0;
      return now - lastSent >= COOLDOWN_MS;
    });

    if (eligible.length === 0) return;

    // Mark all eligible items dispatched immediately so re-syncs never spam them again
    eligible.forEach((item) => {
      dispatchedNotificationIdsRef.current.add(item.id);
      dispatchedTagTimestampsRef.current.set(item.tag, now);
    });

    if (eligible.length === 1) {
      const item = eligible[0];
      void dispatchCampusPushNotification(item.title, item.body, {
        tab: item.tab,
        itemId: item.itemId,
        tag: item.tag,
        renotify: item.severity === 'urgent',
        requireInteraction: false,
      });
      return;
    }

    // Group multiple simultaneous arrivals into a single calm summary notification
    const lastSummary = dispatchedTagTimestampsRef.current.get('edunex-summary') || 0;
    if (now - lastSummary < COOLDOWN_MS) return;
    dispatchedTagTimestampsRef.current.set('edunex-summary', now);
    const first = eligible[0];
    void dispatchCampusPushNotification(
      `${eligible.length} new campus alerts`,
      `${first.title} and ${eligible.length - 1} more in ${bundle.institute.name}.`,
      {
        tab: first.tab,
        itemId: first.itemId,
        tag: 'edunex-summary',
        renotify: false,
        requireInteraction: false,
      }
    );
  }, [user, bundle, effectiveRole, activeParentStudent?.id, notificationFeed, notificationPrefs, readNotificationIdSet]);

  const handleUpdateNotificationPrefs = useCallback(
    (next: NotificationPreferences) => {
      if (!user) return;
      const saved = saveNotificationPreferences(user.instituteId, user.id, next);
      setNotificationPrefs(saved);
    },
    [user]
  );

  const handleMarkNotificationRead = useCallback(
    (id: string) => {
      if (!user) return;
      setReadNotificationIds((prev) => {
        if (prev.includes(id)) return prev;
        return saveReadNotificationIds(user.instituteId, user.id, [...prev, id]);
      });
    },
    [user]
  );

  const handleMarkAllNotificationsRead = useCallback(() => {
    if (!user) return;
    setReadNotificationIds((prev) =>
      saveReadNotificationIds(user.instituteId, user.id, [
        ...prev,
        ...notificationFeed.map((i) => i.id),
      ])
    );
    showToast('All notifications marked as read.');
  }, [user, notificationFeed, showToast]);

  const handleEnablePushAlerts = useCallback(async () => {
    setEnablingPush(true);
    try {
      const perm = await requestPushPermission();
      const diag = await getNotificationDiagnostics();
      setNotificationDiagnostics(diag);

      if (perm !== 'granted') {
        showToast(
          diag.inIframe
            ? 'Open EduNex in a direct browser tab or installed app to allow OS notifications.'
            : perm === 'denied'
            ? 'Notifications blocked in browser settings. Allow notifications for this site.'
            : 'Notification permission not granted yet.'
        );
        return;
      }

      let serverSubscribed = false;
      let serverReason: string | undefined;
      if (tokenRef.current && authModeRef.current === 'server') {
        const srv = await fetchServerPushStatus(tokenRef.current);
        if (srv?.vapidConfigured && srv.vapidPublicKey) {
          const subRes = await registerWebPushSubscription(tokenRef.current, srv.vapidPublicKey);
          serverSubscribed = subRes.subscribed;
          if (!subRes.subscribed) {
            serverReason = subRes.reason;
          }
          if (isSuperAdmin && user?.instituteId && user.instituteId !== '__platform_owner__') {
            await registerWebPushSubscription(tokenRef.current, srv.vapidPublicKey, {
              scope: 'owner',
            });
          }
        }
        const refreshed = await fetchServerPushStatus(tokenRef.current);
        setServerPushStatus(refreshed);
      }

      await dispatchCampusPushNotification(
        `${bundleRef.current?.institute.name || 'EduNex'} Alerts Enabled`,
        serverSubscribed
          ? 'This device is now registered for campus push notifications.'
          : 'Browser & in-app alerts are active while EduNex is open.',
        { tab: 'calendar', tag: 'edunex-enabled' }
      );
      showToast(
        serverSubscribed
          ? 'Push notifications enabled for this device.'
          : serverReason
          ? `Browser notifications enabled, but server push registration failed: ${serverReason}`
          : 'Browser notifications enabled.'
      );
    } finally {
      setEnablingPush(false);
    }
  }, [showToast, isSuperAdmin, user?.instituteId]);

  const handleSendTestAlert = useCallback(async () => {
    setTestingPush(true);
    try {
      const instName = bundleRef.current?.institute.name || 'EduNex';
      if (
        tokenRef.current &&
        authModeRef.current === 'server' &&
        serverPushStatus?.vapidConfigured &&
        serverPushStatus.currentDeviceSubscribed
      ) {
        const serverRes = await sendServerTestPush(tokenRef.current, {
          title: `${instName} Test Push`,
          body: 'Background Web Push delivery is active for your account.',
        });
        if (serverRes.ok && serverRes.sent > 0) {
          showToast('Test push sent to your registered device.');
          return;
        }
      }
      const localOk = await dispatchCampusPushNotification(
        `${instName} Test Alert`,
        'Campus notifications are working on this browser.',
        { tab: 'calendar', tag: 'edunex-test', renotify: true }
      );
      showToast(
        localOk
          ? 'Test browser notification sent.'
          : 'In-app alerts are ready. Allow browser notifications in a direct tab for OS popups.'
      );
    } finally {
      setTestingPush(false);
    }
  }, [serverPushStatus, showToast]);

  const handleAuthenticated = async (payload: {
    token: string;
    user: SessionUser;
    institute: Institute;
    authMode?: 'firebase' | 'server';
    isSuperAdmin?: boolean;
    isOwnerSession?: boolean;
    parentFamilyInstitutes?: ParentFamilyInstituteSummary[];
  }) => {
    explicitLogoutRef.current = false;
    setPendingGoogleSetup(null);
    if (typeof window !== 'undefined' && window.location.pathname !== '/') {
      window.history.replaceState({ view: 'portal' }, '', '/');
    }
    setPublicPage('home');
    const nextMode = payload.authMode || 'server';
    setAuthMode(nextMode);
    authModeRef.current = nextMode;
    setSyncError(null);
    setToken(payload.token);
    tokenRef.current = payload.token;
    setUser(payload.user);
    setIsSuperAdmin(Boolean(payload.isSuperAdmin));
    if (Array.isArray(payload.parentFamilyInstitutes)) {
      setParentFamilyInstitutes(payload.parentFamilyInstitutes);
      parentFamilyLoadedKeyRef.current = `${payload.user.instituteId}:${payload.user.id}`;
    } else if (payload.user.role !== 'parent') {
      setParentFamilyInstitutes([]);
      parentFamilyLoadedKeyRef.current = null;
    } else {
      parentFamilyLoadedKeyRef.current = null;
    }
    setPreviewRole(null);
    const targetTab: NavTab = payload.isOwnerSession ? 'super_admin' : 'overview';
    navigateToTab(targetTab, { resetHistory: true });
    saveSavedSession({
      token: payload.token,
      user: payload.user,
      institute: payload.institute,
      authMode: nextMode,
      activeTab: targetTab,
      savedAt: new Date().toISOString(),
    });

    const cached = loadCachedBundle(payload.user.instituteId, payload.user.id);
    const queued = loadPendingQueue(payload.user.instituteId, payload.user.id);
    pendingQueueRef.current = queued;
    setPendingQueue(queued);
    appOpenSyncedKeyRef.current = `${payload.user.instituteId}:${payload.user.id}`;
    if (cached) {
      const hydrated =
        queued.length > 0
          ? reconcileBundleWithPendingQueue({
              baseBundle: cached,
              pendingQueue: queued,
              actorName: payload.user.displayName,
              applyMutation: applyOptimisticMutation,
              isLocalCache: true,
            }).bundle
          : cached;
      bundleRef.current = hydrated;
      setBundle(hydrated);
    }
    await flushSyncQueue(payload.token, payload.user, queued, nextMode, true);
  };

  const handleSwitchParentInstitute = async (targetInstituteId: string) => {
    if (!token || !user || user.role !== 'parent') return;
    if (targetInstituteId === user.instituteId || switchingInstituteId) return;
    setSwitchingInstituteId(targetInstituteId);
    try {
      const res = await fetch('/api/auth/switch-institute', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ instituteId: targetInstituteId }),
      });
      const data = (await res.json().catch(() => null)) as {
        error?: string;
        token?: string;
        user?: SessionUser;
        institute?: Institute;
        parentFamilyInstitutes?: ParentFamilyInstituteSummary[];
      } | null;
      if (!res.ok || !data?.token || !data?.user || !data?.institute) {
        throw new Error(data?.error || 'Could not switch institute');
      }
      loadedAttScopesRef.current.clear();
      setOverviewTarget(null);
      setSyncError(null);
      setToken(data.token);
      tokenRef.current = data.token;
      setUser(data.user);
      userRef.current = data.user;
      if (Array.isArray(data.parentFamilyInstitutes)) {
        setParentFamilyInstitutes(data.parentFamilyInstitutes);
        parentFamilyLoadedKeyRef.current = `${data.user.instituteId}:${data.user.id}`;
      }
      saveSavedSession({
        token: data.token,
        user: data.user,
        institute: data.institute,
        authMode: 'server',
        activeTab: 'overview',
        savedAt: new Date().toISOString(),
      });
      navigateToTab('overview', { resetHistory: true });
      const cached = loadCachedBundle(data.user.instituteId, data.user.id);
      const queued = loadPendingQueue(data.user.instituteId, data.user.id);
      pendingQueueRef.current = queued;
      setPendingQueue(queued);
      if (cached) {
        const hydrated =
          queued.length > 0
            ? reconcileBundleWithPendingQueue({
                baseBundle: cached,
                pendingQueue: queued,
                actorName: data.user.displayName,
                applyMutation: applyOptimisticMutation,
                isLocalCache: true,
              }).bundle
            : cached;
        bundleRef.current = hydrated;
        setBundle(hydrated);
      } else {
        bundleRef.current = null;
        setBundle(null);
      }
      await flushSyncQueue(data.token, data.user, queued, 'server', true);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Could not switch institute');
    } finally {
      setSwitchingInstituteId(null);
    }
  };

  const handleLogout = () => {
    explicitLogoutRef.current = true;
    setPendingGoogleSetup(null);
    void fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }).catch(() => {});
    if (authMode === 'firebase' || auth.currentUser) {
      void signOut(auth).catch(() => {});
    }
    clearSavedSession();
    setAuthMode('server');
    authModeRef.current = 'server';
    setToken(null);
    tokenRef.current = null;
    setUser(null);
    userRef.current = null;
    bundleRef.current = null;
    setBundle(null);
    setParentFamilyInstitutes([]);
    parentFamilyLoadedKeyRef.current = null;
    setSwitchingInstituteId(null);
    setPreviewRole(null);
    setIsSuperAdmin(false);
    setSettingsSection('general');
    setPendingQueue([]);
    pendingQueueRef.current = [];
    syncInFlightRef.current = false;
    queuedImmediateSyncRef.current = null;
    if (immediateFlushTimerRef.current !== null) {
      window.clearTimeout(immediateFlushTimerRef.current);
      immediateFlushTimerRef.current = null;
    }
    appOpenSyncedKeyRef.current = null;
    lastAutoSyncAtRef.current = null;
    setLastAutoSyncAtMs(null);
    lastSyncFailedAtRef.current = null;
    pendingToastShownRef.current = false;
    loadedAttScopesRef.current.clear();
    setLoadingAttendanceScope(false);
    setSearchModalOpen(false);
  };

  const handleLoadAttendanceScope = useCallback(
    async (params: {
      date?: string;
      month?: string;
      sectionId?: string;
      includeTeachers?: boolean;
      includeLeaves?: boolean;
    }) => {
      const authToken = tokenRef.current;
      const currentUser = userRef.current;
      if (!authToken || !currentUser || authModeRef.current === 'firebase') return;
      const targetKey = `${currentUser.instituteId}:${params.date || params.month || ''}:${params.sectionId || 'all'}:${params.includeTeachers ? '1' : '0'}:${params.includeLeaves ? '1' : '0'}`;
      if (loadedAttScopesRef.current.has(targetKey)) return;
      loadedAttScopesRef.current.add(targetKey);

      const qs = new URLSearchParams();
      if (params.date) qs.set('date', params.date);
      if (params.month) qs.set('month', params.month);
      if (params.sectionId && params.sectionId !== 'all') qs.set('sectionId', params.sectionId);
      if (params.includeTeachers) qs.set('includeTeachers', 'true');
      if (params.includeLeaves) qs.set('includeLeaves', 'true');

      setLoadingAttendanceScope(true);
      try {
        const res = await fetch(`/api/attendance?${qs.toString()}`, {
          credentials: 'include',
          headers: { Authorization: `Bearer ${authToken}` },
        });
        if (!res.ok) {
          loadedAttScopesRef.current.delete(targetKey);
          return;
        }
        const payload = (await res.json()) as {
          attendance?: InstituteBundle['attendance'];
          teacherAttendance?: InstituteBundle['teacherAttendance'];
          leaveRequests?: InstituteBundle['leaveRequests'];
        };
        const current = bundleRef.current;
        if (!current) return;
        const merged: InstituteBundle = {
          ...current,
          attendance: mergeAttendanceRecords(current.attendance || [], payload.attendance || []),
          teacherAttendance: mergeTeacherAttendanceRecords(
            current.teacherAttendance || [],
            payload.teacherAttendance || []
          ),
          leaveRequests: mergeLeaveRecords(current.leaveRequests || [], payload.leaveRequests || []),
        };
        bundleRef.current = merged;
        saveCachedBundle(currentUser.instituteId, currentUser.id, merged);
        setBundle(merged);
      } catch {
        loadedAttScopesRef.current.delete(targetKey);
      } finally {
        setLoadingAttendanceScope(false);
      }
    },
    []
  );

  const commitBatchMutations = useCallback(
    (
      items: Array<{ type: PendingSyncMutation['type']; payloadData: unknown }>,
      notice?: string
    ): boolean => {
      const currentBundle = bundleRef.current;
      if (!user || !currentBundle || items.length === 0) return false;

      const stamp = Date.now();
      const mutations: PendingSyncMutation[] = items.map((item, idx) => {
        const rand = Math.random().toString(36).slice(2, 5);
        let payload = item.payloadData;
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const rec = payload as Record<string, unknown>;
          if (!rec.id) {
            if (item.type === 'UPSERT_STUDENT') {
              payload = { ...rec, id: `stu-${stamp + idx}-${rand}` };
            } else if (item.type === 'UPSERT_CLASS') {
              payload = { ...rec, id: `cls-${stamp + idx}-${rand}` };
            } else if (item.type === 'UPSERT_TEACHER') {
              payload = { ...rec, id: `tch-${stamp + idx}-${rand}` };
            } else if (item.type === 'UPSERT_SUBJECT') {
              payload = { ...rec, id: `sub-${stamp + idx}-${rand}` };
            }
          }
        }
        return {
          mutationId: `mut-${stamp}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
          type: item.type,
          payload,
          queuedAt: new Date().toISOString(),
        };
      });

      let optimisticBundle: InstituteBundle = currentBundle;
      try {
        for (const mutation of mutations) {
          optimisticBundle = applyOptimisticMutation(optimisticBundle, mutation, user.displayName);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to save this change.');
        return false;
      }

      optimisticBundle = {
        ...optimisticBundle,
        localAppliedMutationIds: appendLocalAppliedMutationIds(
          optimisticBundle.localAppliedMutationIds,
          mutations.map((m) => m.mutationId)
        ),
      };

      // Persist the durable pending mutation queue FIRST so bundle cache quota never drops it
      const nextQueue = savePendingQueue(user.instituteId, user.id, [
        ...loadPendingQueue(user.instituteId, user.id),
        ...mutations,
      ]);
      const queuePersisted = didLastQueueSavePersist();
      pendingQueueRef.current = nextQueue;
      setPendingQueue(nextQueue);

      bundleRef.current = optimisticBundle;
      setBundle(optimisticBundle);
      saveCachedBundle(user.instituteId, user.id, optimisticBundle);

      if (items.some((i) => i.type === 'UPDATE_INSTITUTE') && tokenRef.current) {
        saveSavedSession({
          token: tokenRef.current,
          user,
          institute: optimisticBundle.institute,
          authMode: authModeRef.current,
          activeTab: activeTabRef.current,
          savedAt: new Date().toISOString(),
        });
      }

      const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine;
      if (onlineNow && tokenRef.current) {
        if (syncInFlightRef.current) {
          queuedImmediateSyncRef.current = queuedImmediateSyncRef.current || 'pending_due';
        } else {
          if (immediateFlushTimerRef.current !== null) {
            clearTimeout(immediateFlushTimerRef.current);
          }
          immediateFlushTimerRef.current = setTimeout(() => {
            immediateFlushTimerRef.current = null;
            const liveToken = tokenRef.current;
            const liveUser = userRef.current;
            if (!liveToken || !liveUser || !navigator.onLine) return;
            if (syncInFlightRef.current) {
              queuedImmediateSyncRef.current = queuedImmediateSyncRef.current || 'pending_due';
              return;
            }
            const latestQueue = loadPendingQueue(liveUser.instituteId, liveUser.id);
            if (latestQueue.length > 0) {
              void flushSyncQueueRef.current(liveToken, liveUser, latestQueue, undefined, false);
            }
          }, 300);
        }
      }

      if (!queuePersisted) {
        showToast(
          onlineNow
            ? `${notice || 'Change applied.'} Syncing now (browser storage full).`
            : 'Browser storage full — please connect to sync this change.'
        );
      } else if (!onlineNow) {
        const shouldShowPendingNotice = !pendingToastShownRef.current;
        if (shouldShowPendingNotice) pendingToastShownRef.current = true;
        if (notice) {
          showToast(shouldShowPendingNotice ? `${notice} Saved offline — will sync.` : notice);
        } else if (shouldShowPendingNotice) {
          showToast('Saved offline — will sync when connected.');
        }
      } else if (notice) {
        showToast(notice);
      }
      return true;
    },
    [user, showToast]
  );

  const commitMutation = useCallback(
    (type: PendingSyncMutation['type'], payloadData: unknown, notice?: string) => {
      commitBatchMutations([{ type, payloadData }], notice);
    },
    [commitBatchMutations]
  );

  const describeMutation = useCallback(
    (type: PendingSyncMutation['type'], payloadData: unknown): ConfirmActionState => {
      const p = (payloadData || {}) as Record<string, unknown>;
      const keys = Object.keys(p).filter((k) => p[k] !== undefined);
      const label =
        (typeof p.name === 'string' && p.name.trim()) ||
        (typeof p.fullName === 'string' && p.fullName.trim()) ||
        (typeof p.title === 'string' && p.title.trim()) ||
        (typeof p.subject === 'string' && p.subject.trim()) ||
        (typeof p.assessmentName === 'string' && p.assessmentName.trim()) ||
        '';

      switch (type) {
        case 'DELETE_CLASS':
          return {
            variant: 'delete',
            title: 'Delete Section?',
            description:
              'Removing this section will delete its timetable slots. Are you sure you want to continue?',
            confirmLabel: 'Delete Section',
          };
        case 'DELETE_STUDENT':
          return {
            variant: 'delete',
            title: 'Delete Student Record?',
            description:
              'Removing this student will also delete their attendance, grades, fee invoices, and leave requests.',
            confirmLabel: 'Delete Student',
          };
        case 'DELETE_TEACHER':
          return {
            variant: 'delete',
            title: 'Remove Teacher?',
            description:
              'Removing this teacher will unassign them from sections and scheduled timetable periods.',
            confirmLabel: 'Delete Teacher',
          };
        case 'DELETE_GRADE':
          return {
            variant: 'delete',
            title: 'Delete Grade Entry?',
            description:
              'This assessment score will be permanently removed from the student gradebook and GPA calculations.',
            confirmLabel: 'Delete Grade',
          };
        case 'DELETE_CLASS_TEST':
          return {
            variant: 'delete',
            title: 'Delete Class Test?',
            description:
              p.deleteGrades === true
                ? `Delete "${label || 'this class test'}" and all recorded student scores for this test?`
                : `Remove "${label || 'this class test'}" from saved class tests?`,
            confirmLabel: 'Delete Test',
          };
        case 'DELETE_CALENDAR_EVENT':
          return {
            variant: 'delete',
            title: 'Delete Calendar Event?',
            description: 'This event will be removed from the campus schedule.',
            confirmLabel: 'Delete Event',
          };
        case 'DELETE_TIMETABLE_SLOT':
          return {
            variant: 'delete',
            title: 'Delete Timetable Period?',
            description: 'This class period will be removed from the weekly timetable.',
            confirmLabel: 'Delete Slot',
          };
        case 'UPSERT_CLASS': {
          const secId = typeof p.id === 'string' ? p.id : '';
          const existingSec = secId ? bundle?.classes.find((c) => c.id === secId) : undefined;
          const isSubjectsOnly =
            keys.includes('subjects') &&
            keys.every((k) => k === 'id' || k === 'subjects');
          if (isSubjectsOnly && Array.isArray(p.subjects)) {
            const nextSubs = p.subjects.map((s) => String(s).trim()).filter(Boolean);
            const prevLower = new Set((existingSec?.subjects || []).map((s) => s.toLowerCase()));
            const addedSubs = nextSubs.filter((s) => !prevLower.has(s.toLowerCase()));
            const secLabel = existingSec?.name || 'this section';
            if (addedSubs.length === 1) {
              return {
                variant: 'save',
                title: 'Save Subject?',
                description: `Add subject "${addedSubs[0]}" to ${secLabel}?`,
                confirmLabel: 'Save Subject',
              };
            }
            return {
              variant: 'save',
              title: 'Save Section Subjects?',
              description: `Save updated subjects for ${secLabel}?`,
              confirmLabel: 'Save Subjects',
            };
          }
          const secName =
            label ||
            (typeof p.gradeLevel === 'string' && typeof p.section === 'string'
              ? `${p.gradeLevel.trim()} - ${p.section.trim()}`
              : '');
          return {
            variant: 'save',
            title: existingSec ? 'Save Section Changes?' : 'Save Section?',
            description: secName
              ? `Save section "${secName}"?`
              : 'Save this class section record?',
            confirmLabel: 'Save Section',
          };
        }
        case 'UPSERT_STUDENT': {
          const existingStu =
            typeof p.id === 'string'
              ? bundle?.students.find((s) => s.id === p.id)
              : undefined;
          return {
            variant: 'save',
            title: existingStu ? 'Save Student Changes?' : 'Save Student?',
            description: label
              ? `Save student details for "${label}"?`
              : 'Save changes to this student record?',
            confirmLabel: 'Save Student',
          };
        }
        case 'UPSERT_TEACHER': {
          const existingTch =
            typeof p.id === 'string'
              ? bundle?.teachers.find((t) => t.id === p.id)
              : undefined;
          return {
            variant: 'save',
            title: existingTch ? 'Save Teacher Changes?' : 'Save Teacher?',
            description: label
              ? `Save teacher profile for "${label}"?`
              : 'Save changes to this teacher profile?',
            confirmLabel: 'Save Teacher',
          };
        }
        case 'UPSERT_ATTENDANCE':
          return {
            variant: 'save',
            title: 'Save Attendance?',
            description: `Record "${String(p.status || 'present')}" attendance for ${String(
              p.date || 'today'
            )}?`,
            confirmLabel: 'Save Attendance',
          };
        case 'UPSERT_BATCH_ATTENDANCE': {
          const count = Array.isArray(p.entries) ? p.entries.length : 0;
          return {
            variant: 'save',
            title: 'Save Batch Attendance?',
            description: `Mark ${count} visible student(s) present for daily roll call?`,
            confirmLabel: 'Save Roll Call',
          };
        }
        case 'UPSERT_TEACHER_ATTENDANCE':
          return {
            variant: 'save',
            title: 'Save Teacher Attendance?',
            description: `Record teacher attendance status "${String(p.status || 'present')}"?`,
            confirmLabel: 'Save Attendance',
          };
        case 'UPSERT_GRADE':
          return {
            variant: 'save',
            title: 'Save Grade?',
            description: label
              ? `Save assessment grade for "${label}"?`
              : 'Save this assessment grade?',
            confirmLabel: 'Save Grade',
          };
        case 'UPSERT_BATCH_GRADES': {
          const count = Array.isArray(p.entries) ? p.entries.length : 0;
          return {
            variant: 'save',
            title: 'Save Section Test Scores?',
            description: `Save ${count} student score(s) to the gradebook?`,
            confirmLabel: 'Save Scores',
          };
        }
        case 'UPSERT_CLASS_TEST':
          return {
            variant: 'save',
            title: 'Save Class Test?',
            description: label
              ? `Save class test "${label}"?`
              : 'Save this class test record?',
            confirmLabel: 'Save Class Test',
          };
        case 'UPSERT_HOMEWORK':
          return {
            variant: 'save',
            title: 'Save Homework?',
            description: label
              ? `Save homework assignment "${label}"?`
              : 'Save this homework assignment?',
            confirmLabel: 'Save Homework',
          };
        case 'TOGGLE_HOMEWORK_SUBMISSION':
          return {
            variant: 'save',
            title: 'Update Homework Status?',
            description: `Mark this homework submission as "${String(p.status || 'submitted')}"?`,
            confirmLabel: 'Save Status',
          };
        case 'UPSERT_FEE':
          return {
            variant: 'save',
            title: 'Save Fee Invoice?',
            description: label
              ? `Save fee invoice "${label}"?`
              : 'Save this student fee invoice?',
            confirmLabel: 'Save Invoice',
          };
        case 'RECORD_FEE_PAYMENT': {
          const paid = Number(p.paymentAmount || 0);
          const disc = Number(p.discount || 0);
          const paidByText =
            typeof p.paidBy === 'string' && p.paidBy.trim() ? ` by ${p.paidBy.trim()}` : '';
          const discText = disc > 0 ? ` with Rs ${disc} discount` : '';
          return {
            variant: 'save',
            title: 'Record Fee Payment?',
            description: `Record a payment of Rs ${paid}${discText}${paidByText} via ${String(
              p.paymentMethod || 'payment'
            )}?`,
            confirmLabel: 'Save Payment',
          };
        }
        case 'REVOKE_FEE': {
          const isRevokePayment = p.mode === 'revoke_payment';
          return {
            variant: 'delete',
            title: isRevokePayment ? 'Revoke Recorded Payment?' : 'Waive Fee for This Month?',
            description: isRevokePayment
              ? `Reset paid amount back to Rs 0${label ? ` for "${label}"` : ''} and mark it unpaid again?`
              : `Waive this fee (Rs 0)${label ? ` for "${label}"` : ''}? The student will not be charged for this month and Monthly Run will skip them.`,
            confirmLabel: isRevokePayment ? 'Revoke Payment' : 'Waive Fee (Rs 0)',
          };
        }
        case 'DELETE_FEE':
          return {
            variant: 'delete',
            title: 'Remove Fee Invoice?',
            description: label
              ? `Permanently remove "${label}" from the fee ledger?`
              : 'Permanently remove this fee invoice from the fee ledger?',
            confirmLabel: 'Remove Fee',
          };
        case 'GENERATE_MONTHLY_FEES':
          return {
            variant: 'save',
            title: 'Generate Monthly Fee Ledgers?',
            description: `Create missing monthly fee invoices for active students for ${String(
              p.month || 'this month'
            )}? Existing invoices will be skipped.`,
            confirmLabel: 'Generate Invoices',
          };
        case 'ISSUE_FAMILY_FEES':
          return {
            variant: 'save',
            title: 'Issue Family Monthly Fees?',
            description: `Create missing monthly fee invoices for all linked children in this family for ${String(
              p.month || 'this month'
            )}?`,
            confirmLabel: 'Issue Family Fees',
          };
        case 'RECORD_FAMILY_FEE_PAYMENT': {
          const famPaid = Number(p.paymentAmount || 0);
          const famDisc = Number(p.discount || 0);
          const famDiscText = famDisc > 0 ? ` and Rs ${famDisc} discount` : '';
          return {
            variant: 'save',
            title: 'Record Combined Family Payment?',
            description: `Apply Rs ${famPaid}${famDiscText} across this family's pending invoices (oldest due first)?`,
            confirmLabel: 'Record Family Payment',
          };
        }
        case 'UPSERT_PAYROLL':
          return {
            variant: 'save',
            title: 'Save Payroll Record?',
            description: `Confirm saving payroll for ${String(p.month || 'this month')}?`,
            confirmLabel: 'Save Payroll',
          };
        case 'UPSERT_CALENDAR_EVENT':
          return {
            variant: 'save',
            title: 'Save Calendar Event?',
            description: label
              ? `Save calendar event "${label}"?`
              : 'Save this calendar event?',
            confirmLabel: 'Save Event',
          };
        case 'CREATE_ANNOUNCEMENT':
          return {
            variant: 'save',
            title: 'Publish Announcement?',
            description: label
              ? `Publish notice "${label}" to selected campus roles?`
              : 'Publish this campus announcement?',
            confirmLabel: 'Publish Notice',
          };
        case 'UPSERT_TIMETABLE_SLOT':
          return {
            variant: 'save',
            title: 'Save Timetable Period?',
            description: label
              ? `Save "${label}" (${String(p.dayOfWeek || '')} Period ${String(
                  p.periodNumber || ''
                )}) to the weekly timetable?`
              : 'Save this timetable period?',
            confirmLabel: 'Save Period',
          };
        case 'SUBMIT_LEAVE_REQUEST':
          return {
            variant: 'save',
            title: 'Submit Leave Request?',
            description: `Submit leave request from ${String(p.startDate || '')} to ${String(
              p.endDate || ''
            )}?`,
            confirmLabel: 'Submit Leave',
          };
        case 'REVIEW_LEAVE_REQUEST':
          return {
            variant: 'save',
            title: `${p.status === 'approved' ? 'Approve' : 'Reject'} Leave Request?`,
            description:
              p.status === 'approved'
                ? 'Approve this leave request and automatically mark requested school days as Leave (any absent marks on those days will switch to Leave and remain editable)?'
                : 'Mark this leave request as rejected?',
            confirmLabel: p.status === 'approved' ? 'Approve Leave' : 'Reject Leave',
          };
        case 'UPDATE_INSTITUTE': {
          const isClassCatalogOnly =
            keys.length > 0 && keys.every((k) => k === 'classCatalog');
          if (isClassCatalogOnly && Array.isArray(p.classCatalog)) {
            const nextList = p.classCatalog.map((c) => String(c).trim()).filter(Boolean);
            const prevList = bundle?.institute.classCatalog || [];
            const prevLower = new Set(prevList.map((c) => c.toLowerCase()));
            const nextLower = new Set(nextList.map((c) => c.toLowerCase()));
            const added = nextList.filter((c) => !prevLower.has(c.toLowerCase()));
            const removed = prevList.filter((c) => !nextLower.has(c.toLowerCase()));

            if (added.length > 0 && removed.length === 0) {
              return {
                variant: 'save',
                title: added.length === 1 ? 'Save Class?' : 'Save Classes?',
                description: `Add ${added.join(', ')} to your campus classes?`,
                confirmLabel: added.length === 1 ? 'Save Class' : 'Save Classes',
              };
            }
            if (removed.length > 0 && added.length === 0) {
              return {
                variant: 'delete',
                title: removed.length === 1 ? 'Remove Class?' : 'Remove Classes?',
                description: `Remove ${removed.join(', ')} from your campus classes?`,
                confirmLabel: removed.length === 1 ? 'Remove Class' : 'Remove Classes',
              };
            }
            return {
              variant: 'save',
              title: 'Save Classes?',
              description: 'Save updated campus class list?',
              confirmLabel: 'Save Classes',
            };
          }
          const isLogoOnly =
            keys.length > 0 && keys.every((k) => k === 'logoUrl' || k === 'logoKey');
          if (isLogoOnly) {
            return {
              variant: 'save',
              title: 'Save Campus Logo?',
              description: 'Save the updated institution logo?',
              confirmLabel: 'Save Logo',
            };
          }
          return {
            variant: 'save',
            title: 'Save Institution Settings?',
            description: 'Save updated campus profile details and branding settings?',
            confirmLabel: 'Save Settings',
          };
        }
        default:
          return {
            variant: 'save',
            title: 'Confirm Save?',
            description: 'Save these changes?',
            confirmLabel: 'Confirm & Save',
          };
      }
    },
    [bundle]
  );

  const enqueueMutation = useCallback(
    (
      type: PendingSyncMutation['type'],
      payloadData: unknown,
      notice?: string,
      onConfirmed?: () => void
    ) => {
      const meta = describeMutation(type, payloadData);
      if (meta.variant !== 'delete') {
        commitMutation(type, payloadData, notice);
        onConfirmed?.();
        return;
      }
      setPendingConfirm({
        ...meta,
        type,
        payloadData,
        notice,
        onConfirmed,
      });
    },
    [describeMutation, commitMutation]
  );

  const enqueueBatchMutations = useCallback(
    (
      items: Array<{ type: PendingSyncMutation['type']; payloadData: unknown }>,
      meta: ConfirmActionState,
      notice?: string,
      onConfirmed?: () => void
    ) => {
      if (items.length === 0) return;
      if (items.length === 1) {
        enqueueMutation(items[0].type, items[0].payloadData, notice, onConfirmed);
        return;
      }
      if (meta.variant !== 'delete') {
        commitBatchMutations(items, notice);
        onConfirmed?.();
        return;
      }
      setPendingConfirm({
        ...meta,
        type: items[0].type,
        payloadData: items[0].payloadData,
        batch: items,
        notice,
        onConfirmed,
      });
    },
    [enqueueMutation, commitBatchMutations]
  );

  const openQuickAdd = useCallback(
    (
      mode: QuickAddEntityMode,
      options: {
        presetGradeLevel?: string;
        presetClassId?: string;
        onCreated: (res: QuickAddCreatedResult) => void;
      }
    ) => {
      setQuickAddState({ mode, ...options });
    },
    []
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      const nextEsheet = isEsheetPathname(window.location.pathname);
      setShowPublicEsheet(nextEsheet);
      if (!nextEsheet) {
        setPublicPage(resolvePublicPageFromPathname(window.location.pathname));
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const routeKey = showPublicEsheet
      ? 'esheet'
      : token && user
        ? 'portal'
        : pendingGoogleSetup
          ? 'create'
          : publicPage;
    applyDocumentSeo(routeKey, CANONICAL_ORIGIN);
  }, [showPublicEsheet, token, user, pendingGoogleSetup, publicPage]);

  const navigatePublicPage = useCallback(
    (nextPage: PublicPageId, options?: { role?: UserRole }) => {
      React.startTransition(() => {
        if (options?.role) {
          setPreferredLoginRole(options.role);
        }
        setShowPublicEsheet(false);
        setPublicPage(nextPage);
      });
      if (typeof window !== 'undefined') {
        const targetPath = PUBLIC_PAGE_PATHS[nextPage] || '/';
        if (window.location.pathname !== targetPath) {
          window.history.pushState({ view: nextPage }, '', targetPath);
        }
        window.scrollTo(0, 0);
      }
    },
    []
  );

  const openPublicEsheet = useCallback(() => {
    if (typeof window !== 'undefined' && !isEsheetPathname(window.location.pathname)) {
      window.history.pushState({ view: 'esheet' }, '', ESHEET_ROUTE_PATH);
    }
    React.startTransition(() => {
      setShowPublicEsheet(true);
    });
    window.scrollTo(0, 0);
  }, []);

  const closePublicEsheet = useCallback(() => {
    if (typeof window !== 'undefined' && isEsheetPathname(window.location.pathname)) {
      window.history.pushState({ view: 'portal' }, '', '/');
    }
    React.startTransition(() => {
      setShowPublicEsheet(false);
      setPublicPage('home');
    });
    window.scrollTo(0, 0);
  }, []);

  if (showPublicEsheet) {
    return (
      <div key="page-esheet" className="edunex-page-enter">
        <Suspense fallback={<div className="min-h-screen bg-[#FAF8F4]" />}>
          <PublicEsheetPage
            isAuthenticated={Boolean(token && user)}
            activeInstitute={bundle?.institute ?? null}
            authToken={token}
            esheetEnabled={isFeatureEnabled(platformBillingConfig, 'esheets')}
            onNavigate={navigatePublicPage}
            onGoToPortal={(mode) => {
              if (token && user) {
                closePublicEsheet();
              } else {
                navigatePublicPage(mode === 'create' ? 'create' : 'login');
              }
            }}
          />
        </Suspense>
      </div>
    );
  }

  if (!token || !user) {
    if (!pendingGoogleSetup && publicPage === 'home') {
      return (
        <div key="page-home" className="edunex-page-enter">
          <Suspense fallback={<div className="min-h-screen bg-[#FAF8F4]" />}>
            <PublicHomePage
              onNavigate={navigatePublicPage}
              onOpenEsheets={openPublicEsheet}
              isOnline={isOnline}
            />
          </Suspense>
        </div>
      );
    }

    if (!pendingGoogleSetup && publicPage === 'plans') {
      return (
        <div key="page-plans" className="edunex-page-enter">
          <Suspense fallback={<div className="min-h-screen bg-[#FAF8F4]" />}>
            <PublicPlansPage
              onNavigate={navigatePublicPage}
              onOpenEsheets={openPublicEsheet}
              isOnline={isOnline}
              initialConfig={platformBillingConfig}
            />
          </Suspense>
        </div>
      );
    }

    if (!pendingGoogleSetup && isLegalOrInfoPage(publicPage)) {
      return (
        <div key="page-info-shell">
          <Suspense fallback={<div className="min-h-screen bg-[#FAF8F4]" />}>
            <PublicInfoPage
              page={publicPage}
              onNavigate={navigatePublicPage}
              onOpenEsheets={openPublicEsheet}
              isOnline={isOnline}
            />
          </Suspense>
        </div>
      );
    }

    return (
      <div
        key={`page-auth-${publicPage === 'create' ? 'create' : 'login'}`}
        className="edunex-page-enter"
      >
        <AuthGate
          initialMode={publicPage === 'create' ? 'create' : 'login'}
          initialRole={preferredLoginRole}
          initialGoogleProfile={pendingGoogleSetup}
          onClearPendingGoogleSetup={() => setPendingGoogleSetup(null)}
          onOpenEsheets={openPublicEsheet}
          onNavigatePage={navigatePublicPage}
          onAuthenticated={handleAuthenticated}
        />
      </div>
    );
  }

  if (user.mustChangePassword) {
    return (
      <ForcePasswordChangeModal
        open={true}
        user={user}
        token={token}
        mandatory={true}
        onPasswordUpdated={(updatedUser, newToken) => {
          const effectiveToken = newToken || token;
          if (newToken) setToken(newToken);
          setUser(updatedUser);
          saveSavedSession({
            token: effectiveToken,
            user: updatedUser,
            institute: bundleRef.current?.institute,
            authMode,
            activeTab,
            savedAt: new Date().toISOString(),
          });
          setShowChangePasswordModal(false);
          showToast('Password updated successfully.');
        }}
        onCancelOrLogout={() => {
          handleLogout();
        }}
      />
    );
  }

  if (!bundle) {
    return (
      <div className="min-h-screen bg-[#FAF8F4] flex items-center justify-center p-6">
        <div className="max-w-md text-center space-y-3 bg-white border border-[#E5DFD3] rounded-2xl p-6 animate-popup-in">
          <div className="text-xs font-semibold text-[#1B4332]">
            EduNex · One Platform. Every Institution.
          </div>
          <div className="font-display text-xl font-semibold text-[#1E293B]">
            {syncError ? 'Workspace Sync Paused' : `Loading ${user.displayName} Workspace...`}
          </div>
          <p className="text-xs text-[#526071] leading-relaxed">
            {syncError || 'Synchronizing institute records'}
          </p>
          {syncError && (
            <div className="flex items-center justify-center gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setSyncError(null);
                  void flushSyncQueue(token, user, undefined, undefined, true);
                }}
                className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4]"
              >
                Retry Sync
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="rounded-xl border border-[#E5DFD3] px-4 py-2 text-xs font-semibold text-[#526071]"
              >
                Back to Sign In
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  const navItems: Array<{
    id: NavTab;
    label: string;
    mobileLabel?: string;
    group: 'Daily Workspace' | 'Records & Academics' | 'Administration';
    icon: React.FC<{ className?: string }>;
    roles: UserRole[];
    count?: number;
    featureKey?: PlatformFeatureKey;
  }> = [
    {
      id: 'overview',
      label: 'Overview',
      mobileLabel: 'Home',
      group: 'Daily Workspace',
      icon: LayoutDashboard,
      roles: ['admin', 'teacher', 'parent', 'student'],
    },
    {
      id: 'attendance',
      label: 'Attendance',
      mobileLabel: 'Attendance',
      group: 'Daily Workspace',
      icon: CheckSquare,
      roles: ['admin', 'teacher', 'parent', 'student'],
      featureKey: 'attendance',
      count:
        effectiveRole === 'admin' || effectiveRole === 'teacher'
          ? (bundle.leaveRequests || []).filter(
              (l) => l.status === 'pending' && l.requesterRole !== 'teacher'
            ).length
          : 0,
    },
    {
      id: 'students',
      label: effectiveRole === 'teacher' ? 'My Class Students' : 'Students',
      mobileLabel: 'Students',
      group: 'Daily Workspace',
      icon: GraduationCap,
      roles:
        effectiveRole === 'teacher' && !isClassIncharge
          ? []
          : ['admin', 'teacher', 'parent', 'student'],
    },
    {
      id: 'calendar',
      label: 'Calendar & Schedule',
      mobileLabel: 'Schedule',
      group: 'Daily Workspace',
      icon: CalendarDays,
      roles: ['admin', 'teacher', 'parent', 'student'],
      featureKey: 'calendar',
    },
    {
      id: 'grades',
      label: 'Tests & HW',
      mobileLabel: 'Tests',
      group: 'Daily Workspace',
      icon: BookOpen,
      roles: ['admin', 'teacher', 'parent', 'student'],
      featureKey: 'grades',
    },
    {
      id: 'fees',
      label: effectiveRole === 'teacher' ? 'Class Fee Ledger' : 'Fee Ledger',
      mobileLabel: 'Fees',
      group: 'Records & Academics',
      icon: Wallet,
      featureKey: 'fees',
      roles:
        effectiveRole === 'teacher' && !isClassIncharge
          ? []
          : ['admin', 'teacher', 'parent', 'student'],
      count:
        effectiveRole === 'teacher'
          ? (teacherInchargeBundle?.fees || []).filter((f) => f.status !== 'paid').length
          : effectiveRole === 'parent'
          ? (parentScopedBundle?.fees || []).filter((f) => f.status !== 'paid').length
          : bundle.fees.filter((f) => f.status !== 'paid').length,
    },
    {
      id: 'analytics',
      label: 'Analytics',
      group: 'Records & Academics',
      icon: BarChart3,
      roles: ['admin', 'teacher', 'parent', 'student'],
      featureKey: 'analytics',
    },
    {
      id: 'cards',
      label: 'Student Cards',
      group: 'Records & Academics',
      icon: CreditCard,
      roles: canAccessStudentCards ? ['admin', 'teacher', 'parent', 'student'] : [],
      featureKey: 'studentCards',
    },
    {
      id: 'classes',
      label: 'Classes',
      group: 'Administration',
      icon: BookOpen,
      roles: ['admin'],
    },
    {
      id: 'teachers',
      label: 'Teachers',
      group: 'Administration',
      icon: Users,
      roles: ['admin'],
    },
    {
      id: 'payroll',
      label: 'Staff Payroll',
      group: 'Administration',
      icon: Users,
      roles: ['admin'],
      featureKey: 'payroll',
      count:
        effectiveRole === 'admin'
          ? (bundle.leaveRequests || []).filter(
              (l) => l.status === 'pending' && l.requesterRole === 'teacher'
            ).length
          : 0,
    },
    {
      id: 'manage',
      label: 'Manage Campus',
      group: 'Administration',
      icon: Building2,
      roles: ['admin'],
    },
    {
      id: 'settings',
      label: 'Settings',
      group: 'Administration',
      icon: Settings,
      roles: ['admin'],
    },
    ...(isSuperAdmin
      ? [
          {
            id: 'super_admin' as NavTab,
            label: 'Platform Billing',
            group: 'Administration' as const,
            icon: ShieldCheck,
            roles: ['admin', 'teacher', 'parent', 'student'] as UserRole[],
          },
          {
            id: 'owner_emails' as NavTab,
            label: 'Emails',
            group: 'Administration' as const,
            icon: Mail,
            roles: ['admin', 'teacher', 'parent', 'student'] as UserRole[],
          },
        ]
      : []),
  ];

  const openBillingSettings = () => {
    updateSettingsSection('billing');
    setActiveTab('settings');
  };

  const applySubscriptionToBundle = (nextSub: NonNullable<Institute['subscription']>) => {
    setBundle((prev) => {
      if (!prev) return prev;
      const updated: InstituteBundle = {
        ...prev,
        institute: {
          ...prev.institute,
          subscription: nextSub,
        },
      };
      bundleRef.current = updated;
      saveCachedBundle(updated.institute.id, user.id, updated);
      return updated;
    });
  };

  const isOwnerOnlySession = user.instituteId === '__platform_owner__';
  const subscriptionAccess = getSubscriptionAccessState(
    bundle.institute.subscription,
    bundle.institute.createdAt,
  );
  const showPaywallGate =
    !isOwnerOnlySession && !isSuperAdmin && subscriptionAccess.accessBlocked;

  if (showPaywallGate) {
    return (
      <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B]">
        <header className="sticky top-0 z-20 border-b border-[#E5DFD3] bg-[#FAF8F4]/95 backdrop-blur-sm">
          <div className="max-w-6xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2.5 sm:gap-4">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
              <img
                src="/edunex-logo.png"
                alt="EduNex"
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-xl object-cover shrink-0 shadow-xs ring-1 ring-black/5"
              />
              <div className="min-w-0 flex-1">
                <div className="font-display text-sm sm:text-base font-semibold text-[#1E293B] truncate">
                  {bundle.institute.name}
                </div>
                <div className="text-[11px] text-[#526071] truncate">
                  {subscriptionAccess.isTrialExpired
                    ? '7-day free trial expired — choose a plan to continue'
                    : 'Paid plan expired — renew to restore campus access'}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void flushSyncQueue(token, user, undefined, undefined, true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 sm:px-3 py-2 text-xs font-semibold text-[#1E293B] min-h-[38px] whitespace-nowrap cursor-pointer"
                aria-label="Check Status"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Check Status</span>
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-red-50 hover:text-red-700 hover:border-red-200 px-2.5 sm:px-3 py-2 text-xs font-semibold text-[#526071] min-h-[38px] whitespace-nowrap cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        </header>

        <main className="max-w-6xl mx-auto px-4 sm:px-6 py-8">
          {effectiveRole === 'admin' ? (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[#E5DFD3] bg-[#142E22] text-[#FAF8F4] p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="space-y-1.5 max-w-2xl">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#F0CFA0]">
                    {subscriptionAccess.isTrialExpired ? 'Trial Ended' : 'Plan Renewal Required'}
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white">
                    {subscriptionAccess.isTrialExpired
                      ? 'Your 7-day free trial has ended'
                      : 'Your campus plan has expired'}
                  </h1>
                  <p className="text-sm text-slate-200 leading-relaxed">
                    All of {bundle.institute.name}&apos;s records are safely preserved. Choose a 100, 350, 500, 1,000, or 2,000 student plan below and submit payment proof to restore full access immediately upon verification.
                  </p>
                </div>
                <div className="text-left md:text-right shrink-0">
                  <div className="text-[11px] uppercase tracking-wider text-[#F0CFA0] font-semibold">
                    Current Students
                  </div>
                  <div className="font-mono text-3xl font-bold tabular-nums text-white mt-0.5">
                    {bundle.students.length}
                  </div>
                </div>
              </div>

              <Suspense fallback={<ModuleLoadingFallback />}>
                <BillingAndPlansPanel
                  token={token}
                  instituteName={bundle.institute.name}
                  instituteCreatedAt={bundle.institute.createdAt}
                  currentStudentCount={bundle.students.length}
                  initialSubscription={bundle.institute.subscription}
                  onSubscriptionSync={applySubscriptionToBundle}
                  onConfigSync={applyPlatformBillingConfig}
                />
              </Suspense>
            </div>
          ) : (
            <div className="max-w-lg mx-auto mt-10 rounded-2xl border border-[#E5DFD3] bg-white p-8 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-[#F3EFE6] text-[#1B4332] flex items-center justify-center mx-auto">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <h1 className="font-display text-2xl font-semibold text-[#1E293B]">
                Campus plan renewal required
              </h1>
              <p className="text-sm text-[#526071] leading-relaxed">
                {subscriptionAccess.isTrialExpired
                  ? `${bundle.institute.name}'s 7-day free trial has ended.`
                  : `${bundle.institute.name}'s subscription plan has expired.`}{' '}
                Please ask your school principal or administrator to activate a plan so everyone can continue using the portal.
              </p>
              <div className="pt-2 flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void flushSyncQueue(token, user, undefined, undefined, true)}
                  className="rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-[#FAF8F4] px-5 py-2.5 text-sm font-semibold cursor-pointer"
                >
                  Check Again
                </button>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] text-[#1E293B] px-5 py-2.5 text-sm font-semibold cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    );
  }

  const visibleNav = isOwnerOnlySession
    ? navItems.filter((n) => n.id === 'super_admin' || n.id === 'owner_emails')
    : navItems.filter((n) => n.roles.includes(effectiveRole));
  const navGroups: Array<'Daily Workspace' | 'Records & Academics' | 'Administration'> = [
    'Daily Workspace',
    'Records & Academics',
    'Administration',
  ];
  const primaryMobileTabs = visibleNav.slice(0, 4);
  const isOverflowTabActive = !primaryMobileTabs.some((t) => t.id === activeTab);
  const currentTitle = visibleNav.find((n) => n.id === activeTab)?.label || 'Overview';
  const roleLabel = `${effectiveRole.charAt(0).toUpperCase()}${effectiveRole.slice(1)}`;
  const activeNavFeatureKey = navItems.find((n) => n.id === activeTab)?.featureKey;
  const isActiveModuleDisabled = Boolean(
    activeNavFeatureKey && !isFeatureEnabled(platformBillingConfig, activeNavFeatureKey)
  );
  const esheetsEnabled = isFeatureEnabled(platformBillingConfig, 'esheets');

  return (
    <PdfDesignProvider
      instituteName={bundle.institute.name}
      proDesignActive={isProDesignActive(bundle.institute.subscription)}
      proDesignEnabled={isFeatureEnabled(platformBillingConfig, 'proDesign')}
      onOpenBilling={effectiveRole === 'admin' ? openBillingSettings : undefined}
    >
    <div
      key={`workspace-${user.id}`}
      className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col lg:flex-row"
    >
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-[#E5DFD3] bg-white z-30 no-print">
        <div className="p-5 border-b border-[#E5DFD3] flex items-center gap-3">
          <img
            src={bundle.institute.logoUrl || '/edunex-logo.png'}
            alt={bundle.institute.name}
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-xl object-cover border border-[#E5DFD3] shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display text-base font-semibold text-[#1E293B] truncate">
              {bundle.institute.name}
            </div>
            <div className="font-mono text-[11px] text-[#526071] truncate">
              EduNex · {bundle.institute.code} · {roleLabel}
            </div>
          </div>
        </div>

        {/* Parent Multi-Child Switcher in Desktop Sidebar */}
        {effectiveRole === 'parent' && parentLinkedStudents.length > 0 && (
          <div className="p-3 border-b border-[#E5DFD3] bg-[#FAF8F4]/70 space-y-1.5">
            <div className="px-1 flex items-center justify-between text-[11px] font-semibold text-[#526071]">
              <span>
                {parentLinkedStudents.length > 1 ? 'Select Student' : 'Active Student'}
              </span>
              {parentLinkedStudents.length > 1 && (
                <span className="font-mono text-[#1B4332]">{parentLinkedStudents.length}</span>
              )}
            </div>
            <div className="space-y-1 max-h-40 overflow-y-auto">
              {parentLinkedStudents.map((child) => {
                const isSelected = child.id === activeParentStudent?.id;
                const childCls = bundle.classes.find((c) => c.id === child.classId);
                return (
                  <button
                    key={child.id}
                    type="button"
                    aria-pressed={isSelected}
                    disabled={parentLinkedStudents.length <= 1}
                    onClick={() => handleSelectParentStudent(child.id, { announce: true })}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors ${
                      isSelected
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4] font-semibold'
                        : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:bg-[#F3EFE6] cursor-pointer'
                    } disabled:cursor-default`}
                  >
                    <div className="min-w-0">
                      <div className="truncate">{child.fullName}</div>
                      <div
                        className={`text-[10px] font-mono truncate ${
                          isSelected ? 'text-[#FAF8F4]/80' : 'text-[#526071]'
                        }`}
                      >
                        {childCls ? `${childCls.gradeLevel} · ${childCls.section}` : `Sec ${child.section}`}
                        {child.rollNo ? ` · #${child.rollNo}` : ''}
                      </div>
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <nav className="flex-1 p-3.5 space-y-5 overflow-y-auto" aria-label="Workspace navigation">
          {navGroups.map((group) => {
            const items = visibleNav.filter((item) => item.group === group);
            if (items.length === 0) return null;
            return (
              <div key={group} className="space-y-1">
                <div className="px-3 pb-1 text-[11px] font-semibold text-[#526071]/80 tracking-tight">
                  {group}
                </div>
                {items.map((item) => {
                  const Icon = item.icon;
                  const active = activeTab === item.id;
                  const featureDisabled = Boolean(
                    item.featureKey && !isFeatureEnabled(platformBillingConfig, item.featureKey)
                  );
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateToTab(item.id)}
                      aria-current={active ? 'page' : undefined}
                      className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap min-h-[40px] ${
                        active
                          ? 'bg-[#1B4332] text-[#FAF8F4]'
                          : featureDisabled
                            ? 'text-[#526071]/75 hover:bg-amber-50/70 hover:text-[#1E293B]'
                            : 'text-[#526071] hover:bg-[#FAF8F4] hover:text-[#1E293B]'
                      }`}
                    >
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {featureDisabled ? (
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${
                            active
                              ? 'bg-amber-200 text-amber-950'
                              : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          Off
                        </span>
                      ) : (
                        typeof item.count === 'number' &&
                        item.count > 0 && (
                          <span
                            className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                              active ? 'text-[#FAF8F4]/90' : 'text-[#1B4332]'
                            }`}
                          >
                            {item.count}
                          </span>
                        )
                      )}
                    </button>
                  );
                })}
                {group === 'Records & Academics' && !isOwnerOnlySession && (
                  <button
                    type="button"
                    onClick={openPublicEsheet}
                    className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap min-h-[40px] cursor-pointer ${
                      esheetsEnabled
                        ? 'text-[#526071] hover:bg-[#FAF8F4] hover:text-[#1E293B]'
                        : 'text-[#526071]/75 hover:bg-amber-50/70 hover:text-[#1E293B]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <FileText className="w-4 h-4 shrink-0" />
                      <span className="truncate">E-Sheets</span>
                    </span>
                    {!esheetsEnabled && (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800 shrink-0">
                        Off
                      </span>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </nav>

        {/* Admin Portal Preview Switcher */}
        {user.role === 'admin' && (
          <div className="p-3.5 border-t border-[#E5DFD3] bg-[#FAF8F4]/70">
            <label
              htmlFor="desktop-portal-preview"
              className="block text-[11px] font-semibold text-[#526071] mb-1.5"
            >
              Portal View Switcher
            </label>
            <select
              id="desktop-portal-preview"
              value={effectiveRole}
              onChange={(e) => {
                const nextRole = e.target.value as UserRole;
                setPreviewRole(nextRole === 'admin' ? null : nextRole);
                navigateToTab('overview', { resetHistory: true });
              }}
              className="w-full rounded-lg border border-[#E5DFD3] bg-white px-2.5 py-1.5 text-xs font-medium"
            >
              <option value="admin">Admin View</option>
              <option value="teacher">Preview: Teacher</option>
              <option value="parent">Preview: Parent</option>
              <option value="student">Preview: Student</option>
            </select>
          </div>
        )}

        <div className="px-3.5 py-2.5 border-t border-[#E5DFD3] bg-[#FAF8F4]/50">
          <WhatsAppSupportButton
            variant="subtle"
            size="sm"
            label="WhatsApp Support"
            showNumber
            className="w-full justify-between"
            message={`Assalam-o-Alaikum EduNex Support, ${bundle.institute.name} (${bundle.institute.code}) needs assistance.`}
            testId="sidebar-whatsapp-support"
          />
        </div>

        <div className="p-3.5 border-t border-[#E5DFD3] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <AvatarBox
              name={user.displayName}
              src={user.avatarUrl}
              sizeClass="w-8 h-8"
              roundedClass="rounded-lg"
            />
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#1E293B] truncate">{user.displayName}</div>
              <div className="text-[11px] text-[#526071] truncate">
                {user.phone || user.email}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setShowChangePasswordModal(true)}
              className="p-2 rounded-lg text-[#526071] hover:bg-[#FAF8F4] hover:text-[#1B4332]"
              title="Edit Password"
              aria-label="Edit Password"
            >
              <KeyRound className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-lg text-[#526071] hover:bg-[#FAF8F4] hover:text-red-700"
              title="Switch Institute / Sign Out"
              aria-label="Switch Institute / Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        {/* Top Bar (Compact 56px) */}
        <header className="sticky top-0 z-20 h-14 bg-white/95 backdrop-blur-md border-b border-[#E5DFD3] px-2.5 sm:px-4 lg:px-8 flex items-center justify-between gap-2 sm:gap-3 no-print">
          <div className="flex items-center gap-1.5 sm:gap-2 flex-1 min-w-0">
            {(tabHistory.length > 0 || activeTab !== 'overview') && (
              <button
                type="button"
                onClick={() => {
                  if (!dispatchTopSystemBack()) {
                    goBackTab();
                  }
                }}
                className="shrink-0 inline-flex items-center justify-center w-9 h-9 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[#1E293B] transition-colors cursor-pointer"
                title="Back to previous"
                aria-label="Back to previous"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            {effectiveRole !== 'admin' ? (
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <AvatarBox
                  name={user.displayName}
                  src={user.avatarUrl}
                  sizeClass="w-8 h-8"
                  roundedClass="rounded-lg"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-[#1E293B] truncate leading-tight">
                    {user.displayName}
                  </div>
                  <div className="text-[11px] text-[#526071] truncate leading-tight capitalize">
                    {effectiveRole} · {bundle.institute.name}
                  </div>
                </div>
              </div>
            ) : (
              <>
                <span className="lg:hidden font-display text-sm sm:text-base font-semibold text-[#1E293B] truncate min-w-0">
                  {bundle.institute.name}
                </span>
                <span className="hidden lg:inline-flex items-center gap-1.5 text-xs text-[#526071] whitespace-nowrap truncate min-w-0">
                  <EduNexLogo size="xs" showWordmark={false} />
                  <strong className="text-[#1B4332]">EduNex</strong>
                  <span>/</span>
                  <span className="truncate">{bundle.institute.name}</span>
                  <span>/</span>
                  <strong className="text-[#1E293B]">{currentTitle}</strong>
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <div className="relative" ref={pendingPopoverRef}>
              <div className="inline-flex items-center rounded-xl border border-[#E5DFD3] overflow-hidden bg-white">
                <button
                  type="button"
                  disabled={!isOnline || syncing}
                  onClick={() => {
                    if (!isOnline) {
                      showToast('You are offline. Changes stay pending until online.');
                      return;
                    }
                    void flushSyncQueue(token, user, pendingQueue, undefined, pendingQueue.length === 0);
                    showToast(
                      pendingQueue.length > 0
                        ? `Syncing ${pendingQueue.length} pending change(s)...`
                        : 'Refreshing workspace data...'
                    );
                  }}
                  className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1.5 text-xs font-semibold whitespace-nowrap min-h-[38px] transition disabled:opacity-60 cursor-pointer ${
                    !isOnline
                      ? 'text-amber-700 bg-amber-50'
                      : pendingQueue.length > 0
                      ? 'bg-[#1B4332] text-[#FAF8F4] hover:bg-[#143326]'
                      : 'text-[#1E293B] hover:bg-[#FAF8F4]'
                  }`}
                  title="Sync Now (Auto-syncs every 3 minutes)"
                  aria-label="Sync Now"
                >
                  {!isOnline ? (
                    <WifiOff className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
                  )}
                  <span>
                    {!isOnline
                      ? `Offline${pendingQueue.length > 0 ? ` (${pendingQueue.length})` : ''}`
                      : syncing
                      ? 'Syncing...'
                      : pendingQueue.length > 0
                      ? `Sync (${pendingQueue.length})`
                      : 'Sync'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setPendingPopoverOpen((v) => !v)}
                  aria-expanded={pendingPopoverOpen}
                  aria-haspopup="dialog"
                  className={`px-2 py-1.5 min-h-[38px] border-l text-xs transition cursor-pointer ${
                    pendingPopoverOpen
                      ? 'bg-[#1B4332] text-[#FAF8F4] border-[#1B4332]'
                      : pendingQueue.length > 0 && isOnline
                      ? 'bg-[#1B4332] text-[#FAF8F4] border-white/20 hover:bg-[#143326]'
                      : 'text-[#526071] border-[#E5DFD3] hover:bg-[#FAF8F4]'
                  }`}
                  title="View Pending Changes"
                  aria-label="View Pending Changes"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      pendingPopoverOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
              </div>

              {pendingPopoverAnim.mounted &&
                typeof document !== 'undefined' &&
                createPortal(
                  <div
                    className={`fixed inset-0 z-[65] bg-slate-900/20 sm:bg-transparent no-print ${pendingPopoverAnim.backdropClass}`}
                    onClick={() => setPendingPopoverOpen(false)}
                  >
                    <div
                      ref={pendingPopoverPanelRef}
                      role="dialog"
                      aria-modal="true"
                      aria-label="Pending Sync Queue"
                      onClick={(e) => e.stopPropagation()}
                      style={
                        pendingPopoverPos
                          ? {
                              top: `${pendingPopoverPos.top}px`,
                              left: `${pendingPopoverPos.left}px`,
                              width: `${pendingPopoverPos.width}px`,
                              maxHeight: `${pendingPopoverPos.maxHeight}px`,
                            }
                          : undefined
                      }
                      className={`fixed inset-x-3 top-16 sm:inset-x-auto sm:right-4 lg:right-8 sm:w-[336px] max-h-[min(460px,calc(100dvh-5.5rem))] flex flex-col rounded-2xl border border-[#E5DFD3] bg-white shadow-2xl overflow-hidden ${pendingPopoverAnim.panelClass}`}
                    >
                      <div className="px-4 py-3 border-b border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-between gap-2 shrink-0">
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-[#1E293B] truncate">
                            Pending Sync ({pendingQueue.length})
                          </div>
                          <div className="text-[11px] text-[#526071] flex items-center gap-1 mt-0.5 min-w-0">
                            <Clock className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              Next sync:{' '}
                              {syncing
                                ? 'syncing now'
                                : formatTimeRemainingShort(
                                    getNextAutoSyncRemainingMs(
                                      lastAutoSyncAtMs ?? lastAutoSyncAtRef.current,
                                      syncClockNowMs
                                    )
                                  )}
                              {bundle.lastSyncedAt
                                ? ` · Last ${new Date(bundle.lastSyncedAt).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}`
                                : ''}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPendingPopoverOpen(false)}
                          className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#526071] hover:bg-white shrink-0 cursor-pointer"
                          aria-label="Close pending sync menu"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {pendingQueue.length === 0 ? (
                        <div className="px-4 py-5 text-center text-xs text-[#526071]">
                          All changes are synced.
                          {bundle.lastSyncedAt && (
                            <div className="mt-1 text-[11px] text-slate-400">
                              Last synced: {new Date(bundle.lastSyncedAt).toLocaleTimeString()}
                            </div>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-[#E5DFD3]/70">
                            {pendingQueue.map((item) => {
                              const label = item.type
                                .toLowerCase()
                                .replace(/_/g, ' ')
                                .replace(/\b\w/g, (ch) => ch.toUpperCase());
                              return (
                                <div
                                  key={item.mutationId}
                                  className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="font-semibold text-[#1E293B] truncate">
                                      {label}
                                    </div>
                                    <div className="text-[11px] text-[#526071]">
                                      {new Date(item.queuedAt).toLocaleTimeString()}
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <div className="px-4 py-2.5 border-t border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-end gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={!isOnline || syncing}
                              onClick={() => {
                                setPendingPopoverOpen(false);
                                void flushSyncQueue(token, user, pendingQueue);
                                showToast(`Syncing ${pendingQueue.length} pending change(s)...`);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1B4332] px-3 py-1.5 text-xs font-semibold text-[#FAF8F4] hover:bg-[#143326] disabled:opacity-60 cursor-pointer"
                            >
                              <RefreshCw className={`w-3 h-3 ${syncing ? 'animate-spin' : ''}`} />
                              Sync Now
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>,
                  document.body
                )}
            </div>

            <NotificationCenterButton
              feed={notificationFeed}
              readIds={readNotificationIdSet}
              unreadCount={unreadNotificationsCount}
              diagnostics={notificationDiagnostics}
              serverStatus={serverPushStatus}
              preferences={notificationPrefs}
              enablingPush={enablingPush}
              testingPush={testingPush}
              onEnablePush={handleEnablePushAlerts}
              onSendTestAlert={handleSendTestAlert}
              onUpdatePreferences={handleUpdateNotificationPrefs}
              onMarkRead={handleMarkNotificationRead}
              onMarkAllRead={handleMarkAllNotificationsRead}
              onNavigateItem={(tab) => navigateToTab(tab as NavTab)}
            />

            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] w-9 sm:w-auto sm:px-3 py-1.5 text-xs text-[#526071] min-h-[38px] shrink-0 cursor-pointer"
              title="Quick Search (Ctrl/Cmd + K)"
              aria-label="Quick Search"
            >
              <Search className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
              <span className="hidden sm:inline">Search</span>
              <kbd className="hidden md:inline font-mono text-[10px] text-[#526071]">⌘K</kbd>
            </button>

            <div className="hidden sm:block lg:hidden">
              <PWAInstallButton iconOnly />
            </div>
            <div className="hidden lg:block">
              <PWAInstallButton compact />
            </div>
          </div>
        </header>

        {/* Contextual Admin Preview & Sync Alert Banners */}
        {user.role === 'admin' && previewRole && (
          <div className="bg-[#1B4332] text-[#FAF8F4] px-4 lg:px-8 py-2 text-xs flex flex-wrap items-center justify-between gap-2 no-print animate-slide-down">
            <span>
              Previewing portal as <strong className="capitalize">{previewRole}</strong>. Some admin modules and controls are hidden in this preview.
            </span>
            <button
              type="button"
              onClick={() => {
                setPreviewRole(null);
                navigateToTab('overview', { resetHistory: true });
              }}
              className="font-semibold underline hover:text-emerald-200 whitespace-nowrap"
            >
              Exit Preview
            </button>
          </div>
        )}

        {syncError && (
          <div
            role="alert"
            className="bg-amber-50 border-b border-amber-200 px-4 lg:px-8 py-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-3 no-print animate-slide-down"
          >
            <span>{syncError}</span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => void flushSyncQueue(token, user, undefined, undefined, true)}
                className="font-semibold text-[#1B4332] underline whitespace-nowrap"
              >
                Retry Sync
              </button>
              <button
                type="button"
                onClick={() => setSyncError(null)}
                className="p-1 rounded hover:bg-amber-100 text-amber-800"
                aria-label="Dismiss sync warning"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Parent Multi-Institute Switcher */}
        {effectiveRole === 'parent' &&
          user.role === 'parent' &&
          parentFamilyInstitutes.length > 1 && (
            <div className="border-b border-[#E5DFD3] bg-[#FAF8F4] px-4 sm:px-6 lg:px-8 py-2.5 no-print">
              <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#526071] shrink-0">
                    <Building2 className="w-3.5 h-3.5 text-[#1B4332]" />
                    {parentFamilyInstitutes.length} Linked Institutes
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {parentFamilyInstitutes.map((inst) => {
                      const isActive = inst.instituteId === user.instituteId;
                      const isSwitching = switchingInstituteId === inst.instituteId;
                      const namesSummary = inst.children
                        .map((c) => c.fullName.split(' ')[0])
                        .filter(Boolean)
                        .join(', ');
                      return (
                        <button
                          key={inst.instituteId}
                          type="button"
                          disabled={isActive || Boolean(switchingInstituteId)}
                          onClick={() => void handleSwitchParentInstitute(inst.instituteId)}
                          className={`rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors flex flex-col sm:flex-row sm:items-center gap-0.5 sm:gap-1.5 ${
                            isActive
                              ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4] font-semibold'
                              : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:border-[#1B4332]/50 hover:bg-[#F3EFE6]/60'
                          } disabled:cursor-default`}
                        >
                          <span className="font-semibold">
                            {isSwitching ? 'Switching…' : inst.instituteName}
                          </span>
                          <span
                            className={`text-[11px] ${
                              isActive ? 'text-[#FAF8F4]/80' : 'text-[#526071]'
                            }`}
                          >
                            {inst.studentCount} {inst.studentCount === 1 ? 'child' : 'children'}
                            {namesSummary ? `: ${namesSummary}` : ''}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

        {/* Main Scroll Viewport */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          <div key={`${activeTab}:${effectiveRole}`} className="edunex-tab-enter">
            {activeTab === 'overview' && (
              <DashboardOverview
                bundle={activeWorkspaceBundle || bundle}
                user={user}
                effectiveRole={effectiveRole}
                token={token}
                parentLinkedStudents={parentLinkedStudents}
                parentClasses={bundle.classes}
                selectedParentStudentId={activeParentStudent?.id}
                onSelectParentStudent={(sid) => handleSelectParentStudent(sid)}
                onNavigate={(tab) => navigateToTab(tab as NavTab)}
                onToggleHomework={(homeworkId, studentId, status, note) =>
                  enqueueMutation(
                    'TOGGLE_HOMEWORK_SUBMISSION',
                    { homeworkId, studentId, status, note },
                    'Homework status updated.'
                  )
                }
              />
            )}

            <AppErrorBoundary scope="module" resetKey={activeTab}>
            <Suspense fallback={<ModuleLoadingFallback />}>
            {(activeTab === 'manage' || activeTab === 'classes' || activeTab === 'teachers') &&
              effectiveRole === 'admin' && (
                <CampusManagementModule
                  bundle={bundle}
                  currentUser={user}
                  token={token}
                  lockedTab={
                    activeTab === 'classes'
                      ? 'classes'
                      : activeTab === 'teachers'
                      ? 'teachers'
                      : undefined
                  }
                  onSaveClass={(cls) => enqueueMutation('UPSERT_CLASS', cls, 'Class saved.')}
                  onDeleteClass={(id) => enqueueMutation('DELETE_CLASS', { id }, 'Class removed.')}
                  onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu, 'Student saved.')}
                  onDeleteStudent={(id) => enqueueMutation('DELETE_STUDENT', { id }, 'Student removed.')}
                  onSaveTeacher={(tch) => enqueueMutation('UPSERT_TEACHER', tch, 'Faculty saved.')}
                  onDeleteTeacher={(id) => enqueueMutation('DELETE_TEACHER', { id }, 'Faculty removed.')}
                  onUpdateInstitute={(patch) =>
                    enqueueMutation('UPDATE_INSTITUTE', patch, 'Campus classes updated.')
                  }
                  onBundleUpdated={(nextBundle, newToken) => {
                    if (newToken) {
                      setToken(newToken);
                      saveSavedSession({
                        token: newToken,
                        user,
                        institute: nextBundle.institute,
                        authMode,
                        activeTab,
                        savedAt: new Date().toISOString(),
                      });
                    }
                    bundleRef.current = nextBundle;
                    setBundle(nextBundle);
                    saveCachedBundle(user.instituteId, user.id, nextBundle);
                  }}
                  onOpenChangePassword={() => setShowChangePasswordModal(true)}
                  onOpenStudent={(id) => setOverviewTarget({ kind: 'student', id })}
                  onOpenTeacher={(id) => setOverviewTarget({ kind: 'teacher', id })}
                  onQuickAdd={openQuickAdd}
                  onPromoteBatch={(items, notice) => commitBatchMutations(items, notice)}
                  pendingEditRequest={pendingEditRequest}
                  onPendingEditHandled={() => setPendingEditRequest(null)}
                />
              )}

            {activeTab === 'students' &&
              (effectiveRole === 'admin' || isClassIncharge ? (
                <CampusManagementModule
                  bundle={
                    effectiveRole === 'teacher' && teacherInchargeBundle
                      ? teacherInchargeBundle
                      : bundle
                  }
                  currentUser={user}
                  token={token}
                  lockedTab="students"
                  teacherMode={effectiveRole === 'teacher'}
                  allowedClassIds={
                    effectiveRole === 'teacher' ? teacherInchargeClassIds : undefined
                  }
                  onSaveClass={(cls) => {
                    if (effectiveRole === 'admin') {
                      enqueueMutation('UPSERT_CLASS', cls, 'Class saved.');
                    }
                  }}
                  onDeleteClass={(id) => {
                    if (effectiveRole === 'admin') {
                      enqueueMutation('DELETE_CLASS', { id }, 'Class removed.');
                    }
                  }}
                  onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu, 'Student saved.')}
                  onDeleteStudent={(id) => enqueueMutation('DELETE_STUDENT', { id }, 'Student removed.')}
                  onSaveTeacher={(tch) => {
                    if (effectiveRole === 'admin') {
                      enqueueMutation('UPSERT_TEACHER', tch, 'Faculty saved.');
                    }
                  }}
                  onDeleteTeacher={(id) => {
                    if (effectiveRole === 'admin') {
                      enqueueMutation('DELETE_TEACHER', { id }, 'Faculty removed.');
                    }
                  }}
                  onUpdateInstitute={(patch) => {
                    if (effectiveRole === 'admin') {
                      enqueueMutation('UPDATE_INSTITUTE', patch, 'Campus classes updated.');
                    }
                  }}
                  onBundleUpdated={(nextBundle, newToken) => {
                    if (newToken) {
                      setToken(newToken);
                      saveSavedSession({
                        token: newToken,
                        user,
                        institute: nextBundle.institute,
                        authMode,
                        activeTab,
                        savedAt: new Date().toISOString(),
                      });
                    }
                    bundleRef.current = nextBundle;
                    setBundle(nextBundle);
                    saveCachedBundle(user.instituteId, user.id, nextBundle);
                  }}
                  onOpenChangePassword={() => setShowChangePasswordModal(true)}
                  onOpenStudent={(id) => setOverviewTarget({ kind: 'student', id })}
                  onOpenTeacher={(id) => setOverviewTarget({ kind: 'teacher', id })}
                  onQuickAdd={effectiveRole === 'admin' ? openQuickAdd : undefined}
                  onPromoteBatch={
                    effectiveRole === 'admin'
                      ? (items, notice) => commitBatchMutations(items, notice)
                      : undefined
                  }
                  pendingEditRequest={pendingEditRequest}
                  onPendingEditHandled={() => setPendingEditRequest(null)}
                />
              ) : (
                <StudentCardsModule
                  bundle={activeWorkspaceBundle || bundle}
                  effectiveRole={effectiveRole}
                  token={token}
                  focusedStudentId={focusedStudentId}
                  onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu, 'Student card updated.')}
                />
              ))}

            {isActiveModuleDisabled && activeNavFeatureKey ? (
              <FeatureUnavailableCard
                title={`${getFeatureLabel(activeNavFeatureKey)} is Temporarily Unavailable`}
                description={getFeatureUnavailableMessage(activeNavFeatureKey)}
                actionLabel="Back to Overview"
                onAction={() => navigateToTab('overview', { resetHistory: true })}
              />
            ) : (
            <>
            {activeTab === 'attendance' && (
              <AttendanceModule
                bundle={
                  effectiveRole === 'teacher' && teacherInchargeBundle
                    ? teacherInchargeBundle
                    : activeWorkspaceBundle || bundle
                }
                user={user}
                effectiveRole={effectiveRole}
                token={token}
                focusedStudentId={focusedStudentId}
                activeTeacherId={activeTeacherId}
                isClassIncharge={isClassIncharge}
                loadingAttendance={loadingAttendanceScope}
                onLoadAttendanceScope={handleLoadAttendanceScope}
                onMarkTeacherAttendance={(tatt) =>
                  enqueueMutation('UPSERT_TEACHER_ATTENDANCE', tatt, 'My attendance updated.')
                }
                onMarkAttendance={(rec) => commitMutation('UPSERT_ATTENDANCE', rec)}
                onBatchMarkAttendance={(records) =>
                  commitMutation(
                    'UPSERT_BATCH_ATTENDANCE',
                    { entries: records },
                    `Marked ${records.length} student(s) present.`
                  )
                }
                onSubmitLeave={(leave) =>
                  enqueueMutation('SUBMIT_LEAVE_REQUEST', leave, 'Leave request submitted.')
                }
                onReviewLeave={(id, status, reviewNote) =>
                  enqueueMutation(
                    'REVIEW_LEAVE_REQUEST',
                    { id, status, reviewNote },
                    `Leave request ${status}.`
                  )
                }
                onOpenStudent={(id) => setOverviewTarget({ kind: 'student', id })}
                onQuickAdd={effectiveRole === 'admin' ? openQuickAdd : undefined}
              />
            )}

            {activeTab === 'grades' && (
              <GradesAndHomeworkModule
                bundle={activeWorkspaceBundle || bundle}
                effectiveRole={effectiveRole}
                token={token}
                focusedStudentId={focusedStudentId}
                aiScanEnabled={isFeatureEnabled(platformBillingConfig, 'aiScan')}
                onOpenBilling={effectiveRole === 'admin' ? openBillingSettings : undefined}
                onAiScanCreditsChange={(remaining) => {
                  const baseSub = normalizeSubscription(bundle.institute.subscription);
                  applySubscriptionToBundle({ ...baseSub, aiScanCredits: remaining });
                }}
                onSaveGrade={(g) => enqueueMutation('UPSERT_GRADE', g, 'Grade recorded.')}
                onSaveBatchGrades={(entries) =>
                  enqueueMutation(
                    'UPSERT_BATCH_GRADES',
                    { entries },
                    `Saved ${entries.length} test score(s).`
                  )
                }
                onSaveClassTest={(test) =>
                  enqueueMutation('UPSERT_CLASS_TEST', test, 'Class test saved.')
                }
                onDeleteClassTest={(payload) =>
                  enqueueMutation('DELETE_CLASS_TEST', payload, 'Class test removed.')
                }
                onSaveClassTestAndGrades={(test, entries, notice) => {
                  commitBatchMutations(
                    [
                      { type: 'UPSERT_CLASS_TEST', payloadData: test },
                      ...(entries.length > 0
                        ? [{ type: 'UPSERT_BATCH_GRADES' as const, payloadData: { entries } }]
                        : []),
                    ],
                    notice
                  );
                }}
                onDeleteGrade={(id) => enqueueMutation('DELETE_GRADE', { id }, 'Grade deleted.')}
                onSaveHomework={(hw) => enqueueMutation('UPSERT_HOMEWORK', hw, 'Homework assigned.')}
                onToggleHomework={(homeworkId, studentId, status, note) =>
                  enqueueMutation(
                    'TOGGLE_HOMEWORK_SUBMISSION',
                    { homeworkId, studentId, status, note },
                    'Homework status updated.'
                  )
                }
                onMarkHomeworkSeen={(homeworkId, studentId) =>
                  enqueueMutation(
                    'MARK_HOMEWORK_SEEN',
                    {
                      homeworkId,
                      studentId,
                      seenByRole: effectiveRole === 'parent' ? 'parent' : 'student',
                    },
                    'Marked homework as seen.'
                  )
                }
                onMarkClassTestSeen={(testId, studentId) =>
                  enqueueMutation(
                    'MARK_CLASS_TEST_SEEN',
                    {
                      testId,
                      studentId,
                      seenByRole: effectiveRole === 'parent' ? 'parent' : 'student',
                    },
                    'Marked class test as seen.'
                  )
                }
                onOpenStudent={(id) => setOverviewTarget({ kind: 'student', id })}
                onQuickAdd={effectiveRole === 'admin' ? openQuickAdd : undefined}
                onAddSubjectToSection={
                  effectiveRole === 'admin' || effectiveRole === 'teacher'
                    ? (classId, subjectName) => {
                        const target =
                          bundle.classes.find((c) => c.id === classId) || bundle.classes[0];
                        const clean = subjectName.trim();
                        if (!target || !clean) return;
                        const existing = Array.isArray(target.subjects) ? target.subjects : [];
                        if (existing.some((s) => s.toLowerCase() === clean.toLowerCase())) return;
                        enqueueMutation(
                          'UPSERT_CLASS',
                          { id: target.id, subjects: [...existing, clean] },
                          `Added subject "${clean}" to ${target.name}.`
                        );
                      }
                    : undefined
                }
              />
            )}

            {activeTab === 'analytics' && (
              <AnalyticsModule
                bundle={activeWorkspaceBundle || bundle}
                effectiveRole={effectiveRole}
                focusedStudentId={focusedStudentId}
                onQuickAdd={effectiveRole === 'admin' ? openQuickAdd : undefined}
              />
            )}

            {activeTab === 'cards' &&
              (canAccessStudentCards ? (
                <StudentCardsModule
                  bundle={
                    effectiveRole === 'teacher' && teacherInchargeBundle
                      ? teacherInchargeBundle
                      : activeWorkspaceBundle || bundle
                  }
                  effectiveRole={effectiveRole}
                  token={token}
                  focusedStudentId={focusedStudentId}
                  onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu, 'Student card updated.')}
                  onQuickAdd={effectiveRole === 'admin' ? openQuickAdd : undefined}
                />
              ) : (
                <div className="bg-white rounded-2xl border border-[#E5DFD3] p-8 text-center space-y-2">
                  <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                    Student Cards Restricted
                  </h2>
                  <p className="text-sm text-[#526071]">
                    Only Administrators and the assigned Class Incharge can access Student Cards.
                  </p>
                </div>
              ))}

            {activeTab === 'fees' && canManageFees && (
              <FeesModule
                bundle={
                  effectiveRole === 'teacher' && teacherInchargeBundle
                    ? teacherInchargeBundle
                    : effectiveRole === 'parent' && parentAllChildrenFeesBundle
                    ? parentAllChildrenFeesBundle
                    : activeWorkspaceBundle || bundle
                }
                effectiveRole={effectiveRole}
                focusedStudentId={focusedStudentId}
                onSaveFee={(fee) => enqueueMutation('UPSERT_FEE', fee, 'Invoice issued.')}
                onRecordPayment={(payload) =>
                  enqueueMutation('RECORD_FEE_PAYMENT', payload, 'Payment recorded.')
                }
                onRevokeFee={(payload) =>
                  enqueueMutation(
                    'REVOKE_FEE',
                    payload,
                    payload.mode === 'revoke_payment'
                      ? 'Fee payment revoked.'
                      : 'Fee waived for this month.'
                  )
                }
                onDeleteFee={(payload) =>
                  enqueueMutation('DELETE_FEE', payload, 'Fee invoice removed.')
                }
                onGenerateMonthlyFees={(payload) =>
                  enqueueMutation(
                    'GENERATE_MONTHLY_FEES',
                    payload,
                    'Monthly fee ledgers generated.'
                  )
                }
                onIssueFamilyFees={(payload) =>
                  enqueueMutation('ISSUE_FAMILY_FEES', payload, 'Family monthly fees issued.')
                }
                onRecordFamilyPayment={(payload) =>
                  enqueueMutation(
                    'RECORD_FAMILY_FEE_PAYMENT',
                    payload,
                    'Family payment recorded.'
                  )
                }
                onOpenStudent={(id) => setOverviewTarget({ kind: 'student', id })}
                onQuickAdd={effectiveRole === 'admin' ? openQuickAdd : undefined}
              />
            )}

            {activeTab === 'payroll' && effectiveRole === 'admin' && (
              <PayrollModule
                bundle={bundle}
                effectiveRole={effectiveRole}
                activeTeacherId={user.teacherId || bundle.teachers[0]?.id}
                onDisbursePayroll={(pay) =>
                  enqueueMutation('UPSERT_PAYROLL', pay, 'Payroll disbursed.')
                }
                onMarkTeacherAttendance={(tatt) =>
                  enqueueMutation('UPSERT_TEACHER_ATTENDANCE', tatt, 'Faculty attendance updated.')
                }
                onSubmitLeave={(leave) =>
                  enqueueMutation('SUBMIT_LEAVE_REQUEST', leave, 'Leave request submitted.')
                }
                onReviewLeave={(id, status, reviewNote) =>
                  enqueueMutation(
                    'REVIEW_LEAVE_REQUEST',
                    { id, status, reviewNote },
                    `Leave request ${status}.`
                  )
                }
                onOpenTeacher={(id) => setOverviewTarget({ kind: 'teacher', id })}
              />
            )}

            {activeTab === 'calendar' && (
              <CalendarAndNoticesModule
                bundle={activeWorkspaceBundle || bundle}
                effectiveRole={effectiveRole}
                focusedStudentId={focusedStudentId}
                onEnablePush={handleEnablePushAlerts}
                onSendTestPush={handleSendTestAlert}
                onSaveEvent={(evt) =>
                  enqueueMutation('UPSERT_CALENDAR_EVENT', evt, 'Calendar event saved.')
                }
                onDeleteEvent={(id) =>
                  enqueueMutation('DELETE_CALENDAR_EVENT', { id }, 'Calendar event removed.')
                }
                onPublishAnnouncement={(ann) =>
                  enqueueMutation('CREATE_ANNOUNCEMENT', ann, 'Announcement broadcast.')
                }
                onSaveTimetableSlot={(slot) =>
                  enqueueMutation('UPSERT_TIMETABLE_SLOT', slot, 'Timetable slot saved.')
                }
                onSaveTimetableSlots={(slots, onConfirmed) => {
                  if (slots.length === 0) return;
                  if (slots.length === 1) {
                    enqueueMutation(
                      'UPSERT_TIMETABLE_SLOT',
                      slots[0],
                      'Timetable period saved.',
                      onConfirmed
                    );
                    return;
                  }
                  const days = Array.from(
                    new Set(slots.map((s) => s.dayOfWeek).filter(Boolean))
                  ).join(', ');
                  const subjects = Array.from(
                    new Set(slots.map((s) => (s.subject || '').trim()).filter(Boolean))
                  );
                  const subjectLabel =
                    subjects.length === 1
                      ? `"${subjects[0]}"`
                      : `${subjects.length} subjects`;
                  enqueueBatchMutations(
                    slots.map((slot) => ({
                      type: 'UPSERT_TIMETABLE_SLOT' as const,
                      payloadData: slot,
                    })),
                    {
                      variant: 'save',
                      title: `Save ${slots.length} Timetable Periods?`,
                      description: `Save ${subjectLabel} across ${days} in the weekly timetable?`,
                      confirmLabel: `Save ${slots.length} Periods`,
                    },
                    `${slots.length} timetable periods saved.`,
                    onConfirmed
                  );
                }}
                onDeleteTimetableSlot={(id) =>
                  enqueueMutation('DELETE_TIMETABLE_SLOT', { id }, 'Timetable slot deleted.')
                }
                onQuickAdd={effectiveRole === 'admin' ? openQuickAdd : undefined}
                onAddSubjectToSection={
                  effectiveRole === 'admin'
                    ? (classId, subjectName) => {
                        const target =
                          bundle.classes.find((c) => c.id === classId) || bundle.classes[0];
                        const clean = subjectName.trim();
                        if (!target || !clean) return;
                        const existing = Array.isArray(target.subjects) ? target.subjects : [];
                        if (existing.some((s) => s.toLowerCase() === clean.toLowerCase())) return;
                        enqueueMutation(
                          'UPSERT_CLASS',
                          { id: target.id, subjects: [...existing, clean] },
                          `Added subject "${clean}" to ${target.name}.`
                        );
                      }
                    : undefined
                }
              />
            )}
            </>
            )}

            {activeTab === 'settings' && (
              <InstituteSettingsModule
                bundle={bundle}
                user={user}
                token={token}
                pendingMutations={pendingQueue}
                isOnline={isOnline}
                notificationDiagnostics={notificationDiagnostics}
                serverPushStatus={serverPushStatus}
                onEnablePush={handleEnablePushAlerts}
                onSendTestPush={handleSendTestAlert}
                onUpdateInstitute={(patch) =>
                  enqueueMutation('UPDATE_INSTITUTE', patch, 'Institution settings saved.')
                }
                onUserUpdated={(updatedUser, newToken) => {
                  const effectiveToken = newToken || token;
                  if (newToken) setToken(newToken);
                  setUser(updatedUser);
                  saveSavedSession({
                    token: effectiveToken,
                    user: updatedUser,
                    institute: bundleRef.current?.institute,
                    authMode,
                    activeTab,
                    savedAt: new Date().toISOString(),
                  });
                  showToast('Password updated successfully.');
                }}
                onForceSync={() => flushSyncQueue(token, user, undefined, undefined, true)}
                initialSection={settingsSection}
                onSectionChange={updateSettingsSection}
                onSubscriptionSync={applySubscriptionToBundle}
                onBillingConfigSync={applyPlatformBillingConfig}
                onOpenSuperAdmin={isSuperAdmin ? () => setActiveTab('super_admin') : undefined}
              />
            )}

            {activeTab === 'super_admin' && isSuperAdmin && (
              <SuperAdminBillingPanel
                token={token}
                onSubscriptionChanged={() => flushSyncQueue(token, user, undefined, undefined, true)}
                onConfigChanged={applyPlatformBillingConfig}
              />
            )}

            {activeTab === 'owner_emails' && isSuperAdmin && (
              <OwnerEmailsPanel token={token} />
            )}
            </Suspense>
            </AppErrorBoundary>
          </div>
        </main>
      </div>

      {/* Transient Confirmation Toast */}
      {toastAnim.mounted && lastToastRef.current && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-[80] rounded-xl border border-[#1B4332]/25 bg-[#1B4332] text-[#FAF8F4] pl-4 pr-2.5 py-2.5 text-xs font-semibold shadow-lg flex items-center gap-2.5 no-print ${toastAnim.panelClass}`}
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>{toastMessage || lastToastRef.current}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="p-1 rounded-md hover:bg-white/10 text-[#FAF8F4]/80"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Command Palette Search Modal */}
      <CommandPaletteModal
        open={searchModalOpen}
        bundle={activeWorkspaceBundle || bundle}
        effectiveRole={effectiveRole}
        modules={visibleNav.map((n) => ({ id: n.id, label: n.label }))}
        onClose={() => setSearchModalOpen(false)}
        onSelectModule={(tabId) => navigateToTab(tabId as NavTab)}
        onOpenStudent={(id) => setOverviewTarget({ kind: 'student', id })}
        onOpenTeacher={(id) => setOverviewTarget({ kind: 'teacher', id })}
      />

      {/* Global Student / Teacher Overview Drawer */}
      <PersonOverviewModal
        target={overviewTarget}
        bundle={bundle}
        userRole={effectiveRole}
        token={token}
        onClose={() => setOverviewTarget(null)}
        onEditStudent={
          effectiveRole === 'admin' || isClassIncharge
            ? (stu) => {
                navigateToTab('students');
                setPendingEditRequest({ kind: 'student', id: stu.id, nonce: Date.now() });
              }
            : undefined
        }
        onDeleteStudent={
          effectiveRole === 'admin' || isClassIncharge
            ? (stu) => enqueueMutation('DELETE_STUDENT', { id: stu.id }, 'Student removed.')
            : undefined
        }
        onEditTeacher={(tch) => {
          navigateToTab('teachers');
          setPendingEditRequest({ kind: 'teacher', id: tch.id, nonce: Date.now() });
        }}
        onDeleteTeacher={(tch) => enqueueMutation('DELETE_TEACHER', { id: tch.id }, 'Faculty removed.')}
        onNavigate={(tabId) => navigateToTab(tabId as NavTab)}
        onOpenStudent={(id) => setOverviewTarget({ kind: 'student', id })}
        onOpenTeacher={(id) => setOverviewTarget({ kind: 'teacher', id })}
        onShowToast={showToast}
        canAccessStudentCards={canAccessStudentCards}
        canManageFees={canManageFees}
      />

      {/* Voluntary Password Change Pop-Up Modal */}
      <ForcePasswordChangeModal
        open={showChangePasswordModal}
        user={user}
        token={token}
        mandatory={false}
        onPasswordUpdated={(updatedUser, newToken) => {
          const effectiveToken = newToken || token;
          if (newToken) setToken(newToken);
          setUser(updatedUser);
          saveSavedSession({
            token: effectiveToken,
            user: updatedUser,
            institute: bundleRef.current?.institute,
            authMode,
            activeTab,
            savedAt: new Date().toISOString(),
          });
          setShowChangePasswordModal(false);
          showToast('Password updated successfully.');
        }}
        onCancelOrLogout={() => setShowChangePasswordModal(false)}
      />

      {/* Inline Quick-Add Entity Portal Modal (Class / Section / Teacher / Student) */}
      <QuickAddEntityModal
        open={Boolean(quickAddState)}
        mode={quickAddState?.mode || 'teacher'}
        bundle={bundle}
        presetGradeLevel={quickAddState?.presetGradeLevel}
        presetClassId={quickAddState?.presetClassId}
        token={token}
        onClose={() => setQuickAddState(null)}
        onEnqueueMutation={enqueueMutation}
        onCreated={(result) => quickAddState?.onCreated(result)}
        onOpenBilling={effectiveRole === 'admin' ? openBillingSettings : undefined}
      />

      {/* Global Save / Delete Confirmation Modal */}
      <ConfirmActionModal
        open={Boolean(pendingConfirm)}
        variant={pendingConfirm?.variant}
        title={pendingConfirm?.title}
        description={pendingConfirm?.description}
        confirmLabel={pendingConfirm?.confirmLabel}
        onCancel={() => setPendingConfirm(null)}
        onConfirm={() => {
          if (!pendingConfirm) return;
          const action = pendingConfirm;
          setPendingConfirm(null);
          const ok =
            action.batch && action.batch.length > 0
              ? commitBatchMutations(action.batch, action.notice)
              : commitBatchMutations(
                  [{ type: action.type, payloadData: action.payloadData }],
                  action.notice
                );
          if (ok) {
            action.onConfirmed?.();
          }
        }}
      />

      {/* Mobile Fixed Bottom Navigation Bar (<= 15% combined sticky height) */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#E5DFD3] h-16 pb-safe grid grid-cols-5 items-center no-print"
      >
        {primaryMobileTabs.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const featureDisabled = Boolean(
            item.featureKey && !isFeatureEnabled(platformBillingConfig, item.featureKey)
          );
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                navigateToTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`relative flex flex-col items-center justify-center h-full min-h-[44px] transition-colors ${
                active
                  ? 'text-[#1B4332] font-semibold'
                  : featureDisabled
                    ? 'text-[#526071]/70'
                    : 'text-[#526071]'
              }`}
            >
              {active && (
                <span className="absolute top-0 w-7 h-0.5 rounded-full bg-[#1B4332] animate-nav-indicator" />
              )}
              {featureDisabled && (
                <span
                  aria-label="Temporarily unavailable"
                  className="absolute top-2 right-4 w-2 h-2 rounded-full bg-amber-500"
                />
              )}
              <Icon className="w-5 h-5" />
              <span className="text-[10px] mt-1 tracking-tight whitespace-nowrap">
                {item.mobileLabel || item.label}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          className={`relative flex flex-col items-center justify-center h-full min-h-[44px] transition-colors ${
            mobileMenuOpen || isOverflowTabActive ? 'text-[#1B4332] font-semibold' : 'text-[#526071]'
          }`}
        >
          {(mobileMenuOpen || isOverflowTabActive) && (
            <span className="absolute top-0 w-7 h-0.5 rounded-full bg-[#1B4332] animate-nav-indicator" />
          )}
          <Menu className="w-5 h-5" />
          <span className="text-[10px] mt-1 tracking-tight">More</span>
        </button>
      </nav>

      {/* Mobile More Pop-Up Menu */}
      {mobileMenuAnim.mounted && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="EduNex Modules"
          className={`lg:hidden fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 no-print ${mobileMenuAnim.backdropClass}`}
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className={`w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-2xl bg-[#FAF8F4] border border-[#E5DFD3] shadow-2xl p-5 space-y-4 ${mobileMenuAnim.panelClass}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 font-display text-base font-semibold text-[#1E293B] whitespace-nowrap min-w-0">
                <EduNexLogo size="xs" showWordmark={false} />
                <span className="truncate">EduNex Modules</span>
              </span>
              <div className="flex items-center gap-2">
                <PWAInstallButton compact />
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 rounded-lg text-[#526071]"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {effectiveRole === 'parent' && parentLinkedStudents.length > 0 && (
              <div
                data-testid="more-parent-student-switcher"
                className="rounded-xl border border-[#E5DFD3] bg-white p-3 space-y-2"
              >
                <div className="flex items-center justify-between text-xs font-semibold text-[#526071]">
                  <span className="inline-flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#1B4332]" />
                    <span>
                      {parentLinkedStudents.length > 1
                        ? `Select Student (${parentLinkedStudents.length})`
                        : 'Selected Student'}
                    </span>
                  </span>
                  {activeParentStudent && (
                    <span className="font-mono text-[11px] text-[#1B4332] truncate max-w-[150px]">
                      {activeParentStudent.fullName}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-1.5 max-h-44 overflow-y-auto">
                  {parentLinkedStudents.map((child) => {
                    const isSelected = child.id === activeParentStudent?.id;
                    const childCls = bundle.classes.find((c) => c.id === child.classId);
                    return (
                      <button
                        key={child.id}
                        type="button"
                        aria-pressed={isSelected}
                        disabled={parentLinkedStudents.length <= 1}
                        onClick={() => handleSelectParentStudent(child.id, { announce: true })}
                        className={`w-full flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                          isSelected
                            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4] font-semibold'
                            : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#1E293B] hover:bg-[#F3EFE6] cursor-pointer'
                        } disabled:cursor-default`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <AvatarBox
                            name={child.fullName}
                            src={child.photoUrl}
                            r2Key={child.photoKey}
                            token={token}
                            sizeClass="w-7 h-7"
                            roundedClass="rounded-lg"
                          />
                          <div className="min-w-0">
                            <div className="truncate">{child.fullName}</div>
                            <div
                              className={`text-[11px] font-mono truncate ${
                                isSelected ? 'text-[#FAF8F4]/80' : 'text-[#526071]'
                              }`}
                            >
                              {childCls
                                ? `${childCls.gradeLevel} · ${childCls.section}`
                                : `Sec ${child.section}`}
                              {child.rollNo ? ` · Roll ${child.rollNo}` : ''}
                            </div>
                          </div>
                        </div>
                        {isSelected && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {user.role === 'admin' &&
              !isOwnerOnlySession &&
              (() => {
                const sub = normalizeSubscription(bundle.institute.subscription);
                const planCfg = getPlanConfig(sub.planId);
                const proOn = isProDesignActive(sub);
                const proDays = getDaysRemaining(sub.proDesignExpiresAt);
                const aiRemaining = sub.aiScanCredits;
                const aiTotal = Math.max(
                  aiRemaining,
                  sub.totalAiScanCreditsIssued ?? aiRemaining,
                );
                const smsRemaining = sub.smsCredits;
                const smsTotal = Math.max(
                  smsRemaining,
                  sub.totalSmsCreditsIssued ?? smsRemaining,
                );
                const aiScanEnabled = isFeatureEnabled(platformBillingConfig, 'aiScan');
                const proDesignEnabled = isFeatureEnabled(platformBillingConfig, 'proDesign');
                const smsEnabled = isFeatureEnabled(platformBillingConfig, 'sms');
                const expiryLabel = subscriptionAccess.expiresAt
                  ? new Date(subscriptionAccess.expiresAt).toLocaleDateString('en-PK', {
                      day: 'numeric',
                      month: 'short',
                      year: 'numeric',
                    })
                  : 'No expiry';
                const statusLabel = subscriptionAccess.accessBlocked
                  ? 'Expired'
                  : subscriptionAccess.isTrial
                    ? 'Trial'
                    : 'Active';
                const statusTone = subscriptionAccess.accessBlocked
                  ? 'bg-red-50 text-red-700 border-red-200'
                  : subscriptionAccess.isTrial
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-emerald-50 text-[#1B4332] border-emerald-200';
                const studentLimitLabel =
                  subscriptionAccess.effectiveStudentLimit === null
                    ? 'Unlimited'
                    : subscriptionAccess.effectiveStudentLimit.toLocaleString('en-PK');
                return (
                  <button
                    type="button"
                    data-testid="more-current-plan-card"
                    onClick={() => {
                      openBillingSettings();
                      setMobileMenuOpen(false);
                    }}
                    className="w-full text-left rounded-xl border border-[#E5DFD3] bg-white hover:border-[#1B4332]/50 hover:bg-[#FAF8F4] p-3.5 space-y-2.5 transition-colors cursor-pointer"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#526071]">
                          <CreditCard className="w-3.5 h-3.5 text-[#1B4332] shrink-0" />
                          <span>Current Plan</span>
                        </div>
                        <div className="font-display text-sm font-semibold text-[#1E293B] mt-0.5 truncate">
                          {planCfg.name}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${statusTone}`}
                      >
                        {statusLabel}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#526071] border-t border-[#E5DFD3] pt-2">
                      <span>Expiry</span>
                      <span className="font-mono font-semibold tabular-nums text-[#1E293B]">
                        {expiryLabel}
                        {subscriptionAccess.daysRemaining !== null
                          ? ` · ${subscriptionAccess.daysRemaining}d left`
                          : ''}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px]">
                      <div className="rounded-lg bg-[#FAF8F4] border border-[#E5DFD3] px-2.5 py-1.5">
                        <div className="flex items-center gap-1 text-[10px] text-[#526071]">
                          <ScanLine className="w-3 h-3 text-[#1B4332] shrink-0" />
                          <span>AI Mark Scans</span>
                        </div>
                        <div className="font-mono font-semibold tabular-nums text-[#1E293B] mt-0.5">
                          {aiScanEnabled ? (
                            `${aiRemaining.toLocaleString('en-PK')} / ${aiTotal.toLocaleString('en-PK')}`
                          ) : (
                            <span className="font-sans text-[10px] font-bold text-amber-800">
                              Temp. Unavailable
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg bg-[#FAF8F4] border border-[#E5DFD3] px-2.5 py-1.5">
                        <div className="flex items-center gap-1 text-[10px] text-[#526071]">
                          <Palette className="w-3 h-3 text-[#1B4332] shrink-0" />
                          <span>Pro PDF Design</span>
                        </div>
                        <div className="font-semibold text-[#1E293B] mt-0.5 truncate">
                          {!proDesignEnabled ? (
                            <span className="text-[10px] font-bold text-amber-800">
                              Temp. Unavailable
                            </span>
                          ) : proOn ? (
                            proDays !== null ? `Active · ${proDays}d` : 'Active'
                          ) : (
                            'Standard Only'
                          )}
                        </div>
                      </div>

                      <div className="rounded-lg bg-[#FAF8F4] border border-[#E5DFD3] px-2.5 py-1.5">
                        <div className="flex items-center gap-1 text-[10px] text-[#526071]">
                          <Users className="w-3 h-3 text-[#1B4332] shrink-0" />
                          <span>Students</span>
                        </div>
                        <div className="font-mono font-semibold tabular-nums text-[#1E293B] mt-0.5">
                          {bundle.students.length.toLocaleString('en-PK')} / {studentLimitLabel}
                        </div>
                      </div>

                      <div className="rounded-lg bg-[#FAF8F4] border border-[#E5DFD3] px-2.5 py-1.5">
                        <div className="flex items-center gap-1 text-[10px] text-[#526071]">
                          <MessageSquare className="w-3 h-3 text-[#1B4332] shrink-0" />
                          <span>SMS Credits</span>
                        </div>
                        <div className="font-mono font-semibold tabular-nums text-[#1E293B] mt-0.5">
                          {smsEnabled ? (
                            `${smsRemaining.toLocaleString('en-PK')} / ${smsTotal.toLocaleString('en-PK')}`
                          ) : (
                            <span className="font-sans text-[10px] font-bold text-amber-800">
                              Temp. Unavailable
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] font-semibold text-[#1B4332] flex items-center justify-between pt-0.5">
                      <span>Manage plan, add-ons &amp; billing</span>
                      <span aria-hidden="true">&rarr;</span>
                    </div>
                  </button>
                );
              })()}

            <div className="grid grid-cols-2 gap-2.5">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                const featureDisabled = Boolean(
                  item.featureKey && !isFeatureEnabled(platformBillingConfig, item.featureKey)
                );
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      navigateToTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center justify-between gap-2 rounded-xl border p-3.5 text-xs font-semibold min-h-[48px] ${
                      activeTab === item.id
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : featureDisabled
                          ? 'border-amber-200 bg-amber-50/50 text-[#526071]'
                          : 'border-[#E5DFD3] bg-white text-[#1E293B]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {featureDisabled ? (
                      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 shrink-0">
                        Unavailable
                      </span>
                    ) : (
                      typeof item.count === 'number' &&
                      item.count > 0 && (
                        <span className="font-mono text-[11px] tabular-nums shrink-0">
                          {item.count}
                        </span>
                      )
                    )}
                  </button>
                );
              })}
              {!isOwnerOnlySession && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openPublicEsheet();
                  }}
                  className={`flex items-center justify-between gap-2 rounded-xl border p-3.5 text-xs font-semibold min-h-[48px] cursor-pointer ${
                    esheetsEnabled
                      ? 'border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] text-[#1E293B]'
                      : 'border-amber-200 bg-amber-50/50 text-[#526071]'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <FileText className="w-4 h-4 shrink-0 text-[#1B4332]" />
                    <span className="truncate">E-Sheets</span>
                  </span>
                  {!esheetsEnabled && (
                    <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800 shrink-0">
                      Unavailable
                    </span>
                  )}
                </button>
              )}
            </div>

            {user.role === 'admin' && (
              <div className="pt-2 border-t border-[#E5DFD3]">
                <label
                  htmlFor="mobile-portal-preview"
                  className="block text-xs font-semibold text-[#526071] mb-1.5"
                >
                  Admin Portal Preview
                </label>
                <select
                  id="mobile-portal-preview"
                  value={effectiveRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setPreviewRole(nextRole === 'admin' ? null : nextRole);
                    navigateToTab('overview', { resetHistory: true });
                    setMobileMenuOpen(false);
                  }}
                  className="w-full rounded-xl border border-[#E5DFD3] bg-white px-3 py-2.5 text-sm font-medium"
                >
                  <option value="admin">Admin View</option>
                  <option value="teacher">Preview: Teacher</option>
                  <option value="parent">Preview: Parent</option>
                  <option value="student">Preview: Student</option>
                </select>
              </div>
            )}

            <div className="pt-2">
              <WhatsAppSupportButton
                variant="secondary"
                size="md"
                label="WhatsApp Support"
                showNumber
                className="w-full justify-between"
                message={`Assalam-o-Alaikum EduNex Support, ${bundle.institute.name} (${bundle.institute.code}) needs assistance.`}
                testId="more-whatsapp-support"
              />
            </div>

            <div className="pt-3 border-t border-[#E5DFD3] flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <AvatarBox
                  name={user.displayName}
                  src={user.avatarUrl}
                  sizeClass="w-9 h-9"
                  roundedClass="rounded-lg"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#1E293B] truncate">
                    {user.displayName}
                  </div>
                  <div className="text-[11px] text-[#526071] truncate">
                    {roleLabel} · {user.phone || user.email}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setShowChangePasswordModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white px-3 py-2 text-xs font-semibold text-[#1E293B] min-h-[40px]"
                >
                  <KeyRound className="w-3.5 h-3.5 text-[#1B4332]" />
                  <span>Password</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleLogout();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 min-h-[40px]"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
    </PdfDesignProvider>
  );
}
