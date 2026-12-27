package com.yermie.nimue.ui

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import com.yermie.nimue.data.MessageDto
import com.yermie.nimue.data.PendingActionDto
import com.yermie.nimue.data.ReviewResponse
import com.yermie.nimue.data.repo.NimueRepository
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import java.io.File
import java.util.Locale
import java.util.UUID

class SentenceChunker {
    private val buffer = StringBuilder()
    private var emitted = 0

    fun append(text: String): List<String> {
        buffer.append(text)
        val out = mutableListOf<String>()
        while (true) {
            val idx = findBoundary(buffer, first = emitted == 0)
            if (idx < 0) break
            val chunk = buffer.substring(0, idx + 1).trim()
            buffer.delete(0, idx + 1)
            if (chunk.isNotEmpty()) {
                out.add(chunk)
                emitted += 1
            }
        }
        return out
    }

    fun flush(): String? {
        val rest = buffer.toString().trim()
        buffer.setLength(0)
        return rest.ifEmpty { null }
    }

    private fun findBoundary(s: CharSequence, first: Boolean): Int {
        // Always end of a sentence is a boundary.
        for (i in s.indices) {
            val c = s[i]
            if (c == '.' || c == '!' || c == '?' || c == '…') {
                val next = if (i + 1 < s.length) s[i + 1] else null
                if (next == null || next.isWhitespace()) return i
            }
        }
        // First chunk: start speaking after the first short clause. Later chunks:
        // prefer punctuation and allow slightly longer runs to reduce TTS overhead.
        val minSoft = if (first) 18 else 40
        val minSpace = if (first) 28 else 70
        val limit = minOf(s.length - 1, if (first) 64 else 140)
        if (limit < minSoft) return -1
        for (i in minSoft..limit) {
            val c = s[i]
            if ((c == ',' || c == ';' || c == ':' || c == '—' || c == '–') &&
                (i + 1 >= s.length || s[i + 1].isWhitespace())
            ) {
                return i
            }
        }
        for (i in minSpace..limit) {
            if (s[i].isWhitespace()) return i
        }
        return -1
    }
}

class VoiceTtsPlayer(
    private val context: Context,
    private val repo: NimueRepository,
    private val scope: CoroutineScope,
) {
    private val queue = ArrayDeque<kotlinx.coroutines.Deferred<File>>()
    private val ttsSlots = Semaphore(2)
    private var playing = false
    private var stopped = false
    private var current: MediaPlayer? = null
    private var currentFinished: kotlinx.coroutines.CompletableDeferred<Unit>? = null
    private var idle: kotlinx.coroutines.CompletableDeferred<Unit>? = null
    private var playerJob: Job? = null

    fun enqueue(text: String) {
        if (stopped) return
        val deferred = scope.async(Dispatchers.IO) {
            val bytes = ttsSlots.withPermit { repo.tts(text) }
            val file = File(context.cacheDir, "tts_${UUID.randomUUID()}.wav")
            file.writeBytes(bytes)
            file
        }
        queue.addLast(deferred)
        if (!playing) {
            playing = true
            playerJob = scope.launch { playLoop() }
        }
    }

    private suspend fun playLoop() {
        try {
            while (!stopped && queue.isNotEmpty()) {
                val deferred = queue.removeFirst()
                val file = try {
                    deferred.await()
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    continue
                }
                if (stopped) {
                    file.delete()
                    break
                }
                val mp = MediaPlayer()
                current = mp
                val finished = kotlinx.coroutines.CompletableDeferred<Unit>()
                currentFinished = finished
                try {
                    mp.setDataSource(file.absolutePath)
                    mp.prepare()
                    mp.setOnCompletionListener { finished.complete(Unit) }
                    mp.setOnErrorListener { _, _, _ ->
                        finished.complete(Unit)
                        true
                    }
                    mp.start()
                    finished.await()
                } catch (e: Exception) {
                    finished.complete(Unit)
                } finally {
                    runCatching { mp.release() }
                    if (current === mp) current = null
                    currentFinished = null
                    file.delete()
                }
            }
        } finally {
            playing = false
            if (!stopped && queue.isNotEmpty()) {
                playing = true
                playerJob = scope.launch { playLoop() }
            } else if (queue.isEmpty()) {
                idle?.complete(Unit)
                idle = null
            }
        }
    }

    suspend fun awaitIdle() {
        if (!playing && queue.isEmpty()) return
        val deferred = idle ?: kotlinx.coroutines.CompletableDeferred<Unit>().also { idle = it }
        deferred.await()
    }

    fun stop() {
        stopped = true
        queue.forEach { it.cancel() }
        queue.clear()
        currentFinished?.complete(Unit)
        currentFinished = null
        runCatching { current?.stop() }
        runCatching { current?.release() }
        current = null
        playerJob?.cancel()
        playerJob = null
        playing = false
        idle?.complete(Unit)
        idle = null
    }
}

class VoiceSessionController(
    private val context: Context,
    private val repo: NimueRepository,
    private val scope: CoroutineScope,
    initialConversationId: String?,
    private val onPhase: (String) -> Unit,
    private val onStatus: (String) -> Unit,
    private val onError: (String?) -> Unit,
    private val onConversationChange: (String?) -> Unit,
    private val onMessage: (String) -> Unit,
    private val onClosed: () -> Unit,
) {
    var conversationId: String? = initialConversationId
    private var recognizer: SpeechRecognizer? = null
    private var player: VoiceTtsPlayer? = null
    private var streamJob: Job? = null
    private var turnId = 0
    private var closed = false
    private val audioManager = context.getSystemService(AudioManager::class.java)
    private var mutedForSpeech = false

    private fun muteBeeps() {
        if (mutedForSpeech) return
        val manager = audioManager ?: return
        runCatching {
            manager.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0)
            manager.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_MUTE, 0)
            manager.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_MUTE, 0)
            mutedForSpeech = true
        }
    }

    private fun restoreVolume() {
        if (!mutedForSpeech) return
        mutedForSpeech = false
        val manager = audioManager ?: return
        runCatching {
            manager.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0)
            manager.adjustStreamVolume(AudioManager.STREAM_NOTIFICATION, AudioManager.ADJUST_UNMUTE, 0)
            manager.adjustStreamVolume(AudioManager.STREAM_SYSTEM, AudioManager.ADJUST_UNMUTE, 0)
        }
    }

    fun start(mode: String) {
        if (mode == "review") runReview() else beginListening()
    }

    private fun stopRecognizer() {
        val rec = recognizer
        recognizer = null
        if (rec != null) {
            runCatching { rec.cancel() }
            runCatching { rec.destroy() }
        }
        restoreVolume()
    }

    private fun stopTurn() {
        turnId += 1
        streamJob?.cancel()
        streamJob = null
        player?.stop()
        player = null
    }

    fun beginListening() {
        if (closed) return
        stopRecognizer()
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            onError("Microphone permission is required for voice mode.")
            onPhase("idle")
            onStatus("Tap to talk")
            return
        }
        onError(null)
        onPhase("listening")
        onStatus("Listening…")
        // Mute media/notification streams while the recognizer is active so its
        // start/end beeps don't play during a voice conversation.
        muteBeeps()
        val rec = if (Build.VERSION.SDK_INT >= 31 &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(context)
        ) {
            SpeechRecognizer.createOnDeviceSpeechRecognizer(context)
        } else {
            SpeechRecognizer.createSpeechRecognizer(context)
        }
        recognizer = rec
        rec.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                if (!closed) onStatus("Listening…")
            }

            override fun onBeginningOfSpeech() {}

            override fun onRmsChanged(rmsdB: Float) {}

            override fun onBufferReceived(buffer: ByteArray?) {}

            override fun onEndOfSpeech() {
                if (!closed) {
                    onPhase("thinking")
                    onStatus("Thinking…")
                }
            }

            override fun onError(error: Int) {
                if (recognizer === rec) recognizer = null
                runCatching { rec.destroy() }
                restoreVolume()
                if (closed) return
                val message = when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH,
                    SpeechRecognizer.ERROR_SPEECH_TIMEOUT,
                    SpeechRecognizer.ERROR_CLIENT,
                    -> null
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is required."
                    SpeechRecognizer.ERROR_NETWORK,
                    SpeechRecognizer.ERROR_NETWORK_TIMEOUT,
                    -> "Speech recognition network error."
                    else -> "Speech recognition error."
                }
                if (message != null) onError(message)
                onPhase("idle")
                onStatus("Tap to talk")
            }

            override fun onResults(results: Bundle?) {
                if (recognizer === rec) recognizer = null
                runCatching { rec.destroy() }
                restoreVolume()
                if (closed) return
                val text = results
                    ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                    ?.firstOrNull()
                    ?.trim()
                if (text.isNullOrBlank()) {
                    onPhase("idle")
                    onStatus("Tap to talk")
                } else {
                    runChat(text)
                }
            }

            override fun onPartialResults(partialResults: Bundle?) {}

            override fun onEvent(eventType: Int, params: Bundle?) {}
        })
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, false)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 450L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 250L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_MINIMUM_LENGTH_MILLIS, 250L)
        }
        try {
            rec.startListening(intent)
        } catch (err: Exception) {
            stopRecognizer()
            onError(err.message ?: "Could not start speech recognition.")
            onPhase("idle")
            onStatus("Tap to talk")
        }
    }

    private fun runChat(text: String) {
        stopRecognizer()
        stopTurn()
        val myTurn = turnId
        onError(null)
        onPhase("thinking")
        onStatus("Thinking…")
        val tts = VoiceTtsPlayer(context, repo, scope)
        player = tts
        val chunker = SentenceChunker()
        streamJob = scope.launch {
            try {
                repo.chatStream(
                    message = text,
                    conversationId = conversationId,
                    voiceMode = true,
                    onDelta = { delta ->
                        if (myTurn == turnId && !closed) {
                            val chunks = chunker.append(delta)
                            if (chunks.isNotEmpty()) {
                                onPhase("speaking")
                                onStatus("Speaking…")
                                chunks.forEach { tts.enqueue(it) }
                            }
                        }
                    },
                    onDone = { payload ->
                        if (myTurn == turnId) {
                            if (payload.conversationId.isNotBlank()) {
                                conversationId = payload.conversationId
                                onConversationChange(conversationId)
                            }
                            if (payload.pendingActions.isNotEmpty()) {
                                val summaries = payload.pendingActions.joinToString("; ") {
                                    (it as? PendingActionDto)?.summary.orEmpty()
                                }
                                if (summaries.isNotBlank()) {
                                    onMessage("Proposed: $summaries — confirm in Assistant.")
                                }
                            }
                        }
                    },
                )
                if (myTurn != turnId || closed) return@launch
                chunker.flush()?.let {
                    onPhase("speaking")
                    onStatus("Speaking…")
                    tts.enqueue(it)
                }
                tts.awaitIdle()
                if (myTurn == turnId && !closed) beginListening()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (myTurn == turnId && !closed) {
                    onError(e.message ?: "Voice conversation failed.")
                    onPhase("idle")
                    onStatus("Tap to talk")
                }
            }
        }
    }

    private fun runReview() {
        stopRecognizer()
        stopTurn()
        val myTurn = turnId
        onError(null)
        onPhase("thinking")
        onStatus("Preparing your quick review…")
        val tts = VoiceTtsPlayer(context, repo, scope)
        player = tts
        val chunker = SentenceChunker()
        streamJob = scope.launch {
            try {
                repo.reviewStream(
                    scope = "today",
                    conversationId = conversationId,
                    mode = "quick",
                    onDelta = { delta ->
                        if (myTurn == turnId && !closed) {
                            val chunks = chunker.append(delta)
                            if (chunks.isNotEmpty()) {
                                onPhase("speaking")
                                onStatus("Speaking…")
                                chunks.forEach { tts.enqueue(it) }
                            }
                        }
                    },
                    onDone = { payload: ReviewResponse ->
                        if (myTurn == turnId && payload.conversationId.isNotBlank()) {
                            conversationId = payload.conversationId
                            onConversationChange(conversationId)
                        }
                    },
                )
                if (myTurn != turnId || closed) return@launch
                chunker.flush()?.let {
                    onPhase("speaking")
                    onStatus("Speaking…")
                    tts.enqueue(it)
                }
                tts.awaitIdle()
                if (myTurn == turnId && !closed) beginListening()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (myTurn == turnId && !closed) {
                    onError(e.message ?: "Quick review failed.")
                    onPhase("idle")
                    onStatus("Tap to talk")
                }
            }
        }
    }

    fun handleMainAction(phase: String) {
        when (phase) {
            "listening" -> {
                val rec = recognizer
                if (rec != null) {
                    runCatching { rec.stopListening() }
                } else {
                    onPhase("idle")
                    onStatus("Tap to talk")
                }
            }
            "thinking", "speaking" -> {
                stopTurn()
                beginListening()
            }
            else -> beginListening()
        }
    }

    fun close() {
        if (closed) return
        closed = true
        stopTurn()
        stopRecognizer()
        onClosed()
    }

    fun dispose() {
        closed = true
        stopTurn()
        stopRecognizer()
    }
}

@Composable
fun VoiceSessionScreen(
    mode: String,
    initialConversationId: String?,
    onConversationChange: (String?) -> Unit,
    onClose: () -> Unit,
    onMessage: (String) -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { NimueRepository.getInstance(context) }
    val scope = rememberCoroutineScope()

    var phase by remember { mutableStateOf(if (mode == "review") "thinking" else "idle") }
    var status by remember {
        mutableStateOf(if (mode == "review") "Preparing your quick review…" else "Starting…")
    }
    var error by remember { mutableStateOf<String?>(null) }

    val controller = remember {
        VoiceSessionController(
            context = context,
            repo = repo,
            scope = scope,
            initialConversationId = initialConversationId,
            onPhase = { phase = it },
            onStatus = { status = it },
            onError = { error = it },
            onConversationChange = onConversationChange,
            onMessage = onMessage,
            onClosed = onClose,
        )
    }

    var micGranted by remember {
        mutableStateOf(
            ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) ==
                PackageManager.PERMISSION_GRANTED,
        )
    }
    val micLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        micGranted = granted
        if (!granted) {
            error = "Microphone permission is required for voice mode."
            phase = "idle"
            status = "Tap to talk"
        }
    }

    LaunchedEffect(Unit) {
        if (!micGranted) micLauncher.launch(Manifest.permission.RECORD_AUDIO)
    }
    var started by remember { mutableStateOf(false) }
    LaunchedEffect(micGranted) {
        if (micGranted && !started) {
            started = true
            controller.start(mode)
        }
    }
    DisposableEffect(Unit) {
        onDispose { controller.dispose() }
    }
    BackHandler { controller.close() }

    val infinite = rememberInfiniteTransition(label = "voice")
    val pulse by infinite.animateFloat(
        initialValue = 0.92f,
        targetValue = 1.06f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "pulse",
    )
    val active = phase == "listening" || phase == "thinking" || phase == "speaking"
    val orbScale = if (active) pulse else 1f

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(
                Brush.radialGradient(
                    listOf(Color(0xFF2A3260), Color(0xFF0A0C18)),
                ),
            )
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
        ) {
            NimueLogo(size = 64.dp)
            Spacer(Modifier.height(8.dp))
            Text(
                "Nimue",
                style = MaterialTheme.typography.titleLarge,
                fontWeight = FontWeight.Bold,
                color = Color(0xFFEEF1FF),
            )
            Spacer(Modifier.height(4.dp))
            Text(
                if (mode == "review") "QUICK REVIEW / MEETING" else "VOICE CONVERSATION",
                style = MaterialTheme.typography.labelSmall,
                color = Color(0xFF9AA3C7),
            )
            Spacer(Modifier.height(28.dp))

            Box(
                modifier = Modifier
                    .size(170.dp)
                    .graphicsLayer {
                        scaleX = orbScale
                        scaleY = orbScale
                    }
                    .clip(CircleShape)
                    .background(Color(0x338B9DFF))
                    .clickable { controller.handleMainAction(phase) },
                contentAlignment = Alignment.Center,
            ) {
                Box(
                    modifier = Modifier
                        .size(76.dp)
                        .clip(CircleShape)
                        .background(
                            Brush.linearGradient(
                                listOf(Color(0xFF6F83FF), Color(0xFF9A6FFF)),
                            ),
                        ),
                )
            }
            Spacer(Modifier.height(24.dp))
            Text(
                status,
                style = MaterialTheme.typography.titleMedium,
                color = Color(0xFFEEF1FF),
                textAlign = TextAlign.Center,
            )
            if (error != null) {
                Spacer(Modifier.height(10.dp))
                Text(
                    error!!,
                    style = MaterialTheme.typography.bodySmall,
                    color = Color(0xFFFFB3C1),
                    textAlign = TextAlign.Center,
                )
            }
            Spacer(Modifier.height(10.dp))
            val hint = when (phase) {
                "listening" -> "Speak naturally, then pause. Tap the orb to finish early."
                "speaking" -> "Tap the orb to interrupt and speak."
                else -> "No text needed — this conversation is saved in your Assistant chat."
            }
            Text(
                hint,
                style = MaterialTheme.typography.bodySmall,
                color = Color(0xFF9AA3C7),
                textAlign = TextAlign.Center,
            )
            Spacer(Modifier.height(20.dp))
            TextButton(onClick = { controller.close() }) {
                Text("Close")
            }
        }
    }
}
