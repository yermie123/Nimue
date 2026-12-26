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

private val WidgetBg = Color(0xFF0F1330)
private val WidgetPanel = Color(0xFF1B2246)
private val WidgetPanelBright = Color(0xFF232B58)
private val WidgetInk = Color(0xFF0B0E1C)
private val WidgetText = Color(0xFFF0F2FF)
private val WidgetMuted = Color(0xFFA5AED4)
private val WidgetPeriwinkle = Color(0xFF9AA8FF)
private val WidgetPeriwinkleSoft = Color(0xFF2C3670)
private val WidgetMint = Color(0xFF7FE0B4)
private val WidgetMintSoft = Color(0xFF1C4A40)
private val WidgetPeach = Color(0xFFF6B26B)
private val WidgetPeachSoft = Color(0xFF43311F)
private val WidgetLilac = Color(0xFFC3A6FF)
private val WidgetLilacSoft = Color(0xFF342B57)
private val WidgetSky = Color(0xFF7CC9FF)
private val WidgetSkySoft = Color(0xFF1E3850)
private val WidgetRose = Color(0xFFF58CA8)
private val WidgetRoseSoft = Color(0xFF432231)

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
    prominent: Boolean = false,
) {
    var chipModifier = modifier
        .background(ColorProvider(background))
        .cornerRadius(if (small) 8.dp else 13.dp)
        .padding(
            horizontal = if (small) 8.dp else 10.dp,
            vertical = when {
                small -> 4.dp
                prominent -> 11.dp
                else -> 8.dp
            },
        )
    if (action != null) chipModifier = chipModifier.clickable(action)
    Text(
        text = text,
        style = TextStyle(
            color = ColorProvider(foreground),
            fontSize = when {
                small -> 10.sp
                prominent -> 15.sp
                else -> 12.sp
            },
            fontWeight = if (prominent) FontWeight.Bold else FontWeight.Medium,
            textAlign = TextAlign.Center,
        ),
        modifier = chipModifier,
    )
}

@Composable
private fun WidgetTitle(
    title: String,
    color: Color,
    subtitle: String? = null,
    action: Action? = null,
) {
    var modifier: GlanceModifier = GlanceModifier
    if (action != null) modifier = modifier.clickable(action)
    Column(modifier) {
        Text(
            text = title,
            style = TextStyle(
                color = ColorProvider(color),
                fontWeight = FontWeight.Bold,
                fontSize = 16.sp,
            ),
        )
        if (!subtitle.isNullOrBlank()) {
            Text(
                text = subtitle,
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
            )
        }
    }
}

@Composable
private fun TaskRow(
    context: Context,
    task: TaskEntity,
    showMeta: Boolean = true,
) {
    Column(
        modifier = GlanceModifier
            .fillMaxWidth()
            .padding(vertical = 3.dp)
            .background(ColorProvider(WidgetPanel))
            .cornerRadius(14.dp)
            .padding(horizontal = 8.dp, vertical = 6.dp),
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(
                modifier = GlanceModifier
                    .defaultWeight()
                    .clickable(openAction(context, "nimue://task/${task.id}")),
            ) {
                Text(
                    text = task.title,
                    style = TextStyle(color = ColorProvider(WidgetText), fontSize = 13.sp),
                )
                if (showMeta) {
                    val meta = formatTaskMeta(task.dueAt ?: task.scheduledStart)
                    if (meta != null) {
                        Text(
                            text = meta,
                            style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
                        )
                    }
                }
            }
            Spacer(GlanceModifier.width(6.dp))
            WidgetChip(
                text = "Done",
                small = true,
                background = WidgetMintSoft,
                foreground = WidgetMint,
                action = actionRunCallback<CompleteTaskAction>(
                    actionParametersOf(WidgetKeys.TaskId to task.id),
                ),
            )
        }
    }
}

@Composable
private fun EventRow(context: Context, event: EventEntity) {
    Row(
        modifier = GlanceModifier
            .fillMaxWidth()
            .padding(vertical = 3.dp)
            .background(ColorProvider(WidgetPanel))
            .cornerRadius(14.dp)
            .padding(horizontal = 8.dp, vertical = 6.dp)
            .clickable(openAction(context, "nimue://calendar")),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(
            modifier = GlanceModifier
                .background(ColorProvider(WidgetSkySoft))
                .cornerRadius(9.dp)
                .padding(horizontal = 6.dp, vertical = 4.dp),
        ) {
            Text(
                text = formatEventTime(event.startsAt) ?: "--:--",
                style = TextStyle(
                    color = ColorProvider(WidgetSky),
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Medium,
                ),
            )
        }
        Spacer(GlanceModifier.width(8.dp))
        Column(modifier = GlanceModifier.defaultWeight()) {
            Text(
                text = event.title,
                style = TextStyle(color = ColorProvider(WidgetText), fontSize = 13.sp),
            )
            if (!event.location.isNullOrBlank()) {
                Text(
                    text = event.location,
                    style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 10.sp),
                )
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
            .padding(14.dp),
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WidgetTitle(
                title = "Tasks",
                color = WidgetMint,
                subtitle = if (tasks.isEmpty()) null else "${tasks.size} open",
                action = openAction(context),
            )
            Spacer(GlanceModifier.defaultWeight())
            WidgetChip(
                text = "Sync",
                small = true,
                background = WidgetPanel,
                foreground = WidgetMuted,
                action = actionRunCallback<RefreshWidgetsAction>(),
            )
        }
        Spacer(GlanceModifier.height(8.dp))

        if (tasks.isEmpty()) {
            Text(
                text = "Nothing on your list yet. Add a task or ask Nimue to capture one for you.",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 13.sp),
            )
            Spacer(GlanceModifier.height(10.dp))
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                WidgetChip(
                    text = "Add task",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetMint,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://capture"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Talk",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeriwinkle,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://voice"),
                )
            }
        } else {
            for (task in tasks.take(5)) {
                TaskRow(context = context, task = task)
            }
            Spacer(GlanceModifier.height(8.dp))
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                WidgetChip(
                    text = "Talk to Nimue",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeriwinkle,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://voice"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Review",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeachSoft,
                    foreground = WidgetPeach,
                    action = openAction(context, "nimue://review"),
                )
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
            .padding(14.dp),
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WidgetTitle(
                title = "Nimue",
                color = WidgetPeriwinkle,
                subtitle = "How can I help?",
                action = openAction(context),
            )
            Spacer(GlanceModifier.defaultWeight())
            WidgetChip(
                text = "Sync",
                small = true,
                background = WidgetPanel,
                foreground = WidgetMuted,
                action = actionRunCallback<RefreshWidgetsAction>(),
            )
        }
        Spacer(GlanceModifier.height(10.dp))

        WidgetChip(
            text = "Talk to Nimue",
            modifier = GlanceModifier.fillMaxWidth(),
            background = WidgetPeriwinkle,
            foreground = WidgetInk,
            prominent = true,
            action = openAction(context, "nimue://voice"),
        )
        Spacer(GlanceModifier.height(8.dp))
        Row(modifier = GlanceModifier.fillMaxWidth()) {
            WidgetChip(
                text = "Review",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetPeachSoft,
                foreground = WidgetPeach,
                action = openAction(context, "nimue://review"),
            )
            Spacer(GlanceModifier.width(6.dp))
            WidgetChip(
                text = "Ask",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetLilacSoft,
                foreground = WidgetLilac,
                action = openAction(context, "nimue://assistant"),
            )
            Spacer(GlanceModifier.width(6.dp))
            WidgetChip(
                text = "Add",
                modifier = GlanceModifier.defaultWeight(),
                background = WidgetMintSoft,
                foreground = WidgetMint,
                action = openAction(context, "nimue://capture"),
            )
        }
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
            .padding(14.dp),
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WidgetTitle(
                title = "Today",
                color = WidgetSky,
                subtitle = dateLabel,
                action = openAction(context, "nimue://calendar"),
            )
            Spacer(GlanceModifier.defaultWeight())
            WidgetChip(
                text = "Sync",
                small = true,
                background = WidgetPanel,
                foreground = WidgetMuted,
                action = actionRunCallback<RefreshWidgetsAction>(),
            )
        }
        Spacer(GlanceModifier.height(8.dp))

        if (tasks.isEmpty() && events.isEmpty()) {
            Text(
                text = "No tasks or events are due today. Your schedule is clear.",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 13.sp),
            )
            Spacer(GlanceModifier.height(10.dp))
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                WidgetChip(
                    text = "Review",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeachSoft,
                    foreground = WidgetPeach,
                    action = openAction(context, "nimue://review"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Talk",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeriwinkle,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://voice"),
                )
            }
        } else {
            if (tasks.isNotEmpty()) {
                Text(
                    text = "TASKS",
                    style = TextStyle(
                        color = ColorProvider(WidgetMint),
                        fontWeight = FontWeight.Medium,
                        fontSize = 10.sp,
                    ),
                )
                Spacer(GlanceModifier.height(2.dp))
                for (task in tasks.take(4)) {
                    TaskRow(context = context, task = task, showMeta = true)
                }
            }
            if (events.isNotEmpty()) {
                if (tasks.isNotEmpty()) Spacer(GlanceModifier.height(4.dp))
                Text(
                    text = "ON THE CALENDAR",
                    style = TextStyle(
                        color = ColorProvider(WidgetSky),
                        fontWeight = FontWeight.Medium,
                        fontSize = 10.sp,
                    ),
                )
                Spacer(GlanceModifier.height(2.dp))
                for (event in events.take(3)) {
                    EventRow(context = context, event = event)
                }
            }
            Spacer(GlanceModifier.height(8.dp))
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                WidgetChip(
                    text = "Review",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeach,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://review"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Talk to Nimue",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeriwinkle,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://voice"),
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
            .padding(14.dp),
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WidgetTitle(
                title = "Clarify",
                color = WidgetLilac,
                subtitle = "Loose ends to talk through",
                action = openAction(context, "nimue://clarify"),
            )
            Spacer(GlanceModifier.defaultWeight())
            WidgetChip(
                text = if (items.isEmpty()) "All clear" else "${items.size} pending",
                small = true,
                background = WidgetLilacSoft,
                foreground = WidgetLilac,
                action = openAction(context, "nimue://clarify"),
            )
        }
        Spacer(GlanceModifier.height(8.dp))

        if (items.isEmpty()) {
            Text(
                text = "Nothing waiting to be clarified. Quick thoughts can be saved here until you have time to sort them out.",
                style = TextStyle(color = ColorProvider(WidgetMuted), fontSize = 13.sp),
            )
            Spacer(GlanceModifier.height(10.dp))
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                WidgetChip(
                    text = "Add a note",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetLilacSoft,
                    foreground = WidgetLilac,
                    action = openAction(context, "nimue://capture"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Talk",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeriwinkle,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://voice"),
                )
            }
        } else {
            for (item in items.take(4)) {
                Column(
                    modifier = GlanceModifier
                        .fillMaxWidth()
                        .padding(vertical = 3.dp)
                        .background(ColorProvider(WidgetPanel))
                        .cornerRadius(14.dp)
                        .padding(8.dp),
                ) {
                    Row(
                        modifier = GlanceModifier.fillMaxWidth(),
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
                                    text = item.aiNotes.take(100),
                                    style = TextStyle(
                                        color = ColorProvider(WidgetMuted),
                                        fontSize = 10.sp,
                                    ),
                                )
                            }
                        }
                        Spacer(GlanceModifier.width(6.dp))
                        WidgetChip(
                            text = "Dismiss",
                            small = true,
                            background = WidgetRoseSoft,
                            foreground = WidgetRose,
                            action = actionRunCallback<DismissClarificationAction>(
                                actionParametersOf(WidgetKeys.ClarificationId to item.id),
                            ),
                        )
                    }
                }
            }
            Spacer(GlanceModifier.height(8.dp))
            Row(modifier = GlanceModifier.fillMaxWidth()) {
                WidgetChip(
                    text = "Discuss",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeach,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://review"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Talk",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetPeriwinkle,
                    foreground = WidgetInk,
                    action = openAction(context, "nimue://voice"),
                )
                Spacer(GlanceModifier.width(6.dp))
                WidgetChip(
                    text = "Open",
                    modifier = GlanceModifier.defaultWeight(),
                    background = WidgetLilacSoft,
                    foreground = WidgetLilac,
                    action = openAction(context, "nimue://clarify"),
                )
            }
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
