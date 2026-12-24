package com.yermie.nimue.reminders

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.yermie.nimue.data.UserSettingsDto
import com.yermie.nimue.data.local.EventEntity
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.data.local.decodeMessages
import com.yermie.nimue.data.local.decodeReminders
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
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
        for (rawId in previous) {
            val periodic = rawId.startsWith("p:")
            val code = rawId.substringAfter(':').toIntOrNull() ?: continue
            val receiverClass = if (periodic) {
                PeriodicNotificationReceiver::class.java
            } else {
                ReminderReceiver::class.java
            }
            val intent = Intent(context, receiverClass)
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
            val pool = decodeMessages(task.reminderMessagesJson)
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
                    val seed = "${task.id}:${spec.id}:$trigger"
                    val message = pickMessage(pool, task.title, baseMillis, seed)
                    scheduleReminder(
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
            val pool = decodeMessages(event.reminderMessagesJson)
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
                    val seed = "${event.id}:${spec.id}:$trigger"
                    val message = pickMessage(pool, event.title, baseMillis, seed)
                    scheduleReminder(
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

        if (settings.periodicNotifications.enabled) {
            for (time in settings.periodicNotifications.times.map { it.trim() }.filter { it.isNotEmpty() }.distinct()) {
                val parsed = parseTime(time) ?: continue
                var target = LocalDate.now().atTime(parsed).atZone(ZoneId.systemDefault())
                if (target.toInstant().toEpochMilli() <= now) {
                    target = target.plusDays(1)
                }
                val requestCode = "periodic:$time".hashCode()
                val intent = Intent(context, PeriodicNotificationReceiver::class.java).apply {
                    putExtra(PeriodicNotificationReceiver.EXTRA_TIME_SLOT, time)
                    putExtra(PeriodicNotificationReceiver.EXTRA_NOTIFICATION_ID, requestCode)
                }
                val pi = PendingIntent.getBroadcast(
                    context,
                    requestCode,
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
                if (setAlarm(alarmManager, target.toInstant().toEpochMilli(), pi)) {
                    newIds.add("p:$requestCode")
                }
            }
        }

        prefs.edit().putStringSet(KEY_IDS, newIds).apply()
    }

    private fun pickMessage(
        pool: List<String>,
        title: String,
        baseMillis: Long,
        seed: String,
    ): String {
        val messages = pool.filter { it.isNotBlank() }
        if (messages.isNotEmpty()) {
            return messages[Math.floorMod(seed.hashCode(), messages.size)]
        }
        val variants = fallbackVariants(title, baseMillis)
        return variants[Math.floorMod(seed.hashCode(), variants.size)]
    }

    private fun fallbackVariants(title: String, baseMillis: Long): List<String> {
        val time = runCatching {
            Instant.ofEpochMilli(baseMillis)
                .atZone(ZoneId.systemDefault())
                .toLocalTime()
                .format(DateTimeFormatter.ofPattern("HH:mm"))
        }.getOrNull()
        val at = if (time != null) " at $time" else ""
        return listOf(
            "A gentle reminder from Nimue: “$title” is coming up$at. I’m here if you need a hand — take it one step at a time.",
            "Nimue here, just checking in about “$title”$at. You’ve got this, and I’m right here if you want to talk it through.",
            "Keeping “$title” on your radar$at. No rush — one small step is enough, and I can help with the rest.",
            "A caring nudge about “$title”$at. Take a breath, do what you can, and be kind to yourself — I’m rooting for you.",
        )
    }

    private fun scheduleReminder(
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
        if (setAlarm(alarmManager, triggerAt, pi)) {
            newIds.add("r:$requestCode")
        }
    }

    private fun setAlarm(alarmManager: AlarmManager, triggerAt: Long, pi: PendingIntent): Boolean {
        val canExact = Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
        return try {
            if (canExact) {
                alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            } else {
                alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
            }
            true
        } catch (err: SecurityException) {
            runCatching { alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi) }
                .isSuccess
        }
    }

    private fun parseIso(iso: String): Long? =
        runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()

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

    private fun parseTime(value: String): LocalTime? = runCatching {
        val parts = value.split(':')
        LocalTime.of(parts[0].toInt(), parts.getOrElse(1) { "0" }.toInt())
    }.getOrNull()
}
