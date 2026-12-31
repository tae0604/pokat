use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::time::Duration;
use windows_sys::Win32::Foundation::CloseHandle;
use windows_sys::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

use crate::{storage, win32};

const POLL_INTERVAL_SECS: i64 = 15;
const COALESCE_GAP_MS: i64 = 45_000;
const RETENTION_MS: i64 = 7 * 24 * 60 * 60 * 1000;
const MAX_HISTORY_ENTRIES: usize = 250;

fn friendly_app_name(exe_name: &str) -> String {
    let lower = exe_name.trim().to_lowercase();
    match lower.as_str() {
        "chrome.exe" | "chrome" => "Chrome".to_string(),
        "msedge.exe" | "msedge" => "Edge".to_string(),
        "brave.exe" | "brave" => "Brave".to_string(),
        "firefox.exe" | "firefox" => "Firefox".to_string(),
        "code.exe" | "code" => "VS Code".to_string(),
        "cursor.exe" | "cursor" => "Cursor".to_string(),
        "explorer.exe" | "explorer" => "탐색기".to_string(),
        "discord.exe" | "discord" => "Discord".to_string(),
        "kakaotalk.exe" | "kakaotalk" => "카카오톡".to_string(),
        "notepad.exe" | "notepad" => "메모장".to_string(),
        "windowsterminal.exe" | "wt.exe" => "터미널".to_string(),
        "powershell.exe" | "pwsh.exe" => "PowerShell".to_string(),
        "winword.exe" => "Word".to_string(),
        "excel.exe" => "Excel".to_string(),
        "powerpnt.exe" => "PowerPoint".to_string(),
        "spotify.exe" => "Spotify".to_string(),
        "steam.exe" | "steamwebhelper.exe" => "Steam".to_string(),
        "notion.exe" => "Notion".to_string(),
        "slack.exe" => "Slack".to_string(),
        "obs64.exe" => "OBS Studio".to_string(),
        _ => Path::new(exe_name)
            .file_stem()
            .and_then(|s| s.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("앱")
            .to_string(),
    }
}

pub fn is_sensitive_or_ignored(app: &str, title: &str) -> bool {
    let clean_title = title.trim();
    if clean_title.is_empty() {
        return true;
    }
    let tl = clean_title.to_lowercase();
    let al = app.trim().to_lowercase();

    if matches!(
        al.as_str(),
        "pokat" | "lockapp" | "searchhost" | "shellexperiencehost" | "startmenuexperiencehost"
    ) {
        return true;
    }
    if matches!(
        tl.as_str(),
        "pokat"
            | "pokatcontroloverlay"
            | "program manager"
            | "default ime"
            | "msctfime ui"
            | "windows input experience"
            | "windows 입력 환경"
            | "microsoft text input application"
            | "windows 기본 잠금 화면"
    ) {
        return true;
    }

    const PRIVACY_TOKENS: &[&str] = &[
        "inprivate",
        "incognito",
        "private browsing",
        "시크릿",
        "사생활 보호",
        "1password",
        "bitwarden",
        "keepass",
        "lastpass",
        "password",
        "비밀번호",
    ];
    PRIVACY_TOKENS.iter().any(|tok| tl.contains(tok) || al.contains(tok))
}

fn read_process_exe_name(pid: u32) -> Option<String> {
    if pid == 0 {
        return None;
    }
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = vec![0u16; 1024];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        if ok == 0 || len == 0 {
            return None;
        }
        let full = String::from_utf16_lossy(&buf[..len as usize]);
        Path::new(&full)
            .file_name()
            .and_then(|s| s.to_str())
            .map(String::from)
    }
}

pub fn read_foreground_app() -> Option<(String, String)> {
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.is_null() {
        return None;
    }
    let title = win32::get_foreground_window_title();
    let mut pid: u32 = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, &mut pid);
    }
    let exe = read_process_exe_name(pid).unwrap_or_default();
    let app = friendly_app_name(&exe);
    if is_sensitive_or_ignored(&app, &title) {
        return None;
    }
    let trimmed_title: String = title.chars().take(120).collect();
    Some((app, trimmed_title))
}

pub fn record_sample_in_list(
    list: &mut Vec<Value>,
    app: &str,
    title: &str,
    now_ms: i64,
    poll_sec: i64,
) {
    if is_sensitive_or_ignored(app, title) {
        return;
    }
    let safe_poll = poll_sec.max(1);
    let trimmed_title: String = title.chars().take(120).collect();

    if let Some(first) = list.first_mut() {
        let same_app = first["appName"].as_str() == Some(app);
        let same_title = first["windowTitle"].as_str() == Some(trimmed_title.as_str());
        let prev_end = first["endedAt"].as_i64().unwrap_or(0);
        if same_app && same_title && now_ms >= prev_end && now_ms - prev_end <= COALESCE_GAP_MS {
            let started = first["startedAt"].as_i64().unwrap_or(now_ms);
            let new_end = now_ms + safe_poll * 1000;
            let dur = ((new_end - started) / 1000).max(safe_poll);
            if let Some(obj) = first.as_object_mut() {
                obj.insert("endedAt".to_string(), json!(new_end));
                obj.insert("durationSec".to_string(), json!(dur));
            }
            return;
        }
    }

    let entry = json!({
        "id": format!("pch_{now_ms}_{}", list.len()),
        "appName": app,
        "windowTitle": trimmed_title,
        "startedAt": now_ms,
        "endedAt": now_ms + safe_poll * 1000,
        "durationSec": safe_poll,
    });
    list.insert(0, entry);

    let cutoff = now_ms - RETENTION_MS;
    list.retain(|item| item["endedAt"].as_i64().unwrap_or(0) >= cutoff);
    if list.len() > MAX_HISTORY_ENTRIES {
        list.truncate(MAX_HISTORY_ENTRIES);
    }
}

pub fn query_pc_history_from_list(
    list: &[Value],
    hours: f64,
    query: Option<&str>,
    now_ms: i64,
    enabled: bool,
) -> Value {
    let clamped_hours = hours.clamp(1.0, 168.0);
    let cutoff = now_ms - (clamped_hours * 3_600_000.0) as i64;
    let needle = query.map(|q| q.trim().to_lowercase()).filter(|q| !q.is_empty());

    let mut filtered: Vec<Value> = Vec::new();
    let mut agg: HashMap<String, (i64, u64)> = HashMap::new();
    let mut total_sec: i64 = 0;

    for item in list {
        let ended = item["endedAt"].as_i64().unwrap_or(0);
        if ended < cutoff {
            continue;
        }
        let app = item["appName"].as_str().unwrap_or("앱");
        let title = item["windowTitle"].as_str().unwrap_or("");
        if let Some(ref q) = needle {
            if !app.to_lowercase().contains(q) && !title.to_lowercase().contains(q) {
                continue;
            }
        }
        let dur = item["durationSec"].as_i64().unwrap_or(0).max(0);
        total_sec += dur;
        let entry = agg.entry(app.to_string()).or_insert((0, 0));
        entry.0 += dur;
        entry.1 += 1;
        if filtered.len() < 80 {
            filtered.push(item.clone());
        }
    }

    let mut top_apps: Vec<(String, i64, u64)> = agg
        .into_iter()
        .map(|(app, (sec, cnt))| (app, sec, cnt))
        .collect();
    top_apps.sort_by(|a, b| b.1.cmp(&a.1));
    top_apps.truncate(10);

    let top_apps_json: Vec<Value> = top_apps
        .into_iter()
        .map(|(app, sec, cnt)| {
            json!({
                "appName": app,
                "totalSec": sec,
                "sessions": cnt,
            })
        })
        .collect();

    json!({
        "entries": filtered,
        "topApps": top_apps_json,
        "totalTrackedSec": total_sec,
        "enabled": enabled,
    })
}

pub fn query_pc_history(hours: Option<f64>, query: Option<String>) -> Value {
    let settings = storage::load_settings();
    let enabled = settings["computerHistoryEnabled"].as_bool().unwrap_or(true);
    let list = storage::load_pc_history().as_array().cloned().unwrap_or_default();
    let now_ms = chrono::Utc::now().timestamp_millis();
    query_pc_history_from_list(
        &list,
        hours.unwrap_or(24.0),
        query.as_deref(),
        now_ms,
        enabled,
    )
}

pub fn spawn_context_tracker() {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(POLL_INTERVAL_SECS as u64));
        loop {
            interval.tick().await;
            let settings = storage::load_settings();
            if settings["dotPaused"].as_bool() == Some(true)
                || settings["computerHistoryEnabled"].as_bool() == Some(false)
            {
                continue;
            }
            if let Some((app, title)) = read_foreground_app() {
                let mut list = storage::load_pc_history().as_array().cloned().unwrap_or_default();
                let now_ms = chrono::Utc::now().timestamp_millis();
                record_sample_in_list(&mut list, &app, &title, now_ms, POLL_INTERVAL_SECS);
                let _ = storage::save_pc_history(Value::Array(list));
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_sensitive_and_system_windows() {
        assert!(is_sensitive_or_ignored("Pokat", "Pokat"));
        assert!(is_sensitive_or_ignored("Chrome", "새 탭 - InPrivate"));
        assert!(is_sensitive_or_ignored("Edge", "비밀번호 관리자"));
        assert!(is_sensitive_or_ignored("1Password", "Vault"));
        assert!(is_sensitive_or_ignored("Chrome", ""));
        assert!(!is_sensitive_or_ignored("VS Code", "runner.ts - pokat"));
        assert!(!is_sensitive_or_ignored("Chrome", "GitHub - tae0604/pokat"));
    }

    #[test]
    fn coalesces_consecutive_sessions_and_aggregates_top_apps() {
        let mut list = Vec::new();
        let t0 = 1_700_000_000_000i64;
        record_sample_in_list(&mut list, "VS Code", "App.tsx", t0, 15);
        record_sample_in_list(&mut list, "VS Code", "App.tsx", t0 + 15_000, 15);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["durationSec"].as_i64(), Some(30));

        record_sample_in_list(&mut list, "Chrome", "Docs", t0 + 30_000, 15);
        assert_eq!(list.len(), 2);

        let res = query_pc_history_from_list(&list, 24.0, None, t0 + 60_000, true);
        assert_eq!(res["totalTrackedSec"].as_i64(), Some(45));
        assert_eq!(res["topApps"][0]["appName"].as_str(), Some("VS Code"));
        assert_eq!(res["topApps"][0]["totalSec"].as_i64(), Some(30));

        let filtered = query_pc_history_from_list(&list, 24.0, Some("docs"), t0 + 60_000, true);
        assert_eq!(filtered["entries"].as_array().unwrap().len(), 1);
        assert_eq!(filtered["entries"][0]["appName"].as_str(), Some("Chrome"));
    }
}
