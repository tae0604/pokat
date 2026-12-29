package com.pokat.assistant.local

import android.content.Context
import android.os.StatFs
import com.pokat.assistant.model.OnDeviceDownloadState
import com.pokat.assistant.model.OnDeviceModelSpec
import com.pokat.assistant.model.findOnDeviceModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileInputStream
import java.io.RandomAccessFile
import java.net.HttpURLConnection
import java.net.URL

class OnDeviceModelManager(private val context: Context) {
    private val modelsDir: File
        get() = File(context.filesDir, "models").apply {
            if (!exists()) mkdirs()
        }

    @Volatile
    private var cancelled = false

    @Volatile
    private var activeConnection: HttpURLConnection? = null

    fun modelFile(spec: OnDeviceModelSpec): File = File(modelsDir, spec.fileName)

    fun partFile(spec: OnDeviceModelSpec): File = File(modelsDir, "${spec.fileName}.part")

    fun isInstalled(modelId: String): Boolean {
        val spec = findOnDeviceModel(modelId)
        val file = modelFile(spec)
        if (!file.exists() || file.length() < MIN_VALID_BYTES) return false
        return hasGgufMagic(file)
    }

    fun installedModelIds(): Set<String> = buildSet {
        for (spec in com.pokat.assistant.model.ON_DEVICE_MODELS) {
            if (isInstalled(spec.id)) add(spec.id)
        }
    }

    fun deleteModel(modelId: String): Boolean {
        val spec = findOnDeviceModel(modelId)
        partFile(spec).delete()
        modelsDir.listFiles()?.forEach { f ->
            if (f.name.startsWith("${spec.fileName}.chunk")) f.delete()
        }
        val f = modelFile(spec)
        return !f.exists() || f.delete()
    }

    fun cancelDownload() {
        cancelled = true
        runCatching { activeConnection?.disconnect() }
        activeConnection = null
    }

    suspend fun downloadModel(
        spec: OnDeviceModelSpec,
        onProgress: (OnDeviceDownloadState) -> Unit,
    ): Result<File> = withContext(Dispatchers.IO) {
        cancelled = false
        val target = modelFile(spec)
        val part = partFile(spec)

        if (isInstalled(spec.id)) {
            onProgress(
                OnDeviceDownloadState(
                    modelId = spec.id,
                    label = spec.label,
                    active = false,
                    downloadedBytes = target.length(),
                    totalBytes = target.length(),
                    statusText = "${spec.label} 준비됨",
                )
            )
            return@withContext Result.success(target)
        }

        val urls = spec.downloadUrls.ifEmpty { listOf(spec.downloadUrl) }
        val existingBytes = if (urls.size == 1) {
            if (part.exists()) part.length() else 0L
        } else {
            urls.indices.sumOf { idx ->
                val cf = File(modelsDir, "${spec.fileName}.chunk$idx")
                val cp = File(modelsDir, "${spec.fileName}.chunk$idx.part")
                when {
                    cf.exists() -> cf.length()
                    cp.exists() -> cp.length()
                    else -> 0L
                }
            }
        }
        val remainingBytes = (spec.sizeBytes - existingBytes).coerceAtLeast(0L)
        val requiredBytes = remainingBytes + (150L * 1024L * 1024L)
        val freeBytes = runCatching { StatFs(modelsDir.path).availableBytes }.getOrDefault(Long.MAX_VALUE)
        if (freeBytes < requiredBytes) {
            val needMb = requiredBytes / (1024L * 1024L)
            val freeMb = freeBytes / (1024L * 1024L)
            val msg = "저장 공간이 부족합니다 (필요 약 ${needMb} MB, 여유 ${freeMb} MB)."
            onProgress(
                OnDeviceDownloadState(
                    modelId = spec.id,
                    label = spec.label,
                    active = false,
                    downloadedBytes = existingBytes,
                    totalBytes = spec.sizeBytes,
                    statusText = "",
                    error = msg,
                )
            )
            return@withContext Result.failure(IllegalStateException(msg))
        }
        try {
            onProgress(
                OnDeviceDownloadState(
                    modelId = spec.id,
                    label = spec.label,
                    active = true,
                    downloadedBytes = existingBytes,
                    totalBytes = spec.sizeBytes,
                    statusText = "${spec.label} 연결 중...",
                )
            )

            if (urls.size == 1) {
                downloadUrlToFile(urls[0], part, spec, 0L, spec.sizeBytes, onProgress)
                if (!hasGgufMagic(part) || part.length() < MIN_VALID_BYTES) {
                    part.delete()
                    return@withContext Result.failure(Exception("다운로드한 모델 파일 검증에 실패했습니다."))
                }
                if (target.exists()) target.delete()
                if (!part.renameTo(target)) {
                    part.copyTo(target, overwrite = true)
                    part.delete()
                }
            } else {
                val chunkFiles = mutableListOf<File>()
                var completedPrior = 0L
                for ((idx, url) in urls.withIndex()) {
                    if (cancelled) {
                        return@withContext Result.failure(Exception("다운로드가 취소되었습니다."))
                    }
                    val cf = File(modelsDir, "${spec.fileName}.chunk$idx")
                    val cp = File(modelsDir, "${spec.fileName}.chunk$idx.part")
                    if (!cf.exists() || cf.length() == 0L) {
                        downloadUrlToFile(url, cp, spec, completedPrior, spec.sizeBytes, onProgress)
                        if (cf.exists()) cf.delete()
                        if (!cp.renameTo(cf)) {
                            cp.copyTo(cf, overwrite = true)
                            cp.delete()
                        }
                    }
                    completedPrior += cf.length()
                    chunkFiles.add(cf)
                }

                onProgress(
                    OnDeviceDownloadState(
                        modelId = spec.id,
                        label = spec.label,
                        active = true,
                        downloadedBytes = completedPrior,
                        totalBytes = spec.sizeBytes.coerceAtLeast(completedPrior),
                        statusText = "${spec.label} 조립 및 확인 중...",
                    )
                )
                if (!assembleChunks(chunkFiles, target) || target.length() < MIN_VALID_BYTES) {
                    target.delete()
                    return@withContext Result.failure(Exception("다운로드한 모델 파일 검증에 실패했습니다."))
                }
            }

            onProgress(
                OnDeviceDownloadState(
                    modelId = spec.id,
                    label = spec.label,
                    active = false,
                    downloadedBytes = target.length(),
                    totalBytes = target.length(),
                    statusText = "${spec.label} 설치 완료",
                )
            )
            Result.success(target)
        } catch (e: Exception) {
            if (cancelled) {
                Result.failure(Exception("다운로드가 취소되었습니다."))
            } else {
                val msg = e.message ?: "모델 다운로드 중 오류가 발생했습니다."
                onProgress(
                    OnDeviceDownloadState(
                        modelId = spec.id,
                        label = spec.label,
                        active = false,
                        downloadedBytes = existingBytes,
                        totalBytes = spec.sizeBytes,
                        statusText = "",
                        error = msg,
                    )
                )
                Result.failure(e)
            }
        }
    }

    private fun downloadUrlToFile(
        urlStr: String,
        destPart: File,
        spec: OnDeviceModelSpec,
        priorBytes: Long,
        overallTotalBytes: Long,
        onProgress: (OnDeviceDownloadState) -> Unit,
    ) {
        val existingBytes = if (destPart.exists()) destPart.length() else 0L
        var conn: HttpURLConnection? = null
        try {
            conn = openWithRedirects(urlStr = urlStr, rangeStart = existingBytes)
            activeConnection = conn

            val code = conn.responseCode
            if (cancelled) throw Exception("다운로드가 취소되었습니다.")
            if (code == 416 && destPart.exists() && destPart.length() > 0L) {
                return
            }
            if (code !in 200..299 && code != HttpURLConnection.HTTP_PARTIAL) {
                throw Exception("다운로드 서버 응답 오류 (HTTP $code)")
            }

            val isResuming = code == HttpURLConnection.HTTP_PARTIAL && existingBytes > 0L
            val contentLen = conn.getHeaderFieldLong("Content-Length", -1L)
            val chunkTotal = when {
                isResuming && contentLen > 0L -> existingBytes + contentLen
                contentLen > 0L -> contentLen
                else -> (overallTotalBytes - priorBytes).coerceAtLeast(1L)
            }
            val displayTotal = overallTotalBytes.coerceAtLeast(priorBytes + chunkTotal)
            var downloaded = if (isResuming) existingBytes else 0L

            RandomAccessFile(destPart, "rw").use { raf ->
                if (isResuming) {
                    raf.seek(existingBytes)
                } else {
                    raf.setLength(0L)
                }
                val buffer = ByteArray(64 * 1024)
                var lastEmitMs = 0L
                conn.inputStream.use { input ->
                    while (true) {
                        if (cancelled) throw Exception("다운로드가 취소되었습니다.")
                        val read = input.read(buffer)
                        if (read == -1) break
                        raf.write(buffer, 0, read)
                        downloaded += read

                        val now = System.currentTimeMillis()
                        if (now - lastEmitMs >= 200L || downloaded >= chunkTotal) {
                            lastEmitMs = now
                            val combined = priorBytes + downloaded
                            val curMb = combined / (1024L * 1024L)
                            val totMb = (displayTotal.coerceAtLeast(1L)) / (1024L * 1024L)
                            onProgress(
                                OnDeviceDownloadState(
                                    modelId = spec.id,
                                    label = spec.label,
                                    active = true,
                                    downloadedBytes = combined,
                                    totalBytes = displayTotal,
                                    statusText = "${spec.label} 다운로드 중 ($curMb / $totMb MB)",
                                )
                            )
                        }
                    }
                }
            }
            if (cancelled) throw Exception("다운로드가 취소되었습니다.")
        } finally {
            runCatching { conn?.disconnect() }
            if (activeConnection === conn) activeConnection = null
        }
    }

    private fun openWithRedirects(urlStr: String, rangeStart: Long, maxHops: Int = 8): HttpURLConnection {
        var current = urlStr
        repeat(maxHops) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                requestMethod = "GET"
                connectTimeout = 15_000
                readTimeout = 30_000
                setRequestProperty("User-Agent", "Pokat-Android/1.0")
                if (rangeStart > 0L) {
                    setRequestProperty("Range", "bytes=$rangeStart-")
                }
            }
            val code = conn.responseCode
            if (code in setOf(301, 302, 303, 307, 308)) {
                val location = conn.getHeaderField("Location")
                conn.disconnect()
                if (location.isNullOrBlank()) {
                    throw IllegalStateException("리다이렉트 주소가 비어 있습니다 (HTTP $code)")
                }
                current = URL(URL(current), location).toString()
            } else {
                return conn
            }
        }
        throw IllegalStateException("다운로드 리다이렉트 횟수를 초과했습니다.")
    }

    companion object {
        private const val MIN_VALID_BYTES = 10L * 1024L * 1024L

        fun hasGgufMagic(file: File): Boolean = runCatching {
            FileInputStream(file).use { fis ->
                val header = ByteArray(4)
                val n = fis.read(header)
                n == 4 &&
                    header[0] == 'G'.code.toByte() &&
                    header[1] == 'G'.code.toByte() &&
                    header[2] == 'U'.code.toByte() &&
                    header[3] == 'F'.code.toByte()
            }
        }.getOrDefault(false)

        fun assembleChunks(chunks: List<File>, target: File): Boolean {
            if (chunks.isEmpty()) return false
            val tmp = File(target.parentFile, "${target.name}.joining")
            return runCatching {
                val buf = ByteArray(64 * 1024)
                tmp.outputStream().use { out ->
                    for (chunk in chunks) {
                        chunk.inputStream().use { inp ->
                            while (true) {
                                val n = inp.read(buf)
                                if (n == -1) break
                                out.write(buf, 0, n)
                            }
                        }
                    }
                }
                if (!hasGgufMagic(tmp)) {
                    tmp.delete()
                    return false
                }
                if (target.exists()) target.delete()
                if (!tmp.renameTo(target)) {
                    tmp.copyTo(target, overwrite = true)
                    tmp.delete()
                }
                chunks.forEach { it.delete() }
                true
            }.getOrElse {
                tmp.delete()
                false
            }
        }
    }
}
