package com.pokat.assistant

import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.pokat.assistant.agent.PokatViewModel
import com.pokat.assistant.model.ThemeMode
import com.pokat.assistant.ui.screens.FirstRunSetupScreen
import com.pokat.assistant.ui.screens.MainChatScreen
import com.pokat.assistant.ui.screens.PcRemoteScreen
import com.pokat.assistant.ui.screens.SettingsScreen
import com.pokat.assistant.ui.theme.PokatTheme

class MainActivity : ComponentActivity() {
    private val vm: PokatViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            val uiState by vm.state.collectAsState()
            val isDark = uiState.settings.theme == ThemeMode.DARK

            LaunchedEffect(isDark) {
                enableEdgeToEdge(
                    statusBarStyle = if (isDark) {
                        SystemBarStyle.dark(Color.TRANSPARENT)
                    } else {
                        SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                    },
                    navigationBarStyle = if (isDark) {
                        SystemBarStyle.dark(Color.TRANSPARENT)
                    } else {
                        SystemBarStyle.light(Color.TRANSPARENT, Color.TRANSPARENT)
                    },
                )
            }

            PokatTheme(themeMode = uiState.settings.theme) {
                when {
                    uiState.showOnboarding -> FirstRunSetupScreen(
                        settings = uiState.settings,
                        device = uiState.device,
                        ollamaStatus = uiState.ollamaStatus,
                        downloadState = uiState.downloadState,
                        installedModelIds = uiState.onDeviceRuntime.installedModelIds,
                        accessibilityEnabled = uiState.accessibilityEnabled,
                        onRefreshOllama = { vm.refreshOllamaStatus(it) },
                        onDownloadOnDeviceModel = { vm.downloadOnDeviceModel(it) },
                        onCancelDownload = { vm.cancelModelDownload() },
                        onToggleTheme = { vm.toggleTheme() },
                        onComplete = { vm.completeOnboarding(it) },
                    )
                    uiState.showPcRemote -> PcRemoteScreen(
                        uiState = uiState,
                        remoteState = uiState.pcRemoteState,
                        onClose = { vm.openPcRemote(false) },
                        onDiscover = { vm.discoverRemotePcs() },
                        onPair = { url, pin -> vm.pairRemotePc(url, pin) },
                        onDisconnect = { vm.disconnectRemotePc() },
                        onRefreshScreen = { vm.refreshPcScreen() },
                        onToggleAutoRefresh = { vm.setPcAutoRefresh(it) },
                        onClickScreen = { nx, ny, action -> vm.sendPcClick(nx, ny, action) },
                        onScrollScreen = { dy -> vm.sendPcScroll(dy) },
                        onTypeText = { text, enter -> vm.sendPcType(text, enter) },
                        onSendHotkey = { keys -> vm.sendPcHotkey(keys) },
                        onRunCommand = { cmd -> vm.runPcTerminalCommand(cmd) },
                        onSwitchToPcAi = { vm.switchToPcRemoteAi() },
                    )
                    uiState.showSettings -> SettingsScreen(
                        uiState = uiState,
                        onClose = { vm.openSettings(false) },
                        onRefreshOllama = { vm.refreshOllamaStatus(it) },
                        onSaveProvider = { pid, cfg ->
                            vm.updateProviderConfig(pid) { cfg }
                            vm.selectProvider(pid)
                        },
                        onSelectOnDeviceModel = { vm.selectOnDeviceModel(it) },
                        onDownloadOnDeviceModel = { vm.downloadOnDeviceModel(it) },
                        onCancelDownload = { vm.cancelModelDownload() },
                        onDeleteOnDeviceModel = { vm.deleteOnDeviceModel(it) },
                        onSelectApprovalMode = { vm.selectApprovalMode(it) },
                        onSelectReasoningEffort = { vm.selectReasoningEffort(it) },
                        onToggleTool = { key, enabled ->
                            vm.updateSettings { s ->
                                when (key) {
                                    "apps" -> s.copy(enableApps = enabled)
                                    "web" -> s.copy(enableWebSearch = enabled)
                                    "shell" -> s.copy(enableShell = enabled)
                                    "screen" -> s.copy(enableScreenControl = enabled)
                                    else -> s
                                }
                            }
                        },
                        onToggleTheme = { vm.toggleTheme() },
                        onDeleteMemory = { vm.deleteMemory(it) },
                        onReopenOnboarding = { vm.reopenOnboarding() },
                    )
                    else -> MainChatScreen(
                        uiState = uiState,
                        onSend = { vm.sendMessage(it) },
                        onStop = { vm.stopGeneration() },
                        onNewChat = { vm.startNewChat() },
                        onSelectThread = { vm.selectThread(it) },
                        onDeleteThread = { vm.deleteThread(it) },
                        onSelectOnDeviceModel = { vm.selectOnDeviceModel(it) },
                        onDownloadOnDeviceModel = { vm.downloadOnDeviceModel(it) },
                        onCancelDownload = { vm.cancelModelDownload() },
                        onSelectOllamaModel = { vm.selectOllamaModel(it) },
                        onSwitchToOnDevice = {
                            vm.selectOnDeviceModel(uiState.settings.providers[com.pokat.assistant.model.ProviderId.ON_DEVICE]?.model ?: "pebble-mini")
                        },
                        onSelectReasoningEffort = { vm.selectReasoningEffort(it) },
                        onSelectApprovalMode = { vm.selectApprovalMode(it) },
                        onToggleTool = { key, enabled ->
                            vm.updateSettings { s ->
                                when (key) {
                                    "apps" -> s.copy(enableApps = enabled)
                                    "web" -> s.copy(enableWebSearch = enabled)
                                    "shell" -> s.copy(enableShell = enabled)
                                    "screen" -> s.copy(enableScreenControl = enabled)
                                    else -> s
                                }
                            }
                        },
                        onToggleTheme = { vm.toggleTheme() },
                        onOpenSettings = { vm.openSettings(true) },
                        onOpenPcRemote = { vm.openPcRemote(true) },
                        onSwitchToPcRemoteAi = { vm.switchToPcRemoteAi() },
                        onApprovalDecision = { vm.decideApproval(it) },
                        onRegenerateLast = { vm.regenerateLast() },
                    )
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        vm.refreshRuntimeStatus()
    }

    @Suppress("DEPRECATION")
    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_UI_HIDDEN || level >= TRIM_MEMORY_RUNNING_LOW) {
            vm.onLowMemoryTrim()
        }
    }
}
