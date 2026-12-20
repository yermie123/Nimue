package com.yermie.nimue.ui

import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.yermie.nimue.data.CreateEventBody
import com.yermie.nimue.data.ReminderSpecDto
import com.yermie.nimue.data.local.EventEntity
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.repo.NimueRepository
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.YearMonth
import java.util.UUID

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

    var month by remember { mutableStateOf(YearMonth.now()) }
    var selectedDate by remember { mutableStateOf(LocalDate.now()) }
    var showAdd by remember { mutableStateOf(false) }

    val eventsByDay = remember(events) {
        events.filter { it.deletedAt == null }.groupBy { localDateKey(it.startsAt) }
    }
    val tasksByDay = remember(tasks) {
        tasks.groupBy { localDateKey(it.scheduledStart ?: it.dueAt) }
    }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        SectionCard(title = "Calendar") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                OutlinedButton(onClick = { month = month.minusMonths(1) }) { Text("←") }
                Text(
                    month.atDay(1).format(java.time.format.DateTimeFormatter.ofPattern("MMMM yyyy")),
                    style = MaterialTheme.typography.titleMedium,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    TextButton(onClick = {
                        month = YearMonth.now()
                        selectedDate = LocalDate.now()
                    }) { Text("Today") }
                    OutlinedButton(onClick = { month = month.plusMonths(1) }) { Text("→") }
                }
            }

            val first = month.atDay(1)
            val leading = (first.dayOfWeek.value + 6) % 7 // Monday = 0
            val daysInMonth = month.lengthOfMonth()
            val cellCount = ((leading + daysInMonth + 6) / 7) * 7

            Row(Modifier.fillMaxWidth()) {
                listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun").forEach { label ->
                    Text(
                        label,
                        modifier = Modifier.weight(1f).padding(vertical = 4.dp),
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            var index = 0
            while (index < cellCount) {
                Row(Modifier.fillMaxWidth()) {
                    for (col in 0 until 7) {
                        val cellIndex = index + col
                        val dayNumber = cellIndex - leading + 1
                        if (dayNumber in 1..daysInMonth) {
                            val date = month.atDay(dayNumber)
                            val dayEvents = eventsByDay[date].orEmpty()
                            val dayTasks = tasksByDay[date].orEmpty()
                            val isSelected = date == selectedDate
                            val isToday = date == LocalDate.now()
                            Column(
                                modifier = Modifier
                                    .weight(1f)
                                    .height(56.dp)
                                    .padding(2.dp)
                                    .border(
                                        width = if (isSelected || isToday) 1.5.dp else 0.5.dp,
                                        color = if (isSelected) MaterialTheme.colorScheme.primary
                                        else if (isToday) MaterialTheme.colorScheme.secondary
                                        else MaterialTheme.colorScheme.outline,
                                        shape = RoundedCornerShape(8.dp),
                                    )
                                    .clickable { selectedDate = date }
                                    .padding(4.dp),
                            ) {
                                Text(
                                    dayNumber.toString(),
                                    style = MaterialTheme.typography.labelMedium,
                                    fontWeight = if (isToday) FontWeight.Bold else FontWeight.Normal,
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                    if (dayEvents.isNotEmpty()) {
                                        Box(
                                            Modifier
                                                .height(5.dp)
                                                .padding(end = 2.dp)
                                                .border(0.5.dp, MaterialTheme.colorScheme.primary, RoundedCornerShape(2.dp)),
                                        ) {}
                                    }
                                    repeat(dayTasks.take(3).size) {
                                        Box(
                                            Modifier
                                                .height(5.dp)
                                                .border(0.5.dp, Color(0xFF69D7A6), RoundedCornerShape(2.dp)),
                                        ) {}
                                    }
                                }
                            }
                        } else {
                            Spacer(Modifier.weight(1f).height(56.dp))
                        }
                    }
                    index += 7
                }
            }
        }

        SectionCard(
            title = selectedDate.format(java.time.format.DateTimeFormatter.ofPattern("EEEE, MMM d")),
            actions = {
                Button(onClick = { showAdd = true }) { Text("Add event") }
            },
        ) {
            val dayEvents = eventsByDay[selectedDate].orEmpty()
            val dayTasks = tasksByDay[selectedDate].orEmpty()
            if (dayEvents.isEmpty() && dayTasks.isEmpty()) {
                Text(
                    "Nothing scheduled for this day.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            dayEvents.forEach { event ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(event.title, style = MaterialTheme.typography.bodyLarge)
                        val details = buildList {
                            add(formatTime(event.startsAt))
                            if (event.location != null) add(event.location)
                            if (event.recurrenceRule != null) add("repeats")
                        }.joinToString(" · ")
                        Text(
                            details,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        if (!event.description.isBlank()) {
                            Text(
                                event.description,
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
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
            dayTasks.forEach { task ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            (if (task.status == "done") "✓ " else "▢ ") + task.title,
                            style = MaterialTheme.typography.bodyLarge,
                        )
                        val details = buildList {
                            add(if (task.scheduledStart != null) "scheduled ${formatTime(task.scheduledStart)}" else "due ${formatTime(task.dueAt)}")
                            describeRecurrence(task.recurrenceRule)?.let { add(it) }
                        }.joinToString(" · ")
                        Text(
                            details,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        }
    }

    if (showAdd) {
        AddEventDialog(
            initialDate = selectedDate,
            onDismiss = { showAdd = false },
            onCreate = { body ->
                scope.launch {
                    try {
                        repo.createEvent(body)
                        showAdd = false
                        onMessage("Event created.")
                    } catch (err: Exception) {
                        onMessage(err.message ?: "Could not create event")
                    }
                }
            },
        )
    }
}

@Composable
private fun AddEventDialog(
    initialDate: LocalDate,
    onDismiss: () -> Unit,
    onCreate: (CreateEventBody) -> Unit,
) {
    val initialStart = java.time.LocalDateTime.of(initialDate, java.time.LocalTime.of(9, 0))
    var title by remember { mutableStateOf("") }
    var description by remember { mutableStateOf("") }
    var location by remember { mutableStateOf("") }
    var startsAt by remember { mutableStateOf(localDateTimeToIso(initialStart)) }
    var endsAt by remember { mutableStateOf<String?>(localDateTimeToIso(initialStart.plusHours(1))) }
    var offsets by remember { mutableStateOf(setOf(0, 60)) }

    Dialog(onDismissRequest = onDismiss) {
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("New calendar event", style = MaterialTheme.typography.titleLarge)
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
                    horizontalArrangement = Arrangement.End,
                ) {
                    TextButton(onClick = onDismiss) { Text("Cancel") }
                    Button(
                        enabled = title.isNotBlank(),
                        onClick = {
                            onCreate(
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
                    ) { Text("Create") }
                }
            }
        }
    }
}
