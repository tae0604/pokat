package com.pokat.assistant

import com.pokat.assistant.local.OnDeviceStreamParser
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
        assertEquals(3, PEBBLE_PRESETS.size)
        for (p in PEBBLE_PRESETS) {
            assertFalse(p.subtitle.lowercase().contains("gemma"))
            assertFalse(p.subtitle.lowercase().contains("qwen"))
            assertTrue(isPebbleWordmarkModel(p.id))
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
    fun stripsHtmlAndDecodesEntities() {
        val raw = "<a href='x'>Hello &amp; <b>Pokat</b>&nbsp;1.0</a>"
        assertEquals("Hello & Pokat 1.0", AndroidTools.stripTags(raw))
    }
}
