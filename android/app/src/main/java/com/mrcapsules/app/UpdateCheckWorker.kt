package com.mrcapsules.app

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class UpdateCheckWorker(
    appContext: Context,
    params: WorkerParameters
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val result = UpdateChecker.checkAll(applicationContext, notifyInBackground = true)
        if (result.hadNetworkError && result.contentCommit == null && result.apkUpdate == null) {
            Result.retry()
        } else {
            Result.success()
        }
    }

    companion object {
        const val WORK_NAME = "mr_capsules_update_check"
    }
}
