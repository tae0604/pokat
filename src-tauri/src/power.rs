use serde::Serialize;
use std::sync::{LazyLock, Mutex};
use windows_sys::Win32::Foundation::HWND;
use windows_sys::Win32::UI::Shell::{
    SHQueryUserNotificationState, QUNS_BUSY, QUNS_NOT_PRESENT, QUNS_PRESENTATION_MODE,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowTextW};

use crate::local_engine;

const MAX_DEFERRED_EVENTS: usize = 20;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FocusState {
    pub mode: String,
    pub foreground_app: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeferredEvent {
    pub source: String,
    pub title: String,
    pub detail: String,
    pub rule_prompt: Option<String>,
    pub queued_at: i64,
}

static DEFERRED_EVENTS: LazyLock<Mutex<Vec<DeferredEvent>>> =
    LazyLock::new(|| Mutex::new(Vec::new()));

pub fn map_quns_to_mode(quns: i32) -> &'static str {
    if quns == QUNS_RUNNING_D3D_FULL_SCREEN {
        "game_fullscreen"
    } else if quns == QUNS_PRESENTATION_MODE {
        "presentation"
    } else if quns == QUNS_NOT_PRESENT {
        "locked"
    } else if quns == QUNS_BUSY {
        "game_fullscreen"
    } else {
        "normal"
    }
}

fn foreground_window_title() -> String {
    unsafe {
        let hwnd: HWND = GetForegroundWindow();
        if hwnd.is_null() {
            return String::new();
        }
        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        if len <= 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
            .trim()
            .to_string()
    }
}

pub fn detect_focus_state() -> FocusState {
    let mut quns: i32 = 5;
    let hr = unsafe { SHQueryUserNotificationState(&mut quns) };
    let mode = if hr == 0 {
        map_quns_to_mode(quns)
    } else {
        "normal"
    };
    FocusState {
        mode: mode.to_string(),
        foreground_app: foreground_window_title(),
    }
}

pub fn should_defer_ai_now(settings: &serde_json::Value) -> bool {
    if settings["gameModeAutoPause"].as_bool() == Some(false) {
        return false;
    }
    let state = detect_focus_state();
    state.mode == "game_fullscreen" || state.mode == "presentation"
}

fn push_deferred_into(
    list: &mut Vec<DeferredEvent>,
    source: &str,
    title: &str,
    detail: &str,
    rule_prompt: Option<String>,
    now_ms: i64,
) {
    let key = format!("{source}:{}", title.trim().to_lowercase());
    if let Some(existing) = list
        .iter_mut()
        .find(|e| format!("{}:{}", e.source, e.title.trim().to_lowercase()) == key)
    {
        existing.detail = detail.to_string();
        existing.rule_prompt = rule_prompt;
        existing.queued_at = now_ms;
        return;
    }
    list.push(DeferredEvent {
        source: source.to_string(),
        title: title.to_string(),
        detail: detail.to_string(),
        rule_prompt,
        queued_at: now_ms,
    });
    if list.len() > MAX_DEFERRED_EVENTS {
        let drop_count = list.len() - MAX_DEFERRED_EVENTS;
        list.drain(0..drop_count);
    }
}

pub fn push_deferred_event(source: &str, title: &str, detail: &str, rule_prompt: Option<String>) {
    let now_ms = chrono::Utc::now().timestamp_millis();
    if let Ok(mut guard) = DEFERRED_EVENTS.lock() {
        push_deferred_into(&mut guard, source, title, detail, rule_prompt, now_ms);
    }
}

pub fn take_deferred_events() -> Vec<DeferredEvent> {
    DEFERRED_EVENTS
        .lock()
        .map(|mut g| std::mem::take(&mut *g))
        .unwrap_or_default()
}

pub fn deferred_count() -> usize {
    DEFERRED_EVENTS.lock().map(|g| g.len()).unwrap_or(0)
}

pub fn current_power_status(settings: &serde_json::Value) -> serde_json::Value {
    let focus = detect_focus_state();
    let idle_unload_minutes = settings["idleUnloadMinutes"]
        .as_u64()
        .unwrap_or(5);
    serde_json::json!({
        "focusMode": focus.mode,
        "foregroundApp": focus.foreground_app,
        "modelLoaded": local_engine::is_managed_server_active(),
        "idleSec": local_engine::idle_seconds(),
        "deferredCount": deferred_count(),
        "gameModeAutoPause": settings["gameModeAutoPause"].as_bool() != Some(false),
        "idleUnloadMinutes": idle_unload_minutes,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_quns_codes_cleanly() {
        assert_eq!(map_quns_to_mode(QUNS_RUNNING_D3D_FULL_SCREEN), "game_fullscreen");
        assert_eq!(map_quns_to_mode(QUNS_BUSY), "game_fullscreen");
        assert_eq!(map_quns_to_mode(QUNS_PRESENTATION_MODE), "presentation");
        assert_eq!(map_quns_to_mode(QUNS_NOT_PRESENT), "locked");
        assert_eq!(map_quns_to_mode(5), "normal");
    }

    #[test]
    fn deferred_queue_dedupes_caps_and_drains() {
        let mut q = Vec::new();
        push_deferred_into(&mut q, "email", "영수증 메일", "첫 요약", None, 100);
        push_deferred_into(&mut q, "email", "영수증 메일", "갱신 요약", None, 200);
        assert_eq!(q.len(), 1);
        assert_eq!(q[0].detail, "갱신 요약");

        for i in 0..25 {
            push_deferred_into(&mut q, "rss", &format!("피드 {i}"), "내용", None, 300 + i);
        }
        assert_eq!(q.len(), MAX_DEFERRED_EVENTS);
        let drained = std::mem::take(&mut q);
        assert_eq!(drained.len(), MAX_DEFERRED_EVENTS);
        assert!(q.is_empty());
    }
}
