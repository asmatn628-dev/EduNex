import * as webpush from 'web-push';
import type {
  Announcement,
  AttendanceRecord,
  FeeInvoice,
  HomeworkAssignment,
  LeaveRequest,
  PendingSyncMutation,
} from '../src/types/school.ts';
import type {
  InstituteDataBucket,
  StoredPushSubscription,
  StoredUser,
} from './seedData.ts';
import { phonesMatch } from '../src/utils/credentials.ts';
import { getFeeRemaining } from '../src/utils/familyFees.ts';
import { formatCurrency } from '../src/utils/grading.ts';

export interface WebPushPayload {
  title: string;
  body: string;
  tab?: string;
  itemId?: string;
  url?: string;
  tag?: string;
  priority?: 'normal' | 'urgent';
  icon?: string;
  badge?: string;
}

export interface ValidatedPushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
}

let lastConfiguredSignature = '';

export function getWebPushConfig(): {
  configured: boolean;
  publicKey: string;
  subject: string;
} {
  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const rawSubject = (process.env.VAPID_SUBJECT || '').trim();
  const subject =
    rawSubject && (rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://'))
      ? rawSubject
      : 'mailto:notifications@edunex.app';

  const configured = Boolean(publicKey && privateKey);
  if (configured) {
    const sig = `${subject}|${publicKey}|${privateKey.slice(0, 8)}`;
    if (sig !== lastConfiguredSignature) {
      webpush.setVapidDetails(subject, publicKey, privateKey);
      lastConfiguredSignature = sig;
    }
  }
  return { configured, publicKey, subject };
}

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower) || /^169\.254\./.test(lower)) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(lower);
  if (m172) {
    const oct = Number(m172[1]);
    if (oct >= 16 && oct <= 31) return true;
  }
  return false;
}

export function validatePushSubscriptionInput(
  raw: unknown
): ValidatedPushSubscriptionInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const endpointRaw = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  if (!endpointRaw || endpointRaw.length > 1200) return null;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpointRaw);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:' || isBlockedPrivateHost(parsedUrl.hostname)) {
    return null;
  }

  const keysRaw = obj.keys;
  if (!keysRaw || typeof keysRaw !== 'object') return null;
  const keysObj = keysRaw as Record<string, unknown>;
  const p256dh = typeof keysObj.p256dh === 'string' ? keysObj.p256dh.trim() : '';
  const auth = typeof keysObj.auth === 'string' ? keysObj.auth.trim() : '';

  if (p256dh.length < 20 || p256dh.length > 512 || auth.length < 10 || auth.length > 256) {
    return null;
  }

  return {
    endpoint: parsedUrl.toString(),
    keys: { p256dh, auth },
  };
}

export async function sendWebPushToSubscriptions(
  subscriptions: StoredPushSubscription[],
  payload: WebPushPayload
): Promise<{ sent: number; failed: number; expiredEndpoints: string[] }> {
  const cfg = getWebPushConfig();
  if (!cfg.configured || subscriptions.length === 0) {
    return { sent: 0, failed: 0, expiredEndpoints: [] };
  }

  const serialized = JSON.stringify({
    title: payload.title,
    body: payload.body,
    tab: payload.tab || 'overview',
    itemId: payload.itemId || '',
    url: payload.url || `/?tab=${encodeURIComponent(payload.tab || 'overview')}`,
    tag: payload.tag || `edunex-${Date.now()}`,
    priority: payload.priority || 'normal',
    icon: payload.icon || '/pwa-192x192.png',
    badge: payload.badge || '/pwa-192x192.png',
  });

  const results = await Promise.allSettled(
    subscriptions.map((sub) =>
      webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: sub.keys.p256dh,
            auth: sub.keys.auth,
          },
        },
        serialized,
        { TTL: 86400 }
      )
    )
  );

  let sent = 0;
  let failed = 0;
  const expiredEndpoints: string[] = [];

  results.forEach((result, idx) => {
    if (result.status === 'fulfilled') {
      sent += 1;
      return;
    }
    failed += 1;
    const statusCode = (result.reason as { statusCode?: number } | undefined)?.statusCode;
    if (statusCode === 404 || statusCode === 410) {
      expiredEndpoints.push(subscriptions[idx].endpoint);
    }
  });

  return { sent, failed, expiredEndpoints };
}

function userMatchesStudent(
  user: StoredUser,
  studentId: string,
  studentGuardianPhone?: string
): boolean {
  if (user.role === 'student') {
    return user.studentId === studentId;
  }
  if (user.role === 'parent') {
    if (Array.isArray(user.linkedStudentIds) && user.linkedStudentIds.includes(studentId)) {
      return true;
    }
    if (user.phone && studentGuardianPhone && phonesMatch(user.phone, studentGuardianPhone)) {
      return true;
    }
  }
  return false;
}

export interface TargetedPushJob {
  targetUserIds: string[];
  payload: WebPushPayload;
}

export function buildPushJobsFromSyncMutations(params: {
  mutations: PendingSyncMutation[];
  prevBucket: InstituteDataBucket;
  nextBucket: InstituteDataBucket;
  users: StoredUser[];
  actorUser: StoredUser;
}): TargetedPushJob[] {
  const { mutations, prevBucket, nextBucket, users, actorUser } = params;
  const jobs: TargetedPushJob[] = [];
  const instituteName = nextBucket.institute?.name || 'EduNex';
  const studentMap = new Map(nextBucket.students.map((s) => [s.id, s]));

  const findUsersForStudents = (studentIds: string[]) => {
    const idSet = new Set<string>();
    for (const sId of studentIds) {
      const stu = studentMap.get(sId);
      for (const u of users) {
        if (u.id === actorUser.id) continue;
        if (userMatchesStudent(u, sId, stu?.guardianPhone)) {
          idSet.add(u.id);
        }
      }
    }
    return Array.from(idSet);
  };

  for (const m of mutations) {
    if (!m || !m.type) continue;

    if (m.type === 'CREATE_ANNOUNCEMENT') {
      const p = (m.payload || {}) as Partial<Announcement>;
      const targetRole = p.targetRole || 'all';
      const targetUserIds = users
        .filter(
          (u) =>
            u.id !== actorUser.id &&
            (targetRole === 'all' || u.role === targetRole || u.role === 'admin')
        )
        .map((u) => u.id);
      if (targetUserIds.length > 0 && p.title) {
        jobs.push({
          targetUserIds,
          payload: {
            title: `${p.priority === 'urgent' ? 'URGENT: ' : ''}${p.title}`,
            body: `${instituteName}: ${String(p.body || '').slice(0, 140)}`,
            tab: 'calendar',
            tag: `ann-${p.id || Date.now()}`,
            priority: p.priority === 'urgent' ? 'urgent' : 'normal',
          },
        });
      }
      continue;
    }

    if (m.type === 'UPSERT_HOMEWORK') {
      const p = (m.payload || {}) as Partial<HomeworkAssignment>;
      if (!p.classId || !p.title) continue;
      const classStudentIds = nextBucket.students
        .filter((s) => s.classId === p.classId && s.status !== 'inactive')
        .map((s) => s.id);
      const targetUserIds = findUsersForStudents(classStudentIds);
      if (targetUserIds.length > 0) {
        jobs.push({
          targetUserIds,
          payload: {
            title: `New ${p.subject || 'Class'} Homework`,
            body: `${p.title}${p.dueDate ? ` · Due ${p.dueDate}` : ''}`,
            tab: 'grades',
            tag: `hw-${p.id || Date.now()}`,
          },
        });
      }
      continue;
    }

    if (m.type === 'SUBMIT_LEAVE_REQUEST') {
      const p = (m.payload || {}) as Partial<LeaveRequest>;
      const adminAndTeacherIds = users
        .filter(
          (u) =>
            u.id !== actorUser.id &&
            (u.role === 'admin' || (p.requesterRole !== 'teacher' && u.role === 'teacher'))
        )
        .map((u) => u.id);
      if (adminAndTeacherIds.length > 0) {
        jobs.push({
          targetUserIds: adminAndTeacherIds,
          payload: {
            title: `Leave Request: ${p.applicantName || 'Applicant'}`,
            body: `${p.category || 'Leave'} (${p.startDate || ''} to ${p.endDate || ''})`,
            tab: p.requesterRole === 'teacher' ? 'payroll' : 'attendance',
            tag: `leave-${p.id || Date.now()}`,
          },
        });
      }
      continue;
    }

    if (m.type === 'REVIEW_LEAVE_REQUEST') {
      const p = (m.payload || {}) as { id?: string; status?: string; reviewNote?: string };
      const lv = nextBucket.leaveRequests?.find((l) => l.id === p.id);
      if (!lv) continue;
      let targetIds: string[] = [];
      if (lv.studentId) {
        targetIds = findUsersForStudents([lv.studentId]);
      } else if (lv.teacherId) {
        targetIds = users
          .filter((u) => u.id !== actorUser.id && u.teacherId === lv.teacherId)
          .map((u) => u.id);
      }
      if (targetIds.length > 0) {
        jobs.push({
          targetUserIds: targetIds,
          payload: {
            title: `Leave ${lv.status === 'approved' ? 'Approved' : 'Declined'}: ${lv.applicantName}`,
            body: `${lv.startDate} to ${lv.endDate}${lv.reviewNote ? ` · ${lv.reviewNote}` : ''}`,
            tab: 'attendance',
            tag: `leave-review-${lv.id}`,
          },
        });
      }
      continue;
    }

    if (m.type === 'UPSERT_ATTENDANCE' || m.type === 'UPSERT_BATCH_ATTENDANCE') {
      const entries =
        m.type === 'UPSERT_BATCH_ATTENDANCE'
          ? (((m.payload as { records?: Array<Partial<AttendanceRecord>> })?.records) || [])
          : [m.payload as Partial<AttendanceRecord>];
      const prevByKey = new Map(
        prevBucket.attendance.map((a) => [`${a.studentId}:${a.date}`, a.status])
      );
      for (const rec of entries) {
        if (!rec?.studentId || !rec?.date) continue;
        if (rec.status !== 'absent' && rec.status !== 'late') continue;
        if (prevByKey.get(`${rec.studentId}:${rec.date}`) === rec.status) continue;
        const stu = studentMap.get(rec.studentId);
        const targetIds = findUsersForStudents([rec.studentId]);
        if (targetIds.length > 0) {
          jobs.push({
            targetUserIds: targetIds,
            payload: {
              title: `${rec.status === 'absent' ? 'Absence Alert' : 'Late Arrival'}: ${
                stu?.fullName || 'Student'
              }`,
              body: `Marked ${rec.status} on ${rec.date}${rec.note ? ` · ${rec.note}` : ''}`,
              tab: 'attendance',
              tag: `att-${rec.studentId}-${rec.date}`,
              priority: rec.status === 'absent' ? 'urgent' : 'normal',
            },
          });
        }
      }
      continue;
    }

    if (
      m.type === 'UPSERT_FEE' ||
      m.type === 'RECORD_FEE_PAYMENT' ||
      m.type === 'GENERATE_MONTHLY_FEES' ||
      m.type === 'ISSUE_FAMILY_FEES' ||
      m.type === 'RECORD_FAMILY_FEE_PAYMENT'
    ) {
      const prevFeeMap = new Map(prevBucket.fees.map((f) => [f.id, f]));
      const changedFees: FeeInvoice[] = nextBucket.fees.filter((f) => {
        const old = prevFeeMap.get(f.id);
        return !old || old.status !== f.status || old.amountPaid !== f.amountPaid;
      });
      const notifiedUsers = new Set<string>();
      for (const fee of changedFees) {
        const stu = studentMap.get(fee.studentId);
        const targetIds = findUsersForStudents([fee.studentId]).filter((id) => !notifiedUsers.has(id));
        if (targetIds.length === 0) continue;
        targetIds.forEach((id) => notifiedUsers.add(id));
        const remaining = getFeeRemaining(fee);
        jobs.push({
          targetUserIds: targetIds,
          payload:
            fee.status === 'paid' || remaining <= 0
              ? {
                  title: `Fee Receipt: ${stu?.fullName || 'Student'}`,
                  body: `${fee.title} (${formatCurrency(fee.amountPaid)}) paid.`,
                  tab: 'fees',
                  tag: `fee-${fee.id}-paid`,
                }
              : {
                  title: `Fee Update: ${stu?.fullName || 'Student'}`,
                  body: `${fee.title} — ${formatCurrency(remaining)} due (${fee.dueDate}).`,
                  tab: 'fees',
                  tag: `fee-${fee.id}-due`,
                },
        });
        if (jobs.length >= 25) break;
      }
    }
  }

  return jobs.slice(0, 25);
}
