package edu.oakridge.campus.util

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.pdf.PdfDocument
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import edu.oakridge.campus.model.AttendanceRecord
import edu.oakridge.campus.model.ClassSection
import edu.oakridge.campus.model.FeeInvoice
import edu.oakridge.campus.model.GradeRecord
import edu.oakridge.campus.model.Institute
import edu.oakridge.campus.model.StudentRecord
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.Locale

object PdfAndWhatsAppUtils {

    fun openWhatsAppNotification(context: Context, phone: String, message: String) {
        val digits = phone.filter { it.isDigit() }
        val encoded = Uri.encode(message)
        val url = if (digits.length >= 7) {
            "https://wa.me/$digits?text=$encoded"
        } else {
            "https://wa.me/?text=$encoded"
        }
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(intent)
    }

    fun compressImageUriToDataUrl(context: Context, uri: Uri, maxSize: Int = 240): String? {
        return try {
            val stream = context.contentResolver.openInputStream(uri) ?: return null
            val original = stream.use { BitmapFactory.decodeStream(it) } ?: return null
            val width = original.width
            val height = original.height
            val scale = if (width >= height && width > maxSize) {
                maxSize.toFloat() / width.toFloat()
            } else if (height > width && height > maxSize) {
                maxSize.toFloat() / height.toFloat()
            } else {
                1f
            }
            val targetW = (width * scale).toInt().coerceAtLeast(1)
            val targetH = (height * scale).toInt().coerceAtLeast(1)
            val resized = Bitmap.createScaledBitmap(original, targetW, targetH, true)
            val out = ByteArrayOutputStream()
            resized.compress(Bitmap.CompressFormat.JPEG, 78, out)
            val b64 = Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            "data:image/jpeg;base64,$b64"
        } catch (_: Exception) {
            null
        }
    }

    private fun decodeDataUrlBitmap(dataUrl: String?): Bitmap? {
        if (dataUrl.isNullOrBlank()) return null
        val commaIdx = dataUrl.indexOf(',')
        if (!dataUrl.startsWith("data:image/") || commaIdx < 0) return null
        return try {
            val raw = Base64.decode(dataUrl.substring(commaIdx + 1), Base64.DEFAULT)
            BitmapFactory.decodeByteArray(raw, 0, raw.size)
        } catch (_: Exception) {
            null
        }
    }

    fun exportReportCardPdf(
        context: Context,
        institute: Institute,
        student: StudentRecord,
        grades: List<GradeRecord>
    ): File {
        val pdf = PdfDocument()
        val pageInfo = PdfDocument.PageInfo.Builder(595, 842, 1).create()
        val page = pdf.startPage(pageInfo)
        val canvas = page.canvas

        val headerPaint = Paint().apply { color = Color.rgb(27, 67, 50) }
        val titlePaint = Paint().apply {
            color = Color.rgb(250, 248, 244)
            textSize = 18f
            isFakeBoldText = true
        }
        val bodyPaint = Paint().apply {
            color = Color.rgb(30, 41, 59)
            textSize = 11f
        }
        val boldPaint = Paint().apply {
            color = Color.rgb(30, 41, 59)
            textSize = 12f
            isFakeBoldText = true
        }

        canvas.drawRect(0f, 0f, 595f, 84f, headerPaint)
        canvas.drawText(institute.name, 36f, 38f, titlePaint)
        titlePaint.textSize = 11f
        titlePaint.isFakeBoldText = false
        canvas.drawText("OFFICIAL REPORT CARD · ${institute.academicYear}", 36f, 62f, titlePaint)

        val photoBitmap = decodeDataUrlBitmap(student.photoUrl)
        if (photoBitmap != null) {
            val dest = RectF(492f, 102f, 558f, 168f)
            canvas.drawBitmap(photoBitmap, null, dest, null)
        }

        canvas.drawText("Student: ${student.fullName} (${student.admissionNo})", 36f, 118f, boldPaint)
        canvas.drawText("Section: ${student.section}  |  Guardian: ${student.guardianName}", 36f, 138f, bodyPaint)

        val avgPct = if (grades.isNotEmpty()) grades.map { it.percentage }.average() else 0.0
        val avgGpa = if (grades.isNotEmpty()) grades.map { it.gpaPoints }.average() else 0.0
        canvas.drawText(
            "Cumulative Average: ${String.format(Locale.US, "%.1f", avgPct)}%   |   GPA: ${String.format(Locale.US, "%.2f", avgGpa)} / 4.00",
            36f,
            162f,
            boldPaint
        )

        var y = 204f
        canvas.drawText("Subject", 36f, y, boldPaint)
        canvas.drawText("Assessment", 170f, y, boldPaint)
        canvas.drawText("Score", 360f, y, boldPaint)
        canvas.drawText("Grade", 445f, y, boldPaint)
        canvas.drawText("GPA", 510f, y, boldPaint)
        y += 20f

        for (g in grades.take(22)) {
            canvas.drawText(g.subject.take(20), 36f, y, bodyPaint)
            canvas.drawText(g.assessmentName.take(28), 170f, y, bodyPaint)
            canvas.drawText("${g.score.toInt()}/${g.maxScore.toInt()} (${g.percentage.toInt()}%)", 360f, y, bodyPaint)
            canvas.drawText(g.letterGrade, 445f, y, boldPaint)
            canvas.drawText(String.format(Locale.US, "%.1f", g.gpaPoints), 510f, y, bodyPaint)
            y += 22f
        }

        pdf.finishPage(page)
        val safeAdmission = student.admissionNo.ifBlank { student.id }.replace(Regex("[^A-Za-z0-9_-]"), "_")
        val outFile = File(context.cacheDir, "${safeAdmission}_Report_Card.pdf")
        FileOutputStream(outFile).use { pdf.writeTo(it) }
        pdf.close()
        return outFile
    }

    fun exportAttendanceReportPdf(
        context: Context,
        institute: Institute,
        date: String,
        students: List<StudentRecord>,
        classes: List<ClassSection>,
        records: List<AttendanceRecord>
    ): File {
        val pdf = PdfDocument()
        val pageInfo = PdfDocument.PageInfo.Builder(595, 842, 1).create()
        val page = pdf.startPage(pageInfo)
        val canvas = page.canvas

        val headerPaint = Paint().apply { color = Color.rgb(27, 67, 50) }
        val titlePaint = Paint().apply {
            color = Color.rgb(250, 248, 244)
            textSize = 18f
            isFakeBoldText = true
        }
        val bodyPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 10.5f }
        val boldPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 11f; isFakeBoldText = true }

        canvas.drawRect(0f, 0f, 595f, 80f, headerPaint)
        canvas.drawText(institute.name, 36f, 36f, titlePaint)
        titlePaint.textSize = 11f
        titlePaint.isFakeBoldText = false
        canvas.drawText("DAILY ATTENDANCE REGISTER · $date", 36f, 58f, titlePaint)

        val classMap = classes.associateBy { it.id }
        val attMap = records.filter { it.date == date }.associateBy { it.studentId }
        var y = 112f
        canvas.drawText("Student", 36f, y, boldPaint)
        canvas.drawText("Class / Section", 210f, y, boldPaint)
        canvas.drawText("Status", 360f, y, boldPaint)
        canvas.drawText("Note", 435f, y, boldPaint)
        y += 20f

        for (stu in students.take(28)) {
            val rec = attMap[stu.id]
            val status = (rec?.status ?: "unmarked").uppercase(Locale.US)
            canvas.drawText(stu.fullName.take(24), 36f, y, bodyPaint)
            canvas.drawText((classMap[stu.classId]?.name ?: stu.section).take(22), 210f, y, bodyPaint)
            canvas.drawText(status, 360f, y, boldPaint)
            canvas.drawText((rec?.note ?: "—").take(22), 435f, y, bodyPaint)
            y += 22f
        }

        pdf.finishPage(page)
        val outFile = File(context.cacheDir, "Attendance_$date.pdf")
        FileOutputStream(outFile).use { pdf.writeTo(it) }
        pdf.close()
        return outFile
    }

    fun exportFeeLedgerPdf(
        context: Context,
        institute: Institute,
        invoices: List<FeeInvoice>,
        students: List<StudentRecord>
    ): File {
        val pdf = PdfDocument()
        val pageInfo = PdfDocument.PageInfo.Builder(595, 842, 1).create()
        val page = pdf.startPage(pageInfo)
        val canvas = page.canvas

        val headerPaint = Paint().apply { color = Color.rgb(27, 67, 50) }
        val titlePaint = Paint().apply {
            color = Color.rgb(250, 248, 244)
            textSize = 18f
            isFakeBoldText = true
        }
        val bodyPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 10.5f }
        val boldPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 11f; isFakeBoldText = true }

        canvas.drawRect(0f, 0f, 595f, 80f, headerPaint)
        canvas.drawText(institute.name, 36f, 36f, titlePaint)
        titlePaint.textSize = 11f
        titlePaint.isFakeBoldText = false
        canvas.drawText("FEE LEDGER REPORT · ${institute.academicYear}", 36f, 58f, titlePaint)

        val stuMap = students.associateBy { it.id }
        var y = 112f
        canvas.drawText("Student", 36f, y, boldPaint)
        canvas.drawText("Invoice", 185f, y, boldPaint)
        canvas.drawText("Paid / Due", 365f, y, boldPaint)
        canvas.drawText("Status", 495f, y, boldPaint)
        y += 20f

        for (inv in invoices.take(28)) {
            val name = stuMap[inv.studentId]?.fullName ?: "Student"
            canvas.drawText(name.take(22), 36f, y, bodyPaint)
            canvas.drawText(inv.title.take(26), 185f, y, bodyPaint)
            canvas.drawText("Rs ${inv.amountPaid.toInt()} / Rs ${inv.amountDue.toInt()}", 365f, y, bodyPaint)
            canvas.drawText(inv.status.uppercase(Locale.US), 495f, y, boldPaint)
            y += 22f
        }

        pdf.finishPage(page)
        val outFile = File(context.cacheDir, "Fee_Ledger.pdf")
        FileOutputStream(outFile).use { pdf.writeTo(it) }
        pdf.close()
        return outFile
    }

    fun exportStudentsDirectoryPdf(
        context: Context,
        institute: Institute,
        students: List<StudentRecord>,
        classes: List<ClassSection>
    ): File {
        val pdf = PdfDocument()
        val pageInfo = PdfDocument.PageInfo.Builder(595, 842, 1).create()
        val page = pdf.startPage(pageInfo)
        val canvas = page.canvas

        val headerPaint = Paint().apply { color = Color.rgb(27, 67, 50) }
        val titlePaint = Paint().apply {
            color = Color.rgb(250, 248, 244)
            textSize = 18f
            isFakeBoldText = true
        }
        val bodyPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 10.5f }
        val boldPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 11f; isFakeBoldText = true }

        canvas.drawRect(0f, 0f, 595f, 80f, headerPaint)
        canvas.drawText(institute.name, 36f, 36f, titlePaint)
        titlePaint.textSize = 11f
        titlePaint.isFakeBoldText = false
        canvas.drawText("STUDENT DIRECTORY (${students.size}) · ${institute.academicYear}", 36f, 58f, titlePaint)

        val classMap = classes.associateBy { it.id }
        var y = 112f
        canvas.drawText("Roll", 36f, y, boldPaint)
        canvas.drawText("Student", 82f, y, boldPaint)
        canvas.drawText("Class / Section", 230f, y, boldPaint)
        canvas.drawText("Parent", 365f, y, boldPaint)
        canvas.drawText("Phone", 475f, y, boldPaint)
        y += 20f

        for (stu in students.take(28)) {
            canvas.drawText(stu.rollNo.take(6), 36f, y, bodyPaint)
            canvas.drawText(stu.fullName.take(22), 82f, y, bodyPaint)
            canvas.drawText((classMap[stu.classId]?.name ?: stu.section).take(20), 230f, y, bodyPaint)
            canvas.drawText(stu.guardianName.ifBlank { "—" }.take(16), 365f, y, bodyPaint)
            canvas.drawText(stu.phone.ifBlank { stu.guardianPhone }.ifBlank { "—" }.take(15), 475f, y, bodyPaint)
            y += 22f
        }

        pdf.finishPage(page)
        val outFile = File(context.cacheDir, "Student_Directory.pdf")
        FileOutputStream(outFile).use { pdf.writeTo(it) }
        pdf.close()
        return outFile
    }

    fun sharePdf(context: Context, file: File, subject: String) {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "application/pdf"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, subject)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(shareIntent, "Share PDF").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(chooser)
    }

    fun shareReportCardPdf(context: Context, file: File, studentName: String) {
        sharePdf(context, file, "Report Card - $studentName")
    }
}
