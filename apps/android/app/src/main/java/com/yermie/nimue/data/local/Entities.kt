package com.yermie.nimue.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey
import com.yermie.nimue.data.CategoryDto
import com.yermie.nimue.data.ClarificationDto
import com.yermie.nimue.data.EventDto
import com.yermie.nimue.data.NimueJson
import com.yermie.nimue.data.ReminderSpecDto
import com.yermie.nimue.data.TaskDto
import kotlinx.serialization.encodeToString

@Entity(tableName = "tasks")
data class TaskEntity(
    @PrimaryKey val id: String,
    val categoryId: String?,
    val title: String,
    val description: String,
    val status: String,
    val priority: String,
    val dueAt: String?,
    val scheduledStart: String?,
    val scheduledEnd: String?,
    val allDay: Boolean,
    val recurrenceRule: String?,
    val recurrenceTimezone: String?,
    val reminderSpecJson: String,
    val reminderMessage: String?,
    val reminderMessagesJson: String,
    val highlighted: Boolean,
    val aiConfidence: Double?,
    val source: String,
    val completedAt: String?,
    val createdAt: String,
    val updatedAt: String,
    val deletedAt: String?,
)

@Entity(tableName = "categories")
data class CategoryEntity(
    @PrimaryKey val id: String,
    val name: String,
    val color: String,
    val icon: String,
    val sortOrder: Int,
    val isDefault: Boolean,
    val createdAt: String,
    val updatedAt: String,
    val deletedAt: String?,
)

@Entity(tableName = "events")
data class EventEntity(
    @PrimaryKey val id: String,
    val categoryId: String?,
    val title: String,
    val description: String,
    val location: String?,
    val startsAt: String,
    val endsAt: String?,
    val allDay: Boolean,
    val recurrenceRule: String?,
    val recurrenceTimezone: String?,
    val reminderSpecJson: String,
    val reminderMessage: String?,
    val reminderMessagesJson: String,
    val createdAt: String,
    val updatedAt: String,
    val deletedAt: String?,
)

@Entity(tableName = "clarifications")
data class ClarificationEntity(
    @PrimaryKey val id: String,
    val rawText: String,
    val status: String,
    val aiNotes: String?,
    val resolvedTaskId: String?,
    val createdAt: String,
    val resolvedAt: String?,
)

@Entity(tableName = "pending_mutations")
data class PendingMutationEntity(
    @PrimaryKey(autoGenerate = true) val id: Long = 0,
    val method: String,
    val path: String,
    val bodyJson: String?,
    val localId: String?,
    val createdAt: Long,
    val attempts: Int = 0,
    val lastError: String? = null,
)

fun decodeReminders(json: String): List<ReminderSpecDto> =
    runCatching { NimueJson.decodeFromString<List<ReminderSpecDto>>(json) }.getOrDefault(emptyList())

fun decodeMessages(json: String): List<String> =
    runCatching { NimueJson.decodeFromString<List<String>>(json) }.getOrDefault(emptyList())

fun TaskDto.toEntity(): TaskEntity = TaskEntity(
    id = id,
    categoryId = categoryId,
    title = title,
    description = description,
    status = status,
    priority = priority,
    dueAt = dueAt,
    scheduledStart = scheduledStart,
    scheduledEnd = scheduledEnd,
    allDay = allDay,
    recurrenceRule = recurrenceRule,
    recurrenceTimezone = recurrenceTimezone,
    reminderSpecJson = NimueJson.encodeToString(reminderSpec),
    reminderMessage = reminderMessage,
    reminderMessagesJson = NimueJson.encodeToString(reminderMessages),
    highlighted = highlighted,
    aiConfidence = aiConfidence,
    source = source,
    completedAt = completedAt,
    createdAt = createdAt,
    updatedAt = updatedAt,
    deletedAt = deletedAt,
)

fun TaskEntity.toDto(): TaskDto = TaskDto(
    id = id,
    categoryId = categoryId,
    title = title,
    description = description,
    status = status,
    priority = priority,
    dueAt = dueAt,
    scheduledStart = scheduledStart,
    scheduledEnd = scheduledEnd,
    allDay = allDay,
    recurrenceRule = recurrenceRule,
    recurrenceTimezone = recurrenceTimezone,
    reminderSpec = decodeReminders(reminderSpecJson),
    reminderMessage = reminderMessage,
    reminderMessages = decodeMessages(reminderMessagesJson),
    highlighted = highlighted,
    aiConfidence = aiConfidence,
    source = source,
    completedAt = completedAt,
    createdAt = createdAt,
    updatedAt = updatedAt,
    deletedAt = deletedAt,
)

fun CategoryDto.toEntity(): CategoryEntity = CategoryEntity(
    id = id,
    name = name,
    color = color,
    icon = icon,
    sortOrder = sortOrder,
    isDefault = isDefault,
    createdAt = createdAt,
    updatedAt = updatedAt,
    deletedAt = deletedAt,
)

fun CategoryEntity.toDto(): CategoryDto = CategoryDto(
    id = id,
    name = name,
    color = color,
    icon = icon,
    sortOrder = sortOrder,
    isDefault = isDefault,
    createdAt = createdAt,
    updatedAt = updatedAt,
    deletedAt = deletedAt,
)

fun EventDto.toEntity(): EventEntity = EventEntity(
    id = id,
    categoryId = categoryId,
    title = title,
    description = description,
    location = location,
    startsAt = startsAt,
    endsAt = endsAt,
    allDay = allDay,
    recurrenceRule = recurrenceRule,
    recurrenceTimezone = recurrenceTimezone,
    reminderSpecJson = NimueJson.encodeToString(reminderSpec),
    reminderMessage = reminderMessage,
    reminderMessagesJson = NimueJson.encodeToString(reminderMessages),
    createdAt = createdAt,
    updatedAt = updatedAt,
    deletedAt = deletedAt,
)

fun EventEntity.toDto(): EventDto = EventDto(
    id = id,
    categoryId = categoryId,
    title = title,
    description = description,
    location = location,
    startsAt = startsAt,
    endsAt = endsAt,
    allDay = allDay,
    recurrenceRule = recurrenceRule,
    recurrenceTimezone = recurrenceTimezone,
    reminderSpec = decodeReminders(reminderSpecJson),
    reminderMessage = reminderMessage,
    reminderMessages = decodeMessages(reminderMessagesJson),
    createdAt = createdAt,
    updatedAt = updatedAt,
    deletedAt = deletedAt,
)

fun ClarificationDto.toEntity(): ClarificationEntity = ClarificationEntity(
    id = id,
    rawText = rawText,
    status = status,
    aiNotes = aiNotes,
    resolvedTaskId = resolvedTaskId,
    createdAt = createdAt,
    resolvedAt = resolvedAt,
)

fun ClarificationEntity.toDto(): ClarificationDto = ClarificationDto(
    id = id,
    rawText = rawText,
    status = status,
    aiNotes = aiNotes,
    resolvedTaskId = resolvedTaskId,
    createdAt = createdAt,
    resolvedAt = resolvedAt,
)
