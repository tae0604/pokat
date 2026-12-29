package com.pokat.assistant.network

import com.pokat.assistant.model.ChatMessage
import com.pokat.assistant.model.OllamaStatus
import com.pokat.assistant.model.PokatSettings
import com.pokat.assistant.model.ProviderId
import com.pokat.assistant.model.ReasoningEffort
import com.pokat.assistant.model.ToolCall
import com.pokat.assistant.model.isHiddenCompanionModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

data class StreamResponse(
    val content: String,
    val thinking: String,
    val toolCalls: List<ToolCall>,
)

class LlmClient {
    @Volatile
    private var activeConnection: HttpURLConnection? = null

    fun cancelActiveRequest() {
        runCatching { activeConnection?.disconnect() }
        activeConnection = null
    }

    private fun cleanBaseUrl(raw: String, fallback: String): String {
        val t = raw.trim().ifBlank { fallback }
        return t.trimEnd('/')
    }

    suspend fun probeOllama(preferredUrl: String? = null): OllamaStatus = withContext(Dispatchers.IO) {
        val candidates = buildList {
            if (!preferredUrl.isNullOrBlank()) add(cleanBaseUrl(preferredUrl, "http://127.0.0.1:11434"))
            val loopback = "http://127.0.0.1:11434"
            if (loopback !in this) add(loopback)
        }
        var lastError: String? = null
        for (url in candidates) {
            val result = fetchOllamaTags(url)
            if (result.reachable) return@withContext result
            lastError = result.error
        }
        OllamaStatus(
            checked = true,
            checking = false,
            reachable = false,
            baseUrl = candidates.first(),
            installedModels = emptyList(),
            error = lastError ?: "Ollama 서버에 연결할 수 없습니다",
        )
    }

    suspend fun fetchOllamaTags(baseUrl: String): OllamaStatus = withContext(Dispatchers.IO) {
        val clean = cleanBaseUrl(baseUrl, "http://127.0.0.1:11434")
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$clean/api/tags").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 2500
                readTimeout = 3500
            }
            val code = conn.responseCode
            if (code !in 200..299) {
                return@withContext OllamaStatus(
                    checked = true,
                    reachable = false,
                    baseUrl = clean,
                    error = "응답 오류 (HTTP $code)",
                )
            }
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).use { it.readText() }
            val json = JSONObject(body)
            val arr = json.optJSONArray("models") ?: JSONArray()
            val models = buildList {
                val seen = mutableSetOf<String>()
                for (i in 0 until arr.length()) {
                    val name = arr.optJSONObject(i)?.optString("name")?.trim().orEmpty()
                    if (name.isEmpty() || isHiddenCompanionModel(name)) continue
                    val norm = name.lowercase().removeSuffix(":latest")
                    if (seen.add(norm)) add(name)
                }
            }
            OllamaStatus(
                checked = true,
                reachable = true,
                baseUrl = clean,
                installedModels = models,
                error = null,
            )
        } catch (e: Exception) {
            OllamaStatus(
                checked = true,
                reachable = false,
                baseUrl = clean,
                error = e.message ?: "연결 실패",
            )
        } finally {
            conn?.disconnect()
        }
    }

    suspend fun streamChat(
        settings: PokatSettings,
        systemPrompt: String,
        messages: List<ChatMessage>,
        toolsSchema: JSONArray,
        onThinkingDelta: (String) -> Unit,
        onContentDelta: (String) -> Unit,
    ): StreamResponse = withContext(Dispatchers.IO) {
        val cfg = settings.activeConfig()
        when (settings.provider) {
            ProviderId.ON_DEVICE -> throw IllegalStateException(
                "기기 내 AI는 OnDeviceLlmEngine을 통해 실행해야 합니다."
            )
            ProviderId.PC_REMOTE -> {
                val base = cleanBaseUrl(settings.pcRemote.baseUrl, "http://127.0.0.1:17890")
                val token = settings.pcRemote.token.trim()
                if (token.isEmpty()) {
                    throw IllegalStateException("PC 리모트가 연결되지 않았습니다. 'PC 리모트' 메뉴에서 PIN으로 연결하세요.")
                }
                streamOllama(
                    baseUrl = base,
                    chatEndpoint = "$base/api/remote/ollama/chat",
                    bearerToken = token,
                    model = cfg.model.ifBlank { "pebble-pro" },
                    effort = settings.reasoningEffort,
                    systemPrompt = systemPrompt,
                    messages = messages,
                    toolsSchema = toolsSchema,
                    onThinkingDelta = onThinkingDelta,
                    onContentDelta = onContentDelta,
                )
            }
            ProviderId.OLLAMA -> streamOllama(
                baseUrl = cleanBaseUrl(cfg.baseUrl, ProviderId.OLLAMA.defaultBaseUrl),
                model = cfg.model.ifBlank { "pebble-pro" },
                effort = settings.reasoningEffort,
                systemPrompt = systemPrompt,
                messages = messages,
                toolsSchema = toolsSchema,
                onThinkingDelta = onThinkingDelta,
                onContentDelta = onContentDelta,
            )
            ProviderId.OPENAI, ProviderId.LMSTUDIO -> streamOpenAi(
                baseUrl = cleanBaseUrl(cfg.baseUrl, settings.provider.defaultBaseUrl),
                apiKey = cfg.apiKey,
                model = cfg.model.ifBlank { settings.provider.defaultModel },
                systemPrompt = systemPrompt,
                messages = messages,
                toolsSchema = toolsSchema,
                onContentDelta = onContentDelta,
            )
            ProviderId.GEMINI -> streamGemini(
                baseUrl = cleanBaseUrl(cfg.baseUrl, ProviderId.GEMINI.defaultBaseUrl),
                apiKey = cfg.apiKey,
                model = cfg.model.ifBlank { ProviderId.GEMINI.defaultModel },
                systemPrompt = systemPrompt,
                messages = messages,
                toolsSchema = toolsSchema,
                onThinkingDelta = onThinkingDelta,
                onContentDelta = onContentDelta,
            )
        }
    }

    private fun streamOllama(
        baseUrl: String,
        model: String,
        effort: ReasoningEffort,
        systemPrompt: String,
        messages: List<ChatMessage>,
        toolsSchema: JSONArray,
        onThinkingDelta: (String) -> Unit,
        onContentDelta: (String) -> Unit,
        chatEndpoint: String = "$baseUrl/api/chat",
        bearerToken: String? = null,
    ): StreamResponse {
        val payload = JSONObject().apply {
            put("model", model)
            put("stream", true)
            put("think", effort != ReasoningEffort.INSTANT)
            put("options", JSONObject().apply {
                put("num_ctx", 16384)
                put("temperature", if (effort == ReasoningEffort.HIGH) 0.25 else 0.2)
                put("top_p", 0.92)
            })
            val msgArr = JSONArray()
            msgArr.put(JSONObject().apply {
                put("role", "system")
                put("content", systemPrompt)
            })
            for (m in messages) {
                when (m.role) {
                    "user" -> msgArr.put(JSONObject().apply {
                        put("role", "user")
                        put("content", m.content)
                    })
                    "assistant" -> {
                        val obj = JSONObject().apply {
                            put("role", "assistant")
                            put("content", m.content)
                        }
                        if (m.toolCalls.isNotEmpty()) {
                            val tcs = JSONArray()
                            for (tc in m.toolCalls) {
                                val argsObj = runCatching { JSONObject(tc.argsJson) }.getOrElse { JSONObject() }
                                tcs.put(JSONObject().apply {
                                    put("function", JSONObject().apply {
                                        put("name", tc.name)
                                        put("arguments", argsObj)
                                    })
                                })
                            }
                            obj.put("tool_calls", tcs)
                        }
                        msgArr.put(obj)
                    }
                    "tool" -> {
                        for (tr in m.toolResults) {
                            msgArr.put(JSONObject().apply {
                                put("role", "tool")
                                put("tool_name", tr.name)
                                put("content", tr.output.ifBlank { tr.summary }.take(6000))
                            })
                        }
                    }
                }
            }
            put("messages", msgArr)
            if (toolsSchema.length() > 0) {
                put("tools", toolsSchema)
            }
        }

        val conn = (URL(chatEndpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 10_000
            readTimeout = 180_000
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            if (!bearerToken.isNullOrBlank()) {
                setRequestProperty("Authorization", "Bearer $bearerToken")
            }
        }
        activeConnection = conn
        try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val errBody = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                throw RuntimeException("Ollama 오류 (HTTP $code): ${errBody.take(240)}")
            }
            val contentSb = StringBuilder()
            val thinkingSb = StringBuilder()
            val toolCalls = mutableListOf<ToolCall>()

            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    val trimmed = line?.trim().orEmpty()
                    if (trimmed.isEmpty()) continue
                    val chunk = runCatching { JSONObject(trimmed) }.getOrNull() ?: continue
                    val err = chunk.optString("error")
                    if (err.isNotEmpty()) throw RuntimeException("Ollama 오류: $err")
                    val msg = chunk.optJSONObject("message") ?: continue

                    val th = msg.optString("thinking")
                    if (th.isNotEmpty()) {
                        thinkingSb.append(th)
                        onThinkingDelta(th)
                    }
                    val ct = msg.optString("content")
                    if (ct.isNotEmpty()) {
                        contentSb.append(ct)
                        onContentDelta(ct)
                    }
                    val tcs = msg.optJSONArray("tool_calls")
                    if (tcs != null) {
                        for (i in 0 until tcs.length()) {
                            val fn = tcs.optJSONObject(i)?.optJSONObject("function") ?: continue
                            val name = fn.optString("name").trim()
                            if (name.isEmpty()) continue
                            val argsRaw = fn.opt("arguments")
                            val argsJson = when (argsRaw) {
                                is JSONObject -> argsRaw.toString()
                                is String -> argsRaw.ifBlank { "{}" }
                                else -> "{}"
                            }
                            toolCalls.add(
                                ToolCall(
                                    id = UUID.randomUUID().toString(),
                                    name = name,
                                    argsJson = argsJson,
                                )
                            )
                        }
                    }
                }
            }
            return StreamResponse(contentSb.toString(), thinkingSb.toString(), toolCalls)
        } finally {
            if (activeConnection === conn) activeConnection = null
            conn.disconnect()
        }
    }

    private fun streamOpenAi(
        baseUrl: String,
        apiKey: String,
        model: String,
        systemPrompt: String,
        messages: List<ChatMessage>,
        toolsSchema: JSONArray,
        onContentDelta: (String) -> Unit,
    ): StreamResponse {
        val msgArr = JSONArray().apply {
            put(JSONObject().apply {
                put("role", "system")
                put("content", systemPrompt)
            })
            for (m in messages) {
                when (m.role) {
                    "user" -> put(JSONObject().apply {
                        put("role", "user")
                        put("content", m.content)
                    })
                    "assistant" -> {
                        val obj = JSONObject().apply {
                            put("role", "assistant")
                            put("content", m.content.ifEmpty { JSONObject.NULL })
                        }
                        if (m.toolCalls.isNotEmpty()) {
                            val tcs = JSONArray()
                            for (tc in m.toolCalls) {
                                tcs.put(JSONObject().apply {
                                    put("id", tc.id)
                                    put("type", "function")
                                    put("function", JSONObject().apply {
                                        put("name", tc.name)
                                        put("arguments", tc.argsJson)
                                    })
                                })
                            }
                            obj.put("tool_calls", tcs)
                        }
                        put(obj)
                    }
                    "tool" -> {
                        for (tr in m.toolResults) {
                            put(JSONObject().apply {
                                put("role", "tool")
                                put("tool_call_id", tr.callId)
                                put("content", tr.output.ifBlank { tr.summary }.take(6000))
                            })
                        }
                    }
                }
            }
        }
        val payload = JSONObject().apply {
            put("model", model)
            put("stream", true)
            put("messages", msgArr)
            put("temperature", 0.25)
            if (toolsSchema.length() > 0) {
                put("tools", toolsSchema)
            }
        }
        val endpoint = if (baseUrl.endsWith("/v1")) "$baseUrl/chat/completions" else "$baseUrl/v1/chat/completions"
        val conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 12_000
            readTimeout = 120_000
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
            if (apiKey.isNotBlank()) setRequestProperty("Authorization", "Bearer ${apiKey.trim()}")
        }
        activeConnection = conn
        try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val errBody = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                throw RuntimeException("API 오류 (HTTP $code): ${errBody.take(240)}")
            }
            val contentSb = StringBuilder()
            val pendingCalls = sortedMapOf<Int, Triple<StringBuilder, StringBuilder, StringBuilder>>()

            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    val trimmed = line?.trim().orEmpty()
                    if (!trimmed.startsWith("data:")) continue
                    val data = trimmed.removePrefix("data:").trim()
                    if (data == "[DONE]" || data.isEmpty()) continue
                    val chunk = runCatching { JSONObject(data) }.getOrNull() ?: continue
                    val delta = chunk.optJSONArray("choices")?.optJSONObject(0)?.optJSONObject("delta") ?: continue
                    val ct = delta.optString("content")
                    if (ct.isNotEmpty() && ct != "null") {
                        contentSb.append(ct)
                        onContentDelta(ct)
                    }
                    val tcs = delta.optJSONArray("tool_calls")
                    if (tcs != null) {
                        for (i in 0 until tcs.length()) {
                            val item = tcs.optJSONObject(i) ?: continue
                            val idx = item.optInt("index", i)
                            val entry = pendingCalls.getOrPut(idx) {
                                Triple(StringBuilder(), StringBuilder(), StringBuilder())
                            }
                            item.optString("id").takeIf { it.isNotEmpty() }?.let { entry.first.append(it) }
                            val fn = item.optJSONObject("function")
                            fn?.optString("name")?.takeIf { it.isNotEmpty() }?.let { entry.second.append(it) }
                            fn?.optString("arguments")?.takeIf { it.isNotEmpty() }?.let { entry.third.append(it) }
                        }
                    }
                }
            }
            val calls = pendingCalls.values.mapNotNull { (idSb, nameSb, argsSb) ->
                val n = nameSb.toString().trim()
                if (n.isEmpty()) null
                else ToolCall(
                    id = idSb.toString().ifBlank { UUID.randomUUID().toString() },
                    name = n,
                    argsJson = argsSb.toString().ifBlank { "{}" },
                )
            }
            return StreamResponse(contentSb.toString(), "", calls)
        } finally {
            if (activeConnection === conn) activeConnection = null
            conn.disconnect()
        }
    }

    private fun streamGemini(
        baseUrl: String,
        apiKey: String,
        model: String,
        systemPrompt: String,
        messages: List<ChatMessage>,
        toolsSchema: JSONArray,
        onThinkingDelta: (String) -> Unit,
        onContentDelta: (String) -> Unit,
    ): StreamResponse {
        if (apiKey.isBlank()) throw RuntimeException("Gemini API 키를 설정에서 입력해 주세요.")
        val contents = JSONArray()
        for (m in messages) {
            when (m.role) {
                "user" -> contents.put(JSONObject().apply {
                    put("role", "user")
                    put("parts", JSONArray().put(JSONObject().put("text", m.content)))
                })
                "assistant" -> {
                    val parts = JSONArray()
                    if (m.content.isNotEmpty()) parts.put(JSONObject().put("text", m.content))
                    for (tc in m.toolCalls) {
                        val fcPart = JSONObject().apply {
                            put("functionCall", JSONObject().apply {
                                put("name", tc.name)
                                put("args", runCatching { JSONObject(tc.argsJson) }.getOrElse { JSONObject() })
                            })
                            if (tc.thoughtSignature != null) put("thoughtSignature", tc.thoughtSignature)
                        }
                        parts.put(fcPart)
                    }
                    if (parts.length() > 0) {
                        contents.put(JSONObject().apply {
                            put("role", "model")
                            put("parts", parts)
                        })
                    }
                }
                "tool" -> {
                    val parts = JSONArray()
                    for (tr in m.toolResults) {
                        parts.put(JSONObject().apply {
                            put("functionResponse", JSONObject().apply {
                                put("name", tr.name)
                                put("response", JSONObject().put("result", tr.output.ifBlank { tr.summary }.take(6000)))
                            })
                        })
                    }
                    if (parts.length() > 0) {
                        contents.put(JSONObject().apply {
                            put("role", "user")
                            put("parts", parts)
                        })
                    }
                }
            }
        }
        val decls = JSONArray()
        for (i in 0 until toolsSchema.length()) {
            val fn = toolsSchema.optJSONObject(i)?.optJSONObject("function") ?: continue
            decls.put(JSONObject().apply {
                put("name", fn.optString("name"))
                put("description", fn.optString("description"))
                put("parameters", fn.optJSONObject("parameters") ?: JSONObject().put("type", "object"))
            })
        }
        val payload = JSONObject().apply {
            put("systemInstruction", JSONObject().put("parts", JSONArray().put(JSONObject().put("text", systemPrompt))))
            put("contents", contents)
            if (decls.length() > 0) {
                put("tools", JSONArray().put(JSONObject().put("functionDeclarations", decls)))
            }
        }
        val url = "$baseUrl/v1beta/models/$model:streamGenerateContent?alt=sse&key=${apiKey.trim()}"
        val conn = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            doOutput = true
            connectTimeout = 12_000
            readTimeout = 120_000
            setRequestProperty("Content-Type", "application/json; charset=UTF-8")
        }
        activeConnection = conn
        try {
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val errBody = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                throw RuntimeException("Gemini 오류 (HTTP $code): ${errBody.take(240)}")
            }
            val contentSb = StringBuilder()
            val thinkingSb = StringBuilder()
            val toolCalls = mutableListOf<ToolCall>()

            BufferedReader(InputStreamReader(conn.inputStream, Charsets.UTF_8)).use { reader ->
                var line: String?
                while (reader.readLine().also { line = it } != null) {
                    val trimmed = line?.trim().orEmpty()
                    if (!trimmed.startsWith("data:")) continue
                    val data = trimmed.removePrefix("data:").trim()
                    if (data.isEmpty()) continue
                    val chunk = runCatching { JSONObject(data) }.getOrNull() ?: continue
                    val parts = chunk.optJSONArray("candidates")
                        ?.optJSONObject(0)
                        ?.optJSONObject("content")
                        ?.optJSONArray("parts") ?: continue
                    for (i in 0 until parts.length()) {
                        val p = parts.optJSONObject(i) ?: continue
                        val txt = p.optString("text")
                        if (txt.isNotEmpty()) {
                            if (p.optBoolean("thought", false)) {
                                thinkingSb.append(txt)
                                onThinkingDelta(txt)
                            } else {
                                contentSb.append(txt)
                                onContentDelta(txt)
                            }
                        }
                        val fc = p.optJSONObject("functionCall")
                        if (fc != null) {
                            val name = fc.optString("name").trim()
                            if (name.isNotEmpty()) {
                                val argsObj = fc.optJSONObject("args") ?: JSONObject()
                                toolCalls.add(
                                    ToolCall(
                                        id = UUID.randomUUID().toString(),
                                        name = name,
                                        argsJson = argsObj.toString(),
                                        thoughtSignature = p.optString("thoughtSignature").ifBlank { null },
                                    )
                                )
                            }
                        }
                    }
                }
            }
            return StreamResponse(contentSb.toString(), thinkingSb.toString(), toolCalls)
        } finally {
            if (activeConnection === conn) activeConnection = null
            conn.disconnect()
        }
    }
}
