import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Building2,
  CalendarDays,
  CheckSquare,
  CreditCard,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  RefreshCw,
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
import { DashboardOverview } from './components/DashboardOverview';
import { FeesModule } from './components/FeesModule';
import { ForcePasswordChangeModal } from './components/ForcePasswordChangeModal';
import { GradesAndHomeworkModule } from './components/GradesAndHomeworkModule';
import { InstituteSettingsModule } from './components/InstituteSettingsModule';
import { PayrollModule } from './components/PayrollModule';
import { PWAInstallButton } from './components/PWAInstallButton';
import { StudentCardsModule } from './components/StudentCardsModule';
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

  const tokenRef = useRef<string | null>(null);
  tokenRef.current = token;
  const authModeRef = useRef<'firebase' | 'server'>('server');
  authModeRef.current = authMode;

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
      modeOverride?: 'firebase' | 'server'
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
          const res = await fetch('/api/institute/bundle', {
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
      setBundle(cached);
    }
    await flushSyncQueue(payload.token, payload.user, queued, nextMode);
  };

  const handleLogout = () => {
    if (authMode === 'firebase' || auth.currentUser) {
      void signOut(auth).catch(() => {});
    }
    setAuthMode('server');
    authModeRef.current = 'server';
    setToken(null);
    setUser(null);
    setBundle(null);
    setPreviewRole(null);
    setPendingQueue([]);
  };

  const enqueueMutation = useCallback(
    (type: PendingSyncMutation['type'], payloadData: unknown) => {
      if (!user || !bundle) return;
      const mutation: PendingSyncMutation = {
        mutationId: `mut-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        type,
        payload: payloadData,
        queuedAt: new Date().toISOString(),
      };

      const optimisticBundle = applyOptimisticMutation(bundle, mutation, user.displayName);
      setBundle(optimisticBundle);
      saveCachedBundle(user.instituteId, user.id, optimisticBundle);

      const nextQueue = [...pendingQueue, mutation];
      setPendingQueue(nextQueue);
      savePendingQueue(user.instituteId, user.id, nextQueue);

      if (navigator.onLine && tokenRef.current) {
        flushSyncQueue(tokenRef.current, user, nextQueue);
      }
    },
    [user, bundle, pendingQueue, flushSyncQueue]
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
        <div className="max-w-md text-center space-y-3 bg-white border border-[#E5DFD3] rounded-2xl p-6">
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
                  void flushSyncQueue(token, user);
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
    { id: 'attendance', label: 'Attendance', icon: CheckSquare, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'grades', label: 'Grades & HW', icon: BookOpen, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'analytics', label: 'Analytics', icon: BarChart3, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'cards', label: 'Student Cards', icon: CreditCard, roles: ['admin', 'teacher', 'parent', 'student'] },
    { id: 'fees', label: 'Fee Ledger', icon: Wallet, roles: ['admin', 'parent', 'student'] },
    { id: 'payroll', label: 'Staff Payroll', icon: Users, roles: ['admin', 'teacher'] },
    { id: 'calendar', label: 'Calendar', icon: CalendarDays, roles: ['admin', 'teacher', 'parent', 'student'] },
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
              {bundle.institute.code} · {effectiveRole.toUpperCase()}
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
            <span className="hidden lg:inline text-xs text-[#526071] whitespace-nowrap">
              {bundle.institute.name} / <strong className="text-[#1E293B]">{currentTitle}</strong>
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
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
            ) : null}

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
          {activeTab === 'overview' && (
            <DashboardOverview
              bundle={bundle}
              user={user}
              effectiveRole={effectiveRole}
              token={token}
              onNavigate={(tab) => setActiveTab(tab as NavTab)}
              onToggleHomework={(homeworkId, studentId, status) =>
                enqueueMutation('TOGGLE_HOMEWORK_SUBMISSION', { homeworkId, studentId, status })
              }
            />
          )}

          {activeTab === 'manage' && effectiveRole === 'admin' && (
            <CampusManagementModule
              bundle={bundle}
              currentUser={user}
              token={token}
              onSaveClass={(cls) => enqueueMutation('UPSERT_CLASS', cls)}
              onDeleteClass={(id) => enqueueMutation('DELETE_CLASS', { id })}
              onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu)}
              onDeleteStudent={(id) => enqueueMutation('DELETE_STUDENT', { id })}
              onSaveTeacher={(tch) => enqueueMutation('UPSERT_TEACHER', tch)}
              onDeleteTeacher={(id) => enqueueMutation('DELETE_TEACHER', { id })}
              onBundleUpdated={(nextBundle) => {
                setBundle(nextBundle);
                saveCachedBundle(user.instituteId, user.id, nextBundle);
              }}
            />
          )}

          {activeTab === 'attendance' && (
            <AttendanceModule
              bundle={bundle}
              effectiveRole={effectiveRole}
              token={token}
              onMarkAttendance={(rec) => enqueueMutation('UPSERT_ATTENDANCE', rec)}
            />
          )}

          {activeTab === 'grades' && (
            <GradesAndHomeworkModule
              bundle={bundle}
              effectiveRole={effectiveRole}
              token={token}
              focusedStudentId={focusedStudentId}
              onSaveGrade={(g) => enqueueMutation('UPSERT_GRADE', g)}
              onDeleteGrade={(id) => enqueueMutation('DELETE_GRADE', { id })}
              onSaveHomework={(hw) => enqueueMutation('UPSERT_HOMEWORK', hw)}
              onToggleHomework={(homeworkId, studentId, status) =>
                enqueueMutation('TOGGLE_HOMEWORK_SUBMISSION', { homeworkId, studentId, status })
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
              onSaveStudent={(stu) => enqueueMutation('UPSERT_STUDENT', stu)}
            />
          )}

          {activeTab === 'fees' && (
            <FeesModule
              bundle={bundle}
              effectiveRole={effectiveRole}
              onSaveFee={(fee) => enqueueMutation('UPSERT_FEE', fee)}
              onRecordPayment={(invoiceId, paymentAmount, paymentMethod) =>
                enqueueMutation('RECORD_FEE_PAYMENT', { invoiceId, paymentAmount, paymentMethod })
              }
            />
          )}

          {activeTab === 'payroll' && (
            <PayrollModule
              bundle={bundle}
              effectiveRole={effectiveRole}
              activeTeacherId={user.teacherId || bundle.teachers[0]?.id}
              onDisbursePayroll={(pay) => enqueueMutation('UPSERT_PAYROLL', pay)}
              onMarkTeacherAttendance={(tatt) =>
                enqueueMutation('UPSERT_TEACHER_ATTENDANCE', tatt)
              }
            />
          )}

          {activeTab === 'calendar' && (
            <CalendarAndNoticesModule
              bundle={bundle}
              effectiveRole={effectiveRole}
              onSaveEvent={(evt) => enqueueMutation('UPSERT_CALENDAR_EVENT', evt)}
              onDeleteEvent={(id) => enqueueMutation('DELETE_CALENDAR_EVENT', { id })}
              onPublishAnnouncement={(ann) => enqueueMutation('CREATE_ANNOUNCEMENT', ann)}
            />
          )}

          {activeTab === 'settings' && (
            <InstituteSettingsModule
              bundle={bundle}
              token={token}
              pendingMutations={pendingQueue}
              isOnline={isOnline}
              onUpdateInstitute={(patch) => enqueueMutation('UPDATE_INSTITUTE', patch)}
              onForceSync={() => flushSyncQueue(token, user)}
            />
          )}
        </main>
      </div>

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
          <div className="w-full rounded-t-3xl bg-[#FAF8F4] border-t border-[#E5DFD3] p-5 pb-8 space-y-4">
            <div className="flex items-center justify-between">
              <span className="font-display text-lg font-semibold text-[#1E293B]">
                Campus Modules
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
