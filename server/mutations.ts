import type {
  AdminAccountSummary,
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  ClassSection,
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
  TeacherProfile,
  TimetableSlot,
} from '../src/types/school.ts';
import { appendStudentSectionHistory } from '../src/utils/attendanceShards.ts';
import { compactRecord, sanitizeSafeMediaUrl } from '../src/utils/compact.ts';
import { computeLetterAndGpa } from '../src/utils/grading.ts';
import { computeRollNoShifts, validateSectionRollNo } from '../src/utils/rollNo.ts';
import { normalizeSubjectList } from '../src/utils/sectionSubjects.ts';
import { normalizeClassDefaultFees } from '../src/utils/studentFee.ts';
import { normalizePortalLoginAccess } from '../src/utils/portalAccess.ts';
import {
  getGuardianRelationLabel,
  normalizeGuardianRelation,
  resolveStudentAdmissionNo,
} from '../src/utils/studentIdentity.ts';
import {
  getTeacherAssignedClassIds,
  getTeacherInchargeClassIds,
} from '../src/utils/teacherScope.ts';
import { buildCredentialStatuses } from './accountSync.ts';
import type { InstituteDataBucket, PersistedStore, StoredUser } from './seedData.ts';
import { applyApprovedLeaveToAttendance } from '../src/utils/leaveAttendance.ts';
import { getCanonicalPhoneKey, phonesMatch } from '../src/utils/credentials.ts';
import { canAddNewStudents } from '../src/utils/billing.ts';
import { isKeyOwnedByInstitute } from './r2Client.ts';
import {
  allocateFamilyPayment,
  applyFeeRevocation,
  buildMonthlyFeeForStudent,
  computeFeeStatus,
  getFeeDiscount,
  getFeeNetDue,
  planMonthlyFeeInvoices,
} from '../src/utils/familyFees.ts';

const VALID_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SAFE_ENTITY_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function assertSafeEntityId(rawId: unknown, label = 'record ID'): string {
  const value = String(rawId ?? '').trim();
  if (!SAFE_ENTITY_ID_RE.test(value)) {
    throw new Error(`Invalid ${label}`);
  }
  return value;
}

function resolveMutationEntityId(rawId: unknown, fallbackPrefix: string): string {
  if (rawId !== undefined && rawId !== null && String(rawId).trim() !== '') {
    return assertSafeEntityId(rawId, 'record ID');
  }
  return `${fallbackPrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

function assertOwnedR2Key(rawKey: unknown, instituteId: string, label: string): string | undefined {
  const key = String(rawKey ?? '').trim();
  if (!key) return undefined;
  if (!isKeyOwnedByInstitute(key, instituteId)) {
    throw new Error(`Invalid ${label} storage key`);
  }
  return key;
}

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

export function toSessionUser(u: StoredUser): SessionUser {
  return {
    id: u.id,
    instituteId: u.instituteId,
    displayName: u.displayName,
    title: u.title,
    email: u.email,
    phone: u.phone,
    role: u.role,
    linkedStudentIds: u.linkedStudentIds,
    teacherId: u.teacherId,
    studentId: u.studentId,
    avatarUrl: u.avatarUrl,
    mustChangePassword: Boolean(u.mustChangePassword),
  };
}

export function buildRoleScopedBundle(
  bucket: InstituteDataBucket,
  user: StoredUser,
  r2Configured: boolean,
  store?: PersistedStore,
  syncVersion?: string
): InstituteBundle {
  const now = new Date().toISOString();
  const allTimetable = bucket.timetable || [];
  const allLeaves = bucket.leaveRequests || [];

  if (user.role === 'admin' || user.role === 'teacher') {
    const admins: AdminAccountSummary[] | undefined =
      user.role === 'admin' && store
        ? store.users
            .filter((u) => u.instituteId === bucket.institute.id && u.role === 'admin')
            .map((u) => ({
              id: u.id,
              instituteId: u.instituteId,
              displayName: u.displayName,
              title: u.title || 'Administrator',
              email: u.email,
              phone: u.phone,
              mustChangePassword: Boolean(u.mustChangePassword),
              createdAt: u.createdAt,
            }))
        : undefined;

    const credentialStatuses =
      user.role === 'admin' && store ? buildCredentialStatuses(store, bucket) : undefined;

    const scopedLeaves =
      user.role === 'admin'
        ? allLeaves
        : allLeaves.filter(
            (l) => l.requesterRole !== 'teacher' || l.teacherId === user.teacherId
          );

    const isAdmin = user.role === 'admin';
    const inchargeClassIds = !isAdmin
      ? new Set(getTeacherInchargeClassIds(user.teacherId, bucket.classes))
      : null;
    const assignedClassIds = !isAdmin
      ? new Set(
          getTeacherAssignedClassIds({
            teacherId: user.teacherId,
            classes: bucket.classes,
            timetable: allTimetable,
            subjects: bucket.subjects || [],
          })
        )
      : null;
    // Subject/other teachers without any class assignments can still view rosters read-only
    // so they can create homework, tests, and grades across classes.
    const canViewAllStudentsForGrading =
      !isAdmin && inchargeClassIds !== null && assignedClassIds !== null && inchargeClassIds.size === 0 && assignedClassIds.size === 0;
    const scopedStudents =
      isAdmin || !assignedClassIds || canViewAllStudentsForGrading
        ? bucket.students
        : bucket.students.filter((s) => assignedClassIds.has(s.classId));
    const scopedStudentIds = new Set(scopedStudents.map((s) => s.id));
    const studentClassById =
      !isAdmin && inchargeClassIds && inchargeClassIds.size > 0
        ? new Map(bucket.students.map((s) => [s.id, s.classId]))
        : null;
    const scopedFees =
      isAdmin || !inchargeClassIds
        ? bucket.fees
        : inchargeClassIds.size === 0
        ? []
        : bucket.fees.filter((f) => {
            if (f.classId && inchargeClassIds.has(f.classId)) return true;
            const studentClassId = studentClassById?.get(f.studentId);
            return Boolean(studentClassId && inchargeClassIds.has(studentClassId));
          });

    return {
      institute: bucket.institute,
      classes: bucket.classes,
      subjects: bucket.subjects || [],
      timetable: allTimetable,
      students: scopedStudents,
      attendance: isAdmin
        ? bucket.attendance
        : inchargeClassIds && inchargeClassIds.size > 0
        ? bucket.attendance.filter((a) => inchargeClassIds.has(a.classId))
        : [],
      leaveRequests: scopedLeaves,
      grades: isAdmin
        ? bucket.grades
        : bucket.grades.filter((g) => scopedStudentIds.has(g.studentId)),
      classTests: (bucket.classTests || []).filter(
        (t) => isAdmin || canViewAllStudentsForGrading || !assignedClassIds || assignedClassIds.has(t.classId)
      ),
      homework: bucket.homework,
      fees: scopedFees,
      teachers: bucket.teachers,
      payroll: isAdmin ? bucket.payroll : [],
      teacherAttendance: isAdmin
        ? bucket.teacherAttendance
        : bucket.teacherAttendance.filter((t) => t.teacherId === user.teacherId),
      calendarEvents: bucket.calendarEvents,
      announcements: bucket.announcements.filter(
        (a) => a.targetRole === 'all' || a.targetRole === user.role
      ),
      ...(admins ? { admins } : {}),
      ...(credentialStatuses ? { credentialStatuses } : {}),
      r2Configured,
      lastSyncedAt: now,
      ...(syncVersion ? { syncVersion } : {}),
      ...(Array.isArray(bucket.processedMutationIds) && bucket.processedMutationIds.length > 0
        ? { processedMutationIds: bucket.processedMutationIds.slice(-64) }
        : {}),
    };
  }

  const allowedIds = new Set(
    user.role === 'student' && user.studentId ? [user.studentId] : user.linkedStudentIds
  );
  if (user.role === 'parent' && user.phone) {
    for (const s of bucket.students) {
      if (s.guardianPhone && phonesMatch(user.phone, s.guardianPhone)) {
        allowedIds.add(s.id);
      }
    }
  }
  const myStudents = bucket.students.filter((s) => allowedIds.has(s.id));
  const myClassIds = new Set(myStudents.map((s) => s.classId));
  const allSubjects = bucket.subjects || [];
  const scopedSubjects = allSubjects.filter(
    (sub) =>
      sub.status === 'active' &&
      (sub.classIds.length === 0 || sub.classIds.some((cid) => myClassIds.has(cid)))
  );

  return {
    institute: bucket.institute,
    classes: bucket.classes.filter((c) => myClassIds.has(c.id)),
    subjects: scopedSubjects,
    timetable: allTimetable.filter((t) => myClassIds.has(t.classId)),
    students: myStudents,
    attendance: bucket.attendance.filter((a) => allowedIds.has(a.studentId)),
    leaveRequests: allLeaves.filter((l) => Boolean(l.studentId && allowedIds.has(l.studentId))),
    grades: bucket.grades.filter((g) => allowedIds.has(g.studentId)),
    classTests: (bucket.classTests || [])
      .filter((t) => myClassIds.has(t.classId))
      .map((t) => {
        if (!t.seenBy) return t;
        const scopedSeen: NonNullable<ClassTest['seenBy']> = {};
        for (const [sid, receipt] of Object.entries(t.seenBy)) {
          if (allowedIds.has(sid)) scopedSeen[sid] = receipt;
        }
        return { ...t, seenBy: scopedSeen };
      }),
    homework: bucket.homework
      .filter((h) => myClassIds.has(h.classId))
      .map((h) => {
        if (!h.seenBy) return h;
        const scopedSeen: NonNullable<HomeworkAssignment['seenBy']> = {};
        for (const [sid, receipt] of Object.entries(h.seenBy)) {
          if (allowedIds.has(sid)) scopedSeen[sid] = receipt;
        }
        return { ...h, seenBy: scopedSeen };
      }),
    fees: bucket.fees.filter((f) => allowedIds.has(f.studentId)),
    teachers: bucket.teachers,
    payroll: [],
    teacherAttendance: [],
    calendarEvents: bucket.calendarEvents.filter(
      (e) => e.audience === 'all' || e.audience === (user.role === 'parent' ? 'parents' : 'students')
    ),
    announcements: bucket.announcements.filter(
      (a) => a.targetRole === 'all' || a.targetRole === user.role
    ),
    r2Configured,
    lastSyncedAt: now,
    ...(syncVersion ? { syncVersion } : {}),
    ...(Array.isArray(bucket.processedMutationIds) && bucket.processedMutationIds.length > 0
      ? { processedMutationIds: bucket.processedMutationIds.slice(-64) }
      : {}),
  };
}

export function applyInstituteMutation(
  bucket: InstituteDataBucket,
  user: StoredUser,
  m: PendingSyncMutation
): void {
  const payload = (m.payload || {}) as Record<string, unknown>;
  if (!Array.isArray(bucket.timetable)) bucket.timetable = [];
  if (!Array.isArray(bucket.leaveRequests)) bucket.leaveRequests = [];
  if (!Array.isArray(bucket.subjects)) bucket.subjects = [];
  if (!Array.isArray(bucket.classTests)) bucket.classTests = [];

  if (m.type === 'TOGGLE_HOMEWORK_SUBMISSION') {
    const homeworkId = String(payload.homeworkId || '');
    const studentId = String(payload.studentId || '');
    const status = payload.status as 'pending' | 'submitted' | 'reviewed';
    if (!homeworkId || !studentId) {
      throw new Error('Homework ID and student ID are required');
    }
    const targetStudent = bucket.students.find((s) => s.id === studentId);
    if (!targetStudent) {
      throw new Error('Student record not found');
    }
    if (user.role === 'student' && user.studentId !== studentId) {
      throw new Error('Students can only update their own homework submissions');
    }
    if (user.role === 'parent') {
      const linked =
        user.linkedStudentIds.includes(studentId) ||
        Boolean(user.phone && targetStudent.guardianPhone && phonesMatch(user.phone, targetStudent.guardianPhone));
      if (!linked) {
        throw new Error('Parents can only view or update linked children');
      }
    }
    if (status === 'reviewed' && user.role !== 'admin' && user.role !== 'teacher') {
      throw new Error('Only teachers or administrators can mark homework reviewed');
    }
    const hw = bucket.homework.find((h) => h.id === homeworkId);
    if (!hw) {
      throw new Error('Homework assignment not found');
    }
    if (targetStudent.classId !== hw.classId) {
      throw new Error('Student does not belong to this homework class section');
    }
    if (status === 'pending' || status === 'submitted' || status === 'reviewed') {
      const prev = hw.submissions[studentId];
      const nextNote =
        typeof payload.note === 'string' ? payload.note.trim().slice(0, 240) : prev?.note;
      hw.submissions[studentId] = {
        status,
        ...(status === 'submitted'
          ? { submittedAt: new Date().toISOString().slice(0, 10) }
          : prev?.submittedAt && status === 'reviewed'
          ? { submittedAt: prev.submittedAt }
          : {}),
        ...(nextNote ? { note: nextNote } : {}),
      };
    }
    return;
  }

  if (m.type === 'MARK_HOMEWORK_SEEN' || m.type === 'MARK_CLASS_TEST_SEEN') {
    const targetId = String(
      m.type === 'MARK_HOMEWORK_SEEN' ? payload.homeworkId || '' : payload.testId || ''
    );
    const studentId = String(payload.studentId || '');
    if (!targetId || !studentId) {
      throw new Error('Target item and student ID are required');
    }
    if (user.role === 'teacher') {
      throw new Error('Teachers cannot record parent or student seen receipts');
    }
    const targetStudent = bucket.students.find((s) => s.id === studentId);
    if (!targetStudent) {
      throw new Error('Student record not found');
    }
    if (user.role === 'student' && user.studentId !== studentId) {
      throw new Error('Students can only mark their own items as seen');
    }
    if (user.role === 'parent') {
      const linked =
        user.linkedStudentIds.includes(studentId) ||
        Boolean(user.phone && targetStudent.guardianPhone && phonesMatch(user.phone, targetStudent.guardianPhone));
      if (!linked) {
        throw new Error('Parents can only mark items seen for their linked children');
      }
    }
    const target =
      m.type === 'MARK_HOMEWORK_SEEN'
        ? bucket.homework.find((h) => h.id === targetId)
        : bucket.classTests.find((t) => t.id === targetId);
    if (!target) {
      throw new Error(
        m.type === 'MARK_HOMEWORK_SEEN' ? 'Homework assignment not found' : 'Class test not found'
      );
    }
    if (targetStudent.classId !== target.classId) {
      throw new Error('Student does not belong to this class section');
    }
    if (!target.seenBy) target.seenBy = {};
    // Preserve first-seen timestamp (idempotent)
    if (!target.seenBy[studentId]) {
      target.seenBy[studentId] = compactRecord({
        seenAt: new Date().toISOString(),
        seenByRole: user.role === 'parent' ? 'parent' : 'student',
        seenByName: user.displayName ? user.displayName.trim().slice(0, 80) : undefined,
      }) as unknown as NonNullable<HomeworkAssignment['seenBy']>[string];
    }
    return;
  }

  if (m.type === 'SUBMIT_LEAVE_REQUEST') {
    const rec = payload as unknown as Partial<LeaveRequest>;
    if (!rec.startDate || !rec.endDate || !rec.reason || !String(rec.reason).trim()) {
      throw new Error('Leave start date, end date, and reason are required');
    }
    let requesterRole: LeaveRequest['requesterRole'] =
      user.role === 'teacher' ? 'teacher' : user.role === 'parent' ? 'parent' : 'student';
    let studentId = rec.studentId ? String(rec.studentId) : undefined;
    let teacherId = rec.teacherId ? String(rec.teacherId) : undefined;

    if (user.role === 'student') {
      studentId = user.studentId || user.linkedStudentIds[0];
      teacherId = undefined;
      requesterRole = 'student';
    } else if (user.role === 'parent') {
      const targetStu = studentId || user.linkedStudentIds[0];
      const targetStudent = targetStu ? bucket.students.find((s) => s.id === targetStu) : undefined;
      const isLinked = Boolean(
        targetStu &&
          (user.linkedStudentIds.includes(targetStu) ||
            Boolean(user.phone && targetStudent?.guardianPhone && phonesMatch(user.phone, targetStudent.guardianPhone)))
      );
      if (!targetStu || !isLinked) {
        throw new Error('Parents can only submit leave requests for linked students');
      }
      studentId = targetStu;
      teacherId = undefined;
      requesterRole = 'parent';
    } else if (user.role === 'teacher') {
      teacherId = user.teacherId || user.id;
      studentId = undefined;
      requesterRole = 'teacher';
    } else if (user.role === 'admin') {
      requesterRole = rec.requesterRole || (teacherId ? 'teacher' : 'student');
    }

    const stu = studentId ? bucket.students.find((s) => s.id === studentId) : undefined;
    const tch = teacherId ? bucket.teachers.find((t) => t.id === teacherId) : undefined;
    const applicantName =
      String(rec.applicantName || stu?.fullName || tch?.fullName || user.displayName)
        .trim()
        .slice(0, 80);

    const id = resolveMutationEntityId(rec.id, 'lv');
    const next = compactRecord({
      id,
      instituteId: bucket.institute.id,
      requesterRole,
      studentId,
      teacherId,
      applicantName,
      category:
        rec.category === 'family' || rec.category === 'academic' || rec.category === 'other'
          ? rec.category
          : 'sick',
      startDate: String(rec.startDate).slice(0, 16),
      endDate: String(rec.endDate).slice(0, 16),
      reason: String(rec.reason).trim().slice(0, 320),
      status: 'pending',
      createdAt: new Date().toISOString().slice(0, 10),
    }) as unknown as LeaveRequest;

    bucket.leaveRequests.unshift(next);
    return;
  }

  if (user.role !== 'admin' && user.role !== 'teacher') {
    throw new Error('Insufficient permissions for write operation');
  }

  switch (m.type) {
    case 'REVIEW_LEAVE_REQUEST': {
      const id = String(payload.id || '');
      const status = payload.status === 'approved' ? 'approved' : 'rejected';
      const target = bucket.leaveRequests.find((l) => l.id === id);
      if (!target) return;
      if (target.requesterRole === 'teacher' && user.role !== 'admin') {
        throw new Error('Only administrators can review faculty leave requests');
      }
      if (user.role === 'teacher' && target.studentId) {
        const stu = bucket.students.find((s) => s.id === target.studentId);
        const inchargeIds = new Set(getTeacherInchargeClassIds(user.teacherId, bucket.classes));
        if (!stu || !inchargeIds.has(stu.classId)) {
          throw new Error('Only the assigned Class Incharge or Administrator can review leave requests for this student.');
        }
      }
      target.status = status;
      target.reviewedBy = user.displayName;
      target.reviewedAt = new Date().toISOString().slice(0, 10);
      if (typeof payload.reviewNote === 'string' && payload.reviewNote.trim()) {
        target.reviewNote = payload.reviewNote.trim().slice(0, 200);
      }
      if (status === 'approved' && target.requesterRole !== 'teacher' && target.studentId) {
        const applied = applyApprovedLeaveToAttendance({
          attendance: bucket.attendance,
          leave: target,
          students: bucket.students,
          instituteId: bucket.institute.id,
          markedBy: user.teacherId || user.id,
          calendarEvents: bucket.calendarEvents,
        });
        bucket.attendance = applied.attendance;
      }
      break;
    }

    case 'UPSERT_ATTENDANCE': {
      const rec = payload as unknown as AttendanceRecord;
      if (!rec.studentId || !rec.date || !rec.classId) return;
      const targetStudent = bucket.students.find((s) => s.id === String(rec.studentId));
      if (user.role === 'teacher') {
        const inchargeIds = new Set(getTeacherInchargeClassIds(user.teacherId, bucket.classes));
        if (!inchargeIds.has(String(rec.classId))) {
          throw new Error('Only the assigned Class Incharge or Administrator can mark student attendance for this class.');
        }
        if (!targetStudent || !inchargeIds.has(targetStudent.classId) || targetStudent.classId !== String(rec.classId)) {
          throw new Error('Student does not belong to your assigned class section.');
        }
      }
      const id = rec.id || `att-${rec.studentId}-${rec.date}`;
      const next = compactRecord({
        id,
        instituteId: bucket.institute.id,
        studentId: String(rec.studentId),
        classId: targetStudent?.classId || String(rec.classId),
        date: String(rec.date),
        status: rec.status,
        markedBy: user.teacherId || user.id,
        note: rec.note ? String(rec.note).trim().slice(0, 200) : undefined,
        updatedAt: new Date().toISOString(),
      }) as unknown as AttendanceRecord;
      const idx = bucket.attendance.findIndex(
        (a) => a.studentId === next.studentId && a.date === next.date
      );
      if (idx >= 0) bucket.attendance[idx] = next;
      else bucket.attendance.push(next);
      break;
    }

    case 'UPSERT_BATCH_ATTENDANCE': {
      const entries = Array.isArray(payload.entries)
        ? (payload.entries as Array<Partial<AttendanceRecord>>)
        : [];
      const inchargeIds =
        user.role === 'teacher'
          ? new Set(getTeacherInchargeClassIds(user.teacherId, bucket.classes))
          : null;
      const studentClassMap = new Map(bucket.students.map((s) => [s.id, s.classId]));
      const nowIso = new Date().toISOString();
      for (const rec of entries) {
        if (!rec.studentId || !rec.date || !rec.classId || !rec.status) continue;
        const actualClassId = studentClassMap.get(String(rec.studentId));
        if (inchargeIds) {
          if (!inchargeIds.has(String(rec.classId))) {
            throw new Error('Only the assigned Class Incharge or Administrator can mark student attendance for this class.');
          }
          if (!actualClassId || !inchargeIds.has(actualClassId) || actualClassId !== String(rec.classId)) {
            throw new Error('Student does not belong to your assigned class section.');
          }
        }
        const id = rec.id || `att-${rec.studentId}-${rec.date}`;
        const next = compactRecord({
          id,
          instituteId: bucket.institute.id,
          studentId: String(rec.studentId),
          classId: actualClassId || String(rec.classId),
          date: String(rec.date),
          status: rec.status,
          markedBy: user.teacherId || user.id,
          note: rec.note ? String(rec.note).trim().slice(0, 200) : undefined,
          updatedAt: nowIso,
        }) as unknown as AttendanceRecord;
        const idx = bucket.attendance.findIndex(
          (a) => a.studentId === next.studentId && a.date === next.date
        );
        if (idx >= 0) bucket.attendance[idx] = next;
        else bucket.attendance.push(next);
      }
      break;
    }

    case 'UPSERT_GRADE': {
      const rec = payload as unknown as Partial<GradeRecord>;
      if (!rec.studentId || !rec.subject || !rec.assessmentName) return;
      const rawMax = Number(rec.maxScore ?? 100);
      const maxScore = Number.isFinite(rawMax) && rawMax > 0 ? Math.min(1000, rawMax) : 100;
      const rawScore = Number(rec.score ?? 0);
      const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(maxScore, rawScore)) : 0;
      const comp = computeLetterAndGpa(score, maxScore);
      const id = resolveMutationEntityId(rec.id, 'grd');
      const next = compactRecord(
        {
          id,
          instituteId: bucket.institute.id,
          studentId: String(rec.studentId),
          classId: String(rec.classId || ''),
          subject: String(rec.subject),
          assessmentName: String(rec.assessmentName).slice(0, 120),
          assessmentType: rec.assessmentType || 'midterm',
          term: String(rec.term || 'Term 3'),
          score,
          maxScore,
          percentage: comp.percentage,
          letterGrade: comp.letterGrade,
          gpaPoints: comp.gpaPoints,
          teacherId: user.teacherId || user.id,
          remarks: rec.remarks ? String(rec.remarks).trim().slice(0, 240) : undefined,
          gradedAt: String(rec.gradedAt || new Date().toISOString().slice(0, 10)),
        },
        { keepEmptyStrings: ['classId'] }
      ) as unknown as GradeRecord;
      const idx = bucket.grades.findIndex((g) => g.id === next.id);
      if (idx >= 0) bucket.grades[idx] = next;
      else bucket.grades.unshift(next);
      break;
    }

    case 'UPSERT_BATCH_GRADES': {
      const entries = Array.isArray(payload.entries)
        ? (payload.entries as Array<Partial<GradeRecord>>)
        : [];
      for (const rec of entries) {
        if (!rec.studentId || !rec.subject || !rec.assessmentName) continue;
        const rawMax = Number(rec.maxScore ?? 100);
        const maxScore = Number.isFinite(rawMax) && rawMax > 0 ? Math.min(1000, rawMax) : 100;
        const rawScore = Number(rec.score ?? 0);
        const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(maxScore, rawScore)) : 0;
        const comp = computeLetterAndGpa(score, maxScore);
        const id = resolveMutationEntityId(rec.id, `grd-${String(rec.studentId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 's'}`);
        const next = compactRecord(
          {
            id,
            instituteId: bucket.institute.id,
            studentId: String(rec.studentId),
            classId: String(rec.classId || ''),
            subject: String(rec.subject),
            assessmentName: String(rec.assessmentName).slice(0, 120),
            assessmentType: rec.assessmentType || 'test',
            term: String(rec.term || 'Term 3'),
            score,
            maxScore,
            percentage: comp.percentage,
            letterGrade: comp.letterGrade,
            gpaPoints: comp.gpaPoints,
            teacherId: user.teacherId || user.id,
            remarks: rec.remarks ? String(rec.remarks).trim().slice(0, 240) : undefined,
            gradedAt: String(rec.gradedAt || new Date().toISOString().slice(0, 10)),
          },
          { keepEmptyStrings: ['classId'] }
        ) as unknown as GradeRecord;
        const idx = bucket.grades.findIndex((g) => g.id === next.id);
        if (idx >= 0) bucket.grades[idx] = next;
        else bucket.grades.unshift(next);
      }
      if (entries.length > 0 && Array.isArray(bucket.classTests)) {
        const nowIso = new Date().toISOString();
        const batchPairs = new Set(
          entries
            .filter((e) => e.classId && e.assessmentName)
            .map((e) => `${String(e.classId)}::${String(e.assessmentName).trim().toLowerCase()}`)
        );
        bucket.classTests = bucket.classTests.map((t) =>
          batchPairs.has(`${t.classId}::${t.title.trim().toLowerCase()}`)
            ? { ...t, status: 'conducted', updatedAt: nowIso }
            : t
        );
      }
      break;
    }

    case 'DELETE_GRADE': {
      const id = String(payload.id || '');
      bucket.grades = bucket.grades.filter((g) => g.id !== id);
      break;
    }

    case 'UPSERT_CLASS_TEST': {
      const rec = payload as unknown as Partial<ClassTest>;
      if (!rec.classId || !rec.title || !String(rec.title).trim()) return;
      const id = resolveMutationEntityId(rec.id, 'tst');
      const existing = bucket.classTests.find((t) => t.id === id);
      const cleanSubjects: ClassTestSubject[] = Array.isArray(rec.subjects)
        ? rec.subjects
            .map((s) => ({
              subject: String(s?.subject || '').trim().slice(0, 80),
              maxScore: Math.max(1, Math.min(1000, Number(s?.maxScore ?? 100))),
            }))
            .filter((s) => Boolean(s.subject))
            .slice(0, 30)
        : existing?.subjects || [];
      if (cleanSubjects.length === 0) return;
      const nowIso = new Date().toISOString();
      const next = compactRecord({
        id,
        instituteId: bucket.institute.id,
        classId: String(rec.classId),
        title: String(rec.title).trim().slice(0, 120),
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
        createdBy: user.teacherId || user.id,
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
      }) as unknown as ClassTest;
      const idx = bucket.classTests.findIndex((t) => t.id === id);
      if (idx >= 0) bucket.classTests[idx] = next;
      else bucket.classTests.unshift(next);
      break;
    }

    case 'DELETE_CLASS_TEST': {
      const id = String(payload.id || '');
      const existing = bucket.classTests.find((t) => t.id === id);
      bucket.classTests = bucket.classTests.filter((t) => t.id !== id);
      const deleteGrades = payload.deleteGrades === true;
      const targetClassId = String(payload.classId || existing?.classId || '');
      const targetTitle = String(payload.title || existing?.title || '').trim().toLowerCase();
      if (deleteGrades && targetClassId && targetTitle) {
        bucket.grades = bucket.grades.filter(
          (g) => !(g.classId === targetClassId && g.assessmentName.trim().toLowerCase() === targetTitle)
        );
      }
      break;
    }

    case 'UPSERT_HOMEWORK': {
      const rec = payload as unknown as Partial<HomeworkAssignment>;
      if (!rec.classId || !rec.subject || !rec.title) return;
      const id = resolveMutationEntityId(rec.id, 'hw');
      const existing = bucket.homework.find((h) => h.id === id);
      const nextAttachmentKey =
        rec.attachmentKey !== undefined
          ? assertOwnedR2Key(rec.attachmentKey, bucket.institute.id, 'homework attachment')
          : existing?.attachmentKey;
      const next = compactRecord(
        {
          id,
          instituteId: bucket.institute.id,
          classId: String(rec.classId),
          subject: String(rec.subject),
          title: String(rec.title).slice(0, 140),
          description: String(rec.description || '').slice(0, 1000),
          dueDate: String(rec.dueDate || new Date().toISOString().slice(0, 10)),
          teacherId: user.teacherId || user.id,
          teacherName: user.displayName,
          attachmentKey: nextAttachmentKey,
          attachmentName: rec.attachmentName ? String(rec.attachmentName) : existing?.attachmentName,
          submissions: existing?.submissions || {},
          ...(existing?.seenBy ? { seenBy: existing.seenBy } : {}),
          createdAt: existing?.createdAt || new Date().toISOString().slice(0, 10),
        },
        { keepEmptyStrings: ['description'] }
      ) as unknown as HomeworkAssignment;
      const idx = bucket.homework.findIndex((h) => h.id === id);
      if (idx >= 0) bucket.homework[idx] = next;
      else bucket.homework.unshift(next);
      break;
    }

    case 'UPSERT_CALENDAR_EVENT': {
      if (user.role !== 'admin') {
        throw new Error('Administrator privileges required');
      }
      const rec = payload as unknown as Partial<CalendarEvent>;
      if (!rec.title || !rec.date) return;
      const id = resolveMutationEntityId(rec.id, 'evt');
      const next = compactRecord(
        {
          id,
          instituteId: bucket.institute.id,
          title: String(rec.title).slice(0, 120),
          date: String(rec.date),
          endDate: rec.endDate ? String(rec.endDate) : undefined,
          category: rec.category || 'event',
          audience: rec.audience || 'all',
          location: rec.location ? String(rec.location).slice(0, 120) : undefined,
          description: String(rec.description || '').slice(0, 400),
        },
        { keepEmptyStrings: ['description'] }
      ) as unknown as CalendarEvent;
      const idx = bucket.calendarEvents.findIndex((e) => e.id === id);
      if (idx >= 0) bucket.calendarEvents[idx] = next;
      else bucket.calendarEvents.push(next);
      break;
    }

    case 'DELETE_CALENDAR_EVENT': {
      if (user.role !== 'admin') {
        throw new Error('Administrator privileges required');
      }
      const id = String(payload.id || '');
      bucket.calendarEvents = bucket.calendarEvents.filter((e) => e.id !== id);
      break;
    }

    case 'CREATE_ANNOUNCEMENT': {
      if (user.role !== 'admin') {
        throw new Error('Administrator privileges required');
      }
      const rec = payload as unknown as Partial<Announcement>;
      if (!rec.title || !rec.body) return;
      const next: Announcement = {
        id: resolveMutationEntityId(rec.id, 'ann'),
        instituteId: bucket.institute.id,
        title: String(rec.title).slice(0, 140),
        body: String(rec.body).slice(0, 1200),
        priority: rec.priority === 'urgent' ? 'urgent' : 'normal',
        targetRole: rec.targetRole || 'all',
        authorName: user.displayName,
        createdAt: new Date().toISOString(),
      };
      bucket.announcements.unshift(next);
      break;
    }

    case 'UPSERT_TEACHER_ATTENDANCE': {
      const rec = payload as unknown as Partial<TeacherAttendanceRecord>;
      const todayIso = new Date().toISOString().slice(0, 10);
      const teacherId = String(rec.teacherId || user.teacherId || '');
      const date = String(rec.date || todayIso).slice(0, 10);
      if (!teacherId) return;
      if (user.role !== 'admin') {
        if (teacherId !== user.teacherId) {
          throw new Error('Teachers can only mark their own attendance');
        }
        if (date !== todayIso) {
          throw new Error('Teachers can only add or edit their attendance for today. Past entries can only be edited by Admin.');
        }
      }
      const existing = bucket.teacherAttendance.find(
        (t) => t.teacherId === teacherId && t.date === date
      );
      const allowedStatus =
        rec.status === 'absent' || rec.status === 'late' || rec.status === 'leave'
          ? rec.status
          : 'present';
      const next = compactRecord({
        id: existing?.id || (rec.id ? assertSafeEntityId(rec.id, 'teacher attendance ID') : `tatt-${teacherId}-${date}`),
        instituteId: bucket.institute.id,
        teacherId,
        date,
        status: allowedStatus,
        checkInTime:
          rec.checkInTime ||
          existing?.checkInTime ||
          new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        note: rec.note !== undefined ? String(rec.note).trim().slice(0, 160) || undefined : existing?.note,
        markedBy: user.displayName || user.id,
        updatedAt: new Date().toISOString(),
      }) as unknown as TeacherAttendanceRecord;
      const idx = bucket.teacherAttendance.findIndex(
        (t) => t.teacherId === teacherId && t.date === date
      );
      if (idx >= 0) bucket.teacherAttendance[idx] = next;
      else bucket.teacherAttendance.unshift(next);
      break;
    }

    case 'UPSERT_FEE':
    case 'RECORD_FEE_PAYMENT':
    case 'REVOKE_FEE':
    case 'DELETE_FEE':
    case 'GENERATE_MONTHLY_FEES':
    case 'ISSUE_FAMILY_FEES':
    case 'RECORD_FAMILY_FEE_PAYMENT': {
      if (user.role !== 'admin' && user.role !== 'teacher') {
        throw new Error('Staff privileges required');
      }
      const assignedClassIds =
        user.role === 'teacher'
          ? new Set(getTeacherInchargeClassIds(user.teacherId, bucket.classes))
          : null;

      if (m.type === 'DELETE_FEE') {
        if (user.role !== 'admin') {
          throw new Error('Administrator privileges required to remove fee invoices.');
        }
        const invoiceId = String(payload.id || '');
        if (!invoiceId) return;
        bucket.fees = bucket.fees.filter((f) => f.id !== invoiceId);
      } else if (m.type === 'REVOKE_FEE') {
        if (user.role !== 'admin') {
          throw new Error('Administrator privileges required to revoke or waive fees.');
        }
        const invoiceId = String(payload.id || '');
        if (!invoiceId) return;
        const mode = payload.mode === 'revoke_payment' ? 'revoke_payment' : 'waive';
        const reason = typeof payload.reason === 'string' ? payload.reason : undefined;
        bucket.fees = bucket.fees.map((f) =>
          f.id === invoiceId ? applyFeeRevocation(f, { mode, reason }) : f
        );
      } else if (m.type === 'UPSERT_FEE') {
        const rec = payload as unknown as Partial<FeeInvoice>;
        if (!rec.studentId || !rec.title) return;
        const targetStudent = bucket.students.find((s) => s.id === String(rec.studentId));
        if (assignedClassIds) {
          if (!targetStudent || !assignedClassIds.has(targetStudent.classId)) {
            throw new Error('Teachers can only manage fee invoices for students in their assigned class.');
          }
          if (rec.id) {
            const existingInv = bucket.fees.find((f) => f.id === String(rec.id));
            if (existingInv) {
              const existingStu = bucket.students.find((s) => s.id === existingInv.studentId);
              const existingClassId = existingStu?.classId || existingInv.classId;
              if (!existingClassId || !assignedClassIds.has(existingClassId)) {
                throw new Error('Teachers can only edit fee invoices for students in their assigned class.');
              }
            }
          }
        }
        const existingInv = rec.id ? bucket.fees.find((f) => f.id === String(rec.id)) : undefined;
        const rawAmountDue = Number(rec.amountDue ?? existingInv?.amountDue ?? 0);
        const amountDue = Number.isFinite(rawAmountDue) ? Math.max(0, Math.round(rawAmountDue)) : 0;
        const rawDiscount = rec.discount !== undefined ? Number(rec.discount) : existingInv?.discount ?? 0;
        const discount = getFeeDiscount({
          amountDue,
          discount: Number.isFinite(rawDiscount) ? rawDiscount : 0,
        });
        const netDue = getFeeNetDue({ amountDue, discount });
        const rawAmountPaid = Number(rec.amountPaid ?? existingInv?.amountPaid ?? 0);
        const amountPaid = Math.max(
          0,
          Math.min(netDue, Number.isFinite(rawAmountPaid) ? Math.round(rawAmountPaid) : 0)
        );
        const dueDate = String(rec.dueDate || existingInv?.dueDate || new Date().toISOString().slice(0, 10));
        const status = computeFeeStatus({
          amountDue,
          discount,
          amountPaid,
          dueDate,
          status: rec.status || existingInv?.status || 'unpaid',
        });
        const isWaived = Boolean(rec.waived) || (amountDue <= 0 && amountPaid <= 0);
        const id = resolveMutationEntityId(rec.id, 'fee');
        const familyKey =
          (rec.familyKey ? String(rec.familyKey) : '') ||
          getCanonicalPhoneKey(targetStudent?.guardianPhone) ||
          existingInv?.familyKey ||
          undefined;
        const next = compactRecord({
          id,
          instituteId: bucket.institute.id,
          studentId: String(rec.studentId),
          classId: targetStudent?.classId || (rec.classId ? String(rec.classId) : existingInv?.classId),
          title: String(rec.title).slice(0, 120),
          term: String(rec.term || existingInv?.term || 'Monthly Fee'),
          amountDue,
          discount,
          amountPaid,
          dueDate,
          status,
          receiptNo:
            amountPaid > 0
              ? rec.receiptNo || existingInv?.receiptNo || `RCP-${Date.now().toString().slice(-5)}`
              : undefined,
          paymentMethod: rec.paymentMethod ?? existingInv?.paymentMethod,
          paidBy:
            rec.paidBy !== undefined
              ? String(rec.paidBy).trim().slice(0, 80) || undefined
              : existingInv?.paidBy,
          recordedBy:
            amountPaid > 0
              ? String(rec.recordedBy || existingInv?.recordedBy || user.displayName || '').trim().slice(0, 80) || undefined
              : existingInv?.recordedBy,
          paymentNote:
            rec.paymentNote !== undefined
              ? String(rec.paymentNote).trim().slice(0, 180) || undefined
              : existingInv?.paymentNote,
          month:
            rec.month && /^\d{4}-\d{2}$/.test(String(rec.month))
              ? String(rec.month)
              : existingInv?.month,
          familyKey,
          paidAt: amountPaid > 0 ? rec.paidAt || existingInv?.paidAt || new Date().toISOString().slice(0, 10) : undefined,
          ...(isWaived
            ? {
                waived: true,
                waivedReason:
                  typeof rec.waivedReason === 'string' && rec.waivedReason.trim()
                    ? rec.waivedReason.trim().slice(0, 180)
                    : existingInv?.waivedReason,
              }
            : {}),
        }) as unknown as FeeInvoice;
        const idx = bucket.fees.findIndex((f) => f.id === id);
        if (idx >= 0) bucket.fees[idx] = next;
        else bucket.fees.unshift(next);
      } else if (m.type === 'RECORD_FEE_PAYMENT') {
        const invoiceId = String(payload.invoiceId || '');
        const rawPaymentAmount = Number(payload.paymentAmount || 0);
        const paymentAmount = Number.isFinite(rawPaymentAmount) ? Math.max(0, Math.round(rawPaymentAmount)) : 0;
        const hasTotalDueOverride =
          payload.totalAmount !== undefined && Number.isFinite(Number(payload.totalAmount)) && Number(payload.totalAmount) >= 0;
        const hasDiscountOverride =
          payload.discount !== undefined && Number.isFinite(Number(payload.discount)) && Number(payload.discount) >= 0;
        const paymentMethod = String(payload.paymentMethod || 'Bank Transfer').slice(0, 40);
        const paidBy = String(payload.paidBy || '').trim().slice(0, 80);
        const paymentNote = String(payload.paymentNote || '').trim().slice(0, 180);
        const paidAt = String(payload.paidAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
        const inv = bucket.fees.find((f) => f.id === invoiceId);
        if (inv) {
          const invStudent = bucket.students.find((s) => s.id === inv.studentId);
          const invClassId = invStudent?.classId || inv.classId;
          if (assignedClassIds && (!invClassId || !assignedClassIds.has(invClassId))) {
            throw new Error('Teachers can only record payments for students in their assigned class.');
          }
          if (!inv.classId && invStudent?.classId) inv.classId = invStudent.classId;
          if (hasTotalDueOverride) {
            inv.amountDue = Math.round(Number(payload.totalAmount));
          }
          if (hasDiscountOverride) {
            inv.discount = getFeeDiscount({
              amountDue: inv.amountDue,
              discount: Number(payload.discount),
            });
          }
          const netDue = getFeeNetDue(inv);
          if (paymentAmount > 0 || hasDiscountOverride || hasTotalDueOverride) {
            inv.amountPaid = Math.min(netDue, Math.max(0, Math.round(inv.amountPaid) + paymentAmount));
            inv.status = computeFeeStatus(inv);
            if (netDue > 0 && inv.waived) {
              delete inv.waived;
              delete inv.waivedReason;
            }
            if (paymentAmount > 0) {
              inv.paymentMethod = paymentMethod;
              inv.paidAt = paidAt;
              inv.receiptNo = inv.receiptNo || `RCP-${Date.now().toString().slice(-5)}`;
              inv.recordedBy = String(user.displayName || user.role).slice(0, 80);
              if (paidBy) inv.paidBy = paidBy;
            }
            if (paymentNote) inv.paymentNote = paymentNote;
          }
        }
      } else if (m.type === 'GENERATE_MONTHLY_FEES') {
        const month = /^\d{4}-\d{2}$/.test(String(payload.month || ''))
          ? String(payload.month)
          : new Date().toISOString().slice(0, 7);
        const dueDate =
          typeof payload.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.dueDate)
            ? payload.dueDate
            : undefined;
        const scopedStudents = assignedClassIds
          ? bucket.students.filter((s) => assignedClassIds.has(s.classId))
          : bucket.students;
        const newInvoices = planMonthlyFeeInvoices({
          instituteId: bucket.institute.id,
          students: scopedStudents,
          existingFees: bucket.fees,
          month,
          dueDate,
        });
        if (newInvoices.length > 0) {
          bucket.fees.unshift(...newInvoices);
        }
      } else if (m.type === 'ISSUE_FAMILY_FEES') {
        const familyKey = getCanonicalPhoneKey(String(payload.familyKey || payload.guardianPhone || ''));
        if (!familyKey) return;
        const month = /^\d{4}-\d{2}$/.test(String(payload.month || ''))
          ? String(payload.month)
          : new Date().toISOString().slice(0, 7);
        const dueDate =
          typeof payload.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(payload.dueDate)
            ? payload.dueDate
            : undefined;
        const siblings = bucket.students.filter((s) => {
          if (s.status === 'inactive') return false;
          if (assignedClassIds && !assignedClassIds.has(s.classId)) return false;
          return getCanonicalPhoneKey(s.guardianPhone) === familyKey;
        });
        const newInvoices = planMonthlyFeeInvoices({
          instituteId: bucket.institute.id,
          students: siblings,
          existingFees: bucket.fees,
          month,
          dueDate,
        });
        if (newInvoices.length > 0) {
          bucket.fees.unshift(...newInvoices);
        }
      } else if (m.type === 'RECORD_FAMILY_FEE_PAYMENT') {
        const familyKey = getCanonicalPhoneKey(String(payload.familyKey || payload.guardianPhone || ''));
        if (!familyKey) return;
        const rawPaymentAmount = Number(payload.paymentAmount || 0);
        const paymentAmount = Number.isFinite(rawPaymentAmount) ? Math.max(0, Math.round(rawPaymentAmount)) : 0;
        const rawDiscount = Number(payload.discount || 0);
        const discount = Number.isFinite(rawDiscount) ? Math.max(0, Math.round(rawDiscount)) : 0;
        if (paymentAmount <= 0 && discount <= 0) return;
        const paymentMethod = String(payload.paymentMethod || 'Bank Transfer').slice(0, 40);
        const paidBy = String(payload.paidBy || '').trim().slice(0, 80);
        const paymentNote = String(payload.paymentNote || '').trim().slice(0, 180);
        const paidAt = String(payload.paidAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
        const siblingIds = new Set(
          bucket.students
            .filter((s) => {
              if (assignedClassIds && !assignedClassIds.has(s.classId)) return false;
              return getCanonicalPhoneKey(s.guardianPhone) === familyKey;
            })
            .map((s) => s.id)
        );
        const familyInvoices = bucket.fees.filter((f) => siblingIds.has(f.studentId));
        const updates = allocateFamilyPayment({
          invoices: familyInvoices,
          totalPayment: paymentAmount,
          totalDiscount: discount,
          todayIso: paidAt,
        });
        const familyReceiptNo = `FAM-${Date.now().toString().slice(-6)}`;
        for (const u of updates) {
          const inv = bucket.fees.find((f) => f.id === u.invoiceId);
          if (!inv) continue;
          inv.discount = u.nextDiscount;
          inv.amountPaid = u.nextAmountPaid;
          inv.status = u.nextStatus;
          inv.familyKey = familyKey;
          if (u.addedPayment > 0) {
            inv.paymentMethod = paymentMethod;
            inv.paidAt = paidAt;
            inv.receiptNo = inv.receiptNo || familyReceiptNo;
            inv.recordedBy = String(user.displayName || user.role).slice(0, 80);
            if (paidBy) inv.paidBy = paidBy;
          }
          if (paymentNote) inv.paymentNote = paymentNote;
        }
      }
      break;
    }

    case 'UPSERT_STUDENT':
    case 'DELETE_STUDENT': {
      if (user.role !== 'admin' && user.role !== 'teacher') {
        throw new Error('Staff privileges required');
      }
      const assignedClassIds =
        user.role === 'teacher'
          ? new Set(getTeacherInchargeClassIds(user.teacherId, bucket.classes))
          : null;

      if (m.type === 'UPSERT_STUDENT') {
        const rec = payload as unknown as Partial<StudentRecord>;
        if (!rec.fullName || !rec.classId) return;
        const id = resolveMutationEntityId(rec.id, 'stu');
        const existing = bucket.students.find((s) => s.id === id);
        if (!existing) {
          const limitCheck = canAddNewStudents(
            bucket.institute.subscription,
            bucket.students.length,
            1,
            Date.now(),
            undefined,
            bucket.institute.createdAt,
          );
          if (!limitCheck.allowed) {
            throw new Error(
              limitCheck.reason ||
                'Student limit reached. Upgrade your plan in Settings -> Plan & Billing to add more students.'
            );
          }
        }
        const nextPhotoKey =
          rec.photoKey !== undefined
            ? assertOwnedR2Key(rec.photoKey, bucket.institute.id, 'student photo')
            : existing?.photoKey;
        const targetClassId = String(rec.classId);
        if (assignedClassIds) {
          if (!assignedClassIds.has(targetClassId)) {
            throw new Error('Teachers can only add or edit students in their assigned class.');
          }
          if (existing && !assignedClassIds.has(existing.classId)) {
            throw new Error('Teachers can only manage students in their assigned class.');
          }
        }
        const cls = bucket.classes.find((c) => c.id === rec.classId);
        const requestedRoll = String(rec.rollNo ?? '').trim();
        const rollValidation = validateSectionRollNo({
          students: bucket.students,
          classId: targetClassId,
          targetRollNo: requestedRoll,
          excludeStudentId: existing ? id : undefined,
        });
        if (!rollValidation.valid) {
          throw new Error(rollValidation.error || 'Invalid roll number for this section.');
        }
        const resolvedRollNo = rollValidation.normalizedRollNo;
        const rollShifts = computeRollNoShifts({
          students: bucket.students,
          classId: targetClassId,
          targetRollNo: resolvedRollNo,
          excludeStudentId: existing ? id : undefined,
        });
        if (rollShifts.length > 0) {
          const shiftMap = new Map(rollShifts.map((item) => [item.studentId, item.nextRollNo]));
          bucket.students = bucket.students.map((s) => {
            const shifted = shiftMap.get(s.id);
            return shifted ? { ...s, rollNo: shifted } : s;
          });
        }
        const resolvedGuardianRelation = normalizeGuardianRelation(
          rec.guardianRelation ?? existing?.guardianRelation
        );
        const resolvedAdmissionNo = resolveStudentAdmissionNo({
          requestedAdmissionNo: rec.admissionNo,
          existingAdmissionNo: existing?.admissionNo,
          students: bucket.students,
          excludeStudentId: existing ? id : undefined,
        });
        const nextSectionHistory =
          existing && existing.classId !== targetClassId
            ? appendStudentSectionHistory({
                existingHistory: rec.sectionHistory ?? existing.sectionHistory,
                previousClassId: existing.classId,
                nextClassId: targetClassId,
                transferDate: new Date().toISOString().slice(0, 10),
              })
            : rec.sectionHistory ?? existing?.sectionHistory;
        const next = compactRecord(
          {
            id,
            instituteId: bucket.institute.id,
            admissionNo: resolvedAdmissionNo,
            fullName: String(rec.fullName).trim().slice(0, 100),
            classId: targetClassId,
            section: String(rec.section || cls?.section || existing?.section || 'A'),
            rollNo: resolvedRollNo,
            phone: String(rec.phone ?? existing?.phone ?? '').trim(),
            guardianRelation: resolvedGuardianRelation,
            guardianName: String(
              rec.guardianName ?? existing?.guardianName ?? getGuardianRelationLabel(resolvedGuardianRelation)
            ).trim(),
            guardianEmail: String(rec.guardianEmail ?? existing?.guardianEmail ?? '').trim(),
            guardianPhone: String(rec.guardianPhone ?? existing?.guardianPhone ?? '').trim(),
            bloodGroup: String(rec.bloodGroup || existing?.bloodGroup || 'Not Set'),
            dob: String(rec.dob || existing?.dob || '2010-01-01'),
            address: String(rec.address ?? existing?.address ?? ''),
            cnic:
              rec.cnic !== undefined ? String(rec.cnic).trim().slice(0, 32) || undefined : existing?.cnic,
            caste:
              rec.caste !== undefined ? String(rec.caste).trim().slice(0, 40) || undefined : existing?.caste,
            motherTongue:
              rec.motherTongue !== undefined
                ? String(rec.motherTongue).trim().slice(0, 40) || undefined
                : existing?.motherTongue,
            religion:
              rec.religion !== undefined
                ? String(rec.religion).trim().slice(0, 40) || undefined
                : existing?.religion,
            gender:
              rec.gender !== undefined
                ? rec.gender === 'male' || rec.gender === 'female' || rec.gender === 'other'
                  ? rec.gender
                  : undefined
                : existing?.gender,
            nationality:
              rec.nationality !== undefined
                ? String(rec.nationality).trim().slice(0, 48) || undefined
                : existing?.nationality,
            birthPlace:
              rec.birthPlace !== undefined
                ? String(rec.birthPlace).trim().slice(0, 64) || undefined
                : existing?.birthPlace,
            guardianCnic:
              rec.guardianCnic !== undefined
                ? String(rec.guardianCnic).trim().slice(0, 32) || undefined
                : existing?.guardianCnic,
            guardianOccupation:
              rec.guardianOccupation !== undefined
                ? String(rec.guardianOccupation).trim().slice(0, 64) || undefined
                : existing?.guardianOccupation,
            guardianEducation:
              rec.guardianEducation !== undefined
                ? String(rec.guardianEducation).trim().slice(0, 64) || undefined
                : existing?.guardianEducation,
            guardianCaste:
              rec.guardianCaste !== undefined
                ? String(rec.guardianCaste).trim().slice(0, 40) || undefined
                : existing?.guardianCaste,
            guardianMotherTongue:
              rec.guardianMotherTongue !== undefined
                ? String(rec.guardianMotherTongue).trim().slice(0, 40) || undefined
                : existing?.guardianMotherTongue,
            guardianAddress:
              rec.guardianAddress !== undefined
                ? String(rec.guardianAddress).trim().slice(0, 180) || undefined
                : existing?.guardianAddress,
            photoUrl:
              rec.photoUrl !== undefined
                ? sanitizeSafeMediaUrl(rec.photoUrl)
                : existing?.photoUrl,
            photoKey: nextPhotoKey,
            monthlyFee:
              rec.monthlyFee !== undefined
                ? Number.isFinite(Number(rec.monthlyFee)) && Number(rec.monthlyFee) > 0
                  ? Math.round(Number(rec.monthlyFee))
                  : undefined
                : existing?.monthlyFee,
            sectionHistory: nextSectionHistory,
            loginEnabled:
              user.role === 'admin' && typeof rec.loginEnabled === 'boolean'
                ? rec.loginEnabled
                : existing?.loginEnabled ?? false,
            parentLoginEnabled:
              user.role === 'admin' && typeof rec.parentLoginEnabled === 'boolean'
                ? rec.parentLoginEnabled
                : existing?.parentLoginEnabled ?? false,
            status: rec.status === 'inactive' ? 'inactive' : 'active',
          },
          { keepEmptyStrings: ['guardianEmail', 'guardianPhone', 'address'] }
        ) as unknown as StudentRecord;
        const idx = bucket.students.findIndex((s) => s.id === id);
        if (idx >= 0) bucket.students[idx] = next;
        else bucket.students.push(next);

        // Automatically create this student's monthly fee ledger entry for the current month if missing
        if (next.status !== 'inactive' && next.monthlyFee && next.monthlyFee > 0) {
          const currentMonth = new Date().toISOString().slice(0, 7);
          const alreadyExists = bucket.fees.some(
            (f) => f.studentId === next.id && (f.month === currentMonth || f.id === `fee-m-${next.id.replace(/[^a-zA-Z0-9_-]/g, '_')}-${currentMonth}`)
          );
          if (!alreadyExists) {
            const autoInvoice = buildMonthlyFeeForStudent({
              instituteId: bucket.institute.id,
              student: next,
              month: currentMonth,
            });
            if (autoInvoice) {
              bucket.fees.unshift(autoInvoice);
            }
          }
        }
      } else {
        const id = String(payload.id || '');
        const existing = bucket.students.find((s) => s.id === id);
        if (assignedClassIds && existing && !assignedClassIds.has(existing.classId)) {
          throw new Error('Teachers can only remove students in their assigned class.');
        }
        bucket.students = bucket.students.filter((s) => s.id !== id);
        bucket.attendance = bucket.attendance.filter((a) => a.studentId !== id);
        bucket.leaveRequests = bucket.leaveRequests.filter((l) => l.studentId !== id);
        bucket.grades = bucket.grades.filter((g) => g.studentId !== id);
        bucket.fees = bucket.fees.filter((f) => f.studentId !== id);
      }
      break;
    }

    case 'UPSERT_TIMETABLE_SLOT':
    case 'DELETE_TIMETABLE_SLOT':
    case 'UPSERT_PAYROLL':
    case 'UPSERT_TEACHER':
    case 'DELETE_TEACHER':
    case 'UPSERT_CLASS':
    case 'DELETE_CLASS':
    case 'UPSERT_SUBJECT':
    case 'DELETE_SUBJECT':
    case 'UPDATE_INSTITUTE': {
      if (user.role !== 'admin') {
        throw new Error('Administrator privileges required');
      }
      if (m.type === 'UPSERT_TIMETABLE_SLOT') {
        const rec = payload as unknown as Partial<TimetableSlot>;
        if (!rec.classId || !rec.subject || !rec.dayOfWeek) return;
        const dayOfWeek = VALID_DAYS.includes(rec.dayOfWeek) ? rec.dayOfWeek : 'Mon';
        const periodNumber = Math.max(1, Math.min(12, Number(rec.periodNumber ?? 1)));
        const id =
          rec.id !== undefined && rec.id !== null && String(rec.id).trim() !== ''
            ? assertSafeEntityId(rec.id, 'timetable slot ID')
            : `tt-${String(rec.classId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}-${dayOfWeek}-${periodNumber}`;
        const next = compactRecord({
          id,
          instituteId: bucket.institute.id,
          classId: String(rec.classId),
          dayOfWeek,
          periodNumber,
          startTime: String(rec.startTime || '08:30').slice(0, 10),
          endTime: String(rec.endTime || '09:15').slice(0, 10),
          subject: String(rec.subject).trim().slice(0, 80),
          teacherId: rec.teacherId ? String(rec.teacherId) : undefined,
          room: rec.room ? String(rec.room).trim().slice(0, 40) : undefined,
        }) as unknown as TimetableSlot;
        const idx = bucket.timetable.findIndex((t) => t.id === id);
        if (idx >= 0) bucket.timetable[idx] = next;
        else bucket.timetable.push(next);
      } else if (m.type === 'DELETE_TIMETABLE_SLOT') {
        const id = String(payload.id || '');
        bucket.timetable = bucket.timetable.filter((t) => t.id !== id);
      } else if (m.type === 'UPSERT_PAYROLL') {
        const rec = payload as unknown as Partial<PayrollRecord>;
        if (!rec.teacherId || !rec.month) return;
        const rawBase = Number(rec.baseSalary ?? 0);
        const rawAllow = Number(rec.allowances ?? 0);
        const rawDeduct = Number(rec.deductions ?? 0);
        const baseSalary = Number.isFinite(rawBase) ? Math.max(0, rawBase) : 0;
        const allowances = Number.isFinite(rawAllow) ? Math.max(0, rawAllow) : 0;
        const deductions = Number.isFinite(rawDeduct) ? Math.max(0, rawDeduct) : 0;
        const netPay = Math.max(0, baseSalary + allowances - deductions);
        const id = resolveMutationEntityId(
          rec.id,
          `pay-${String(rec.teacherId).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32)}-${String(rec.month).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)}`
        );
        const next = compactRecord({
          id,
          instituteId: bucket.institute.id,
          teacherId: String(rec.teacherId),
          month: String(rec.month),
          baseSalary,
          allowances,
          deductions,
          netPay,
          paymentStatus: rec.paymentStatus === 'paid' ? 'paid' : 'pending',
          paidAt:
            rec.paymentStatus === 'paid'
              ? rec.paidAt || new Date().toISOString().slice(0, 10)
              : undefined,
          referenceNo:
            rec.paymentStatus === 'paid'
              ? rec.referenceNo ||
                `PAY-${rec.month.replace('-', '')}-${Date.now().toString().slice(-3)}`
              : undefined,
        }) as unknown as PayrollRecord;
        const idx = bucket.payroll.findIndex((p) => p.id === id);
        if (idx >= 0) bucket.payroll[idx] = next;
        else bucket.payroll.unshift(next);
      } else if (m.type === 'UPSERT_CLASS') {
        const rec = payload as unknown as Partial<ClassSection> & {
          linkSubjectIds?: string[];
          syncLinkedSubjects?: boolean;
        };
        if (!rec.gradeLevel && !rec.name) return;
        const id = resolveMutationEntityId(rec.id, 'cls');
        const existing = bucket.classes.find((c) => c.id === id);
        const gradeLevel = String(rec.gradeLevel || existing?.gradeLevel || 'Grade 10').trim();
        const section = String(rec.section || existing?.section || 'A').trim();
        const name = String(rec.name || `${gradeLevel} - ${section}`).trim();
        const linkedIds = Array.isArray(rec.linkSubjectIds)
          ? Array.from(new Set(rec.linkSubjectIds.map((s) => String(s).trim()).filter(Boolean)))
          : null;
        const syncLinks = rec.syncLinkedSubjects === true && linkedIds !== null;

        if (syncLinks && linkedIds) {
          bucket.subjects = bucket.subjects.map((sub) => {
            if (linkedIds.includes(sub.id)) {
              return sub.classIds.includes(id) ? sub : { ...sub, classIds: [...sub.classIds, id] };
            }
            return sub.classIds.includes(id)
              ? { ...sub, classIds: sub.classIds.filter((cid) => cid !== id) }
              : sub;
          });
        } else if (linkedIds && linkedIds.length > 0) {
          bucket.subjects = bucket.subjects.map((sub) => {
            if (!linkedIds.includes(sub.id)) return sub;
            const nextClassIds = sub.classIds.includes(id) ? sub.classIds : [...sub.classIds, id];
            return { ...sub, classIds: nextClassIds };
          });
        }

        const activeLinkedNames = syncLinks
          ? bucket.subjects
              .filter((sub) => sub.status === 'active' && sub.classIds.includes(id))
              .map((sub) => sub.name)
          : linkedIds
          ? bucket.subjects
              .filter((sub) => sub.status === 'active' && linkedIds.includes(sub.id))
              .map((sub) => sub.name)
          : [];
        const baseSubjects = syncLinks
          ? (Array.isArray(rec.subjects) ? rec.subjects : existing?.subjects || []).filter(
              (sName) =>
                !bucket.subjects.some(
                  (sub) =>
                    sub.name.trim().toLowerCase() === String(sName).trim().toLowerCase() &&
                    !sub.classIds.includes(id)
                )
            )
          : Array.isArray(rec.subjects)
          ? rec.subjects.map((s) => String(s).trim()).filter(Boolean)
          : existing?.subjects || [];
        const subjects: string[] = [];
        const seenSubjectKeys = new Set<string>();
        for (const rawSub of [
          ...baseSubjects.map((s) => String(s).trim()).filter(Boolean),
          ...activeLinkedNames.map((s) => String(s).trim()).filter(Boolean),
        ]) {
          const key = rawSub.toLowerCase();
          if (seenSubjectKeys.has(key)) continue;
          seenSubjectKeys.add(key);
          subjects.push(rawSub);
        }
        const rawDefaultFee =
          rec.defaultFee !== undefined ? Number(rec.defaultFee) : existing?.defaultFee;
        const defaultFee =
          rawDefaultFee !== undefined && Number.isFinite(rawDefaultFee) && rawDefaultFee > 0
            ? Math.round(rawDefaultFee)
            : undefined;
        const next: ClassSection = {
          id,
          instituteId: bucket.institute.id,
          name: name.slice(0, 80),
          gradeLevel: gradeLevel.slice(0, 40),
          section: section.slice(0, 20),
          classTeacherId: String(rec.classTeacherId ?? existing?.classTeacherId ?? ''),
          room: String(rec.room ?? existing?.room ?? '').slice(0, 40),
          subjects,
          ...(defaultFee ? { defaultFee } : {}),
          academicYear: String(rec.academicYear || bucket.institute.academicYear),
        };
        const idx = bucket.classes.findIndex((c) => c.id === id);
        if (idx >= 0) bucket.classes[idx] = next;
        else bucket.classes.push(next);
        if (Array.isArray(bucket.institute.classCatalog)) {
          bucket.institute.classCatalog = normalizeClassCatalog([
            ...bucket.institute.classCatalog,
            next.gradeLevel,
          ]);
        }
      } else if (m.type === 'DELETE_CLASS') {
        const id = String(payload.id || '');
        bucket.classes = bucket.classes.filter((c) => c.id !== id);
        bucket.timetable = bucket.timetable.filter((t) => t.classId !== id);
        bucket.classTests = bucket.classTests.filter((t) => t.classId !== id);
        bucket.subjects = bucket.subjects.map((sub) => ({
          ...sub,
          classIds: sub.classIds.filter((cid) => cid !== id),
        }));
      } else if (m.type === 'UPSERT_SUBJECT') {
        const rec = payload as unknown as Partial<SubjectRecord>;
        if (!rec.name || !String(rec.name).trim()) return;
        const id = resolveMutationEntityId(rec.id, 'sub');
        const existing = bucket.subjects.find((s) => s.id === id);
        const name = String(rec.name).trim().slice(0, 80);
        const rawCode = String(
          rec.code ||
            existing?.code ||
            `${name
              .replace(/[^a-zA-Z0-9]/g, '')
              .slice(0, 4)
              .toUpperCase() || 'SUB'}-${Math.floor(100 + Math.random() * 900)}`
        )
          .trim()
          .toUpperCase()
          .slice(0, 24);
        const teacherIds = Array.isArray(rec.teacherIds)
          ? Array.from(new Set(rec.teacherIds.map((t) => String(t).trim()).filter(Boolean)))
          : existing?.teacherIds || [];
        const classIds = Array.isArray(rec.classIds)
          ? Array.from(new Set(rec.classIds.map((c) => String(c).trim()).filter(Boolean)))
          : existing?.classIds || [];
        const rawGradeLevel =
          rec.gradeLevel !== undefined ? rec.gradeLevel : existing?.gradeLevel;
        const gradeLevel =
          typeof rawGradeLevel === 'string' && rawGradeLevel.trim()
            ? rawGradeLevel.trim().slice(0, 40)
            : undefined;
        const next: SubjectRecord = {
          id,
          instituteId: bucket.institute.id,
          code: rawCode,
          name,
          ...(gradeLevel ? { gradeLevel } : {}),
          department: String(rec.department ?? existing?.department ?? 'Academic Core')
            .trim()
            .slice(0, 60),
          description: String(rec.description ?? existing?.description ?? '')
            .trim()
            .slice(0, 400),
          credits: Math.max(0, Math.min(20, Number(rec.credits ?? existing?.credits ?? 3))),
          weeklyPeriods: Math.max(
            1,
            Math.min(40, Number(rec.weeklyPeriods ?? existing?.weeklyPeriods ?? 4))
          ),
          passingScore: Math.max(
            1,
            Math.min(100, Number(rec.passingScore ?? existing?.passingScore ?? 60))
          ),
          maxScore: Math.max(1, Math.min(1000, Number(rec.maxScore ?? existing?.maxScore ?? 100))),
          teacherIds,
          classIds,
          status: rec.status === 'archived' ? 'archived' : 'active',
          createdAt: existing?.createdAt || new Date().toISOString().slice(0, 10),
        };
        const idx = bucket.subjects.findIndex((s) => s.id === id);
        if (idx >= 0) bucket.subjects[idx] = next;
        else bucket.subjects.push(next);

        const prevName = existing?.name;
        bucket.classes = bucket.classes.map((cls) => {
          let subList = [...cls.subjects];
          if (prevName && prevName !== next.name) {
            subList = subList.filter((s) => s !== prevName);
          }
          if (next.status === 'active' && next.classIds.includes(cls.id)) {
            if (!subList.includes(next.name)) subList.push(next.name);
          } else if (existing && existing.classIds.includes(cls.id)) {
            const stillReferenced = bucket.subjects.some(
              (other) =>
                other.id !== next.id &&
                other.status === 'active' &&
                other.name === next.name &&
                other.classIds.includes(cls.id)
            );
            if (!stillReferenced) subList = subList.filter((s) => s !== next.name);
          }
          return { ...cls, subjects: subList };
        });

        bucket.teachers = bucket.teachers.map((tch) => {
          let subList = [...tch.subjects];
          if (prevName && prevName !== next.name) {
            subList = subList.filter((s) => s !== prevName);
          }
          if (next.status === 'active' && next.teacherIds.includes(tch.id)) {
            if (!subList.includes(next.name)) subList.push(next.name);
          } else if (existing && existing.teacherIds.includes(tch.id)) {
            const stillReferenced = bucket.subjects.some(
              (other) =>
                other.id !== next.id &&
                other.status === 'active' &&
                other.name === next.name &&
                other.teacherIds.includes(tch.id)
            );
            if (!stillReferenced) subList = subList.filter((s) => s !== next.name);
          }
          return { ...tch, subjects: subList };
        });
      } else if (m.type === 'DELETE_SUBJECT') {
        const id = String(payload.id || '');
        const target = bucket.subjects.find((s) => s.id === id);
        bucket.subjects = bucket.subjects.filter((s) => s.id !== id);
        if (target) {
          bucket.classes = bucket.classes.map((cls) => {
            const stillReferenced = bucket.subjects.some(
              (other) =>
                other.status === 'active' &&
                other.name === target.name &&
                other.classIds.includes(cls.id)
            );
            return stillReferenced
              ? cls
              : { ...cls, subjects: cls.subjects.filter((s) => s !== target.name) };
          });
          bucket.teachers = bucket.teachers.map((tch) => {
            const stillReferenced = bucket.subjects.some(
              (other) =>
                other.status === 'active' &&
                other.name === target.name &&
                other.teacherIds.includes(tch.id)
            );
            return stillReferenced
              ? tch
              : { ...tch, subjects: tch.subjects.filter((s) => s !== target.name) };
          });
        }
      } else if (m.type === 'UPSERT_TEACHER') {
        const rec = payload as unknown as Partial<TeacherProfile> & {
          classTeacherSectionIds?: string[];
        };
        if (!rec.fullName) return;
        const id = resolveMutationEntityId(rec.id, 'tch');
        const existing = bucket.teachers.find((t) => t.id === id);
        const rawBase = Number(rec.baseSalary ?? existing?.baseSalary ?? 4000);
        const rawAllow = Number(rec.allowances ?? existing?.allowances ?? 0);
        const rawDeduct = Number(rec.deductions ?? existing?.deductions ?? 0);
        const baseSalary = Number.isFinite(rawBase) ? Math.max(0, rawBase) : 4000;
        const allowances = Number.isFinite(rawAllow) ? Math.max(0, rawAllow) : 0;
        const deductions = Number.isFinite(rawDeduct) ? Math.max(0, rawDeduct) : 0;
        const subjects = Array.isArray(rec.subjects)
          ? normalizeSubjectList(rec.subjects.map((s) => String(s)))
          : existing?.subjects || [];
        const next = compactRecord(
          {
            id,
            instituteId: bucket.institute.id,
            employeeNo: String(
              rec.employeeNo || existing?.employeeNo || `FAC-${Date.now().toString().slice(-4)}`
            ),
            fullName: String(rec.fullName).trim().slice(0, 100),
            email: String(rec.email ?? existing?.email ?? '').trim().toLowerCase(),
            phone: String(rec.phone ?? existing?.phone ?? '').trim(),
            department: String(rec.department ?? existing?.department ?? 'Academic Faculty').trim(),
            subjects,
            avatarUrl:
              rec.avatarUrl !== undefined
                ? sanitizeSafeMediaUrl(rec.avatarUrl)
                : existing?.avatarUrl,
            baseSalary,
            allowances,
            deductions,
            loginEnabled:
              user.role === 'admin' && typeof rec.loginEnabled === 'boolean'
                ? rec.loginEnabled
                : existing?.loginEnabled ?? false,
            status: rec.status === 'on_leave' ? 'on_leave' : 'active',
          },
          { keepEmptyStrings: ['email', 'phone'] }
        ) as unknown as TeacherProfile;
        const idx = bucket.teachers.findIndex((t) => t.id === id);
        if (idx >= 0) bucket.teachers[idx] = next;
        else bucket.teachers.push(next);

        if (Array.isArray(rec.classTeacherSectionIds)) {
          const assignedIds = new Set(rec.classTeacherSectionIds.map((cid) => String(cid)));
          bucket.classes = bucket.classes.map((cls) => {
            if (assignedIds.has(cls.id)) {
              return cls.classTeacherId === id ? cls : { ...cls, classTeacherId: id };
            }
            if (cls.classTeacherId === id) {
              return { ...cls, classTeacherId: '' };
            }
            return cls;
          });
        }
      } else if (m.type === 'DELETE_TEACHER') {
        const id = String(payload.id || '');
        bucket.teachers = bucket.teachers.filter((t) => t.id !== id);
        bucket.classes = bucket.classes.map((c) =>
          c.classTeacherId === id ? { ...c, classTeacherId: '' } : c
        );
        bucket.timetable = bucket.timetable.map((t) =>
          t.teacherId === id ? { ...t, teacherId: undefined } : t
        );
        bucket.subjects = bucket.subjects.map((sub) => ({
          ...sub,
          teacherIds: sub.teacherIds.filter((tid) => tid !== id),
        }));
      } else if (m.type === 'UPDATE_INSTITUTE') {
        const rec = payload as unknown as Partial<Institute>;
        if (rec.name) bucket.institute.name = String(rec.name).slice(0, 100);
        if (rec.instituteType !== undefined)
          bucket.institute.instituteType = String(rec.instituteType).slice(0, 40);
        if (rec.tagline !== undefined) bucket.institute.tagline = String(rec.tagline).slice(0, 120);
        if (rec.address !== undefined) bucket.institute.address = String(rec.address).slice(0, 160);
        if (rec.phone !== undefined) bucket.institute.phone = String(rec.phone).slice(0, 40);
        if (rec.academicYear) bucket.institute.academicYear = String(rec.academicYear).slice(0, 30);
        if (rec.logoKey !== undefined) {
          const rawKey = String(rec.logoKey ?? '').trim();
          if (!rawKey) {
            bucket.institute.logoKey = '';
          } else {
            const validLogoKey = assertOwnedR2Key(rawKey, bucket.institute.id, 'institute logo');
            if (validLogoKey) bucket.institute.logoKey = validLogoKey;
          }
        }
        if (rec.logoUrl !== undefined) {
          const rawUrl = String(rec.logoUrl ?? '').trim();
          if (!rawUrl) {
            bucket.institute.logoUrl = '';
          } else {
            const safeLogo = sanitizeSafeMediaUrl(rawUrl);
            if (safeLogo) bucket.institute.logoUrl = safeLogo;
          }
        }
        if (Array.isArray(rec.classCatalog)) {
          bucket.institute.classCatalog = normalizeClassCatalog(rec.classCatalog);
        }
        if (rec.classDefaultFees !== undefined) {
          bucket.institute.classDefaultFees = normalizeClassDefaultFees(rec.classDefaultFees);
        }
        if (rec.portalLoginAccess !== undefined) {
          bucket.institute.portalLoginAccess = normalizePortalLoginAccess(
            rec.portalLoginAccess,
            bucket.institute.portalLoginAccess
          );
        }
      }
      break;
    }
  }
}
