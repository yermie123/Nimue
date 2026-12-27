package com.yermie.nimue.data.repo

import android.content.Context
import com.yermie.nimue.data.ActionResolveResponse
import com.yermie.nimue.data.ApiException
import com.yermie.nimue.data.AppUpdateDto
import com.yermie.nimue.data.AuthMeResponse
import com.yermie.nimue.data.CaptureResponse
import com.yermie.nimue.data.ChatResponse
import com.yermie.nimue.data.ClarificationResponse
import com.yermie.nimue.data.ClearHistoryResponse
import com.yermie.nimue.data.CondenseResponse
import com.yermie.nimue.data.ConversationMessagesResponse
import com.yermie.nimue.data.CreateEventBody
import com.yermie.nimue.data.EventResponse
import com.yermie.nimue.data.KeyVerifyResponse
import com.yermie.nimue.data.MemoriesResponse
import com.yermie.nimue.data.NimueJson
import com.yermie.nimue.data.PendingActionsResponse
import com.yermie.nimue.data.PromoteClarificationBody
import com.yermie.nimue.data.PromoteClarificationResponse
import com.yermie.nimue.data.PublicUserDto
import com.yermie.nimue.data.ReminderSpecDto
import com.yermie.nimue.data.ReviewResponse
import com.yermie.nimue.data.SettingsPatchBody
import com.yermie.nimue.data.SettingsPatchResponse
import com.yermie.nimue.data.SettingsResponse
import com.yermie.nimue.data.SyncResponse
import com.yermie.nimue.data.SystemEventsResponse
import com.yermie.nimue.data.TaskDto
import com.yermie.nimue.data.TaskResponse
import com.yermie.nimue.data.UsageResponse
import com.yermie.nimue.data.UpdateTaskBody
import com.yermie.nimue.data.local.CategoryEntity
import com.yermie.nimue.data.local.ClarificationEntity
import com.yermie.nimue.data.local.EventEntity
import com.yermie.nimue.data.local.NimueDatabase
import com.yermie.nimue.data.local.PendingMutationEntity
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.local.toDto
import com.yermie.nimue.data.local.toEntity
import com.yermie.nimue.data.remote.NimueApi
import com.yermie.nimue.data.session.SessionStore
import com.yermie.nimue.reminders.ReminderScheduler
import com.yermie.nimue.widget.WidgetUpdater
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.Instant
import java.util.TimeZone
import java.util.UUID

class NimueRepository private constructor(context: Context) {
    private val appContext = context.applicationContext
    val store = SessionStore(appContext)
    private val api = NimueApi(store)
    private val db = NimueDatabase.getInstance(appContext)
    private val taskDao = db.taskDao()
    private val categoryDao = db.categoryDao()
    private val eventDao = db.eventDao()
    private val clarificationDao = db.clarificationDao()
    private val mutationDao = db.mutationDao()

    fun isLoggedIn(): Boolean = store.isLoggedIn()
    fun hasOpenRouterKey(): Boolean = store.hasOpenRouterKey

    fun observeTasks(): Flow<List<TaskEntity>> = taskDao.observeAll()
    fun observeOpenTasks(): Flow<List<TaskEntity>> = taskDao.observeOpen()
    fun observeCategories(): Flow<List<CategoryEntity>> = categoryDao.observeAll()
    fun observeEvents(): Flow<List<EventEntity>> = eventDao.observeAll()
    fun observeClarifications(): Flow<List<ClarificationEntity>> = clarificationDao.observeAll()
    fun observePendingMutationCount(): Flow<Int> = mutationDao.observeCount()

    private fun normalizeServerUrl(input: String): String {
        val trimmed = input.trim().trimEnd('/')
        return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
    }

    suspend fun login(
        serverUrl: String,
        email: String,
        password: String,
        register: Boolean,
    ): PublicUserDto {
        val normalized = normalizeServerUrl(serverUrl)
        val res = if (register) {
            api.register(normalized, email.trim(), password, TimeZone.getDefault().id)
        } else {
            api.login(normalized, email.trim(), password)
        }
        val token = res.deviceToken
            ?: throw ApiException(500, "no_token", "Server did not return a device token")
        store.saveAuth(normalized, token, res.user.id, res.user.email, res.user.settings, res.user.hasOpenRouterKey)
        runCatching { sync() }
        return res.user
    }

    suspend fun logout() {
        api.logout()
        withContext(Dispatchers.IO) {
            runCatching { db.clearAllTables() }
        }
        store.clearAuth()
        WidgetUpdater.update(appContext)
    }

    suspend fun me(): AuthMeResponse {
        val res = api.me()
        store.saveSettings(res.user.settings)
        store.hasOpenRouterKey = res.user.hasOpenRouterKey
        store.userEmail = res.user.email
        return res
    }

    // ---- Sync --------------------------------------------------------------

    private suspend fun applySync(res: SyncResponse) {
        if (res.settings != null) store.saveSettings(res.settings)
        if (res.categories.isNotEmpty()) categoryDao.upsertAll(res.categories.map { it.toEntity() })
        if (res.tasks.isNotEmpty()) taskDao.upsertAll(res.tasks.map { it.toEntity() })
        if (res.events.isNotEmpty()) eventDao.upsertAll(res.events.map { it.toEntity() })
        if (res.clarifications.isNotEmpty()) clarificationDao.upsertAll(res.clarifications.map { it.toEntity() })
    }

    private fun isRetryable(err: Exception): Boolean =
        err !is ApiException || err.status >= 500 || err.status == 408 || err.status == 429

    suspend fun sync() {
        if (!store.isLoggedIn()) return
        val since = store.lastSync
        var response = api.sync(since)
        applySync(response)

        var replayed = false
        for (mutation in mutationDao.getAll()) {
            try {
                val result = api.replayMutation(mutation.method, mutation.path, mutation.bodyJson)
                val localId = mutation.localId
                if (localId != null) {
                    if (mutation.method.equals("POST", true) && mutation.path == "/tasks") {
                        val parsed = runCatching {
                            NimueJson.decodeFromString<TaskResponse>(result.toString())
                        }.getOrNull()
                        taskDao.deleteHard(localId)
                        parsed?.task?.let { taskDao.upsert(it.toEntity()) }
                    } else if (mutation.method.equals("POST", true) && mutation.path == "/clarifications") {
                        val parsed = runCatching {
                            NimueJson.decodeFromString<ClarificationResponse>(result.toString())
                        }.getOrNull()
                        clarificationDao.deleteHard(localId)
                        parsed?.clarification?.let { clarificationDao.upsert(it.toEntity()) }
                    }
                }
                mutationDao.delete(mutation.id)
                replayed = true
            } catch (err: Exception) {
                if (!isRetryable(err)) {
                    mutationDao.delete(mutation.id)
                } else {
                    mutationDao.markFailed(mutation.id, err.message ?: "error")
                    throw err
                }
            }
        }
        if (replayed) {
            response = api.sync(since)
            applySync(response)
        }
        store.lastSync = response.serverTime
        rescheduleFromLocal()
        WidgetUpdater.update(appContext)
    }

    suspend fun rescheduleFromLocal() {
        runCatching {
            ReminderScheduler.reschedule(
                context = appContext,
                settings = store.settings(),
                tasks = taskDao.getAll(),
                events = eventDao.getAll(),
            )
        }
    }

    private suspend fun afterLocalChange() {
        rescheduleFromLocal()
        WidgetUpdater.update(appContext)
    }

    // ---- Tasks -------------------------------------------------------------

    suspend fun createTask(
        title: String,
        description: String = "",
        categoryId: String? = null,
        priority: String = "medium",
        dueAt: String? = null,
        scheduledStart: String? = null,
        recurrenceRule: String? = null,
        reminderSpec: List<ReminderSpecDto> = emptyList(),
        highlighted: Boolean = false,
    ): TaskDto {
        val nowIso = Instant.now().toString()
        val localId = UUID.randomUUID().toString()
        val tz = store.settings().timezone
        val localTask = TaskEntity(
            id = localId,
            categoryId = categoryId,
            title = title,
            description = description,
            status = "todo",
            priority = priority,
            dueAt = dueAt,
            scheduledStart = scheduledStart,
            scheduledEnd = null,
            allDay = false,
            recurrenceRule = recurrenceRule,
            recurrenceTimezone = if (recurrenceRule != null) tz else null,
            reminderSpecJson = NimueJson.encodeToString(reminderSpec),
            reminderMessage = null,
            reminderMessagesJson = "[]",
            highlighted = highlighted,
            aiConfidence = null,
            source = "manual",
            completedAt = null,
            createdAt = nowIso,
            updatedAt = nowIso,
            deletedAt = null,
        )
        taskDao.upsert(localTask)
        val body = com.yermie.nimue.data.CreateTaskBody(
            title = title,
            description = description,
            categoryId = categoryId,
            priority = priority,
            dueAt = dueAt,
            scheduledStart = scheduledStart,
            recurrenceRule = recurrenceRule,
            recurrenceTimezone = localTask.recurrenceTimezone,
            reminderSpec = reminderSpec,
            highlighted = highlighted,
            source = "manual",
        )
        return try {
            val res = api.createTask(body)
            taskDao.deleteHard(localId)
            taskDao.upsert(res.task.toEntity())
            afterLocalChange()
            res.task
        } catch (err: Exception) {
            if (!isRetryable(err)) {
                taskDao.deleteHard(localId)
                throw err
            }
            mutationDao.insert(
                PendingMutationEntity(
                    method = "POST",
                    path = "/tasks",
                    bodyJson = NimueJson.encodeToString(body),
                    localId = localId,
                    createdAt = System.currentTimeMillis(),
                ),
            )
            afterLocalChange()
            localTask.toDto()
        }
    }

    fun toUpdateBody(task: TaskDto, highlightedOverride: Boolean? = null): UpdateTaskBody =
        UpdateTaskBody(
            title = task.title,
            description = task.description,
            categoryId = task.categoryId,
            priority = task.priority,
            dueAt = task.dueAt,
            scheduledStart = task.scheduledStart,
            scheduledEnd = task.scheduledEnd,
            allDay = task.allDay,
            recurrenceRule = task.recurrenceRule,
            recurrenceTimezone = task.recurrenceTimezone,
            reminderSpec = task.reminderSpec,
            highlighted = highlightedOverride ?: task.highlighted,
        )

    suspend fun updateTask(task: TaskDto, body: UpdateTaskBody) {
        val nowIso = Instant.now().toString()
        val optimistic = task.copy(
            title = body.title,
            description = body.description,
            categoryId = body.categoryId,
            priority = body.priority,
            dueAt = body.dueAt,
            scheduledStart = body.scheduledStart,
            scheduledEnd = body.scheduledEnd,
            allDay = body.allDay,
            recurrenceRule = body.recurrenceRule,
            recurrenceTimezone = body.recurrenceTimezone,
            reminderSpec = body.reminderSpec,
            highlighted = body.highlighted,
            updatedAt = nowIso,
        )
        taskDao.upsert(optimistic.toEntity())
        try {
            val res = api.updateTask(task.id, body)
            taskDao.upsert(res.task.toEntity())
        } catch (err: Exception) {
            if (!isRetryable(err)) {
                taskDao.upsert(task.toEntity())
                throw err
            }
            mutationDao.insert(
                PendingMutationEntity(
                    method = "PATCH",
                    path = "/tasks/${task.id}",
                    bodyJson = api.updateTaskBodyJson(body),
                    localId = null,
                    createdAt = System.currentTimeMillis(),
                ),
            )
        }
        afterLocalChange()
    }

    suspend fun toggleHighlight(task: TaskDto) {
        updateTask(task, toUpdateBody(task, highlightedOverride = !task.highlighted))
    }

    suspend fun completeTaskById(taskId: String) {
        val task = taskDao.getById(taskId) ?: return
        completeTask(task.toDto())
    }

    suspend fun completeTask(task: TaskDto) {
        val nowIso = Instant.now().toString()
        val optimistic = if (task.recurrenceRule != null) {
            task.copy(updatedAt = nowIso)
        } else {
            task.copy(status = "done", completedAt = nowIso, updatedAt = nowIso)
        }
        taskDao.upsert(optimistic.toEntity())
        try {
            val res = api.completeTask(task.id)
            taskDao.upsert(res.task.toEntity())
        } catch (err: Exception) {
            if (!isRetryable(err)) {
                taskDao.upsert(task.toEntity())
                throw err
            }
            mutationDao.insert(
                PendingMutationEntity(
                    method = "POST",
                    path = "/tasks/${task.id}/complete",
                    bodyJson = "{}",
                    localId = null,
                    createdAt = System.currentTimeMillis(),
                ),
            )
        }
        afterLocalChange()
    }

    suspend fun reopenTask(task: TaskDto) {
        val nowIso = Instant.now().toString()
        taskDao.upsert(task.copy(status = "todo", completedAt = null, updatedAt = nowIso).toEntity())
        try {
            val res = api.reopenTask(task.id)
            taskDao.upsert(res.task.toEntity())
        } catch (err: Exception) {
            if (!isRetryable(err)) {
                taskDao.upsert(task.toEntity())
                throw err
            }
            mutationDao.insert(
                PendingMutationEntity(
                    method = "POST",
                    path = "/tasks/${task.id}/reopen",
                    bodyJson = "{}",
                    localId = null,
                    createdAt = System.currentTimeMillis(),
                ),
            )
        }
        afterLocalChange()
    }

    suspend fun deleteTask(task: TaskDto) {
        val nowIso = Instant.now().toString()
        taskDao.upsert(task.copy(deletedAt = nowIso, updatedAt = nowIso).toEntity())
        try {
            api.deleteTask(task.id)
        } catch (err: Exception) {
            if (!isRetryable(err)) {
                taskDao.upsert(task.toEntity())
                throw err
            }
            mutationDao.insert(
                PendingMutationEntity(
                    method = "DELETE",
                    path = "/tasks/${task.id}",
                    bodyJson = null,
                    localId = null,
                    createdAt = System.currentTimeMillis(),
                ),
            )
        }
        afterLocalChange()
    }

    // ---- Categories --------------------------------------------------------

    suspend fun addCategory(name: String, color: String = "#8b9dff") {
        val res = api.createCategory(name, color)
        categoryDao.upsert(res.category.toEntity())
    }

    suspend fun deleteCategory(id: String) {
        api.deleteCategory(id)
        categoryDao.deleteHard(id)
        afterLocalChange()
    }

    // ---- Events ------------------------------------------------------------

    suspend fun createEvent(body: CreateEventBody): EventResponse {
        val res = api.createEvent(body)
        eventDao.upsert(res.event.toEntity())
        afterLocalChange()
        return res
    }

    suspend fun updateEvent(id: String, body: CreateEventBody): EventResponse {
        val res = api.updateEvent(id, body)
        eventDao.upsert(res.event.toEntity())
        afterLocalChange()
        return res
    }

    suspend fun deleteEvent(id: String) {
        api.deleteEvent(id)
        val existing = eventDao.getAll().firstOrNull { it.id == id }
        if (existing != null) {
            val nowIso = Instant.now().toString()
            eventDao.upsert(existing.copy(deletedAt = nowIso, updatedAt = nowIso))
        }
        afterLocalChange()
    }

    // ---- Clarifications ----------------------------------------------------

    suspend fun addClarification(rawText: String): ClarificationEntity {
        val nowIso = Instant.now().toString()
        val localId = UUID.randomUUID().toString()
        val local = ClarificationEntity(
            id = localId,
            rawText = rawText,
            status = "pending",
            aiNotes = null,
            resolvedTaskId = null,
            createdAt = nowIso,
            resolvedAt = null,
        )
        clarificationDao.upsert(local)
        return try {
            val res = api.addClarification(rawText)
            clarificationDao.deleteHard(localId)
            clarificationDao.upsert(res.clarification.toEntity())
            res.clarification.toEntity()
        } catch (err: Exception) {
            if (!isRetryable(err)) {
                clarificationDao.deleteHard(localId)
                throw err
            }
            val bodyJson = buildJsonObject { put("rawText", rawText) }.toString()
            mutationDao.insert(
                PendingMutationEntity(
                    method = "POST",
                    path = "/clarifications",
                    bodyJson = bodyJson,
                    localId = localId,
                    createdAt = System.currentTimeMillis(),
                ),
            )
            local
        }
    }

    suspend fun dismissClarification(id: String) {
        val existing = clarificationDao.getAll().firstOrNull { it.id == id } ?: return
        val nowIso = Instant.now().toString()
        clarificationDao.upsert(existing.copy(status = "dismissed", resolvedAt = nowIso))
        try {
            clarificationDao.upsert(api.dismissClarification(id).clarification.toEntity())
        } catch (err: Exception) {
            if (!isRetryable(err)) {
                clarificationDao.upsert(existing)
                throw err
            }
            mutationDao.insert(
                PendingMutationEntity(
                    method = "DELETE",
                    path = "/clarifications/$id",
                    bodyJson = null,
                    localId = null,
                    createdAt = System.currentTimeMillis(),
                ),
            )
        }
    }

    suspend fun promoteClarification(
        id: String,
        title: String?,
        categoryId: String?,
    ): PromoteClarificationResponse {
        val res = api.promoteClarification(
            id,
            PromoteClarificationBody(title = title?.takeIf { it.isNotBlank() }, categoryId = categoryId),
        )
        res.clarification?.let { clarificationDao.upsert(it.toEntity()) }
        res.task?.let { taskDao.upsert(it.toEntity()) }
        afterLocalChange()
        return res
    }

    // ---- AI ----------------------------------------------------------------

    suspend fun capture(text: String, mode: String = "auto", source: String = "manual"): CaptureResponse {
        val res = api.capture(text = text, source = source, mode = mode)
        res.task?.let { taskDao.upsert(it.toEntity()) }
        res.clarification?.let { clarificationDao.upsert(it.toEntity()) }
        afterLocalChange()
        return res
    }

    suspend fun chat(message: String, conversationId: String?): ChatResponse {
        val res = api.chat(message, conversationId)
        // Pull any tasks/events created or changed by assistant tools into local Room.
        runCatching { sync() }
        return res
    }

    suspend fun chatStream(
        message: String,
        conversationId: String?,
        voiceMode: Boolean,
        onDelta: (String) -> Unit,
        onDone: (ChatResponse) -> Unit,
    ) {
        api.chatStream(message, conversationId, voiceMode, onDelta, onDone)
        // Pull any tasks/events created or changed by assistant tools into local Room.
        runCatching { sync() }
    }

    suspend fun reviewStream(
        scope: String,
        conversationId: String?,
        mode: String,
        onDelta: (String) -> Unit,
        onDone: (ReviewResponse) -> Unit,
    ) {
        api.reviewStream(scope, conversationId, mode, onDelta, onDone)
    }

    suspend fun conversations() = api.conversations()

    suspend fun conversationMessages(id: String): ConversationMessagesResponse =
        api.conversationMessages(id)

    suspend fun pendingActions(): PendingActionsResponse = api.pendingActions()

    suspend fun confirmAction(id: String): ActionResolveResponse {
        val res = api.confirmAction(id)
        runCatching { sync() }
        return res
    }

    suspend fun rejectAction(id: String): ActionResolveResponse = api.rejectAction(id)

    suspend fun review(scope: String, conversationId: String?): ReviewResponse =
        api.review(scope, conversationId)

    suspend fun tts(text: String): ByteArray = api.tts(text)

    // ---- Settings ----------------------------------------------------------

    suspend fun refreshSettings(): SettingsResponse {
        val res = api.settings()
        store.saveSettings(res.settings)
        store.hasOpenRouterKey = res.hasOpenRouterKey
        return res
    }

    suspend fun patchSettings(body: SettingsPatchBody): SettingsPatchResponse {
        val res = api.patchSettings(body)
        store.saveSettings(res.settings)
        res.user?.let {
            store.userEmail = it.email
            store.hasOpenRouterKey = it.hasOpenRouterKey
        }
        rescheduleFromLocal()
        return res
    }

    suspend fun putKey(key: String) {
        api.putKey(key)
        store.hasOpenRouterKey = true
    }

    suspend fun deleteKey() {
        api.deleteKey()
        store.hasOpenRouterKey = false
    }

    suspend fun verifyKey(): KeyVerifyResponse = api.verifyKey()

    suspend fun latestUpdate(repo: String?): AppUpdateDto = api.latestUpdate(repo)

    // ---- Account / usage / danger -----------------------------------------

    suspend fun usage(days: Int = 30): UsageResponse = api.usage(days)
    suspend fun memories(): MemoriesResponse = api.memories()
    suspend fun systemEvents(): SystemEventsResponse = api.systemEvents()
    suspend fun deleteMemory(id: String) = api.deleteMemory(id)
    suspend fun dangerCondense(password: String): CondenseResponse = api.dangerCondense(password)
    suspend fun dangerClearHistory(password: String): ClearHistoryResponse = api.dangerClearHistory(password)

    companion object {
        @Volatile
        private var instance: NimueRepository? = null

        fun getInstance(context: Context): NimueRepository {
            return instance ?: synchronized(this) {
                instance ?: NimueRepository(context).also { instance = it }
            }
        }
    }
}
