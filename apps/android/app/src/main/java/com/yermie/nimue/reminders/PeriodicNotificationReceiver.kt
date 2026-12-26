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
        fun timeOfDay(iso: String?): String? {
            if (iso.isNullOrBlank()) return null
            return runCatching {
                Instant.parse(iso)
                    .atZone(ZoneId.systemDefault())
                    .format(DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault()))
            }.getOrNull()
        }
        val taskBits = tasks.filter { it.status == "todo" }.take(2).map { task ->
            val time = timeOfDay(task.scheduledStart ?: task.dueAt)
            if (time != null) "“${task.title}” at $time" else "“${task.title}”"
        }
        val eventText = events.firstOrNull()?.let { event ->
            val time = timeOfDay(event.startsAt)
            if (time != null) "“${event.title}” at $time" else "“${event.title}”"
        }
        val pertinent = buildList {
            if (taskBits.isNotEmpty()) add("tasks ${taskBits.joinToString(" and ")}")
            if (eventText != null) add("$eventText on your calendar")
        }.joinToString("; ")
        val hour = slot.substringBefore(':').toIntOrNull() ?: java.time.LocalTime.now().hour
        val seed = LocalDate.now().dayOfYear * 31 + hour
        if (pertinent.isEmpty()) {
            val clear = listOf(
                "Nimue: no tasks or events are due today. Your schedule is clear.",
                "Nimue update: nothing is pending on your list right now.",
                "Nimue: your schedule is clear for the rest of today.",
            )
            return clear[Math.floorMod(seed, clear.size)]
        }
        val templates = listOf(
            "Nimue update: $pertinent.",
            "Your brief from Nimue: $pertinent.",
            "On your radar: $pertinent.",
            "Nimue check-in: $pertinent. Open the app for full details.",
        )
        return templates[Math.floorMod(seed, templates.size)]
    }

    companion object {
        const val EXTRA_TIME_SLOT = "time_slot"
        const val EXTRA_NOTIFICATION_ID = "notification_id"
    }
}
