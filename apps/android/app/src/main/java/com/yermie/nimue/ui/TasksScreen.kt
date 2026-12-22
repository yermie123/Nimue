package com.yermie.nimue.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.StarBorder
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import com.yermie.nimue.data.ReminderSpecDto
import com.yermie.nimue.data.UpdateTaskBody
import com.yermie.nimue.data.local.CategoryEntity
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.local.toDto
import com.yermie.nimue.data.repo.NimueRepository
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.util.UUID

@Composable
fun TasksScreen(
    syncTick: Int,
    deepLinkTaskId: String?,
    onDeepLinkConsumed: () -> Unit,
    captureRequested: Boolean,
    onCaptureConsumed: () -> Unit,
    sharedText: String?,
    onSharedTextConsumed: () -> Unit,
    onOpenVoice: (String) -> Unit,
    onMessage: (String) -> Unit,
) {
    val context = LocalContext.current
    val repo = remember { NimueRepository.getInstance(context) }
    val scope = rememberCoroutineScope()

    val tasks by repo.observeTasks().collectAsState(initial = emptyList())
    val categories by repo.observeCategories().collectAsState(initial = emptyList())

    var filter by remember { mutableStateOf("Open") }
    var captureText by remember { mutableStateOf("") }
    var capturing by remember { mutableStateOf(false) }
    var newTitle by remember { mutableStateOf("") }
    var editing by remember { mutableStateOf<TaskEntity?>(null) }
    val captureFocus = remember { FocusRequester() }
    val keyboard = LocalSoftwareKeyboardController.current

    LaunchedEffect(sharedText, captureRequested) {
        if (!sharedText.isNullOrBlank()) {
            captureText = sharedText
            onSharedTextConsumed()
        }
        if (captureRequested) {
            delay(120)
            runCatching { captureFocus.requestFocus() }
            keyboard?.show()
        }
        onCaptureConsumed()
    }

    LaunchedEffect(deepLinkTaskId, tasks) {
        val id = deepLinkTaskId ?: return@LaunchedEffect
        val found = tasks.firstOrNull { it.id == id }
        if (found != null) {
            editing = found
            onDeepLinkConsumed()
        }
    }

    val filtered = tasks.filter { t ->
        when (filter) {
            "Open" -> t.status == "todo"
            "Done" -> t.status != "todo"
            else -> true
        }
    }.sortedWith(
        compareByDescending<TaskEntity> { it.highlighted }
            .thenBy { if (it.status == "todo") 0 else 1 }
            .thenBy { it.dueAt ?: it.scheduledStart ?: "9999" },
    )

    LazyColumn(
        modifier = Modifier.fillMaxSize().imePadding(),
        contentPadding = PaddingValues(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            SectionCard(title = "Home") {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Button(
                        modifier = Modifier.weight(1f).height(48.dp),
                        onClick = { onOpenVoice("voice") },
                    ) { Text("Talk") }
                    OutlinedButton(
                        modifier = Modifier.weight(1f).height(48.dp),
                        onClick = { onOpenVoice("review") },
                    ) { Text("Review") }
                }
            }
        }

        item {
            SectionCard(title = "Capture") {
                Text(
                    "Tell Nimue anything — she files it as a task or saves it to Clarify.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                OutlinedTextField(
                    value = captureText,
                    onValueChange = { captureText = it },
                    placeholder = { Text("e.g. call the dentist tomorrow at 10am") },
                    modifier = Modifier.fillMaxWidth().focusRequester(captureFocus),
                    maxLines = 3,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Button(
                        modifier = Modifier.weight(1f).height(48.dp),
                        enabled = captureText.isNotBlank() && !capturing,
                        onClick = {
                            capturing = true
                            scope.launch {
                                try {
                                    val res = repo.capture(captureText.trim(), mode = "auto", source = "manual")
                                    captureText = ""
                                    if (res.kind == "task" && res.task != null) {
                                        onMessage("Added task “${res.task.title}”.")
                                    } else {
                                        onMessage("Saved to Clarify for your next conversation.")
                                    }
                                } catch (err: Exception) {
                                    onMessage(err.message ?: "Capture failed")
                                } finally {
                                    capturing = false
                                }
                            }
                        },
                    ) { Text(if (capturing) "Thinking…" else "Capture") }
                    OutlinedButton(
                        modifier = Modifier.weight(1f).height(48.dp),
                        enabled = captureText.isNotBlank() && !capturing,
                        onClick = {
                            capturing = true
                            scope.launch {
                                try {
                                    repo.capture(captureText.trim(), mode = "clarify", source = "manual")
                                    captureText = ""
                                    onMessage("Saved to Clarify.")
                                } catch (err: Exception) {
                                    onMessage(err.message ?: "Capture failed")
                                } finally {
                                    capturing = false
                                }
                            }
                        },
                    ) { Text("To Clarify") }
                }
            }
        }

        item {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                listOf("Open", "Done", "All").forEach { option ->
                    FilterChip(
                        selected = filter == option,
                        onClick = { filter = option },
                        label = { Text(option) },
                    )
                }
            }
        }

        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = newTitle,
                    onValueChange = { newTitle = it },
                    placeholder = { Text("Quick task title…") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                Button(
                    modifier = Modifier.height(56.dp),
                    enabled = newTitle.isNotBlank(),
                    onClick = {
                        val title = newTitle.trim()
                        newTitle = ""
                        scope.launch {
                            try {
                                repo.createTask(title)
                                onMessage("Task added.")
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not add task")
                            }
                        }
                    },
                ) { Text("Add") }
            }
        }

        if (filtered.isEmpty()) {
            item {
                Text(
                    "No tasks here yet.",
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(24.dp),
                )
            }
        } else {
            items(filtered, key = { it.id }) { task ->
                TaskRow(
                    task = task,
                    category = categories.firstOrNull { it.id == task.categoryId },
                    onToggleDone = {
                        scope.launch {
                            try {
                                if (task.status == "done") repo.reopenTask(task.toDto())
                                else repo.completeTask(task.toDto())
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not update task")
                            }
                        }
                    },
                    onToggleStar = {
                        scope.launch {
                            try {
                                repo.toggleHighlight(task.toDto())
                            } catch (err: Exception) {
                                onMessage(err.message ?: "Could not update task")
                            }
                        }
                    },
                    onEdit = { editing = task },
                )
            }
        }
    }

    val editTask = editing
    if (editTask != null) {
        TaskEditDialog(
            task = editTask,
            categories = categories,
            onDismiss = { editing = null },
            onSave = { body ->
                scope.launch {
                    try {
                        repo.updateTask(editTask.toDto(), body)
                        editing = null
                        onMessage("Task updated.")
                    } catch (err: Exception) {
                        onMessage(err.message ?: "Could not update task")
                    }
                }
            },
            onDelete = {
                scope.launch {
                    try {
                        repo.deleteTask(editTask.toDto())
                        editing = null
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
private fun TaskRow(
    task: TaskEntity,
    category: CategoryEntity?,
    onToggleDone: () -> Unit,
    onToggleStar: () -> Unit,
    onEdit: () -> Unit,
) {
    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        border = CardDefaults.outlinedCardBorder(),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(
                checked = task.status == "done",
                onCheckedChange = { onToggleDone() },
            )
            Column(
                modifier = Modifier.weight(1f).clickable(onClick = onEdit).padding(vertical = 4.dp),
            ) {
                Text(
                    task.title,
                    style = MaterialTheme.typography.bodyLarge,
                    textDecoration = if (task.status == "done") TextDecoration.LineThrough else null,
                )
                val meta = buildList {
                    if (category != null) add(category.name)
                    if (task.dueAt != null) add("Due ${formatDateTime(task.dueAt)}")
                    if (task.scheduledStart != null) add("Scheduled ${formatDateTime(task.scheduledStart)}")
                    describeRecurrence(task.recurrenceRule)?.let { add(it) }
                    if (task.reminderSpecJson.isNotBlank() && task.reminderSpecJson != "[]") add("reminders")
                    if (task.highlighted) add("highlighted")
                }
                if (meta.isNotEmpty()) {
                    Text(
                        meta.joinToString(" · "),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
            IconButton(onClick = onToggleStar) {
                Icon(
                    if (task.highlighted) Icons.Filled.Star else Icons.Filled.StarBorder,
                    contentDescription = "Highlight",
                    tint = if (task.highlighted) MaterialTheme.colorScheme.primary
                    else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            IconButton(onClick = onEdit) {
                Icon(Icons.Filled.Edit, contentDescription = "Edit")
            }
        }
    }
}

@Composable
fun TaskEditDialog(
    task: TaskEntity,
    categories: List<CategoryEntity>,
    onDismiss: () -> Unit,
    onSave: (UpdateTaskBody) -> Unit,
    onDelete: () -> Unit,
) {
    val dto = remember(task) { task.toDto() }
    var title by remember(task.id) { mutableStateOf(task.title) }
    var description by remember(task.id) { mutableStateOf(task.description) }
    var categoryId by remember(task.id) { mutableStateOf(task.categoryId) }
    var priority by remember(task.id) { mutableStateOf(task.priority) }
    var dueAt by remember(task.id) { mutableStateOf(task.dueAt) }
    var scheduledStart by remember(task.id) { mutableStateOf(task.scheduledStart) }
    var recurrenceRule by remember(task.id) { mutableStateOf(task.recurrenceRule ?: "") }
    var highlighted by remember(task.id) { mutableStateOf(task.highlighted) }
    var reminderOffsets by remember(task.id) {
        mutableStateOf(
            dto.reminderSpec.filter { it.mode == "relative" && it.offsetMinutes != null }
                .map { it.offsetMinutes!! }.toSet(),
        )
    }
    var categoryMenu by remember { mutableStateOf(false) }
    var recurrenceMenu by remember { mutableStateOf(false) }
    var priorityMenu by remember { mutableStateOf(false) }

    Dialog(onDismissRequest = onDismiss) {
        Card(
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Edit task", style = MaterialTheme.typography.titleLarge)
                OutlinedTextField(
                    value = title,
                    onValueChange = { title = it },
                    label = { Text("Title (simple list line)") },
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = description,
                    onValueChange = { description = it },
                    label = { Text("Description (what Nimue knows)") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 2,
                    maxLines = 5,
                )

                // Category
                val categoryName = categories.firstOrNull { it.id == categoryId }?.name ?: "No category"
                OutlinedButton(onClick = { categoryMenu = true }, modifier = Modifier.fillMaxWidth()) {
                    Text("Category: $categoryName")
                }
                DropdownMenu(expanded = categoryMenu, onDismissRequest = { categoryMenu = false }) {
                    DropdownMenuItem(
                        text = { Text("No category") },
                        onClick = { categoryId = null; categoryMenu = false },
                    )
                    categories.forEach { cat ->
                        DropdownMenuItem(
                            text = { Text(cat.name) },
                            onClick = { categoryId = cat.id; categoryMenu = false },
                        )
                    }
                }

                OutlinedButton(onClick = { priorityMenu = true }, modifier = Modifier.fillMaxWidth()) {
                    Text("Priority: ${priority.replaceFirstChar { it.uppercase() }}")
                }
                DropdownMenu(expanded = priorityMenu, onDismissRequest = { priorityMenu = false }) {
                    listOf("low", "medium", "high").forEach { p ->
                        DropdownMenuItem(
                            text = { Text(p.replaceFirstChar { it.uppercase() }) },
                            onClick = { priority = p; priorityMenu = false },
                        )
                    }
                }

                DateTimeField("Due", dueAt) { dueAt = it }
                DateTimeField("Scheduled start", scheduledStart) { scheduledStart = it }

                val recurrenceLabel = RECURRENCE_OPTIONS.firstOrNull { it.second == recurrenceRule }?.first
                    ?: if (recurrenceRule.isBlank()) "Does not repeat" else "Custom: $recurrenceRule"
                OutlinedButton(onClick = { recurrenceMenu = true }, modifier = Modifier.fillMaxWidth()) {
                    Text("Repeats: $recurrenceLabel")
                }
                DropdownMenu(expanded = recurrenceMenu, onDismissRequest = { recurrenceMenu = false }) {
                    RECURRENCE_OPTIONS.forEach { (label, rule) ->
                        DropdownMenuItem(
                            text = { Text(label) },
                            onClick = { recurrenceRule = rule; recurrenceMenu = false },
                        )
                    }
                }

                Text(
                    "Reminders",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    REMINDER_OFFSET_PRESETS.forEach { (offset, label) ->
                        FilterChip(
                            selected = offset in reminderOffsets,
                            onClick = {
                                reminderOffsets = if (offset in reminderOffsets) reminderOffsets - offset
                                else reminderOffsets + offset
                            },
                            label = { Text(label) },
                        )
                    }
                }

                Row(verticalAlignment = Alignment.CenterVertically) {
                    Switch(checked = highlighted, onCheckedChange = { highlighted = it })
                    Spacer(Modifier.width(8.dp))
                    Text("Highlight on widget")
                }

                if (task.reminderMessage != null) {
                    Text(
                        "Reminder message: “${task.reminderMessage}”",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }

                Spacer(Modifier.height(4.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = onDelete) {
                        Icon(
                            Icons.Filled.Delete,
                            contentDescription = "Delete",
                            tint = MaterialTheme.colorScheme.error,
                        )
                    }
                    Row(
                        modifier = Modifier.weight(1f),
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
                                val existing = dto.reminderSpec
                                val reminderSpec = reminderOffsets.sorted().map { offset ->
                                    existing.firstOrNull {
                                        it.mode == "relative" && it.offsetMinutes == offset
                                    } ?: ReminderSpecDto(
                                        id = UUID.randomUUID().toString(),
                                        mode = "relative",
                                        offsetMinutes = offset,
                                        label = REMINDER_OFFSET_PRESETS.firstOrNull { it.first == offset }?.second,
                                    )
                                }
                                onSave(
                                    UpdateTaskBody(
                                        title = title.trim(),
                                        description = description,
                                        categoryId = categoryId,
                                        priority = priority,
                                        dueAt = dueAt,
                                        scheduledStart = scheduledStart,
                                        scheduledEnd = task.scheduledEnd,
                                        allDay = task.allDay,
                                        recurrenceRule = recurrenceRule.ifBlank { null },
                                        recurrenceTimezone = if (recurrenceRule.isNotBlank()) {
                                            repoTimezone()
                                        } else null,
                                        reminderSpec = reminderSpec,
                                        highlighted = highlighted,
                                    ),
                                )
                            },
                        ) { Text("Save") }
                    }
                }
            }
        }
    }
}

private fun repoTimezone(): String = java.util.TimeZone.getDefault().id
