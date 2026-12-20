package com.yermie.nimue.ui

import androidx.compose.ui.graphics.Color
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

val RECURRENCE_OPTIONS: List<Pair<String, String>> = listOf(
    "Does not repeat" to "",
    "Every day" to "FREQ=DAILY",
    "Every weekday" to "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
    "Every week" to "FREQ=WEEKLY",
    "Every 2 weeks" to "FREQ=WEEKLY;INTERVAL=2",
    "Every month" to "FREQ=MONTHLY",
    "Every year" to "FREQ=YEARLY",
)

val REMINDER_OFFSET_PRESETS: List<Pair<Int, String>> = listOf(
    0 to "At time",
    10 to "10 min before",
    60 to "1 hour before",
    1440 to "1 day before",
)

fun parseHexColor(hex: String, fallback: Color = Color(0xFF8B9DFF)): Color =
    runCatching {
        val cleaned = hex.removePrefix("#")
        if (cleaned.length == 6) Color(android.graphics.Color.parseColor("#$cleaned")) else fallback
    }.getOrDefault(fallback)

fun isoToMillis(iso: String?): Long? =
    if (iso.isNullOrBlank()) null else runCatching { Instant.parse(iso).toEpochMilli() }.getOrNull()

fun millisToIso(millis: Long): String = Instant.ofEpochMilli(millis).toString()

fun isoToLocalDateTime(iso: String?): LocalDateTime? =
    isoToMillis(iso)?.let { Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()).toLocalDateTime() }

fun localDateTimeToIso(value: LocalDateTime): String =
    value.atZone(ZoneId.systemDefault()).toInstant().toString()

fun formatDateTime(iso: String?): String {
    val dt = isoToLocalDateTime(iso) ?: return ""
    return dt.format(DateTimeFormatter.ofPattern("MMM d, HH:mm", Locale.getDefault()))
}

fun formatDate(iso: String?): String {
    val dt = isoToLocalDateTime(iso) ?: return ""
    return dt.format(DateTimeFormatter.ofPattern("MMM d", Locale.getDefault()))
}

fun formatTime(iso: String?): String {
    val dt = isoToLocalDateTime(iso) ?: return ""
    return dt.format(DateTimeFormatter.ofPattern("HH:mm", Locale.getDefault()))
}

fun localDateKey(iso: String?): LocalDate? =
    isoToMillis(iso)?.let { Instant.ofEpochMilli(it).atZone(ZoneId.systemDefault()).toLocalDate() }

fun describeRecurrence(rule: String?): String? {
    if (rule.isNullOrBlank()) return null
    val parts = rule.uppercase(Locale.ROOT).split(';').mapNotNull {
        val idx = it.indexOf('=')
        if (idx <= 0) null else it.substring(0, idx) to it.substring(idx + 1)
    }.toMap()
    val interval = parts["INTERVAL"]?.toIntOrNull() ?: 1
    val prefix = if (interval > 1) "every $interval " else "every "
    return when (parts["FREQ"]) {
        "DAILY" -> if (interval > 1) "${prefix}days" else "every day"
        "WEEKLY" -> {
            val days = parts["BYDAY"]?.split(',')?.joinToString(", ") { day ->
                mapOf(
                    "MO" to "Mon", "TU" to "Tue", "WE" to "Wed", "TH" to "Thu",
                    "FR" to "Fri", "SA" to "Sat", "SU" to "Sun",
                )[day] ?: day
            }
            if (days != null) "${if (interval > 1) "${prefix}weeks on " else "weekly on "}$days"
            else if (interval > 1) "${prefix}weeks" else "every week"
        }
        "MONTHLY" -> if (interval > 1) "${prefix}months" else "every month"
        "YEARLY" -> if (interval > 1) "${prefix}years" else "every year"
        else -> rule
    }
}
