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
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.CleaningServices
import androidx.compose.material.icons.rounded.Fullscreen
import androidx.compose.material.icons.rounded.HourglassTop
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
import androidx.compose.ui.text.style.TextAlign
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
            .padding(horizontal = 4.dp)
    ) {
        val cols = gridColumns.count
        val rows = tabs.chunked(cols)
        val rowCount = rows.size.coerceAtLeast(1)
        val spacing = 4.dp
        val minCardHeight = when (gridColumns) {
            GridColumns.THREE -> 210.dp
            GridColumns.TWO -> 250.dp
            GridColumns.ONE -> 320.dp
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
            Spacer(modifier = Modifier.height(4.dp))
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
        cornerRadius = 10.dp,
        borderBrush = borderBrush
    ) {
        Column(modifier = Modifier.fillMaxSize()) {
            // Single Ultra-Compact Card Header Bar: T1 + Status + Reload/Wipe/Full
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF0E1422).copy(alpha = 0.94f))
                    .padding(horizontal = 4.dp, vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(2.dp)
            ) {
                Text(
                    text = tab.label,
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontWeight = FontWeight.Bold,
                        fontSize = if (isCompact) 9.sp else 11.sp
                    ),
                    color = NeonCyan,
                    maxLines = 1
                )
                StatusPill(status = tab.status, compact = isCompact)

                Row(
                    modifier = Modifier.weight(1f),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(2.dp)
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

            if (tab.isLoadingPage || tab.isWiping) {
                LinearProgressIndicator(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(1.5.dp),
                    color = NeonCyan,
                    trackColor = Color.Transparent
                )
            }

            // Live WebView Viewport (Full remaining space, zero padding/margin, zoom disabled)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxSize()
                    .background(Color(0xFF07090F))
            ) {
                if (!isFullscreenActive) {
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
                } else {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        Text(
                            text = "Fullscreen",
                            style = MaterialTheme.typography.labelSmall,
                            color = NeonCyan
                        )
                    }
                }

                val isAllAccountSuccess = tab.cooldownSecondsRemaining == 0 &&
                    tab.status == TabRunStatus.SUCCESS &&
                    tab.currentStep == "completed" &&
                    tab.completedCount > 0

                if (tab.cooldownSecondsRemaining > 0) {
                    TabCooldownOverlay(
                        tab = tab,
                        isCompact = isCompact,
                        modifier = Modifier.fillMaxSize()
                    )
                } else if (isAllAccountSuccess) {
                    TabAllSuccessOverlay(
                        tab = tab,
                        isCompact = isCompact,
                        modifier = Modifier.fillMaxSize()
                    )
                }
            }

            // Ultra-slim Live Status / Log Strip (tap to inspect full logs)
            val isAllSuccessFooter = tab.cooldownSecondsRemaining == 0 &&
                tab.status == TabRunStatus.SUCCESS &&
                tab.currentStep == "completed" &&
                tab.completedCount > 0
            val lastLog = tab.logs.lastOrNull()
            val stepLabel = if (tab.detectedScreen.isNotEmpty() && tab.detectedScreen != "UNKNOWN") {
                tab.detectedScreen
            } else {
                tab.currentStep
            }
            val footerText = when {
                tab.cooldownSecondsRemaining > 0 ->
                    "Cooldown ${tab.cooldownSecondsRemaining}s -> ${tab.cooldownNextEmail.ifEmpty { "new email" }}"
                isAllSuccessFooter ->
                    "ALL ACCOUNT SUCCESS (${tab.completedCount} done)"
                else ->
                    lastLog?.let { "[${it.time}] ${it.text}" } ?: stepLabel
            }
            val logColor = when {
                tab.cooldownSecondsRemaining > 0 -> StatusWarning
                isAllSuccessFooter -> StatusSuccess
                else -> when (lastLog?.level) {
                    "success" -> StatusSuccess
                    "warn" -> StatusWarning
                    "error" -> StatusFailed
                    else -> if (tab.status == TabRunStatus.RUNNING) NeonCyan else MutedSlate
                }
            }
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(Color(0xFF090D16).copy(alpha = 0.95f))
                    .clickable(onClick = onOpenLogs)
                    .padding(horizontal = 4.dp, vertical = 1.dp)
                    .testTag("tab_log_strip_${tab.tabIndex}")
            ) {
                Text(
                    text = footerText,
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontFamily = JetBrainsMonoFontFamily,
                        fontSize = 7.5.sp
                    ),
                    color = logColor,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }
        }
    }
}

@Composable
fun TabAllSuccessOverlay(
    tab: TabUiState,
    isCompact: Boolean,
    modifier: Modifier = Modifier
) {
    val total = tab.queueTotal.coerceAtLeast(tab.completedCount)
    Box(
        modifier = modifier
            .background(
                Brush.verticalGradient(
                    colors = listOf(
                        Color(0xF5071A14),
                        Color(0xF5050F0C)
                    )
                )
            )
            .border(
                width = if (isCompact) 1.dp else 1.5.dp,
                brush = Brush.linearGradient(listOf(StatusSuccess.copy(alpha = 0.9f), NeonCyan.copy(alpha = 0.75f))),
                shape = RoundedCornerShape(if (isCompact) 6.dp else 12.dp)
            )
            .padding(horizontal = if (isCompact) 6.dp else 20.dp, vertical = if (isCompact) 8.dp else 18.dp)
            .testTag("tab_all_success_overlay_${tab.tabIndex}"),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(if (isCompact) 6.dp else 12.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Icon(
                imageVector = Icons.Rounded.CheckCircle,
                contentDescription = "All Account Success",
                tint = StatusSuccess,
                modifier = Modifier.size(if (isCompact) 28.dp else 64.dp)
            )
            Text(
                text = "ALL ACCOUNT\nSUCCESS",
                style = MaterialTheme.typography.titleMedium.copy(
                    fontSize = if (isCompact) 11.sp else 26.sp,
                    fontWeight = FontWeight.ExtraBold,
                    lineHeight = if (isCompact) 13.5.sp else 30.sp,
                    letterSpacing = if (isCompact) 0.4.sp else 1.sp
                ),
                color = StatusSuccess,
                textAlign = TextAlign.Center
            )
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(StatusSuccess.copy(alpha = 0.16f))
                    .border(0.8.dp, StatusSuccess.copy(alpha = 0.55f), RoundedCornerShape(999.dp))
                    .padding(horizontal = if (isCompact) 7.dp else 14.dp, vertical = if (isCompact) 2.dp else 5.dp)
            ) {
                Text(
                    text = "${tab.completedCount}/$total Done",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontFamily = JetBrainsMonoFontFamily,
                        fontSize = if (isCompact) 8.5.sp else 13.sp,
                        fontWeight = FontWeight.Bold
                    ),
                    color = SoftWhite,
                    maxLines = 1
                )
            }
            if (!isCompact) {
                Text(
                    text = "Tap Wipe or Start to run a new batch on ${tab.label}",
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp),
                    color = MutedSlate,
                    textAlign = TextAlign.Center
                )
            }
        }
    }
}

@Composable
fun TabCooldownOverlay(
    tab: TabUiState,
    isCompact: Boolean,
    modifier: Modifier = Modifier
) {
    val progress = (tab.cooldownSecondsRemaining / 30f).coerceIn(0f, 1f)
    Box(
        modifier = modifier
            .background(
                Brush.verticalGradient(
                    colors = listOf(
                        Color(0xF50B101C),
                        Color(0xF5070A12)
                    )
                )
            )
            .border(
                width = if (isCompact) 1.dp else 1.5.dp,
                brush = Brush.linearGradient(listOf(StatusWarning.copy(alpha = 0.85f), NeonCyan.copy(alpha = 0.8f))),
                shape = RoundedCornerShape(if (isCompact) 6.dp else 12.dp)
            )
            .padding(horizontal = if (isCompact) 6.dp else 20.dp, vertical = if (isCompact) 6.dp else 16.dp)
            .testTag("tab_cooldown_overlay_${tab.tabIndex}"),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(if (isCompact) 4.dp else 10.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(if (isCompact) 3.dp else 6.dp),
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .background(StatusWarning.copy(alpha = 0.16f))
                    .border(0.8.dp, StatusWarning.copy(alpha = 0.6f), RoundedCornerShape(999.dp))
                    .padding(horizontal = if (isCompact) 6.dp else 12.dp, vertical = if (isCompact) 2.dp else 4.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.HourglassTop,
                    contentDescription = "Cooldown",
                    tint = StatusWarning,
                    modifier = Modifier.size(if (isCompact) 10.dp else 16.dp)
                )
                Text(
                    text = if (isCompact) "COOLDOWN" else "COOLDOWN • ${tab.cooldownReason.ifEmpty { "Wait" }}",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontSize = if (isCompact) 8.sp else 12.sp,
                        fontWeight = FontWeight.Bold
                    ),
                    color = StatusWarning,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Text(
                text = "${tab.cooldownSecondsRemaining}s",
                style = MaterialTheme.typography.headlineMedium.copy(
                    fontFamily = JetBrainsMonoFontFamily,
                    fontSize = if (isCompact) 26.sp else 54.sp,
                    fontWeight = FontWeight.ExtraBold
                ),
                color = NeonCyan,
                maxLines = 1
            )

            LinearProgressIndicator(
                progress = { progress },
                modifier = Modifier
                    .fillMaxWidth(if (isCompact) 0.9f else 0.72f)
                    .height(if (isCompact) 4.dp else 8.dp)
                    .clip(RoundedCornerShape(999.dp)),
                color = StatusWarning,
                trackColor = Color(0xFF1B2336)
            )

            if (tab.cooldownNextEmail.isNotEmpty()) {
                Text(
                    text = "Next: ${tab.cooldownNextEmail}",
                    style = MaterialTheme.typography.labelSmall.copy(
                        fontFamily = JetBrainsMonoFontFamily,
                        fontSize = if (isCompact) 8.sp else 12.sp
                    ),
                    color = SoftWhite.copy(alpha = 0.88f),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center
                )
            }
            if (!isCompact) {
                Text(
                    text = "Cookies wiped • Waiting 30s before retrying with new email",
                    style = MaterialTheme.typography.bodySmall.copy(fontSize = 11.sp),
                    color = MutedSlate,
                    textAlign = TextAlign.Center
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
    val shape = RoundedCornerShape(5.dp)
    Row(
        modifier = modifier
            .testTag(testTag)
            .clip(shape)
            .background(accent.copy(alpha = 0.14f))
            .border(0.7.dp, accent.copy(alpha = 0.45f), shape)
            .clickable(
                indication = ripple(color = accent),
                interactionSource = null,
                onClick = onClick
            )
            .padding(horizontal = if (showLabel) 4.dp else 1.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.Center
    ) {
        Icon(
            imageVector = icon,
            contentDescription = label,
            tint = accent,
            modifier = Modifier.size(if (showLabel) 12.dp else 11.dp)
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
