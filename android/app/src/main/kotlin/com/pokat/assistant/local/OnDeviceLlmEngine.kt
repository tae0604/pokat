package com.pokat.assistant.local

import android.os.ParcelFileDescriptor
import android.util.Log
import com.pokat.assistant.model.ChatMessage
import com.pokat.assistant.model.OnDeviceModelSpec
import com.pokat.assistant.model.PokatSettings
import com.pokat.assistant.model.ReasoningEffort
import com.pokat.assistant.model.ToolCall
import com.pokat.assistant.network.StreamResponse
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.nehuatl.llamacpp.LlamaContext
import java.io.File
import java.util.UUID
import java.util.concurrent.atomic.AtomicInteger

class OnDeviceLlmEngine {
    private val mutex = Mutex()
    private val idCounter = AtomicInteger(1)

    @Volatile
    private var activeContext: LlamaContext? = null

    @Volatile
    private var loadedModelId: String? = null

    @Volatile
    private var loadedFilePath: String? = null

    val currentLoadedModelId: String? get() = loadedModelId

    fun cancelActiveGeneration() {
        runCatching { activeContext?.stopCompletion() }
    }

    fun release() {
        val ctx = activeContext
        activeContext = null
        loadedModelId = null
        loadedFilePath = null
        runCatching { ctx?.release() }
    }

    private fun optimalThreads(): Int {
        val cores = Runtime.getRuntime().availableProcessors().coerceAtLeast(1)
        return when {
            cores >= 8 -> 6
            cores >= 6 -> 4
            cores >= 4 -> 3
            else -> 2
        }
    }

    suspend fun ensureLoaded(spec: OnDeviceModelSpec, modelFile: File, totalRamGb: Double = 4.0): Unit = withContext(Dispatchers.IO) {
        mutex.withLock {
            if (activeContext != null && loadedModelId == spec.id && loadedFilePath == modelFile.absolutePath) {
                return@withLock
            }
            // Free previous context first to minimize peak memory on low-RAM phones
            release()
            val threads = optimalThreads()
            val safeCtx = if (totalRamGb < 3.5) minOf(spec.recommendedCtx, 1536) else spec.recommendedCtx
            val safeBatch = if (totalRamGb < 3.5) 256 else 512
            val pfd = ParcelFileDescriptor.open(modelFile, ParcelFileDescriptor.MODE_READ_ONLY)
            val fd = pfd.detachFd()
            val params = mapOf<String, Any>(
                "model" to modelFile.absolutePath,
                "model_fd" to fd,
                "embedding" to false,
                "n_ctx" to safeCtx,
                "n_batch" to safeBatch,
                "n_threads" to threads,
                "n_gpu_layers" to 0,
                "use_mmap" to true,
                "use_mlock" to false,
            )
            Log.i(TAG, "Loading ${spec.label} (n_ctx=$safeCtx, n_batch=$safeBatch, threads=$threads, file=${modelFile.name})")
            val t0 = System.currentTimeMillis()
            val ctx = try {
                LlamaContext(idCounter.getAndIncrement(), params)
            } catch (t: Throwable) {
                throw IllegalStateException("${spec.label} 모델 로드 실패: ${t.message ?: t.javaClass.simpleName}", t)
            }
            Log.i(TAG, "Loaded ${spec.label} in ${System.currentTimeMillis() - t0} ms")
            activeContext = ctx
            loadedModelId = spec.id
            loadedFilePath = modelFile.absolutePath
        }
    }

    suspend fun streamChat(
        spec: OnDeviceModelSpec,
        modelFile: File,
        settings: PokatSettings,
        systemPrompt: String,
        messages: List<ChatMessage>,
        toolsSchema: JSONArray,
        totalRamGb: Double = 4.0,
        onThinkingDelta: (String) -> Unit,
        onContentDelta: (String) -> Unit,
    ): StreamResponse = withContext(Dispatchers.IO) {
        ensureLoaded(spec, modelFile, totalRamGb)
        mutex.withLock {
            val ctx = activeContext ?: throw IllegalStateException("로컬 모델 엔진이 초기화되지 않았습니다.")
            val threads = optimalThreads()
            val prompt = buildChatMlPrompt(
                systemPrompt = systemPrompt,
                messages = messages,
                toolsSchema = toolsSchema,
                effort = settings.reasoningEffort,
            )
            val maxTokens = when (settings.reasoningEffort) {
                ReasoningEffort.INSTANT -> 384
                ReasoningEffort.LOW -> 512
                ReasoningEffort.MEDIUM -> 768
                ReasoningEffort.HIGH -> 1024
            }
            val useThinking = settings.reasoningEffort != ReasoningEffort.INSTANT
            val parser = OnDeviceStreamParser(
                onThinkingDelta = onThinkingDelta,
                onContentDelta = onContentDelta,
                startInThink = useThinking,
            )
            ctx.setTokenCallback { chunk ->
                if (chunk.isNotEmpty()) {
                    parser.feed(chunk)
                }
            }
            val completionParams = mapOf<String, Any>(
                "prompt" to prompt,
                "temperature" to 0.2,
                "top_p" to 0.9,
                "top_k" to 20,
                "penalty_repeat" to 1.05,
                "n_predict" to maxTokens,
                "n_threads" to threads,
                "stop" to listOf("<|im_end|>", "<|endoftext|>"),
                "emit_partial_completion" to true,
            )
            Log.i(TAG, "Starting local completion (model=${spec.id}, effort=${settings.reasoningEffort.id}, n_predict=$maxTokens, promptChars=${prompt.length})")
            val t0 = System.currentTimeMillis()
            val result = ctx.completion(completionParams)
            val elapsed = System.currentTimeMillis() - t0
            val finalRaw = result["text"] as? String
            if (!finalRaw.isNullOrEmpty() && parser.rawLength == 0) {
                parser.feed(finalRaw)
            }
            parser.finish()
            Log.i(TAG, "Finished local completion in ${elapsed}ms (contentChars=${parser.contentText.length}, thinkingChars=${parser.thinkingText.length}, toolCalls=${parser.toolCalls.size})")
            StreamResponse(
                content = parser.contentText.trim(),
                thinking = parser.thinkingText.trim(),
                toolCalls = parser.toolCalls,
            )
        }
    }

    private fun buildChatMlPrompt(
        systemPrompt: String,
        messages: List<ChatMessage>,
        toolsSchema: JSONArray,
        effort: ReasoningEffort,
    ): String {
        val sb = StringBuilder()
        sb.append("<|im_start|>system\n")
        if (toolsSchema.length() > 0) {
            sb.append("# Tools\n\nYou have access to the following functions:\n\n<tools>")
            for (i in 0 until toolsSchema.length()) {
                val item = toolsSchema.optJSONObject(i) ?: continue
                sb.append("\n").append(item.toString())
            }
            sb.append("\n</tools>\n\n")
            sb.append(
                "If you choose to call a function ONLY reply in the following format with NO suffix:\n\n" +
                    "<tool_call>\n<function=example_function_name>\n<parameter=example_parameter_1>\nvalue_1\n</parameter>\n</function>\n</tool_call>\n\n"
            )
        }
        sb.append(systemPrompt.trim())
        sb.append("<|im_end|>\n")

        val recent = messages.takeLast(6)
        for (m in recent) {
            when (m.role) {
                "user" -> {
                    sb.append("<|im_start|>user\n")
                    sb.append(m.content.take(1200))
                    sb.append("<|im_end|>\n")
                }
                "assistant" -> {
                    if (m.content.isNotBlank() || m.toolCalls.isNotEmpty()) {
                        sb.append("<|im_start|>assistant\n")
                        if (m.content.isNotBlank()) {
                            sb.append(m.content.take(1200))
                        }
                        for (tc in m.toolCalls) {
                            if (m.content.isNotBlank()) sb.append("\n\n")
                            sb.append("<tool_call>\n<function=").append(tc.name).append(">\n")
                            val argsObj = runCatching { JSONObject(tc.argsJson.ifBlank { "{}" }) }.getOrNull()
                            if (argsObj != null) {
                                val keys = argsObj.keys()
                                while (keys.hasNext()) {
                                    val k = keys.next()
                                    sb.append("<parameter=").append(k).append(">\n")
                                    sb.append(argsObj.opt(k)?.toString() ?: "")
                                    sb.append("\n</parameter>\n")
                                }
                            }
                            sb.append("</function>\n</tool_call>")
                        }
                        sb.append("<|im_end|>\n")
                    }
                }
                "tool" -> {
                    sb.append("<|im_start|>user")
                    for (r in m.toolResults) {
                        sb.append("\n<tool_response>\n")
                        val payload = JSONObject()
                            .put("name", r.name)
                            .put("ok", r.ok)
                            .put("output", r.output.take(900))
                        sb.append(payload.toString())
                        sb.append("\n</tool_response>")
                    }
                    sb.append("<|im_end|>\n")
                }
            }
        }

        sb.append("<|im_start|>assistant\n")
        if (effort == ReasoningEffort.INSTANT) {
            sb.append("<think>\n\n</think>\n\n")
        } else {
            sb.append("<think>\n")
        }
        return sb.toString()
    }

    companion object {
        private const val TAG = "PokatLocalLlm"
    }
}

/**
 * Pure-Kotlin incremental parser separating `<think>...</think>` reasoning,
 * `<tool_call>...</tool_call>` JSON invocations, and visible response text.
 * Handles tags split arbitrarily across streaming token chunks.
 */
class OnDeviceStreamParser(
    private val onThinkingDelta: (String) -> Unit = {},
    private val onContentDelta: (String) -> Unit = {},
    startInThink: Boolean = false,
) {
    private enum class Mode { CONTENT, THINK, TOOL_CALL }

    private var mode = if (startInThink) Mode.THINK else Mode.CONTENT
    private val pending = StringBuilder()
    private val contentOut = StringBuilder()
    private val thinkingOut = StringBuilder()
    private val toolBuf = StringBuilder()
    private val parsedTools = mutableListOf<ToolCall>()

    var rawLength: Int = 0
        private set

    val contentText: String get() = contentOut.toString()
    val thinkingText: String get() = thinkingOut.toString()
    val toolCalls: List<ToolCall> get() = parsedTools.toList()

    fun feed(chunk: String) {
        rawLength += chunk.length
        pending.append(chunk)
        drain(flushAll = false)
    }

    fun finish() {
        drain(flushAll = true)
    }

    private fun drain(flushAll: Boolean) {
        while (pending.isNotEmpty()) {
            when (mode) {
                Mode.CONTENT -> {
                    val thinkIdx = pending.indexOf(TAG_THINK_OPEN)
                    val toolIdx = pending.indexOf(TAG_TOOL_OPEN)
                    val nextIdx = minPositive(thinkIdx, toolIdx)
                    if (nextIdx >= 0) {
                        val isThink = thinkIdx == nextIdx
                        val before = pending.substring(0, nextIdx)
                        emitContent(before)
                        val tagLen = if (isThink) TAG_THINK_OPEN.length else TAG_TOOL_OPEN.length
                        pending.delete(0, nextIdx + tagLen)
                        mode = if (isThink) Mode.THINK else Mode.TOOL_CALL
                        if (!isThink) toolBuf.clear()
                    } else {
                        val hold = if (flushAll) 0 else partialTagSuffixLength(pending, listOf(TAG_THINK_OPEN, TAG_TOOL_OPEN))
                        val safeLen = pending.length - hold
                        if (safeLen <= 0) return
                        emitContent(pending.substring(0, safeLen))
                        pending.delete(0, safeLen)
                        if (hold > 0) return
                    }
                }
                Mode.THINK -> {
                    val closeIdx = pending.indexOf(TAG_THINK_CLOSE)
                    if (closeIdx >= 0) {
                        emitThinking(pending.substring(0, closeIdx))
                        pending.delete(0, closeIdx + TAG_THINK_CLOSE.length)
                        mode = Mode.CONTENT
                    } else {
                        val hold = if (flushAll) 0 else partialTagSuffixLength(pending, listOf(TAG_THINK_CLOSE))
                        val safeLen = pending.length - hold
                        if (safeLen <= 0) return
                        emitThinking(pending.substring(0, safeLen))
                        pending.delete(0, safeLen)
                        if (hold > 0) return
                    }
                }
                Mode.TOOL_CALL -> {
                    val closeIdx = pending.indexOf(TAG_TOOL_CLOSE)
                    if (closeIdx >= 0) {
                        toolBuf.append(pending.substring(0, closeIdx))
                        pending.delete(0, closeIdx + TAG_TOOL_CLOSE.length)
                        parseToolCallJson(toolBuf.toString())
                        toolBuf.clear()
                        mode = Mode.CONTENT
                    } else {
                        val hold = if (flushAll) 0 else partialTagSuffixLength(pending, listOf(TAG_TOOL_CLOSE))
                        val safeLen = pending.length - hold
                        if (safeLen <= 0) return
                        toolBuf.append(pending.substring(0, safeLen))
                        pending.delete(0, safeLen)
                        if (hold > 0) return
                    }
                }
            }
        }
        if (flushAll && mode == Mode.TOOL_CALL && toolBuf.isNotBlank()) {
            parseToolCallJson(toolBuf.toString())
            toolBuf.clear()
            mode = Mode.CONTENT
        }
    }

    private fun emitContent(text: String) {
        if (text.isEmpty()) return
        // Avoid leading blank newlines right after </think>
        val cleaned = if (contentOut.isEmpty()) text.trimStart('\n', '\r') else text
        if (cleaned.isEmpty()) return
        contentOut.append(cleaned)
        onContentDelta(cleaned)
    }

    private fun emitThinking(text: String) {
        if (text.isEmpty()) return
        thinkingOut.append(text)
        onThinkingDelta(text)
    }

    private fun parseToolCallJson(raw: String) {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return
        val tc = parseToolCallXml(trimmed)
            ?: runCatching {
                val obj = JSONObject(trimmed)
                val name = obj.optString("name").trim()
                if (name.isEmpty()) null
                else {
                    val argsObj = obj.optJSONObject("arguments") ?: obj.optJSONObject("parameters") ?: JSONObject()
                    ToolCall(
                        id = UUID.randomUUID().toString(),
                        name = name,
                        argsJson = argsObj.toString(),
                    )
                }
            }.getOrNull()
            ?: parseToolCallFallback(trimmed)
        if (tc != null) parsedTools.add(tc)
    }

    private fun parseToolCallXml(raw: String): ToolCall? {
        val fnMatch = Regex("<function\\s*=\\s*([^>\\s]+)\\s*>([\\s\\S]*?)</function>").find(raw)
            ?: return null
        val fnName = fnMatch.groupValues[1].trim()
        if (fnName.isEmpty()) return null
        val body = fnMatch.groupValues[2]
        val entries = mutableListOf<String>()
        val paramRegex = Regex("<parameter\\s*=\\s*([^>\\s]+)\\s*>([\\s\\S]*?)</parameter>")
        for (m in paramRegex.findAll(body)) {
            val key = m.groupValues[1].trim()
            if (key.isEmpty()) continue
            val valueRaw = m.groupValues[2].trim('\n', '\r')
            entries.add("${encodeJsonString(key)}:${encodeTypedJsonLiteral(valueRaw)}")
        }
        return ToolCall(
            id = UUID.randomUUID().toString(),
            name = fnName,
            argsJson = "{${entries.joinToString(",")}}",
        )
    }

    private fun encodeTypedJsonLiteral(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.equals("true", ignoreCase = true)) return "true"
        if (trimmed.equals("false", ignoreCase = true)) return "false"
        if (trimmed.equals("null", ignoreCase = true)) return "null"
        if ((trimmed.startsWith("{") && trimmed.endsWith("}")) || (trimmed.startsWith("[") && trimmed.endsWith("]"))) {
            return trimmed
        }
        trimmed.toLongOrNull()?.let { return it.toString() }
        trimmed.toDoubleOrNull()?.let { return it.toString() }
        return encodeJsonString(trimmed)
    }

    private fun encodeJsonString(value: String): String {
        val sb = StringBuilder(value.length + 2)
        sb.append('"')
        for (ch in value) {
            when (ch) {
                '"' -> sb.append("\\\"")
                '\\' -> sb.append("\\\\")
                '\b' -> sb.append("\\b")
                '\u000C' -> sb.append("\\f")
                '\n' -> sb.append("\\n")
                '\r' -> sb.append("\\r")
                '\t' -> sb.append("\\t")
                else -> if (ch < ' ') sb.append("\\u%04x".format(ch.code)) else sb.append(ch)
            }
        }
        sb.append('"')
        return sb.toString()
    }

    private fun parseToolCallFallback(raw: String): ToolCall? {
        val nameMatch = Regex("\"name\"\\s*:\\s*\"([^\"]+)\"").find(raw) ?: return null
        val name = nameMatch.groupValues[1].trim()
        if (name.isEmpty()) return null
        val argsKey = Regex("\"(?:arguments|parameters)\"\\s*:\\s*\\{").find(raw)
        val argsJson = if (argsKey != null) {
            val start = argsKey.range.last
            var depth = 0
            var end = -1
            for (i in start until raw.length) {
                when (raw[i]) {
                    '{' -> depth++
                    '}' -> {
                        depth--
                        if (depth == 0) {
                            end = i
                            break
                        }
                    }
                }
            }
            if (end >= start) raw.substring(start, end + 1) else "{}"
        } else {
            "{}"
        }
        return ToolCall(id = UUID.randomUUID().toString(), name = name, argsJson = argsJson)
    }

    private fun minPositive(a: Int, b: Int): Int = when {
        a >= 0 && b >= 0 -> minOf(a, b)
        a >= 0 -> a
        else -> b
    }

    private fun partialTagSuffixLength(buf: CharSequence, tags: List<String>): Int {
        var best = 0
        for (tag in tags) {
            val maxCheck = minOf(buf.length, tag.length - 1)
            for (len in maxCheck downTo 1) {
                var matches = true
                for (i in 0 until len) {
                    if (buf[buf.length - len + i] != tag[i]) {
                        matches = false
                        break
                    }
                }
                if (matches && len > best) {
                    best = len
                    break
                }
            }
        }
        return best
    }

    companion object {
        const val TAG_THINK_OPEN = "<think>"
        const val TAG_THINK_CLOSE = "</think>"
        const val TAG_TOOL_OPEN = "<tool_call>"
        const val TAG_TOOL_CLOSE = "</tool_call>"
    }
}
