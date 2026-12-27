package com.yermie.nimue.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material3.Button
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.yermie.nimue.BuildConfig
import com.yermie.nimue.data.MemoryDto
import com.yermie.nimue.data.PeriodicNotificationsDto
import com.yermie.nimue.data.SettingsPatchBody
import com.yermie.nimue.data.SystemEventDto
import com.yermie.nimue.data.UsageResponse
import com.yermie.nimue.data.UserSettingsDto
import com.yermie.nimue.data.repo.NimueRepository
import com.yermie.nimue.update.UpdateInfo
import com.yermie.nimue.update.UpdateManager
import kotlinx.coroutines.launch

@Composable
fun SettingsScreen(
    syncTick: Int,
    onMessage: (String) -> Unit,
    onSignedOut: () -> Unit,
    onSyncRequested: () -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { NimueRepository.getInstance(context) }
    val scope = rememberCoroutineScope()

    var settings by remember { mutableStateOf(repo.store.settings()) }
    var hasKey by remember { mutableStateOf(repo.hasOpenRouterKey()) }
    var keyHint by remember { mutableStateOf<String?>(null) }
    var keyInput by remember { mutableStateOf("") }
    var verifying by remember { mutableStateOf(false) }
    var verifyMsg by remember { mutableStateOf<String?>(null) }
    var savingKey by remember { mutableStateOf(false) }
    var savingSettings by remember { mutableStateOf(false) }
    var usage by remember { mutableStateOf<UsageResponse?>(null) }
    var memories by remember { mutableStateOf<List<MemoryDto>>(emptyList()) }
    var systemEvents by remember { mutableStateOf<List<SystemEventDto>>(emptyList()) }
    var password by remember { mutableStateOf("") }
    var dangerBusy by remember { mutableStateOf(false) }
    var dangerMsg by remember { mutableStateOf<String?>(null) }
    var newCategoryName by remember { mutableStateOf("") }
    val categories by repo.observeCategories().collectAsState(initial = emptyList())
    var updateRepo by remember { mutableStateOf(repo.store.updateRepo) }
    var updateInfo by remember { mutableStateOf<UpdateInfo?>(null) }
    var updateBusy by remember { mutableStateOf(false) }
    var updateStatus by remember { mutableStateOf<String?>(null) }
    var updateProgress by remember { mutableStateOf(0) }
    var periodicTimes by remember {
        mutableStateOf(repo.store.settings().periodicNotifications.times.joinToString(", "))
    }

    suspend fun loadAll() {
        runCatching {
            val res = repo.refreshSettings()
            settings = res.settings
            periodicTimes = res.settings.periodicNotifications.times.joinToString(", ")
            hasKey = res.hasOpenRouterKey
            keyHint = res.openRouterKeyHint
        }
        runCatching { repo.usage(30) }.getOrNull()?.let { usage = it }
        runCatching { repo.memories() }.getOrNull()?.let { memories = it.memories }
        runCatching { repo.systemEvents() }.getOrNull()?.let { systemEvents = it.events }
    }

    LaunchedEffect(Unit) { loadAll() }
    LaunchedEffect(syncTick) { loadAll() }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SectionCard(title = "Account") {
            Text("Server: ${repo.store.serverUrl ?: "—"}", style = MaterialTheme.typography.bodySmall)
            Text("Signed in as: ${repo.store.userEmail ?: "—"}", style = MaterialTheme.typography.bodySmall)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(44.dp),
                    onClick = { onSyncRequested() },
                ) { Text("Reload / sync now") }
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(44.dp),
                    onClick = {
                        scope.launch {
                            runCatching { repo.logout() }
                            onSignedOut()
                        }
                    },
                ) { Text("Sign out") }
            }
        }

        SectionCard(title = "App version & updates") {
            Text(
                "Current version: ${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
                style = MaterialTheme.typography.bodySmall,
            )
            OutlinedTextField(
                value = updateRepo,
                onValueChange = {
                    updateRepo = it
                    repo.store.updateRepo = it
                },
                label = { Text("GitHub repo for APK releases (owner/name)") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(
                    modifier = Modifier.weight(1f).height(48.dp),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    enabled = !updateBusy && updateRepo.isNotBlank(),
                    onClick = {
                        updateBusy = true
                        updateStatus = null
                        updateInfo = null
                        updateProgress = 0
                        scope.launch {
                            try {
                                val info = UpdateManager.checkForUpdate(
                                    context = context.applicationContext,
                                    repo = updateRepo,
                                    forceRefresh = true,
                                    serverFetch = {
                                        if (repo.isLoggedIn()) repo.latestUpdate(updateRepo) else null
                                    },
                                )
                                updateInfo = info
                                updateStatus = if (info == null) {
                                    "You're on the latest version."
                                } else {
                                    "Version ${info.version} is available."
                                }
                            } catch (err: Exception) {
                                updateStatus = err.message ?: "Could not check for updates"
                            } finally {
                                updateBusy = false
                            }
                        }
                    },
                ) { Text("Check for updates") }
                val info = updateInfo
                if (info != null) {
                    Button(
                        modifier = Modifier.weight(1f).height(48.dp),
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                        enabled = !updateBusy,
                        onClick = {
                            updateBusy = true
                            updateProgress = 0
                            updateStatus = "Downloading ${info.version}…"
                            scope.launch {
                                try {
                                    val file = UpdateManager.downloadApk(
                                        context = context,
                                        url = info.downloadUrl,
                                        version = info.version,
                                    ) { progress -> updateProgress = progress }
                                    updateStatus = "Opening installer…"
                                    UpdateManager.installApk(context, file)
                                } catch (err: Exception) {
                                    updateStatus = err.message ?: "Update download failed"
                                } finally {
                                    updateBusy = false
                                }
                            }
                        },
                    ) { Text("Download & install") }
                }
            }
            if (updateBusy && updateProgress in 1..99) {
                Text("Downloading… $updateProgress%", style = MaterialTheme.typography.bodySmall)
            }
            if (!updateStatus.isNullOrBlank()) {
                Text(updateStatus!!, style = MaterialTheme.typography.bodySmall)
            }
            if (!updateInfo?.notes.isNullOrBlank()) {
                Text(
                    updateInfo!!.notes.take(400),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Text(
                "Android asks you to allow installing updates from Nimue the first time. Updates must be signed with the same release key as the installed app.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        SectionCard(title = "OpenRouter") {
            Text(
                if (hasKey) "Key configured ${keyHint ?: ""}" else "No key configured — nothing AI-related works yet.",
                color = if (hasKey) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodyMedium,
            )
            OutlinedTextField(
                value = keyInput,
                onValueChange = { keyInput = it },
                label = { Text("OpenRouter API key") },
                placeholder = { Text("sk-or-v1-…") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Button(
                    modifier = Modifier.weight(1f).height(48.dp),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    enabled = keyInput.isNotBlank() && !savingKey,
                    onClick = {
                        savingKey = true
                        scope.launch {
                            try {
                                repo.putKey(keyInput.trim())
                                keyInput = ""
                                runCatching { repo.refreshSettings() }.getOrNull()?.let {
                                    settings = it.settings
                                    hasKey = it.hasOpenRouterKey
                                    keyHint = it.openRouterKeyHint
                                }
                                onMessage("OpenRouter key saved.")
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not save key")
                            } finally {
                                savingKey = false
                            }
                        }
                    },
                ) { Text("Save key") }
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(48.dp),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    enabled = hasKey && !verifying,
                    onClick = {
                        verifying = true
                        scope.launch {
                            try {
                                val res = repo.verifyKey()
                                verifyMsg = if (res.valid) {
                                    "Key is valid${res.label?.let { " ($it)" } ?: ""}. Usage: $${"%.4f".format(res.usage ?: 0.0)}"
                                } else "OpenRouter rejected this key."
                            } catch (err: Exception) {
                                verifyMsg = err.message ?: "Verification failed"
                            } finally {
                                verifying = false
                            }
                        }
                    },
                ) { Text("Verify key") }
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(48.dp),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    enabled = hasKey && !savingKey,
                    onClick = {
                        savingKey = true
                        scope.launch {
                            try {
                                repo.deleteKey()
                                hasKey = false
                                keyHint = null
                                onMessage("Key removed.")
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not remove key")
                            } finally {
                                savingKey = false
                            }
                        }
                    },
                ) { Text("Remove") }
            }
            if (verifyMsg != null) {
                Text(verifyMsg!!, style = MaterialTheme.typography.bodySmall)
            }
        }

        SectionCard(title = "Models & voice") {
            OutlinedTextField(
                value = settings.chatModel,
                onValueChange = { settings = settings.copy(chatModel = it) },
                label = { Text("Chat / capture / review model") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = settings.voiceModel,
                onValueChange = { settings = settings.copy(voiceModel = it) },
                label = { Text("Voice conversation model (fast model recommended)") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = settings.ttsModel,
                onValueChange = { settings = settings.copy(ttsModel = it) },
                label = { Text("TTS model") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = settings.ttsVoice,
                onValueChange = { settings = settings.copy(ttsVoice = it) },
                label = { Text("TTS voice (e.g. Leda)") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = settings.ttsInstructions,
                onValueChange = { settings = settings.copy(ttsInstructions = it) },
                label = { Text("Voice instructions") },
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = settings.sttModel,
                onValueChange = { settings = settings.copy(sttModel = it) },
                label = { Text("Speech-to-text model") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            OutlinedTextField(
                value = settings.timezone,
                onValueChange = { settings = settings.copy(timezone = it) },
                label = { Text("Timezone (IANA)") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            Text(
                "Default reminders: ${settings.defaultReminderOffsets.joinToString(", ") { "$it min before" }}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Text(
                "Quiet hours: ${if (settings.quietHours.enabled) "${settings.quietHours.start}–${settings.quietHours.end}" else "off"}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Button(
                enabled = !savingSettings,
                onClick = {
                    savingSettings = true
                    scope.launch {
                        try {
                            val res = repo.patchSettings(
                                SettingsPatchBody(
                                    chatModel = settings.chatModel,
                                    voiceModel = settings.voiceModel,
                                    ttsModel = settings.ttsModel,
                                    ttsVoice = settings.ttsVoice,
                                    ttsInstructions = settings.ttsInstructions,
                                    sttModel = settings.sttModel,
                                    timezone = settings.timezone,
                                    conversationStyle = settings.conversationStyle,
                                    customInstructions = settings.customInstructions,
                                    defaultReminderOffsets = settings.defaultReminderOffsets,
                                    quietHours = settings.quietHours,
                                    reviewSchedule = settings.reviewSchedule,
                                    periodicNotifications = settings.periodicNotifications,
                                ),
                            )
                            settings = res.settings
                            res.user?.let { hasKey = it.hasOpenRouterKey }
                            onMessage("Settings saved.")
                        } catch (err: Exception) {
                            onMessage(err.message ?: "Could not save settings")
                        } finally {
                            savingSettings = false
                        }
                    }
                },
            ) { Text(if (savingSettings) "Saving…" else "Save settings") }
        }

        SectionCard(title = "Conversation style") {
            Text(
                "Nimue is concise and direct by default. Adjust her style for your account across chat, voice and reviews.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            val styles = listOf(
                "ultra_concise" to "Ultra concise",
                "concise" to "Concise",
                "balanced" to "Balanced",
                "warm" to "Warm",
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                styles.forEach { (value, label) ->
                    FilterChip(
                        selected = settings.conversationStyle == value,
                        onClick = { settings = settings.copy(conversationStyle = value) },
                        label = { Text(label) },
                    )
                }
            }
            OutlinedTextField(
                value = settings.customInstructions,
                onValueChange = { settings = settings.copy(customInstructions = it) },
                label = { Text("Additional style instructions") },
                placeholder = { Text("e.g. Keep answers to one sentence; call me Sam.") },
                modifier = Modifier.fillMaxWidth(),
            )
            Button(
                enabled = !savingSettings,
                onClick = {
                    savingSettings = true
                    scope.launch {
                        try {
                            val res = repo.patchSettings(
                                SettingsPatchBody(
                                    chatModel = settings.chatModel,
                                    voiceModel = settings.voiceModel,
                                    ttsModel = settings.ttsModel,
                                    ttsVoice = settings.ttsVoice,
                                    ttsInstructions = settings.ttsInstructions,
                                    sttModel = settings.sttModel,
                                    timezone = settings.timezone,
                                    conversationStyle = settings.conversationStyle,
                                    customInstructions = settings.customInstructions,
                                    defaultReminderOffsets = settings.defaultReminderOffsets,
                                    quietHours = settings.quietHours,
                                    reviewSchedule = settings.reviewSchedule,
                                    periodicNotifications = settings.periodicNotifications,
                                ),
                            )
                            settings = res.settings
                            res.user?.let { hasKey = it.hasOpenRouterKey }
                            onMessage("Style saved.")
                        } catch (err: Exception) {
                            onMessage(err.message ?: "Could not save style")
                        } finally {
                            savingSettings = false
                        }
                    }
                },
            ) { Text(if (savingSettings) "Saving…" else "Save style") }
        }

        SectionCard(title = "Occasional notifications") {
            Text(
                "Nimue can send a few optional caring check-ins at your chosen times, briefly mentioning your most pertinent tasks and events. Quiet hours are respected.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
            ) {
                Switch(
                    checked = settings.periodicNotifications.enabled,
                    onCheckedChange = { enabled ->
                        settings = settings.copy(
                            periodicNotifications = settings.periodicNotifications.copy(enabled = enabled),
                        )
                    },
                )
                Text(
                    "Allow occasional notifications",
                    modifier = Modifier.padding(start = 8.dp),
                    style = MaterialTheme.typography.bodyMedium,
                )
            }
            OutlinedTextField(
                value = periodicTimes,
                onValueChange = { periodicTimes = it },
                label = { Text("Preferred times (24h HH:mm, comma separated)") },
                placeholder = { Text("08:30, 18:30") },
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            val previewTimes = periodicTimes
                .split(',')
                .map { it.trim() }
                .filter { it.isNotEmpty() }
            if (previewTimes.isNotEmpty()) {
                Text(
                    "Check-ins at: ${previewTimes.take(8).joinToString(", ")}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Button(
                modifier = Modifier.height(48.dp),
                enabled = !savingSettings,
                onClick = {
                    val times = periodicTimes
                        .split(',')
                        .map { it.trim() }
                        .filter { it.isNotEmpty() }
                    val valid = times.isNotEmpty() && times.size <= 8 &&
                        times.all { Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(it) }
                    if (!valid) {
                        onMessage("Use 24h HH:mm times separated by commas (max 8), e.g. 08:30, 18:30.")
                        return@Button
                    }
                    savingSettings = true
                    scope.launch {
                        try {
                            val res = repo.patchSettings(
                                SettingsPatchBody(
                                    chatModel = settings.chatModel,
                                    voiceModel = settings.voiceModel,
                                    ttsModel = settings.ttsModel,
                                    ttsVoice = settings.ttsVoice,
                                    ttsInstructions = settings.ttsInstructions,
                                    sttModel = settings.sttModel,
                                    timezone = settings.timezone,
                                    conversationStyle = settings.conversationStyle,
                                    customInstructions = settings.customInstructions,
                                    defaultReminderOffsets = settings.defaultReminderOffsets,
                                    quietHours = settings.quietHours,
                                    reviewSchedule = settings.reviewSchedule,
                                    periodicNotifications = PeriodicNotificationsDto(
                                        enabled = settings.periodicNotifications.enabled,
                                        times = times,
                                    ),
                                ),
                            )
                            settings = res.settings
                            periodicTimes = res.settings.periodicNotifications.times.joinToString(", ")
                            onMessage("Notification preferences saved.")
                        } catch (err: Exception) {
                            onMessage(err.message ?: "Could not save notification preferences")
                        } finally {
                            savingSettings = false
                        }
                    }
                },
            ) { Text("Save notifications") }
        }

        SectionCard(title = "Categories") {
            Text(
                "Nimue files captured tasks into these categories (or leaves them uncategorized).",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            categories.forEach { category ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                ) {
                    Text(
                        "● ${category.name}",
                        style = MaterialTheme.typography.bodyMedium,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = {
                        scope.launch {
                            try {
                                repo.deleteCategory(category.id)
                                onMessage("Category deleted.")
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not delete category")
                            }
                        }
                    }) {
                        Icon(Icons.Filled.Delete, contentDescription = "Delete category")
                    }
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = newCategoryName,
                    onValueChange = { newCategoryName = it },
                    placeholder = { Text("New category name") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                Button(
                    modifier = Modifier.height(56.dp),
                    enabled = newCategoryName.isNotBlank(),
                    onClick = {
                        val name = newCategoryName.trim()
                        newCategoryName = ""
                        scope.launch {
                            try {
                                repo.addCategory(name)
                                onMessage("Category added.")
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not add category")
                            }
                        }
                    },
                ) { Text("Add") }
            }
        }

        SectionCard(title = "Usage & memory") {
            val u = usage
            if (u == null) {
                Text("Loading…", style = MaterialTheme.typography.bodySmall)
            } else {
                Text(
                    "Last ${u.summary.days} days: ${u.summary.totals.calls} AI calls · " +
                        "${u.summary.totals.promptTokens + u.summary.totals.completionTokens} tokens · " +
                        "${u.summary.totals.characters} TTS chars" +
                        (u.summary.totals.costUsd?.let { " · $${"%.4f".format(it)}" } ?: ""),
                    style = MaterialTheme.typography.bodySmall,
                )
                Text(
                    "Recent calls: ${u.recent.take(5).joinToString(", ") { "${it.kind}(${it.model ?: "-"})" }}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Text(
                "Condensed memories: ${memories.size} · System events: ${systemEvents.size}",
                style = MaterialTheme.typography.bodySmall,
            )
            if (memories.isNotEmpty()) {
                memories.take(3).forEach { memory ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = androidx.compose.ui.Alignment.CenterVertically,
                    ) {
                        Text(
                            "[${memory.kind}] ${memory.content.take(120)}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
            Text(
                "Condensation is visible here and in the web app under Settings → Usage & memory.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        SectionCard(title = "Danger zone") {
            Text(
                "Conversations are kept permanently unless you condense or delete them here. Password re-entry is required.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedTextField(
                value = password,
                onValueChange = { password = it },
                label = { Text("Confirm your password") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true,
                modifier = Modifier.fillMaxWidth(),
            )
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(48.dp),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    enabled = password.isNotBlank() && !dangerBusy,
                    onClick = {
                        dangerBusy = true
                        dangerMsg = null
                        scope.launch {
                            try {
                                val res = repo.dangerCondense(password)
                                val condensed = res.results.count { it.condensed }
                                dangerMsg = "Condensed $condensed conversation(s)."
                                password = ""
                                loadAll()
                            } catch (err: Exception) {
                                dangerMsg = err.message ?: "Condensation failed"
                            } finally {
                                dangerBusy = false
                            }
                        }
                    },
                ) { Text("Condense now") }
                OutlinedButton(
                    modifier = Modifier.weight(1f).height(48.dp),
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                    enabled = password.isNotBlank() && !dangerBusy,
                    onClick = {
                        dangerBusy = true
                        dangerMsg = null
                        scope.launch {
                            try {
                                val res = repo.dangerClearHistory(password)
                                dangerMsg = "Deleted ${res.deletedConversations} conversations, ${res.deletedMessages} messages, ${res.deletedMemories} memories."
                                password = ""
                                loadAll()
                            } catch (err: Exception) {
                                dangerMsg = err.message ?: "Could not delete history"
                            } finally {
                                dangerBusy = false
                            }
                        }
                    },
                ) { Text("Delete history") }
            }
            if (dangerMsg != null) {
                Text(dangerMsg!!, style = MaterialTheme.typography.bodySmall)
            }
        }
    }
}
