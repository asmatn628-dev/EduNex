export type UserRole = 'admin' | 'teacher' | 'parent' | 'student';

export type AttendanceStatus = 'present' | 'absent' | 'late' | 'excused';
export type AssessmentType = 'test' | 'homework' | 'quiz' | 'midterm' | 'final';
export type FeeStatus = 'paid' | 'partial' | 'unpaid' | 'overdue';
export type CalendarCategory = 'exam' | 'holiday' | 'meeting' | 'deadline' | 'event';
export type AnnouncementPriority = 'normal' | 'urgent';
export type DayOfWeek = 'Mon' | 'Tue' | 'Wed' | 'Thu' | 'Fri' | 'Sat';

export interface TimetableSlot {
  id: string;
  instituteId: string;
  classId: string;
  dayOfWeek: DayOfWeek;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subject: string;
  teacherId?: string;
  room?: string;
}

export interface LeaveRequest {
  id: string;
  instituteId: string;
  requesterRole: 'student' | 'parent' | 'teacher';
  studentId?: string;
  teacherId?: string;
  applicantName: string;
  category: 'sick' | 'family' | 'academic' | 'other';
  startDate: string;
  endDate: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
}

export interface PortalLoginAccess {
  teacher?: boolean;
  parent?: boolean;
  student?: boolean;
}

import type { InstituteSubscription } from './billing';

export interface Institute {
  id: string;
  name: string;
  instituteType?: string; // e.g., School, Academy, College, Coaching Center
  code: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  academicYear?: string;
  logoUrl?: string;
  logoKey?: string;
  classCatalog?: string[];
  classDefaultFees?: Record<string, number>;
  portalLoginAccess?: PortalLoginAccess;
  subscription?: InstituteSubscription;
  createdAt: string;
}

export interface SessionUser {
  id: string;
  instituteId: string;
  displayName: string;
  title?: string;
  email: string;
  phone?: string;
  role: UserRole;
  linkedStudentIds: string[];
  teacherId?: string;
  studentId?: string;
  avatarUrl?: string;
  mustChangePassword?: boolean;
}

export interface ParentFamilyInstituteSummary {
  instituteId: string;
  instituteName: string;
  instituteCode: string;
  academicYear?: string;
  role: UserRole;
  studentCount: number;
  children: Array<{
    id: string;
    fullName: string;
    admissionNo: string;
    classLabel: string;
    rollNo: string;
  }>;
}

export interface AdminAccountSummary {
  id: string;
  instituteId: string;
  displayName: string;
  title?: string;
  email: string;
  phone?: string;
  mustChangePassword?: boolean;
  createdAt?: string;
}

export interface CredentialStatusSummary {
  userId: string;
  phone?: string;
  mustChangePassword: boolean;
}

export interface ClassSection {
  id: string;
  instituteId: string;
  name: string; // e.g., "Grade 10 - Section A"
  gradeLevel: string; // e.g., "Grade 10"
  section: string; // e.g., "A"
  classTeacherId: string;
  room: string;
  subjects: string[];
  defaultFee?: number;
  academicYear: string;
}

export interface SubjectRecord {
  id: string;
  instituteId: string;
  code: string; // e.g., "MATH-101"
  name: string; // e.g., "Mathematics"
  gradeLevel?: string; // Class / Grade this subject belongs to, e.g., "Grade 10"
  department: string; // e.g., "Mathematics & Logic"
  description: string;
  credits: number;
  weeklyPeriods: number;
  passingScore: number; // percentage threshold, e.g., 60
  maxScore: number; // default assessment max score, e.g., 100
  teacherIds: string[];
  classIds: string[];
  status: 'active' | 'archived';
  createdAt: string;
}

export type GuardianRelation = 'parent' | 'guardian';

export interface StudentSectionHistoryEntry {
  classId: string;
  from: string; // YYYY-MM (inclusive start, empty string if from enrollment)
  to?: string; // YYYY-MM (inclusive end, omitted if current)
}

export interface StudentRecord {
  id: string;
  instituteId: string;
  admissionNo: string;
  fullName: string;
  classId: string;
  section: string;
  rollNo: string;
  phone?: string;
  guardianRelation?: GuardianRelation;
  guardianName: string;
  guardianEmail: string;
  guardianPhone: string;
  bloodGroup: string;
  dob: string;
  address: string;
  cnic?: string;
  caste?: string;
  motherTongue?: string;
  religion?: string;
  gender?: 'male' | 'female' | 'other' | '';
  nationality?: string;
  birthPlace?: string;
  guardianCnic?: string;
  guardianOccupation?: string;
  guardianEducation?: string;
  guardianCaste?: string;
  guardianMotherTongue?: string;
  guardianAddress?: string;
  photoUrl?: string;
  photoKey?: string;
  monthlyFee?: number;
  sectionHistory?: StudentSectionHistoryEntry[];
  loginEnabled?: boolean;
  parentLoginEnabled?: boolean;
  status: 'active' | 'inactive';
}

export interface AttendanceRecord {
  id: string;
  instituteId: string;
  studentId: string;
  classId: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  markedBy: string;
  note?: string;
  updatedAt: string;
}

export interface GradeRecord {
  id: string;
  instituteId: string;
  studentId: string;
  classId: string;
  subject: string;
  assessmentName: string;
  assessmentType: AssessmentType;
  term: string; // e.g., "Term 1", "Term 2", "Term 3"
  score: number;
  maxScore: number;
  percentage: number;
  letterGrade: string;
  gpaPoints: number;
  teacherId: string;
  remarks?: string;
  gradedAt: string;
}

export interface ClassTestSubject {
  subject: string;
  maxScore: number;
}

export type ClassTestStatus = 'scheduled' | 'conducted';

export interface SeenReceipt {
  seenAt: string; // ISO timestamp
  seenByRole: 'student' | 'parent';
  seenByName?: string;
}

export interface ClassTest {
  id: string;
  instituteId: string;
  classId: string;
  title: string;
  assessmentType: AssessmentType;
  term: string;
  testDate: string; // YYYY-MM-DD
  subjects: ClassTestSubject[];
  passingScore?: number;
  status?: ClassTestStatus;
  notes?: string;
  seenBy?: Record<string, SeenReceipt>;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface HomeworkAssignment {
  id: string;
  instituteId: string;
  classId: string;
  subject: string;
  title: string;
  description: string;
  dueDate: string;
  teacherId: string;
  teacherName: string;
  attachmentKey?: string;
  attachmentName?: string;
  submissions: Record<string, {
    status: 'pending' | 'submitted' | 'reviewed';
    submittedAt?: string;
    note?: string;
  }>;
  seenBy?: Record<string, SeenReceipt>;
  createdAt: string;
}

export interface FeeInvoice {
  id: string;
  instituteId: string;
  studentId: string;
  classId?: string;
  title: string;
  term: string;
  amountDue: number;
  discount?: number;
  amountPaid: number;
  dueDate: string;
  status: FeeStatus;
  receiptNo?: string;
  paymentMethod?: string;
  paidBy?: string;
  recordedBy?: string;
  paymentNote?: string;
  month?: string;
  familyKey?: string;
  paidAt?: string;
  waived?: boolean;
  waivedReason?: string;
}

export interface TeacherProfile {
  id: string;
  instituteId: string;
  employeeNo: string;
  fullName: string;
  email: string;
  phone: string;
  department: string;
  subjects: string[];
  avatarUrl?: string;
  baseSalary: number;
  allowances: number;
  deductions: number;
  loginEnabled?: boolean;
  status: 'active' | 'on_leave';
}

export interface PayrollRecord {
  id: string;
  instituteId: string;
  teacherId: string;
  month: string; // YYYY-MM
  baseSalary: number;
  allowances: number;
  deductions: number;
  netPay: number;
  paymentStatus: 'paid' | 'pending';
  paidAt?: string;
  referenceNo?: string;
}

export interface TeacherAttendanceRecord {
  id: string;
  instituteId: string;
  teacherId: string;
  date: string; // YYYY-MM-DD
  status: 'present' | 'absent' | 'late' | 'leave';
  checkInTime?: string;
  note?: string;
  markedBy?: string;
  updatedAt?: string;
}

export interface CalendarEvent {
  id: string;
  instituteId: string;
  title: string;
  date: string; // YYYY-MM-DD
  endDate?: string;
  category: CalendarCategory;
  audience: 'all' | 'teachers' | 'parents' | 'students';
  location?: string;
  description: string;
}

export interface Announcement {
  id: string;
  instituteId: string;
  title: string;
  body: string;
  priority: AnnouncementPriority;
  targetRole: 'all' | UserRole;
  authorName: string;
  createdAt: string;
}

export interface InstituteBundle {
  institute: Institute;
  classes: ClassSection[];
  subjects: SubjectRecord[];
  timetable: TimetableSlot[];
  students: StudentRecord[];
  attendance: AttendanceRecord[];
  leaveRequests: LeaveRequest[];
  grades: GradeRecord[];
  classTests?: ClassTest[];
  homework: HomeworkAssignment[];
  fees: FeeInvoice[];
  teachers: TeacherProfile[];
  payroll: PayrollRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  calendarEvents: CalendarEvent[];
  announcements: Announcement[];
  admins?: AdminAccountSummary[];
  credentialStatuses?: Record<string, CredentialStatusSummary>;
  r2Configured: boolean;
  lastSyncedAt: string;
  syncVersion?: string;
  processedMutationIds?: string[];
  localAppliedMutationIds?: string[];
}

export interface PendingSyncMutation {
  mutationId: string;
  type:
    | 'UPSERT_ATTENDANCE'
    | 'UPSERT_BATCH_ATTENDANCE'
    | 'SUBMIT_LEAVE_REQUEST'
    | 'REVIEW_LEAVE_REQUEST'
    | 'UPSERT_TIMETABLE_SLOT'
    | 'DELETE_TIMETABLE_SLOT'
    | 'UPSERT_GRADE'
    | 'UPSERT_BATCH_GRADES'
    | 'DELETE_GRADE'
    | 'UPSERT_CLASS_TEST'
    | 'DELETE_CLASS_TEST'
    | 'MARK_CLASS_TEST_SEEN'
    | 'UPSERT_HOMEWORK'
    | 'TOGGLE_HOMEWORK_SUBMISSION'
    | 'MARK_HOMEWORK_SEEN'
    | 'UPSERT_FEE'
    | 'RECORD_FEE_PAYMENT'
    | 'REVOKE_FEE'
    | 'DELETE_FEE'
    | 'GENERATE_MONTHLY_FEES'
    | 'ISSUE_FAMILY_FEES'
    | 'RECORD_FAMILY_FEE_PAYMENT'
    | 'UPSERT_PAYROLL'
    | 'UPSERT_TEACHER_ATTENDANCE'
    | 'UPSERT_CALENDAR_EVENT'
    | 'DELETE_CALENDAR_EVENT'
    | 'CREATE_ANNOUNCEMENT'
    | 'UPSERT_STUDENT'
    | 'DELETE_STUDENT'
    | 'UPSERT_TEACHER'
    | 'DELETE_TEACHER'
    | 'UPSERT_CLASS'
    | 'DELETE_CLASS'
    | 'UPSERT_SUBJECT'
    | 'DELETE_SUBJECT'
    | 'UPDATE_INSTITUTE';
  payload: unknown;
  queuedAt: string;
}
