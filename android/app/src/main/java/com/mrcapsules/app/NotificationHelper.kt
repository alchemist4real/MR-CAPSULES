package com.mrcapsules.app

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat

object NotificationHelper {

    const val CHANNEL_CONTENT = "content_updates"
    const val CHANNEL_APP = "app_updates"

    private const val NOTIF_ID_CONTENT = 1001
    private const val NOTIF_ID_APP_UPDATE = 1002

    const val EXTRA_REFRESH_CONTENT = "extra_refresh_content"
    const val EXTRA_PROMPT_APK_UPDATE = "extra_prompt_apk_update"

    fun createChannels(context: Context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return

        val contentChannel = NotificationChannel(
            CHANNEL_CONTENT,
            context.getString(R.string.channel_content_name),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = context.getString(R.string.channel_content_desc)
            enableLights(true)
            lightColor = ContextCompat.getColor(context, R.color.c3_french_blue)
        }

        val appChannel = NotificationChannel(
            CHANNEL_APP,
            context.getString(R.string.channel_app_name),
            NotificationManager.IMPORTANCE_DEFAULT
        ).apply {
            description = context.getString(R.string.channel_app_desc)
            enableLights(true)
            lightColor = ContextCompat.getColor(context, R.color.c3_french_blue)
        }

        manager.createNotificationChannels(listOf(contentChannel, appChannel))
    }

    fun hasNotificationPermission(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            ContextCompat.checkSelfPermission(
                context,
                Manifest.permission.POST_NOTIFICATIONS
            ) == PackageManager.PERMISSION_GRANTED
        } else {
            NotificationManagerCompat.from(context).areNotificationsEnabled()
        }
    }

    fun showContentUpdated(context: Context, commitTitle: String) {
        if (!hasNotificationPermission(context)) return
        createChannels(context)

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_REFRESH_CONTENT, true)
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            NOTIF_ID_CONTENT,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val notification = NotificationCompat.Builder(context, CHANNEL_CONTENT)
            .setSmallIcon(R.drawable.ic_stat_capsules)
            .setColor(ContextCompat.getColor(context, R.color.c3_french_blue))
            .setContentTitle("Content updated")
            .setContentText(commitTitle)
            .setStyle(NotificationCompat.BigTextStyle().bigText(commitTitle))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(NOTIF_ID_CONTENT, notification)
        } catch (_: SecurityException) {
            // Permission revoked between check and notify
        }
    }

    fun showAppUpdateAvailable(context: Context, versionName: String, notes: String) {
        if (!hasNotificationPermission(context)) return
        createChannels(context)

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_PROMPT_APK_UPDATE, true)
        }
        val pendingIntent = PendingIntent.getActivity(
            context,
            NOTIF_ID_APP_UPDATE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val body = if (notes.isNotBlank()) "v$versionName · $notes" else "Tap to download and install v$versionName."
        val notification = NotificationCompat.Builder(context, CHANNEL_APP)
            .setSmallIcon(R.drawable.ic_stat_capsules)
            .setColor(ContextCompat.getColor(context, R.color.c3_french_blue))
            .setContentTitle("App update available")
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent)
            .build()

        try {
            NotificationManagerCompat.from(context).notify(NOTIF_ID_APP_UPDATE, notification)
        } catch (_: SecurityException) {
            // Permission revoked between check and notify
        }
    }
}
