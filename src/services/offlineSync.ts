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
  StudentRecord,
  TeacherAttendanceRecord,
} from '../types/school';
import { computeLetterAndGpa } from '../utils/grading';

const BUNDLE_KEY_PREFIX = 'oakridge_bundle_cache_v1_';
const QUEUE_KEY_PREFIX = 'oakridge_sync_queue_v1_';

export function loadCachedBundle(instituteId: string, userId: string): InstituteBundle | null {
  try {
    const raw = localStorage.getItem(`${BUNDLE_KEY_PREFIX}${instituteId}_${userId}`);
    if (!raw) return null;
    return JSON.parse(raw) as InstituteBundle;
  } catch {
    return null;
  }
}

export function saveCachedBundle(instituteId: string, userId: string, bundle: InstituteBundle): void {
  try {
    localStorage.setItem(`${BUNDLE_KEY_PREFIX}${instituteId}_${userId}`, JSON.stringify(bundle));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadPendingQueue(instituteId: string, userId: string): PendingSyncMutation[] {
  try {
    const raw = localStorage.getItem(`${QUEUE_KEY_PREFIX}${instituteId}_${userId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PendingSyncMutation[]) : [];
  } catch {
    return [];
  }
}

export function savePendingQueue(
  instituteId: string,
  userId: string,
  queue: PendingSyncMutation[]
): void {
  try {
    localStorage.setItem(`${QUEUE_KEY_PREFIX}${instituteId}_${userId}`, JSON.stringify(queue));
  } catch {
    // Ignore storage quota issues
  }
}

export function applyOptimisticMutation(
  bundle: InstituteBundle,
  m: PendingSyncMutation,
  actorName: string
): InstituteBundle {
  const next: InstituteBundle = {
    ...bundle,
    classes: [...bundle.classes],
    teachers: [...bundle.teachers],
    attendance: [...bundle.attendance],
    grades: [...bundle.grades],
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
      const item: AttendanceRecord = {
        ...rec,
        id: rec.id || `att-${rec.studentId}-${rec.date}`,
        instituteId: bundle.institute.id,
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) next.attendance[idx] = item;
      else next.attendance.push(item);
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
    case 'DELETE_GRADE': {
      const id = String(p.id || '');
      next.grades = next.grades.filter((g) => g.id !== id);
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
      next.homework = next.homework.map((h) => {
        if (h.id !== homeworkId) return h;
        return {
          ...h,
          submissions: {
            ...h.submissions,
            [studentId]: {
              status,
              submittedAt: status === 'submitted' ? new Date().toISOString().slice(0, 10) : undefined,
            },
          },
        };
      });
      break;
    }
    case 'UPSERT_FEE': {
      const rec = p as unknown as FeeInvoice;
      const id = rec.id || `fee-${Date.now()}`;
      const idx = next.fees.findIndex((f) => f.id === id);
      if (idx >= 0) next.fees[idx] = { ...rec, id };
      else next.fees.unshift({ ...rec, id });
      break;
    }
    case 'RECORD_FEE_PAYMENT': {
      const invoiceId = String(p.invoiceId || '');
      const paymentAmount = Number(p.paymentAmount || 0);
      const paymentMethod = String(p.paymentMethod || 'Bank Transfer');
      next.fees = next.fees.map((f) => {
        if (f.id !== invoiceId) return f;
        const paid = Math.min(f.amountDue, f.amountPaid + paymentAmount);
        return {
          ...f,
          amountPaid: paid,
          status: paid >= f.amountDue ? 'paid' : 'partial',
          paymentMethod,
          paidAt: new Date().toISOString().slice(0, 10),
          receiptNo: f.receiptNo || `RCP-${Date.now().toString().slice(-5)}`,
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
      const item = { ...rec, id: rec.id || `tatt-${rec.teacherId}-${rec.date}` };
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
      const rec = p as unknown as Partial<InstituteBundle['classes'][number]>;
      const id = rec.id || `cls-${Date.now()}`;
      const existing = next.classes.find((c) => c.id === id);
      const gradeLevel = String(rec.gradeLevel || existing?.gradeLevel || 'Grade 10');
      const section = String(rec.section || existing?.section || 'A');
      const item = {
        id,
        instituteId: bundle.institute.id,
        name: String(rec.name || `${gradeLevel} - Section ${section}`),
        gradeLevel,
        section,
        classTeacherId: String(rec.classTeacherId ?? existing?.classTeacherId ?? ''),
        room: String(rec.room ?? existing?.room ?? 'Room 101'),
        subjects: Array.isArray(rec.subjects) ? rec.subjects : existing?.subjects || ['Mathematics'],
        academicYear: String(rec.academicYear || bundle.institute.academicYear),
      };
      const idx = next.classes.findIndex((c) => c.id === id);
      if (idx >= 0) next.classes[idx] = item;
      else next.classes.push(item);
      break;
    }
    case 'DELETE_CLASS': {
      const id = String(p.id || '');
      next.classes = next.classes.filter((c) => c.id !== id);
      break;
    }
    case 'UPSERT_TEACHER': {
      const rec = p as unknown as Partial<InstituteBundle['teachers'][number]>;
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
        subjects: Array.isArray(rec.subjects) ? rec.subjects : existing?.subjects || ['General'],
        avatarUrl: rec.avatarUrl ?? existing?.avatarUrl,
        baseSalary: Number(rec.baseSalary ?? existing?.baseSalary ?? 4000),
        allowances: Number(rec.allowances ?? existing?.allowances ?? 0),
        deductions: Number(rec.deductions ?? existing?.deductions ?? 0),
        status: (rec.status === 'on_leave' ? 'on_leave' : 'active') as 'active' | 'on_leave',
      };
      const idx = next.teachers.findIndex((t) => t.id === id);
      if (idx >= 0) next.teachers[idx] = item;
      else next.teachers.push(item);
      break;
    }
    case 'DELETE_TEACHER': {
      const id = String(p.id || '');
      next.teachers = next.teachers.filter((t) => t.id !== id);
      next.classes = next.classes.map((c) =>
        c.classTeacherId === id ? { ...c, classTeacherId: '' } : c
      );
      break;
    }
    case 'UPSERT_STUDENT': {
      const rec = p as unknown as StudentRecord;
      const id = rec.id || `stu-${Date.now()}`;
      const idx = next.students.findIndex((s) => s.id === id);
      if (idx >= 0) next.students[idx] = { ...next.students[idx], ...rec, id };
      else next.students.push({ ...rec, id });
      break;
    }
    case 'DELETE_STUDENT': {
      const id = String(p.id || '');
      next.students = next.students.filter((s) => s.id !== id);
      break;
    }
    case 'UPDATE_INSTITUTE': {
      next.institute = { ...next.institute, ...(p as Partial<Institute>) };
      break;
    }
  }

  return next;
}
