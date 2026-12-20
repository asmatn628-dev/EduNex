package edu.oakridge.campus.util

import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.Paint
import android.graphics.pdf.PdfDocument
import android.net.Uri
import androidx.core.content.FileProvider
import edu.oakridge.campus.model.GradeRecord
import edu.oakridge.campus.model.Institute
import edu.oakridge.campus.model.StudentRecord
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

    fun shareReportCardPdf(context: Context, file: File, studentName: String) {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            file
        )
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "application/pdf"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, "Report Card - $studentName")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(shareIntent, "Share Report Card").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(chooser)
    }
}
