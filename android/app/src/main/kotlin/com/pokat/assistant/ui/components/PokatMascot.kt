package com.pokat.assistant.ui.components

import androidx.compose.animation.core.EaseInOut
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.keyframes
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.withTransform
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pokat.assistant.R
import com.pokat.assistant.model.MascotMood
import com.pokat.assistant.model.formatModelDisplayName
import com.pokat.assistant.model.normalizeModelId
import com.pokat.assistant.ui.theme.LocalPokatColors
import kotlinx.coroutines.delay

private const val MASCOT_BODY_SVG =
    "M61.4573 5.96501C89.9798 3.19681 110.002 21.8188 115.811 45.3456C124.056 51.5963 130.199 60.4012 129.357 69.8842C129.097 79.3105 121.455 85.34 113.492 81.9998C109.779 98.2247 98.4597 108.725 84.9022 108.278C78.4428 108.318 75.2494 105.69 71.1749 106.085C67.1003 106.481 64.472 109.674 58.1256 110.877C44.9069 113.923 31.7789 105.796 25.0146 90.5874C17.8429 95.3965 9.18534 90.949 7.11704 81.7487C4.46682 72.6048 8.80137 62.7828 15.6905 55.0633C16.8667 30.8584 32.9346 8.73341 61.4573 5.96501Z"

private const val MASCOT_EYE_L_SVG =
    "M53.2357 51.4191C51.4677 51.5907 50.1733 53.1627 50.3447 54.9307L51.2486 64.2443C51.4203 66.0125 52.993 67.3069 54.7612 67.1353C56.5292 66.9636 57.8238 65.3909 57.6521 63.6228L56.7482 54.3091C56.5763 52.5413 55.0037 51.2476 53.2357 51.4191Z"

private const val MASCOT_EYE_R_SVG =
    "M78.2656 48.9897C76.4978 49.1616 75.2041 50.7333 75.3755 52.5012L76.2795 61.8148C76.4511 63.5828 78.023 64.8773 79.791 64.7059C81.5591 64.5343 82.8536 62.9616 82.682 61.1934L81.778 51.8798C81.6062 50.1118 80.0336 48.8181 78.2656 48.9897Z"

private val WORDMARK_SVGS = listOf(
    "M53.9368 28.5981C53.9368 32.6079 53.012 36.3907 51.1623 39.9466C49.3126 43.5024 46.3531 46.4152 42.2838 48.6849C38.2145 50.879 32.9984 51.976 26.6355 51.976H12.6518V83.9786H0V5.1068H26.6355C32.5545 5.1068 37.5486 6.16599 41.6179 8.28437C45.7612 10.3271 48.8317 13.1264 50.8294 16.6822C52.901 20.2381 53.9368 24.2101 53.9368 28.5981ZM26.6355 41.4219C31.4447 41.4219 35.033 40.3249 37.4006 38.1308C39.7682 35.8611 40.952 32.6836 40.952 28.5981C40.952 19.9733 36.1799 15.6609 26.6355 15.6609H12.6518V41.4219H26.6355Z",
    "M84.7592 85C78.9882 85 73.7721 83.676 69.1109 81.028C64.4497 78.3044 60.7873 74.5216 58.1238 69.6796C55.4602 64.7619 54.1284 59.0877 54.1284 52.6569C54.1284 46.3017 55.4972 40.6653 58.2347 35.7477C60.9723 30.83 64.7086 27.0472 69.4438 24.3992C74.179 21.7512 79.4691 20.4272 85.3141 20.4272C91.1591 20.4272 96.4492 21.7512 101.184 24.3992C105.92 27.0472 109.656 30.83 112.394 35.7477C115.131 40.6653 116.5 46.3017 116.5 52.6569C116.5 59.012 115.094 64.6484 112.283 69.5661C109.471 74.4838 105.624 78.3044 100.741 81.028C95.9313 83.676 90.6042 85 84.7592 85ZM84.7592 73.765C88.0147 73.765 91.0482 72.9706 93.8597 71.3818C96.7452 69.7931 99.0758 67.4099 100.852 64.2323C102.627 61.0547 103.515 57.1963 103.515 52.6569C103.515 48.1175 102.664 44.2968 100.962 41.1949C99.2608 38.0174 97.0042 35.6342 94.1926 34.0454C91.3811 32.4566 88.3476 31.6622 85.0922 31.6622C81.8367 31.6622 78.8032 32.4566 75.9917 34.0454C73.2542 35.6342 71.0716 38.0174 69.4438 41.1949C67.8161 44.2968 67.0023 48.1175 67.0023 52.6569C67.0023 59.3903 68.667 64.6106 71.9964 68.3178C75.3998 71.9493 79.6541 73.765 84.7592 73.765Z",
    "M145.432 52.7704L173.621 83.9786H156.53L133.89 57.0828V83.9786H121.238V0H133.89V48.7984L156.086 21.4486H173.621L145.432 52.7704Z",
    "M170.704 52.4299C170.704 46.1504 171.962 40.5897 174.477 35.7477C177.067 30.9057 180.544 27.1607 184.909 24.5127C189.349 21.7891 194.232 20.4272 199.559 20.4272C204.368 20.4272 208.548 21.4108 212.1 23.3778C215.725 25.2692 218.611 27.6524 220.756 30.5274V21.4486H233.519V83.9786H220.756V74.6729C218.611 77.6235 215.688 80.0823 211.989 82.0494C208.289 84.0165 204.072 85 199.337 85C194.084 85 189.275 83.6382 184.909 80.9146C180.544 78.1153 177.067 74.2568 174.477 69.3391C171.962 64.3458 170.704 58.7094 170.704 52.4299ZM220.756 52.6569C220.756 48.3445 219.868 44.5995 218.093 41.4219C216.391 38.2443 214.134 35.8233 211.323 34.1589C208.511 32.4944 205.478 31.6622 202.222 31.6622C198.967 31.6622 195.933 32.4944 193.122 34.1589C190.31 35.7477 188.017 38.1308 186.241 41.3084C184.539 44.4103 183.689 48.1175 183.689 52.4299C183.689 56.7423 184.539 60.5251 186.241 63.7784C188.017 67.0316 190.31 69.5283 193.122 71.2684C196.007 72.9328 199.041 73.765 202.222 73.765C205.478 73.765 208.511 72.9328 211.323 71.2684C214.134 69.6039 216.391 67.1829 218.093 64.0053C219.868 60.7521 220.756 56.9693 220.756 52.6569Z",
    "M257.129 32.0027V66.6155C257.129 68.9608 257.646 70.6631 258.682 71.7223C259.792 72.7058 261.642 73.1976 264.231 73.1976H272V83.9786H262.012C256.315 83.9786 251.949 82.6168 248.916 79.8932C245.882 77.1696 244.366 72.7437 244.366 66.6155V32.0027H237.152V21.4486H244.366V5.9012H257.129V21.4486H272V32.0027H257.129Z",
)

private fun parseSvgPath(data: String) = PathParser().parsePathString(data).toPath()

private val bodyPath by lazy { parseSvgPath(MASCOT_BODY_SVG) }
private val eyeLPath by lazy { parseSvgPath(MASCOT_EYE_L_SVG) }
private val eyeRPath by lazy { parseSvgPath(MASCOT_EYE_R_SVG) }
private val wordmarkPaths by lazy { WORDMARK_SVGS.map { parseSvgPath(it) } }
private val cutoutMascotPath by lazy {
    parseSvgPath("$MASCOT_BODY_SVG $MASCOT_EYE_L_SVG $MASCOT_EYE_R_SVG").apply {
        fillType = PathFillType.EvenOdd
    }
}

@Composable
fun PokatMascot(
    size: Dp = 28.dp,
    mood: MascotMood = MascotMood.IDLE,
    floating: Boolean = false,
    animateIdle: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val colors = LocalPokatColors.current
    val prevMood = remember { mutableStateOf(mood) }
    var bounceDone by remember { mutableStateOf(false) }

    LaunchedEffect(mood) {
        val prev = prevMood.value
        prevMood.value = mood
        val wasActive = prev in setOf(
            MascotMood.THINKING,
            MascotMood.WORKING,
            MascotMood.STREAMING,
            MascotMood.APPROVAL,
        )
        if (wasActive && mood == MascotMood.IDLE) {
            bounceDone = true
            delay(650)
            bounceDone = false
        }
    }

    val effective = if (bounceDone && mood == MascotMood.IDLE) MascotMood.DONE else mood
    val transition = rememberInfiniteTransition(label = "mascot")

    val t by when (effective) {
        MascotMood.THINKING -> transition.animateFloat(
            0f, 1f, infiniteRepeatable(tween(2200, easing = EaseInOut), RepeatMode.Restart), label = "think"
        )
        MascotMood.WORKING -> transition.animateFloat(
            0f, 1f, infiniteRepeatable(tween(950, easing = EaseInOut), RepeatMode.Restart), label = "work"
        )
        MascotMood.STREAMING -> transition.animateFloat(
            0f, 1f, infiniteRepeatable(tween(1250, easing = EaseInOut), RepeatMode.Reverse), label = "stream"
        )
        MascotMood.APPROVAL -> transition.animateFloat(
            0f, 1f, infiniteRepeatable(tween(1700, easing = EaseInOut), RepeatMode.Reverse), label = "approval"
        )
        else -> transition.animateFloat(
            0f, 1f, infiniteRepeatable(tween(4200, easing = EaseInOut), RepeatMode.Restart), label = "idle"
        )
    }

    val blinkScaleY by transition.animateFloat(
        initialValue = 1f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(
            animation = keyframes {
                durationMillis = 4800
                1f at 0
                1f at 4300
                0.12f at 4460
                1f at 4620
                1f at 4800
            },
            repeatMode = RepeatMode.Restart,
        ),
        label = "blink",
    )

    val heightDp = size * (116f / 133f)

    Canvas(modifier = modifier.size(width = size, height = heightDp)) {
        val sx = this.size.width / 133f
        val sy = this.size.height / 116f

        var bodyTx = 0f
        var bodyTy = 0f
        var bodyRot = 0f
        var bodySx = 1f
        var bodySy = 1f
        var eyeTx = 0f
        var eyeTy = 0f
        var eyeSy = 1f

        when (effective) {
            MascotMood.THINKING -> {
                val wave = kotlin.math.sin(t * Math.PI * 2).toFloat()
                bodyTy = -2.2f * kotlin.math.abs(wave)
                bodyRot = 4.2f * wave
                eyeTx = 3.2f * wave
                eyeTy = -3.0f
            }
            MascotMood.WORKING -> {
                val wave = kotlin.math.sin(t * Math.PI * 2).toFloat()
                bodyTy = -3.4f * kotlin.math.abs(wave)
                bodySx = 1f - 0.03f * kotlin.math.abs(wave)
                bodySy = 1f + 0.04f * kotlin.math.abs(wave)
                eyeTx = 2.6f * wave
            }
            MascotMood.STREAMING -> {
                bodyRot = -2.2f + 4.4f * t
                bodyTy = -1.4f * t
                eyeTy = -1.0f * t
            }
            MascotMood.APPROVAL -> {
                bodyRot = 1.5f + 2f * t
                bodyTy = -2.0f * t
                eyeSy = blinkScaleY * 1.07f
            }
            MascotMood.DONE -> {
                bodyTy = -4.2f
                eyeSy = 0.35f
            }
            MascotMood.ERROR -> {
                bodyRot = -2f
                eyeTy = 2.2f
                eyeSy = 0.84f
            }
            MascotMood.IDLE -> {
                if (floating) {
                    bodyTy = -2.8f * kotlin.math.sin(t * Math.PI * 2).toFloat()
                    eyeSy = blinkScaleY
                } else if (animateIdle) {
                    eyeSy = blinkScaleY
                }
            }
        }

        withTransform({
            scale(sx, sy, pivot = Offset.Zero)
            translate(left = bodyTx, top = bodyTy)
            rotate(degrees = bodyRot, pivot = Offset(66.5f, 60f))
            scale(scaleX = bodySx, scaleY = bodySy, pivot = Offset(66.5f, 60f))
        }) {
            // Whisper-light single shadow behind pure white silhouette
            withTransform({ translate(left = 0f, top = 2.2f) }) {
                drawPath(
                    path = bodyPath,
                    color = if (colors.isDark) Color(0x28000000) else Color(0x140F172A),
                )
            }
            drawPath(
                path = bodyPath,
                brush = Brush.verticalGradient(
                    0f to colors.mascotTop,
                    0.68f to colors.mascotTop,
                    1f to colors.mascotBottom,
                ),
            )
            drawPath(
                path = bodyPath,
                color = colors.mascotStroke,
                style = Stroke(width = 1f / sx.coerceAtLeast(0.1f), join = StrokeJoin.Round, cap = StrokeCap.Round),
            )
            withTransform({
                translate(left = eyeTx, top = eyeTy)
                scale(scaleX = 1f, scaleY = eyeSy, pivot = Offset(66f, 58f))
            }) {
                drawPath(path = eyeLPath, color = colors.mascotEye)
                drawPath(path = eyeRPath, color = colors.mascotEye)
            }
        }
    }
}

@Composable
fun PokatHomeLogo(
    height: Dp = 44.dp,
    modifier: Modifier = Modifier,
) {
    val transition = rememberInfiniteTransition(label = "homeLogo")
    val floatY by transition.animateFloat(
        initialValue = 0f,
        targetValue = -4.5f,
        animationSpec = infiniteRepeatable(tween(2100, easing = EaseInOut), RepeatMode.Reverse),
        label = "floatY",
    )
    val widthDp = height * (418f / 116f)

    Canvas(modifier = modifier.size(width = widthDp, height = height)) {
        val sx = size.width / 418f
        val sy = size.height / 116f
        withTransform({ scale(sx, sy, pivot = Offset.Zero) }) {
            withTransform({ translate(left = 0f, top = floatY) }) {
                drawPath(path = cutoutMascotPath, color = Color.White)
            }
            withTransform({ translate(left = 146f, top = 15.5f) }) {
                for (p in wordmarkPaths) {
                    drawPath(path = p, color = Color.White)
                }
            }
        }
    }
}

@Composable
fun PokatSidebarLogo(
    height: Dp = 20.dp,
    tint: Color = LocalPokatColors.current.ink,
    modifier: Modifier = Modifier,
) {
    val widthDp = height * (418f / 116f)
    Canvas(modifier = modifier.size(width = widthDp, height = height)) {
        val sx = size.width / 418f
        val sy = size.height / 116f
        withTransform({ scale(sx, sy, pivot = Offset.Zero) }) {
            drawPath(path = cutoutMascotPath, color = tint)
            withTransform({ translate(left = 146f, top = 15.5f) }) {
                for (p in wordmarkPaths) {
                    drawPath(path = p, color = tint)
                }
            }
        }
    }
}

@Composable
fun PokatWordmark(
    height: Dp = 24.dp,
    tint: Color = LocalPokatColors.current.ink,
    modifier: Modifier = Modifier,
) {
    val widthDp = height * (272f / 85f)
    Canvas(modifier = modifier.size(width = widthDp, height = height)) {
        val sx = size.width / 272f
        val sy = size.height / 85f
        withTransform({ scale(sx, sy, pivot = Offset.Zero) }) {
            for (p in wordmarkPaths) {
                drawPath(path = p, color = tint)
            }
        }
    }
}

@Composable
fun PokatHomeGlow(modifier: Modifier = Modifier) {
    val colors = LocalPokatColors.current
    Canvas(modifier = modifier) {
        val w = size.width
        val h = size.height
        val alphaScale = if (colors.isDark) 0.34f else 0.72f
        // Smooth radial-elliptical glow rising gently from the lower center
        drawRect(
            brush = Brush.radialGradient(
                0.0f to Color(0xFF0077FF).copy(alpha = alphaScale),
                0.42f to Color(0xFF1D86FF).copy(alpha = alphaScale * 0.85f),
                0.72f to Color(0xFF6EB4FF).copy(alpha = alphaScale * 0.42f),
                1.0f to Color.Transparent,
                center = Offset(w * 0.5f, h * 0.96f),
                radius = maxOf(w, h) * 0.82f,
            )
        )
    }
}

@Composable
fun PebbleModelWordmark(
    modelId: String,
    height: Dp = 14.dp,
    fallbackFontSize: TextUnit = 13.sp,
    fallbackColor: Color = LocalPokatColors.current.ink,
    modifier: Modifier = Modifier,
) {
    val isDark = LocalPokatColors.current.isDark
    val norm = normalizeModelId(modelId)
    val resId = when (norm) {
        "pebble-lite" -> if (isDark) R.drawable.pebble_lite_dark else R.drawable.pebble_lite_light
        "pebble-pro" -> if (isDark) R.drawable.pebble_pro_dark else R.drawable.pebble_pro_light
        "pebble-ultra" -> if (isDark) R.drawable.pebble_ultra_dark else R.drawable.pebble_ultra_light
        else -> null
    }
    if (resId != null) {
        val ratio = if (norm == "pebble-ultra") 1437f / 166f else 1275f / 166f
        Image(
            painter = painterResource(id = resId),
            contentDescription = formatModelDisplayName(modelId),
            contentScale = ContentScale.Fit,
            modifier = modifier
                .height(height)
                .width(height * ratio),
        )
    } else {
        Text(
            text = formatModelDisplayName(modelId),
            fontSize = fallbackFontSize,
            fontWeight = FontWeight.SemiBold,
            color = fallbackColor,
            maxLines = 1,
            modifier = modifier,
        )
    }
}
