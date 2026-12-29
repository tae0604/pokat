package com.pokat.assistant.tools

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.AlarmClock
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import com.pokat.assistant.data.PokatStore
import com.pokat.assistant.model.MemoryItem
import com.pokat.assistant.model.PokatSettings
import com.pokat.assistant.model.ProviderId
import com.pokat.assistant.model.RiskLevel
import com.pokat.assistant.model.ToolCall
import com.pokat.assistant.model.ToolResult
import com.pokat.assistant.remote.PcRemoteClient
import com.pokat.assistant.service.PokatAccessibilityService
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder
import java.net.URLEncoder
import java.util.concurrent.TimeUnit

class AndroidTools(
    private val context: Context,
    private val store: PokatStore,
    private val onMemoryAdded: (MemoryItem) -> Unit,
) {
    private val pcRemote = PcRemoteClient()
    fun buildSchema(settings: PokatSettings): JSONArray {
        val arr = JSONArray()
        fun addTool(name: String, description: String, props: JSONObject, required: List<String> = emptyList()) {
            arr.put(JSONObject().apply {
                put("type", "function")
                put("function", JSONObject().apply {
                    put("name", name)
                    put("description", description)
                    put("parameters", JSONObject().apply {
                        put("type", "object")
                        put("properties", props)
                        if (required.isNotEmpty()) put("required", JSONArray(required))
                    })
                })
            })
        }

        addTool("device_info", "Android 기기 모델, OS 버전, RAM, 저장 공간, 배터리 정보를 조회합니다.", JSONObject())
        addTool("clipboard_read", "현재 클립보드 텍스트를 읽습니다.", JSONObject())
        addTool(
            "clipboard_write",
            "클립보드에 텍스트를 복사합니다.",
            JSONObject().put("text", JSONObject().put("type", "string").put("description", "복사할 텍스트")),
            listOf("text"),
        )
        addTool(
            "send_notification",
            "휴대폰 상단에 알림을 표시합니다.",
            JSONObject()
                .put("title", JSONObject().put("type", "string"))
                .put("body", JSONObject().put("type", "string")),
            listOf("title", "body"),
        )
        addTool(
            "set_timer",
            "Android 타이머를 설정합니다.",
            JSONObject()
                .put("seconds", JSONObject().put("type", "integer").put("description", "타이머 초"))
                .put("label", JSONObject().put("type", "string").put("description", "타이머 이름")),
            listOf("seconds"),
        )
        addTool(
            "set_alarm",
            "Android 알람을 설정합니다.",
            JSONObject()
                .put("hour", JSONObject().put("type", "integer").put("description", "0~23시"))
                .put("minute", JSONObject().put("type", "integer").put("description", "0~59분"))
                .put("label", JSONObject().put("type", "string")),
            listOf("hour", "minute"),
        )
        addTool(
            "save_memory",
            "사용자 선호나 기억할 내용을 장기 기억에 저장합니다.",
            JSONObject()
                .put("category", JSONObject().put("type", "string").put("description", "preference | fact | skill | correction"))
                .put("content", JSONObject().put("type", "string")),
            listOf("content"),
        )
        addTool("list_memories", "저장된 장기 기억 목록을 조회합니다.", JSONObject())

        if (settings.enableApps) {
            addTool("list_installed_apps", "설치된 실행 가능 앱 목록을 조회합니다.", JSONObject())
            addTool(
                "open_app",
                "앱 이름이나 패키지명으로 Android 앱을 실행합니다. URL을 같이 넘기면 해당 앱으로 링크를 엽니다.",
                JSONObject()
                    .put("name", JSONObject().put("type", "string").put("description", "앱 이름 또는 패키지명 (예: 유튜브, 크롬, 설정)"))
                    .put("url", JSONObject().put("type", "string").put("description", "선택 URL")),
                listOf("name"),
            )
            addTool(
                "open_url",
                "기본 브라우저 또는 연결된 앱으로 URL을 엽니다.",
                JSONObject().put("url", JSONObject().put("type", "string")),
                listOf("url"),
            )
        }

        if (settings.enableWebSearch) {
            addTool(
                "web_search",
                "최신 정보, 날씨, 뉴스, 문서를 웹에서 검색합니다.",
                JSONObject().put("query", JSONObject().put("type", "string")),
                listOf("query"),
            )
            addTool(
                "web_fetch",
                "특정 웹 페이지 URL의 본문 텍스트를 읽어옵니다.",
                JSONObject().put("url", JSONObject().put("type", "string")),
                listOf("url"),
            )
        }

        if (settings.enableShell) {
            addTool(
                "run_shell",
                "Android 로컬 셸(sh) 명령을 실행합니다. 위험한 삭제 명령은 사용자 승인이 필요합니다.",
                JSONObject().put("command", JSONObject().put("type", "string")),
                listOf("command"),
            )
        }

        if (settings.enableScreenControl) {
            addTool(
                "inspect_screen",
                "접근성 서비스를 통해 현재 화면 요소와 0~1000 정규화 좌표를 조회합니다.",
                JSONObject().put("filter", JSONObject().put("type", "string")),
            )
            addTool(
                "tap_screen",
                "0~1000 정규화 좌표로 화면을 터치합니다.",
                JSONObject()
                    .put("x", JSONObject().put("type", "number"))
                    .put("y", JSONObject().put("type", "number")),
                listOf("x", "y"),
            )
            addTool(
                "swipe_screen",
                "0~1000 정규화 좌표로 화면을 스와이프합니다.",
                JSONObject()
                    .put("x1", JSONObject().put("type", "number"))
                    .put("y1", JSONObject().put("type", "number"))
                    .put("x2", JSONObject().put("type", "number"))
                    .put("y2", JSONObject().put("type", "number")),
                listOf("x1", "y1", "x2", "y2"),
            )
            addTool(
                "type_text",
                "포커스된 입력칸에 텍스트를 입력합니다.",
                JSONObject().put("text", JSONObject().put("type", "string")),
                listOf("text"),
            )
            addTool(
                "press_key",
                "시스템 탐색 동작을 실행합니다 (back | home | recents | notifications).",
                JSONObject().put("key", JSONObject().put("type", "string")),
                listOf("key"),
            )
        }
        if (settings.pcRemote.token.isNotBlank() &&
            (settings.provider == ProviderId.PC_REMOTE || settings.enablePcRemoteTools)
        ) {
            addTool("pc_status", "연결된 Windows PC의 상태, 해상도, 활성 창, 하드웨어 정보를 조회합니다.", JSONObject())
            addTool(
                "pc_run_command",
                "연결된 Windows PC에서 PowerShell 명령을 실행합니다.",
                JSONObject().put("command", JSONObject().put("type", "string")),
                listOf("command"),
            )
            addTool(
                "pc_open_app",
                "연결된 Windows PC에서 앱이나 URL을 엽니다.",
                JSONObject().put("target", JSONObject().put("type", "string")),
                listOf("target"),
            )
            addTool(
                "pc_click",
                "연결된 Windows PC 화면의 0~1000 정규화 좌표를 클릭합니다.",
                JSONObject()
                    .put("x", JSONObject().put("type", "number"))
                    .put("y", JSONObject().put("type", "number"))
                    .put("button", JSONObject().put("type", "string")),
                listOf("x", "y"),
            )
            addTool(
                "pc_type",
                "연결된 Windows PC에 텍스트를 입력합니다.",
                JSONObject()
                    .put("text", JSONObject().put("type", "string"))
                    .put("pressEnter", JSONObject().put("type", "boolean")),
                listOf("text"),
            )
            addTool(
                "pc_hotkey",
                "연결된 Windows PC에 단축키(예: ctrl, c)를 전송합니다.",
                JSONObject().put("keys", JSONObject().put("type", "array").put("items", JSONObject().put("type", "string"))),
                listOf("keys"),
            )
        }
        return arr
    }

    fun classifyRisk(call: ToolCall): RiskLevel {
        return when (call.name) {
            "device_info", "list_installed_apps", "web_search", "web_fetch",
            "clipboard_read", "list_memories", "save_memory", "inspect_screen", "pc_status" -> RiskLevel.SAFE_READ
            "pc_run_command" -> {
                val cmd = runCatching { JSONObject(call.argsJson).optString("command") }.getOrDefault("").lowercase()
                if (cmd.contains("remove-item") || cmd.contains("rm ") || cmd.contains("del ") || cmd.contains("format ") || cmd.contains("shutdown")) {
                    RiskLevel.HIGH_RISK
                } else {
                    RiskLevel.NORMAL_WRITE
                }
            }
            "run_shell" -> {
                val cmd = runCatching { JSONObject(call.argsJson).optString("command") }.getOrDefault("").lowercase()
                if (cmd.contains("rm ") || cmd.contains("reboot") || cmd.contains("pm uninstall") || cmd.contains("settings put")) {
                    RiskLevel.HIGH_RISK
                } else {
                    RiskLevel.NORMAL_WRITE
                }
            }
            "tap_screen", "swipe_screen", "type_text" -> RiskLevel.NORMAL_WRITE
            else -> RiskLevel.NORMAL_WRITE
        }
    }

    fun describeTool(call: ToolCall): String {
        val args = runCatching { JSONObject(call.argsJson) }.getOrElse { JSONObject() }
        return when (call.name) {
            "device_info" -> "기기 정보 확인"
            "list_installed_apps" -> "설치된 앱 목록 확인"
            "open_app" -> "앱 열기: ${args.optString("name")}"
            "open_url" -> "URL 열기: ${args.optString("url")}"
            "web_search" -> "웹 검색: ${args.optString("query")}"
            "web_fetch" -> "웹 페이지 읽기"
            "run_shell" -> "셸 실행: ${args.optString("command").take(48)}"
            "clipboard_read" -> "클립보드 읽기"
            "clipboard_write" -> "클립보드 복사"
            "set_timer" -> "타이머 설정 (${args.optInt("seconds")}초)"
            "set_alarm" -> "알람 설정 (${args.optInt("hour")}:${args.optInt("minute").toString().padStart(2, '0')})"
            "send_notification" -> "알림 보내기: ${args.optString("title")}"
            "save_memory" -> "기억 저장"
            "list_memories" -> "기억 목록 조회"
            "inspect_screen" -> "화면 요소 분석"
            "tap_screen" -> "화면 터치 (${args.optInt("x")}, ${args.optInt("y")})"
            "swipe_screen" -> "화면 스와이프"
            "type_text" -> "텍스트 입력"
            "press_key" -> "탐색 키: ${args.optString("key")}"
            "pc_status" -> "PC 상태 확인"
            "pc_run_command" -> "PC 터미널: ${args.optString("command").take(48)}"
            "pc_open_app" -> "PC 앱 열기: ${args.optString("target")}"
            "pc_click" -> "PC 클릭 (${args.optInt("x")}, ${args.optInt("y")})"
            "pc_type" -> "PC 텍스트 입력"
            "pc_hotkey" -> "PC 단축키 전송"
            else -> call.name
        }
    }

    suspend fun execute(call: ToolCall): ToolResult = withContext(Dispatchers.IO) {
        val args = runCatching { JSONObject(call.argsJson) }.getOrElse { JSONObject() }
        val risk = classifyRisk(call)
        try {
            when (call.name) {
                "device_info" -> {
                    val d = store.readDeviceProfile()
                    val json = JSONObject().apply {
                        put("manufacturer", d.manufacturer)
                        put("model", d.model)
                        put("android", "Android ${d.androidVersion} (API ${d.sdkInt})")
                        put("ram", "${d.availRamGb} / ${d.totalRamGb} GB 여유")
                        put("storage", "${d.freeStorageGb} / ${d.totalStorageGb} GB 여유")
                        put("battery", if (d.batteryPercent >= 0) "${d.batteryPercent}% (${if (d.isCharging) "충전 중" else "배터리"})" else "알 수 없음")
                        put("resolution", d.screenResolution)
                    }.toString(2)
                    ToolResult(call.id, call.name, true, "${d.model} (배터리 ${d.batteryPercent}%)", json, risk)
                }
                "list_installed_apps" -> {
                    val apps = queryLaunchableApps().take(60)
                    val out = apps.joinToString("\n") { "${it.first} (${it.second})" }
                    ToolResult(call.id, call.name, true, "앱 ${apps.size}개 확인", out, risk)
                }
                "open_app" -> openApp(call.id, args.optString("name"), args.optString("url"), risk)
                "open_url" -> openUrl(call.id, args.optString("url"), risk)
                "web_search" -> webSearch(call.id, args.optString("query"), risk)
                "web_fetch" -> webFetch(call.id, args.optString("url"), risk)
                "run_shell" -> runShell(call.id, args.optString("command"), risk)
                "clipboard_read" -> readClipboard(call.id, risk)
                "clipboard_write" -> writeClipboard(call.id, args.optString("text"), risk)
                "set_timer" -> setTimer(call.id, args.optInt("seconds", 60), args.optString("label"), risk)
                "set_alarm" -> setAlarm(call.id, args.optInt("hour", 7), args.optInt("minute", 0), args.optString("label"), risk)
                "send_notification" -> sendNotification(call.id, args.optString("title", "Pokat"), args.optString("body"), risk)
                "save_memory" -> {
                    val content = args.optString("content").trim()
                    val cat = args.optString("category", "preference").ifBlank { "preference" }
                    if (content.isEmpty()) {
                        ToolResult(call.id, call.name, false, "저장할 내용이 비어 있습니다", risk = risk)
                    } else {
                        val item = MemoryItem(category = cat, content = content)
                        onMemoryAdded(item)
                        ToolResult(call.id, call.name, true, "기억에 저장함", content, risk)
                    }
                }
                "list_memories" -> {
                    val mems = store.loadMemories()
                    val out = if (mems.isEmpty()) "저장된 기억이 없습니다." else mems.joinToString("\n") { "[${it.category}] ${it.content}" }
                    ToolResult(call.id, call.name, true, "기억 ${mems.size}건 조회", out, risk)
                }
                "inspect_screen" -> {
                    val svc = PokatAccessibilityService.instance
                        ?: return@withContext missingAccessibilityResult(call.id, call.name, risk)
                    val out = svc.inspectScreenNodes(args.optString("filter").ifBlank { null })
                    ToolResult(call.id, call.name, true, "화면 요소 분석 완료", out, risk)
                }
                "tap_screen" -> {
                    val svc = PokatAccessibilityService.instance
                        ?: return@withContext missingAccessibilityResult(call.id, call.name, risk)
                    val ok = svc.tapNormalized(args.optDouble("x", 500.0), args.optDouble("y", 500.0))
                    ToolResult(call.id, call.name, ok, if (ok) "화면 터치 완료" else "화면 터치 실패", risk = risk)
                }
                "swipe_screen" -> {
                    val svc = PokatAccessibilityService.instance
                        ?: return@withContext missingAccessibilityResult(call.id, call.name, risk)
                    val ok = svc.swipeNormalized(
                        args.optDouble("x1", 500.0),
                        args.optDouble("y1", 700.0),
                        args.optDouble("x2", 500.0),
                        args.optDouble("y2", 250.0),
                    )
                    ToolResult(call.id, call.name, ok, if (ok) "스와이프 완료" else "스와이프 실패", risk = risk)
                }
                "type_text" -> {
                    val svc = PokatAccessibilityService.instance
                        ?: return@withContext missingAccessibilityResult(call.id, call.name, risk)
                    val ok = svc.typeTextInFocused(args.optString("text"))
                    ToolResult(call.id, call.name, ok, if (ok) "텍스트 입력 완료" else "입력 가능한 칸을 찾지 못했습니다", risk = risk)
                }
                "press_key" -> {
                    val svc = PokatAccessibilityService.instance
                        ?: return@withContext missingAccessibilityResult(call.id, call.name, risk)
                    val key = args.optString("key")
                    val ok = svc.pressGlobal(key)
                    ToolResult(call.id, call.name, ok, if (ok) "$key 실행 완료" else "지원하지 않는 키: $key", risk = risk)
                }
                "pc_status" -> {
                    val cfg = store.loadSettings().pcRemote
                    if (cfg.token.isBlank()) {
                        ToolResult(call.id, call.name, false, "PC 리모트 미연결", "설정 또는 PC 리모트 메뉴에서 먼저 연결하세요.", risk)
                    } else {
                        val st = pcRemote.fetchStatus(cfg.baseUrl, cfg.token)
                        ToolResult(
                            call.id, call.name, st.ok,
                            if (st.ok) "${st.hostname} 연결됨" else (st.error ?: "PC 상태 조회 실패"),
                            if (st.ok) "호스트: ${st.hostname}\n해상도: ${st.screenWidth}x${st.screenHeight}\n활성 창: ${st.activeWindow}\nOllama 모델: ${st.ollamaModels.joinToString(", ")}" else st.error.orEmpty(),
                            risk,
                        )
                    }
                }
                "pc_run_command" -> {
                    val cfg = store.loadSettings().pcRemote
                    if (cfg.token.isBlank()) {
                        ToolResult(call.id, call.name, false, "PC 리모트 미연결", risk = risk)
                    } else {
                        val cmd = args.optString("command")
                        val res = pcRemote.runCommand(cfg.baseUrl, cfg.token, cmd)
                        val body = buildString {
                            if (res.stdout.isNotBlank()) append(res.stdout.trim())
                            if (res.stderr.isNotBlank()) {
                                if (isNotEmpty()) append("\n")
                                append(res.stderr.trim())
                            }
                            if (res.error != null) append(res.error)
                        }.take(3500).ifBlank { "(출력 없음)" }
                        ToolResult(
                            call.id, call.name, res.ok,
                            if (res.ok) "PC 명령 완료 (${res.durationMs}ms)" else (res.error ?: "종료 코드 ${res.exitCode}"),
                            body, risk,
                        )
                    }
                }
                "pc_open_app" -> {
                    val cfg = store.loadSettings().pcRemote
                    if (cfg.token.isBlank()) ToolResult(call.id, call.name, false, "PC 리모트 미연결", risk = risk)
                    else {
                        val target = args.optString("target").ifBlank { args.optString("name") }
                        val res = pcRemote.sendComputerAction(cfg.baseUrl, cfg.token, JSONObject().put("action", "open_app").put("target", target))
                        ToolResult(call.id, call.name, res.isSuccess, if (res.isSuccess) "PC 앱 실행: $target" else (res.exceptionOrNull()?.message ?: "실행 실패"), risk = risk)
                    }
                }
                "pc_click" -> {
                    val cfg = store.loadSettings().pcRemote
                    if (cfg.token.isBlank()) ToolResult(call.id, call.name, false, "PC 리모트 미연결", risk = risk)
                    else {
                        val res = pcRemote.sendComputerAction(
                            cfg.baseUrl, cfg.token,
                            JSONObject().put("action", "click")
                                .put("x", args.optDouble("x", 500.0))
                                .put("y", args.optDouble("y", 500.0))
                                .put("button", args.optString("button", "left")),
                        )
                        ToolResult(call.id, call.name, res.isSuccess, if (res.isSuccess) "PC 클릭 완료" else (res.exceptionOrNull()?.message ?: "클릭 실패"), risk = risk)
                    }
                }
                "pc_type" -> {
                    val cfg = store.loadSettings().pcRemote
                    if (cfg.token.isBlank()) ToolResult(call.id, call.name, false, "PC 리모트 미연결", risk = risk)
                    else {
                        val res = pcRemote.sendComputerAction(
                            cfg.baseUrl, cfg.token,
                            JSONObject().put("action", "type")
                                .put("text", args.optString("text"))
                                .put("pressEnter", args.optBoolean("pressEnter", false)),
                        )
                        ToolResult(call.id, call.name, res.isSuccess, if (res.isSuccess) "PC 입력 완료" else (res.exceptionOrNull()?.message ?: "입력 실패"), risk = risk)
                    }
                }
                "pc_hotkey" -> {
                    val cfg = store.loadSettings().pcRemote
                    if (cfg.token.isBlank()) ToolResult(call.id, call.name, false, "PC 리모트 미연결", risk = risk)
                    else {
                        val keys = args.optJSONArray("keys") ?: JSONArray()
                        val res = pcRemote.sendComputerAction(
                            cfg.baseUrl, cfg.token,
                            JSONObject().put("action", "hotkey").put("keys", keys),
                        )
                        ToolResult(call.id, call.name, res.isSuccess, if (res.isSuccess) "PC 단축키 전송 완료" else (res.exceptionOrNull()?.message ?: "단축키 실패"), risk = risk)
                    }
                }
                else -> ToolResult(call.id, call.name, false, "알 수 없는 도구: ${call.name}", risk = risk)
            }
        } catch (e: Exception) {
            ToolResult(call.id, call.name, false, e.message ?: "실행 실패", e.toString(), risk)
        }
    }

    private fun missingAccessibilityResult(callId: String, name: String, risk: RiskLevel) =
        ToolResult(
            callId = callId,
            name = name,
            ok = false,
            summary = "접근성 권한 필요",
            output = "화면 제어를 사용하려면 Android 설정 > 접근성 > 설치된 앱 > 'Pokat 화면 제어'를 켜 주세요.",
            risk = risk,
        )

    private fun queryLaunchableApps(): List<Pair<String, String>> {
        val pm = context.packageManager
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            pm.queryIntentActivities(intent, PackageManager.ResolveInfoFlags.of(0))
        } else {
            @Suppress("DEPRECATION")
            pm.queryIntentActivities(intent, 0)
        }
        return resolved.map {
            val label = it.loadLabel(pm).toString()
            label to it.activityInfo.packageName
        }.distinctBy { it.second }.sortedBy { it.first.lowercase() }
    }

    private fun openApp(callId: String, rawName: String, rawUrl: String, risk: RiskLevel): ToolResult {
        val name = rawName.trim()
        val lower = name.lowercase()
        val aliases = mapOf(
            "유튜브" to "com.google.android.youtube",
            "youtube" to "com.google.android.youtube",
            "크롬" to "com.android.chrome",
            "chrome" to "com.android.chrome",
            "설정" to "com.android.settings",
            "settings" to "com.android.settings",
            "브레이브" to "com.brave.browser",
            "brave" to "com.brave.browser",
            "카카오톡" to "com.kakao.talk",
            "카톡" to "com.kakao.talk",
            "카메라" to "camera",
            "지도" to "com.google.android.apps.maps",
        )
        val mapped = aliases[lower]
        val apps = queryLaunchableApps()
        val pkg = when {
            mapped != null && apps.any { it.second.equals(mapped, ignoreCase = true) } -> mapped
            apps.any { it.second.equals(name, ignoreCase = true) } -> name
            else -> apps.firstOrNull {
                it.first.lowercase().contains(lower) || it.second.lowercase().contains(lower)
            }?.second ?: mapped
        }

        if (rawUrl.isNotBlank()) {
            val normalizedUrl = if (rawUrl.startsWith("http")) rawUrl else "https://$rawUrl"
            val viewIntent = Intent(Intent.ACTION_VIEW, Uri.parse(normalizedUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                if (!pkg.isNullOrBlank() && pkg.contains(".")) setPackage(pkg)
            }
            return runCatching {
                context.startActivity(viewIntent)
                ToolResult(callId, "open_app", true, "$name 로 링크 열기 완료", normalizedUrl, risk)
            }.getOrElse {
                openUrl(callId, normalizedUrl, risk)
            }
        }

        if (pkg == "camera") {
            val camIntent = Intent(android.provider.MediaStore.INTENT_ACTION_STILL_IMAGE_CAMERA).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        return try {
            context.startActivity(camIntent)
            ToolResult(callId, "open_app", true, "카메라 실행 완료", risk = risk)
        } catch (_: ActivityNotFoundException) {
            ToolResult(callId, "open_app", false, "이 기기에서 카메라 앱을 열 수 없습니다", risk = risk)
        }
        }

        if (pkg.isNullOrBlank()) {
            return ToolResult(callId, "open_app", false, "'$name' 앱을 찾지 못했습니다", risk = risk)
        }
        val launchIntent = context.packageManager.getLaunchIntentForPackage(pkg)?.apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        } ?: return ToolResult(callId, "open_app", false, "$pkg 실행 인텐트를 찾지 못했습니다", risk = risk)

        return try {
            context.startActivity(launchIntent)
            ToolResult(callId, "open_app", true, "$name 실행 완료", pkg, risk)
        } catch (_: ActivityNotFoundException) {
            ToolResult(callId, "open_app", false, "'$name' 앱을 열 수 없습니다", pkg, risk)
        }
    }

    private fun openUrl(callId: String, rawUrl: String, risk: RiskLevel): ToolResult {
        val url = rawUrl.trim().let { if (it.startsWith("http")) it else "https://$it" }
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            context.startActivity(intent)
            ToolResult(callId, "open_url", true, "링크 열기 완료", url, risk)
        } catch (_: ActivityNotFoundException) {
            ToolResult(callId, "open_url", false, "링크를 열 브라우저 앱이 없습니다", url, risk)
        }
    }

    private fun webSearch(callId: String, query: String, risk: RiskLevel): ToolResult {
        if (query.isBlank()) return ToolResult(callId, "web_search", false, "검색어가 비어 있습니다", risk = risk)
        val enc = URLEncoder.encode(query, "UTF-8")
        val conn = (URL("https://html.duckduckgo.com/html/?q=$enc").openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 8000
            readTimeout = 10_000
            setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")
        }
        val html = try {
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
        val linkRegex = Regex("""<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>(.*?)</a>""", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE))
        val snippetRegex = Regex("""<a[^>]*class="result__snippet"[^>]*>(.*?)</a>""", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE))
        val links = linkRegex.findAll(html).take(6).toList()
        val snippets = snippetRegex.findAll(html).take(6).toList()
        if (links.isEmpty()) {
            return ToolResult(callId, "web_search", true, "검색 결과 없음", "검색 결과가 없습니다: $query", risk)
        }
        val out = buildString {
            links.forEachIndexed { idx, m ->
                val rawHref = decodeEntities(m.groupValues[1])
                val url = Regex("uddg=([^&]+)").find(rawHref)?.groupValues?.get(1)
                    ?.let { runCatching { URLDecoder.decode(it, "UTF-8") }.getOrDefault(rawHref) }
                    ?: rawHref
                val title = stripTags(m.groupValues[2])
                val snip = snippets.getOrNull(idx)?.groupValues?.get(1)?.let { stripTags(it) }.orEmpty()
                append("${idx + 1}. $title\n   $url\n")
                if (snip.isNotEmpty()) append("   $snip\n")
            }
        }
        return ToolResult(callId, "web_search", true, "검색 결과 ${links.size}건", out.trim(), risk)
    }

    private fun webFetch(callId: String, rawUrl: String, risk: RiskLevel): ToolResult {
        val url = rawUrl.trim().let { if (it.startsWith("http")) it else "https://$it" }
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "GET"
            connectTimeout = 8000
            readTimeout = 10_000
            setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36")
        }
        val html = try {
            conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
        } finally {
            conn.disconnect()
        }
        val cleaned = html
            .replace(Regex("<script[^>]*>.*?</script>", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE)), " ")
            .replace(Regex("<style[^>]*>.*?</style>", setOf(RegexOption.DOT_MATCHES_ALL, RegexOption.IGNORE_CASE)), " ")
            .let { stripTags(it) }
            .replace(Regex("\\s+"), " ")
            .trim()
            .take(3500)
        return ToolResult(callId, "web_fetch", true, "본문 ${cleaned.length}자 읽음", cleaned, risk)
    }

    private fun runShell(callId: String, command: String, risk: RiskLevel): ToolResult {
        if (command.isBlank()) return ToolResult(callId, "run_shell", false, "명령이 비어 있습니다", risk = risk)
        val proc = ProcessBuilder("sh", "-c", command).redirectErrorStream(true).start()
        val finished = proc.waitFor(10, TimeUnit.SECONDS)
        if (!finished) {
            proc.destroyForcibly()
            return ToolResult(callId, "run_shell", false, "명령 시간 초과 (10초)", risk = risk)
        }
        val output = proc.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }.take(3500).trim()
        val code = proc.exitValue()
        return ToolResult(
            callId = callId,
            name = "run_shell",
            ok = code == 0,
            summary = if (code == 0) "종료 코드 0" else "종료 코드 $code",
            output = output.ifEmpty { "(출력 없음)" },
            risk = risk,
        )
    }

    private fun readClipboard(callId: String, risk: RiskLevel): ToolResult {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val txt = cm.primaryClip?.getItemAt(0)?.coerceToText(context)?.toString().orEmpty()
        return ToolResult(callId, "clipboard_read", true, if (txt.isEmpty()) "클립보드 비어 있음" else "텍스트 ${txt.length}자 읽음", txt, risk)
    }

    private fun writeClipboard(callId: String, text: String, risk: RiskLevel): ToolResult {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        cm.setPrimaryClip(ClipData.newPlainText("Pokat", text))
        return ToolResult(callId, "clipboard_write", true, "클립보드에 복사함", text.take(200), risk)
    }

    private fun setTimer(callId: String, seconds: Int, label: String, risk: RiskLevel): ToolResult {
        val intent = Intent(AlarmClock.ACTION_SET_TIMER).apply {
            putExtra(AlarmClock.EXTRA_LENGTH, seconds.coerceAtLeast(1))
            if (label.isNotBlank()) putExtra(AlarmClock.EXTRA_MESSAGE, label)
            putExtra(AlarmClock.EXTRA_SKIP_UI, false)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            context.startActivity(intent)
            ToolResult(callId, "set_timer", true, "${seconds}초 타이머 요청 완료", risk = risk)
        } catch (_: ActivityNotFoundException) {
            ToolResult(callId, "set_timer", false, "이 기기에 타이머를 지원하는 시계 앱이 없습니다", risk = risk)
        }
    }

    private fun setAlarm(callId: String, hour: Int, minute: Int, label: String, risk: RiskLevel): ToolResult {
        val intent = Intent(AlarmClock.ACTION_SET_ALARM).apply {
            putExtra(AlarmClock.EXTRA_HOUR, hour.coerceIn(0, 23))
            putExtra(AlarmClock.EXTRA_MINUTES, minute.coerceIn(0, 59))
            if (label.isNotBlank()) putExtra(AlarmClock.EXTRA_MESSAGE, label)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        return try {
            context.startActivity(intent)
            ToolResult(callId, "set_alarm", true, "${hour}:${minute.toString().padStart(2, '0')} 알람 요청 완료", risk = risk)
        } catch (_: ActivityNotFoundException) {
            ToolResult(callId, "set_alarm", false, "이 기기에 알람을 지원하는 시계 앱이 없습니다", risk = risk)
        }
    }

    private fun sendNotification(callId: String, title: String, body: String, risk: RiskLevel): ToolResult {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            val granted = ContextCompat.checkSelfPermission(context, android.Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
            if (!granted) {
                return ToolResult(callId, "send_notification", false, "알림 권한이 필요합니다", "Android 설정에서 Pokat 알림 권한을 허용해 주세요.", risk)
            }
        }
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "pokat_assistant"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(channelId, "Pokat 알림", NotificationManager.IMPORTANCE_DEFAULT)
            nm.createNotificationChannel(ch)
        }
        val notif = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .build()
        nm.notify((System.currentTimeMillis() and 0xFFFFFF).toInt(), notif)
        return ToolResult(callId, "send_notification", true, "알림 표시 완료", "$title: $body", risk)
    }

    companion object {
        fun decodeEntities(s: String): String = s
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace("&nbsp;", " ")

        fun stripTags(s: String): String =
            decodeEntities(s.replace(Regex("<[^>]+>"), " ")).replace(Regex("\\s+"), " ").trim()
    }
}
