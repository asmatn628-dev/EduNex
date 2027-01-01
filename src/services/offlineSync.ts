import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  ClassTest,
  ClassTestSubject,
  DayOfWeek,
  FeeInvoice,
  GradeRecord,
  HomeworkAssignment,
  Institute,
  InstituteBundle,
  LeaveRequest,
  PayrollRecord,
  PendingSyncMutation,
  SessionUser,
  StudentRecord,
  SubjectRecord,
  TeacherAttendanceRecord,
  TimetableSlot,
} from '../types/school';
import { appendStudentSectionHistory } from '../utils/attendanceShards';
import { coalesceMutationQueue, compactRecord, sanitizeSafeMediaUrl } from '../utils/compact';
import { computeLetterAndGpa } from '../utils/grading';
import { computeRollNoShifts, validateSectionRollNo } from '../utils/rollNo';
import { normalizeSubjectList } from '../utils/sectionSubjects';
import { normalizeClassDefaultFees } from '../utils/studentFee';
import { normalizePortalLoginAccess } from '../utils/portalAccess';
import {
  normalizeGuardianRelation,
  resolveStudentAdmissionNo,
} from '../utils/studentIdentity';
import { applyApprovedLeaveToAttendance } from '../utils/leaveAttendance';
import { getCanonicalPhoneKey } from '../utils/credentials';
import {
  allocateFamilyPayment,
  applyFeeRevocation,
  buildMonthlyFeeForStudent,
  computeFeeStatus,
  getFeeDiscount,
  getFeeNetDue,
  planMonthlyFeeInvoices,
} from '../utils/familyFees';

const SESSION_KEY = 'edunex_session_v1';
const BUNDLE_KEY_PREFIX = 'edunex_b_';
const QUEUE_KEY_PREFIX = 'edunex_q_';
const LEGACY_BUNDLE_KEY_PREFIX = 'oakridge_bundle_cache_v1_';
const LEGACY_QUEUE_KEY_PREFIX = 'oakridge_sync_queue_v1_';
const VALID_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function normalizeClassCatalog(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const label = String(item ?? '').trim().slice(0, 40);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= 80) break;
  }
  return out;
}

export interface SavedAuthSession {
  token: string;
  user: SessionUser;
  institute?: Institute;
  authMode: 'firebase' | 'server';
  activeTab?: string;
  savedAt: string;
}

export function loadSavedSession(): SavedAuthSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedAuthSession;
    if (!parsed || !parsed.token || !parsed.user?.id || !parsed.user?.instituteId) {
      return null;
    }
    return {
      ...parsed,
      authMode: parsed.authMode === 'firebase' ? 'firebase' : 'server',
    };
  } catch {
    return null;
  }
}

export function saveSavedSession(session: SavedAuthSession): void {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearSavedSession(): void {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function loadCachedBundle(instituteId: string, userId: string): InstituteBundle | null {
  try {
    const raw =
      localStorage.getItem(`${BUNDLE_KEY_PREFIX}${instituteId}_${userId}`) ??
      localStorage.getItem(`${LEGACY_BUNDLE_KEY_PREFIX}${instituteId}_${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as InstituteBundle;
    return {
      ...parsed,
      subjects: parsed.subjects || [],
      timetable: parsed.timetable || [],
      leaveRequests: parsed.leaveRequests || [],
      classTests: parsed.classTests || [],
    };
  } catch {
    return null;
  }
}

export function saveCachedBundle(instituteId: string, userId: string, bundle: InstituteBundle): void {
  const key = `${BUNDLE_KEY_PREFIX}${instituteId}_${userId}`;
  try {
    localStorage.setItem(key, JSON.stringify(bundle));
    localStorage.removeItem(`${LEGACY_BUNDLE_KEY_PREFIX}${instituteId}_${userId}`);
  } catch {
    // Quota fallback: keep only the latest month of attendance records cached offline
    try {
      const latestMonth = (bundle.attendance || []).reduce((max, a) => {
        const m = (a.date || '').slice(0, 7);
        return m > max ? m : max;
      }, '');
      const trimmed: InstituteBundle = {
        ...bundle,
        attendance: latestMonth
          ? (bundle.attendance || []).filter((a) => (a.date || '').startsWith(latestMonth))
          : [],
        teacherAttendance: latestMonth
          ? (bundle.teacherAttendance || []).filter((t) => (t.date || '').startsWith(latestMonth))
          : [],
      };
      localStorage.setItem(key, JSON.stringify(trimmed));
      localStorage.removeItem(`${LEGACY_BUNDLE_KEY_PREFIX}${instituteId}_${userId}`);
    } catch {
      // Ignore storage quota issues
    }
  }
}

export function loadPendingQueue(instituteId: string, userId: string): PendingSyncMutation[] {
  try {
    const raw =
      localStorage.getItem(`${QUEUE_KEY_PREFIX}${instituteId}_${userId}`) ??
      localStorage.getItem(`${LEGACY_QUEUE_KEY_PREFIX}${instituteId}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingSyncMutation[]) : [];
  } catch {
    return [];
  }
}

let lastQueueSavePersisted = true;

export function didLastQueueSavePersist(): boolean {
  return lastQueueSavePersisted;
}

function evictOfflineBundleCaches(priorityExcludeKey?: string): void {
  try {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || k === priorityExcludeKey) continue;
      if (k.startsWith(BUNDLE_KEY_PREFIX) || k.startsWith(LEGACY_BUNDLE_KEY_PREFIX)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore storage enumeration errors
  }
}

export function savePendingQueue(
  instituteId: string,
  userId: string,
  queue: PendingSyncMutation[]
): PendingSyncMutation[] {
  const compacted = coalesceMutationQueue(queue);
  const queueKey = `${QUEUE_KEY_PREFIX}${instituteId}_${userId}`;
  try {
    if (compacted.length === 0) {
      localStorage.removeItem(queueKey);
    } else {
      localStorage.setItem(queueKey, JSON.stringify(compacted));
    }
    localStorage.removeItem(`${LEGACY_QUEUE_KEY_PREFIX}${instituteId}_${userId}`);
    lastQueueSavePersisted = true;
  } catch {
    // Quota fallback: evict bulky cached bundles first so pending mutations never get lost
    try {
      evictOfflineBundleCaches(queueKey);
      if (compacted.length === 0) {
        localStorage.removeItem(queueKey);
      } else {
        localStorage.setItem(queueKey, JSON.stringify(compacted));
      }
      lastQueueSavePersisted = true;
    } catch {
      lastQueueSavePersisted = false;
    }
  }
  return compacted;
}

export function applyOptimisticMutation(
  bundle: InstituteBundle,
  m: PendingSyncMutation,
  actorName: string
): InstituteBundle {
  const next: InstituteBundle = {
    ...bundle,
    classes: [...bundle.classes],
    subjects: [...(bundle.subjects || [])],
    timetable: [...(bundle.timetable || [])],
    teachers: [...bundle.teachers],
    attendance: [...bundle.attendance],
    leaveRequests: [...(bundle.leaveRequests || [])],
    grades: [...bundle.grades],
    classTests: [...(bundle.classTests || [])],
    homework: [...bundle.homework],
    fees: [...bundle.fees],
    payroll: [...bundle.payroll],
    teacherAttendance: [...bundle.teacherAttendance],
    calendarEvents: [...bundle.calendarEvents],
    announcements: [...bundle.announcements],
    students: [...bundle.students],
  };

  const p = (m.payload || {}) as Record<string, unknown>;

  switch (m.type) {
    case 'UPSERT_ATTENDANCE': {
      const rec = p as unknown as AttendanceRecord;
      const idx = next.attendance.findIndex(
        (a) => a.studentId === rec.studentId && a.date === rec.date
      );
      const item = compactRecord({
        ...rec,
        id: rec.id || `att-${rec.studentId}-${rec.date}`,
        instituteId: bundle.institute.id,
        updatedAt: new Date().toISOString(),
      }) as unknown as AttendanceRecord;
      if (idx >= 0) next.attendance[idx] = item;
      else next.attendance.push(item);
      break;
    }
    case 'UPSERT_BATCH_ATTENDANCE': {
      const entries = Array.isArray(p.entries)
        ? (p.entries as Array<Partial<AttendanceRecord>>)
        : [];
      const nowIso = new Date().toISOString();
      for (const rec of entries) {
        if (!rec.studentId || !rec.date || !rec.classId || !rec.status) continue;
        const item = compactRecord({
          id: rec.id || `att-${rec.studentId}-${rec.date}`,
          instituteId: bundle.institute.id,
          studentId: String(rec.studentId),
          classId: String(rec.classId),
          date: String(rec.date),
          status: rec.status,
          markedBy: String(rec.markedBy || actorName),
          note: rec.note ? String(rec.note).trim() : undefined,
          updatedAt: nowIso,
        }) as unknown as AttendanceRecord;
        const idx = next.attendance.findIndex(
          (a) => a.studentId === item.studentId && a.date === item.date
        );
        if (idx >= 0) next.attendance[idx] = item;
        else next.attendance.push(item);
      }
      break;
    }
    case 'SUBMIT_LEAVE_REQUEST': {
      const rec = p as unknown as Partial<LeaveRequest>;
      if (!rec.startDate || !rec.endDate || !rec.reason) break;
      const id = rec.id || `lv-${Date.now()}`;
      const item = compactRecord({
        id,
        instituteId: bundle.institute.id,
        requesterRole: rec.requesterRole || 'student',
        studentId: rec.studentId,
        teacherId: rec.teacherId,
        applicantName: rec.applicantName || actorName,
        category: rec.category || 'sick',
        startDate: rec.startDate,
        endDate: rec.endDate,
        reason: rec.reason,
        status: 'pending',
        createdAt: new Date().toISOString().slice(0, 10),
      }) as unknown as LeaveRequest;
      next.leaveRequests.unshift(item);
      break;
    }
    case 'REVIEW_LEAVE_REQUEST': {
      const id = String(p.id || '');
      const status = p.status === 'approved' ? 'approved' : 'rejected';
      const reviewNote = typeof p.reviewNote === 'string' && p.reviewNote.trim() ? p.reviewNote.trim() : undefined;
      let updatedLeave: LeaveRequest | undefined;
      next.leaveRequests = next.leaveRequests.map((lr) => {
        if (lr.id !== id) return lr;
        updatedLeave = {
          ...lr,
          status,
          reviewedBy: actorName,
          reviewedAt: new Date().toISOString().slice(0, 10),
          ...(reviewNote ? { reviewNote } : {}),
        };
        return updatedLeave;
      });
      if (status === 'approved' && updatedLeave) {
        const applied = applyApprovedLeaveToAttendance({
          attendance: next.attendance,
          leave: updatedLeave,
          students: next.students,
          instituteId: bundle.institute.id,
          markedBy: actorName,
          calendarEvents: next.calendarEvents,
        });
        next.attendance = applied.attendance;
      }
      break;
    }
    case 'UPSERT_TIMETABLE_SLOT': {
      const rec = p as unknown as Partial<TimetableSlot>;
      if (!rec.classId || !rec.subject || !rec.dayOfWeek) break;
      const dayOfWeek = VALID_DAYS.includes(rec.dayOfWeek) ? rec.dayOfWeek : 'Mon';
      const periodNumber = Math.max(1, Math.min(12, Number(rec.periodNumber ?? 1)));
      const id = rec.id || `tt-${rec.classId}-${dayOfWeek}-${periodNumber}`;
      const item = compactRecord({
        id,
        instituteId: bundle.institute.id,
        classId: String(rec.classId),
        dayOfWeek,
        periodNumber,
        startTime: String(rec.startTime || '08:30'),
        endTime: String(rec.endTime || '09:15'),
        subject: String(rec.subject).trim(),
        teacherId: rec.teacherId ? String(rec.teacherId) : undefined,
        room: rec.room ? String(rec.room).trim() : undefined,
      }) as unknown as TimetableSlot;
      const idx = next.timetable.findIndex((t) => t.id === id);
      if (idx >= 0) next.timetable[idx] = item;
      else next.timetable.push(item);
      break;
    }
    case 'DELETE_TIMETABLE_SLOT': {
      const id = String(p.id || '');
      next.timetable = next.timetable.filter((t) => t.id !== id);
      break;
    }
    case 'UPSERT_GRADE': {
      const rec = p as unknown as Partial<GradeRecord>;
      const score = Number(rec.score ?? 0);
      const maxScore = Math.max(1, Number(rec.maxScore ?? 100));
      const comp = computeLetterAndGpa(score, maxScore);
      const id = rec.id || `grd-${Date.now()}`;
      const item: GradeRecord = {
        id,
        instituteId: bundle.institute.id,
        studentId: String(rec.studentId || ''),
        classId: String(rec.classId || ''),
        subject: String(rec.subject || ''),
        assessmentName: String(rec.assessmentName || ''),
        assessmentType: rec.assessmentType || 'midterm',
        term: String(rec.term || 'Term 3'),
        score,
        maxScore,
        percentage: comp.percentage,
        letterGrade: comp.letterGrade,
        gpaPoints: comp.gpaPoints,
        teacherId: String(rec.teacherId || ''),
        remarks: String(rec.remarks || ''),
        gradedAt: String(rec.gradedAt || new Date().toISOString().slice(0, 10)),
      };
      const idx = next.grades.findIndex((g) => g.id === id);
      if (idx >= 0) next.grades[idx] = item;
      else next.grades.unshift(item);
      break;
    }
    case 'UPSERT_BATCH_GRADES': {
      const entries = Array.isArray(p.entries)
        ? (p.entries as Array<Partial<GradeRecord>>)
        : [];
      for (const rec of entries) {
        if (!rec.studentId || !rec.subject || !rec.assessmentName) continue;
        const score = Number(rec.score ?? 0);
        const maxScore = Math.max(1, Number(rec.maxScore ?? 100));
        const comp = computeLetterAndGpa(score, maxScore);
        const id =
          rec.id ||
          `grd-${rec.studentId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const item: GradeRecord = {
          id,
          instituteId: bundle.institute.id,
          studentId: String(rec.studentId),
          classId: String(rec.classId || ''),
          subject: String(rec.subject),
          assessmentName: String(rec.assessmentName),
          assessmentType: rec.assessmentType || 'test',
          term: String(rec.term || 'Term 3'),
          score,
          maxScore,
          percentage: comp.percentage,
          letterGrade: comp.letterGrade,
          gpaPoints: comp.gpaPoints,
          teacherId: String(rec.teacherId || ''),
          remarks: String(rec.remarks || ''),
          gradedAt: String(rec.gradedAt || new Date().toISOString().slice(0, 10)),
        };
        const idx = next.grades.findIndex((g) => g.id === id);
        if (idx >= 0) next.grades[idx] = item;
        else next.grades.unshift(item);
      }
      if (entries.length > 0 && next.classTests) {
        const nowIso = new Date().toISOString();
        const batchPairs = new Set(
          entries
            .filter((e) => e.classId && e.assessmentName)
            .map((e) => `${String(e.classId)}::${String(e.assessmentName).trim().toLowerCase()}`)
        );
        next.classTests = next.classTests.map((t) =>
          batchPairs.has(`${t.classId}::${t.title.trim().toLowerCase()}`)
            ? { ...t, status: 'conducted', updatedAt: nowIso }
            : t
        );
      }
      break;
    }
    case 'DELETE_GRADE': {
      const id = String(p.id || '');
      next.grades = next.grades.filter((g) => g.id !== id);
      break;
    }
    case 'UPSERT_CLASS_TEST': {
      const rec = p as unknown as Partial<ClassTest>;
      if (!rec.classId || !rec.title || !String(rec.title).trim()) break;
      const id = rec.id || `tst-${Date.now()}`;
      const existing = (next.classTests || []).find((t) => t.id === id);
      const cleanSubjects: ClassTestSubject[] = Array.isArray(rec.subjects)
        ? rec.subjects
            .map((s) => ({
              subject: String(s?.subject || '').trim().slice(0, 80),
              maxScore: Math.max(1, Math.min(1000, Number(s?.maxScore ?? 100))),
            }))
            .filter((s) => Boolean(s.subject))
            .slice(0, 30)
        : existing?.subjects || [];
      if (cleanSubjects.length === 0) break;
      const nowIso = new Date().toISOString();
      const title = String(rec.title).trim().slice(0, 120);
      const item = compactRecord({
        id,
        instituteId: bundle.institute.id,
        classId: String(rec.classId),
        title,
        assessmentType: rec.assessmentType || existing?.assessmentType || 'test',
        term: String(rec.term || existing?.term || 'Term 3').slice(0, 40),
        testDate: String(rec.testDate || existing?.testDate || nowIso.slice(0, 10)).slice(0, 16),
        subjects: cleanSubjects,
        passingScore:
          rec.passingScore !== undefined
            ? Math.max(1, Math.min(100, Number(rec.passingScore)))
            : existing?.passingScore,
        status: rec.status === 'conducted' ? 'conducted' : 'scheduled',
        notes:
          rec.notes !== undefined
            ? String(rec.notes).trim().slice(0, 300) || undefined
            : existing?.notes,
        ...(existing?.seenBy ? { seenBy: existing.seenBy } : {}),
        createdBy: rec.createdBy || existing?.createdBy || actorName,
        createdAt: existing?.createdAt || rec.createdAt || nowIso,
        updatedAt: nowIso,
      }) as unknown as ClassTest;
      if (!next.classTests) next.classTests = [];
      const idx = next.classTests.findIndex((t) => t.id === id);
      if (idx >= 0) next.classTests[idx] = item;
      else next.classTests.unshift(item);
      break;
    }
    case 'DELETE_CLASS_TEST': {
      const id = String(p.id || '');
      const existing = (next.classTests || []).find((t) => t.id === id);
      next.classTests = (next.classTests || []).filter((t) => t.id !== id);
      const deleteGrades = p.deleteGrades === true;
      const targetClassId = String(p.classId || existing?.classId || '');
      const targetTitle = String(p.title || existing?.title || '').trim().toLowerCase();
      if (deleteGrades && targetClassId && targetTitle) {
        next.grades = next.grades.filter(
          (g) => !(g.classId === targetClassId && g.assessmentName.trim().toLowerCase() === targetTitle)
        );
      }
      break;
    }
    case 'UPSERT_HOMEWORK': {
      const rec = p as unknown as Partial<HomeworkAssignment>;
      const id = rec.id || `hw-${Date.now()}`;
      const existing = next.homework.find((h) => h.id === id);
      const item: HomeworkAssignment = {
        id,
        instituteId: bundle.institute.id,
        classId: String(rec.classId || ''),
        subject: String(rec.subject || ''),
        title: String(rec.title || ''),
        description: String(rec.description || ''),
        dueDate: String(rec.dueDate || ''),
        teacherId: String(rec.teacherId || ''),
        teacherName: actorName,
        attachmentKey: rec.attachmentKey ? String(rec.attachmentKey) : existing?.attachmentKey,
        attachmentName: rec.attachmentName ? String(rec.attachmentName) : existing?.attachmentName,
        submissions: existing?.submissions || {},
        ...(existing?.seenBy ? { seenBy: existing.seenBy } : {}),
        createdAt: existing?.createdAt || new Date().toISOString().slice(0, 10),
      };
      const idx = next.homework.findIndex((h) => h.id === id);
      if (idx >= 0) next.homework[idx] = item;
      else next.homework.unshift(item);
      break;
    }
    case 'TOGGLE_HOMEWORK_SUBMISSION': {
      const homeworkId = String(p.homeworkId || '');
      const studentId = String(p.studentId || '');
      const status = p.status as 'pending' | 'submitted' | 'reviewed';
      const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim() : undefined;
      next.homework = next.homework.map((h) => {
        if (h.id !== homeworkId) return h;
        const prev = h.submissions[studentId];
        const nextNote = note ?? prev?.note;
        return {
          ...h,
          submissions: {
            ...h.submissions,
            [studentId]: {
              status,
              ...(status === 'submitted'
                ? { submittedAt: new Date().toISOString().slice(0, 10) }
                : prev?.submittedAt && status === 'reviewed'
                ? { submittedAt: prev.submittedAt }
                : {}),
              ...(nextNote ? { note: nextNote } : {}),
            },
          },
        };
      });
      break;
    }
    case 'MARK_HOMEWORK_SEEN': {
      const homeworkId = String(p.homeworkId || '');
      const studentId = String(p.studentId || '');
      const role: 'student' | 'parent' = p.seenByRole === 'parent' ? 'parent' : 'student';
      if (!homeworkId || !studentId) break;
      next.homework = next.homework.map((h) => {
        if (h.id !== homeworkId) return h;
        if (h.seenBy?.[studentId]) return h;
        return {
          ...h,
          seenBy: {
            ...(h.seenBy || {}),
            [studentId]: {
              seenAt: new Date().toISOString(),
              seenByRole: role,
              seenByName: actorName,
            },
          },
        };
      });
      break;
    }
    case 'MARK_CLASS_TEST_SEEN': {
      const testId = String(p.testId || '');
      const studentId = String(p.studentId || '');
      const role: 'student' | 'parent' = p.seenByRole === 'parent' ? 'parent' : 'student';
      if (!testId || !studentId) break;
      next.classTests = (next.classTests || []).map((t) => {
        if (t.id !== testId) return t;
        if (t.seenBy?.[studentId]) return t;
        return {
          ...t,
          seenBy: {
            ...(t.seenBy || {}),
            [studentId]: {
              seenAt: new Date().toISOString(),
              seenByRole: role,
              seenByName: actorName,
            },
          },
        };
      });
      break;
    }
    case 'UPSERT_FEE': {
      const rec = p as unknown as FeeInvoice;
      const id = rec.id || `fee-${Date.now()}`;
      const matchedStu = next.students.find((s) => s.id === rec.studentId);
      const classId = rec.classId || matchedStu?.classId;
      const discount = getFeeDiscount({
        amountDue: rec.amountDue,
        discount: rec.discount ?? 0,
      });
      const netDue = getFeeNetDue({ amountDue: rec.amountDue, discount });
      const amountPaid = Math.max(0, Math.min(netDue, Math.round(Number(rec.amountPaid) || 0)));
      const familyKey = rec.familyKey || getCanonicalPhoneKey(matchedStu?.guardianPhone) || undefined;
      const isWaived = Boolean(rec.waived) || (rec.amountDue <= 0 && amountPaid <= 0);
      const item: FeeInvoice = {
        ...rec,
        id,
        ...(classId ? { classId } : {}),
        ...(familyKey ? { familyKey } : {}),
        discount,
        amountPaid,
        status: computeFeeStatus({ ...rec, discount, amountPaid }),
        waived: isWaived ? true : undefined,
      };
      const idx = next.fees.findIndex((f) => f.id === id);
      if (idx >= 0) next.fees[idx] = item;
      else next.fees.unshift(item);
      break;
    }
    case 'REVOKE_FEE': {
      const invoiceId = String(p.id || '');
      if (!invoiceId) break;
      const mode = p.mode === 'revoke_payment' ? 'revoke_payment' : 'waive';
      const reason = typeof p.reason === 'string' ? p.reason : undefined;
      next.fees = next.fees.map((f) =>
        f.id === invoiceId ? applyFeeRevocation(f, { mode, reason }) : f
      );
      break;
    }
    case 'DELETE_FEE': {
      const invoiceId = String(p.id || '');
      if (!invoiceId) break;
      next.fees = next.fees.filter((f) => f.id !== invoiceId);
      break;
    }
    case 'RECORD_FEE_PAYMENT': {
      const invoiceId = String(p.invoiceId || '');
      const paymentAmount = Math.max(0, Math.round(Number(p.paymentAmount || 0)));
      const paymentMethod = String(p.paymentMethod || 'Bank Transfer');
      const paidBy = String(p.paidBy || '').trim();
      const paymentNote = String(p.paymentNote || '').trim();
      const paidAt = String(p.paidAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const hasTotalDueOverride =
        p.totalAmount !== undefined && Number.isFinite(Number(p.totalAmount)) && Number(p.totalAmount) >= 0;
      const hasDiscountOverride =
        p.discount !== undefined && Number.isFinite(Number(p.discount)) && Number(p.discount) >= 0;
      next.fees = next.fees.map((f) => {
        if (f.id !== invoiceId) return f;
        const amountDue = hasTotalDueOverride ? Math.round(Number(p.totalAmount)) : f.amountDue;
        const discount = hasDiscountOverride
          ? getFeeDiscount({ amountDue, discount: Number(p.discount) })
          : getFeeDiscount({ amountDue, discount: f.discount ?? 0 });
        const netDue = getFeeNetDue({ amountDue, discount });
        const paid = Math.min(netDue, Math.max(0, Math.round(f.amountPaid) + paymentAmount));
        return {
          ...f,
          amountDue,
          discount,
          amountPaid: paid,
          status: computeFeeStatus({ ...f, amountDue, discount, amountPaid: paid }),
          ...(netDue > 0 ? { waived: undefined, waivedReason: undefined } : {}),
          ...(paymentAmount > 0
            ? {
                paymentMethod,
                paidAt,
                receiptNo: f.receiptNo || `RCP-${Date.now().toString().slice(-5)}`,
                recordedBy: actorName || f.recordedBy,
                ...(paidBy ? { paidBy } : {}),
              }
            : {}),
          ...(paymentNote ? { paymentNote } : {}),
        };
      });
      break;
    }
    case 'GENERATE_MONTHLY_FEES': {
      const month = /^\d{4}-\d{2}$/.test(String(p.month || ''))
        ? String(p.month)
        : new Date().toISOString().slice(0, 7);
      const dueDate =
        typeof p.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.dueDate)
          ? p.dueDate
          : undefined;
      const newInvoices = planMonthlyFeeInvoices({
        instituteId: bundle.institute.id,
        students: next.students,
        existingFees: next.fees,
        month,
        dueDate,
      });
      if (newInvoices.length > 0) {
        next.fees = [...newInvoices, ...next.fees];
      }
      break;
    }
    case 'ISSUE_FAMILY_FEES': {
      const familyKey = getCanonicalPhoneKey(String(p.familyKey || p.guardianPhone || ''));
      if (!familyKey) break;
      const month = /^\d{4}-\d{2}$/.test(String(p.month || ''))
        ? String(p.month)
        : new Date().toISOString().slice(0, 7);
      const dueDate =
        typeof p.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.dueDate)
          ? p.dueDate
          : undefined;
      const siblings = next.students.filter(
        (s) => s.status !== 'inactive' && getCanonicalPhoneKey(s.guardianPhone) === familyKey
      );
      const newInvoices = planMonthlyFeeInvoices({
        instituteId: bundle.institute.id,
        students: siblings,
        existingFees: next.fees,
        month,
        dueDate,
      });
      if (newInvoices.length > 0) {
        next.fees = [...newInvoices, ...next.fees];
      }
      break;
    }
    case 'RECORD_FAMILY_FEE_PAYMENT': {
      const familyKey = getCanonicalPhoneKey(String(p.familyKey || p.guardianPhone || ''));
      if (!familyKey) break;
      const paymentAmount = Math.max(0, Math.round(Number(p.paymentAmount || 0)));
      const discount = Math.max(0, Math.round(Number(p.discount || 0)));
      const paymentMethod = String(p.paymentMethod || 'Bank Transfer');
      const paidBy = String(p.paidBy || '').trim();
      const paymentNote = String(p.paymentNote || '').trim();
      const paidAt = String(p.paidAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
      const siblingIds = new Set(
        next.students
          .filter((s) => getCanonicalPhoneKey(s.guardianPhone) === familyKey)
          .map((s) => s.id)
      );
      const updates = allocateFamilyPayment({
        invoices: next.fees.filter((f) => siblingIds.has(f.studentId)),
        totalPayment: paymentAmount,
        totalDiscount: discount,
        todayIso: paidAt,
      });
      const updateMap = new Map(updates.map((u) => [u.invoiceId, u]));
      const familyReceiptNo = `FAM-${Date.now().toString().slice(-6)}`;
      next.fees = next.fees.map((f) => {
        const u = updateMap.get(f.id);
        if (!u) return f;
        return {
          ...f,
          discount: u.nextDiscount,
          amountPaid: u.nextAmountPaid,
          status: u.nextStatus,
          familyKey,
          ...(u.addedPayment > 0
            ? {
                paymentMethod,
                paidAt,
                receiptNo: f.receiptNo || familyReceiptNo,
                recordedBy: actorName || f.recordedBy,
                ...(paidBy ? { paidBy } : {}),
              }
            : {}),
          ...(paymentNote ? { paymentNote } : {}),
        };
      });
      break;
    }
    case 'UPSERT_PAYROLL': {
      const rec = p as unknown as PayrollRecord;
      const id = rec.id || `pay-${rec.teacherId}-${rec.month}`;
      const idx = next.payroll.findIndex((r) => r.id === id);
      if (idx >= 0) next.payroll[idx] = { ...rec, id };
      else next.payroll.unshift({ ...rec, id });
      break;
    }
    case 'UPSERT_TEACHER_ATTENDANCE': {
      const rec = p as unknown as TeacherAttendanceRecord;
      const idx = next.teacherAttendance.findIndex(
        (t) => t.teacherId === rec.teacherId && t.date === rec.date
      );
      const prev = idx >= 0 ? next.teacherAttendance[idx] : undefined;
      const item: TeacherAttendanceRecord = {
        ...prev,
        ...rec,
        id: prev?.id || rec.id || `tatt-${rec.teacherId}-${rec.date}`,
        markedBy: rec.markedBy || actorName,
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) next.teacherAttendance[idx] = item;
      else next.teacherAttendance.unshift(item);
      break;
    }
    case 'UPSERT_CALENDAR_EVENT': {
      const rec = p as unknown as CalendarEvent;
      const id = rec.id || `evt-${Date.now()}`;
      const idx = next.calendarEvents.findIndex((e) => e.id === id);
      if (idx >= 0) next.calendarEvents[idx] = { ...rec, id };
      else next.calendarEvents.push({ ...rec, id });
      break;
    }
    case 'DELETE_CALENDAR_EVENT': {
      const id = String(p.id || '');
      next.calendarEvents = next.calendarEvents.filter((e) => e.id !== id);
      break;
    }
    case 'CREATE_ANNOUNCEMENT': {
      const rec = p as unknown as Announcement;
      next.announcements.unshift({
        ...rec,
        id: rec.id || `ann-${Date.now()}`,
        authorName: actorName,
        createdAt: new Date().toISOString(),
      });
      break;
    }
    case 'UPSERT_CLASS': {
      const rec = p as unknown as Partial<InstituteBundle['classes'][number]> & {
        linkSubjectIds?: string[];
        syncLinkedSubjects?: boolean;
      };
      const id = rec.id || `cls-${Date.now()}`;
      const existing = next.classes.find((c) => c.id === id);
      const gradeLevel = String(rec.gradeLevel || existing?.gradeLevel || 'Grade 10');
      const section = String(rec.section || existing?.section || 'A');
      const linkedIds = Array.isArray(rec.linkSubjectIds)
        ? Array.from(new Set(rec.linkSubjectIds.map((s) => String(s).trim()).filter(Boolean)))
        : null;
      const syncLinks = rec.syncLinkedSubjects === true && linkedIds !== null;

      if (syncLinks && linkedIds) {
        next.subjects = next.subjects.map((sub) => {
          if (linkedIds.includes(sub.id)) {
            return sub.classIds.includes(id) ? sub : { ...sub, classIds: [...sub.classIds, id] };
          }
          return sub.classIds.includes(id)
            ? { ...sub, classIds: sub.classIds.filter((cid) => cid !== id) }
            : sub;
        });
      } else if (linkedIds && linkedIds.length > 0) {
        next.subjects = next.subjects.map((sub) =>
          linkedIds.includes(sub.id)
            ? {
                ...sub,
                classIds: sub.classIds.includes(id) ? sub.classIds : [...sub.classIds, id],
              }
            : sub
        );
      }

      const activeLinkedNames = syncLinks
        ? next.subjects
            .filter((sub) => sub.status === 'active' && sub.classIds.includes(id))
            .map((sub) => sub.name)
        : linkedIds
        ? next.subjects
            .filter((sub) => sub.status === 'active' && linkedIds.includes(sub.id))
            .map((sub) => sub.name)
        : [];
      const baseSubjects = syncLinks
        ? (Array.isArray(rec.subjects) ? rec.subjects : existing?.subjects || []).filter(
            (sName) =>
              !next.subjects.some(
                (sub) =>
                  sub.name.trim().toLowerCase() === String(sName).trim().toLowerCase() &&
                  !sub.classIds.includes(id)
              )
          )
        : Array.isArray(rec.subjects)
        ? rec.subjects
        : existing?.subjects || [];
      const dedupedSubjects: string[] = [];
      const seenSubjectKeys = new Set<string>();
      for (const rawSub of [
        ...baseSubjects.map((s) => String(s).trim()).filter(Boolean),
        ...activeLinkedNames.map((s) => String(s).trim()).filter(Boolean),
      ]) {
        const key = rawSub.toLowerCase();
        if (seenSubjectKeys.has(key)) continue;
        seenSubjectKeys.add(key);
        dedupedSubjects.push(rawSub);
      }
      const rawDefaultFee =
        rec.defaultFee !== undefined ? Number(rec.defaultFee) : existing?.defaultFee;
      const defaultFee =
        rawDefaultFee !== undefined && Number.isFinite(rawDefaultFee) && rawDefaultFee > 0
          ? Math.round(rawDefaultFee)
          : undefined;
      const item = {
        id,
        instituteId: bundle.institute.id,
        name: String(rec.name || `${gradeLevel} - ${section}`),
        gradeLevel,
        section,
        classTeacherId: String(rec.classTeacherId ?? existing?.classTeacherId ?? ''),
        room: String(rec.room ?? existing?.room ?? ''),
        subjects: dedupedSubjects,
        ...(defaultFee ? { defaultFee } : {}),
        academicYear: String(rec.academicYear || existing?.academicYear || bundle.institute.academicYear || `${new Date().getFullYear()}–${new Date().getFullYear() + 1}`),
      };
      const idx = next.classes.findIndex((c) => c.id === id);
      if (idx >= 0) next.classes[idx] = item;
      else next.classes.push(item);
      if (Array.isArray(next.institute.classCatalog)) {
        next.institute = {
          ...next.institute,
          classCatalog: normalizeClassCatalog([...next.institute.classCatalog, item.gradeLevel]),
        };
      }
      break;
    }
    case 'DELETE_CLASS': {
      const id = String(p.id || '');
      next.classes = next.classes.filter((c) => c.id !== id);
      next.timetable = next.timetable.filter((t) => t.classId !== id);
      if (next.classTests) {
        next.classTests = next.classTests.filter((t) => t.classId !== id);
      }
      next.subjects = next.subjects.map((sub) => ({
        ...sub,
        classIds: sub.classIds.filter((cid) => cid !== id),
      }));
      break;
    }
    case 'UPSERT_SUBJECT': {
      const rec = p as unknown as Partial<SubjectRecord>;
      if (!rec.name || !String(rec.name).trim()) break;
      const id = rec.id || `sub-${Date.now()}`;
      const existing = next.subjects.find((s) => s.id === id);
      const name = String(rec.name).trim();
      const rawGradeLevel =
        rec.gradeLevel !== undefined ? rec.gradeLevel : existing?.gradeLevel;
      const gradeLevel =
        typeof rawGradeLevel === 'string' && rawGradeLevel.trim()
          ? rawGradeLevel.trim().slice(0, 40)
          : undefined;
      const item: SubjectRecord = {
        id,
        instituteId: bundle.institute.id,
        code: String(
          rec.code ||
            existing?.code ||
            `${name.replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'SUB'}-${Math.floor(100 + Math.random() * 900)}`
        ).toUpperCase(),
        name,
        ...(gradeLevel ? { gradeLevel } : {}),
        department: String(rec.department ?? existing?.department ?? 'Academic Core'),
        description: String(rec.description ?? existing?.description ?? ''),
        credits: Math.max(0, Number(rec.credits ?? existing?.credits ?? 3)),
        weeklyPeriods: Math.max(1, Number(rec.weeklyPeriods ?? existing?.weeklyPeriods ?? 4)),
        passingScore: Math.max(1, Math.min(100, Number(rec.passingScore ?? existing?.passingScore ?? 60))),
        maxScore: Math.max(1, Number(rec.maxScore ?? existing?.maxScore ?? 100)),
        teacherIds: Array.isArray(rec.teacherIds)
          ? rec.teacherIds.map(String)
          : existing?.teacherIds || [],
        classIds: Array.isArray(rec.classIds)
          ? rec.classIds.map(String)
          : existing?.classIds || [],
        status: rec.status === 'archived' ? 'archived' : 'active',
        createdAt: existing?.createdAt || new Date().toISOString().slice(0, 10),
      };
      const idx = next.subjects.findIndex((s) => s.id === id);
      if (idx >= 0) next.subjects[idx] = item;
      else next.subjects.push(item);

      const prevName = existing?.name;
      next.classes = next.classes.map((cls) => {
        let subList = [...cls.subjects];
        if (prevName && prevName !== item.name) {
          subList = subList.filter((s) => s !== prevName);
        }
        if (item.status === 'active' && item.classIds.includes(cls.id)) {
          if (!subList.includes(item.name)) subList.push(item.name);
        } else if (existing && existing.classIds.includes(cls.id)) {
          subList = subList.filter((s) => s !== item.name);
        }
        return { ...cls, subjects: subList };
      });
      next.teachers = next.teachers.map((tch) => {
        let subList = [...tch.subjects];
        if (prevName && prevName !== item.name) {
          subList = subList.filter((s) => s !== prevName);
        }
        if (item.status === 'active' && item.teacherIds.includes(tch.id)) {
          if (!subList.includes(item.name)) subList.push(item.name);
        } else if (existing && existing.teacherIds.includes(tch.id)) {
          subList = subList.filter((s) => s !== item.name);
        }
        return { ...tch, subjects: subList };
      });
      break;
    }
    case 'DELETE_SUBJECT': {
      const id = String(p.id || '');
      const target = next.subjects.find((s) => s.id === id);
      next.subjects = next.subjects.filter((s) => s.id !== id);
      if (target) {
        next.classes = next.classes.map((cls) => ({
          ...cls,
          subjects: cls.subjects.filter((s) => s !== target.name),
        }));
        next.teachers = next.teachers.map((tch) => ({
          ...tch,
          subjects: tch.subjects.filter((s) => s !== target.name),
        }));
      }
      break;
    }
    case 'UPSERT_TEACHER': {
      const rec = p as unknown as Partial<InstituteBundle['teachers'][number]> & {
        classTeacherSectionIds?: string[];
      };
      const id = rec.id || `tch-${Date.now()}`;
      const existing = next.teachers.find((t) => t.id === id);
      const item = {
        id,
        instituteId: bundle.institute.id,
        employeeNo: String(rec.employeeNo || existing?.employeeNo || `FAC-${Date.now().toString().slice(-4)}`),
        fullName: String(rec.fullName || existing?.fullName || 'Teacher'),
        email: String(rec.email ?? existing?.email ?? ''),
        phone: String(rec.phone ?? existing?.phone ?? ''),
        department: String(rec.department ?? existing?.department ?? 'Academic Faculty'),
        subjects: Array.isArray(rec.subjects)
          ? normalizeSubjectList(rec.subjects.map(String))
          : existing?.subjects || [],
        avatarUrl:
          rec.avatarUrl !== undefined ? sanitizeSafeMediaUrl(rec.avatarUrl) : existing?.avatarUrl,
        baseSalary: Number(rec.baseSalary ?? existing?.baseSalary ?? 50000),
        allowances: Number(rec.allowances ?? existing?.allowances ?? 0),
        deductions: Number(rec.deductions ?? existing?.deductions ?? 0),
        loginEnabled:
          typeof rec.loginEnabled === 'boolean'
            ? rec.loginEnabled
            : existing?.loginEnabled ?? false,
        status: (rec.status === 'on_leave' ? 'on_leave' : 'active') as 'active' | 'on_leave',
      };
      const idx = next.teachers.findIndex((t) => t.id === id);
      if (idx >= 0) next.teachers[idx] = item;
      else next.teachers.push(item);

      if (Array.isArray(rec.classTeacherSectionIds)) {
        const assignedIds = new Set(rec.classTeacherSectionIds.map((cid) => String(cid)));
        let classesChanged = false;
        const updatedClasses = next.classes.map((cls) => {
          if (assignedIds.has(cls.id)) {
            if (cls.classTeacherId === id) return cls;
            classesChanged = true;
            return { ...cls, classTeacherId: id };
          }
          if (cls.classTeacherId === id) {
            classesChanged = true;
            return { ...cls, classTeacherId: '' };
          }
          return cls;
        });
        if (classesChanged) {
          next.classes = updatedClasses;
        }
      }
      break;
    }
    case 'DELETE_TEACHER': {
      const id = String(p.id || '');
      next.teachers = next.teachers.filter((t) => t.id !== id);
      next.classes = next.classes.map((c) =>
        c.classTeacherId === id ? { ...c, classTeacherId: '' } : c
      );
      next.timetable = next.timetable.map((t) =>
        t.teacherId === id ? { ...t, teacherId: undefined } : t
      );
      next.subjects = next.subjects.map((sub) => ({
        ...sub,
        teacherIds: sub.teacherIds.filter((tid) => tid !== id),
      }));
      break;
    }
    case 'UPSERT_STUDENT': {
      const rec = p as unknown as StudentRecord;
      const id = rec.id || `stu-${Date.now()}`;
      const idx = next.students.findIndex((s) => s.id === id);
      const prev = idx >= 0 ? next.students[idx] : undefined;
      const targetClassId = String(rec.classId || prev?.classId || '');
      const requestedRoll = String(rec.rollNo ?? '').trim();
      const rollValidation = validateSectionRollNo({
        students: next.students,
        classId: targetClassId,
        targetRollNo: requestedRoll,
        excludeStudentId: prev ? id : undefined,
      });
      if (!rollValidation.valid) {
        throw new Error(rollValidation.error || 'Invalid roll number for this section.');
      }
      const resolvedRollNo = rollValidation.normalizedRollNo;
      const rollShifts = computeRollNoShifts({
        students: next.students,
        classId: targetClassId,
        targetRollNo: resolvedRollNo,
        excludeStudentId: prev ? id : undefined,
      });
      if (rollShifts.length > 0) {
        const shiftMap = new Map(rollShifts.map((item) => [item.studentId, item.nextRollNo]));
        next.students = next.students.map((s) => {
          const shifted = shiftMap.get(s.id);
          return shifted ? { ...s, rollNo: shifted } : s;
        });
      }
      const nextPhotoUrl =
        rec.photoUrl !== undefined ? sanitizeSafeMediaUrl(rec.photoUrl) : undefined;
      const nextPhotoKey =
        rec.photoKey !== undefined ? String(rec.photoKey).trim() || undefined : undefined;
      const nextMonthlyFee =
        rec.monthlyFee !== undefined
          ? Number.isFinite(Number(rec.monthlyFee)) && Number(rec.monthlyFee) > 0
            ? Math.round(Number(rec.monthlyFee))
            : undefined
          : undefined;
      const resolvedGuardianRelation = normalizeGuardianRelation(
        rec.guardianRelation ?? prev?.guardianRelation
      );
      const resolvedAdmissionNo = resolveStudentAdmissionNo({
        requestedAdmissionNo: rec.admissionNo,
        existingAdmissionNo: prev?.admissionNo,
        students: next.students,
        excludeStudentId: prev ? id : undefined,
      });
      const nextSectionHistory =
        prev && prev.classId !== targetClassId
          ? appendStudentSectionHistory({
              existingHistory: rec.sectionHistory ?? prev.sectionHistory,
              previousClassId: prev.classId,
              nextClassId: targetClassId,
              transferDate: new Date().toISOString().slice(0, 10),
            })
          : rec.sectionHistory ?? prev?.sectionHistory;
      if (prev) {
        next.students[idx] = {
          ...prev,
          ...rec,
          admissionNo: resolvedAdmissionNo,
          guardianRelation: resolvedGuardianRelation,
          classId: targetClassId,
          rollNo: resolvedRollNo,
          photoUrl: rec.photoUrl !== undefined ? nextPhotoUrl : prev.photoUrl,
          photoKey: rec.photoKey !== undefined ? nextPhotoKey : prev.photoKey,
          monthlyFee: rec.monthlyFee !== undefined ? nextMonthlyFee : prev.monthlyFee,
          sectionHistory: nextSectionHistory,
          loginEnabled:
            typeof rec.loginEnabled === 'boolean'
              ? rec.loginEnabled
              : prev.loginEnabled ?? false,
          parentLoginEnabled:
            typeof rec.parentLoginEnabled === 'boolean'
              ? rec.parentLoginEnabled
              : prev.parentLoginEnabled ?? false,
          bloodGroup: rec.bloodGroup || prev.bloodGroup || 'Not Set',
          id,
        };
      } else {
        next.students.push({
          ...rec,
          admissionNo: resolvedAdmissionNo,
          guardianRelation: resolvedGuardianRelation,
          classId: targetClassId,
          rollNo: resolvedRollNo,
          photoUrl: nextPhotoUrl,
          photoKey: nextPhotoKey,
          monthlyFee: nextMonthlyFee,
          loginEnabled: rec.loginEnabled === true,
          parentLoginEnabled: rec.parentLoginEnabled === true,
          instituteId: bundle.institute.id,
          bloodGroup: rec.bloodGroup || 'Not Set',
          id,
        });
      }
      const savedStu = next.students.find((s) => s.id === id);
      if (savedStu && savedStu.status !== 'inactive' && savedStu.monthlyFee && savedStu.monthlyFee > 0) {
        const currentMonth = new Date().toISOString().slice(0, 7);
        const safeId = `fee-m-${savedStu.id.replace(/[^a-zA-Z0-9_-]/g, '_')}-${currentMonth}`;
        if (!next.fees.some((f) => f.studentId === savedStu.id && (f.month === currentMonth || f.id === safeId))) {
          const autoInv = buildMonthlyFeeForStudent({
            instituteId: bundle.institute.id,
            student: savedStu,
            month: currentMonth,
          });
          if (autoInv) next.fees = [autoInv, ...next.fees];
        }
      }
      break;
    }
    case 'DELETE_STUDENT': {
      const id = String(p.id || '');
      next.students = next.students.filter((s) => s.id !== id);
      next.leaveRequests = next.leaveRequests.filter((l) => l.studentId !== id);
      break;
    }
    case 'UPDATE_INSTITUTE': {
      const patch = p as Partial<Institute>;
      const safePatchLogoUrl =
        patch.logoUrl !== undefined
          ? patch.logoUrl.trim() === ''
            ? ''
            : sanitizeSafeMediaUrl(patch.logoUrl)
          : undefined;
      next.institute = {
        ...next.institute,
        ...patch,
        ...(patch.logoUrl !== undefined
          ? { logoUrl: safePatchLogoUrl !== undefined ? safePatchLogoUrl : next.institute.logoUrl }
          : {}),
        ...(patch.logoKey !== undefined ? { logoKey: patch.logoKey.trim() } : {}),
        ...(Array.isArray(patch.classCatalog)
          ? { classCatalog: normalizeClassCatalog(patch.classCatalog) }
          : {}),
        ...(patch.classDefaultFees !== undefined
          ? { classDefaultFees: normalizeClassDefaultFees(patch.classDefaultFees) }
          : {}),
        ...(patch.portalLoginAccess !== undefined
          ? {
              portalLoginAccess: normalizePortalLoginAccess(
                patch.portalLoginAccess,
                next.institute.portalLoginAccess
              ),
            }
          : {}),
      };
      break;
    }
  }

  return next;
}
