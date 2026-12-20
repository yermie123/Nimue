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
import androidx.glance.action.clickable
import androidx.glance.appwidget.GlanceAppWidget
import androidx.glance.appwidget.GlanceAppWidgetReceiver
import androidx.glance.appwidget.action.actionStartActivity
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
import androidx.glance.text.TextStyle
import androidx.glance.unit.ColorProvider
import com.yermie.nimue.data.local.NimueDatabase
import com.yermie.nimue.data.local.TaskEntity
import com.yermie.nimue.ui.MainActivity
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class HighlightedTasksWidget : GlanceAppWidget() {
    override suspend fun provideGlance(context: Context, id: GlanceId) {
        val tasks = runCatching {
            NimueDatabase.getInstance(context).taskDao().widgetTasks()
        }.getOrDefault(emptyList())

        provideContent {
            NimueWidgetContent(tasks)
        }
    }
}

class HighlightedTasksWidgetReceiver : GlanceAppWidgetReceiver() {
    override val glanceAppWidget: GlanceAppWidget = HighlightedTasksWidget()
}

@Composable
private fun NimueWidgetContent(tasks: List<TaskEntity>) {
    val context = LocalContext.current
    val openApp = Intent(context, MainActivity::class.java)

    Column(
        modifier = GlanceModifier
            .fillMaxSize()
            .background(ColorProvider(Color(0xFF14172A)))
            .padding(12.dp),
    ) {
        Row(
            modifier = GlanceModifier.fillMaxWidth().clickable(actionStartActivity(openApp)),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Nimue",
                style = TextStyle(
                    color = ColorProvider(Color(0xFF8B9DFF)),
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp,
                ),
            )
            Spacer(GlanceModifier.defaultWeight())
            Text(
                text = if (tasks.isEmpty()) "Open" else "${tasks.size} highlighted",
                style = TextStyle(color = ColorProvider(Color(0xFF9AA3C7)), fontSize = 11.sp),
            )
        }
        Spacer(GlanceModifier.height(6.dp))

        if (tasks.isEmpty()) {
            Text(
                text = "No highlighted tasks yet. Tap to open Nimue.",
                style = TextStyle(color = ColorProvider(Color(0xFF9AA3C7)), fontSize = 13.sp),
            )
        } else {
            for (task in tasks.take(5)) {
                val intent = Intent(context, MainActivity::class.java).apply {
                    data = Uri.parse("nimue://task/${task.id}")
                    addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                }
                Row(
                    modifier = GlanceModifier
                        .fillMaxWidth()
                        .padding(vertical = 2.dp)
                        .clickable(actionStartActivity(intent)),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = if (task.highlighted) "★" else "•",
                        style = TextStyle(
                            color = ColorProvider(Color(0xFFF2C16B)),
                            fontSize = 13.sp,
                        ),
                    )
                    Spacer(GlanceModifier.width(6.dp))
                    Text(
                        text = task.title,
                        style = TextStyle(color = ColorProvider(Color(0xFFEEF1FF)), fontSize = 13.sp),
                    )
                }
            }
        }
    }
}

object WidgetUpdater {
    fun update(context: Context) {
        CoroutineScope(Dispatchers.IO).launch {
            runCatching { HighlightedTasksWidget().updateAll(context.applicationContext) }
        }
    }
}
