import type {
  AttendanceRecord,
  CalendarEvent,
  ClassSection,
  FeeInvoice,
  GradeRecord,
  HomeworkAssignment,
  LeaveRequest,
  PayrollRecord,
  StudentRecord,
  TeacherAttendanceRecord,
  TeacherProfile,
  TimetableSlot,
} from '../types/school';
import {
  computeStudentAttendanceSummary,
  computeStudentGpaSummary,
  type StudentAttendanceSummary,
} from './grading.ts';

export interface SubjectPerformanceStat {
  subject: string;
  averagePercentage: number;
  count: number;
  latestScore: number;
  latestMaxScore: number;
  latestLetter: string;
}

export interface StudentAnalytics {
  attendance: StudentAttendanceSummary;
  recentAttendance: AttendanceRecord[];
  academics: {
    gpa: number;
    averagePercentage: number;
    letterGrade: string;
    standing: string;
    totalAssessments: number;
    subjectBreakdown: SubjectPerformanceStat[];
    bestSubject: SubjectPerformanceStat | null;
    weakestSubject: SubjectPerformanceStat | null;
    recentGrades: GradeRecord[];
  };
  fees: {
    totalDue: number;
    totalPaid: number;
    balance: number;
    collectionRate: number;
    paidCount: number;
    partialCount: number;
    unpaidCount: number;
    overdueCount: number;
    invoices: FeeInvoice[];
  };
  homework: {
    assigned: number;
    submitted: number;
    reviewed: number;
    pending: number;
    completionRate: number;
  };
  leaves: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    recent: LeaveRequest[];
  };
}

export interface TeacherSectionLoad {
  section: ClassSection;
  studentCount: number;
  isClassTeacher: boolean;
}

export interface TeacherAnalytics {
  assignedSections: TeacherSectionLoad[];
  classTeacherCount: number;
  totalStudentsReached: number;
  attendance: {
    totalDays: number;
    presentDays: number;
    lateDays: number;
    absentDays: number;
    leaveDays: number;
    rate: number;
    recent: TeacherAttendanceRecord[];
  };
  teaching: {
    weeklyPeriods: number;
    subjectsCount: number;
    timetableSlots: TimetableSlot[];
    assessmentsGraded: number;
    averageGradedScore: number;
    homeworkAssigned: number;
    homeworkReviewed: number;
  };
  payroll: {
    monthlyNet: number;
    totalPaid: number;
    totalPending: number;
    paidRecords: number;
    pendingRecords: number;
    recent: PayrollRecord[];
  };
  leaves: {
    total: number;
    pending: number;
    approved: number;
    rejected: number;
    recent: LeaveRequest[];
  };
}

export function computeStudentAnalytics(params: {
  student: StudentRecord;
  attendance: ReadonlyArray<AttendanceRecord>;
  grades: ReadonlyArray<GradeRecord>;
  fees: ReadonlyArray<FeeInvoice>;
  homework: ReadonlyArray<HomeworkAssignment>;
  leaveRequests: ReadonlyArray<LeaveRequest>;
  calendarEvents?: ReadonlyArray<CalendarEvent>;
}): StudentAnalytics {
  const { student, attendance, grades, fees, homework, leaveRequests, calendarEvents } = params;

  const stuAttendance = attendance
    .filter((a) => a.studentId === student.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  const attendanceSummary = computeStudentAttendanceSummary(stuAttendance, calendarEvents);

  const stuGrades = grades
    .filter((g) => g.studentId === student.id)
    .sort((a, b) => b.gradedAt.localeCompare(a.gradedAt));
  const gpaSummary = computeStudentGpaSummary(stuGrades);

  const subjectMap = new Map<
    string,
    { subject: string; totalPct: number; count: number; latest: GradeRecord }
  >();
  for (const g of stuGrades) {
    const key = g.subject.trim().toLowerCase();
    if (!key) continue;
    const prev = subjectMap.get(key);
    if (!prev) {
      subjectMap.set(key, {
        subject: g.subject.trim(),
        totalPct: g.percentage,
        count: 1,
        latest: g,
      });
    } else {
      prev.totalPct += g.percentage;
      prev.count += 1;
      if (g.gradedAt > prev.latest.gradedAt) {
        prev.latest = g;
      }
    }
  }

  const subjectBreakdown: SubjectPerformanceStat[] = Array.from(subjectMap.values())
    .map((entry) => ({
      subject: entry.subject,
      averagePercentage: Math.round((entry.totalPct / entry.count) * 10) / 10,
      count: entry.count,
      latestScore: entry.latest.score,
      latestMaxScore: entry.latest.maxScore,
      latestLetter: entry.latest.letterGrade,
    }))
    .sort((a, b) => b.averagePercentage - a.averagePercentage);

  const stuFees = fees
    .filter((f) => f.studentId === student.id)
    .sort((a, b) => b.dueDate.localeCompare(a.dueDate));
  let totalDue = 0;
  let totalPaid = 0;
  let paidCount = 0;
  let partialCount = 0;
  let unpaidCount = 0;
  let overdueCount = 0;
  for (const f of stuFees) {
    totalDue += Number(f.amountDue) || 0;
    totalPaid += Number(f.amountPaid) || 0;
    if (f.status === 'paid') paidCount++;
    else if (f.status === 'partial') partialCount++;
    else if (f.status === 'overdue') overdueCount++;
    else unpaidCount++;
  }
  const balance = Math.max(0, totalDue - totalPaid);
  const collectionRate = totalDue > 0 ? Math.min(100, Math.round((totalPaid / totalDue) * 1000) / 10) : 100;

  const classHomework = homework.filter((h) => h.classId === student.classId);
  let submitted = 0;
  let reviewed = 0;
  for (const hw of classHomework) {
    const sub = hw.submissions?.[student.id];
    if (sub?.status === 'reviewed') {
      reviewed++;
      submitted++;
    } else if (sub?.status === 'submitted') {
      submitted++;
    }
  }
  const pending = Math.max(0, classHomework.length - submitted);
  const completionRate =
    classHomework.length > 0 ? Math.round((submitted / classHomework.length) * 1000) / 10 : 100;

  const stuLeaves = leaveRequests
    .filter((l) => l.studentId === student.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    attendance: attendanceSummary,
    recentAttendance: stuAttendance.slice(0, 12),
    academics: {
      gpa: gpaSummary.gpa,
      averagePercentage: gpaSummary.averagePercentage,
      letterGrade: gpaSummary.letterGrade,
      standing: gpaSummary.standing,
      totalAssessments: stuGrades.length,
      subjectBreakdown,
      bestSubject: subjectBreakdown[0] ?? null,
      weakestSubject:
        subjectBreakdown.length > 1 ? subjectBreakdown[subjectBreakdown.length - 1] : null,
      recentGrades: stuGrades.slice(0, 8),
    },
    fees: {
      totalDue,
      totalPaid,
      balance,
      collectionRate,
      paidCount,
      partialCount,
      unpaidCount,
      overdueCount,
      invoices: stuFees,
    },
    homework: {
      assigned: classHomework.length,
      submitted,
      reviewed,
      pending,
      completionRate,
    },
    leaves: {
      total: stuLeaves.length,
      pending: stuLeaves.filter((l) => l.status === 'pending').length,
      approved: stuLeaves.filter((l) => l.status === 'approved').length,
      rejected: stuLeaves.filter((l) => l.status === 'rejected').length,
      recent: stuLeaves.slice(0, 5),
    },
  };
}

export function computeTeacherAnalytics(params: {
  teacher: TeacherProfile;
  classes: ReadonlyArray<ClassSection>;
  students: ReadonlyArray<StudentRecord>;
  grades: ReadonlyArray<GradeRecord>;
  homework: ReadonlyArray<HomeworkAssignment>;
  payroll: ReadonlyArray<PayrollRecord>;
  teacherAttendance: ReadonlyArray<TeacherAttendanceRecord>;
  timetable: ReadonlyArray<TimetableSlot>;
  leaveRequests: ReadonlyArray<LeaveRequest>;
}): TeacherAnalytics {
  const {
    teacher,
    classes,
    students,
    grades,
    homework,
    payroll,
    teacherAttendance,
    timetable,
    leaveRequests,
  } = params;

  const teacherSubjectKeys = new Set(
    (teacher.subjects || []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  const teacherSlots = timetable
    .filter((t) => t.teacherId === teacher.id)
    .sort((a, b) => a.dayOfWeek.localeCompare(b.dayOfWeek) || a.periodNumber - b.periodNumber);
  const slotClassIds = new Set(teacherSlots.map((t) => t.classId));

  const assignedSections: TeacherSectionLoad[] = classes
    .filter((cls) => {
      if (cls.classTeacherId === teacher.id) return true;
      if (slotClassIds.has(cls.id)) return true;
      return (cls.subjects || []).some((sub) => teacherSubjectKeys.has(sub.trim().toLowerCase()));
    })
    .map((section) => ({
      section,
      studentCount: students.filter((s) => s.classId === section.id && s.status !== 'inactive').length,
      isClassTeacher: section.classTeacherId === teacher.id,
    }))
    .sort((a, b) => Number(b.isClassTeacher) - Number(a.isClassTeacher) || b.studentCount - a.studentCount);

  const reachedStudentIds = new Set<string>();
  assignedSections.forEach(({ section }) => {
    students
      .filter((s) => s.classId === section.id && s.status !== 'inactive')
      .forEach((s) => reachedStudentIds.add(s.id));
  });

  const att = teacherAttendance
    .filter((a) => a.teacherId === teacher.id)
    .sort((a, b) => b.date.localeCompare(a.date));
  let presentDays = 0;
  let lateDays = 0;
  let absentDays = 0;
  let leaveDays = 0;
  for (const r of att) {
    if (r.status === 'present') presentDays++;
    else if (r.status === 'late') lateDays++;
    else if (r.status === 'absent') absentDays++;
    else if (r.status === 'leave') leaveDays++;
  }
  const attRate =
    att.length > 0 ? Math.round(((presentDays + lateDays + leaveDays) / att.length) * 1000) / 10 : 100;

  const tchGrades = grades.filter((g) => g.teacherId === teacher.id);
  const avgGradedScore =
    tchGrades.length > 0
      ? Math.round((tchGrades.reduce((sum, g) => sum + g.percentage, 0) / tchGrades.length) * 10) / 10
      : 0;

  const tchHomework = homework.filter((h) => h.teacherId === teacher.id);
  let homeworkReviewed = 0;
  for (const hw of tchHomework) {
    homeworkReviewed += Object.values(hw.submissions || {}).filter(
      (s) => s.status === 'reviewed'
    ).length;
  }

  const tchPayroll = payroll
    .filter((p) => p.teacherId === teacher.id)
    .sort((a, b) => b.month.localeCompare(a.month));
  let totalPaid = 0;
  let totalPending = 0;
  let paidRecords = 0;
  let pendingRecords = 0;
  for (const rec of tchPayroll) {
    const net = Number(rec.netPay) || 0;
    if (rec.paymentStatus === 'paid') {
      totalPaid += net;
      paidRecords++;
    } else {
      totalPending += net;
      pendingRecords++;
    }
  }
  const monthlyNet = Math.max(
    0,
    (Number(teacher.baseSalary) || 0) +
      (Number(teacher.allowances) || 0) -
      (Number(teacher.deductions) || 0)
  );

  const tchLeaves = leaveRequests
    .filter((l) => l.teacherId === teacher.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return {
    assignedSections,
    classTeacherCount: assignedSections.filter((s) => s.isClassTeacher).length,
    totalStudentsReached: reachedStudentIds.size,
    attendance: {
      totalDays: att.length,
      presentDays,
      lateDays,
      absentDays,
      leaveDays,
      rate: attRate,
      recent: att.slice(0, 12),
    },
    teaching: {
      weeklyPeriods: teacherSlots.length,
      subjectsCount: teacherSubjectKeys.size,
      timetableSlots: teacherSlots,
      assessmentsGraded: tchGrades.length,
      averageGradedScore: avgGradedScore,
      homeworkAssigned: tchHomework.length,
      homeworkReviewed,
    },
    payroll: {
      monthlyNet,
      totalPaid,
      totalPending,
      paidRecords,
      pendingRecords,
      recent: tchPayroll.slice(0, 6),
    },
    leaves: {
      total: tchLeaves.length,
      pending: tchLeaves.filter((l) => l.status === 'pending').length,
      approved: tchLeaves.filter((l) => l.status === 'approved').length,
      rejected: tchLeaves.filter((l) => l.status === 'rejected').length,
      recent: tchLeaves.slice(0, 5),
    },
  };
}
