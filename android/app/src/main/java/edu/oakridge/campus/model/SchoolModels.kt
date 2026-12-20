package edu.oakridge.campus.model

data class PublicInstitute(
    val id: String,
    val name: String,
    val code: String,
    val tagline: String,
    val academicYear: String,
    val studentCount: Int
)

data class Institute(
    val id: String,
    val name: String,
    val code: String,
    val tagline: String,
    val address: String,
    val phone: String,
    val email: String,
    val academicYear: String
)

data class SessionUser(
    val id: String,
    val instituteId: String,
    val displayName: String,
    val email: String,
    val role: String,
    val linkedStudentIds: List<String> = emptyList(),
    val teacherId: String? = null,
    val studentId: String? = null
)

data class AuthResponse(
    val token: String,
    val user: SessionUser,
    val institute: Institute
)

data class ClassSection(
    val id: String,
    val instituteId: String,
    val name: String,
    val gradeLevel: String,
    val section: String,
    val room: String
)

data class StudentRecord(
    val id: String,
    val instituteId: String,
    val admissionNo: String,
    val fullName: String,
    val classId: String,
    val section: String,
    val rollNo: String,
    val guardianName: String,
    val guardianEmail: String,
    val guardianPhone: String,
    val bloodGroup: String,
    val status: String
)

data class AttendanceRecord(
    val id: String,
    val instituteId: String,
    val studentId: String,
    val classId: String,
    val date: String,
    val status: String,
    val markedBy: String,
    val updatedAt: String
)

data class GradeRecord(
    val id: String,
    val instituteId: String,
    val studentId: String,
    val classId: String,
    val subject: String,
    val assessmentName: String,
    val term: String,
    val score: Double,
    val maxScore: Double,
    val percentage: Double,
    val letterGrade: String,
    val gpaPoints: Double,
    val remarks: String? = null
)

data class HomeworkAssignment(
    val id: String,
    val instituteId: String,
    val classId: String,
    val subject: String,
    val title: String,
    val description: String,
    val dueDate: String,
    val teacherName: String
)

data class FeeInvoice(
    val id: String,
    val instituteId: String,
    val studentId: String,
    val title: String,
    val term: String,
    val amountDue: Double,
    val amountPaid: Double,
    val dueDate: String,
    val status: String,
    val receiptNo: String? = null
)

data class PayrollRecord(
    val id: String,
    val instituteId: String,
    val teacherId: String,
    val month: String,
    val baseSalary: Double,
    val allowances: Double,
    val deductions: Double,
    val netPay: Double,
    val paymentStatus: String
)

data class CalendarEvent(
    val id: String,
    val instituteId: String,
    val title: String,
    val date: String,
    val category: String,
    val location: String? = null,
    val description: String = ""
)

data class Announcement(
    val id: String,
    val instituteId: String,
    val title: String,
    val body: String,
    val priority: String,
    val targetRole: String,
    val authorName: String,
    val createdAt: String
)

data class InstituteBundle(
    val institute: Institute,
    val classes: List<ClassSection> = emptyList(),
    val students: List<StudentRecord> = emptyList(),
    val attendance: List<AttendanceRecord> = emptyList(),
    val grades: List<GradeRecord> = emptyList(),
    val homework: List<HomeworkAssignment> = emptyList(),
    val fees: List<FeeInvoice> = emptyList(),
    val payroll: List<PayrollRecord> = emptyList(),
    val calendarEvents: List<CalendarEvent> = emptyList(),
    val announcements: List<Announcement> = emptyList(),
    val r2Configured: Boolean = false,
    val lastSyncedAt: String = ""
)

data class PendingSyncMutation(
    val mutationId: String,
    val type: String,
    val payload: Map<String, Any?>,
    val queuedAt: String
)
