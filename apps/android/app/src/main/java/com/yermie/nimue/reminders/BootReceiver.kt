package com.yermie.nimue.reminders

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.yermie.nimue.data.repo.NimueRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val repo = NimueRepository.getInstance(context)
                if (repo.isLoggedIn()) {
                    runCatching { repo.sync() }
                    repo.rescheduleFromLocal()
                }
            } finally {
                pendingResult.finish()
            }
        }
    }
}
