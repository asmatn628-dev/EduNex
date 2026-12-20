package edu.oakridge.campus.ui

import android.widget.Toast
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import edu.oakridge.campus.data.CampusRepository
import edu.oakridge.campus.model.*
import edu.oakridge.campus.ui.theme.*
import edu.oakridge.campus.util.PdfAndWhatsAppUtils
import kotlinx.coroutines.launch
import java.time.LocalDate

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CampusApp() {
    val context = LocalContext.current
    val repo = remember { CampusRepository(context) }
    val scope = rememberCoroutineScope()

    var institutes by remember { mutableStateOf<List<PublicInstitute>>(emptyList()) }
    var selectedInstId by remember { mutableStateOf("inst-oakridge") }
    var auth by remember { mutableStateOf<AuthResponse?>(null) }
    var bundle by remember { mutableStateOf<InstituteBundle?>(null) }
    var activeTab by remember { mutableIntStateOf(0) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    var pendingCount by remember { mutableIntStateOf(0) }

    LaunchedEffect(Unit) {
        runCatching { repo.fetchPublicInstitutes() }
            .onSuccess {
                institutes = it
                if (it.isNotEmpty()) selectedInstId = it.first().id
            }
    }

    if (auth == null) {
        Scaffold(
            topBar = {
                TopAppBar(
                    title = { Text("Oakridge Campus", fontWeight = FontWeight.SemiBold) },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = WarmCream)
                )
            },
            containerColor = WarmCream
        ) { padding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                Text(
                    "Multi-Institute School Portal",
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = SlateInk
                )
                Text(
                    "Select an institute and launch your role workspace. Attendance and grade edits work offline and auto-sync.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = SlateMuted
                )

                errorMsg?.let {
                    Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                }

                institutes.forEach { inst ->
                    Card(
                        onClick = { selectedInstId = inst.id },
                        colors = CardDefaults.cardColors(
                            containerColor = if (selectedInstId == inst.id) WarmParchment else MaterialTheme.colorScheme.surface
                        ),
                        border = BorderStroke(
                            1.dp,
                            if (selectedInstId == inst.id) ForestGreen else HairlineBorder
                        ),
                        shape = RoundedCornerShape(14.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Row(
                            modifier = Modifier.padding(14.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Column {
                                Text(inst.name, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                Text("${inst.academicYear} · ${inst.studentCount} students", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                            }
                            Text(inst.code, fontWeight = FontWeight.Bold, color = ForestGreen)
                        }
                    }
                }

                Spacer(Modifier.height(4.dp))
                Text("Select Portal Role", fontWeight = FontWeight.SemiBold, color = SlateInk)

                listOf(
                    "admin" to "Administrator Console",
                    "teacher" to "Teacher Dashboard & Alerts",
                    "parent" to "Parent Real-Time Portal",
                    "student" to "Student Grades & Homework"
                ).forEach { (role, label) ->
                    Button(
                        enabled = !loading,
                        onClick = {
                            loading = true
                            errorMsg = null
                            scope.launch {
                                runCatching {
                                    val res = repo.demoLogin(selectedInstId, role)
                                    val data = repo.fetchBundle(res.token, res.user.instituteId, res.user.id)
                                    res to data
                                }.onSuccess { (res, data) ->
                                    auth = res
                                    bundle = data
                                    pendingCount = repo.getPendingCount(res.user.instituteId, res.user.id)
                                }.onFailure { err ->
                                    errorMsg = err.message ?: "Unable to connect to server"
                                }
                                loading = false
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(50.dp)
                    ) {
                        Text(label, color = WarmCream, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
        return
    }

    val currentAuth = auth!!
    val currentBundle = bundle ?: return

    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(currentBundle.institute.name, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        Text(
                            "${currentAuth.user.role.uppercase()} · Offline Sync: $pendingCount queued",
                            style = MaterialTheme.typography.labelSmall,
                            color = SlateMuted
                        )
                    }
                },
                actions = {
                    IconButton(onClick = {
                        auth = null
                        bundle = null
                    }) {
                        Icon(Icons.Default.Logout, contentDescription = "Sign Out")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = WarmCream)
            )
        },
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                listOf(
                    Triple(0, "Overview", Icons.Default.Dashboard),
                    Triple(1, "Attendance", Icons.Default.CheckCircle),
                    Triple(2, "Grades", Icons.Default.MenuBook),
                    Triple(3, "Fees", Icons.Default.AccountBalanceWallet),
                    Triple(4, "Calendar", Icons.Default.CalendarMonth)
                ).forEach { (idx, label, icon) ->
                    NavigationBarItem(
                        selected = activeTab == idx,
                        onClick = { activeTab = idx },
                        icon = { Icon(icon, contentDescription = label) },
                        label = { Text(label) }
                    )
                }
            }
        },
        containerColor = WarmCream
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
            contentPadding = PaddingValues(vertical = 16.dp)
        ) {
            when (activeTab) {
                0 -> {
                    item {
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(16.dp)
                        ) {
                            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text("Welcome, ${currentAuth.user.displayName}", fontWeight = FontWeight.Bold, color = SlateInk)
                                Text(
                                    "Students: ${currentBundle.students.size} · Classes: ${currentBundle.classes.size} · Homework: ${currentBundle.homework.size}",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = SlateMuted
                                )
                            }
                        }
                    }
                    items(currentBundle.announcements) { ann ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Column(Modifier.padding(14.dp)) {
                                Text(ann.title, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                Spacer(Modifier.height(4.dp))
                                Text(ann.body, style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                            }
                        }
                    }
                }

                1 -> {
                    val today = LocalDate.now().toString()
                    items(currentBundle.students) { student ->
                        val canEdit = currentAuth.user.role == "admin" || currentAuth.user.role == "teacher"
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text("${student.fullName} (${student.admissionNo})", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    if (canEdit) {
                                        listOf("present", "late", "absent").forEach { status ->
                                            OutlinedButton(
                                                onClick = {
                                                    val mut = PendingSyncMutation(
                                                        mutationId = "and-${System.currentTimeMillis()}",
                                                        type = "UPSERT_ATTENDANCE",
                                                        payload = mapOf(
                                                            "studentId" to student.id,
                                                            "classId" to student.classId,
                                                            "date" to today,
                                                            "status" to status
                                                        ),
                                                        queuedAt = today
                                                    )
                                                    scope.launch {
                                                        val synced = repo.queueAndSync(
                                                            currentAuth.token,
                                                            currentAuth.user.instituteId,
                                                            currentAuth.user.id,
                                                            mut
                                                        )
                                                        if (synced != null) bundle = synced
                                                        pendingCount = repo.getPendingCount(
                                                            currentAuth.user.instituteId,
                                                            currentAuth.user.id
                                                        )
                                                        Toast.makeText(context, "Marked $status", Toast.LENGTH_SHORT).show()
                                                    }
                                                }
                                            ) {
                                                Text(status.replaceFirstChar { it.uppercase() })
                                            }
                                        }
                                        IconButton(onClick = {
                                            PdfAndWhatsAppUtils.openWhatsAppNotification(
                                                context,
                                                student.guardianPhone,
                                                "Attendance update from ${currentBundle.institute.name} for ${student.fullName}."
                                            )
                                        }) {
                                            Icon(Icons.Default.Message, contentDescription = "WhatsApp", tint = ForestGreen)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                2 -> {
                    item {
                        currentBundle.students.firstOrNull()?.let { stu ->
                            Button(
                                onClick = {
                                    val stuGrades = currentBundle.grades.filter { it.studentId == stu.id }
                                    val file = PdfAndWhatsAppUtils.exportReportCardPdf(
                                        context,
                                        currentBundle.institute,
                                        stu,
                                        stuGrades
                                    )
                                    Toast.makeText(context, "PDF saved: ${file.name}", Toast.LENGTH_LONG).show()
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("Export Report Card PDF (${stu.fullName})", color = WarmCream)
                            }
                        }
                    }
                    items(currentBundle.grades) { g ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(14.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column {
                                    Text("${g.subject} · ${g.assessmentName}", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                    Text(g.term, style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                }
                                Text("${g.percentage}% (${g.letterGrade})", fontWeight = FontWeight.Bold, color = ForestGreen)
                            }
                        }
                    }
                }

                3 -> {
                    items(currentBundle.fees) { inv ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(14.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column {
                                    Text(inv.title, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                    Text("Due ${inv.dueDate} · ${inv.status.uppercase()}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                }
                                Text("$${inv.amountPaid.toInt()} / $${inv.amountDue.toInt()}", fontWeight = FontWeight.Bold, color = ForestGreen)
                            }
                        }
                    }
                }

                else -> {
                    items(currentBundle.calendarEvents) { evt ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(14.dp),
                                horizontalArrangement = Arrangement.SpaceBetween
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text(evt.title, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                    Text("${evt.category} · ${evt.location ?: "Campus"}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                }
                                Text(evt.date, fontWeight = FontWeight.SemiBold, color = ForestGreen)
                            }
                        }
                    }
                }
            }
        }
    }
}
