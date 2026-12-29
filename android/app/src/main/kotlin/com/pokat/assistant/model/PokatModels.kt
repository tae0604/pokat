package com.pokat.assistant.model

import java.util.UUID

enum class ProviderId(val id: String, val label: String, val defaultBaseUrl: String, val defaultModel: String) {
    ON_DEVICE("on_device", "기기 내 AI (오프라인)", "", "pebble-mini"),
    PC_REMOTE("pc_remote", "PC 리모트 AI", "", "pebble-pro"),
    OLLAMA("ollama", "Ollama (PC 연결)", "http://127.0.0.1:11434", "pebble-pro"),
    GEMINI("gemini", "Google Gemini", "https://generativelanguage.googleapis.com", "gemini-2.5-flash"),
    OPENAI("openai", "OpenAI 호환", "https://api.openai.com", "gpt-4o-mini"),
    LMSTUDIO("lmstudio", "LM Studio", "http://127.0.0.1:1234", "local-model");

    companion object {
        fun fromId(raw: String?): ProviderId =
            entries.firstOrNull { it.id.equals(raw?.trim(), ignoreCase = true) } ?: ON_DEVICE
    }
}

enum class ApprovalMode(val id: String, val label: String, val desc: String) {
    ASK("ask", "승인 요청", "셸 명령과 화면 조작 전 항상 확인합니다"),
    SMART("smart", "나 대신 승인", "안전한 조회는 바로 실행하고 위험한 작업에만 확인합니다"),
    AUTO("auto", "전체 액세스", "확인 없이 모든 도구를 바로 실행합니다");

    companion object {
        fun fromId(raw: String?): ApprovalMode =
            entries.firstOrNull { it.id.equals(raw?.trim(), ignoreCase = true) } ?: SMART
    }
}

enum class ReasoningEffort(val id: String, val label: String) {
    INSTANT("instant", "Instant"),
    LOW("low", "Low"),
    MEDIUM("medium", "Medium"),
    HIGH("high", "High");

    companion object {
        fun fromId(raw: String?): ReasoningEffort =
            entries.firstOrNull { it.id.equals(raw?.trim(), ignoreCase = true) } ?: LOW
    }
}

enum class ThemeMode(val id: String) {
    LIGHT("light"),
    DARK("dark");

    companion object {
        fun fromId(raw: String?): ThemeMode =
            entries.firstOrNull { it.id.equals(raw?.trim(), ignoreCase = true) } ?: LIGHT
    }
}

enum class RiskLevel { SAFE_READ, NORMAL_WRITE, HIGH_RISK }

enum class MascotMood { IDLE, THINKING, WORKING, STREAMING, APPROVAL, DONE, ERROR }

data class ProviderConfig(
    val apiKey: String = "",
    val baseUrl: String = "",
    val model: String = "",
)

data class PcRemoteConfig(
    val baseUrl: String = "",
    val token: String = "",
    val hostName: String = "",
)

data class PokatSettings(
    val provider: ProviderId = ProviderId.ON_DEVICE,
    val providers: Map<ProviderId, ProviderConfig> = defaultProviderConfigs(),
    val pcRemote: PcRemoteConfig = PcRemoteConfig(),
    val approvalMode: ApprovalMode = ApprovalMode.SMART,
    val reasoningEffort: ReasoningEffort = ReasoningEffort.LOW,
    val theme: ThemeMode = ThemeMode.LIGHT,
    val onboardingCompleted: Boolean = false,
    val enableShell: Boolean = true,
    val enableScreenControl: Boolean = true,
    val enableWebSearch: Boolean = true,
    val enableApps: Boolean = true,
    val enablePcRemoteTools: Boolean = true,
    val maxAgentSteps: Int = 8,
) {
    fun activeConfig(): ProviderConfig =
        providers[provider] ?: ProviderConfig(
            baseUrl = provider.defaultBaseUrl,
            model = provider.defaultModel,
        )
}

fun defaultProviderConfigs(): Map<ProviderId, ProviderConfig> = ProviderId.entries.associateWith {
    ProviderConfig(
        apiKey = "",
        baseUrl = it.defaultBaseUrl,
        model = it.defaultModel,
    )
}

data class PebblePreset(
    val id: String,
    val label: String,
    val subtitle: String,
    val sizeGb: Double,
    val recommended: Boolean = false,
)

val PEBBLE_PRESETS = listOf(
    PebblePreset(
        id = "pebble-mini",
        label = "Pebble 1.0 Mini",
        subtitle = "보급형 기기와 저사양 PC 공통 초경량 모델",
        sizeGb = 0.6,
    ),
    PebblePreset(
        id = "pebble-lite",
        label = "Pebble 1.0 Lite",
        subtitle = "가볍고 빠르게 반응하는 공통 경량 모델",
        sizeGb = 1.3,
    ),
    PebblePreset(
        id = "pebble-pro",
        label = "Pebble 1.0 Pro",
        subtitle = "PC와 스마트폰 공통 즉답 및 추론 올라운더",
        sizeGb = 2.7,
        recommended = true,
    ),
    PebblePreset(
        id = "pebble-ultra",
        label = "Pebble 1.0 Ultra",
        subtitle = "복잡한 추론과 작업에 최적화된 PC 전용 최상위 모델",
        sizeGb = 5.8,
    ),
)

data class OnDeviceModelSpec(
    val id: String,
    val label: String,
    val subtitle: String,
    val fileName: String,
    val downloadUrl: String,
    val sizeBytes: Long,
    val sizeLabel: String,
    val minTotalRamGb: Double,
    val recommendedCtx: Int,
    val downloadUrls: List<String> = listOf(downloadUrl),
)

val ON_DEVICE_MODELS = listOf(
    OnDeviceModelSpec(
        id = "pebble-pro",
        label = "Pebble 1.0 Pro",
        subtitle = "PC와 동일한 가중치의 강력한 추론 모델 (RAM 12GB 이상 권장)",
        fileName = "pebble-1.0-pro.gguf",
        downloadUrl = "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-pro.gguf.part1",
        sizeBytes = 2_741_248_992L,
        sizeLabel = "2.6 GB",
        minTotalRamGb = 10.5,
        recommendedCtx = 4096,
        downloadUrls = listOf(
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-pro.gguf.part1",
            "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-pro.gguf.part2",
        ),
    ),
    OnDeviceModelSpec(
        id = "pebble-lite",
        label = "Pebble 1.0 Lite",
        subtitle = "PC와 동일한 가중치의 균형 잡힌 모델 (RAM 6GB 이상 권장)",
        fileName = "pebble-1.0-lite.gguf",
        downloadUrl = "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-lite.gguf",
        sizeBytes = 1_285_213_152L,
        sizeLabel = "1.2 GB",
        minTotalRamGb = 5.5,
        recommendedCtx = 3072,
    ),
    OnDeviceModelSpec(
        id = "pebble-mini",
        label = "Pebble 1.0 Mini",
        subtitle = "보급형 폰과 PC가 공유하는 초경량 모델 (RAM 3GB 이상)",
        fileName = "pebble-1.0-mini.gguf",
        downloadUrl = "https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/pebble-mini.gguf",
        sizeBytes = 534_707_168L,
        sizeLabel = "510 MB",
        minTotalRamGb = 2.5,
        recommendedCtx = 2048,
    ),
)

fun recommendOnDeviceModel(totalRamGb: Double, is64Bit: Boolean = true): OnDeviceModelSpec {
    if (!is64Bit) return ON_DEVICE_MODELS.first { it.id == "pebble-mini" }
    return when {
        totalRamGb >= 10.5 -> ON_DEVICE_MODELS.first { it.id == "pebble-pro" }
        totalRamGb >= 5.5 -> ON_DEVICE_MODELS.first { it.id == "pebble-lite" }
        else -> ON_DEVICE_MODELS.first { it.id == "pebble-mini" }
    }
}

fun findOnDeviceModel(modelId: String): OnDeviceModelSpec {
    val norm = normalizeModelId(modelId)
    return ON_DEVICE_MODELS.firstOrNull { it.id == norm }
        ?: ON_DEVICE_MODELS.first { it.id == "pebble-mini" }
}

fun canRunComfortably(spec: OnDeviceModelSpec, totalRamGb: Double, is64Bit: Boolean = true): Boolean {
    if (!is64Bit && spec.id != "pebble-mini") return false
    return totalRamGb >= spec.minTotalRamGb
}

data class OnDeviceDownloadState(
    val modelId: String = "",
    val label: String = "",
    val active: Boolean = false,
    val downloadedBytes: Long = 0L,
    val totalBytes: Long = 0L,
    val statusText: String = "",
    val error: String? = null,
)

data class OnDeviceRuntimeState(
    val loadedModelId: String? = null,
    val loadingModelId: String? = null,
    val installedModelIds: Set<String> = emptySet(),
    val lastError: String? = null,
)

fun normalizeModelId(model: String): String =
    model.trim().lowercase().removeSuffix(":latest")

fun isHiddenCompanionModel(model: String): Boolean =
    normalizeModelId(model).endsWith("-think")

fun isPebbleWordmarkModel(model: String): Boolean =
    normalizeModelId(model) in setOf("pebble-lite", "pebble-pro", "pebble-ultra")

fun formatModelDisplayName(model: String): String {
    val norm = normalizeModelId(model)
    ON_DEVICE_MODELS.firstOrNull { it.id == norm }?.let { return it.label }
    return PEBBLE_PRESETS.firstOrNull { it.id == norm }?.label ?: model.ifBlank { "Pebble 1.0 Pro" }
}

data class ToolCall(
    val id: String = UUID.randomUUID().toString(),
    val name: String,
    val argsJson: String,
    val thoughtSignature: String? = null,
)

data class ToolResult(
    val callId: String,
    val name: String,
    val ok: Boolean,
    val summary: String,
    val output: String = "",
    val risk: RiskLevel = RiskLevel.SAFE_READ,
    val running: Boolean = false,
)

data class ActivityStep(
    val id: String,
    val isThinking: Boolean,
    val title: String,
    val detail: String,
    val running: Boolean = false,
    val ok: Boolean = true,
)

data class ChatMessage(
    val id: String = UUID.randomUUID().toString(),
    val role: String, // "user" | "assistant" | "tool"
    val content: String = "",
    val createdAt: Long = System.currentTimeMillis(),
    val thinking: String = "",
    val thinkingMs: Long = 0L,
    val status: String = "done", // "done" | "streaming" | "error" | "stopped"
    val errorText: String? = null,
    val stoppedAfterSec: Int? = null,
    val toolCalls: List<ToolCall> = emptyList(),
    val toolResults: List<ToolResult> = emptyList(),
)

data class ChatThread(
    val id: String = UUID.randomUUID().toString(),
    val title: String = "새 채팅",
    val createdAt: Long = System.currentTimeMillis(),
    val updatedAt: Long = System.currentTimeMillis(),
    val messages: List<ChatMessage> = emptyList(),
    val autoApproveSession: Boolean = false,
)

data class MemoryItem(
    val id: String = UUID.randomUUID().toString(),
    val category: String = "preference",
    val content: String,
    val createdAt: Long = System.currentTimeMillis(),
)

data class ApprovalRequest(
    val id: String = UUID.randomUUID().toString(),
    val toolName: String,
    val title: String,
    val detail: String,
    val risk: RiskLevel,
)

enum class ApprovalDecision { APPROVE, APPROVE_SESSION, DENY }

data class DeviceProfile(
    val manufacturer: String,
    val model: String,
    val androidVersion: String,
    val sdkInt: Int,
    val totalRamGb: Double,
    val availRamGb: Double,
    val freeStorageGb: Double,
    val totalStorageGb: Double,
    val batteryPercent: Int,
    val isCharging: Boolean,
    val screenResolution: String,
    val is64Bit: Boolean = true,
    val cpuCores: Int = 4,
)

data class OllamaStatus(
    val checked: Boolean = false,
    val checking: Boolean = false,
    val reachable: Boolean = false,
    val baseUrl: String = "http://127.0.0.1:11434",
    val installedModels: List<String> = emptyList(),
    val error: String? = null,
)
