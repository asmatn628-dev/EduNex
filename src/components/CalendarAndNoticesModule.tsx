import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  MessageCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  Announcement,
  AnnouncementPriority,
  CalendarCategory,
  CalendarEvent,
  InstituteBundle,
  UserRole,
} from '../types/school';
import {
  dispatchCampusPushNotification,
  getNotificationPermission,
  requestPushPermission,
} from '../services/notifications';
import { buildWhatsAppLink } from '../utils/grading';

interface CalendarAndNoticesModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  onSaveEvent: (evt: Partial<CalendarEvent>) => void;
  onDeleteEvent: (id: string) => void;
  onPublishAnnouncement: (ann: Partial<Announcement>) => void;
}

export const CalendarAndNoticesModule: React.FC<CalendarAndNoticesModuleProps> = ({
  bundle,
  effectiveRole,
  onSaveEvent,
  onDeleteEvent,
  onPublishAnnouncement,
}) => {
  const canEdit = effectiveRole === 'admin' || effectiveRole === 'teacher';
  const [viewMonth, setViewMonth] = useState(() => new Date('2026-12-01T00:00:00Z'));
  const [pushPerm, setPushPerm] = useState(getNotificationPermission);

  // Add event form
  const [showAddEvent, setShowAddEvent] = useState(false);
  const [evtTitle, setEvtTitle] = useState('');
  const [evtDate, setEvtDate] = useState('2026-12-24');
  const [evtCategory, setEvtCategory] = useState<CalendarCategory>('event');
  const [evtLocation, setEvtLocation] = useState('Main Hall');
  const [evtDesc, setEvtDesc] = useState('');

  // Add announcement form
  const [showAddNotice, setShowAddNotice] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPriority, setAnnPriority] = useState<AnnouncementPriority>('normal');
  const [annTarget, setAnnTarget] = useState<'all' | UserRole>('all');

  const year = viewMonth.getUTCFullYear();
  const month = viewMonth.getUTCMonth();
  const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
  const monthLabel = viewMonth.toLocaleString('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });

  const calendarCells = useMemo(() => {
    const firstDay = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const cells: Array<{ day: number | null; iso?: string }> = [];
    for (let i = 0; i < firstDay; i++) cells.push({ day: null });
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${monthPrefix}-${String(d).padStart(2, '0')}`;
      cells.push({ day: d, iso });
    }
    return cells;
  }, [year, month, monthPrefix]);

  const handleEnablePush = async () => {
    const res = await requestPushPermission();
    setPushPerm(res);
    if (res === 'granted') {
      await dispatchCampusPushNotification(
        `${bundle.institute.name} Notifications Active`,
        'You will receive live campus announcements, exam alerts, and schedule updates.'
      );
    }
  };

  const handleCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!evtTitle.trim()) return;
    onSaveEvent({
      title: evtTitle.trim(),
      date: evtDate,
      category: evtCategory,
      audience: 'all',
      location: evtLocation.trim(),
      description: evtDesc.trim(),
    });
    setEvtTitle('');
    setEvtDesc('');
    setShowAddEvent(false);
  };

  const handleCreateAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!annTitle.trim() || !annBody.trim()) return;
    onPublishAnnouncement({
      title: annTitle.trim(),
      body: annBody.trim(),
      priority: annPriority,
      targetRole: annTarget,
    });
    await dispatchCampusPushNotification(
      `${annPriority === 'urgent' ? 'URGENT: ' : ''}${annTitle.trim()}`,
      annBody.trim()
    );
    setAnnTitle('');
    setAnnBody('');
    setShowAddNotice(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Academic Calendar · Push Announcements · WhatsApp Parent Broadcasts
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            School Calendar & Notice Board
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {pushPerm !== 'unsupported' && (
            <button
              type="button"
              onClick={handleEnablePush}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap min-h-[40px] ${
                pushPerm === 'granted'
                  ? 'border-[#16A34A]/30 bg-emerald-50 text-[#16A34A]'
                  : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:bg-[#F3EFE6]'
              }`}
            >
              <BellRing className="w-4 h-4" />
              <span>
                {pushPerm === 'granted' ? 'Push Alerts Enabled' : 'Enable Push Alerts'}
              </span>
            </button>
          )}
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setShowAddEvent((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
              >
                <CalendarDays className="w-4 h-4 text-[#1B4332]" />
                <span>Add Event</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAddNotice((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
              >
                <Plus className="w-4 h-4" />
                <span>Broadcast Notice</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Add Calendar Event Form */}
      {showAddEvent && canEdit && (
        <form
          onSubmit={handleCreateEvent}
          className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
        >
          <h2 className="font-display text-lg font-semibold text-[#1E293B]">
            Schedule School Calendar Event
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#526071] mb-1">Event Title</label>
              <input
                type="text"
                required
                value={evtTitle}
                onChange={(e) => setEvtTitle(e.target.value)}
                placeholder="Science Fair Exhibition"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Date</label>
              <input
                type="date"
                required
                value={evtDate}
                onChange={(e) => setEvtDate(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Category</label>
              <select
                value={evtCategory}
                onChange={(e) => setEvtCategory(e.target.value as CalendarCategory)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="event">Event</option>
                <option value="exam">Exam</option>
                <option value="meeting">Meeting</option>
                <option value="deadline">Fee / Form Deadline</option>
                <option value="holiday">Holiday</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Location</label>
              <input
                type="text"
                value={evtLocation}
                onChange={(e) => setEvtLocation(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Notes</label>
              <input
                type="text"
                value={evtDesc}
                onChange={(e) => setEvtDesc(e.target.value)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddEvent(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
            >
              Save Event
            </button>
          </div>
        </form>
      )}

      {/* Broadcast Announcement Form */}
      {showAddNotice && canEdit && (
        <form
          onSubmit={handleCreateAnnouncement}
          className="bg-white rounded-2xl border border-[#1B4332]/30 p-6 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-[#1B4332]" />
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">
              Publish Push Announcement
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-[#526071] mb-1">Title</label>
              <input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Early Dismissal Notice"
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Priority</label>
              <select
                value={annPriority}
                onChange={(e) => setAnnPriority(e.target.value as AnnouncementPriority)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="normal">Standard Notice</option>
                <option value="urgent">Urgent Alert</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#526071] mb-1">Audience</label>
              <select
                value={annTarget}
                onChange={(e) => setAnnTarget(e.target.value as 'all' | UserRole)}
                className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
              >
                <option value="all">All Campus Portals</option>
                <option value="parent">Parents Only</option>
                <option value="student">Students Only</option>
                <option value="teacher">Teachers Only</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-[#526071] mb-1">Message</label>
            <textarea
              rows={3}
              required
              value={annBody}
              onChange={(e) => setAnnBody(e.target.value)}
              placeholder="Write announcement details..."
              className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddNotice(false)}
              className="px-4 py-2 rounded-xl border border-[#E5DFD3] text-xs font-semibold text-[#526071]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-xl bg-[#1B4332] text-xs font-semibold text-[#FAF8F4]"
            >
              Send Announcement & Push
            </button>
          </div>
        </form>
      )}

      {/* Calendar + Announcements Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Monthly Calendar Grid */}
        <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E5DFD3] p-6">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-display text-lg font-semibold text-[#1E293B]">{monthLabel}</h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setViewMonth(new Date(Date.UTC(year, month - 1, 1)))}
                className="p-2 rounded-lg border border-[#E5DFD3] hover:bg-[#FAF8F4]"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMonth(new Date(Date.UTC(year, month + 1, 1)))}
                className="p-2 rounded-lg border border-[#E5DFD3] hover:bg-[#FAF8F4]"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-[#526071] mb-2">
            {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarCells.map((cell, idx) => {
              if (!cell.day || !cell.iso) {
                return <div key={`empty-${idx}`} className="h-20 rounded-xl bg-[#FAF8F4]/50" />;
              }
              const dayEvents = bundle.calendarEvents.filter((e) => e.date === cell.iso);
              return (
                <div
                  key={cell.iso}
                  className="min-h-[76px] rounded-xl border border-[#E5DFD3]/70 bg-[#FAF8F4]/40 p-1.5 flex flex-col"
                >
                  <span className="font-mono text-[11px] font-semibold text-[#526071] tabular-nums">
                    {cell.day}
                  </span>
                  <div className="mt-1 space-y-1">
                    {dayEvents.slice(0, 2).map((ev) => (
                      <div
                        key={ev.id}
                        title={ev.title}
                        className={`text-[10px] leading-tight font-semibold px-1.5 py-0.5 rounded truncate ${
                          ev.category === 'exam'
                            ? 'bg-red-100 text-red-800'
                            : ev.category === 'holiday'
                            ? 'bg-emerald-100 text-[#1B4332]'
                            : 'bg-[#F3EFE6] text-[#1E293B]'
                        }`}
                      >
                        {ev.title}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Upcoming Agenda */}
          <div className="mt-6 pt-5 border-t border-[#E5DFD3] space-y-3">
            <h3 className="text-xs font-semibold text-[#526071]">Scheduled Events</h3>
            {bundle.calendarEvents.map((evt) => (
              <div
                key={evt.id}
                className="flex items-start justify-between gap-3 py-2 border-b border-[#E5DFD3]/60 last:border-0"
              >
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#1E293B]">{evt.title}</div>
                  <div className="text-xs text-[#526071]">
                    <span className="font-mono tabular-nums">{evt.date}</span> · {evt.category} ·{' '}
                    {evt.location || 'Campus'}
                  </div>
                  {evt.description && (
                    <p className="text-xs text-[#526071] mt-0.5">{evt.description}</p>
                  )}
                </div>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => onDeleteEvent(evt.id)}
                    className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50 shrink-0"
                    aria-label="Delete event"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Push Notification & Announcement Feed */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#1E293B]">
            Announcements & Parent WhatsApp Dispatch
          </h2>

          <div className="divide-y divide-[#E5DFD3]">
            {bundle.announcements.map((ann) => (
              <div key={ann.id} className="py-4 first:pt-0">
                <div className="flex items-center justify-between gap-2 text-xs text-[#526071]">
                  <span>
                    {ann.priority === 'urgent' ? (
                      <strong className="text-red-700">Urgent</strong>
                    ) : (
                      'Notice'
                    )}{' '}
                    · Audience: {ann.targetRole}
                  </span>
                  <span className="font-mono tabular-nums">{ann.createdAt.slice(0, 10)}</span>
                </div>
                <div className="mt-1 text-sm font-semibold text-[#1E293B]">{ann.title}</div>
                <p className="mt-1 text-xs text-[#526071] leading-relaxed">{ann.body}</p>
                <div className="mt-2.5 flex items-center justify-between text-xs">
                  <span className="text-[#526071]">Posted by {ann.authorName}</span>
                  {canEdit && (
                    <a
                      href={buildWhatsAppLink(
                        '',
                        `[${bundle.institute.name}] ${ann.title}: ${ann.body}`
                      )}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#1B4332] hover:underline"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>Share on WhatsApp</span>
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
