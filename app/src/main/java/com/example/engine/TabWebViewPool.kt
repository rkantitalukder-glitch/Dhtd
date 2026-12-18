package com.example.engine

import android.annotation.SuppressLint
import android.content.Context
import android.content.MutableContextWrapper
import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.view.View
import android.view.ViewGroup
import android.webkit.JavascriptInterface
import android.webkit.JsResult
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

/**
 * Pool of persistent, browser-grade WebViews (T1..T6+) with:
 * - Isolated CookieManager / ProfileStore per tab
 * - Zoom completely disabled (setSupportZoom(false), setBuiltInZoomControls(false))
 * - WebView.setWebContentsDebuggingEnabled(true)
 * - WebViewCompat.addDocumentStartJavaScript for all_frames injection
 * - WebViewCompat.addWebMessageListener for bidirectional main-frame & iframe messaging
 */
class TabWebViewPool(
    private val context: Context,
    private val assetProvider: ExtensionAssetProvider,
    private val isolationManager: TabCookieIsolationManager,
    private val onPageStateChanged: (tabIndex: Int, url: String, status: String) -> Unit,
    private val onContentMessage: (tabIndex: Int, msgJson: String, callbackId: String, frameUrl: String) -> Unit,
    private val onBrowserError: (tabIndex: Int, failingUrl: String) -> Unit
) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val webViews = ConcurrentHashMap<Int, WebView>()
    private val contextWrappers = ConcurrentHashMap<Int, MutableContextWrapper>()
    private val tabUrls = ConcurrentHashMap<Int, String>()
    private val tabStatuses = ConcurrentHashMap<Int, String>()
    private val frameProxies = ConcurrentHashMap<Int, MutableMap<String, JavaScriptReplyProxy>>()
    private val replyProxyByCallback = ConcurrentHashMap<String, JavaScriptReplyProxy>()

    init {
        mainHandler.post {
            try {
                WebView.setWebContentsDebuggingEnabled(true)
            } catch (_: Throwable) {
            }
        }
    }

    fun getTabUrl(tabIndex: Int): String = tabUrls[tabIndex] ?: ""

    fun getTabStatus(tabIndex: Int): String = tabStatuses[tabIndex] ?: "complete"

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    fun getOrCreateWebView(tabIndex: Int): WebView {
        webViews[tabIndex]?.let { return it }

        val wrapper = contextWrappers.getOrPut(tabIndex) {
            MutableContextWrapper(context.applicationContext)
        }
        val wv = WebView(wrapper)
        isolationManager.bindIsolatedProfile(tabIndex, wv)

        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        wv.isHorizontalScrollBarEnabled = false
        wv.isVerticalScrollBarEnabled = true

        with(wv.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = ExtensionBridgeHost.BROWSER_USER_AGENT
        }

        val docStartScript = assetProvider.documentStartContentScript
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(wv, docStartScript, setOf("*"))
        }

        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(
                wv,
                "MetaNativeChannel",
                setOf("*")
            ) { _, message, sourceOrigin, isMainFrame, replyProxy ->
                val raw = message.data ?: return@addWebMessageListener
                try {
                    val envelope = JSONObject(raw)
                    if (envelope.optString("kind") == "CONTENT_MSG") {
                        val msgId = envelope.optString("msgId")
                        val frameUrl = envelope.optString("url", sourceOrigin.toString())
                        val payloadJson = envelope.optJSONObject("payload")?.toString() ?: "{}"
                        val proxyKey = if (isMainFrame) "MAIN" else "${sourceOrigin}_$frameUrl"
                        frameProxies.getOrPut(tabIndex) { ConcurrentHashMap() }[proxyKey] = replyProxy
                        if (msgId.isNotEmpty()) {
                            replyProxyByCallback["$tabIndex:$msgId"] = replyProxy
                        }
                        onContentMessage(tabIndex, payloadJson, msgId, frameUrl)
                    }
                } catch (_: Throwable) {
                }
            }
        }

        wv.addJavascriptInterface(FallbackJsBridge(tabIndex), "MetaTabBridge")

        wv.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val url = request?.url?.toString() ?: return false
                return !(url.startsWith("https://") || url.startsWith("http://") || url == "about:blank")
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                val safeUrl = url ?: ""
                tabUrls[tabIndex] = safeUrl
                tabStatuses[tabIndex] = "loading"
                frameProxies[tabIndex]?.clear()
                onPageStateChanged(tabIndex, safeUrl, "loading")
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val safeUrl = url ?: ""
                tabUrls[tabIndex] = safeUrl
                tabStatuses[tabIndex] = "complete"
                if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) && view != null) {
                    view.evaluateJavascript(docStartScript, null)
                }
                onPageStateChanged(tabIndex, safeUrl, "complete")
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                super.onReceivedError(view, request, error)
                if (request?.isForMainFrame == true) {
                    val failUrl = request.url?.toString() ?: ""
                    tabStatuses[tabIndex] = "complete"
                    onBrowserError(tabIndex, failUrl)
                }
            }
        }

        wv.webChromeClient = object : WebChromeClient() {
            override fun onJsAlert(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                result?.confirm()
                return true
            }

            override fun onJsConfirm(view: WebView?, url: String?, message: String?, result: JsResult?): Boolean {
                result?.confirm()
                return true
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val tempWebView = WebView(context)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                        val targetUrl = req?.url?.toString()
                        if (!targetUrl.isNullOrBlank()) {
                            wv.loadUrl(targetUrl)
                        }
                        tempWebView.destroy()
                        return true
                    }
                }
                transport.webView = tempWebView
                resultMsg.sendToTarget()
                return true
            }
        }

        webViews[tabIndex] = wv
        return wv
    }

    fun attachToContainer(tabIndex: Int, container: ViewGroup) {
        val wv = getOrCreateWebView(tabIndex)
        contextWrappers[tabIndex]?.let { wrapper ->
            if (wrapper.baseContext !== container.context) {
                wrapper.baseContext = container.context
            }
        }
        val currentParent = wv.parent as? ViewGroup
        if (currentParent !== container) {
            currentParent?.removeView(wv)
            container.removeAllViews()
            container.addView(
                wv,
                ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
            )
        }
    }

    fun navigate(tabIndex: Int, url: String) {
        mainHandler.post {
            val wv = getOrCreateWebView(tabIndex)
            tabUrls[tabIndex] = url
            tabStatuses[tabIndex] = "loading"
            wv.loadUrl(url)
        }
    }

    fun reload(tabIndex: Int) {
        mainHandler.post {
            webViews[tabIndex]?.reload()
        }
    }

    fun sendToContent(tabIndex: Int, msgJson: String): Boolean {
        val proxies = frameProxies[tabIndex]?.values?.toList().orEmpty()
        if (proxies.isNotEmpty()) {
            val packet = JSONObject().apply {
                put("kind", "TO_CONTENT")
                put("msg", try { JSONObject(msgJson) } catch (_: Throwable) { JSONObject() })
            }.toString()
            mainHandler.post {
                proxies.forEach { proxy ->
                    try {
                        proxy.postMessage(packet)
                    } catch (_: Throwable) {
                    }
                }
            }
            return true
        }

        val wv = webViews[tabIndex] ?: return false
        val qMsg = JSONObject.quote(msgJson)
        mainHandler.post {
            wv.evaluateJavascript("window.__metaReceiveFromBackground && window.__metaReceiveFromBackground($qMsg);", null)
        }
        return true
    }

    fun replyToContent(tabIndex: Int, callbackId: String, respJson: String) {
        val key = "$tabIndex:$callbackId"
        val proxy = replyProxyByCallback.remove(key)
        if (proxy != null) {
            val packet = JSONObject().apply {
                put("kind", "MSG_REPLY")
                put("msgId", callbackId)
                put("resp", try { JSONObject(respJson) } catch (_: Throwable) { JSONObject() })
            }.toString()
            mainHandler.post {
                try {
                    proxy.postMessage(packet)
                } catch (_: Throwable) {
                }
            }
            return
        }

        val wv = webViews[tabIndex] ?: return
        val qId = JSONObject.quote(callbackId)
        val qResp = JSONObject.quote(respJson)
        mainHandler.post {
            wv.evaluateJavascript("window.__metaReceiveNativeReply && window.__metaReceiveNativeReply($qId, $qResp);", null)
        }
    }

    fun kickContentScript(tabIndex: Int) {
        val wv = webViews[tabIndex] ?: return
        val docStartScript = assetProvider.documentStartContentScript
        mainHandler.post {
            wv.evaluateJavascript(
                "if(!window.__META_CONTENT_ENGINE_LOADED__){ $docStartScript }",
                null
            )
        }
    }

    fun wipeTab(tabIndex: Int, onComplete: () -> Unit) {
        tabUrls[tabIndex] = "about:blank"
        tabStatuses[tabIndex] = "complete"
        frameProxies[tabIndex]?.clear()
        val wv = webViews[tabIndex]
        isolationManager.wipeTabSession(tabIndex, wv, onComplete)
    }

    fun destroyAll() {
        mainHandler.post {
            contextWrappers.values.forEach { wrapper ->
                wrapper.baseContext = context.applicationContext
            }
            webViews.values.forEach { wv ->
                try {
                    (wv.parent as? ViewGroup)?.removeView(wv)
                    wv.destroy()
                } catch (_: Throwable) {
                }
            }
            webViews.clear()
            contextWrappers.clear()
        }
    }

    inner class FallbackJsBridge(private val tabIndex: Int) {
        @JavascriptInterface
        fun postFromContent(packetJson: String) {
            try {
                val envelope = JSONObject(packetJson)
                if (envelope.optString("kind") == "CONTENT_MSG") {
                    val msgId = envelope.optString("msgId")
                    val frameUrl = envelope.optString("url", getTabUrl(tabIndex))
                    val payloadJson = envelope.optJSONObject("payload")?.toString() ?: "{}"
                    onContentMessage(tabIndex, payloadJson, msgId, frameUrl)
                }
            } catch (_: Throwable) {
            }
        }
    }
}
