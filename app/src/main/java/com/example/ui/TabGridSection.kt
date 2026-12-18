package com.example.ui

import android.widget.FrameLayout
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.CleaningServices
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.ripple
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.example.engine.TabWebViewPool
import com.example.model.GridColumns
import com.example.model.TabRunStatus
import com.example.model.TabUiState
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
fun TabGridSection(
    tabs: List<TabUiState>,
    gridColumns: GridColumns,
    fullscreenTabIndex: Int?,
    webViewPool: TabWebViewPool,
    onReloadTab: (Int) -> Unit,
    onWipeTab: (Int) -> Unit,
    onFullTab: (Int) -> Unit,
    onOpenTabLogs: (Int) -> Unit,
    modifier: Modifier = Modifier
) {
    BoxWithConstraints(
        modifier = modifier
            .fillMaxSize()
            .padding(horizontal = 8.dp)
    ) {
        val cols = gridColumns.count
        val rows = tabs.chunked(cols)
        val rowCount = rows.size.coerceAtLeast(1)
        val spacing = 6.dp
        val minCardHeight = when (gridColumns) {
            GridColumns.THREE -> 178.dp
            GridColumns.TWO -> 230.dp
            GridColumns.ONE -> 300.dp
        }
        val availablePerRow = ((maxHeight - spacing * (rowCount - 1)) / rowCount)
        val cardHeight: Dp = if (availablePerRow > minCardHeight) availablePerRow else minCardHeight

        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(spacing)
        ) {
            rows.forEach { rowTabs ->
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(cardHeight),
                    horizontalArrangement = Arrangement.spacedBy(spacing)
                ) {
                    rowTabs.forEach { tab ->
                        key(tab.tabIndex) {
                            TabMiniBrowserCard(
                                tab = tab,
                                isCompact = cols >= 3,
                                isFullscreenActive = fullscreenTabIndex == tab.tabIndex,
                                webViewPool = webViewPool,
                                onReload = { onReloadTab(tab.tabIndex) },
                                onWipe = { onWipeTab(tab.tabIndex) },
                                onFull = { onFullTab(tab.tabIndex) },
                                onOpenLogs = { onOpenTabLogs(tab.tabIndex) },
                                modifier = Modifier
                                    .weight(1f)
                                    .fillMaxSize()
                            )
                        }
                    }
                    repeat(cols - rowTabs.size) {
                        Spacer(modifier = Modifier.weight(1f))
                    }
                }
            }
            Spacer(modifier = Modifier.height(6.dp))
        }
    }
}

@Composable
private fun TabMiniBrowserCard(
    tab: TabUiState,
    isCompact: Boolean,
    isFullscreenActive: Boolean,
    webViewPool: TabWebViewPool,
    onReload: () -> Unit,
    onWipe: () -> Unit,
    onFull: () -> Unit,
    onOpenLogs: () -> Unit,
    modifier: Modifier = Modifier
) {
    val borderBrush = when (tab.status) {
        TabRunStatus.RUNNING -> Brush.linearGradient(listOf(NeonCyan.copy(alpha = 0.75f), NeonPurple.copy(alpha = 0.75f)))
        TabRunStatus.SUCCESS -> Brush.linearGradient(listOf(StatusSuccess.copy(alpha = 0.65f), NeonCyan.copy(alpha = 0.45f)))
        TabRunStatus.FAILED -> Brush.linearGradient(listOf(StatusFailed.copy(alpha = 0.7f), GlassBorderLight))
        else -> Brush.linearGradient(listOf(GlassBorderCyan, GlassBorderLight, GlassBorderPurple))
    }

    GlassCard(
        modifier = modifier.testTag("tab_card_${tab.tabIndex}"),
        cornerRadius = 14.dp,
        borderBrush = borderBrush
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Card Header: T1 + Status + Reload/Wipe/Full
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF0E1422).copy(alpha = 0.92f))
                    .padding(horizontal = 5.dp, vertical = 4.dp),
                verticalArrangement = Arrangement.spacedBy(3.dp)
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween
                ) {
                    Text(
                        text = tab.label,
                        style = MaterialTheme.typography.labelSmall.copy(
                            fontWeight = FontWeight.Bold,
                            fontSize = if (isCompact) 10.sp else 11.sp
                        ),
                        color = NeonCyan
                    )
                    StatusPill(status = tab.status)
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp)
                ) {
                    MiniActionPill(
                        label = "Reload",
                        icon = Icons.Rounded.Refresh,
                        showLabel = !isCompact,
                        accent = NeonCyan,
                        testTag = "reload_tab_${tab.tabIndex}",
                        onClick = onReload,
                        modifier = Modifier.weight(1f)
                    )
                    MiniActionPill(
                        label = "Wipe",
                        icon = Icons.Rounded.CleaningServices,
                        showLabel = !isCompact,
                        accent = StatusWarning,
                        testTag = "wipe_tab_${tab.tabIndex}",
                        onClick = onWipe,
                        modifier = Modifier.weight(1f)
                    )
                    MiniActionPill(
                        label = "Full",
                        icon = Icons.Rounded.Fullscreen,
                        showLabel = !isCompact,
                        accent = NeonPurple,
                        testTag = "full_tab_${tab.tabIndex}",
                        onClick = onFull,
                        modifier = Modifier.weight(1f)
                    )
                }
            }

            // Phase / Detected Screen / Active Email Strip
            val stepSummary = buildString {
                if (tab.detectedScreen.isNotEmpty() && tab.detectedScreen != "UNKNOWN") {
                    append(tab.detectedScreen)
                } else {
                    append(tab.currentStep)
                }
                if (tab.queueTotal > 0) {
                    append(" • ${tab.completedCount}/${tab.queueTotal}")
                }
            }
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF0A0F1A).copy(alpha = 0.85f))
                    .padding(horizontal = 6.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = stepSummary,
                    style = MaterialTheme.typography.labelSmall.copy(fontSize = 8.5.sp),
                    color = if (tab.status == TabRunStatus.RUNNING) NeonCyan else MutedSlate,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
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

            // Live WebView Viewport (Zoom disabled, fits screen)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .background(Color(0xFF07090F))
            ) {
                if (!isFullscreenActive) {
                    AndroidView(
                        factory = { ctx ->
                            FrameLayout(ctx).also { container ->
                                webViewPool.attachToContainer(tab.tabIndex, container)
                            }
                        },
                        update = { container ->
                            webViewPool.attachToContainer(tab.tabIndex, container)
                        },
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "Fullscreen Active",
                            style = MaterialTheme.typography.labelSmall,
                            color = NeonCyan
                        )
                    }
                }
            }

            // Live Log Strip (tap to inspect full logs)
            val lastLog = tab.logs.lastOrNull()
            val logColor = when (lastLog?.level) {
                "success" -> StatusSuccess
                "warn" -> StatusWarning
                "error" -> StatusFailed
                else -> SoftWhite.copy(alpha = 0.8f)
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF090D16).copy(alpha = 0.95f))
                    .border(0.5.dp, GlassBorderLight)
                    .clickable(onClick = onOpenLogs)
                    .padding(horizontal = 6.dp, vertical = 4.dp)
                    .testTag("tab_log_strip_${tab.tabIndex}")
            ) {
                Text(
                    text = lastLog?.let { "[${it.time}] ${it.text}" } ?: "Tap for live logs (${tab.label})",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontFamily = JetBrainsMonoFontFamily,
                        fontSize = 8.5.sp
                    ),
                    color = if (lastLog != null) logColor else MutedSlate,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
private fun MiniActionPill(
    label: String,
    icon: ImageVector,
    showLabel: Boolean,
    accent: Color,
    testTag: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    val shape = RoundedCornerShape(7.dp)
    Row(
        modifier = modifier
            .testTag(testTag)
            .clip(shape)
            .background(accent.copy(alpha = 0.14f))
            .border(0.8.dp, accent.copy(alpha = 0.45f), shape)
            .clickable(
                indication = ripple(color = accent),
                interactionSource = null,
                onClick = onClick
            )
            .padding(horizontal = if (showLabel) 6.dp else 4.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = accent,
            modifier = Modifier.size(12.dp)
        )
        if (showLabel) {
            Text(
                text = " $label",
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.sp),
                color = SoftWhite,
                maxLines = 1
            )
        }
    }
}
