package com.pokat.assistant.ui.screens

import android.content.Intent
import android.provider.Settings
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pokat.assistant.agent.PokatUiState
import com.pokat.assistant.model.ApprovalMode
import com.pokat.assistant.model.ON_DEVICE_MODELS
import com.pokat.assistant.model.PEBBLE_PRESETS
import com.pokat.assistant.model.ProviderConfig
import com.pokat.assistant.model.ProviderId
import com.pokat.assistant.model.ReasoningEffort
import com.pokat.assistant.model.ThemeMode
import com.pokat.assistant.model.canRunComfortably
import com.pokat.assistant.model.formatModelDisplayName
import com.pokat.assistant.model.normalizeModelId
import com.pokat.assistant.model.recommendOnDeviceModel
import com.pokat.assistant.ui.components.PokatIcons
import com.pokat.assistant.ui.theme.LocalPokatColors
import com.pokat.assistant.ui.theme.PokatBrand

@Composable
fun SettingsScreen(
    uiState: PokatUiState,
    onClose: () -> Unit,
    onRefreshOllama: (String?) -> Unit,
    onSaveProvider: (ProviderId, ProviderConfig) -> Unit,
    onSelectOnDeviceModel: (String) -> Unit,
    onDownloadOnDeviceModel: (String) -> Unit,
    onCancelDownload: () -> Unit,
    onDeleteOnDeviceModel: (String) -> Unit,
    onSelectApprovalMode: (ApprovalMode) -> Unit,
    onSelectReasoningEffort: (ReasoningEffort) -> Unit,
    onToggleTool: (String, Boolean) -> Unit,
    onToggleTheme: () -> Unit,
    onDeleteMemory: (String) -> Unit,
    onReopenOnboarding: () -> Unit,
) {
    val colors = LocalPokatColors.current
    val context = LocalContext.current
    val s = uiState.settings

    var activeProvider by remember(s.provider) { mutableStateOf(s.provider) }
    var ollamaUrl by remember { mutableStateOf(s.providers[ProviderId.OLLAMA]?.baseUrl ?: ProviderId.OLLAMA.defaultBaseUrl) }
    var ollamaModel by remember { mutableStateOf(s.providers[ProviderId.OLLAMA]?.model ?: "pebble-pro") }
    var geminiKey by remember { mutableStateOf(s.providers[ProviderId.GEMINI]?.apiKey ?: "") }
    var geminiModel by remember { mutableStateOf(s.providers[ProviderId.GEMINI]?.model ?: ProviderId.GEMINI.defaultModel) }
    var openaiUrl by remember { mutableStateOf(s.providers[ProviderId.OPENAI]?.baseUrl ?: ProviderId.OPENAI.defaultBaseUrl) }
    var openaiKey by remember { mutableStateOf(s.providers[ProviderId.OPENAI]?.apiKey ?: "") }
    var openaiModel by remember { mutableStateOf(s.providers[ProviderId.OPENAI]?.model ?: ProviderId.OPENAI.defaultModel) }
    var savedNotice by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(colors.bg)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(54.dp)
                .padding(horizontal = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = onClose) {
                Icon(PokatIcons.Back, contentDescription = "뒤로", tint = colors.ink, modifier = Modifier.size(20.dp))
            }
            Text("설정", fontSize = 17.sp, fontWeight = FontWeight.Bold, color = colors.ink)
        }

        Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
        Column(
            modifier = Modifier
                .widthIn(max = 680.dp)
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            SectionCard(title = "AI 공급자 연결") {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                ) {
                    listOf(
                        ProviderId.ON_DEVICE to "기기 내 AI",
                        ProviderId.PC_REMOTE to "PC 리모트",
                        ProviderId.OLLAMA to "Ollama",
                        ProviderId.GEMINI to "Gemini",
                        ProviderId.OPENAI to "OpenAI",
                    ).forEach { (pid, shortLabel) ->
                        val active = activeProvider == pid
                        Surface(
                            shape = RoundedCornerShape(10.dp),
                            color = if (active) PokatBrand.copy(alpha = 0.12f) else colors.surfaceAlt,
                            border = BorderStroke(1.dp, if (active) PokatBrand else colors.border),
                            modifier = Modifier.clickable {
                                activeProvider = pid
                                savedNotice = false
                            },
                        ) {
                            Text(
                                text = shortLabel,
                                fontSize = 11.5.sp,
                                fontWeight = FontWeight.SemiBold,
                                color = if (active) PokatBrand else colors.inkSub,
                                maxLines = 1,
                                softWrap = false,
                                modifier = Modifier.padding(vertical = 8.dp, horizontal = 12.dp),
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))

                when (activeProvider) {
                    ProviderId.PC_REMOTE -> {
                        val paired = s.pcRemote.token.isNotBlank()
                        Text(
                            text = if (paired) {
                                "연결됨: ${s.pcRemote.hostName.ifBlank { "Windows PC" }} (${s.pcRemote.baseUrl})\n사이드 메뉴의 'PC 리모트'에서 화면 제어와 터미널을 열 수 있습니다."
                            } else {
                                "사이드 메뉴의 'PC 리모트'에서 Windows PC의 6자리 PIN으로 연결하세요."
                            },
                            fontSize = 12.5.sp,
                            color = colors.inkSub,
                            lineHeight = 18.sp,
                        )
                    }
                    ProviderId.ON_DEVICE -> {
                        val totalRamGb = uiState.device?.totalRamGb ?: 4.0
                        val recommended = recommendOnDeviceModel(totalRamGb)
                        val selectedModel = normalizeModelId(s.providers[ProviderId.ON_DEVICE]?.model ?: recommended.id)
                        Text(
                            text = "PC 연동 없이 휴대폰에서 바로 실행합니다 (RAM ${totalRamGb} GB, 추천: ${recommended.label})",
                            fontSize = 12.sp,
                            color = colors.inkSub,
                            lineHeight = 17.sp,
                        )
                        Spacer(Modifier.height(10.dp))
                        for (spec in ON_DEVICE_MODELS) {
                            val selected = selectedModel == spec.id
                            val installed = spec.id in uiState.onDeviceRuntime.installedModelIds
                            val comfortable = canRunComfortably(spec, totalRamGb)
                            val isDownloading = uiState.downloadState.active && uiState.downloadState.modelId == spec.id
                            val progress = if (isDownloading && uiState.downloadState.totalBytes > 0L) {
                                (uiState.downloadState.downloadedBytes.toFloat() / uiState.downloadState.totalBytes.toFloat()).coerceIn(0f, 1f)
                            } else 0f

                            Surface(
                                shape = RoundedCornerShape(12.dp),
                                color = if (selected) PokatBrand.copy(alpha = 0.08f) else colors.surfaceAlt,
                                border = BorderStroke(1.dp, if (selected) PokatBrand else colors.border),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .padding(bottom = 8.dp)
                                    .clickable { onSelectOnDeviceModel(spec.id) },
                            ) {
                                Column(modifier = Modifier.padding(12.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Column(modifier = Modifier.weight(1f)) {
                                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                                Text(spec.label, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                                                if (spec.id == recommended.id) {
                                                    Text("추천", fontSize = 10.sp, color = PokatBrand, fontWeight = FontWeight.SemiBold)
                                                }
                                                if (installed) {
                                                    Text("설치됨", fontSize = 10.sp, color = colors.success, fontWeight = FontWeight.Medium)
                                                }
                                            }
                                            Text(
                                                text = if (comfortable) spec.sizeLabel else "${spec.sizeLabel} - RAM 부족 위험",
                                                fontSize = 11.sp,
                                                color = colors.inkMuted,
                                            )
                                        }
                                        if (isDownloading) {
                                            TextButton(onClick = onCancelDownload) {
                                                Text("취소", fontSize = 11.5.sp, color = colors.danger)
                                            }
                                        } else if (installed) {
                                            IconButton(
                                                onClick = { onDeleteOnDeviceModel(spec.id) },
                                                modifier = Modifier.size(30.dp),
                                            ) {
                                                Icon(PokatIcons.Trash, contentDescription = "모델 삭제", tint = colors.inkMuted, modifier = Modifier.size(15.dp))
                                            }
                                        } else {
                                            OutlinedButton(
                                                onClick = { onDownloadOnDeviceModel(spec.id) },
                                                shape = RoundedCornerShape(8.dp),
                                            ) {
                                                Text("다운로드", fontSize = 11.5.sp, color = PokatBrand)
                                            }
                                        }
                                    }
                                    if (isDownloading) {
                                        Spacer(Modifier.height(6.dp))
                                        LinearProgressIndicator(
                                            progress = { progress },
                                            color = PokatBrand,
                                            trackColor = colors.surface,
                                            modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(999.dp)),
                                        )
                                        Spacer(Modifier.height(4.dp))
                                        Text(uiState.downloadState.statusText, fontSize = 11.sp, color = colors.inkSub)
                                    }
                                }
                            }
                        }
                    }
                    ProviderId.OLLAMA, ProviderId.LMSTUDIO -> {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Box(
                                modifier = Modifier
                                    .size(8.dp)
                                    .clip(CircleShape)
                                    .background(if (uiState.ollamaStatus.reachable) colors.success else colors.danger)
                            )
                            Text(
                                text = if (uiState.ollamaStatus.reachable) {
                                    "연결됨 (${uiState.ollamaStatus.installedModels.size}개 모델)"
                                } else {
                                    uiState.ollamaStatus.error ?: "연결되지 않음"
                                },
                                fontSize = 12.sp,
                                color = colors.inkSub,
                            )
                        }
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = ollamaUrl,
                            onValueChange = { ollamaUrl = it },
                            singleLine = true,
                            label = { Text("Ollama URL") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                        )
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = ollamaModel,
                            onValueChange = { ollamaModel = it },
                            singleLine = true,
                            label = { Text("선택 모델 ID") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                        )
                        Spacer(Modifier.height(8.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            PEBBLE_PRESETS.forEach { preset ->
                                val selected = ollamaModel == preset.id
                                Surface(
                                    shape = RoundedCornerShape(8.dp),
                                    color = if (selected) PokatBrand.copy(alpha = 0.14f) else colors.surfaceAlt,
                                    modifier = Modifier.clickable { ollamaModel = preset.id },
                                ) {
                                    Text(
                                        text = preset.label.removePrefix("Pebble 1.0 "),
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.Medium,
                                        color = if (selected) PokatBrand else colors.inkSub,
                                        modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                    )
                                }
                            }
                        }
                        Spacer(Modifier.height(8.dp))
                        OutlinedButton(
                            onClick = { onRefreshOllama(ollamaUrl) },
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Text("연결 테스트", color = PokatBrand, fontSize = 12.5.sp)
                        }
                    }
                    ProviderId.GEMINI -> {
                        OutlinedTextField(
                            value = geminiKey,
                            onValueChange = { geminiKey = it },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            label = { Text("Gemini API 키") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                        )
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = geminiModel,
                            onValueChange = { geminiModel = it },
                            singleLine = true,
                            label = { Text("모델 이름") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                        )
                    }
                    ProviderId.OPENAI -> {
                        OutlinedTextField(
                            value = openaiUrl,
                            onValueChange = { openaiUrl = it },
                            singleLine = true,
                            label = { Text("서버 주소") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                        )
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = openaiModel,
                            onValueChange = { openaiModel = it },
                            singleLine = true,
                            label = { Text("모델 이름") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                        )
                        Spacer(Modifier.height(8.dp))
                        OutlinedTextField(
                            value = openaiKey,
                            onValueChange = { openaiKey = it },
                            singleLine = true,
                            visualTransformation = PasswordVisualTransformation(),
                            label = { Text("API 키") },
                            modifier = Modifier.fillMaxWidth(),
                            shape = RoundedCornerShape(10.dp),
                        )
                    }
                }

                if (activeProvider != ProviderId.ON_DEVICE && activeProvider != ProviderId.PC_REMOTE) {
                    Spacer(Modifier.height(10.dp))
                    Button(
                        onClick = {
                            when (activeProvider) {
                                ProviderId.OLLAMA, ProviderId.LMSTUDIO -> onSaveProvider(
                                    ProviderId.OLLAMA,
                                    ProviderConfig(baseUrl = ollamaUrl.trim(), model = ollamaModel.trim().ifBlank { "pebble-pro" }),
                                )
                                ProviderId.GEMINI -> onSaveProvider(
                                    ProviderId.GEMINI,
                                    ProviderConfig(apiKey = geminiKey.trim(), baseUrl = ProviderId.GEMINI.defaultBaseUrl, model = geminiModel.trim()),
                                )
                                ProviderId.OPENAI -> onSaveProvider(
                                    ProviderId.OPENAI,
                                    ProviderConfig(apiKey = openaiKey.trim(), baseUrl = openaiUrl.trim(), model = openaiModel.trim()),
                                )
                                ProviderId.ON_DEVICE, ProviderId.PC_REMOTE -> Unit
                            }
                            savedNotice = true
                        },
                        shape = RoundedCornerShape(10.dp),
                        colors = ButtonDefaults.buttonColors(containerColor = PokatBrand),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(if (savedNotice) "저장되었습니다" else "연결 설정 저장", color = Color.White, fontSize = 13.5.sp)
                    }
                }
            }

            SectionCard(title = "추론 깊이 및 권한") {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                    ReasoningEffort.entries.forEach { ef ->
                        val active = s.reasoningEffort == ef
                        Surface(
                            shape = RoundedCornerShape(8.dp),
                            color = if (active) PokatBrand.copy(alpha = 0.14f) else colors.surfaceAlt,
                            modifier = Modifier
                                .weight(1f)
                                .clickable { onSelectReasoningEffort(ef) },
                        ) {
                            Text(
                                text = ef.label,
                                fontSize = 11.5.sp,
                                fontWeight = if (active) FontWeight.Bold else FontWeight.Normal,
                                color = if (active) PokatBrand else colors.inkSub,
                                modifier = Modifier.padding(vertical = 8.dp, horizontal = 4.dp),
                            )
                        }
                    }
                }
                Spacer(Modifier.height(10.dp))
                ApprovalMode.entries.forEach { mode ->
                    val selected = s.approvalMode == mode
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .clickable { onSelectApprovalMode(mode) }
                            .padding(vertical = 7.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Text(mode.label, fontSize = 13.5.sp, color = colors.ink)
                        if (selected) {
                            Icon(PokatIcons.Check, contentDescription = null, tint = PokatBrand, modifier = Modifier.size(16.dp))
                        }
                    }
                }
            }

            SectionCard(title = "도구 및 접근성") {
                SettingSwitchRow("앱 실행 및 링크", s.enableApps) { onToggleTool("apps", it) }
                SettingSwitchRow("웹 검색 및 본문 읽기", s.enableWebSearch) { onToggleTool("web", it) }
                SettingSwitchRow("Android 셸 명령", s.enableShell) { onToggleTool("shell", it) }
                SettingSwitchRow("화면 제어 (접근성)", s.enableScreenControl) { onToggleTool("screen", it) }
                Spacer(Modifier.height(6.dp))
                OutlinedButton(
                    onClick = {
                        context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        })
                    },
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = if (uiState.accessibilityEnabled) "접근성 화면 제어 켜짐 (설정 열기)" else "접근성 설정에서 화면 제어 켜기",
                        fontSize = 12.5.sp,
                        color = if (uiState.accessibilityEnabled) colors.success else PokatBrand,
                    )
                }
            }

            if (uiState.memories.isNotEmpty()) {
                SectionCard(title = "장기 기억 (${uiState.memories.size})") {
                    uiState.memories.forEach { m ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = "[${m.category}] ${m.content}",
                                fontSize = 12.5.sp,
                                color = colors.inkSub,
                                modifier = Modifier.weight(1f),
                            )
                            IconButton(onClick = { onDeleteMemory(m.id) }, modifier = Modifier.size(28.dp)) {
                                Icon(PokatIcons.Trash, contentDescription = "기억 삭제", tint = colors.inkMuted, modifier = Modifier.size(15.dp))
                            }
                        }
                    }
                }
            }

            SectionCard(title = "앱") {
                SettingSwitchRow("다크 모드", s.theme == ThemeMode.DARK) { onToggleTheme() }
                Spacer(Modifier.height(6.dp))
                OutlinedButton(
                    onClick = onReopenOnboarding,
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text("초기 설정 다시 열기", fontSize = 13.sp, color = colors.ink)
                }
                Spacer(Modifier.height(8.dp))
                Text(
                    text = "Pokat Android v1.0.0\n활성 모델: ${formatModelDisplayName(s.activeConfig().model)}",
                    fontSize = 11.5.sp,
                    color = colors.inkMuted,
                    lineHeight = 16.sp,
                )
            }
            Spacer(Modifier.height(20.dp))
        }
        }
    }
}

@Composable
private fun SectionCard(title: String, content: @Composable () -> Unit) {
    val colors = LocalPokatColors.current
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        border = BorderStroke(1.dp, colors.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(16.dp)) {
            Text(title, fontSize = 13.5.sp, fontWeight = FontWeight.Bold, color = colors.ink)
            Spacer(Modifier.height(10.dp))
            content()
        }
    }
}

@Composable
private fun SettingSwitchRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = LocalPokatColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, fontSize = 13.5.sp, color = colors.ink)
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(checkedTrackColor = PokatBrand),
        )
    }
}
