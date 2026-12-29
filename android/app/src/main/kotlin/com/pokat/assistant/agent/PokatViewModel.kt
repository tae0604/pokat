package com.pokat.assistant.agent

import android.app.Application
import android.graphics.Bitmap
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.pokat.assistant.data.PokatStore
import com.pokat.assistant.local.OnDeviceLlmEngine
import com.pokat.assistant.local.OnDeviceModelManager
import com.pokat.assistant.model.ApprovalDecision
import com.pokat.assistant.model.ApprovalMode
import com.pokat.assistant.model.ApprovalRequest
import com.pokat.assistant.model.ChatMessage
import com.pokat.assistant.model.ChatThread
import com.pokat.assistant.model.DeviceProfile
import com.pokat.assistant.model.MemoryItem
import com.pokat.assistant.model.OllamaStatus
import com.pokat.assistant.model.OnDeviceDownloadState
import com.pokat.assistant.model.OnDeviceRuntimeState
import com.pokat.assistant.model.PcRemoteConfig
import com.pokat.assistant.model.PokatSettings
import com.pokat.assistant.model.ProviderConfig
import com.pokat.assistant.model.ProviderId
import com.pokat.assistant.model.ReasoningEffort
import com.pokat.assistant.model.RiskLevel
import com.pokat.assistant.model.ThemeMode
import com.pokat.assistant.model.ToolResult
import com.pokat.assistant.model.findOnDeviceModel
import com.pokat.assistant.model.formatModelDisplayName
import com.pokat.assistant.model.recommendOnDeviceModel
import com.pokat.assistant.network.LlmClient
import com.pokat.assistant.remote.DiscoveredPc
import com.pokat.assistant.remote.PcRemoteClient
import com.pokat.assistant.service.PokatAccessibilityService
import com.pokat.assistant.tools.AndroidTools
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

data class PcRemoteUiState(
    val discoveredPcs: List<DiscoveredPc> = emptyList(),
    val scanning: Boolean = false,
    val pairing: Boolean = false,
    val loadingScreen: Boolean = false,
    val autoRefresh: Boolean = false,
    val runningCommand: Boolean = false,
    val screenBitmap: Bitmap? = null,
    val activeWindow: String = "",
    val terminalLog: String = "",
    val ollamaModels: List<String> = emptyList(),
    val error: String? = null,
)

data class PokatUiState(
    val settings: PokatSettings = PokatSettings(),
    val threads: List<ChatThread> = emptyList(),
    val activeThreadId: String = "",
    val memories: List<MemoryItem> = emptyList(),
    val device: DeviceProfile? = null,
    val ollamaStatus: OllamaStatus = OllamaStatus(),
    val downloadState: OnDeviceDownloadState = OnDeviceDownloadState(),
    val onDeviceRuntime: OnDeviceRuntimeState = OnDeviceRuntimeState(),
    val pcRemoteState: PcRemoteUiState = PcRemoteUiState(),
    val accessibilityEnabled: Boolean = false,
    val isRunning: Boolean = false,
    val activeToolSummary: String? = null,
    val pendingApproval: ApprovalRequest? = null,
    val showSettings: Boolean = false,
    val showPcRemote: Boolean = false,
    val showOnboarding: Boolean = false,
    val statusBanner: String? = null,
) {
    val activeThread: ChatThread?
        get() = threads.firstOrNull { it.id == activeThreadId } ?: threads.firstOrNull()
}

class PokatViewModel(app: Application) : AndroidViewModel(app) {
    private val store = PokatStore(app)
    private val llm = LlmClient()
    private val pcRemoteClient = PcRemoteClient()
    private val modelManager = OnDeviceModelManager(app)
    private val onDeviceEngine = OnDeviceLlmEngine()
    private val tools = AndroidTools(app, store) { item -> addMemory(item) }

    private var activeJob: Job? = null
    private var downloadJob: Job? = null
    private var approvalDeferred: CompletableDeferred<ApprovalDecision>? = null

    private val _state = MutableStateFlow(PokatUiState())
    val state: StateFlow<PokatUiState> = _state.asStateFlow()

    init {
        val device = store.readDeviceProfile()
        val hasSavedSettings = File(app.filesDir, "settings.json").exists()
        val loadedSettings = if (hasSavedSettings) {
            store.loadSettings()
        } else {
            val rec = recommendOnDeviceModel(device.totalRamGb, device.is64Bit)
            val defaults = PokatSettings().providers.toMutableMap()
            defaults[ProviderId.ON_DEVICE] = ProviderConfig(model = rec.id)
            PokatSettings(
                provider = ProviderId.ON_DEVICE,
                providers = defaults,
                reasoningEffort = if (device.totalRamGb < 5.5) ReasoningEffort.INSTANT else ReasoningEffort.LOW,
            )
        }
        val loadedThreads = store.loadThreads().ifEmpty { listOf(newEmptyThread()) }
        val loadedMemories = store.loadMemories()
        val installed = modelManager.installedModelIds()

        _state.value = PokatUiState(
            settings = loadedSettings,
            threads = loadedThreads,
            activeThreadId = loadedThreads.first().id,
            memories = loadedMemories,
            device = device,
            onDeviceRuntime = OnDeviceRuntimeState(installedModelIds = installed),
            accessibilityEnabled = PokatAccessibilityService.isEnabled,
            showOnboarding = !loadedSettings.onboardingCompleted,
        )
        if (loadedSettings.provider == ProviderId.OLLAMA) {
            refreshOllamaStatus()
        }
    }

    private fun newEmptyThread(): ChatThread = ChatThread(
        id = UUID.randomUUID().toString(),
        title = "새 채팅",
    )

    fun refreshRuntimeStatus() {
        _state.update {
            it.copy(
                device = store.readDeviceProfile(),
                onDeviceRuntime = it.onDeviceRuntime.copy(installedModelIds = modelManager.installedModelIds()),
                accessibilityEnabled = PokatAccessibilityService.isEnabled,
            )
        }
    }

    fun selectOnDeviceModel(modelId: String) {
        val spec = findOnDeviceModel(modelId)
        updateProviderConfig(ProviderId.ON_DEVICE) { it.copy(model = spec.id) }
        updateSettings { it.copy(provider = ProviderId.ON_DEVICE) }
    }

    fun downloadOnDeviceModel(modelId: String) {
        if (downloadJob?.isActive == true) return
        val spec = findOnDeviceModel(modelId)
        selectOnDeviceModel(spec.id)
        downloadJob = viewModelScope.launch {
            val result = modelManager.downloadModel(spec) { progress ->
                _state.update { it.copy(downloadState = progress) }
            }
            val installed = modelManager.installedModelIds()
            _state.update {
                it.copy(
                    onDeviceRuntime = it.onDeviceRuntime.copy(
                        installedModelIds = installed,
                        lastError = result.exceptionOrNull()?.message,
                    ),
                )
            }
            downloadJob = null
        }
    }

    fun cancelModelDownload() {
        modelManager.cancelDownload()
        downloadJob?.cancel()
        downloadJob = null
        _state.update { it.copy(downloadState = OnDeviceDownloadState()) }
    }

    fun deleteOnDeviceModel(modelId: String) {
        val spec = findOnDeviceModel(modelId)
        if (onDeviceEngine.currentLoadedModelId == spec.id) {
            onDeviceEngine.release()
            _state.update { it.copy(onDeviceRuntime = it.onDeviceRuntime.copy(loadedModelId = null)) }
        }
        modelManager.deleteModel(spec.id)
        _state.update {
            it.copy(
                onDeviceRuntime = it.onDeviceRuntime.copy(installedModelIds = modelManager.installedModelIds()),
            )
        }
    }

    fun refreshOllamaStatus(overrideUrl: String? = null) {
        val urlToTry = overrideUrl ?: _state.value.settings.providers[ProviderId.OLLAMA]?.baseUrl
        _state.update { it.copy(ollamaStatus = it.ollamaStatus.copy(checking = true, error = null)) }
        viewModelScope.launch {
            val status = if (!overrideUrl.isNullOrBlank()) {
                llm.fetchOllamaTags(overrideUrl)
            } else {
                llm.probeOllama(urlToTry)
            }
            _state.update { cur ->
                val updated = if (status.reachable && status.baseUrl != cur.settings.providers[ProviderId.OLLAMA]?.baseUrl) {
                    val map = cur.settings.providers.toMutableMap()
                    val prev = map[ProviderId.OLLAMA] ?: ProviderConfig(baseUrl = status.baseUrl, model = "pebble-pro")
                    map[ProviderId.OLLAMA] = prev.copy(baseUrl = status.baseUrl)
                    cur.settings.copy(providers = map).also { store.saveSettings(it) }
                } else {
                    cur.settings
                }
                cur.copy(settings = updated, ollamaStatus = status)
            }
        }
    }

    fun completeOnboarding(newSettings: PokatSettings) {
        val saved = newSettings.copy(onboardingCompleted = true)
        store.saveSettings(saved)
        _state.update { it.copy(settings = saved, showOnboarding = false) }
    }

    fun reopenOnboarding() {
        _state.update { it.copy(showOnboarding = true, showSettings = false) }
    }

    fun openSettings(open: Boolean) {
        if (open) refreshRuntimeStatus()
        _state.update { it.copy(showSettings = open, showPcRemote = if (open) false else it.showPcRemote) }
    }

    fun openPcRemote(open: Boolean) {
        if (open) {
            refreshRuntimeStatus()
            val cfg = _state.value.settings.pcRemote
            if (cfg.token.isNotBlank() && cfg.baseUrl.isNotBlank()) {
                refreshPcStatusAndScreen()
            } else {
                discoverRemotePcs()
            }
        }
        _state.update { it.copy(showPcRemote = open, showSettings = if (open) false else it.showSettings) }
    }

    fun onLowMemoryTrim() {
        if (!_state.value.isRunning && onDeviceEngine.currentLoadedModelId != null) {
            onDeviceEngine.release()
            _state.update { it.copy(onDeviceRuntime = it.onDeviceRuntime.copy(loadedModelId = null)) }
        }
    }

    fun discoverRemotePcs() {
        if (_state.value.pcRemoteState.scanning) return
        _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(scanning = true, error = null)) }
        viewModelScope.launch {
            val pcs = pcRemoteClient.discoverPcs()
            _state.update {
                it.copy(
                    pcRemoteState = it.pcRemoteState.copy(
                        scanning = false,
                        discoveredPcs = pcs,
                        error = if (pcs.isEmpty()) "자동 검색된 PC가 없습니다. 주소를 직접 입력하세요." else null,
                    )
                )
            }
        }
    }

    fun pairRemotePc(rawUrl: String, pin: String) {
        val normalized = PcRemoteClient.normalizeBaseUrl(rawUrl)
        val deviceName = "${_state.value.device?.manufacturer ?: "Android"} ${_state.value.device?.model.orEmpty()}".trim()
        _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(pairing = true, error = null)) }
        viewModelScope.launch {
            val res = pcRemoteClient.pair(normalized, pin, deviceName)
            if (res.ok) {
                updateSettings { s ->
                    s.copy(pcRemote = PcRemoteConfig(baseUrl = normalized, token = res.token, hostName = res.hostname))
                }
                _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(pairing = false, error = null)) }
                refreshPcStatusAndScreen()
            } else {
                _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(pairing = false, error = res.error)) }
            }
        }
    }

    fun disconnectRemotePc() {
        updateSettings { s ->
            val nextProv = if (s.provider == ProviderId.PC_REMOTE) ProviderId.ON_DEVICE else s.provider
            s.copy(provider = nextProv, pcRemote = PcRemoteConfig())
        }
        _state.update { it.copy(pcRemoteState = PcRemoteUiState()) }
    }

    fun switchToPcRemoteAi() {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank()) {
            openPcRemote(true)
            return
        }
        val bestModel = _state.value.pcRemoteState.ollamaModels.firstOrNull { it.contains("pebble-pro") }
            ?: _state.value.pcRemoteState.ollamaModels.firstOrNull()
            ?: "pebble-pro"
        updateProviderConfig(ProviderId.PC_REMOTE) { it.copy(model = bestModel) }
        updateSettings { it.copy(provider = ProviderId.PC_REMOTE) }
        _state.update { it.copy(showPcRemote = false, showSettings = false) }
    }

    private fun refreshPcStatusAndScreen() {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank()) return
        viewModelScope.launch {
            val st = pcRemoteClient.fetchStatus(cfg.baseUrl, cfg.token)
            if (st.ok) {
                _state.update {
                    it.copy(
                        pcRemoteState = it.pcRemoteState.copy(
                            activeWindow = st.activeWindow,
                            ollamaModels = st.ollamaModels,
                            error = null,
                        )
                    )
                }
                refreshPcScreen()
            } else {
                _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(error = st.error)) }
            }
        }
    }

    fun refreshPcScreen() {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank() || _state.value.pcRemoteState.loadingScreen) return
        _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(loadingScreen = true)) }
        viewModelScope.launch {
            val cap = pcRemoteClient.captureScreen(cfg.baseUrl, cfg.token, maxWidth = 1080)
            _state.update {
                it.copy(
                    pcRemoteState = it.pcRemoteState.copy(
                        loadingScreen = false,
                        screenBitmap = if (cap.ok) cap.bitmap else it.pcRemoteState.screenBitmap,
                        activeWindow = cap.activeWindow.ifBlank { it.pcRemoteState.activeWindow },
                        error = if (cap.ok) null else cap.error,
                    )
                )
            }
        }
    }

    fun setPcAutoRefresh(enabled: Boolean) {
        _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(autoRefresh = enabled)) }
    }

    fun sendPcClick(nx: Double, ny: Double, action: String) {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank()) return
        viewModelScope.launch {
            val payload = JSONObject().put("action", action).put("x", nx).put("y", ny)
            val res = pcRemoteClient.sendComputerAction(cfg.baseUrl, cfg.token, payload)
            if (res.isFailure) {
                _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(error = res.exceptionOrNull()?.message)) }
            } else {
                kotlinx.coroutines.delay(250L)
                refreshPcScreen()
            }
        }
    }

    fun sendPcScroll(deltaY: Double) {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank()) return
        viewModelScope.launch {
            pcRemoteClient.sendComputerAction(cfg.baseUrl, cfg.token, JSONObject().put("action", "scroll").put("deltaY", deltaY))
            kotlinx.coroutines.delay(200L)
            refreshPcScreen()
        }
    }

    fun sendPcType(text: String, pressEnter: Boolean) {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank()) return
        viewModelScope.launch {
            val res = pcRemoteClient.sendComputerAction(
                cfg.baseUrl, cfg.token,
                JSONObject().put("action", "type").put("text", text).put("pressEnter", pressEnter),
            )
            if (res.isFailure) {
                _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(error = res.exceptionOrNull()?.message)) }
            } else {
                kotlinx.coroutines.delay(250L)
                refreshPcScreen()
            }
        }
    }

    fun sendPcHotkey(keys: List<String>) {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank()) return
        viewModelScope.launch {
            val res = pcRemoteClient.sendComputerAction(
                cfg.baseUrl, cfg.token,
                JSONObject().put("action", "hotkey").put("keys", JSONArray(keys)),
            )
            if (res.isFailure) {
                _state.update { it.copy(pcRemoteState = it.pcRemoteState.copy(error = res.exceptionOrNull()?.message)) }
            } else {
                kotlinx.coroutines.delay(250L)
                refreshPcScreen()
            }
        }
    }

    fun runPcTerminalCommand(command: String) {
        val cfg = _state.value.settings.pcRemote
        if (cfg.token.isBlank() || _state.value.pcRemoteState.runningCommand) return
        _state.update {
            it.copy(
                pcRemoteState = it.pcRemoteState.copy(
                    runningCommand = true,
                    error = null,
                    terminalLog = (it.pcRemoteState.terminalLog + "\nPS> $command\n").trimStart(),
                )
            )
        }
        viewModelScope.launch {
            val res = pcRemoteClient.runCommand(cfg.baseUrl, cfg.token, command)
            val chunk = buildString {
                if (res.stdout.isNotBlank()) append(res.stdout.trim()).append('\n')
                if (res.stderr.isNotBlank()) append(res.stderr.trim()).append('\n')
                if (res.error != null) append("오류: ").append(res.error).append('\n')
                if (isEmpty()) append("(출력 없음)\n")
            }
            _state.update {
                it.copy(
                    pcRemoteState = it.pcRemoteState.copy(
                        runningCommand = false,
                        terminalLog = (it.pcRemoteState.terminalLog + chunk).takeLast(6000),
                    )
                )
            }
        }
    }

    fun updateSettings(transform: (PokatSettings) -> PokatSettings) {
        _state.update { cur ->
            val next = transform(cur.settings)
            store.saveSettings(next)
            cur.copy(settings = next)
        }
    }

    fun updateProviderConfig(provider: ProviderId, transform: (ProviderConfig) -> ProviderConfig) {
        updateSettings { s ->
            val map = s.providers.toMutableMap()
            val cur = map[provider] ?: ProviderConfig(baseUrl = provider.defaultBaseUrl, model = provider.defaultModel)
            map[provider] = transform(cur)
            s.copy(providers = map)
        }
    }

    fun selectProvider(provider: ProviderId) = updateSettings { it.copy(provider = provider) }

    fun selectOllamaModel(model: String) {
        updateProviderConfig(ProviderId.OLLAMA) { it.copy(model = model) }
        updateSettings { it.copy(provider = ProviderId.OLLAMA) }
    }

    fun selectReasoningEffort(effort: ReasoningEffort) = updateSettings { it.copy(reasoningEffort = effort) }

    fun selectApprovalMode(mode: ApprovalMode) = updateSettings { it.copy(approvalMode = mode) }

    fun toggleTheme() = updateSettings {
        it.copy(theme = if (it.theme == ThemeMode.LIGHT) ThemeMode.DARK else ThemeMode.LIGHT)
    }

    fun startNewChat() {
        stopGeneration()
        val cur = _state.value
        val existingEmpty = cur.threads.firstOrNull { it.messages.isEmpty() }
        if (existingEmpty != null) {
            _state.update { it.copy(activeThreadId = existingEmpty.id, showSettings = false) }
            return
        }
        val t = newEmptyThread()
        val updated = listOf(t) + cur.threads
        store.saveThreads(updated)
        _state.update { it.copy(threads = updated, activeThreadId = t.id, showSettings = false) }
    }

    fun selectThread(id: String) {
        if (id == _state.value.activeThreadId) return
        stopGeneration()
        _state.update { it.copy(activeThreadId = id, showSettings = false) }
    }

    fun deleteThread(id: String) {
        if (id == _state.value.activeThreadId) stopGeneration()
        _state.update { cur ->
            val remaining = cur.threads.filterNot { it.id == id }.ifEmpty { listOf(newEmptyThread()) }
            store.saveThreads(remaining)
            val nextId = if (cur.activeThreadId == id) remaining.first().id else cur.activeThreadId
            cur.copy(threads = remaining, activeThreadId = nextId)
        }
    }

    fun deleteMemory(id: String) {
        _state.update { cur ->
            val next = cur.memories.filterNot { it.id == id }
            store.saveMemories(next)
            cur.copy(memories = next)
        }
    }

    private fun addMemory(item: MemoryItem) {
        _state.update { cur ->
            val deduped = cur.memories.filterNot { it.content.equals(item.content, ignoreCase = true) } + item
            store.saveMemories(deduped)
            cur.copy(memories = deduped)
        }
    }

    fun decideApproval(decision: ApprovalDecision) {
        approvalDeferred?.complete(decision)
        approvalDeferred = null
        _state.update { it.copy(pendingApproval = null) }
    }

    fun stopGeneration() {
        approvalDeferred?.complete(ApprovalDecision.DENY)
        approvalDeferred = null
        llm.cancelActiveRequest()
        onDeviceEngine.cancelActiveGeneration()
        activeJob?.cancel()
        activeJob = null
        _state.update { cur ->
            val tid = cur.activeThreadId
            val threads = cur.threads.map { t ->
                if (t.id != tid) t
                else t.copy(
                    messages = t.messages.map { m ->
                        if (m.status == "streaming") m.copy(status = "stopped") else m
                    }
                )
            }
            store.saveThreads(threads)
            cur.copy(
                threads = threads,
                isRunning = false,
                activeToolSummary = null,
                pendingApproval = null,
            )
        }
    }

    fun regenerateLast() {
        val thread = _state.value.activeThread ?: return
        if (_state.value.isRunning) return
        val lastUserIdx = thread.messages.indexOfLast { it.role == "user" }
        if (lastUserIdx < 0) return
        val lastUserText = thread.messages[lastUserIdx].content
        val trimmed = thread.messages.take(lastUserIdx)
        updateThread(thread.id) { it.copy(messages = trimmed, updatedAt = System.currentTimeMillis()) }
        sendMessage(lastUserText)
    }

    fun sendMessage(rawText: String) {
        val text = rawText.trim()
        if (text.isEmpty() || _state.value.isRunning) return

        val thread = _state.value.activeThread ?: newEmptyThread().also { created ->
            _state.update { it.copy(threads = listOf(created) + it.threads, activeThreadId = created.id) }
        }
        val userMsg = ChatMessage(role = "user", content = text)
        val newTitle = if (thread.messages.isEmpty()) text.take(26) else thread.title
        updateThread(thread.id) {
            it.copy(
                title = newTitle,
                messages = it.messages + userMsg,
                updatedAt = System.currentTimeMillis(),
            )
        }

        val startTime = System.currentTimeMillis()
        _state.update { it.copy(isRunning = true, activeToolSummary = null, pendingApproval = null) }

        activeJob = viewModelScope.launch {
            try {
                runAgentLoop(thread.id, startTime)
            } catch (_: CancellationException) {
                // Handled by stopGeneration()
            } catch (e: Exception) {
                val canceled = !currentCoroutineContext().isActive ||
                    e.message.equals("Canceled", ignoreCase = true) ||
                    e.message.equals("Cancelled", ignoreCase = true)
                if (!canceled) {
                    val errMsg = ChatMessage(
                        role = "assistant",
                        content = "",
                        status = "error",
                        errorText = e.message ?: "응답 생성 중 오류가 발생했습니다.",
                    )
                    appendMessage(thread.id, errMsg)
                }
            } finally {
                _state.update {
                    it.copy(
                        isRunning = false,
                        activeToolSummary = null,
                        pendingApproval = null,
                        onDeviceRuntime = it.onDeviceRuntime.copy(loadingModelId = null),
                    )
                }
                activeJob = null
            }
        }
    }

    private suspend fun runAgentLoop(threadId: String, startedAt: Long) {
        val settings = _state.value.settings
        val device = store.readDeviceProfile()
        val systemPrompt = buildSystemPrompt(settings, device, _state.value.memories)
        val toolsSchema = tools.buildSchema(settings)

        repeat(settings.maxAgentSteps) {
            val thread = _state.value.threads.firstOrNull { it.id == threadId } ?: return
            val assistantId = UUID.randomUUID().toString()
            val stepStart = System.currentTimeMillis()
            val placeholder = ChatMessage(
                id = assistantId,
                role = "assistant",
                content = "",
                status = "streaming",
            )
            appendMessage(threadId, placeholder)

            val contentSb = StringBuilder()
            val thinkingSb = StringBuilder()

            val resp = if (settings.provider == ProviderId.ON_DEVICE) {
                val spec = findOnDeviceModel(settings.activeConfig().model)
                var modelFile = modelManager.modelFile(spec)
                if (!modelManager.isInstalled(spec.id)) {
                    _state.update { it.copy(activeToolSummary = "${spec.label} 다운로드 중...") }
                    val dlResult = modelManager.downloadModel(spec) { progress ->
                        _state.update {
                            it.copy(
                                downloadState = progress,
                                activeToolSummary = progress.statusText.ifBlank { null },
                            )
                        }
                    }
                    _state.update {
                        it.copy(
                            onDeviceRuntime = it.onDeviceRuntime.copy(installedModelIds = modelManager.installedModelIds()),
                        )
                    }
                    modelFile = dlResult.getOrElse { err ->
                        _state.update { it.copy(activeToolSummary = null) }
                        throw IllegalStateException(err.message ?: "${spec.label} 다운로드에 실패했습니다.")
                    }
                }

                if (onDeviceEngine.currentLoadedModelId != spec.id) {
                    _state.update {
                        it.copy(
                            activeToolSummary = "${spec.label} 불러오는 중...",
                            onDeviceRuntime = it.onDeviceRuntime.copy(loadingModelId = spec.id),
                        )
                    }
                    try {
                        onDeviceEngine.ensureLoaded(spec, modelFile, device.totalRamGb)
                    } catch (e: Throwable) {
                        val rec = recommendOnDeviceModel(device.totalRamGb, device.is64Bit)
                        _state.update {
                            it.copy(
                                activeToolSummary = null,
                                onDeviceRuntime = it.onDeviceRuntime.copy(loadingModelId = null, lastError = e.message),
                            )
                        }
                        throw IllegalStateException(
                            "${spec.label} 모델을 실행할 메모리가 부족하거나 로드에 실패했습니다. 이 기기(RAM ${device.totalRamGb} GB)에는 ${rec.label} 모델을 권장합니다."
                        )
                    }
                    _state.update {
                        it.copy(
                            activeToolSummary = null,
                            onDeviceRuntime = it.onDeviceRuntime.copy(
                                loadedModelId = spec.id,
                                loadingModelId = null,
                                lastError = null,
                            ),
                        )
                    }
                }

                onDeviceEngine.streamChat(
                    spec = spec,
                    modelFile = modelFile,
                    settings = settings,
                    systemPrompt = systemPrompt,
                    messages = thread.messages,
                    toolsSchema = toolsSchema,
                    totalRamGb = device.totalRamGb,
                    onThinkingDelta = { d ->
                        thinkingSb.append(d)
                        updateMessage(threadId, assistantId) {
                            it.copy(
                                thinking = thinkingSb.toString(),
                                thinkingMs = System.currentTimeMillis() - stepStart,
                            )
                        }
                    },
                    onContentDelta = { d ->
                        contentSb.append(d)
                        updateMessage(threadId, assistantId) {
                            it.copy(
                                content = contentSb.toString(),
                                thinkingMs = System.currentTimeMillis() - stepStart,
                            )
                        }
                    },
                )
            } else {
                llm.streamChat(
                    settings = settings,
                    systemPrompt = systemPrompt,
                    messages = thread.messages,
                    toolsSchema = toolsSchema,
                    onThinkingDelta = { d ->
                        thinkingSb.append(d)
                        updateMessage(threadId, assistantId) {
                            it.copy(
                                thinking = thinkingSb.toString(),
                                thinkingMs = System.currentTimeMillis() - stepStart,
                            )
                        }
                    },
                    onContentDelta = { d ->
                        contentSb.append(d)
                        updateMessage(threadId, assistantId) {
                            it.copy(
                                content = contentSb.toString(),
                                thinkingMs = System.currentTimeMillis() - stepStart,
                            )
                        }
                    },
                )
            }

            val elapsedMs = System.currentTimeMillis() - stepStart
            updateMessage(threadId, assistantId) {
                it.copy(
                    content = resp.content,
                    thinking = resp.thinking,
                    thinkingMs = elapsedMs,
                    toolCalls = resp.toolCalls,
                    status = "done",
                )
            }

            if (resp.toolCalls.isEmpty()) {
                return
            }

            val results = mutableListOf<ToolResult>()
            var sessionAuto = _state.value.threads.firstOrNull { it.id == threadId }?.autoApproveSession ?: false

            for (tc in resp.toolCalls) {
                val risk = tools.classifyRisk(tc)
                val summaryTitle = tools.describeTool(tc)
                val needsApproval = when (settings.approvalMode) {
                    ApprovalMode.AUTO -> false
                    ApprovalMode.ASK -> risk != RiskLevel.SAFE_READ && !sessionAuto
                    ApprovalMode.SMART -> risk == RiskLevel.HIGH_RISK && !sessionAuto
                }

                if (needsApproval) {
                    val req = ApprovalRequest(
                        toolName = tc.name,
                        title = summaryTitle,
                        detail = tc.argsJson,
                        risk = risk,
                    )
                    val deferred = CompletableDeferred<ApprovalDecision>()
                    approvalDeferred = deferred
                    _state.update { it.copy(pendingApproval = req, activeToolSummary = null) }
                    val decision = deferred.await()
                    if (decision == ApprovalDecision.DENY) {
                        results.add(
                            ToolResult(
                                callId = tc.id,
                                name = tc.name,
                                ok = false,
                                summary = "사용자가 거부함",
                                output = "사용자가 해당 작업을 거부했습니다.",
                                risk = risk,
                            )
                        )
                        continue
                    }
                    if (decision == ApprovalDecision.APPROVE_SESSION) {
                        sessionAuto = true
                        updateThread(threadId) { it.copy(autoApproveSession = true) }
                    }
                }

                _state.update { it.copy(activeToolSummary = summaryTitle) }
                val r = tools.execute(tc)
                results.add(r)
            }

            _state.update { it.copy(activeToolSummary = null) }
            val toolMsg = ChatMessage(role = "tool", toolResults = results)
            appendMessage(threadId, toolMsg)

            if ((System.currentTimeMillis() - startedAt) > 120_000L) return
        }
    }

    private fun buildSystemPrompt(
        settings: PokatSettings,
        d: DeviceProfile,
        memories: List<MemoryItem>,
    ): String {
        val modelLabel = formatModelDisplayName(settings.activeConfig().model)
        if (settings.provider == ProviderId.ON_DEVICE) {
            return "You are $modelLabel, Pokat's offline Android assistant on ${d.manufacturer} ${d.model} (Android ${d.androidVersion}, battery ${d.batteryPercent}%). Always answer concisely in Korean unless the user explicitly asks for another language. Use <tool_call> only when a device tool is needed."
        }
        val memBlock = if (memories.isEmpty()) {
            ""
        } else {
            "\n저장된 사용자 기억:\n" + memories.takeLast(12).joinToString("\n") { "- [${it.category}] ${it.content}" }
        }
        val a11yState = if (PokatAccessibilityService.isEnabled) "활성화됨" else "비활성화됨"
        return """
            당신은 $modelLabel — Pokat Android 로컬 AI 모바일 비서입니다.
            - 간결하고 자연스러운 한국어로 답하세요.
            - 현재 기기: ${d.manufacturer} ${d.model}, Android ${d.androidVersion} (API ${d.sdkInt}), RAM ${d.availRamGb}/${d.totalRamGb} GB, 배터리 ${d.batteryPercent}%, 화면 ${d.screenResolution}, 접근성 화면 제어 $a11yState.
            - 기기 정보, 배터리, 앱 실행, 링크 열기, 웹 검색, 타이머/알람, 알림, 클립보드, 셸 명령을 요청받으면 알맞은 도구를 직접 호출해 실제 결과로 답하세요.
            - 화면 터치/스크롤 전에는 inspect_screen으로 0~1000 정규화 좌표를 먼저 확인하세요. 접근성이 꺼져 있으면 설정에서 'Pokat 화면 제어'를 켜도록 친절히 안내하세요.
            - 사용자가 선호나 기억할 내용을 말하면 save_memory로 저장하세요.$memBlock
        """.trimIndent()
    }

    private fun updateThread(id: String, transform: (ChatThread) -> ChatThread) {
        _state.update { cur ->
            val next = cur.threads.map { if (it.id == id) transform(it) else it }
                .sortedByDescending { it.updatedAt }
            store.saveThreads(next)
            cur.copy(threads = next)
        }
    }

    private fun appendMessage(threadId: String, msg: ChatMessage) {
        updateThread(threadId) { it.copy(messages = it.messages + msg, updatedAt = System.currentTimeMillis()) }
    }

    private fun updateMessage(threadId: String, msgId: String, transform: (ChatMessage) -> ChatMessage) {
        _state.update { cur ->
            val next = cur.threads.map { t ->
                if (t.id != threadId) t
                else t.copy(messages = t.messages.map { m -> if (m.id == msgId) transform(m) else m })
            }
            cur.copy(threads = next)
        }
    }

    override fun onCleared() {
        modelManager.cancelDownload()
        llm.cancelActiveRequest()
        onDeviceEngine.release()
        super.onCleared()
    }
}
