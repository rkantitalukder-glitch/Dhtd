package com.example.ui

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.ArrowDropDown
import androidx.compose.material.icons.rounded.CleaningServices
import androidx.compose.material.icons.rounded.Clear
import androidx.compose.material.icons.rounded.ContentPaste
import androidx.compose.material.icons.rounded.DeleteSweep
import androidx.compose.material.icons.rounded.Download
import androidx.compose.material.icons.rounded.GridView
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.RocketLaunch
import androidx.compose.material.icons.rounded.Stop
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.ExperimentalTextApi
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.example.model.MainUiState
import com.example.model.SUPPORTED_COUNTRIES
import com.example.model.TabRunStatus
import com.example.ui.theme.DeepSpaceSurface
import com.example.ui.theme.GlassBorderCyan
import com.example.ui.theme.GlassBorderLight
import com.example.ui.theme.GlassBorderPurple
import com.example.ui.theme.JetBrainsMonoFontFamily
import com.example.ui.theme.MutedSlate
import com.example.ui.theme.NeonBlue
import com.example.ui.theme.NeonCyan
import com.example.ui.theme.NeonPurple
import com.example.ui.theme.SoftWhite
import com.example.ui.theme.StatusFailed
import com.example.ui.theme.StatusSuccess
import com.example.ui.theme.StatusWarning

@Composable
fun TopControlSection(
    state: MainUiState,
    onToggleGridColumns: () -> Unit,
    onAddTab: () -> Unit,
    onToggleHidePanel: () -> Unit,
    onStartEmailChange: (String) -> Unit,
    onPasswordChange: (String) -> Unit,
    onSelectCountry: (String) -> Unit,
    onStartSingle: () -> Unit,
    onWipeAll: () -> Unit,
    onRunAll: () -> Unit,
    onStopAll: () -> Unit,
    onOpenVault: () -> Unit,
    onDownloadXlsx: () -> Unit,
    onDeleteVaultRequest: () -> Unit,
    modifier: Modifier = Modifier
) {
    val runningCount = state.tabs.count { it.status == TabRunStatus.RUNNING }
    val context = LocalContext.current

    Column(
        modifier = modifier
            .fillMaxWidth()
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp)
    ) {
        // Top Header Bar: META AUTO PRO gradient title + 6 Tabs / 3 Col / + Tab / Hide
        GlassCard(
            cornerRadius = 16.dp,
            borderBrush = Brush.horizontalGradient(listOf(GlassBorderCyan, GlassBorderPurple))
        ) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "META AUTO PRO",
                        style = MaterialTheme.typography.titleMedium.copy(
                            fontWeight = FontWeight.Bold,
                            fontSize = 15.sp,
                            brush = Brush.horizontalGradient(
                                listOf(NeonCyan, SoftWhite, NeonPurple)
                            )
                        ),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    Text(
                        text = if (runningCount > 0) "$runningCount active • Vault ${state.vaultRecords.size}" else "Isolated Engine • Vault ${state.vaultRecords.size}",
                        style = MaterialTheme.typography.labelSmall.copy(fontSize = 9.5.sp),
                        color = if (runningCount > 0) NeonCyan else MutedSlate,
                        maxLines = 1
                    )
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.horizontalScroll(rememberScrollState())
                ) {
                    GlassChipButton(
                        text = "${state.tabs.size} Tabs",
                        onClick = onOpenVault,
                        testTag = "tabs_count_chip",
                        accentColor = NeonCyan,
                        compact = true
                    )
                    GlassChipButton(
                        text = state.gridColumns.label,
                        onClick = onToggleGridColumns,
                        testTag = "grid_col_toggle_button",
                        icon = Icons.Rounded.GridView,
                        accentColor = NeonBlue,
                        compact = true
                    )
                    GlassChipButton(
                        text = "+ Tab",
                        onClick = onAddTab,
                        testTag = "add_tab_button",
                        accentColor = NeonPurple,
                        compact = true
                    )
                    GlassChipButton(
                        text = if (state.isControlPanelVisible) "Hide" else "Show",
                        onClick = onToggleHidePanel,
                        testTag = "toggle_panel_button",
                        accentColor = SoftWhite,
                        compact = true
                    )
                }
            }
        }

        // Collapsible Control Panel
        AnimatedVisibility(
            visible = state.isControlPanelVisible,
            enter = expandVertically() + fadeIn(),
            exit = shrinkVertically() + fadeOut()
        ) {
            GlassCard(cornerRadius = 18.dp) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    // Row 1: Start Email / Bulk Emails (full width) with Paste & Clear
                    GlassTextField(
                        label = "Start Email / Bulk",
                        value = state.startEmailInput,
                        onValueChange = onStartEmailChange,
                        placeholder = "user@mailto.plus (one per line)",
                        singleLine = false,
                        maxLines = 3,
                        testTag = "start_email_input",
                        headerTrailing = {
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically
                            ) {
                                GlassChipButton(
                                    text = "Paste",
                                    onClick = {
                                        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                        val clipText = clipboard?.primaryClip
                                            ?.takeIf { it.itemCount > 0 }
                                            ?.getItemAt(0)
                                            ?.coerceToText(context)
                                            ?.toString()
                                            ?.trim()
                                            .orEmpty()
                                        if (clipText.isNotEmpty()) {
                                            val updated = if (state.startEmailInput.isBlank()) {
                                                clipText
                                            } else {
                                                "${state.startEmailInput.trimEnd()}\n$clipText"
                                            }
                                            onStartEmailChange(updated)
                                        }
                                    },
                                    testTag = "paste_emails_button",
                                    icon = Icons.Rounded.ContentPaste,
                                    accentColor = NeonCyan,
                                    compact = true
                                )
                                GlassChipButton(
                                    text = "Clear",
                                    onClick = { onStartEmailChange("") },
                                    testTag = "clear_emails_button",
                                    icon = Icons.Rounded.Clear,
                                    accentColor = StatusFailed,
                                    enabled = state.startEmailInput.isNotEmpty(),
                                    compact = true
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth()
                    )

                    // Row 2: Country Selector + Password
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalAlignment = Alignment.Bottom
                    ) {
                        CountrySelectorField(
                            selectedLabel = state.selectedCountry.displayLabel,
                            onSelectCountry = onSelectCountry,
                            modifier = Modifier.weight(1f)
                        )
                        GlassPasswordField(
                            label = "Password",
                            value = state.passwordInput,
                            onValueChange = onPasswordChange,
                            testTag = "password_input",
                            modifier = Modifier.weight(1f)
                        )
                    }

                    // Row 3: Start / Wipe / Run All (+ Stop All when active)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Neon3DButton(
                            text = "Start",
                            onClick = onStartSingle,
                            testTag = "start_button",
                            icon = Icons.Rounded.PlayArrow,
                            gradientColors = listOf(Color(0xFF00C896), NeonCyan),
                            glowColor = Color(0xFF00C896),
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier.weight(1f)
                        )
                        Neon3DButton(
                            text = "Wipe",
                            onClick = onWipeAll,
                            testTag = "wipe_all_button",
                            icon = Icons.Rounded.CleaningServices,
                            gradientColors = listOf(Color(0xFFF59E0B), Color(0xFFEA580C)),
                            glowColor = StatusWarning,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                            modifier = Modifier.weight(0.9f)
                        )
                        if (runningCount > 0) {
                            Neon3DButton(
                                text = "Stop All",
                                onClick = onStopAll,
                                testTag = "stop_all_button",
                                icon = Icons.Rounded.Stop,
                                gradientColors = listOf(Color(0xFFEF4444), Color(0xFFB91C1C)),
                                glowColor = StatusFailed,
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                                modifier = Modifier.weight(1.1f)
                            )
                        } else {
                            Neon3DButton(
                                text = "Run All",
                                onClick = onRunAll,
                                testTag = "run_all_button",
                                icon = Icons.Rounded.RocketLaunch,
                                gradientColors = listOf(NeonCyan, NeonPurple),
                                glowColor = NeonPurple,
                                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 6.dp),
                                modifier = Modifier.weight(1.1f)
                            )
                        }
                    }

                    // Row 4: Vault, Download XLSX, Delete Vault
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        GlassChipButton(
                            text = "Vault (${state.vaultRecords.size})",
                            onClick = onOpenVault,
                            testTag = "open_vault_button",
                            accentColor = NeonCyan,
                            modifier = Modifier.weight(0.85f)
                        )
                        GlassChipButton(
                            text = if (state.isExportingXlsx) "Exporting..." else "Download XLSX",
                            onClick = onDownloadXlsx,
                            testTag = "download_xlsx_button",
                            icon = Icons.Rounded.Download,
                            accentColor = StatusSuccess,
                            enabled = !state.isExportingXlsx && state.vaultRecords.isNotEmpty(),
                            modifier = Modifier.weight(1.25f)
                        )
                        GlassChipButton(
                            text = "Delete Vault",
                            onClick = onDeleteVaultRequest,
                            testTag = "delete_vault_button",
                            icon = Icons.Rounded.DeleteSweep,
                            accentColor = StatusFailed,
                            enabled = state.vaultRecords.isNotEmpty(),
                            modifier = Modifier.weight(1f)
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun GlassTextField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    singleLine: Boolean,
    testTag: String,
    modifier: Modifier = Modifier,
    maxLines: Int = 1,
    headerTrailing: (@Composable () -> Unit)? = null
) {
    Column(modifier = modifier) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(start = 2.dp, bottom = 3.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = label,
                style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
                color = MutedSlate
            )
            headerTrailing?.invoke()
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .defaultMinSize(minHeight = if (singleLine) 38.dp else 44.dp)
                .clip(RoundedCornerShape(11.dp))
                .background(Color(0xFF0C101B).copy(alpha = 0.85f))
                .border(1.dp, GlassBorderLight, RoundedCornerShape(11.dp))
                .padding(horizontal = 10.dp, vertical = 7.dp),
            contentAlignment = if (singleLine) Alignment.CenterStart else Alignment.TopStart
        ) {
            if (value.isEmpty()) {
                Text(
                    text = placeholder,
                    style = MaterialTheme.typography.bodySmall.copy(
                        fontFamily = JetBrainsMonoFontFamily,
                        fontSize = 10.5.sp
                    ),
                    color = MutedSlate.copy(alpha = 0.65f),
                    maxLines = if (singleLine) 1 else 2,
                    overflow = TextOverflow.Ellipsis
                )
            }
            BasicTextField(
                value = value,
                onValueChange = onValueChange,
                singleLine = singleLine,
                maxLines = maxLines,
                textStyle = TextStyle(
                    fontFamily = JetBrainsMonoFontFamily,
                    fontSize = 11.5.sp,
                    color = SoftWhite
                ),
                cursorBrush = SolidColor(NeonCyan),
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag(testTag)
            )
        }
    }
}

@Composable
private fun GlassPasswordField(
    label: String,
    value: String,
    onValueChange: (String) -> Unit,
    testTag: String,
    modifier: Modifier = Modifier
) {
    var visible by remember { mutableStateOf(false) }

    Column(modifier = modifier) {
        Text(
            text = label,
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
            color = MutedSlate,
            modifier = Modifier.padding(start = 2.dp, bottom = 3.dp)
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(38.dp)
                .clip(RoundedCornerShape(11.dp))
                .background(Color(0xFF0C101B).copy(alpha = 0.85f))
                .border(1.dp, GlassBorderLight, RoundedCornerShape(11.dp))
                .padding(start = 10.dp, end = 2.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(modifier = Modifier.weight(1f), contentAlignment = Alignment.CenterStart) {
                if (value.isEmpty()) {
                    Text(
                        text = "Account password",
                        style = MaterialTheme.typography.bodySmall.copy(fontSize = 10.5.sp),
                        color = MutedSlate.copy(alpha = 0.65f),
                        maxLines = 1
                    )
                }
                BasicTextField(
                    value = value,
                    onValueChange = onValueChange,
                    singleLine = true,
                    visualTransformation = if (visible) VisualTransformation.None else PasswordVisualTransformation(),
                    textStyle = TextStyle(
                        fontFamily = JetBrainsMonoFontFamily,
                        fontSize = 11.5.sp,
                        color = SoftWhite
                    ),
                    cursorBrush = SolidColor(NeonCyan),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag(testTag)
                )
            }
            IconButton(onClick = { visible = !visible }) {
                Icon(
                    imageVector = if (visible) Icons.Rounded.VisibilityOff else Icons.Rounded.Visibility,
                    contentDescription = if (visible) "Hide password" else "Show password",
                    tint = MutedSlate,
                    modifier = Modifier.size(16.dp)
                )
            }
        }
    }
}

@Composable
private fun CountrySelectorField(
    selectedLabel: String,
    onSelectCountry: (String) -> Unit,
    modifier: Modifier = Modifier
) {
    var expanded by remember { mutableStateOf(false) }

    Column(modifier = modifier) {
        Text(
            text = "Country",
            style = MaterialTheme.typography.labelSmall.copy(fontSize = 10.sp),
            color = MutedSlate,
            modifier = Modifier.padding(start = 2.dp, bottom = 3.dp)
        )
        Box {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .minimumInteractiveComponentSize()
                    .height(38.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(Color(0xFF0C101B).copy(alpha = 0.85f))
                    .border(1.dp, NeonCyan.copy(alpha = 0.35f), RoundedCornerShape(11.dp))
                    .clickable { expanded = true }
                    .padding(horizontal = 10.dp)
                    .testTag("country_selector"),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = selectedLabel,
                    style = MaterialTheme.typography.bodySmall.copy(
                        fontWeight = FontWeight.SemiBold,
                        fontSize = 11.sp
                    ),
                    color = SoftWhite,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                Icon(
                    imageVector = Icons.Rounded.ArrowDropDown,
                    contentDescription = "Select country",
                    tint = NeonCyan,
                    modifier = Modifier.size(18.dp)
                )
            }

            DropdownMenu(
                expanded = expanded,
                onDismissRequest = { expanded = false },
                modifier = Modifier.background(DeepSpaceSurface)
            ) {
                SUPPORTED_COUNTRIES.forEach { country ->
                    DropdownMenuItem(
                        text = {
                            Text(
                                text = country.displayLabel,
                                style = MaterialTheme.typography.bodySmall,
                                color = SoftWhite
                            )
                        },
                        onClick = {
                            onSelectCountry(country.code)
                            expanded = false
                        }
                    )
                }
            }
        }
    }
}
