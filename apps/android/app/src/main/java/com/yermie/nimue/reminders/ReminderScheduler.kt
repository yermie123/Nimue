package com.yermie.nimue.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.yermie.nimue.data.UserSettingsDto
import com.yermie.nimue.data.local.EventEntity
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.local.decodeReminders
import java.time.Instant
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.Locale

object ReminderScheduler {
    private const val PREFS = "nimue_alarms"
    private const val KEY_IDS = "ids"

    fun reschedule(
        context: Context,
        settings: UserSettingsDto,
        tasks: List<TaskEntity>,
        events: List<EventEntity>,
    ) {
        val alarmManager = context.getSystemService(AlarmManager::class.java) ?: return
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val previous = prefs.getStringSet(KEY_IDS, emptySet()) ?: emptySet()
        for (id in previous) {
            val code = id.toIntOrNull() ?: continue
            val intent = Intent(context, ReminderReceiver::class.java)
            val pi = PendingIntent.getBroadcast(
                context,
                code,
                intent,
                PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE,
            )
            if (pi != null) {
                alarmManager.cancel(pi)
                pi.cancel()
            }
        }

        val newIds = mutableSetOf<String>()
        val now = System.currentTimeMillis()

        for (task in tasks) {
            if (task.deletedAt != null || task.status != "todo") continue
            val baseIso = task.dueAt ?: task.scheduledStart ?: continue
            val baseMillis = parseIso(baseIso) ?: continue
            val specs = decodeReminders(task.reminderSpecJson)
            for (spec in specs) {
                val trigger: Long? = when {
                    spec.mode == "relative" && spec.offsetMinutes != null -> {
                        val candidate = baseMillis - spec.offsetMinutes * 60_000L
                        nextFuture(candidate, task.recurrenceRule, now)
                    }
                    spec.mode == "absolute" && spec.at != null -> parseIso(spec.at)?.takeIf { it > now }
                    else -> null
                }
                if (trigger != null) {
                    val message = task.reminderMessage ?: fallbackMessage(task.title, baseMillis)
                    schedule(
                        context = context,
                        alarmManager = alarmManager,
                        requestCode = "${task.id}:${spec.id}".hashCode(),
                        itemId = task.id,
                        kind = "task",
                        message = message,
                        triggerAt = trigger,
                        newIds = newIds,
                    )
                }
            }
        }

        for (event in events) {
            if (event.deletedAt != null) continue
            val baseMillis = parseIso(event.startsAt) ?: continue
            val specs = decodeReminders(event.reminderSpecJson)
            for (spec in specs) {
                val trigger: Long? = when {
                    spec.mode == "relative" && spec.offsetMinutes != null -> {
                        val candidate = baseMillis - spec.offsetMinutes * 60_000L
                        nextFuture(candidate, event.recurrenceRule, now)
                    }
                    spec.mode == "absolute" && spec.at != null -> parseIso(spec.at)?.takeIf { it > now }
                    else -> null
                }
                if (trigger != null) {
                    val message = event.reminderMessage ?: fallbackMessage(event.title, baseMillis)
                    schedule(
                        context = context,
                        alarmManager = alarmManager,
                        requestCode = "${event.id}:${spec.id}".hashCode(),
                        itemId = event.id,
                        kind = "event",
                        message = message,
                        triggerAt = trigger,
                        newIds = newIds,
                    )
                }
            }
        }

        prefs.edit().putStringSet(KEY_IDS, newIds).apply()
    }

    private fun schedule(
        context: Context,
        alarmManager: AlarmManager,
        requestCode: Int,
        itemId: String,
        kind: String,
        message: String,
        triggerAt: Long,
        newIds: MutableSet<String>,
    ) {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            putExtra(ReminderReceiver.EXTRA_ITEM_ID, itemId)
            putExtra(ReminderReceiver.EXTRA_KIND, kind)
            putExtra(ReminderReceiver.EXTRA_MESSAGE, message)
            putExtra(ReminderReceiver.EXTRA_NOTIFICATION_ID, requestCode)
        }
        val pi = PendingIntent.getBroadcast(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
        try {
            if (canExact) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            } else {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            }
            newIds.add(requestCode.toString())
        } catch (err: SecurityException) {
            runCatching { alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi) }
        }
    }

    private fun parseIso(iso: String): Long? =
        runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()

    private fun fallbackMessage(title: String, baseMillis: Long): String {
        val time = runCatching {
            Instant.ofEpochMilli(baseMillis).atZone(ZoneId.systemDefault())
                .toLocalTime().format(java.time.format.DateTimeFormatter.ofPattern("HH:mm"))
        }.getOrNull()
        return if (time != null) "Just a nudge: $title at $time." else "Just a nudge: $title."
    }

    private fun nextFuture(candidate: Long, rule: String?, now: Long): Long? {
        if (candidate > now) return candidate
        if (rule.isNullOrBlank()) return null
        val upper = rule.uppercase(Locale.ROOT)
        val parts = upper.split(';').mapNotNull {
            val idx = it.indexOf('=')
            if (idx <= 0) null else it.substring(0, idx) to it.substring(idx + 1)
        }.toMap()
        val freq = parts["FREQ"] ?: return null
        val interval = parts["INTERVAL"]?.toLongOrNull()?.coerceAtLeast(1) ?: 1L
        var zdt = Instant.ofEpochMilli(candidate).atZone(ZoneId.systemDefault())
        var guard = 0
        while (zdt.toInstant().toEpochMilli() <= now && guard < 1000) {
            zdt = when (freq) {
                "DAILY" -> zdt.plusDays(interval)
                "WEEKLY" -> zdt.plusWeeks(interval)
                "MONTHLY" -> zdt.plusMonths(interval)
                "YEARLY" -> zdt.plusYears(interval)
                else -> return null
            }
            guard += 1
        }
        return zdt.toInstant().toEpochMilli().takeIf { it > now }
    }

    fun isInQuietHours(settings: UserSettingsDto): Boolean {
        if (!settings.quietHours.enabled) return false
        val now = ZonedDateTime.now().toLocalTime()
        val start = parseTime(settings.quietHours.start) ?: return false
        val end = parseTime(settings.quietHours.end) ?: return false
        return if (start <= end) {
            !now.isBefore(start) && now.isBefore(end)
        } else {
            !now.isBefore(start) || now.isBefore(end)
        }
    }

    private fun parseTime(value: String): java.time.LocalTime? = runCatching {
        val parts = value.split(':')
        java.time.LocalTime.of(parts[0].toInt(), parts.getOrElse(1) { "0" }.toInt())
    }.getOrNull()
}
