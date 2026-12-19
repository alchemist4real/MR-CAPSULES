package com.mrcapsules.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.LayoutInflater
import android.view.View
import android.webkit.CookieManager
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.widget.AppCompatButton
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private lateinit var rootContainer: FrameLayout
    private lateinit var webView: WebView
    private lateinit var fullscreenContainer: FrameLayout
    private lateinit var offlineOverlay: LinearLayout
    private lateinit var prefs: UpdatePreferences

    private val mainHandler = Handler(Looper.getMainLooper())
    private val executor = Executors.newSingleThreadExecutor()

    private var customView: View? = null
    private var customViewCallback: WebChromeClient.CustomViewCallback? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null

    private var pendingContentRefresh = false
    private var pendingApkPrompt = false
    private var pendingApkFile: File? = null
    private var pendingApkRelease: ApkReleaseInfo? = null
    private var waitingForInstallPermission = false
    private var updateDialog: AlertDialog? = null
    private var isPageReady = false
    private var isCheckingUpdates = false
    private var isDestroyedFlag = false

    private val notificationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { /* App continues normally even if denied */ }

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
        callback.onReceiveValue(uris)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        prefs = UpdatePreferences(this)
        rootContainer = findViewById(R.id.rootContainer)
        webView = findViewById(R.id.webView)
        fullscreenContainer = findViewById(R.id.fullscreenContainer)
        offlineOverlay = findViewById(R.id.offlineOverlay)

        setupEdgeToEdge()
        setupWebView()
        setupButtons()
        setupBackNavigation()
        maybeRequestNotificationPermission()

        handleIncomingIntent(intent)

        val initialUrl = resolveStartUrl(intent)
        webView.loadUrl(initialUrl)

        checkUpdatesAsync(force = false, showUpToDateToast = false)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
        val deepLink = intent.data?.toString()
        if (deepLink != null && deepLink.startsWith(BuildConfig.APP_ORIGIN)) {
            webView.loadUrl(deepLink)
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()

        if (waitingForInstallPermission) {
            waitingForInstallPermission = false
            val file = pendingApkFile
            if (file != null && file.exists() && ApkInstaller.canInstallPackages(this)) {
                launchApkInstallSafely(file)
            }
        }

        if (pendingContentRefresh && isPageReady) {
            val currentUrl = webView.url ?: ""
            if (currentUrl.contains("/app")) {
                pendingContentRefresh = false
                refreshContentInWebView(prefs.lastContentTitle)
            }
        } else if (prefs.pendingWebRefresh && isPageReady) {
            maybeReloadWebIfSafe()
        }

        // Light throttled foreground check on resume
        checkUpdatesAsync(force = false, showUpToDateToast = false)
    }

    override fun onPause() {
        CookieManager.getInstance().flush()
        webView.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        isDestroyedFlag = true
        updateDialog?.dismiss()
        updateDialog = null
        mainHandler.removeCallbacksAndMessages(null)
        executor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    private fun setupEdgeToEdge() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, rootContainer)
        controller.isAppearanceLightStatusBars = true
        controller.isAppearanceLightNavigationBars = true

        ViewCompat.setOnApplyWindowInsetsListener(rootContainer) { view, insets ->
            if (customView != null) {
                view.setPadding(0, 0, 0, 0)
            } else {
                val bars = insets.getInsets(
                    WindowInsetsCompat.Type.systemBars() or
                        WindowInsetsCompat.Type.displayCutout() or
                        WindowInsetsCompat.Type.ime()
                )
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            }
            insets
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        val cookieManager = CookieManager.getInstance()
        cookieManager.setAcceptCookie(true)
        cookieManager.setAcceptThirdPartyCookies(webView, true)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            @Suppress("DEPRECATION")
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = true
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString MrCapsulesApp/${BuildConfig.VERSION_NAME}"
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                return handleUrlNavigation(request.url)
            }

            override fun onPageFinished(view: WebView, url: String?) {
                super.onPageFinished(view, url)
                isPageReady = true
                if (url != null && url.startsWith(BuildConfig.APP_ORIGIN)) {
                    if (pendingContentRefresh && url.contains("/app")) {
                        pendingContentRefresh = false
                        refreshContentInWebView(prefs.lastContentTitle)
                    } else if (prefs.pendingWebRefresh) {
                        maybeReloadWebIfSafe()
                    }
                    if (pendingApkPrompt) {
                        pendingApkPrompt = false
                        val cached = pendingApkRelease
                        if (cached != null) showUpdateDialog(cached)
                        else checkUpdatesAsync(force = true, showUpToDateToast = false, openApkPromptIfAvailable = true)
                    }
                }
            }

            override fun onReceivedError(
                view: WebView,
                request: WebResourceRequest,
                error: WebResourceError
            ) {
                super.onReceivedError(view, request, error)
                if (request.isForMainFrame) {
                    isPageReady = false
                    offlineOverlay.visibility = View.VISIBLE
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onShowCustomView(view: View?, callback: CustomViewCallback?) {
                if (view == null) return
                if (customView != null) {
                    callback?.onCustomViewHidden()
                    return
                }
                customView = view
                customViewCallback = callback
                fullscreenContainer.addView(view)
                fullscreenContainer.visibility = View.VISIBLE
                webView.visibility = View.GONE
                rootContainer.setPadding(0, 0, 0, 0)
                val controller = WindowInsetsControllerCompat(window, rootContainer)
                controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                controller.hide(WindowInsetsCompat.Type.systemBars())
            }

            override fun onHideCustomView() {
                if (customView == null) return
                fullscreenContainer.removeView(customView)
                fullscreenContainer.visibility = View.GONE
                customView = null
                customViewCallback?.onCustomViewHidden()
                customViewCallback = null
                webView.visibility = View.VISIBLE
                val controller = WindowInsetsControllerCompat(window, rootContainer)
                controller.show(WindowInsetsCompat.Type.systemBars())
                ViewCompat.requestApplyInsets(rootContainer)
            }

            override fun onShowFileChooser(
                webView: WebView?,
                callback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                filePathCallback?.onReceiveValue(null)
                filePathCallback = callback
                return try {
                    val intent = fileChooserParams?.createIntent()
                        ?: Intent(Intent.ACTION_GET_CONTENT).apply {
                            addCategory(Intent.CATEGORY_OPENABLE)
                            type = "*/*"
                        }
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: ActivityNotFoundException) {
                    filePathCallback = null
                    Toast.makeText(this@MainActivity, "No file picker available.", Toast.LENGTH_SHORT).show()
                    false
                }
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(this@MainActivity)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView, request: WebResourceRequest): Boolean {
                        val uri = request.url
                        val url = uri.toString()
                        if (url.startsWith(BuildConfig.APP_ORIGIN)) {
                            webView.loadUrl(url)
                        } else if (url.startsWith("http://") || url.startsWith("https://") ||
                            url.startsWith("mailto:") || url.startsWith("tel:")
                        ) {
                            openExternal(uri)
                        }
                        v.destroy()
                        return true
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }
        }

        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (!url.startsWith("https://") && !url.startsWith("http://")) {
                Toast.makeText(this, "Cannot download this link directly.", Toast.LENGTH_SHORT).show()
                return@setDownloadListener
            }
            try {
                val fileName = URLUtil.guessFileName(url, contentDisposition, mimetype)
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    setMimeType(mimetype)
                    addRequestHeader("User-Agent", userAgent)
                    val cookies = CookieManager.getInstance().getCookie(url)
                    if (!cookies.isNullOrBlank()) addRequestHeader("Cookie", cookies)
                    setTitle(fileName)
                    setDescription("Downloading from Mr. Capsules")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
                }
                val dm = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
                dm.enqueue(request)
                Toast.makeText(this, "Downloading $fileName…", Toast.LENGTH_SHORT).show()
            } catch (_: Exception) {
                openExternal(Uri.parse(url))
            }
        }
    }

    private fun handleUrlNavigation(uri: Uri): Boolean {
        val url = uri.toString()
        val scheme = (uri.scheme ?: "").lowercase()

        if (scheme == "about" || scheme == "data" || scheme == "blob") return false

        if (url.startsWith(BuildConfig.APP_ORIGIN)) {
            return false
        }

        if (scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "tel" || scheme == "whatsapp") {
            openExternal(uri)
            return true
        }

        return true
    }

    private fun openExternal(uri: Uri) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            Toast.makeText(this, "No app available to open this link.", Toast.LENGTH_SHORT).show()
        }
    }

    private fun setupButtons() {
        findViewById<AppCompatButton>(R.id.btnRetry).setOnClickListener {
            offlineOverlay.visibility = View.GONE
            webView.clearCache(true)
            val current = webView.url
            if (current != null && current.startsWith(BuildConfig.APP_ORIGIN)) {
                webView.reload()
            } else {
                webView.loadUrl(BuildConfig.APP_URL)
            }
        }

        findViewById<AppCompatButton>(R.id.btnOfflineCheckUpdates).setOnClickListener {
            checkUpdatesAsync(force = true, showUpToDateToast = true, openApkPromptIfAvailable = true)
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (customView != null) {
                    webView.webChromeClient?.onHideCustomView()
                    return
                }
                if (offlineOverlay.visibility == View.VISIBLE) {
                    isEnabled = false
                    onBackPressedDispatcher.onBackPressed()
                    isEnabled = true
                    return
                }
                if (webView.canGoBack()) {
                    webView.goBack()
                    return
                }
                isEnabled = false
                onBackPressedDispatcher.onBackPressed()
                isEnabled = true
            }
        })
    }

    private fun maybeRequestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
        if (prefs.notificationPermissionRequested) return
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        prefs.notificationPermissionRequested = true
        notificationPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent == null) return
        if (intent.getBooleanExtra(NotificationHelper.EXTRA_REFRESH_CONTENT, false)) {
            intent.removeExtra(NotificationHelper.EXTRA_REFRESH_CONTENT)
            webView.clearCache(true)
            pendingContentRefresh = true
            val currentUrl = webView.url ?: ""
            if (isPageReady && currentUrl.contains("/app")) {
                pendingContentRefresh = false
                refreshContentInWebView(prefs.lastContentTitle)
            }
        }
        if (intent.getBooleanExtra(NotificationHelper.EXTRA_PROMPT_APK_UPDATE, false)) {
            intent.removeExtra(NotificationHelper.EXTRA_PROMPT_APK_UPDATE)
            pendingApkPrompt = true
            if (isPageReady) {
                pendingApkPrompt = false
                checkUpdatesAsync(force = true, showUpToDateToast = false, openApkPromptIfAvailable = true)
            }
        }
        when (intent.action) {
            ACTION_CHECK_UPDATES -> {
                intent.action = Intent.ACTION_MAIN
                checkUpdatesAsync(force = true, showUpToDateToast = true, openApkPromptIfAvailable = true)
            }

            ACTION_RELOAD_APP -> {
                intent.action = Intent.ACTION_MAIN
                prefs.pendingWebRefresh = false
                webView.clearCache(true)
                offlineOverlay.visibility = View.GONE
                webView.reload()
                Toast.makeText(this, "Reloading latest version…", Toast.LENGTH_SHORT).show()
            }
        }
    }

    private fun resolveStartUrl(intent: Intent?): String {
        val data = intent?.data?.toString()
        return if (data != null && data.startsWith(BuildConfig.APP_ORIGIN)) {
            data
        } else {
            BuildConfig.APP_URL
        }
    }

    private fun checkUpdatesAsync(
        force: Boolean,
        showUpToDateToast: Boolean,
        openApkPromptIfAvailable: Boolean = true
    ) {
        if (isCheckingUpdates) return
        if (!force && System.currentTimeMillis() - prefs.lastCheckAtMs < FOREGROUND_THROTTLE_MS) {
            return
        }
        isCheckingUpdates = true

        executor.execute {
            val result = UpdateChecker.checkAll(applicationContext, notifyInBackground = false)
            mainHandler.post {
                isCheckingUpdates = false
                if (isDestroyedFlag || isFinishing) return@post

                var anythingNew = false

                if (result.contentUpdated && result.contentCommit != null) {
                    anythingNew = true
                    NotificationHelper.showContentUpdated(this, result.contentCommit.title)
                    refreshContentInWebView(result.contentCommit.title)
                }

                if (result.webUpdated) {
                    anythingNew = true
                    maybeReloadWebIfSafe()
                }

                if (result.apkUpdate != null) {
                    anythingNew = true
                    pendingApkRelease = result.apkUpdate
                    if (openApkPromptIfAvailable) {
                        showUpdateDialog(result.apkUpdate)
                    } else if (result.apkUpdate.versionCode > prefs.lastNotifiedApkVersion) {
                        prefs.lastNotifiedApkVersion = result.apkUpdate.versionCode
                        NotificationHelper.showAppUpdateAvailable(
                            this,
                            result.apkUpdate.versionName,
                            result.apkUpdate.notes
                        )
                    }
                }

                if (showUpToDateToast && !anythingNew) {
                    val msg = if (result.hadNetworkError) "Offline — couldn't check updates." else "Already up to date."
                    Toast.makeText(this, msg, Toast.LENGTH_SHORT).show()
                }
            }
        }
    }

    private fun refreshContentInWebView(commitTitle: String?) {
        webView.clearCache(true)
        val safeTitle = JSONObject.quote(commitTitle?.let { "Content updated: $it" } ?: "Content updated.")
        val js = """
            (function() {
                if (typeof backgroundSync === 'function') { backgroundSync(true, true); }
                if (typeof showAppToast === 'function') { showAppToast($safeTitle, 4500); }
            })();
        """.trimIndent()
        webView.evaluateJavascript(js, null)
        if (!commitTitle.isNullOrBlank()) {
            Toast.makeText(this, "Content updated: $commitTitle", Toast.LENGTH_LONG).show()
        }
    }

    private fun maybeReloadWebIfSafe() {
        val checkJs = "(function(){var v=document.getElementById('iframeViewer');return !!(v&&v.classList.contains('active'));})();"
        webView.evaluateJavascript(checkJs) { raw ->
            val inModule = raw == "true"
            if (!inModule) {
                prefs.pendingWebRefresh = false
                webView.clearCache(true)
                offlineOverlay.visibility = View.GONE
                webView.reload()
                Toast.makeText(this, "App updated to latest version.", Toast.LENGTH_SHORT).show()
            } else {
                Toast.makeText(this, "App update ready. Reload after closing this module.", Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun showUpdateDialog(release: ApkReleaseInfo) {
        if (updateDialog?.isShowing == true) return
        val dialogView = LayoutInflater.from(this).inflate(R.layout.dialog_update, null)
        val titleEl = dialogView.findViewById<TextView>(R.id.updateDialogTitle)
        val msgEl = dialogView.findViewById<TextView>(R.id.updateDialogMessage)
        val progressBar = dialogView.findViewById<ProgressBar>(R.id.updateProgressBar)
        val progressText = dialogView.findViewById<TextView>(R.id.updateProgressText)
        val btnUpdate = dialogView.findViewById<AppCompatButton>(R.id.btnUpdateNow)
        val btnLater = dialogView.findViewById<AppCompatButton>(R.id.btnUpdateLater)

        titleEl.text = "UPDATE v${release.versionName}"
        val details = buildString {
            append("A newer Mr. Capsules APK is ready.")
            if (release.notes.isNotBlank()) {
                append("\n\n")
                append(release.notes)
            }
        }
        msgEl.text = details

        val dialog = AlertDialog.Builder(this)
            .setView(dialogView)
            .setCancelable(true)
            .create()
        dialog.window?.setBackgroundDrawableResource(android.R.color.transparent)
        updateDialog = dialog

        btnLater.setOnClickListener { dialog.dismiss() }

        btnUpdate.setOnClickListener {
            btnUpdate.isEnabled = false
            btnLater.isEnabled = false
            btnUpdate.text = "DOWNLOADING…"
            progressBar.visibility = View.VISIBLE
            progressText.visibility = View.VISIBLE
            progressBar.isIndeterminate = true
            progressText.text = "Starting download…"

            executor.execute {
                val dlResult = ApkInstaller.downloadApk(applicationContext, release) { pct ->
                    mainHandler.post {
                        if (isDestroyedFlag || isFinishing) return@post
                        progressBar.isIndeterminate = false
                        progressBar.progress = pct
                        progressText.text = "$pct%"
                    }
                }
                mainHandler.post {
                    if (isDestroyedFlag || isFinishing) return@post
                    dlResult.onSuccess { apkFile ->
                        pendingApkFile = apkFile
                        if (ApkInstaller.canInstallPackages(this)) {
                            dialog.dismiss()
                            launchApkInstallSafely(apkFile)
                        } else {
                            waitingForInstallPermission = true
                            btnUpdate.isEnabled = true
                            btnLater.isEnabled = true
                            btnUpdate.text = "ALLOW & INSTALL"
                            progressText.text = "Enable 'Install unknown apps' for Mr. Capsules."
                            btnUpdate.setOnClickListener {
                                waitingForInstallPermission = true
                                ApkInstaller.openInstallPermissionSettings(this)
                            }
                            ApkInstaller.openInstallPermissionSettings(this)
                        }
                    }.onFailure { err ->
                        btnUpdate.isEnabled = true
                        btnLater.isEnabled = true
                        btnUpdate.text = getString(R.string.update_now)
                        progressBar.visibility = View.GONE
                        progressText.text = "Download failed: ${err.message ?: "error"}"
                    }
                }
            }
        }

        dialog.show()
    }

    private fun launchApkInstallSafely(apkFile: File) {
        try {
            ApkInstaller.launchInstaller(this, apkFile)
        } catch (e: Exception) {
            Toast.makeText(this, "Couldn't start installer: ${e.message}", Toast.LENGTH_LONG).show()
        }
    }

    companion object {
        private const val FOREGROUND_THROTTLE_MS = 5 * 60 * 1000L
        const val ACTION_CHECK_UPDATES = "com.mrcapsules.app.ACTION_CHECK_UPDATES"
        const val ACTION_RELOAD_APP = "com.mrcapsules.app.ACTION_RELOAD_APP"
    }
}
