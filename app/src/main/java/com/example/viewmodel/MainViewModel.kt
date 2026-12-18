package com.example.viewmodel

import android.app.Application
import android.content.Context
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.engine.ExtensionAssetProvider
import com.example.engine.ExtensionBridgeHost
import com.example.engine.TabCookieIsolationManager
import com.example.engine.TabWebViewPool
import com.example.model.LogEntry
import com.example.model.MainUiState
import com.example.model.SUPPORTED_COUNTRIES
import com.example.model.TabRunStatus
import com.example.model.TabUiState
import com.example.model.VaultRecord
import com.example.util.XlsxSaver
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap

class MainViewModel(application: Application) : AndroidViewModel(application) {

    private val prefs = application.getSharedPreferences("meta_auto_pro_app", Context.MODE_PRIVATE)
    private val assetProvider = ExtensionAssetProvider(application)
    val isolationManager = TabCookieIsolationManager()

    private val tabHasRunAccount = ConcurrentHashMap<Int, Boolean>()
    private val tabQueues = ConcurrentHashMap<Int, List<String>>()
    private val tabLastCreds = ConcurrentHashMap<Int, Pair<String, String>>()
    private val tabLastIndex = ConcurrentHashMap<Int, Int>()
    private val tabLastActiveEmail = ConcurrentHashMap<Int, String>()
    private val tabAutoRetryEligible = ConcurrentHashMap<Int, Boolean>()
    private val tabRecovering = ConcurrentHashMap<Int, Boolean>()
    private val lastRecoveryMs = ConcurrentHashMap<Int, Long>()
    private val cooldownJobs = ConcurrentHashMap<Int, Job>()
    private val lastHandledBlockLogKey = ConcurrentHashMap<Int, String>()

    private val _uiState = MutableStateFlow(loadInitialUiState())
    val uiState: StateFlow<MainUiState> = _uiState.asStateFlow()

    private val bridgeHost: ExtensionBridgeHost = ExtensionBridgeHost(
        context = application,
        assetProvider = assetProvider,
        onStateUpdatedFromJs = { tabIndex, stateJson ->
            handleTabStateUpdated(tabIndex, stateJson)
        },
        onNavigateTab = { tabIndex, url ->
            if (url.contains("/forgot_password", ignoreCase = true)) {
                val hadPrevSession = tabHasRunAccount.put(tabIndex, true) == true
                if (hadPrevSession && tabRecovering[tabIndex] != true) {
                    webViewPool.wipeTab(tabIndex) {
                        webViewPool.navigate(tabIndex, url)
                    }
                    appendTabLog(tabIndex, "[WIPE] Cleared cookies before loading next account on T${tabIndex + 1}", "info")
                } else {
                    webViewPool.navigate(tabIndex, url)
                }
            } else {
                webViewPool.navigate(tabIndex, url)
            }
        },
        onReloadTab = { tabIndex ->
            webViewPool.reload(tabIndex)
        },
        onGetTabUrl = { tabIndex ->
            webViewPool.getTabUrl(tabIndex)
        },
        onGetTabStatus = { tabIndex ->
            webViewPool.getTabStatus(tabIndex)
        },
        onSendToTabContent = { tabIndex, msgJson ->
            webViewPool.sendToContent(tabIndex, msgJson)
        },
        onReplyToContent = { tabIndex, callbackId, respJson ->
            webViewPool.replyToContent(tabIndex, callbackId, respJson)
        },
        onKickContentScript = { tabIndex ->
            webViewPool.kickContentScript(tabIndex)
        }
    )

    val webViewPool: TabWebViewPool = TabWebViewPool(
        context = application,
        assetProvider = assetProvider,
        isolationManager = isolationManager,
        onPageStateChanged = { tabIndex, url, status ->
            updateTab(tabIndex) {
                it.copy(
                    currentUrl = url,
                    isLoadingPage = status == "loading"
                )
            }
            bridgeHost.notifyTabUpdated(tabIndex, url, status)
        },
        onContentMessage = { tabIndex, msgJson, callbackId, frameUrl ->
            bridgeHost.dispatchFromContent(tabIndex, msgJson, callbackId, frameUrl)
        },
        onBrowserError = { tabIndex, failUrl ->
            updateTab(tabIndex) {
                it.copy(currentUrl = failUrl, isLoadingPage = false)
            }
            bridgeHost.notifyTabUpdated(tabIndex, failUrl, "complete")
        },
        onBlockPopup = { tabIndex, reason ->
            handleTabBlockedPopup(tabIndex, reason)
        }
    )

    init {
        bridgeHost.initialize(_uiState.value.tabs.size)
        bridgeHost.setFinalApiBase(_uiState.value.finalApiInput)
    }

    fun attachBackgroundHost(container: android.view.ViewGroup) {
        bridgeHost.attachHostContainer(container)
    }

    private fun loadInitialUiState(): MainUiState {
        val savedCountryCode = prefs.getString("country", "BD") ?: "BD"
        val country = SUPPORTED_COUNTRIES.find { it.code == savedCountryCode } ?: SUPPORTED_COUNTRIES.first()
        val vault = deserializeVault(prefs.getString("vault_json", "[]") ?: "[]")
            .filter { isEmailDeletionCompleted(it) }
        return MainUiState(
            startEmailInput = prefs.getString("start_email", "") ?: "",
            finalApiInput = prefs.getString("final_api", "https://tempmail.plus/api") ?: "https://tempmail.plus/api",
            passwordInput = prefs.getString("password", "") ?: "",
            selectedCountry = country,
            vaultRecords = vault
        )
    }

    fun updateStartEmailInput(value: String) {
        _uiState.update { it.copy(startEmailInput = value) }
        prefs.edit().putString("start_email", value).apply()
    }

    fun updateFinalApiInput(value: String) {
        _uiState.update { it.copy(finalApiInput = value) }
        prefs.edit().putString("final_api", value).apply()
        bridgeHost.setFinalApiBase(value)
    }

    fun updatePasswordInput(value: String) {
        _uiState.update { it.copy(passwordInput = value) }
        prefs.edit().putString("password", value).apply()
    }

    fun selectCountry(code: String) {
        val found = SUPPORTED_COUNTRIES.find { it.code == code } ?: return
        _uiState.update { it.copy(selectedCountry = found) }
        prefs.edit().putString("country", found.code).apply()
    }

    fun toggleGridColumns() {
        _uiState.update { it.copy(gridColumns = it.gridColumns.next()) }
    }

    fun toggleControlPanel() {
        _uiState.update { it.copy(isControlPanelVisible = !it.isControlPanelVisible) }
    }

    fun addTab() {
        _uiState.update { state ->
            val nextIdx = state.tabs.size
            val updated = state.tabs + TabUiState(tabIndex = nextIdx)
            bridgeHost.ensureTabCount(updated.size)
            state.copy(tabs = updated, statusBanner = "Added Tab T${nextIdx + 1} (${updated.size} Tabs active)")
        }
    }

    fun openFullscreen(tabIndex: Int) {
        _uiState.update { it.copy(fullscreenTabIndex = tabIndex) }
    }

    fun closeFullscreen() {
        _uiState.update { it.copy(fullscreenTabIndex = null) }
    }

    fun openTabLogs(tabIndex: Int) {
        _uiState.update { it.copy(logModalTabIndex = tabIndex) }
    }

    fun closeTabLogs() {
        _uiState.update { it.copy(logModalTabIndex = null) }
    }

    fun openVaultDialog() {
        _uiState.update { it.copy(isVaultDialogOpen = true) }
    }

    fun closeVaultDialog() {
        _uiState.update { it.copy(isVaultDialogOpen = false) }
    }

    fun clearBanner() {
        _uiState.update { it.copy(statusBanner = null) }
    }

    fun startSingleTab() {
        val state = _uiState.value
        val password = state.passwordInput.trim()
        if (password.isEmpty()) {
            _uiState.update { it.copy(statusBanner = "Password is required before starting.") }
            return
        }
        val lines = extractEmailLines(state.startEmailInput)
        if (lines.isEmpty()) {
            _uiState.update { it.copy(statusBanner = "Enter at least one valid email in Start Email.") }
            return
        }
        val targetTab = state.tabs.firstOrNull { it.status != TabRunStatus.RUNNING }?.tabIndex ?: 0
        startTabWithBulk(targetTab, lines.joinToString("\n"), password, state.selectedCountry.code)
        _uiState.update { it.copy(statusBanner = "Started T${targetTab + 1} with ${lines.size} email(s).") }
    }

    fun runAllTabs() {
        val state = _uiState.value
        val password = state.passwordInput.trim()
        if (password.isEmpty()) {
            _uiState.update { it.copy(statusBanner = "Password is required before running all tabs.") }
            return
        }
        val lines = extractEmailLines(state.startEmailInput)
        if (lines.isEmpty()) {
            _uiState.update { it.copy(statusBanner = "Paste one or more emails in Start Email to Run All.") }
            return
        }

        val tabCount = state.tabs.size
        val buckets = Array(tabCount) { mutableListOf<String>() }
        lines.forEachIndexed { idx, line ->
            buckets[idx % tabCount].add(line)
        }

        var launchedCount = 0
        for (i in 0 until tabCount) {
            if (buckets[i].isNotEmpty()) {
                startTabWithBulk(i, buckets[i].joinToString("\n"), password, state.selectedCountry.code)
                launchedCount++
            }
        }
        _uiState.update {
            it.copy(statusBanner = "Running ${lines.size} email(s) across $launchedCount isolated tab(s).")
        }
    }

    fun stopTab(tabIndex: Int) {
        cooldownJobs.remove(tabIndex)?.cancel()
        tabAutoRetryEligible[tabIndex] = false
        tabRecovering[tabIndex] = false
        val msg = JSONObject().apply { put("type", "STOP_RUN") }.toString()
        bridgeHost.dispatchControl(tabIndex, msg)
        updateTab(tabIndex) {
            it.copy(
                status = TabRunStatus.STOPPED,
                currentStep = "stopped",
                cooldownSecondsRemaining = 0,
                cooldownReason = "",
                cooldownNextEmail = ""
            )
        }
    }

    fun stopAllTabs() {
        _uiState.value.tabs.forEach { tab ->
            if (tab.status == TabRunStatus.RUNNING || tab.cooldownSecondsRemaining > 0) {
                stopTab(tab.tabIndex)
            }
        }
        _uiState.update { it.copy(statusBanner = "Stopped all active tabs.") }
    }

    fun reloadTab(tabIndex: Int) {
        webViewPool.reload(tabIndex)
        appendTabLog(tabIndex, "[ACTION] Manual reload triggered for T${tabIndex + 1}", "info")
    }

    fun wipeTab(tabIndex: Int) {
        cooldownJobs.remove(tabIndex)?.cancel()
        val tab = _uiState.value.tabs.getOrNull(tabIndex)
        if (tab?.status == TabRunStatus.RUNNING) {
            stopTab(tabIndex)
        }
        tabAutoRetryEligible[tabIndex] = false
        tabRecovering[tabIndex] = false
        tabHasRunAccount.remove(tabIndex)
        tabQueues.remove(tabIndex)
        tabLastIndex.remove(tabIndex)
        tabLastActiveEmail.remove(tabIndex)
        lastHandledBlockLogKey.remove(tabIndex)
        updateTab(tabIndex) {
            it.copy(
                isWiping = true,
                currentStep = "wiping_session",
                cooldownSecondsRemaining = 0,
                cooldownReason = "",
                cooldownNextEmail = ""
            )
        }
        bridgeHost.clearTabStorage(tabIndex)
        webViewPool.wipeTab(tabIndex) {
            updateTab(tabIndex) {
                it.copy(
                    status = TabRunStatus.PENDING,
                    currentStep = "idle",
                    detectedScreen = "",
                    currentUrl = "about:blank",
                    activeEmail = "",
                    queueIndex = 0,
                    queueTotal = 0,
                    isLoadingPage = false,
                    isWiping = false,
                    cooldownSecondsRemaining = 0,
                    cooldownReason = "",
                    cooldownNextEmail = "",
                    logs = listOf(
                        LogEntry(
                            time = currentHms(),
                            text = "[WIPE] Fresh isolated CookieManager & storage cleared for T${tabIndex + 1}.",
                            level = "info"
                        )
                    )
                )
            }
        }
    }

    fun wipeAllTabs() {
        _uiState.value.tabs.forEach { wipeTab(it.tabIndex) }
        _uiState.update { it.copy(statusBanner = "Wiped cookies & isolated storage across all tabs.") }
    }

    fun downloadVaultXlsx() {
        val records = _uiState.value.vaultRecords
        if (records.isEmpty()) {
            _uiState.update { it.copy(statusBanner = "No vault records saved yet. Complete an account first.") }
            return
        }
        _uiState.update { it.copy(isExportingXlsx = true) }
        val json = serializeVault(records)
        bridgeHost.exportVaultToXlsx(json) { bytes ->
            if (bytes == null || bytes.isEmpty()) {
                _uiState.update {
                    it.copy(
                        isExportingXlsx = false,
                        statusBanner = "Failed to generate XLSX workbook."
                    )
                }
                return@exportVaultToXlsx
            }
            viewModelScope.launch(Dispatchers.IO) {
                val res = XlsxSaver.saveToDownloads(getApplication(), bytes)
                _uiState.update { state ->
                    state.copy(
                        isExportingXlsx = false,
                        statusBanner = res.fold(
                            onSuccess = { path -> "XLSX exported (${records.size} rows): $path" },
                            onFailure = { err -> "XLSX save failed: ${err.message}" }
                        )
                    )
                }
            }
        }
    }

    fun deleteVault() {
        _uiState.update { it.copy(vaultRecords = emptyList(), statusBanner = "Deleted all vault records.") }
        prefs.edit().putString("vault_json", "[]").apply()
        val clearMsg = JSONObject().apply { put("type", "CLEAR_VAULT") }.toString()
        _uiState.value.tabs.forEach { tab ->
            bridgeHost.dispatchControl(tab.tabIndex, clearMsg)
        }
    }

    private fun startTabWithBulk(tabIndex: Int, bulkText: String, password: String, countryCode: String) {
        cooldownJobs.remove(tabIndex)?.cancel()
        val parsedQueue = extractEmailLines(bulkText)
        tabQueues[tabIndex] = parsedQueue
        tabLastCreds[tabIndex] = password to countryCode
        tabLastIndex[tabIndex] = 0
        tabLastActiveEmail[tabIndex] = parsedQueue.firstOrNull().orEmpty()
        tabAutoRetryEligible[tabIndex] = true
        tabRecovering[tabIndex] = false

        val payload = JSONObject().apply {
            put("type", "START_RUN")
            put("password", password)
            put("country", countryCode)
            put("bulkText", bulkText)
        }.toString()
        updateTab(tabIndex) {
            it.copy(
                status = TabRunStatus.RUNNING,
                currentStep = "starting...",
                cooldownSecondsRemaining = 0,
                cooldownReason = "",
                cooldownNextEmail = ""
            )
        }
        bridgeHost.dispatchControl(tabIndex, payload) { replyJson ->
            try {
                val obj = JSONObject(replyJson)
                if (!obj.optBoolean("ok", true)) {
                    val err = obj.optString("error", "Unable to start tab")
                    updateTab(tabIndex) {
                        it.copy(status = TabRunStatus.FAILED, currentStep = err)
                    }
                }
            } catch (_: Throwable) {
            }
        }
    }

    private fun handleTabStateUpdated(tabIndex: Int, stateJson: String) {
        if (tabRecovering[tabIndex] == true || cooldownJobs[tabIndex]?.isActive == true) {
            return
        }
        try {
            val obj = JSONObject(stateJson)
            val isRunning = obj.optBoolean("isRunning", false)
            val currentStep = obj.optString("currentStep", "idle")
            val completedCount = obj.optInt("completedCount", 0)
            val currentIndex = obj.optInt("currentIndex", 0)
            val queueArr = obj.optJSONArray("queue")
            val queueTotal = queueArr?.length() ?: 0
            val currentTask = obj.optJSONObject("currentTask")
            val activeEmail = currentTask?.optString("email", "") ?: ""

            val logsArr = obj.optJSONArray("logs")
            val logs = mutableListOf<LogEntry>()
            var lastDetectedScreen = ""
            if (logsArr != null) {
                for (i in 0 until logsArr.length()) {
                    val item = logsArr.optJSONObject(i) ?: continue
                    val txt = item.optString("text", "")
                    val level = item.optString("level", "info")
                    val time = item.optString("time", "--:--:--")
                    logs.add(LogEntry(time = time, text = txt, level = level))
                    if (txt.startsWith("[DETECT] ")) {
                        lastDetectedScreen = txt.removePrefix("[DETECT] ").substringBefore(" ").trim()
                    }
                }
            }

            tabLastIndex[tabIndex] = currentIndex
            if (activeEmail.isNotBlank()) {
                tabLastActiveEmail[tabIndex] = activeEmail
            }

            val tabVaultArr = obj.optJSONArray("vault")
            val parsedTabVault = parseVaultJsonArray(tabVaultArr)
            if (parsedTabVault.isNotEmpty()) {
                mergeVaultRecords(parsedTabVault)
            }

            val hasRecentFailure = parsedTabVault.lastOrNull()?.status?.startsWith("Failed", ignoreCase = true) == true ||
                parsedTabVault.lastOrNull()?.status?.startsWith("Timeout", ignoreCase = true) == true

            val derivedStatus = when {
                isRunning -> TabRunStatus.RUNNING
                currentStep == "completed" && hasRecentFailure && completedCount == 0 -> TabRunStatus.FAILED
                currentStep == "completed" -> TabRunStatus.SUCCESS
                currentStep == "stopped" -> TabRunStatus.STOPPED
                else -> TabRunStatus.PENDING
            }

            updateTab(tabIndex) { current ->
                current.copy(
                    status = derivedStatus,
                    currentStep = currentStep,
                    detectedScreen = lastDetectedScreen.ifEmpty { current.detectedScreen },
                    activeEmail = activeEmail,
                    completedCount = completedCount,
                    queueTotal = queueTotal,
                    queueIndex = currentIndex,
                    logs = logs
                )
            }

            val recentBlockLog = logs.takeLast(4).lastOrNull { entry ->
                entry.text.contains("Temporary page error with retry option", ignoreCase = true) ||
                    entry.text.contains("Meta blocked or rejected recovery", ignoreCase = true) ||
                    entry.text.contains("Meta reported account not found or blocked", ignoreCase = true)
            }
            val blockLogKey = recentBlockLog?.let { "${it.time}|${it.text}" }
            if (recentBlockLog != null && blockLogKey != lastHandledBlockLogKey[tabIndex]) {
                lastHandledBlockLogKey[tabIndex] = blockLogKey!!
                val blockedEmail = EMAIL_EXTRACT_REGEX.find(recentBlockLog.text)?.value
                val blockReason = if (recentBlockLog.text.contains("Temporary page error", ignoreCase = true)) {
                    "Temporary Error"
                } else {
                    "Try Again Later"
                }
                handleTabBlockedPopup(tabIndex, blockReason, blockedEmail)
            } else if (!isRunning && currentStep == "completed") {
                tabAutoRetryEligible[tabIndex] = false
            }
        } catch (_: Throwable) {
        }
    }

    private fun handleTabBlockedPopup(
        tabIndex: Int,
        reason: String,
        blockedEmailOverride: String? = null
    ) {
        if (tabRecovering[tabIndex] == true || cooldownJobs[tabIndex]?.isActive == true) return
        val tabState = _uiState.value.tabs.getOrNull(tabIndex) ?: return
        val eligible = tabState.status == TabRunStatus.RUNNING || tabAutoRetryEligible[tabIndex] == true
        if (!eligible) return

        val now = SystemClock.uptimeMillis()
        val last = lastRecoveryMs[tabIndex] ?: 0L
        if (now - last < 6000L) return

        tabRecovering[tabIndex] = true
        lastRecoveryMs[tabIndex] = now

        val queue = tabQueues[tabIndex].orEmpty()
        val targetEmailLower = (blockedEmailOverride ?: tabLastActiveEmail[tabIndex].orEmpty())
            .trim()
            .lowercase()
        val curIdx = tabLastIndex[tabIndex] ?: 0
        val matchedIdx = if (targetEmailLower.isNotEmpty()) {
            queue.indexOfFirst { line ->
                EMAIL_EXTRACT_REGEX.find(line)?.value?.lowercase() == targetEmailLower
            }
        } else {
            -1
        }
        val failedIdx = if (matchedIdx >= 0) matchedIdx else curIdx
        val remainingEmails = if (failedIdx >= 0 && failedIdx + 1 < queue.size) {
            queue.drop(failedIdx + 1)
        } else {
            emptyList()
        }
        val creds = tabLastCreds[tabIndex]
        val nextEmailPreview = remainingEmails.firstOrNull().orEmpty()

        updateTab(tabIndex) {
            it.copy(
                status = TabRunStatus.RUNNING,
                isWiping = true,
                currentStep = "clearing_cookies",
                cooldownSecondsRemaining = if (remainingEmails.isNotEmpty()) BLOCK_COOLDOWN_SECONDS else 0,
                cooldownReason = if (remainingEmails.isNotEmpty()) reason else "",
                cooldownNextEmail = nextEmailPreview
            )
        }
        appendTabLog(
            tabIndex,
            "[COOLDOWN] $reason on T${tabIndex + 1} -> clearing cookies & waiting ${BLOCK_COOLDOWN_SECONDS}s",
            "warn"
        )

        val stopMsg = JSONObject().apply { put("type", "STOP_RUN") }.toString()
        bridgeHost.dispatchControl(tabIndex, stopMsg) {
            bridgeHost.clearTabStorage(tabIndex)
            tabHasRunAccount.remove(tabIndex)
            webViewPool.wipeTab(tabIndex) {
                tabRecovering[tabIndex] = false
                if (remainingEmails.isNotEmpty() && creds != null) {
                    val nextEmail = remainingEmails.first()
                    cooldownJobs.remove(tabIndex)?.cancel()
                    cooldownJobs[tabIndex] = viewModelScope.launch {
                        for (sec in BLOCK_COOLDOWN_SECONDS downTo 1) {
                            updateTab(tabIndex) {
                                it.copy(
                                    status = TabRunStatus.RUNNING,
                                    isWiping = false,
                                    currentStep = "cooldown_${sec}s",
                                    cooldownSecondsRemaining = sec,
                                    cooldownReason = reason,
                                    cooldownNextEmail = nextEmail
                                )
                            }
                            delay(1000L)
                        }
                        cooldownJobs.remove(tabIndex)
                        updateTab(tabIndex) {
                            it.copy(
                                cooldownSecondsRemaining = 0,
                                cooldownReason = "",
                                cooldownNextEmail = ""
                            )
                        }
                        appendTabLog(
                            tabIndex,
                            "[COOLDOWN] 30s complete on T${tabIndex + 1} -> retrying with $nextEmail",
                            "info"
                        )
                        startTabWithBulk(tabIndex, remainingEmails.joinToString("\n"), creds.first, creds.second)
                    }
                } else {
                    tabAutoRetryEligible[tabIndex] = false
                    tabQueues.remove(tabIndex)
                    updateTab(tabIndex) {
                        it.copy(
                            status = TabRunStatus.STOPPED,
                            currentStep = "stopped",
                            activeEmail = "",
                            currentUrl = "about:blank",
                            isLoadingPage = false,
                            isWiping = false,
                            cooldownSecondsRemaining = 0,
                            cooldownReason = "",
                            cooldownNextEmail = ""
                        )
                    }
                    appendTabLog(tabIndex, "[COOLDOWN] Cookies cleared on T${tabIndex + 1} (no remaining emails).", "warn")
                }
            }
        }
    }

    private fun mergeVaultRecords(newRecords: List<VaultRecord>) {
        var vaultChanged = false
        var emailBoxChanged = false

        _uiState.update { state ->
            vaultChanged = false
            emailBoxChanged = false
            val finishedEmails = HashSet<String>()
            val map = LinkedHashMap<String, VaultRecord>()
            state.vaultRecords.forEach { existing ->
                if (isEmailDeletionCompleted(existing)) {
                    map[existing.uniqueKey] = existing
                } else {
                    vaultChanged = true
                }
            }
            newRecords.forEach { rec ->
                if (!isEmailDeletionCompleted(rec)) return@forEach
                if (!map.containsKey(rec.uniqueKey)) {
                    map[rec.uniqueKey] = rec
                    vaultChanged = true
                    val emailLower = rec.email.trim().lowercase()
                    if (emailLower.isNotEmpty()) {
                        finishedEmails.add(emailLower)
                    }
                }
            }

            val updatedStartInput = if (finishedEmails.isNotEmpty()) {
                removeEmailsFromBulkInput(state.startEmailInput, finishedEmails)
            } else {
                state.startEmailInput
            }
            if (updatedStartInput != state.startEmailInput) {
                emailBoxChanged = true
            }

            if (!vaultChanged && !emailBoxChanged) {
                state
            } else {
                state.copy(
                    vaultRecords = if (vaultChanged) map.values.toList() else state.vaultRecords,
                    startEmailInput = updatedStartInput
                )
            }
        }
        if (vaultChanged || emailBoxChanged) {
            val editor = prefs.edit()
            if (vaultChanged) {
                editor.putString("vault_json", serializeVault(_uiState.value.vaultRecords))
            }
            if (emailBoxChanged) {
                editor.putString("start_email", _uiState.value.startEmailInput)
            }
            editor.apply()
        }
    }

    private fun updateTab(tabIndex: Int, transform: (TabUiState) -> TabUiState) {
        _uiState.update { state ->
            if (tabIndex < 0 || tabIndex >= state.tabs.size) return@update state
            val updated = state.tabs.toMutableList()
            updated[tabIndex] = transform(updated[tabIndex])
            state.copy(tabs = updated)
        }
    }

    private fun appendTabLog(tabIndex: Int, text: String, level: String) {
        updateTab(tabIndex) { tab ->
            val updatedLogs = (tab.logs + LogEntry(currentHms(), text, level)).takeLast(400)
            tab.copy(logs = updatedLogs)
        }
    }

    private fun extractEmailLines(raw: String): List<String> {
        val emailRegex = Regex("[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}", RegexOption.IGNORE_CASE)
        val seen = HashSet<String>()
        val result = mutableListOf<String>()
        raw.lines().forEach { line ->
            val trimmed = line.trim()
            if (trimmed.isEmpty() || trimmed.startsWith("#")) return@forEach
            val match = emailRegex.find(trimmed) ?: return@forEach
            val lower = match.value.lowercase()
            if (seen.add(lower)) {
                result.add(trimmed)
            }
        }
        return result
    }

    companion object {
        internal const val BLOCK_COOLDOWN_SECONDS = 30
        private val EMAIL_EXTRACT_REGEX =
            Regex("[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}", RegexOption.IGNORE_CASE)

        internal fun isEmailDeletionCompleted(rec: VaultRecord): Boolean {
            val statusOk = rec.status.trim().equals("Completed", ignoreCase = true)
            val deleted = rec.emailDeletedStatus.trim()
            val emailDeletedOk = deleted.equals("Deleted", ignoreCase = true) ||
                deleted.equals("Already Removed", ignoreCase = true)
            return statusOk && emailDeletedOk
        }

        internal fun removeEmailsFromBulkInput(raw: String, finishedEmailsLower: Set<String>): String {
            if (raw.isBlank() || finishedEmailsLower.isEmpty()) return raw
            val remaining = raw.lines().filter { line ->
                val trimmed = line.trim()
                if (trimmed.isEmpty()) return@filter false
                val match = EMAIL_EXTRACT_REGEX.find(trimmed) ?: return@filter true
                match.value.lowercase() !in finishedEmailsLower
            }
            return remaining.joinToString("\n")
        }
    }

    private fun parseVaultJsonArray(arr: JSONArray?): List<VaultRecord> {
        if (arr == null) return emptyList()
        val list = mutableListOf<VaultRecord>()
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            list.add(
                VaultRecord(
                    email = o.optString("email", ""),
                    password = o.optString("password", ""),
                    country = o.optString("country", ""),
                    phone = o.optString("phone", ""),
                    totpSecret = o.optString("totpSecret", ""),
                    twoFAStatus = o.optString("twoFAStatus", ""),
                    emailDeletedStatus = o.optString("emailDeletedStatus", ""),
                    status = o.optString("status", ""),
                    timestamp = o.optString("timestamp", "")
                )
            )
        }
        return list
    }

    private fun deserializeVault(raw: String): List<VaultRecord> {
        return try {
            parseVaultJsonArray(JSONArray(raw))
        } catch (_: Throwable) {
            emptyList()
        }
    }

    private fun serializeVault(records: List<VaultRecord>): String {
        val arr = JSONArray()
        records.forEach { rec ->
            arr.put(
                JSONObject().apply {
                    put("email", rec.email)
                    put("password", rec.password)
                    put("country", rec.country)
                    put("phone", rec.phone)
                    put("totpSecret", rec.totpSecret)
                    put("twoFAStatus", rec.twoFAStatus)
                    put("emailDeletedStatus", rec.emailDeletedStatus)
                    put("status", rec.status)
                    put("timestamp", rec.timestamp)
                }
            )
        }
        return arr.toString()
    }

    private fun currentHms(): String {
        val cal = java.util.Calendar.getInstance()
        return String.format(
            java.util.Locale.US,
            "%02d:%02d:%02d",
            cal.get(java.util.Calendar.HOUR_OF_DAY),
            cal.get(java.util.Calendar.MINUTE),
            cal.get(java.util.Calendar.SECOND)
        )
    }

    override fun onCleared() {
        super.onCleared()
        cooldownJobs.values.forEach { it.cancel() }
        cooldownJobs.clear()
        webViewPool.destroyAll()
        bridgeHost.destroy()
    }
}
