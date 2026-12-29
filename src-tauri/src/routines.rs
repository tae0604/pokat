use chrono::{Datelike, Local, Timelike};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::storage;

fn is_due(r: &Value, now: &chrono::DateTime<Local>) -> bool {
    if !r["enabled"].as_bool().unwrap_or(false) {
        return false;
    }
    let kind = r["schedule"]["kind"].as_str().unwrap_or("");
    let now_ms = now.timestamp_millis() as f64;
    let last = r["lastRunAt"].as_f64();

    if kind == "interval" {
        let mins = r["schedule"]["intervalMinutes"].as_f64().unwrap_or(60.0).max(1.0);
        if let Some(prev) = last.or_else(|| r["createdAt"].as_f64()) {
            return now_ms - prev >= mins * 60_000.0;
        }
        return false;
    }
    if kind == "daily" {
        if let Some(t) = r["schedule"]["dailyTime"].as_str() {
            let parts: Vec<&str> = t.split(':').collect();
            if parts.len() == 2 {
                if let (Ok(hh), Ok(mm)) = (parts[0].parse::<u32>(), parts[1].parse::<u32>()) {
                    if now.hour() == hh && now.minute() == mm {
                        if let Some(prev_ms) = last {
                            if let Some(prev_dt) = chrono::DateTime::from_timestamp_millis(prev_ms as i64) {
                                let prev_local = prev_dt.with_timezone(&Local);
                                if prev_local.year() == now.year()
                                    && prev_local.month() == now.month()
                                    && prev_local.day() == now.day()
                                    && prev_local.hour() == hh
                                    && prev_local.minute() == mm
                                {
                                    return false;
                                }
                            }
                        }
                        return true;
                    }
                }
            }
        }
    }
    false
}

pub fn spawn_routine_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(25));
        loop {
            interval.tick().await;
            let now = Local::now();
            let mut routines = storage::load_routines();
            let mut changed = false;
            if let Some(arr) = routines.as_array_mut() {
                for r in arr.iter_mut() {
                    if r["schedule"]["kind"].as_str() == Some("interval")
                        && r.get("lastRunAt").and_then(|v| v.as_f64()).is_none()
                        && r.get("createdAt").and_then(|v| v.as_f64()).is_none()
                    {
                        if let Some(obj) = r.as_object_mut() {
                            obj.insert("lastRunAt".to_string(), json!(now.timestamp_millis()));
                        }
                        changed = true;
                        continue;
                    }
                    if is_due(r, &now) {
                        if let Some(obj) = r.as_object_mut() {
                            obj.insert("lastRunAt".to_string(), json!(now.timestamp_millis()));
                        }
                        changed = true;
                        let _ = app.emit("pokat:routine-trigger", r.clone());
                    }
                }
            }
            if changed {
                let _ = storage::save_routines(routines);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interval_routine_fires_after_created_at_and_last_run() {
        let now = Local::now();
        let now_ms = now.timestamp_millis() as f64;
        let fresh = json!({
            "enabled": true,
            "schedule": { "kind": "interval", "intervalMinutes": 30 },
            "createdAt": now_ms - 10.0 * 60_000.0,
        });
        assert!(!is_due(&fresh, &now));

        let elapsed = json!({
            "enabled": true,
            "schedule": { "kind": "interval", "intervalMinutes": 30 },
            "createdAt": now_ms - 31.0 * 60_000.0,
        });
        assert!(is_due(&elapsed, &now));

        let ran_recently = json!({
            "enabled": true,
            "schedule": { "kind": "interval", "intervalMinutes": 30 },
            "createdAt": now_ms - 90.0 * 60_000.0,
            "lastRunAt": now_ms - 5.0 * 60_000.0,
        });
        assert!(!is_due(&ran_recently, &now));
    }

    #[test]
    fn daily_routine_fires_once_per_minute() {
        let now = Local::now();
        let hhmm = format!("{:02}:{:02}", now.hour(), now.minute());
        let due = json!({
            "enabled": true,
            "schedule": { "kind": "daily", "dailyTime": hhmm },
        });
        assert!(is_due(&due, &now));

        let already_ran = json!({
            "enabled": true,
            "schedule": { "kind": "daily", "dailyTime": hhmm },
            "lastRunAt": now.timestamp_millis(),
        });
        assert!(!is_due(&already_ran, &now));
    }
}
