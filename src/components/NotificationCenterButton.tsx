import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Bell,
  BellRing,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CheckCheck,
  Clock,
  Megaphone,
  Send,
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
  NotificationTargetTab,
} from '../utils/notificationFeed';
import { useSystemBack } from '../hooks/useSystemBack';

interface NotificationCenterButtonProps {
  feed: CampusNotificationItem[];
  readIds: Set<string>;
  unreadCount: number;
  diagnostics: NotificationDiagnostics | null;
  serverStatus: ServerPushStatus | null;
  enablingPush?: boolean;
  testingPush?: boolean;
  onEnablePush: () => Promise<void>;
  onSendTestAlert: () => Promise<void>;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
  onNavigateItem: (tab: NotificationTargetTab, item: CampusNotificationItem) => void;
}

type FilterTab = 'all' | 'unread' | 'announcement' | 'fees' | 'alerts';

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
  enablingPush = false,
  testingPush = false,
  onEnablePush,
  onSendTestAlert,
  onMarkRead,
  onMarkAllRead,
  onNavigateItem,
}) => {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<FilterTab>('all');

  useSystemBack(open, () => setOpen(false), 52);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const hasUrgentUnread = useMemo(
    () => feed.some((item) => !readIds.has(item.id) && item.severity === 'urgent'),
    [feed, readIds]
  );

  const filteredItems = useMemo(() => {
    return feed.filter((item) => {
      if (filter === 'unread') return !readIds.has(item.id);
      if (filter === 'announcement') return item.category === 'announcement' || item.category === 'calendar';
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

  const perm = diagnostics?.permission ?? 'default';
  const pushBlockedInFrame = Boolean(diagnostics?.inIframe && perm !== 'granted');

  const TriggerIcon = unreadCount > 0 ? BellRing : Bell;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications'
        }
        title={
          unreadCount > 0
            ? `Notifications (${unreadCount} unread)`
            : 'Notifications & Alerts'
        }
        className={`relative inline-flex items-center justify-center w-9 sm:w-auto sm:px-2.5 h-[38px] rounded-xl border transition-colors ${
          open
            ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
            : unreadCount > 0
            ? 'border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] text-[#1B4332]'
            : 'border-[#E5DFD3] bg-white hover:bg-[#FAF8F4] text-[#526071]'
        }`}
      >
        <TriggerIcon className="w-4 h-4 shrink-0" />
        <span className="hidden xl:inline ml-1.5 text-xs font-semibold">Alerts</span>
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

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[65] bg-slate-900/20 sm:bg-transparent"
            onClick={() => setOpen(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Campus Notifications"
              onClick={(e) => e.stopPropagation()}
              className="fixed inset-x-3 top-16 sm:inset-x-auto sm:right-4 lg:right-8 sm:w-[410px] max-h-[min(620px,calc(100dvh-5.5rem))] flex flex-col rounded-2xl border border-[#E5DFD3] bg-white shadow-2xl overflow-hidden animate-popup-in"
            >
              {/* Header */}
              <div className="px-4 py-3 border-b border-[#E5DFD3] bg-[#FAF8F4] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-[#1B4332] text-[#FAF8F4] flex items-center justify-center shrink-0">
                    <BellRing className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#1E293B] flex items-center gap-2">
                      <span>Notifications</span>
                      {unreadCount > 0 && (
                        <span className="font-mono text-[11px] font-semibold text-[#1B4332] tabular-nums">
                          {unreadCount} new
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-[#526071] truncate">
                      Notices, fees, attendance, leaves & homework
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={onMarkAllRead}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-[11px] font-semibold text-[#1B4332]"
                      title="Mark all notifications as read"
                    >
                      <CheckCheck className="w-3.5 h-3.5" />
                      <span>Read all</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="p-1.5 rounded-lg text-[#526071] hover:bg-white"
                    aria-label="Close notifications"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Device Alert Controls & Diagnostics */}
              <div className="px-4 py-2.5 border-b border-[#E5DFD3] bg-white space-y-2 shrink-0">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] font-medium text-[#526071] flex items-center gap-1.5">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        perm === 'granted'
                          ? 'bg-emerald-600'
                          : perm === 'denied'
                          ? 'bg-red-500'
                          : 'bg-amber-500'
                      }`}
                    />
                    <span>
                      {perm === 'granted'
                        ? serverStatus?.currentDeviceSubscribed
                          ? 'Device push subscribed'
                          : 'Browser alerts allowed'
                        : perm === 'denied'
                        ? 'Browser notifications blocked'
                        : perm === 'unsupported'
                        ? 'In-app alerts only (browser unsupported)'
                        : 'Device push alerts paused'}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {perm !== 'denied' &&
                      perm !== 'unsupported' &&
                      (perm !== 'granted' ||
                        (serverStatus?.vapidConfigured && !serverStatus.currentDeviceSubscribed)) && (
                        <button
                          type="button"
                          disabled={enablingPush}
                          onClick={() => void onEnablePush()}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#1B4332] hover:bg-[#2D6A4F] px-2.5 py-1 text-[11px] font-semibold text-[#FAF8F4] disabled:opacity-60"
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
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] hover:bg-[#F3EFE6] px-2.5 py-1 text-[11px] font-semibold text-[#1B4332] disabled:opacity-60"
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
              <div className="px-3.5 py-2 border-b border-[#E5DFD3] bg-[#FAF8F4]/60 flex items-center gap-1.5 overflow-x-auto shrink-0">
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
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap transition-colors ${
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
              <div className="flex-1 overflow-y-auto divide-y divide-[#E5DFD3]/70">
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
                ) : (
                  filteredItems.map((item) => {
                    const isUnread = !readIds.has(item.id);
                    const { Icon, boxClass } = getCategoryIcon(item.category, item.severity);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          onMarkRead(item.id);
                          setOpen(false);
                          onNavigateItem(item.tab, item);
                        }}
                        className={`w-full text-left px-4 py-3 flex items-start gap-3 transition-colors hover:bg-[#FAF8F4] ${
                          isUnread ? 'bg-[#FAF8F4]/75' : 'bg-white'
                        }`}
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
                                isUnread
                                  ? 'font-semibold text-[#1E293B]'
                                  : 'font-medium text-[#526071]'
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
                        </div>
                        {isUnread && (
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 mt-2 ${
                              item.severity === 'urgent' ? 'bg-red-600' : 'bg-[#1B4332]'
                            }`}
                            aria-hidden="true"
                          />
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
