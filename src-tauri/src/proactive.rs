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

use crate::{storage, win32};

const ALERT_COOLDOWN_MS: i64 = 60 * 60 * 1000;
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
        memory_load_pct: mem.dwMemoryLoad,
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
    if snap.memory_load_pct >= RAM_WARN_PCT && (now_ms - last_ram_alert_ms >= ALERT_COOLDOWN_MS) {
        return Some((
            "메모리 사용량 높음".to_string(),
            format!(
                "현재 RAM 사용률이 {}%입니다 (남은 용량 {:.1} GB / 전체 {:.1} GB). 불필요한 탭이나 앱을 정리해보세요.",
                snap.memory_load_pct, snap.avail_ram_gb, snap.total_ram_gb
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

pub fn spawn_proactive_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        let mut tick_count: u64 = 0;
        let mut last_ram_alert_ms: i64 = 0;
        let mut last_disk_alert_ms: i64 = 0;
        let mut last_briefing_day: i32 = -1;

        loop {
            interval.tick().await;
            tick_count += 1;
            let settings = storage::load_settings();
            if settings["dotPaused"].as_bool() == Some(true) {
                continue;
            }
            let notif_mode = settings["notificationMode"].as_str().unwrap_or("background");
            let now = Local::now();
            let now_ms = now.timestamp_millis();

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
}
