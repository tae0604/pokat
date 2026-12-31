use chrono::{Datelike, Local, Timelike};
use serde_json::{json, Value};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::storage;

pub fn is_due(r: &Value, now: &chrono::DateTime<Local>) -> bool {
    if !r["enabled"].as_bool().unwrap_or(false) {
        return false;
    }
    let kind = r["schedule"]["kind"].as_str().unwrap_or("");
    let now_ms = now.timestamp_millis() as f64;
    let last = r["lastRunAt"].as_f64();

    if kind == "once" {
        if last.is_some() {
            return false;
        }
        if let Some(run_at) = r["schedule"]["runAt"].as_f64() {
            return now_ms >= run_at;
        }
        return false;
    }

    if kind == "interval" {
        let mins = r["schedule"]["intervalMinutes"].as_f64().unwrap_or(60.0).max(1.0);
        if let Some(prev) = last.or_else(|| r["createdAt"].as_f64()) {
            return now_ms - prev >= mins * 60_000.0;
        }
        return false;
    }

    if kind == "daily" || kind == "weekly" {
        if kind == "weekly" {
            let today_sun0 = now.weekday().num_days_from_sunday() as u64;
            let matched = r["schedule"]["daysOfWeek"]
                .as_array()
                .map(|arr| arr.iter().any(|v| v.as_u64() == Some(today_sun0)))
                .unwrap_or(false);
            if !matched {
                return false;
            }
        }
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
        let mut interval = tokio::time::interval(Duration::from_secs(20));
        loop {
            interval.tick().await;
            let settings = storage::load_settings();
            if settings["dotPaused"].as_bool() == Some(true) {
                continue;
            }

            let now = Local::now();
            let mut routines = storage::load_routines();
            let mut changed = false;
            let mut fired: Vec<Value> = Vec::new();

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
                            let count = obj.get("runCount").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
                            obj.insert("runCount".to_string(), json!(count));
                            if obj
                                .get("schedule")
                                .and_then(|s| s.get("kind"))
                                .and_then(|k| k.as_str())
                                == Some("once")
                            {
                                obj.insert("enabled".to_string(), json!(false));
                            }
                        }
                        changed = true;
                        fired.push(r.clone());
                    }
                }
            }
            if changed {
                let _ = storage::save_routines(routines.clone());
                let _ = app.emit("pokat:routines-updated", routines);
                for item in fired {
                    let _ = app.emit("pokat:routine-trigger", item);
                }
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

    #[test]
    fn once_routine_fires_only_when_due_and_not_ran() {
        let now = Local::now();
        let now_ms = now.timestamp_millis() as f64;
        let future = json!({
            "enabled": true,
            "schedule": { "kind": "once", "runAt": now_ms + 60_000.0 },
        });
        assert!(!is_due(&future, &now));

        let due = json!({
            "enabled": true,
            "schedule": { "kind": "once", "runAt": now_ms - 1_000.0 },
        });
        assert!(is_due(&due, &now));

        let completed = json!({
            "enabled": true,
            "schedule": { "kind": "once", "runAt": now_ms - 5_000.0 },
            "lastRunAt": now_ms - 2_000.0,
        });
        assert!(!is_due(&completed, &now));
    }

    #[test]
    fn weekly_routine_checks_weekday_and_disabled_flag() {
        let now = Local::now();
        let hhmm = format!("{:02}:{:02}", now.hour(), now.minute());
        let today = now.weekday().num_days_from_sunday();
        let other = (today + 1) % 7;

        let wrong_day = json!({
            "enabled": true,
            "schedule": { "kind": "weekly", "dailyTime": hhmm, "daysOfWeek": [other] },
        });
        assert!(!is_due(&wrong_day, &now));

        let right_day = json!({
            "enabled": true,
            "schedule": { "kind": "weekly", "dailyTime": hhmm, "daysOfWeek": [today] },
        });
        assert!(is_due(&right_day, &now));

        let paused = json!({
            "enabled": false,
            "schedule": { "kind": "weekly", "dailyTime": hhmm, "daysOfWeek": [today] },
        });
        assert!(!is_due(&paused, &now));
    }
}
