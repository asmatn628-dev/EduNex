import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  ClassSection,
  FeeInvoice,
  GradeRecord,
  HomeworkAssignment,
  Institute,
  PayrollRecord,
  StudentRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
  UserRole,
} from '../src/types/school.ts';
import { computeLetterAndGpa } from '../src/utils/grading.ts';

export interface StoredUser {
  id: string;
  instituteId: string;
  displayName: string;
  email: string;
  passwordHash: string; // salt:scryptHex (empty string for demo-only shortcut accounts)
  role: UserRole;
  linkedStudentIds: string[];
  teacherId?: string;
  studentId?: string;
  avatarUrl?: string;
  isDemoAccount?: boolean;
}

export interface InstituteDataBucket {
  institute: Institute;
  classes: ClassSection[];
  students: StudentRecord[];
  attendance: AttendanceRecord[];
  grades: GradeRecord[];
  homework: HomeworkAssignment[];
  fees: FeeInvoice[];
  teachers: TeacherProfile[];
  payroll: PayrollRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  calendarEvents: CalendarEvent[];
  announcements: Announcement[];
  processedMutationIds: string[];
}

export interface PersistedStore {
  users: StoredUser[];
  institutes: Record<string, InstituteDataBucket>;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_FILE = path.resolve(DATA_DIR, 'school-store.json');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function makeGrade(
  id: string,
  instituteId: string,
  studentId: string,
  classId: string,
  subject: string,
  assessmentName: string,
  assessmentType: GradeRecord['assessmentType'],
  term: string,
  score: number,
  maxScore: number,
  teacherId: string,
  remarks: string,
  gradedAt: string
): GradeRecord {
  const comp = computeLetterAndGpa(score, maxScore);
  return {
    id,
    instituteId,
    studentId,
    classId,
    subject,
    assessmentName,
    assessmentType,
    term,
    score,
    maxScore,
    percentage: comp.percentage,
    letterGrade: comp.letterGrade,
    gpaPoints: comp.gpaPoints,
    teacherId,
    remarks,
    gradedAt,
  };
}

function isoDateDaysAgo(daysAgo: number): string {
  const d = new Date('2026-12-20T10:00:00Z');
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

function buildSeedStore(): PersistedStore {
  const inst1Id = 'inst-oakridge';
  const inst2Id = 'inst-crestview';

  const oakridge: Institute = {
    id: inst1Id,
    name: 'Oakridge Academy',
    code: 'OAK-2026',
    tagline: 'Wisdom, Character & Inquiry',
    address: '420 Elmwood Avenue, Cambridge, MA',
    phone: '+1 (617) 555-0192',
    email: 'office@oakridge.edu',
    academicYear: '2026–2027',
    logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
    createdAt: '2026-08-15T08:00:00Z',
  };

  const crestview: Institute = {
    id: inst2Id,
    name: 'Crestview STEM Institute',
    code: 'CREST-26',
    tagline: 'Applied Science & Engineering Prep',
    address: '88 Harbor Innovation Way, Seattle, WA',
    phone: '+1 (206) 555-0144',
    email: 'admissions@crestviewstem.edu',
    academicYear: '2026–2027',
    logoUrl: '/src/assets/images/school_crest_emblem_1797767946279.jpg',
    createdAt: '2026-09-01T08:00:00Z',
  };

  const oakClasses: ClassSection[] = [
    {
      id: 'cls-10a',
      instituteId: inst1Id,
      name: 'Grade 10 - Section A',
      gradeLevel: 'Grade 10',
      section: 'A',
      classTeacherId: 'tch-elena',
      room: 'Hall B-204',
      subjects: ['Mathematics', 'Physics', 'English Literature', 'Chemistry', 'World History'],
      academicYear: '2026–2027',
    },
    {
      id: 'cls-10b',
      instituteId: inst1Id,
      name: 'Grade 10 - Section B',
      gradeLevel: 'Grade 10',
      section: 'B',
      classTeacherId: 'tch-marcus',
      room: 'Hall B-208',
      subjects: ['Mathematics', 'Physics', 'English Literature', 'Chemistry', 'World History'],
      academicYear: '2026–2027',
    },
    {
      id: 'cls-9a',
      instituteId: inst1Id,
      name: 'Grade 9 - Section A',
      gradeLevel: 'Grade 9',
      section: 'A',
      classTeacherId: 'tch-priya',
      room: 'Hall A-102',
      subjects: ['Algebra II', 'Biology', 'English Composition', 'Civics'],
      academicYear: '2026–2027',
    },
  ];

  const oakTeachers: TeacherProfile[] = [
    {
      id: 'tch-elena',
      instituteId: inst1Id,
      employeeNo: 'FAC-104',
      fullName: 'Dr. Elena Vance',
      email: 'elena.vance@oakridge.edu',
      phone: '+16175550131',
      department: 'Mathematics & Physics',
      subjects: ['Mathematics', 'Physics'],
      avatarUrl: '/src/assets/images/avatar_teacher_elena_1797767946385.jpg',
      baseSalary: 5400,
      allowances: 650,
      deductions: 420,
      status: 'active',
    },
    {
      id: 'tch-marcus',
      instituteId: inst1Id,
      employeeNo: 'FAC-112',
      fullName: 'Marcus Thorne',
      email: 'marcus.thorne@oakridge.edu',
      phone: '+16175550139',
      department: 'Humanities & Literature',
      subjects: ['English Literature', 'World History'],
      baseSalary: 4950,
      allowances: 500,
      deductions: 380,
      status: 'active',
    },
    {
      id: 'tch-priya',
      instituteId: inst1Id,
      employeeNo: 'FAC-118',
      fullName: 'Priya Nair',
      email: 'priya.nair@oakridge.edu',
      phone: '+16175550147',
      department: 'Natural Sciences',
      subjects: ['Chemistry', 'Biology'],
      baseSalary: 5150,
      allowances: 550,
      deductions: 390,
      status: 'active',
    },
  ];

  const oakStudents: StudentRecord[] = [
    {
      id: 'stu-maya',
      instituteId: inst1Id,
      admissionNo: 'OAK-2026-001',
      fullName: 'Maya Lin',
      classId: 'cls-10a',
      section: 'A',
      rollNo: '01',
      guardianName: 'Grace Lin',
      guardianEmail: 'grace.lin@familymail.com',
      guardianPhone: '+16175550181',
      bloodGroup: 'O+',
      dob: '2010-04-14',
      address: '14 Sycamore Lane, Cambridge, MA',
      photoUrl: '/src/assets/images/avatar_student_maya_1797767945856.jpg',
      status: 'active',
    },
    {
      id: 'stu-liam',
      instituteId: inst1Id,
      admissionNo: 'OAK-2026-002',
      fullName: 'Liam Patel',
      classId: 'cls-10a',
      section: 'A',
      rollNo: '02',
      guardianName: 'Rohan Patel',
      guardianEmail: 'rohan.patel@familymail.com',
      guardianPhone: '+16175550182',
      bloodGroup: 'A+',
      dob: '2010-07-22',
      address: '29 Birchwood Terrace, Cambridge, MA',
      photoUrl: '/src/assets/images/avatar_student_liam_1797767946018.jpg',
      status: 'active',
    },
    {
      id: 'stu-noah',
      instituteId: inst1Id,
      admissionNo: 'OAK-2026-003',
      fullName: 'Noah Kim',
      classId: 'cls-10a',
      section: 'A',
      rollNo: '03',
      guardianName: 'Hannah Kim',
      guardianEmail: 'hannah.kim@familymail.com',
      guardianPhone: '+16175550183',
      bloodGroup: 'B+',
      dob: '2010-02-09',
      address: '82 Appleton Street, Cambridge, MA',
      status: 'active',
    },
    {
      id: 'stu-sofia',
      instituteId: inst1Id,
      admissionNo: 'OAK-2026-004',
      fullName: 'Sofia Alvarez',
      classId: 'cls-10b',
      section: 'B',
      rollNo: '01',
      guardianName: 'Carlos Alvarez',
      guardianEmail: 'carlos.alvarez@familymail.com',
      guardianPhone: '+16175550184',
      bloodGroup: 'AB+',
      dob: '2010-09-18',
      address: '105 Walden Street, Cambridge, MA',
      status: 'active',
    },
    {
      id: 'stu-ethan',
      instituteId: inst1Id,
      admissionNo: 'OAK-2026-005',
      fullName: 'Ethan Brooks',
      classId: 'cls-10b',
      section: 'B',
      rollNo: '02',
      guardianName: 'Claire Brooks',
      guardianEmail: 'claire.brooks@familymail.com',
      guardianPhone: '+16175550185',
      bloodGroup: 'O-',
      dob: '2010-11-03',
      address: '61 Dana Street, Cambridge, MA',
      status: 'active',
    },
    {
      id: 'stu-ava',
      instituteId: inst1Id,
      admissionNo: 'OAK-2026-006',
      fullName: 'Ava Chen',
      classId: 'cls-9a',
      section: 'A',
      rollNo: '01',
      guardianName: 'David Chen',
      guardianEmail: 'david.chen@familymail.com',
      guardianPhone: '+16175550186',
      bloodGroup: 'A-',
      dob: '2011-05-27',
      address: '19 Oxford Court, Cambridge, MA',
      status: 'active',
    },
  ];

  // Build 8 days of attendance so Noah Kim has consecutive absences and Ethan Brooks < 80%
  const oakAttendance: AttendanceRecord[] = [];
  const days = [7, 6, 5, 4, 3, 2, 1, 0];
  for (const d of days) {
    const date = isoDateDaysAgo(d);
    for (const s of oakStudents) {
      let status: AttendanceRecord['status'] = 'present';
      if (s.id === 'stu-noah' && (d === 0 || d === 1 || d === 2)) status = 'absent';
      else if (s.id === 'stu-ethan' && (d === 1 || d === 3 || d === 5)) status = 'absent';
      else if (s.id === 'stu-liam' && d === 4) status = 'late';
      oakAttendance.push({
        id: `att-${s.id}-${date}`,
        instituteId: inst1Id,
        studentId: s.id,
        classId: s.classId,
        date,
        status,
        markedBy: 'tch-elena',
        note: status === 'absent' ? 'Unexcused absence' : undefined,
        updatedAt: `${date}T08:45:00Z`,
      });
    }
  }

  const oakGrades: GradeRecord[] = [
    // Maya Lin — strong upward progression across Term 1 -> Term 2 -> Term 3
    makeGrade('grd-1', inst1Id, 'stu-maya', 'cls-10a', 'Mathematics', 'Unit 1 Assessment', 'midterm', 'Term 1', 88, 100, 'tch-elena', 'Solid algebraic reasoning', '2026-10-05'),
    makeGrade('grd-2', inst1Id, 'stu-maya', 'cls-10a', 'Physics', 'Kinematics Lab', 'midterm', 'Term 1', 85, 100, 'tch-elena', 'Clear lab methodology', '2026-10-08'),
    makeGrade('grd-3', inst1Id, 'stu-maya', 'cls-10a', 'English Literature', 'Analytical Essay', 'midterm', 'Term 1', 90, 100, 'tch-marcus', 'Persuasive thesis', '2026-10-10'),
    makeGrade('grd-4', inst1Id, 'stu-maya', 'cls-10a', 'Mathematics', 'Calculus Foundations', 'midterm', 'Term 2', 93, 100, 'tch-elena', 'Excellent proof structure', '2026-11-12'),
    makeGrade('grd-5', inst1Id, 'stu-maya', 'cls-10a', 'Physics', 'Dynamics Exam', 'final', 'Term 2', 91, 100, 'tch-elena', 'Top quartile score', '2026-11-15'),
    makeGrade('grd-6', inst1Id, 'stu-maya', 'cls-10a', 'Chemistry', 'Stoichiometry Test', 'midterm', 'Term 2', 89, 100, 'tch-priya', 'Accurate balancing', '2026-11-18'),
    makeGrade('grd-7', inst1Id, 'stu-maya', 'cls-10a', 'Mathematics', 'Winter Midterm', 'midterm', 'Term 3', 96, 100, 'tch-elena', 'Highest mark in Section A', '2026-12-14'),
    makeGrade('grd-8', inst1Id, 'stu-maya', 'cls-10a', 'Physics', 'Optics Practical', 'quiz', 'Term 3', 94, 100, 'tch-elena', 'Precise error analysis', '2026-12-16'),
    makeGrade('grd-9', inst1Id, 'stu-maya', 'cls-10a', 'English Literature', 'Modernist Seminar', 'midterm', 'Term 3', 92, 100, 'tch-marcus', 'Nuanced textual citations', '2026-12-17'),
    makeGrade('grd-10', inst1Id, 'stu-maya', 'cls-10a', 'World History', 'Industrial Era Paper', 'midterm', 'Term 3', 91, 100, 'tch-marcus', 'Well-researched primary sources', '2026-12-18'),

    // Liam Patel
    makeGrade('grd-11', inst1Id, 'stu-liam', 'cls-10a', 'Mathematics', 'Unit 1 Assessment', 'midterm', 'Term 1', 81, 100, 'tch-elena', 'Good progress', '2026-10-05'),
    makeGrade('grd-12', inst1Id, 'stu-liam', 'cls-10a', 'Mathematics', 'Calculus Foundations', 'midterm', 'Term 2', 84, 100, 'tch-elena', 'Steady improvement', '2026-11-12'),
    makeGrade('grd-13', inst1Id, 'stu-liam', 'cls-10a', 'Mathematics', 'Winter Midterm', 'midterm', 'Term 3', 87, 100, 'tch-elena', 'Strong application', '2026-12-14'),
    makeGrade('grd-14', inst1Id, 'stu-liam', 'cls-10a', 'Physics', 'Optics Practical', 'quiz', 'Term 3', 83, 100, 'tch-elena', 'Review wave equations', '2026-12-16'),
    makeGrade('grd-15', inst1Id, 'stu-liam', 'cls-10a', 'English Literature', 'Modernist Seminar', 'midterm', 'Term 3', 89, 100, 'tch-marcus', 'Thoughtful seminar participation', '2026-12-17'),

    // Noah Kim
    makeGrade('grd-16', inst1Id, 'stu-noah', 'cls-10a', 'Mathematics', 'Winter Midterm', 'midterm', 'Term 3', 72, 100, 'tch-elena', 'Missed review sessions; extra tutoring recommended', '2026-12-14'),
    makeGrade('grd-17', inst1Id, 'stu-noah', 'cls-10a', 'Physics', 'Optics Practical', 'quiz', 'Term 3', 68, 100, 'tch-elena', 'Lab report incomplete', '2026-12-16'),
    makeGrade('grd-18', inst1Id, 'stu-noah', 'cls-10a', 'Chemistry', 'Stoichiometry Test', 'midterm', 'Term 2', 76, 100, 'tch-priya', 'Understands basics', '2026-11-18'),

    // Section B & Grade 9 for Section Testing Reports
    makeGrade('grd-19', inst1Id, 'stu-sofia', 'cls-10b', 'Mathematics', 'Winter Midterm', 'midterm', 'Term 3', 91, 100, 'tch-elena', 'Consistent excellence', '2026-12-14'),
    makeGrade('grd-20', inst1Id, 'stu-sofia', 'cls-10b', 'English Literature', 'Modernist Seminar', 'midterm', 'Term 3', 94, 100, 'tch-marcus', 'Exemplary essay craft', '2026-12-17'),
    makeGrade('grd-21', inst1Id, 'stu-ethan', 'cls-10b', 'Mathematics', 'Winter Midterm', 'midterm', 'Term 3', 64, 100, 'tch-elena', 'Needs practice on quadratic systems', '2026-12-14'),
    makeGrade('grd-22', inst1Id, 'stu-ethan', 'cls-10b', 'English Literature', 'Modernist Seminar', 'midterm', 'Term 3', 75, 100, 'tch-marcus', 'Improving clarity', '2026-12-17'),
    makeGrade('grd-23', inst1Id, 'stu-ava', 'cls-9a', 'Algebra II', 'Polynomials Quiz', 'quiz', 'Term 3', 95, 100, 'tch-elena', 'Mastered factoring', '2026-12-15'),
    makeGrade('grd-24', inst1Id, 'stu-ava', 'cls-9a', 'Biology', 'Cellular Respiration Lab', 'midterm', 'Term 3', 92, 100, 'tch-priya', 'Detailed microscope diagrams', '2026-12-16'),
  ];

  const oakHomework: HomeworkAssignment[] = [
    {
      id: 'hw-1',
      instituteId: inst1Id,
      classId: 'cls-10a',
      subject: 'Mathematics',
      title: 'Trigonometric Identities Problem Set #8',
      description: 'Complete problems 1–18 in Chapter 6, showing full step-by-step proofs for even-numbered identities.',
      dueDate: isoDateDaysAgo(-2),
      teacherId: 'tch-elena',
      teacherName: 'Dr. Elena Vance',
      submissions: {
        'stu-maya': { status: 'submitted', submittedAt: isoDateDaysAgo(0) },
        'stu-liam': { status: 'pending' },
        'stu-noah': { status: 'pending' },
      },
      createdAt: isoDateDaysAgo(2),
    },
    {
      id: 'hw-2',
      instituteId: inst1Id,
      classId: 'cls-10a',
      subject: 'Physics',
      title: 'Refraction Index Lab Reflection',
      description: 'Plot Snell’s Law angle measurements and compute experimental percentage error against crown glass.',
      dueDate: isoDateDaysAgo(-4),
      teacherId: 'tch-elena',
      teacherName: 'Dr. Elena Vance',
      submissions: {
        'stu-maya': { status: 'reviewed', submittedAt: isoDateDaysAgo(1) },
        'stu-liam': { status: 'submitted', submittedAt: isoDateDaysAgo(0) },
      },
      createdAt: isoDateDaysAgo(3),
    },
    {
      id: 'hw-3',
      instituteId: inst1Id,
      classId: 'cls-10a',
      subject: 'English Literature',
      title: 'Comparative Reading Response: The Great Gatsby',
      description: 'Write a 600-word close reading analyzing recurring color symbolism in Chapters 3 and 7.',
      dueDate: isoDateDaysAgo(-5),
      teacherId: 'tch-marcus',
      teacherName: 'Marcus Thorne',
      submissions: {
        'stu-maya': { status: 'pending' },
      },
      createdAt: isoDateDaysAgo(1),
    },
    {
      id: 'hw-4',
      instituteId: inst1Id,
      classId: 'cls-10b',
      subject: 'Mathematics',
      title: 'Quadratic Optimization Worksheet',
      description: 'Solve applied area and projectile motion word problems 1–10.',
      dueDate: isoDateDaysAgo(-3),
      teacherId: 'tch-elena',
      teacherName: 'Dr. Elena Vance',
      submissions: {
        'stu-sofia': { status: 'submitted', submittedAt: isoDateDaysAgo(0) },
      },
      createdAt: isoDateDaysAgo(2),
    },
  ];

  const oakFees: FeeInvoice[] = [
    {
      id: 'fee-1',
      instituteId: inst1Id,
      studentId: 'stu-maya',
      title: 'Term 3 Tuition & Science Lab Fee',
      term: 'Term 3',
      amountDue: 1450,
      amountPaid: 1450,
      dueDate: '2026-12-05',
      status: 'paid',
      receiptNo: 'RCP-OAK-8841',
      paymentMethod: 'Bank Transfer',
      paidAt: '2026-12-02',
    },
    {
      id: 'fee-2',
      instituteId: inst1Id,
      studentId: 'stu-liam',
      title: 'Term 3 Tuition & Science Lab Fee',
      term: 'Term 3',
      amountDue: 1450,
      amountPaid: 900,
      dueDate: '2026-12-15',
      status: 'partial',
      receiptNo: 'RCP-OAK-8862',
      paymentMethod: 'Card',
      paidAt: '2026-12-10',
    },
    {
      id: 'fee-3',
      instituteId: inst1Id,
      studentId: 'stu-noah',
      title: 'Term 3 Tuition & Transport Fee',
      term: 'Term 3',
      amountDue: 1620,
      amountPaid: 0,
      dueDate: '2026-12-10',
      status: 'overdue',
    },
    {
      id: 'fee-4',
      instituteId: inst1Id,
      studentId: 'stu-sofia',
      title: 'Term 3 Tuition & Science Lab Fee',
      term: 'Term 3',
      amountDue: 1450,
      amountPaid: 1450,
      dueDate: '2026-12-05',
      status: 'paid',
      receiptNo: 'RCP-OAK-8849',
      paymentMethod: 'Bank Transfer',
      paidAt: '2026-12-04',
    },
    {
      id: 'fee-5',
      instituteId: inst1Id,
      studentId: 'stu-ethan',
      title: 'Term 3 Tuition & Athletics Levy',
      term: 'Term 3',
      amountDue: 1520,
      amountPaid: 0,
      dueDate: '2026-12-28',
      status: 'unpaid',
    },
  ];

  const oakPayroll: PayrollRecord[] = [
    {
      id: 'pay-1',
      instituteId: inst1Id,
      teacherId: 'tch-elena',
      month: '2026-12',
      baseSalary: 5400,
      allowances: 650,
      deductions: 420,
      netPay: 5630,
      paymentStatus: 'paid',
      paidAt: '2026-12-18',
      referenceNo: 'PAY-202612-104',
    },
    {
      id: 'pay-2',
      instituteId: inst1Id,
      teacherId: 'tch-marcus',
      month: '2026-12',
      baseSalary: 4950,
      allowances: 500,
      deductions: 380,
      netPay: 5070,
      paymentStatus: 'paid',
      paidAt: '2026-12-18',
      referenceNo: 'PAY-202612-112',
    },
    {
      id: 'pay-3',
      instituteId: inst1Id,
      teacherId: 'tch-priya',
      month: '2026-12',
      baseSalary: 5150,
      allowances: 550,
      deductions: 390,
      netPay: 5310,
      paymentStatus: 'pending',
    },
  ];

  const oakTeacherAttendance: TeacherAttendanceRecord[] = [
    {
      id: 'tatt-1',
      instituteId: inst1Id,
      teacherId: 'tch-elena',
      date: isoDateDaysAgo(0),
      status: 'present',
      checkInTime: '07:48 AM',
    },
    {
      id: 'tatt-2',
      instituteId: inst1Id,
      teacherId: 'tch-marcus',
      date: isoDateDaysAgo(0),
      status: 'present',
      checkInTime: '07:55 AM',
    },
    {
      id: 'tatt-3',
      instituteId: inst1Id,
      teacherId: 'tch-priya',
      date: isoDateDaysAgo(0),
      status: 'late',
      checkInTime: '08:22 AM',
      note: 'Morning lab prep supply pickup',
    },
  ];

  const oakEvents: CalendarEvent[] = [
    {
      id: 'evt-1',
      instituteId: inst1Id,
      title: 'Term 3 Final Examination Week',
      date: '2026-12-22',
      endDate: '2026-12-26',
      category: 'exam',
      audience: 'all',
      location: 'Main Academic Hall',
      description: 'Final written exams across Grades 9 and 10. Arrive 15 minutes early with Student ID Card.',
    },
    {
      id: 'evt-2',
      instituteId: inst1Id,
      title: 'Parent–Teacher Academic Review',
      date: '2026-12-28',
      category: 'meeting',
      audience: 'parents',
      location: 'Faculty Commons & Online',
      description: 'Individual 15-minute progress reviews and Term 3 report card distribution.',
    },
    {
      id: 'evt-3',
      instituteId: inst1Id,
      title: 'Term 3 Fee Settlement Deadline',
      date: '2026-12-28',
      category: 'deadline',
      audience: 'parents',
      location: 'Bursar Office / Portal',
      description: 'Final date to settle outstanding Term 3 tuition balances prior to winter break.',
    },
    {
      id: 'evt-4',
      instituteId: inst1Id,
      title: 'Winter Break Campus Closure',
      date: '2026-12-30',
      endDate: '2027-01-04',
      category: 'holiday',
      audience: 'all',
      location: 'Campus Wide',
      description: 'Administrative offices and classrooms closed for Winter Recess.',
    },
  ];

  const oakAnnouncements: Announcement[] = [
    {
      id: 'ann-1',
      instituteId: inst1Id,
      title: 'Term 3 Report Cards & Exam Schedule Published',
      body: 'Midterm analytics and Term 3 examination room assignments are now live. Parents and students can download verified PDF summaries directly from the Reports tab.',
      priority: 'urgent',
      targetRole: 'all',
      authorName: 'Principal Arthur Pendelton',
      createdAt: '2026-12-19T14:30:00Z',
    },
    {
      id: 'ann-2',
      instituteId: inst1Id,
      title: 'Faculty Attendance & December Payroll Window',
      body: 'All teaching staff should confirm daily check-in logs before 4:00 PM Friday for December payroll reconciliation.',
      priority: 'normal',
      targetRole: 'teacher',
      authorName: 'HR & Bursar Office',
      createdAt: '2026-12-18T09:15:00Z',
    },
  ];

  // Second Institute: Crestview STEM Institute (proves multi-institute tenant isolation)
  const crestClasses: ClassSection[] = [
    {
      id: 'cls-cs11',
      instituteId: inst2Id,
      name: 'Grade 11 - Robotics A',
      gradeLevel: 'Grade 11',
      section: 'A',
      classTeacherId: 'tch-soren',
      room: 'Lab 301',
      subjects: ['AP Calculus', 'Robotics Engineering', 'Computer Science'],
      academicYear: '2026–2027',
    },
  ];

  const crestTeachers: TeacherProfile[] = [
    {
      id: 'tch-soren',
      instituteId: inst2Id,
      employeeNo: 'CR-201',
      fullName: 'Dr. Soren Lindqvist',
      email: 'soren@crestviewstem.edu',
      phone: '+12065550171',
      department: 'Robotics & CS',
      subjects: ['Robotics Engineering', 'Computer Science'],
      baseSalary: 6100,
      allowances: 700,
      deductions: 480,
      status: 'active',
    },
  ];

  const crestStudents: StudentRecord[] = [
    {
      id: 'stu-aria',
      instituteId: inst2Id,
      admissionNo: 'CREST-26-101',
      fullName: 'Aria Sterling',
      classId: 'cls-cs11',
      section: 'A',
      rollNo: '01',
      guardianName: 'Natalie Sterling',
      guardianEmail: 'natalie.sterling@example.com',
      guardianPhone: '+12065550191',
      bloodGroup: 'A+',
      dob: '2009-08-11',
      address: '510 Westlake Ave, Seattle, WA',
      status: 'active',
    },
  ];

  const crestGrades: GradeRecord[] = [
    makeGrade('grd-c1', inst2Id, 'stu-aria', 'cls-cs11', 'Robotics Engineering', 'Kinematics Prototype', 'midterm', 'Term 3', 95, 100, 'tch-soren', 'Outstanding PID tuning', '2026-12-15'),
    makeGrade('grd-c2', inst2Id, 'stu-aria', 'cls-cs11', 'Computer Science', 'Algorithms Midterm', 'midterm', 'Term 3', 92, 100, 'tch-soren', 'Clean graph traversal solutions', '2026-12-17'),
  ];

  const crestAttendance: AttendanceRecord[] = [
    {
      id: 'att-c1',
      instituteId: inst2Id,
      studentId: 'stu-aria',
      classId: 'cls-cs11',
      date: isoDateDaysAgo(0),
      status: 'present',
      markedBy: 'tch-soren',
      updatedAt: `${isoDateDaysAgo(0)}T08:30:00Z`,
    },
  ];

  const crestHomework: HomeworkAssignment[] = [
    {
      id: 'hw-c1',
      instituteId: inst2Id,
      classId: 'cls-cs11',
      subject: 'Robotics Engineering',
      title: 'Servo Torque Calculation Sheet',
      description: 'Submit torque-to-weight ratios for the 3-DOF robotic arm.',
      dueDate: isoDateDaysAgo(-3),
      teacherId: 'tch-soren',
      teacherName: 'Dr. Soren Lindqvist',
      submissions: {},
      createdAt: isoDateDaysAgo(1),
    },
  ];

  const crestFees: FeeInvoice[] = [
    {
      id: 'fee-c1',
      instituteId: inst2Id,
      studentId: 'stu-aria',
      title: 'Term 3 Robotics Lab & Tuition',
      term: 'Term 3',
      amountDue: 1850,
      amountPaid: 1850,
      dueDate: '2026-12-05',
      status: 'paid',
      receiptNo: 'RCP-CREST-109',
      paymentMethod: 'Card',
      paidAt: '2026-12-03',
    },
  ];

  const crestPayroll: PayrollRecord[] = [
    {
      id: 'pay-c1',
      instituteId: inst2Id,
      teacherId: 'tch-soren',
      month: '2026-12',
      baseSalary: 6100,
      allowances: 700,
      deductions: 480,
      netPay: 6320,
      paymentStatus: 'paid',
      paidAt: '2026-12-18',
      referenceNo: 'PAY-CR-202612',
    },
  ];

  const crestEvents: CalendarEvent[] = [
    {
      id: 'evt-c1',
      instituteId: inst2Id,
      title: 'Regional Robotics Qualifier',
      date: '2026-12-23',
      category: 'event',
      audience: 'all',
      location: 'Innovation Arena',
      description: 'Crestview Grade 11 Robotics showcase.',
    },
  ];

  const crestAnnouncements: Announcement[] = [
    {
      id: 'ann-c1',
      instituteId: inst2Id,
      title: 'Lab Safety Certification Due Friday',
      body: 'All Grade 11 Robotics students must confirm lab checklist completion.',
      priority: 'normal',
      targetRole: 'all',
      authorName: 'Dr. Soren Lindqvist',
      createdAt: '2026-12-19T11:00:00Z',
    },
  ];

  const users: StoredUser[] = [
    // Oakridge Academy demo portal accounts (passwordless demo-signin route ONLY)
    {
      id: 'usr-oak-admin',
      instituteId: inst1Id,
      displayName: 'Arthur Pendelton',
      email: 'admin@oakridge.edu',
      passwordHash: '',
      role: 'admin',
      linkedStudentIds: [],
      isDemoAccount: true,
    },
    {
      id: 'usr-oak-teacher',
      instituteId: inst1Id,
      displayName: 'Dr. Elena Vance',
      email: 'elena.vance@oakridge.edu',
      passwordHash: '',
      role: 'teacher',
      linkedStudentIds: [],
      teacherId: 'tch-elena',
      avatarUrl: '/src/assets/images/avatar_teacher_elena_1797767946385.jpg',
      isDemoAccount: true,
    },
    {
      id: 'usr-oak-parent',
      instituteId: inst1Id,
      displayName: 'Grace Lin (Parent of Maya)',
      email: 'grace.lin@familymail.com',
      passwordHash: '',
      role: 'parent',
      linkedStudentIds: ['stu-maya'],
      isDemoAccount: true,
    },
    {
      id: 'usr-oak-student',
      instituteId: inst1Id,
      displayName: 'Maya Lin',
      email: 'maya.lin@students.oakridge.edu',
      passwordHash: '',
      role: 'student',
      linkedStudentIds: ['stu-maya'],
      studentId: 'stu-maya',
      avatarUrl: '/src/assets/images/avatar_student_maya_1797767945856.jpg',
      isDemoAccount: true,
    },
    // Crestview STEM Institute demo admin
    {
      id: 'usr-crest-admin',
      instituteId: inst2Id,
      displayName: 'Dr. Soren Lindqvist',
      email: 'admin@crestviewstem.edu',
      passwordHash: '',
      role: 'admin',
      linkedStudentIds: [],
      teacherId: 'tch-soren',
      isDemoAccount: true,
    },
  ];

  return {
    users,
    institutes: {
      [inst1Id]: {
        institute: oakridge,
        classes: oakClasses,
        students: oakStudents,
        attendance: oakAttendance,
        grades: oakGrades,
        homework: oakHomework,
        fees: oakFees,
        teachers: oakTeachers,
        payroll: oakPayroll,
        teacherAttendance: oakTeacherAttendance,
        calendarEvents: oakEvents,
        announcements: oakAnnouncements,
        processedMutationIds: [],
      },
      [inst2Id]: {
        institute: crestview,
        classes: crestClasses,
        students: crestStudents,
        attendance: crestAttendance,
        grades: crestGrades,
        homework: crestHomework,
        fees: crestFees,
        teachers: crestTeachers,
        payroll: crestPayroll,
        teacherAttendance: [],
        calendarEvents: crestEvents,
        announcements: crestAnnouncements,
        processedMutationIds: [],
      },
    },
  };
}

let memoryStore: PersistedStore | null = null;

export function loadStore(): PersistedStore {
  if (memoryStore) return memoryStore;
  try {
    if (fs.existsSync(STORE_FILE)) {
      const raw = fs.readFileSync(STORE_FILE, 'utf8');
      memoryStore = JSON.parse(raw) as PersistedStore;
      return memoryStore;
    }
  } catch {
    // Fall back to fresh seed if corrupted
  }
  memoryStore = buildSeedStore();
  saveStore(memoryStore);
  return memoryStore;
}

export function saveStore(store: PersistedStore): void {
  memoryStore = store;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmpFile = `${STORE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpFile, STORE_FILE);
}
