package com.pokat.assistant.ui.screens

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pokat.assistant.model.ApprovalMode
import com.pokat.assistant.model.DeviceProfile
import com.pokat.assistant.model.MascotMood
import com.pokat.assistant.model.ON_DEVICE_MODELS
import com.pokat.assistant.model.OllamaStatus
import com.pokat.assistant.model.OnDeviceDownloadState
import com.pokat.assistant.model.PEBBLE_PRESETS
import com.pokat.assistant.model.PokatSettings
import com.pokat.assistant.model.ProviderConfig
import com.pokat.assistant.model.ProviderId
import com.pokat.assistant.model.canRunComfortably
import com.pokat.assistant.model.normalizeModelId
import com.pokat.assistant.model.recommendOnDeviceModel
import com.pokat.assistant.ui.components.PebbleModelWordmark
import com.pokat.assistant.ui.components.PokatHomeGlow
import com.pokat.assistant.ui.components.PokatIcons
import com.pokat.assistant.ui.components.PokatMascot
import com.pokat.assistant.ui.components.PokatSidebarLogo
import com.pokat.assistant.ui.components.PokatWordmark
import com.pokat.assistant.ui.theme.LocalPokatColors
import com.pokat.assistant.ui.theme.PokatBrand

@Composable
fun FirstRunSetupScreen(
    settings: PokatSettings,
    device: DeviceProfile?,
    ollamaStatus: OllamaStatus,
    downloadState: OnDeviceDownloadState,
    installedModelIds: Set<String>,
    accessibilityEnabled: Boolean,
    onRefreshOllama: (String?) -> Unit,
    onDownloadOnDeviceModel: (String) -> Unit,
    onCancelDownload: () -> Unit,
    onToggleTheme: () -> Unit,
    onComplete: (PokatSettings) -> Unit,
) {
    val colors = LocalPokatColors.current
    val context = LocalContext.current
    val totalRamGb = device?.totalRamGb ?: 4.0
    val is64Bit = device?.is64Bit ?: true
    val recommendedOnDevice = remember(totalRamGb, is64Bit) { recommendOnDeviceModel(totalRamGb, is64Bit) }

    var step by remember { mutableIntStateOf(0) }
    var tab by remember { mutableIntStateOf(0) } // 0 = On-device AI (offline), 1 = PC Ollama / Cloud
    var selectedProvider by remember { mutableStateOf(settings.provider) }
    var selectedOnDeviceModel by remember {
        mutableStateOf(
            settings.providers[ProviderId.ON_DEVICE]?.model?.takeIf { it.isNotBlank() }
                ?: recommendedOnDevice.id
        )
    }
    var selectedOllamaModel by remember {
        mutableStateOf(settings.providers[ProviderId.OLLAMA]?.model ?: "pebble-pro")
    }
    var ollamaUrl by remember {
        mutableStateOf(settings.providers[ProviderId.OLLAMA]?.baseUrl ?: ProviderId.OLLAMA.defaultBaseUrl)
    }
    var geminiKey by remember {
        mutableStateOf(settings.providers[ProviderId.GEMINI]?.apiKey ?: "")
    }
    var openaiKey by remember {
        mutableStateOf(settings.providers[ProviderId.OPENAI]?.apiKey ?: "")
    }
    var openaiUrl by remember {
        mutableStateOf(settings.providers[ProviderId.OPENAI]?.baseUrl ?: ProviderId.OPENAI.defaultBaseUrl)
    }
    var openaiModel by remember {
        mutableStateOf(settings.providers[ProviderId.OPENAI]?.model ?: ProviderId.OPENAI.defaultModel)
    }
    var approvalMode by remember { mutableStateOf(settings.approvalMode) }

    fun buildFinalSettings(): PokatSettings {
        val map = settings.providers.toMutableMap()
        map[ProviderId.ON_DEVICE] = ProviderConfig(
            model = selectedOnDeviceModel.ifBlank { recommendedOnDevice.id },
        )
        map[ProviderId.OLLAMA] = ProviderConfig(
            baseUrl = ollamaUrl.trim().ifBlank { ProviderId.OLLAMA.defaultBaseUrl },
            model = selectedOllamaModel.ifBlank { "pebble-pro" },
        )
        map[ProviderId.GEMINI] = ProviderConfig(
            apiKey = geminiKey.trim(),
            baseUrl = ProviderId.GEMINI.defaultBaseUrl,
            model = ProviderId.GEMINI.defaultModel,
        )
        map[ProviderId.OPENAI] = ProviderConfig(
            apiKey = openaiKey.trim(),
            baseUrl = openaiUrl.trim().ifBlank { ProviderId.OPENAI.defaultBaseUrl },
            model = openaiModel.trim().ifBlank { ProviderId.OPENAI.defaultModel },
        )
        return settings.copy(
            provider = selectedProvider,
            providers = map,
            approvalMode = approvalMode,
        )
    }

    if (step == 0) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.bg),
        ) {
            PokatHomeGlow(modifier = Modifier.fillMaxSize())

            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .statusBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.End,
            ) {
                Surface(
                    shape = RoundedCornerShape(999.dp),
                    color = if (colors.isDark) Color(0x33FFFFFF) else Color(0x14000000),
                    modifier = Modifier.clickable { onToggleTheme() },
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        Icon(
                            imageVector = if (colors.isDark) PokatIcons.Sun else PokatIcons.Moon,
                            contentDescription = null,
                            tint = colors.ink,
                            modifier = Modifier.size(14.dp),
                        )
                        Text(
                            text = if (colors.isDark) "라이트" else "다크",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.Medium,
                            color = colors.ink,
                        )
                    }
                }
            }

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 28.dp)
                    .navigationBarsPadding(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
            ) {
                PokatMascot(size = 76.dp, mood = MascotMood.IDLE, floating = true)
                Spacer(Modifier.height(18.dp))
                PokatWordmark(height = 28.dp, tint = colors.ink)
                Spacer(Modifier.height(18.dp))
                Text(
                    text = "Pokat에 오신 것을 환영합니다",
                    fontSize = 23.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.ink,
                    textAlign = TextAlign.Center,
                )
                Spacer(Modifier.height(10.dp))
                Text(
                    text = "내 휴대폰에서 바로 사용하는\nAI 모바일 비서 Pokat을 준비합니다.",
                    fontSize = 14.sp,
                    color = if (colors.isDark) colors.inkSub else Color(0xFF1F2937),
                    textAlign = TextAlign.Center,
                    lineHeight = 21.sp,
                )
                Spacer(Modifier.height(32.dp))
                Button(
                    onClick = { step = 1 },
                    shape = RoundedCornerShape(999.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = PokatBrand, contentColor = Color.White),
                    modifier = Modifier
                        .fillMaxWidth(0.76f)
                        .height(48.dp),
                ) {
                    Text("시작하기", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                }
                Spacer(Modifier.height(8.dp))
                TextButton(onClick = { onComplete(buildFinalSettings()) }) {
                    Text(
                        "기본 설정으로 바로 시작",
                        fontSize = 13.sp,
                        color = if (colors.isDark) colors.inkSub else Color(0xFF1F2937),
                    )
                }
            }
        }
        return
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        // Header bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                IconButton(onClick = { step -= 1 }, modifier = Modifier.size(34.dp)) {
                    Icon(PokatIcons.Back, contentDescription = "이전", tint = colors.ink, modifier = Modifier.size(19.dp))
                }
                PokatSidebarLogo(height = 17.dp, tint = colors.ink)
            }
            Text(
                text = "$step / 2",
                fontSize = 12.sp,
                color = colors.inkMuted,
                fontWeight = FontWeight.Medium,
            )
        }

        Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp),
        ) {
            if (step == 1) {
                Text(
                    text = "AI 모델 선택",
                    fontSize = 21.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.ink,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "PC 연동 없이 휴대폰에서 바로 실행하거나 PC Ollama 및 클라우드 API를 선택하세요.",
                    fontSize = 13.sp,
                    color = colors.inkSub,
                    lineHeight = 19.sp,
                )
                Spacer(Modifier.height(16.dp))

                // Segmented tabs
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(colors.surfaceAlt)
                        .padding(3.dp),
                ) {
                    listOf("기기 내 AI (PC 불필요)", "PC 연동 / 클라우드").forEachIndexed { i, title ->
                        val active = tab == i
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .clip(RoundedCornerShape(9.dp))
                                .background(if (active) colors.surface else Color.Transparent)
                                .clickable {
                                    tab = i
                                    if (i == 0) selectedProvider = ProviderId.ON_DEVICE
                                    else if (selectedProvider == ProviderId.ON_DEVICE) selectedProvider = ProviderId.OLLAMA
                                }
                                .padding(vertical = 9.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = title,
                                fontSize = 12.sp,
                                fontWeight = if (active) FontWeight.SemiBold else FontWeight.Medium,
                                color = if (active) colors.ink else colors.inkSub,
                            )
                        }
                    }
                }

                Spacer(Modifier.height(14.dp))

                if (tab == 0) {
                    // Detected hardware card
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = colors.surfaceAlt,
                        border = BorderStroke(1.dp, colors.border),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.padding(14.dp)) {
                            Text(
                                text = if (device != null) {
                                    "${device.manufacturer} ${device.model} (RAM ${device.totalRamGb} GB)"
                                } else {
                                    "기기 성능 확인 중..."
                                },
                                fontSize = 13.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = colors.ink,
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = "이 기기에는 ${recommendedOnDevice.label} 모델을 추천합니다",
                                fontSize = 12.sp,
                                color = PokatBrand,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }

                    Spacer(Modifier.height(14.dp))

                    for (spec in ON_DEVICE_MODELS) {
                        val selected = selectedProvider == ProviderId.ON_DEVICE &&
                            normalizeModelId(selectedOnDeviceModel) == spec.id
                        val installed = spec.id in installedModelIds
                        val isRecommended = spec.id == recommendedOnDevice.id
                        val comfortable = canRunComfortably(spec, totalRamGb, is64Bit)
                        val isDownloading = downloadState.active && downloadState.modelId == spec.id
                        val dlProgress = if (isDownloading && downloadState.totalBytes > 0L) {
                            (downloadState.downloadedBytes.toFloat() / downloadState.totalBytes.toFloat()).coerceIn(0f, 1f)
                        } else 0f

                        Surface(
                            shape = RoundedCornerShape(16.dp),
                            color = if (selected) PokatBrand.copy(alpha = if (colors.isDark) 0.16f else 0.06f) else colors.surface,
                            border = BorderStroke(if (selected) 1.5.dp else 1.dp, if (selected) PokatBrand else colors.border),
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(bottom = 10.dp)
                                .clickable {
                                    selectedProvider = ProviderId.ON_DEVICE
                                    selectedOnDeviceModel = spec.id
                                },
                        ) {
                            Column(modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp)) {
                                // Top row: full-width model wordmark + single-line badges
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    PebbleModelWordmark(modelId = spec.id, height = 14.dp, fallbackFontSize = 14.5.sp)
                                    if (isRecommended) {
                                        Text(
                                            text = "이 기기 추천",
                                            fontSize = 10.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = PokatBrand,
                                            maxLines = 1,
                                            softWrap = false,
                                            modifier = Modifier
                                                .clip(RoundedCornerShape(6.dp))
                                                .background(PokatBrand.copy(alpha = 0.12f))
                                                .padding(horizontal = 7.dp, vertical = 2.dp),
                                        )
                                    }
                                    if (installed) {
                                        Text(
                                            text = "설치됨",
                                            fontSize = 10.sp,
                                            color = colors.success,
                                            fontWeight = FontWeight.SemiBold,
                                            maxLines = 1,
                                            softWrap = false,
                                        )
                                    }
                                    Spacer(Modifier.weight(1f))
                                    if (installed && !isDownloading) {
                                        Box(
                                            modifier = Modifier
                                                .size(20.dp)
                                                .clip(CircleShape)
                                                .background(if (selected) PokatBrand else colors.surfaceAlt),
                                            contentAlignment = Alignment.Center,
                                        ) {
                                            if (selected) {
                                                Icon(PokatIcons.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(13.dp))
                                            }
                                        }
                                    }
                                }
                                Spacer(Modifier.height(8.dp))
                                // Bottom row: description + size/RAM warning + Download/Cancel button
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(
                                            text = spec.subtitle,
                                            fontSize = 12.sp,
                                            color = colors.inkSub,
                                            lineHeight = 17.sp,
                                        )
                                        Spacer(Modifier.height(4.dp))
                                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            Text(
                                                text = "용량 ${spec.sizeLabel}",
                                                fontSize = 11.sp,
                                                color = colors.inkMuted,
                                                maxLines = 1,
                                                softWrap = false,
                                            )
                                            if (!comfortable) {
                                                Text(
                                                    text = "RAM 부족 위험",
                                                    fontSize = 11.sp,
                                                    color = colors.inkMuted,
                                                    fontWeight = FontWeight.Medium,
                                                    maxLines = 1,
                                                    softWrap = false,
                                                )
                                            }
                                        }
                                    }
                                    if (!installed && !isDownloading) {
                                        Spacer(Modifier.width(10.dp))
                                        OutlinedButton(
                                            onClick = {
                                                selectedProvider = ProviderId.ON_DEVICE
                                                selectedOnDeviceModel = spec.id
                                                onDownloadOnDeviceModel(spec.id)
                                            },
                                            shape = RoundedCornerShape(10.dp),
                                            contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                                            modifier = Modifier.height(34.dp),
                                        ) {
                                            Text("다운로드", fontSize = 11.5.sp, color = PokatBrand, maxLines = 1, softWrap = false)
                                        }
                                    } else if (isDownloading) {
                                        Spacer(Modifier.width(8.dp))
                                        TextButton(onClick = onCancelDownload) {
                                            Text("취소", fontSize = 11.5.sp, color = colors.danger, maxLines = 1, softWrap = false)
                                        }
                                    }
                                }
                                if (isDownloading) {
                                    Spacer(Modifier.height(10.dp))
                                    LinearProgressIndicator(
                                        progress = { dlProgress },
                                        color = PokatBrand,
                                        trackColor = colors.surfaceAlt,
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .height(5.dp)
                                            .clip(RoundedCornerShape(999.dp)),
                                    )
                                    Spacer(Modifier.height(4.dp))
                                    Text(
                                        text = downloadState.statusText,
                                        fontSize = 11.sp,
                                        color = colors.inkSub,
                                    )
                                }
                            }
                        }
                    }

                    if (!downloadState.error.isNullOrBlank()) {
                        Text(
                            text = downloadState.error,
                            fontSize = 11.5.sp,
                            color = colors.danger,
                            modifier = Modifier.padding(top = 2.dp),
                        )
                    }
                    Text(
                        text = "다운로드를 건너뛰면 첫 대화 시 자동으로 준비합니다.",
                        fontSize = 11.sp,
                        color = colors.inkMuted,
                        modifier = Modifier.padding(top = 4.dp),
                    )
                } else {
                    // PC Ollama / Cloud / OpenAI compatible tab
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        listOf(ProviderId.OLLAMA to "PC Ollama", ProviderId.GEMINI to "Gemini", ProviderId.OPENAI to "OpenAI").forEach { (pid, label) ->
                            val active = selectedProvider == pid
                            Surface(
                                shape = RoundedCornerShape(10.dp),
                                color = if (active) PokatBrand.copy(alpha = 0.12f) else colors.surfaceAlt,
                                border = BorderStroke(1.dp, if (active) PokatBrand else colors.border),
                                modifier = Modifier
                                    .weight(1f)
                                    .clickable { selectedProvider = pid },
                            ) {
                                Text(
                                    text = label,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = if (active) PokatBrand else colors.inkSub,
                                    textAlign = TextAlign.Center,
                                    modifier = Modifier.padding(vertical = 10.dp),
                                )
                            }
                        }
                    }
                    Spacer(Modifier.height(14.dp))
                    if (selectedProvider == ProviderId.OLLAMA) {
                        Surface(
                            shape = RoundedCornerShape(14.dp),
                            color = colors.surfaceAlt,
                            border = BorderStroke(1.dp, colors.border),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Column(modifier = Modifier.padding(14.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        Box(
                                            modifier = Modifier
                                                .size(8.dp)
                                                .clip(CircleShape)
                                                .background(
                                                    when {
                                                        ollamaStatus.checking -> PokatBrand
                                                        ollamaStatus.reachable -> colors.success
                                                        else -> colors.danger
                                                    }
                                                )
                                        )
                                        Text(
                                            text = when {
                                                ollamaStatus.checking -> "PC Ollama 확인 중..."
                                                ollamaStatus.reachable -> "PC Ollama 연결됨"
                                                else -> "PC Ollama 미연결"
                                            },
                                            fontSize = 13.sp,
                                            fontWeight = FontWeight.SemiBold,
                                            color = colors.ink,
                                        )
                                    }
                                    if (ollamaStatus.checking) {
                                        CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = PokatBrand)
                                    } else {
                                        Text(
                                            text = "다시 확인",
                                            fontSize = 12.sp,
                                            color = PokatBrand,
                                            fontWeight = FontWeight.SemiBold,
                                            modifier = Modifier.clickable { onRefreshOllama(ollamaUrl) },
                                        )
                                    }
                                }
                                Spacer(Modifier.height(8.dp))
                                OutlinedTextField(
                                    value = ollamaUrl,
                                    onValueChange = { ollamaUrl = it },
                                    singleLine = true,
                                    label = { Text("Ollama 서버 주소", fontSize = 12.sp) },
                                    modifier = Modifier.fillMaxWidth(),
                                    shape = RoundedCornerShape(10.dp),
                                )
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = "USB 연결: 127.0.0.1:11434 / Wi-Fi: PC IP 입력",
                                    fontSize = 11.sp,
                                    color = colors.inkMuted,
                                )
                            }
                        }
                        Spacer(Modifier.height(12.dp))
                        val installed = ollamaStatus.installedModels.map { normalizeModelId(it) }.toSet()
                        for (preset in PEBBLE_PRESETS) {
                            val selected = selectedProvider == ProviderId.OLLAMA && normalizeModelId(selectedOllamaModel) == preset.id
                            val ready = preset.id in installed
                            Surface(
                                shape = RoundedCornerShape(16.dp),
                                color = if (selected) PokatBrand.copy(alpha = if (colors.isDark) 0.16f else 0.06f) else colors.surface,
                                border = BorderStroke(if (selected) 1.5.dp else 1.dp, if (selected) PokatBrand else colors.border),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(bottom = 10.dp)
                                    .clickable {
                                        selectedProvider = ProviderId.OLLAMA
                                        selectedOllamaModel = preset.id
                                    },
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 14.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                            PebbleModelWordmark(modelId = preset.id, height = 14.dp)
                                            if (ready) {
                                                Text("준비됨", fontSize = 10.5.sp, color = colors.success, fontWeight = FontWeight.Medium)
                                            }
                                        }
                                        Spacer(Modifier.height(5.dp))
                                        Text(preset.subtitle, fontSize = 12.sp, color = colors.inkSub)
                                    }
                                    Box(
                                        modifier = Modifier
                                            .size(20.dp)
                                            .clip(CircleShape)
                                            .background(if (selected) PokatBrand else colors.surfaceAlt),
                                        contentAlignment = Alignment.Center,
                                    ) {
                                        if (selected) {
                                            Icon(PokatIcons.Check, contentDescription = null, tint = Color.White, modifier = Modifier.size(13.dp))
                                        }
                                    }
                                }
                            }
                        }
                    } else if (selectedProvider == ProviderId.GEMINI) {
                        OutlinedTextField(
                            value = geminiKey,
                            onValueChange = { geminiKey = it },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            label = { Text("Gemini API 키") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        )
                        Spacer(Modifier.height(6.dp))
                        Text("모델: gemini-2.5-flash", fontSize = 12.sp, color = colors.inkMuted)
                    } else {
                        OutlinedTextField(
                            value = openaiUrl,
                            onValueChange = { openaiUrl = it },
                            singleLine = true,
                            label = { Text("API 서버 주소") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        )
                        Spacer(Modifier.height(10.dp))
                        OutlinedTextField(
                            value = openaiModel,
                            onValueChange = { openaiModel = it },
                            singleLine = true,
                            label = { Text("모델 이름") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        )
                        Spacer(Modifier.height(10.dp))
                        OutlinedTextField(
                            value = openaiKey,
                            onValueChange = { openaiKey = it },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            label = { Text("API 키") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(12.dp),
                        )
                    }
                }
            } else {
                // Step 2: Permissions & Device Summary
                Text(
                    text = "권한 및 시작 설정",
                    fontSize = 21.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.ink,
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    text = "Pokat이 작업을 실행할 때 확인할 범위를 선택하세요.",
                    fontSize = 13.sp,
                    color = colors.inkSub,
                )
                Spacer(Modifier.height(16.dp))

                for (mode in ApprovalMode.entries) {
                    val selected = approvalMode == mode
                    Surface(
                        shape = RoundedCornerShape(14.dp),
                        color = if (selected) PokatBrand.copy(alpha = if (colors.isDark) 0.16f else 0.06f) else colors.surface,
                        border = BorderStroke(if (selected) 1.5.dp else 1.dp, if (selected) PokatBrand else colors.border),
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(bottom = 10.dp)
                            .clickable { approvalMode = mode },
                    ) {
                        Row(
                            modifier = Modifier.padding(14.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Icon(
                                PokatIcons.Shield,
                                contentDescription = null,
                                tint = if (selected) PokatBrand else colors.inkSub,
                                modifier = Modifier.size(18.dp),
                            )
                            Spacer(Modifier.width(12.dp))
                            Column(modifier = Modifier.weight(1f)) {
                                Text(mode.label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                                Spacer(Modifier.height(2.dp))
                                Text(mode.desc, fontSize = 12.sp, color = colors.inkSub, lineHeight = 17.sp)
                            }
                            if (selected) {
                                Icon(PokatIcons.Check, contentDescription = null, tint = PokatBrand, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }

                Spacer(Modifier.height(10.dp))

                Surface(
                    shape = RoundedCornerShape(14.dp),
                    color = colors.surfaceAlt,
                    border = BorderStroke(1.dp, colors.border),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(modifier = Modifier.padding(14.dp)) {
                        Text("화면 제어 접근성 (선택)", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = if (accessibilityEnabled) {
                                "현재 'Pokat 화면 제어'가 켜져 있습니다."
                            } else {
                                "켜면 Pokat이 화면을 읽고 터치, 스와이프, 입력을 대신 수행할 수 있습니다."
                            },
                            fontSize = 12.sp,
                            color = if (accessibilityEnabled) colors.success else colors.inkSub,
                            lineHeight = 17.sp,
                        )
                        if (!accessibilityEnabled) {
                            Spacer(Modifier.height(10.dp))
                            OutlinedButton(
                                onClick = {
                                    context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                    })
                                },
                                shape = RoundedCornerShape(10.dp),
                            ) {
                                Text("접근성 설정 열기", fontSize = 12.5.sp, color = PokatBrand)
                            }
                        }
                    }
                }

                if (device != null) {
                    Spacer(Modifier.height(14.dp))
                    Text(
                        text = "${device.manufacturer} ${device.model}, Android ${device.androidVersion}, RAM ${device.totalRamGb} GB",
                        fontSize = 11.5.sp,
                        color = colors.inkMuted,
                    )
                }
            }
            Spacer(Modifier.height(20.dp))
        }
        }

        // Bottom CTA
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp, vertical = 14.dp),
        ) {
            Button(
                onClick = {
                    if (step == 1) step = 2
                    else onComplete(buildFinalSettings())
                },
                shape = RoundedCornerShape(14.dp),
                colors = ButtonDefaults.buttonColors(containerColor = PokatBrand, contentColor = Color.White),
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp),
            ) {
                Text(
                    text = if (step == 1) "다음" else "Pokat 시작하기",
                    fontSize = 15.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}
