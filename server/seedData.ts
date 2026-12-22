import type {
  Announcement,
  AttendanceRecord,
  CalendarEvent,
  ClassSection,
  ClassTest,
  FeeInvoice,
  GradeRecord,
  HomeworkAssignment,
  Institute,
  LeaveRequest,
  PayrollRecord,
  StudentRecord,
  SubjectRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
  TimetableSlot,
  UserRole,
} from '../src/types/school.ts';

export interface StoredUser {
  id: string;
  instituteId: string;
  displayName: string;
  title?: string;
  email: string;
  phone?: string;
  passwordHash: string; // salt:scryptHex
  role: UserRole;
  linkedStudentIds: string[];
  teacherId?: string;
  studentId?: string;
  avatarUrl?: string;
  firebaseUid?: string;
  mustChangePassword?: boolean;
  tokenVersion?: number;
  createdAt?: string;
}

export interface StoredPushSubscription {
  id: string;
  instituteId: string;
  userId: string;
  role: UserRole;
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
  createdAt: string;
  updatedAt: string;
}

export interface InstituteDataBucket {
  institute: Institute;
  classes: ClassSection[];
  subjects: SubjectRecord[];
  timetable?: TimetableSlot[];
  students: StudentRecord[];
  attendance: AttendanceRecord[];
  leaveRequests?: LeaveRequest[];
  grades: GradeRecord[];
  classTests?: ClassTest[];
  homework: HomeworkAssignment[];
  fees: FeeInvoice[];
  teachers: TeacherProfile[];
  payroll: PayrollRecord[];
  teacherAttendance: TeacherAttendanceRecord[];
  calendarEvents: CalendarEvent[];
  announcements: Announcement[];
  pushSubscriptions?: StoredPushSubscription[];
  processedMutationIds: string[];
}

export interface PersistedStore {
  schemaVersion: number;
  users: StoredUser[];
  institutes: Record<string, InstituteDataBucket>;
}

export function buildEmptyStore(): PersistedStore {
  return {
    schemaVersion: 3,
    users: [],
    institutes: {},
  };
}
