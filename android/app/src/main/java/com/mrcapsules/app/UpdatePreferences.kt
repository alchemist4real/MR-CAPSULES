package com.mrcapsules.app

import android.content.Context

class UpdatePreferences(context: Context) {
    private val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var lastContentSha: String?
        get() = prefs.getString(KEY_CONTENT_SHA, null)
        set(value) = prefs.edit().putString(KEY_CONTENT_SHA, value).apply()

    var lastContentTitle: String?
        get() = prefs.getString(KEY_CONTENT_TITLE, null)
        set(value) = prefs.edit().putString(KEY_CONTENT_TITLE, value).apply()

    var lastWebSha: String?
        get() = prefs.getString(KEY_WEB_SHA, null)
        set(value) = prefs.edit().putString(KEY_WEB_SHA, value).apply()

    var pendingWebRefresh: Boolean
        get() = prefs.getBoolean(KEY_PENDING_WEB_REFRESH, false)
        set(value) = prefs.edit().putBoolean(KEY_PENDING_WEB_REFRESH, value).apply()

    var lastNotifiedApkVersion: Int
        get() = prefs.getInt(KEY_NOTIFIED_APK_VERSION, 0)
        set(value) = prefs.edit().putInt(KEY_NOTIFIED_APK_VERSION, value).apply()

    var lastCheckAtMs: Long
        get() = prefs.getLong(KEY_LAST_CHECK_MS, 0L)
        set(value) = prefs.edit().putLong(KEY_LAST_CHECK_MS, value).apply()

    var notificationPermissionRequested: Boolean
        get() = prefs.getBoolean(KEY_NOTIF_PERM_REQUESTED, false)
        set(value) = prefs.edit().putBoolean(KEY_NOTIF_PERM_REQUESTED, value).apply()

    companion object {
        private const val PREFS_NAME = "mr_capsules_updates"
        private const val KEY_CONTENT_SHA = "last_content_sha"
        private const val KEY_CONTENT_TITLE = "last_content_title"
        private const val KEY_WEB_SHA = "last_web_sha"
        private const val KEY_PENDING_WEB_REFRESH = "pending_web_refresh"
        private const val KEY_NOTIFIED_APK_VERSION = "last_notified_apk_version"
        private const val KEY_LAST_CHECK_MS = "last_check_ms"
        private const val KEY_NOTIF_PERM_REQUESTED = "notif_perm_requested"
    }
}
