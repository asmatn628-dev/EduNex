package edu.oakridge.campus.ui

import android.graphics.Bitmap
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.Print
import androidx.compose.material.icons.filled.Save
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import edu.oakridge.campus.data.CampusRepository
import edu.oakridge.campus.data.UnauthorizedException
import edu.oakridge.campus.data.sortStudentsByRollNo
import edu.oakridge.campus.model.*
import edu.oakridge.campus.ui.theme.*
import edu.oakridge.campus.util.PdfAndWhatsAppUtils
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.util.Locale

private val DEFAULT_SUBJECTS_FALLBACK = listOf("Urdu", "English", "Math", "Science")
private val TERM_OPTIONS = listOf("Term 1", "Term 2", "Term 3", "Final Term")
private val TYPE_OPTIONS = listOf("test", "quiz", "midterm", "final", "homework")

private fun normSubKey(raw: String): String = raw.trim().lowercase(Locale.US)

private fun formatScoreCleanUi(value: Double): String {
    return if (value % 1.0 == 0.0) value.toInt().toString()
    else String.format(Locale.US, "%.1f", value)
}

private fun sectionShortLabel(sec: ClassSection): String {
    return sec.section.trim().ifBlank { sec.name.substringAfterLast("-").trim() }.ifBlank { sec.name }
}

private fun buildScopeOptions(classes: List<ClassSection>): List<MarksheetScopeItem> {
    val out = mutableListOf<MarksheetScopeItem>()
    val byGrade = classes.groupBy { cls ->
        cls.gradeLevel.trim().ifBlank { cls.name.trim() }
    }
    byGrade.entries
        .sortedBy { it.key.lowercase(Locale.US) }
        .forEach { (grade, secs) ->
            if (secs.size > 1) {
                val secLabels = secs.map { sectionShortLabel(it) }.distinct().joinToString(", ")
                out.add(
                    MarksheetScopeItem(
                        value = "class:$grade",
                        isFullClass = true,
                        label = "Class $grade (All: $secLabels)",
                        gradeLevel = grade,
                        classIds = secs.map { it.id }
                    )
                )
            }
            secs.sortedBy { sectionShortLabel(it).lowercase(Locale.US) }.forEach { sec ->
                out.add(
                    MarksheetScopeItem(
                        value = "section:${sec.id}",
                        isFullClass = false,
                        label = sec.name,
                        gradeLevel = grade,
                        classIds = listOf(sec.id)
                    )
                )
            }
        }
    return out
}

private fun resolveSectionSubjects(
    sec: ClassSection,
    allSubjects: List<SubjectRecord>
): List<String> {
    val fromClass = sec.subjects.map { it.trim() }.filter { it.isNotEmpty() }
    val explicitCatalog = allSubjects
        .filter { sub -> sub.status != "archived" && sub.classIds.contains(sec.id) }
        .map { it.name.trim() }
        .filter { it.isNotEmpty() }
    val gradeFallbackCatalog = allSubjects
        .filter { sub ->
            sub.status != "archived" &&
                sub.classIds.isEmpty() &&
                sub.gradeLevel.equals(sec.gradeLevel, ignoreCase = true)
        }
        .map { it.name.trim() }
        .filter { it.isNotEmpty() }
    // Strictly use subjects explicitly added to THIS section.
    // Only fall back to grade-level catalog subjects when the section has zero explicit subjects.
    val resolved = when {
        fromClass.isNotEmpty() || explicitCatalog.isNotEmpty() -> fromClass + explicitCatalog
        gradeFallbackCatalog.isNotEmpty() -> gradeFallbackCatalog
        else -> DEFAULT_SUBJECTS_FALLBACK
    }
    return resolved.distinctBy { normSubKey(it) }
}

private data class ReviewCellState(
    val subject: String,
    val scoreText: String,
    val isAbsent: Boolean,
    val isApplicable: Boolean,
    val confidence: String,
    val warning: String?,
    val rawText: String
)

private data class ReviewRowState(
    val student: StudentRecord,
    val sectionLabel: String,
    val cells: Map<String, ReviewCellState> // keyed by normSubKey(subject)
)

@Composable
fun MarkSheetsDialog(
    bundle: InstituteBundle,
    auth: AuthResponse,
    repo: CampusRepository,
    pdfDesignSettings: PdfDesignSettings,
    onSaveBatchMutations: (List<Pair<String, Map<String, Any?>>>, String?) -> Unit,
    onUnauthorized: () -> Unit,
    onDismiss: () -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    val scopeOptions = remember(bundle.classes) { buildScopeOptions(bundle.classes) }
    var activeMode by remember { mutableStateOf("print") } // "print" | "scan"
    var selectedScopeVal by remember(scopeOptions) {
        mutableStateOf(scopeOptions.firstOrNull()?.value.orEmpty())
    }
    val activeScope = remember(scopeOptions, selectedScopeVal) {
        scopeOptions.find { it.value == selectedScopeVal } ?: scopeOptions.firstOrNull()
    }
    val scopedSections = remember(bundle.classes, activeScope) {
        val ids = activeScope?.classIds?.toSet().orEmpty()
        bundle.classes
            .filter { it.id in ids }
            .sortedBy { sectionShortLabel(it).lowercase(Locale.US) }
    }
    val isFullClassMulti = (activeScope?.isFullClass == true) && scopedSections.size > 1
    val secLabelById = remember(scopedSections) {
        scopedSections.associate { it.id to sectionShortLabel(it) }
    }

    val scopedStudents = remember(bundle.students, scopedSections) {
        val ids = scopedSections.map { it.id }.toSet()
        val filtered = bundle.students.filter { it.classId in ids && it.status != "inactive" }
        val orderByClass = scopedSections.mapIndexed { idx, s -> s.id to idx }.toMap()
        filtered.groupBy { it.classId }
            .entries
            .sortedBy { orderByClass[it.key] ?: 99 }
            .flatMap { (_, list) -> sortStudentsByRollNo(list) }
    }

    val rawSectionBreakdowns = remember(scopedSections, bundle.subjects, scopedStudents) {
        scopedSections.map { sec ->
            MarksheetSectionBreakdown(
                classId = sec.id,
                className = sec.name,
                sectionLabel = sectionShortLabel(sec),
                subjects = resolveSectionSubjects(sec, bundle.subjects),
                studentCount = scopedStudents.count { it.classId == sec.id }
            )
        }
    }

    val subjectInfos = remember(rawSectionBreakdowns, bundle.subjects) {
        val map = linkedMapOf<String, MutableList<Pair<String, String>>>() // key -> list of (classId, sectionLabel)
        val displayByKey = mutableMapOf<String, String>()
        rawSectionBreakdowns.forEach { br ->
            br.subjects.forEach { sub ->
                val k = normSubKey(sub)
                displayByKey.putIfAbsent(k, sub)
                val list = map.getOrPut(k) { mutableListOf() }
                if (list.none { it.first == br.classId }) list.add(br.classId to br.sectionLabel)
            }
        }
        val rawInfos = map.entries.mapIndexed { idx, (k, secPairs) ->
            val matchedCatalog = bundle.subjects.firstOrNull { normSubKey(it.name) == k }
            idx to MarksheetSubjectInfo(
                subject = displayByKey[k] ?: k,
                key = k,
                sectionIds = secPairs.map { it.first },
                sectionLabels = secPairs.map { it.second },
                isSharedByAllSections = secPairs.size >= scopedSections.size,
                defaultMaxScore = matchedCatalog?.maxScore?.takeIf { it > 0.0 } ?: 100.0
            )
        }
        // Order shared subjects FIRST, section-specific subjects (e.g. Biology vs Math) LAST
        rawInfos.sortedWith(
            compareByDescending<Pair<Int, MarksheetSubjectInfo>> { it.second.isSharedByAllSections }
                .thenByDescending { it.second.sectionIds.size }
                .thenBy { it.first }
        ).map { it.second }
    }

    val sectionBreakdowns = remember(rawSectionBreakdowns, subjectInfos) {
        val rank = subjectInfos.mapIndexed { idx, info -> info.key to idx }.toMap()
        rawSectionBreakdowns.map { br ->
            br.copy(subjects = br.subjects.sortedBy { rank[normSubKey(it)] ?: 999 })
        }
    }

    // Print form state
    var sheetTitle by remember { mutableStateOf("") }
    var term by remember { mutableStateOf("Term 3") }
    var assessmentType by remember { mutableStateOf("test") }
    var testDate by remember { mutableStateOf(LocalDate.now().toString()) }
    var customSubjects by remember { mutableStateOf<List<String>>(emptyList()) }
    var newCustomSubject by remember { mutableStateOf("") }
    var selectedSubjectKeys by remember(selectedScopeVal) {
        mutableStateOf(subjectInfos.map { it.key }.toSet())
    }
    var maxMarksMode by remember { mutableStateOf("blank") } // "blank" | "custom"
    var applyAllMaxText by remember { mutableStateOf("100") }
    var customMaxByKey by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var separatePagePerSection by remember { mutableStateOf(false) }
    var includeLogo by remember { mutableStateOf(true) }
    var customLogoDataUrl by remember { mutableStateOf<String?>(null) }
    var includeAdmissionNo by remember { mutableStateOf(false) }
    var includeTotalColumn by remember { mutableStateOf(true) }
    var includeRemarksColumn by remember { mutableStateOf(true) }
    var includeSubjectBreakdown by remember { mutableStateOf(true) }
    var includeDate by remember { mutableStateOf(true) }
    var includePageNumbers by remember { mutableStateOf(true) }
    var includeNote by remember { mutableStateOf(true) }
    var includeInvigilatorSignature by remember { mutableStateOf(true) }
    var includePrincipalSignature by remember { mutableStateOf(true) }
    var sheetFontSize by remember { mutableStateOf(8.5f) }
    var extraBlankRows by remember { mutableStateOf(2) }
    var extraBlankRowsBySection by remember(selectedScopeVal) { mutableStateOf<Map<String, Int>>(emptyMap()) }
    var selectedTestId by remember(selectedScopeVal) { mutableStateOf<String?>(null) }

    // Available class tests in current scope for quick prefill / target save
    val scopedTests = remember(bundle.classTests, scopedSections) {
        val ids = scopedSections.map { it.id }.toSet()
        bundle.classTests
            .filter { it.classId in ids }
            .sortedByDescending { it.testDate.ifBlank { it.createdAt } }
    }

    // Ensure subject selections stay sane when scope changes
    LaunchedEffect(subjectInfos, selectedScopeVal) {
        val validKeys = subjectInfos.map { it.key }.toSet() + customSubjects.map { normSubKey(it) }.toSet()
        if (selectedSubjectKeys.none { it in validKeys }) {
            selectedSubjectKeys = subjectInfos.map { it.key }.toSet()
        }
        val nextMax = customMaxByKey.toMutableMap()
        subjectInfos.forEach { info ->
            if (!nextMax.containsKey(info.key)) {
                nextMax[info.key] = formatScoreCleanUi(info.defaultMaxScore)
            }
        }
        customMaxByKey = nextMax
    }

    LaunchedEffect(scopedSections, selectedScopeVal) {
        if (scopedSections.isNotEmpty()) {
            val next = extraBlankRowsBySection.toMutableMap()
            var changed = false
            scopedSections.forEach { sec ->
                if (!next.containsKey(sec.id)) {
                    next[sec.id] = extraBlankRows
                    changed = true
                }
            }
            if (changed) extraBlankRowsBySection = next
        }
    }

    val allCandidateSubjects = remember(subjectInfos, customSubjects) {
        val base = subjectInfos.map { it.subject }
        val extra = customSubjects.filter { c -> subjectInfos.none { it.key == normSubKey(c) } }
        base + extra
    }
    val selectedSubjects = remember(allCandidateSubjects, selectedSubjectKeys) {
        allCandidateSubjects.filter { normSubKey(it) in selectedSubjectKeys }
    }
    val customSubjectKeys = remember(customSubjects) {
        customSubjects.map { normSubKey(it) }.toSet()
    }
    val subjectSectionIdsMap = remember(subjectInfos) {
        subjectInfos.associate { it.key to it.sectionIds.toSet() }
    }

    // AI Scanner state
    var previewBitmap by remember { mutableStateOf<Bitmap?>(null) }
    var scannedImageBase64 by remember { mutableStateOf<String?>(null) }
    var isScanning by remember { mutableStateOf(false) }
    var scanError by remember { mutableStateOf<String?>(null) }
    var scannerNotes by remember { mutableStateOf<List<String>>(emptyList()) }
    var detectedMaxByKey by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    var reviewRows by remember { mutableStateOf<List<ReviewRowState>>(emptyList()) }
    var unmatchedRows by remember { mutableStateOf<List<DetectedMarkRow>>(emptyList()) }
    var hasScanResult by remember { mutableStateOf(false) }

    fun applyDetectedPayload(payload: DetectedMarksheetPayload) {
        if (sheetTitle.isBlank() && !payload.detectedTitle.isNullOrBlank()) {
            sheetTitle = payload.detectedTitle.trim().take(120)
        }
        val nextMax = mutableMapOf<String, String>()
        selectedSubjects.forEach { sub ->
            val k = normSubKey(sub)
            val fromAi = payload.detectedMaxMarksBySubject.entries
                .firstOrNull { normSubKey(it.key) == k }
                ?.value
            val fromUser = if (maxMarksMode == "custom") {
                customMaxByKey[k]?.toDoubleOrNull()?.takeIf { it > 0.0 }
            } else null
            val fallback = subjectInfos.firstOrNull { it.key == k }?.defaultMaxScore ?: 100.0
            val resolved = fromAi ?: fromUser ?: fallback
            nextMax[k] = formatScoreCleanUi(resolved)
        }
        detectedMaxByKey = nextMax
        scannerNotes = payload.notes

        val stuById = scopedStudents.associateBy { it.id }
        val matchedIds = mutableSetOf<String>()
        val rowByStuId = mutableMapOf<String, DetectedMarkRow>()
        val leftover = mutableListOf<DetectedMarkRow>()

        payload.rows.forEach { row ->
            val byId = row.studentId?.let { stuById[it] }
            val byRollAndSec = if (byId == null && row.rollNo.isNotBlank()) {
                val rClean = row.rollNo.trim().lowercase(Locale.US).trimStart('0').ifBlank { "0" }
                val secClean = row.section?.trim()?.lowercase(Locale.US)
                scopedStudents.firstOrNull { s ->
                    val sr = s.rollNo.trim().lowercase(Locale.US).trimStart('0').ifBlank { "0" }
                    val secMatches = secClean.isNullOrBlank() ||
                        (secLabelById[s.classId]?.lowercase(Locale.US) == secClean)
                    sr == rClean && secMatches && s.id !in matchedIds
                }
            } else null
            val byName = if (byId == null && byRollAndSec == null && row.studentName.isNotBlank()) {
                val targetName = row.studentName.trim().lowercase(Locale.US)
                scopedStudents.firstOrNull {
                    it.fullName.trim().lowercase(Locale.US) == targetName && it.id !in matchedIds
                }
            } else null

            val targetStu = byId ?: byRollAndSec ?: byName
            if (targetStu != null && targetStu.id !in matchedIds) {
                matchedIds.add(targetStu.id)
                rowByStuId[targetStu.id] = row
            } else {
                leftover.add(row)
            }
        }
        unmatchedRows = leftover

        reviewRows = scopedStudents.map { stu ->
            val detectedRow = rowByStuId[stu.id]
            val cells = linkedMapOf<String, ReviewCellState>()
            selectedSubjects.forEach { sub ->
                val k = normSubKey(sub)
                val applicable = !isFullClassMulti || k in customSubjectKeys ||
                    (subjectSectionIdsMap[k]?.contains(stu.classId) ?: true)
                val rawCell = detectedRow?.marks?.firstOrNull { normSubKey(it.subject) == k }
                val maxVal = nextMax[k]?.toDoubleOrNull()?.takeIf { it > 0.0 } ?: 100.0

                val trimmedRaw = rawCell?.rawText?.trim().orEmpty()
                val looksShortToken = trimmedRaw.length <= 12 &&
                    !trimmedRaw.contains(" ") ||
                    trimmedRaw.matches(Regex("^[0-9./?\\-]+$"))

                var scoreText = ""
                var isAbsent = false
                var warning: String? = null

                if (applicable && rawCell != null) {
                    when {
                        rawCell.status.equals("absent", ignoreCase = true) -> {
                            isAbsent = true
                        }
                        rawCell.score != null && rawCell.score.isFinite() -> {
                            scoreText = formatScoreCleanUi(rawCell.score)
                            if (rawCell.score < 0.0 || rawCell.score > maxVal) {
                                warning = "Score ${formatScoreCleanUi(rawCell.score)} exceeds max ${formatScoreCleanUi(maxVal)}."
                            } else if (rawCell.confidence.equals("low", ignoreCase = true) ||
                                rawCell.status.equals("unclear", ignoreCase = true)
                            ) {
                                warning = if (trimmedRaw.length > 12) trimmedRaw else "Low confidence — please double-check."
                            }
                        }
                        rawCell.status.equals("unclear", ignoreCase = true) -> {
                            scoreText = if (looksShortToken) trimmedRaw else ""
                            warning = if (trimmedRaw.isNotBlank()) "Unclear: $trimmedRaw" else "Unclear handwriting — enter manually."
                        }
                        rawCell.status.equals("numeric", ignoreCase = true) && trimmedRaw.isNotBlank() -> {
                            scoreText = if (looksShortToken) trimmedRaw else ""
                            if (!looksShortToken) warning = trimmedRaw
                        }
                    }
                }

                cells[k] = ReviewCellState(
                    subject = sub,
                    scoreText = scoreText,
                    isAbsent = isAbsent,
                    isApplicable = applicable,
                    confidence = rawCell?.confidence ?: "medium",
                    warning = warning,
                    rawText = trimmedRaw
                )
            }
            ReviewRowState(
                student = stu,
                sectionLabel = secLabelById[stu.classId] ?: stu.section,
                cells = cells
            )
        }
        hasScanResult = true
    }

    fun runAiDetection(base64: String) {
        if (selectedSubjects.isEmpty()) {
            scanError = "Select at least one subject before scanning."
            return
        }
        if (scopedStudents.isEmpty()) {
            scanError = "No active students found in the selected class/section."
            return
        }
        isScanning = true
        scanError = null
        scope.launch {
            runCatching {
                val subjectPairs = selectedSubjects.map { sub ->
                    val k = normSubKey(sub)
                    val mx = if (maxMarksMode == "custom") {
                        customMaxByKey[k]?.toDoubleOrNull()?.takeIf { it > 0.0 }
                    } else null
                    sub to mx
                }
                repo.detectHandwrittenMarksheet(
                    token = auth.token,
                    imageBase64 = base64,
                    mimeType = "image/jpeg",
                    classLabel = activeScope?.label ?: "Selected Class",
                    sheetTitle = sheetTitle.takeIf { it.isNotBlank() },
                    students = scopedStudents,
                    sectionLabelByClassId = secLabelById,
                    subjects = subjectPairs
                )
            }.onSuccess { detected ->
                applyDetectedPayload(detected)
                Toast.makeText(context, "Marks detected! Review below before saving.", Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    onUnauthorized()
                } else {
                    scanError = err.message ?: "Could not detect marks from photo. Try a clearer image."
                }
            }
            isScanning = false
        }
    }

    val galleryLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            val pair = PdfAndWhatsAppUtils.compressUriToHighResJpegBase64(context, uri, maxEdge = 2000, quality = 86)
            if (pair == null) {
                scanError = "Could not open the selected image."
            } else {
                scannedImageBase64 = pair.first
                previewBitmap = pair.second
                runAiDetection(pair.first)
            }
        }
    }

    val cameraLauncher = rememberLauncherForActivityResult(ActivityResultContracts.TakePicturePreview()) { bmp ->
        if (bmp != null) {
            val b64 = PdfAndWhatsAppUtils.bitmapToJpegBase64(bmp, maxEdge = 2000, quality = 86)
            scannedImageBase64 = b64
            previewBitmap = bmp
            runAiDetection(b64)
        }
    }

    val logoPickerLauncher = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { uri ->
        if (uri != null) {
            val dataUrl = PdfAndWhatsAppUtils.compressImageUriToDataUrl(context, uri, maxSize = 240)
            if (dataUrl != null) {
                customLogoDataUrl = dataUrl
                includeLogo = true
                Toast.makeText(context, "Institute logo selected for PDF.", Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(context, "Could not load the selected logo image.", Toast.LENGTH_SHORT).show()
            }
        }
    }

    fun exportPdf(designMode: String) {
        if (selectedSubjects.isEmpty()) {
            Toast.makeText(context, "Select at least one subject first.", Toast.LENGTH_SHORT).show()
            return
        }
        val parsedMax = selectedSubjects.associate { sub ->
            val k = normSubKey(sub)
            val v = customMaxByKey[k]?.toDoubleOrNull()?.toInt()?.coerceIn(1, 1000) ?: 100
            k to v
        }
        runCatching {
            PdfAndWhatsAppUtils.exportEmptyMarkSheetPdf(
                context = context,
                institute = bundle.institute,
                scopeLabel = activeScope?.label ?: "Class",
                isFullClassMultiSection = isFullClassMulti,
                sections = scopedSections,
                students = scopedStudents,
                selectedSubjects = selectedSubjects,
                subjectSectionIdsMap = subjectSectionIdsMap,
                customSubjectKeys = customSubjectKeys,
                sectionBreakdowns = sectionBreakdowns,
                title = sheetTitle.ifBlank { "Mark Sheet" },
                term = term,
                assessmentType = assessmentType,
                testDate = testDate,
                maxMarksMode = maxMarksMode,
                customMaxMarksByKey = parsedMax,
                separatePagePerSection = separatePagePerSection,
                includeTotalColumn = includeTotalColumn,
                includeRemarksColumn = includeRemarksColumn,
                extraBlankRows = extraBlankRows,
                extraBlankRowsBySection = extraBlankRowsBySection,
                designMode = designMode,
                designSettings = pdfDesignSettings,
                includeLogo = includeLogo,
                logoDataUrl = customLogoDataUrl ?: bundle.institute.logoUrl,
                includeAdmissionNo = includeAdmissionNo,
                includeSubjectBreakdown = includeSubjectBreakdown,
                includeDate = includeDate,
                includePageNumbers = includePageNumbers,
                includeNote = includeNote,
                includeInvigilatorSignature = includeInvigilatorSignature,
                includePrincipalSignature = includePrincipalSignature,
                fontSize = sheetFontSize
            )
        }.onSuccess { file ->
            val styleLabel = if (designMode == "pro") "Pro" else "Simple"
            PdfAndWhatsAppUtils.sharePdf(
                context,
                file,
                "${sheetTitle.ifBlank { "Mark Sheet" }} ($styleLabel)"
            )
        }.onFailure { err ->
            Toast.makeText(context, err.message ?: "Failed to generate PDF.", Toast.LENGTH_SHORT).show()
        }
    }

    // Review counts
    val reviewStats = remember(reviewRows, detectedMaxByKey) {
        var valid = 0
        var absent = 0
        var needsReview = 0
        reviewRows.forEach { row ->
            row.cells.forEach { (k, cell) ->
                if (!cell.isApplicable) return@forEach
                val maxVal = detectedMaxByKey[k]?.toDoubleOrNull()?.takeIf { it > 0.0 } ?: 100.0
                if (cell.isAbsent) {
                    absent += 1
                } else if (cell.scoreText.isNotBlank()) {
                    val num = cell.scoreText.toDoubleOrNull()
                    if (num != null && num in 0.0..maxVal) {
                        valid += 1
                        if (cell.warning != null) needsReview += 1
                    } else {
                        needsReview += 1
                    }
                } else if (cell.warning != null) {
                    needsReview += 1
                }
            }
        }
        Triple(valid, absent, needsReview)
    }

    fun saveReviewedMarks() {
        val cleanTitle = sheetTitle.trim()
        if (cleanTitle.isBlank()) {
            Toast.makeText(context, "Please enter a test/sheet title before saving.", Toast.LENGTH_SHORT).show()
            return
        }
        val entries = mutableListOf<Map<String, Any?>>()
        var skippedInvalid = 0
        val existingGradeIdMap = bundle.grades.associate { g ->
            "${g.studentId}::${normSubKey(g.subject)}::${g.assessmentName.trim().lowercase(Locale.US)}" to g.id
        }
        val stamp = System.currentTimeMillis()
        var idx = 0

        reviewRows.forEach { row ->
            row.cells.forEach { (k, cell) ->
                if (!cell.isApplicable) return@forEach
                if (cell.isAbsent) return@forEach
                val raw = cell.scoreText.trim()
                if (raw.isEmpty()) return@forEach
                val num = raw.toDoubleOrNull()
                val maxVal = detectedMaxByKey[k]?.toDoubleOrNull()?.takeIf { it > 0.0 } ?: 100.0
                if (num == null || num < 0.0 || num > maxVal) {
                    skippedInvalid += 1
                    return@forEach
                }
                idx += 1
                val existingId = existingGradeIdMap["${row.student.id}::$k::${cleanTitle.lowercase(Locale.US)}"]
                entries.add(
                    mapOf(
                        "id" to (existingId ?: "grd-${row.student.id}-$stamp-$idx"),
                        "studentId" to row.student.id,
                        "classId" to row.student.classId,
                        "subject" to cell.subject,
                        "assessmentName" to cleanTitle,
                        "assessmentType" to assessmentType,
                        "term" to term,
                        "score" to num,
                        "maxScore" to maxVal,
                        "gradedAt" to testDate.ifBlank { LocalDate.now().toString() }
                    )
                )
            }
        }

        if (entries.isEmpty()) {
            Toast.makeText(context, "No valid numeric scores to save yet.", Toast.LENGTH_SHORT).show()
            return
        }

        val batch = mutableListOf<Pair<String, Map<String, Any?>>>()
        // Upsert ClassTest per section so the test appears cleanly across web & Android
        scopedSections.forEach { sec ->
            val secSubs = selectedSubjects.filter { sub ->
                val k = normSubKey(sub)
                k in customSubjectKeys || (subjectSectionIdsMap[k]?.contains(sec.id) ?: true)
            }.ifEmpty { selectedSubjects }
            val existingTest = scopedTests.find {
                it.classId == sec.id &&
                    (it.id == selectedTestId || it.title.equals(cleanTitle, ignoreCase = true))
            }
            batch.add(
                "UPSERT_CLASS_TEST" to mapOf(
                    "id" to (existingTest?.id ?: "tst-${sec.id}-$stamp"),
                    "classId" to sec.id,
                    "title" to cleanTitle,
                    "assessmentType" to assessmentType,
                    "term" to term,
                    "testDate" to testDate.ifBlank { LocalDate.now().toString() },
                    "status" to "conducted",
                    "subjects" to secSubs.map { sub ->
                        val k = normSubKey(sub)
                        val mx = detectedMaxByKey[k]?.toDoubleOrNull()?.takeIf { it > 0.0 } ?: 100.0
                        mapOf("subject" to sub, "maxScore" to mx)
                    }
                )
            )
        }
        batch.add("UPSERT_BATCH_GRADES" to mapOf("entries" to entries))

        val notice = if (skippedInvalid > 0) {
            "Saved ${entries.size} mark(s) ($skippedInvalid invalid skipped)."
        } else {
            "Saved ${entries.size} mark(s) to \"$cleanTitle\"."
        }
        onSaveBatchMutations(batch, notice)
        onDismiss()
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            modifier = Modifier
                .fillMaxWidth(0.96f)
                .fillMaxHeight(0.93f),
            shape = RoundedCornerShape(20.dp),
            color = WarmCream,
            tonalElevation = 6.dp
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Header
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(ForestGreen)
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Mark Sheets & AI Scan",
                            color = WarmCream,
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            "Print Simple/Pro empty sheets or auto-fill handwritten marks",
                            color = WarmCream.copy(alpha = 0.85f),
                            style = MaterialTheme.typography.labelSmall
                        )
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = WarmCream)
                    }
                }

                // Mode Switcher
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    FilterChip(
                        selected = activeMode == "print",
                        onClick = { activeMode = "print" },
                        leadingIcon = { Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        label = { Text("Print Empty Sheet") },
                        modifier = Modifier.weight(1f)
                    )
                    FilterChip(
                        selected = activeMode == "scan",
                        onClick = { activeMode = "scan" },
                        leadingIcon = { Icon(Icons.Default.AutoAwesome, contentDescription = null, modifier = Modifier.size(16.dp)) },
                        label = { Text("Scan Marks (AI)") },
                        modifier = Modifier.weight(1f)
                    )
                }

                Column(
                    modifier = Modifier
                        .weight(1f)
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 14.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    if (scopeOptions.isEmpty()) {
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                "Create at least one class section first to print or scan mark sheets.",
                                modifier = Modifier.padding(16.dp),
                                color = SlateMuted
                            )
                        }
                    } else {
                        // Class / Section Selector (dropdown chips only)
                        Text("Class or Section", fontWeight = FontWeight.SemiBold, color = SlateInk)
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            scopeOptions.forEach { opt ->
                                FilterChip(
                                    selected = selectedScopeVal == opt.value,
                                    onClick = {
                                        selectedScopeVal = opt.value
                                        hasScanResult = false
                                        reviewRows = emptyList()
                                    },
                                    label = { Text(opt.label) }
                                )
                            }
                        }

                        // Sheet Details
                        OutlinedTextField(
                            value = sheetTitle,
                            onValueChange = { sheetTitle = it },
                            label = { Text("Sheet / Test Title") },
                            placeholder = { Text("e.g. Monthly Test May") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth()
                        )

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            OutlinedTextField(
                                value = testDate,
                                onValueChange = { testDate = it },
                                label = { Text("Date (YYYY-MM-DD)") },
                                singleLine = true,
                                modifier = Modifier.weight(1f)
                            )
                        }

                        // Term chips
                        Text("Term & Type", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            TERM_OPTIONS.forEach { t ->
                                FilterChip(
                                    selected = term == t,
                                    onClick = { term = t },
                                    label = { Text(t) }
                                )
                            }
                        }
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            TYPE_OPTIONS.forEach { tp ->
                                FilterChip(
                                    selected = assessmentType == tp,
                                    onClick = { assessmentType = tp },
                                    label = { Text(tp.replaceFirstChar { it.uppercase() }) }
                                )
                            }
                        }

                        // Quick prefill from existing class test
                        if (scopedTests.isNotEmpty()) {
                            Text("Prefill from Existing Test (Optional)", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                            Row(
                                modifier = Modifier.horizontalScroll(rememberScrollState()),
                                horizontalArrangement = Arrangement.spacedBy(6.dp)
                            ) {
                                scopedTests.take(8).forEach { tst ->
                                    FilterChip(
                                        selected = selectedTestId == tst.id,
                                        onClick = {
                                            selectedTestId = tst.id
                                            sheetTitle = tst.title
                                            term = tst.term
                                            assessmentType = tst.assessmentType
                                            if (tst.testDate.isNotBlank()) testDate = tst.testDate
                                            val keys = tst.subjects.map { normSubKey(it.subject) }.toSet()
                                            selectedSubjectKeys = keys
                                            val nextMax = customMaxByKey.toMutableMap()
                                            tst.subjects.forEach { sub ->
                                                nextMax[normSubKey(sub.subject)] = formatScoreCleanUi(sub.maxScore)
                                            }
                                            customMaxByKey = nextMax
                                            maxMarksMode = "custom"
                                        },
                                        label = { Text(tst.title) }
                                    )
                                }
                            }
                        }

                        // Optional Subjects Card
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Text("Optional Subjects (${selectedSubjects.size})", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        TextButton(onClick = {
                                            selectedSubjectKeys = allCandidateSubjects.map { normSubKey(it) }.toSet()
                                        }) { Text("All") }
                                        if (isFullClassMulti) {
                                            TextButton(onClick = {
                                                selectedSubjectKeys = subjectInfos.filter { it.isSharedByAllSections }.map { it.key }.toSet()
                                            }) { Text("Shared") }
                                        }
                                        TextButton(onClick = { selectedSubjectKeys = emptySet() }) { Text("Clear") }
                                    }
                                }

                                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                    allCandidateSubjects.forEach { sub ->
                                        val k = normSubKey(sub)
                                        val checked = k in selectedSubjectKeys
                                        val info = subjectInfos.find { it.key == k }
                                        val badge = when {
                                            info == null -> "Optional"
                                            !isFullClassMulti -> ""
                                            info.isSharedByAllSections -> "All sections"
                                            else -> "Sec ${info.sectionLabels.joinToString("/")} only"
                                        }
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween
                                        ) {
                                            Row(
                                                verticalAlignment = Alignment.CenterVertically,
                                                modifier = Modifier.weight(1f)
                                            ) {
                                                Checkbox(
                                                    checked = checked,
                                                    onCheckedChange = { isChecked ->
                                                        selectedSubjectKeys = if (isChecked) {
                                                            selectedSubjectKeys + k
                                                        } else {
                                                            selectedSubjectKeys - k
                                                        }
                                                    }
                                                )
                                                Text(sub, color = SlateInk)
                                            }
                                            if (badge.isNotBlank()) {
                                                Text(
                                                    badge,
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = if (info?.isSharedByAllSections == true) ForestGreen else SlateMuted
                                                )
                                            }
                                        }
                                    }
                                }

                                // Add inline optional subject
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    OutlinedTextField(
                                        value = newCustomSubject,
                                        onValueChange = { newCustomSubject = it },
                                        label = { Text("Add Optional Subject") },
                                        singleLine = true,
                                        modifier = Modifier.weight(1f)
                                    )
                                    IconButton(
                                        enabled = newCustomSubject.isNotBlank(),
                                        onClick = {
                                            val clean = newCustomSubject.trim()
                                            val k = normSubKey(clean)
                                            if (allCandidateSubjects.none { normSubKey(it) == k }) {
                                                customSubjects = customSubjects + clean
                                            }
                                            selectedSubjectKeys = selectedSubjectKeys + k
                                            customMaxByKey = customMaxByKey + (k to "100")
                                            newCustomSubject = ""
                                        }
                                    ) {
                                        Icon(Icons.Default.Add, contentDescription = "Add Subject", tint = ForestGreen)
                                    }
                                }
                            }
                        }

                        // Full-Class Section Breakdown
                        if (isFullClassMulti) {
                            Card(
                                colors = CardDefaults.cardColors(containerColor = WarmParchment),
                                border = BorderStroke(1.dp, HairlineBorder),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Text(
                                        "Subject Breakdown by Section",
                                        fontWeight = FontWeight.SemiBold,
                                        color = ForestGreen
                                    )
                                    sectionBreakdowns.forEach { br ->
                                        val activeList = br.subjects.filter { normSubKey(it) in selectedSubjectKeys }
                                        val secExtra = (extraBlankRowsBySection[br.classId] ?: extraBlankRows).coerceIn(0, 15)
                                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Text(
                                                "Sec ${br.sectionLabel} (${br.studentCount} students): ${activeList.joinToString(", ").ifBlank { "None selected" }}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = SlateInk
                                            )
                                            if (activeMode == "print") {
                                                Row(
                                                    modifier = Modifier
                                                        .fillMaxWidth()
                                                        .horizontalScroll(rememberScrollState()),
                                                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                                                    verticalAlignment = Alignment.CenterVertically
                                                ) {
                                                    Text(
                                                        "Empty rows (Sec ${br.sectionLabel}):",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = SlateMuted
                                                    )
                                                    listOf(0, 1, 2, 3, 5, 10).forEach { count ->
                                                        FilterChip(
                                                            selected = secExtra == count,
                                                            onClick = {
                                                                extraBlankRowsBySection = extraBlankRowsBySection + (br.classId to count)
                                                            },
                                                            label = { Text("$count") }
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    }
                                    if (activeMode == "print") {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            FilterChip(
                                                selected = !separatePagePerSection,
                                                onClick = { separatePagePerSection = false },
                                                label = { Text("Auto-Fit (No N/A)") },
                                                modifier = Modifier.weight(1f)
                                            )
                                            FilterChip(
                                                selected = separatePagePerSection,
                                                onClick = { separatePagePerSection = true },
                                                label = { Text("Separate Page / Sec") },
                                                modifier = Modifier.weight(1f)
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        // Full / Max Marks Upline Setting
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Column(
                                modifier = Modifier.padding(12.dp),
                                verticalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                Text("Full / Max Marks Upline", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                    FilterChip(
                                        selected = maxMarksMode == "blank",
                                        onClick = { maxMarksMode = "blank" },
                                        label = { Text("Blank Upline (____)") },
                                        modifier = Modifier.weight(1f)
                                    )
                                    FilterChip(
                                        selected = maxMarksMode == "custom",
                                        onClick = { maxMarksMode = "custom" },
                                        label = { Text("Custom Full Marks") },
                                        modifier = Modifier.weight(1f)
                                    )
                                }
                                if (maxMarksMode == "custom" && selectedSubjects.isNotEmpty()) {
                                    Row(
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        OutlinedTextField(
                                            value = applyAllMaxText,
                                            onValueChange = { applyAllMaxText = it },
                                            label = { Text("Apply All") },
                                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                            singleLine = true,
                                            modifier = Modifier.weight(1f)
                                        )
                                        OutlinedButton(onClick = {
                                            val v = applyAllMaxText.toIntOrNull()?.coerceIn(1, 1000) ?: 100
                                            val next = customMaxByKey.toMutableMap()
                                            selectedSubjects.forEach { next[normSubKey(it)] = v.toString() }
                                            customMaxByKey = next
                                        }) {
                                            Text("Set All")
                                        }
                                    }
                                    selectedSubjects.forEach { sub ->
                                        val k = normSubKey(sub)
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.SpaceBetween
                                        ) {
                                            Text(sub, modifier = Modifier.weight(1f), color = SlateInk)
                                            OutlinedTextField(
                                                value = customMaxByKey[k] ?: "100",
                                                onValueChange = { txt ->
                                                    customMaxByKey = customMaxByKey + (k to txt)
                                                },
                                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                                singleLine = true,
                                                modifier = Modifier.width(96.dp)
                                            )
                                        }
                                    }
                                }
                            }
                        }

                        if (activeMode == "print") {
                            // Layout toggles
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, HairlineBorder),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Text("PDF Sheet Elements", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                            TextButton(onClick = {
                                                includeLogo = true
                                                includeAdmissionNo = true
                                                includeTotalColumn = true
                                                includeRemarksColumn = true
                                                includeSubjectBreakdown = true
                                                includeDate = true
                                                includePageNumbers = true
                                                includeNote = true
                                                includeInvigilatorSignature = true
                                                includePrincipalSignature = true
                                            }) { Text("All On") }
                                            TextButton(onClick = {
                                                includeLogo = false
                                                includeAdmissionNo = false
                                                includeTotalColumn = false
                                                includeRemarksColumn = false
                                                includeSubjectBreakdown = false
                                                includeDate = false
                                                includePageNumbers = false
                                                includeNote = false
                                                includeInvigilatorSignature = false
                                                includePrincipalSignature = false
                                            }) { Text("Table Only") }
                                        }
                                    }

                                    // Institute Logo selection row
                                    Row(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .background(WarmParchment, RoundedCornerShape(10.dp))
                                            .padding(horizontal = 10.dp, vertical = 6.dp),
                                        horizontalArrangement = Arrangement.SpaceBetween,
                                        verticalAlignment = Alignment.CenterVertically
                                    ) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Text("Institute Logo", fontWeight = FontWeight.Medium, color = SlateInk)
                                            Text(
                                                when {
                                                    customLogoDataUrl != null -> "Custom logo selected"
                                                    bundle.institute.logoUrl.isNotBlank() -> "Using saved institute logo"
                                                    else -> "Uses institute initials badge"
                                                },
                                                style = MaterialTheme.typography.labelSmall,
                                                color = SlateMuted
                                            )
                                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                TextButton(onClick = { logoPickerLauncher.launch("image/*") }) {
                                                    Text(if (customLogoDataUrl != null || bundle.institute.logoUrl.isNotBlank()) "Change Logo" else "Select Logo")
                                                }
                                                if (customLogoDataUrl != null) {
                                                    TextButton(onClick = { customLogoDataUrl = null }) {
                                                        Text("Use Saved")
                                                    }
                                                }
                                            }
                                        }
                                        Switch(checked = includeLogo, onCheckedChange = { includeLogo = it })
                                    }

                                    // PDF Font Size Adjuster
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .background(WarmParchment, RoundedCornerShape(10.dp))
                                            .padding(horizontal = 10.dp, vertical = 8.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text("PDF Font Size", fontWeight = FontWeight.Medium, color = SlateInk)
                                            Text(
                                                "${if (sheetFontSize % 1f == 0f) sheetFontSize.toInt() else sheetFontSize} pt",
                                                style = MaterialTheme.typography.labelMedium,
                                                fontWeight = FontWeight.Bold,
                                                color = ForestGreen
                                            )
                                        }
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                                        ) {
                                            OutlinedButton(
                                                enabled = sheetFontSize > 6f,
                                                onClick = { sheetFontSize = (((sheetFontSize - 0.5f).coerceIn(6f, 13f) * 2f) + 0.5f).toInt() / 2f },
                                                contentPadding = PaddingValues(0.dp),
                                                modifier = Modifier.size(34.dp)
                                            ) { Text("−", fontWeight = FontWeight.Bold) }
                                            Slider(
                                                value = sheetFontSize,
                                                onValueChange = { raw ->
                                                    sheetFontSize = (((raw.coerceIn(6f, 13f) * 2f) + 0.5f).toInt() / 2f)
                                                },
                                                valueRange = 6f..13f,
                                                steps = 13,
                                                modifier = Modifier.weight(1f)
                                            )
                                            OutlinedButton(
                                                enabled = sheetFontSize < 13f,
                                                onClick = { sheetFontSize = (((sheetFontSize + 0.5f).coerceIn(6f, 13f) * 2f) + 0.5f).toInt() / 2f },
                                                contentPadding = PaddingValues(0.dp),
                                                modifier = Modifier.size(34.dp)
                                            ) { Text("+", fontWeight = FontWeight.Bold) }
                                        }
                                        Row(
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .horizontalScroll(rememberScrollState()),
                                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            listOf("Compact" to 7f, "Normal" to 8.5f, "Large" to 10f, "XL" to 11.5f).forEach { (lbl, sz) ->
                                                FilterChip(
                                                    selected = sheetFontSize == sz,
                                                    onClick = { sheetFontSize = sz },
                                                    label = { Text(lbl) }
                                                )
                                            }
                                            if (sheetFontSize != 8.5f) {
                                                TextButton(onClick = { sheetFontSize = 8.5f }) {
                                                    Text("Reset")
                                                }
                                            }
                                        }
                                    }

                                    listOf(
                                        Triple("Admission No Column", includeAdmissionNo) { v: Boolean -> includeAdmissionNo = v },
                                        Triple("Include Total Column", includeTotalColumn) { v: Boolean -> includeTotalColumn = v },
                                        Triple("Include Remarks Column", includeRemarksColumn) { v: Boolean -> includeRemarksColumn = v },
                                        Triple("Subject Breakdown by Section", includeSubjectBreakdown) { v: Boolean -> includeSubjectBreakdown = v },
                                        Triple("Show Date", includeDate) { v: Boolean -> includeDate = v },
                                        Triple("Show Page Numbers", includePageNumbers) { v: Boolean -> includePageNumbers = v },
                                        Triple("Instructions Note", includeNote) { v: Boolean -> includeNote = v },
                                        Triple("Subject / Invigilating Teacher", includeInvigilatorSignature) { v: Boolean -> includeInvigilatorSignature = v },
                                        Triple("Principal / Exam Controller", includePrincipalSignature) { v: Boolean -> includePrincipalSignature = v }
                                    ).forEach { (label, checked, onChange) ->
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Text(label, color = SlateInk, modifier = Modifier.weight(1f))
                                            Switch(checked = checked, onCheckedChange = onChange)
                                        }
                                    }
                                    if (scopedSections.size > 1) {
                                        val perSecValues = scopedSections.map {
                                            (extraBlankRowsBySection[it.id] ?: extraBlankRows).coerceIn(0, 15)
                                        }
                                        val allSameCount = perSecValues.distinct().singleOrNull()
                                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                horizontalArrangement = Arrangement.SpaceBetween,
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                Text(
                                                    "Extra Blank Rows (For All Sections):",
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = SlateMuted
                                                )
                                                if (allSameCount == null) {
                                                    Text(
                                                        "Custom per section",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = ForestGreen,
                                                        fontWeight = FontWeight.SemiBold
                                                    )
                                                }
                                            }
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .horizontalScroll(rememberScrollState()),
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                listOf(0, 1, 2, 3, 5, 10).forEach { count ->
                                                    FilterChip(
                                                        selected = allSameCount == count,
                                                        onClick = {
                                                            extraBlankRows = count
                                                            extraBlankRowsBySection = scopedSections.associate { it.id to count }
                                                        },
                                                        label = { Text("$count") }
                                                    )
                                                }
                                            }
                                        }
                                    } else {
                                        val singleSec = scopedSections.firstOrNull()
                                        val singleCount = (singleSec?.let { extraBlankRowsBySection[it.id] } ?: extraBlankRows).coerceIn(0, 15)
                                        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                            Text("Extra Blank Rows:", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                            Row(
                                                modifier = Modifier
                                                    .fillMaxWidth()
                                                    .horizontalScroll(rememberScrollState()),
                                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                                verticalAlignment = Alignment.CenterVertically
                                            ) {
                                                listOf(0, 1, 2, 3, 5, 10).forEach { count ->
                                                    FilterChip(
                                                        selected = singleCount == count,
                                                        onClick = {
                                                            extraBlankRows = count
                                                            if (singleSec != null) {
                                                                extraBlankRowsBySection = extraBlankRowsBySection + (singleSec.id to count)
                                                            }
                                                        },
                                                        label = { Text("$count") }
                                                    )
                                                }
                                            }
                                        }
                                    }
                                }
                            }

                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(8.dp)
                            ) {
                                OutlinedButton(
                                    enabled = selectedSubjects.isNotEmpty(),
                                    onClick = { exportPdf("standard") },
                                    modifier = Modifier.weight(1f).height(48.dp)
                                ) {
                                    Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(6.dp))
                                    Text("Simple PDF")
                                }
                                Button(
                                    enabled = selectedSubjects.isNotEmpty(),
                                    onClick = { exportPdf("pro") },
                                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                    modifier = Modifier.weight(1f).height(48.dp)
                                ) {
                                    Icon(Icons.Default.Print, contentDescription = null, modifier = Modifier.size(18.dp), tint = WarmCream)
                                    Spacer(Modifier.width(6.dp))
                                    Text("Pro PDF", color = WarmCream)
                                }
                            }
                        } else {
                            // AI SCAN & AUTO-FILL PANEL
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, ForestGreen.copy(alpha = 0.35f)),
                                shape = RoundedCornerShape(14.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(12.dp),
                                    verticalArrangement = Arrangement.spacedBy(10.dp)
                                ) {
                                    Text(
                                        "AI Handwritten Marks Detector",
                                        fontWeight = FontWeight.SemiBold,
                                        color = ForestGreen
                                    )
                                    Text(
                                        "Take a photo or upload a filled mark sheet. AI reads the full-marks upline and each student's handwritten marks for you to review before saving.",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = SlateMuted
                                    )
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                                    ) {
                                        Button(
                                            enabled = !isScanning && selectedSubjects.isNotEmpty(),
                                            onClick = { cameraLauncher.launch(null) },
                                            colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            Icon(Icons.Default.CameraAlt, contentDescription = null, modifier = Modifier.size(16.dp), tint = WarmCream)
                                            Spacer(Modifier.width(6.dp))
                                            Text("Camera", color = WarmCream)
                                        }
                                        OutlinedButton(
                                            enabled = !isScanning && selectedSubjects.isNotEmpty(),
                                            onClick = { galleryLauncher.launch("image/*") },
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            Icon(Icons.Default.PhotoLibrary, contentDescription = null, modifier = Modifier.size(16.dp))
                                            Spacer(Modifier.width(6.dp))
                                            Text("Gallery")
                                        }
                                    }

                                    val bmp = previewBitmap
                                    if (bmp != null) {
                                        Image(
                                            bitmap = bmp.asImageBitmap(),
                                            contentDescription = "Uploaded mark sheet",
                                            contentScale = ContentScale.Crop,
                                            modifier = Modifier
                                                .fillMaxWidth()
                                                .height(150.dp)
                                                .clip(RoundedCornerShape(10.dp))
                                        )
                                        val b64 = scannedImageBase64
                                        if (!isScanning && b64 != null) {
                                            TextButton(onClick = { runAiDetection(b64) }) {
                                                Icon(Icons.Default.AutoAwesome, contentDescription = null, modifier = Modifier.size(16.dp))
                                                Spacer(Modifier.width(4.dp))
                                                Text("Re-scan This Photo")
                                            }
                                        }
                                    }

                                    if (isScanning) {
                                        Row(
                                            verticalAlignment = Alignment.CenterVertically,
                                            horizontalArrangement = Arrangement.spacedBy(10.dp)
                                        ) {
                                            CircularProgressIndicator(modifier = Modifier.size(20.dp), strokeWidth = 2.dp, color = ForestGreen)
                                            Text("Reading handwritten marks...", color = SlateInk)
                                        }
                                    }

                                    scanError?.let { msg ->
                                        Card(
                                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text(
                                                msg,
                                                color = MaterialTheme.colorScheme.onErrorContainer,
                                                style = MaterialTheme.typography.bodySmall,
                                                modifier = Modifier.padding(10.dp)
                                            )
                                        }
                                    }
                                }
                            }

                            if (hasScanResult) {
                                // Summary stats
                                val (validCount, absentCount, reviewCount) = reviewStats
                                Card(
                                    colors = CardDefaults.cardColors(containerColor = WarmParchment),
                                    border = BorderStroke(1.dp, HairlineBorder),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween
                                        ) {
                                            Text("Valid: $validCount", fontWeight = FontWeight.Bold, color = ForestGreen)
                                            Text("Absent: $absentCount", fontWeight = FontWeight.SemiBold, color = SlateMuted)
                                            Text(
                                                "Review: $reviewCount",
                                                fontWeight = FontWeight.Bold,
                                                color = if (reviewCount > 0) Color(0xFFB45309) else ForestGreen
                                            )
                                        }
                                        if (scannerNotes.isNotEmpty()) {
                                            scannerNotes.forEach { note ->
                                                Text("• $note", style = MaterialTheme.typography.labelSmall, color = SlateMuted)
                                            }
                                        }
                                    }
                                }

                                // Editable Detected Max Marks Upline
                                Card(
                                    colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                    border = BorderStroke(1.dp, HairlineBorder),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Column(
                                        modifier = Modifier.padding(12.dp),
                                        verticalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Text("Detected Full Marks (Editable)", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        selectedSubjects.forEach { sub ->
                                            val k = normSubKey(sub)
                                            Row(
                                                modifier = Modifier.fillMaxWidth(),
                                                verticalAlignment = Alignment.CenterVertically,
                                                horizontalArrangement = Arrangement.SpaceBetween
                                            ) {
                                                Text(sub, modifier = Modifier.weight(1f), color = SlateInk)
                                                OutlinedTextField(
                                                    value = detectedMaxByKey[k] ?: "100",
                                                    onValueChange = { txt ->
                                                        detectedMaxByKey = detectedMaxByKey + (k to txt)
                                                    },
                                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                                    singleLine = true,
                                                    modifier = Modifier.width(88.dp)
                                                )
                                            }
                                        }
                                    }
                                }

                                // Per-student editable scores
                                reviewRows.forEachIndexed { rowIdx, row ->
                                    Card(
                                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                        border = BorderStroke(1.dp, HairlineBorder),
                                        shape = RoundedCornerShape(12.dp),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Column(
                                            modifier = Modifier.padding(12.dp),
                                            verticalArrangement = Arrangement.spacedBy(6.dp)
                                        ) {
                                            Text(
                                                "Roll ${row.student.rollNo} · ${row.student.fullName}${if (isFullClassMulti) " (${row.sectionLabel})" else ""}",
                                                fontWeight = FontWeight.SemiBold,
                                                color = SlateInk
                                            )
                                            selectedSubjects.forEach { sub ->
                                                val k = normSubKey(sub)
                                                val cell = row.cells[k] ?: return@forEach
                                                if (!cell.isApplicable) return@forEach
                                                val maxVal = detectedMaxByKey[k]?.toDoubleOrNull()?.takeIf { it > 0.0 } ?: 100.0
                                                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                                    Row(
                                                        modifier = Modifier.fillMaxWidth(),
                                                        verticalAlignment = Alignment.CenterVertically,
                                                        horizontalArrangement = Arrangement.SpaceBetween
                                                    ) {
                                                        Text(sub, modifier = Modifier.weight(1f), style = MaterialTheme.typography.bodySmall, color = SlateInk)
                                                        run {
                                                            FilterChip(
                                                                selected = cell.isAbsent,
                                                                onClick = {
                                                                    val updatedCell = cell.copy(
                                                                        isAbsent = !cell.isAbsent,
                                                                        scoreText = if (!cell.isAbsent) "" else cell.scoreText
                                                                    )
                                                                    reviewRows = reviewRows.toMutableList().also { list ->
                                                                        list[rowIdx] = row.copy(cells = row.cells + (k to updatedCell))
                                                                    }
                                                                },
                                                                label = { Text("AB") }
                                                            )
                                                            Spacer(Modifier.width(6.dp))
                                                            OutlinedTextField(
                                                                enabled = !cell.isAbsent,
                                                                value = cell.scoreText,
                                                                onValueChange = { txt ->
                                                                    val num = txt.trim().toDoubleOrNull()
                                                                    val nextWarn = when {
                                                                        txt.isBlank() -> null
                                                                        num == null -> "Invalid number"
                                                                        num < 0.0 || num > maxVal -> "Exceeds max ${formatScoreCleanUi(maxVal)}"
                                                                        else -> null
                                                                    }
                                                                    val updatedCell = cell.copy(scoreText = txt, warning = nextWarn)
                                                                    reviewRows = reviewRows.toMutableList().also { list ->
                                                                        list[rowIdx] = row.copy(cells = row.cells + (k to updatedCell))
                                                                    }
                                                                },
                                                                placeholder = { Text("—") },
                                                                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                                                singleLine = true,
                                                                modifier = Modifier.width(86.dp)
                                                            )
                                                        }
                                                    }
                                                    if (cell.isApplicable && !cell.warning.isNullOrBlank()) {
                                                        Row(
                                                            verticalAlignment = Alignment.CenterVertically,
                                                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                                                        ) {
                                                            Icon(
                                                                Icons.Default.Warning,
                                                                contentDescription = null,
                                                                tint = Color(0xFFB45309),
                                                                modifier = Modifier.size(13.dp)
                                                            )
                                                            Text(
                                                                cell.warning,
                                                                style = MaterialTheme.typography.labelSmall,
                                                                color = Color(0xFFB45309)
                                                            )
                                                        }
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }

                                if (unmatchedRows.isNotEmpty()) {
                                    Card(
                                        colors = CardDefaults.cardColors(containerColor = Color(0xFFFFFBEB)),
                                        border = BorderStroke(1.dp, Color(0xFFFCD34D)),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Column(
                                            modifier = Modifier.padding(10.dp),
                                            verticalArrangement = Arrangement.spacedBy(4.dp)
                                        ) {
                                            Text("Unmatched Rows (${unmatchedRows.size})", fontWeight = FontWeight.SemiBold, color = Color(0xFF92400E))
                                            unmatchedRows.forEach { ur ->
                                                Text(
                                                    "Roll ${ur.rollNo.ifBlank { "?" }} — ${ur.studentName.ifBlank { "Unnamed" }}",
                                                    style = MaterialTheme.typography.labelSmall,
                                                    color = Color(0xFF92400E)
                                                )
                                            }
                                        }
                                    }
                                }

                                Button(
                                    onClick = { saveReviewedMarks() },
                                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                    modifier = Modifier.fillMaxWidth().height(50.dp)
                                ) {
                                    Icon(Icons.Default.Save, contentDescription = null, tint = WarmCream, modifier = Modifier.size(18.dp))
                                    Spacer(Modifier.width(8.dp))
                                    Text("Save Detected Marks to Test", color = WarmCream, fontWeight = FontWeight.SemiBold)
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(16.dp))
                }
            }
        }
    }
}
