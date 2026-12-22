package com.yermie.nimue.ui

import android.Manifest
import android.content.Intent
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.work.Constraints
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.yermie.nimue.data.repo.NimueRepository
import com.yermie.nimue.sync.SyncWorker
import com.yermie.nimue.ui.theme.NimueTheme

class MainActivity : ComponentActivity() {
    private var deepLinkTaskId by mutableStateOf<String?>(null)
    private var openCalendar by mutableStateOf(false)
    private var captureRequested by mutableStateOf(false)
    private var sharedText by mutableStateOf<String?>(null)
    private var requestedVoiceMode by mutableStateOf<String?>(null)
    private var openAssistant by mutableStateOf(false)
    private var openClarify by mutableStateOf(false)

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { /* reminders will simply respect the permission state */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleIntent(intent)
        if (Build.VERSION.SDK_INT >= 33) {
            notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
        if (NimueRepository.getInstance(this).isLoggedIn()) {
            triggerSync()
        }
        setContent {
            NimueTheme {
                AppRoot(
                    deepLinkTaskId = deepLinkTaskId,
                    onDeepLinkConsumed = { deepLinkTaskId = null },
                    openCalendar = openCalendar,
                    onCalendarConsumed = { openCalendar = false },
                    captureRequested = captureRequested,
                    onCaptureConsumed = { captureRequested = false },
                    sharedText = sharedText,
                    onSharedTextConsumed = { sharedText = null },
                    requestedVoiceMode = requestedVoiceMode,
                    onVoiceRequestConsumed = { requestedVoiceMode = null },
                    openAssistant = openAssistant,
                    onAssistantConsumed = { openAssistant = false },
                    openClarify = openClarify,
                    onClarifyConsumed = { openClarify = false },
                    onRequestSync = { triggerSync() },
                )
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIntent(intent)
    }

    private fun handleIntent(intent: Intent?) {
        if (intent == null) return
        val data = intent.data
        if (data != null && data.scheme == "nimue") {
            when (data.host) {
                "task" -> {
                    deepLinkTaskId = data.lastPathSegment
                    captureRequested = false
                }
                "calendar" -> {
                    openCalendar = true
                }
                "voice" -> {
                    requestedVoiceMode = "voice"
                }
                "review" -> {
                    requestedVoiceMode = "review"
                }
                "assistant" -> {
                    openAssistant = true
                }
                "clarify" -> {
                    openClarify = true
                }
                "capture" -> {
                    captureRequested = true
                }
            }
        }
        if (intent.action == Intent.ACTION_SEND) {
            val text = intent.getStringExtra(Intent.EXTRA_TEXT)
            if (!text.isNullOrBlank()) {
                sharedText = text
                captureRequested = true
            }
        }
        if (intent.getBooleanExtra(EXTRA_CAPTURE, false)) {
            captureRequested = true
        }
    }

    private fun triggerSync() {
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setConstraints(
                Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build(),
            )
            .build()
        WorkManager.getInstance(this).enqueue(request)
    }

    companion object {
        const val EXTRA_CAPTURE = "nimue_capture"
    }
}
