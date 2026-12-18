package com.example

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import android.widget.FrameLayout
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.example.ui.ConfirmDeleteVaultDialog
import com.example.ui.DeepSpaceBackground
import com.example.ui.FullscreenTabOverlay
import com.example.ui.TabGridSection
import com.example.ui.TabLogsModal
import com.example.ui.TopControlSection
import com.example.ui.VaultRecordsModal
import com.example.ui.theme.MetaAutoProTheme
import com.example.ui.theme.NeonCyan
import com.example.ui.theme.SoftWhite
import com.example.viewmodel.MainViewModel
import kotlinx.coroutines.delay

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MetaAutoProTheme {
                MetaAutoProApp()
            }
        }
    }
}

@Composable
fun MetaAutoProApp(
    viewModel: MainViewModel = viewModel()
) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    var showDeleteConfirm by remember { mutableStateOf(false) }

    LaunchedEffect(state.statusBanner) {
        if (state.statusBanner != null) {
            delay(3600)
            viewModel.clearBanner()
        }
    }

    Scaffold(
        containerColor = Color.Transparent,
        contentWindowInsets = WindowInsets.safeDrawing
    ) { innerPadding ->
        DeepSpaceBackground {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(innerPadding)
            ) {
                AndroidView(
                    factory = { ctx ->
                        FrameLayout(ctx).also { viewModel.attachBackgroundHost(it) }
                    },
                    update = { viewModel.attachBackgroundHost(it) },
                    modifier = Modifier
                        .size(1.dp)
                        .alpha(0f)
                )
                Column(modifier = Modifier.fillMaxSize()) {
                    TopControlSection(
                        state = state,
                        onToggleGridColumns = viewModel::toggleGridColumns,
                        onAddTab = viewModel::addTab,
                        onToggleHidePanel = viewModel::toggleControlPanel,
                        onStartEmailChange = viewModel::updateStartEmailInput,
                        onPasswordChange = viewModel::updatePasswordInput,
                        onSelectCountry = viewModel::selectCountry,
                        onStartSingle = viewModel::startSingleTab,
                        onWipeAll = viewModel::wipeAllTabs,
                        onRunAll = viewModel::runAllTabs,
                        onStopAll = viewModel::stopAllTabs,
                        onOpenVault = viewModel::openVaultDialog,
                        onDownloadXlsx = viewModel::downloadVaultXlsx,
                        onDeleteVaultRequest = { showDeleteConfirm = true }
                    )

                    TabGridSection(
                        tabs = state.tabs,
                        gridColumns = state.gridColumns,
                        fullscreenTabIndex = state.fullscreenTabIndex,
                        webViewPool = viewModel.webViewPool,
                        onReloadTab = viewModel::reloadTab,
                        onWipeTab = viewModel::wipeTab,
                        onFullTab = viewModel::openFullscreen,
                        onOpenTabLogs = viewModel::openTabLogs,
                        modifier = Modifier
                            .weight(1f)
                            .fillMaxWidth()
                    )
                }

                // Floating Glass Toast Banner
                AnimatedVisibility(
                    visible = state.statusBanner != null,
                    enter = fadeIn(),
                    exit = fadeOut(),
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .windowInsetsPadding(WindowInsets(bottom = 14.dp))
                        .padding(horizontal = 16.dp)
                ) {
                    Row(
                        modifier = Modifier
                            .clip(RoundedCornerShape(14.dp))
                            .background(Color(0xE6121A2B))
                            .border(1.dp, NeonCyan.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
                            .padding(horizontal = 14.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Text(
                            text = state.statusBanner.orEmpty(),
                            style = MaterialTheme.typography.bodySmall,
                            color = SoftWhite
                        )
                    }
                }

                // Fullscreen Tab Overlay
                val fsIndex = state.fullscreenTabIndex
                val fsTab = fsIndex?.let { state.tabs.getOrNull(it) }
                if (fsTab != null) {
                    FullscreenTabOverlay(
                        tab = fsTab,
                        webViewPool = viewModel.webViewPool,
                        onReload = { viewModel.reloadTab(fsTab.tabIndex) },
                        onWipe = { viewModel.wipeTab(fsTab.tabIndex) },
                        onStop = { viewModel.stopTab(fsTab.tabIndex) },
                        onOpenLogs = { viewModel.openTabLogs(fsTab.tabIndex) },
                        onClose = viewModel::closeFullscreen
                    )
                }

                // Tab Live Logs Modal
                val logTabIndex = state.logModalTabIndex
                val logTab = logTabIndex?.let { state.tabs.getOrNull(it) }
                if (logTab != null) {
                    TabLogsModal(
                        tab = logTab,
                        onDismiss = viewModel::closeTabLogs
                    )
                }

                // Vault Records Modal
                if (state.isVaultDialogOpen) {
                    VaultRecordsModal(
                        records = state.vaultRecords,
                        isExporting = state.isExportingXlsx,
                        onDownloadXlsx = viewModel::downloadVaultXlsx,
                        onDeleteVaultRequest = { showDeleteConfirm = true },
                        onDismiss = viewModel::closeVaultDialog
                    )
                }

                // Delete Vault Confirmation Dialog
                if (showDeleteConfirm) {
                    ConfirmDeleteVaultDialog(
                        recordCount = state.vaultRecords.size,
                        onConfirm = {
                            showDeleteConfirm = false
                            viewModel.deleteVault()
                        },
                        onDismiss = { showDeleteConfirm = false }
                    )
                }
            }
        }
    }
}
