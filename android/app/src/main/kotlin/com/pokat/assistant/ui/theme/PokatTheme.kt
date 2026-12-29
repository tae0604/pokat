package com.pokat.assistant.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import com.pokat.assistant.model.ThemeMode

val PokatBrand = Color(0xFF0077FF)
val PokatBrandSoft = Color(0xFF5BA4FF)

@Immutable
data class PokatColors(
    val isDark: Boolean,
    val bg: Color,
    val sidebar: Color,
    val surface: Color,
    val surfaceAlt: Color,
    val border: Color,
    val ink: Color,
    val inkSub: Color,
    val inkMuted: Color,
    val userBubble: Color,
    val mascotTop: Color,
    val mascotBottom: Color,
    val mascotStroke: Color,
    val mascotEye: Color,
    val danger: Color,
    val dangerBg: Color,
    val success: Color,
)

private val LightColors = PokatColors(
    isDark = false,
    bg = Color(0xFFFFFFFF),
    sidebar = Color(0xFFF9FAFB),
    surface = Color(0xFFFFFFFF),
    surfaceAlt = Color(0xFFF3F4F6),
    border = Color(0xFFE5E7EB),
    ink = Color(0xFF171717),
    inkSub = Color(0xFF52525B),
    inkMuted = Color(0xFF8E8E93),
    userBubble = Color(0xFFF4F4F5),
    mascotTop = Color(0xFFFFFFFF),
    mascotBottom = Color(0xFFF5F7FA),
    mascotStroke = Color(0x290F172A),
    mascotEye = Color(0xFF111827),
    danger = Color(0xFFDC2626),
    dangerBg = Color(0xFFFEF2F2),
    success = Color(0xFF10B981),
)

private val DarkColors = PokatColors(
    isDark = true,
    bg = Color(0xFF1F1F1F),
    sidebar = Color(0xFF171717),
    surface = Color(0xFF282828),
    surfaceAlt = Color(0xFF333333),
    border = Color(0xFF3D3D3D),
    ink = Color(0xFFF4F4F5),
    inkSub = Color(0xFFA1A1AA),
    inkMuted = Color(0xFF71717A),
    userBubble = Color(0xFF2F2F2F),
    mascotTop = Color(0xFFFFFFFF),
    mascotBottom = Color(0xFFF1F5F9),
    mascotStroke = Color(0x1FFFFFFF),
    mascotEye = Color(0xFF0F172A),
    danger = Color(0xFFF87171),
    dangerBg = Color(0xFF3B1919),
    success = Color(0xFF34D399),
)

val LocalPokatColors = staticCompositionLocalOf { LightColors }

@Composable
fun PokatTheme(
    themeMode: ThemeMode,
    content: @Composable () -> Unit,
) {
    val palette = if (themeMode == ThemeMode.DARK) DarkColors else LightColors
    val m3Scheme = if (themeMode == ThemeMode.DARK) {
        darkColorScheme(
            primary = PokatBrand,
            onPrimary = Color.White,
            background = palette.bg,
            onBackground = palette.ink,
            surface = palette.surface,
            onSurface = palette.ink,
            surfaceVariant = palette.surfaceAlt,
            onSurfaceVariant = palette.inkSub,
            outline = palette.border,
        )
    } else {
        lightColorScheme(
            primary = PokatBrand,
            onPrimary = Color.White,
            background = palette.bg,
            onBackground = palette.ink,
            surface = palette.surface,
            onSurface = palette.ink,
            surfaceVariant = palette.surfaceAlt,
            onSurfaceVariant = palette.inkSub,
            outline = palette.border,
        )
    }
    CompositionLocalProvider(LocalPokatColors provides palette) {
        MaterialTheme(
            colorScheme = m3Scheme,
            content = content,
        )
    }
}
