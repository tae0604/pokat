package com.pokat.assistant.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.pokat.assistant.agent.PokatUiState
import com.pokat.assistant.model.ApprovalDecision
import com.pokat.assistant.model.ApprovalMode
import com.pokat.assistant.model.ApprovalRequest
import com.pokat.assistant.model.ChatMessage
import com.pokat.assistant.model.MascotMood
import com.pokat.assistant.model.ON_DEVICE_MODELS
import com.pokat.assistant.model.OnDeviceDownloadState
import com.pokat.assistant.model.PEBBLE_PRESETS
import com.pokat.assistant.model.ProviderId
import com.pokat.assistant.model.ReasoningEffort
import com.pokat.assistant.model.ToolResult
import com.pokat.assistant.model.canRunComfortably
import com.pokat.assistant.model.formatModelDisplayName
import com.pokat.assistant.model.normalizeModelId
import com.pokat.assistant.model.recommendOnDeviceModel
import com.pokat.assistant.ui.components.PebbleModelWordmark
import com.pokat.assistant.ui.components.PokatHomeGlow
import com.pokat.assistant.ui.components.PokatHomeLogo
import com.pokat.assistant.ui.components.PokatIcons
import com.pokat.assistant.ui.components.PokatMascot
import com.pokat.assistant.ui.components.PokatSidebarLogo
import com.pokat.assistant.ui.theme.LocalPokatColors
import com.pokat.assistant.ui.theme.PokatBrand
import com.pokat.assistant.ui.theme.PokatBrandSoft
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

private sealed class DisplayTurn {
    data class User(val msg: ChatMessage) : DisplayTurn()
    data class Assistant(
        val id: String,
        val thinking: String,
        val thinkingMs: Long,
        val content: String,
        val toolResults: List<ToolResult>,
        val isStreaming: Boolean,
        val errorText: String?,
        val isStopped: Boolean,
    ) : DisplayTurn()
}

private fun groupTurns(messages: List<ChatMessage>): List<DisplayTurn> {
    val out = mutableListOf<DisplayTurn>()
    var i = 0
    while (i < messages.size) {
        val m = messages[i]
        if (m.role == "user") {
            out.add(DisplayTurn.User(m))
            i++
            continue
        }
        val id = m.id
        val thSb = StringBuilder()
        var thMs = 0L
        var content = ""
        val tools = mutableListOf<ToolResult>()
        var streaming = false
        var err: String? = null
        var stopped = false

        while (i < messages.size && messages[i].role != "user") {
            val cur = messages[i]
            if (cur.role == "assistant") {
                if (cur.thinking.isNotEmpty()) {
                    if (thSb.isNotEmpty()) thSb.append("\n\n")
                    thSb.append(cur.thinking)
                }
                thMs += cur.thinkingMs
                if (cur.status == "streaming") streaming = true
                if (cur.status == "error") err = cur.errorText ?: "오류가 발생했습니다."
                if (cur.status == "stopped") stopped = true
                if (cur.content.isNotEmpty()) {
                    content = cur.content
                }
            } else if (cur.role == "tool") {
                tools.addAll(cur.toolResults)
            }
            i++
        }
        out.add(DisplayTurn.Assistant(id, thSb.toString(), thMs, content, tools, streaming, err, stopped))
    }
    return out
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MainChatScreen(
    uiState: PokatUiState,
    onSend: (String) -> Unit,
    onStop: () -> Unit,
    onNewChat: () -> Unit,
    onSelectThread: (String) -> Unit,
    onDeleteThread: (String) -> Unit,
    onSelectOnDeviceModel: (String) -> Unit,
    onDownloadOnDeviceModel: (String) -> Unit,
    onCancelDownload: () -> Unit,
    onSelectOllamaModel: (String) -> Unit,
    onSwitchToOnDevice: () -> Unit,
    onSelectReasoningEffort: (ReasoningEffort) -> Unit,
    onSelectApprovalMode: (ApprovalMode) -> Unit,
    onToggleTool: (String, Boolean) -> Unit,
    onToggleTheme: () -> Unit,
    onOpenSettings: () -> Unit,
    onOpenPcRemote: () -> Unit,
    onSwitchToPcRemoteAi: () -> Unit,
    onApprovalDecision: (ApprovalDecision) -> Unit,
    onRegenerateLast: () -> Unit,
) {
    val colors = LocalPokatColors.current
    val scope = rememberCoroutineScope()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    val keyboardController = LocalSoftwareKeyboardController.current

    var input by remember { mutableStateOf("") }
    var showModelSheet by remember { mutableStateOf(false) }
    var showEffortSheet by remember { mutableStateOf(false) }
    var showToolsSheet by remember { mutableStateOf(false) }
    var showApprovalSheet by remember { mutableStateOf(false) }

    val activeThread = uiState.activeThread
    val messages = activeThread?.messages.orEmpty()
    val activeModelId = uiState.settings.activeConfig().model
    val activeModelLabel = formatModelDisplayName(activeModelId)
    val isHome = messages.isEmpty()

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet(
                drawerContainerColor = colors.sidebar,
                modifier = Modifier.width(286.dp),
            ) {
                Column(
                    modifier = Modifier
                        .fillMaxHeight()
                        .statusBarsPadding()
                        .navigationBarsPadding()
                        .padding(horizontal = 14.dp, vertical = 14.dp),
                ) {
                    PokatSidebarLogo(height = 20.dp, tint = colors.ink, modifier = Modifier.padding(horizontal = 6.dp, vertical = 6.dp))
                    Spacer(Modifier.height(14.dp))

                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colors.surfaceAlt,
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                onNewChat()
                                scope.launch { drawerState.close() }
                            },
                    ) {
                        Row(
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 11.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Icon(PokatIcons.NewChat, contentDescription = null, tint = colors.ink, modifier = Modifier.size(17.dp))
                            Text("새 채팅", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.ink)
                        }
                    }

                    Spacer(Modifier.height(16.dp))
                    Text("최근 대화", fontSize = 11.5.sp, color = colors.inkMuted, fontWeight = FontWeight.Medium, modifier = Modifier.padding(horizontal = 6.dp))
                    Spacer(Modifier.height(6.dp))

                    LazyColumn(modifier = Modifier.weight(1f)) {
                        items(uiState.threads, key = { it.id }) { t ->
                            val selected = t.id == uiState.activeThreadId
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(10.dp))
                                    .background(if (selected) colors.surfaceAlt else Color.Transparent)
                                    .clickable {
                                        onSelectThread(t.id)
                                        scope.launch { drawerState.close() }
                                    }
                                    .padding(horizontal = 10.dp, vertical = 9.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = t.title.ifBlank { "새 채팅" },
                                    fontSize = 13.5.sp,
                                    color = if (selected) colors.ink else colors.inkSub,
                                    fontWeight = if (selected) FontWeight.Medium else FontWeight.Normal,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.weight(1f),
                                )
                                if (uiState.threads.size > 1 || t.messages.isNotEmpty()) {
                                    IconButton(
                                        onClick = { onDeleteThread(t.id) },
                                        modifier = Modifier.size(28.dp),
                                    ) {
                                        Icon(PokatIcons.Trash, contentDescription = "대화 삭제", tint = colors.inkMuted, modifier = Modifier.size(15.dp))
                                    }
                                }
                            }
                        }
                    }

                    HorizontalDivider(color = colors.border)
                    Spacer(Modifier.height(6.dp))

                    val pcPaired = uiState.settings.pcRemote.token.isNotBlank()
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .clickable {
                                scope.launch { drawerState.close() }
                                onOpenPcRemote()
                            }
                            .padding(horizontal = 10.dp, vertical = 9.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Box(
                            modifier = Modifier
                                .size(8.dp)
                                .clip(CircleShape)
                                .background(if (pcPaired) colors.success else colors.inkMuted.copy(alpha = 0.5f))
                        )
                        Text(
                            text = if (pcPaired) "PC 리모트 (${uiState.settings.pcRemote.hostName.ifBlank { "연결됨" }})" else "PC 리모트",
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Medium,
                            color = colors.ink,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            modifier = Modifier.weight(1f),
                        )
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .clickable {
                                    scope.launch { drawerState.close() }
                                    onOpenSettings()
                                }
                                .padding(horizontal = 10.dp, vertical = 9.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(PokatIcons.Settings, contentDescription = null, tint = colors.ink, modifier = Modifier.size(18.dp))
                            Text("설정", fontSize = 14.sp, fontWeight = FontWeight.Medium, color = colors.ink)
                        }
                        IconButton(onClick = onToggleTheme) {
                            Icon(
                                if (colors.isDark) PokatIcons.Sun else PokatIcons.Moon,
                                contentDescription = "테마 전환",
                                tint = colors.inkSub,
                                modifier = Modifier.size(18.dp),
                            )
                        }
                    }
                }
            }
        },
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(colors.bg)
                .imePadding(),
        ) {
            if (isHome) {
                PokatHomeGlow(modifier = Modifier.fillMaxSize())
            }

            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .statusBarsPadding()
                    .navigationBarsPadding(),
            ) {
                // Top Bar (plain text model name per brand rule!)
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(52.dp)
                        .padding(horizontal = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = { scope.launch { drawerState.open() } }) {
                        Icon(PokatIcons.Menu, contentDescription = "메뉴", tint = colors.ink, modifier = Modifier.size(21.dp))
                    }
                    Row(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable { showModelSheet = true }
                            .padding(horizontal = 8.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        Text(
                            text = activeModelLabel,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = colors.ink,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Icon(PokatIcons.ChevronDown, contentDescription = null, tint = colors.inkMuted, modifier = Modifier.size(16.dp))
                    }
                    IconButton(onClick = onNewChat) {
                        Icon(PokatIcons.NewChat, contentDescription = "새 채팅", tint = colors.ink, modifier = Modifier.size(20.dp))
                    }
                }

                if (isHome) {
                    Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 680.dp)
                            .fillMaxWidth()
                            .padding(horizontal = 16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.Center,
                    ) {
                        PokatHomeLogo(height = 42.dp)
                        Spacer(Modifier.height(26.dp))
                        ComposerCard(
                            text = input,
                            onTextChange = { input = it },
                            isHome = true,
                            isRunning = uiState.isRunning,
                            modelId = activeModelId,
                            effort = uiState.settings.reasoningEffort,
                            approvalMode = uiState.settings.approvalMode,
                            onOpenTools = { showToolsSheet = true },
                            onOpenApproval = { showApprovalSheet = true },
                            onOpenEffort = { showEffortSheet = true },
                            onSend = {
                                val t = input.trim()
                                if (t.isNotEmpty()) {
                                    input = ""
                                    keyboardController?.hide()
                                    onSend(t)
                                }
                            },
                            onStop = onStop,
                        )
                        if (uiState.downloadState.active || uiState.onDeviceRuntime.loadingModelId != null) {
                            Spacer(Modifier.height(14.dp))
                            OnDeviceStatusBanner(
                                downloadState = uiState.downloadState,
                                loadingModelId = uiState.onDeviceRuntime.loadingModelId,
                                onCancel = onCancelDownload,
                            )
                        } else if (uiState.settings.provider == ProviderId.OLLAMA && !uiState.ollamaStatus.reachable && uiState.ollamaStatus.checked) {
                            Spacer(Modifier.height(14.dp))
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = if (colors.isDark) Color(0x66000000) else Color(0xD9FFFFFF),
                                modifier = Modifier.clickable { onOpenSettings() },
                            ) {
                                Text(
                                    text = "Ollama 미연결 - 설정에서 확인",
                                    fontSize = 11.5.sp,
                                    color = colors.inkSub,
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                )
                            }
                        }
                    }
                    }
                } else {
                    val turns = remember(messages) { groupTurns(messages) }
                    val listState = rememberLazyListState()
                    LaunchedEffect(messages.size, messages.lastOrNull()?.content?.length) {
                        if (turns.isNotEmpty()) {
                            listState.animateScrollToItem(turns.lastIndex)
                        }
                    }

                    Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.TopCenter) {
                    LazyColumn(
                        state = listState,
                        modifier = Modifier
                            .widthIn(max = 680.dp)
                            .fillMaxSize(),
                        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(20.dp),
                    ) {
                        items(turns.size, key = { idx ->
                            when (val t = turns[idx]) {
                                is DisplayTurn.User -> t.msg.id
                                is DisplayTurn.Assistant -> t.id
                            }
                        }) { idx ->
                            val turn = turns[idx]
                            val isLast = idx == turns.lastIndex
                            when (turn) {
                                is DisplayTurn.User -> UserBubble(turn.msg)
                                is DisplayTurn.Assistant -> AssistantTurnRow(
                                    turn = turn,
                                    modelLabel = activeModelLabel,
                                    isLast = isLast,
                                    isRunningOverall = uiState.isRunning,
                                    activeToolSummary = if (isLast) uiState.activeToolSummary else null,
                                    pendingApproval = if (isLast) uiState.pendingApproval else null,
                                    onRegenerate = onRegenerateLast,
                                )
                            }
                        }

                        if (uiState.downloadState.active || uiState.onDeviceRuntime.loadingModelId != null) {
                            item(key = "ondevice-status") {
                                OnDeviceStatusBanner(
                                    downloadState = uiState.downloadState,
                                    loadingModelId = uiState.onDeviceRuntime.loadingModelId,
                                    onCancel = onCancelDownload,
                                )
                            }
                        }

                        if (uiState.pendingApproval != null) {
                            item(key = "approval-${uiState.pendingApproval.id}") {
                                ApprovalCard(
                                    request = uiState.pendingApproval,
                                    onDecision = onApprovalDecision,
                                )
                            }
                        }
                    }
                    }

                    Box(modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp), contentAlignment = Alignment.Center) {
                        Box(modifier = Modifier.widthIn(max = 680.dp).fillMaxWidth()) {
                        ComposerCard(
                            text = input,
                            onTextChange = { input = it },
                            isHome = false,
                            isRunning = uiState.isRunning,
                            modelId = activeModelId,
                            effort = uiState.settings.reasoningEffort,
                            approvalMode = uiState.settings.approvalMode,
                            onOpenTools = { showToolsSheet = true },
                            onOpenApproval = { showApprovalSheet = true },
                            onOpenEffort = { showEffortSheet = true },
                            onSend = {
                                val t = input.trim()
                                if (t.isNotEmpty()) {
                                    input = ""
                                    keyboardController?.hide()
                                    onSend(t)
                                }
                            },
                            onStop = onStop,
                        )
                        }
                    }
                }
            }
        }
    }

    // Bottom sheets
    if (showModelSheet) {
        val totalRamGb = uiState.device?.totalRamGb ?: 4.0
        val recommended = recommendOnDeviceModel(totalRamGb)
        ModalBottomSheet(
            onDismissRequest = { showModelSheet = false },
            containerColor = colors.surface,
        ) {
            Column(modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
                Text(
                    text = if (uiState.settings.provider == ProviderId.ON_DEVICE) "기기 내 모델 선택" else "모델 선택",
                    fontSize = 16.sp,
                    fontWeight = FontWeight.Bold,
                    color = colors.ink,
                )
                Spacer(Modifier.height(12.dp))
                if (uiState.settings.provider == ProviderId.ON_DEVICE) {
                    for (spec in ON_DEVICE_MODELS) {
                        val selected = normalizeModelId(activeModelId) == spec.id
                        val installed = spec.id in uiState.onDeviceRuntime.installedModelIds
                        val isRec = spec.id == recommended.id
                        val comfortable = canRunComfortably(spec, totalRamGb)
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) PokatBrand.copy(alpha = 0.1f) else Color.Transparent,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    onSelectOnDeviceModel(spec.id)
                                    showModelSheet = false
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                        Text(spec.label, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                                        if (isRec) {
                                            Text(
                                                text = "이 기기 추천",
                                                fontSize = 10.sp,
                                                color = PokatBrand,
                                                fontWeight = FontWeight.SemiBold,
                                                maxLines = 1,
                                                softWrap = false,
                                                modifier = Modifier
                                                    .clip(RoundedCornerShape(5.dp))
                                                    .background(PokatBrand.copy(alpha = 0.12f))
                                                    .padding(horizontal = 5.dp, vertical = 1.dp),
                                            )
                                        }
                                        if (installed) {
                                            Text("설치됨", fontSize = 10.sp, color = colors.success, fontWeight = FontWeight.Medium)
                                        }
                                    }
                                    Text(
                                        text = if (comfortable) spec.subtitle else "${spec.subtitle} - RAM 부족 위험",
                                        fontSize = 11.5.sp,
                                        color = colors.inkSub,
                                    )
                                }
                                if (!installed) {
                                    TextButton(
                                        onClick = {
                                            onDownloadOnDeviceModel(spec.id)
                                            showModelSheet = false
                                        },
                                    ) {
                                        Text(spec.sizeLabel, fontSize = 12.sp, color = PokatBrand)
                                    }
                                } else if (selected) {
                                    Icon(PokatIcons.Check, contentDescription = null, tint = PokatBrand, modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(
                        onClick = {
                            showModelSheet = false
                            onSwitchToPcRemoteAi()
                        },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text(
                            text = if (uiState.settings.pcRemote.token.isNotBlank()) "PC 리모트 AI로 전환" else "PC 리모트 연결하기",
                            color = PokatBrand,
                        )
                    }
                    Spacer(Modifier.height(6.dp))
                    OutlinedButton(
                        onClick = {
                            showModelSheet = false
                            onOpenSettings()
                        },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("설정에서 연결 및 모델 관리", color = colors.ink)
                    }
                } else {
                    for (preset in PEBBLE_PRESETS) {
                        val selected = uiState.settings.provider == ProviderId.OLLAMA &&
                            normalizeModelId(activeModelId) == preset.id
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = if (selected) PokatBrand.copy(alpha = 0.1f) else Color.Transparent,
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable {
                                    onSelectOllamaModel(preset.id)
                                    showModelSheet = false
                                },
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(preset.label, fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                                    Text(preset.subtitle, fontSize = 12.sp, color = colors.inkSub)
                                }
                                if (selected) {
                                    Icon(PokatIcons.Check, contentDescription = null, tint = PokatBrand, modifier = Modifier.size(18.dp))
                                }
                            }
                        }
                    }
                    Spacer(Modifier.height(8.dp))
                    OutlinedButton(
                        onClick = {
                            showModelSheet = false
                            onSwitchToOnDevice()
                        },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("기기 내 AI로 전환", color = PokatBrand)
                    }
                    Spacer(Modifier.height(6.dp))
                    OutlinedButton(
                        onClick = {
                            showModelSheet = false
                            onOpenSettings()
                        },
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Text("설정에서 연결 및 모델 관리", color = colors.ink)
                    }
                }
            }
        }
    }

    if (showEffortSheet) {
        ModalBottomSheet(
            onDismissRequest = { showEffortSheet = false },
            containerColor = colors.surface,
        ) {
            val efforts = ReasoningEffort.entries
            val curIdx = efforts.indexOf(uiState.settings.reasoningEffort).coerceAtLeast(0)
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 24.dp)
                    .padding(bottom = 32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(
                    text = uiState.settings.reasoningEffort.label,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    color = PokatBrand,
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    text = activeModelLabel,
                    fontSize = 13.sp,
                    color = colors.inkSub,
                )
                Spacer(Modifier.height(14.dp))
                Slider(
                    value = curIdx.toFloat(),
                    onValueChange = { v ->
                        val next = efforts[v.roundToInt().coerceIn(0, efforts.lastIndex)]
                        onSelectReasoningEffort(next)
                    },
                    valueRange = 0f..3f,
                    steps = 2,
                    colors = SliderDefaults.colors(
                        thumbColor = PokatBrand,
                        activeTrackColor = PokatBrand,
                        inactiveTrackColor = colors.surfaceAlt,
                        activeTickColor = Color.White.copy(alpha = 0.7f),
                        inactiveTickColor = colors.inkMuted.copy(alpha = 0.45f),
                    ),
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    efforts.forEach { ef ->
                        Text(
                            text = ef.label,
                            fontSize = 12.sp,
                            fontWeight = if (ef == uiState.settings.reasoningEffort) FontWeight.Bold else FontWeight.Normal,
                            color = if (ef == uiState.settings.reasoningEffort) colors.ink else colors.inkMuted,
                        )
                    }
                }
            }
        }
    }

    if (showToolsSheet) {
        ModalBottomSheet(
            onDismissRequest = { showToolsSheet = false },
            containerColor = colors.surface,
        ) {
            Column(modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
                Text("사용할 도구", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.ink)
                Spacer(Modifier.height(12.dp))
                ToolToggleRow("앱 실행 및 링크", uiState.settings.enableApps) { onToggleTool("apps", it) }
                ToolToggleRow("웹 검색 및 본문 읽기", uiState.settings.enableWebSearch) { onToggleTool("web", it) }
                ToolToggleRow("Android 셸 명령", uiState.settings.enableShell) { onToggleTool("shell", it) }
                ToolToggleRow("화면 제어 (접근성)", uiState.settings.enableScreenControl) { onToggleTool("screen", it) }
            }
        }
    }

    if (showApprovalSheet) {
        ModalBottomSheet(
            onDismissRequest = { showApprovalSheet = false },
            containerColor = colors.surface,
        ) {
            Column(modifier = Modifier.padding(horizontal = 20.dp).padding(bottom = 28.dp)) {
                Text("실행 권한", fontSize = 16.sp, fontWeight = FontWeight.Bold, color = colors.ink)
                Spacer(Modifier.height(10.dp))
                for (mode in ApprovalMode.entries) {
                    val selected = uiState.settings.approvalMode == mode
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(12.dp))
                            .background(if (selected) PokatBrand.copy(alpha = 0.08f) else Color.Transparent)
                            .clickable {
                                onSelectApprovalMode(mode)
                                showApprovalSheet = false
                            }
                            .padding(horizontal = 12.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(mode.label, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                            Text(mode.desc, fontSize = 12.sp, color = colors.inkSub)
                        }
                        if (selected) {
                            Icon(PokatIcons.Check, contentDescription = null, tint = PokatBrand, modifier = Modifier.size(18.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolToggleRow(label: String, checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = LocalPokatColors.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(label, fontSize = 14.sp, color = colors.ink)
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(checkedTrackColor = PokatBrand),
        )
    }
}

@Composable
private fun ComposerCard(
    text: String,
    onTextChange: (String) -> Unit,
    isHome: Boolean,
    isRunning: Boolean,
    modelId: String,
    effort: ReasoningEffort,
    approvalMode: ApprovalMode,
    onOpenTools: () -> Unit,
    onOpenApproval: () -> Unit,
    onOpenEffort: () -> Unit,
    onSend: () -> Unit,
    onStop: () -> Unit,
) {
    val colors = LocalPokatColors.current
    val bg = if (isHome && !colors.isDark) Color(0xF5FFFFFF) else colors.surface
    val border = if (isHome && !colors.isDark) Color(0x33FFFFFF) else colors.border

    Surface(
        shape = RoundedCornerShape(24.dp),
        color = bg,
        border = BorderStroke(1.dp, border),
        shadowElevation = if (isHome) 4.dp else 1.dp,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(start = 16.dp, end = 10.dp, top = 12.dp, bottom = 10.dp)) {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(end = 6.dp, bottom = 10.dp),
            ) {
                if (text.isEmpty()) {
                    Text(
                        text = "무엇이든 물어보거나 작업을 시켜보세요",
                        fontSize = 14.5.sp,
                        color = colors.inkMuted,
                    )
                }
                BasicTextField(
                    value = text,
                    onValueChange = onTextChange,
                    maxLines = 5,
                    cursorBrush = SolidColor(PokatBrand),
                    textStyle = TextStyle(
                        fontSize = 14.5.sp,
                        color = colors.ink,
                        lineHeight = 21.sp,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                IconButton(onClick = onOpenTools, modifier = Modifier.size(32.dp)) {
                    Icon(PokatIcons.Plus, contentDescription = "도구", tint = colors.inkSub, modifier = Modifier.size(19.dp))
                }
                Spacer(Modifier.width(2.dp))
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .clickable { onOpenApproval() }
                        .padding(horizontal = 7.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    Icon(PokatIcons.Shield, contentDescription = "실행 권한", tint = colors.inkSub, modifier = Modifier.size(15.dp))
                    Text(
                        text = when (approvalMode) {
                            ApprovalMode.ASK -> "승인"
                            ApprovalMode.SMART -> "자동"
                            ApprovalMode.AUTO -> "전체"
                        },
                        fontSize = 11.5.sp,
                        color = colors.inkSub,
                        maxLines = 1,
                    )
                }

                Spacer(Modifier.weight(1f))

                // Pebble PNG wordmark ONLY inside this composer trigger (matches Windows brand rule!)
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(999.dp))
                        .clickable { onOpenEffort() }
                        .padding(horizontal = 8.dp, vertical = 5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    PebbleModelWordmark(
                        modelId = modelId,
                        height = 11.5.dp,
                        fallbackFontSize = 12.sp,
                        fallbackColor = colors.ink,
                    )
                    Text(
                        text = effort.label,
                        fontSize = 11.sp,
                        color = colors.inkMuted,
                        maxLines = 1,
                    )
                }

                Spacer(Modifier.width(4.dp))

                if (isRunning) {
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(colors.ink)
                            .clickable { onStop() },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(PokatIcons.Stop, contentDescription = "중지", tint = colors.bg, modifier = Modifier.size(14.dp))
                    }
                } else {
                    val enabled = text.isNotBlank()
                    val btnColor = if (isHome) {
                        if (enabled) PokatBrand else PokatBrandSoft.copy(alpha = 0.72f)
                    } else {
                        if (enabled) colors.ink else colors.surfaceAlt
                    }
                    val iconTint = if (isHome) Color.White else if (enabled) colors.bg else colors.inkMuted
                    Box(
                        modifier = Modifier
                            .size(34.dp)
                            .clip(CircleShape)
                            .background(btnColor)
                            .clickable(enabled = enabled) { onSend() },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(PokatIcons.ArrowUp, contentDescription = "전송", tint = iconTint, modifier = Modifier.size(17.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun UserBubble(msg: ChatMessage) {
    val colors = LocalPokatColors.current
    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterEnd) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = colors.userBubble,
            modifier = Modifier.widthIn(max = 280.dp),
        ) {
            Text(
                text = msg.content,
                fontSize = 14.5.sp,
                color = colors.ink,
                lineHeight = 21.sp,
                modifier = Modifier.padding(horizontal = 15.dp, vertical = 10.dp),
            )
        }
    }
}

@Composable
private fun AssistantTurnRow(
    turn: DisplayTurn.Assistant,
    modelLabel: String,
    isLast: Boolean,
    isRunningOverall: Boolean,
    activeToolSummary: String?,
    pendingApproval: ApprovalRequest?,
    onRegenerate: () -> Unit,
) {
    val colors = LocalPokatColors.current
    val context = LocalContext.current
    var expanded by remember { mutableStateOf(false) }

    val mood = when {
        turn.errorText != null -> MascotMood.ERROR
        isLast && pendingApproval != null -> MascotMood.APPROVAL
        activeToolSummary != null -> MascotMood.WORKING
        turn.isStreaming && turn.content.isNotEmpty() -> MascotMood.STREAMING
        turn.isStreaming || (isLast && isRunningOverall) -> MascotMood.THINKING
        else -> MascotMood.IDLE
    }

    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        PokatMascot(
            size = 28.dp,
            mood = mood,
            animateIdle = isLast,
            modifier = Modifier.padding(top = 2.dp),
        )
        Column(modifier = Modifier.weight(1f)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text("Pokat", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
                Text(modelLabel, fontSize = 11.5.sp, color = colors.inkMuted)
            }

            val hasActivity = turn.thinking.isNotEmpty() || turn.toolResults.isNotEmpty() || turn.isStreaming || activeToolSummary != null
            if (hasActivity) {
                Spacer(Modifier.height(4.dp))
                val secs = (turn.thinkingMs / 1000.0).roundToInt().coerceAtLeast(1)
                val headerText = when {
                    activeToolSummary != null -> activeToolSummary
                    turn.isStreaming && turn.content.isEmpty() -> "생각 중..."
                    turn.toolResults.isNotEmpty() && turn.thinking.isEmpty() -> "도구 ${turn.toolResults.size}개 실행함"
                    else -> "${secs}초 동안 생각"
                }
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .clickable { expanded = !expanded }
                        .padding(vertical = 2.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Text(
                        text = headerText,
                        fontSize = 12.5.sp,
                        color = if (activeToolSummary != null || (turn.isStreaming && turn.content.isEmpty())) PokatBrand else colors.inkMuted,
                        fontWeight = FontWeight.Medium,
                    )
                    Icon(
                        PokatIcons.ChevronDown,
                        contentDescription = null,
                        tint = colors.inkMuted,
                        modifier = Modifier.size(14.dp),
                    )
                }
                if (expanded) {
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = colors.surfaceAlt,
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(top = 6.dp, bottom = 6.dp),
                    ) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            if (turn.thinking.isNotBlank()) {
                                Text(
                                    text = turn.thinking,
                                    fontSize = 12.sp,
                                    color = colors.inkSub,
                                    lineHeight = 17.sp,
                                )
                            }
                            for (tr in turn.toolResults) {
                                Column {
                                    Text(
                                        text = "${tr.name} - ${tr.summary}",
                                        fontSize = 11.5.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = if (tr.ok) colors.ink else colors.danger,
                                    )
                                    if (tr.output.isNotBlank()) {
                                        Text(
                                            text = tr.output.take(500),
                                            fontSize = 11.sp,
                                            fontFamily = FontFamily.Monospace,
                                            color = colors.inkSub,
                                            lineHeight = 15.sp,
                                        )
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (turn.content.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                Text(
                    text = formatSimpleMarkdown(turn.content, colors.surfaceAlt),
                    fontSize = 14.5.sp,
                    color = colors.ink,
                    lineHeight = 22.sp,
                )
            }

            if (turn.errorText != null) {
                Spacer(Modifier.height(6.dp))
                Surface(
                    shape = RoundedCornerShape(12.dp),
                    color = colors.dangerBg,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Text(
                        text = turn.errorText,
                        fontSize = 12.5.sp,
                        color = colors.danger,
                        modifier = Modifier.padding(12.dp),
                    )
                }
            }

            if (turn.isStopped) {
                Spacer(Modifier.height(4.dp))
                Text("응답을 중지했습니다", fontSize = 11.5.sp, color = colors.inkMuted)
            }

            if (!turn.isStreaming && turn.content.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                    IconButton(
                        onClick = {
                            (context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager)
                                ?.setPrimaryClip(ClipData.newPlainText("Pokat", turn.content))
                        },
                        modifier = Modifier.size(30.dp),
                    ) {
                        Icon(PokatIcons.Copy, contentDescription = "복사", tint = colors.inkMuted, modifier = Modifier.size(15.dp))
                    }
                    if (isLast && !isRunningOverall) {
                        IconButton(onClick = onRegenerate, modifier = Modifier.size(30.dp)) {
                            Icon(PokatIcons.Refresh, contentDescription = "다시 생성", tint = colors.inkMuted, modifier = Modifier.size(15.dp))
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ApprovalCard(
    request: ApprovalRequest,
    onDecision: (ApprovalDecision) -> Unit,
) {
    val colors = LocalPokatColors.current
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = colors.surface,
        border = BorderStroke(1.dp, PokatBrand.copy(alpha = 0.45f)),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(14.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(PokatIcons.Shield, contentDescription = null, tint = PokatBrand, modifier = Modifier.size(17.dp))
                Text(request.title, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = colors.ink)
            }
            Spacer(Modifier.height(6.dp))
            Text(
                text = request.detail.take(280),
                fontSize = 11.5.sp,
                fontFamily = FontFamily.Monospace,
                color = colors.inkSub,
            )
            Spacer(Modifier.height(10.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = { onDecision(ApprovalDecision.APPROVE) },
                    shape = RoundedCornerShape(10.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = PokatBrand),
                    modifier = Modifier.weight(1f),
                ) {
                    Text("승인", color = Color.White, fontSize = 13.sp)
                }
                OutlinedButton(
                    onClick = { onDecision(ApprovalDecision.APPROVE_SESSION) },
                    shape = RoundedCornerShape(10.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    Text("이 대화 허용", color = colors.ink, fontSize = 12.sp, maxLines = 1)
                }
                OutlinedButton(
                    onClick = { onDecision(ApprovalDecision.DENY) },
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text("거부", color = colors.danger, fontSize = 13.sp)
                }
            }
        }
    }
}

@Composable
private fun OnDeviceStatusBanner(
    downloadState: OnDeviceDownloadState,
    loadingModelId: String?,
    onCancel: () -> Unit,
) {
    val colors = LocalPokatColors.current
    val isDownloading = downloadState.active
    val progress = if (isDownloading && downloadState.totalBytes > 0L) {
        (downloadState.downloadedBytes.toFloat() / downloadState.totalBytes.toFloat()).coerceIn(0f, 1f)
    } else null
    val title = if (isDownloading) {
        downloadState.statusText.ifBlank { "${downloadState.label} 준비 중..." }
    } else {
        "${formatModelDisplayName(loadingModelId.orEmpty())} 모델 불러오는 중..."
    }
    Surface(
        shape = RoundedCornerShape(16.dp),
        color = if (colors.isDark) Color(0xCC1E242E) else Color(0xF2FFFFFF),
        border = BorderStroke(1.dp, colors.border),
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(modifier = Modifier.padding(horizontal = 14.dp, vertical = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.SpaceBetween, modifier = Modifier.fillMaxWidth()) {
                Text(title, fontSize = 12.5.sp, fontWeight = FontWeight.Medium, color = colors.ink, modifier = Modifier.weight(1f))
                if (isDownloading) {
                    Text(
                        text = "취소",
                        fontSize = 12.sp,
                        color = colors.danger,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier.clickable { onCancel() }.padding(start = 10.dp),
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
            if (progress != null) {
                LinearProgressIndicator(
                    progress = { progress },
                    color = PokatBrand,
                    trackColor = colors.surfaceAlt,
                    modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(999.dp)),
                )
            } else {
                LinearProgressIndicator(
                    color = PokatBrand,
                    trackColor = colors.surfaceAlt,
                    modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(999.dp)),
                )
            }
        }
    }
}

private fun formatSimpleMarkdown(text: String, codeBg: Color): AnnotatedString {
    val lines = text.split('\n')
    return buildAnnotatedString {
        lines.forEachIndexed { lineIdx, rawLine ->
            val headingMatch = Regex("^#{1,6}\\s+(.*)$").matchEntire(rawLine)
            if (headingMatch != null) {
                val start = length
                appendInlineMarkdown(headingMatch.groupValues[1], codeBg)
                addStyle(SpanStyle(fontWeight = FontWeight.Bold), start, length)
            } else {
                appendInlineMarkdown(rawLine, codeBg)
            }
            if (lineIdx < lines.lastIndex) append('\n')
        }
    }
}

private fun AnnotatedString.Builder.appendInlineMarkdown(line: String, codeBg: Color) {
    var i = 0
    while (i < line.length) {
        if (line.startsWith("**", i)) {
            val end = line.indexOf("**", i + 2)
            if (end > i + 2) {
                val start = length
                append(line.substring(i + 2, end))
                addStyle(SpanStyle(fontWeight = FontWeight.Bold), start, length)
                i = end + 2
                continue
            }
        }
        if (line[i] == '`') {
            val end = line.indexOf('`', i + 1)
            if (end > i + 1) {
                val start = length
                append(line.substring(i + 1, end))
                addStyle(
                    SpanStyle(fontFamily = FontFamily.Monospace, background = codeBg),
                    start,
                    length,
                )
                i = end + 1
                continue
            }
        }
        append(line[i])
        i++
    }
}
