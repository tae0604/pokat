package com.pokat.assistant

import com.pokat.assistant.local.OnDeviceModelManager
import com.pokat.assistant.local.OnDeviceStreamParser
import java.io.File
import com.pokat.assistant.model.ON_DEVICE_MODELS
import com.pokat.assistant.model.PEBBLE_PRESETS
import com.pokat.assistant.model.canRunComfortably
import com.pokat.assistant.model.formatModelDisplayName
import com.pokat.assistant.model.isHiddenCompanionModel
import com.pokat.assistant.model.isPebbleWordmarkModel
import com.pokat.assistant.model.recommendOnDeviceModel
import com.pokat.assistant.remote.PcRemoteClient
import com.pokat.assistant.tools.AndroidTools
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PokatModelsTest {
    @Test
    fun pebblePresetsHaveCleanDescriptionsWithoutBaseModelLeaks() {
        assertEquals(4, PEBBLE_PRESETS.size)
        for (p in PEBBLE_PRESETS) {
            assertFalse(p.subtitle.lowercase().contains("gemma"))
            assertFalse(p.subtitle.lowercase().contains("qwen"))
            if (p.id != "pebble-mini") {
                assertTrue(isPebbleWordmarkModel(p.id))
            }
        }
        assertEquals(3, ON_DEVICE_MODELS.size)
        for (m in ON_DEVICE_MODELS) {
            assertFalse(m.label.lowercase().contains("qwen"))
            assertFalse(m.subtitle.lowercase().contains("qwen"))
            assertFalse(m.subtitle.lowercase().contains("gguf"))
        }
    }

    @Test
    fun recommendsOnDeviceTierFromTotalRamAndArch() {
        assertEquals("pebble-pro", recommendOnDeviceModel(12.0, is64Bit = true).id)
        assertEquals("pebble-lite", recommendOnDeviceModel(8.0, is64Bit = true).id)
        assertEquals("pebble-mini", recommendOnDeviceModel(3.6, is64Bit = true).id)
        // 32-bit devices always fall back to ultra-lightweight Mini
        assertEquals("pebble-mini", recommendOnDeviceModel(8.0, is64Bit = false).id)
        assertFalse(canRunComfortably(ON_DEVICE_MODELS.first { it.id == "pebble-lite" }, 8.0, is64Bit = false))
        assertTrue(canRunComfortably(ON_DEVICE_MODELS.first { it.id == "pebble-mini" }, 3.0, is64Bit = false))
    }

    @Test
    fun normalizesPcRemoteUrls() {
        assertEquals("http://192.168.0.2:17890", PcRemoteClient.normalizeBaseUrl("192.168.0.2"))
        assertEquals("http://127.0.0.1:17890", PcRemoteClient.normalizeBaseUrl("http://127.0.0.1:17890/"))
        assertEquals("https://pc.example.com:9000", PcRemoteClient.normalizeBaseUrl("https://pc.example.com:9000/"))
    }

    @Test
    fun formatsModelDisplayNamesAndFiltersHiddenCompanions() {
        assertEquals("Pebble 1.0 Mini", formatModelDisplayName("pebble-mini"))
        assertEquals("Pebble 1.0 Lite", formatModelDisplayName("pebble-lite"))
        assertEquals("Pebble 1.0 Pro", formatModelDisplayName("pebble-pro:latest"))
        assertEquals("Pebble 1.0 Ultra", formatModelDisplayName("pebble-ultra"))
        assertEquals("llama3.2:3b", formatModelDisplayName("llama3.2:3b"))
        assertTrue(isHiddenCompanionModel("pebble-pro-think"))
        assertFalse(isHiddenCompanionModel("pebble-pro"))
    }

    @Test
    fun streamParserSeparatesSplitThinkAndToolCallTags() {
        val thinking = StringBuilder()
        val content = StringBuilder()
        val parser = OnDeviceStreamParser(
            onThinkingDelta = { thinking.append(it) },
            onContentDelta = { content.append(it) },
        )
        parser.feed("<thi")
        parser.feed("nk>생각 중입니다</th")
        parser.feed("ink>\n<tool_ca")
        parser.feed("ll>{\"name\":\"device_info\",\"arguments\":{}}</tool_call>\n완료!")
        parser.finish()

        assertEquals("생각 중입니다", thinking.toString())
        assertEquals("완료!", content.toString())
        assertEquals(1, parser.toolCalls.size)
        assertEquals("device_info", parser.toolCalls[0].name)
        assertEquals("{}", parser.toolCalls[0].argsJson)
    }

    @Test
    fun streamParserParsesQwen35XmlToolCallsAndStartInThink() {
        val thinking = StringBuilder()
        val content = StringBuilder()
        val parser = OnDeviceStreamParser(
            onThinkingDelta = { thinking.append(it) },
            onContentDelta = { content.append(it) },
            startInThink = true,
        )
        parser.feed("타이머를 맞춰야 한다.</th")
        parser.feed("ink>\n<tool_call>\n<function=set_timer>\n<parameter=seconds>\n180\n</parameter>\n<parameter=label>\n라면\n</parameter>\n</function>\n</tool_call>")
        parser.finish()

        assertEquals("타이머를 맞춰야 한다.", thinking.toString())
        assertEquals("", content.toString().trim())
        assertEquals(1, parser.toolCalls.size)
        assertEquals("set_timer", parser.toolCalls[0].name)
        assertTrue(parser.toolCalls[0].argsJson.contains("\"seconds\":180"))
        assertTrue(parser.toolCalls[0].argsJson.contains("\"label\":\"라면\""))
    }

    @Test
    fun onDeviceModelsPointToCustomPebbleReleaseAndAssembleChunks() {
        for (m in ON_DEVICE_MODELS) {
            assertTrue(m.downloadUrl.startsWith("https://github.com/tae0604/pokat/releases/download/pebble-1.0-models/"))
            assertTrue(m.downloadUrls.isNotEmpty())
        }
        val pro = ON_DEVICE_MODELS.first { it.id == "pebble-pro" }
        assertEquals(2, pro.downloadUrls.size)

        val dir = kotlin.io.path.createTempDirectory("pokat-join-test").toFile()
        try {
            val c1 = File(dir, "m.gguf.chunk0").apply { writeBytes("GGUF\u0003\u0000".toByteArray()) }
            val c2 = File(dir, "m.gguf.chunk1").apply { writeBytes("\u0000\u0000ok".toByteArray()) }
            val target = File(dir, "m.gguf")
            assertTrue(OnDeviceModelManager.assembleChunks(listOf(c1, c2), target))
            assertTrue(OnDeviceModelManager.hasGgufMagic(target))
            assertEquals(10L, target.length())
            assertFalse(c1.exists())
            assertFalse(c2.exists())

            val bad = File(dir, "bad.chunk0").apply { writeBytes("NOPE1234".toByteArray()) }
            val badTarget = File(dir, "bad.gguf")
            assertFalse(OnDeviceModelManager.assembleChunks(listOf(bad), badTarget))
            assertFalse(badTarget.exists())
        } finally {
            dir.deleteRecursively()
        }
    }

    @Test
    fun stripsHtmlAndDecodesEntities() {
        val raw = "<a href='x'>Hello &amp; <b>Pokat</b>&nbsp;1.0</a>"
        assertEquals("Hello & Pokat 1.0", AndroidTools.stripTags(raw))
    }
}
