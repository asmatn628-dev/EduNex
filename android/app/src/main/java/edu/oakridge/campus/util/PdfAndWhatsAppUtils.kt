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
        designSettings: PdfDesignSettings = PdfDesignSettings()
    ): File {
        val isPro = designMode == "pro"
        val primaryInt = if (isPro) parseHexColor(designSettings.primaryColor, Color.rgb(27, 67, 50)) else Color.rgb(30, 41, 59)
        val secondaryInt = if (isPro) parseHexColor(designSettings.secondaryColor, Color.rgb(45, 106, 79)) else Color.rgb(71, 85, 105)
        val accentInt = if (isPro) parseHexColor(designSettings.accentColor, Color.rgb(217, 119, 6)) else Color.rgb(100, 116, 139)
        val tintInt = if (isPro) parseHexColor(designSettings.tintColor, Color.rgb(243, 239, 230)) else Color.rgb(241, 245, 249)
        val headerTextInt = if (isPro) parseHexColor(designSettings.headerTextColor, Color.rgb(250, 248, 244)) else Color.rgb(15, 23, 42)
        val inkInt = Color.rgb(30, 41, 59)
        val mutedInt = Color.rgb(82, 96, 113)
        val naBgInt = Color.rgb(226, 232, 240)
        val naTextInt = Color.rgb(100, 116, 139)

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
        val landscape = (maxSubCount + if (includeRemarksColumn) 1 else 0) >= 5
        val pageW = if (landscape) 842 else 595
        val pageH = if (landscape) 595 else 842
        val marginX = 28f
        val availW = pageW - marginX * 2f

        val pdf = PdfDocument()
        var pageNum = 0

        val cornerPaint = Paint().apply {
            color = Color.rgb(148, 163, 184)
            strokeWidth = 0.9f
            style = Paint.Style.STROKE
        }
        fun drawCorners(canvas: android.graphics.Canvas) {
            val ins = 12f
            val arm = 10f
            canvas.drawLine(ins, ins, ins + arm, ins, cornerPaint)
            canvas.drawLine(ins, ins, ins, ins + arm, cornerPaint)
            canvas.drawLine(pageW - ins - arm, ins, pageW - ins, ins, cornerPaint)
            canvas.drawLine(pageW - ins, ins, pageW - ins, ins + arm, cornerPaint)
            canvas.drawLine(ins, pageH - ins, ins + arm, pageH - ins, cornerPaint)
            canvas.drawLine(ins, pageH - ins - arm, ins, pageH - ins, cornerPaint)
            canvas.drawLine(pageW - ins - arm, pageH - ins, pageW - ins, pageH - ins, cornerPaint)
            canvas.drawLine(pageW - ins, pageH - ins - arm, pageW - ins, pageH - ins, cornerPaint)
        }

        val gridPaint = Paint().apply {
            color = if (isPro) primaryInt else Color.rgb(71, 85, 105)
            alpha = if (isPro) 90 else 255
            strokeWidth = 0.7f
            style = Paint.Style.STROKE
        }
        val headFill = Paint().apply { color = if (isPro) primaryInt else tintInt }
        val uplineFill = Paint().apply { color = if (isPro) tintInt else Color.WHITE }
        val naFill = Paint().apply { color = naBgInt }
        val altFill = Paint().apply { color = Color.rgb(248, 250, 252) }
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

        val secLabelById = sections.associate { s ->
            s.id to s.section.ifBlank { s.name.substringAfterLast("-").trim() }
        }

        fun renderGroup(
            groupTitle: String,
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

            // Dynamically adjust column widths based on THIS group's subject count (e.g. 7 vs 8)
            val rollW = 28f
            val secW = if (showSecCol) 26f else 0f
            val nameW = minOf(158f, maxOf(102f, availW * if (groupSubjects.size >= 8) 0.21f else 0.24f))
            val totalW = if (includeTotalColumn) (if (groupSubjects.size >= 8) 40f else 44f) else 0f
            val remarksW = if (includeRemarksColumn) (if (groupSubjects.size >= 8) 58f else 66f) else 0f
            val subPool = maxOf(60f, availW - rollW - secW - nameW - totalW - remarksW)
            val eachSubW = if (groupSubjects.isNotEmpty()) subPool / groupSubjects.size else subPool

            // Scale header/upline font size slightly for denser 8+ subject layouts
            headTextPaint.textSize = if (groupSubjects.size >= 8) 7.1f else 7.9f
            uplineTextPaint.textSize = if (groupSubjects.size >= 8) 7.1f else 7.8f
            bodyTextPaint.textSize = if (groupSubjects.size >= 8) 7.6f else 8.3f
            boldBodyPaint.textSize = if (groupSubjects.size >= 8) 7.6f else 8.3f

            data class ColDef(val label: String, val upline: String, val width: Float, val key: String, val kind: String)
            val cols = mutableListOf<ColDef>()
            cols.add(ColDef("Roll", "", rollW, "", "roll"))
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

            val headH = if (groupSubjects.size >= 8) 23f else 21f
            val uplineH = 19f
            val estHeaderTop = if (isPro) 80f else 72f
            val estBreakdown = if (showBreakdown && sectionBreakdowns.size > 1) 28f + sectionBreakdowns.size * 12f else 0f
            val estAvailBody = maxOf(120f, pageH - (estHeaderTop + estBreakdown + headH + uplineH) - 72f)
            val totalRowCount = maxOf(1, rowEntries.size)
            val idealRowH = estAvailBody / totalRowCount
            // Automatically adjust row height to fit the section neatly on one page (17.5pt min for handwriting)
            val rowH = idealRowH.coerceIn(17.5f, if (idealRowH >= 24f) 24f else 26f)
            var rowCursor = 0
            var firstPageOfGroup = true

            while (rowCursor < rowEntries.size || firstPageOfGroup) {
                pageNum += 1
                val pageInfo = PdfDocument.PageInfo.Builder(pageW, pageH, pageNum).create()
                val page = pdf.startPage(pageInfo)
                val canvas = page.canvas

                var y = 26f
                if (isPro) {
                    val hdrH = 66f
                    canvas.drawRect(0f, 0f, pageW.toFloat(), hdrH, Paint().apply { color = primaryInt })
                    drawMultiColorRibbon(canvas, hdrH, pageW.toFloat(), 4f, designSettings.copy(mode = "pro"))
                    val tPaint = Paint().apply { color = headerTextInt; textSize = 14f; isFakeBoldText = true; isAntiAlias = true }
                    val sPaint = Paint().apply { color = headerTextInt; textSize = 8.8f; isAntiAlias = true }
                    canvas.drawText(fitText("${institute.name} — $groupTitle", availW, tPaint), marginX, 29f, tPaint)
                    canvas.drawText(fitText(groupSubtitle, availW, sPaint), marginX, 45f, sPaint)
                    canvas.drawText(
                        "Empty Mark Sheet · ${groupSubjects.size} Subject(s) · ${groupStudents.size} Student(s) · Full Marks: ${if (isBlankMax) "Write on upline" else sumCustomMax}",
                        marginX,
                        58f,
                        sPaint
                    )
                    y = hdrH + 14f
                } else {
                    canvas.drawLine(marginX, 24f, pageW - marginX, 24f, Paint().apply { color = inkInt; strokeWidth = 1.2f })
                    val tPaint = Paint().apply { color = inkInt; textSize = 13.5f; isFakeBoldText = true; isAntiAlias = true }
                    val rPaint = Paint().apply { color = inkInt; textSize = 10f; isFakeBoldText = true; isAntiAlias = true }
                    canvas.drawText(fitText(institute.name, availW - 140f, tPaint), marginX, 41f, tPaint)
                    val titleW = rPaint.measureText(groupTitle)
                    canvas.drawText(groupTitle, pageW - marginX - titleW, 41f, rPaint)
                    val subPaint = Paint().apply { color = mutedInt; textSize = 8.5f; isAntiAlias = true }
                    canvas.drawText(fitText(groupSubtitle, availW, subPaint), marginX, 55f, subPaint)
                    canvas.drawLine(marginX, 62f, pageW - marginX, 62f, Paint().apply { color = Color.rgb(148, 163, 184); strokeWidth = 0.7f })
                    y = 72f
                }

                // Section breakdown card on first page when sections have different subjects
                if (firstPageOfGroup && showBreakdown && sectionBreakdowns.size > 1) {
                    val selectedKeys = selectedSubjects.map { it.trim().lowercase(Locale.US) }.toSet()
                    val lineH = 12f
                    val boxH = 20f + sectionBreakdowns.size * lineH
                    val boxPaint = Paint().apply { color = tintInt }
                    canvas.drawRect(marginX, y, pageW - marginX, y + boxH, boxPaint)
                    canvas.drawRect(marginX, y, pageW - marginX, y + boxH, gridPaint)
                    if (isPro) {
                        canvas.drawRect(marginX, y, marginX + 3.5f, y + boxH, Paint().apply { color = secondaryInt })
                    }
                    val bTitle = Paint().apply { color = primaryInt; textSize = 7.4f; isFakeBoldText = true; isAntiAlias = true }
                    canvas.drawText("SUBJECT BREAKDOWN BY SECTION (Each section prints only its own subjects)", marginX + 8f, y + 11f, bTitle)
                    sectionBreakdowns.forEachIndexed { bIdx, br ->
                        val ly = y + 23f + bIdx * lineH
                        val subsStr = br.subjects.filter { it.trim().lowercase(Locale.US) in selectedKeys }.joinToString(", ").ifBlank { "None" }
                        val lineText = "Sec ${br.sectionLabel} (${br.studentCount}): $subsStr"
                        canvas.drawText(fitText(lineText, availW - 16f, bodyTextPaint), marginX + 8f, ly, bodyTextPaint)
                    }
                    y += boxH + 8f
                }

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

                // Draw Header Row 2 (Full Marks Upline — centered in EVERY column)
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

                // Draw student rows (zero N/A cells — each group holds ONLY its own subjects)
                val maxBodyBottom = pageH - 68f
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

                // Absent note + signature line + clean footer (no auto-fill text)
                val noteY = minOf(pageH - 52f, y + 12f)
                canvas.drawText("Note: Write obtained marks clearly in each box (or \"AB\" for Absent).", marginX, noteY, mutedPaint)
                val sigY = minOf(pageH - 34f, y + 34f)
                val sigPaint = Paint().apply { color = mutedInt; strokeWidth = 0.7f }
                canvas.drawLine(marginX, sigY, marginX + 145f, sigY, sigPaint)
                canvas.drawLine(pageW - marginX - 145f, sigY, pageW - marginX, sigY, sigPaint)
                canvas.drawText("Subject / Invigilating Teacher", marginX, sigY + 10f, mutedPaint)
                canvas.drawText("Principal / Exam Controller", pageW - marginX - 145f, sigY + 10f, mutedPaint)
                val pageLbl = "Page $pageNum"
                canvas.drawText("${institute.name} · $cleanTitle", marginX, pageH - 14f, mutedPaint)
                canvas.drawText(pageLbl, pageW - marginX - mutedPaint.measureText(pageLbl), pageH - 14f, mutedPaint)

                pdf.finishPage(page)
                firstPageOfGroup = false
            }
        }

        val cleanTitle = title.trim().ifBlank { "Empty Mark Sheet" }
        val metaSuffix = "$term · ${assessmentType.uppercase(Locale.US)} · $testDate"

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
                renderGroup(
                    groupTitle = cleanTitle,
                    groupSubtitle = "${sec.name}  ·  $metaSuffix",
                    groupSections = listOf(sec),
                    groupStudents = secStudents,
                    groupSubjects = secSubs,
                    showSecCol = false,
                    showBreakdown = false
                )
            }
        } else {
            // Group sections sharing the exact same subject list — eliminates ALL N/A columns!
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
                val grpSubtitle = if (grpSecs.size == sections.size) {
                    "$scopeLabel  ·  $metaSuffix"
                } else if (grpSecs.size == 1) {
                    "${grpSecs.first().name}  ·  $metaSuffix"
                } else {
                    val labels = grpSecs.joinToString(", ") { secLabelById[it.id] ?: it.section }
                    "$scopeLabel (Sec $labels)  ·  $metaSuffix"
                }
                renderGroup(
                    groupTitle = cleanTitle,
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

