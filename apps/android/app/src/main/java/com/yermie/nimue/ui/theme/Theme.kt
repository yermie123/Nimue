package com.yermie.nimue.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

private val NimueColors = darkColorScheme(
    primary = Color(0xFF8B9DFF),
    onPrimary = Color(0xFFFFFFFF),
    primaryContainer = Color(0xFF2A3260),
    onPrimaryContainer = Color(0xFFE0E5FF),
    secondary = Color(0xFFC3A6FF),
    onSecondary = Color(0xFF1B1030),
    secondaryContainer = Color(0xFF342B57),
    onSecondaryContainer = Color(0xFFF0E8FF),
    tertiary = Color(0xFF7FE0B4),
    onTertiary = Color(0xFF0B2A20),
    tertiaryContainer = Color(0xFF1C4A40),
    onTertiaryContainer = Color(0xFFDFFFF0),
    background = Color(0xFF0D0F1C),
    onBackground = Color(0xFFEEF1FF),
    surface = Color(0xFF14172A),
    onSurface = Color(0xFFEEF1FF),
    surfaceVariant = Color(0xFF1C213B),
    onSurfaceVariant = Color(0xFF9AA3C7),
    outline = Color(0xFF3A4168),
    error = Color(0xFFF0788F),
    onError = Color(0xFF2A0A12),
)

@Composable
fun NimueTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = NimueColors,
        content = content,
    )
}
