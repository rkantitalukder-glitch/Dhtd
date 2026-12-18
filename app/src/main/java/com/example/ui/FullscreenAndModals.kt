package com.example.ui

import android.widget.FrameLayout
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CleaningServices
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.ListAlt
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.engine.TabWebViewPool
import com.example.model.LogEntry
import com.example.model.TabRunStatus
import com.example.model.TabUiState
import com.example.model.VaultRecord
import com.example.ui.theme.DeepSpaceBg
import com.example.ui.theme.DeepSpaceSurface
import com.example.ui.theme.GlassBorderCyan
import com.example.ui.theme.GlassBorderLight
import com.example.ui.theme.GlassBorderPurple
import com.example.ui.theme.JetBrainsMonoFontFamily
import com.example.ui.theme.MutedSlate
import com.example.ui.theme.NeonCyan
import com.example.ui.theme.NeonPurple
import com.example.ui.theme.SoftWhite
import com.example.ui.theme.StatusFailed
import com.example.ui.theme.StatusSuccess
import com.example.ui.theme.StatusWarning

@Composable
fun FullscreenTabOverlay(
    tab: TabUiState,
    webViewPool: TabWebViewPool,
    onReload: () -> Unit,
    onWipe: () -> Unit,
    onStop: () -> Unit,
    onOpenLogs: () -> Unit,
    onClose: () -> Unit
) {
    BackHandler { onClose() }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(DeepSpaceBg.copy(alpha = 0.96f))
            .systemBarsPadding()
            .padding(8.dp)
            .testTag("fullscreen_tab_overlay")
    ) {
        GlassCard(
            modifier = Modifier.fillMaxSize(),
            cornerRadius = 18.dp,
            borderBrush = Brush.linearGradient(listOf(GlassBorderCyan, GlassBorderPurple))
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                // Top Fullscreen Bar
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF0E1422).copy(alpha = 0.95f))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Text(
                                text = "${tab.label} • Fullscreen",
                                style = MaterialTheme.typography.titleSmall,
                                color = NeonCyan
                            )
                            StatusPill(status = tab.status)
                        }
                        Text(
                            text = tab.activeEmail.ifEmpty { tab.currentUrl.ifEmpty { tab.currentStep } },
                            style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.5.sp),
                            color = MutedSlate,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                        GlassChipButton(
                            text = "Reload",
                            onClick = onReload,
                            icon = Icons.Rounded.Refresh,
                            accentColor = NeonCyan,
                            compact = true
                        )
                        GlassChipButton(
                            text = "Wipe",
                            onClick = onWipe,
                            icon = Icons.Rounded.CleaningServices,
                            accentColor = StatusWarning,
                            compact = true
                        )
                        if (tab.status == TabRunStatus.RUNNING || tab.cooldownSecondsRemaining > 0) {
                            GlassChipButton(
                                text = "Stop",
                                onClick = onStop,
                                icon = Icons.Rounded.Stop,
                                accentColor = StatusFailed,
                                compact = true
                            )
                        }
                        GlassChipButton(
                            text = "Logs",
                            onClick = onOpenLogs,
                            icon = Icons.Rounded.ListAlt,
                            accentColor = NeonPurple,
                            compact = true
                        )
                        GlassChipButton(
                            text = "Exit",
                            onClick = onClose,
                            icon = Icons.Rounded.Close,
                            accentColor = SoftWhite,
                            compact = true,
                            testTag = "exit_fullscreen_button"
                        )
                    }
                }

                if (tab.isLoadingPage || tab.isWiping) {
                    LinearProgressIndicator(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(2.dp),
                        color = NeonCyan,
                        trackColor = Color.Transparent
                    )
                }

                // Live WebView re-parented seamlessly
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .fillMaxSize()
                ) {
                    AndroidView(
                        factory = { ctx ->
                            FrameLayout(ctx).apply {
                                layoutParams = FrameLayout.LayoutParams(
                                    FrameLayout.LayoutParams.MATCH_PARENT,
                                    FrameLayout.LayoutParams.MATCH_PARENT
                                )
                                webViewPool.attachToContainer(tab.tabIndex, this)
                            }
                        },
                        update = { container ->
                            webViewPool.attachToContainer(tab.tabIndex, container)
                        },
                        modifier = Modifier.fillMaxSize()
                    )

                    val isAllAccountSuccess = tab.cooldownSecondsRemaining == 0 &&
                        tab.status == TabRunStatus.SUCCESS &&
                        tab.currentStep == "completed" &&
                        tab.completedCount > 0

                    if (tab.cooldownSecondsRemaining > 0) {
                        TabCooldownOverlay(
                            tab = tab,
                            isCompact = false,
                            modifier = Modifier.fillMaxSize()
                        )
                    } else if (isAllAccountSuccess) {
                        TabAllSuccessOverlay(
                            tab = tab,
                            isCompact = false,
                            modifier = Modifier.fillMaxSize()
                        )
                    }
                }

                // Live Bottom Log Bar
                val isAllSuccessFooter = tab.cooldownSecondsRemaining == 0 &&
                    tab.status == TabRunStatus.SUCCESS &&
                    tab.currentStep == "completed" &&
                    tab.completedCount > 0
                val lastLog = tab.logs.lastOrNull()
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(Color(0xFF0A0E18))
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = when {
                            tab.cooldownSecondsRemaining > 0 ->
                                "[COOLDOWN] Waiting ${tab.cooldownSecondsRemaining}s before retrying with ${tab.cooldownNextEmail.ifEmpty { "new email" }}"
                            isAllSuccessFooter ->
                                "ALL ACCOUNT SUCCESS (${tab.completedCount}/${tab.queueTotal.coerceAtLeast(tab.completedCount)} Completed)"
                            else ->
                                lastLog?.let { "[${it.time}] ${it.text}" } ?: "Ready (${tab.detectedScreen.ifEmpty { tab.currentStep }})"
                        },
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                        color = when {
                            tab.cooldownSecondsRemaining > 0 -> StatusWarning
                            isAllSuccessFooter -> StatusSuccess
                            else -> SoftWhite.copy(alpha = 0.88f)
                        },
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f)
                    )
                }
            }
        }
    }
}

@Composable
fun TabLogsModal(
    tab: TabUiState,
    onDismiss: () -> Unit
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        BackHandler { onDismiss() }
        val listState = rememberLazyListState()
        LaunchedEffect(tab.logs.size) {
            if (tab.logs.isNotEmpty()) {
                listState.animateScrollToItem(tab.logs.lastIndex)
            }
        }

        GlassCard(
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .heightIn(min = 280.dp, max = 560.dp),
            cornerRadius = 20.dp
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column(modifier = Modifier.weight(1f)) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            Text(
                                text = "${tab.label} Live Logs",
                                style = MaterialTheme.typography.titleMedium,
                                color = SoftWhite
                            )
                            StatusPill(status = tab.status)
                        }
                        Text(
                            text = "${tab.logs.size} events • ${tab.detectedScreen.ifEmpty { tab.currentStep }}",
                            style = MaterialTheme.typography.labelSmall,
                            color = MutedSlate
                        )
                    }
                    GlassChipButton(
                        text = "Close",
                        onClick = onDismiss,
                        icon = Icons.Rounded.Close,
                        accentColor = SoftWhite
                    )
                }

                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .fillMaxWidth()
                        .weight(1f, fill = false)
                        .heightIn(min = 200.dp, max = 430.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF070A12))
                        .border(1.dp, GlassBorderLight, RoundedCornerShape(12.dp))
                        .padding(8.dp),
                    verticalArrangement = Arrangement.spacedBy(5.dp)
                ) {
                    if (tab.logs.isEmpty()) {
                        item {
                            Text(
                                text = "Waiting for extension events on ${tab.label}...",
                                style = MaterialTheme.typography.bodySmall,
                                color = MutedSlate
                            )
                        }
                    } else {
                        items(tab.logs) { log ->
                            LogEntryRow(log)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LogEntryRow(log: LogEntry) {
    val accent = when (log.level) {
        "success" -> StatusSuccess
        "warn" -> StatusWarning
        "error" -> StatusFailed
        else -> NeonCyan
    }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(accent.copy(alpha = 0.08f))
            .border(0.5.dp, accent.copy(alpha = 0.3f), RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp)
    ) {
        Text(
            text = "[${log.time}]",
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.5.sp),
            color = MutedSlate
        )
        Text(
            text = log.text,
            style = MaterialTheme.typography.labelSmall.copy(
                fontFamily = JetBrainsMonoFontFamily,
                fontSize = 10.sp
            ),
            color = accent
        )
    }
}

@Composable
fun VaultRecordsModal(
    records: List<VaultRecord>,
    isExporting: Boolean,
    onDownloadXlsx: () -> Unit,
    onDeleteVaultRequest: () -> Unit,
    onDismiss: () -> Unit
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        BackHandler { onDismiss() }

        GlassCard(
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .heightIn(min = 280.dp, max = 580.dp),
            cornerRadius = 20.dp
        ) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Column {
                        Text(
                            text = "Account Vault (${records.size})",
                            style = MaterialTheme.typography.titleMedium,
                            color = SoftWhite
                        )
                        Text(
                            text = "XLSX export preserves exact extension columns",
                            style = MaterialTheme.typography.bodySmall,
                            color = MutedSlate
                        )
                    }
                    GlassChipButton(
                        text = "Close",
                        onClick = onDismiss,
                        icon = Icons.Rounded.Close,
                        accentColor = SoftWhite
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Neon3DButton(
                        text = if (isExporting) "Exporting..." else "Download XLSX (${records.size})",
                        onClick = onDownloadXlsx,
                        icon = Icons.Rounded.Download,
                        enabled = records.isNotEmpty() && !isExporting,
                        gradientColors = listOf(Color(0xFF16A34A), NeonCyan),
                        glowColor = StatusSuccess,
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                        modifier = Modifier.weight(1.3f)
                    )
                    Neon3DButton(
                        text = "Delete Vault",
                        onClick = onDeleteVaultRequest,
                        icon = Icons.Rounded.DeleteSweep,
                        enabled = records.isNotEmpty(),
                        gradientColors = listOf(Color(0xFFEF4444), Color(0xFF991B1B)),
                        glowColor = StatusFailed,
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                        modifier = Modifier.weight(1f)
                    )
                }

                LazyColumn(
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 160.dp, max = 380.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(Color(0xFF070A12))
                        .border(1.dp, GlassBorderLight, RoundedCornerShape(12.dp))
                        .padding(8.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    if (records.isEmpty()) {
                        item {
                            Text(
                                text = "No saved vault records yet. Complete or run accounts to populate the vault.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MutedSlate,
                                modifier = Modifier.padding(10.dp)
                            )
                        }
                    } else {
                        items(records.reversed(), key = { it.uniqueKey }) { rec ->
                            val isOk = rec.status.equals("Completed", ignoreCase = true)
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(Color(0xFF111827))
                                    .border(
                                        0.8.dp,
                                        (if (isOk) StatusSuccess else StatusFailed).copy(alpha = 0.45f),
                                        RoundedCornerShape(10.dp)
                                    )
                                    .padding(10.dp),
                                verticalArrangement = Arrangement.spacedBy(3.dp)
                            ) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween
                                ) {
                                    Text(
                                        text = rec.email,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = SoftWhite,
                                        maxLines = 1,
                                        overflow = TextOverflow.Ellipsis,
                                        modifier = Modifier.weight(1f)
                                    )
                                    Text(
                                        text = rec.status,
                                        style = MaterialTheme.typography.labelSmall,
                                        color = if (isOk) StatusSuccess else StatusFailed
                                    )
                                }
                                Text(
                                    text = "${rec.country} • ${rec.phone}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = NeonCyan
                                )
                                if (rec.totpSecret.isNotEmpty()) {
                                    Text(
                                        text = "TOTP: ${rec.totpSecret}",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = NeonPurple
                                    )
                                }
                                Text(
                                    text = "2FA: ${rec.twoFAStatus} • Email: ${rec.emailDeletedStatus}",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MutedSlate
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun ConfirmDeleteVaultDialog(
    recordCount: Int,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = DeepSpaceSurface,
        titleContentColor = SoftWhite,
        textContentColor = MutedSlate,
        title = { Text("Delete Vault Records") },
        text = { Text("Delete all $recordCount saved vault record(s)? This cannot be undone.") },
        confirmButton = {
            TextButton(onClick = onConfirm) {
                Text("Delete", color = StatusFailed, fontWeight = FontWeight.Bold)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel", color = SoftWhite)
            }
        }
    )
}
