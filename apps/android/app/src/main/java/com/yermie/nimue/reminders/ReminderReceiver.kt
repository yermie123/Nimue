package com.yermie.nimue.reminders

import android.Manifest
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.yermie.nimue.NimueApp
import com.yermie.nimue.R
import com.yermie.nimue.data.session.SessionStore
import com.yermie.nimue.ui.MainActivity

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val settings = SessionStore(context).settings()
        if (ReminderScheduler.isInQuietHours(settings)) return

        if (android.os.Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        val itemId = intent.getStringExtra(EXTRA_ITEM_ID) ?: return
        val kind = intent.getStringExtra(EXTRA_KIND) ?: "task"
        val message = intent.getStringExtra(EXTRA_MESSAGE) ?: "Reminder from Nimue"
        val notificationId = intent.getIntExtra(EXTRA_NOTIFICATION_ID, itemId.hashCode())

        NimueApp.ensureChannels(context)

        val deepLink = if (kind == "event") {
            Uri.parse("nimue://calendar")
        } else {
            Uri.parse("nimue://task/$itemId")
        }
        val contentIntent = PendingIntent.getActivity(
            context,
            notificationId,
            Intent(Intent.ACTION_VIEW, deepLink, context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        val notification = NotificationCompat.Builder(context, NimueApp.CHANNEL_REMINDERS)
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

    companion object {
        const val EXTRA_ITEM_ID = "item_id"
        const val EXTRA_KIND = "kind"
        const val EXTRA_MESSAGE = "message"
        const val EXTRA_NOTIFICATION_ID = "notification_id"
    }
}
