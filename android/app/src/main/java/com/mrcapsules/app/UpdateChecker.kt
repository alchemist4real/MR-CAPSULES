package com.mrcapsules.app

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class ApkReleaseInfo(
    val versionCode: Int,
    val versionName: String,
    val releaseUrl: String,
    val notes: String
)

data class UpdateCheckResult(
    val contentUpdated: Boolean,
    val contentCommit: FeedCommit?,
    val webUpdated: Boolean,
    val apkUpdate: ApkReleaseInfo?,
    val hadNetworkError: Boolean
)

object UpdateChecker {

    private const val TIMEOUT_MS = 12_000
    private const val MAX_BODY_BYTES = 512 * 1024

    fun checkAll(context: Context, notifyInBackground: Boolean): UpdateCheckResult {
        val prefs = UpdatePreferences(context)
        prefs.lastCheckAtMs = System.currentTimeMillis()

        var hadError = false
        var contentUpdated = false
        var latestContent: FeedCommit? = null

        // 1. Check MR-CAPSULES-CONTENT repo for new or modified modules
        val contentXml = httpGetText(BuildConfig.CONTENT_ATOM_URL)
        if (contentXml == null) {
            hadError = true
        } else {
            val parsed = AtomFeedParser.parseLatestCommit(contentXml)
            if (parsed != null) {
                latestContent = parsed
                val previous = prefs.lastContentSha
                if (previous == null) {
                    // First install baseline: record silently so we don't spam old commits
                    prefs.lastContentSha = parsed.sha
                    prefs.lastContentTitle = parsed.title
                } else if (previous != parsed.sha) {
                    prefs.lastContentSha = parsed.sha
                    prefs.lastContentTitle = parsed.title
                    contentUpdated = true
                    if (notifyInBackground) {
                        NotificationHelper.showContentUpdated(context, parsed.title)
                    }
                }
            }
        }

        // 2. Check MR-CAPSULES web repo for fresh web deployments (clears HTTP cache safely)
        var webUpdated = false
        val webXml = httpGetText(BuildConfig.WEB_ATOM_URL)
        if (webXml != null) {
            val parsed = AtomFeedParser.parseLatestCommit(webXml)
            if (parsed != null) {
                val previous = prefs.lastWebSha
                if (previous == null) {
                    prefs.lastWebSha = parsed.sha
                } else if (previous != parsed.sha) {
                    prefs.lastWebSha = parsed.sha
                    prefs.pendingWebRefresh = true
                    webUpdated = true
                }
            }
        }

        // 3. Check latest release metadata (opens official GitHub Releases page in browser;
        //    no in-app APK sideloader or REQUEST_INSTALL_PACKAGES permission)
        val apkUpdate = fetchNewerApkRelease()
        if (apkUpdate != null && notifyInBackground && apkUpdate.versionCode > prefs.lastNotifiedApkVersion) {
            prefs.lastNotifiedApkVersion = apkUpdate.versionCode
            NotificationHelper.showAppUpdateAvailable(context, apkUpdate.versionName, apkUpdate.notes)
        }

        return UpdateCheckResult(
            contentUpdated = contentUpdated,
            contentCommit = latestContent,
            webUpdated = webUpdated,
            apkUpdate = apkUpdate,
            hadNetworkError = hadError
        )
    }

    fun fetchNewerApkRelease(): ApkReleaseInfo? {
        val jsonText = httpGetText(BuildConfig.APK_VERSION_URL) ?: return null
        return try {
            val obj = JSONObject(jsonText)
            val versionCode = obj.optInt("versionCode", 0)
            val versionName = obj.optString("versionName", "").trim()
            val candidateUrl = obj.optString("releaseUrl", "").trim()
                .ifEmpty { BuildConfig.RELEASES_PAGE_URL }
            val notes = obj.optString("notes", "").trim()

            if (versionCode <= BuildConfig.VERSION_CODE) return null
            if (!candidateUrl.startsWith(BuildConfig.ALLOWED_RELEASE_PREFIX)) return null

            ApkReleaseInfo(
                versionCode = versionCode,
                versionName = versionName.ifEmpty { versionCode.toString() },
                releaseUrl = candidateUrl,
                notes = notes
            )
        } catch (_: Exception) {
            null
        }
    }

    private fun httpGetText(urlString: String): String? {
        var currentUrl = urlString
        var redirects = 0
        while (redirects < 5) {
            var conn: HttpURLConnection? = null
            try {
                val url = URL(currentUrl)
                if (!url.protocol.equals("https", ignoreCase = true)) return null
                conn = (url.openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    instanceFollowRedirects = false
                    connectTimeout = TIMEOUT_MS
                    readTimeout = TIMEOUT_MS
                    useCaches = false
                    setRequestProperty("User-Agent", "MrCapsulesAndroid/${BuildConfig.VERSION_NAME}")
                    setRequestProperty("Cache-Control", "no-cache")
                }
                val code = conn.responseCode
                if (code in 300..399) {
                    val loc = conn.getHeaderField("Location") ?: return null
                    currentUrl = URL(url, loc).toString()
                    redirects++
                    continue
                }
                if (code != HttpURLConnection.HTTP_OK) return null
                conn.inputStream.use { stream ->
                    val buffer = ByteArray(8192)
                    val out = StringBuilder()
                    var total = 0
                    while (true) {
                        val read = stream.read(buffer)
                        if (read <= 0) break
                        total += read
                        if (total > MAX_BODY_BYTES) return null
                        out.append(String(buffer, 0, read, Charsets.UTF_8))
                    }
                    return out.toString()
                }
            } catch (_: Exception) {
                return null
            } finally {
                conn?.disconnect()
            }
        }
        return null
    }
}
