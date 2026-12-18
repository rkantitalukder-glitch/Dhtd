package com.example

import android.content.Context
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.test.core.app.ApplicationProvider
import com.example.engine.ExtensionAssetProvider
import com.example.engine.TabCookieIsolationManager
import com.example.engine.TabWebViewPool
import com.example.viewmodel.MainViewModel
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ExampleRobolectricTest {

  @Test
  fun `read string from context`() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val appName = context.getString(R.string.app_name)
    assertTrue("Expected non-blank app_name", appName.isNotBlank())
  }

  @Test
  fun `webview pool disables zoom and configures match parent and viewport script`() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val pool = TabWebViewPool(
      context = context,
      assetProvider = ExtensionAssetProvider(context),
      isolationManager = TabCookieIsolationManager(),
      onPageStateChanged = { _, _, _ -> },
      onContentMessage = { _, _, _, _ -> },
      onBrowserError = { _, _ -> }
    )

    val wv = pool.getOrCreateWebView(0)
    assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, wv.layoutParams.width)
    assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, wv.layoutParams.height)
    assertFalse(wv.settings.supportZoom())
    assertFalse(wv.settings.builtInZoomControls)
    assertFalse(wv.settings.displayZoomControls)
    assertTrue(wv.settings.useWideViewPort)
    assertTrue(wv.settings.loadWithOverviewMode)

    val container = FrameLayout(context)
    pool.attachToContainer(0, container)
    assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, container.layoutParams.width)
    assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, container.layoutParams.height)
    assertEquals(1, container.childCount)
    assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, container.getChildAt(0).layoutParams.width)
    assertEquals(ViewGroup.LayoutParams.MATCH_PARENT, container.getChildAt(0).layoutParams.height)

    assertTrue(TabWebViewPool.VIEWPORT_AND_FIT_JS.contains("width=412, initial-scale=0.28"))
    assertTrue(TabWebViewPool.VIEWPORT_AND_FIT_JS.contains("max-width: 100% !important"))
    assertTrue(TabWebViewPool.VIEWPORT_AND_FIT_JS.contains("visualViewport"))
    assertTrue(TabWebViewPool.VIEWPORT_AND_FIT_JS.contains("MetaTabBridge.getViewportContent"))
    assertTrue(TabWebViewPool.VIEWPORT_AND_FIT_JS.contains("onBlockPopupDetected"))

    val miniSpec = TabWebViewPool.computeViewportSpecForWidthPx(widthPx = 330, density = 3.0f)
    assertEquals(27, miniSpec.scalePercent)
    assertTrue(miniSpec.metaContent.contains("width=412"))
    assertTrue(miniSpec.metaContent.contains("initial-scale=0.267"))

    val fullSpec = TabWebViewPool.computeViewportSpecForWidthPx(widthPx = 1080, density = 3.0f)
    assertEquals(100, fullSpec.scalePercent)
    assertTrue(fullSpec.metaContent.contains("width=device-width, initial-scale=1.0"))
    pool.destroyAll()
  }

  @Test
  fun `completed emails are removed from bulk input box without affecting pending emails`() {
    val input = "tuzphaq0t@mailto.plus\nimzh86nsn@mailto.plus\ndgoxt5sny@mailto.plus"
    val afterFirst = MainViewModel.removeEmailsFromBulkInput(
      input,
      setOf("imzh86nsn@mailto.plus")
    )
    assertEquals("tuzphaq0t@mailto.plus\ndgoxt5sny@mailto.plus", afterFirst)

    val afterAll = MainViewModel.removeEmailsFromBulkInput(
      afterFirst,
      setOf("tuzphaq0t@mailto.plus", "dgoxt5sny@mailto.plus")
    )
    assertEquals("", afterAll)
  }

  @Test
  fun `vault only accepts completed records where email deletion succeeded`() {
    val deletedOk = com.example.model.VaultRecord(
      email = "a@mailto.plus",
      password = "pw",
      country = "BD",
      phone = "+8801700000000",
      totpSecret = "SECRET",
      twoFAStatus = "Enabled (OJANTHA)",
      emailDeletedStatus = "Deleted",
      status = "Completed",
      timestamp = "2026-12-18T00:00:00Z"
    )
    val alreadyRemovedOk = deletedOk.copy(emailDeletedStatus = "Already Removed")
    val pendingEmail = deletedOk.copy(emailDeletedStatus = "Pending")
    val failedAttempt = deletedOk.copy(emailDeletedStatus = "Failed", status = "Failed: Meta blocked")
    val completedButFailedEmail = deletedOk.copy(emailDeletedStatus = "Failed", status = "Completed")

    assertTrue(MainViewModel.isEmailDeletionCompleted(deletedOk))
    assertTrue(MainViewModel.isEmailDeletionCompleted(alreadyRemovedOk))
    assertFalse(MainViewModel.isEmailDeletionCompleted(pendingEmail))
    assertFalse(MainViewModel.isEmailDeletionCompleted(failedAttempt))
    assertFalse(MainViewModel.isEmailDeletionCompleted(completedButFailedEmail))
    assertEquals(30, MainViewModel.BLOCK_COOLDOWN_SECONDS)
    val cooldownTab = com.example.model.TabUiState(
      tabIndex = 2,
      cooldownSecondsRemaining = 30,
      cooldownReason = "Try Again Later",
      cooldownNextEmail = "next@mailto.plus"
    )
    assertEquals(30, cooldownTab.cooldownSecondsRemaining)

    val context = ApplicationProvider.getApplicationContext<Context>()
    val contentJs = ExtensionAssetProvider(context).readAsset("content.js")
    assertTrue(contentJs.contains("MUSE_CONFIRM_AGE"))
    assertTrue(contentJs.contains("choose a secure way to confirm your age"))
    assertTrue(contentJs.contains("Opening Two-factor authentication from Login and security menu"))
    assertTrue(contentJs.contains("2FA start screen stalled >30s"))
  }
}
