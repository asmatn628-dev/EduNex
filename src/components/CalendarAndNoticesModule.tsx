import React, { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellRing,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Edit3,
  MessageCircle,
  Plus,
  Trash2,
} from 'lucide-react';
import type {
  Announcement,
  AnnouncementPriority,
  CalendarCategory,
  CalendarEvent,
  DayOfWeek,
  InstituteBundle,
  TimetableSlot,
  UserRole,
} from '../types/school';
import {
  dispatchCampusPushNotification,
  getNotificationPermission,
  requestPushPermission,
} from '../services/notifications';
import { buildWhatsAppLink } from '../utils/grading';
import {
  DEFAULT_SECTION_SUBJECTS,
  getAllSectionSubjects,
  getEffectiveSectionSubjects,
  normalizeSubjectList,
} from '../utils/sectionSubjects';
import { addMinutesToTime, isSundayIso } from '../utils/holidays';
import {
  buildTimetableUpserts,
  getNextPeriodDefaults,
  sortWeekdays,
  TIMETABLE_WEEKDAYS,
  type TimetablePeriodRowDraft,
} from '../utils/timetable';
import { FormModal } from './FormModal';
import { useSystemBack } from '../hooks/useSystemBack';
import type { QuickAddCreatedResult, QuickAddEntityMode } from './QuickAddEntityModal';

interface CalendarAndNoticesModuleProps {
  bundle: InstituteBundle;
  effectiveRole: UserRole;
  focusedStudentId?: string;
  onEnablePush?: () => Promise<void>;
  onSendTestPush?: () => Promise<void>;
  onSaveEvent: (evt: Partial<CalendarEvent>) => void;
  onDeleteEvent: (id: string) => void;
  onPublishAnnouncement: (ann: Partial<Announcement>) => void;
  onSaveTimetableSlot?: (slot: Partial<TimetableSlot>) => void;
  onSaveTimetableSlots?: (
    slots: Array<Partial<TimetableSlot>>,
    onConfirmed?: () => void
  ) => void;
  onDeleteTimetableSlot?: (id: string) => void;
  onQuickAdd?: (
    mode: QuickAddEntityMode,
    options: {
      presetGradeLevel?: string;
      presetClassId?: string;
      onCreated: (res: QuickAddCreatedResult) => void;
    }
  ) => void;
  onAddSubjectToSection?: (classId: string, subjectName: string) => void;
}

const WEEKDAYS = TIMETABLE_WEEKDAYS;

export const CalendarAndNoticesModule: React.FC<CalendarAndNoticesModuleProps> = ({
  bundle,
  effectiveRole,
  focusedStudentId,
  onEnablePush,
  onSendTestPush,
  onSaveEvent,
  onDeleteEvent,
  onPublishAnnouncement,
  onSaveTimetableSlot,
  onSaveTimetableSlots,
  onDeleteTimetableSlot,
  onQuickAdd,
  onAddSubjectToSection,
}) => {
  const canEdit = effectiveRole === 'admin';
  const canManageTimetable = effectiveRole === 'admin';
  const isStudent = effectiveRole === 'student';
  const isSingleStudentPortal = effectiveRole === 'student' || effectiveRole === 'parent';
  const focusedStudent = useMemo(
    () => bundle.students.find((s) => s.id === focusedStudentId) || bundle.students[0] || null,
    [bundle.students, focusedStudentId]
  );
  const studentOwnClass = isSingleStudentPortal
    ? bundle.classes.find((c) => c.id === focusedStudent?.classId) || bundle.classes[0] || null
    : null;
  const canSaveTimetable = Boolean(onSaveTimetableSlots || onSaveTimetableSlot);
  const [subTab, setSubTab] = useState<'calendar' | 'timetable'>('calendar');
  useSystemBack(subTab !== 'calendar', () => setSubTab('calendar'), 20);
  const todayIso = new Date().toISOString().slice(0, 10);
  const [viewMonth, setViewMonth] = useState(() => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  });
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [pushPerm, setPushPerm] = useState(getNotificationPermission);

  // Add / edit event form
  const [showAddEvent, setShowAddEvent] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [evtTitle, setEvtTitle] = useState('');
  const [evtDate, setEvtDate] = useState(todayIso);
  const [evtCategory, setEvtCategory] = useState<CalendarCategory>('event');
  const [evtLocation, setEvtLocation] = useState('Main Hall');
  const [evtDesc, setEvtDesc] = useState('');

  // Add announcement form
  const [showAddNotice, setShowAddNotice] = useState(false);
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [annPriority, setAnnPriority] = useState<AnnouncementPriority>('normal');
  const [annTarget, setAnnTarget] = useState<'all' | UserRole>('all');

  // Weekly Timetable state
  const [ttClassId, setTtClassId] = useState<string>(bundle.classes[0]?.id || 'all');
  const [showTtForm, setShowTtForm] = useState(false);
  const [editingSlotId, setEditingSlotId] = useState<string | null>(null);
  const [slotClassId, setSlotClassId] = useState<string>(bundle.classes[0]?.id || '');
  const [slotDay, setSlotDay] = useState<DayOfWeek>('Mon');
  const [slotDays, setSlotDays] = useState<DayOfWeek[]>(['Mon']);
  const [slotPeriod, setSlotPeriod] = useState('1');
  const [slotStart, setSlotStart] = useState('08:30');
  const [slotEnd, setSlotEnd] = useState('09:15');
  const [slotSubject, setSlotSubject] = useState(
    () =>
      getEffectiveSectionSubjects(bundle.classes[0])[0] || DEFAULT_SECTION_SUBJECTS[0]
  );
  const [slotTeacherId, setSlotTeacherId] = useState(bundle.teachers[0]?.id || '');
  const [slotRoom, setSlotRoom] = useState(bundle.classes[0]?.room || '');
  const [batchPeriods, setBatchPeriods] = useState<TimetablePeriodRowDraft[]>([]);
  const [slotFormError, setSlotFormError] = useState<string | null>(null);
  const [customSubjectRowKeys, setCustomSubjectRowKeys] = useState<string[]>([]);

  useEffect(() => {
    if (ttClassId === 'all') return;
    if (bundle.classes.length === 0) {
      setTtClassId('all');
      return;
    }
    if (!bundle.classes.some((c) => c.id === ttClassId)) {
      setTtClassId(bundle.classes[0].id);
    }
  }, [bundle.classes, ttClassId]);

  const editingSlot = editingSlotId
    ? (bundle.timetable || []).find((s) => s.id === editingSlotId)
    : undefined;

  const availableSubjectNames = useMemo(() => {
    const targetCls = bundle.classes.find((c) => c.id === slotClassId);
    const base = targetCls
      ? getEffectiveSectionSubjects(targetCls)
      : getAllSectionSubjects(bundle.classes);
    return editingSlot?.subject
      ? normalizeSubjectList([...base, editingSlot.subject])
      : base;
  }, [bundle.classes, slotClassId, editingSlot?.subject]);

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

  const effectiveTtClassId = isSingleStudentPortal ? (studentOwnClass?.id || 'all') : ttClassId;

  const filteredSlots = useMemo(() => {
    return (bundle.timetable || [])
      .filter((s) => effectiveTtClassId === 'all' || s.classId === effectiveTtClassId)
      .sort((a, b) => (a.periodNumber - b.periodNumber) || a.startTime.localeCompare(b.startTime));
  }, [bundle.timetable, effectiveTtClassId]);

  const visibleAgendaEvents = useMemo(() => {
    if (selectedDate) {
      return bundle.calendarEvents.filter((e) => e.date === selectedDate);
    }
    return bundle.calendarEvents.filter((e) => e.date.startsWith(monthPrefix));
  }, [bundle.calendarEvents, selectedDate, monthPrefix]);

  const todayWeekdayKey = useMemo<DayOfWeek | null>(() => {
    const dayIdx = new Date().getDay();
    const map: Record<number, DayOfWeek> = {
      1: 'Mon',
      2: 'Tue',
      3: 'Wed',
      4: 'Thu',
      5: 'Fri',
      6: 'Sat',
    };
    return map[dayIdx] || null;
  }, []);

  const handleEnablePush = async () => {
    if (onEnablePush) {
      await onEnablePush();
      setPushPerm(getNotificationPermission());
      return;
    }
    const res = await requestPushPermission();
    setPushPerm(res);
    if (res === 'granted') {
      await dispatchCampusPushNotification(
        `${bundle.institute.name} Notifications Active`,
        'You will receive live campus announcements, exam alerts, and schedule updates.',
        { tab: 'calendar' }
      );
    }
  };

  const openCreateEvent = (prefillDate?: string) => {
    setEditingEventId(null);
    setEvtTitle('');
    setEvtDate(prefillDate || selectedDate || new Date().toISOString().slice(0, 10));
    setEvtCategory('event');
    setEvtLocation('Main Hall');
    setEvtDesc('');
    setShowAddEvent(true);
  };

  const openEditEvent = (evt: CalendarEvent) => {
    setEditingEventId(evt.id);
    setEvtTitle(evt.title);
    setEvtDate(evt.date);
    setEvtCategory(evt.category);
    setEvtLocation(evt.location || '');
    setEvtDesc(evt.description || '');
    setShowAddEvent(true);
  };

  const handleCreateEvent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!evtTitle.trim()) return;
    onSaveEvent({
      id: editingEventId || undefined,
      title: evtTitle.trim(),
      date: evtDate,
      category: evtCategory,
      audience: 'all',
      location: evtLocation.trim(),
      description: evtDesc.trim(),
    });
    setEvtTitle('');
    setEvtDesc('');
    setEditingEventId(null);
    setShowAddEvent(false);
  };

  const openNoticeModal = () => {
    setAnnTitle('');
    setAnnBody('');
    setAnnPriority('normal');
    setAnnTarget('all');
    setShowAddNotice(true);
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
    setAnnTitle('');
    setAnnBody('');
    setShowAddNotice(false);
  };

  const makeNextPeriodRow = (
    prevRow?: {
      periodNumber: string;
      startTime: string;
      endTime: string;
      subject: string;
      teacherId: string;
      room: string;
    },
    fallback?: {
      periodNumber: number;
      startTime?: string;
      endTime?: string;
      subject: string;
      teacherId: string;
      room: string;
    }
  ): TimetablePeriodRowDraft => {
    const nextPeriodNum = prevRow
      ? Math.min(12, Math.max(1, Number(prevRow.periodNumber || 1) + 1))
      : fallback?.periodNumber || 1;
    const nextStart = prevRow ? prevRow.endTime || '09:15' : fallback?.startTime || '08:30';
    const nextEnd = prevRow ? addMinutesToTime(nextStart, 45) : fallback?.endTime || addMinutesToTime(nextStart, 45);
    return {
      key: `pr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      periodNumber: String(nextPeriodNum),
      startTime: nextStart,
      endTime: nextEnd,
      subject: prevRow?.subject || fallback?.subject || DEFAULT_SECTION_SUBJECTS[0],
      teacherId: prevRow?.teacherId ?? fallback?.teacherId ?? '',
      room: prevRow?.room ?? fallback?.room ?? '',
    };
  };

  const openCreateSlot = (prefillDay: DayOfWeek = 'Mon') => {
    const targetCls =
      bundle.classes.find((c) => c.id === ttClassId) || bundle.classes[0];
    const nextSubs = targetCls
      ? getEffectiveSectionSubjects(targetCls)
      : getAllSectionSubjects(bundle.classes);
    const defaultSubject = nextSubs[0] || DEFAULT_SECTION_SUBJECTS[0];
    const defaultTeacherId = targetCls?.classTeacherId || bundle.teachers[0]?.id || '';
    const defaultRoom = targetCls?.room || '';
    const defaults = getNextPeriodDefaults({
      timetable: bundle.timetable || [],
      classId: targetCls?.id || '',
      dayOfWeek: prefillDay,
      addMinutes: addMinutesToTime,
    });
    setSlotFormError(null);
    setEditingSlotId(null);
    setSlotClassId(targetCls?.id || '');
    setSlotDay(prefillDay);
    setSlotDays([prefillDay]);
    setSlotPeriod(String(defaults.periodNumber));
    setSlotStart(defaults.startTime);
    setSlotEnd(defaults.endTime);
    setSlotSubject(defaultSubject);
    setSlotTeacherId(defaultTeacherId);
    setSlotRoom(defaultRoom);
    setBatchPeriods([
      makeNextPeriodRow(undefined, {
        periodNumber: defaults.periodNumber,
        startTime: defaults.startTime,
        endTime: defaults.endTime,
        subject: defaultSubject,
        teacherId: defaultTeacherId,
        room: defaultRoom,
      }),
    ]);
    setShowTtForm(true);
  };

  const openEditSlot = (slot: TimetableSlot) => {
    setSlotFormError(null);
    setEditingSlotId(slot.id);
    setSlotClassId(slot.classId);
    setSlotDay(slot.dayOfWeek);
    setSlotDays([slot.dayOfWeek]);
    setSlotPeriod(String(slot.periodNumber || 1));
    setSlotStart(slot.startTime);
    setSlotEnd(slot.endTime);
    setSlotSubject(slot.subject);
    setSlotTeacherId(slot.teacherId || '');
    setSlotRoom(slot.room || '');
    setBatchPeriods([
      {
        key: slot.id,
        slotId: slot.id,
        periodNumber: String(slot.periodNumber || 1),
        startTime: slot.startTime,
        endTime: slot.endTime,
        subject: slot.subject,
        teacherId: slot.teacherId || '',
        room: slot.room || '',
      },
    ]);
    setShowTtForm(true);
  };

  const handleSaveSlot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveTimetable || !slotClassId) return;

    const validRows = batchPeriods.filter((r) => r.subject.trim().length > 0);
    if (validRows.length === 0) {
      setSlotFormError('Enter or select a subject for each period.');
      return;
    }

    const invalidTimeRow = validRows.find(
      (r) => !r.startTime || !r.endTime || r.endTime <= r.startTime
    );
    if (invalidTimeRow) {
      setSlotFormError(
        `End time must be after start time for Period #${invalidTimeRow.periodNumber || 1} (${invalidTimeRow.subject}).`
      );
      return;
    }

    const slotsToSave = buildTimetableUpserts({
      existingSlots: bundle.timetable || [],
      classId: slotClassId,
      selectedDays: slotDays,
      rows: validRows,
      fallbackDay: slotDay,
    });

    if (slotsToSave.length === 0) return;

    setSlotFormError(null);
    const finishSave = () => {
      if (ttClassId !== 'all' && ttClassId !== slotClassId) {
        setTtClassId(slotClassId);
      }
      setShowTtForm(false);
      setEditingSlotId(null);
    };

    if (onSaveTimetableSlots) {
      onSaveTimetableSlots(slotsToSave, finishSave);
    } else if (onSaveTimetableSlot && slotsToSave.length > 0) {
      onSaveTimetableSlot(slotsToSave[0]);
      finishSave();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#E5DFD3] pb-5">
        <div>
          <p className="text-xs text-[#526071]">
            Academic Calendar · Weekly Class Timetable · Push Announcements
          </p>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1E293B]">
            Calendar, Timetable & Notice Board
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="inline-flex items-center gap-1 p-1 bg-[#F3EFE6] rounded-xl">
            <button
              type="button"
              onClick={() => setSubTab('calendar')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                subTab === 'calendar' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
              }`}
            >
              Calendar & Notices
            </button>
            <button
              type="button"
              onClick={() => setSubTab('timetable')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap min-h-[38px] ${
                subTab === 'timetable' ? 'bg-white text-[#1B4332] shadow-sm' : 'text-[#526071]'
              }`}
            >
              Weekly Timetable ({(bundle.timetable || []).length})
            </button>
          </div>

          {subTab === 'calendar' && pushPerm !== 'unsupported' && (
            <button
              type="button"
              onClick={() =>
                pushPerm === 'granted' && onSendTestPush
                  ? void onSendTestPush()
                  : void handleEnablePush()
              }
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold whitespace-nowrap min-h-[40px] ${
                pushPerm === 'granted'
                  ? 'border-[#16A34A]/30 bg-emerald-50 text-[#16A34A] hover:bg-emerald-100/70'
                  : 'border-[#E5DFD3] bg-white text-[#1E293B] hover:bg-[#F3EFE6]'
              }`}
            >
              <BellRing className="w-4 h-4" />
              <span>
                {pushPerm === 'granted' ? 'Push Alerts Active · Test' : 'Enable Push Alerts'}
              </span>
            </button>
          )}
          {subTab === 'calendar' && canEdit && (
            <>
              <button
                type="button"
                onClick={() => openCreateEvent()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-[#E5DFD3] bg-white hover:bg-[#F3EFE6] px-3.5 py-2 text-xs font-semibold text-[#1E293B] whitespace-nowrap min-h-[40px]"
              >
                <CalendarDays className="w-4 h-4 text-[#1B4332]" />
                <span>Add Event</span>
              </button>
              <button
                type="button"
                onClick={openNoticeModal}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-3.5 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
              >
                <Plus className="w-4 h-4" />
                <span>Broadcast Notice</span>
              </button>
            </>
          )}
          {subTab === 'timetable' && canManageTimetable && canSaveTimetable && (
            <button
              type="button"
              onClick={() => openCreateSlot()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] px-4 py-2 text-xs font-semibold text-[#FAF8F4] whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Class Period</span>
            </button>
          )}
        </div>
      </div>

      {/* ==================== CALENDAR & NOTICES ==================== */}
      {subTab === 'calendar' && (
        <div key="subtab-calendar" className="space-y-6 animate-view-enter">
          <FormModal
            isOpen={showAddEvent && canEdit}
            onClose={() => {
              setShowAddEvent(false);
              setEditingEventId(null);
            }}
            title={editingEventId ? 'Edit Calendar Event' : 'Schedule School Calendar Event'}
            size="lg"
          >
            <form onSubmit={handleCreateEvent} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Event Title
                  </label>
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
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddEvent(false);
                    setEditingEventId(null);
                  }}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                >
                  {editingEventId ? 'Update Event' : 'Save Event'}
                </button>
              </div>
            </form>
          </FormModal>

          <FormModal
            isOpen={showAddNotice && canEdit}
            onClose={() => setShowAddNotice(false)}
            title="Publish Push Announcement"
            size="lg"
          >
            <form onSubmit={handleCreateAnnouncement} className="space-y-4">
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
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddNotice(false)}
                  className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                >
                  <Bell className="w-3.5 h-3.5" />
                  <span>Send Announcement & Push</span>
                </button>
              </div>
            </form>
          </FormModal>

          {/* Calendar + Announcements Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 bg-white rounded-2xl border border-[#E5DFD3] p-4 sm:p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-display text-lg font-semibold text-[#1E293B]">{monthLabel}</h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      setViewMonth(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
                      setSelectedDate(todayIso);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-[#E5DFD3] hover:bg-[#FAF8F4] text-xs font-semibold text-[#1B4332]"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMonth(new Date(Date.UTC(year, month - 1, 1)));
                      setSelectedDate(null);
                    }}
                    className="p-2 rounded-lg border border-[#E5DFD3] hover:bg-[#FAF8F4]"
                    aria-label="Previous month"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMonth(new Date(Date.UTC(year, month + 1, 1)));
                      setSelectedDate(null);
                    }}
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

              <div key={`cal-grid-${monthPrefix}`} className="grid grid-cols-7 gap-1 animate-fade-in">
                {calendarCells.map((cell, idx) => {
                  if (!cell.day || !cell.iso) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        className="h-12 sm:h-auto sm:min-h-[72px] rounded-xl bg-[#FAF8F4]/50"
                      />
                    );
                  }
                  const dayEvents = bundle.calendarEvents.filter((e) => e.date === cell.iso);
                  const isSunday = isSundayIso(cell.iso);
                  const hasHolidayEvent = dayEvents.some((e) => e.category === 'holiday');
                  const isToday = cell.iso === todayIso;
                  const isSelected = cell.iso === selectedDate;
                  return (
                    <button
                      type="button"
                      key={cell.iso}
                      onClick={() => setSelectedDate((prev) => (prev === cell.iso ? null : cell.iso!))}
                      className={`h-12 sm:h-auto sm:min-h-[72px] rounded-xl border px-1 py-1.5 sm:p-1.5 flex flex-col items-center sm:items-stretch justify-start text-center sm:text-left transition-colors ${
                        isSelected
                          ? 'border-[#1B4332] bg-[#F3EFE6]/70 ring-1 ring-[#1B4332]/30'
                          : isToday
                          ? 'border-[#1B4332]/50 bg-[#FAF8F4]'
                          : isSunday || hasHolidayEvent
                          ? 'border-emerald-200 bg-emerald-50/55 hover:bg-emerald-50'
                          : 'border-[#E5DFD3]/70 bg-[#FAF8F4]/40 hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <span
                        className={`font-mono text-xs sm:text-[11px] leading-none sm:leading-normal font-semibold tabular-nums ${
                          isToday
                            ? 'text-[#1B4332] underline decoration-[#1B4332]/60'
                            : isSunday
                            ? 'text-emerald-800'
                            : 'text-[#526071]'
                        }`}
                      >
                        {cell.day}
                      </span>

                      {/* Compact mobile indicators (prevents pill truncation on narrow columns) */}
                      <div className="mt-1.5 flex items-center justify-center gap-0.5 sm:hidden min-h-[10px]">
                        {isSunday && !hasHolidayEvent && (
                          <span
                            title="Sunday — Default Weekly Holiday"
                            className="text-[9px] leading-none font-semibold text-[#1B4332]"
                          >
                            Off
                          </span>
                        )}
                        {dayEvents.slice(0, 3).map((ev) => (
                          <span
                            key={ev.id}
                            title={ev.title}
                            className={`w-1.5 h-1.5 rounded-full ${
                              ev.category === 'exam'
                                ? 'bg-red-600'
                                : ev.category === 'holiday'
                                ? 'bg-emerald-600'
                                : 'bg-[#1B4332]'
                            }`}
                          />
                        ))}
                      </div>

                      {/* Full desktop event & holiday pills */}
                      <div className="hidden sm:block mt-1 space-y-1 w-full">
                        {isSunday && !hasHolidayEvent && (
                          <div
                            title="Sunday — Default Weekly Holiday"
                            className="text-[10px] leading-tight font-semibold px-1.5 py-0.5 rounded truncate bg-emerald-100/90 text-[#1B4332]"
                          >
                            Holiday
                          </div>
                        )}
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
                    </button>
                  );
                })}
              </div>

              {/* Upcoming Agenda */}
              <div
                key={`agenda-${selectedDate || monthPrefix}`}
                className="mt-6 pt-5 border-t border-[#E5DFD3] space-y-3 animate-subview-enter"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#526071]">
                    {selectedDate
                      ? `Events on ${selectedDate} (${visibleAgendaEvents.length})`
                      : `Scheduled Events in ${monthLabel} (${visibleAgendaEvents.length})`}
                  </h3>
                  <div className="flex items-center gap-3">
                    {selectedDate && (
                      <button
                        type="button"
                        onClick={() => setSelectedDate(null)}
                        className="text-xs font-semibold text-[#526071] hover:text-[#1E293B] hover:underline"
                      >
                        Show Full Month
                      </button>
                    )}
                    {canEdit && selectedDate && (
                      <button
                        type="button"
                        onClick={() => openCreateEvent(selectedDate)}
                        className="text-xs font-semibold text-[#1B4332] hover:underline"
                      >
                        + Add Event on {selectedDate}
                      </button>
                    )}
                  </div>
                </div>
                {selectedDate && isSundayIso(selectedDate) && !visibleAgendaEvents.some((e) => e.category === 'holiday') && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#1B4332]">
                        Sunday — Default Weekly Holiday
                      </div>
                      <div className="text-xs text-emerald-800/80">
                        <span className="font-mono tabular-nums">{selectedDate}</span> · holiday · Automatically exempted in attendance &amp; analytics
                      </div>
                    </div>
                  </div>
                )}
                {visibleAgendaEvents.length === 0 ? (
                  selectedDate && isSundayIso(selectedDate) ? null : (
                    <div className="py-5 text-center text-xs text-[#526071] bg-[#FAF8F4] rounded-xl">
                      {selectedDate
                        ? `No events scheduled for ${selectedDate}.`
                        : `No events scheduled in ${monthLabel}.`}
                    </div>
                  )
                ) : (
                visibleAgendaEvents.map((evt) => (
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
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditEvent(evt)}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                          aria-label="Edit event"
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteEvent(evt.id)}
                          className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                          aria-label="Delete event"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ))
                )}
              </div>
            </section>

            {/* Push Notification & Announcement Feed */}
            <section className="lg:col-span-5 bg-white rounded-2xl border border-[#E5DFD3] p-6 space-y-4">
              <h2 className="font-display text-lg font-semibold text-[#1E293B]">
                Announcements & Parent WhatsApp Dispatch
              </h2>

              {bundle.announcements.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#526071] bg-[#FAF8F4] rounded-xl space-y-2">
                  <div>No campus announcements broadcast yet.</div>
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setShowAddNotice(true)}
                      className="inline-flex items-center gap-1 font-semibold text-[#1B4332] hover:underline"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Broadcast First Notice</span>
                    </button>
                  )}
                </div>
              ) : (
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
              )}
            </section>
          </div>
        </div>
      )}

      {/* ==================== WEEKLY CLASS TIMETABLE ==================== */}
      {subTab === 'timetable' && (
        <div key="subtab-timetable" className="space-y-5 animate-view-enter">
          <FormModal
            isOpen={showTtForm && canManageTimetable && canSaveTimetable}
            onClose={() => {
              setShowTtForm(false);
              setEditingSlotId(null);
              setSlotFormError(null);
            }}
            title={editingSlotId ? 'Edit Timetable Period' : 'Schedule Class Periods'}
            size="xl"
          >
            <form onSubmit={handleSaveSlot} className="space-y-4">
              {/* Shared Class & Section + Days Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526071] mb-1">
                    Class &amp; Section
                  </label>
                  <select
                    required
                    value={slotClassId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      if (nextId === '__add_section__' && onQuickAdd) {
                        onQuickAdd('section', {
                          onCreated: (res) => {
                            setSlotClassId(res.id);
                            setSlotSubject(DEFAULT_SECTION_SUBJECTS[0]);
                          },
                        });
                        return;
                      }
                      setSlotClassId(nextId);
                      const targetCls = bundle.classes.find((c) => c.id === nextId);
                      if (targetCls) {
                        const nextSubs = getEffectiveSectionSubjects(targetCls);
                        const defaultSub = nextSubs[0] || DEFAULT_SECTION_SUBJECTS[0];
                        if (
                          nextSubs.length > 0 &&
                          !nextSubs.some((s) => s.toLowerCase() === slotSubject.toLowerCase())
                        ) {
                          setSlotSubject(defaultSub);
                        }
                        if (!editingSlotId) {
                          setSlotRoom(targetCls.room || '');
                          setSlotTeacherId(targetCls.classTeacherId || bundle.teachers[0]?.id || '');
                        }
                        setBatchPeriods((prev) =>
                          prev.map((row) => ({
                            ...row,
                            subject: nextSubs.some(
                              (s) => s.toLowerCase() === row.subject.toLowerCase()
                            )
                              ? row.subject
                              : defaultSub,
                            room: row.room || targetCls.room || '',
                            teacherId: row.teacherId || targetCls.classTeacherId || '',
                          }))
                        );
                      }
                    }}
                    className="w-full rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3 py-2 text-sm"
                  >
                    {bundle.classes.length === 0 && <option value="">Select Section...</option>}
                    {bundle.classes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    {effectiveRole === 'admin' && onQuickAdd && (
                      <option value="__add_section__">+ Add Section...</option>
                    )}
                  </select>
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-medium text-[#526071]">
                      Select Days ({slotDays.length} selected)
                    </label>
                    <div className="flex items-center gap-2 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setSlotDays(WEEKDAYS.map((d) => d.key))}
                        className="text-[#1B4332] hover:underline"
                      >
                        Mon–Sat
                      </button>
                      <button
                        type="button"
                        onClick={() => setSlotDays(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])}
                        className="text-[#526071] hover:text-[#1E293B] hover:underline"
                      >
                        Mon–Fri
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((d) => {
                      const selected = slotDays.includes(d.key);
                      return (
                        <button
                          key={d.key}
                          type="button"
                          onClick={() =>
                            setSlotDays((prev) =>
                              sortWeekdays(
                                prev.includes(d.key)
                                  ? prev.length > 1
                                    ? prev.filter((item) => item !== d.key)
                                    : prev
                                  : [...prev, d.key]
                              )
                            )
                          }
                          className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                            selected
                              ? 'border-[#1B4332] bg-[#1B4332] text-[#FAF8F4]'
                              : 'border-[#E5DFD3] bg-[#FAF8F4] text-[#526071] hover:border-[#1B4332]/50'
                          }`}
                        >
                          {d.key}
                        </button>
                      );
                    })}
                    <span
                      title="Sunday is automatically set as Default Weekly Holiday"
                      className="rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800"
                    >
                      Sun · Holiday
                    </span>
                  </div>
                  {editingSlot && (
                    <p className="mt-1.5 text-[11px] text-[#526071]">
                      {slotDays.includes(editingSlot.dayOfWeek)
                        ? slotDays.length > 1
                          ? `Updates ${editingSlot.dayOfWeek} and also schedules this period on ${slotDays
                              .filter((d) => d !== editingSlot.dayOfWeek)
                              .join(', ')}.`
                          : `Editing ${editingSlot.dayOfWeek}. Select extra days to apply it there too.`
                        : `Moves this period from ${editingSlot.dayOfWeek} to ${sortWeekdays(slotDays).join(', ')}.`}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#1E293B]">
                    {editingSlotId ? 'Period Details' : 'Periods to Add'} ({batchPeriods.length})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setBatchPeriods((prev) => [
                        ...prev,
                        makeNextPeriodRow(prev[prev.length - 1], {
                          periodNumber: prev.length + 1,
                          subject: availableSubjectNames[0] || DEFAULT_SECTION_SUBJECTS[0],
                          teacherId: slotTeacherId,
                          room: slotRoom,
                        }),
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[#1B4332]/30 bg-white hover:bg-[#F3EFE6] px-2.5 py-1.5 text-xs font-semibold text-[#1B4332]"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Another Period</span>
                  </button>
                </div>

                <div className="space-y-2.5 max-h-[42vh] overflow-y-auto pr-1">
                  {batchPeriods.map((row, idx) => (
                    <div
                      key={row.key}
                      className="rounded-xl border border-[#E5DFD3] bg-white p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-[#1B4332] uppercase tracking-wide">
                          {row.slotId ? `Editing Period #${row.periodNumber || idx + 1}` : `Period Row #${idx + 1}`}
                        </span>
                        {batchPeriods.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setBatchPeriods((prev) => prev.filter((item) => item.key !== row.key))
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700 hover:underline"
                          >
                            <Trash2 className="w-3 h-3" />
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
                        <div>
                          <label className="block text-[10px] font-medium text-[#526071] mb-1">
                            Period #
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={12}
                            required
                            value={row.periodNumber}
                            onChange={(e) =>
                              setBatchPeriods((prev) =>
                                prev.map((item) =>
                                  item.key === row.key
                                    ? { ...item, periodNumber: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div className="col-span-1 sm:col-span-2">
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-[10px] font-medium text-[#526071]">
                              Subject
                            </label>
                            {customSubjectRowKeys.includes(row.key) &&
                              availableSubjectNames.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCustomSubjectRowKeys((prev) =>
                                      prev.filter((k) => k !== row.key)
                                    )
                                  }
                                  className="text-[10px] font-semibold text-[#1B4332] hover:underline"
                                >
                                  Choose list
                                </button>
                              )}
                          </div>
                          {availableSubjectNames.length > 0 &&
                          !customSubjectRowKeys.includes(row.key) ? (
                            <select
                              value={
                                availableSubjectNames.includes(row.subject)
                                  ? row.subject
                                  : row.subject || ''
                              }
                              onChange={(e) => {
                                const val = e.target.value;
                                if (val === '__add_subject__') {
                                  setCustomSubjectRowKeys((prev) =>
                                    prev.includes(row.key) ? prev : [...prev, row.key]
                                  );
                                  setBatchPeriods((prev) =>
                                    prev.map((item) =>
                                      item.key === row.key ? { ...item, subject: '' } : item
                                    )
                                  );
                                  return;
                                }
                                setBatchPeriods((prev) =>
                                  prev.map((item) =>
                                    item.key === row.key
                                      ? { ...item, subject: val }
                                      : item
                                  )
                                );
                              }}
                              className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                            >
                              {availableSubjectNames.map((name) => (
                                <option key={name} value={name}>
                                  {name}
                                </option>
                              ))}
                              {row.subject && !availableSubjectNames.includes(row.subject) && (
                                <option value={row.subject}>{row.subject}</option>
                              )}
                              <option value="__add_subject__">+ Add Subject...</option>
                            </select>
                          ) : (
                            <div className="flex gap-1">
                              <input
                                type="text"
                                required
                                autoFocus={customSubjectRowKeys.includes(row.key)}
                                value={row.subject}
                                onChange={(e) =>
                                  setBatchPeriods((prev) =>
                                    prev.map((item) =>
                                      item.key === row.key
                                        ? { ...item, subject: e.target.value }
                                        : item
                                    )
                                  )
                                }
                                placeholder="New subject"
                                className="flex-1 min-w-0 rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                              />
                              {onAddSubjectToSection && slotClassId && (
                                <button
                                  type="button"
                                  disabled={!row.subject.trim()}
                                  onClick={() => {
                                    onAddSubjectToSection(slotClassId, row.subject.trim());
                                    setCustomSubjectRowKeys((prev) =>
                                      prev.filter((k) => k !== row.key)
                                    );
                                  }}
                                  className="shrink-0 rounded-lg border border-[#1B4332] px-2 py-1 text-[10px] font-semibold text-[#1B4332] disabled:opacity-50"
                                >
                                  Save
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-[#526071] mb-1">
                            Start
                          </label>
                          <input
                            type="time"
                            required
                            value={row.startTime}
                            onChange={(e) =>
                              setBatchPeriods((prev) =>
                                prev.map((item) =>
                                  item.key === row.key
                                    ? { ...item, startTime: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-[#526071] mb-1">
                            End
                          </label>
                          <input
                            type="time"
                            required
                            value={row.endTime}
                            onChange={(e) =>
                              setBatchPeriods((prev) =>
                                prev.map((item) =>
                                  item.key === row.key
                                    ? { ...item, endTime: e.target.value }
                                    : item
                                )
                              )
                            }
                            className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2 py-1.5 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-medium text-[#526071] mb-1">
                            Room
                          </label>
                          <input
                            type="text"
                            value={row.room}
                            onChange={(e) =>
                              setBatchPeriods((prev) =>
                                prev.map((item) =>
                                  item.key === row.key ? { ...item, room: e.target.value } : item
                                )
                              )
                            }
                            placeholder="101"
                            className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[10px] font-medium text-[#526071] mb-1">
                          Assigned Teacher
                        </label>
                        <select
                          value={row.teacherId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            if (nextId === '__add_teacher__' && onQuickAdd) {
                              onQuickAdd('teacher', {
                                onCreated: (res) =>
                                  setBatchPeriods((prev) =>
                                    prev.map((item) =>
                                      item.key === row.key ? { ...item, teacherId: res.id } : item
                                    )
                                  ),
                              });
                              return;
                            }
                            setBatchPeriods((prev) =>
                              prev.map((item) =>
                                item.key === row.key ? { ...item, teacherId: nextId } : item
                              )
                            );
                          }}
                          className="w-full rounded-lg border border-[#E5DFD3] bg-[#FAF8F4] px-2.5 py-1.5 text-xs"
                        >
                          <option value="">Unassigned</option>
                          {bundle.teachers.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.fullName}
                            </option>
                          ))}
                          {effectiveRole === 'admin' && onQuickAdd && (
                            <option value="__add_teacher__">+ Add Teacher...</option>
                          )}
                        </select>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {slotFormError && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                  {slotFormError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5DFD3]">
                <span className="text-[11px] text-[#526071]">
                  Total slots to {editingSlotId ? 'save' : 'schedule'}:{' '}
                  <strong className="text-[#1B4332]">
                    {batchPeriods.length * Math.max(1, slotDays.length)}
                  </strong>{' '}
                  ({batchPeriods.length} period{batchPeriods.length === 1 ? '' : 's'} ×{' '}
                  {Math.max(1, slotDays.length)} day{slotDays.length === 1 ? '' : 's'})
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTtForm(false);
                      setEditingSlotId(null);
                      setSlotFormError(null);
                    }}
                    className="px-4 py-2 rounded-xl border border-[#E5DFD3] bg-white text-xs font-semibold text-[#526071] min-h-[40px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl bg-[#1B4332] hover:bg-[#2D6A4F] text-xs font-semibold text-[#FAF8F4] min-h-[40px]"
                  >
                    {(() => {
                      const totalCount = batchPeriods.length * Math.max(1, slotDays.length);
                      if (editingSlotId) {
                        return totalCount === 1
                          ? 'Update Period'
                          : `Update & Save ${totalCount} Periods`;
                      }
                      return `Save ${totalCount} Period${totalCount === 1 ? '' : 's'}`;
                    })()}
                  </button>
                </div>
              </div>
            </form>
          </FormModal>

          {/* Filter by Class (hidden for students and parents who view the selected student's class) */}
          <div className="bg-white rounded-2xl border border-[#E5DFD3] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#526071]">
              <Clock className="w-4 h-4 text-[#1B4332]" />
              <span>
                {isStudent
                  ? 'My Class Timetable:'
                  : isSingleStudentPortal
                  ? `${focusedStudent?.fullName || 'Student'}'s Timetable:`
                  : 'Filter Timetable Section:'}
              </span>
            </div>
            {isSingleStudentPortal ? (
              <span className="inline-flex items-center rounded-xl border border-[#1B4332]/20 bg-[#1B4332]/[0.06] px-3.5 py-2 text-xs font-semibold text-[#1B4332]">
                {studentOwnClass?.name || focusedStudent?.section || 'Assigned Class'}
              </span>
            ) : (
              <select
                value={ttClassId}
                onChange={(e) => {
                  const val = e.target.value;
                  if (val === '__add_section__' && onQuickAdd) {
                    onQuickAdd('section', {
                      onCreated: (res) => setTtClassId(res.id),
                    });
                    return;
                  }
                  setTtClassId(val);
                }}
                className="rounded-xl border border-[#E5DFD3] bg-[#FAF8F4] px-3.5 py-2 text-sm focus:outline-none focus:border-[#1B4332]"
              >
                <option value="all">All Class Sections</option>
                {bundle.classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                {effectiveRole === 'admin' && onQuickAdd && (
                  <option value="__add_section__">+ Add Section...</option>
                )}
              </select>
            )}
          </div>

          {/* Mon–Sat Schedule Grid */}
          <div
            key={`tt-grid-${effectiveTtClassId}`}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-subview-enter"
          >
            {WEEKDAYS.map((dayObj) => {
              const daySlots = filteredSlots.filter((s) => s.dayOfWeek === dayObj.key);
              const isTodayDay = todayWeekdayKey === dayObj.key;
              return (
                <section
                  key={dayObj.key}
                  className={`bg-white rounded-2xl border p-5 flex flex-col ${
                    isTodayDay ? 'border-[#1B4332]/60 ring-1 ring-[#1B4332]/15' : 'border-[#E5DFD3]'
                  }`}
                >
                  <div className="flex items-center justify-between border-b border-[#E5DFD3] pb-3 mb-3">
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-base font-semibold text-[#1E293B]">
                        {dayObj.label}
                      </h3>
                      {isTodayDay && (
                        <span className="text-xs font-semibold text-[#1B4332]">· Today</span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-[#526071] tabular-nums">
                        {daySlots.length} {daySlots.length === 1 ? 'period' : 'periods'}
                      </span>
                      {canManageTimetable && canSaveTimetable && (
                        <button
                          type="button"
                          onClick={() => openCreateSlot(dayObj.key)}
                          className="p-1 rounded-lg text-[#1B4332] hover:bg-[#F3EFE6]"
                          title={`Add period on ${dayObj.label}`}
                          aria-label={`Add period on ${dayObj.label}`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {daySlots.length === 0 ? (
                    <div className="py-6 text-center text-xs text-[#526071] space-y-2">
                      <div>No classes scheduled</div>
                      {canManageTimetable && canSaveTimetable && (
                        <button
                          type="button"
                          onClick={() => openCreateSlot(dayObj.key)}
                          className="inline-flex items-center gap-1 font-semibold text-[#1B4332] hover:underline"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add {dayObj.key} Period</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-[#E5DFD3]">
                      {daySlots.map((slot) => {
                        const cls = bundle.classes.find((c) => c.id === slot.classId);
                        const tch = bundle.teachers.find((t) => t.id === slot.teacherId);
                        return (
                          <div
                            key={slot.id}
                            className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="font-mono text-[11px] font-semibold text-[#1B4332] tabular-nums">
                                P{slot.periodNumber} · {slot.startTime} – {slot.endTime}
                              </div>
                              <div className="text-sm font-semibold text-[#1E293B] truncate mt-0.5">
                                {slot.subject}
                              </div>
                              <div className="text-xs text-[#526071] truncate">
                                {cls?.name || 'Class'}
                                {slot.room ? ` · ${slot.room}` : ''}
                                {tch ? ` · ${tch.fullName}` : ''}
                              </div>
                            </div>

                            {canManageTimetable && canSaveTimetable && onDeleteTimetableSlot && (
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openEditSlot(slot)}
                                  className="p-1.5 rounded-lg text-[#526071] hover:text-[#1B4332] hover:bg-[#FAF8F4]"
                                  title="Edit period"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onDeleteTimetableSlot(slot.id)}
                                  className="p-1.5 rounded-lg text-[#526071] hover:text-red-700 hover:bg-red-50"
                                  title="Remove period"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              );
            })}
          </div>

          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
            <div className="font-semibold">
              Sunday — Default Weekly Holiday
            </div>
            <div className="text-emerald-800/90">
              Sundays and all added Calendar Holidays are automatically counted as holidays in Attendance and Analytics.
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
