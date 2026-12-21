package edu.oakridge.campus.ui

import android.widget.Toast
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.CubicBezierEasing
import androidx.compose.animation.core.MutableTransitionState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.Logout
import androidx.compose.material.icons.filled.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import edu.oakridge.campus.BuildConfig
import edu.oakridge.campus.data.CampusRepository
import edu.oakridge.campus.data.UnauthorizedException
import edu.oakridge.campus.model.*
import edu.oakridge.campus.ui.theme.*
import edu.oakridge.campus.util.PdfAndWhatsAppUtils
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalDate

private data class PendingConfirmation(
    val title: String,
    val message: String,
    val confirmLabel: String,
    val isDestructive: Boolean = false,
    val type: String,
    val payload: Map<String, Any?>,
    val notice: String
)

private val PopupEnterEasing = CubicBezierEasing(0.16f, 1f, 0.3f, 1f)
private val PopupExitEasing = CubicBezierEasing(0.4f, 0f, 1f, 1f)

@Composable
private fun EduNexPopupDialog(
    onDismissRequest: () -> Unit,
    dismissOnBackdrop: Boolean = true,
    title: @Composable () -> Unit,
    text: @Composable () -> Unit,
    confirmButton: @Composable () -> Unit,
    dismissButton: (@Composable () -> Unit)? = null
) {
    val visibleState = remember { MutableTransitionState(false).apply { targetState = true } }
    val scope = rememberCoroutineScope()
    val slideOffsetPx = with(LocalDensity.current) { 8.dp.roundToPx() }
    val exitOffsetPx = with(LocalDensity.current) { 6.dp.roundToPx() }
    var closing by remember { mutableStateOf(false) }

    fun dismissWithAnimation() {
        if (!dismissOnBackdrop || closing) return
        closing = true
        visibleState.targetState = false
        scope.launch {
            delay(150L)
            onDismissRequest()
        }
    }

    Dialog(
        onDismissRequest = { dismissWithAnimation() },
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
            dismissOnBackPress = dismissOnBackdrop,
            dismissOnClickOutside = false
        )
    ) {
        Box(
            modifier = Modifier.fillMaxSize(),
            contentAlignment = Alignment.Center
        ) {
            AnimatedVisibility(
                visibleState = visibleState,
                enter = fadeIn(animationSpec = tween(durationMillis = 180, easing = PopupEnterEasing)),
                exit = fadeOut(animationSpec = tween(durationMillis = 150, easing = PopupExitEasing))
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(Color(0xFF0F172A).copy(alpha = 0.45f))
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            enabled = dismissOnBackdrop
                        ) { dismissWithAnimation() }
                )
            }

            AnimatedVisibility(
                visibleState = visibleState,
                enter = fadeIn(animationSpec = tween(durationMillis = 200, easing = PopupEnterEasing)) +
                    scaleIn(
                        initialScale = 0.96f,
                        animationSpec = tween(durationMillis = 200, easing = PopupEnterEasing)
                    ) +
                    slideInVertically(
                        animationSpec = tween(durationMillis = 200, easing = PopupEnterEasing)
                    ) { slideOffsetPx },
                exit = fadeOut(animationSpec = tween(durationMillis = 150, easing = PopupExitEasing)) +
                    scaleOut(
                        targetScale = 0.97f,
                        animationSpec = tween(durationMillis = 150, easing = PopupExitEasing)
                    ) +
                    slideOutVertically(
                        animationSpec = tween(durationMillis = 150, easing = PopupExitEasing)
                    ) { exitOffsetPx }
            ) {
                Surface(
                    shape = RoundedCornerShape(20.dp),
                    color = WarmCream,
                    contentColor = SlateInk,
                    tonalElevation = 0.dp,
                    shadowElevation = 12.dp,
                    border = BorderStroke(1.dp, HairlineBorder),
                    modifier = Modifier
                        .padding(horizontal = 20.dp, vertical = 24.dp)
                        .fillMaxWidth()
                        .widthIn(max = 460.dp)
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null
                        ) {}
                ) {
                    Column(
                        modifier = Modifier.padding(22.dp),
                        verticalArrangement = Arrangement.spacedBy(14.dp)
                    ) {
                        ProvideTextStyle(
                            MaterialTheme.typography.titleLarge.copy(
                                fontWeight = FontWeight.SemiBold,
                                color = SlateInk
                            )
                        ) {
                            title()
                        }
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f, fill = false)
                        ) {
                            ProvideTextStyle(
                                MaterialTheme.typography.bodyMedium.copy(color = SlateInk)
                            ) {
                                text()
                            }
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.End),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            dismissButton?.invoke()
                            confirmButton()
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CampusApp() {
    val context = LocalContext.current
    val repo = remember { CampusRepository(context) }
    val scope = rememberCoroutineScope()

    val initialAuth = remember { repo.loadSession() }
    val initialBundle = remember {
        initialAuth?.let { repo.loadCachedBundle(it.user.instituteId, it.user.id) }
    }

    var auth by remember { mutableStateOf(initialAuth) }
    var bundle by remember { mutableStateOf(initialBundle) }
    var activeTab by remember { mutableIntStateOf(repo.loadSavedTab()) }
    var pendingCount by remember {
        mutableIntStateOf(
            initialAuth?.let { repo.getPendingCount(it.user.instituteId, it.user.id) } ?: 0
        )
    }

    var errorMsg by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }

    // Connection Endpoint Settings Modal
    var showEndpointDialog by remember { mutableStateOf(false) }
    var endpointDraft by remember { mutableStateOf(repo.getApiBaseUrl()) }

    // Password change state
    var showPasswordDialog by remember { mutableStateOf(false) }
    var currentPwDraft by remember { mutableStateOf("") }
    var newPwDraft by remember { mutableStateOf("") }
    var confirmPwDraft by remember { mutableStateOf("") }

    // Multi-campus login selection
    var pendingSelection by remember { mutableStateOf<LoginOutcome.RequiresInstituteSelection?>(null) }

    // Global Save / Delete confirmation dialog
    var pendingConfirm by remember { mutableStateOf<PendingConfirmation?>(null) }

    fun handleUnauthorized() {
        repo.clearSession()
        auth = null
        bundle = null
        pendingCount = 0
        Toast.makeText(context, "Session expired. Please sign in again.", Toast.LENGTH_LONG).show()
    }

    fun requestConfirmation(
        title: String,
        message: String,
        confirmLabel: String = "Confirm & Save",
        isDestructive: Boolean = false,
        type: String,
        payload: Map<String, Any?>,
        notice: String
    ) {
        pendingConfirm = PendingConfirmation(
            title = title,
            message = message,
            confirmLabel = confirmLabel,
            isDestructive = isDestructive,
            type = type,
            payload = payload,
            notice = notice
        )
    }

    fun commitConfirmedMutation(conf: PendingConfirmation) {
        val currentAuth = auth ?: return
        val currentBundle = bundle ?: return
        val mut = PendingSyncMutation(
            mutationId = "and-${System.currentTimeMillis()}-${(100..999).random()}",
            type = conf.type,
            payload = conf.payload,
            queuedAt = java.time.Instant.now().toString()
        )
        scope.launch {
            runCatching {
                repo.queueAndSync(
                    token = currentAuth.token,
                    instituteId = currentAuth.user.instituteId,
                    userId = currentAuth.user.id,
                    mutation = mut,
                    currentBundle = currentBundle,
                    actorName = currentAuth.user.displayName
                )
            }.onSuccess { (nextBundle, nextPending) ->
                bundle = nextBundle
                pendingCount = nextPending
                Toast.makeText(context, conf.notice, Toast.LENGTH_SHORT).show()
            }.onFailure { err ->
                if (err is UnauthorizedException) {
                    handleUnauthorized()
                } else {
                    Toast.makeText(context, err.message ?: "Saved locally", Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    // Validate restored session + flush offline queue in background
    LaunchedEffect(Unit) {
        val restored = auth ?: return@LaunchedEffect
        runCatching {
            val refreshed = repo.refreshSessionMe(restored.token)
            if (refreshed != null) {
                auth = refreshed
            }
            val activeAuth = refreshed ?: restored
            val (synced, remaining) = repo.flushPending(
                activeAuth.token,
                activeAuth.user.instituteId,
                activeAuth.user.id
            )
            if (synced != null) bundle = synced
            pendingCount = remaining
        }.onFailure { err ->
            if (err is UnauthorizedException) {
                handleUnauthorized()
            }
        }
    }

    // Endpoint Config Dialog (available on both Login and Logged-in screens)
    if (showEndpointDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showEndpointDialog = false },
            title = { Text("Workspace Connection", fontWeight = FontWeight.SemiBold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        "Configure the EduNex web address used to sync campuses and records.",
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateMuted
                    )
                    OutlinedTextField(
                        value = endpointDraft,
                        onValueChange = { endpointDraft = it },
                        label = { Text("Workspace URL") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        OutlinedButton(onClick = { endpointDraft = BuildConfig.API_BASE_URL }) {
                            Text("Hosted App")
                        }
                        OutlinedButton(onClick = { endpointDraft = BuildConfig.DEV_API_BASE_URL }) {
                            Text("Dev Preview")
                        }
                        OutlinedButton(onClick = { endpointDraft = BuildConfig.LOCAL_API_BASE_URL }) {
                            Text("Emulator Local")
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        repo.setApiBaseUrl(endpointDraft)
                        showEndpointDialog = false
                        Toast.makeText(context, "Connection address saved.", Toast.LENGTH_SHORT).show()
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) {
                    Text("Save", color = WarmCream)
                }
            },
            dismissButton = {
                TextButton(onClick = { showEndpointDialog = false }) { Text("Cancel") }
            }
        )
    }

    // Confirm Save / Delete Dialog
    pendingConfirm?.let { conf ->
        EduNexPopupDialog(
            onDismissRequest = { pendingConfirm = null },
            title = { Text(conf.title, fontWeight = FontWeight.SemiBold) },
            text = { Text(conf.message, style = MaterialTheme.typography.bodyMedium) },
            confirmButton = {
                Button(
                    onClick = {
                        val action = conf
                        pendingConfirm = null
                        commitConfirmedMutation(action)
                    },
                    colors = ButtonDefaults.buttonColors(
                        containerColor = if (conf.isDestructive) MaterialTheme.colorScheme.error else ForestGreen
                    )
                ) {
                    Text(conf.confirmLabel, color = WarmCream)
                }
            },
            dismissButton = {
                TextButton(onClick = { pendingConfirm = null }) { Text("Cancel") }
            }
        )
    }

    // ==================== AUTH GATE SCREEN ====================
    if (auth == null) {
        var authMode by remember { mutableStateOf("login") } // "login" | "create"
        var selectedRole by remember { mutableStateOf("admin") }
        var identifier by remember { mutableStateOf("") }
        var password by remember { mutableStateOf("") }
        var showPw by remember { mutableStateOf(false) }
        var institutes by remember { mutableStateOf<List<PublicInstitute>>(emptyList()) }

        // Create Admin state
        var instType by remember { mutableStateOf("School") }
        var instName by remember { mutableStateOf("") }
        var instCode by remember { mutableStateOf("") }
        var adminName by remember { mutableStateOf("") }
        var adminTitle by remember { mutableStateOf("Principal") }
        var adminPhone by remember { mutableStateOf("") }
        var adminEmail by remember { mutableStateOf("") }
        var adminPassword by remember { mutableStateOf("") }
        var adminConfirmPw by remember { mutableStateOf("") }

        LaunchedEffect(showEndpointDialog) {
            runCatching { repo.fetchPublicInstitutes() }
                .onSuccess {
                    institutes = it
                }
        }

        pendingSelection?.let { sel ->
            EduNexPopupDialog(
                onDismissRequest = { pendingSelection = null },
                title = { Text("Choose Your Campus", fontWeight = FontWeight.SemiBold) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(
                            "Your account is linked to multiple institutions:",
                            style = MaterialTheme.typography.bodySmall,
                            color = SlateMuted
                        )
                        sel.institutes.forEach { choice ->
                            Card(
                                onClick = {
                                    loading = true
                                    scope.launch {
                                        runCatching {
                                            val res = repo.selectInstitute(sel.selectionToken, choice.instituteId)
                                            val data = repo.fetchBundle(res.token, res.user.instituteId, res.user.id)
                                            res to data
                                        }.onSuccess { (res, data) ->
                                            pendingSelection = null
                                            auth = res
                                            bundle = data
                                            pendingCount = repo.getPendingCount(res.user.instituteId, res.user.id)
                                        }.onFailure { err ->
                                            errorMsg = err.message ?: "Could not open workspace"
                                        }
                                        loading = false
                                    }
                                },
                                border = BorderStroke(1.dp, HairlineBorder),
                                colors = CardDefaults.cardColors(containerColor = WarmCream),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(Modifier.padding(12.dp)) {
                                    Text(choice.name, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                    Text(
                                        "${choice.instituteType} · ${choice.code} · ${choice.displayName}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = SlateMuted
                                    )
                                }
                            }
                        }
                    }
                },
                confirmButton = {},
                dismissButton = {
                    TextButton(onClick = { pendingSelection = null }) { Text("Back") }
                }
            )
        }

        Scaffold(
            topBar = {
                TopAppBar(
                    title = {
                        Column {
                            Text("EduNex", fontWeight = FontWeight.Bold)
                            Text(
                                "One Platform. Every Institution.",
                                style = MaterialTheme.typography.labelSmall,
                                color = SlateMuted
                            )
                        }
                    },
                    actions = {
                        IconButton(onClick = {
                            endpointDraft = repo.getApiBaseUrl()
                            showEndpointDialog = true
                        }) {
                            Icon(Icons.Default.Settings, contentDescription = "Connection Settings")
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = WarmCream)
                )
            },
            containerColor = WarmCream
        ) { padding ->
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    FilterChip(
                        selected = authMode == "login",
                        onClick = { authMode = "login"; errorMsg = null },
                        label = { Text("Portal Sign In") },
                        modifier = Modifier.weight(1f)
                    )
                    FilterChip(
                        selected = authMode == "create",
                        onClick = { authMode = "create"; errorMsg = null },
                        label = { Text("Create Admin Account") },
                        modifier = Modifier.weight(1f)
                    )
                }

                if (authMode == "login") {
                    Text("Select Portal Role", fontWeight = FontWeight.SemiBold, color = SlateInk)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        listOf(
                            "admin" to "Admin",
                            "teacher" to "Teacher",
                            "parent" to "Parent",
                            "student" to "Student"
                        ).forEach { (roleKey, label) ->
                            FilterChip(
                                selected = selectedRole == roleKey,
                                onClick = { selectedRole = roleKey; errorMsg = null },
                                label = { Text(label) }
                            )
                        }
                    }

                    val roleHint = when (selectedRole) {
                        "teacher" -> "First login temp password: NetPay + FirstName (e.g. 4500Elena)"
                        "parent" -> "First login temp password: Class + RollNo + ParentFirstName"
                        "student" -> "First login temp password: Class + RollNo + FirstName"
                        else -> "Sign in with your administrator phone number or email."
                    }
                    Text(roleHint, style = MaterialTheme.typography.bodySmall, color = SlateMuted)

                    OutlinedTextField(
                        value = identifier,
                        onValueChange = { identifier = it },
                        label = { Text(if (selectedRole == "admin") "Phone Number or Email" else "Registered Phone Number") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )

                    OutlinedTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = { Text("Password") },
                        singleLine = true,
                        visualTransformation = if (showPw) VisualTransformation.None else PasswordVisualTransformation(),
                        trailingIcon = {
                            IconButton(onClick = { showPw = !showPw }) {
                                Icon(
                                    if (showPw) Icons.Default.VisibilityOff else Icons.Default.Visibility,
                                    contentDescription = "Toggle password"
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    )

                    errorMsg?.let { msg ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                msg,
                                color = MaterialTheme.colorScheme.onErrorContainer,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }

                    Button(
                        enabled = !loading && identifier.isNotBlank() && password.isNotBlank(),
                        onClick = {
                            loading = true
                            errorMsg = null
                            scope.launch {
                                runCatching {
                                    when (val outcome = repo.loginWithPassword(identifier, password, selectedRole)) {
                                        is LoginOutcome.RequiresInstituteSelection -> {
                                            pendingSelection = outcome
                                            null
                                        }
                                        is LoginOutcome.Authenticated -> {
                                            val data = repo.fetchBundle(
                                                outcome.auth.token,
                                                outcome.auth.user.instituteId,
                                                outcome.auth.user.id
                                            )
                                            outcome.auth to data
                                        }
                                    }
                                }.onSuccess { pair ->
                                    if (pair != null) {
                                        auth = pair.first
                                        bundle = pair.second
                                        pendingCount = repo.getPendingCount(
                                            pair.first.user.instituteId,
                                            pair.first.user.id
                                        )
                                    }
                                }.onFailure { err ->
                                    errorMsg = err.message ?: "Unable to sign in"
                                }
                                loading = false
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(50.dp)
                    ) {
                        Text(
                            if (loading) "Signing In..." else "Sign In",
                            color = WarmCream,
                            fontWeight = FontWeight.SemiBold
                        )
                    }

                    if (institutes.isNotEmpty()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            "Active Institutions (${institutes.size})",
                            style = MaterialTheme.typography.labelMedium,
                            color = SlateMuted
                        )
                        institutes.take(4).forEach { inst ->
                            Card(
                                border = BorderStroke(1.dp, HairlineBorder),
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                shape = RoundedCornerShape(12.dp),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp).fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Column {
                                        Text(inst.name, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        Text("${inst.instituteType} · ${inst.studentCount} students", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                    }
                                    Text(inst.code, fontWeight = FontWeight.Bold, color = ForestGreen)
                                }
                            }
                        }
                    }
                } else {
                    Text(
                        "Register your School, Academy, College, or Coaching Center as Administrator.",
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateMuted
                    )
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        listOf("School", "Academy", "College", "Coaching Center").forEach { t ->
                            FilterChip(
                                selected = instType == t,
                                onClick = { instType = t },
                                label = { Text(t) }
                            )
                        }
                    }
                    OutlinedTextField(
                        value = instName,
                        onValueChange = { instName = it },
                        label = { Text("Institution Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = instCode,
                        onValueChange = { instCode = it.uppercase() },
                        label = { Text("Campus Code (Optional)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = adminName,
                        onValueChange = { adminName = it },
                        label = { Text("Administrator Full Name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = adminTitle,
                        onValueChange = { adminTitle = it },
                        label = { Text("Designation (e.g. Principal)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = adminPhone,
                        onValueChange = { adminPhone = it },
                        label = { Text("Admin Phone Number") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = adminEmail,
                        onValueChange = { adminEmail = it },
                        label = { Text("Admin Email") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = adminPassword,
                        onValueChange = { adminPassword = it },
                        label = { Text("Password (min 6 chars)") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = adminConfirmPw,
                        onValueChange = { adminConfirmPw = it },
                        label = { Text("Confirm Password") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth()
                    )

                    errorMsg?.let { msg ->
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer),
                            shape = RoundedCornerShape(12.dp),
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Text(
                                msg,
                                color = MaterialTheme.colorScheme.onErrorContainer,
                                style = MaterialTheme.typography.bodySmall,
                                modifier = Modifier.padding(12.dp)
                            )
                        }
                    }

                    Button(
                        enabled = !loading && instName.isNotBlank() && adminName.isNotBlank() &&
                            adminPhone.isNotBlank() && adminPassword.length >= 6,
                        onClick = {
                            if (adminPassword != adminConfirmPw) {
                                errorMsg = "Passwords do not match"
                                return@Button
                            }
                            loading = true
                            errorMsg = null
                            scope.launch {
                                runCatching {
                                    val res = repo.registerInstitute(
                                        instituteName = instName,
                                        instituteType = instType,
                                        instituteCode = instCode,
                                        adminName = adminName,
                                        adminTitle = adminTitle,
                                        phone = adminPhone,
                                        email = adminEmail,
                                        password = adminPassword
                                    )
                                    val data = repo.fetchBundle(res.token, res.user.instituteId, res.user.id)
                                    res to data
                                }.onSuccess { (res, data) ->
                                    auth = res
                                    bundle = data
                                    pendingCount = 0
                                }.onFailure { err ->
                                    errorMsg = err.message ?: "Unable to create workspace"
                                }
                                loading = false
                            }
                        },
                        colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth().height(50.dp)
                    ) {
                        Text(
                            if (loading) "Creating Workspace..." else "Create Admin & Launch",
                            color = WarmCream,
                            fontWeight = FontWeight.SemiBold
                        )
                    }
                }
            }
        }
        return
    }

    val currentAuth = auth!!

    // Mandatory password update dialog if mustChangePassword
    if (currentAuth.user.mustChangePassword || showPasswordDialog) {
        EduNexPopupDialog(
            dismissOnBackdrop = !currentAuth.user.mustChangePassword,
            onDismissRequest = {
                if (!currentAuth.user.mustChangePassword) showPasswordDialog = false
            },
            title = {
                Text(
                    if (currentAuth.user.mustChangePassword) "Set Your Personal Password" else "Change Password",
                    fontWeight = FontWeight.SemiBold
                )
            },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        if (currentAuth.user.mustChangePassword)
                            "Please retire your temporary password and choose a personal password (at least 6 characters)."
                        else
                            "Choose a new password for future sign-ins.",
                        style = MaterialTheme.typography.bodySmall,
                        color = SlateMuted
                    )
                    if (!currentAuth.user.mustChangePassword) {
                        OutlinedTextField(
                            value = currentPwDraft,
                            onValueChange = { currentPwDraft = it },
                            label = { Text("Current Password") },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            modifier = Modifier.fillMaxWidth()
                        )
                    }
                    OutlinedTextField(
                        value = newPwDraft,
                        onValueChange = { newPwDraft = it },
                        label = { Text("New Password") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = confirmPwDraft,
                        onValueChange = { confirmPwDraft = it },
                        label = { Text("Confirm Password") },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        modifier = Modifier.fillMaxWidth()
                    )
                }
            },
            confirmButton = {
                Button(
                    enabled = (currentAuth.user.mustChangePassword || currentPwDraft.isNotBlank()) &&
                        newPwDraft.length >= 6 &&
                        newPwDraft == confirmPwDraft,
                    onClick = {
                        scope.launch {
                            runCatching {
                                repo.changePassword(currentAuth.token, newPwDraft, currentPwDraft)
                            }.onSuccess { updatedUser ->
                                auth = currentAuth.copy(user = updatedUser)
                                currentPwDraft = ""
                                newPwDraft = ""
                                confirmPwDraft = ""
                                showPasswordDialog = false
                                Toast.makeText(context, "Password updated.", Toast.LENGTH_SHORT).show()
                            }.onFailure { err ->
                                if (err is UnauthorizedException) handleUnauthorized()
                                else Toast.makeText(context, err.message ?: "Update failed", Toast.LENGTH_SHORT).show()
                            }
                        }
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) {
                    Text("Update Password", color = WarmCream)
                }
            },
            dismissButton = {
                TextButton(
                    onClick = {
                        if (currentAuth.user.mustChangePassword) {
                            scope.launch {
                                repo.logout(currentAuth.token)
                                auth = null
                                bundle = null
                                pendingCount = 0
                            }
                        } else {
                            showPasswordDialog = false
                        }
                    }
                ) {
                    Text(if (currentAuth.user.mustChangePassword) "Sign Out" else "Cancel")
                }
            }
        )
    }

    val currentBundle = bundle ?: run {
        LaunchedEffect(currentAuth.token) {
            runCatching {
                repo.fetchBundle(currentAuth.token, currentAuth.user.instituteId, currentAuth.user.id)
            }.onSuccess {
                bundle = it
            }.onFailure { err ->
                if (err is UnauthorizedException) handleUnauthorized()
            }
        }
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                CircularProgressIndicator(color = ForestGreen)
                Text("Loading ${currentAuth.user.displayName} workspace...", color = SlateMuted)
                TextButton(onClick = {
                    scope.launch {
                        repo.logout(currentAuth.token)
                        auth = null
                        bundle = null
                        pendingCount = 0
                    }
                }) {
                    Text("Back to Sign In")
                }
            }
        }
        return
    }

    val role = currentAuth.user.role
    val isAdmin = role == "admin"
    val canTeachOrAdmin = role == "admin" || role == "teacher"

    // ==================== DIALOG STATES ACROSS MODULES ====================
    // 1. Class / Section modal
    var showClassDialog by remember { mutableStateOf(false) }
    var editingClassId by remember { mutableStateOf<String?>(null) }
    var clsGradeDraft by remember { mutableStateOf("") }
    var clsSectionDraft by remember { mutableStateOf("") }
    var clsRoomDraft by remember { mutableStateOf("") }

    // 2. Section Settings modal (adjust subjects per section)
    var settingsSection by remember { mutableStateOf<ClassSection?>(null) }
    var secRoomDraft by remember { mutableStateOf("") }
    var secTeacherIdDraft by remember { mutableStateOf("") }
    var secSubjectIdsDraft by remember { mutableStateOf<Set<String>>(emptySet()) }

    // 3. Subject modal
    var showSubjectDialog by remember { mutableStateOf(false) }
    var editingSubjectId by remember { mutableStateOf<String?>(null) }
    var subNameDraft by remember { mutableStateOf("") }
    var subCodeDraft by remember { mutableStateOf("") }
    var subGradeDraft by remember { mutableStateOf("") }
    var subCreditsDraft by remember { mutableStateOf("3") }
    var subPassDraft by remember { mutableStateOf("60") }
    var subTeacherIdsDraft by remember { mutableStateOf<Set<String>>(emptySet()) }
    var subClassIdsDraft by remember { mutableStateOf<Set<String>>(emptySet()) }

    // 4. Quick Assign Teachers modal
    var assignTeachersSub by remember { mutableStateOf<SubjectRecord?>(null) }
    var quickTeacherIds by remember { mutableStateOf<Set<String>>(emptySet()) }

    // 5. Student Add/Edit modal (dual Class + Section)
    var showStudentDialog by remember { mutableStateOf(false) }
    var editingStudentId by remember { mutableStateOf<String?>(null) }
    var stuNameDraft by remember { mutableStateOf("") }
    var stuGradeDraft by remember { mutableStateOf("") }
    var stuClassIdDraft by remember { mutableStateOf("") }
    var stuRollDraft by remember { mutableStateOf("01") }
    var stuPhoneDraft by remember { mutableStateOf("") }
    var stuGuardianNameDraft by remember { mutableStateOf("") }
    var stuGuardianPhoneDraft by remember { mutableStateOf("") }

    // 6. Teacher modal
    var showTeacherDialog by remember { mutableStateOf(false) }
    var editingTeacherId by remember { mutableStateOf<String?>(null) }
    var tchNameDraft by remember { mutableStateOf("") }
    var tchPhoneDraft by remember { mutableStateOf("") }
    var tchDeptDraft by remember { mutableStateOf("Academic Faculty") }
    var tchSalaryDraft by remember { mutableStateOf("4500") }

    // 7. Attendance Note modal
    var noteTargetStudent by remember { mutableStateOf<StudentRecord?>(null) }
    var attNoteDraft by remember { mutableStateOf("") }

    // 8. Grade Add/Edit modal
    var showGradeDialog by remember { mutableStateOf(false) }
    var editingGradeId by remember { mutableStateOf<String?>(null) }
    var grdStudentIdDraft by remember { mutableStateOf("") }
    var grdSubjectDraft by remember { mutableStateOf("") }
    var grdAssessDraft by remember { mutableStateOf("") }
    var grdScoreDraft by remember { mutableStateOf("85") }
    var grdMaxDraft by remember { mutableStateOf("100") }

    // 9. Homework Add modal
    var showHomeworkDialog by remember { mutableStateOf(false) }
    var hwClassIdDraft by remember { mutableStateOf("") }
    var hwSubjectDraft by remember { mutableStateOf("") }
    var hwTitleDraft by remember { mutableStateOf("") }
    var hwDueDraft by remember { mutableStateOf(LocalDate.now().plusDays(3).toString()) }

    // 10. Fee Invoice & Payment modals
    var showFeeDialog by remember { mutableStateOf(false) }
    var feeStudentIdDraft by remember { mutableStateOf("") }
    var feeTitleDraft by remember { mutableStateOf("Term Tuition Fee") }
    var feeAmountDraft by remember { mutableStateOf("500") }
    var payTargetInvoice by remember { mutableStateOf<FeeInvoice?>(null) }
    var payAmountDraft by remember { mutableStateOf("") }

    // 11. Calendar Event & Announcement modals
    var showEventDialog by remember { mutableStateOf(false) }
    var evtTitleDraft by remember { mutableStateOf("") }
    var evtDateDraft by remember { mutableStateOf(LocalDate.now().toString()) }
    var evtLocationDraft by remember { mutableStateOf("") }
    var showNoticeDialog by remember { mutableStateOf(false) }
    var noticeTitleDraft by remember { mutableStateOf("") }
    var noticeBodyDraft by remember { mutableStateOf("") }

    // Campus & Schedule tab drilldown state
    var campusSubTab by remember { mutableIntStateOf(0) } // 0: Classes, 1: Students, 2: Teachers
    var openedClassGrade by remember { mutableStateOf<String?>(null) }
    var classDetailSubTab by remember { mutableIntStateOf(0) } // 0: Sections, 1: Subjects
    var managingSectionId by remember { mutableStateOf<String?>(null) }
    var moreSubTab by remember { mutableIntStateOf(0) } // 0: Timetable, 1: Calendar, 2: Fees

    // --- Helper openers ---
    fun openStudentEditor(stu: StudentRecord? = null, presetClassId: String? = null) {
        if (stu != null) {
            val cls = currentBundle.classes.find { it.id == stu.classId }
            editingStudentId = stu.id
            stuNameDraft = stu.fullName
            stuGradeDraft = cls?.gradeLevel ?: currentBundle.classes.firstOrNull()?.gradeLevel.orEmpty()
            stuClassIdDraft = stu.classId
            stuRollDraft = stu.rollNo
            stuPhoneDraft = stu.phone
            stuGuardianNameDraft = stu.guardianName
            stuGuardianPhoneDraft = stu.guardianPhone
        } else {
            val targetCls = presetClassId?.let { id -> currentBundle.classes.find { it.id == id } }
                ?: currentBundle.classes.firstOrNull()
            editingStudentId = null
            stuNameDraft = ""
            stuGradeDraft = targetCls?.gradeLevel.orEmpty()
            stuClassIdDraft = targetCls?.id.orEmpty()
            stuRollDraft = (currentBundle.students.size + 1).toString().padStart(2, '0')
            stuPhoneDraft = ""
            stuGuardianNameDraft = ""
            stuGuardianPhoneDraft = ""
        }
        showStudentDialog = true
    }

    // ==================== FEATURE DIALOGS ====================
    if (showClassDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showClassDialog = false },
            title = { Text(if (editingClassId != null) "Edit Class & Section" else "Add Class & Section") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = clsGradeDraft,
                        onValueChange = { clsGradeDraft = it },
                        label = { Text("Class / Grade Level") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = clsSectionDraft,
                        onValueChange = { clsSectionDraft = it },
                        label = { Text("Section") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = clsRoomDraft,
                        onValueChange = { clsRoomDraft = it },
                        label = { Text("Room") },
                        singleLine = true
                    )
                }
            },
            confirmButton = {
                Button(
                    enabled = clsGradeDraft.isNotBlank() && clsSectionDraft.isNotBlank(),
                    onClick = {
                        val grade = clsGradeDraft.trim()
                        val sec = clsSectionDraft.trim()
                        val displayName = "$grade - Section $sec"
                        val payload = mutableMapOf<String, Any?>(
                            "gradeLevel" to grade,
                            "section" to sec,
                            "name" to displayName,
                            "room" to clsRoomDraft.trim()
                        )
                        if (editingClassId != null) payload["id"] = editingClassId
                        showClassDialog = false
                        requestConfirmation(
                            title = "Save Class & Section?",
                            message = "Save \"$displayName\"?",
                            type = "UPSERT_CLASS",
                            payload = payload,
                            notice = "Class saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showClassDialog = false }) { Text("Cancel") }
            }
        )
    }

    settingsSection?.let { sec ->
        val gradeKey = sec.gradeLevel.trim().lowercase()
        val candidateSubjects = currentBundle.subjects.filter { sub ->
            sub.status == "active" && (
                sub.gradeLevel.trim().lowercase() == gradeKey ||
                    sub.gradeLevel.isBlank() ||
                    sub.classIds.contains(sec.id)
                )
        }
        EduNexPopupDialog(
            onDismissRequest = { settingsSection = null },
            title = { Text("Section Settings · ${sec.name}") },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedTextField(
                        value = secRoomDraft,
                        onValueChange = { secRoomDraft = it },
                        label = { Text("Room") },
                        singleLine = true
                    )
                    Text("Active Subjects in Section (${secSubjectIdsDraft.size})", fontWeight = FontWeight.SemiBold)
                    if (candidateSubjects.isEmpty()) {
                        Text("No subjects added under ${sec.gradeLevel} yet.", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                    } else {
                        candidateSubjects.forEach { sub ->
                            val checked = secSubjectIdsDraft.contains(sub.id)
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clickable {
                                        secSubjectIdsDraft = if (checked) secSubjectIdsDraft - sub.id else secSubjectIdsDraft + sub.id
                                    }
                                    .padding(vertical = 4.dp)
                            ) {
                                Checkbox(
                                    checked = checked,
                                    onCheckedChange = {
                                        secSubjectIdsDraft = if (it) secSubjectIdsDraft + sub.id else secSubjectIdsDraft - sub.id
                                    }
                                )
                                Column {
                                    Text("${sub.name} (${sub.code})", fontWeight = FontWeight.Medium)
                                    val tNames = currentBundle.teachers.filter { sub.teacherIds.contains(it.id) }.joinToString { it.fullName }
                                    if (tNames.isNotBlank()) {
                                        Text(tNames, style = MaterialTheme.typography.labelSmall, color = SlateMuted)
                                    }
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val payload = mapOf<String, Any?>(
                            "id" to sec.id,
                            "gradeLevel" to sec.gradeLevel,
                            "section" to sec.section,
                            "name" to sec.name,
                            "room" to secRoomDraft.trim(),
                            "classTeacherId" to secTeacherIdDraft,
                            "linkSubjectIds" to secSubjectIdsDraft.toList(),
                            "syncLinkedSubjects" to true
                        )
                        settingsSection = null
                        requestConfirmation(
                            title = "Save Section Settings?",
                            message = "Save updated subjects and room for \"${sec.name}\"?",
                            type = "UPSERT_CLASS",
                            payload = payload,
                            notice = "Section settings saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { settingsSection = null }) { Text("Cancel") }
            }
        )
    }

    if (showSubjectDialog) {
        val gradeSections = if (subGradeDraft.isNotBlank()) {
            currentBundle.classes.filter { it.gradeLevel.equals(subGradeDraft.trim(), ignoreCase = true) }
        } else {
            currentBundle.classes
        }
        EduNexPopupDialog(
            onDismissRequest = { showSubjectDialog = false },
            title = { Text(if (editingSubjectId != null) "Edit Subject" else "Add Subject") },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedTextField(
                        value = subNameDraft,
                        onValueChange = { subNameDraft = it },
                        label = { Text("Subject Name") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = subCodeDraft,
                        onValueChange = { subCodeDraft = it.uppercase() },
                        label = { Text("Subject Code (Optional)") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = subGradeDraft,
                        onValueChange = { subGradeDraft = it },
                        label = { Text("Class / Grade Level") },
                        singleLine = true
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = subCreditsDraft,
                            onValueChange = { subCreditsDraft = it },
                            label = { Text("Credits") },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedTextField(
                            value = subPassDraft,
                            onValueChange = { subPassDraft = it },
                            label = { Text("Pass %") },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                    }
                    if (gradeSections.isNotEmpty()) {
                        Text("Assign to Sections", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
                        gradeSections.forEach { sec ->
                            val picked = subClassIdsDraft.contains(sec.id)
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth().clickable {
                                    subClassIdsDraft = if (picked) subClassIdsDraft - sec.id else subClassIdsDraft + sec.id
                                }
                            ) {
                                Checkbox(checked = picked, onCheckedChange = {
                                    subClassIdsDraft = if (it) subClassIdsDraft + sec.id else subClassIdsDraft - sec.id
                                })
                                Text(sec.name, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                    if (currentBundle.teachers.isNotEmpty()) {
                        Text("Assign Teachers", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.labelLarge)
                        currentBundle.teachers.forEach { tch ->
                            val picked = subTeacherIdsDraft.contains(tch.id)
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth().clickable {
                                    subTeacherIdsDraft = if (picked) subTeacherIdsDraft - tch.id else subTeacherIdsDraft + tch.id
                                }
                            ) {
                                Checkbox(checked = picked, onCheckedChange = {
                                    subTeacherIdsDraft = if (it) subTeacherIdsDraft + tch.id else subTeacherIdsDraft - tch.id
                                })
                                Text(tch.fullName, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = subNameDraft.isNotBlank(),
                    onClick = {
                        val payload = mutableMapOf<String, Any?>(
                            "name" to subNameDraft.trim(),
                            "code" to subCodeDraft.trim(),
                            "gradeLevel" to subGradeDraft.trim(),
                            "credits" to (subCreditsDraft.toDoubleOrNull() ?: 3.0),
                            "passingScore" to (subPassDraft.toDoubleOrNull() ?: 60.0),
                            "teacherIds" to subTeacherIdsDraft.toList(),
                            "classIds" to subClassIdsDraft.toList(),
                            "status" to "active"
                        )
                        if (editingSubjectId != null) payload["id"] = editingSubjectId
                        showSubjectDialog = false
                        requestConfirmation(
                            title = "Save Subject?",
                            message = "Save \"${subNameDraft.trim()}\" with teacher and section assignments?",
                            type = "UPSERT_SUBJECT",
                            payload = payload,
                            notice = "Subject saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showSubjectDialog = false }) { Text("Cancel") }
            }
        )
    }

    assignTeachersSub?.let { sub ->
        EduNexPopupDialog(
            onDismissRequest = { assignTeachersSub = null },
            title = { Text("Assign Teachers · ${sub.name}") },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (currentBundle.teachers.isEmpty()) {
                        Text("Add teachers first in Campus -> Teachers.", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                    } else {
                        currentBundle.teachers.forEach { tch ->
                            val picked = quickTeacherIds.contains(tch.id)
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                modifier = Modifier.fillMaxWidth().clickable {
                                    quickTeacherIds = if (picked) quickTeacherIds - tch.id else quickTeacherIds + tch.id
                                }
                            ) {
                                Checkbox(checked = picked, onCheckedChange = {
                                    quickTeacherIds = if (it) quickTeacherIds + tch.id else quickTeacherIds - tch.id
                                })
                                Column {
                                    Text(tch.fullName, fontWeight = FontWeight.Medium)
                                    Text(tch.department, style = MaterialTheme.typography.labelSmall, color = SlateMuted)
                                }
                            }
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    onClick = {
                        val payload = mapOf<String, Any?>(
                            "id" to sub.id,
                            "name" to sub.name,
                            "code" to sub.code,
                            "gradeLevel" to sub.gradeLevel,
                            "teacherIds" to quickTeacherIds.toList(),
                            "classIds" to sub.classIds
                        )
                        assignTeachersSub = null
                        requestConfirmation(
                            title = "Save Teacher Assignment?",
                            message = "Assign selected faculty teachers to \"${sub.name}\"?",
                            type = "UPSERT_SUBJECT",
                            payload = payload,
                            notice = "Teachers assigned."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { assignTeachersSub = null }) { Text("Cancel") }
            }
        )
    }

    if (showStudentDialog) {
        val gradeOptions = currentBundle.classes.map { it.gradeLevel.trim() }.filter { it.isNotEmpty() }.distinct().sorted()
        val sectionOptions = currentBundle.classes.filter {
            stuGradeDraft.isBlank() || it.gradeLevel.equals(stuGradeDraft.trim(), ignoreCase = true)
        }
        EduNexPopupDialog(
            onDismissRequest = { showStudentDialog = false },
            title = { Text(if (editingStudentId != null) "Edit Student" else "Add Student") },
            text = {
                Column(
                    modifier = Modifier.verticalScroll(rememberScrollState()),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    OutlinedTextField(
                        value = stuNameDraft,
                        onValueChange = { stuNameDraft = it },
                        label = { Text("Student Full Name") },
                        singleLine = true
                    )
                    Text("Class", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        gradeOptions.forEach { g ->
                            FilterChip(
                                selected = stuGradeDraft.equals(g, ignoreCase = true),
                                onClick = {
                                    stuGradeDraft = g
                                    val firstSec = currentBundle.classes.firstOrNull { it.gradeLevel.equals(g, ignoreCase = true) }
                                    if (firstSec != null) stuClassIdDraft = firstSec.id
                                },
                                label = { Text(g) }
                            )
                        }
                    }
                    Text("Section", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        sectionOptions.forEach { sec ->
                            FilterChip(
                                selected = stuClassIdDraft == sec.id,
                                onClick = { stuClassIdDraft = sec.id },
                                label = { Text("Sec ${sec.section}") }
                            )
                        }
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(
                            value = stuRollDraft,
                            onValueChange = { stuRollDraft = it },
                            label = { Text("Roll No") },
                            singleLine = true,
                            modifier = Modifier.weight(1f)
                        )
                        OutlinedTextField(
                            value = stuPhoneDraft,
                            onValueChange = { stuPhoneDraft = it },
                            label = { Text("Student Phone") },
                            singleLine = true,
                            modifier = Modifier.weight(1.6f)
                        )
                    }
                    OutlinedTextField(
                        value = stuGuardianNameDraft,
                        onValueChange = { stuGuardianNameDraft = it },
                        label = { Text("Guardian Name") },
                        singleLine = true
                    )
                    OutlinedTextField(
                        value = stuGuardianPhoneDraft,
                        onValueChange = { stuGuardianPhoneDraft = it },
                        label = { Text("Guardian Phone") },
                        singleLine = true
                    )
                }
            },
            confirmButton = {
                Button(
                    enabled = stuNameDraft.isNotBlank() && stuClassIdDraft.isNotBlank(),
                    onClick = {
                        val pickedCls = currentBundle.classes.find { it.id == stuClassIdDraft }
                        val payload = mutableMapOf<String, Any?>(
                            "fullName" to stuNameDraft.trim(),
                            "classId" to stuClassIdDraft,
                            "section" to (pickedCls?.section ?: "A"),
                            "rollNo" to stuRollDraft.trim().ifBlank { "01" },
                            "phone" to stuPhoneDraft.trim(),
                            "guardianName" to stuGuardianNameDraft.trim().ifBlank { "Parent" },
                            "guardianPhone" to stuGuardianPhoneDraft.trim(),
                            "status" to "active"
                        )
                        if (editingStudentId != null) payload["id"] = editingStudentId
                        showStudentDialog = false
                        requestConfirmation(
                            title = "Save Student Profile?",
                            message = "Save details for \"${stuNameDraft.trim()}\" in ${pickedCls?.name ?: "selected section"}?",
                            type = "UPSERT_STUDENT",
                            payload = payload,
                            notice = "Student saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showStudentDialog = false }) { Text("Cancel") }
            }
        )
    }

    if (showTeacherDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showTeacherDialog = false },
            title = { Text(if (editingTeacherId != null) "Edit Teacher" else "Add Teacher") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = tchNameDraft, onValueChange = { tchNameDraft = it }, label = { Text("Full Name") }, singleLine = true)
                    OutlinedTextField(value = tchPhoneDraft, onValueChange = { tchPhoneDraft = it }, label = { Text("Login Phone") }, singleLine = true)
                    OutlinedTextField(value = tchDeptDraft, onValueChange = { tchDeptDraft = it }, label = { Text("Department") }, singleLine = true)
                    OutlinedTextField(value = tchSalaryDraft, onValueChange = { tchSalaryDraft = it }, label = { Text("Base Salary ($)") }, singleLine = true)
                }
            },
            confirmButton = {
                Button(
                    enabled = tchNameDraft.isNotBlank() && tchPhoneDraft.isNotBlank(),
                    onClick = {
                        val payload = mutableMapOf<String, Any?>(
                            "fullName" to tchNameDraft.trim(),
                            "phone" to tchPhoneDraft.trim(),
                            "department" to tchDeptDraft.trim(),
                            "baseSalary" to (tchSalaryDraft.toDoubleOrNull() ?: 4500.0)
                        )
                        if (editingTeacherId != null) payload["id"] = editingTeacherId
                        showTeacherDialog = false
                        requestConfirmation(
                            title = "Save Teacher?",
                            message = "Save faculty profile for \"${tchNameDraft.trim()}\"?",
                            type = "UPSERT_TEACHER",
                            payload = payload,
                            notice = "Faculty saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showTeacherDialog = false }) { Text("Cancel") }
            }
        )
    }

    noteTargetStudent?.let { stu ->
        val today = LocalDate.now().toString()
        val existingAtt = currentBundle.attendance.find { it.studentId == stu.id && it.date == today }
        EduNexPopupDialog(
            onDismissRequest = { noteTargetStudent = null },
            title = { Text("Attendance Note · ${stu.fullName}") },
            text = {
                OutlinedTextField(
                    value = attNoteDraft,
                    onValueChange = { attNoteDraft = it },
                    label = { Text("Reason / Remark") },
                    modifier = Modifier.fillMaxWidth()
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        val payload = mapOf<String, Any?>(
                            "studentId" to stu.id,
                            "classId" to stu.classId,
                            "date" to today,
                            "status" to (existingAtt?.status ?: "present"),
                            "note" to attNoteDraft.trim()
                        )
                        noteTargetStudent = null
                        requestConfirmation(
                            title = "Save Attendance Note?",
                            message = "Save note for ${stu.fullName}?",
                            type = "UPSERT_ATTENDANCE",
                            payload = payload,
                            notice = "Note saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { noteTargetStudent = null }) { Text("Cancel") }
            }
        )
    }

    if (showGradeDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showGradeDialog = false },
            title = { Text(if (editingGradeId != null) "Edit Score" else "Record Score") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (editingGradeId == null && currentBundle.students.isNotEmpty()) {
                        Text("Student", style = MaterialTheme.typography.labelMedium, color = SlateMuted)
                        Row(
                            modifier = Modifier.horizontalScroll(rememberScrollState()),
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            currentBundle.students.forEach { s ->
                                FilterChip(
                                    selected = grdStudentIdDraft == s.id,
                                    onClick = { grdStudentIdDraft = s.id },
                                    label = { Text(s.fullName) }
                                )
                            }
                        }
                    }
                    OutlinedTextField(value = grdSubjectDraft, onValueChange = { grdSubjectDraft = it }, label = { Text("Subject") }, singleLine = true)
                    OutlinedTextField(value = grdAssessDraft, onValueChange = { grdAssessDraft = it }, label = { Text("Assessment Name") }, singleLine = true)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        OutlinedTextField(value = grdScoreDraft, onValueChange = { grdScoreDraft = it }, label = { Text("Score") }, singleLine = true, modifier = Modifier.weight(1f))
                        OutlinedTextField(value = grdMaxDraft, onValueChange = { grdMaxDraft = it }, label = { Text("Max") }, singleLine = true, modifier = Modifier.weight(1f))
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = grdStudentIdDraft.isNotBlank() && grdSubjectDraft.isNotBlank() && grdAssessDraft.isNotBlank(),
                    onClick = {
                        val stu = currentBundle.students.find { it.id == grdStudentIdDraft }
                        val payload = mutableMapOf<String, Any?>(
                            "studentId" to grdStudentIdDraft,
                            "classId" to (stu?.classId ?: ""),
                            "subject" to grdSubjectDraft.trim(),
                            "assessmentName" to grdAssessDraft.trim(),
                            "term" to "Term 1",
                            "score" to (grdScoreDraft.toDoubleOrNull() ?: 0.0),
                            "maxScore" to (grdMaxDraft.toDoubleOrNull() ?: 100.0)
                        )
                        if (editingGradeId != null) payload["id"] = editingGradeId
                        showGradeDialog = false
                        requestConfirmation(
                            title = "Save Grade?",
                            message = "Save score for ${stu?.fullName ?: "student"}?",
                            type = "UPSERT_GRADE",
                            payload = payload,
                            notice = "Grade saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showGradeDialog = false }) { Text("Cancel") }
            }
        )
    }

    if (showHomeworkDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showHomeworkDialog = false },
            title = { Text("Assign Homework") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        currentBundle.classes.forEach { cls ->
                            FilterChip(
                                selected = hwClassIdDraft == cls.id,
                                onClick = { hwClassIdDraft = cls.id },
                                label = { Text(cls.name) }
                            )
                        }
                    }
                    OutlinedTextField(value = hwSubjectDraft, onValueChange = { hwSubjectDraft = it }, label = { Text("Subject") }, singleLine = true)
                    OutlinedTextField(value = hwTitleDraft, onValueChange = { hwTitleDraft = it }, label = { Text("Assignment Title") }, singleLine = true)
                    OutlinedTextField(value = hwDueDraft, onValueChange = { hwDueDraft = it }, label = { Text("Due Date (YYYY-MM-DD)") }, singleLine = true)
                }
            },
            confirmButton = {
                Button(
                    enabled = hwClassIdDraft.isNotBlank() && hwSubjectDraft.isNotBlank() && hwTitleDraft.isNotBlank(),
                    onClick = {
                        val payload = mapOf<String, Any?>(
                            "classId" to hwClassIdDraft,
                            "subject" to hwSubjectDraft.trim(),
                            "title" to hwTitleDraft.trim(),
                            "dueDate" to hwDueDraft.trim()
                        )
                        showHomeworkDialog = false
                        requestConfirmation(
                            title = "Publish Homework?",
                            message = "Publish \"${hwTitleDraft.trim()}\"?",
                            type = "UPSERT_HOMEWORK",
                            payload = payload,
                            notice = "Homework published."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Publish", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showHomeworkDialog = false }) { Text("Cancel") }
            }
        )
    }

    if (showFeeDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showFeeDialog = false },
            title = { Text("Create Fee Invoice") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                    ) {
                        currentBundle.students.forEach { s ->
                            FilterChip(
                                selected = feeStudentIdDraft == s.id,
                                onClick = { feeStudentIdDraft = s.id },
                                label = { Text(s.fullName) }
                            )
                        }
                    }
                    OutlinedTextField(value = feeTitleDraft, onValueChange = { feeTitleDraft = it }, label = { Text("Invoice Title") }, singleLine = true)
                    OutlinedTextField(value = feeAmountDraft, onValueChange = { feeAmountDraft = it }, label = { Text("Amount Due ($)") }, singleLine = true)
                }
            },
            confirmButton = {
                Button(
                    enabled = feeStudentIdDraft.isNotBlank() && feeTitleDraft.isNotBlank(),
                    onClick = {
                        val payload = mapOf<String, Any?>(
                            "studentId" to feeStudentIdDraft,
                            "title" to feeTitleDraft.trim(),
                            "term" to "Term 1",
                            "amountDue" to (feeAmountDraft.toDoubleOrNull() ?: 500.0),
                            "amountPaid" to 0.0,
                            "dueDate" to LocalDate.now().plusDays(14).toString()
                        )
                        showFeeDialog = false
                        requestConfirmation(
                            title = "Create Fee Invoice?",
                            message = "Issue invoice \"${feeTitleDraft.trim()}\"?",
                            type = "UPSERT_FEE",
                            payload = payload,
                            notice = "Invoice saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showFeeDialog = false }) { Text("Cancel") }
            }
        )
    }

    payTargetInvoice?.let { inv ->
        EduNexPopupDialog(
            onDismissRequest = { payTargetInvoice = null },
            title = { Text("Record Payment · ${inv.title}") },
            text = {
                OutlinedTextField(
                    value = payAmountDraft,
                    onValueChange = { payAmountDraft = it },
                    label = { Text("Payment Amount ($)") },
                    singleLine = true
                )
            },
            confirmButton = {
                Button(
                    enabled = (payAmountDraft.toDoubleOrNull() ?: 0.0) > 0.0,
                    onClick = {
                        val amt = payAmountDraft.toDoubleOrNull() ?: 0.0
                        val payload = mapOf<String, Any?>(
                            "invoiceId" to inv.id,
                            "paymentAmount" to amt,
                            "paymentMethod" to "Cash"
                        )
                        payTargetInvoice = null
                        requestConfirmation(
                            title = "Record Payment?",
                            message = "Record payment of $$amt?",
                            type = "RECORD_FEE_PAYMENT",
                            payload = payload,
                            notice = "Payment recorded."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { payTargetInvoice = null }) { Text("Cancel") }
            }
        )
    }

    if (showEventDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showEventDialog = false },
            title = { Text("Add Calendar Event") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = evtTitleDraft, onValueChange = { evtTitleDraft = it }, label = { Text("Event Title") }, singleLine = true)
                    OutlinedTextField(value = evtDateDraft, onValueChange = { evtDateDraft = it }, label = { Text("Date (YYYY-MM-DD)") }, singleLine = true)
                    OutlinedTextField(value = evtLocationDraft, onValueChange = { evtLocationDraft = it }, label = { Text("Location") }, singleLine = true)
                }
            },
            confirmButton = {
                Button(
                    enabled = evtTitleDraft.isNotBlank() && evtDateDraft.isNotBlank(),
                    onClick = {
                        val payload = mapOf<String, Any?>(
                            "title" to evtTitleDraft.trim(),
                            "date" to evtDateDraft.trim(),
                            "category" to "academic",
                            "location" to evtLocationDraft.trim()
                        )
                        showEventDialog = false
                        requestConfirmation(
                            title = "Save Event?",
                            message = "Save calendar event \"${evtTitleDraft.trim()}\"?",
                            type = "UPSERT_CALENDAR_EVENT",
                            payload = payload,
                            notice = "Event saved."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Save", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showEventDialog = false }) { Text("Cancel") }
            }
        )
    }

    if (showNoticeDialog) {
        EduNexPopupDialog(
            onDismissRequest = { showNoticeDialog = false },
            title = { Text("Broadcast Notice") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = noticeTitleDraft, onValueChange = { noticeTitleDraft = it }, label = { Text("Title") }, singleLine = true)
                    OutlinedTextField(value = noticeBodyDraft, onValueChange = { noticeBodyDraft = it }, label = { Text("Message") })
                }
            },
            confirmButton = {
                Button(
                    enabled = noticeTitleDraft.isNotBlank() && noticeBodyDraft.isNotBlank(),
                    onClick = {
                        val payload = mapOf<String, Any?>(
                            "title" to noticeTitleDraft.trim(),
                            "body" to noticeBodyDraft.trim(),
                            "priority" to "normal",
                            "targetRole" to "all"
                        )
                        showNoticeDialog = false
                        requestConfirmation(
                            title = "Publish Announcement?",
                            message = "Broadcast notice \"${noticeTitleDraft.trim()}\"?",
                            type = "CREATE_ANNOUNCEMENT",
                            payload = payload,
                            notice = "Announcement sent."
                        )
                    },
                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                ) { Text("Publish", color = WarmCream) }
            },
            dismissButton = {
                TextButton(onClick = { showNoticeDialog = false }) { Text("Cancel") }
            }
        )
    }

    // ==================== MAIN WORKSPACE SCAFFOLD ====================
    Scaffold(
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(currentBundle.institute.name, fontWeight = FontWeight.SemiBold, maxLines = 1)
                        val roleTitle = role.replaceFirstChar { it.uppercase() }
                        Text(
                            if (pendingCount > 0) "EduNex · $roleTitle · $pendingCount queued" else "EduNex · $roleTitle",
                            style = MaterialTheme.typography.labelSmall,
                            color = SlateMuted
                        )
                    }
                },
                actions = {
                    IconButton(onClick = {
                        scope.launch {
                            runCatching {
                                repo.flushPending(currentAuth.token, currentAuth.user.instituteId, currentAuth.user.id)
                            }.onSuccess { (synced, remaining) ->
                                if (synced != null) bundle = synced
                                pendingCount = remaining
                                Toast.makeText(context, "Synced.", Toast.LENGTH_SHORT).show()
                            }.onFailure { err ->
                                if (err is UnauthorizedException) {
                                    handleUnauthorized()
                                } else {
                                    Toast.makeText(
                                        context,
                                        err.message ?: "Offline — changes stay queued safely.",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                }
                            }
                        }
                    }) {
                        Icon(Icons.Default.Sync, contentDescription = "Sync Now")
                    }
                    IconButton(onClick = {
                        currentPwDraft = ""
                        newPwDraft = ""
                        confirmPwDraft = ""
                        showPasswordDialog = true
                    }) {
                        Icon(Icons.Default.Key, contentDescription = "Change Password")
                    }
                    IconButton(onClick = {
                        scope.launch {
                            repo.logout(currentAuth.token)
                            auth = null
                            bundle = null
                            pendingCount = 0
                        }
                    }) {
                        Icon(Icons.AutoMirrored.Filled.Logout, contentDescription = "Sign Out")
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = WarmCream)
            )
        },
        bottomBar = {
            NavigationBar(containerColor = MaterialTheme.colorScheme.surface) {
                listOf(
                    Triple(0, "Overview", Icons.Default.Dashboard),
                    Triple(1, "Attend", Icons.Default.CheckCircle),
                    Triple(2, "Grades", Icons.Default.MenuBook),
                    Triple(3, "Schedule", Icons.Default.CalendarMonth),
                    Triple(4, "Campus", Icons.Default.School)
                ).forEach { (idx, label, icon) ->
                    NavigationBarItem(
                        selected = activeTab == idx,
                        onClick = {
                            activeTab = idx
                            repo.saveTab(idx)
                        },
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
                // TAB 0: OVERVIEW (Daily Quick Actions + Today's Schedule + Announcements)
                0 -> {
                    item {
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(16.dp)
                        ) {
                            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                                Text("Welcome, ${currentAuth.user.displayName}", fontWeight = FontWeight.Bold, color = SlateInk)
                                Text(
                                    "${currentBundle.classes.size} Sections · ${currentBundle.subjects.size} Subjects · ${currentBundle.students.size} Students · ${currentBundle.teachers.size} Faculty",
                                    style = MaterialTheme.typography.bodySmall,
                                    color = SlateMuted
                                )
                                Row(
                                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                                ) {
                                    Button(
                                        onClick = {
                                            activeTab = 1
                                            repo.saveTab(1)
                                        },
                                        colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                                    ) {
                                        Text(if (canTeachOrAdmin) "Daily Roll Call" else "Attendance", color = WarmCream)
                                    }
                                    OutlinedButton(onClick = {
                                        activeTab = 2
                                        repo.saveTab(2)
                                    }) {
                                        Text("Grades & HW")
                                    }
                                    OutlinedButton(onClick = {
                                        activeTab = 3
                                        moreSubTab = 0
                                        repo.saveTab(3)
                                    }) {
                                        Text("Timetable")
                                    }
                                    OutlinedButton(onClick = {
                                        activeTab = 3
                                        moreSubTab = 2
                                        repo.saveTab(3)
                                    }) {
                                        Text("Fees")
                                    }
                                    if (canTeachOrAdmin) {
                                        OutlinedButton(onClick = {
                                            noticeTitleDraft = ""
                                            noticeBodyDraft = ""
                                            showNoticeDialog = true
                                        }) {
                                            Text("Broadcast Notice")
                                        }
                                    }
                                    if (isAdmin) {
                                        OutlinedButton(onClick = {
                                            currentPwDraft = ""
                                            newPwDraft = ""
                                            confirmPwDraft = ""
                                            showPasswordDialog = true
                                        }) {
                                            Text("Edit Password")
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (currentBundle.timetable.isNotEmpty()) {
                        item {
                            Text(
                                "Today's Timetable",
                                fontWeight = FontWeight.SemiBold,
                                color = SlateInk,
                                modifier = Modifier.padding(top = 4.dp)
                            )
                        }
                        items(currentBundle.timetable.take(3)) { slot ->
                            val cls = currentBundle.classes.find { it.id == slot.classId }
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, HairlineBorder),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text("${slot.subject} · P${slot.periodNumber}", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        Text("${cls?.name ?: "Class"} · ${slot.dayOfWeek}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                    }
                                    Text("${slot.startTime}–${slot.endTime}", fontWeight = FontWeight.Medium, color = ForestGreen)
                                }
                            }
                        }
                    }

                    item {
                        Text(
                            "Campus Announcements",
                            fontWeight = FontWeight.SemiBold,
                            color = SlateInk,
                            modifier = Modifier.padding(top = 4.dp)
                        )
                    }
                    if (currentBundle.announcements.isEmpty()) {
                        item {
                            Text("No announcements published yet.", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                        }
                    } else {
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
                }

                // TAB 4: CAMPUS -> CLASSES, SECTIONS, SUBJECTS, STUDENTS & TEACHERS
                4 -> {
                    if (isAdmin) {
                        item {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilterChip(
                                    selected = campusSubTab == 0,
                                    onClick = { campusSubTab = 0 },
                                    label = { Text("Classes") }
                                )
                                FilterChip(
                                    selected = campusSubTab == 1,
                                    onClick = { campusSubTab = 1 },
                                    label = { Text("Students (${currentBundle.students.size})") }
                                )
                                FilterChip(
                                    selected = campusSubTab == 2,
                                    onClick = { campusSubTab = 2 },
                                    label = { Text("Teachers (${currentBundle.teachers.size})") }
                                )
                            }
                        }
                    }

                    if (campusSubTab == 0 || !isAdmin) {
                        val activeSec = managingSectionId?.let { id -> currentBundle.classes.find { it.id == id } }
                        val grouped = currentBundle.classes.groupBy { it.gradeLevel.trim().ifBlank { it.name } }

                        if (openedClassGrade == null) {
                            if (isAdmin) {
                                item {
                                    Button(
                                        onClick = {
                                            editingClassId = null
                                            clsGradeDraft = ""
                                            clsSectionDraft = ""
                                            clsRoomDraft = ""
                                            showClassDialog = true
                                        },
                                        colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Text("+ Add Class / Section", color = WarmCream)
                                    }
                                }
                            }
                            if (grouped.isEmpty()) {
                                item {
                                    Text("No classes added yet.", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                }
                            } else {
                                items(grouped.entries.toList()) { (grade, sections) ->
                                    val secIds = sections.map { it.id }.toSet()
                                    val stuCount = currentBundle.students.count { secIds.contains(it.classId) }
                                    val subCount = currentBundle.subjects.count {
                                        it.status == "active" && (it.gradeLevel.equals(grade, ignoreCase = true) || it.classIds.any { cid -> secIds.contains(cid) })
                                    }
                                    Card(
                                        onClick = {
                                            openedClassGrade = grade
                                            classDetailSubTab = 0
                                            managingSectionId = null
                                        },
                                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                        border = BorderStroke(1.dp, HairlineBorder),
                                        shape = RoundedCornerShape(14.dp),
                                        modifier = Modifier.fillMaxWidth()
                                    ) {
                                        Row(
                                            modifier = Modifier.padding(16.dp).fillMaxWidth(),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column {
                                                Text(grade, fontWeight = FontWeight.Bold, color = SlateInk)
                                                Text(
                                                    "${sections.size} sections · $stuCount students · $subCount subjects",
                                                    style = MaterialTheme.typography.bodySmall,
                                                    color = SlateMuted
                                                )
                                            }
                                            Icon(Icons.Default.ChevronRight, contentDescription = "Open", tint = ForestGreen)
                                        }
                                    }
                                }
                            }
                        } else if (activeSec != null) {
                            // LEVEL 3: MANAGE STUDENTS INSIDE SECTION
                            val sectionStudents = currentBundle.students.filter { it.classId == activeSec.id }
                            item {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconButton(onClick = { managingSectionId = null }) {
                                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                                    }
                                    Column(Modifier.weight(1f)) {
                                        Text("${activeSec.name} · Students", fontWeight = FontWeight.Bold, color = SlateInk)
                                        Text("${sectionStudents.size} enrolled", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                    }
                                    if (isAdmin) {
                                        Button(
                                            onClick = { openStudentEditor(null, activeSec.id) },
                                            colors = ButtonDefaults.buttonColors(containerColor = ForestGreen)
                                        ) {
                                            Text("+ Student", color = WarmCream)
                                        }
                                    }
                                }
                            }
                            if (sectionStudents.isEmpty()) {
                                item {
                                    Text("No students in this section yet.", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                }
                            } else {
                                items(sectionStudents) { stu ->
                                    Card(
                                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                        border = BorderStroke(1.dp, HairlineBorder),
                                        shape = RoundedCornerShape(14.dp)
                                    ) {
                                        Row(
                                            modifier = Modifier.fillMaxWidth().padding(14.dp),
                                            horizontalArrangement = Arrangement.SpaceBetween,
                                            verticalAlignment = Alignment.CenterVertically
                                        ) {
                                            Column(Modifier.weight(1f)) {
                                                Text("${stu.fullName} (Roll ${stu.rollNo})", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                                Text("Phone: ${stu.phone.ifBlank { stu.guardianPhone }}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                            }
                                            if (isAdmin) {
                                                Row {
                                                    IconButton(onClick = { openStudentEditor(stu) }) {
                                                        Icon(Icons.Default.Edit, contentDescription = "Edit student", tint = ForestGreen)
                                                    }
                                                    IconButton(onClick = {
                                                        requestConfirmation(
                                                            title = "Delete Student?",
                                                            message = "Remove \"${stu.fullName}\"?",
                                                            confirmLabel = "Delete",
                                                            isDestructive = true,
                                                            type = "DELETE_STUDENT",
                                                            payload = mapOf("id" to stu.id),
                                                            notice = "Student removed."
                                                        )
                                                    }) {
                                                        Icon(Icons.Default.Delete, contentDescription = "Delete", tint = MaterialTheme.colorScheme.error)
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        } else {
                            // LEVEL 2: OPENED CLASS -> SECTIONS & SUBJECTS
                            val grade = openedClassGrade!!
                            val classSections = grouped[grade] ?: emptyList()
                            val classSubjects = currentBundle.subjects.filter { sub ->
                                sub.gradeLevel.equals(grade, ignoreCase = true) ||
                                    sub.classIds.any { cid -> classSections.any { it.id == cid } }
                            }
                            item {
                                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        IconButton(onClick = { openedClassGrade = null }) {
                                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back")
                                        }
                                        Text(grade, fontWeight = FontWeight.Bold, style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        FilterChip(
                                            selected = classDetailSubTab == 0,
                                            onClick = { classDetailSubTab = 0 },
                                            label = { Text("Sections (${classSections.size})") }
                                        )
                                        FilterChip(
                                            selected = classDetailSubTab == 1,
                                            onClick = { classDetailSubTab = 1 },
                                            label = { Text("Subjects (${classSubjects.size})") }
                                        )
                                    }
                                }
                            }

                            if (classDetailSubTab == 0) {
                                if (isAdmin) {
                                    item {
                                        Button(
                                            onClick = {
                                                editingClassId = null
                                                clsGradeDraft = grade
                                                clsSectionDraft = ""
                                                clsRoomDraft = ""
                                                showClassDialog = true
                                            },
                                            colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text("+ Add Section to $grade", color = WarmCream)
                                        }
                                    }
                                }
                                items(classSections) { sec ->
                                    val stuCount = currentBundle.students.count { it.classId == sec.id }
                                    val activeSubs = currentBundle.subjects.filter { it.status == "active" && it.classIds.contains(sec.id) }
                                    Card(
                                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                        border = BorderStroke(1.dp, HairlineBorder),
                                        shape = RoundedCornerShape(14.dp)
                                    ) {
                                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                                Column(Modifier.weight(1f)) {
                                                    Text(sec.name, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                                    Text("Room ${sec.room.ifBlank { "—" }} · $stuCount students · ${activeSubs.size} subjects", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                                }
                                                if (isAdmin) {
                                                    IconButton(onClick = {
                                                        editingClassId = sec.id
                                                        clsGradeDraft = sec.gradeLevel
                                                        clsSectionDraft = sec.section
                                                        clsRoomDraft = sec.room
                                                        showClassDialog = true
                                                    }) {
                                                        Icon(Icons.Default.Edit, contentDescription = "Edit section", tint = ForestGreen)
                                                    }
                                                }
                                            }
                                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                Button(
                                                    onClick = { managingSectionId = sec.id },
                                                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                                    modifier = Modifier.weight(1f)
                                                ) {
                                                    Text("Students", color = WarmCream)
                                                }
                                                if (isAdmin) {
                                                    OutlinedButton(
                                                        onClick = {
                                                            settingsSection = sec
                                                            secRoomDraft = sec.room
                                                            secTeacherIdDraft = sec.classTeacherId
                                                            secSubjectIdsDraft = activeSubs.map { it.id }.toSet()
                                                        },
                                                        modifier = Modifier.weight(1f)
                                                    ) {
                                                        Text("Settings")
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            } else {
                                // SUBJECTS IN THIS CLASS
                                if (isAdmin) {
                                    item {
                                        Button(
                                            onClick = {
                                                editingSubjectId = null
                                                subNameDraft = ""
                                                subCodeDraft = ""
                                                subGradeDraft = grade
                                                subCreditsDraft = "3"
                                                subPassDraft = "60"
                                                subTeacherIdsDraft = emptySet()
                                                subClassIdsDraft = classSections.map { it.id }.toSet()
                                                showSubjectDialog = true
                                            },
                                            colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                            modifier = Modifier.fillMaxWidth()
                                        ) {
                                            Text("+ Add Subject to $grade", color = WarmCream)
                                        }
                                    }
                                }
                                items(classSubjects) { sub ->
                                    val tNames = currentBundle.teachers.filter { sub.teacherIds.contains(it.id) }.joinToString { it.fullName }
                                    Card(
                                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                        border = BorderStroke(1.dp, HairlineBorder),
                                        shape = RoundedCornerShape(14.dp)
                                    ) {
                                        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                            Text("${sub.name} (${sub.code})", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                            Text(
                                                "Teachers: ${tNames.ifBlank { "Unassigned" }}",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = SlateMuted
                                            )
                                            if (isAdmin) {
                                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                                    OutlinedButton(onClick = {
                                                        assignTeachersSub = sub
                                                        quickTeacherIds = sub.teacherIds.toSet()
                                                    }) {
                                                        Text("Assign Teachers")
                                                    }
                                                    OutlinedButton(onClick = {
                                                        editingSubjectId = sub.id
                                                        subNameDraft = sub.name
                                                        subCodeDraft = sub.code
                                                        subGradeDraft = sub.gradeLevel.ifBlank { grade }
                                                        subCreditsDraft = sub.credits.toString()
                                                        subPassDraft = sub.passingScore.toInt().toString()
                                                        subTeacherIdsDraft = sub.teacherIds.toSet()
                                                        subClassIdsDraft = sub.classIds.toSet()
                                                        showSubjectDialog = true
                                                    }) {
                                                        Text("Edit")
                                                    }
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    } else if (campusSubTab == 1) {
                        // ALL STUDENTS TAB
                        item {
                            Button(
                                enabled = currentBundle.classes.isNotEmpty(),
                                onClick = { openStudentEditor(null) },
                                colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("+ Add Student", color = WarmCream)
                            }
                        }
                        items(currentBundle.students) { stu ->
                            val cls = currentBundle.classes.find { it.id == stu.classId }
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, HairlineBorder),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(stu.fullName, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        Text("${cls?.name ?: stu.section} · Roll ${stu.rollNo}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                    }
                                    Row {
                                        IconButton(onClick = { openStudentEditor(stu) }) {
                                            Icon(Icons.Default.Edit, contentDescription = "Edit", tint = ForestGreen)
                                        }
                                        IconButton(onClick = {
                                            requestConfirmation(
                                                title = "Delete Student?",
                                                message = "Remove \"${stu.fullName}\"?",
                                                confirmLabel = "Delete",
                                                isDestructive = true,
                                                type = "DELETE_STUDENT",
                                                payload = mapOf("id" to stu.id),
                                                notice = "Student removed."
                                            )
                                        }) {
                                            Icon(Icons.Default.Delete, contentDescription = "Delete", tint = MaterialTheme.colorScheme.error)
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        // TEACHERS TAB
                        item {
                            Button(
                                onClick = {
                                    editingTeacherId = null
                                    tchNameDraft = ""
                                    tchPhoneDraft = ""
                                    tchDeptDraft = "Academic Faculty"
                                    tchSalaryDraft = "4500"
                                    showTeacherDialog = true
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("+ Add Teacher", color = WarmCream)
                            }
                        }
                        items(currentBundle.teachers) { tch ->
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, HairlineBorder),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(tch.fullName, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        Text("${tch.department} · ${tch.phone}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                    }
                                    Row {
                                        IconButton(onClick = {
                                            editingTeacherId = tch.id
                                            tchNameDraft = tch.fullName
                                            tchPhoneDraft = tch.phone
                                            tchDeptDraft = tch.department
                                            tchSalaryDraft = tch.baseSalary.toInt().toString()
                                            showTeacherDialog = true
                                        }) {
                                            Icon(Icons.Default.Edit, contentDescription = "Edit", tint = ForestGreen)
                                        }
                                        IconButton(onClick = {
                                            requestConfirmation(
                                                title = "Remove Teacher?",
                                                message = "Remove faculty member \"${tch.fullName}\"?",
                                                confirmLabel = "Delete",
                                                isDestructive = true,
                                                type = "DELETE_TEACHER",
                                                payload = mapOf("id" to tch.id),
                                                notice = "Teacher removed."
                                            )
                                        }) {
                                            Icon(Icons.Default.Delete, contentDescription = "Delete", tint = MaterialTheme.colorScheme.error)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }

                // TAB 1: ATTENDANCE
                1 -> {
                    val today = LocalDate.now().toString()
                    items(currentBundle.students) { student ->
                        val att = currentBundle.attendance.find { it.studentId == student.id && it.date == today }
                        val statusLabel = (att?.status ?: "unmarked").replaceFirstChar { it.uppercase() }
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text("${student.fullName} (Roll ${student.rollNo})", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                    Text(statusLabel, style = MaterialTheme.typography.labelSmall, color = ForestGreen)
                                }
                                if (canTeachOrAdmin) {
                                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        listOf("present", "late", "absent").forEach { status ->
                                            val isSelected = att?.status == status
                                            OutlinedButton(
                                                onClick = {
                                                    requestConfirmation(
                                                        title = "Save Attendance?",
                                                        message = "Mark ${student.fullName} as $status for $today?",
                                                        type = "UPSERT_ATTENDANCE",
                                                        payload = mapOf(
                                                            "studentId" to student.id,
                                                            "classId" to student.classId,
                                                            "date" to today,
                                                            "status" to status
                                                        ),
                                                        notice = "Marked $status."
                                                    )
                                                },
                                                border = BorderStroke(1.dp, if (isSelected) ForestGreen else HairlineBorder)
                                            ) {
                                                Text(status.replaceFirstChar { it.uppercase() })
                                            }
                                        }
                                        IconButton(onClick = {
                                            attNoteDraft = att?.note ?: ""
                                            noteTargetStudent = student
                                        }) {
                                            Icon(Icons.Default.EditNote, contentDescription = "Add Note", tint = ForestGreen)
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

                // TAB 2: GRADES & HOMEWORK
                2 -> {
                    item {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (canTeachOrAdmin) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Button(
                                        enabled = currentBundle.students.isNotEmpty(),
                                        onClick = {
                                            editingGradeId = null
                                            grdStudentIdDraft = currentBundle.students.firstOrNull()?.id.orEmpty()
                                            grdSubjectDraft = currentBundle.subjects.firstOrNull()?.name ?: "Mathematics"
                                            grdAssessDraft = ""
                                            grdScoreDraft = "85"
                                            grdMaxDraft = "100"
                                            showGradeDialog = true
                                        },
                                        colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                        modifier = Modifier.weight(1f)
                                    ) {
                                        Text("+ Grade", color = WarmCream)
                                    }
                                    OutlinedButton(
                                        enabled = currentBundle.classes.isNotEmpty(),
                                        onClick = {
                                            hwClassIdDraft = currentBundle.classes.firstOrNull()?.id.orEmpty()
                                            hwSubjectDraft = currentBundle.subjects.firstOrNull()?.name ?: "Mathematics"
                                            hwTitleDraft = ""
                                            showHomeworkDialog = true
                                        },
                                        modifier = Modifier.weight(1f)
                                    ) {
                                        Text("+ Homework")
                                    }
                                }
                            }
                            currentBundle.students.firstOrNull()?.let { stu ->
                                OutlinedButton(
                                    onClick = {
                                        val stuGrades = currentBundle.grades.filter { it.studentId == stu.id }
                                        val file = PdfAndWhatsAppUtils.exportReportCardPdf(
                                            context,
                                            currentBundle.institute,
                                            stu,
                                            stuGrades
                                        )
                                        PdfAndWhatsAppUtils.shareReportCardPdf(context, file, stu.fullName)
                                    },
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text("Export & Share Report Card PDF (${stu.fullName})")
                                }
                            }
                        }
                    }
                    items(currentBundle.grades) { g ->
                        val stu = currentBundle.students.find { it.id == g.studentId }
                        Card(
                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                            border = BorderStroke(1.dp, HairlineBorder),
                            shape = RoundedCornerShape(14.dp)
                        ) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(14.dp),
                                horizontalArrangement = Arrangement.SpaceBetween,
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                Column(Modifier.weight(1f)) {
                                    Text("${g.subject} · ${g.assessmentName}", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                    Text("${stu?.fullName ?: "Student"} · ${g.term}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                }
                                Text("${g.percentage}% (${g.letterGrade})", fontWeight = FontWeight.Bold, color = ForestGreen)
                                if (canTeachOrAdmin) {
                                    IconButton(onClick = {
                                        editingGradeId = g.id
                                        grdStudentIdDraft = g.studentId
                                        grdSubjectDraft = g.subject
                                        grdAssessDraft = g.assessmentName
                                        grdScoreDraft = g.score.toInt().toString()
                                        grdMaxDraft = g.maxScore.toInt().toString()
                                        showGradeDialog = true
                                    }) {
                                        Icon(Icons.Default.Edit, contentDescription = "Edit Grade", tint = ForestGreen)
                                    }
                                }
                            }
                        }
                    }
                }

                // TAB 3: SCHEDULE (TIMETABLE FIRST, THEN CALENDAR & FEES)
                else -> {
                    item {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            FilterChip(selected = moreSubTab == 0, onClick = { moreSubTab = 0 }, label = { Text("Timetable") })
                            FilterChip(selected = moreSubTab == 1, onClick = { moreSubTab = 1 }, label = { Text("Calendar") })
                            FilterChip(selected = moreSubTab == 2, onClick = { moreSubTab = 2 }, label = { Text("Fees") })
                        }
                    }

                    if (moreSubTab == 0) {
                        if (currentBundle.timetable.isEmpty()) {
                            item {
                                Text("No timetable slots configured yet.", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                            }
                        } else {
                            items(currentBundle.timetable) { slot ->
                                val cls = currentBundle.classes.find { it.id == slot.classId }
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
                                            Text("${slot.dayOfWeek} · P${slot.periodNumber} · ${slot.subject}", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                            Text("${cls?.name ?: ""} · ${slot.startTime}-${slot.endTime}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                        }
                                    }
                                }
                            }
                        }
                    } else if (moreSubTab == 1) {
                        if (canTeachOrAdmin) {
                            item {
                                Button(
                                    onClick = {
                                        evtTitleDraft = ""
                                        evtDateDraft = LocalDate.now().toString()
                                        evtLocationDraft = ""
                                        showEventDialog = true
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text("+ Add Calendar Event", color = WarmCream)
                                }
                            }
                        }
                        items(currentBundle.calendarEvents) { evt ->
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, HairlineBorder),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(evt.title, fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        Text("${evt.date} · ${evt.location ?: "Campus"}", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                    }
                                    if (canTeachOrAdmin) {
                                        IconButton(onClick = {
                                            requestConfirmation(
                                                title = "Delete Event?",
                                                message = "Remove \"${evt.title}\"?",
                                                confirmLabel = "Delete",
                                                isDestructive = true,
                                                type = "DELETE_CALENDAR_EVENT",
                                                payload = mapOf("id" to evt.id),
                                                notice = "Event removed."
                                            )
                                        }) {
                                            Icon(Icons.Default.Delete, contentDescription = "Delete", tint = MaterialTheme.colorScheme.error)
                                        }
                                    }
                                }
                            }
                        }
                    } else {
                        if (isAdmin) {
                            item {
                                Button(
                                    enabled = currentBundle.students.isNotEmpty(),
                                    onClick = {
                                        feeStudentIdDraft = currentBundle.students.firstOrNull()?.id.orEmpty()
                                        feeTitleDraft = "Term Tuition Fee"
                                        feeAmountDraft = "500"
                                        showFeeDialog = true
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = ForestGreen),
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text("+ Issue Invoice", color = WarmCream)
                                }
                            }
                        }
                        items(currentBundle.fees) { inv ->
                            val stu = currentBundle.students.find { it.id == inv.studentId }
                            val feeStatus = inv.status.replaceFirstChar { it.uppercase() }
                            Card(
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                                border = BorderStroke(1.dp, HairlineBorder),
                                shape = RoundedCornerShape(14.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth().padding(14.dp),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                    verticalAlignment = Alignment.CenterVertically
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text("${inv.title} · ${stu?.fullName ?: ""}", fontWeight = FontWeight.SemiBold, color = SlateInk)
                                        Text("Due ${inv.dueDate} · $feeStatus", style = MaterialTheme.typography.bodySmall, color = SlateMuted)
                                    }
                                    Text("$${inv.amountPaid.toInt()} / $${inv.amountDue.toInt()}", fontWeight = FontWeight.Bold, color = ForestGreen)
                                    if (isAdmin && inv.status != "paid") {
                                        IconButton(onClick = {
                                            payTargetInvoice = inv
                                            payAmountDraft = (inv.amountDue - inv.amountPaid).toInt().toString()
                                        }) {
                                            Icon(Icons.Default.Payments, contentDescription = "Pay", tint = ForestGreen)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
