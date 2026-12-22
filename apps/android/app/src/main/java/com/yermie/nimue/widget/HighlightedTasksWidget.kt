package com.yermie.nimue.widget

import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.glance.GlanceId
import androidx.glance.GlanceModifier
import androidx.glance.LocalContext
import androidx.glance.action.Action
import androidx.glance.action.ActionParameters
import androidx.glance.action.actionParametersOf
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.ActionCallback
import androidx.glance.appwidget.action.actionRunCallback
import androidx.glance.appwidget.action.actionStartActivity
import androidx.glance.appwidget.cornerRadius
import androidx.glance.appwidget.provideContent
import androidx.glance.appwidget.updateAll
import androidx.glance.background
import androidx.glance.layout.Alignment
import androidx.glance.layout.Column
import androidx.glance.layout.Row
import androidx.glance.layout.Spacer
import androidx.glance.layout.fillMaxSize
import androidx.glance.layout.fillMaxWidth
import androidx.glance.layout.height
import androidx.glance.layout.padding
import androidx.glance.layout.width
import androidx.glance.text.FontWeight
import androidx.glance.text.Text
import androidx.glance.text.TextAlign
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.yermie.nimue.data.local.ClarificationEntity
import com.yermie.nimue.data.local.EventEntity
import com.yermie.nimue.data.local.NimueDatabase
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.repo.NimueRepository
import com.yermie.nimue.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

private val WidgetBg = Color(0xFF14172A)
private val WidgetPanel = Color(0xFF1C213B)
private val WidgetAccent = Color(0xFF8B9DFF)
private val WidgetAccentSoft = Color(0xFF2A3260)
private val WidgetText = Color(0xFFEEF1FF)
private val WidgetMuted = Color(0xFF9AA3C7)
private val WidgetTaskColor = Color(0xFF8FD3B4)
private val WidgetEventColor = Color(0xFFB3A6FF)

object WidgetKeys {
    val TaskId = ActionParameters.Key<String>("nimue_task_id")
    val ClarificationId = ActionParameters.Key<String>("nimue_clarification_id")
}

class CompleteTaskAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val taskId = parameters[WidgetKeys.TaskId] ?: return
        val repo = NimueRepository.getInstance(context)
        runCatching { repo.completeTaskById(taskId) }
        WidgetUpdater.refresh(context)
    }
}

class DismissClarificationAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val id = parameters[WidgetKeys.ClarificationId] ?: return
        val repo = NimueRepository.getInstance(context)
        runCatching { repo.dismissClarification(id) }
        WidgetUpdater.refresh(context)
    }
}

class RefreshWidgetsAction : ActionCallback {
    override suspend fun onAction(context: Context, glanceId: GlanceId, parameters: ActionParameters) {
        val repo = NimueRepository.getInstance(context)
        if (repo.isLoggedIn()) {
            runCatching { repo.sync() }
        }
        WidgetUpdater.refresh(context)
    }
}

private fun appIntent(context: Context, uri: String? = null): Intent =
    Intent(context, MainActivity::class.java).apply {
        if (uri != null) data = Uri.parse(uri)
        addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP,
        )
    }

private fun openAction(context: Context, uri: String? = null): Action =
    actionStartActivity(appIntent(context, uri))

private fun formatTaskMeta(iso: String?): String? {
    if (iso.isNullOrBlank()) return null
    return runCatching {
        Instant.parse(iso)
            .atZone(ZoneId.systemDefault())
            .format(DateTimeFormatter.ofPattern("EEE, MMM d, HH:mm", Locale.getDefault()))
    }.getOrNull()
}

private fun formatEventTime(iso: String?): String? {
    if (iso.isNullOrBlank()) return null
    return runCatching {
        Instant.parse(iso)
            .atZone(ZoneId.systemDefault())
            .format(DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault()))
    }.getOrNull()
}

private fun endOfTodayIso(): String =
    LocalDate.now().plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toString()

private fun startOfTodayIso(): String =
    LocalDate.now().atStartOfDay(ZoneId.systemDefault()).toInstant().toString()

@Composable
private fun WidgetChip(
    text: String,
    modifier: GlanceModifier = GlanceModifier,
    background: Color = WidgetPanel,
    foreground: Color = WidgetText,
    action: Action? = null,
    small: Boolean = false,
) {
    var chipModifier = modifier
        .background(ColorProvider(background))
        .cornerRadius(9.dp)
        .padding(horizontal = 8.dp, vertical = if (small) 4.dp else 7.dp)
    if (action != null) chipModifier = chipModifier.clickable(action)
    Text(
        text = text,
        style = TextStyle(
            color = ColorProvider(foreground),
            fontSize = if (small) 10.sp else 12.sp,
            fontWeight = FontWeight.Medium,
            textAlign = TextAlign.Center,
        ),
        modifier = chipModifier,
    )
}

@Composable
private fun WidgetHeader(title: String, context: Context, right: @Composable () -> Unit) {
    Row(
        modifier = GlanceModifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = title,
            style = TextStyle(
                color = ColorProvider(WidgetAccent),
                fontWeight = FontWeight.Bold,
                fontSize = 14.sp,
            ),
            modifier = GlanceModifier.clickable(openAction(context)),
        )
        Spacer(GlanceModifier.defaultWeight())
        right()
    }
}

@Composable
private fun TaskRow(
    context: Context,
    task: TaskEntity,
    showSubtitle: Boolean = false,
) {
    Row(
        modifier = GlanceModifier.fillMaxWidth().padding(vertical = 1.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = "○",
            style = TextStyle(color = ColorProvider(WidgetTaskColor), fontSize = 16.sp),
            modifier = GlanceModifier
                .padding(horizontal = 6.dp, vertical = 4.dp)
                .clickable(
                    actionRunCallback<CompleteTaskAction>(
                        actionParametersOf(WidgetKeys.TaskId to task.id),
                    ),
                ),
        )
        Column(
            modifier = GlanceModifier
                .defaultWeight()
                .clickable(openAction(context, "nimue://task/${task.id}")),
        ) {
            Text(
                text = task.title,
                style = TextStyle(color = ColorProvider(WidgetText), fontSize = 13.sp),
            )
            if (showSubtitle) {
                val meta = formatTaskMeta(task.dueAt ?: task.scheduledStart)
                if (meta != null) {
                    Text(
                        text = meta,
                        style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
                    )
                }
            }
        }
    }
}

class HighlightedTasksWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val tasks = runCatching {
            NimueDatabase.getInstance(context).taskDao().widgetTasks()
        }.getOrDefault(emptyList())
        provideContent {
            HighlightedTasksContent(context, tasks)
        }
    }
}

@Composable
private fun HighlightedTasksContent(context: Context, tasks: List<TaskEntity>) {
    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(ColorProvider(WidgetBg))
            .padding(12.dp),
    ) {
        WidgetHeader("Nimue", context) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                WidgetChip(
                    text = "Sync",
                    small = true,
                    background = WidgetPanel,
                    foreground = WidgetMuted,
                    action = actionRunCallback<RefreshWidgetsAction>(),
                )
                Spacer(GlanceModifier.width(4.dp))
                WidgetChip(
                    text = "Talk",
                    small = true,
                    background = WidgetAccentSoft,
                    foreground = WidgetText,
                    action = openAction(context, "nimue://voice"),
                )
                Spacer(GlanceModifier.width(4.dp))
                WidgetChip(
                    text = "Review",
                    small = true,
                    background = WidgetPanel,
                    foreground = WidgetText,
                    action = openAction(context, "nimue://review"),
                )
            }
        }
        Spacer(GlanceModifier.height(6.dp))
        if (tasks.isEmpty()) {
            Text(
                text = "No open tasks. Tap Talk to add one, or Review for a quick check-in.",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 13.sp),
            )
        } else {
            for (task in tasks.take(5)) {
                TaskRow(context = context, task = task)
            }
        }
    }
}

class AssistantWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        provideContent {
            AssistantWidgetContent(context)
        }
    }
}

@Composable
private fun AssistantWidgetContent(context: Context) {
    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(ColorProvider(WidgetBg))
            .padding(12.dp),
    ) {
        WidgetHeader("Nimue", context) {
            Text(
                text = "Tap to talk",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
            )
        }
        Spacer(GlanceModifier.height(8.dp))
        Row(modifier = GlanceModifier.fillMaxWidth()) {
            WidgetChip(
                text = "Talk",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetAccent,
                foreground = Color(0xFF0D0F1C),
                action = openAction(context, "nimue://voice"),
            )
            Spacer(GlanceModifier.width(6.dp))
            WidgetChip(
                text = "Review",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetAccentSoft,
                foreground = WidgetText,
                action = openAction(context, "nimue://review"),
            )
        }
        Spacer(GlanceModifier.height(6.dp))
        Row(modifier = GlanceModifier.fillMaxWidth()) {
            WidgetChip(
                text = "Ask",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetPanel,
                foreground = WidgetText,
                action = openAction(context, "nimue://assistant"),
            )
            Spacer(GlanceModifier.width(6.dp))
            WidgetChip(
                text = "Add",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetPanel,
                foreground = WidgetText,
                action = openAction(context, "nimue://capture"),
            )
        }
        Spacer(GlanceModifier.height(6.dp))
        Text(
            text = "Talk starts a hands-free voice chat. Review is a brief spoken check-in.",
            style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
        )
    }
}

class TodayWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val db = NimueDatabase.getInstance(context)
        val end = endOfTodayIso()
        val start = startOfTodayIso()
        val tasks = runCatching { db.taskDao().widgetTodayTasks(end) }.getOrDefault(emptyList())
        val events = runCatching { db.eventDao().widgetTodayEvents(start, end) }
            .getOrDefault(emptyList())
        val dateLabel = LocalDate.now().format(DateTimeFormatter.ofPattern("EEEE, MMM d"))
        provideContent {
            TodayWidgetContent(context, dateLabel, tasks, events)
        }
    }
}

@Composable
private fun TodayWidgetContent(
    context: Context,
    dateLabel: String,
    tasks: List<TaskEntity>,
    events: List<EventEntity>,
) {
    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(ColorProvider(WidgetBg))
            .padding(12.dp),
    ) {
        WidgetHeader("Today", context) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                WidgetChip(
                    text = "Talk",
                    small = true,
                    background = WidgetAccentSoft,
                    foreground = WidgetText,
                    action = openAction(context, "nimue://voice"),
                )
                Spacer(GlanceModifier.width(4.dp))
                WidgetChip(
                    text = "Review",
                    small = true,
                    background = WidgetPanel,
                    foreground = WidgetText,
                    action = openAction(context, "nimue://review"),
                )
            }
        }
        Spacer(GlanceModifier.height(2.dp))
        Text(
            text = dateLabel,
            style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 11.sp),
        )
        Spacer(GlanceModifier.height(6.dp))

        if (tasks.isEmpty() && events.isEmpty()) {
            Text(
                text = "Nothing due today. A clear day — hope you enjoy it.",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 13.sp),
            )
        }

        for (task in tasks.take(4)) {
            TaskRow(context = context, task = task, showSubtitle = true)
        }

        for (event in events.take(3)) {
            Row(
                modifier = GlanceModifier
                    .fillMaxWidth()
                    .padding(vertical = 1.dp)
                    .clickable(openAction(context, "nimue://calendar")),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = "•",
                    style = TextStyle(color = ColorProvider(WidgetEventColor), fontSize = 16.sp),
                    modifier = GlanceModifier.padding(6.dp),
                )
                Column(modifier = GlanceModifier.defaultWeight()) {
                    Text(
                        text = event.title,
                        style = TextStyle(color = ColorProvider(WidgetText), fontSize = 13.sp),
                    )
                    val details = buildList {
                        formatEventTime(event.startsAt)?.let { add(it) }
                        event.location?.let { add(it) }
                    }.joinToString(" · ")
                    if (details.isNotBlank()) {
                        Text(
                            text = details,
                            style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
                        )
                    }
                }
            }
        }

        if (tasks.isNotEmpty() || events.isNotEmpty()) {
            Spacer(GlanceModifier.height(6.dp))
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                WidgetChip(
                    text = "Open",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPanel,
                    foreground = WidgetAccent,
                    action = openAction(context, "nimue://assistant"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Sync",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPanel,
                    foreground = WidgetMuted,
                    action = actionRunCallback<RefreshWidgetsAction>(),
                )
            }
        }
    }
}

class ClarifyWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val items = runCatching {
            NimueDatabase.getInstance(context).clarificationDao().widgetPending()
        }.getOrDefault(emptyList())
        provideContent {
            ClarifyWidgetContent(context, items)
        }
    }
}

@Composable
private fun ClarifyWidgetContent(context: Context, items: List<ClarificationEntity>) {
    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(ColorProvider(WidgetBg))
            .padding(12.dp),
    ) {
        WidgetHeader("Clarify", context) {
            Text(
                text = if (items.isEmpty()) "all clear" else "${items.size} pending",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
            )
        }
        Spacer(GlanceModifier.height(6.dp))
        if (items.isEmpty()) {
            Text(
                text = "Nothing waiting to be clarified. Capture a vague thought and it will show up here.",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 13.sp),
            )
        } else {
            for (item in items.take(4)) {
                Row(
                    modifier = GlanceModifier.fillMaxWidth().padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(
                        modifier = GlanceModifier
                            .defaultWeight()
                            .clickable(openAction(context, "nimue://clarify")),
                    ) {
                        Text(
                            text = item.rawText.take(110),
                            style = TextStyle(color = ColorProvider(WidgetText), fontSize = 12.sp),
                        )
                        if (!item.aiNotes.isNullOrBlank()) {
                            Text(
                                text = item.aiNotes.take(90),
                                style = TextStyle(
                                    color = ColorProvider(WidgetMuted),
                                    fontSize = 10.sp,
                                ),
                            )
                        }
                    }
                    Text(
                        text = "✕",
                        style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 13.sp),
                        modifier = GlanceModifier
                            .padding(6.dp)
                            .clickable(
                                actionRunCallback<DismissClarificationAction>(
                                    actionParametersOf(WidgetKeys.ClarificationId to item.id),
                                ),
                            ),
                    )
                }
            }
        }
        Spacer(GlanceModifier.height(6.dp))
        Row(modifier = GlanceModifier.fillMaxWidth()) {
            WidgetChip(
                text = "Discuss",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetAccentSoft,
                foreground = WidgetText,
                action = openAction(context, "nimue://review"),
            )
            Spacer(GlanceModifier.width(6.dp))
            WidgetChip(
                text = "Talk",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetPanel,
                foreground = WidgetText,
                action = openAction(context, "nimue://voice"),
            )
            Spacer(GlanceModifier.width(6.dp))
            WidgetChip(
                text = "Open",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetPanel,
                foreground = WidgetAccent,
                action = openAction(context, "nimue://clarify"),
            )
        }
    }
}

class HighlightedTasksWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = HighlightedTasksWidget()
}

class AssistantWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = AssistantWidget()
}

class TodayWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = TodayWidget()
}

class ClarifyWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = ClarifyWidget()
}

object WidgetUpdater {
    fun update(context: Context) {
        val appContext = context.applicationContext
        CoroutineScope(Dispatchers.IO).launch { refresh(appContext) }
    }

    suspend fun refresh(context: Context) {
        val appContext = context.applicationContext
        runCatching { HighlightedTasksWidget().updateAll(appContext) }
        runCatching { AssistantWidget().updateAll(appContext) }
        runCatching { TodayWidget().updateAll(appContext) }
        runCatching { ClarifyWidget().updateAll(appContext) }
    }
}
