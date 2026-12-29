package com.pokat.assistant.service

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.graphics.Path
import android.graphics.Rect
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import kotlinx.coroutines.suspendCancellableCoroutine
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.resume

class PokatAccessibilityService : AccessibilityService() {

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Live inspection happens on demand via inspectScreenNodes()
    }

    override fun onInterrupt() {
        // No persistent speech/audio state
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun inspectScreenNodes(filter: String? = null): String {
        val root = rootInActiveWindow ?: return "현재 활성 화면을 읽을 수 없습니다."
        val dm = resources.displayMetrics
        val sw = dm.widthPixels.coerceAtLeast(1)
        val sh = dm.heightPixels.coerceAtLeast(1)
        val needle = filter?.trim()?.lowercase().orEmpty()

        val nodes = JSONArray()
        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 18 || nodes.length() >= 80) return
            val rect = Rect()
            node.getBoundsInScreen(rect)
            val text = node.text?.toString()?.trim().orEmpty()
            val desc = node.contentDescription?.toString()?.trim().orEmpty()
            val interactive = node.isClickable || node.isEditable || node.isCheckable || node.isScrollable
            val hasLabel = text.isNotEmpty() || desc.isNotEmpty()

            if (rect.width() > 4 && rect.height() > 4 && (interactive || hasLabel)) {
                val combined = "$text $desc".lowercase()
                if (needle.isEmpty() || combined.contains(needle)) {
                    val nx = (((rect.left + rect.right) / 2f) / sw * 1000f).toInt().coerceIn(0, 1000)
                    val ny = (((rect.top + rect.bottom) / 2f) / sh * 1000f).toInt().coerceIn(0, 1000)
                    nodes.put(JSONObject().apply {
                        if (text.isNotEmpty()) put("text", text.take(80))
                        if (desc.isNotEmpty() && desc != text) put("desc", desc.take(80))
                        put("clickable", node.isClickable)
                        if (node.isEditable) put("editable", true)
                        put("center", "[$nx,$ny]")
                    })
                }
            }
            for (i in 0 until node.childCount) {
                walk(node.getChild(i), depth + 1)
            }
        }
        walk(root, 0)

        return JSONObject().apply {
            put("package", root.packageName?.toString().orEmpty())
            put("screen", "${sw}x${sh}")
            put("count", nodes.length())
            put("elements", nodes)
        }.toString()
    }

    suspend fun tapNormalized(normX: Double, normY: Double): Boolean =
        suspendCancellableCoroutine { cont ->
            val dm = resources.displayMetrics
            val px = (normX.coerceIn(0.0, 1000.0) / 1000.0 * dm.widthPixels).toFloat()
            val py = (normY.coerceIn(0.0, 1000.0) / 1000.0 * dm.heightPixels).toFloat()
            val path = Path().apply { moveTo(px, py) }
            val stroke = GestureDescription.StrokeDescription(path, 0L, 65L)
            val gesture = GestureDescription.Builder().addStroke(stroke).build()
            val ok = dispatchGesture(
                gesture,
                object : GestureResultCallback() {
                    override fun onCompleted(gestureDescription: GestureDescription?) {
                        if (cont.isActive) cont.resume(true)
                    }

                    override fun onCancelled(gestureDescription: GestureDescription?) {
                        if (cont.isActive) cont.resume(false)
                    }
                },
                null,
            )
            if (!ok && cont.isActive) cont.resume(false)
        }

    suspend fun swipeNormalized(
        x1: Double,
        y1: Double,
        x2: Double,
        y2: Double,
        durationMs: Long = 320L,
    ): Boolean = suspendCancellableCoroutine { cont ->
        val dm = resources.displayMetrics
        val path = Path().apply {
            moveTo(
                (x1.coerceIn(0.0, 1000.0) / 1000.0 * dm.widthPixels).toFloat(),
                (y1.coerceIn(0.0, 1000.0) / 1000.0 * dm.heightPixels).toFloat(),
            )
            lineTo(
                (x2.coerceIn(0.0, 1000.0) / 1000.0 * dm.widthPixels).toFloat(),
                (y2.coerceIn(0.0, 1000.0) / 1000.0 * dm.heightPixels).toFloat(),
            )
        }
        val stroke = GestureDescription.StrokeDescription(path, 0L, durationMs.coerceIn(80L, 1500L))
        val gesture = GestureDescription.Builder().addStroke(stroke).build()
        val ok = dispatchGesture(
            gesture,
            object : GestureResultCallback() {
                override fun onCompleted(gestureDescription: GestureDescription?) {
                    if (cont.isActive) cont.resume(true)
                }

                override fun onCancelled(gestureDescription: GestureDescription?) {
                    if (cont.isActive) cont.resume(false)
                }
            },
            null,
        )
        if (!ok && cont.isActive) cont.resume(false)
    }

    fun typeTextInFocused(text: String): Boolean {
        val root = rootInActiveWindow ?: return false
        var target: AccessibilityNodeInfo? = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT)
        if (target == null || !target.isEditable) {
            fun findEditable(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
                if (node == null) return null
                if (node.isEditable && node.isVisibleToUser) return node
                for (i in 0 until node.childCount) {
                    val found = findEditable(node.getChild(i))
                    if (found != null) return found
                }
                return null
            }
            target = findEditable(root)
        }
        if (target == null) return false
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        return target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    fun pressGlobal(action: String): Boolean = when (action.trim().lowercase()) {
        "back" -> performGlobalAction(GLOBAL_ACTION_BACK)
        "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
        "recents" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
        "notifications" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
        else -> false
    }

    companion object {
        @Volatile
        var instance: PokatAccessibilityService? = null
            private set

        val isEnabled: Boolean get() = instance != null
    }
}
