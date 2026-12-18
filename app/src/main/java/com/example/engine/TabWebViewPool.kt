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
import android.webkit.RenderProcessGoneDetail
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
import java.lang.ref.WeakReference
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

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
    private val onBrowserError: (tabIndex: Int, failingUrl: String) -> Unit,
    private val onBlockPopup: (tabIndex: Int, reason: String) -> Unit = { _, _ -> }
) {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val webViews = ConcurrentHashMap<Int, WebView>()
    private val contextWrappers = ConcurrentHashMap<Int, MutableContextWrapper>()
    private val tabContainers = ConcurrentHashMap<Int, WeakReference<ViewGroup>>()
    private val tabUrls = ConcurrentHashMap<Int, String>()
    private val tabStatuses = ConcurrentHashMap<Int, String>()
    private val frameProxies = ConcurrentHashMap<Int, MutableMap<String, JavaScriptReplyProxy>>()
    private val replyProxyByCallback = ConcurrentHashMap<String, JavaScriptReplyProxy>()
    private val lastViewportSpecs = ConcurrentHashMap<Int, ViewportSpec>()
    private val lastScaleBounceMs = ConcurrentHashMap<Int, Long>()

    init {
        try {
            java.io.File(context.applicationContext.cacheDir, "WebView").mkdirs()
        } catch (_: Throwable) {
        }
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
        wv.layoutParams = ViewGroup.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.MATCH_PARENT
        )
        isolationManager.bindIsolatedProfile(tabIndex, wv)

        wv.setBackgroundColor(0xFF07090F.toInt())
        wv.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        wv.isHorizontalScrollBarEnabled = false
        wv.isVerticalScrollBarEnabled = true
        wv.isScrollContainer = true
        val initialSpec = computeViewportSpecForWidthPx(
            wv.width,
            context.resources.displayMetrics.density
        )
        wv.setInitialScale(initialSpec.scalePercent)

        with(wv.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            useWideViewPort = true
            loadWithOverviewMode = true
            textZoom = 100
            layoutAlgorithm = WebSettings.LayoutAlgorithm.NORMAL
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
            WebViewCompat.addDocumentStartJavaScript(wv, VIEWPORT_AND_FIT_JS, setOf("*"))
        }

        wv.addOnLayoutChangeListener { v, left, _, right, _, oldLeft, _, oldRight, _ ->
            val newW = right - left
            val oldW = oldRight - oldLeft
            if (newW > 0 && newW != oldW) {
                v.post {
                    applyResponsiveViewport(tabIndex, wv, forceEval = false)
                }
            }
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
                clearCallbackProxiesForTab(tabIndex)
                onPageStateChanged(tabIndex, safeUrl, "loading")
            }

            override fun onPageCommitVisible(view: WebView?, url: String?) {
                super.onPageCommitVisible(view, url)
                if (view != null) {
                    applyResponsiveViewport(tabIndex, view, forceEval = true)
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                val safeUrl = url ?: ""
                tabUrls[tabIndex] = safeUrl
                tabStatuses[tabIndex] = "complete"
                if (view != null) {
                    if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
                        view.evaluateJavascript(docStartScript, null)
                    }
                    applyResponsiveViewport(tabIndex, view, forceEval = true)
                }
                onPageStateChanged(tabIndex, safeUrl, "complete")
            }

            override fun onScaleChanged(view: WebView?, oldScale: Float, newScale: Float) {
                super.onScaleChanged(view, oldScale, newScale)
                val wvSafe = view ?: return
                val currentUrl = tabUrls[tabIndex].orEmpty()
                if (currentUrl.isEmpty() || currentUrl == "about:blank") return
                val density = wvSafe.resources?.displayMetrics?.density ?: context.resources.displayMetrics.density
                val spec = computeViewportSpecForWidthPx(wvSafe.width, density)
                val expected = spec.scalePercent / 100f
                val normalized = if (newScale > 10f) newScale / 100f else newScale
                if (kotlin.math.abs(normalized - expected) > 0.05f) {
                    val now = android.os.SystemClock.uptimeMillis()
                    val last = lastScaleBounceMs[tabIndex] ?: 0L
                    if (now - last > 600L) {
                        lastScaleBounceMs[tabIndex] = now
                        wvSafe.post {
                            applyResponsiveViewport(tabIndex, wvSafe, forceEval = true, forceBounce = true)
                        }
                    }
                }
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

            override fun onRenderProcessGone(
                view: WebView?,
                detail: RenderProcessGoneDetail?
            ): Boolean {
                handleRenderProcessGone(tabIndex, view)
                return true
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
                val tempWebView = WebView(wv.context)
                tempWebView.webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(v: WebView?, req: WebResourceRequest?): Boolean {
                        val targetUrl = req?.url?.toString()
                        if (!targetUrl.isNullOrBlank()) {
                            try {
                                wv.loadUrl(targetUrl)
                            } catch (_: Throwable) {
                            }
                        }
                        try {
                            tempWebView.destroy()
                        } catch (_: Throwable) {
                        }
                        return true
                    }

                    override fun onRenderProcessGone(v: WebView?, detail: RenderProcessGoneDetail?): Boolean {
                        try {
                            tempWebView.destroy()
                        } catch (_: Throwable) {
                        }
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

    private fun applyResponsiveViewport(
        tabIndex: Int,
        wv: WebView,
        forceEval: Boolean,
        forceBounce: Boolean = false
    ) {
        val density = wv.resources?.displayMetrics?.density ?: context.resources.displayMetrics.density
        val spec = computeViewportSpecForWidthPx(wv.width, density)
        val previous = lastViewportSpecs[tabIndex]
        if (!forceEval && !forceBounce && previous == spec) return
        lastViewportSpecs[tabIndex] = spec
        wv.setInitialScale(spec.scalePercent)
        val qContent = JSONObject.quote(spec.metaContent)
        val bounceFlag = if (forceBounce) "true" else "false"
        val script = buildString {
            append("window.__META_VIEWPORT_CONTENT__ = ").append(qContent).append(";\n")
            append("if (window.__metaApplyViewport) { window.__metaApplyViewport(").append(qContent).append(", ").append(bounceFlag).append("); } else {\n")
            append(VIEWPORT_AND_FIT_JS)
            append("\n}")
        }
        wv.evaluateJavascript(script, null)
    }

    fun attachToContainer(tabIndex: Int, container: ViewGroup) {
        tabContainers[tabIndex] = WeakReference(container)
        val wv = getOrCreateWebView(tabIndex)
        contextWrappers[tabIndex]?.let { wrapper ->
            if (wrapper.baseContext !== container.context) {
                wrapper.baseContext = container.context
            }
        }
        val containerLp = container.layoutParams
        if (containerLp == null) {
            container.layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        } else if (containerLp.width != ViewGroup.LayoutParams.MATCH_PARENT ||
            containerLp.height != ViewGroup.LayoutParams.MATCH_PARENT
        ) {
            containerLp.width = ViewGroup.LayoutParams.MATCH_PARENT
            containerLp.height = ViewGroup.LayoutParams.MATCH_PARENT
            container.layoutParams = containerLp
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
            wv.requestLayout()
            wv.post { applyResponsiveViewport(tabIndex, wv, forceEval = true) }
        } else {
            val wvLp = wv.layoutParams
            if (wvLp == null ||
                wvLp.width != ViewGroup.LayoutParams.MATCH_PARENT ||
                wvLp.height != ViewGroup.LayoutParams.MATCH_PARENT
            ) {
                wv.layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT
                )
                wv.requestLayout()
            }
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
        clearCallbackProxiesForTab(tabIndex)
        val wv = webViews[tabIndex]
        isolationManager.wipeTabSession(tabIndex, wv, onComplete)
    }

    private fun clearCallbackProxiesForTab(tabIndex: Int) {
        val prefix = "$tabIndex:"
        replyProxyByCallback.keys.removeIf { it.startsWith(prefix) }
    }

    private fun handleRenderProcessGone(tabIndex: Int, deadView: WebView?) {
        mainHandler.post {
            val existing = webViews[tabIndex]
            if (deadView != null && existing !== deadView) {
                try {
                    (deadView.parent as? ViewGroup)?.removeView(deadView)
                    deadView.destroy()
                } catch (_: Throwable) {
                }
                return@post
            }

            val lastUrl = tabUrls[tabIndex].orEmpty()
            frameProxies[tabIndex]?.clear()
            clearCallbackProxiesForTab(tabIndex)
            lastViewportSpecs.remove(tabIndex)
            lastScaleBounceMs.remove(tabIndex)
            webViews.remove(tabIndex)

            val container = (deadView?.parent as? ViewGroup) ?: tabContainers[tabIndex]?.get()
            if (deadView != null) {
                try {
                    (deadView.parent as? ViewGroup)?.removeView(deadView)
                    deadView.stopLoading()
                    deadView.destroy()
                } catch (_: Throwable) {
                }
            }

            try {
                val fresh = getOrCreateWebView(tabIndex)
                if (container != null) {
                    attachToContainer(tabIndex, container)
                }
                fresh.onResume()
                if (lastUrl.isNotBlank() && lastUrl != "about:blank") {
                    tabStatuses[tabIndex] = "loading"
                    fresh.loadUrl(lastUrl)
                    onPageStateChanged(tabIndex, lastUrl, "loading")
                } else {
                    tabStatuses[tabIndex] = "complete"
                    onPageStateChanged(tabIndex, "about:blank", "complete")
                }
            } catch (_: Throwable) {
                tabStatuses[tabIndex] = "complete"
                onBrowserError(tabIndex, lastUrl)
            }
        }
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
            tabContainers.clear()
            frameProxies.clear()
            replyProxyByCallback.clear()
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

        @JavascriptInterface
        fun getViewportContent(): String {
            return lastViewportSpecs[tabIndex]?.metaContent ?: DEFAULT_MINI_VIEWPORT
        }

        @JavascriptInterface
        fun onBlockPopupDetected(reason: String) {
            mainHandler.post {
                onBlockPopup(tabIndex, reason)
            }
        }
    }

    companion object {
        internal const val VIRTUAL_MOBILE_WIDTH_PX = 412f
        internal const val FULLSCREEN_WIDTH_THRESHOLD_DP = 340f
        internal const val DEFAULT_MINI_VIEWPORT =
            "width=412, initial-scale=0.28, minimum-scale=0.28, maximum-scale=0.28, user-scalable=no"

        internal data class ViewportSpec(
            val metaContent: String,
            val scalePercent: Int
        )

        internal fun computeViewportSpecForWidthPx(widthPx: Int, density: Float): ViewportSpec {
            if (widthPx <= 0 || density <= 0f) {
                return ViewportSpec(
                    metaContent = DEFAULT_MINI_VIEWPORT,
                    scalePercent = 28
                )
            }
            val widthDp = widthPx / density
            return if (widthDp < FULLSCREEN_WIDTH_THRESHOLD_DP) {
                val rawScale = (widthDp / VIRTUAL_MOBILE_WIDTH_PX).coerceIn(0.20f, 0.95f)
                val scaleStr = String.format(Locale.US, "%.3f", rawScale)
                val scalePct = (rawScale * 100f).roundToInt().coerceIn(20, 95)
                ViewportSpec(
                    metaContent = "width=${VIRTUAL_MOBILE_WIDTH_PX.toInt()}, initial-scale=$scaleStr, minimum-scale=$scaleStr, maximum-scale=$scaleStr, user-scalable=no",
                    scalePercent = scalePct
                )
            } else {
                ViewportSpec(
                    metaContent = "width=device-width, initial-scale=1.0, minimum-scale=1.0, maximum-scale=1.0, user-scalable=no",
                    scalePercent = 100
                )
            }
        }

        internal const val VIEWPORT_AND_FIT_JS = """
            (function() {
                try {
                    if (window !== window.top) return;
                    var STYLE_ID = 'meta-auto-pro-viewport-fit';
                    var DEFAULT_VP = 'width=412, initial-scale=0.28, minimum-scale=0.28, maximum-scale=0.28, user-scalable=no';

                    function getTargetViewport(explicitContent) {
                        if (explicitContent) {
                            window.__META_VIEWPORT_CONTENT__ = explicitContent;
                            return explicitContent;
                        }
                        if (window.__META_VIEWPORT_CONTENT__) return window.__META_VIEWPORT_CONTENT__;
                        try {
                            if (window.MetaTabBridge && typeof window.MetaTabBridge.getViewportContent === 'function') {
                                var nativeVp = window.MetaTabBridge.getViewportContent();
                                if (nativeVp) {
                                    window.__META_VIEWPORT_CONTENT__ = nativeVp;
                                    return nativeVp;
                                }
                            }
                        } catch (e) {}
                        return DEFAULT_VP;
                    }

                    function parseDesiredScale(target) {
                        var m = /initial-scale=([0-9.]+)/i.exec(target || '');
                        return m ? parseFloat(m[1]) : 0.28;
                    }

                    function ensureStyle() {
                        try {
                            if (document.getElementById(STYLE_ID)) return;
                            var parent = document.head || document.documentElement;
                            if (!parent) return;
                            var style = document.createElement('style');
                            style.id = STYLE_ID;
                            style.textContent =
                                'html, body { max-width: 100% !important; overflow-x: hidden !important; box-sizing: border-box !important; } ' +
                                'img, table, video, canvas, pre, code { max-width: 100% !important; }';
                            parent.appendChild(style);
                        } catch (e) {}
                    }

                    function applyViewport(content, forceBounce) {
                        try {
                            if (window.__META_VP_LOCKING__) return;
                            var now = Date.now();
                            if (!forceBounce && window.__META_BOUNCING_UNTIL__ && now < window.__META_BOUNCING_UNTIL__) {
                                return;
                            }
                            window.__META_VP_LOCKING__ = true;
                            var target = getTargetViewport(content);
                            var metas = document.querySelectorAll('meta[name="viewport" i]');
                            var meta = metas.length > 0 ? metas[0] : null;
                            for (var i = 1; i < metas.length; i++) {
                                try { metas[i].parentNode && metas[i].parentNode.removeChild(metas[i]); } catch (e) {}
                            }
                            if (!meta) {
                                var parent = document.head || document.documentElement;
                                if (parent) {
                                    meta = document.createElement('meta');
                                    meta.setAttribute('name', 'viewport');
                                    parent.appendChild(meta);
                                }
                            }
                            if (meta) {
                                var canBounce = forceBounce && (now - (window.__META_LAST_BOUNCE__ || 0) > 600);
                                if (canBounce) {
                                    window.__META_LAST_BOUNCE__ = now;
                                    window.__META_BOUNCING_UNTIL__ = now + 45;
                                    meta.setAttribute('content', 'width=412, initial-scale=0.1, minimum-scale=0.1, maximum-scale=0.1, user-scalable=no');
                                    setTimeout(function() {
                                        try {
                                            window.__META_BOUNCING_UNTIL__ = 0;
                                            window.__META_VP_LOCKING__ = true;
                                            meta.setAttribute('content', target);
                                        } catch (e) {} finally {
                                            window.__META_VP_LOCKING__ = false;
                                        }
                                    }, 32);
                                } else if (meta.getAttribute('content') !== target) {
                                    meta.setAttribute('content', target);
                                }
                            }
                            ensureStyle();
                        } catch (e) {} finally {
                            window.__META_VP_LOCKING__ = false;
                        }
                    }

                    function checkScaleDrift() {
                        try {
                            var target = getTargetViewport(null);
                            var desiredScale = parseDesiredScale(target);
                            if (window.visualViewport && typeof window.visualViewport.scale === 'number') {
                                if (Math.abs(window.visualViewport.scale - desiredScale) > 0.05) {
                                    applyViewport(target, true);
                                    return;
                                }
                            }
                            applyViewport(target, false);
                        } catch (e) {}
                    }

                    function checkMetaBlockPopup() {
                        try {
                            var host = (window.location && window.location.hostname ? window.location.hostname : '').toLowerCase();
                            if (host.indexOf('meta.com') === -1 && host.indexOf('facebook.com') === -1) return;
                            var body = document.body;
                            if (!body) return;
                            var rawText = (body.innerText || body.textContent || '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
                            if (!rawText) return;
                            var reason = '';
                            if (rawText.indexOf("you've tried too many times") !== -1 ||
                                rawText.indexOf('tried too many times') !== -1 ||
                                rawText.indexOf("you're temporarily blocked") !== -1 ||
                                (rawText.indexOf('try again later') !== -1 && rawText.indexOf('please try again later') !== -1)) {
                                reason = 'Try Again Later';
                            } else if (rawText.indexOf('something went wrong') !== -1 &&
                                (rawText.indexOf('working on getting this fixed') !== -1 || rawText.indexOf('may be able to try again') !== -1)) {
                                reason = 'Oops! Something went wrong';
                            }
                            if (!reason) return;
                            var now = Date.now();
                            if (now - (window.__META_LAST_BLOCK_REPORT__ || 0) < 6000) return;
                            window.__META_LAST_BLOCK_REPORT__ = now;
                            if (window.MetaTabBridge && typeof window.MetaTabBridge.onBlockPopupDetected === 'function') {
                                window.MetaTabBridge.onBlockPopupDetected(reason);
                            }
                        } catch (e) {}
                    }

                    window.__metaApplyViewport = applyViewport;

                    if (!window.__META_VIEWPORT_OBSERVER__ && typeof MutationObserver !== 'undefined') {
                        window.__META_VIEWPORT_OBSERVER__ = new MutationObserver(function() {
                            applyViewport(null, false);
                        });
                        window.__META_VIEWPORT_OBSERVER__.observe(document, {
                            childList: true,
                            subtree: true,
                            attributes: true,
                            attributeFilter: ['content', 'name']
                        });
                    }

                    if (!window.__META_BLOCK_TIMER__) {
                        window.__META_BLOCK_TIMER__ = setInterval(checkMetaBlockPopup, 500);
                    }

                    if (!window.__META_VP_EVENTS_BOUND__) {
                        window.__META_VP_EVENTS_BOUND__ = true;
                        var reassert = function() {
                            applyViewport(null, false);
                            setTimeout(checkScaleDrift, 80);
                            setTimeout(checkMetaBlockPopup, 250);
                        };
                        document.addEventListener('DOMContentLoaded', reassert, true);
                        window.addEventListener('load', reassert, true);
                        window.addEventListener('pageshow', reassert, true);
                        window.addEventListener('popstate', reassert, true);
                        document.addEventListener('focusin', function() {
                            setTimeout(checkScaleDrift, 60);
                        }, true);
                        if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
                            window.visualViewport.addEventListener('resize', function() {
                                setTimeout(checkScaleDrift, 30);
                            });
                        }
                        if (window.history) {
                            ['pushState', 'replaceState'].forEach(function(fn) {
                                var orig = window.history[fn];
                                if (typeof orig === 'function' && !orig.__metaVpWrapped) {
                                    var wrapped = function() {
                                        var res = orig.apply(this, arguments);
                                        setTimeout(reassert, 40);
                                        return res;
                                    };
                                    wrapped.__metaVpWrapped = true;
                                    window.history[fn] = wrapped;
                                }
                            });
                        }
                    }

                    applyViewport(null, false);
                    checkMetaBlockPopup();
                } catch (e) {}
            })();
        """
    }
}
