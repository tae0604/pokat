use chrono::{Datelike, Local, Timelike};
use serde::Serialize;
use serde_json::json;
use std::mem::size_of;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use windows_sys::Win32::Foundation::FILETIME;
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows_sys::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows_sys::Win32::System::Threading::GetSystemTimes;

use crate::{context_tracker, storage, win32};

const ALERT_COOLDOWN_MS: i64 = 60 * 60 * 1000;
const TASK_REMIND_COOLDOWN_MS: i64 = 4 * 60 * 60 * 1000;
const DOWNLOAD_REMIND_COOLDOWN_MS: i64 = 24 * 60 * 60 * 1000;
const RAM_WARN_PCT: u32 = 92;
const DISK_WARN_GB: f64 = 8.0;

#[derive(Debug, Clone, Copy)]
pub struct SystemHealthSnapshot {
    pub memory_load_pct: u32,
    pub avail_ram_gb: f64,
    pub total_ram_gb: f64,
    pub free_disk_gb: f64,
    pub total_disk_gb: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemTelemetry {
    pub cpu_percent: u32,
    pub memory_load_pct: u32,
    pub used_ram_gb: f64,
    pub total_ram_gb: f64,
    pub avail_ram_gb: f64,
    pub free_disk_gb: f64,
    pub total_disk_gb: f64,
    pub disk_used_pct: u32,
    pub has_battery: bool,
    pub battery_percent: Option<u32>,
    pub is_charging: bool,
    pub open_window_count: usize,
}

fn filetime_to_u64(ft: FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
}

fn sample_cpu_times() -> Option<(u64, u64, u64)> {
    let mut idle = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let mut kernel = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let mut user = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
    let ok = unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) };
    if ok == 0 {
        return None;
    }
    Some((
        filetime_to_u64(idle),
        filetime_to_u64(kernel),
        filetime_to_u64(user),
    ))
}

fn read_cpu_percent() -> u32 {
    static PREV_CPU: OnceLock<Mutex<Option<(u64, u64, u64)>>> = OnceLock::new();
    let lock = PREV_CPU.get_or_init(|| Mutex::new(None));
    let mut guard = match lock.lock() {
        Ok(g) => g,
        Err(_) => return 0,
    };

    let (prev_idle, prev_kernel, prev_user) = match *guard {
        Some(prev) => prev,
        None => {
            let Some(first) = sample_cpu_times() else {
                return 0;
            };
            std::thread::sleep(Duration::from_millis(60));
            first
        }
    };

    let Some(cur) = sample_cpu_times() else {
        return 0;
    };
    *guard = Some(cur);

    let idle_delta = cur.0.saturating_sub(prev_idle);
    let kernel_delta = cur.1.saturating_sub(prev_kernel);
    let user_delta = cur.2.saturating_sub(prev_user);
    let total = kernel_delta.saturating_add(user_delta);
    if total == 0 {
        return 0;
    }
    let busy = total.saturating_sub(idle_delta);
    (((busy as f64) / (total as f64)) * 100.0).round().clamp(0.0, 100.0) as u32
}

pub fn read_system_telemetry() -> SystemTelemetry {
    let cpu_percent = read_cpu_percent();
    let snap = read_system_health().unwrap_or(SystemHealthSnapshot {
        memory_load_pct: 0,
        avail_ram_gb: 0.0,
        total_ram_gb: 0.0,
        free_disk_gb: 0.0,
        total_disk_gb: 0.0,
    });
    let used_ram_gb = (snap.total_ram_gb - snap.avail_ram_gb).max(0.0);
    let disk_used_pct = if snap.total_disk_gb > 0.0 && snap.total_disk_gb < 900_000.0 {
        (((snap.total_disk_gb - snap.free_disk_gb).max(0.0) / snap.total_disk_gb) * 100.0)
            .round()
            .clamp(0.0, 100.0) as u32
    } else {
        0
    };

    let mut power: SYSTEM_POWER_STATUS = unsafe { std::mem::zeroed() };
    let power_ok = unsafe { GetSystemPowerStatus(&mut power) } != 0;
    let has_battery = power_ok && (power.BatteryFlag & 128) == 0 && power.BatteryLifePercent <= 100;
    let battery_percent = if has_battery {
        Some(power.BatteryLifePercent as u32)
    } else {
        None
    };
    let is_charging = power_ok && power.ACLineStatus == 1;
    let open_window_count = win32::list_visible_windows().len();

    SystemTelemetry {
        cpu_percent,
        memory_load_pct: snap.memory_load_pct,
        used_ram_gb: (used_ram_gb * 10.0).round() / 10.0,
        total_ram_gb: (snap.total_ram_gb * 10.0).round() / 10.0,
        avail_ram_gb: (snap.avail_ram_gb * 10.0).round() / 10.0,
        free_disk_gb: (snap.free_disk_gb * 10.0).round() / 10.0,
        total_disk_gb: (snap.total_disk_gb * 10.0).round() / 10.0,
        disk_used_pct,
        has_battery,
        battery_percent,
        is_charging,
        open_window_count,
    }
}

pub fn compute_ram_usage_pct(total_bytes: u64, avail_bytes: u64) -> u32 {
    if total_bytes == 0 {
        return 0;
    }
    let used = total_bytes.saturating_sub(avail_bytes);
    (((used as f64) / (total_bytes as f64)) * 100.0)
        .round()
        .clamp(0.0, 100.0) as u32
}

pub fn read_system_health() -> Option<SystemHealthSnapshot> {
    let mut mem = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        dwMemoryLoad: 0,
        ullTotalPhys: 0,
        ullAvailPhys: 0,
        ullTotalPageFile: 0,
        ullAvailPageFile: 0,
        ullTotalVirtual: 0,
        ullAvailVirtual: 0,
        ullAvailExtendedVirtual: 0,
    };
    let mem_ok = unsafe { GlobalMemoryStatusEx(&mut mem) };
    if mem_ok == 0 {
        return None;
    }

    let root: Vec<u16> = "C:\\\0".encode_utf16().collect();
    let mut free_avail = 0u64;
    let mut total_bytes = 0u64;
    let mut total_free = 0u64;
    let disk_ok = unsafe {
        GetDiskFreeSpaceExW(
            root.as_ptr(),
            &mut free_avail,
            &mut total_bytes,
            &mut total_free,
        )
    };
    let gb = 1024.0_f64 * 1024.0 * 1024.0;
    let (free_disk_gb, total_disk_gb) = if disk_ok != 0 {
        (free_avail as f64 / gb, total_bytes as f64 / gb)
    } else {
        (999.0, 999.0)
    };

    Some(SystemHealthSnapshot {
        memory_load_pct: compute_ram_usage_pct(mem.ullTotalPhys, mem.ullAvailPhys),
        avail_ram_gb: mem.ullAvailPhys as f64 / gb,
        total_ram_gb: mem.ullTotalPhys as f64 / gb,
        free_disk_gb,
        total_disk_gb,
    })
}

pub fn evaluate_health_alerts(
    snap: SystemHealthSnapshot,
    last_ram_alert_ms: i64,
    last_disk_alert_ms: i64,
    now_ms: i64,
) -> Option<(String, String, &'static str)> {
    let used_ram_gb = (snap.total_ram_gb - snap.avail_ram_gb).max(0.0);
    let display_ram_pct = if snap.total_ram_gb > 0.0 {
        ((used_ram_gb / snap.total_ram_gb) * 100.0)
            .round()
            .clamp(0.0, 100.0) as u32
    } else {
        snap.memory_load_pct
    };
    if display_ram_pct >= RAM_WARN_PCT && (now_ms - last_ram_alert_ms >= ALERT_COOLDOWN_MS) {
        return Some((
            "메모리 사용량 높음".to_string(),
            format!(
                "현재 RAM 사용률이 {}%입니다 (사용 {:.1} GB / 전체 {:.1} GB, 남음 {:.1} GB). 불필요한 탭이나 앱을 정리해보세요.",
                display_ram_pct, used_ram_gb, snap.total_ram_gb, snap.avail_ram_gb
            ),
            "ram",
        ));
    }
    if snap.free_disk_gb < DISK_WARN_GB && (now_ms - last_disk_alert_ms >= ALERT_COOLDOWN_MS) {
        return Some((
            "디스크 여유 공간 부족".to_string(),
            format!(
                "시스템 드라이브(C:) 남은 공간이 {:.1} GB입니다 (전체 {:.0} GB). 다운로드 폴더나 임시 파일을 정리해보세요.",
                snap.free_disk_gb, snap.total_disk_gb
            ),
            "disk",
        ));
    }
    None
}

fn inspect_downloads_stats() -> (usize, f64) {
    let Some(dl_dir) = dirs::download_dir() else {
        return (0, 0.0);
    };
    let Ok(rd) = std::fs::read_dir(dl_dir) else {
        return (0, 0.0);
    };
    let mut count = 0usize;
    let mut total_bytes = 0u64;
    for entry in rd.flatten() {
        if let Ok(meta) = entry.metadata() {
            if meta.is_file() {
                count += 1;
                total_bytes = total_bytes.saturating_add(meta.len());
            }
        }
    }
    let gb = total_bytes as f64 / (1024.0 * 1024.0 * 1024.0);
    (count, (gb * 10.0).round() / 10.0)
}

pub fn evaluate_heartbeat_state(
    action_items: &mut [serde_json::Value],
    notes: &mut Vec<serde_json::Value>,
    snap: Option<SystemHealthSnapshot>,
    top_app_line: &str,
    active_watchers: usize,
    active_routines: usize,
    downloads_count: usize,
    downloads_gb: f64,
    now_ms: i64,
    manual: bool,
    last_dl_remind_ms: &mut i64,
) -> (Vec<String>, bool, String) {
    let mut findings: Vec<String> = Vec::new();
    let mut open_count = 0usize;

    for item in action_items.iter_mut() {
        if item["status"].as_str().unwrap_or("open") != "open" {
            continue;
        }
        open_count += 1;
        if let Some(due_at) = item["dueAt"].as_i64() {
            let last_rem = item["lastRemindedAt"].as_i64().unwrap_or(0);
            let cooldown_ok = manual || (now_ms - last_rem >= TASK_REMIND_COOLDOWN_MS);
            if cooldown_ok && due_at <= now_ms + 30 * 60 * 1000 {
                let title = item["title"].as_str().unwrap_or("할 일");
                if due_at <= now_ms {
                    findings.push(format!("기한이 지난 할 일: {title}"));
                } else {
                    findings.push(format!("30분 내 예정된 할 일: {title}"));
                }
                if let Some(obj) = item.as_object_mut() {
                    obj.insert("lastRemindedAt".to_string(), json!(now_ms));
                }
            }
        }
    }

    if let Some(s) = snap {
        let used_ram_gb = (s.total_ram_gb - s.avail_ram_gb).max(0.0);
        let pct = if s.total_ram_gb > 0.0 {
            ((used_ram_gb / s.total_ram_gb) * 100.0).round().clamp(0.0, 100.0) as u32
        } else {
            s.memory_load_pct
        };
        if pct >= RAM_WARN_PCT {
            findings.push(format!(
                "메모리 사용률이 {}%입니다 (사용 {:.1} GB / 전체 {:.1} GB, 남음 {:.1} GB).",
                pct, used_ram_gb, s.total_ram_gb, s.avail_ram_gb
            ));
        }
        if s.free_disk_gb < DISK_WARN_GB {
            findings.push(format!(
                "C 드라이브 여유 공간이 {:.1} GB로 부족합니다.",
                s.free_disk_gb
            ));
        }
    }

    if (downloads_count >= 25 || downloads_gb >= 5.0)
        && (manual || now_ms - *last_dl_remind_ms >= DOWNLOAD_REMIND_COOLDOWN_MS)
    {
        *last_dl_remind_ms = now_ms;
        findings.push(format!(
            "다운로드 폴더에 파일 {}개({:.1} GB)가 쌓여 있습니다.",
            downloads_count, downloads_gb
        ));
    }

    let health_line = match snap {
        Some(s) => {
            let used_ram_gb = (s.total_ram_gb - s.avail_ram_gb).max(0.0);
            let pct = if s.total_ram_gb > 0.0 {
                ((used_ram_gb / s.total_ram_gb) * 100.0).round().clamp(0.0, 100.0) as u32
            } else {
                s.memory_load_pct
            };
            format!(
                "메모리 {}% ({:.1} GB 여유 / 전체 {:.1} GB), C 드라이브 {:.1} GB 여유",
                pct, s.avail_ram_gb, s.total_ram_gb, s.free_disk_gb
            )
        }
        None => "시스템 수치 조회 대기".to_string(),
    };
    let time_label = Local::now().format("%m월 %d일 %H:%M").to_string();
    let note_content = format!(
        "최근 점검: {time_label}\n- 시스템: {health_line}\n- 최근 주 사용 앱: {top_app_line}\n- 열린 할 일: {open_count}개, 활성 감시: {active_watchers}개, 활성 예약: {active_routines}개\n- 다운로드 폴더: 파일 {downloads_count}개 ({downloads_gb:.1} GB)"
    );

    let updated_note = storage::upsert_note_in_list(
        notes,
        json!({
            "scope": "agent_note",
            "title": "PC 상태 및 작업 맥락",
            "content": note_content,
            "tags": ["heartbeat", "pc"],
        }),
    )
    .is_ok();

    let summary = if findings.is_empty() {
        "점검 완료 (특이 사항 없음)".to_string()
    } else {
        findings.join(" / ")
    };

    (findings, updated_note, summary)
}

pub fn run_heartbeat_sweep(app: Option<&AppHandle>, manual: bool) -> serde_json::Value {
    static LAST_DL_REMIND: OnceLock<Mutex<i64>> = OnceLock::new();
    let mut dl_guard = LAST_DL_REMIND
        .get_or_init(|| Mutex::new(0))
        .lock()
        .unwrap_or_else(|e| e.into_inner());

    let now_ms = Local::now().timestamp_millis();
    let snap = read_system_health();
    let mut action_items = storage::load_action_items()
        .as_array()
        .cloned()
        .unwrap_or_default();
    let mut notes = storage::load_notes().as_array().cloned().unwrap_or_default();
    let watchers = storage::load_watchers()
        .as_array()
        .cloned()
        .unwrap_or_default();
    let routines = storage::load_routines()
        .as_array()
        .cloned()
        .unwrap_or_default();
    let active_watchers = watchers
        .iter()
        .filter(|w| w["enabled"].as_bool().unwrap_or(false))
        .count();
    let active_routines = routines
        .iter()
        .filter(|r| r["enabled"].as_bool().unwrap_or(false))
        .count();

    let pc_hist = context_tracker::query_pc_history(Some(6.0), None);
    let top_app_line = pc_hist["topApps"]
        .as_array()
        .map(|arr| {
            let parts: Vec<String> = arr
                .iter()
                .take(2)
                .filter_map(|x| {
                    let name = x["appName"].as_str()?;
                    let mins = (x["totalSec"].as_i64().unwrap_or(0) / 60).max(1);
                    Some(format!("{name} {mins}분"))
                })
                .collect();
            if parts.is_empty() {
                "기록 없음".to_string()
            } else {
                parts.join(", ")
            }
        })
        .unwrap_or_else(|| "기록 없음".to_string());

    let (dl_count, dl_gb) = inspect_downloads_stats();
    let (findings, updated_note, summary) = evaluate_heartbeat_state(
        &mut action_items,
        &mut notes,
        snap,
        &top_app_line,
        active_watchers,
        active_routines,
        dl_count,
        dl_gb,
        now_ms,
        manual,
        &mut dl_guard,
    );

    let _ = storage::save_action_items(serde_json::Value::Array(action_items.clone()));
    if updated_note {
        let _ = storage::save_notes(serde_json::Value::Array(notes.clone()));
    }

    let mut notified = false;
    if let Some(handle) = app {
        if updated_note {
            let _ = handle.emit("pokat:notes-updated", serde_json::Value::Array(notes));
        }
        let _ = handle.emit(
            "pokat:action-items-updated",
            serde_json::Value::Array(action_items),
        );
        if !findings.is_empty() {
            let title = "백그라운드 점검".to_string();
            let message = findings.join("\n");
            if let Ok(updated_act) =
                storage::append_activity_item("health", &title, &message, "info", false, None)
            {
                let _ = handle.emit("pokat:activity-updated", updated_act);
            }
            let _ = handle.emit(
                "pokat:proactive-event",
                json!({
                    "kind": "heartbeat",
                    "title": title,
                    "message": message,
                    "findings": findings,
                    "severity": "info",
                    "createdAt": now_ms,
                }),
            );
            notified = true;
            let settings = storage::load_settings();
            if settings["notificationMode"].as_str().unwrap_or("background") != "never" {
                let _ = win32::send_notification(&title, &message);
            }
        }
    }

    json!({
        "checkedAt": now_ms,
        "findings": findings,
        "updatedNote": updated_note,
        "notified": notified,
        "summary": summary,
    })
}

pub fn spawn_proactive_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        // Boot catch-up check after short settle
        tokio::time::sleep(Duration::from_secs(4)).await;
        {
            let boot_settings = storage::load_settings();
            let now_ms = Local::now().timestamp_millis();
            let prev_active = storage::load_last_active_at();
            if boot_settings["dotPaused"].as_bool() != Some(true)
                && boot_settings["catchupBriefingEnabled"].as_bool() != Some(false)
                && prev_active > 0
                && now_ms.saturating_sub(prev_active) >= 20 * 60_000
            {
                let _ = crate::plugins::run_catchup_sweep(&app, prev_active).await;
            }
            storage::save_last_active_at(now_ms);
        }

        let mut interval = tokio::time::interval(Duration::from_secs(60));
        let mut tick_count: u64 = 0;
        let mut last_ram_alert_ms: i64 = 0;
        let mut last_disk_alert_ms: i64 = 0;
        let mut last_briefing_day: i32 = -1;
        let mut last_tick_ms: i64 = Local::now().timestamp_millis();

        loop {
            interval.tick().await;
            tick_count += 1;
            let settings = storage::load_settings();
            let now = Local::now();
            let now_ms = now.timestamp_millis();

            // Wake/sleep resume catch-up detection
            let gap_ms = now_ms.saturating_sub(last_tick_ms);
            last_tick_ms = now_ms;
            if tick_count % 2 == 0 {
                storage::save_last_active_at(now_ms);
            }
            if settings["dotPaused"].as_bool() == Some(true) {
                continue;
            }
            if gap_ms >= 20 * 60_000
                && settings["catchupBriefingEnabled"].as_bool() != Some(false)
            {
                let _ = crate::plugins::run_catchup_sweep(&app, now_ms.saturating_sub(gap_ms)).await;
            }

            let notif_mode = settings["notificationMode"].as_str().unwrap_or("background");
            let in_game = crate::power::should_defer_ai_now(&settings);

            // 1) PC RAM / Disk anomaly check every 3 minutes
            if tick_count % 3 == 0 && settings["proactiveHealthWatch"].as_bool() != Some(false) {
                if let Some(snap) = read_system_health() {
                    if let Some((title, message, tag)) =
                        evaluate_health_alerts(snap, last_ram_alert_ms, last_disk_alert_ms, now_ms)
                    {
                        if tag == "ram" {
                            last_ram_alert_ms = now_ms;
                        } else {
                            last_disk_alert_ms = now_ms;
                        }
                        if let Ok(updated) = storage::append_activity_item(
                            "health",
                            &title,
                            &message,
                            "info",
                            false,
                            None,
                        ) {
                            let _ = app.emit("pokat:activity-updated", updated);
                        }
                        let _ = app.emit(
                            "pokat:proactive-event",
                            json!({
                                "kind": "health",
                                "title": title,
                                "message": message,
                                "severity": "warn",
                                "createdAt": now_ms,
                            }),
                        );
                        if notif_mode != "never" {
                            let _ = win32::send_notification(&title, &message);
                        }
                    }
                }
            }

            // 2) Opt-in morning daily briefing check
            if settings["proactiveDailyBriefing"].as_bool() == Some(true) {
                let target_time = settings["proactiveBriefingTime"].as_str().unwrap_or("09:00");
                let parts: Vec<&str> = target_time.split(':').collect();
                if parts.len() == 2 {
                    if let (Ok(hh), Ok(mm)) = (parts[0].parse::<u32>(), parts[1].parse::<u32>()) {
                        let day_key = now.year() * 10_000 + (now.month() as i32) * 100 + (now.day() as i32);
                        if now.hour() == hh && now.minute() == mm && last_briefing_day != day_key {
                            last_briefing_day = day_key;
                            let title = "아침 데일리 브리핑".to_string();
                            let message = "오늘 날짜의 주요 뉴스, 날씨, 내 PC 상태를 간단히 정리해줘.".to_string();
                            if in_game {
                                crate::power::push_deferred_event(
                                    "briefing",
                                    &title,
                                    "게임 종료 후 아침 브리핑이 대기 중입니다.",
                                    Some(message),
                                );
                            } else {
                                let _ = app.emit(
                                    "pokat:proactive-event",
                                    json!({
                                        "kind": "briefing",
                                        "title": title,
                                        "prompt": message,
                                        "message": "아침 브리핑을 시작합니다.",
                                        "severity": "info",
                                        "createdAt": now_ms,
                                    }),
                                );
                            }
                        }
                    }
                }
            }
            // 3) Quiet autonomous heartbeat sweep every 30 minutes
            if tick_count % 30 == 0 {
                let _ = run_heartbeat_sweep(Some(&app), false);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn health_alerts_respect_thresholds_and_cooldown() {
        let now = 10_000_000_000i64;
        let normal = SystemHealthSnapshot {
            memory_load_pct: 52,
            avail_ram_gb: 15.0,
            total_ram_gb: 32.0,
            free_disk_gb: 120.0,
            total_disk_gb: 500.0,
        };
        assert!(evaluate_health_alerts(normal, 0, 0, now).is_none());

        let high_ram = SystemHealthSnapshot {
            memory_load_pct: 95,
            avail_ram_gb: 1.5,
            total_ram_gb: 32.0,
            free_disk_gb: 120.0,
            total_disk_gb: 500.0,
        };
        let alert = evaluate_health_alerts(high_ram, 0, 0, now).unwrap();
        assert_eq!(alert.2, "ram");
        assert!(evaluate_health_alerts(high_ram, now - 10_000, 0, now).is_none());

        let low_disk = SystemHealthSnapshot {
            memory_load_pct: 40,
            avail_ram_gb: 20.0,
            total_ram_gb: 32.0,
            free_disk_gb: 4.2,
            total_disk_gb: 500.0,
        };
        let d_alert = evaluate_health_alerts(low_disk, now, 0, now).unwrap();
        assert_eq!(d_alert.2, "disk");
        assert!(evaluate_health_alerts(low_disk, 0, now - 10_000, now).is_none());
    }

    #[test]
    fn system_telemetry_reads_valid_values() {
        let t = read_system_telemetry();
        assert!(t.total_ram_gb > 0.0);
        assert!(t.cpu_percent <= 100);
        assert!(t.disk_used_pct <= 100);
    }

    #[test]
    fn heartbeat_detects_due_action_items_and_updates_agent_note() {
        let now = 2_000_000_000_000i64;
        let mut items = vec![json!({
            "id": "ai1",
            "title": "백업 외장하드 연결",
            "status": "open",
            "dueAt": now - 60_000,
        })];
        let mut notes = Vec::new();
        let mut last_dl = 0i64;
        let (findings, updated_note, summary) = evaluate_heartbeat_state(
            &mut items,
            &mut notes,
            Some(SystemHealthSnapshot {
                memory_load_pct: 48,
                avail_ram_gb: 16.0,
                total_ram_gb: 32.0,
                free_disk_gb: 110.0,
                total_disk_gb: 500.0,
            }),
            "VS Code 42분",
            2,
            1,
            30,
            6.2,
            now,
            false,
            &mut last_dl,
        );
        assert!(updated_note);
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0]["scope"].as_str(), Some("agent_note"));
        assert!(findings.iter().any(|f| f.contains("백업 외장하드 연결")));
        assert!(findings.iter().any(|f| f.contains("다운로드 폴더")));
        assert!(summary.contains("백업 외장하드 연결"));
    }

    #[test]
    fn ram_alert_percentage_matches_displayed_gb_values() {
        let now = 10_000_000_000i64;
        let mismatched = SystemHealthSnapshot {
            memory_load_pct: 87,
            avail_ram_gb: 0.4,
            total_ram_gb: 16.7,
            free_disk_gb: 61.0,
            total_disk_gb: 465.0,
        };
        let alert = evaluate_health_alerts(mismatched, 0, 0, now).unwrap();
        assert_eq!(alert.2, "ram");
        assert!(alert.1.contains("98%"), "got: {}", alert.1);
        assert!(alert.1.contains("사용 16.3 GB / 전체 16.7 GB, 남음 0.4 GB"), "got: {}", alert.1);
    }
}
