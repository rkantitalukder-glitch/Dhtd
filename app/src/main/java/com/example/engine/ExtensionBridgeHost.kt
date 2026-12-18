package com.example.engine

import android.annotation.SuppressLint
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/**
 * Runs the unmodified MV3 background.js inside isolated per-tab iframes
 * on the https://tempmail.plus origin (Secure Context for WebCrypto TOTP & same-origin TempMail API fetch),
 * and runs unmodified xlsx.js for exact XLSX export.
 */
class ExtensionBridgeHost(
    private val context: Context,
    private val assetProvider: ExtensionAssetProvider,
    private val onStateUpdatedFromJs: (tabIndex: Int, stateJson: String) -> Unit,
    private val onNavigateTab: (tabIndex: Int, url: String) -> Unit,
    private val onReloadTab: (tabIndex: Int) -> Unit,
    private val onGetTabUrl: (tabIndex: Int) -> String,
    private val onGetTabStatus: (tabIndex: Int) -> String,
    private val onSendToTabContent: (tabIndex: Int, msgJson: String) -> Boolean,
    private val onReplyToContent: (tabIndex: Int, callbackId: String, respJson: String) -> Unit,
    private val onKickContentScript: (tabIndex: Int) -> Unit
) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val tabStorageCache = ConcurrentHashMap<Int, ConcurrentHashMap<String, String>>()
    private val controlCallbacks = ConcurrentHashMap<String, (String) -> Unit>()
    private val readyTabs = ConcurrentHashMap<Int, Boolean>()

    private var hostWebView: WebView? = null
    private var hostContainerRef: WeakReference<android.view.ViewGroup>? = null
    private var hostLoaded = false
    private var targetTabCount = 6

    @SuppressLint("SetJavaScriptEnabled")
    fun initialize(initialTabCount: Int = 6) {
        targetTabCount = initialTabCount
        mainHandler.post {
            if (hostWebView != null) return@post
            val wv = WebView(context).apply {
                try {
                    android.webkit.CookieManager.getInstance().setAcceptCookie(true)
                    android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(this, true)
                } catch (_: Throwable) {
                }
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
                settings.userAgentString = BROWSER_USER_AGENT
                webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView?,
                        request: WebResourceRequest?
                    ): WebResourceResponse? {
                        val url = request?.url?.toString() ?: return null
                        return interceptLocalExtAsset(url)
                    }

                    override fun onPageFinished(view: WebView?, url: String?) {
                        super.onPageFinished(view, url)
                        if (url?.startsWith("https://tempmail.plus/__ext_bg__/host.html") == true) {
                            hostLoaded = true
                            evaluate("window.initTabWorkers && window.initTabWorkers($targetTabCount);")
                        }
                    }

                    override fun onRenderProcessGone(
                        view: WebView?,
                        detail: RenderProcessGoneDetail?
                    ): Boolean {
                        mainHandler.post {
                            hostLoaded = false
                            readyTabs.clear()
                            val dead = hostWebView
                            hostWebView = null
                            if (dead != null) {
                                try {
                                    (dead.parent as? android.view.ViewGroup)?.removeView(dead)
                                    dead.destroy()
                                } catch (_: Throwable) {
                                }
                            }
                            initialize(targetTabCount)
                        }
                        return true
                    }
                }
                addJavascriptInterface(BgJsBridge(), "AndroidBgBridge")
            }
            hostWebView = wv
            hostContainerRef?.get()?.let { attachHostContainer(it) }
            wv.onResume()
            wv.resumeTimers()
            wv.loadUrl("https://tempmail.plus/__ext_bg__/host.html")
        }
    }

    fun attachHostContainer(container: android.view.ViewGroup) {
        hostContainerRef = WeakReference(container)
        val wv = hostWebView ?: return
        val parent = wv.parent as? android.view.ViewGroup
        if (parent !== container) {
            parent?.removeView(wv)
            container.removeAllViews()
            container.addView(wv, android.view.ViewGroup.LayoutParams(1, 1))
        }
    }

    fun ensureTabCount(count: Int) {
        targetTabCount = count
        if (hostLoaded) {
            evaluate("window.initTabWorkers && window.initTabWorkers($count);")
        }
    }

    fun setFinalApiBase(apiBase: String) {
        val escaped = JSONObject.quote(apiBase.ifBlank { "https://tempmail.plus/api" })
        evaluate("window.setFinalApiBase && window.setFinalApiBase($escaped);")
    }

    fun dispatchControl(tabIndex: Int, msgJson: String, onReply: ((String) -> Unit)? = null) {
        val reqId = UUID.randomUUID().toString()
        if (onReply != null) {
            controlCallbacks[reqId] = onReply
        }
        val qMsg = JSONObject.quote(msgJson)
        val qReq = JSONObject.quote(reqId)
        evaluate("window.dispatchControlToTab && window.dispatchControlToTab($tabIndex, $qMsg, $qReq);")
    }

    fun dispatchFromContent(tabIndex: Int, msgJson: String, callbackId: String, frameUrl: String) {
        val qMsg = JSONObject.quote(msgJson)
        val qCb = JSONObject.quote(callbackId)
        val qUrl = JSONObject.quote(frameUrl)
        evaluate("window.dispatchContentToTab && window.dispatchContentToTab($tabIndex, $qMsg, $qCb, $qUrl);")
    }

    fun notifyTabUpdated(tabIndex: Int, url: String, status: String) {
        val qUrl = JSONObject.quote(url)
        val qStatus = JSONObject.quote(status)
        evaluate("window.notifyTabUpdated && window.notifyTabUpdated($tabIndex, $qUrl, $qStatus);")
    }

    fun clearTabStorage(tabIndex: Int) {
        tabStorageCache[tabIndex]?.clear()
        context.getSharedPreferences("meta_tab_ext_$tabIndex", Context.MODE_PRIVATE)
            .edit()
            .clear()
            .apply()
    }

    fun exportVaultToXlsx(vaultJson: String, onResult: (ByteArray?) -> Unit) {
        val qJson = JSONObject.quote(vaultJson)
        mainHandler.post {
            val wv = hostWebView
            if (wv == null) {
                onResult(null)
                return@post
            }
            wv.evaluateJavascript("window.exportVaultToXlsxBase64($qJson)") { raw ->
                val unquoted = try {
                    if (raw == null || raw == "null") "" else JSONObject("{\"v\":$raw}").optString("v", "")
                } catch (_: Throwable) {
                    raw?.trim('"') ?: ""
                }
                if (unquoted.isBlank() || unquoted.startsWith("ERROR:")) {
                    onResult(null)
                } else {
                    try {
                        val bytes = Base64.decode(unquoted, Base64.DEFAULT)
                        onResult(bytes)
                    } catch (_: Throwable) {
                        onResult(null)
                    }
                }
            }
        }
    }

    fun destroy() {
        mainHandler.post {
            hostWebView?.destroy()
            hostWebView = null
        }
    }

    private fun evaluate(js: String) {
        mainHandler.post {
            hostWebView?.evaluateJavascript(js, null)
        }
    }

    private fun interceptLocalExtAsset(url: String): WebResourceResponse? {
        val prefix = "https://tempmail.plus/__ext_bg__/"
        if (!url.startsWith(prefix)) return null
        val path = url.removePrefix(prefix).substringBefore("?")
        val (assetName, mime) = when (path) {
            "host.html" -> "bg_host.html" to "text/html"
            "bg_tab.html" -> "bg_tab.html" to "text/html"
            "chrome_bg_shim.js" -> "chrome_bg_shim.js" to "application/javascript"
            "background.js" -> "background.js" to "application/javascript"
            "xlsx.js" -> "xlsx.js" to "application/javascript"
            else -> return null
        }
        return try {
            val content = assetProvider.readAsset(assetName)
            WebResourceResponse(
                mime,
                "UTF-8",
                200,
                "OK",
                mapOf("Cache-Control" to "no-store"),
                ByteArrayInputStream(content.toByteArray(Charsets.UTF_8))
            )
        } catch (_: Throwable) {
            null
        }
    }

    private fun getTabPrefs(tabIndex: Int) =
        context.getSharedPreferences("meta_tab_ext_$tabIndex", Context.MODE_PRIVATE)

    inner class BgJsBridge {

        @JavascriptInterface
        fun onWorkerReady(tabIndex: Int) {
            readyTabs[tabIndex] = true
        }

        @JavascriptInterface
        fun storageGet(tabIndex: Int, key: String): String {
            val mem = tabStorageCache.getOrPut(tabIndex) { ConcurrentHashMap() }
            mem[key]?.let { return it }
            val persisted = getTabPrefs(tabIndex).getString(key, "") ?: ""
            if (persisted.isNotEmpty()) {
                mem[key] = persisted
            }
            return persisted
        }

        @JavascriptInterface
        fun storageSet(tabIndex: Int, key: String, jsonValue: String) {
            val mem = tabStorageCache.getOrPut(tabIndex) { ConcurrentHashMap() }
            mem[key] = jsonValue
            getTabPrefs(tabIndex).edit().putString(key, jsonValue).apply()
        }

        @JavascriptInterface
        fun onStateUpdated(tabIndex: Int, stateJson: String) {
            onStateUpdatedFromJs(tabIndex, stateJson)
        }

        @JavascriptInterface
        fun navigateTab(tabIndex: Int, url: String) {
            mainHandler.post { onNavigateTab(tabIndex, url) }
        }

        @JavascriptInterface
        fun reloadTab(tabIndex: Int) {
            mainHandler.post { onReloadTab(tabIndex) }
        }

        @JavascriptInterface
        fun getTabUrl(tabIndex: Int): String {
            return onGetTabUrl(tabIndex)
        }

        @JavascriptInterface
        fun getTabStatus(tabIndex: Int): String {
            return onGetTabStatus(tabIndex)
        }

        @JavascriptInterface
        fun sendToTabContent(tabIndex: Int, msgJson: String): Boolean {
            return onSendToTabContent(tabIndex, msgJson)
        }

        @JavascriptInterface
        fun replyToContent(tabIndex: Int, callbackId: String, respJson: String) {
            onReplyToContent(tabIndex, callbackId, respJson)
        }

        @JavascriptInterface
        fun kickContentScript(tabIndex: Int) {
            mainHandler.post { onKickContentScript(tabIndex) }
        }

        @JavascriptInterface
        fun onControlReply(tabIndex: Int, requestId: String, respJson: String) {
            val cb = controlCallbacks.remove(requestId) ?: return
            mainHandler.post { cb(respJson) }
        }
    }

    companion object {
        const val BROWSER_USER_AGENT =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    }
}
