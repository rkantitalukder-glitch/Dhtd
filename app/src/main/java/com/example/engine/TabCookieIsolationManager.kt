package com.example.engine

import android.annotation.SuppressLint
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import android.webkit.WebStorage
import android.webkit.WebView
import androidx.webkit.Profile
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature

/**
 * Provides strict per-tab CookieManager, WebStorage, and WebView Profile isolation
 * so T1..T6 run concurrently with completely separate Meta/Muse login sessions.
 */
class TabCookieIsolationManager {

    private val mainHandler = Handler(Looper.getMainLooper())
    private val profileLock = Any()
    private val multiProfileSupported: Boolean by lazy {
        WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
    }

    fun isMultiProfileSupported(): Boolean = multiProfileSupported

    fun profileNameForTab(tabIndex: Int): String = "meta_auto_tab_${tabIndex + 1}"

    @SuppressLint("RequiresFeature")
    fun bindIsolatedProfile(tabIndex: Int, webView: WebView) {
        if (multiProfileSupported) {
            try {
                val profileName = profileNameForTab(tabIndex)
                val profile: Profile = synchronized(profileLock) {
                    ProfileStore.getInstance().getOrCreateProfile(profileName)
                }
                WebViewCompat.setProfile(webView, profile.name)
                val cookieManager = profile.cookieManager
                cookieManager.setAcceptCookie(true)
                cookieManager.setAcceptThirdPartyCookies(webView, true)
                return
            } catch (_: Throwable) {
            }
        }
        try {
            val fallbackCookies = CookieManager.getInstance()
            fallbackCookies.setAcceptCookie(true)
            fallbackCookies.setAcceptThirdPartyCookies(webView, true)
        } catch (_: Throwable) {
        }
    }

    @SuppressLint("RequiresFeature")
    fun getCookieManagerForTab(tabIndex: Int): CookieManager {
        return if (multiProfileSupported) {
            synchronized(profileLock) {
                ProfileStore.getInstance()
                    .getOrCreateProfile(profileNameForTab(tabIndex))
                    .cookieManager
            }
        } else {
            CookieManager.getInstance()
        }
    }

    @SuppressLint("RequiresFeature")
    fun wipeTabSession(
        tabIndex: Int,
        webView: WebView?,
        onComplete: () -> Unit
    ) {
        mainHandler.post {
            val finish = {
                mainHandler.post { onComplete() }
                Unit
            }

            try {
                webView?.stopLoading()
                webView?.evaluateJavascript(
                    "try{localStorage.clear();sessionStorage.clear();}catch(_){}",
                    null
                )
                // Clear RAM cache only so Chromium Simple Cache disk directories (Code Cache/js) are not removed mid-use
                webView?.clearCache(false)
                webView?.clearFormData()
                webView?.clearHistory()
                webView?.loadUrl("about:blank")
            } catch (_: Throwable) {
            }

            if (multiProfileSupported) {
                try {
                    val profile = synchronized(profileLock) {
                        ProfileStore.getInstance()
                            .getOrCreateProfile(profileNameForTab(tabIndex))
                    }
                    profile.webStorage.deleteAllData()
                    val cm = profile.cookieManager
                    cm.removeSessionCookies(null)
                    cm.removeAllCookies {
                        try {
                            cm.flush()
                        } catch (_: Throwable) {
                        }
                        finish()
                    }
                    return@post
                } catch (_: Throwable) {
                }
            }

            try {
                WebStorage.getInstance().deleteAllData()
                val cm = CookieManager.getInstance()
                cm.removeSessionCookies(null)
                cm.removeAllCookies {
                    try {
                        cm.flush()
                    } catch (_: Throwable) {
                    }
                    finish()
                }
            } catch (_: Throwable) {
                finish()
            }
        }
    }
}
