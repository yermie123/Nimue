package com.yermie.nimue.ui

import android.app.Activity
import android.content.Intent
import android.media.MediaPlayer
import android.speech.RecognizerIntent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.yermie.nimue.data.ConversationDto
import com.yermie.nimue.data.MemoryDto
import com.yermie.nimue.data.MessageDto
import com.yermie.nimue.data.PendingActionDto
import com.yermie.nimue.data.repo.NimueRepository
import kotlinx.coroutines.launch
import java.io.File

@Composable
fun AssistantScreen(
    syncTick: Int,
    conversationId: String?,
    onConversationChange: (String?) -> Unit,
    onMessage: (String) -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { NimueRepository.getInstance(context) }
    val scope = rememberCoroutineScope()
    val listState = rememberLazyListState()

    var conversations by remember { mutableStateOf<List<ConversationDto>>(emptyList()) }
    var activeId by remember(conversationId) { mutableStateOf(conversationId) }
    var messages by remember { mutableStateOf<List<MessageDto>>(emptyList()) }
    var memories by remember { mutableStateOf<List<MemoryDto>>(emptyList()) }
    var showMemories by remember { mutableStateOf(false) }

    fun setActive(id: String?) {
        activeId = id
        onConversationChange(id)
    }
    var pending by remember { mutableStateOf<List<PendingActionDto>>(emptyList()) }
    var input by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var reviewing by remember { mutableStateOf(false) }
    var reviewScope by remember { mutableStateOf("today") }
    var playingId by remember { mutableStateOf<String?>(null) }
    var synthesizingId by remember { mutableStateOf<String?>(null) }
    var mediaPlayer by remember { mutableStateOf<MediaPlayer?>(null) }

    fun stopAudio() {
        runCatching { mediaPlayer?.stop() }
        runCatching { mediaPlayer?.release() }
        mediaPlayer = null
        playingId = null
    }

    DisposableEffect(Unit) {
        onDispose { stopAudio() }
    }

    suspend fun loadConversations() {
        runCatching { repo.conversations() }.getOrNull()?.let { res ->
            conversations = res.conversations
            if (activeId == null && res.conversations.isNotEmpty()) {
                setActive(res.conversations.first().id)
            }
        }
    }

    suspend fun loadMessages(id: String?) {
        if (id == null) {
            messages = emptyList()
            memories = emptyList()
            return
        }
        runCatching { repo.conversationMessages(id) }.getOrNull()?.let { res ->
            messages = res.messages.filter { it.role == "user" || it.role == "assistant" }
            memories = res.memories
        }
    }

    suspend fun loadPending() {
        runCatching { repo.pendingActions() }.getOrNull()?.let { res ->
            pending = res.actions
        }
    }

    fun speak(message: MessageDto) {
        if (playingId == message.id) {
            stopAudio()
            return
        }
        if (synthesizingId != null) return
        stopAudio()
        synthesizingId = message.id
        scope.launch {
            try {
                val bytes = repo.tts(message.content)
                val file = File(context.cacheDir, "tts_${message.id}.wav")
                file.writeBytes(bytes)
                val player = MediaPlayer()
                player.setDataSource(file.absolutePath)
                player.prepare()
                player.setOnCompletionListener {
                    runCatching { it.release() }
                    if (mediaPlayer === it) mediaPlayer = null
                    playingId = null
                }
                player.setOnErrorListener { p, _, _ ->
                    runCatching { p.release() }
                    if (mediaPlayer === p) mediaPlayer = null
                    playingId = null
                    true
                }
                mediaPlayer = player
                player.start()
                playingId = message.id
            } catch (err: Exception) {
                onMessage(err.message ?: "Could not speak the message")
            } finally {
                synthesizingId = null
            }
        }
    }

    val speechLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult(),
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
            val text = matches?.firstOrNull()
            if (!text.isNullOrBlank()) input = text
        }
    }

    LaunchedEffect(Unit) {
        loadConversations()
        loadMessages(activeId)
        loadPending()
    }
    LaunchedEffect(syncTick) {
        loadPending()
    }
    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) {
            runCatching { listState.animateScrollToItem(messages.size - 1) }
        }
    }

    Column(
        Modifier.fillMaxSize().imePadding().padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            LazyRow(modifier = Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                items(conversations, key = { it.id }) { conv ->
                    FilterChip(
                        selected = activeId == conv.id,
                        onClick = {
                            setActive(conv.id)
                            stopAudio()
                            scope.launch { loadMessages(conv.id) }
                        },
                        label = { Text(conv.title?.take(24) ?: "Conversation") },
                    )
                }
            }
            TextButton(onClick = {
                setActive(null)
                messages = emptyList()
                memories = emptyList()
                stopAudio()
            }) { Text("New") }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            FilterChip(
                selected = reviewScope == "today",
                onClick = { reviewScope = "today" },
                label = { Text("Today") },
            )
            FilterChip(
                selected = reviewScope == "all_open",
                onClick = { reviewScope = "all_open" },
                label = { Text("All open") },
            )
            Button(
                enabled = !reviewing,
                onClick = {
                    reviewing = true
                    scope.launch {
                        try {
                            val res = repo.review(reviewScope, activeId)
                            setActive(res.conversationId)
                            loadMessages(res.conversationId)
                            loadConversations()
                            loadPending()
                            res.message?.let { speak(it) }
                        } catch (err: Exception) {
                            onMessage(err.message ?: "Could not generate review")
                        } finally {
                            reviewing = false
                        }
                    }
                },
            ) { Text(if (reviewing) "Reviewing…" else "Spoken review") }
        }

        if (memories.isNotEmpty()) {
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(8.dp)) {
                    TextButton(onClick = { showMemories = !showMemories }) {
                        Text(
                            "Memory: ${memories.size} condensed note${if (memories.size == 1) "" else "s"} — ${
                                if (showMemories) "hide" else "view"
                            }",
                        )
                    }
                    if (showMemories) {
                        memories.forEach { memory ->
                            Text(
                                "[${memory.kind}] ${memory.content}",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 8.dp, vertical = 2.dp),
                            )
                        }
                    }
                }
            }
        }

        if (messages.isEmpty()) {
            Card(
                modifier = Modifier.fillMaxWidth().weight(1f),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
            ) {
                Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Talk to Nimue", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "Start with a spoken review, or ask anything. Try “Add a task to call the dentist tomorrow at 10am”, “What should I focus on today?”, or “Remember that thing about the form” (it'll go to Clarify).",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        } else {
            LazyColumn(
                state = listState,
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(messages, key = { it.id }) { message ->
                    val isUser = message.role == "user"
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
                    ) {
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (isUser) MaterialTheme.colorScheme.primaryContainer
                            else MaterialTheme.colorScheme.surfaceVariant,
                            modifier = Modifier.padding(start = if (isUser) 32.dp else 0.dp, end = if (isUser) 0.dp else 32.dp),
                        ) {
                            Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(message.content, style = MaterialTheme.typography.bodyMedium)
                                if (!isUser) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                                    ) {
                                        TextButton(
                                            enabled = synthesizingId == null,
                                            onClick = { speak(message) },
                                        ) {
                                            Icon(
                                                if (playingId == message.id) Icons.Filled.Stop else Icons.Filled.PlayArrow,
                                                contentDescription = null,
                                            )
                                            Text(
                                                when {
                                                    synthesizingId == message.id -> " Loading…"
                                                    playingId == message.id -> " Stop"
                                                    else -> " Speak"
                                                },
                                            )
                                        }
                                        message.model?.let {
                                            Text(
                                                it,
                                                style = MaterialTheme.typography.labelSmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        pending.forEach { action ->
            Card(
                modifier = Modifier.fillMaxWidth(),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Awaiting confirmation: ${action.summary}", style = MaterialTheme.typography.bodyMedium)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Button(
                            modifier = Modifier.weight(1f).height(44.dp),
                            onClick = {
                                scope.launch {
                                    try {
                                        repo.confirmAction(action.id)
                                        loadPending()
                                        loadMessages(activeId)
                                        onMessage("Confirmed.")
                                    } catch (err: Exception) {
                                        onMessage(err.message ?: "Could not confirm")
                                    }
                                }
                            },
                        ) { Text("Confirm") }
                        OutlinedButton(
                            modifier = Modifier.weight(1f).height(44.dp),
                            onClick = {
                                scope.launch {
                                    try {
                                        repo.rejectAction(action.id)
                                        loadPending()
                                        onMessage("Rejected.")
                                    } catch (err: Exception) {
                                        onMessage(err.message ?: "Could not reject")
                                    }
                                }
                            },
                        ) { Text("Reject") }
                    }
                }
            }
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                placeholder = { Text("Message Nimue…") },
                modifier = Modifier.weight(1f),
                maxLines = 4,
            )
            IconButton(onClick = {
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                    putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to Nimue")
                }
                runCatching { speechLauncher.launch(intent) }
                    .onFailure { onMessage("Speech recognition is not available on this device") }
            }) {
                Icon(Icons.Filled.Mic, contentDescription = "Voice input")
            }
            IconButton(
                enabled = input.isNotBlank() && !busy,
                onClick = {
                    val text = input.trim()
                    input = ""
                    busy = true
                    scope.launch {
                        try {
                            val res = repo.chat(text, activeId)
                            setActive(res.conversationId)
                            loadMessages(res.conversationId)
                            loadConversations()
                            loadPending()
                        } catch (err: Exception) {
                            input = text
                            onMessage(err.message ?: "Message failed")
                        } finally {
                            busy = false
                        }
                    }
                },
            ) {
                Icon(Icons.Filled.Send, contentDescription = "Send")
            }
        }
    }
}
