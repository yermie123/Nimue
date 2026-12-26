package com.yermie.nimue.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.yermie.nimue.data.CreateEventBody
import com.yermie.nimue.data.EventDto
import com.yermie.nimue.data.ReminderSpecDto
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.local.toDto
import com.yermie.nimue.data.repo.NimueRepository
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.LocalTime
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.UUID

private val EventDotColor = Color(0xFFB3A6FF)
private val TaskDotColor = Color(0xFF8FD3B4)

@Composable
fun CalendarScreen(
    syncTick: Int,
    onMessage: (String) -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { NimueRepository.getInstance(context) }
    val scope = rememberCoroutineScope()

    val events by repo.observeEvents().collectAsState(initial = emptyList())
    val tasks by repo.observeTasks().collectAsState(initial = emptyList())
    val categories by repo.observeCategories().collectAsState(initial = emptyList())

    var viewMode by remember { mutableStateOf("month") }
    var month by remember { mutableStateOf(YearMonth.now()) }
    var selectedDate by remember { mutableStateOf(LocalDate.now()) }
    var showEventDialog by remember { mutableStateOf(false) }
    var editingEvent by remember { mutableStateOf<EventDto?>(null) }
    var editingTask by remember { mutableStateOf<TaskEntity?>(null) }

    val eventsByDay = remember(events) {
        events.filter { it.deletedAt == null }.groupBy { localDateKey(it.startsAt) }
    }
    val tasksByDay = remember(tasks) {
        tasks.filter { it.deletedAt == null }
            .groupBy { localDateKey(it.scheduledStart ?: it.dueAt) }
    }

    fun openEventEditor(event: EventDto?) {
        editingEvent = event
        showEventDialog = true
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SectionCard(title = "Calendar") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (viewMode == "month") {
                    Button(
                        modifier = Modifier.weight(1f).height(44.dp),
                        onClick = { viewMode = "month" },
                    ) { Text("Month") }
                } else {
                    OutlinedButton(
                        modifier = Modifier.weight(1f).height(44.dp),
                        onClick = { viewMode = "month" },
                    ) { Text("Month") }
                }
                if (viewMode == "week") {
                    Button(
                        modifier = Modifier.weight(1f).height(44.dp),
                        onClick = { viewMode = "week" },
                    ) { Text("Week") }
                } else {
                    OutlinedButton(
                        modifier = Modifier.weight(1f).height(44.dp),
                        onClick = { viewMode = "week" },
                    ) { Text("Week") }
                }
            }

            val weekStart = selectedDate.minusDays((selectedDate.dayOfWeek.value - 1).toLong())
            val weekEnd = weekStart.plusDays(6)
            val headerTitle = if (viewMode == "month") {
                month.atDay(1).format(DateTimeFormatter.ofPattern("MMMM yyyy"))
            } else {
                "${weekStart.format(DateTimeFormatter.ofPattern("MMM d"))} – ${weekEnd.format(DateTimeFormatter.ofPattern("MMM d, yyyy"))}"
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                OutlinedButton(
                    modifier = Modifier.width(48.dp).height(44.dp),
                    contentPadding = PaddingValues(0.dp),
                    onClick = {
                        if (viewMode == "month") month = month.minusMonths(1)
                        else selectedDate = selectedDate.minusDays(7)
                    },
                ) { Text("←") }
                Text(
                    headerTitle,
                    style = MaterialTheme.typography.titleSmall,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    modifier = Modifier.weight(1f),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    OutlinedButton(
                        modifier = Modifier.height(44.dp),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 0.dp),
                        onClick = {
                            month = YearMonth.now()
                            selectedDate = LocalDate.now()
                        },
                    ) { Text("Today") }
                    OutlinedButton(
                        modifier = Modifier.width(48.dp).height(44.dp),
                        contentPadding = PaddingValues(0.dp),
                        onClick = {
                            if (viewMode == "month") month = month.plusMonths(1)
                            else selectedDate = selectedDate.plusDays(7)
                        },
                    ) { Text("→") }
                }
            }

            Row(Modifier.fillMaxWidth()) {
                listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun").forEach { label ->
                    Text(
                        label,
                        modifier = Modifier.weight(1f).padding(vertical = 4.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    )
                }
            }

            if (viewMode == "month") {
                val first = month.atDay(1)
                val leading = (first.dayOfWeek.value + 6) % 7
                val daysInMonth = month.lengthOfMonth()
                val cellCount = ((leading + daysInMonth + 6) / 7) * 7
                var index = 0
                while (index < cellCount) {
                    Row(Modifier.fillMaxWidth()) {
                        for (col in 0 until 7) {
                            val cellIndex = index + col
                            val dayNumber = cellIndex - leading + 1
                            if (dayNumber in 1..daysInMonth) {
                                val date = month.atDay(dayNumber)
                                DayCell(
                                    modifier = Modifier.weight(1f),
                                    date = date,
                                    selected = date == selectedDate,
                                    today = date == LocalDate.now(),
                                    cellHeight = 68.dp,
                                    dotSize = 5.dp,
                                    eventCount = eventsByDay[date].orEmpty().size,
                                    taskCount = tasksByDay[date].orEmpty().size,
                                    onClick = { selectedDate = date },
                                )
                            } else {
                                Spacer(Modifier.weight(1f).height(68.dp))
                            }
                        }
                    }
                    index += 7
                }
            } else {
                Row(Modifier.fillMaxWidth()) {
                    for (offset in 0L..6L) {
                        val date = weekStart.plusDays(offset)
                        DayCell(
                            modifier = Modifier.weight(1f),
                            date = date,
                            selected = date == selectedDate,
                            today = date == LocalDate.now(),
                            cellHeight = 104.dp,
                            dotSize = 8.dp,
                            eventCount = eventsByDay[date].orEmpty().size,
                            taskCount = tasksByDay[date].orEmpty().size,
                            onClick = { selectedDate = date },
                        )
                    }
                }
            }

            Row(
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(7.dp).clip(CircleShape).background(EventDotColor))
                Text("Events", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Box(Modifier.size(7.dp).clip(CircleShape).background(TaskDotColor))
                Text("Tasks", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }

        SectionCard(
            title = selectedDate.format(DateTimeFormatter.ofPattern("EEEE, MMM d")),
            actions = {
                Button(
                    modifier = Modifier.height(44.dp),
                    onClick = { openEventEditor(null) },
                ) { Text("Add event") }
            },
        ) {
            val dayEvents = eventsByDay[selectedDate].orEmpty().sortedBy { it.startsAt }
            val dayTasks = tasksByDay[selectedDate].orEmpty()
                .sortedBy { it.scheduledStart ?: it.dueAt ?: "" }
            if (dayEvents.isEmpty() && dayTasks.isEmpty()) {
                Text(
                    "Nothing scheduled for this day.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            if (dayEvents.isNotEmpty()) {
                Text(
                    "EVENTS",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = EventDotColor,
                )
            }
            dayEvents.forEach { event ->
                Row(
                    modifier = Modifier.fillMaxWidth().clickable { openEventEditor(event.toDto()) },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        formatTime(event.startsAt),
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = EventDotColor,
                        modifier = Modifier.width(48.dp),
                    )
                    Column(Modifier.weight(1f)) {
                        Text(event.title, style = MaterialTheme.typography.bodyLarge)
                        val details = buildList {
                            if (event.location != null) add(event.location)
                            if (event.recurrenceRule != null) add("repeats")
                        }.joinToString(" · ")
                        if (details.isNotBlank()) {
                            Text(
                                details,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        if (event.description.isNotBlank()) {
                            Text(
                                event.description,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                    IconButton(onClick = { openEventEditor(event.toDto()) }) {
                        Icon(Icons.Filled.Edit, contentDescription = "Edit event")
                    }
                    IconButton(onClick = {
                        scope.launch {
                            try {
                                repo.deleteEvent(event.id)
                                onMessage("Event deleted.")
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not delete event")
                            }
                        }
                    }) {
                        Icon(Icons.Filled.Delete, contentDescription = "Delete event")
                    }
                }
            }
            if (dayTasks.isNotEmpty()) {
                if (dayEvents.isNotEmpty()) Spacer(Modifier.height(4.dp))
                Text(
                    "TASKS",
                    style = MaterialTheme.typography.labelSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = TaskDotColor,
                )
            }
            dayTasks.forEach { task ->
                val taskTime = formatTime(task.scheduledStart ?: task.dueAt)
                Row(
                    modifier = Modifier.fillMaxWidth().clickable { editingTask = task },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        taskTime.ifBlank { "—" },
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.SemiBold,
                        color = TaskDotColor,
                        modifier = Modifier.width(48.dp),
                    )
                    Column(Modifier.weight(1f)) {
                        Text(
                            (if (task.status == "done") "✓ " else "") + task.title,
                            style = MaterialTheme.typography.bodyLarge,
                        )
                        val details = buildList {
                            add(if (task.scheduledStart != null) "scheduled" else "due")
                            describeRecurrence(task.recurrenceRule)?.let { add(it) }
                            task.reminderSpecJson.takeIf { it.isNotBlank() && it != "[]" }
                                ?.let { add("reminders") }
                        }.joinToString(" · ")
                        Text(
                            details,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    IconButton(onClick = { editingTask = task }) {
                        Icon(Icons.Filled.Edit, contentDescription = "Edit task")
                    }
                }
            }
        }
    }

    if (showEventDialog) {
        EventEditDialog(
            event = editingEvent,
            initialDate = selectedDate,
            onDismiss = {
                showEventDialog = false
                editingEvent = null
            },
            onSave = { body ->
                val editing = editingEvent
                scope.launch {
                    try {
                        if (editing == null) {
                            repo.createEvent(body)
                            onMessage("Event created.")
                        } else {
                            repo.updateEvent(editing.id, body)
                            onMessage("Event updated.")
                        }
                        showEventDialog = false
                        editingEvent = null
                    } catch (err: Exception) {
                        onMessage(err.message ?: "Could not save event")
                    }
                }
            },
        )
    }

    val taskBeingEdited = editingTask
    if (taskBeingEdited != null) {
        TaskEditDialog(
            task = taskBeingEdited,
            categories = categories,
            onDismiss = { editingTask = null },
            onSave = { body ->
                scope.launch {
                    try {
                        repo.updateTask(taskBeingEdited.toDto(), body)
                        editingTask = null
                        onMessage("Task updated.")
                    } catch (err: Exception) {
                        onMessage(err.message ?: "Could not update task")
                    }
                }
            },
            onDelete = {
                scope.launch {
                    try {
                        repo.deleteTask(taskBeingEdited.toDto())
                        editingTask = null
                        onMessage("Task deleted.")
                    } catch (err: Exception) {
                        onMessage(err.message ?: "Could not delete task")
                    }
                }
            },
        )
    }
}

@Composable
private fun DayCell(
    modifier: Modifier,
    date: LocalDate,
    selected: Boolean,
    today: Boolean,
    cellHeight: Dp,
    dotSize: Dp,
    eventCount: Int,
    taskCount: Int,
    onClick: () -> Unit,
) {
    Column(
        modifier = modifier
            .height(cellHeight)
            .padding(2.dp)
            .border(
                width = if (selected || today) 1.5.dp else 0.5.dp,
                color = when {
                    selected -> MaterialTheme.colorScheme.primary
                    today -> MaterialTheme.colorScheme.secondary
                    else -> MaterialTheme.colorScheme.outline
                },
                shape = RoundedCornerShape(8.dp),
            )
            .clickable(onClick = onClick)
            .padding(4.dp),
    ) {
        Text(
            date.dayOfMonth.toString(),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = if (today) FontWeight.Bold else FontWeight.Normal,
        )
        Spacer(Modifier.height(2.dp))
        DayDots(eventCount = eventCount, taskCount = taskCount, dotSize = dotSize)
    }
}

@Composable
private fun DayDots(eventCount: Int, taskCount: Int, dotSize: Dp) {
    val colors = buildList {
        repeat(eventCount) { add(EventDotColor) }
        repeat(taskCount) { add(TaskDotColor) }
    }
    if (colors.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
        colors.chunked(4).forEach { rowColors ->
            Row(horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                rowColors.forEach { color ->
                    Box(Modifier.size(dotSize).clip(CircleShape).background(color))
                }
            }
        }
    }
}

@Composable
private fun EventEditDialog(
    event: EventDto?,
    initialDate: LocalDate,
    onDismiss: () -> Unit,
    onSave: (CreateEventBody) -> Unit,
) {
    val defaultStart = remember(event?.id, initialDate) {
        if (event?.startsAt != null) {
            isoToLocalDateTime(event.startsAt) ?: java.time.LocalDateTime.of(initialDate, LocalTime.of(9, 0))
        } else {
            java.time.LocalDateTime.of(initialDate, LocalTime.of(9, 0))
        }
    }
    var title by remember(event?.id) { mutableStateOf(event?.title ?: "") }
    var description by remember(event?.id) { mutableStateOf(event?.description ?: "") }
    var location by remember(event?.id) { mutableStateOf(event?.location ?: "") }
    var startsAt by remember(event?.id) {
        mutableStateOf(event?.startsAt ?: localDateTimeToIso(defaultStart))
    }
    var endsAt by remember(event?.id) {
        mutableStateOf(
            if (event != null) event.endsAt
            else localDateTimeToIso(defaultStart.plusHours(1)),
        )
    }
    var offsets by remember(event?.id) {
        mutableStateOf(
            if (event != null) {
                event.reminderSpec
                    .filter { it.mode == "relative" && it.offsetMinutes != null }
                    .map { it.offsetMinutes!! }
                    .toSet()
            } else {
                setOf(0, 60)
            },
        )
    }

    Dialog(onDismissRequest = onDismiss) {
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    if (event == null) "New calendar event" else "Edit calendar event",
                    style = MaterialTheme.typography.titleLarge,
                )
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Title") },
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = location,
                    onValueChange = { location = it },
                    label = { Text("Location (optional)") },
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = description,
                    onValueChange = { description = it },
                    label = { Text("Description") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 2,
                )
                DateTimeField("Starts", startsAt) { startsAt = it ?: startsAt }
                DateTimeField("Ends", endsAt) { endsAt = it }
                Text(
                    "Reminders",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    REMINDER_OFFSET_PRESETS.forEach { (offset, label) ->
                        FilterChip(
                            selected = offset in offsets,
                            onClick = {
                                offsets = if (offset in offsets) offsets - offset else offsets + offset
                            },
                            label = { Text(label) },
                        )
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    OutlinedButton(
                        modifier = Modifier.weight(1f).height(48.dp),
                        onClick = onDismiss,
                    ) { Text("Cancel") }
                    Button(
                        modifier = Modifier.weight(1f).height(48.dp),
                        enabled = title.isNotBlank(),
                        onClick = {
                            onSave(
                                CreateEventBody(
                                    title = title.trim(),
                                    description = description,
                                    location = location.ifBlank { null },
                                    startsAt = startsAt,
                                    endsAt = endsAt,
                                    reminderSpec = offsets.sorted().map { offset ->
                                        ReminderSpecDto(
                                            id = UUID.randomUUID().toString(),
                                            mode = "relative",
                                            offsetMinutes = offset,
                                            label = REMINDER_OFFSET_PRESETS.firstOrNull { it.first == offset }?.second,
                                        )
                                    },
                                ),
                            )
                        },
                    ) { Text(if (event == null) "Create" else "Save") }
                }
            }
        }
    }
}
