import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Bell,
  BellOff,
  BellRing,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  Check,
  CheckCheck,
  Clock,
  Megaphone,
  Send,
  SlidersHorizontal,
  Wallet,
  X,
} from 'lucide-react';
import type {
  NotificationDiagnostics,
  ServerPushStatus,
} from '../services/notifications';
import type {
  CampusNotificationItem,
  NotificationCategory,
  NotificationPreferences,
  NotificationTargetTab,
} from '../utils/notificationFeed';
import { DEFAULT_NOTIFICATION_PREFERENCES } from '../utils/notificationFeed';
import { computeHeaderPopoverPosition, type HeaderPopoverPosition } from '../utils/popoverPosition';
import { useAnimatedPresence, useBodyScrollLock } from '../hooks/useAnimatedPresence';
import { useSystemBack } from '../hooks/useSystemBack';

interface NotificationCenterButtonProps {
  feed: CampusNotificationItem[];
  readIds: Set<string>;
  unreadCount: number;
  diagnostics: NotificationDiagnostics | null;
  serverStatus: ServerPushStatus | null;
  preferences?: NotificationPreferences;
  enablingPush?: boolean;
  testingPush?: boolean;
  onEnablePush: () => Promise<void>;
  onSendTestAlert: () => Promise<void>;
  onUpdatePreferences?: (next: NotificationPreferences) => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigateItem: (tab: NotificationTargetTab, item: CampusNotificationItem) => void;
}

type FilterTab = 'all' | 'unread' | 'announcement' | 'fees' | 'alerts';

const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  announcement: 'Notices',
  fees: 'Fees',
  attendance: 'Attendance',
  homework: 'Homework',
  leave: 'Leaves',
  calendar: 'Calendar',
};

const ALL_CATEGORIES: NotificationCategory[] = [
  'announcement',
  'fees',
  'attendance',
  'homework',
  'leave',
  'calendar',
];

function formatRelativeTime(iso: string): string {
  const ts = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? Date.parse(`${iso}T09:00:00Z`) : Date.parse(iso);
  if (!Number.isFinite(ts)) return iso;
  const diffMin = Math.round((Date.now() - ts) / 60_000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return iso.slice(0, 10);
}

function getCategoryIcon(
  category: NotificationCategory,
  severity: CampusNotificationItem['severity']
): { Icon: React.FC<{ className?: string }>; boxClass: string } {
  const urgentBox = 'bg-red-50 text-red-700 border-red-200';
  const successBox = 'bg-emerald-50 text-[#1B4332] border-emerald-200';
  const infoBox = 'bg-[#FAF8F4] text-[#1B4332] border-[#E5DFD3]';
  const amberBox = 'bg-amber-50 text-amber-800 border-amber-200';

  switch (category) {
    case 'announcement':
      return {
        Icon: Megaphone,
        boxClass: severity === 'urgent' ? urgentBox : amberBox,
      };
    case 'fees':
      return {
        Icon: Wallet,
        boxClass:
          severity === 'urgent' ? urgentBox : severity === 'success' ? successBox : amberBox,
      };
    case 'attendance':
      return {
        Icon: severity === 'urgent' ? AlertCircle : Clock,
        boxClass: severity === 'urgent' ? urgentBox : infoBox,
      };
    case 'homework':
      return {
        Icon: BookOpen,
        boxClass: severity === 'success' ? successBox : severity === 'urgent' ? amberBox : infoBox,
      };
    case 'leave':
      return {
        Icon: CalendarCheck,
        boxClass: severity === 'success' ? successBox : severity === 'urgent' ? urgentBox : infoBox,
      };
    case 'calendar':
    default:
      return {
        Icon: CalendarDays,
        boxClass: severity === 'urgent' ? amberBox : infoBox,
      };
  }
}

export const NotificationCenterButton: React.FC<NotificationCenterButtonProps> = ({
  feed,
  readIds,
  unreadCount,
  diagnostics,
  serverStatus,
  preferences,
  enablingPush = false,
  testingPush = false,
  onEnablePush,
  onSendTestAlert,
  onUpdatePreferences,
  onMarkRead,
  onMarkAllRead,
  onNavigateItem,
}) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterTab>('all');
  const [showPrefs, setShowPrefs] = useState(false);
  const [popoverPos, setPopoverPos] = useState<HeaderPopoverPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const syncRafRef = useRef<number | null>(null);

  const prefs = preferences ?? DEFAULT_NOTIFICATION_PREFERENCES;
  const mutedSet = useMemo(() => new Set(prefs.mutedCategories), [prefs.mutedCategories]);

  const { mounted, backdropClass, panelClass } = useAnimatedPresence(open);
  useBodyScrollLock(mounted);
  useSystemBack(open, () => setOpen(false), 52);

  const syncPosition = useCallback(() => {
    if (typeof window === 'undefined' || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const next = computeHeaderPopoverPosition({
      triggerRect: rect,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      panelWidth: 420,
      maxPanelHeight: 640,
    });
    setPopoverPos((prev) =>
      prev &&
      prev.top === next.top &&
      prev.left === next.left &&
      prev.width === next.width &&
      prev.maxHeight === next.maxHeight
        ? prev
        : next
    );
  }, []);

  useEffect(() => {
    if (!open) return;
    syncPosition();
    const scheduleSync = () => {
      if (syncRafRef.current !== null) return;
      syncRafRef.current = window.requestAnimationFrame(() => {
        syncRafRef.current = null;
        syncPosition();
      });
    };
    const onScroll = (e: Event) => {
      if (panelRef.current && e.target instanceof Node && panelRef.current.contains(e.target)) {
        return;
      }
      scheduleSync();
    };
    window.addEventListener('resize', scheduleSync);
    window.addEventListener('orientationchange', scheduleSync);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', scheduleSync);
      window.removeEventListener('orientationchange', scheduleSync);
      window.removeEventListener('scroll', onScroll, true);
      if (syncRafRef.current !== null) {
        window.cancelAnimationFrame(syncRafRef.current);
        syncRafRef.current = null;
      }
    };
  }, [open, syncPosition]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (showPrefs) {
          setShowPrefs(false);
        } else {
          setOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, showPrefs]);

  const hasUrgentUnread = useMemo(
    () =>
      feed.some(
        (item) =>
          !readIds.has(item.id) &&
          !mutedSet.has(item.category) &&
          item.severity === 'urgent'
      ),
    [feed, readIds, mutedSet]
  );

  const filteredItems = useMemo(() => {
    return feed.filter((item) => {
      if (filter === 'unread') return !readIds.has(item.id);
      if (filter === 'announcement') {
        return item.category === 'announcement' || item.category === 'calendar';
      }
      if (filter === 'fees') return item.category === 'fees';
      if (filter === 'alerts') {
        return (
          item.category === 'attendance' ||
          item.category === 'homework' ||
          item.category === 'leave'
        );
      }
      return true;
    });
  }, [feed, filter, readIds]);

  const { unreadItems, readItems } = useMemo(() => {
    const unread: CampusNotificationItem[] = [];
    const read: CampusNotificationItem[] = [];
    for (const item of filteredItems) {
      if (readIds.has(item.id)) read.push(item);
      else unread.push(item);
    }
    return { unreadItems: unread, readItems: read };
  }, [filteredItems, readIds]);

  const toggleCategoryMute = (category: NotificationCategory) => {
    if (!onUpdatePreferences) return;
    const nextMuted = mutedSet.has(category)
      ? prefs.mutedCategories.filter((c) => c !== category)
      : [...prefs.mutedCategories, category];
    onUpdatePreferences({ ...prefs, mutedCategories: nextMuted });
  };

  const perm = diagnostics?.permission ?? 'default';
  const pushBlockedInFrame = Boolean(diagnostics?.inIframe && perm !== 'granted');

  const TriggerIcon =
    !prefs.osPopupsEnabled && unreadCount === 0
      ? BellOff
      : unreadCount > 0
      ? BellRing
      : Bell;

  const renderItem = (item: CampusNotificationItem, isUnread: boolean) => {
    const { Icon, boxClass } = getCategoryIcon(item.category, item.severity);
    const isMuted = mutedSet.has(item.category);
    return (
      <div
        key={item.id}
        className={`group relative flex items-start gap-3 px-4 py-3 transition-colors hover:bg-[#FAF8F4] ${
          isUnread ? 'bg-[#FAF8F4]/70' : 'bg-white'
        }`}
      >
        <button
          type="button"
          onClick={() => {
            onMarkRead(item.id);
            setOpen(false);
            onNavigateItem(item.tab, item);
          }}
          className="flex-1 min-w-0 flex items-start gap-3 text-left cursor-pointer"
        >
          <div
            className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${boxClass}`}
          >
            <Icon className="w-4 h-4" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <span
                className={`text-xs leading-snug ${
                  isUnread ? 'font-semibold text-[#1E293B]' : 'font-medium text-[#526071]'
                }`}
              >
                {item.title}
              </span>
              <span className="font-mono text-[10px] text-[#526071] whitespace-nowrap shrink-0 mt-0.5">
                {formatRelativeTime(item.timestamp)}
              </span>
            </div>
            <p className="text-[11px] text-[#526071] mt-0.5 line-clamp-2 leading-relaxed">
              {item.body}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-medium text-[#526071]">
              <span>{CATEGORY_LABELS[item.category]}</span>
              {item.severity === 'urgent' && (
                <span className="text-red-700 font-semibold">· Urgent</span>
              )}
              {isMuted && <span className="text-amber-700">· Muted pop-ups</span>}
            </div>
          </div>
        </button>

        <div className="flex flex-col items-center justify-start gap-1.5 pt-1 shrink-0">
          {isUnread && (
            <>
              <span
                className={`w-2 h-2 rounded-full ${
                  item.severity === 'urgent' ? 'bg-red-600' : 'bg-[#1B4332]'
                }`}
                aria-hidden="true"
              />
              <button
                type="button"
                onClick={() => onMarkRead(item.id)}
                title="Mark as read"
                aria-label={`Mark "${item.title}" as read`}
                className="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 p-1 rounded-md text-[#526071] hover:text-[#1B4332] hover:bg-white transition-opacity cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0 ? `Notifications (${unreadCount} unread)` : 'Notifications'
        }
        title={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications & Alerts'
        }
        className={`relative inline-flex items-center justify-center w-9 sm:w-auto sm:px-2.5 h-[38px] rounded-xl border transition-colors shrink-0 cursor-pointer ${
          open
            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
            : unreadCount > 0
            ? 'border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[#1B4332]'
            : 'border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] text-[#526071]'
        }`}
      >
        <TriggerIcon className="w-4 h-4 shrink-0" />
        <span className="hidden xl:inline ml-1.5 text-xs font-semibold whitespace-nowrap">Alerts</span>
        {unreadCount > 0 && (
          <span
            className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-mono font-bold tabular-nums flex items-center justify-center shadow-sm ${
              hasUrgentUnread
                ? 'bg-red-600 text-white'
                : 'bg-[#1B4332] text-[#FAF8F4] border border-white'
            }`}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className={`fixed inset-0 z-[65] bg-slate-900/20 sm:bg-transparent no-print ${backdropClass}`}
            onClick={() => setOpen(false)}
          >
            <div
              ref={panelRef}
              role="dialog"
              aria-modal="true"
              aria-label="Campus Notifications"
              onClick={(e) => e.stopPropagation()}
              style={
                popoverPos
                  ? {
                      top: `${popoverPos.top}px`,
                      left: `${popoverPos.left}px`,
                      width: `${popoverPos.width}px`,
                      maxHeight: `${popoverPos.maxHeight}px`,
                    }
                  : undefined
              }
              className={`fixed inset-x-3 top-16 sm:inset-x-auto sm:right-4 lg:right-8 sm:w-[420px] max-h-[min(640px,calc(100dvh-5.5rem))] flex flex-col rounded-2xl border border-[#E5DFD3] bg-white shadow-2xl overflow-hidden ${panelClass}`}
            >
              {/* Header */}
              <div className="px-3.5 sm:px-4 py-3 border-b border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <div className="w-8 h-8 rounded-xl bg-[#1B4332] text-[#FAF8F4] flex items-center justify-center shrink-0">
                    <BellRing className="w-4 h-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[#1E293B] flex items-center gap-2 min-w-0">
                      <span className="truncate">Notifications</span>
                      {unreadCount > 0 && (
                        <span className="font-mono text-[11px] font-semibold text-[#1B4332] tabular-nums whitespace-nowrap shrink-0">
                          {unreadCount} new
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#526071] truncate">
                      {prefs.osPopupsEnabled
                        ? prefs.urgentOnly
                          ? 'Pop-ups: Urgent only (anti-spam)'
                          : 'Pop-ups: All unmuted categories'
                        : 'Pop-ups paused · In-app feed active'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {onUpdatePreferences && (
                    <button
                      type="button"
                      onClick={() => setShowPrefs((v) => !v)}
                      className={`inline-flex items-center justify-center w-8 h-8 rounded-lg border transition-colors cursor-pointer ${
                        showPrefs
                          ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                          : 'border-[#E5DFD3] bg-white text-[#526071] hover:text-[#1B4332]'
                      }`}
                      title="Notification alert preferences"
                      aria-label="Toggle notification preferences"
                      aria-expanded={showPrefs}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2 sm:px-2.5 h-8 text-[11px] font-semibold text-[#1B4332] whitespace-nowrap cursor-pointer"
                      title="Mark all notifications as read"
                      aria-label="Mark all notifications as read"
                    >
                      <CheckCheck className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden min-[380px]:inline">Read all</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-lg text-[#526071] hover:bg-white cursor-pointer"
                    aria-label="Close notifications"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Anti-Spam Preferences Drawer */}
              {showPrefs && onUpdatePreferences && (
                <div className="px-4 py-3 border-b border-[#E5DFD3] bg-[#FAF8F4]/80 space-y-3 shrink-0 max-h-56 overflow-y-auto overscroll-contain">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#1E293B]">
                        Device pop-up alerts
                      </div>
                      <div className="text-[11px] text-[#526071]">
                        Silence status-bar pop-ups while keeping your in-app feed updated.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={prefs.osPopupsEnabled}
                      onClick={() =>
                        onUpdatePreferences({
                          ...prefs,
                          osPopupsEnabled: !prefs.osPopupsEnabled,
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors shrink-0 cursor-pointer ${
                        prefs.osPopupsEnabled
                          ? 'bg-[#1B4332] text-[#FAF8F4]'
                          : 'border border-[#E5DFD3] bg-white text-[#526071]'
                      }`}
                    >
                      {prefs.osPopupsEnabled ? 'On' : 'Paused'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#1E293B]">
                        Urgent alerts only
                      </div>
                      <div className="text-[11px] text-[#526071]">
                        Only pop up for absences, urgent notices, and overdue balances.
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={prefs.urgentOnly}
                      disabled={!prefs.osPopupsEnabled}
                      onClick={() =>
                        onUpdatePreferences({
                          ...prefs,
                          urgentOnly: !prefs.urgentOnly,
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors shrink-0 disabled:opacity-45 cursor-pointer ${
                        prefs.urgentOnly
                          ? 'bg-[#1B4332] text-[#FAF8F4]'
                          : 'border border-[#E5DFD3] bg-white text-[#526071]'
                      }`}
                    >
                      {prefs.urgentOnly ? 'On' : 'All'}
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-semibold text-[#526071]">
                      Pop-up categories (tap to mute)
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {ALL_CATEGORIES.map((cat) => {
                        const isMuted = mutedSet.has(cat);
                        return (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => toggleCategoryMute(cat)}
                            className={`px-2 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors cursor-pointer ${
                              isMuted
                                ? 'border-[#E5DFD3] bg-white text-[#94A3B8] line-through'
                                : 'border-[#1B4332]/25 bg-[#1B4332]/[0.06] text-[#1B4332]'
                            }`}
                          >
                            {CATEGORY_LABELS[cat]}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Device Alert Controls & Diagnostics */}
              <div className="px-4 py-2.5 border-b border-[#E5DFD3] bg-white space-y-2 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-medium text-[#526071] flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        perm === 'granted'
                          ? 'bg-emerald-600'
                          : perm === 'denied'
                          ? 'bg-red-500'
                          : 'bg-amber-500'
                      }`}
                    />
                    <span className="truncate">
                      {perm === 'granted'
                        ? serverStatus?.currentDeviceSubscribed
                          ? 'Device push active'
                          : 'Browser alerts allowed'
                        : perm === 'denied'
                        ? 'Browser notifications blocked'
                        : perm === 'unsupported'
                        ? 'In-app alerts only'
                        : 'Device push alerts paused'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {perm !== 'denied' &&
                      perm !== 'unsupported' &&
                      (perm !== 'granted' ||
                        (serverStatus?.vapidConfigured && !serverStatus.currentDeviceSubscribed)) && (
                        <button
                          type="button"
                          disabled={enablingPush}
                          onClick={() => void onEnablePush()}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-2.5 py-1 text-[11px] font-semibold text-[#FAF8F4] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                        >
                          <BellRing className="w-3 h-3" />
                          <span>{enablingPush ? 'Enabling...' : 'Enable Alerts'}</span>
                        </button>
                      )}
                    {perm === 'granted' && (
                      <button
                        type="button"
                        disabled={testingPush}
                        onClick={() => void onSendTestAlert()}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-1 text-[11px] font-semibold text-[#1B4332] disabled:opacity-60 whitespace-nowrap cursor-pointer"
                      >
                        <Send className="w-3 h-3" />
                        <span>{testingPush ? 'Sending...' : 'Test Alert'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {pushBlockedInFrame && (
                  <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 leading-snug">
                    Embedded preview tabs often block OS permission prompts. Open your deployed link directly or install the EduNex app to enable lock-screen alerts.
                  </p>
                )}
                {perm === 'denied' && (
                  <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded-lg px-2.5 py-1.5 leading-snug">
                    Allow notifications from your browser address bar site settings, then click Enable Alerts.
                  </p>
                )}
              </div>

              {/* Filter Tabs */}
              <div className="px-3.5 py-2 border-b border-[#E5DFD3] bg-[#FAF8F4]/60 flex items-center gap-1.5 overflow-x-auto no-scrollbar shrink-0">
                {(
                  [
                    { id: 'all', label: `All (${feed.length})` },
                    { id: 'unread', label: `Unread (${unreadCount})` },
                    { id: 'announcement', label: 'Notices' },
                    { id: 'fees', label: 'Fees' },
                    { id: 'alerts', label: 'Academic' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setFilter(tab.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      filter === tab.id
                        ? 'bg-[#1B4332] text-[#FAF8F4]'
                        : 'bg-white border border-[#E5DFD3] text-[#526071] hover:text-[#1E293B]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Notification List */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain divide-y divide-[#E5DFD3]/70">
                {filteredItems.length === 0 ? (
                  <div className="px-6 py-10 text-center space-y-2">
                    <div className="w-10 h-10 rounded-full bg-[#FAF8F4] border border-[#E5DFD3] text-[#526071] flex items-center justify-center mx-auto">
                      <Bell className="w-5 h-5" />
                    </div>
                    <div className="text-xs font-semibold text-[#1E293B]">
                      {filter === 'unread' ? 'All caught up' : 'No notifications here yet'}
                    </div>
                    <p className="text-[11px] text-[#526071]">
                      Campus notices, fee updates, homework, attendance alerts, and leave decisions appear here automatically.
                    </p>
                  </div>
                ) : unreadItems.length > 0 && readItems.length > 0 ? (
                  <>
                    <div className="px-4 py-1.5 bg-[#F3EFE6]/70 text-[10px] font-semibold uppercase tracking-wide text-[#526071]">
                      New ({unreadItems.length})
                    </div>
                    {unreadItems.map((item) => renderItem(item, true))}
                    <div className="px-4 py-1.5 bg-[#F3EFE6]/50 text-[10px] font-semibold uppercase tracking-wide text-[#526071]">
                      Earlier ({readItems.length})
                    </div>
                    {readItems.map((item) => renderItem(item, false))}
                  </>
                ) : (
                  filteredItems.map((item) => renderItem(item, !readIds.has(item.id)))
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
