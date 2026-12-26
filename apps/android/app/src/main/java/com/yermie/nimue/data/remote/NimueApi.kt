package com.yermie.nimue.data.remote

import com.yermie.nimue.data.ActionResolveResponse
import com.yermie.nimue.data.ApiErrorBody
import com.yermie.nimue.data.ApiErrorEnvelope
import com.yermie.nimue.data.ApiException
import com.yermie.nimue.data.AppUpdateDto
import com.yermie.nimue.data.AuthMeResponse
import com.yermie.nimue.data.CaptureRequest
import com.yermie.nimue.data.CaptureResponse
import com.yermie.nimue.data.CategoryCreateBody
import com.yermie.nimue.data.CategoryResponse
import com.yermie.nimue.data.ChatRequest
import com.yermie.nimue.data.ChatResponse
import com.yermie.nimue.data.ClarificationResponse
import com.yermie.nimue.data.ClarificationsResponse
import com.yermie.nimue.data.ClearHistoryResponse
import com.yermie.nimue.data.CompleteBody
import com.yermie.nimue.data.CondenseResponse
import com.yermie.nimue.data.ConversationMessagesResponse
import com.yermie.nimue.data.ConversationsResponse
import com.yermie.nimue.data.CreateEventBody
import com.yermie.nimue.data.CreateTaskBody
import com.yermie.nimue.data.DangerBody
import com.yermie.nimue.data.EventResponse
import com.yermie.nimue.data.EventsResponse
import com.yermie.nimue.data.KeyVerifyResponse
import com.yermie.nimue.data.LoginRequest
import com.yermie.nimue.data.LoginResponse
import com.yermie.nimue.data.MemoriesResponse
import com.yermie.nimue.data.NimueJson
import com.yermie.nimue.data.OpenRouterKeyBody
import com.yermie.nimue.data.PendingActionsResponse
import com.yermie.nimue.data.PromoteClarificationBody
import com.yermie.nimue.data.PromoteClarificationResponse
import com.yermie.nimue.data.RegisterRequest
import com.yermie.nimue.data.ReminderSpecDto
import com.yermie.nimue.data.ReviewRequest
import com.yermie.nimue.data.ReviewResponse
import com.yermie.nimue.data.StreamDelta
import com.yermie.nimue.data.StreamError
import com.yermie.nimue.data.SettingsPatchBody
import com.yermie.nimue.data.SettingsPatchResponse
import com.yermie.nimue.data.SettingsResponse
import com.yermie.nimue.data.SyncResponse
import com.yermie.nimue.data.SystemEventsResponse
import com.yermie.nimue.data.TaskResponse
import com.yermie.nimue.data.TasksResponse
import com.yermie.nimue.data.TtsRequest
import com.yermie.nimue.data.UpdateTaskBody
import com.yermie.nimue.data.UsageResponse
import com.yermie.nimue.data.session.SessionStore
import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.header
import io.ktor.client.request.preparePost
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsChannel
import io.ktor.client.statement.bodyAsText
import io.ktor.client.statement.readRawBytes
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import io.ktor.utils.io.readUTF8Line
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put
import java.net.URLEncoder

class NimueApi(private val store: SessionStore) {
    private val client = HttpClient(OkHttp) {
        install(HttpTimeout) {
            requestTimeoutMillis = 150_000
            connectTimeoutMillis = 15_000
            socketTimeoutMillis = 150_000
        }
    }

    private fun baseUrl(override: String? = null): String {
        val raw = (override ?: store.serverUrl)?.trim()?.trimEnd('/')
        if (raw.isNullOrBlank()) throw ApiException(400, "no_server", "Server URL is not set")
        val withScheme = if (raw.startsWith("http://") || raw.startsWith("https://")) raw else "https://$raw"
        return withScheme
    }

    private suspend inline fun <reified T> request(
        method: HttpMethod,
        path: String,
        bodyJson: String? = null,
    ): T {
        val token = store.token ?: throw ApiException(401, "unauthorized", "Not signed in")
        return requestWithBase(method, path, bodyJson, baseUrl(), token)
    }

    private suspend inline fun <reified T> requestWithBase(
        method: HttpMethod,
        path: String,
        bodyJson: String?,
        base: String,
        token: String?,
    ): T {
        val response = client.request("$base/api$path") {
            this.method = method
            if (token != null) header(HttpHeaders.Authorization, "Bearer $token")
            if (bodyJson != null) {
                contentType(ContentType.Application.Json)
                setBody(bodyJson)
            }
        }
        val text = response.bodyAsText()
        if (!response.status.isSuccess()) {
            val parsed = runCatching { NimueJson.decodeFromString<ApiErrorEnvelope>(text) }.getOrNull()
            val err: ApiErrorBody? = parsed?.error
            throw ApiException(
                response.status.value,
                err?.code,
                err?.message ?: "Request failed (${response.status.value})",
            )
        }
        return NimueJson.decodeFromString<T>(text)
    }

    private suspend fun requestBytes(path: String, bodyJson: String): ByteArray {
        val token = store.token ?: throw ApiException(401, "unauthorized", "Not signed in")
        val response = client.request("${baseUrl()}/api$path") {
            method = HttpMethod.Post
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(bodyJson)
        }
        if (!response.status.isSuccess()) {
            val text = response.bodyAsText()
            val parsed = runCatching { NimueJson.decodeFromString<ApiErrorEnvelope>(text) }.getOrNull()
            throw ApiException(
                response.status.value,
                parsed?.error?.code,
                parsed?.error?.message ?: "Request failed (${response.status.value})",
            )
        }
        return response.readRawBytes()
    }

    private inline fun <reified B> encode(body: B): String = NimueJson.encodeToString(body)

    // ---- Auth --------------------------------------------------------------

    suspend fun login(serverUrl: String, email: String, password: String): LoginResponse {
        val body = encode(LoginRequest(email = email, password = password, client = "android"))
        return requestWithBase(
            HttpMethod.Post,
            "/auth/login",
            body,
            baseUrl(serverUrl),
            token = null,
        )
    }

    suspend fun register(serverUrl: String, email: String, password: String, timezone: String): LoginResponse {
        val body = encode(
            RegisterRequest(email = email, password = password, timezone = timezone, client = "android"),
        )
        return requestWithBase(
            HttpMethod.Post,
            "/auth/register",
            body,
            baseUrl(serverUrl),
            token = null,
        )
    }

    suspend fun me(): AuthMeResponse = request(HttpMethod.Get, "/auth/me")

    suspend fun logout() {
        runCatching { request<JsonElement>(HttpMethod.Post, "/auth/logout", "{}") }
    }

    // ---- Settings ----------------------------------------------------------

    suspend fun settings(): SettingsResponse = request(HttpMethod.Get, "/settings")

    suspend fun patchSettings(body: SettingsPatchBody): SettingsPatchResponse =
        request(HttpMethod.Patch, "/settings", encode(body))

    suspend fun putKey(key: String): JsonElement =
        request(HttpMethod.Put, "/settings/openrouter-key", encode(OpenRouterKeyBody(key)))

    suspend fun deleteKey(): JsonElement = request(HttpMethod.Delete, "/settings/openrouter-key")

    suspend fun verifyKey(): KeyVerifyResponse =
        request(HttpMethod.Post, "/settings/verify-key", "{}")

    suspend fun latestUpdate(repo: String?): AppUpdateDto {
        val path = if (repo.isNullOrBlank()) {
            "/update/latest"
        } else {
            "/update/latest?repo=${URLEncoder.encode(repo, "UTF-8")}"
        }
        return request(HttpMethod.Get, path)
    }

    // ---- Sync --------------------------------------------------------------

    suspend fun sync(since: String?): SyncResponse {
        val path = if (since.isNullOrBlank()) "/sync" else "/sync?since=${URLEncoder.encode(since, "UTF-8")}"
        return request(HttpMethod.Get, path)
    }

    // ---- Tasks -------------------------------------------------------------

    suspend fun tasks(): TasksResponse = request(HttpMethod.Get, "/tasks")

    suspend fun createTask(body: CreateTaskBody): TaskResponse =
        request(HttpMethod.Post, "/tasks", encode(body))

    fun updateTaskBodyJson(body: UpdateTaskBody): String {
        val obj = buildJsonObject {
            put("title", body.title)
            put("description", body.description)
            put("categoryId", body.categoryId?.let { JsonPrimitive(it) } ?: JsonNull)
            put("priority", body.priority)
            put("dueAt", body.dueAt?.let { JsonPrimitive(it) } ?: JsonNull)
            put("scheduledStart", body.scheduledStart?.let { JsonPrimitive(it) } ?: JsonNull)
            put("scheduledEnd", body.scheduledEnd?.let { JsonPrimitive(it) } ?: JsonNull)
            put("allDay", body.allDay)
            put("recurrenceRule", body.recurrenceRule?.let { JsonPrimitive(it) } ?: JsonNull)
            put("recurrenceTimezone", body.recurrenceTimezone?.let { JsonPrimitive(it) } ?: JsonNull)
            put("reminderSpec", NimueJson.encodeToJsonElement<List<ReminderSpecDto>>(body.reminderSpec))
            put("highlighted", body.highlighted)
        }
        return obj.toString()
    }

    suspend fun updateTask(id: String, body: UpdateTaskBody): TaskResponse =
        request(HttpMethod.Patch, "/tasks/$id", updateTaskBodyJson(body))

    suspend fun completeTask(id: String, occurrenceKey: String? = null): TaskResponse =
        request(HttpMethod.Post, "/tasks/$id/complete", encode(CompleteBody(occurrenceKey)))

    suspend fun reopenTask(id: String): TaskResponse =
        request(HttpMethod.Post, "/tasks/$id/reopen", "{}")

    suspend fun deleteTask(id: String) {
        request<JsonElement>(HttpMethod.Delete, "/tasks/$id")
    }

    // ---- Categories --------------------------------------------------------

    suspend fun createCategory(name: String, color: String): CategoryResponse =
        request(HttpMethod.Post, "/categories", encode(CategoryCreateBody(name = name, color = color)))

    suspend fun deleteCategory(id: String) {
        request<JsonElement>(HttpMethod.Delete, "/categories/$id")
    }

    // ---- Events ------------------------------------------------------------

    suspend fun events(): EventsResponse = request(HttpMethod.Get, "/events")

    suspend fun createEvent(body: CreateEventBody): EventResponse =
        request(HttpMethod.Post, "/events", encode(body))

    suspend fun updateEvent(id: String, body: CreateEventBody): EventResponse {
        val obj = buildJsonObject {
            put("title", body.title)
            put("description", body.description)
            put("location", body.location?.let { JsonPrimitive(it) } ?: JsonNull)
            put("startsAt", body.startsAt)
            put("endsAt", body.endsAt?.let { JsonPrimitive(it) } ?: JsonNull)
            put("allDay", body.allDay)
            put("categoryId", body.categoryId?.let { JsonPrimitive(it) } ?: JsonNull)
            put("recurrenceRule", body.recurrenceRule?.let { JsonPrimitive(it) } ?: JsonNull)
            put("recurrenceTimezone", body.recurrenceTimezone?.let { JsonPrimitive(it) } ?: JsonNull)
            put("reminderSpec", NimueJson.encodeToJsonElement<List<ReminderSpecDto>>(body.reminderSpec))
        }
        return request(HttpMethod.Patch, "/events/$id", obj.toString())
    }

    suspend fun deleteEvent(id: String) {
        request<JsonElement>(HttpMethod.Delete, "/events/$id")
    }

    // ---- Clarifications ----------------------------------------------------

    suspend fun clarifications(): ClarificationsResponse = request(HttpMethod.Get, "/clarifications")

    suspend fun addClarification(rawText: String): ClarificationResponse {
        val obj = buildJsonObject { put("rawText", rawText) }
        return request(HttpMethod.Post, "/clarifications", obj.toString())
    }

    suspend fun dismissClarification(id: String): ClarificationResponse =
        request(HttpMethod.Delete, "/clarifications/$id")

    suspend fun promoteClarification(id: String, body: PromoteClarificationBody): PromoteClarificationResponse =
        request(HttpMethod.Post, "/clarifications/$id/promote", encode(body))

    // ---- AI ----------------------------------------------------------------

    suspend fun capture(text: String, source: String = "manual", mode: String = "auto"): CaptureResponse =
        request(HttpMethod.Post, "/capture", encode(CaptureRequest(text, source, mode)))

    suspend fun chat(message: String, conversationId: String?): ChatResponse =
        request(HttpMethod.Post, "/chat", encode(ChatRequest(conversationId, message)))

    private suspend fun streamSse(
        path: String,
        bodyJson: String,
        onEvent: (String, String) -> Unit,
    ) {
        val token = store.token ?: throw ApiException(401, "unauthorized", "Not signed in")
        val base = baseUrl()
        client.preparePost("$base/api$path") {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(bodyJson)
        }.execute { response ->
            if (!response.status.isSuccess()) {
                val text = response.bodyAsText()
                val parsed = runCatching { NimueJson.decodeFromString<ApiErrorEnvelope>(text) }.getOrNull()
                throw ApiException(
                    response.status.value,
                    parsed?.error?.code,
                    parsed?.error?.message ?: "Request failed (${response.status.value})",
                )
            }
            val channel = response.bodyAsChannel()
            var eventName = "message"
            val dataLines = mutableListOf<String>()
            while (true) {
                val line = channel.readUTF8Line() ?: break
                if (line.isEmpty()) {
                    if (dataLines.isNotEmpty()) {
                        onEvent(eventName, dataLines.joinToString("\n"))
                        dataLines.clear()
                    }
                    eventName = "message"
                } else if (line.startsWith("event:")) {
                    eventName = line.removePrefix("event:").trim()
                } else if (line.startsWith("data:")) {
                    dataLines.add(line.removePrefix("data:").trim())
                }
            }
            if (dataLines.isNotEmpty()) onEvent(eventName, dataLines.joinToString("\n"))
        }
    }

    suspend fun chatStream(
        message: String,
        conversationId: String?,
        voiceMode: Boolean,
        onDelta: (String) -> Unit,
        onDone: (ChatResponse) -> Unit,
    ) {
        streamSse("/chat/stream", encode(ChatRequest(conversationId, message, voiceMode))) { event, data ->
            when (event) {
                "delta" -> {
                    val delta = runCatching { NimueJson.decodeFromString<StreamDelta>(data) }.getOrNull()
                    if (delta != null && delta.text.isNotEmpty()) onDelta(delta.text)
                }
                "done" -> {
                    val payload = runCatching { NimueJson.decodeFromString<ChatResponse>(data) }.getOrNull()
                    if (payload != null) onDone(payload)
                }
                "error" -> {
                    val err = runCatching { NimueJson.decodeFromString<StreamError>(data) }.getOrNull()
                    throw ApiException(500, err?.code, err?.message ?: "Chat stream failed")
                }
            }
        }
    }

    suspend fun reviewStream(
        scope: String,
        conversationId: String?,
        mode: String,
        onDelta: (String) -> Unit,
        onDone: (ReviewResponse) -> Unit,
    ) {
        streamSse("/review/stream", encode(ReviewRequest(conversationId, scope, mode))) { event, data ->
            when (event) {
                "delta" -> {
                    val delta = runCatching { NimueJson.decodeFromString<StreamDelta>(data) }.getOrNull()
                    if (delta != null && delta.text.isNotEmpty()) onDelta(delta.text)
                }
                "done" -> {
                    val payload = runCatching { NimueJson.decodeFromString<ReviewResponse>(data) }.getOrNull()
                    if (payload != null) onDone(payload)
                }
                "error" -> {
                    val err = runCatching { NimueJson.decodeFromString<StreamError>(data) }.getOrNull()
                    throw ApiException(500, err?.code, err?.message ?: "Review stream failed")
                }
            }
        }
    }

    suspend fun conversations(): ConversationsResponse = request(HttpMethod.Get, "/conversations")

    suspend fun conversationMessages(id: String): ConversationMessagesResponse =
        request(HttpMethod.Get, "/conversations/$id")

    suspend fun pendingActions(): PendingActionsResponse = request(HttpMethod.Get, "/actions/pending")

    suspend fun confirmAction(id: String): ActionResolveResponse =
        request(HttpMethod.Post, "/actions/$id/confirm", "{}")

    suspend fun rejectAction(id: String): ActionResolveResponse =
        request(HttpMethod.Post, "/actions/$id/reject", "{}")

    suspend fun review(scope: String, conversationId: String?): ReviewResponse =
        request(HttpMethod.Post, "/review", encode(ReviewRequest(conversationId, scope)))

    suspend fun tts(text: String): ByteArray =
        requestBytes("/review/tts", encode(TtsRequest(text)))

    // ---- Account / usage / danger -----------------------------------------

    suspend fun usage(days: Int = 30): UsageResponse = request(HttpMethod.Get, "/usage?days=$days")

    suspend fun memories(): MemoriesResponse = request(HttpMethod.Get, "/memories")

    suspend fun systemEvents(): SystemEventsResponse = request(HttpMethod.Get, "/system-events")

    suspend fun deleteMemory(id: String) {
        request<JsonElement>(HttpMethod.Delete, "/memories/$id")
    }

    suspend fun dangerCondense(password: String): CondenseResponse =
        request(HttpMethod.Post, "/danger/condense", encode(DangerBody(password)))

    suspend fun dangerClearHistory(password: String): ClearHistoryResponse =
        request(HttpMethod.Post, "/danger/clear-history", encode(DangerBody(password)))

    // ---- Internal helpers for the offline queue ---------------------------

    suspend fun replayMutation(method: String, path: String, bodyJson: String?): JsonObject {
        val httpMethod = when (method.uppercase()) {
            "POST" -> HttpMethod.Post
            "PATCH" -> HttpMethod.Patch
            "PUT" -> HttpMethod.Put
            "DELETE" -> HttpMethod.Delete
            else -> HttpMethod.Get
        }
        val response = client.request("${baseUrl()}/api$path") {
            this.method = httpMethod
            header(HttpHeaders.Authorization, "Bearer ${store.token}")
            if (bodyJson != null) {
                contentType(ContentType.Application.Json)
                setBody(bodyJson)
            }
        }
        val text = response.bodyAsText()
        if (!response.status.isSuccess()) {
            val parsed = runCatching { NimueJson.decodeFromString<ApiErrorEnvelope>(text) }.getOrNull()
            throw ApiException(response.status.value, parsed?.error?.code, parsed?.error?.message ?: "Request failed")
        }
        return runCatching { NimueJson.decodeFromString<JsonObject>(text) }.getOrDefault(JsonObject(emptyMap()))
    }
}
