package edu.oakridge.campus.util

import android.content.ActivityNotFoundException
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
import android.widget.Toast
import androidx.core.content.FileProvider
import edu.oakridge.campus.model.AttendanceRecord
import edu.oakridge.campus.model.ClassSection
import edu.oakridge.campus.model.FeeInvoice
import edu.oakridge.campus.model.GradeRecord
import edu.oakridge.campus.model.Institute
import edu.oakridge.campus.model.MarksheetSectionBreakdown
import edu.oakridge.campus.model.PdfDesignSettings
import edu.oakridge.campus.model.StudentRecord
import edu.oakridge.campus.model.computeStudentPositionsByPct
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.util.Locale

object PdfAndWhatsAppUtils {

    private fun parseHexColor(hex: String, fallback: Int): Int {
        return try {
            Color.parseColor(hex.trim())
        } catch (_: Exception) {
            fallback
        }
    }

    private fun drawMultiColorRibbon(
        canvas: android.graphics.Canvas,
        y: Float,
        width: Float,
        height: Float,
        design: PdfDesignSettings
    ) {
        if (!design.isPro || !design.multiColorRibbon) return
        val third = width / 3f
        val p1 = Paint().apply { color = parseHexColor(design.primaryColor, Color.rgb(27, 67, 50)) }
        val p2 = Paint().apply { color = parseHexColor(design.secondaryColor, Color.rgb(45, 106, 79)) }
        val p3 = Paint().apply { color = parseHexColor(design.accentColor, Color.rgb(217, 119, 6)) }
        canvas.drawRect(0f, y, third + 0.5f, y + height, p1)
        canvas.drawRect(third, y, third * 2f + 0.5f, y + height, p2)
        canvas.drawRect(third * 2f, y, width, y + height, p3)
    }

    private fun isFailingGrade(percentage: Double, letterGrade: String, passingScore: Double = 60.0): Boolean {
        val clean = letterGrade.trim().uppercase(Locale.US)
        if (clean == "F" || clean == "FAIL") return true
        return percentage < passingScore
    }

    private fun formatScoreClean(value: Double): String {
        return if (value % 1.0 == 0.0) value.toInt().toString()
        else String.format(Locale.US, "%.1f", value)
    }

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
        try {
            context.startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(context, "No WhatsApp or browser app found.", Toast.LENGTH_SHORT).show()
        }
    }

    fun bitmapToJpegBase64(bitmap: Bitmap, maxEdge: Int = 2000, quality: Int = 86): String {
        val width = bitmap.width.coerceAtLeast(1)
        val height = bitmap.height.coerceAtLeast(1)
        val scale = if (maxOf(width, height) > maxEdge) {
            maxEdge.toFloat() / maxOf(width, height).toFloat()
        } else 1f
        val targetW = (width * scale).toInt().coerceAtLeast(1)
        val targetH = (height * scale).toInt().coerceAtLeast(1)
        val resized = if (scale < 1f) Bitmap.createScaledBitmap(bitmap, targetW, targetH, true) else bitmap
        val out = ByteArrayOutputStream()
        resized.compress(Bitmap.CompressFormat.JPEG, quality.coerceIn(50, 95), out)
        return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }

    fun compressUriToHighResJpegBase64(context: Context, uri: Uri, maxEdge: Int = 2000, quality: Int = 86): Pair<String, Bitmap>? {
        return try {
            val stream = context.contentResolver.openInputStream(uri) ?: return null
            val original = stream.use { BitmapFactory.decodeStream(it) } ?: return null
            val b64 = bitmapToJpegBase64(original, maxEdge, quality)
            b64 to original
        } catch (_: Exception) {
            null
        }
    }

    fun compressImageUriToDataUrl(context: Context, uri: Uri, maxSize: Int = 240): String? {
        return try {
            val stream = context.contentResolver.openInputStream(uri) ?: return null
            val original = stream.use { BitmapFactory.decodeStream(it) } ?: return null
            val b64 = bitmapToJpegBase64(original, maxSize, 78)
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
        grades: List<GradeRecord>,
        designSettings: PdfDesignSettings = PdfDesignSettings(),
        positionLabel: String? = null,
        passingScore: Double = 60.0
    ): File {
        val pdf = PdfDocument()
        val pageInfo = PdfDocument.PageInfo.Builder(595, 842, 1).create()
        val page = pdf.startPage(pageInfo)
        val canvas = page.canvas

        val isPro = designSettings.isPro
        val showPositions = designSettings.effectiveShowPositions
        val highlightRed = designSettings.effectiveHighlightFailedRed
        val primaryInt = if (isPro) parseHexColor(designSettings.primaryColor, Color.rgb(27, 67, 50)) else Color.rgb(27, 67, 50)
        val accentInt = if (isPro) parseHexColor(designSettings.accentColor, Color.rgb(217, 119, 6)) else Color.rgb(217, 119, 6)
        val headerTextInt = if (isPro) parseHexColor(designSettings.headerTextColor, Color.rgb(250, 248, 244)) else Color.rgb(250, 248, 244)
        val failTextInt = Color.rgb(185, 28, 28)
        val failBgPaint = Paint().apply { color = Color.rgb(254, 242, 242) }
        val top1BgPaint = Paint().apply { color = Color.rgb(254, 243, 199) }
        val top1TextInt = Color.rgb(146, 64, 14)

        val headerPaint = Paint().apply { color = primaryInt }
        val titlePaint = Paint().apply {
            color = headerTextInt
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
        val failBodyPaint = Paint().apply {
            color = failTextInt
            textSize = 11f
        }
        val failBoldPaint = Paint().apply {
            color = failTextInt
            textSize = 11f
            isFakeBoldText = true
        }

        canvas.drawRect(0f, 0f, 595f, 84f, headerPaint)
        drawMultiColorRibbon(canvas, 84f, 595f, 5f, designSettings)
        canvas.drawText(institute.name, 36f, 38f, titlePaint)
        titlePaint.textSize = 11f
        titlePaint.isFakeBoldText = false
        canvas.drawText("OFFICIAL REPORT CARD", 36f, 62f, titlePaint)

        val photoBitmap = decodeDataUrlBitmap(student.photoUrl)
        if (photoBitmap != null) {
            val dest = RectF(492f, 102f, 558f, 168f)
            canvas.drawBitmap(photoBitmap, null, dest, null)
        }

        canvas.drawText("Student: ${student.fullName} (${student.admissionNo})", 36f, 118f, boldPaint)
        canvas.drawText("Section: ${student.section}  |  Guardian: ${student.guardianName}", 36f, 138f, bodyPaint)

        val avgPct = if (grades.isNotEmpty()) grades.map { it.percentage }.average() else 0.0
        val avgGpa = if (grades.isNotEmpty()) grades.map { it.gpaPoints }.average() else 0.0
        val overallFail = grades.isNotEmpty() && isFailingGrade(avgPct, if (avgPct < passingScore) "F" else "P", passingScore)
        val summaryPaint = if (highlightRed && overallFail) {
            Paint().apply { color = failTextInt; textSize = 12f; isFakeBoldText = true }
        } else {
            boldPaint
        }
        canvas.drawText(
            "Cumulative Average: ${String.format(Locale.US, "%.1f", avgPct)}%   |   GPA: ${String.format(Locale.US, "%.2f", avgGpa)} / 4.00",
            36f,
            162f,
            summaryPaint
        )

        var headerEndY = 204f
        if (showPositions && !positionLabel.isNullOrBlank()) {
            val isTop1 = positionLabel == "1st"
            val badgePaint = if (isTop1) top1BgPaint else Paint().apply { color = Color.rgb(243, 239, 230) }
            val badgeStroke = Paint().apply { color = accentInt; style = Paint.Style.STROKE; strokeWidth = 1f }
            val badgeRect = RectF(36f, 174f, 176f, 196f)
            canvas.drawRoundRect(badgeRect, 6f, 6f, badgePaint)
            canvas.drawRoundRect(badgeRect, 6f, 6f, badgeStroke)
            val badgeTextPaint = Paint().apply {
                color = if (isTop1) top1TextInt else primaryInt
                textSize = 10.5f
                isFakeBoldText = true
            }
            canvas.drawText("Position: $positionLabel", 48f, 189f, badgeTextPaint)
            headerEndY = 222f
        }

        var y = headerEndY
        canvas.drawText("Subject", 36f, y, boldPaint)
        canvas.drawText("Assessment", 170f, y, boldPaint)
        canvas.drawText("Score", 360f, y, boldPaint)
        canvas.drawText("Grade", 445f, y, boldPaint)
        canvas.drawText("GPA", 510f, y, boldPaint)
        y += 20f

        for (g in grades.take(22)) {
            val rowFail = highlightRed && isFailingGrade(g.percentage, g.letterGrade, passingScore)
            if (rowFail) {
                canvas.drawRect(30f, y - 13f, 565f, y + 6f, failBgPaint)
            }
            val rowPaint = if (rowFail) failBodyPaint else bodyPaint
            val rowBold = if (rowFail) failBoldPaint else boldPaint
            canvas.drawText(g.subject.take(20), 36f, y, rowPaint)
            canvas.drawText(g.assessmentName.take(28), 170f, y, rowPaint)
            canvas.drawText("${formatScoreClean(g.score)}/${formatScoreClean(g.maxScore)} (${formatScoreClean(g.percentage)}%)", 360f, y, rowPaint)
            canvas.drawText(g.letterGrade, 445f, y, rowBold)
            canvas.drawText(String.format(Locale.US, "%.1f", g.gpaPoints), 510f, y, rowPaint)
            y += 22f
        }

        pdf.finishPage(page)
        val safeAdmission = student.admissionNo.ifBlank { student.id }.replace(Regex("[^A-Za-z0-9_-]"), "_")
        val outFile = File(context.cacheDir, "${safeAdmission}_Report_Card.pdf")
        FileOutputStream(outFile).use { pdf.writeTo(it) }
        pdf.close()
        return outFile
    }

    fun exportSectionResultPdf(
        context: Context,
        institute: Institute,
        classSection: ClassSection,
        students: List<StudentRecord>,
        grades: List<GradeRecord>,
        designSettings: PdfDesignSettings = PdfDesignSettings(),
        passingScore: Double = 60.0
    ): File {
        val pdf = PdfDocument()
        val pageInfo = PdfDocument.PageInfo.Builder(595, 842, 1).create()
        val page = pdf.startPage(pageInfo)
        val canvas = page.canvas

        val isPro = designSettings.isPro
        val showPositions = designSettings.effectiveShowPositions
        val highlightRed = designSettings.effectiveHighlightFailedRed
        val primaryInt = if (isPro) parseHexColor(designSettings.primaryColor, Color.rgb(27, 67, 50)) else Color.rgb(27, 67, 50)
        val headerTextInt = if (isPro) parseHexColor(designSettings.headerTextColor, Color.rgb(250, 248, 244)) else Color.rgb(250, 248, 244)
        val failTextInt = Color.rgb(185, 28, 28)
        val failBgPaint = Paint().apply { color = Color.rgb(254, 242, 242) }
        val top1BgPaint = Paint().apply { color = Color.rgb(254, 243, 199) }
        val top1TextInt = Color.rgb(146, 64, 14)

        val headerPaint = Paint().apply { color = primaryInt }
        val titlePaint = Paint().apply { color = headerTextInt; textSize = 18f; isFakeBoldText = true }
        val bodyPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 10.5f }
        val boldPaint = Paint().apply { color = Color.rgb(30, 41, 59); textSize = 10.5f; isFakeBoldText = true }
        val failBodyPaint = Paint().apply { color = failTextInt; textSize = 10.5f }
        val failBoldPaint = Paint().apply { color = failTextInt; textSize = 10.5f; isFakeBoldText = true }

        canvas.drawRect(0f, 0f, 595f, 82f, headerPaint)
        drawMultiColorRibbon(canvas, 82f, 595f, 5f, designSettings)
        canvas.drawText(institute.name, 36f, 36f, titlePaint)
        titlePaint.textSize = 11f
        titlePaint.isFakeBoldText = false
        canvas.drawText("RESULT SHEET · ${classSection.name}", 36f, 60f, titlePaint)

        data class SummaryRow(val student: StudentRecord, val count: Int, val avgPct: Double, val avgGpa: Double)
        val rows = students.map { stu ->
            val sg = grades.filter { it.studentId == stu.id }
            SummaryRow(
                student = stu,
                count = sg.size,
                avgPct = if (sg.isNotEmpty()) Math.round(sg.map { it.percentage }.average() * 10.0) / 10.0 else 0.0,
                avgGpa = if (sg.isNotEmpty()) Math.round(sg.map { it.gpaPoints }.average() * 100.0) / 100.0 else 0.0
            )
        }
        val pctMap = rows.filter { it.count > 0 }.associate { it.student.id to it.avgPct }
        val positions = if (showPositions) computeStudentPositionsByPct(pctMap) else emptyMap()
        val ordered = if (showPositions) {
            rows.sortedWith(compareByDescending<SummaryRow> { it.count > 0 }.thenByDescending { it.avgPct })
        } else rows

        var y = 116f
        if (showPositions) canvas.drawText("Pos", 36f, y, boldPaint)
        canvas.drawText("Roll", if (showPositions) 78f else 36f, y, boldPaint)
        canvas.drawText("Student Name", if (showPositions) 122f else 84f, y, boldPaint)
        canvas.drawText("Avg %", 355f, y, boldPaint)
        canvas.drawText("GPA", 425f, y, boldPaint)
        canvas.drawText("Status", 495f, y, boldPaint)
        y += 20f

        for (r in ordered.take(28)) {
            val pos = positions[r.student.id] ?: "—"
            val rowFail = highlightRed && r.count > 0 && isFailingGrade(r.avgPct, if (r.avgPct < passingScore) "F" else "P", passingScore)
            if (rowFail) {
                canvas.drawRect(30f, y - 13f, 565f, y + 6f, failBgPaint)
            } else if (showPositions && pos == "1st") {
                canvas.drawRect(30f, y - 13f, 565f, y + 6f, top1BgPaint)
            }
            val rowPaint = if (rowFail) failBodyPaint else bodyPaint
            val rowBold = if (rowFail) failBoldPaint else if (showPositions && pos == "1st") Paint().apply { color = top1TextInt; textSize = 10.5f; isFakeBoldText = true } else boldPaint
            if (showPositions) canvas.drawText(pos, 36f, y, rowBold)
            canvas.drawText(r.student.rollNo.ifBlank { "—" }.take(6), if (showPositions) 78f else 36f, y, rowPaint)
            canvas.drawText(r.student.fullName.take(28), if (showPositions) 122f else 84f, y, rowPaint)
            canvas.drawText(if (r.count > 0) "${r.avgPct}%" else "—", 355f, y, rowBold)
            canvas.drawText(if (r.count > 0) String.format(Locale.US, "%.2f", r.avgGpa) else "—", 425f, y, rowPaint)
            val status = if (r.count == 0) "—" else if (r.avgPct < passingScore) "FAIL" else "PASS"
            canvas.drawText(status, 495f, y, rowBold)
            y += 22f
        }

        pdf.finishPage(page)
        val safeName = classSection.name.replace(Regex("[^A-Za-z0-9_-]"), "_")
        val outFile = File(context.cacheDir, "${safeName}_Result_Sheet.pdf")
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
            val rawStatus = rec?.status ?: "unmarked"
            val status = if (rawStatus.equals("excused", ignoreCase = true)) "LEAVE" else rawStatus.uppercase(Locale.US)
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
        canvas.drawText("FEE LEDGER REPORT", 36f, 58f, titlePaint)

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
        canvas.drawText("STUDENT DIRECTORY (${students.size})", 36f, 58f, titlePaint)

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

    fun exportEmptyMarkSheetPdf(
        context: Context,
        institute: Institute,
        scopeLabel: String,
        isFullClassMultiSection: Boolean,
        sections: List<ClassSection>,
        students: List<StudentRecord>,
        selectedSubjects: List<String>,
        subjectSectionIdsMap: Map<String, Set<String>>,
        customSubjectKeys: Set<String>,
        sectionBreakdowns: List<MarksheetSectionBreakdown>,
        title: String,
        term: String,
        assessmentType: String,
        testDate: String,
        maxMarksMode: String, // "blank" | "custom"
        customMaxMarksByKey: Map<String, Int>,
        separatePagePerSection: Boolean,
        includeTotalColumn: Boolean,
        includeRemarksColumn: Boolean,
        extraBlankRows: Int,
        extraBlankRowsBySection: Map<String, Int> = emptyMap(),
        designMode: String, // "standard" | "pro"
        designSettings: PdfDesignSettings = PdfDesignSettings(),
        includeLogo: Boolean = true,
        logoDataUrl: String? = null,
        includeAdmissionNo: Boolean = false,
        includeSubjectBreakdown: Boolean = true,
        includeDate: Boolean = true,
        includePageNumbers: Boolean = true,
        includeNote: Boolean = true,
        includeInvigilatorSignature: Boolean = true,
        includePrincipalSignature: Boolean = true,
        fontSize: Float = 8.5f
    ): File {
        val bodyFontPt = fontSize.coerceIn(6f, 13f)
        val headFontPt = (bodyFontPt - 0.5f).coerceIn(5.8f, 12.5f)
        val uplineFontPt = (bodyFontPt - 0.5f).coerceIn(5.8f, 12.5f)
        val sectionTitleFontPt = (bodyFontPt + 0.5f).coerceIn(6.8f, 13.5f)
        val breakdownFontPt = (bodyFontPt - 0.6f).coerceIn(6f, 11.5f)
        val noteFontPt = (bodyFontPt - 0.7f).coerceIn(6f, 11.5f)
        val isPro = designMode == "pro"
        val primaryInt = if (isPro) parseHexColor(designSettings.primaryColor, Color.rgb(27, 67, 50)) else Color.rgb(30, 41, 59)
        val secondaryInt = if (isPro) parseHexColor(designSettings.secondaryColor, Color.rgb(45, 106, 79)) else Color.rgb(71, 85, 105)
        val accentInt = if (isPro) parseHexColor(designSettings.accentColor, Color.rgb(217, 119, 6)) else Color.rgb(100, 116, 139)
        val tintInt = if (isPro) parseHexColor(designSettings.tintColor, Color.rgb(243, 239, 230)) else Color.rgb(241, 245, 249)
        val headerTextInt = if (isPro) parseHexColor(designSettings.headerTextColor, Color.rgb(250, 248, 244)) else Color.rgb(15, 23, 42)
        val inkInt = Color.rgb(30, 41, 59)
        val mutedInt = Color.rgb(82, 96, 113)
        val altFill = Paint().apply { color = Color.rgb(248, 250, 252) }

        val effectiveLogoBmp = if (includeLogo) {
            decodeDataUrlBitmap(logoDataUrl?.takeIf { it.isNotBlank() } ?: institute.logoUrl)
        } else null
        val instituteInitials = institute.name
            .trim()
            .split(Regex("\\s+"))
            .filter { it.isNotBlank() }
            .take(2)
            .joinToString("") { it.first().uppercaseChar().toString() }
            .ifBlank { "MS" }

        val useSeparate = isFullClassMultiSection && separatePagePerSection
        val maxSubCount = if (useSeparate) {
            sections.maxOfOrNull { sec ->
                selectedSubjects.count { sub ->
                    val k = sub.trim().lowercase(Locale.US)
                    k in customSubjectKeys || (subjectSectionIdsMap[k]?.contains(sec.id) ?: true)
                }
            } ?: selectedSubjects.size
        } else {
            selectedSubjects.size
        }
        val landscape = (maxSubCount + (if (includeRemarksColumn) 1 else 0) + (if (includeAdmissionNo) 1 else 0)) >= 5
        val pageW = if (landscape) 842 else 595
        val pageH = if (landscape) 595 else 842
        val marginX = 28f
        val availW = pageW - marginX * 2f

        val pdf = PdfDocument()
        var pageNum = 0

        val gridPaint = Paint().apply {
            color = if (isPro) primaryInt else Color.rgb(71, 85, 105)
            alpha = if (isPro) 95 else 255
            strokeWidth = 0.7f
            style = Paint.Style.STROKE
        }
        val headFill = Paint().apply { color = if (isPro) primaryInt else tintInt }
        val uplineFill = Paint().apply { color = if (isPro) tintInt else Color.WHITE }
        val sectionBarFill = Paint().apply { color = if (isPro) tintInt else Color.rgb(241, 245, 249) }
        val headTextPaint = Paint().apply {
            color = headerTextInt
            textSize = 8.2f
            isFakeBoldText = true
            isAntiAlias = true
        }
        val uplineTextPaint = Paint().apply {
            color = if (isPro) primaryInt else inkInt
            textSize = 7.8f
            isFakeBoldText = true
            isAntiAlias = true
        }
        val bodyTextPaint = Paint().apply {
            color = inkInt
            textSize = 8.3f
            isAntiAlias = true
        }
        val boldBodyPaint = Paint().apply {
            color = inkInt
            textSize = 8.3f
            isFakeBoldText = true
            isAntiAlias = true
        }
        val mutedPaint = Paint().apply {
            color = mutedInt
            textSize = 7.4f
            isAntiAlias = true
        }

        fun fitText(text: String, maxW: Float, paint: Paint): String {
            if (paint.measureText(text) <= maxW) return text
            var cut = text
            while (cut.length > 2 && paint.measureText("$cut…") > maxW) {
                cut = cut.dropLast(1)
            }
            return "$cut…"
        }

        fun wrapTextLines(text: String, maxW: Float, paint: Paint): List<String> {
            val clean = text.trim()
            if (clean.isEmpty()) return emptyList()
            if (paint.measureText(clean) <= maxW) return listOf(clean)
            val words = clean.split(Regex("\\s+"))
            val lines = mutableListOf<String>()
            var current = ""
            for (word in words) {
                val candidate = if (current.isEmpty()) word else "$current $word"
                if (paint.measureText(candidate) <= maxW) {
                    current = candidate
                } else {
                    if (current.isNotEmpty()) lines.add(current)
                    current = if (paint.measureText(word) <= maxW) word else fitText(word, maxW, paint)
                }
            }
            if (current.isNotEmpty()) lines.add(current)
            return lines
        }

        fun drawLogoSlot(canvas: android.graphics.Canvas, left: Float, top: Float, size: Float) {
            val rect = RectF(left, top, left + size, top + size)
            val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE }
            val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                color = if (isPro) accentInt else Color.rgb(148, 163, 184)
                strokeWidth = 1f
                style = Paint.Style.STROKE
            }
            canvas.drawRoundRect(rect, 5f, 5f, bgPaint)
            if (effectiveLogoBmp != null) {
                val pad = 2.5f
                val maxInner = size - pad * 2f
                val bw = effectiveLogoBmp.width.coerceAtLeast(1).toFloat()
                val bh = effectiveLogoBmp.height.coerceAtLeast(1).toFloat()
                val scale = minOf(maxInner / bw, maxInner / bh)
                val dw = bw * scale
                val dh = bh * scale
                val dstLeft = left + (size - dw) / 2f
                val dstTop = top + (size - dh) / 2f
                val dst = RectF(dstLeft, dstTop, dstLeft + dw, dstTop + dh)
                canvas.drawBitmap(effectiveLogoBmp, null, dst, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
            } else {
                val badgeFill = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = if (isPro) secondaryInt else Color.rgb(51, 65, 85) }
                canvas.drawRoundRect(RectF(left + 2f, top + 2f, left + size - 2f, top + size - 2f), 4f, 4f, badgeFill)
                val initPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    color = Color.WHITE
                    textSize = size * 0.38f
                    isFakeBoldText = true
                }
                val tw = initPaint.measureText(instituteInitials)
                canvas.drawText(
                    instituteInitials,
                    left + (size - tw) / 2f,
                    top + (size + initPaint.textSize * 0.72f) / 2f,
                    initPaint
                )
            }
            canvas.drawRoundRect(rect, 5f, 5f, borderPaint)
        }

        val cleanTitle = title.trim().ifBlank { "Mark Sheet" }

        fun drawFooter(canvas: android.graphics.Canvas, currentPageNum: Int) {
            val footerLineY = pageH - 28f
            val footerTextY = pageH - 14f
            canvas.drawLine(marginX, footerLineY, pageW - marginX, footerLineY, Paint().apply {
                color = Color.rgb(203, 213, 225)
                strokeWidth = 0.6f
            })
            val leftParts = mutableListOf(institute.name, cleanTitle)
            if (includeDate && testDate.isNotBlank()) leftParts.add(testDate.trim())
            val leftText = fitText(leftParts.joinToString(" · "), availW - 80f, mutedPaint)
            canvas.drawText(leftText, marginX, footerTextY, mutedPaint)
            if (includePageNumbers) {
                val pageLbl = "Page $currentPageNum"
                canvas.drawText(pageLbl, pageW - marginX - mutedPaint.measureText(pageLbl), footerTextY, mutedPaint)
            }
        }

        fun drawPageHeader(
            canvas: android.graphics.Canvas,
            groupTitle: String,
            groupSubtitle: String,
            metaLine: String
        ): Float {
            val logoSize = if (includeLogo) (if (isPro) 38f else 34f) else 0f
            val textX = if (includeLogo) marginX + logoSize + 10f else marginX
            val textMaxW = if (includeLogo) availW - logoSize - 10f else availW

            if (isPro) {
                val tPaint = Paint().apply { color = headerTextInt; textSize = 13.5f; isFakeBoldText = true; isAntiAlias = true }
                val sPaint = Paint().apply { color = headerTextInt; textSize = 8.4f; isAntiAlias = true }
                val titleLines = wrapTextLines("${institute.name} — $groupTitle", textMaxW, tPaint).take(2)
                val subLines = wrapTextLines(groupSubtitle, textMaxW, sPaint).take(2)
                val metaLines = wrapTextLines(metaLine, textMaxW, sPaint).take(1)
                val textBlockH = titleLines.size * 15f + subLines.size * 11f + metaLines.size * 11f + 4f
                val hdrH = maxOf(64f, maxOf(logoSize + 20f, textBlockH + 20f))

                canvas.drawRect(0f, 0f, pageW.toFloat(), hdrH, Paint().apply { color = primaryInt })
                drawMultiColorRibbon(canvas, hdrH, pageW.toFloat(), 4f, designSettings.copy(mode = "pro"))
                if (includeLogo) {
                    drawLogoSlot(canvas, marginX, (hdrH - logoSize) / 2f, logoSize)
                }
                var ty = 12f + 12f
                titleLines.forEach { ln ->
                    canvas.drawText(ln, textX, ty, tPaint)
                    ty += 15f
                }
                subLines.forEach { ln ->
                    canvas.drawText(ln, textX, ty - 2f, sPaint)
                    ty += 11f
                }
                metaLines.forEach { ln ->
                    canvas.drawText(ln, textX, ty - 1f, sPaint)
                    ty += 11f
                }
                return hdrH + 14f
            } else {
                canvas.drawLine(marginX, 20f, pageW - marginX, 20f, Paint().apply { color = inkInt; strokeWidth = 1.2f })
                val tPaint = Paint().apply { color = inkInt; textSize = 13f; isFakeBoldText = true; isAntiAlias = true }
                val rPaint = Paint().apply { color = inkInt; textSize = 9.5f; isFakeBoldText = true; isAntiAlias = true }
                val subPaint = Paint().apply { color = mutedInt; textSize = 8.2f; isAntiAlias = true }
                val rightTitleW = rPaint.measureText(groupTitle) + 12f
                val instMaxW = maxOf(80f, textMaxW - minOf(rightTitleW, textMaxW * 0.42f))
                val instLines = wrapTextLines(institute.name, instMaxW, tPaint).take(2)
                val subLines = wrapTextLines(groupSubtitle, textMaxW, subPaint).take(2)
                val metaLines = wrapTextLines(metaLine, textMaxW, subPaint).take(1)
                val topPad = 27f
                val contentH = maxOf(logoSize, instLines.size * 15f + subLines.size * 10.5f + metaLines.size * 10.5f + 2f)
                if (includeLogo) {
                    drawLogoSlot(canvas, marginX, topPad + (contentH - logoSize) / 2f, logoSize)
                }
                var ty = topPad + 12f
                instLines.forEach { ln ->
                    canvas.drawText(ln, textX, ty, tPaint)
                    ty += 15f
                }
                canvas.drawText(
                    fitText(groupTitle, textMaxW * 0.42f, rPaint),
                    pageW - marginX - minOf(rPaint.measureText(groupTitle), textMaxW * 0.42f),
                    topPad + 12f,
                    rPaint
                )
                subLines.forEach { ln ->
                    canvas.drawText(ln, textX, ty - 2f, subPaint)
                    ty += 10.5f
                }
                metaLines.forEach { ln ->
                    canvas.drawText(ln, textX, ty - 1f, subPaint)
                    ty += 10.5f
                }
                val ruleY = topPad + contentH + 7f
                canvas.drawLine(marginX, ruleY, pageW - marginX, ruleY, Paint().apply { color = Color.rgb(148, 163, 184); strokeWidth = 0.7f })
                return ruleY + 10f
            }
        }

        fun drawSectionHeadingBar(
            canvas: android.graphics.Canvas,
            topY: Float,
            headingLabel: String,
            detailLabel: String
        ): Float {
            val barH = maxOf(19f, sectionTitleFontPt * 2.1f)
            canvas.drawRect(marginX, topY, pageW - marginX, topY + barH, sectionBarFill)
            canvas.drawRect(marginX, topY, pageW - marginX, topY + barH, gridPaint)
            if (isPro) {
                canvas.drawRect(marginX, topY, marginX + 3.5f, topY + barH, Paint().apply { color = accentInt })
            }
            val titleP = Paint().apply { color = primaryInt; textSize = sectionTitleFontPt; isFakeBoldText = true; isAntiAlias = true }
            val detailP = Paint().apply { color = mutedInt; textSize = noteFontPt; isAntiAlias = true }
            val detailW = detailP.measureText(detailLabel)
            val baseY = topY + (barH + sectionTitleFontPt * 0.72f) / 2f
            canvas.drawText(
                fitText(headingLabel, maxOf(60f, availW - detailW - 22f), titleP),
                marginX + 9f,
                baseY,
                titleP
            )
            canvas.drawText(
                detailLabel,
                pageW - marginX - detailW - 8f,
                baseY,
                detailP
            )
            return topY + barH + 5f
        }

        fun drawBreakdownPanel(canvas: android.graphics.Canvas, topY: Float): Float {
            if (!includeSubjectBreakdown || sectionBreakdowns.size <= 1) return topY
            val selectedKeys = selectedSubjects.map { it.trim().lowercase(Locale.US) }.toSet()
            val lineH = maxOf(10.5f, breakdownFontPt * 1.48f)
            val titleFontPt = maxOf(6.8f, breakdownFontPt - 0.1f)
            val measureP = Paint(bodyTextPaint).apply { textSize = breakdownFontPt }
            val wrappedRows = sectionBreakdowns.flatMap { br ->
                val subsStr = br.subjects
                    .filter { it.trim().lowercase(Locale.US) in selectedKeys }
                    .joinToString(", ")
                    .ifBlank { "None" }
                wrapTextLines("Sec ${br.sectionLabel} (${br.studentCount}): $subsStr", availW - 18f, measureP)
            }
            val titleBaseOffset = maxOf(11.5f, titleFontPt * 1.6f)
            val firstRowOffset = titleBaseOffset + maxOf(10.5f, breakdownFontPt * 1.45f)
            val boxH = firstRowOffset + maxOf(0, wrappedRows.size - 1) * lineH + 8f
            canvas.drawRect(marginX, topY, pageW - marginX, topY + boxH, Paint().apply { color = tintInt })
            canvas.drawRect(marginX, topY, pageW - marginX, topY + boxH, gridPaint)
            if (isPro) {
                canvas.drawRect(marginX, topY, marginX + 3.5f, topY + boxH, Paint().apply { color = secondaryInt })
            }
            val bTitle = Paint().apply { color = primaryInt; textSize = titleFontPt; isFakeBoldText = true; isAntiAlias = true }
            canvas.drawText("SUBJECT BREAKDOWN BY SECTION", marginX + 8f, topY + titleBaseOffset, bTitle)
            wrappedRows.forEachIndexed { idx, rowTxt ->
                canvas.drawText(rowTxt, marginX + 8f, topY + firstRowOffset + idx * lineH, measureP)
            }
            return topY + boxH + 8f
        }

        val secLabelById = sections.associate { s ->
            s.id to s.section.ifBlank { s.name.substringAfterLast("-").trim() }
        }

        fun buildMetaLine(subjectCount: Int, studentCount: Int, isBlankMax: Boolean, sumCustomMax: Int): String {
            val maxTxt = if (isBlankMax) "Write on upline" else sumCustomMax.toString()
            return "$subjectCount Subject(s) · $studentCount Student(s) · Full Marks: $maxTxt"
        }

        fun renderGroup(
            groupTitle: String,
            groupHeadingLabel: String,
            groupSubtitle: String,
            groupSections: List<ClassSection>,
            groupStudents: List<StudentRecord>,
            groupSubjects: List<String>,
            showSecCol: Boolean,
            showBreakdown: Boolean
        ) {
            val isBlankMax = maxMarksMode == "blank"
            val sumCustomMax = groupSubjects.sumOf { sub ->
                customMaxMarksByKey[sub.trim().lowercase(Locale.US)] ?: 100
            }
            val metaLine = buildMetaLine(groupSubjects.size, groupStudents.size, isBlankMax, sumCustomMax)

            // Dynamically adjust column widths based on THIS group's subject count
            val rollW = 28f
            val admW = if (includeAdmissionNo) 52f else 0f
            val secW = if (showSecCol) 26f else 0f
            val nameW = minOf(158f, maxOf(96f, availW * if (groupSubjects.size >= 8) 0.20f else 0.23f))
            val totalW = if (includeTotalColumn) (if (groupSubjects.size >= 8) 40f else 44f) else 0f
            val remarksW = if (includeRemarksColumn) (if (groupSubjects.size >= 8) 54f else 62f) else 0f
            val subPool = maxOf(60f, availW - rollW - admW - secW - nameW - totalW - remarksW)
            val eachSubW = if (groupSubjects.isNotEmpty()) subPool / groupSubjects.size else subPool

            headTextPaint.textSize = headFontPt
            uplineTextPaint.textSize = uplineFontPt
            bodyTextPaint.textSize = bodyFontPt
            boldBodyPaint.textSize = bodyFontPt

            data class ColDef(val label: String, val upline: String, val width: Float, val key: String, val kind: String)
            val cols = mutableListOf<ColDef>()
            cols.add(ColDef("Roll", "", rollW, "", "roll"))
            if (includeAdmissionNo) cols.add(ColDef("Adm #", "", admW, "", "adm"))
            if (showSecCol) cols.add(ColDef("Sec", "", secW, "", "sec"))
            cols.add(ColDef("Student Name", "Full Marks", nameW, "", "name"))
            groupSubjects.forEach { sub ->
                val k = sub.trim().lowercase(Locale.US)
                val up = if (isBlankMax) "____" else "/ ${customMaxMarksByKey[k] ?: 100}"
                cols.add(ColDef(sub, up, eachSubW, k, "sub"))
            }
            if (includeTotalColumn) cols.add(ColDef("Total", if (isBlankMax) "____" else "/ $sumCustomMax", totalW, "", "total"))
            if (includeRemarksColumn) cols.add(ColDef("Remarks", "", remarksW, "", "remarks"))

            data class RowSlot(val student: StudentRecord?, val sectionLabel: String)
            val rowEntries = mutableListOf<RowSlot>()
            val handledStudentIds = mutableSetOf<String>()
            groupSections.forEach { sec ->
                val sLbl = secLabelById[sec.id] ?: sec.section
                groupStudents.filter { it.classId == sec.id }.forEach { stu ->
                    handledStudentIds.add(stu.id)
                    rowEntries.add(RowSlot(stu, sLbl))
                }
                val secBlankCount = (extraBlankRowsBySection[sec.id] ?: extraBlankRows).coerceIn(0, 15)
                repeat(secBlankCount) {
                    rowEntries.add(RowSlot(null, sLbl))
                }
            }
            groupStudents.filter { it.id !in handledStudentIds }.forEach { stu ->
                rowEntries.add(RowSlot(stu, secLabelById[stu.classId] ?: stu.section))
            }

            val hasAnySig = includeInvigilatorSignature || includePrincipalSignature
            val footerReserve = 34f
            val noteGap = maxOf(13f, noteFontPt * 1.65f)
            val noteBlockH = if (includeNote) noteGap + 6f else 0f
            val sigBlockH = if (hasAnySig) 42f else 0f
            val bottomReserve = footerReserve + noteBlockH + sigBlockH + 8f
            val headH = maxOf(if (groupSubjects.size >= 8) 23f else 21f, headFontPt * 2.55f)
            val uplineH = maxOf(19f, uplineFontPt * 2.25f)
            val minRowH = maxOf(16f, bodyFontPt * 1.95f)
            val maxRowH = maxOf(25f, minRowH + 4f)
            val estHeaderTop = if (isPro) 82f else 78f
            val estSectionBarH = maxOf(24f, sectionTitleFontPt * 2.1f + 5f)
            val estBreakdown = if (showBreakdown && includeSubjectBreakdown && sectionBreakdowns.size > 1) {
                26f + sectionBreakdowns.size * maxOf(12f, breakdownFontPt * 1.5f)
            } else 0f
            val estAvailBody = maxOf(100f, pageH - (estHeaderTop + estSectionBarH + estBreakdown + headH + uplineH) - bottomReserve)
            val totalRowCount = maxOf(1, rowEntries.size)
            val idealRowH = estAvailBody / totalRowCount
            val rowH = idealRowH.coerceIn(minRowH, if (idealRowH >= 23f && minRowH <= 23f) 23f else maxRowH)
            val footerLineY = pageH - 28f
            val bottomLimit = footerLineY - 8f

            var rowCursor = 0
            var firstPageOfGroup = true

            while (rowCursor < rowEntries.size || firstPageOfGroup) {
                pageNum += 1
                val pageInfo = PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create()
                var page = pdf.startPage(pageInfo)
                var canvas = page.canvas

                var y = drawPageHeader(canvas, groupTitle, groupSubtitle, metaLine)

                if (firstPageOfGroup && showBreakdown) {
                    y = drawBreakdownPanel(canvas, y)
                }

                // Uniform section heading bar on EVERY section group (1st, 2nd, 3rd...)
                y = drawSectionHeadingBar(
                    canvas = canvas,
                    topY = y,
                    headingLabel = groupHeadingLabel,
                    detailLabel = "${groupSubjects.size} subject(s) · ${groupStudents.size} student(s)"
                )

                // Draw Header Row 1 (Labels)
                var x = marginX
                cols.forEach { col ->
                    canvas.drawRect(x, y, x + col.width, y + headH, headFill)
                    canvas.drawRect(x, y, x + col.width, y + headH, gridPaint)
                    val labelTxt = fitText(col.label, col.width - 5f, headTextPaint)
                    val tx = if (col.kind == "name") x + 5f else x + (col.width - headTextPaint.measureText(labelTxt)) / 2f
                    val ty = y + (headH + headTextPaint.textSize * 0.72f) / 2f
                    canvas.drawText(labelTxt, tx, ty, headTextPaint)
                    x += col.width
                }
                y += headH

                // Draw Header Row 2 (Full Marks Upline)
                x = marginX
                cols.forEach { col ->
                    canvas.drawRect(x, y, x + col.width, y + uplineH, uplineFill)
                    canvas.drawRect(x, y, x + col.width, y + uplineH, gridPaint)
                    if (col.upline.isNotEmpty()) {
                        val upTxt = fitText(col.upline, col.width - 5f, uplineTextPaint)
                        val tx = x + (col.width - uplineTextPaint.measureText(upTxt)) / 2f
                        val ty = y + (uplineH + uplineTextPaint.textSize * 0.72f) / 2f
                        canvas.drawText(upTxt, tx, ty, uplineTextPaint)
                    }
                    x += col.width
                }
                y += uplineH

                val maxBodyBottom = pageH - bottomReserve
                var drawnOnPage = 0
                while (rowCursor < rowEntries.size && y + rowH <= maxBodyBottom) {
                    val slot = rowEntries[rowCursor]
                    val stu = slot.student
                    val isAlt = isPro && drawnOnPage % 2 == 1
                    x = marginX
                    cols.forEach { col ->
                        if (isAlt) {
                            canvas.drawRect(x, y, x + col.width, y + rowH, altFill)
                        }
                        canvas.drawRect(x, y, x + col.width, y + rowH, gridPaint)

                        val textY = y + (rowH + bodyTextPaint.textSize * 0.72f) / 2f
                        if (stu != null) {
                            when (col.kind) {
                                "roll" -> {
                                    val txt = fitText(stu.rollNo.ifBlank { "—" }, col.width - 4f, boldBodyPaint)
                                    val tx = x + (col.width - boldBodyPaint.measureText(txt)) / 2f
                                    canvas.drawText(txt, tx, textY, boldBodyPaint)
                                }
                                "adm" -> {
                                    val txt = fitText(stu.admissionNo.ifBlank { "—" }, col.width - 4f, mutedPaint)
                                    val tx = x + (col.width - mutedPaint.measureText(txt)) / 2f
                                    canvas.drawText(txt, tx, textY, mutedPaint)
                                }
                                "sec" -> {
                                    val txt = fitText(slot.sectionLabel, col.width - 4f, boldBodyPaint)
                                    val tx = x + (col.width - boldBodyPaint.measureText(txt)) / 2f
                                    canvas.drawText(txt, tx, textY, boldBodyPaint)
                                }
                                "name" -> {
                                    val txt = fitText(stu.fullName, col.width - 8f, bodyTextPaint)
                                    canvas.drawText(txt, x + 5f, textY, bodyTextPaint)
                                }
                            }
                        } else if (col.kind == "sec" && slot.sectionLabel.isNotBlank()) {
                            val txt = fitText(slot.sectionLabel, col.width - 4f, mutedPaint)
                            val tx = x + (col.width - mutedPaint.measureText(txt)) / 2f
                            canvas.drawText(txt, tx, textY, mutedPaint)
                        }
                        x += col.width
                    }
                    y += rowH
                    rowCursor += 1
                    drawnOnPage += 1
                }

                // Draw footer block on the last page of this group with strict non-overlapping Y coordinates
                val isLastPageOfGroup = rowCursor >= rowEntries.size
                if (isLastPageOfGroup && (includeNote || hasAnySig)) {
                    val requiredBottom = (if (includeNote) noteGap + 6f else 0f) + (if (hasAnySig) 40f else 0f)
                    if (y + requiredBottom > bottomLimit) {
                        drawFooter(canvas, pageNum)
                        pdf.finishPage(page)
                        pageNum += 1
                        val extraInfo = PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create()
                        page = pdf.startPage(extraInfo)
                        canvas = page.canvas
                        y = drawPageHeader(canvas, groupTitle, groupSubtitle, metaLine)
                    }

                    var cursor = y
                    if (includeNote) {
                        val notePaint = Paint(mutedPaint).apply { textSize = noteFontPt }
                        val noteY = cursor + noteGap
                        canvas.drawText(
                            fitText("Note: Write obtained marks clearly in each box (or \"AB\" for Absent).", availW, notePaint),
                            marginX,
                            noteY,
                            notePaint
                        )
                        cursor = noteY + 6f
                    }
                    if (hasAnySig) {
                        val sigLineY = cursor + 24f
                        val sigLabelY = sigLineY + 11f
                        val sigPaint = Paint().apply { color = mutedInt; strokeWidth = 0.7f }
                        if (includeInvigilatorSignature) {
                            canvas.drawLine(marginX, sigLineY, marginX + 150f, sigLineY, sigPaint)
                            canvas.drawText("Subject / Invigilating Teacher", marginX, sigLabelY, mutedPaint)
                        }
                        if (includePrincipalSignature) {
                            canvas.drawLine(pageW - marginX - 150f, sigLineY, pageW - marginX, sigLineY, sigPaint)
                            canvas.drawText("Principal / Exam Controller", pageW - marginX - 150f, sigLabelY, mutedPaint)
                        }
                    }
                }

                drawFooter(canvas, pageNum)
                pdf.finishPage(page)
                firstPageOfGroup = false
            }
        }

        val subtitleParts = mutableListOf<String>()
        if (term.isNotBlank()) subtitleParts.add(term.trim())
        if (assessmentType.isNotBlank()) subtitleParts.add(assessmentType.trim().uppercase(Locale.US))
        if (includeDate && testDate.isNotBlank()) subtitleParts.add("Date: ${testDate.trim()}")
        val metaSuffix = subtitleParts.joinToString(" · ")

        // Order subjects with shared (all-section) subjects FIRST and unique subjects LAST
        val sharedRank = selectedSubjects.associate { sub ->
            val k = sub.trim().lowercase(Locale.US)
            val count = if (k in customSubjectKeys) sections.size else (subjectSectionIdsMap[k]?.size ?: sections.size)
            k to count
        }
        val orderedSelected = selectedSubjects.sortedByDescending { sub ->
            val k = sub.trim().lowercase(Locale.US)
            val c = sharedRank[k] ?: sections.size
            if (c >= sections.size) 1000 else c
        }

        fun subjectsForSection(sec: ClassSection): List<String> {
            return orderedSelected.filter { sub ->
                val k = sub.trim().lowercase(Locale.US)
                k in customSubjectKeys || (subjectSectionIdsMap[k]?.contains(sec.id) ?: true)
            }.ifEmpty { orderedSelected }
        }

        if (useSeparate) {
            sections.forEach { sec ->
                val secSubs = subjectsForSection(sec)
                val secStudents = students.filter { it.classId == sec.id }
                val sub = if (metaSuffix.isNotBlank()) "${sec.name}  ·  $metaSuffix" else sec.name
                renderGroup(
                    groupTitle = cleanTitle,
                    groupHeadingLabel = sec.name,
                    groupSubtitle = sub,
                    groupSections = listOf(sec),
                    groupStudents = secStudents,
                    groupSubjects = secSubs,
                    showSecCol = false,
                    showBreakdown = false
                )
            }
        } else {
            val grouped = linkedMapOf<String, Pair<MutableList<ClassSection>, List<String>>>()
            sections.forEach { sec ->
                val secSubs = subjectsForSection(sec)
                val sig = secSubs.joinToString("|") { it.trim().lowercase(Locale.US) }
                val existing = grouped[sig]
                if (existing != null) {
                    existing.first.add(sec)
                } else {
                    grouped[sig] = mutableListOf(sec) to secSubs
                }
            }
            val groupList = grouped.values.toList()
            groupList.forEachIndexed { idx, (grpSecs, grpSubs) ->
                val secIds = grpSecs.map { it.id }.toSet()
                val grpStudents = students.filter { it.classId in secIds }
                val grpHeading = if (grpSecs.size == sections.size) {
                    scopeLabel
                } else if (grpSecs.size == 1) {
                    grpSecs.first().name
                } else {
                    val labels = grpSecs.joinToString(", ") { secLabelById[it.id] ?: it.section }
                    "$scopeLabel (Sec $labels)"
                }
                val grpSubtitle = if (metaSuffix.isNotBlank()) "$grpHeading  ·  $metaSuffix" else grpHeading
                renderGroup(
                    groupTitle = cleanTitle,
                    groupHeadingLabel = grpHeading,
                    groupSubtitle = grpSubtitle,
                    groupSections = grpSecs,
                    groupStudents = grpStudents,
                    groupSubjects = grpSubs,
                    showSecCol = grpSecs.size > 1,
                    showBreakdown = idx == 0 && sections.size > 1 && groupList.size > 1
                )
            }
        }

        val safeScope = scopeLabel.replace(Regex("[^A-Za-z0-9]+"), "_").trim('_')
        val styleTag = if (isPro) "Pro" else "Simple"
        val outFile = File(context.cacheDir, "${institute.code.lowercase(Locale.US)}_${safeScope}_${styleTag}_Marksheet.pdf")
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
        try {
            context.startActivity(chooser)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(context, "No app available to open or share PDF.", Toast.LENGTH_SHORT).show()
        }
    }

    fun shareReportCardPdf(context: Context, file: File, studentName: String) {
        sharePdf(context, file, "Report Card - $studentName")
    }
}

