use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::{storage, win32};

const MAX_CLIPS: usize = 12;
const MAX_CLIP_CHARS: usize = 8000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardHistoryItem {
    pub id: String,
    pub text: String,
    pub preview: String,
    pub copied_at: i64,
    pub char_count: usize,
}

fn store() -> &'static Mutex<VecDeque<ClipboardHistoryItem>> {
    static STORE: OnceLock<Mutex<VecDeque<ClipboardHistoryItem>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(VecDeque::new()))
}

pub fn is_sensitive_clip(text: &str, active_window: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_CLIP_CHARS {
        return true;
    }

    let win_lower = active_window.to_lowercase();
    const SENSITIVE_WINDOWS: &[&str] = &[
        "1password",
        "bitwarden",
        "keepass",
        "lastpass",
        "dashlane",
        "inprivate",
        "incognito",
        "시크릿",
        "비밀번호",
    ];
    if SENSITIVE_WINDOWS.iter().any(|k| win_lower.contains(k)) {
        return true;
    }

    const SECRET_MARKERS: &[&str] = &[
        "sk-",
        "ghp_",
        "gho_",
        "github_pat_",
        "AIza",
        "BEGIN PRIVATE KEY",
        "BEGIN RSA PRIVATE KEY",
        "Bearer ",
    ];
    if SECRET_MARKERS.iter().any(|m| trimmed.contains(m)) {
        return true;
    }

    false
}

fn make_preview(text: &str) -> String {
    let single_line = text
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let mut chars = single_line.chars();
    let preview: String = chars.by_ref().take(120).collect();
    if chars.next().is_some() {
        format!("{preview}...")
    } else {
        preview
    }
}

pub fn push_clip_into(
    list: &mut VecDeque<ClipboardHistoryItem>,
    text: &str,
    active_window: &str,
    now_ms: i64,
) -> bool {
    if is_sensitive_clip(text, active_window) {
        return false;
    }
    let normalized = text.trim().to_string();
    if list.front().map(|i| i.text == normalized).unwrap_or(false) {
        return false;
    }
    list.retain(|i| i.text != normalized);
    let char_count = normalized.chars().count();
    let item = ClipboardHistoryItem {
        id: format!("clip_{now_ms}_{}", list.len()),
        preview: make_preview(&normalized),
        text: normalized,
        copied_at: now_ms,
        char_count,
    };
    list.push_front(item);
    while list.len() > MAX_CLIPS {
        list.pop_back();
    }
    true
}

pub fn get_clipboard_history() -> Vec<ClipboardHistoryItem> {
    store()
        .lock()
        .map(|guard| guard.iter().cloned().collect())
        .unwrap_or_default()
}

pub fn clear_clipboard_history() {
    if let Ok(mut guard) = store().lock() {
        guard.clear();
    }
}

pub fn spawn_clipboard_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(2500));
        let mut last_seen = String::new();
        loop {
            interval.tick().await;
            let settings = storage::load_settings();
            if settings["dotPaused"].as_bool() == Some(true)
                || settings["clipboardHistoryEnabled"].as_bool() == Some(false)
            {
                continue;
            }
            let Ok(text) = win32::clipboard_read() else {
                continue;
            };
            let trimmed = text.trim();
            if trimmed.is_empty() || trimmed == last_seen {
                continue;
            }
            last_seen = trimmed.to_string();
            let active_window = win32::get_foreground_window_title();
            let now_ms = chrono::Utc::now().timestamp_millis();
            let updated = {
                let Ok(mut guard) = store().lock() else {
                    continue;
                };
                if push_clip_into(&mut guard, trimmed, &active_window, now_ms) {
                    Some(guard.iter().cloned().collect::<Vec<_>>())
                } else {
                    None
                }
            };
            if let Some(items) = updated {
                let _ = app.emit("pokat:clipboard-updated", items);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn skips_sensitive_and_duplicate_clips() {
        let mut q = VecDeque::new();
        assert!(!push_clip_into(&mut q, "   ", "Notepad", 100));
        assert!(!push_clip_into(&mut q, "sk-1234567890abcdef", "Code.exe", 101));
        assert!(!push_clip_into(&mut q, "hello world", "1Password", 102));
        assert!(!push_clip_into(&mut q, "secret text", "시크릿 모드 - Chrome", 103));
        assert!(!push_clip_into(&mut q, "Bearer eyJhbGciOi", "Terminal", 104));
        assert!(q.is_empty());

        assert!(push_clip_into(&mut q, "첫 번째 메모\n두 번째 줄", "Notepad", 200));
        assert!(!push_clip_into(&mut q, "첫 번째 메모\n두 번째 줄", "Notepad", 201));
        assert_eq!(q.len(), 1);
        assert_eq!(q[0].preview, "첫 번째 메모 두 번째 줄");

        assert!(push_clip_into(&mut q, "두 번째 복사", "Notepad", 202));
        assert!(push_clip_into(&mut q, "첫 번째 메모\n두 번째 줄", "Notepad", 203));
        assert_eq!(q.len(), 2);
        assert_eq!(q[0].text, "첫 번째 메모\n두 번째 줄");
    }

    #[test]
    fn caps_history_at_max_items() {
        let mut q = VecDeque::new();
        for i in 0..20 {
            assert!(push_clip_into(&mut q, &format!("clip item {i}"), "Notepad", 1000 + i));
        }
        assert_eq!(q.len(), MAX_CLIPS);
        assert_eq!(q.front().unwrap().text, "clip item 19");
        assert_eq!(q.back().unwrap().text, "clip item 8");
    }
}
