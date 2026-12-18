package com.example.model

enum class TabRunStatus(val label: String) {
    PENDING("Pending"),
    RUNNING("Running"),
    SUCCESS("Success"),
    FAILED("Failed"),
    STOPPED("Stopped")
}

enum class GridColumns(val count: Int, val label: String) {
    THREE(3, "3 Col"),
    TWO(2, "2 Col"),
    ONE(1, "1 Col");

    fun next(): GridColumns = when (this) {
        THREE -> TWO
        TWO -> ONE
        ONE -> THREE
    }
}

data class CountryOption(
    val code: String,
    val name: String,
    val dialCode: String
) {
    val displayLabel: String get() = "$name ($dialCode)"
}

val SUPPORTED_COUNTRIES = listOf(
    CountryOption("BD", "Bangladesh", "+880"),
    CountryOption("US", "United States", "+1"),
    CountryOption("CA", "Canada", "+1"),
    CountryOption("JP", "Japan", "+81")
)

data class LogEntry(
    val time: String,
    val text: String,
    val level: String = "info"
)

data class VaultRecord(
    val email: String,
    val password: String,
    val country: String,
    val phone: String,
    val totpSecret: String,
    val twoFAStatus: String,
    val emailDeletedStatus: String,
    val status: String,
    val timestamp: String
) {
    val uniqueKey: String get() = "${email.lowercase()}|$timestamp"
}

data class TabUiState(
    val tabIndex: Int,
    val label: String = "T${tabIndex + 1}",
    val status: TabRunStatus = TabRunStatus.PENDING,
    val currentStep: String = "idle",
    val detectedScreen: String = "",
    val currentUrl: String = "",
    val activeEmail: String = "",
    val completedCount: Int = 0,
    val queueTotal: Int = 0,
    val queueIndex: Int = 0,
    val isLoadingPage: Boolean = false,
    val isWiping: Boolean = false,
    val cooldownSecondsRemaining: Int = 0,
    val cooldownReason: String = "",
    val cooldownNextEmail: String = "",
    val logs: List<LogEntry> = emptyList()
)

data class MainUiState(
    val tabs: List<TabUiState> = List(6) { TabUiState(tabIndex = it) },
    val gridColumns: GridColumns = GridColumns.THREE,
    val isControlPanelVisible: Boolean = true,
    val fullscreenTabIndex: Int? = null,
    val logModalTabIndex: Int? = null,
    val isVaultDialogOpen: Boolean = false,
    val startEmailInput: String = "",
    val finalApiInput: String = "https://tempmail.plus/api",
    val passwordInput: String = "",
    val selectedCountry: CountryOption = SUPPORTED_COUNTRIES.first(),
    val vaultRecords: List<VaultRecord> = emptyList(),
    val statusBanner: String? = null,
    val isExportingXlsx: Boolean = false
)
