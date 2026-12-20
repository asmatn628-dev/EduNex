import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  ClassSection,
  FeeInvoice,
  GradeRecord,
  HomeworkAssignment,
  Institute,
  InstituteBundle,
  PayrollRecord,
  PendingSyncMutation,
  SessionUser,
  StudentRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
  UserRole,
} from '../types/school';
import { computeLetterAndGpa } from '../utils/grading';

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
    tagline: 'Academic Excellence & Community',
    address: 'Campus Main Building',
    phone: '',
    email: params.adminEmail.toLowerCase(),
    academicYear: params.academicYear?.trim() || '2026–2027',
    logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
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

  const classId = `cls-${Date.now()}`;
  const starterClass: ClassSection = {
    id: classId,
    instituteId,
    name: 'Grade 10 - Section A',
    gradeLevel: 'Grade 10',
    section: 'A',
    classTeacherId: '',
    room: 'Room 101',
    subjects: ['Mathematics', 'Physics', 'English Literature', 'Chemistry'],
    academicYear: institute.academicYear,
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'institutes', instituteId), {
      ...institute,
      ownerUid: params.uid,
      createdAtServer: serverTimestamp(),
    });
    batch.set(doc(db, 'institutes', instituteId, 'members', params.uid), member);
    batch.set(doc(db, 'users', params.uid), {
      uid: params.uid,
      activeInstituteId: instituteId,
      email: params.adminEmail.toLowerCase(),
      displayName: params.adminName.trim(),
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'institutes', instituteId, 'classes', classId), starterClass);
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
    throw new Error(`No institute found in Firestore with code ${params.instituteCode}`);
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

    const member: FirebaseInstituteMemberDoc = {
      uid: params.uid,
      instituteId: institute.id,
      displayName: params.displayName,
      email: params.email.toLowerCase(),
      role: params.requestedRole === 'admin' ? 'teacher' : params.requestedRole,
      linkedStudentIds: params.admissionNo ? [params.admissionNo.trim()] : [],
      studentId: params.requestedRole === 'student' && params.admissionNo ? params.admissionNo.trim() : undefined,
    };

    await setDoc(doc(db, 'institutes', institute.id, 'members', params.uid), member);
    await setDoc(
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

    return {
      institute,
      user: {
        id: params.uid,
        instituteId: institute.id,
        displayName: member.displayName,
        email: member.email,
        role: member.role,
        linkedStudentIds: member.linkedStudentIds,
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

    const instSnap = await getDoc(doc(db, 'institutes', activeInstituteId));
    if (!instSnap.exists()) return null;
    const institute = { id: instSnap.id, ...(instSnap.data() as Omit<Institute, 'id'>) };

    const memSnap = await getDoc(doc(db, 'institutes', activeInstituteId, 'members', uid));
    if (!memSnap.exists()) return null;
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

export async function loadBundleFromFirestore(
  instituteId: string,
  user: SessionUser,
  r2Configured: boolean
): Promise<InstituteBundle> {
  const base = `institutes/${instituteId}`;
  try {
    const instSnap = await getDoc(doc(db, 'institutes', instituteId));
    if (!instSnap.exists()) {
      throw new Error('Institute document not found in Firestore database edunex');
    }
    const institute = { id: instSnap.id, ...(instSnap.data() as Omit<Institute, 'id'>) };

    const [
      classesSnap,
      studentsSnap,
      attendanceSnap,
      gradesSnap,
      homeworkSnap,
      feesSnap,
      teachersSnap,
      payrollSnap,
      teacherAttSnap,
      eventsSnap,
      announcementsSnap,
    ] = await Promise.all([
      getDocs(query(collection(db, `${base}/classes`), limit(50))),
      getDocs(query(collection(db, `${base}/students`), limit(100))),
      getDocs(query(collection(db, `${base}/attendance`), limit(200))),
      getDocs(query(collection(db, `${base}/grades`), limit(200))),
      getDocs(query(collection(db, `${base}/homework`), limit(100))),
      getDocs(query(collection(db, `${base}/fees`), limit(100))),
      getDocs(query(collection(db, `${base}/teachers`), limit(50))),
      getDocs(query(collection(db, `${base}/payroll`), limit(100))),
      getDocs(query(collection(db, `${base}/teacherAttendance`), limit(100))),
      getDocs(query(collection(db, `${base}/calendarEvents`), limit(100))),
      getDocs(query(collection(db, `${base}/announcements`), limit(50))),
    ]);

    const students = studentsSnap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StudentRecord, 'id'>),
    }));

    const allowedIds = new Set(
      user.role === 'student' && user.studentId ? [user.studentId] : user.linkedStudentIds
    );
    const isRestricted = user.role === 'parent' || user.role === 'student';

    return {
      institute,
      classes: classesSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ClassSection, 'id'>) })),
      students: isRestricted ? students.filter((s) => allowedIds.has(s.id)) : students,
      attendance: attendanceSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<AttendanceRecord, 'id'>) }))
        .filter((a) => !isRestricted || allowedIds.has(a.studentId)),
      grades: gradesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<GradeRecord, 'id'>) }))
        .filter((g) => !isRestricted || allowedIds.has(g.studentId)),
      homework: homeworkSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<HomeworkAssignment, 'id'>),
      })),
      fees: feesSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<FeeInvoice, 'id'>) }))
        .filter((f) => user.role === 'admin' || (isRestricted && allowedIds.has(f.studentId))),
      teachers: teachersSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<TeacherProfile, 'id'>),
      })),
      payroll: payrollSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<PayrollRecord, 'id'>) }))
        .filter((p) => user.role === 'admin' || p.teacherId === user.teacherId),
      teacherAttendance: teacherAttSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<TeacherAttendanceRecord, 'id'>) }))
        .filter((t) => user.role === 'admin' || t.teacherId === user.teacherId),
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
        await setDoc(doc(db, `${base}/attendance`, id), {
          ...rec,
          id,
          instituteId,
          updatedAt: new Date().toISOString(),
        });
        break;
      }
      case 'UPSERT_GRADE': {
        const rec = p as unknown as Partial<GradeRecord>;
        const score = Number(rec.score ?? 0);
        const maxScore = Math.max(1, Number(rec.maxScore ?? 100));
        const comp = computeLetterAndGpa(score, maxScore);
        const id = rec.id || `grd-${Date.now()}`;
        await setDoc(doc(db, `${base}/grades`, id), {
          ...rec,
          id,
          instituteId,
          score,
          maxScore,
          percentage: comp.percentage,
          letterGrade: comp.letterGrade,
          gpaPoints: comp.gpaPoints,
          gradedAt: rec.gradedAt || new Date().toISOString().slice(0, 10),
        });
        break;
      }
      case 'DELETE_GRADE': {
        await deleteDoc(doc(db, `${base}/grades`, String(p.id || '')));
        break;
      }
      case 'UPSERT_HOMEWORK': {
        const rec = p as unknown as Partial<HomeworkAssignment>;
        const id = rec.id || `hw-${Date.now()}`;
        await setDoc(
          doc(db, `${base}/homework`, id),
          {
            ...rec,
            id,
            instituteId,
            teacherName: user.displayName,
            submissions: rec.submissions || {},
            createdAt: rec.createdAt || new Date().toISOString().slice(0, 10),
          },
          { merge: true }
        );
        break;
      }
      case 'TOGGLE_HOMEWORK_SUBMISSION': {
        const homeworkId = String(p.homeworkId || '');
        const studentId = String(p.studentId || '');
        const status = String(p.status || 'pending');
        await setDoc(
          doc(db, `${base}/homework`, homeworkId),
          {
            submissions: {
              [studentId]: {
                status,
                submittedAt: status === 'submitted' ? new Date().toISOString().slice(0, 10) : null,
              },
            },
          },
          { merge: true }
        );
        break;
      }
      case 'UPSERT_FEE': {
        const rec = p as unknown as Partial<FeeInvoice>;
        const id = rec.id || `fee-${Date.now()}`;
        await setDoc(doc(db, `${base}/fees`, id), { ...rec, id, instituteId }, { merge: true });
        break;
      }
      case 'RECORD_FEE_PAYMENT': {
        const invoiceId = String(p.invoiceId || '');
        const paymentAmount = Number(p.paymentAmount || 0);
        const paymentMethod = String(p.paymentMethod || 'Bank Transfer');
        const snap = await getDoc(doc(db, `${base}/fees`, invoiceId));
        if (snap.exists()) {
          const cur = snap.data() as FeeInvoice;
          const amountPaid = Math.min(cur.amountDue, cur.amountPaid + paymentAmount);
          await setDoc(
            doc(db, `${base}/fees`, invoiceId),
            {
              amountPaid,
              status: amountPaid >= cur.amountDue ? 'paid' : 'partial',
              paymentMethod,
              paidAt: new Date().toISOString().slice(0, 10),
              receiptNo: cur.receiptNo || `RCP-${Date.now().toString().slice(-5)}`,
            },
            { merge: true }
          );
        }
        break;
      }
      case 'UPSERT_PAYROLL': {
        const rec = p as unknown as Partial<PayrollRecord>;
        const id = rec.id || `pay-${rec.teacherId}-${rec.month}`;
        await setDoc(doc(db, `${base}/payroll`, id), { ...rec, id, instituteId }, { merge: true });
        break;
      }
      case 'UPSERT_TEACHER_ATTENDANCE': {
        const rec = p as unknown as Partial<TeacherAttendanceRecord>;
        const id = rec.id || `tatt-${rec.teacherId}-${rec.date}`;
        await setDoc(
          doc(db, `${base}/teacherAttendance`, id),
          { ...rec, id, instituteId },
          { merge: true }
        );
        break;
      }
      case 'UPSERT_CALENDAR_EVENT': {
        const rec = p as unknown as Partial<CalendarEvent>;
        const id = rec.id || `evt-${Date.now()}`;
        await setDoc(doc(db, `${base}/calendarEvents`, id), { ...rec, id, instituteId });
        break;
      }
      case 'DELETE_CALENDAR_EVENT': {
        await deleteDoc(doc(db, `${base}/calendarEvents`, String(p.id || '')));
        break;
      }
      case 'CREATE_ANNOUNCEMENT': {
        const rec = p as unknown as Partial<Announcement>;
        const id = rec.id || `ann-${Date.now()}`;
        await setDoc(doc(db, `${base}/announcements`, id), {
          ...rec,
          id,
          instituteId,
          authorName: user.displayName,
          createdAt: new Date().toISOString(),
        });
        break;
      }
      case 'UPSERT_STUDENT': {
        const rec = p as unknown as Partial<StudentRecord>;
        const id = rec.id || `stu-${Date.now()}`;
        await setDoc(doc(db, `${base}/students`, id), { ...rec, id, instituteId }, { merge: true });
        break;
      }
      case 'DELETE_STUDENT': {
        await deleteDoc(doc(db, `${base}/students`, String(p.id || '')));
        break;
      }
      case 'UPSERT_TEACHER': {
        const rec = p as unknown as Partial<TeacherProfile>;
        const id = rec.id || `tch-${Date.now()}`;
        await setDoc(doc(db, `${base}/teachers`, id), { ...rec, id, instituteId }, { merge: true });
        break;
      }
      case 'DELETE_TEACHER': {
        await deleteDoc(doc(db, `${base}/teachers`, String(p.id || '')));
        break;
      }
      case 'UPSERT_CLASS': {
        const rec = p as unknown as Partial<ClassSection>;
        const id = rec.id || `cls-${Date.now()}`;
        await setDoc(doc(db, `${base}/classes`, id), { ...rec, id, instituteId }, { merge: true });
        break;
      }
      case 'DELETE_CLASS': {
        await deleteDoc(doc(db, `${base}/classes`, String(p.id || '')));
        break;
      }
      case 'UPDATE_INSTITUTE': {
        await setDoc(doc(db, 'institutes', instituteId), p, { merge: true });
        break;
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `${base}/${m.type}`);
  }
}
