package com.example.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable

private val MetaAutoProColorScheme = darkColorScheme(
    primary = NeonCyan,
    onPrimary = DeepSpaceBg,
    secondary = NeonPurple,
    onSecondary = SoftWhite,
    tertiary = NeonBlue,
    background = DeepSpaceBg,
    onBackground = SoftWhite,
    surface = DeepSpaceSurface,
    onSurface = SoftWhite,
    surfaceVariant = GlassSurface,
    onSurfaceVariant = MutedSlate,
    outline = GlassBorderLight,
    error = StatusFailed,
    onError = SoftWhite
)

@Composable
fun MetaAutoProTheme(
    content: @Composable () -> Unit
) {
    MaterialTheme(
        colorScheme = MetaAutoProColorScheme,
        typography = AppTypography,
        content = content
    )
}
