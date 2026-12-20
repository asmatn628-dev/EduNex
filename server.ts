import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  fetchInstituteObject,
  isValidCategory,
  uploadInstituteObject,
} from './R2/r2Client.ts';
import { getR2Config } from './R2/r2Config.ts';
import {
  hashPassword,
  loadStore,
  saveStore,
  verifyPassword,
  type InstituteDataBucket,
  type StoredUser,
} from './server/store.ts';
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
  UserRole,
} from './src/types/school.ts';
import { computeLetterAndGpa } from './src/utils/grading.ts';

dotenv.config();

const PORT = 3000;
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 16
    ? process.env.SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface TokenPayload {
  uid: string;
  instituteId: string;
  role: UserRole;
  exp: number;
}

interface AuthedRequest extends Request {
  authUser?: StoredUser;
}

function signToken(payload: TokenPayload): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!decoded || typeof decoded.uid !== 'string' || typeof decoded.exp !== 'number') return null;
    if (Date.now() > decoded.exp) return null;
    return decoded;
  } catch {
    return null;
  }
}

function toSessionUser(u: StoredUser): SessionUser {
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

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired session token' });
    return;
  }
  const store = loadStore();
  const user = store.users.find((u) => u.id === payload.uid && u.instituteId === payload.instituteId);
  if (!user) {
    res.status(401).json({ error: 'User session no longer valid' });
    return;
  }
  req.authUser = user;
  next();
}

function buildRoleScopedBundle(bucket: InstituteDataBucket, user: StoredUser): InstituteBundle {
  const r2Configured = getR2Config().isConfigured;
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

  // Parent or Student: strictly isolate to linked student(s) & their classes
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

function applyMutation(bucket: InstituteDataBucket, user: StoredUser, m: PendingSyncMutation): void {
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

  // Remaining mutations require teacher or admin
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
        checkInTime: rec.checkInTime || new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
        note: rec.note ? String(rec.note).slice(0, 160) : undefined,
      };
      const idx = bucket.teacherAttendance.findIndex(
        (t) => t.teacherId === teacherId && t.date === date
      );
      if (idx >= 0) bucket.teacherAttendance[idx] = next;
      else bucket.teacherAttendance.unshift(next);
      break;
    }

    // Admin-only mutations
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
          receiptNo: amountPaid > 0 ? rec.receiptNo || `RCP-${Date.now().toString().slice(-5)}` : undefined,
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
          paidAt: rec.paymentStatus === 'paid' ? rec.paidAt || new Date().toISOString().slice(0, 10) : undefined,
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
          admissionNo: String(rec.admissionNo || existing?.admissionNo || `ADM-${Date.now().toString().slice(-4)}`),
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: getR2Config().maxFileSizeBytes },
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, r2Configured: getR2Config().isConfigured });
  });

  // Public institute directory (names & join codes only, zero PII)
  app.get('/api/auth/institutes', (_req, res) => {
    const store = loadStore();
    const list = Object.values(store.institutes).map((b) => ({
      id: b.institute.id,
      name: b.institute.name,
      code: b.institute.code,
      tagline: b.institute.tagline,
      academicYear: b.institute.academicYear,
      logoUrl: b.institute.logoUrl,
      studentCount: b.students.length,
    }));
    res.json({ institutes: list });
  });

  // Register a brand-new institute + admin user
  app.post('/api/auth/register-institute', (req, res) => {
    const { instituteName, instituteCode, academicYear, adminName, email, password } = req.body || {};
    if (
      typeof instituteName !== 'string' ||
      instituteName.trim().length < 2 ||
      typeof adminName !== 'string' ||
      adminName.trim().length < 2 ||
      typeof email !== 'string' ||
      !email.includes('@') ||
      typeof password !== 'string' ||
      password.length < 6
    ) {
      res.status(400).json({ error: 'Provide institute name, admin name, valid email, and password (min 6 chars).' });
      return;
    }

    const store = loadStore();
    const normEmail = email.trim().toLowerCase();
    const code = (typeof instituteCode === 'string' && instituteCode.trim()
      ? instituteCode.trim().toUpperCase()
      : `${instituteName.trim().slice(0, 4).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`
    ).replace(/[^A-Z0-9-]/g, '');

    if (Object.values(store.institutes).some((b) => b.institute.code === code)) {
      res.status(409).json({ error: `Institute code ${code} already exists.` });
      return;
    }

    const instituteId = `inst-${Date.now()}`;
    const newInstitute: Institute = {
      id: instituteId,
      name: instituteName.trim().slice(0, 80),
      code,
      tagline: 'Academic Excellence & Community',
      address: 'Campus Main Building',
      phone: '',
      email: normEmail,
      academicYear: typeof academicYear === 'string' && academicYear.trim() ? academicYear.trim() : '2026–2027',
      logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
      createdAt: new Date().toISOString(),
    };

    const userId = `usr-${Date.now()}`;
    const newUser: StoredUser = {
      id: userId,
      instituteId,
      displayName: adminName.trim().slice(0, 80),
      email: normEmail,
      passwordHash: hashPassword(password),
      role: 'admin',
      linkedStudentIds: [],
    };

    store.institutes[instituteId] = {
      institute: newInstitute,
      classes: [
        {
          id: `cls-${Date.now()}`,
          instituteId,
          name: 'Grade 10 - Section A',
          gradeLevel: 'Grade 10',
          section: 'A',
          classTeacherId: '',
          room: 'Room 101',
          subjects: ['Mathematics', 'Science', 'English', 'History'],
          academicYear: newInstitute.academicYear,
        },
      ],
      students: [],
      attendance: [],
      grades: [],
      homework: [],
      fees: [],
      teachers: [],
      payroll: [],
      teacherAttendance: [],
      calendarEvents: [],
      announcements: [
        {
          id: `ann-${Date.now()}`,
          instituteId,
          title: `Welcome to ${newInstitute.name}`,
          body: `Your institute workspace is active. Share institute code ${code} with teachers, parents, and students to onboard them.`,
          priority: 'normal',
          targetRole: 'all',
          authorName: newUser.displayName,
          createdAt: new Date().toISOString(),
        },
      ],
      processedMutationIds: [],
    };
    store.users.push(newUser);
    saveStore(store);

    const token = signToken({
      uid: newUser.id,
      instituteId: newUser.instituteId,
      role: newUser.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(newUser), institute: newInstitute });
  });

  // Join an existing institute as teacher, parent, or student
  app.post('/api/auth/register-user', (req, res) => {
    const { instituteCode, displayName, email, password, role, admissionNo } = req.body || {};
    if (
      typeof instituteCode !== 'string' ||
      typeof displayName !== 'string' ||
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      password.length < 6 ||
      !['teacher', 'parent', 'student'].includes(role)
    ) {
      res.status(400).json({ error: 'Valid institute code, name, email, role, and password (min 6 chars) are required.' });
      return;
    }

    const store = loadStore();
    const bucket = Object.values(store.institutes).find(
      (b) => b.institute.code.toUpperCase() === instituteCode.trim().toUpperCase()
    );
    if (!bucket) {
      res.status(404).json({ error: 'Institute code not found.' });
      return;
    }

    const normEmail = email.trim().toLowerCase();
    if (store.users.some((u) => u.email === normEmail && u.instituteId === bucket.institute.id)) {
      res.status(409).json({ error: 'An account with this email already exists in this institute.' });
      return;
    }

    let linkedStudentIds: string[] = [];
    let studentId: string | undefined;
    let teacherId: string | undefined;

    if (role === 'student' || role === 'parent') {
      const matched = bucket.students.find(
        (s) =>
          (typeof admissionNo === 'string' && s.admissionNo.toUpperCase() === admissionNo.trim().toUpperCase()) ||
          s.guardianEmail.toLowerCase() === normEmail
      );
      if (matched) {
        linkedStudentIds = [matched.id];
        if (role === 'student') studentId = matched.id;
      }
    } else if (role === 'teacher') {
      const matchedTeacher = bucket.teachers.find((t) => t.email.toLowerCase() === normEmail);
      if (matchedTeacher) teacherId = matchedTeacher.id;
    }

    const newUser: StoredUser = {
      id: `usr-${Date.now()}`,
      instituteId: bucket.institute.id,
      displayName: displayName.trim().slice(0, 80),
      email: normEmail,
      passwordHash: hashPassword(password),
      role: role as UserRole,
      linkedStudentIds,
      studentId,
      teacherId,
    };
    store.users.push(newUser);
    saveStore(store);

    const token = signToken({
      uid: newUser.id,
      instituteId: newUser.instituteId,
      role: newUser.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(newUser), institute: bucket.institute });
  });

  // Password login
  app.post('/api/auth/login', (req, res) => {
    const { instituteId, email, password } = req.body || {};
    if (typeof instituteId !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
      res.status(400).json({ error: 'Institute, email, and password are required.' });
      return;
    }
    const store = loadStore();
    const normEmail = email.trim().toLowerCase();
    const user = store.users.find(
      (u) => u.instituteId === instituteId && u.email === normEmail && !u.isDemoAccount
    );
    if (!user || !verifyPassword(password, user.passwordHash)) {
      res.status(401).json({ error: 'Invalid email or password for the selected institute.' });
      return;
    }
    const bucket = store.institutes[user.instituteId];
    const token = signToken({
      uid: user.id,
      instituteId: user.instituteId,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(user), institute: bucket?.institute });
  });

  // Instant portal demo login for seeded demo accounts only (no hardcoded passwords)
  app.post('/api/auth/demo-login', (req, res) => {
    const { instituteId, role } = req.body || {};
    const store = loadStore();
    const user = store.users.find(
      (u) => u.instituteId === instituteId && u.role === role && u.isDemoAccount === true
    );
    if (!user) {
      res.status(404).json({ error: 'Demo portal profile not available for this institute/role.' });
      return;
    }
    const bucket = store.institutes[user.instituteId];
    const token = signToken({
      uid: user.id,
      instituteId: user.instituteId,
      role: user.role,
      exp: Date.now() + 1000 * 60 * 60 * 24 * 7,
    });
    res.json({ token, user: toSessionUser(user), institute: bucket?.institute });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const store = loadStore();
    const bucket = store.institutes[user.instituteId];
    res.json({ user: toSessionUser(user), institute: bucket?.institute });
  });

  // Role-scoped multi-institute workspace data bundle
  app.get('/api/institute/bundle', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const store = loadStore();
    const bucket = store.institutes[user.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found' });
      return;
    }
    res.json(buildRoleScopedBundle(bucket, user));
  });

  // Offline-first mutation sync batch endpoint
  app.post('/api/institute/sync', requireAuth, (req: AuthedRequest, res) => {
    const user = req.authUser!;
    const { mutations } = (req.body || {}) as { mutations?: PendingSyncMutation[] };
    if (!Array.isArray(mutations)) {
      res.status(400).json({ error: 'mutations array required' });
      return;
    }
    const store = loadStore();
    const bucket = store.institutes[user.instituteId];
    if (!bucket) {
      res.status(404).json({ error: 'Institute workspace not found' });
      return;
    }

    const ackedIds: string[] = [];
    try {
      for (const m of mutations.slice(0, 100)) {
        if (!m || typeof m.mutationId !== 'string') continue;
        if (bucket.processedMutationIds.includes(m.mutationId)) {
          ackedIds.push(m.mutationId);
          continue;
        }
        applyMutation(bucket, user, m);
        bucket.processedMutationIds.push(m.mutationId);
        if (bucket.processedMutationIds.length > 500) {
          bucket.processedMutationIds = bucket.processedMutationIds.slice(-300);
        }
        ackedIds.push(m.mutationId);
      }
      saveStore(store);
      res.json({
        ackedIds,
        bundle: buildRoleScopedBundle(bucket, user),
      });
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Sync mutation rejected',
      });
    }
  });

  // Cloudflare R2 Storage Proxy Endpoints (configured in /R2)
  app.get('/api/storage/status', requireAuth, (_req, res) => {
    const cfg = getR2Config();
    res.json({
      r2Configured: cfg.isConfigured,
      bucket: cfg.isConfigured ? cfg.bucketName : null,
      endpoint: cfg.isConfigured ? cfg.endpoint : null,
      fallbackMode: cfg.isConfigured ? 'cloudflare_r2' : 'local_disk_fallback',
    });
  });

  app.post('/api/storage/upload', requireAuth, upload.single('file'), async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const categoryRaw = String(req.body?.category || 'homework');
      if (!isValidCategory(categoryRaw)) {
        res.status(400).json({ error: 'Invalid upload category.' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'No file attached.' });
        return;
      }
      const result = await uploadInstituteObject({
        instituteId: user.instituteId,
        category: categoryRaw,
        originalName: req.file.originalname,
        mimeType: req.file.mimetype,
        buffer: req.file.buffer,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Upload failed',
      });
    }
  });

  app.get('/api/storage/file', requireAuth, async (req: AuthedRequest, res) => {
    try {
      const user = req.authUser!;
      const key = String(req.query.key || '');
      if (!key) {
        res.status(400).json({ error: 'Missing key query parameter' });
        return;
      }
      const obj = await fetchInstituteObject({
        instituteId: user.instituteId,
        key,
      });
      if (!obj) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      res.setHeader('Content-Type', obj.mimeType);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(obj.buffer);
    } catch (err) {
      res.status(403).json({
        error: err instanceof Error ? err.message : 'Access denied',
      });
    }
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    fs.mkdirSync(path.resolve(process.cwd(), 'data'), { recursive: true });
    console.log(`Oakridge Campus server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
