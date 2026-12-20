import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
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
} from '../src/types/school.ts';
import { computeLetterAndGpa } from '../src/utils/grading.ts';
import type { InstituteDataBucket, StoredUser } from './seedData.ts';

export function toSessionUser(u: StoredUser): SessionUser {
  return {
    id: u.id,
    instituteId: u.instituteId,
    displayName: u.displayName,
    email: u.email,
    role: u.role,
    linkedStudentIds: u.linkedStudentIds,
    teacherId: u.teacherId,
    studentId: u.studentId,
    avatarUrl: u.avatarUrl,
  };
}

export function buildRoleScopedBundle(
  bucket: InstituteDataBucket,
  user: StoredUser,
  r2Configured: boolean
): InstituteBundle {
  const now = new Date().toISOString();

  if (user.role === 'admin' || user.role === 'teacher') {
    return {
      institute: bucket.institute,
      classes: bucket.classes,
      students: bucket.students,
      attendance: bucket.attendance,
      grades: bucket.grades,
      homework: bucket.homework,
      fees: user.role === 'admin' ? bucket.fees : [],
      teachers: bucket.teachers,
      payroll:
        user.role === 'admin'
          ? bucket.payroll
          : bucket.payroll.filter((p) => p.teacherId === user.teacherId),
      teacherAttendance:
        user.role === 'admin'
          ? bucket.teacherAttendance
          : bucket.teacherAttendance.filter((t) => t.teacherId === user.teacherId),
      calendarEvents: bucket.calendarEvents,
      announcements: bucket.announcements.filter(
        (a) => a.targetRole === 'all' || a.targetRole === user.role
      ),
      r2Configured,
      lastSyncedAt: now,
    };
  }

  const allowedIds = new Set(
    user.role === 'student' && user.studentId
      ? [user.studentId]
      : user.linkedStudentIds
  );
  const myStudents = bucket.students.filter((s) => allowedIds.has(s.id));
  const myClassIds = new Set(myStudents.map((s) => s.classId));

  return {
    institute: bucket.institute,
    classes: bucket.classes.filter((c) => myClassIds.has(c.id)),
    students: myStudents,
    attendance: bucket.attendance.filter((a) => allowedIds.has(a.studentId)),
    grades: bucket.grades.filter((g) => allowedIds.has(g.studentId)),
    homework: bucket.homework.filter((h) => myClassIds.has(h.classId)),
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
  };
}

export function applyInstituteMutation(
  bucket: InstituteDataBucket,
  user: StoredUser,
  m: PendingSyncMutation
): void {
  const payload = (m.payload || {}) as Record<string, unknown>;

  if (m.type === 'TOGGLE_HOMEWORK_SUBMISSION') {
    const homeworkId = String(payload.homeworkId || '');
    const studentId = String(payload.studentId || '');
    const status = payload.status as 'pending' | 'submitted' | 'reviewed';
    if (user.role === 'student' && user.studentId !== studentId) {
      throw new Error('Students can only update their own homework submissions');
    }
    if (user.role === 'parent' && !user.linkedStudentIds.includes(studentId)) {
      throw new Error('Parents can only view or update linked children');
    }
    const hw = bucket.homework.find((h) => h.id === homeworkId);
    if (hw && (status === 'pending' || status === 'submitted' || status === 'reviewed')) {
      hw.submissions[studentId] = {
        status,
        submittedAt: status === 'submitted' ? new Date().toISOString().slice(0, 10) : undefined,
      };
    }
    return;
  }

  if (user.role !== 'admin' && user.role !== 'teacher') {
    throw new Error('Insufficient permissions for write operation');
  }

  switch (m.type) {
    case 'UPSERT_ATTENDANCE': {
      const rec = payload as unknown as AttendanceRecord;
      if (!rec.studentId || !rec.date || !rec.classId) return;
      const id = rec.id || `att-${rec.studentId}-${rec.date}`;
      const next: AttendanceRecord = {
        id,
        instituteId: bucket.institute.id,
        studentId: String(rec.studentId),
        classId: String(rec.classId),
        date: String(rec.date),
        status: rec.status,
        markedBy: user.teacherId || user.id,
        note: rec.note ? String(rec.note).slice(0, 200) : undefined,
        updatedAt: new Date().toISOString(),
      };
      const idx = bucket.attendance.findIndex(
        (a) => a.studentId === next.studentId && a.date === next.date
      );
      if (idx >= 0) bucket.attendance[idx] = next;
      else bucket.attendance.push(next);
      break;
    }

    case 'UPSERT_GRADE': {
      const rec = payload as unknown as Partial<GradeRecord>;
      if (!rec.studentId || !rec.subject || !rec.assessmentName) return;
      const score = Number(rec.score ?? 0);
      const maxScore = Math.max(1, Number(rec.maxScore ?? 100));
      const comp = computeLetterAndGpa(score, maxScore);
      const id = rec.id || `grd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const next: GradeRecord = {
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
        remarks: rec.remarks ? String(rec.remarks).slice(0, 240) : '',
        gradedAt: String(rec.gradedAt || new Date().toISOString().slice(0, 10)),
      };
      const idx = bucket.grades.findIndex((g) => g.id === next.id);
      if (idx >= 0) bucket.grades[idx] = next;
      else bucket.grades.unshift(next);
      break;
    }

    case 'DELETE_GRADE': {
      const id = String(payload.id || '');
      bucket.grades = bucket.grades.filter((g) => g.id !== id);
      break;
    }

    case 'UPSERT_HOMEWORK': {
      const rec = payload as unknown as Partial<HomeworkAssignment>;
      if (!rec.classId || !rec.subject || !rec.title) return;
      const id = rec.id || `hw-${Date.now()}`;
      const existing = bucket.homework.find((h) => h.id === id);
      const next: HomeworkAssignment = {
        id,
        instituteId: bucket.institute.id,
        classId: String(rec.classId),
        subject: String(rec.subject),
        title: String(rec.title).slice(0, 140),
        description: String(rec.description || '').slice(0, 1000),
        dueDate: String(rec.dueDate || new Date().toISOString().slice(0, 10)),
        teacherId: user.teacherId || user.id,
        teacherName: user.displayName,
        attachmentKey: rec.attachmentKey ? String(rec.attachmentKey) : existing?.attachmentKey,
        attachmentName: rec.attachmentName ? String(rec.attachmentName) : existing?.attachmentName,
        submissions: existing?.submissions || {},
        createdAt: existing?.createdAt || new Date().toISOString().slice(0, 10),
      };
      const idx = bucket.homework.findIndex((h) => h.id === id);
      if (idx >= 0) bucket.homework[idx] = next;
      else bucket.homework.unshift(next);
      break;
    }

    case 'UPSERT_CALENDAR_EVENT': {
      const rec = payload as unknown as Partial<CalendarEvent>;
      if (!rec.title || !rec.date) return;
      const id = rec.id || `evt-${Date.now()}`;
      const next: CalendarEvent = {
        id,
        instituteId: bucket.institute.id,
        title: String(rec.title).slice(0, 120),
        date: String(rec.date),
        endDate: rec.endDate ? String(rec.endDate) : undefined,
        category: rec.category || 'event',
        audience: rec.audience || 'all',
        location: rec.location ? String(rec.location).slice(0, 120) : undefined,
        description: String(rec.description || '').slice(0, 400),
      };
      const idx = bucket.calendarEvents.findIndex((e) => e.id === id);
      if (idx >= 0) bucket.calendarEvents[idx] = next;
      else bucket.calendarEvents.push(next);
      break;
    }

    case 'DELETE_CALENDAR_EVENT': {
      const id = String(payload.id || '');
      bucket.calendarEvents = bucket.calendarEvents.filter((e) => e.id !== id);
      break;
    }

    case 'CREATE_ANNOUNCEMENT': {
      const rec = payload as unknown as Partial<Announcement>;
      if (!rec.title || !rec.body) return;
      const next: Announcement = {
        id: rec.id || `ann-${Date.now()}`,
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
      const teacherId = String(rec.teacherId || user.teacherId || '');
      const date = String(rec.date || new Date().toISOString().slice(0, 10));
      if (!teacherId) return;
      if (user.role !== 'admin' && teacherId !== user.teacherId) {
        throw new Error('Teachers can only mark their own attendance');
      }
      const next: TeacherAttendanceRecord = {
        id: rec.id || `tatt-${teacherId}-${date}`,
        instituteId: bucket.institute.id,
        teacherId,
        date,
        status: rec.status || 'present',
        checkInTime:
          rec.checkInTime ||
          new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        note: rec.note ? String(rec.note).slice(0, 160) : undefined,
      };
      const idx = bucket.teacherAttendance.findIndex(
        (t) => t.teacherId === teacherId && t.date === date
      );
      if (idx >= 0) bucket.teacherAttendance[idx] = next;
      else bucket.teacherAttendance.unshift(next);
      break;
    }

    case 'UPSERT_FEE':
    case 'RECORD_FEE_PAYMENT':
    case 'UPSERT_PAYROLL':
    case 'UPSERT_STUDENT':
    case 'UPDATE_INSTITUTE': {
      if (user.role !== 'admin') {
        throw new Error('Administrator privileges required');
      }
      if (m.type === 'UPSERT_FEE') {
        const rec = payload as unknown as Partial<FeeInvoice>;
        if (!rec.studentId || !rec.title) return;
        const amountDue = Math.max(0, Number(rec.amountDue ?? 0));
        const amountPaid = Math.max(0, Math.min(amountDue, Number(rec.amountPaid ?? 0)));
        const status: FeeInvoice['status'] =
          amountPaid >= amountDue ? 'paid' : amountPaid > 0 ? 'partial' : rec.status || 'unpaid';
        const id = rec.id || `fee-${Date.now()}`;
        const next: FeeInvoice = {
          id,
          instituteId: bucket.institute.id,
          studentId: String(rec.studentId),
          title: String(rec.title).slice(0, 120),
          term: String(rec.term || 'Term 3'),
          amountDue,
          amountPaid,
          dueDate: String(rec.dueDate || new Date().toISOString().slice(0, 10)),
          status,
          receiptNo:
            amountPaid > 0 ? rec.receiptNo || `RCP-${Date.now().toString().slice(-5)}` : undefined,
          paymentMethod: rec.paymentMethod,
          paidAt: amountPaid > 0 ? rec.paidAt || new Date().toISOString().slice(0, 10) : undefined,
        };
        const idx = bucket.fees.findIndex((f) => f.id === id);
        if (idx >= 0) bucket.fees[idx] = next;
        else bucket.fees.unshift(next);
      } else if (m.type === 'RECORD_FEE_PAYMENT') {
        const invoiceId = String(payload.invoiceId || '');
        const paymentAmount = Math.max(0, Number(payload.paymentAmount || 0));
        const paymentMethod = String(payload.paymentMethod || 'Bank Transfer');
        const inv = bucket.fees.find((f) => f.id === invoiceId);
        if (inv && paymentAmount > 0) {
          inv.amountPaid = Math.min(inv.amountDue, inv.amountPaid + paymentAmount);
          inv.status = inv.amountPaid >= inv.amountDue ? 'paid' : 'partial';
          inv.paymentMethod = paymentMethod;
          inv.paidAt = new Date().toISOString().slice(0, 10);
          inv.receiptNo = inv.receiptNo || `RCP-${Date.now().toString().slice(-5)}`;
        }
      } else if (m.type === 'UPSERT_PAYROLL') {
        const rec = payload as unknown as Partial<PayrollRecord>;
        if (!rec.teacherId || !rec.month) return;
        const baseSalary = Math.max(0, Number(rec.baseSalary ?? 0));
        const allowances = Math.max(0, Number(rec.allowances ?? 0));
        const deductions = Math.max(0, Number(rec.deductions ?? 0));
        const netPay = Math.max(0, baseSalary + allowances - deductions);
        const id = rec.id || `pay-${rec.teacherId}-${rec.month}`;
        const next: PayrollRecord = {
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
              ? rec.referenceNo || `PAY-${rec.month.replace('-', '')}-${Date.now().toString().slice(-3)}`
              : undefined,
        };
        const idx = bucket.payroll.findIndex((p) => p.id === id);
        if (idx >= 0) bucket.payroll[idx] = next;
        else bucket.payroll.unshift(next);
      } else if (m.type === 'UPSERT_STUDENT') {
        const rec = payload as unknown as Partial<StudentRecord>;
        if (!rec.fullName || !rec.classId) return;
        const id = rec.id || `stu-${Date.now()}`;
        const existing = bucket.students.find((s) => s.id === id);
        const next: StudentRecord = {
          id,
          instituteId: bucket.institute.id,
          admissionNo: String(
            rec.admissionNo || existing?.admissionNo || `ADM-${Date.now().toString().slice(-4)}`
          ),
          fullName: String(rec.fullName).slice(0, 100),
          classId: String(rec.classId),
          section: String(rec.section || existing?.section || 'A'),
          rollNo: String(rec.rollNo || existing?.rollNo || '09'),
          guardianName: String(rec.guardianName || ''),
          guardianEmail: String(rec.guardianEmail || ''),
          guardianPhone: String(rec.guardianPhone || ''),
          bloodGroup: String(rec.bloodGroup || 'O+'),
          dob: String(rec.dob || '2010-01-01'),
          address: String(rec.address || ''),
          photoUrl: rec.photoUrl ? String(rec.photoUrl) : existing?.photoUrl,
          photoKey: rec.photoKey ? String(rec.photoKey) : existing?.photoKey,
          status: rec.status === 'inactive' ? 'inactive' : 'active',
        };
        const idx = bucket.students.findIndex((s) => s.id === id);
        if (idx >= 0) bucket.students[idx] = next;
        else bucket.students.push(next);
      } else if (m.type === 'UPDATE_INSTITUTE') {
        const rec = payload as unknown as Partial<Institute>;
        if (rec.name) bucket.institute.name = String(rec.name).slice(0, 100);
        if (rec.tagline !== undefined) bucket.institute.tagline = String(rec.tagline).slice(0, 120);
        if (rec.address !== undefined) bucket.institute.address = String(rec.address).slice(0, 160);
        if (rec.phone !== undefined) bucket.institute.phone = String(rec.phone).slice(0, 40);
        if (rec.academicYear) bucket.institute.academicYear = String(rec.academicYear).slice(0, 30);
        if (rec.logoKey) bucket.institute.logoKey = String(rec.logoKey);
        if (rec.logoUrl) bucket.institute.logoUrl = String(rec.logoUrl);
      }
      break;
    }
  }
}
