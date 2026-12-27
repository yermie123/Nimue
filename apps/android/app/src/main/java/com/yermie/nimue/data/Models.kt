package com.yermie.nimue.data

import kotlinx.serialization.Serializable

@Serializable
data class ApiErrorEnvelope(val error: ApiErrorBody? = null)

@Serializable
data class ApiErrorBody(val code: String? = null, val message: String? = null)

class ApiException(val status: Int, val code: String?, message: String) : Exception(message)

@Serializable
data class ReminderSpecDto(
    val id: String,
    val mode: String = "relative",
    val offsetMinutes: Int? = null,
    val at: String? = null,
    val label: String? = null,
)

@Serializable
data class QuietHoursDto(
    val enabled: Boolean = false,
    val start: String = "22:00",
    val end: String = "07:00",
)

@Serializable
data class ReviewScheduleDto(
    val enabled: Boolean = false,
    val morningTime: String = "08:00",
    val eveningTime: String = "20:30",
)

@Serializable
data class PeriodicNotificationsDto(
    val enabled: Boolean = false,
    val times: List<String> = listOf("08:30", "18:30"),
)

@Serializable
data class UserSettingsDto(
    val chatModel: String = "deepseek/deepseek-v4.1-flash-1214",
    val voiceModel: String = "google/gemini-3.5-flash-lite",
    val ttsModel: String = "google/gemini-3.8-flash-lite-tts",
    val ttsVoice: String = "Leda",
    val ttsInstructions: String = "Speak with a natural British accent.",
    val sttModel: String = "qwen/qwen-audio-3.1-asr-flash",
    val timezone: String = "UTC",
    val conversationStyle: String = "concise",
    val customInstructions: String = "",
    val defaultReminderOffsets: List<Int> = listOf(0, 10, 60, 1440),
    val quietHours: QuietHoursDto = QuietHoursDto(),
    val reviewSchedule: ReviewScheduleDto = ReviewScheduleDto(),
    val periodicNotifications: PeriodicNotificationsDto = PeriodicNotificationsDto(),
)

@Serializable
data class PublicUserDto(
    val id: String = "",
    val email: String = "",
    val settings: UserSettingsDto = UserSettingsDto(),
    val hasOpenRouterKey: Boolean = false,
    val openRouterKeyHint: String? = null,
    val createdAt: String = "",
)

@Serializable
data class LoginRequest(
    val email: String,
    val password: String,
    val client: String = "android",
    val deviceName: String = "Android device",
)

@Serializable
data class RegisterRequest(
    val email: String,
    val password: String,
    val timezone: String,
    val client: String = "android",
    val deviceName: String = "Android device",
)

@Serializable
data class LoginResponse(
    val user: PublicUserDto = PublicUserDto(),
    val deviceToken: String? = null,
    val deviceTokenExpiresAt: String? = null,
)

@Serializable
data class AuthMeResponse(val user: PublicUserDto = PublicUserDto())

@Serializable
data class SettingsResponse(
    val settings: UserSettingsDto = UserSettingsDto(),
    val hasOpenRouterKey: Boolean = false,
    val openRouterKeyHint: String? = null,
    val openRouterKeyUpdatedAt: String? = null,
)

@Serializable
data class SettingsPatchBody(
    val chatModel: String? = null,
    val voiceModel: String? = null,
    val ttsModel: String? = null,
    val ttsVoice: String? = null,
    val ttsInstructions: String? = null,
    val sttModel: String? = null,
    val timezone: String? = null,
    val conversationStyle: String? = null,
    val customInstructions: String? = null,
    val defaultReminderOffsets: List<Int>? = null,
    val quietHours: QuietHoursDto? = null,
    val reviewSchedule: ReviewScheduleDto? = null,
    val periodicNotifications: PeriodicNotificationsDto? = null,
)

@Serializable
data class SettingsPatchResponse(
    val settings: UserSettingsDto = UserSettingsDto(),
    val user: PublicUserDto? = null,
)

@Serializable
data class OpenRouterKeyBody(val key: String)

@Serializable
data class KeyVerifyResponse(
    val valid: Boolean = false,
    val label: String? = null,
    val usage: Double? = null,
    val limit: Double? = null,
)

@Serializable
data class CategoryDto(
    val id: String,
    val userId: String = "",
    val name: String = "",
    val color: String = "#7c9cff",
    val icon: String = "tag",
    val sortOrder: Int = 0,
    val isDefault: Boolean = false,
    val createdAt: String = "",
    val updatedAt: String = "",
    val deletedAt: String? = null,
)

@Serializable
data class CategoriesResponse(val categories: List<CategoryDto> = emptyList())

@Serializable
data class CategoryResponse(val category: CategoryDto)

@Serializable
data class CategoryCreateBody(
    val name: String,
    val color: String = "#7c9cff",
    val icon: String = "tag",
    val sortOrder: Int = 0,
)

@Serializable
data class TaskDto(
    val id: String,
    val userId: String = "",
    val categoryId: String? = null,
    val title: String = "",
    val description: String = "",
    val status: String = "todo",
    val priority: String = "medium",
    val dueAt: String? = null,
    val scheduledStart: String? = null,
    val scheduledEnd: String? = null,
    val allDay: Boolean = false,
    val recurrenceRule: String? = null,
    val recurrenceTimezone: String? = null,
    val reminderSpec: List<ReminderSpecDto> = emptyList(),
    val reminderMessage: String? = null,
    val reminderMessages: List<String> = emptyList(),
    val highlighted: Boolean = false,
    val aiConfidence: Double? = null,
    val source: String = "manual",
    val completedAt: String? = null,
    val createdAt: String = "",
    val updatedAt: String = "",
    val deletedAt: String? = null,
)

@Serializable
data class TasksResponse(val tasks: List<TaskDto> = emptyList())

@Serializable
data class TaskResponse(val task: TaskDto)

@Serializable
data class CreateTaskBody(
    val title: String,
    val description: String = "",
    val categoryId: String? = null,
    val priority: String = "medium",
    val dueAt: String? = null,
    val scheduledStart: String? = null,
    val scheduledEnd: String? = null,
    val allDay: Boolean = false,
    val recurrenceRule: String? = null,
    val recurrenceTimezone: String? = null,
    val reminderSpec: List<ReminderSpecDto> = emptyList(),
    val highlighted: Boolean = false,
    val source: String = "manual",
)

@Serializable
data class UpdateTaskBody(
    val title: String,
    val description: String,
    val categoryId: String? = null,
    val priority: String = "medium",
    val dueAt: String? = null,
    val scheduledStart: String? = null,
    val scheduledEnd: String? = null,
    val allDay: Boolean = false,
    val recurrenceRule: String? = null,
    val recurrenceTimezone: String? = null,
    val reminderSpec: List<ReminderSpecDto> = emptyList(),
    val highlighted: Boolean = false,
)

@Serializable
data class CompleteBody(val occurrenceKey: String? = null)

@Serializable
data class EventDto(
    val id: String,
    val userId: String = "",
    val categoryId: String? = null,
    val title: String = "",
    val description: String = "",
    val location: String? = null,
    val startsAt: String = "",
    val endsAt: String? = null,
    val allDay: Boolean = false,
    val recurrenceRule: String? = null,
    val recurrenceTimezone: String? = null,
    val reminderSpec: List<ReminderSpecDto> = emptyList(),
    val reminderMessage: String? = null,
    val reminderMessages: List<String> = emptyList(),
    val createdAt: String = "",
    val updatedAt: String = "",
    val deletedAt: String? = null,
)

@Serializable
data class EventsResponse(val events: List<EventDto> = emptyList())

@Serializable
data class EventResponse(val event: EventDto)

@Serializable
data class CreateEventBody(
    val title: String,
    val description: String = "",
    val location: String? = null,
    val startsAt: String,
    val endsAt: String? = null,
    val allDay: Boolean = false,
    val categoryId: String? = null,
    val recurrenceRule: String? = null,
    val recurrenceTimezone: String? = null,
    val reminderSpec: List<ReminderSpecDto> = emptyList(),
)

@Serializable
data class ClarificationDto(
    val id: String,
    val userId: String = "",
    val rawText: String = "",
    val status: String = "pending",
    val aiNotes: String? = null,
    val resolvedTaskId: String? = null,
    val createdAt: String = "",
    val resolvedAt: String? = null,
)

@Serializable
data class ClarificationsResponse(val clarifications: List<ClarificationDto> = emptyList())

@Serializable
data class ClarificationResponse(val clarification: ClarificationDto)

@Serializable
data class PromoteClarificationBody(
    val title: String? = null,
    val description: String? = null,
    val categoryId: String? = null,
)

@Serializable
data class PromoteClarificationResponse(
    val clarification: ClarificationDto? = null,
    val task: TaskDto? = null,
)

@Serializable
data class AppUpdateDto(
    val version: String = "",
    val tagName: String = "",
    val downloadUrl: String = "",
    val notes: String = "",
    val htmlUrl: String? = null,
    val publishedAt: String? = null,
    val checkedAt: String? = null,
)

@Serializable
data class UpdateCacheDto(
    val repo: String,
    val checkedAt: Long,
    val version: String,
    val tagName: String,
    val downloadUrl: String,
    val notes: String = "",
)

@Serializable
data class SyncResponse(
    val serverTime: String = "",
    val settings: UserSettingsDto? = null,
    val categories: List<CategoryDto> = emptyList(),
    val tasks: List<TaskDto> = emptyList(),
    val events: List<EventDto> = emptyList(),
    val clarifications: List<ClarificationDto> = emptyList(),
    val pendingActions: List<PendingActionDto> = emptyList(),
)

@Serializable
data class CaptureRequest(val text: String, val source: String = "manual", val mode: String = "auto")

@Serializable
data class CaptureResponse(
    val kind: String = "clarification",
    val task: TaskDto? = null,
    val clarification: ClarificationDto? = null,
)

@Serializable
data class ChatRequest(
    val conversationId: String? = null,
    val message: String,
    val voiceMode: Boolean = false,
)

@Serializable
data class MessageDto(
    val id: String,
    val conversationId: String = "",
    val role: String = "assistant",
    val content: String = "",
    val model: String? = null,
    val promptTokens: Int = 0,
    val completionTokens: Int = 0,
    val createdAt: String = "",
)

@Serializable
data class PendingActionDto(
    val id: String,
    val conversationId: String? = null,
    val toolName: String = "",
    val summary: String = "",
    val status: String = "pending",
    val createdAt: String = "",
)

@Serializable
data class ChatResponse(
    val conversationId: String = "",
    val message: MessageDto? = null,
    val pendingActions: List<PendingActionDto> = emptyList(),
)

@Serializable
data class ConversationDto(
    val id: String,
    val title: String? = null,
    val lastMessageAt: String = "",
    val createdAt: String = "",
)

@Serializable
data class ConversationsResponse(val conversations: List<ConversationDto> = emptyList())

@Serializable
data class ConversationMessagesResponse(
    val conversation: ConversationDto? = null,
    val messages: List<MessageDto> = emptyList(),
    val memories: List<MemoryDto> = emptyList(),
)

@Serializable
data class StreamDelta(val text: String = "")

@Serializable
data class StreamError(val code: String? = null, val message: String? = null)

@Serializable
data class ReviewRequest(
    val conversationId: String? = null,
    val scope: String = "today",
    val mode: String = "full",
)

@Serializable
data class ReviewResponse(
    val conversationId: String = "",
    val script: String = "",
    val model: String = "",
    val message: MessageDto? = null,
    val reviewedTaskIds: List<String> = emptyList(),
    val clarificationIds: List<String> = emptyList(),
)

@Serializable
data class TtsRequest(val text: String, val taskId: String? = null)

@Serializable
data class TranscribeRequest(val audioBase64: String, val mimeType: String = "audio/wav")

@Serializable
data class TranscribeResponse(val text: String = "", val model: String? = null)

@Serializable
data class PendingActionsResponse(val actions: List<PendingActionDto> = emptyList())

@Serializable
data class ActionResolveResponse(val action: PendingActionDto? = null)

@Serializable
data class UsageTotals(
    val calls: Int = 0,
    val promptTokens: Int = 0,
    val completionTokens: Int = 0,
    val characters: Int = 0,
    val costUsd: Double? = null,
)

@Serializable
data class UsageKindRow(
    val kind: String = "",
    val calls: Int = 0,
    val promptTokens: Int = 0,
    val completionTokens: Int = 0,
    val characters: Int = 0,
    val costUsd: Double? = null,
)

@Serializable
data class UsageSummary(val days: Int = 30, val totals: UsageTotals = UsageTotals(), val byKind: List<UsageKindRow> = emptyList())

@Serializable
data class UsageRow(
    val id: String,
    val kind: String = "",
    val model: String? = null,
    val promptTokens: Int = 0,
    val completionTokens: Int = 0,
    val characters: Int = 0,
    val costUsd: Double? = null,
    val createdAt: String = "",
)

@Serializable
data class UsageResponse(val summary: UsageSummary = UsageSummary(), val recent: List<UsageRow> = emptyList())

@Serializable
data class MemoryDto(
    val id: String,
    val conversationId: String? = null,
    val kind: String = "",
    val content: String = "",
    val createdAt: String = "",
)

@Serializable
data class MemoriesResponse(val memories: List<MemoryDto> = emptyList())

@Serializable
data class SystemEventDto(
    val id: String,
    val kind: String = "",
    val detail: Map<String, String> = emptyMap(),
    val createdAt: String = "",
)

@Serializable
data class SystemEventsResponse(val events: List<SystemEventDto> = emptyList())

@Serializable
data class DangerBody(val password: String, val conversationId: String? = null)

@Serializable
data class ClearHistoryResponse(
    val ok: Boolean = true,
    val deletedConversations: Int = 0,
    val deletedMessages: Int = 0,
    val deletedMemories: Int = 0,
)

@Serializable
data class CondenseResponse(val results: List<CondenseResultDto> = emptyList())

@Serializable
data class CondenseResultDto(
    val conversationId: String = "",
    val condensed: Boolean = false,
    val reason: String? = null,
    val summarizedMessages: Int? = null,
)
