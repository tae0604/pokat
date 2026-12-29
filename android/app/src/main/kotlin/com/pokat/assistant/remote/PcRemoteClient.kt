package com.pokat.assistant.remote

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.Base64
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.OutputStreamWriter
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.HttpURLConnection
import java.net.Inet4Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.URL

data class DiscoveredPc(
    val hostname: String,
    val baseUrl: String,
    val port: Int,
    val version: String,
    val source: String, // "USB" | "Wi-Fi"
)

data class PcPairResult(
    val ok: Boolean,
    val token: String = "",
    val hostname: String = "",
    val port: Int = 17890,
    val allowControl: Boolean = true,
    val error: String? = null,
)

data class PcRemoteStatus(
    val ok: Boolean,
    val hostname: String = "",
    val activeWindow: String = "",
    val screenWidth: Int = 1920,
    val screenHeight: Int = 1080,
    val allowControl: Boolean = true,
    val ollamaReachable: Boolean = false,
    val ollamaModels: List<String> = emptyList(),
    val error: String? = null,
)

data class PcScreenCapture(
    val ok: Boolean,
    val bitmap: Bitmap? = null,
    val screenWidth: Int = 1920,
    val screenHeight: Int = 1080,
    val activeWindow: String = "",
    val error: String? = null,
)

data class PcCommandResult(
    val ok: Boolean,
    val stdout: String = "",
    val stderr: String = "",
    val exitCode: Int = -1,
    val durationMs: Long = 0L,
    val risk: String = "safe_read",
    val error: String? = null,
)

class PcRemoteClient {
    suspend fun discoverPcs(): List<DiscoveredPc> = withContext(Dispatchers.IO) {
        val found = LinkedHashMap<String, DiscoveredPc>()

        // 1. Probe USB adb-reverse loopback first
        runCatching {
            val ping = pingUrl("http://127.0.0.1:17890")
            if (ping != null) {
                found[ping.baseUrl] = ping.copy(source = "USB")
            }
        }

        // 2. UDP LAN broadcast discovery (port 17891)
        runCatching {
            DatagramSocket().use { socket ->
                socket.broadcast = true
                socket.soTimeout = 1200
                val payload = DISCOVER_MAGIC.toByteArray(Charsets.UTF_8)
                val targets = mutableSetOf<InetAddress>()
                runCatching { targets.add(InetAddress.getByName("255.255.255.255")) }
                runCatching {
                    val en = NetworkInterface.getNetworkInterfaces()
                    while (en.hasMoreElements()) {
                        val ni = en.nextElement()
                        if (!ni.isUp || ni.isLoopback) continue
                        for (ia in ni.interfaceAddresses) {
                            val bcast = ia.broadcast
                            if (bcast is Inet4Address) targets.add(bcast)
                        }
                    }
                }
                for (addr in targets) {
                    runCatching {
                        socket.send(DatagramPacket(payload, payload.size, addr, DISCOVERY_PORT))
                    }
                }
                val buf = ByteArray(2048)
                val deadline = System.currentTimeMillis() + 1400L
                while (System.currentTimeMillis() < deadline) {
                    try {
                        val pkt = DatagramPacket(buf, buf.size)
                        socket.receive(pkt)
                        val text = String(pkt.data, 0, pkt.length, Charsets.UTF_8)
                        val obj = JSONObject(text)
                        if (obj.optString("service") != "pokat-remote") continue
                        val host = obj.optString("hostname", "Pokat-PC")
                        val port = obj.optInt("port", DEFAULT_PORT)
                        val version = obj.optString("version", "1.0.0")
                        val senderIp = pkt.address?.hostAddress?.takeIf { it.isNotBlank() && it != "127.0.0.1" }
                        val ipsArr = obj.optJSONArray("ips")
                        val candidateIp = senderIp ?: ipsArr?.optString(0)?.takeIf { it.isNotBlank() }
                        if (!candidateIp.isNullOrBlank()) {
                            val url = normalizeBaseUrl("http://$candidateIp:$port")
                            if (url !in found) {
                                found[url] = DiscoveredPc(host, url, port, version, "Wi-Fi")
                            }
                        }
                    } catch (_: Exception) {
                        break
                    }
                }
            }
        }
        found.values.toList()
    }

    suspend fun pingUrl(rawBaseUrl: String): DiscoveredPc? = withContext(Dispatchers.IO) {
        val base = normalizeBaseUrl(rawBaseUrl)
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$base/api/remote/ping").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 1200
                readTimeout = 1500
            }
            if (conn.responseCode !in 200..299) return@withContext null
            val body = conn.inputStream.bufferedReader(Charsets.UTF_8).readText()
            val obj = JSONObject(body)
            if (obj.optString("service") != "pokat-remote") return@withContext null
            DiscoveredPc(
                hostname = obj.optString("hostname", "Pokat-PC"),
                baseUrl = base,
                port = obj.optInt("port", DEFAULT_PORT),
                version = obj.optString("version", "1.0.0"),
                source = if (base.contains("127.0.0.1")) "USB" else "Wi-Fi",
            )
        } catch (_: Exception) {
            null
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    suspend fun pair(rawBaseUrl: String, pin: String, deviceName: String): PcPairResult = withContext(Dispatchers.IO) {
        val base = normalizeBaseUrl(rawBaseUrl)
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$base/api/remote/pair").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                doOutput = true
                connectTimeout = 5000
                readTimeout = 6000
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
            }
            val payload = JSONObject().put("pin", pin.trim()).put("deviceName", deviceName)
            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
            val obj = runCatching { JSONObject(text) }.getOrNull()
            if (code in 200..299 && obj?.optBoolean("ok") == true) {
                PcPairResult(
                    ok = true,
                    token = obj.optString("token"),
                    hostname = obj.optString("hostname", "Pokat-PC"),
                    port = obj.optInt("port", DEFAULT_PORT),
                    allowControl = obj.optBoolean("allowControl", true),
                )
            } else {
                PcPairResult(
                    ok = false,
                    error = obj?.optString("error")?.ifBlank { null } ?: "연결 실패 (HTTP $code)",
                )
            }
        } catch (e: Exception) {
            PcPairResult(ok = false, error = "PC에 연결할 수 없습니다: ${e.message ?: e.javaClass.simpleName}")
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    suspend fun fetchStatus(rawBaseUrl: String, token: String): PcRemoteStatus = withContext(Dispatchers.IO) {
        val base = normalizeBaseUrl(rawBaseUrl)
        var conn: HttpURLConnection? = null
        try {
            conn = (URL("$base/api/remote/status").openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 3500
                readTimeout = 5000
                setRequestProperty("Authorization", "Bearer $token")
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
            val obj = runCatching { JSONObject(text) }.getOrNull()
            if (code in 200..299 && obj?.optBoolean("ok") == true) {
                val arr = obj.optJSONArray("ollamaModels") ?: JSONArray()
                val models = buildList {
                    for (i in 0 until arr.length()) {
                        val m = arr.optString(i).trim()
                        if (m.isNotEmpty()) add(m)
                    }
                }
                PcRemoteStatus(
                    ok = true,
                    hostname = obj.optString("hostname", "Pokat-PC"),
                    activeWindow = obj.optString("activeWindow"),
                    screenWidth = obj.optInt("screenWidth", 1920),
                    screenHeight = obj.optInt("screenHeight", 1080),
                    allowControl = obj.optBoolean("allowControl", true),
                    ollamaReachable = obj.optBoolean("ollamaReachable", false),
                    ollamaModels = models,
                )
            } else {
                PcRemoteStatus(
                    ok = false,
                    error = obj?.optString("error")?.ifBlank { null } ?: "상태 조회 실패 (HTTP $code)",
                )
            }
        } catch (e: Exception) {
            PcRemoteStatus(ok = false, error = e.message ?: "연결 실패")
        } finally {
            runCatching { conn?.disconnect() }
        }
    }

    suspend fun captureScreen(rawBaseUrl: String, token: String, maxWidth: Int = 1080): PcScreenCapture =
        withContext(Dispatchers.IO) {
            val base = normalizeBaseUrl(rawBaseUrl)
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$base/api/remote/screen?width=$maxWidth&grid=0").openConnection() as HttpURLConnection).apply {
                    requestMethod = "GET"
                    connectTimeout = 4000
                    readTimeout = 8000
                    setRequestProperty("Authorization", "Bearer $token")
                }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
                val obj = runCatching { JSONObject(text) }.getOrNull()
                if (code in 200..299 && obj?.optBoolean("ok") == true) {
                    val b64 = obj.optString("imageBase64")
                    val bytes = Base64.decode(b64, Base64.DEFAULT)
                    val bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
                    PcScreenCapture(
                        ok = bmp != null,
                        bitmap = bmp,
                        screenWidth = obj.optInt("screenWidth", 1920),
                        screenHeight = obj.optInt("screenHeight", 1080),
                        activeWindow = obj.optString("activeWindow"),
                        error = if (bmp == null) "화면 디코딩 실패" else null,
                    )
                } else {
                    PcScreenCapture(
                        ok = false,
                        error = obj?.optString("error")?.ifBlank { null } ?: "화면 캡처 실패 (HTTP $code)",
                    )
                }
            } catch (e: Exception) {
                PcScreenCapture(ok = false, error = e.message ?: "화면 캡처 실패")
            } finally {
                runCatching { conn?.disconnect() }
            }
        }

    suspend fun sendComputerAction(rawBaseUrl: String, token: String, payload: JSONObject): Result<JSONObject> =
        withContext(Dispatchers.IO) {
            val base = normalizeBaseUrl(rawBaseUrl)
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$base/api/remote/computer").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 4000
                    readTimeout = 10000
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("Authorization", "Bearer $token")
                }
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
                val obj = runCatching { JSONObject(text) }.getOrElse { JSONObject() }
                if (code in 200..299 && obj.optBoolean("ok", true)) {
                    Result.success(obj)
                } else {
                    Result.failure(Exception(obj.optString("error").ifBlank { "동작 실패 (HTTP $code)" }))
                }
            } catch (e: Exception) {
                Result.failure(e)
            } finally {
                runCatching { conn?.disconnect() }
            }
        }

    suspend fun runCommand(rawBaseUrl: String, token: String, command: String, force: Boolean = false): PcCommandResult =
        withContext(Dispatchers.IO) {
            val base = normalizeBaseUrl(rawBaseUrl)
            var conn: HttpURLConnection? = null
            try {
                conn = (URL("$base/api/remote/command").openConnection() as HttpURLConnection).apply {
                    requestMethod = "POST"
                    doOutput = true
                    connectTimeout = 5000
                    readTimeout = 35000
                    setRequestProperty("Content-Type", "application/json; charset=utf-8")
                    setRequestProperty("Authorization", "Bearer $token")
                }
                val payload = JSONObject().put("command", command).put("force", force)
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { it.write(payload.toString()) }
                val code = conn.responseCode
                val stream = if (code in 200..299) conn.inputStream else conn.errorStream
                val text = stream?.bufferedReader(Charsets.UTF_8)?.readText().orEmpty()
                val obj = runCatching { JSONObject(text) }.getOrNull()
                if (obj != null && (code in 200..299)) {
                    PcCommandResult(
                        ok = obj.optBoolean("ok", false),
                        stdout = obj.optString("stdout"),
                        stderr = obj.optString("stderr"),
                        exitCode = obj.optInt("exitCode", -1),
                        durationMs = obj.optLong("durationMs", 0L),
                        risk = obj.optString("risk", "safe_read"),
                    )
                } else {
                    PcCommandResult(
                        ok = false,
                        error = obj?.optString("error")?.ifBlank { null } ?: "명령 실패 (HTTP $code)",
                    )
                }
            } catch (e: Exception) {
                PcCommandResult(ok = false, error = e.message ?: "명령 실패")
            } finally {
                runCatching { conn?.disconnect() }
            }
        }

    companion object {
        const val DEFAULT_PORT = 17890
        const val DISCOVERY_PORT = 17891
        const val DISCOVER_MAGIC = "POKAT_DISCOVER_V1"

        fun normalizeBaseUrl(raw: String): String {
            var s = raw.trim().trimEnd('/')
            if (s.isEmpty()) return "http://127.0.0.1:$DEFAULT_PORT"
            if (!s.startsWith("http://", ignoreCase = true) && !s.startsWith("https://", ignoreCase = true)) {
                s = "http://$s"
            }
            val afterScheme = s.substringAfter("://")
            if (!afterScheme.contains(":")) {
                s = "$s:$DEFAULT_PORT"
            }
            return s
        }
    }
}
