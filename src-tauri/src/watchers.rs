use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::mem::size_of;
use std::path::Path;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};

use crate::{storage, web, win32};

const TICK_INTERVAL_SECS: u64 = 15;
const FOLDER_COOLDOWN_MS: i64 = 15_000;

pub fn list_running_process_names() -> HashSet<String> {
    let mut set = HashSet::new();
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE || snap.is_null() {
            return set;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        if Process32FirstW(snap, &mut entry) != 0 {
            loop {
                let len = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let name = String::from_utf16_lossy(&entry.szExeFile[..len])
                    .trim()
                    .to_lowercase();
                if !name.is_empty() {
                    set.insert(name);
                }
                if Process32NextW(snap, &mut entry) == 0 {
                    break;
                }
            }
        }
        CloseHandle(snap);
    }
    set
}

fn process_matches(running: &HashSet<String>, target: &str) -> bool {
    let t = target.trim().to_lowercase();
    if t.is_empty() {
        return false;
    }
    if running.contains(&t) {
        return true;
    }
    let with_exe = if t.ends_with(".exe") {
        t.clone()
    } else {
        format!("{t}.exe")
    };
    if running.contains(&with_exe) {
        return true;
    }
    let stem = t.trim_end_matches(".exe");
    running.iter().any(|p| p.trim_end_matches(".exe") == stem)
}

pub fn evaluate_process_exit(
    watcher: &mut Value,
    running: &HashSet<String>,
    now_ms: i64,
) -> Option<String> {
    if !watcher["enabled"].as_bool().unwrap_or(false) {
        return None;
    }
    let target = watcher["target"].as_str().unwrap_or("").trim().to_string();
    if target.is_empty() {
        return None;
    }
    let is_alive = process_matches(running, &target);
    let was_running = watcher["seenRunning"].as_bool().unwrap_or(false);
    let one_shot = watcher["oneShot"].as_bool().unwrap_or(true);

    if let Some(obj) = watcher.as_object_mut() {
        obj.insert("lastCheckedAt".to_string(), json!(now_ms));
        if is_alive {
            obj.insert("seenRunning".to_string(), json!(true));
            obj.insert("statusText".to_string(), json!("실행 중 감지됨 (종료 대기)"));
            return None;
        }
        if was_running {
            obj.insert("seenRunning".to_string(), json!(false));
            obj.insert("lastTriggeredAt".to_string(), json!(now_ms));
            let count = obj.get("triggerCount").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
            obj.insert("triggerCount".to_string(), json!(count));
            obj.insert("statusText".to_string(), json!("종료 감지 완료"));
            if one_shot {
                obj.insert("enabled".to_string(), json!(false));
            }
            return Some(format!("프로세스 '{}' 실행이 종료되었습니다.", target));
        }
        obj.insert("statusText".to_string(), json!("실행 시작 대기 중"));
    }
    None
}

fn is_ignored_temp_file(name: &str) -> bool {
    let l = name.to_lowercase();
    l.ends_with(".tmp")
        || l.ends_with(".crdownload")
        || l.ends_with(".part")
        || l.ends_with(".opdownload")
        || l == "desktop.ini"
        || l == "thumbs.db"
}

pub fn snapshot_folder(folder: &str) -> Option<BTreeMap<String, u64>> {
    let p = Path::new(folder.trim());
    if !p.exists() || !p.is_dir() {
        return None;
    }
    let rd = fs::read_dir(p).ok()?;
    let mut map = BTreeMap::new();
    for entry in rd.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if is_ignored_temp_file(&name) {
            continue;
        }
        if let Ok(meta) = entry.metadata() {
            map.insert(name, meta.len());
        }
    }
    Some(map)
}

pub fn evaluate_folder_change(
    watcher: &mut Value,
    snapshot: &BTreeMap<String, u64>,
    now_ms: i64,
) -> Option<String> {
    if !watcher["enabled"].as_bool().unwrap_or(false) {
        return None;
    }
    let has_baseline = watcher.get("baselineFiles").and_then(|v| v.as_array()).is_some();
    let cur_files: Vec<String> = snapshot
        .keys()
        .filter(|n| !is_ignored_temp_file(n))
        .cloned()
        .collect();

    if !has_baseline {
        if let Some(obj) = watcher.as_object_mut() {
            obj.insert("baselineFiles".to_string(), json!(cur_files));
            obj.insert("lastCheckedAt".to_string(), json!(now_ms));
            obj.insert(
                "statusText".to_string(),
                json!(format!("변경 감시 중 (파일 {}개)", snapshot.len())),
            );
        }
        return None;
    }

    let baseline: HashSet<String> = watcher["baselineFiles"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let new_files: Vec<String> = cur_files
        .iter()
        .filter(|n| !baseline.contains(*n))
        .cloned()
        .collect();
    let last_trig = watcher["lastTriggeredAt"].as_i64().unwrap_or(0);

    if let Some(obj) = watcher.as_object_mut() {
        obj.insert("baselineFiles".to_string(), json!(cur_files));
        obj.insert("lastCheckedAt".to_string(), json!(now_ms));
        if !new_files.is_empty() && now_ms - last_trig >= FOLDER_COOLDOWN_MS {
            obj.insert("lastTriggeredAt".to_string(), json!(now_ms));
            let count = obj.get("triggerCount").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
            obj.insert("triggerCount".to_string(), json!(count));
            let preview: Vec<String> = new_files.iter().take(4).cloned().collect();
            let suffix = if new_files.len() > 4 { " 외" } else { "" };
            let detail = format!(
                "폴더에 새 파일 {}개가 추가되었습니다: {}{}",
                new_files.len(),
                preview.join(", "),
                suffix
            );
            obj.insert(
                "statusText".to_string(),
                json!(format!("최근 감지: 새 파일 {}개", new_files.len())),
            );
            return Some(detail);
        }
        obj.insert(
            "statusText".to_string(),
            json!(format!("변경 감시 중 (파일 {}개)", cur_files.len())),
        );
    }
    None
}

pub fn evaluate_web_change(
    watcher: &mut Value,
    results: &[web::WebSearchResult],
    now_ms: i64,
) -> Option<String> {
    if !watcher["enabled"].as_bool().unwrap_or(false) {
        return None;
    }
    let has_baseline = watcher.get("lastSeenUrls").and_then(|v| v.as_array()).is_some();
    let mut seen: Vec<String> = watcher["lastSeenUrls"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    let seen_set: HashSet<String> = seen.iter().cloned().collect();

    if !has_baseline {
        let initial: Vec<String> = results.iter().take(8).map(|r| r.url.clone()).collect();
        if let Some(obj) = watcher.as_object_mut() {
            obj.insert("lastSeenUrls".to_string(), json!(initial));
            obj.insert("lastCheckedAt".to_string(), json!(now_ms));
            obj.insert("statusText".to_string(), json!("웹 변화 추적 중"));
        }
        return None;
    }

    let fresh: Vec<&web::WebSearchResult> = results
        .iter()
        .filter(|r| !r.url.trim().is_empty() && !seen_set.contains(&r.url))
        .collect();

    for r in &fresh {
        seen.insert(0, r.url.clone());
    }
    seen.truncate(24);

    if let Some(obj) = watcher.as_object_mut() {
        obj.insert("lastSeenUrls".to_string(), json!(seen));
        obj.insert("lastCheckedAt".to_string(), json!(now_ms));
        if !fresh.is_empty() {
            obj.insert("lastTriggeredAt".to_string(), json!(now_ms));
            let count = obj.get("triggerCount").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
            obj.insert("triggerCount".to_string(), json!(count));
            let titles: Vec<String> = fresh.iter().take(3).map(|r| r.title.clone()).collect();
            let detail = format!("새 웹 소식 {}건 발견: {}", fresh.len(), titles.join(" / "));
            obj.insert(
                "statusText".to_string(),
                json!(format!("새 소식 {}건 감지됨", fresh.len())),
            );
            return Some(detail);
        }
        obj.insert("statusText".to_string(), json!("웹 변화 추적 중 (변동 없음)"));
    }
    None
}

pub fn spawn_watcher_daemon(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(TICK_INTERVAL_SECS));
        loop {
            interval.tick().await;
            let settings = storage::load_settings();
            if settings["dotPaused"].as_bool() == Some(true) {
                continue;
            }
            let notif_mode = settings["notificationMode"].as_str().unwrap_or("background");
            let mut watchers = storage::load_watchers();
            let Some(arr) = watchers.as_array_mut() else {
                continue;
            };
            if arr.is_empty() {
                continue;
            }

            let now_ms = chrono::Utc::now().timestamp_millis();
            let need_proc = arr.iter().any(|w| {
                w["enabled"].as_bool().unwrap_or(false)
                    && w["kind"].as_str() == Some("process_exit")
            });
            let running = if need_proc {
                list_running_process_names()
            } else {
                HashSet::new()
            };

            let mut changed = false;
            let mut triggered: Vec<(Value, String)> = Vec::new();

            for w in arr.iter_mut() {
                if !w["enabled"].as_bool().unwrap_or(false) {
                    continue;
                }
                let kind = w["kind"].as_str().unwrap_or("").to_string();
                let target = w["target"].as_str().unwrap_or("").to_string();
                let before = w.clone();

                let event_opt = match kind.as_str() {
                    "process_exit" => evaluate_process_exit(w, &running, now_ms),
                    "folder_change" => {
                        if let Some(snap) = snapshot_folder(&target) {
                            evaluate_folder_change(w, &snap, now_ms)
                        } else {
                            if let Some(obj) = w.as_object_mut() {
                                obj.insert("statusText".to_string(), json!("폴더 경로 확인 필요"));
                                obj.insert("lastCheckedAt".to_string(), json!(now_ms));
                            }
                            None
                        }
                    }
                    "web_change" => {
                        let mins = w["checkIntervalMinutes"].as_i64().unwrap_or(30).max(10);
                        let last_chk = w["lastCheckedAt"].as_i64().unwrap_or(0);
                        if last_chk == 0 || now_ms - last_chk >= mins * 60_000 {
                            let res = web::web_search(&target, 6).await.unwrap_or_default();
                            if !res.is_empty() {
                                evaluate_web_change(w, &res, now_ms)
                            } else {
                                if let Some(obj) = w.as_object_mut() {
                                    obj.insert("lastCheckedAt".to_string(), json!(now_ms));
                                    obj.insert("statusText".to_string(), json!("웹 검색 재시도 대기"));
                                }
                                None
                            }
                        } else {
                            None
                        }
                    }
                    _ => None,
                };

                if *w != before {
                    changed = true;
                }
                if let Some(detail) = event_opt {
                    triggered.push((w.clone(), detail));
                }
            }

            if changed {
                let _ = storage::save_watchers(watchers.clone());
                let _ = app.emit("pokat:watchers-updated", watchers);
            }

            for (w, detail) in triggered {
                let title = w["name"].as_str().unwrap_or("감시 알림").to_string();
                if let Ok(updated) = storage::append_activity_item(
                    "schedule",
                    &title,
                    &detail,
                    "ok",
                    false,
                    w["id"].as_str().map(String::from),
                ) {
                    let _ = app.emit("pokat:activity-updated", updated);
                }
                let _ = app.emit(
                    "pokat:watcher-trigger",
                    json!({
                        "watcher": w,
                        "eventDetail": detail,
                    }),
                );
                if notif_mode != "never" {
                    let _ = win32::send_notification(&title, &detail);
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn process_exit_triggers_only_after_seen_running() {
        let mut w = json!({
            "id": "wt1",
            "name": "인코딩 종료 감지",
            "kind": "process_exit",
            "target": "ffmpeg",
            "enabled": true,
            "oneShot": true,
        });
        let empty = HashSet::new();
        assert!(evaluate_process_exit(&mut w, &empty, 1000).is_none());
        assert_eq!(w["statusText"].as_str(), Some("실행 시작 대기 중"));

        let mut active = HashSet::new();
        active.insert("ffmpeg.exe".to_string());
        assert!(evaluate_process_exit(&mut w, &active, 2000).is_none());
        assert_eq!(w["seenRunning"].as_bool(), Some(true));

        let fired = evaluate_process_exit(&mut w, &empty, 3000);
        assert!(fired.is_some());
        assert_eq!(w["enabled"].as_bool(), Some(false));
        assert_eq!(w["triggerCount"].as_u64(), Some(1));
    }

    #[test]
    fn folder_change_seeds_baseline_and_reports_new_non_temp_files() {
        let mut w = json!({
            "id": "wt2",
            "name": "다운로드 감시",
            "kind": "folder_change",
            "target": "C:\\Downloads",
            "enabled": true,
        });
        let mut s1 = BTreeMap::new();
        s1.insert("existing.pdf".to_string(), 100);
        assert!(evaluate_folder_change(&mut w, &s1, 10_000).is_none());

        let mut s2 = s1.clone();
        s2.insert("partial.crdownload".to_string(), 50);
        assert!(evaluate_folder_change(&mut w, &s2, 30_000).is_none());

        let mut s3 = s2.clone();
        s3.insert("report_final.pdf".to_string(), 500);
        let msg = evaluate_folder_change(&mut w, &s3, 50_000).unwrap();
        assert!(msg.contains("report_final.pdf"));
        assert!(!msg.contains("crdownload"));
    }

    #[test]
    fn web_change_seeds_baseline_and_detects_new_urls() {
        let mut w = json!({
            "id": "wt3",
            "name": "신규 소식 감시",
            "kind": "web_change",
            "target": "Pokat release",
            "enabled": true,
        });
        let r1 = vec![web::WebSearchResult {
            title: "v1.4.2".into(),
            url: "https://example.com/142".into(),
            snippet: "".into(),
        }];
        assert!(evaluate_web_change(&mut w, &r1, 10_000).is_none());

        let r2 = vec![
            web::WebSearchResult {
                title: "v1.5.0".into(),
                url: "https://example.com/150".into(),
                snippet: "".into(),
            },
            r1[0].clone(),
        ];
        let fired = evaluate_web_change(&mut w, &r2, 60_000).unwrap();
        assert!(fired.contains("v1.5.0"));
    }
}
