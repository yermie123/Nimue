package com.yermie.nimue.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Chat
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Inbox
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScaffoldDefaults
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.yermie.nimue.data.repo.NimueRepository
import com.yermie.nimue.update.UpdateManager
import kotlinx.coroutines.launch

private enum class Tabs(val label: String, val icon: ImageVector) {
    Tasks("Tasks", Icons.Filled.CheckCircle),
    Clarify("Clarify", Icons.Filled.Inbox),
    Calendar("Calendar", Icons.Filled.CalendarMonth),
    Assistant("Assistant", Icons.Filled.Chat),
    Settings("Settings", Icons.Filled.Settings),
}

@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun AppRoot(
    deepLinkTaskId: String?,
    onDeepLinkConsumed: () -> Unit,
    openCalendar: Boolean,
    onCalendarConsumed: () -> Unit,
    captureRequested: Boolean,
    onCaptureConsumed: () -> Unit,
    sharedText: String?,
    onSharedTextConsumed: () -> Unit,
    requestedVoiceMode: String?,
    onVoiceRequestConsumed: () -> Unit,
    openAssistant: Boolean,
    onAssistantConsumed: () -> Unit,
    openClarify: Boolean,
    onClarifyConsumed: () -> Unit,
    onRequestSync: () -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { NimueRepository.getInstance(context) }
    val scope = rememberCoroutineScope()
    val snackbar = remember { SnackbarHostState() }

    var loggedIn by remember { mutableStateOf(repo.isLoggedIn()) }
    var selectedTab by remember { mutableStateOf(Tabs.Tasks) }
    var syncTick by remember { mutableIntStateOf(0) }
    var syncing by remember { mutableStateOf(false) }
    var activeConversationId by remember { mutableStateOf<String?>(null) }
    var voiceMode by remember { mutableStateOf<String?>(null) }

    fun runSync(showErrors: Boolean = true) {
        if (syncing) return
        scope.launch {
            syncing = true
            try {
                repo.sync()
            } catch (err: Exception) {
                if (showErrors) snackbar.showSnackbar(err.message ?: "Sync failed")
            } finally {
                syncing = false
                syncTick += 1
            }
        }
    }

    LaunchedEffect(deepLinkTaskId) {
        if (deepLinkTaskId != null) {
            selectedTab = Tabs.Tasks
        }
    }
    LaunchedEffect(openCalendar) {
        if (openCalendar) {
            selectedTab = Tabs.Calendar
            onCalendarConsumed()
        }
    }
    LaunchedEffect(captureRequested) {
        if (captureRequested) {
            selectedTab = Tabs.Tasks
        }
    }
    LaunchedEffect(requestedVoiceMode) {
        if (requestedVoiceMode != null) {
            voiceMode = requestedVoiceMode
            onVoiceRequestConsumed()
        }
    }
    LaunchedEffect(openAssistant) {
        if (openAssistant) {
            selectedTab = Tabs.Assistant
            onAssistantConsumed()
        }
    }
    LaunchedEffect(openClarify) {
        if (openClarify) {
            selectedTab = Tabs.Clarify
            onClarifyConsumed()
        }
    }
    LaunchedEffect(loggedIn) {
        if (loggedIn) {
            runSync(showErrors = false)
            val update = runCatching {
                UpdateManager.checkForUpdate(
                    context = context.applicationContext,
                    repo = repo.store.updateRepo,
                    forceRefresh = false,
                    serverFetch = {
                        if (repo.isLoggedIn()) repo.latestUpdate(repo.store.updateRepo) else null
                    },
                )
            }.getOrNull()
            if (update != null) {
                snackbar.showSnackbar("Nimue ${update.version} is available — update in Settings.")
            }
        }
    }

    if (!loggedIn) {
        LoginScreen(
            initialServerUrl = repo.store.serverUrl,
            onLoggedIn = {
                loggedIn = true
            },
        )
        return
    }

    val currentVoiceMode = voiceMode
    if (currentVoiceMode != null) {
        VoiceSessionScreen(
            mode = currentVoiceMode,
            initialConversationId = activeConversationId,
            onConversationChange = { activeConversationId = it },
            onClose = {
                voiceMode = null
                syncTick += 1
            },
            onMessage = { msg ->
                android.widget.Toast.makeText(context, msg, android.widget.Toast.LENGTH_LONG).show()
            },
        )
        return
    }

    Scaffold(
        contentWindowInsets = if (WindowInsets.isImeVisible) {
            WindowInsets(0, 0, 0, 0)
        } else {
            ScaffoldDefaults.contentWindowInsets
        },
        topBar = {
            TopAppBar(
                title = {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        NimueLogo(size = 28.dp)
                        Spacer(Modifier.width(8.dp))
                        Text("Nimue")
                    }
                },
                actions = {
                    if (syncing) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp).padding(end = 6.dp),
                            strokeWidth = 2.dp,
                        )
                    }
                    IconButton(onClick = {
                        onRequestSync()
                        runSync()
                    }) {
                        Icon(Icons.Filled.Refresh, contentDescription = "Reload")
                    }
                },
            )
        },
        bottomBar = {
            if (!WindowInsets.isImeVisible) {
                NavigationBar {
                    Tabs.entries.forEach { tab ->
                        NavigationBarItem(
                            selected = selectedTab == tab,
                            onClick = { selectedTab = tab },
                            icon = { Icon(tab.icon, contentDescription = tab.label) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            }
        },
        snackbarHost = { SnackbarHost(snackbar) },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding)) {
            when (selectedTab) {
                Tabs.Tasks -> TasksScreen(
                    syncTick = syncTick,
                    deepLinkTaskId = deepLinkTaskId,
                    onDeepLinkConsumed = onDeepLinkConsumed,
                    captureRequested = captureRequested,
                    onCaptureConsumed = onCaptureConsumed,
                    sharedText = sharedText,
                    onSharedTextConsumed = onSharedTextConsumed,
                    onOpenVoice = { mode -> voiceMode = mode },
                    onMessage = { msg -> scope.launch { snackbar.showSnackbar(msg) } },
                )

                Tabs.Clarify -> ClarifyScreen(
                    syncTick = syncTick,
                    onMessage = { msg -> scope.launch { snackbar.showSnackbar(msg) } },
                )

                Tabs.Calendar -> CalendarScreen(
                    syncTick = syncTick,
                    onMessage = { msg -> scope.launch { snackbar.showSnackbar(msg) } },
                )

                Tabs.Assistant -> AssistantScreen(
                    syncTick = syncTick,
                    conversationId = activeConversationId,
                    onConversationChange = { activeConversationId = it },
                    onMessage = { msg -> scope.launch { snackbar.showSnackbar(msg) } },
                )

                Tabs.Settings -> SettingsScreen(
                    syncTick = syncTick,
                    onMessage = { msg -> scope.launch { snackbar.showSnackbar(msg) } },
                    onSignedOut = {
                        loggedIn = false
                    },
                    onSyncRequested = { runSync() },
                )
            }
        }
    }
}
