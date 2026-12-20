import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  BookOpen,
  Building2,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
  Search,
  Settings,
  Users,
  Wallet,
  WifiOff,
  X,
} from 'lucide-react';
import { AnalyticsModule } from './components/AnalyticsModule';
import { AttendanceModule } from './components/AttendanceModule';
import { AuthGate } from './components/AuthGate';
import { AvatarBox } from './components/AvatarBox';
import { CalendarAndNoticesModule } from './components/CalendarAndNoticesModule';
import { CampusManagementModule } from './components/CampusManagementModule';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { DashboardOverview } from './components/DashboardOverview';
import { FeesModule } from './components/FeesModule';
import { ForcePasswordChangeModal } from './components/ForcePasswordChangeModal';
import { GradesAndHomeworkModule } from './components/GradesAndHomeworkModule';
import { InstituteSettingsModule } from './components/InstituteSettingsModule';
import { PayrollModule } from './components/PayrollModule';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StudentCardsModule } from './components/StudentCardsModule';
import { SubjectsModule } from './components/SubjectsModule';
import { signOut } from 'firebase/auth';
import { auth } from './firebase';
import {
  loadBundleFromFirestore,
  syncMutationToFirestore,
} from './services/firebaseSync';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  applyOptimisticMutation,
  loadCachedBundle,
  loadPendingQueue,
  saveCachedBundle,
  savePendingQueue,
} from './services/offlineSync';
import type {
  Institute,
  InstituteBundle,
  PendingSyncMutation,
  SessionUser,
  UserRole,
} from './types/school';

type NavTab =
  | 'overview'
  | 'manage'
  | 'subjects'
  | 'attendance'
  | 'grades'
  | 'analytics'
  | 'cards'
  | 'fees'
  | 'payroll'
  | 'calendar'
  | 'settings';

export default function App() {
  const isOnline = useOnlineStatus();
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [bundle, setBundle] = useState<InstituteBundle | null>(null);
  const [pendingQueue, setPendingQueue] = useState<PendingSyncMutation[]>([]);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'firebase' | 'server'>('server');
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [preselectedTestSubject, setPreselectedTestSubject] = useState<string | null>(null);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const tokenRef = useRef<string | null>(null);
  tokenRef.current = token;
  const authModeRef = useRef<'firebase' | 'server'>('server');
  authModeRef.current = authMode;
  const bundleRef = useRef<InstituteBundle | null>(null);
  bundleRef.current = bundle;
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToastMessage(null), 2600);
  }, []);

  const effectiveRole: UserRole =
    user?.role === 'admin' && previewRole ? previewRole : user?.role || 'student';

  const focusedStudentId =
    user?.role === 'student'
      ? user.studentId
      : user?.role === 'parent'
      ? user.linkedStudentIds[0]
      : bundle?.students[0]?.id;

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
      if (!navigator.onLine) return;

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
            const remaining = queue.filter((m) => !acked.has(m.mutationId));
            savePendingQueue(currentUser.instituteId, currentUser.id, remaining);
            setPendingQueue(remaining);
          }

          // Skip re-reading all 14+ Firestore collections when mutations succeeded on top of
          // already-loaded local optimistic state, unless an explicit full reload is requested.
          if (!forceFullReload && bundleRef.current && queue.length > 0) {
            const updated: InstituteBundle = {
              ...bundleRef.current,
              lastSyncedAt: new Date().toISOString(),
            };
            saveCachedBundle(currentUser.instituteId, currentUser.id, updated);
            setBundle(updated);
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
          saveCachedBundle(currentUser.instituteId, currentUser.id, fresh);
          setBundle(fresh);
          return;
        }

        if (queue.length > 0) {
          const res = await fetch('/api/institute/sync', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${authToken}`,
            },
            body: JSON.stringify({ mutations: queue }),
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
          const acked = new Set<string>(data.ackedIds || []);
          const remaining = queue.filter((m) => !acked.has(m.mutationId));
          savePendingQueue(currentUser.instituteId, currentUser.id, remaining);
          setPendingQueue(remaining);
          if (data.bundle) {
            saveCachedBundle(currentUser.instituteId, currentUser.id, data.bundle);
            setBundle(data.bundle);
          }
        } else {
          const currentVersion =
            !forceFullReload && bundleRef.current?.syncVersion
              ? `?version=${encodeURIComponent(bundleRef.current.syncVersion)}`
              : '';
          const res = await fetch(`/api/institute/bundle${currentVersion}`, {
            headers: { Authorization: `Bearer ${authToken}` },
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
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
            saveCachedBundle(currentUser.instituteId, currentUser.id, refreshed);
            setBundle(refreshed);
            return;
          }
          const fresh = data as InstituteBundle;
          saveCachedBundle(currentUser.instituteId, currentUser.id, fresh);
          setBundle(fresh);
        }
      } catch (err) {
        setSyncError(
          err instanceof Error
            ? err.message
            : 'Unable to synchronize workspace records. Please check your connection or Firestore rules.'
        );
      } finally {
        setSyncing(false);
      }
    },
    []
  );

  // Sync automatically when coming back online
  useEffect(() => {
    if (isOnline && token && user) {
      flushSyncQueue(token, user);
    }
  }, [isOnline, token, user, flushSyncQueue]);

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

  const handleAuthenticated = async (payload: {
    token: string;
    user: SessionUser;
    institute: Institute;
    authMode?: 'firebase' | 'server';
  }) => {
    const nextMode = payload.authMode || 'server';
    setAuthMode(nextMode);
    authModeRef.current = nextMode;
    setSyncError(null);
    setToken(payload.token);
    setUser(payload.user);
    setPreviewRole(null);
    setActiveTab('overview');

    const cached = loadCachedBundle(payload.user.instituteId, payload.user.id);
    const queued = loadPendingQueue(payload.user.instituteId, payload.user.id);
    setPendingQueue(queued);
    if (cached) {
      bundleRef.current = cached;
      setBundle(cached);
    }
    await flushSyncQueue(payload.token, payload.user, queued, nextMode, !cached);
  };

  const handleLogout = () => {
    if (authMode === 'firebase' || auth.currentUser) {
      void signOut(auth).catch(() => {});
    }
    setAuthMode('server');
    authModeRef.current = 'server';
    setToken(null);
    setUser(null);
    bundleRef.current = null;
    setBundle(null);
    setPreviewRole(null);
    setPendingQueue([]);
    setSearchModalOpen(false);
  };

  const enqueueMutation = useCallback(
    (type: PendingSyncMutation['type'], payloadData: unknown, notice?: string) => {
      if (!user || !bundle) return;
      const mutation: PendingSyncMutation = {
        mutationId: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type,
        payload: payloadData,
        queuedAt: new Date().toISOString(),
      };

      const optimisticBundle = applyOptimisticMutation(bundle, mutation, user.displayName);
      bundleRef.current = optimisticBundle;
      setBundle(optimisticBundle);
      saveCachedBundle(user.instituteId, user.id, optimisticBundle);

      const nextQueue = savePendingQueue(user.instituteId, user.id, [...pendingQueue, mutation]);
      setPendingQueue(nextQueue);

      if (notice) showToast(notice);

      if (navigator.onLine && tokenRef.current) {
        flushSyncQueue(tokenRef.current, user, nextQueue);
      }
    },
    [user, bundle, pendingQueue, flushSyncQueue, showToast]
  );

  if (!token || !user) {
    return <AuthGate onAuthenticated={handleAuthenticated} />;
  }

  if (user.mustChangePassword || showChangePasswordModal) {
    return (
      <ForcePasswordChangeModal
        user={user}
        token={token}
        mandatory={Boolean(user.mustChangePassword)}
        onPasswordUpdated={(updatedUser) => {
          setUser(updatedUser);
          setShowChangePasswordModal(false);
        }}
        onCancelOrLogout={() => {
          if (user.mustChangePassword) {
            handleLogout();
          } else {
            setShowChangePasswordModal(false);
          }
        }}
      />
    );
  }

  if (!bundle) {
    return (
      <div className="min-h-screen bg-[#FAF8F4] flex items-center justify-center p-6">
        <div className="max-w-md text-center space-y-3 bg-white border border-[#E5DFD3] rounded-2xl p-6 animate-scale-in">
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
    icon: React.FC<{ className?: string }>;
    roles: UserRole[];
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'manage', label: 'Manage Campus', icon: Building2, roles: ['admin'] },
    { id: 'subjects', label: 'Subjects', icon: BookMarked, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'attendance', label: 'Attendance', icon: CheckSquare, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'grades', label: 'Grades & HW', icon: BookOpen, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'analytics', label: 'Analytics', icon: BarChart3, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'cards', label: 'Student Cards', icon: CreditCard, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'fees', label: 'Fee Ledger', icon: Wallet, roles: ['admin', 'parent', 'student'] },
    { id: 'payroll', label: 'Staff Payroll', icon: Users, roles: ['admin', 'teacher'] },
    { id: 'calendar', label: 'Calendar & Schedule', icon: CalendarDays, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'settings', label: 'Settings & R2', icon: Settings, roles: ['admin'] },
  ];

  const visibleNav = navItems.filter((n) => n.roles.includes(effectiveRole));
  const primaryMobileTabs = visibleNav.slice(0, 4);
  const currentTitle = visibleNav.find((n) => n.id === activeTab)?.label || 'Overview';

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#1E293B] flex flex-col lg:flex-row">
      {/* Desktop Left Sidebar (256px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 border-r border-[#E5DFD3] bg-white z-30 no-print">
        <div className="p-5 border-b border-[#E5DFD3] flex items-center gap-3">
          <img
            src={bundle.institute.logoUrl || '/src/assets/images/school_crest_emblem_1797767946279.jpg'}
            alt={bundle.institute.name}
            referrerPolicy="no-referrer"
            className="w-9 h-9 rounded-xl object-cover border border-[#E5DFD3] shrink-0"
          />
          <div className="min-w-0">
            <div className="font-display text-base font-semibold text-[#1E293B] truncate">
              {bundle.institute.name}
            </div>
            <div className="font-mono text-[11px] text-[#526071] truncate">
              EduNex · {bundle.institute.code} · {effectiveRole.toUpperCase()}
            </div>
          </div>
        </div>

        <nav className="flex-1 p-3.5 space-y-1 overflow-y-auto">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1B4332] text-[#FAF8F4]'
                    : 'text-[#526071] hover:bg-[#FAF8F4] hover:text-[#1E293B]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Admin Portal Preview Switcher */}
        {user.role === 'admin' && (
          <div className="p-3.5 border-t border-[#E5DFD3] bg-[#FAF8F4]/70">
            <label className="block text-[11px] font-semibold text-[#526071] mb-1.5">
              Portal View Switcher
            </label>
            <select
              value={effectiveRole}
              onChange={(e) => {
                const nextRole = e.target.value as UserRole;
                setPreviewRole(nextRole === 'admin' ? null : nextRole);
                setActiveTab('overview');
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
              title="Change Password"
            >
              <KeyRound className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-lg text-[#526071] hover:bg-[#FAF8F4] hover:text-red-700"
              title="Switch Institute / Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        {/* Top Bar (Compact 56px on mobile, clean 3-zone header on desktop) */}
        <header className="sticky top-0 z-20 h-14 bg-white/90 backdrop-blur-md border-b border-[#E5DFD3] px-4 lg:px-8 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <span className="lg:hidden font-display text-base font-semibold text-[#1E293B] truncate">
              {bundle.institute.name}
            </span>
            <span className="hidden lg:inline text-xs text-[#526071] whitespace-nowrap truncate">
              <strong className="text-[#1B4332]">EduNex</strong> · {bundle.institute.name} /{' '}
              <strong className="text-[#1E293B]">{currentTitle}</strong>
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-3 py-1.5 text-xs text-[#526071] min-h-[36px]"
              title="Quick Search (Ctrl/Cmd + K)"
            >
              <Search className="w-3.5 h-3.5 text-[#1B4332]" />
              <span className="hidden sm:inline">Quick Search</span>
              <kbd className="hidden md:inline font-mono text-[10px] text-[#526071]">⌘K</kbd>
            </button>

            {!isOnline ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
                <WifiOff className="w-3.5 h-3.5" />
                <span>Offline ({pendingQueue.length} queued)</span>
              </span>
            ) : pendingQueue.length > 0 || syncing ? (
              <button
                type="button"
                onClick={() => flushSyncQueue(token, user)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B4332] whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>{syncing ? 'Syncing...' : `Sync ${pendingQueue.length}`}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  void flushSyncQueue(token, user, undefined, undefined, true);
                  showToast('Refreshing workspace data...');
                }}
                className="p-2 rounded-lg text-[#526071] hover:bg-[#FAF8F4] hover:text-[#1B4332]"
                title="Refresh Workspace"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            )}

            <PWAInstallButton compact />

            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden inline-flex items-center justify-center rounded-lg border border-[#E5DFD3] p-2 text-[#526071] min-h-[38px] min-w-[38px]"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Main Scroll Viewport */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          <div key={activeTab} className="animate-view-enter">
            {activeTab === 'overview' && (
              <DashboardOverview
                bundle={bundle}
                user={user}
                effectiveRole={effectiveRole}
                token={token}
                onNavigate={(tab) => setActiveTab(tab as NavTab)}
                onToggleHomework={(homeworkId, studentId, status, note) =>
                  enqueueMutation(
                    'TOGGLE_HOMEWORK_SUBMISSION',
                    { homeworkId, studentId, status, note },
                    'Homework status updated.'
                  )
                }
              />
            )}

            {activeTab === 'manage' && effectiveRole === 'admin' && (
              <CampusManagementModule
                bundle={bundle}
                currentUser={user}
                token={token}
                onSaveClass={(cls) => enqueueMutation('UPSERT_CLASS', cls, 'Class saved.')}
                onDeleteClass={(id) => enqueueMutation('DELETE_CLASS', { id }, 'Class removed.')}
                onSaveSubject={(sub) => enqueueMutation('UPSERT_SUBJECT', sub, 'Subject saved.')}
                onDeleteSubject={(id) => enqueueMutation('DELETE_SUBJECT', { id }, 'Subject deleted.')}
                onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu, 'Student saved.')}
                onDeleteStudent={(id) => enqueueMutation('DELETE_STUDENT', { id }, 'Student removed.')}
                onSaveTeacher={(tch) => enqueueMutation('UPSERT_TEACHER', tch, 'Faculty saved.')}
                onDeleteTeacher={(id) => enqueueMutation('DELETE_TEACHER', { id }, 'Faculty removed.')}
                onOpenTestForSubject={(subjectName) => {
                  setPreselectedTestSubject(subjectName);
                  setActiveTab('grades');
                }}
                onBundleUpdated={(nextBundle) => {
                  bundleRef.current = nextBundle;
                  setBundle(nextBundle);
                  saveCachedBundle(user.instituteId, user.id, nextBundle);
                }}
              />
            )}

            {activeTab === 'subjects' && (
              <SubjectsModule
                bundle={bundle}
                effectiveRole={effectiveRole}
                onSaveSubject={(sub) => enqueueMutation('UPSERT_SUBJECT', sub, 'Subject saved.')}
                onDeleteSubject={(id) => enqueueMutation('DELETE_SUBJECT', { id }, 'Subject deleted.')}
                onOpenTestForSubject={(subjectName) => {
                  setPreselectedTestSubject(subjectName);
                  setActiveTab('grades');
                }}
              />
            )}

            {activeTab === 'attendance' && (
              <AttendanceModule
                bundle={bundle}
                user={user}
                effectiveRole={effectiveRole}
                token={token}
                onMarkAttendance={(rec) => enqueueMutation('UPSERT_ATTENDANCE', rec)}
                onBatchMarkAttendance={(records) =>
                  enqueueMutation(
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
              />
            )}

            {activeTab === 'grades' && (
              <GradesAndHomeworkModule
                bundle={bundle}
                effectiveRole={effectiveRole}
                token={token}
                focusedStudentId={focusedStudentId}
                preselectedTestSubject={preselectedTestSubject}
                onClearPreselectedTestSubject={() => setPreselectedTestSubject(null)}
                onSaveGrade={(g) => enqueueMutation('UPSERT_GRADE', g, 'Grade recorded.')}
                onSaveBatchGrades={(entries) =>
                  enqueueMutation(
                    'UPSERT_BATCH_GRADES',
                    { entries },
                    `Saved ${entries.length} test score(s).`
                  )
                }
                onDeleteGrade={(id) => enqueueMutation('DELETE_GRADE', { id }, 'Grade deleted.')}
                onSaveHomework={(hw) => enqueueMutation('UPSERT_HOMEWORK', hw, 'Homework assigned.')}
                onToggleHomework={(homeworkId, studentId, status, note) =>
                  enqueueMutation(
                    'TOGGLE_HOMEWORK_SUBMISSION',
                    { homeworkId, studentId, status, note },
                    'Homework status updated.'
                  )
                }
              />
            )}

            {activeTab === 'analytics' && (
              <AnalyticsModule
                bundle={bundle}
                effectiveRole={effectiveRole}
                focusedStudentId={focusedStudentId}
              />
            )}

            {activeTab === 'cards' && (
              <StudentCardsModule
                bundle={bundle}
                effectiveRole={effectiveRole}
                token={token}
                focusedStudentId={focusedStudentId}
                onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu, 'Student card updated.')}
              />
            )}

            {activeTab === 'fees' && (
              <FeesModule
                bundle={bundle}
                effectiveRole={effectiveRole}
                onSaveFee={(fee) => enqueueMutation('UPSERT_FEE', fee, 'Invoice issued.')}
                onRecordPayment={(invoiceId, paymentAmount, paymentMethod) =>
                  enqueueMutation(
                    'RECORD_FEE_PAYMENT',
                    { invoiceId, paymentAmount, paymentMethod },
                    'Payment recorded.'
                  )
                }
              />
            )}

            {activeTab === 'payroll' && (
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
              />
            )}

            {activeTab === 'calendar' && (
              <CalendarAndNoticesModule
                bundle={bundle}
                effectiveRole={effectiveRole}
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
                onDeleteTimetableSlot={(id) =>
                  enqueueMutation('DELETE_TIMETABLE_SLOT', { id }, 'Timetable slot deleted.')
                }
              />
            )}

            {activeTab === 'settings' && (
              <InstituteSettingsModule
                bundle={bundle}
                token={token}
                pendingMutations={pendingQueue}
                isOnline={isOnline}
                onUpdateInstitute={(patch) =>
                  enqueueMutation('UPDATE_INSTITUTE', patch, 'Institution settings saved.')
                }
                onForceSync={() => flushSyncQueue(token, user, undefined, undefined, true)}
              />
            )}
          </div>
        </main>
      </div>

      {/* Transient Confirmation Toast */}
      {toastMessage && (
        <div className="fixed bottom-20 lg:bottom-6 right-4 sm:right-6 z-40 rounded-xl border border-[#1B4332]/25 bg-[#1B4332] text-[#FAF8F4] px-4 py-2.5 text-xs font-semibold shadow-lg flex items-center gap-2 animate-scale-in no-print">
          <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Command Palette Search Modal */}
      <CommandPaletteModal
        open={searchModalOpen}
        bundle={bundle}
        effectiveRole={effectiveRole}
        modules={visibleNav.map((n) => ({ id: n.id, label: n.label }))}
        onClose={() => setSearchModalOpen(false)}
        onSelectModule={(tabId) => setActiveTab(tabId as NavTab)}
      />

      {/* Mobile Fixed Bottom Navigation Bar (<= 15% combined sticky height) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 backdrop-blur-md border-t border-[#E5DFD3] h-16 pb-safe grid grid-cols-5 items-center no-print">
        {primaryMobileTabs.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveTab(item.id);
                setMobileMenuOpen(false);
              }}
              className={`flex flex-col items-center justify-center h-full min-h-[44px] ${
                active ? 'text-[#1B4332] font-semibold' : 'text-[#526071]'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="text-[10px] mt-1 tracking-tight whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          className={`flex flex-col items-center justify-center h-full min-h-[44px] ${
            mobileMenuOpen ? 'text-[#1B4332] font-semibold' : 'text-[#526071]'
          }`}
        >
          <Menu className="w-5 h-5" />
          <span className="text-[10px] mt-1 tracking-tight">More</span>
        </button>
      </nav>

      {/* Mobile More Drawer Sheet */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-40 bg-slate-900/50 backdrop-blur-sm flex items-end no-print">
          <div className="w-full rounded-t-3xl bg-[#FAF8F4] border-t border-[#E5DFD3] p-5 pb-8 space-y-4 animate-drawer-up">
            <div className="flex items-center justify-between">
              <span className="font-display text-lg font-semibold text-[#1E293B]">
                EduNex Modules
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-2 rounded-lg text-[#526071]"
                aria-label="Close menu"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              {visibleNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center gap-2.5 rounded-xl border p-3.5 text-xs font-semibold min-h-[48px] ${
                      activeTab === item.id
                        ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                        : 'border-[#E5DFD3] bg-white text-[#1E293B]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {user.role === 'admin' && (
              <div className="pt-2 border-t border-[#E5DFD3]">
                <label className="block text-xs font-semibold text-[#526071] mb-1.5">
                  Admin Portal Preview
                </label>
                <select
                  value={effectiveRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setPreviewRole(nextRole === 'admin' ? null : nextRole);
                    setActiveTab('overview');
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
          </div>
        </div>
      )}
    </div>
  );
}
