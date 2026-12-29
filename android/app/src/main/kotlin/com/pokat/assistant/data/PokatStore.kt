package com.pokat.assistant.data

import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.StatFs
import com.pokat.assistant.model.ApprovalMode
import com.pokat.assistant.model.ChatMessage
import com.pokat.assistant.model.ChatThread
import com.pokat.assistant.model.DeviceProfile
import com.pokat.assistant.model.MemoryItem
import com.pokat.assistant.model.PcRemoteConfig
import com.pokat.assistant.model.PokatSettings
import com.pokat.assistant.model.ProviderConfig
import com.pokat.assistant.model.ProviderId
import com.pokat.assistant.model.ReasoningEffort
import com.pokat.assistant.model.RiskLevel
import com.pokat.assistant.model.ThemeMode
import com.pokat.assistant.model.ToolCall
import com.pokat.assistant.model.ToolResult
import com.pokat.assistant.model.defaultProviderConfigs
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import kotlin.math.roundToInt

class PokatStore(private val context: Context) {
    private val settingsFile: File get() = File(context.filesDir, "settings.json")
    private val threadsFile: File get() = File(context.filesDir, "threads.json")
    private val memoriesFile: File get() = File(context.filesDir, "memories.json")
    private val lock = Any()

    fun loadSettings(): PokatSettings = synchronized(lock) {
        if (!settingsFile.exists()) return PokatSettings()
        return runCatching {
            val obj = JSONObject(settingsFile.readText(Charsets.UTF_8))
            val defaults = defaultProviderConfigs().toMutableMap()
            val pObj = obj.optJSONObject("providers")
            if (pObj != null) {
                for (pid in ProviderId.entries) {
                    val item = pObj.optJSONObject(pid.id) ?: continue
                    defaults[pid] = ProviderConfig(
                        apiKey = item.optString("apiKey", ""),
                        baseUrl = item.optString("baseUrl", pid.defaultBaseUrl).ifBlank { pid.defaultBaseUrl },
                        model = item.optString("model", pid.defaultModel).ifBlank { pid.defaultModel },
                    )
                }
            }
            val pcObj = obj.optJSONObject("pcRemote")
            val pcRemote = if (pcObj != null) {
                PcRemoteConfig(
                    baseUrl = pcObj.optString("baseUrl", ""),
                    token = pcObj.optString("token", ""),
                    hostName = pcObj.optString("hostName", ""),
                )
            } else {
                PcRemoteConfig()
            }
            PokatSettings(
                provider = ProviderId.fromId(obj.optString("provider")),
                providers = defaults,
                pcRemote = pcRemote,
                approvalMode = ApprovalMode.fromId(obj.optString("approvalMode")),
                reasoningEffort = ReasoningEffort.fromId(obj.optString("reasoningEffort")),
                theme = ThemeMode.fromId(obj.optString("theme")),
                onboardingCompleted = obj.optBoolean("onboardingCompleted", false),
                enableShell = obj.optBoolean("enableShell", true),
                enableScreenControl = obj.optBoolean("enableScreenControl", true),
                enableWebSearch = obj.optBoolean("enableWebSearch", true),
                enableApps = obj.optBoolean("enableApps", true),
                enablePcRemoteTools = obj.optBoolean("enablePcRemoteTools", true),
                maxAgentSteps = obj.optInt("maxAgentSteps", 8).coerceIn(2, 16),
            )
        }.getOrElse { PokatSettings() }
    }

    fun saveSettings(settings: PokatSettings) = synchronized(lock) {
        val obj = JSONObject().apply {
            put("provider", settings.provider.id)
            put("providers", JSONObject().apply {
                for (pid in ProviderId.entries) {
                    val cfg = settings.providers[pid] ?: ProviderConfig(
                        baseUrl = pid.defaultBaseUrl,
                        model = pid.defaultModel,
                    )
                    put(pid.id, JSONObject().apply {
                        put("apiKey", cfg.apiKey)
                        put("baseUrl", cfg.baseUrl)
                        put("model", cfg.model)
                    })
                }
            })
            put("pcRemote", JSONObject().apply {
                put("baseUrl", settings.pcRemote.baseUrl)
                put("token", settings.pcRemote.token)
                put("hostName", settings.pcRemote.hostName)
            })
            put("approvalMode", settings.approvalMode.id)
            put("reasoningEffort", settings.reasoningEffort.id)
            put("theme", settings.theme.id)
            put("onboardingCompleted", settings.onboardingCompleted)
            put("enableShell", settings.enableShell)
            put("enableScreenControl", settings.enableScreenControl)
            put("enableWebSearch", settings.enableWebSearch)
            put("enableApps", settings.enableApps)
            put("enablePcRemoteTools", settings.enablePcRemoteTools)
            put("maxAgentSteps", settings.maxAgentSteps)
        }
        settingsFile.writeText(obj.toString(), Charsets.UTF_8)
    }

    fun loadThreads(): List<ChatThread> = synchronized(lock) {
        if (!threadsFile.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(threadsFile.readText(Charsets.UTF_8))
            buildList {
                for (i in 0 until arr.length()) {
                    val t = arr.optJSONObject(i) ?: continue
                    val msgsArr = t.optJSONArray("messages") ?: JSONArray()
                    val msgs = buildList {
                        for (j in 0 until msgsArr.length()) {
                            val m = msgsArr.optJSONObject(j) ?: continue
                            val callsArr = m.optJSONArray("toolCalls") ?: JSONArray()
                            val calls = buildList {
                                for (k in 0 until callsArr.length()) {
                                    val c = callsArr.optJSONObject(k) ?: continue
                                    add(
                                        ToolCall(
                                            id = c.optString("id"),
                                            name = c.optString("name"),
                                            argsJson = c.optString("argsJson", "{}"),
                                            thoughtSignature = c.optString("thoughtSignature").ifBlank { null },
                                        )
                                    )
                                }
                            }
                            val resArr = m.optJSONArray("toolResults") ?: JSONArray()
                            val results = buildList {
                                for (k in 0 until resArr.length()) {
                                    val r = resArr.optJSONObject(k) ?: continue
                                    val risk = runCatching {
                                        RiskLevel.valueOf(r.optString("risk", "SAFE_READ"))
                                    }.getOrDefault(RiskLevel.SAFE_READ)
                                    add(
                                        ToolResult(
                                            callId = r.optString("callId"),
                                            name = r.optString("name"),
                                            ok = r.optBoolean("ok", true),
                                            summary = r.optString("summary"),
                                            output = r.optString("output"),
                                            risk = risk,
                                            running = false,
                                        )
                                    )
                                }
                            }
                            add(
                                ChatMessage(
                                    id = m.optString("id"),
                                    role = m.optString("role", "user"),
                                    content = m.optString("content"),
                                    createdAt = m.optLong("createdAt", System.currentTimeMillis()),
                                    thinking = m.optString("thinking"),
                                    thinkingMs = m.optLong("thinkingMs", 0L),
                                    status = m.optString("status", "done").let {
                                        if (it == "streaming") "stopped" else it
                                    },
                                    errorText = m.optString("errorText").ifBlank { null },
                                    stoppedAfterSec = if (m.has("stoppedAfterSec")) m.optInt("stoppedAfterSec") else null,
                                    toolCalls = calls,
                                    toolResults = results,
                                )
                            )
                        }
                    }
                    add(
                        ChatThread(
                            id = t.optString("id"),
                            title = t.optString("title", "새 채팅"),
                            createdAt = t.optLong("createdAt", System.currentTimeMillis()),
                            updatedAt = t.optLong("updatedAt", System.currentTimeMillis()),
                            messages = msgs,
                            autoApproveSession = t.optBoolean("autoApproveSession", false),
                        )
                    )
                }
            }.sortedByDescending { it.updatedAt }
        }.getOrElse { emptyList() }
    }

    fun saveThreads(threads: List<ChatThread>) = synchronized(lock) {
        val arr = JSONArray()
        for (t in threads.take(80)) {
            val msgsArr = JSONArray()
            for (m in t.messages.takeLast(120)) {
                val callsArr = JSONArray()
                for (c in m.toolCalls) {
                    callsArr.put(JSONObject().apply {
                        put("id", c.id)
                        put("name", c.name)
                        put("argsJson", c.argsJson)
                        if (c.thoughtSignature != null) put("thoughtSignature", c.thoughtSignature)
                    })
                }
                val resArr = JSONArray()
                for (r in m.toolResults) {
                    resArr.put(JSONObject().apply {
                        put("callId", r.callId)
                        put("name", r.name)
                        put("ok", r.ok)
                        put("summary", r.summary)
                        put("output", r.output.take(4000))
                        put("risk", r.risk.name)
                    })
                }
                msgsArr.put(JSONObject().apply {
                    put("id", m.id)
                    put("role", m.role)
                    put("content", m.content)
                    put("createdAt", m.createdAt)
                    put("thinking", m.thinking)
                    put("thinkingMs", m.thinkingMs)
                    put("status", m.status)
                    if (m.errorText != null) put("errorText", m.errorText)
                    if (m.stoppedAfterSec != null) put("stoppedAfterSec", m.stoppedAfterSec)
                    if (callsArr.length() > 0) put("toolCalls", callsArr)
                    if (resArr.length() > 0) put("toolResults", resArr)
                })
            }
            arr.put(JSONObject().apply {
                put("id", t.id)
                put("title", t.title)
                put("createdAt", t.createdAt)
                put("updatedAt", t.updatedAt)
                put("messages", msgsArr)
                put("autoApproveSession", t.autoApproveSession)
            })
        }
        threadsFile.writeText(arr.toString(), Charsets.UTF_8)
    }

    fun loadMemories(): List<MemoryItem> = synchronized(lock) {
        if (!memoriesFile.exists()) return emptyList()
        return runCatching {
            val arr = JSONArray(memoriesFile.readText(Charsets.UTF_8))
            buildList {
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val content = o.optString("content").trim()
                    if (content.isNotEmpty()) {
                        add(
                            MemoryItem(
                                id = o.optString("id"),
                                category = o.optString("category", "preference"),
                                content = content,
                                createdAt = o.optLong("createdAt", System.currentTimeMillis()),
                            )
                        )
                    }
                }
            }
        }.getOrElse { emptyList() }
    }

    fun saveMemories(items: List<MemoryItem>) = synchronized(lock) {
        val arr = JSONArray()
        for (m in items.takeLast(60)) {
            arr.put(JSONObject().apply {
                put("id", m.id)
                put("category", m.category)
                put("content", m.content)
                put("createdAt", m.createdAt)
            })
        }
        memoriesFile.writeText(arr.toString(), Charsets.UTF_8)
    }

    fun readDeviceProfile(): DeviceProfile {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
        val mi = ActivityManager.MemoryInfo()
        am.getMemoryInfo(mi)
        val totalRam = ((mi.totalMem / 1_073_741_824.0) * 10.0).roundToInt() / 10.0
        val availRam = ((mi.availMem / 1_073_741_824.0) * 10.0).roundToInt() / 10.0

        val stat = StatFs(Environment.getDataDirectory().path)
        val freeStorage = ((stat.availableBytes / 1_073_741_824.0) * 10.0).roundToInt() / 10.0
        val totalStorage = ((stat.totalBytes / 1_073_741_824.0) * 10.0).roundToInt() / 10.0

        val batIntent = runCatching {
            context.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        }.getOrNull()
        val level = batIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = batIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = batIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val pct = if (level >= 0 && scale > 0) ((level * 100f) / scale).roundToInt() else -1
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL

        val dm = context.resources.displayMetrics
        val is64 = runCatching { Build.SUPPORTED_64_BIT_ABIS.isNotEmpty() }.getOrDefault(true)
        val cores = runCatching { Runtime.getRuntime().availableProcessors().coerceAtLeast(1) }.getOrDefault(4)
        return DeviceProfile(
            manufacturer = Build.MANUFACTURER.orEmpty().replaceFirstChar { it.uppercase() }.ifBlank { "Android" },
            model = Build.MODEL.orEmpty().ifBlank { "Device" },
            androidVersion = Build.VERSION.RELEASE ?: "",
            sdkInt = Build.VERSION.SDK_INT,
            totalRamGb = totalRam,
            availRamGb = availRam,
            freeStorageGb = freeStorage,
            totalStorageGb = totalStorage,
            batteryPercent = pct,
            isCharging = charging,
            screenResolution = "${dm.widthPixels}x${dm.heightPixels}",
            is64Bit = is64,
            cpuCores = cores,
        )
    }
}
