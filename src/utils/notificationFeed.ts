import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  FeeInvoice,
  HomeworkAssignment,
  InstituteBundle,
  LeaveRequest,
  SessionUser,
  StudentRecord,
  UserRole,
} from '../types/school';
import { phonesMatch } from './credentials';
import { formatCurrency } from './grading';
import { getFeeRemaining } from './familyFees';

export type NotificationCategory =
  | 'announcement'
  | 'fees'
  | 'attendance'
  | 'homework'
  | 'leave'
  | 'calendar';

export type NotificationSeverity = 'urgent' | 'info' | 'success';

export type NotificationTargetTab =
  | 'overview'
  | 'attendance'
  | 'calendar'
  | 'grades'
  | 'fees'
  | 'payroll';

export interface CampusNotificationItem {
  id: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  body: string;
  timestamp: string;
  tab: NotificationTargetTab;
  tag: string;
  itemId?: string;
}

const READ_STORAGE_PREFIX = 'edunex_read_notifs_v1_';
const MAX_STORED_READ_IDS = 300;
const MAX_FEED_ITEMS = 60;

function toTimestampMs(iso?: string): number {
  if (!iso) return 0;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) {
    const parsed = Date.parse(`${iso}T09:00:00Z`);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : 0;
}

function addDaysIso(baseIso: string, days: number): string {
  const baseMs = Date.parse(`${baseIso}T00:00:00Z`);
  if (!Number.isFinite(baseMs)) return baseIso;
  return new Date(baseMs + days * 86_400_000).toISOString().slice(0, 10);
}

function resolveRelevantStudents(
  bundle: InstituteBundle,
  user: SessionUser,
  effectiveRole: UserRole
): StudentRecord[] {
  const students = Array.isArray(bundle.students) ? bundle.students : [];
  if (effectiveRole === 'parent') {
    const linkedSet = new Set(user.linkedStudentIds || []);
    const matched = students.filter(
      (s) =>
        linkedSet.has(s.id) ||
        Boolean(user.phone && s.guardianPhone && phonesMatch(user.phone, s.guardianPhone))
    );
    return matched.length > 0 ? matched : [];
  }
  if (effectiveRole === 'student') {
    const matched = students.filter((s) => s.id === user.studentId);
    return matched;
  }
  return students;
}

function severityRank(sev: NotificationSeverity): number {
  if (sev === 'urgent') return 3;
  if (sev === 'info') return 2;
  return 1;
}

export function buildNotificationFeed(params: {
  bundle: InstituteBundle;
  user: SessionUser;
  effectiveRole: UserRole;
  referenceDateIso?: string;
}): CampusNotificationItem[] {
  const { bundle, user, effectiveRole } = params;
  const todayIso = params.referenceDateIso || new Date().toISOString().slice(0, 10);
  const recentWindowStartIso = addDaysIso(todayIso, -14);
  const upcomingEndIso = addDaysIso(todayIso, 7);

  const items: CampusNotificationItem[] = [];
  const students = Array.isArray(bundle.students) ? bundle.students : [];
  const classes = Array.isArray(bundle.classes) ? bundle.classes : [];
  const relevantStudents = resolveRelevantStudents(bundle, user, effectiveRole);
  const relevantStudentMap = new Map(relevantStudents.map((s) => [s.id, s]));
  const allStudentsMap = new Map(students.map((s) => [s.id, s]));
  const classMap = new Map(classes.map((c) => [c.id, c]));

  // 1. Campus Announcements (role-scoped)
  for (const ann of bundle.announcements || []) {
    const visible =
      effectiveRole === 'admin' ||
      ann.targetRole === 'all' ||
      ann.targetRole === effectiveRole;
    if (!visible) continue;
    items.push({
      id: `ann:${ann.id}`,
      category: 'announcement',
      severity: ann.priority === 'urgent' ? 'urgent' : 'info',
      title: ann.priority === 'urgent' ? `Urgent Notice: ${ann.title}` : ann.title,
      body: ann.body,
      timestamp: ann.createdAt || `${todayIso}T08:00:00Z`,
      tab: 'calendar',
      tag: `ann-${ann.id}`,
      itemId: ann.id,
    });
  }

  // 2. Fee Alerts (unpaid/overdue balances + recent payment receipts)
  const feePool = (bundle.fees || []).filter((fee) => {
    if (effectiveRole === 'parent' || effectiveRole === 'student') {
      return relevantStudentMap.has(fee.studentId);
    }
    return true;
  });

  let adminUnpaidShown = 0;
  let adminPaidShown = 0;
  for (const fee of feePool) {
    const student = allStudentsMap.get(fee.studentId);
    const studentName = student?.fullName || 'Student';
    const remaining = getFeeRemaining(fee);

    if (fee.status === 'paid' || remaining <= 0) {
      if (fee.paidAt && fee.paidAt.slice(0, 10) >= recentWindowStartIso) {
        if ((effectiveRole === 'admin' || effectiveRole === 'teacher') && adminPaidShown >= 4) {
          continue;
        }
        adminPaidShown += 1;
        items.push({
          id: `fee:${fee.id}:paid:${fee.amountPaid}`,
          category: 'fees',
          severity: 'success',
          title: `Fee Receipt: ${studentName}`,
          body: `${fee.title} (${formatCurrency(fee.amountPaid)}) settled${
            fee.receiptNo ? ` · Receipt ${fee.receiptNo}` : ''
          }.`,
          timestamp: fee.paidAt,
          tab: 'fees',
          tag: `fee-paid-${fee.id}`,
          itemId: fee.id,
        });
      }
      continue;
    }

    const isPastDue = Boolean(fee.dueDate && fee.dueDate < todayIso);
    const isOverdue = fee.status === 'overdue' || isPastDue;
    if ((effectiveRole === 'admin' || effectiveRole === 'teacher') && adminUnpaidShown >= 6) {
      continue;
    }
    if (effectiveRole === 'admin' || effectiveRole === 'teacher') {
      if (!isOverdue && fee.status !== 'partial') continue;
      adminUnpaidShown += 1;
    }

    items.push({
      id: `fee:${fee.id}:${fee.status}:${fee.amountPaid}:${remaining}`,
      category: 'fees',
      severity: isOverdue ? 'urgent' : 'info',
      title: isOverdue ? `Overdue Fee: ${studentName}` : `Fee Due: ${studentName}`,
      body: `${fee.title} — ${formatCurrency(remaining)} remaining${
        fee.dueDate ? ` (Due ${fee.dueDate})` : ''
      }.`,
      timestamp: fee.paidAt || fee.dueDate || `${todayIso}T08:00:00Z`,
      tab: 'fees',
      tag: `fee-due-${fee.id}`,
      itemId: fee.id,
    });
  }

  // 3. Attendance Alerts (recent absent/late marks)
  let staffAttendanceShown = 0;
  const sortedAttendance = [...(bundle.attendance || [])].sort((a, b) =>
    (b.updatedAt || b.date).localeCompare(a.updatedAt || a.date)
  );
  for (const rec of sortedAttendance) {
    if (rec.status !== 'absent' && rec.status !== 'late') continue;
    if (rec.date < recentWindowStartIso) continue;
    if (effectiveRole === 'parent' || effectiveRole === 'student') {
      if (!relevantStudentMap.has(rec.studentId)) continue;
    } else {
      if (staffAttendanceShown >= 6) continue;
      staffAttendanceShown += 1;
    }
    const stu = allStudentsMap.get(rec.studentId);
    const cls = classMap.get(rec.classId);
    const statusLabel = rec.status === 'absent' ? 'Absent' : 'Late Arrival';
    items.push({
      id: `att:${rec.id}:${rec.status}`,
      category: 'attendance',
      severity: rec.status === 'absent' ? 'urgent' : 'info',
      title: `${statusLabel}: ${stu?.fullName || 'Student'}`,
      body: `${cls?.name || 'Class'} marked ${rec.status} on ${rec.date}${
        rec.note ? ` · ${rec.note}` : ''
      }.`,
      timestamp: rec.updatedAt || `${rec.date}T09:30:00Z`,
      tab: 'attendance',
      tag: `att-${rec.id}`,
      itemId: rec.id,
    });
  }

  // 4. Leave Requests & Decisions
  for (const lv of bundle.leaveRequests || []) {
    if (effectiveRole === 'admin') {
      if (lv.status !== 'pending') continue;
      items.push({
        id: `leave:${lv.id}:${lv.status}`,
        category: 'leave',
        severity: 'info',
        title: `Leave Request: ${lv.applicantName}`,
        body: `${lv.requesterRole === 'teacher' ? 'Faculty' : 'Student'} ${lv.category} leave (${
          lv.startDate
        } to ${lv.endDate}).`,
        timestamp: lv.createdAt || `${lv.startDate}T08:00:00Z`,
        tab: lv.requesterRole === 'teacher' ? 'payroll' : 'attendance',
        tag: `leave-${lv.id}`,
        itemId: lv.id,
      });
      continue;
    }

    if (effectiveRole === 'teacher') {
      const isOwnLeave = Boolean(user.teacherId && lv.teacherId === user.teacherId);
      const isStudentPending = lv.requesterRole !== 'teacher' && lv.status === 'pending';
      if (isOwnLeave && lv.status !== 'pending') {
        items.push({
          id: `leave:${lv.id}:${lv.status}`,
          category: 'leave',
          severity: lv.status === 'approved' ? 'success' : 'urgent',
          title: `Your Leave ${lv.status === 'approved' ? 'Approved' : 'Declined'}`,
          body: `${lv.startDate} to ${lv.endDate}${lv.reviewNote ? ` · ${lv.reviewNote}` : ''}.`,
          timestamp: lv.reviewedAt || lv.createdAt || `${lv.startDate}T09:00:00Z`,
          tab: 'attendance',
          tag: `leave-${lv.id}`,
          itemId: lv.id,
        });
      } else if (isStudentPending) {
        items.push({
          id: `leave:${lv.id}:${lv.status}`,
          category: 'leave',
          severity: 'info',
          title: `Student Leave Request: ${lv.applicantName}`,
          body: `${lv.category} leave (${lv.startDate} to ${lv.endDate}).`,
          timestamp: lv.createdAt || `${lv.startDate}T08:00:00Z`,
          tab: 'attendance',
          tag: `leave-${lv.id}`,
          itemId: lv.id,
        });
      }
      continue;
    }

    // Parent / Student
    if (!lv.studentId || !relevantStudentMap.has(lv.studentId)) continue;
    if (lv.status === 'pending') continue;
    const stu = relevantStudentMap.get(lv.studentId);
    items.push({
      id: `leave:${lv.id}:${lv.status}`,
      category: 'leave',
      severity: lv.status === 'approved' ? 'success' : 'urgent',
      title: `Leave ${lv.status === 'approved' ? 'Approved' : 'Declined'}: ${
        stu?.fullName || lv.applicantName
      }`,
      body: `${lv.startDate} to ${lv.endDate}${lv.reviewNote ? ` · ${lv.reviewNote}` : ''}.`,
      timestamp: lv.reviewedAt || lv.createdAt || `${lv.startDate}T09:00:00Z`,
      tab: 'attendance',
      tag: `leave-${lv.id}`,
      itemId: lv.id,
    });
  }

  // 5. Homework Assignments
  for (const hw of bundle.homework || []) {
    if (hw.dueDate && hw.dueDate < recentWindowStartIso) continue;
    if (effectiveRole === 'parent' || effectiveRole === 'student') {
      const matchingStudents = relevantStudents.filter((s) => s.classId === hw.classId);
      if (matchingStudents.length === 0) continue;
      for (const stu of matchingStudents) {
        const subStatus = hw.submissions?.[stu.id]?.status || 'pending';
        if (subStatus === 'reviewed') {
          items.push({
            id: `hw:${hw.id}:${stu.id}:reviewed`,
            category: 'homework',
            severity: 'success',
            title: `Homework Reviewed: ${hw.subject}`,
            body: `${stu.fullName} — "${hw.title}" reviewed by ${hw.teacherName || 'teacher'}.`,
            timestamp: hw.submissions?.[stu.id]?.submittedAt || hw.createdAt || hw.dueDate,
            tab: 'grades',
            tag: `hw-${hw.id}-${stu.id}`,
            itemId: hw.id,
          });
        } else if (subStatus === 'pending') {
          const isDueSoon = Boolean(hw.dueDate && hw.dueDate <= addDaysIso(todayIso, 2));
          items.push({
            id: `hw:${hw.id}:${stu.id}:pending`,
            category: 'homework',
            severity: isDueSoon ? 'urgent' : 'info',
            title: `Homework: ${hw.subject} — ${hw.title}`,
            body: `For ${stu.fullName} · Due ${hw.dueDate || 'soon'}.`,
            timestamp: hw.createdAt || `${hw.dueDate || todayIso}T08:00:00Z`,
            tab: 'grades',
            tag: `hw-${hw.id}-${stu.id}`,
            itemId: hw.id,
          });
        }
      }
      continue;
    }

    // Teacher / Admin: recent homework posted
    const cls = classMap.get(hw.classId);
    items.push({
      id: `hw:${hw.id}:assigned`,
      category: 'homework',
      severity: 'info',
      title: `Homework Assigned: ${hw.subject}`,
      body: `${cls?.name || 'Class'} — "${hw.title}" due ${hw.dueDate}.`,
      timestamp: hw.createdAt || `${hw.dueDate || todayIso}T08:00:00Z`,
      tab: 'grades',
      tag: `hw-${hw.id}`,
      itemId: hw.id,
    });
  }

  // 6. Upcoming Calendar Events (next 7 days)
  for (const evt of bundle.calendarEvents || []) {
    if (!evt.date || evt.date < todayIso || evt.date > upcomingEndIso) continue;
    const audienceOk =
      effectiveRole === 'admin' ||
      evt.audience === 'all' ||
      (evt.audience === 'teachers' && effectiveRole === 'teacher') ||
      (evt.audience === 'parents' && effectiveRole === 'parent') ||
      (evt.audience === 'students' && effectiveRole === 'student');
    if (!audienceOk) continue;
    items.push({
      id: `evt:${evt.id}:${evt.date}`,
      category: 'calendar',
      severity: evt.category === 'exam' || evt.category === 'deadline' ? 'urgent' : 'info',
      title: `${evt.date === todayIso ? 'Today' : `Upcoming (${evt.date})`}: ${evt.title}`,
      body: [evt.category ? evt.category.toUpperCase() : '', evt.location, evt.description]
        .filter(Boolean)
        .join(' · '),
      timestamp: `${evt.date}T07:30:00Z`,
      tab: 'calendar',
      tag: `evt-${evt.id}`,
      itemId: evt.id,
    });
  }

  // Sort newest timestamp first, then higher severity
  return items
    .sort((a, b) => {
      const diff = toTimestampMs(b.timestamp) - toTimestampMs(a.timestamp);
      if (diff !== 0) return diff;
      return severityRank(b.severity) - severityRank(a.severity);
    })
    .slice(0, MAX_FEED_ITEMS);
}

export function diffNewNotifications(
  previousFeed: CampusNotificationItem[],
  nextFeed: CampusNotificationItem[]
): CampusNotificationItem[] {
  const prevIds = new Set(previousFeed.map((item) => item.id));
  return nextFeed.filter((item) => !prevIds.has(item.id));
}

export function countUnreadNotifications(
  feed: CampusNotificationItem[],
  readIds: Set<string> | string[]
): number {
  const readSet = readIds instanceof Set ? readIds : new Set(readIds);
  let count = 0;
  for (const item of feed) {
    if (!readSet.has(item.id)) count += 1;
  }
  return count;
}

export function loadReadNotificationIds(instituteId: string, userId: string): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${READ_STORAGE_PREFIX}${instituteId}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === 'string').slice(-MAX_STORED_READ_IDS)
      : [];
  } catch {
    return [];
  }
}

export interface NotificationPreferences {
  osPopupsEnabled: boolean;
  urgentOnly: boolean;
  mutedCategories: NotificationCategory[];
}

export const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  osPopupsEnabled: true,
  urgentOnly: true,
  mutedCategories: [],
};

const PREFS_STORAGE_PREFIX = 'edunex_notif_prefs_v1_';

export function loadNotificationPreferences(
  instituteId: string,
  userId: string
): NotificationPreferences {
  if (typeof window === 'undefined') return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  try {
    const raw = window.localStorage.getItem(`${PREFS_STORAGE_PREFIX}${instituteId}_${userId}`);
    if (!raw) return { ...DEFAULT_NOTIFICATION_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    const validCategories = new Set<NotificationCategory>([
      'announcement',
      'fees',
      'attendance',
      'homework',
      'leave',
      'calendar',
    ]);
    return {
      osPopupsEnabled:
        typeof parsed.osPopupsEnabled === 'boolean'
          ? parsed.osPopupsEnabled
          : DEFAULT_NOTIFICATION_PREFERENCES.osPopupsEnabled,
      urgentOnly:
        typeof parsed.urgentOnly === 'boolean'
          ? parsed.urgentOnly
          : DEFAULT_NOTIFICATION_PREFERENCES.urgentOnly,
      mutedCategories: Array.isArray(parsed.mutedCategories)
        ? parsed.mutedCategories.filter((c): c is NotificationCategory =>
            validCategories.has(c as NotificationCategory)
          )
        : [],
    };
  } catch {
    return { ...DEFAULT_NOTIFICATION_PREFERENCES };
  }
}

export function saveNotificationPreferences(
  instituteId: string,
  userId: string,
  prefs: NotificationPreferences
): NotificationPreferences {
  const normalized: NotificationPreferences = {
    osPopupsEnabled: Boolean(prefs.osPopupsEnabled),
    urgentOnly: Boolean(prefs.urgentOnly),
    mutedCategories: Array.from(new Set(prefs.mutedCategories)),
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${PREFS_STORAGE_PREFIX}${instituteId}_${userId}`,
        JSON.stringify(normalized)
      );
    } catch {
      // Ignore storage errors
    }
  }
  return normalized;
}

export function filterPushEligibleNotifications(params: {
  items: CampusNotificationItem[];
  readIds: Set<string>;
  prefs: NotificationPreferences;
  dispatchedIds?: Set<string>;
}): CampusNotificationItem[] {
  const { items, readIds, prefs, dispatchedIds } = params;
  if (!prefs.osPopupsEnabled) return [];
  const mutedSet = new Set(prefs.mutedCategories);
  return items.filter((item) => {
    if (readIds.has(item.id)) return false;
    if (dispatchedIds?.has(item.id)) return false;
    if (mutedSet.has(item.category)) return false;
    if (prefs.urgentOnly && item.severity !== 'urgent') return false;
    return true;
  });
}

export function saveReadNotificationIds(
  instituteId: string,
  userId: string,
  ids: Iterable<string>
): string[] {
  const normalized = Array.from(new Set(ids)).slice(-MAX_STORED_READ_IDS);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${READ_STORAGE_PREFIX}${instituteId}_${userId}`,
        JSON.stringify(normalized)
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  return normalized;
}
