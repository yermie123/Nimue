package com.yermie.nimue.reminders

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.yermie.nimue.NimueApp
import com.yermie.nimue.R
import com.yermie.nimue.data.local.EventEntity
import com.yermie.nimue.data.local.NimueDatabase
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.session.SessionStore
import com.yermie.nimue.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

class PeriodicNotificationReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val store = SessionStore(context)
                val settings = store.settings()
                val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, "periodic".hashCode())
                val slot = intent.getStringExtra(EXTRA_TIME_SLOT) ?: ""
                val db = NimueDatabase.getInstance(context)
                if (settings.periodicNotifications.enabled &&
                    !ReminderScheduler.isInQuietHours(settings) &&
                    canPostNotifications(context)
                ) {
                    val now = LocalDate.now()
                    val start = now.atStartOfDay(ZoneId.systemDefault()).toInstant().toString()
                    val end = now.plusDays(1).atStartOfDay(ZoneId.systemDefault()).toInstant().toString()
                    val todayTasks = runCatching { db.taskDao().widgetTodayTasks(end) }
                        .getOrDefault(emptyList())
                    val tasks = if (todayTasks.isNotEmpty()) {
                        todayTasks
                    } else {
                        runCatching { db.taskDao().widgetTasks() }.getOrDefault(emptyList())
                    }
                    val events = runCatching { db.eventDao().widgetTodayEvents(start, end) }
                        .getOrDefault(emptyList())
                    val message = buildMessage(tasks, events, slot)
                    NimueApp.ensureChannels(context)
                    val contentIntent = PendingIntent.getActivity(
                        context,
                        notificationId,
                        Intent(context, MainActivity::class.java).apply {
                            addFlags(
                                Intent.FLAG_ACTIVITY_NEW_TASK or
                                    Intent.FLAG_ACTIVITY_CLEAR_TOP or
                                    Intent.FLAG_ACTIVITY_SINGLE_TOP,
                            )
                        },
                        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                    )
                    val notification = NotificationCompat.Builder(context, NimueApp.CHANNEL_UPDATES)
                        .setSmallIcon(R.drawable.ic_notification)
                        .setContentTitle("Nimue")
                        .setContentText(message)
                        .setStyle(NotificationCompat.BigTextStyle().bigText(message))
                        .setPriority(NotificationCompat.PRIORITY_DEFAULT)
                        .setAutoCancel(true)
                        .setContentIntent(contentIntent)
                        .build()
                    NotificationManagerCompat.from(context).notify(notificationId, notification)
                }
                // Re-arm alarms so this periodic slot fires again tomorrow.
                runCatching {
                    ReminderScheduler.reschedule(
                        context = context,
                        settings = settings,
                        tasks = db.taskDao().getAll(),
                        events = db.eventDao().getAll(),
                    )
                }
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun canPostNotifications(context: Context): Boolean =
        Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED

    private fun buildMessage(tasks: List<TaskEntity>, events: List<EventEntity>, slot: String): String {
        val taskTitles = tasks.filter { it.status == "todo" }.take(2).map { "“${it.title}”" }
        val eventText = events.firstOrNull()?.let { event ->
            val time = runCatching {
                Instant.parse(event.startsAt)
                    .atZone(ZoneId.systemDefault())
                    .format(DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault()))
            }.getOrNull()
            if (time != null) "“${event.title}” at $time" else "“${event.title}”"
        }
        val pertinent = buildList {
            if (taskTitles.isNotEmpty()) add("tasks like ${taskTitles.joinToString(" and ")}")
            if (eventText != null) add("$eventText on your calendar")
        }.joinToString(", and ")
        val hour = slot.substringBefore(':').toIntOrNull() ?: java.time.LocalTime.now().hour
        val seed = LocalDate.now().dayOfYear * 31 + hour
        if (pertinent.isEmpty()) {
            val calm = listOf(
                "A quiet check-in from Nimue: your list is clear right now. Take a breath and enjoy the space — I’m here whenever you need me.",
                "Nimue here — nothing pressing is waiting for you at the moment. A good time to rest or think ahead; I’m here if you want to talk anything through.",
                "Just popping in: nothing urgent is on your radar right now. Hope your day is treating you kindly — I’m here when you need a hand.",
            )
            return calm[Math.floorMod(seed, calm.size)]
        }
        val templates = listOf(
            "A little check-in from Nimue: on your radar right now are $pertinent. I’m here if you’d like to talk any of it through.",
            "Thinking of you — the things that matter most today are $pertinent. One step at a time; I’ve got your back.",
            "Quick secretary update from Nimue: $pertinent. Tell me if you want to reshuffle anything, and we’ll make it feel manageable.",
            "Nimue here, gently keeping you company: $pertinent. No pressure — just a small reminder that I’m here to help.",
        )
        return templates[Math.floorMod(seed, templates.size)]
    }

    companion object {
        const val EXTRA_TIME_SLOT = "time_slot"
        const val EXTRA_NOTIFICATION_ID = "notification_id"
    }
}
