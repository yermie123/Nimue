package com.yermie.nimue.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.yermie.nimue.data.repo.NimueRepository

class SyncWorker(appContext: Context, params: WorkerParameters) : CoroutineWorker(appContext, params) {
    override suspend fun doWork(): Result {
        val repo = NimueRepository.getInstance(applicationContext)
        if (!repo.isLoggedIn()) return Result.success()
        return try {
            repo.sync()
            Result.success()
        } catch (err: Exception) {
            Result.retry()
        }
    }
}
