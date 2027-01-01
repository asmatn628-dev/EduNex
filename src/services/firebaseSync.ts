import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type QuerySnapshot,
  type DocumentData,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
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
  UserRole,
} from '../types/school';
import { compactRecord } from '../utils/compact';
import { computeRollNoShifts, validateSectionRollNo } from '../utils/rollNo';
import { computeLetterAndGpa } from '../utils/grading';
import {
  getTeacherAssignedClassIds,
  getTeacherInchargeClassIds,
} from '../utils/teacherScope';
import {
  normalizeGuardianRelation,
  resolveStudentAdmissionNo,
} from '../utils/studentIdentity';
import { enumerateWorkingLeaveDates } from '../utils/leaveAttendance';
import { normalizePortalLoginAccess } from '../utils/portalAccess';
import { applyFeeRevocation } from '../utils/familyFees';

const VALID_DAYS: DayOfWeek[] = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export interface FirebaseInstituteMemberDoc {
  uid: string;
  instituteId: string;
  displayName: string;
  email: string;
  role: UserRole;
  linkedStudentIds: string[];
  teacherId?: string;
  studentId?: string;
}

const emptySnap = () =>
  Promise.resolve({ docs: [], empty: true, size: 0 } as unknown as QuerySnapshot<DocumentData>);

export async function listInstitutesFromFirestore(): Promise<Institute[]> {
  const path = 'institutes';
  try {
    const snap = await getDocs(query(collection(db, path), limit(25)));
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Institute, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createInstituteInFirestore(params: {
  uid: string;
  adminName: string;
  adminEmail: string;
  instituteName: string;
  instituteCode: string;
  academicYear?: string;
}): Promise<{ institute: Institute; user: SessionUser }> {
  const cleanCode = (
    params.instituteCode.trim() ||
    `${params.instituteName.trim().slice(0, 4)}-${Math.floor(100 + Math.random() * 900)}`
  )
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, '');

  const instituteId = `inst-${Date.now()}`;
  const institute: Institute = {
    id: instituteId,
    name: params.instituteName.trim(),
    code: cleanCode,
    tagline: 'One Platform. Every Institution.',
    address: 'Campus Main Building',
    phone: '',
    email: params.adminEmail.toLowerCase(),
    academicYear: params.academicYear?.trim() || '2026–2027',
    logoUrl: '/edunex-logo.png',
    createdAt: new Date().toISOString(),
  };

  const member: FirebaseInstituteMemberDoc = {
    uid: params.uid,
    instituteId,
    displayName: params.adminName.trim(),
    email: params.adminEmail.toLowerCase(),
    role: 'admin',
    linkedStudentIds: [],
  };

  try {
    const batch = writeBatch(db);
    batch.set(
      doc(db, 'institutes', instituteId),
      compactRecord({
        ...institute,
        ownerUid: params.uid,
      })
    );
    batch.set(doc(db, 'institutes', instituteId, 'members', params.uid), member);
    batch.set(doc(db, 'users', params.uid), {
      uid: params.uid,
      activeInstituteId: instituteId,
      email: params.adminEmail.toLowerCase(),
      displayName: params.adminName.trim(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `institutes/${instituteId}`);
  }

  return {
    institute,
    user: {
      id: params.uid,
      instituteId,
      displayName: member.displayName,
      email: member.email,
      role: 'admin',
      linkedStudentIds: [],
    },
  };
}

export async function joinOrLoadInstituteInFirestore(params: {
  uid: string;
  displayName: string;
  email: string;
  instituteCode: string;
  requestedRole: UserRole;
  admissionNo?: string;
}): Promise<{ institute: Institute; user: SessionUser }> {
  const instPath = 'institutes';
  let institute: Institute | null = null;
  try {
    const q = query(
      collection(db, instPath),
      where('code', '==', params.instituteCode.trim().toUpperCase()),
      limit(1)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      const d = snap.docs[0];
      institute = { id: d.id, ...(d.data() as Omit<Institute, 'id'>) };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, instPath);
  }

  if (!institute) {
    throw new Error(`No school found with code ${params.instituteCode}`);
  }

  const memberPath = `institutes/${institute.id}/members/${params.uid}`;
  try {
    const existingMember = await getDoc(doc(db, 'institutes', institute.id, 'members', params.uid));
    if (existingMember.exists()) {
      const m = existingMember.data() as FirebaseInstituteMemberDoc;
      return {
        institute,
        user: {
          id: params.uid,
          instituteId: institute.id,
          displayName: m.displayName,
          email: m.email,
          role: m.role,
          linkedStudentIds: m.linkedStudentIds || [],
          teacherId: m.teacherId,
          studentId: m.studentId,
        },
      };
    }

    const member: FirebaseInstituteMemberDoc = compactRecord({
      uid: params.uid,
      instituteId: institute.id,
      displayName: params.displayName,
      email: params.email.toLowerCase(),
      role: params.requestedRole === 'admin' ? 'teacher' : params.requestedRole,
      linkedStudentIds: params.admissionNo ? [params.admissionNo.trim()] : [],
      studentId:
        params.requestedRole === 'student' && params.admissionNo
          ? params.admissionNo.trim()
          : undefined,
    }) as unknown as FirebaseInstituteMemberDoc;

    // Single writeBatch commit (1 atomic network trip instead of 2 sequential setDocs)
    const batch = writeBatch(db);
    batch.set(doc(db, 'institutes', institute.id, 'members', params.uid), member);
    batch.set(
      doc(db, 'users', params.uid),
      {
        uid: params.uid,
        activeInstituteId: institute.id,
        email: params.email.toLowerCase(),
        displayName: params.displayName,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();

    return {
      institute,
      user: {
        id: params.uid,
        instituteId: institute.id,
        displayName: member.displayName,
        email: member.email,
        role: member.role,
        linkedStudentIds: member.linkedStudentIds || [],
        studentId: member.studentId,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, memberPath);
  }
}

export async function loadUserActiveMembership(uid: string): Promise<{
  institute: Institute;
  user: SessionUser;
} | null> {
  const userPath = `users/${uid}`;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    if (!userSnap.exists()) return null;
    const activeInstituteId = String(userSnap.data()?.activeInstituteId || '');
    if (!activeInstituteId) return null;

    const [instSnap, memSnap] = await Promise.all([
      getDoc(doc(db, 'institutes', activeInstituteId)),
      getDoc(doc(db, 'institutes', activeInstituteId, 'members', uid)),
    ]);
    if (!instSnap.exists() || !memSnap.exists()) return null;
    const institute = { id: instSnap.id, ...(instSnap.data() as Omit<Institute, 'id'>) };
    const m = memSnap.data() as FirebaseInstituteMemberDoc;

    return {
      institute,
      user: {
        id: uid,
        instituteId: activeInstituteId,
        displayName: m.displayName,
        email: m.email,
        role: m.role,
        linkedStudentIds: m.linkedStudentIds || [],
        teacherId: m.teacherId,
        studentId: m.studentId,
      },
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, userPath);
  }
}

/**
 * Loads ONLY role-required subcollections with bounded `where()` + `limit()`
 * filters so students/parents/teachers do not incur unused read units.
 */
export async function loadBundleFromFirestore(
  instituteId: string,
  user: SessionUser,
  r2Configured: boolean
): Promise<InstituteBundle> {
  const base = `institutes/${instituteId}`;
  const allowedList = Array.from(
    new Set(user.role === 'student' && user.studentId ? [user.studentId] : user.linkedStudentIds)
  ).slice(0, 10);
  const allowedIds = new Set(allowedList);
  const isRestricted = user.role === 'parent' || user.role === 'student';
  const isAdmin = user.role === 'admin';
  const isStaff = user.role === 'admin' || user.role === 'teacher';

  try {
    const instSnap = await getDoc(doc(db, 'institutes', instituteId));
    if (!instSnap.exists()) {
      throw new Error('School workspace not found.');
    }
    const institute = { id: instSnap.id, ...(instSnap.data() as Omit<Institute, 'id'>) };

    const isTeacher = user.role === 'teacher';

    // Load classes, subjects, timetable first for teachers so students/fees are strictly scoped
    const [classesSnap, subjectsSnap, timetableSnap] = await Promise.all([
      getDocs(query(collection(db, `${base}/classes`), limit(50))),
      getDocs(query(collection(db, `${base}/subjects`), limit(80))),
      getDocs(query(collection(db, `${base}/timetable`), limit(120))),
    ]);

    const allClasses = classesSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ClassSection, 'id'>),
    }));
    const allSubjects = subjectsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<SubjectRecord, 'id'>),
    }));
    const allTimetable = timetableSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<TimetableSlot, 'id'>),
    }));

    const teacherInchargeClassList = isTeacher
      ? getTeacherInchargeClassIds(user.teacherId, allClasses).slice(0, 30)
      : [];
    const teacherInchargeClassSet = new Set(teacherInchargeClassList);

    const teacherAssignedClassList = isTeacher
      ? getTeacherAssignedClassIds({
          teacherId: user.teacherId,
          classes: allClasses,
          timetable: allTimetable,
          subjects: allSubjects,
        }).slice(0, 30)
      : [];
    const teacherAssignedClassSet = new Set(teacherAssignedClassList);
    const viewAllForGrading =
      isTeacher && teacherInchargeClassList.length === 0 && teacherAssignedClassList.length === 0;

    const studentsQuery = isAdmin || viewAllForGrading
      ? getDocs(query(collection(db, `${base}/students`), limit(500)))
      : isTeacher
      ? teacherAssignedClassList.length > 0
        ? getDocs(
            query(
              collection(db, `${base}/students`),
              where('classId', 'in', teacherAssignedClassList),
              limit(500)
            )
          )
        : emptySnap()
      : allowedList.length > 0
      ? getDocs(query(collection(db, `${base}/students`), where('id', 'in', allowedList), limit(10)))
      : emptySnap();

    const attendanceQuery = isAdmin
      ? getDocs(query(collection(db, `${base}/attendance`), limit(150)))
      : isTeacher
      ? teacherInchargeClassList.length > 0
        ? getDocs(
            query(
              collection(db, `${base}/attendance`),
              where('classId', 'in', teacherInchargeClassList),
              limit(150)
            )
          )
        : emptySnap()
      : allowedList.length > 0
      ? getDocs(
          query(
            collection(db, `${base}/attendance`),
            where('studentId', 'in', allowedList),
            limit(60)
          )
        )
      : emptySnap();

    const gradesQuery = isAdmin || viewAllForGrading
      ? getDocs(query(collection(db, `${base}/grades`), limit(150)))
      : isTeacher
      ? teacherAssignedClassList.length > 0
        ? getDocs(
            query(
              collection(db, `${base}/grades`),
              where('classId', 'in', teacherAssignedClassList),
              limit(150)
            )
          )
        : emptySnap()
      : allowedList.length > 0
      ? getDocs(
          query(
            collection(db, `${base}/grades`),
            where('studentId', 'in', allowedList),
            limit(60)
          )
        )
      : emptySnap();

    const feesQuery = isAdmin
      ? getDocs(query(collection(db, `${base}/fees`), limit(100)))
      : isTeacher
      ? teacherInchargeClassList.length > 0
        ? getDocs(
            query(
              collection(db, `${base}/fees`),
              where('classId', 'in', teacherInchargeClassList),
              limit(100)
            )
          )
        : emptySnap()
      : isRestricted && allowedList.length > 0
      ? getDocs(
          query(
            collection(db, `${base}/fees`),
            where('studentId', 'in', allowedList),
            limit(30)
          )
        )
      : emptySnap();

    // Staff payroll is strictly admin-only
    const payrollQuery = isAdmin
      ? getDocs(query(collection(db, `${base}/payroll`), limit(60)))
      : emptySnap();

    const teacherAttQuery = isAdmin
      ? getDocs(query(collection(db, `${base}/teacherAttendance`), limit(60)))
      : isTeacher && user.teacherId
      ? getDocs(
          query(
            collection(db, `${base}/teacherAttendance`),
            where('teacherId', '==', user.teacherId),
            limit(31)
          )
        )
      : emptySnap();

    const leaveQuery = isStaff
      ? getDocs(query(collection(db, `${base}/leaveRequests`), limit(60)))
      : allowedList.length > 0
      ? getDocs(
          query(
            collection(db, `${base}/leaveRequests`),
            where('studentId', 'in', allowedList),
            limit(20)
          )
        )
      : emptySnap();

    const classTestsQuery = isAdmin || viewAllForGrading
      ? getDocs(query(collection(db, `${base}/classTests`), limit(100)))
      : isTeacher
      ? teacherAssignedClassList.length > 0
        ? getDocs(
            query(
              collection(db, `${base}/classTests`),
              where('classId', 'in', teacherAssignedClassList),
              limit(100)
            )
          )
        : emptySnap()
      : emptySnap();

    const [
      studentsSnap,
      attendanceSnap,
      leaveSnap,
      gradesSnap,
      classTestsSnap,
      homeworkSnap,
      feesSnap,
      teachersSnap,
      payrollSnap,
      teacherAttSnap,
      eventsSnap,
      announcementsSnap,
    ] = await Promise.all([
      studentsQuery,
      attendanceQuery,
      leaveQuery,
      gradesQuery,
      classTestsQuery,
      isRestricted
        ? emptySnap()
        : getDocs(query(collection(db, `${base}/homework`), limit(60))),
      feesQuery,
      getDocs(query(collection(db, `${base}/teachers`), limit(50))),
      payrollQuery,
      teacherAttQuery,
      getDocs(query(collection(db, `${base}/calendarEvents`), limit(60))),
      getDocs(query(collection(db, `${base}/announcements`), limit(30))),
    ]);

    const students = studentsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StudentRecord, 'id'>),
    }));
    const scopedStudents = isRestricted
      ? students.filter((s) => allowedIds.has(s.id))
      : isTeacher && !viewAllForGrading
      ? students.filter((s) => teacherAssignedClassSet.has(s.classId))
      : students;
    const scopedStudentIds = new Set(scopedStudents.map((s) => s.id));
    const myClassIds = new Set(scopedStudents.map((s) => s.classId));
    const myClassList = Array.from(myClassIds).slice(0, 30);

    const [restrictedClassTestsSnap, restrictedHomeworkSnap] =
      isRestricted && myClassList.length > 0
        ? await Promise.all([
            getDocs(
              query(
                collection(db, `${base}/classTests`),
                where('classId', 'in', myClassList),
                limit(60)
              )
            ),
            getDocs(
              query(
                collection(db, `${base}/homework`),
                where('classId', 'in', myClassList),
                limit(60)
              )
            ),
          ])
        : [null, null];

    const finalClassTestsSnap = restrictedClassTestsSnap ?? classTestsSnap;
    const finalHomeworkSnap = restrictedHomeworkSnap ?? homeworkSnap;

    return {
      institute,
      classes: allClasses.filter((c) => !isRestricted || myClassIds.has(c.id)),
      subjects: allSubjects,
      timetable: allTimetable.filter((t) => !isRestricted || myClassIds.has(t.classId)),
      students: scopedStudents,
      attendance: attendanceSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
        .filter((a) =>
          isRestricted
            ? allowedIds.has(a.studentId)
            : isTeacher
            ? scopedStudentIds.has(a.studentId)
            : true
        ),
      leaveRequests: leaveSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<LeaveRequest, 'id'>) }))
        .filter(
          (l) =>
            isAdmin ||
            (isStaff && l.requesterRole !== 'teacher') ||
            l.teacherId === user.teacherId ||
            (l.studentId && allowedIds.has(l.studentId))
        ),
      grades: gradesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<GradeRecord, 'id'>) }))
        .filter((g) =>
          isRestricted
            ? allowedIds.has(g.studentId)
            : isTeacher
            ? scopedStudentIds.has(g.studentId)
            : true
        ),
      classTests: finalClassTestsSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<ClassTest, 'id'>) }))
        .filter((t) =>
          isRestricted
            ? myClassIds.has(t.classId)
            : isTeacher && !viewAllForGrading
            ? teacherAssignedClassSet.has(t.classId)
            : true
        )
        .map((t) => {
          if (!isRestricted || !t.seenBy) return t;
          const scopedSeen: NonNullable<ClassTest['seenBy']> = {};
          for (const [sid, receipt] of Object.entries(t.seenBy)) {
            if (allowedIds.has(sid)) scopedSeen[sid] = receipt;
          }
          return { ...t, seenBy: scopedSeen };
        }),
      homework: finalHomeworkSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<HomeworkAssignment, 'id'>) }))
        .filter((h) => !isRestricted || myClassIds.has(h.classId))
        .map((h) => {
          if (!isRestricted || !h.seenBy) return h;
          const scopedSeen: NonNullable<HomeworkAssignment['seenBy']> = {};
          for (const [sid, receipt] of Object.entries(h.seenBy)) {
            if (allowedIds.has(sid)) scopedSeen[sid] = receipt;
          }
          return { ...h, seenBy: scopedSeen };
        }),
      fees: feesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<FeeInvoice, 'id'>) }))
        .filter((f) =>
          isAdmin
            ? true
            : isTeacher
            ? Boolean(f.classId && teacherInchargeClassSet.has(f.classId)) ||
              scopedStudents.some((s) => s.id === f.studentId && teacherInchargeClassSet.has(s.classId))
            : isRestricted && allowedIds.has(f.studentId)
        ),
      teachers: teachersSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<TeacherProfile, 'id'>),
      })),
      payroll: isAdmin
        ? payrollSnap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<PayrollRecord, 'id'>),
          }))
        : [],
      teacherAttendance: teacherAttSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<TeacherAttendanceRecord, 'id'>) }))
        .filter((t) => isAdmin || t.teacherId === user.teacherId),
      calendarEvents: eventsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<CalendarEvent, 'id'>),
      })),
      announcements: announcementsSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Announcement, 'id'>),
      })),
      r2Configured,
      lastSyncedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, base);
  }
}

export async function syncMutationToFirestore(
  instituteId: string,
  user: SessionUser,
  m: PendingSyncMutation
): Promise<void> {
  const base = `institutes/${instituteId}`;
  const p = (m.payload || {}) as Record<string, unknown>;

  try {
    switch (m.type) {
      case 'UPSERT_ATTENDANCE': {
        const rec = p as unknown as AttendanceRecord;
        const id = rec.id || `att-${rec.studentId}-${rec.date}`;
        await setDoc(
          doc(db, `${base}/attendance`, id),
          compactRecord({
            ...rec,
            id,
            instituteId,
            updatedAt: new Date().toISOString(),
          }),
          { merge: true }
        );
        break;
      }
      case 'UPSERT_BATCH_ATTENDANCE': {
        const entries = Array.isArray(p.entries)
          ? (p.entries as Array<Partial<AttendanceRecord>>)
          : [];
        const nowIso = new Date().toISOString();
        const valid = entries.filter((rec) => Boolean(rec.studentId && rec.date && rec.classId && rec.status));
        for (let i = 0; i < valid.length; i += 400) {
          const chunk = valid.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const rec of chunk) {
            const id = rec.id || `att-${rec.studentId}-${rec.date}`;
            batch.set(
              doc(db, `${base}/attendance`, id),
              compactRecord({
                id,
                instituteId,
                studentId: String(rec.studentId),
                classId: String(rec.classId),
                date: String(rec.date),
                status: rec.status,
                markedBy: user.teacherId || user.id,
                note: rec.note ? String(rec.note).trim().slice(0, 200) : undefined,
                updatedAt: nowIso,
              }),
              { merge: true }
            );
          }
          await batch.commit();
        }
        break;
      }
      case 'SUBMIT_LEAVE_REQUEST': {
        const rec = p as unknown as Partial<LeaveRequest>;
        const id = rec.id || `lv-${Date.now()}`;
        await setDoc(
          doc(db, `${base}/leaveRequests`, id),
          compactRecord({
            id,
            instituteId,
            requesterRole: rec.requesterRole || 'student',
            studentId: rec.studentId ? String(rec.studentId) : undefined,
            teacherId: rec.teacherId ? String(rec.teacherId) : undefined,
            applicantName: String(rec.applicantName || user.displayName).slice(0, 80),
            category: rec.category || 'sick',
            startDate: String(rec.startDate || '').slice(0, 16),
            endDate: String(rec.endDate || '').slice(0, 16),
            reason: String(rec.reason || '').slice(0, 320),
            status: 'pending',
            createdAt: new Date().toISOString().slice(0, 10),
          })
        );
        break;
      }
      case 'REVIEW_LEAVE_REQUEST': {
        const id = String(p.id || '');
        const nextStatus = p.status === 'approved' ? 'approved' : 'rejected';
        const patch = compactRecord({
          status: nextStatus,
          reviewedBy: user.displayName,
          reviewedAt: new Date().toISOString().slice(0, 10),
          reviewNote: typeof p.reviewNote === 'string' ? p.reviewNote.trim().slice(0, 200) : undefined,
        });
        const leaveRef = doc(db, `${base}/leaveRequests`, id);
        await updateDoc(leaveRef, patch);

        if (nextStatus === 'approved') {
          const leaveSnap = await getDoc(leaveRef);
          const leaveData = leaveSnap.exists() ? (leaveSnap.data() as Partial<LeaveRequest>) : null;
          if (
            leaveData &&
            leaveData.requesterRole !== 'teacher' &&
            leaveData.studentId &&
            leaveData.startDate &&
            leaveData.endDate
          ) {
            const stuRef = doc(db, `${base}/students`, leaveData.studentId);
            const [stuSnap, calSnap] = await Promise.all([
              getDoc(stuRef),
              getDocs(
                query(
                  collection(db, `${base}/calendarEvents`),
                  where('category', '==', 'holiday'),
                  limit(200)
                )
              ),
            ]);
            const classId = stuSnap.exists() ? String((stuSnap.data() as Partial<StudentRecord>).classId || '') : '';
            if (classId) {
              const holidays = calSnap.docs.map((d) => d.data() as CalendarEvent);
              const workingDates = enumerateWorkingLeaveDates(
                leaveData.startDate,
                leaveData.endDate,
                holidays
              );
              if (workingDates.length > 0) {
                const nowIso = new Date().toISOString();
                const cleanReason = leaveData.reason?.trim().slice(0, 160);
                const autoNote = cleanReason ? `Approved leave: ${cleanReason}` : 'Approved leave';
                const attSnaps = await Promise.all(
                  workingDates.map((dateIso) =>
                    getDoc(doc(db, `${base}/attendance`, `att-${leaveData.studentId}-${dateIso}`))
                  )
                );
                const batch = writeBatch(db);
                let writes = 0;
                workingDates.forEach((dateIso, idx) => {
                  const snap = attSnaps[idx];
                  const attRef = doc(db, `${base}/attendance`, `att-${leaveData.studentId}-${dateIso}`);
                  if (snap.exists()) {
                    const existing = snap.data() as Partial<AttendanceRecord>;
                    if (existing.status === 'absent') {
                      batch.set(
                        attRef,
                        compactRecord({
                          ...existing,
                          status: 'excused',
                          note: existing.note?.trim() ? existing.note : autoNote,
                          markedBy: user.teacherId || user.id,
                          updatedAt: nowIso,
                        }),
                        { merge: true }
                      );
                      writes += 1;
                    }
                  } else {
                    batch.set(
                      attRef,
                      compactRecord({
                        id: `att-${leaveData.studentId}-${dateIso}`,
                        instituteId,
                        studentId: leaveData.studentId!,
                        classId,
                        date: dateIso,
                        status: 'excused',
                        note: autoNote,
                        markedBy: user.teacherId || user.id,
                        updatedAt: nowIso,
                      }),
                      { merge: true }
                    );
                    writes += 1;
                  }
                });
                if (writes > 0) {
                  await batch.commit();
                }
              }
            }
          }
        }
        break;
      }
      case 'UPSERT_TIMETABLE_SLOT': {
        const rec = p as unknown as Partial<TimetableSlot>;
        const dayOfWeek = rec.dayOfWeek && VALID_DAYS.includes(rec.dayOfWeek) ? rec.dayOfWeek : 'Mon';
        const periodNumber = Math.max(1, Math.min(12, Number(rec.periodNumber ?? 1)));
        const id = rec.id || `tt-${rec.classId}-${dayOfWeek}-${periodNumber}`;
        await setDoc(
          doc(db, `${base}/timetable`, id),
          compactRecord({
            id,
            instituteId,
            classId: String(rec.classId || ''),
            dayOfWeek,
            periodNumber,
            startTime: String(rec.startTime || '08:30').slice(0, 10),
            endTime: String(rec.endTime || '09:15').slice(0, 10),
            subject: String(rec.subject || '').slice(0, 80),
            teacherId: rec.teacherId ? String(rec.teacherId) : undefined,
            room: rec.room ? String(rec.room).slice(0, 40) : undefined,
          }),
          { merge: true }
        );
        break;
      }
      case 'DELETE_TIMETABLE_SLOT': {
        await deleteDoc(doc(db, `${base}/timetable`, String(p.id || '')));
        break;
      }
      case 'UPSERT_GRADE': {
        const rec = p as unknown as Partial<GradeRecord>;
        const score = Number(rec.score ?? 0);
        const maxScore = Math.max(1, Number(rec.maxScore ?? 100));
        const comp = computeLetterAndGpa(score, maxScore);
        const id = rec.id || `grd-${Date.now()}`;
        await setDoc(
          doc(db, `${base}/grades`, id),
          compactRecord({
            ...rec,
            id,
            instituteId,
            score,
            maxScore,
            percentage: comp.percentage,
            letterGrade: comp.letterGrade,
            gpaPoints: comp.gpaPoints,
            gradedAt: rec.gradedAt || new Date().toISOString().slice(0, 10),
          }),
          { merge: true }
        );
        break;
      }
      case 'UPSERT_BATCH_GRADES': {
        const entries = Array.isArray(p.entries)
          ? (p.entries as Array<Partial<GradeRecord>>)
          : [];
        const valid = entries.filter((rec) => Boolean(rec.studentId && rec.subject && rec.assessmentName));
        for (let i = 0; i < valid.length; i += 400) {
          const chunk = valid.slice(i, i + 400);
          const batch = writeBatch(db);
          for (const rec of chunk) {
            const score = Number(rec.score ?? 0);
            const maxScore = Math.max(1, Number(rec.maxScore ?? 100));
            const comp = computeLetterAndGpa(score, maxScore);
            const id =
              rec.id ||
              `grd-${rec.studentId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            batch.set(
              doc(db, `${base}/grades`, id),
              compactRecord({
                ...rec,
                id,
                instituteId,
                score,
                maxScore,
                percentage: comp.percentage,
                letterGrade: comp.letterGrade,
                gpaPoints: comp.gpaPoints,
                gradedAt: rec.gradedAt || new Date().toISOString().slice(0, 10),
              })
            );
          }
          await batch.commit();
        }
        break;
      }
      case 'DELETE_GRADE': {
        await deleteDoc(doc(db, `${base}/grades`, String(p.id || '')));
        break;
      }
      case 'UPSERT_CLASS_TEST': {
        const rec = p as unknown as Partial<ClassTest>;
        if (!rec.classId || !rec.title || !String(rec.title).trim()) break;
        const id = rec.id || `tst-${Date.now()}`;
        const cleanSubjects: ClassTestSubject[] = Array.isArray(rec.subjects)
          ? rec.subjects
              .map((s) => ({
                subject: String(s?.subject || '').trim().slice(0, 80),
                maxScore: Math.max(1, Math.min(1000, Number(s?.maxScore ?? 100))),
              }))
              .filter((s) => Boolean(s.subject))
              .slice(0, 30)
          : [];
        if (cleanSubjects.length === 0) break;
        const nowIso = new Date().toISOString();
        await setDoc(
          doc(db, `${base}/classTests`, id),
          compactRecord({
            id,
            instituteId,
            classId: String(rec.classId),
            title: String(rec.title).trim().slice(0, 120),
            assessmentType: rec.assessmentType || 'test',
            term: String(rec.term || 'Term 3').slice(0, 40),
            testDate: String(rec.testDate || nowIso.slice(0, 10)).slice(0, 16),
            subjects: cleanSubjects,
            passingScore:
              rec.passingScore !== undefined
                ? Math.max(1, Math.min(100, Number(rec.passingScore)))
                : undefined,
            status: rec.status === 'conducted' ? 'conducted' : 'scheduled',
            notes: rec.notes ? String(rec.notes).trim().slice(0, 300) : undefined,
            createdBy: user.teacherId || user.id,
            createdAt: rec.createdAt ? String(rec.createdAt).slice(0, 40) : nowIso,
            updatedAt: nowIso,
          }),
          { merge: true }
        );
        break;
      }
      case 'DELETE_CLASS_TEST': {
        const id = String(p.id || '');
        const deleteGrades = p.deleteGrades === true;
        const targetClassId = String(p.classId || '');
        const targetTitle = String(p.title || '').trim().toLowerCase();
        await deleteDoc(doc(db, `${base}/classTests`, id));
        if (deleteGrades && targetClassId && targetTitle) {
          const gradesSnap = await getDocs(
            query(
              collection(db, `${base}/grades`),
              where('classId', '==', targetClassId),
              limit(400)
            )
          );
          const batch = writeBatch(db);
          let hasDeletes = false;
          for (const gDoc of gradesSnap.docs) {
            const gData = gDoc.data() as Partial<GradeRecord>;
            if (String(gData.assessmentName || '').trim().toLowerCase() === targetTitle) {
              batch.delete(gDoc.ref);
              hasDeletes = true;
            }
          }
          if (hasDeletes) {
            await batch.commit();
          }
        }
        break;
      }
      case 'UPSERT_HOMEWORK': {
        const rec = p as unknown as Partial<HomeworkAssignment>;
        const id = rec.id || `hw-${Date.now()}`;
        const { seenBy: _omitSeenBy, ...restRec } = rec;
        void _omitSeenBy;
        await setDoc(
          doc(db, `${base}/homework`, id),
          compactRecord({
            ...restRec,
            id,
            instituteId,
            teacherName: user.displayName,
            submissions: rec.submissions || {},
            createdAt: rec.createdAt || new Date().toISOString().slice(0, 10),
          }),
          { merge: true }
        );
        break;
      }
      case 'TOGGLE_HOMEWORK_SUBMISSION': {
        const homeworkId = String(p.homeworkId || '');
        const studentId = String(p.studentId || '');
        const status = String(p.status || 'pending');
        const note = typeof p.note === 'string' && p.note.trim() ? p.note.trim().slice(0, 240) : undefined;
        await updateDoc(doc(db, `${base}/homework`, homeworkId), {
          [`submissions.${studentId}`]: compactRecord({
            status,
            ...(status === 'submitted' ? { submittedAt: new Date().toISOString().slice(0, 10) } : {}),
            ...(note ? { note } : {}),
          }),
        });
        break;
      }
      case 'MARK_HOMEWORK_SEEN': {
        const homeworkId = String(p.homeworkId || '');
        const studentId = String(p.studentId || '');
        if (!homeworkId || !studentId) break;
        await updateDoc(doc(db, `${base}/homework`, homeworkId), {
          [`seenBy.${studentId}`]: compactRecord({
            seenAt: new Date().toISOString(),
            seenByRole: user.role === 'parent' ? 'parent' : 'student',
            seenByName: user.displayName ? user.displayName.trim().slice(0, 80) : undefined,
          }),
        });
        break;
      }
      case 'MARK_CLASS_TEST_SEEN': {
        const testId = String(p.testId || '');
        const studentId = String(p.studentId || '');
        if (!testId || !studentId) break;
        await updateDoc(doc(db, `${base}/classTests`, testId), {
          [`seenBy.${studentId}`]: compactRecord({
            seenAt: new Date().toISOString(),
            seenByRole: user.role === 'parent' ? 'parent' : 'student',
            seenByName: user.displayName ? user.displayName.trim().slice(0, 80) : undefined,
          }),
        });
        break;
      }
      case 'UPSERT_FEE': {
        const rec = p as unknown as Partial<FeeInvoice>;
        const id = rec.id || `fee-${Date.now()}`;
        let resolvedClassId = rec.classId ? String(rec.classId) : '';
        if (!resolvedClassId && rec.studentId) {
          const stuSnap = await getDoc(doc(db, `${base}/students`, String(rec.studentId)));
          if (stuSnap.exists()) {
            const stuData = stuSnap.data() as Partial<StudentRecord>;
            if (stuData.classId) resolvedClassId = String(stuData.classId);
          }
        }
        await setDoc(
          doc(db, `${base}/fees`, id),
          compactRecord({
            ...rec,
            ...(resolvedClassId ? { classId: resolvedClassId } : {}),
            id,
            instituteId,
          }),
          { merge: true }
        );
        break;
      }
      case 'REVOKE_FEE': {
        if (user.role !== 'admin') {
          throw new Error('Administrator privileges required to revoke or waive fees.');
        }
        const invoiceId = String(p.id || '');
        if (!invoiceId) break;
        const mode = p.mode === 'revoke_payment' ? 'revoke_payment' : 'waive';
        const reason = typeof p.reason === 'string' ? p.reason : undefined;
        const feeRef = doc(db, `${base}/fees`, invoiceId);
        const snap = await getDoc(feeRef);
        if (snap.exists()) {
          const cur = snap.data() as FeeInvoice;
          const next = applyFeeRevocation(cur, { mode, reason });
          await updateDoc(feeRef, {
            amountDue: next.amountDue,
            discount: next.discount ?? 0,
            amountPaid: next.amountPaid,
            status: next.status,
            waived: next.waived ? true : deleteField(),
            waivedReason: next.waivedReason ? next.waivedReason : deleteField(),
            paymentNote: next.paymentNote ? next.paymentNote : cur.paymentNote ? cur.paymentNote : deleteField(),
            receiptNo: deleteField(),
            paymentMethod: deleteField(),
            paidBy: deleteField(),
            recordedBy: deleteField(),
            paidAt: deleteField(),
          });
        }
        break;
      }
      case 'DELETE_FEE': {
        if (user.role !== 'admin') {
          throw new Error('Administrator privileges required to remove fee invoices.');
        }
        const invoiceId = String(p.id || '');
        if (!invoiceId) break;
        await deleteDoc(doc(db, `${base}/fees`, invoiceId));
        break;
      }
      case 'RECORD_FEE_PAYMENT': {
        const invoiceId = String(p.invoiceId || '');
        const paymentAmount = Math.max(0, Math.round(Number(p.paymentAmount || 0)));
        const paymentMethod = String(p.paymentMethod || 'Bank Transfer');
        const paidBy = String(p.paidBy || '').trim();
        const paymentNote = String(p.paymentNote || '').trim();
        const paidAt = String(p.paidAt || new Date().toISOString().slice(0, 10)).slice(0, 10);
        const snap = await getDoc(doc(db, `${base}/fees`, invoiceId));
        if (snap.exists()) {
          const cur = snap.data() as FeeInvoice;
          const amountDue =
            p.totalAmount !== undefined && Number.isFinite(Number(p.totalAmount)) && Number(p.totalAmount) >= 0
              ? Math.round(Number(p.totalAmount))
              : cur.amountDue;
          const discount =
            p.discount !== undefined && Number.isFinite(Number(p.discount)) && Number(p.discount) >= 0
              ? Math.min(amountDue, Math.round(Number(p.discount)))
              : Math.min(amountDue, Math.round(Number(cur.discount || 0)));
          const netDue = Math.max(0, amountDue - discount);
          const amountPaid = Math.min(netDue, Math.max(0, Math.round(cur.amountPaid) + paymentAmount));
          let resolvedClassId = cur.classId || '';
          if (!resolvedClassId && cur.studentId) {
            const stuSnap = await getDoc(doc(db, `${base}/students`, cur.studentId));
            if (stuSnap.exists()) {
              const stuData = stuSnap.data() as Partial<StudentRecord>;
              if (stuData.classId) resolvedClassId = String(stuData.classId);
            }
          }
          await updateDoc(doc(db, `${base}/fees`, invoiceId), {
            amountDue,
            discount,
            amountPaid,
            status: amountPaid >= netDue ? 'paid' : amountPaid > 0 ? 'partial' : cur.status,
            ...(netDue > 0 && cur.waived
              ? { waived: deleteField(), waivedReason: deleteField() }
              : {}),
            ...(paymentAmount > 0
              ? {
                  paymentMethod,
                  paidAt,
                  receiptNo: cur.receiptNo || `RCP-${Date.now().toString().slice(-5)}`,
                  recordedBy: user.displayName || user.role,
                  ...(paidBy ? { paidBy } : {}),
                }
              : {}),
            ...(paymentNote ? { paymentNote } : {}),
            ...(resolvedClassId && !cur.classId ? { classId: resolvedClassId } : {}),
          });
        }
        break;
      }
      case 'UPSERT_PAYROLL': {
        const rec = p as unknown as Partial<PayrollRecord>;
        const id = rec.id || `pay-${rec.teacherId}-${rec.month}`;
        await setDoc(
          doc(db, `${base}/payroll`, id),
          compactRecord({ ...rec, id, instituteId }),
          { merge: true }
        );
        break;
      }
      case 'UPSERT_TEACHER_ATTENDANCE': {
        const rec = p as unknown as Partial<TeacherAttendanceRecord>;
        const todayIso = new Date().toISOString().slice(0, 10);
        const teacherId = String(rec.teacherId || user.teacherId || '');
        const date = String(rec.date || todayIso).slice(0, 10);
        if (user.role !== 'admin') {
          if (teacherId !== user.teacherId) {
            throw new Error('Teachers can only mark their own attendance');
          }
          if (date !== todayIso) {
            throw new Error('Teachers can only add or edit their attendance for today.');
          }
        }
        const id = rec.id || `tatt-${teacherId}-${date}`;
        await setDoc(
          doc(db, `${base}/teacherAttendance`, id),
          compactRecord({
            ...rec,
            teacherId,
            date,
            id,
            instituteId,
            markedBy: user.displayName || user.id,
            updatedAt: new Date().toISOString(),
          }),
          { merge: true }
        );
        break;
      }
      case 'UPSERT_CALENDAR_EVENT': {
        if (user.role !== 'admin') {
          throw new Error('Administrator privileges required');
        }
        const rec = p as unknown as Partial<CalendarEvent>;
        const id = rec.id || `evt-${Date.now()}`;
        await setDoc(
          doc(db, `${base}/calendarEvents`, id),
          compactRecord({ ...rec, id, instituteId }),
          { merge: true }
        );
        break;
      }
      case 'DELETE_CALENDAR_EVENT': {
        if (user.role !== 'admin') {
          throw new Error('Administrator privileges required');
        }
        await deleteDoc(doc(db, `${base}/calendarEvents`, String(p.id || '')));
        break;
      }
      case 'CREATE_ANNOUNCEMENT': {
        if (user.role !== 'admin') {
          throw new Error('Administrator privileges required');
        }
        const rec = p as unknown as Partial<Announcement>;
        const id = rec.id || `ann-${Date.now()}`;
        await setDoc(
          doc(db, `${base}/announcements`, id),
          compactRecord({
            ...rec,
            id,
            instituteId,
            authorName: user.displayName,
            createdAt: new Date().toISOString(),
          })
        );
        break;
      }
      case 'UPSERT_STUDENT': {
        const rec = p as unknown as Partial<StudentRecord>;
        const id = rec.id || `stu-${Date.now()}`;
        const targetClassId = String(rec.classId || '');
        const resolvedRelation = normalizeGuardianRelation(rec.guardianRelation);
        const hasManualAdmissionNo = Boolean(rec.admissionNo && String(rec.admissionNo).trim());

        let sectionStudents: Array<{ id: string; classId: string; rollNo: string }> = [];
        let resolvedAdmissionNo: string;

        if (hasManualAdmissionNo && targetClassId) {
          const sectionSnap = await getDocs(
            query(
              collection(db, `${base}/students`),
              where('classId', '==', targetClassId),
              limit(500)
            )
          );
          sectionStudents = sectionSnap.docs.map((d) => {
            const data = d.data() as Partial<StudentRecord>;
            return {
              id: d.id,
              classId: String(data.classId || targetClassId),
              rollNo: String(data.rollNo || ''),
            };
          });
          resolvedAdmissionNo = String(rec.admissionNo).trim();
        } else if (hasManualAdmissionNo) {
          resolvedAdmissionNo = String(rec.admissionNo).trim();
        } else {
          const allStudentsSnap = await getDocs(
            query(collection(db, `${base}/students`), limit(1000))
          );
          const allStudents = allStudentsSnap.docs.map((d) => {
            const data = d.data() as Partial<StudentRecord>;
            return {
              id: d.id,
              admissionNo: String(data.admissionNo || ''),
              classId: String(data.classId || ''),
              rollNo: String(data.rollNo || ''),
            };
          });
          const existingSelf = allStudents.find((s) => s.id === id);
          resolvedAdmissionNo = resolveStudentAdmissionNo({
            requestedAdmissionNo: rec.admissionNo,
            existingAdmissionNo: existingSelf?.admissionNo,
            students: allStudents,
            excludeStudentId: existingSelf ? id : undefined,
          });
          if (targetClassId) {
            if (allStudentsSnap.size < 1000) {
              sectionStudents = allStudents
                .filter((s) => s.classId === targetClassId)
                .map((s) => ({ id: s.id, classId: s.classId, rollNo: s.rollNo }));
            } else {
              const sectionSnap = await getDocs(
                query(
                  collection(db, `${base}/students`),
                  where('classId', '==', targetClassId),
                  limit(500)
                )
              );
              sectionStudents = sectionSnap.docs.map((d) => {
                const data = d.data() as Partial<StudentRecord>;
                return {
                  id: d.id,
                  classId: String(data.classId || targetClassId),
                  rollNo: String(data.rollNo || ''),
                };
              });
            }
          }
        }
        if (targetClassId) {
          const existingDoc = sectionStudents.find((s) => s.id === id);
          const requestedRoll = String(rec.rollNo ?? '').trim();
          const rollValidation = validateSectionRollNo({
            students: sectionStudents,
            classId: targetClassId,
            targetRollNo: requestedRoll,
            excludeStudentId: existingDoc ? id : undefined,
          });
          if (!rollValidation.valid) {
            throw new Error(rollValidation.error || 'Invalid roll number for this section.');
          }
          const resolvedRollNo = rollValidation.normalizedRollNo;
          const rollShifts = computeRollNoShifts({
            students: sectionStudents,
            classId: targetClassId,
            targetRollNo: resolvedRollNo,
            excludeStudentId: existingDoc ? id : undefined,
          });
          if (rollShifts.length > 0) {
            const batch = writeBatch(db);
            for (const shift of rollShifts) {
              batch.set(
                doc(db, `${base}/students`, shift.studentId),
                { rollNo: shift.nextRollNo },
                { merge: true }
              );
            }
            batch.set(
              doc(db, `${base}/students`, id),
              compactRecord({
                ...rec,
                admissionNo: resolvedAdmissionNo,
                guardianRelation: resolvedRelation,
                rollNo: resolvedRollNo,
                bloodGroup: rec.bloodGroup || 'Not Set',
                id,
                instituteId,
              }),
              { merge: true }
            );
            await batch.commit();
            break;
          }
          await setDoc(
            doc(db, `${base}/students`, id),
            compactRecord({
              ...rec,
              admissionNo: resolvedAdmissionNo,
              guardianRelation: resolvedRelation,
              rollNo: resolvedRollNo,
              bloodGroup: rec.bloodGroup || 'Not Set',
              id,
              instituteId,
            }),
            { merge: true }
          );
          break;
        }
        await setDoc(
          doc(db, `${base}/students`, id),
          compactRecord({
            ...rec,
            admissionNo: resolvedAdmissionNo,
            guardianRelation: resolvedRelation,
            bloodGroup: rec.bloodGroup || 'Not Set',
            id,
            instituteId,
          }),
          { merge: true }
        );
        break;
      }
      case 'DELETE_STUDENT': {
        await deleteDoc(doc(db, `${base}/students`, String(p.id || '')));
        break;
      }
      case 'UPSERT_TEACHER': {
        const { classTeacherSectionIds, ...teacherFields } = p as Partial<TeacherProfile> & {
          classTeacherSectionIds?: string[];
        };
        const id = teacherFields.id || `tch-${Date.now()}`;
        const batch = writeBatch(db);
        batch.set(
          doc(db, `${base}/teachers`, id),
          compactRecord({ ...teacherFields, id, instituteId }),
          { merge: true }
        );
        if (Array.isArray(classTeacherSectionIds)) {
          const assignedIds = new Set(classTeacherSectionIds.map((cid) => String(cid)));
          const classesSnap = await getDocs(collection(db, `${base}/classes`));
          for (const clsDoc of classesSnap.docs) {
            const clsData = clsDoc.data() as Partial<ClassSection>;
            if (assignedIds.has(clsDoc.id)) {
              if (clsData.classTeacherId !== id) {
                batch.set(clsDoc.ref, { classTeacherId: id }, { merge: true });
              }
            } else if (clsData.classTeacherId === id) {
              batch.set(clsDoc.ref, { classTeacherId: '' }, { merge: true });
            }
          }
        }
        await batch.commit();
        break;
      }
      case 'DELETE_TEACHER': {
        await deleteDoc(doc(db, `${base}/teachers`, String(p.id || '')));
        break;
      }
      case 'UPSERT_CLASS': {
        const rec = p as unknown as Partial<ClassSection>;
        const id = rec.id || `cls-${Date.now()}`;
        await setDoc(
          doc(db, `${base}/classes`, id),
          compactRecord({ ...rec, id, instituteId }),
          { merge: true }
        );
        break;
      }
      case 'DELETE_CLASS': {
        await deleteDoc(doc(db, `${base}/classes`, String(p.id || '')));
        break;
      }
      case 'UPSERT_SUBJECT': {
        const rec = p as unknown as Partial<SubjectRecord>;
        const id = rec.id || `sub-${Date.now()}`;
        await setDoc(
          doc(db, `${base}/subjects`, id),
          compactRecord({ ...rec, id, instituteId }),
          { merge: true }
        );
        break;
      }
      case 'DELETE_SUBJECT': {
        await deleteDoc(doc(db, `${base}/subjects`, String(p.id || '')));
        break;
      }
      case 'UPDATE_INSTITUTE': {
        const patch = { ...p } as Record<string, unknown>;
        if (patch.portalLoginAccess !== undefined) {
          patch.portalLoginAccess = normalizePortalLoginAccess(patch.portalLoginAccess);
        }
        await updateDoc(doc(db, 'institutes', instituteId), compactRecord(patch));
        break;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${base}/${m.type}`);
  }
}
