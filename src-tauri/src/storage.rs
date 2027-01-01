use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

use crate::hardware::detect_hardware_profile;

pub(crate) fn data_dir() -> PathBuf {
    let dir = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Pokat");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn read_json(filename: &str, fallback: Value) -> Value {
    let fp = data_dir().join(filename);
    if !fp.exists() {
        return fallback;
    }
    fs::read_to_string(&fp)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or(fallback)
}

fn write_json(filename: &str, value: &Value) -> Result<(), String> {
    let fp = data_dir().join(filename);
    let tmp = data_dir().join(format!("{filename}.tmp"));
    let data = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &fp).map_err(|e| e.to_string())?;
    Ok(())
}

fn default_workspace() -> String {
    dirs::home_dir()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "C:\\".to_string())
}

pub fn is_legacy_default_persona(raw: &str) -> bool {
    let t = raw.trim();
    t.starts_with("당신은 Pokat")
        && (t.contains("capture_screen") || t.contains("open_app") || t.contains("0~1000"))
}

pub fn default_settings() -> Value {
    let hw = detect_hardware_profile();
    json!({
        "provider": "local",
        "providers": {
            "local": {
                "apiKey": "",
                "baseUrl": "http://127.0.0.1:11435",
                "model": hw.recommended_model
            },
            "ollama": {
                "apiKey": "",
                "baseUrl": "http://127.0.0.1:11434",
                "model": hw.recommended_model
            },
            "lmstudio": {
                "apiKey": "lm-studio",
                "baseUrl": "http://127.0.0.1:1234/v1",
                "model": "local-model"
            },
            "gemini": {
                "apiKey": "",
                "baseUrl": "https://generativelanguage.googleapis.com/v1beta",
                "model": "gemini-2.5-flash"
            },
            "openai": {
                "apiKey": "",
                "baseUrl": "https://api.openai.com/v1",
                "model": "gpt-4.1"
            }
        },
        "autoBootstrapOllama": true,
        "onboardingCompleted": false,
        "launchAtLogin": false,
        "autoCheckUpdates": true,
        "updateFeedUrl": "",
        "oauthBrokerUrl": "",
        "dotPaused": false,
        "notificationMode": "background",
        "computerHistoryEnabled": true,
        "clipboardHistoryEnabled": true,
        "proactiveHealthWatch": true,
        "proactiveDailyBriefing": false,
        "proactiveBriefingTime": "09:00",
        "idleUnloadMinutes": 15,
        "gameModeAutoPause": true,
        "catchupBriefingEnabled": true,
        "remoteEnabled": true,
        "remoteAllowControl": true,
        "remotePort": 17890,
        "remotePin": "",
        "remoteToken": "",
        "localStorageDir": hw.recommended_storage_dir,
        "ollamaStorageDir": hw.recommended_storage_dir,
        "approvalMode": "smart",
        "reasoningEffort": "medium",
        "theme": "light",
        "persona": "",
        "workspaceDir": default_workspace(),
        "hideMainOnCapture": true,
        "sendCoordGrid": true,
        "maxAgentSteps": 15,
        "hotkeyToggleDot": "Alt+Space",
        "hotkeyEmergencyStop": "Ctrl+Alt+X"
    })
}

pub fn load_settings() -> Value {
    let hw = detect_hardware_profile();
    let mut base = default_settings();
    let stored = read_json("settings.json", json!({}));
    if let (Some(base_obj), Some(st_obj)) = (base.as_object_mut(), stored.as_object()) {
        for (k, v) in st_obj {
            if k == "providers" {
                if let (Some(bp), Some(sp)) = (
                    base_obj.get_mut("providers").and_then(|x| x.as_object_mut()),
                    v.as_object(),
                ) {
                    for (pk, pv) in sp {
                        if let (Some(bentry), Some(sentry)) = (
                            bp.get_mut(pk).and_then(|x| x.as_object_mut()),
                            pv.as_object(),
                        ) {
                            for (fk, fv) in sentry {
                                bentry.insert(fk.clone(), fv.clone());
                            }
                        }
                    }
                }
            } else {
                base_obj.insert(k.clone(), v.clone());
            }
        }

        // Migrate unconfigured old Gemini default to hardware-matched built-in local engine automatically
        // (Preserve existing "ollama" users untouched for conflict-free coexistence)
        let cur_prov = base_obj.get("provider").and_then(|v| v.as_str()).unwrap_or("local");
        let gemini_key = base_obj
            .get("providers")
            .and_then(|p| p.get("gemini"))
            .and_then(|g| g.get("apiKey"))
            .and_then(|k| k.as_str())
            .unwrap_or("");
        if cur_prov == "gemini" && gemini_key.trim().is_empty() {
            base_obj.insert("provider".to_string(), json!("local"));
        }

        // Upgrade legacy unpulled qwen2.5vl:7b placeholder to hardware-matched recommendation
        if let Some(ol) = base_obj
            .get_mut("providers")
            .and_then(|p| p.get_mut("ollama"))
            .and_then(|o| o.as_object_mut())
        {
            let cur_m = ol.get("model").and_then(|m| m.as_str()).unwrap_or("");
            if cur_m.is_empty() || cur_m == "qwen2.5vl:7b" {
                ol.insert("model".to_string(), json!(hw.recommended_model));
            }
        }

        if let Some(lc) = base_obj
            .get_mut("providers")
            .and_then(|p| p.get_mut("local"))
            .and_then(|o| o.as_object_mut())
        {
            let cur_m = lc.get("model").and_then(|m| m.as_str()).unwrap_or("");
            if cur_m.is_empty() {
                lc.insert("model".to_string(), json!(hw.recommended_model));
            }
            let cur_u = lc.get("baseUrl").and_then(|m| m.as_str()).unwrap_or("");
            if cur_u.is_empty() || cur_u.contains(":11434") {
                lc.insert("baseUrl".to_string(), json!("http://127.0.0.1:11435"));
            }
        }

        let storage_dir = base_obj
            .get("ollamaStorageDir")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if storage_dir.is_empty() {
            base_obj.insert("ollamaStorageDir".to_string(), json!(hw.recommended_storage_dir));
        }

        let local_storage_dir = base_obj
            .get("localStorageDir")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if local_storage_dir.is_empty() {
            let fallback = base_obj
                .get("ollamaStorageDir")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&hw.recommended_storage_dir)
                .to_string();
            base_obj.insert("localStorageDir".to_string(), json!(fallback));
        }

        let ws = base_obj
            .get("workspaceDir")
            .and_then(|v| v.as_str())
            .unwrap_or("");
        if ws.is_empty() || !std::path::Path::new(ws).exists() {
            base_obj.insert("workspaceDir".to_string(), json!(default_workspace()));
        }

        // Persist a stable 6-digit pairing PIN, 32-hex Bearer token, and clean legacy default persona
        let mut dirty_migration = false;
        let cur_persona = base_obj.get("persona").and_then(|v| v.as_str()).unwrap_or("");
        if is_legacy_default_persona(cur_persona) {
            base_obj.insert("persona".to_string(), json!(""));
            dirty_migration = true;
        }
        let cur_pin = base_obj.get("remotePin").and_then(|v| v.as_str()).unwrap_or("");
        if cur_pin.len() != 6 || !cur_pin.chars().all(|c| c.is_ascii_digit()) {
            base_obj.insert("remotePin".to_string(), json!(crate::remote::generate_pin_6()));
            dirty_migration = true;
        }
        let cur_tok = base_obj.get("remoteToken").and_then(|v| v.as_str()).unwrap_or("");
        if cur_tok.len() < 16 {
            base_obj.insert("remoteToken".to_string(), json!(crate::remote::generate_token_32()));
            dirty_migration = true;
        }
        if dirty_migration {
            let _ = write_json("settings.json", &json!(base_obj));
        }
    }
    base
}

pub fn save_settings(settings: Value) -> Result<Value, String> {
    write_json("settings.json", &settings)?;
    Ok(settings)
}

pub fn load_threads() -> Value {
    read_json("threads.json", json!([]))
}

pub fn save_threads(mut threads: Value) -> Result<(), String> {
    let mut img_count = 0usize;
    if let Some(arr) = threads.as_array_mut() {
        for thread in arr {
            if let Some(msgs) = thread.get_mut("messages").and_then(|m| m.as_array_mut()) {
                for msg in msgs {
                    if let Some(obj) = msg.as_object_mut() {
                        if obj.contains_key("imageBase64") {
                            img_count += 1;
                            if img_count > 25 {
                                obj.remove("imageBase64");
                            }
                        }
                        if let Some(trs) = obj.get_mut("toolResults").and_then(|t| t.as_array_mut()) {
                            for tr in trs {
                                if let Some(tobj) = tr.as_object_mut() {
                                    if tobj.contains_key("imageBase64") {
                                        img_count += 1;
                                        if img_count > 25 {
                                            tobj.remove("imageBase64");
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    write_json("threads.json", &threads)
}

pub fn load_routines() -> Value {
    read_json("routines.json", json!([]))
}

pub fn save_routines(routines: Value) -> Result<(), String> {
    write_json("routines.json", &routines)
}

pub fn upsert_routine_in_list(list: &mut Vec<Value>, mut routine: Value) -> Result<Value, String> {
    let name = routine["name"].as_str().unwrap_or("").trim().to_string();
    let prompt = routine["prompt"].as_str().unwrap_or("").trim().to_string();
    if name.is_empty() || prompt.is_empty() {
        return Err("예약 이름과 실행 내용이 필요합니다.".to_string());
    }
    let now = chrono::Utc::now().timestamp_millis();
    let id = routine["id"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(String::from)
        .unwrap_or_else(|| format!("rt_{now}"));
    if let Some(obj) = routine.as_object_mut() {
        obj.insert("id".to_string(), json!(id));
        obj.insert("name".to_string(), json!(name));
        obj.insert("prompt".to_string(), json!(prompt));
        if obj.get("enabled").and_then(|v| v.as_bool()).is_none() {
            obj.insert("enabled".to_string(), json!(true));
        }
        if obj.get("createdAt").and_then(|v| v.as_i64()).is_none() {
            obj.insert("createdAt".to_string(), json!(now));
        }
        if obj.get("runCount").and_then(|v| v.as_u64()).is_none() {
            obj.insert("runCount".to_string(), json!(0));
        }
        if obj.get("notifyOnComplete").and_then(|v| v.as_bool()).is_none() {
            obj.insert("notifyOnComplete".to_string(), json!(true));
        }
    }
    if let Some(pos) = list.iter().position(|r| r["id"].as_str() == Some(id.as_str())) {
        list[pos] = routine;
    } else {
        list.insert(0, routine);
    }
    Ok(Value::Array(list.clone()))
}

pub fn upsert_routine_entry(routine: Value) -> Result<Value, String> {
    let mut list = load_routines().as_array().cloned().unwrap_or_default();
    let next = upsert_routine_in_list(&mut list, routine)?;
    save_routines(next.clone())?;
    Ok(next)
}

pub fn toggle_routine_in_list(list: &mut [Value], id_or_name: &str, enabled: bool) -> Value {
    let needle = id_or_name.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "ok": false, "routines": list });
    }
    let pos = list
        .iter()
        .position(|r| r["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|r| {
                r["name"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        if let Some(obj) = list[idx].as_object_mut() {
            obj.insert("enabled".to_string(), json!(enabled));
        }
        let cloned = list[idx].clone();
        return json!({ "ok": true, "routine": cloned, "routines": list });
    }
    json!({ "ok": false, "routines": list })
}

pub fn toggle_routine_entry(id_or_name: &str, enabled: bool) -> Result<Value, String> {
    let mut list = load_routines().as_array().cloned().unwrap_or_default();
    let res = toggle_routine_in_list(&mut list, id_or_name, enabled);
    if res["ok"].as_bool() == Some(true) {
        save_routines(Value::Array(list))?;
    }
    Ok(res)
}

pub fn delete_routine_in_list(list: &mut Vec<Value>, id_or_name: &str) -> Value {
    let needle = id_or_name.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "ok": false, "routines": list });
    }
    let pos = list
        .iter()
        .position(|r| r["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|r| {
                r["name"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        let removed = list.remove(idx);
        let deleted = removed["name"].as_str().unwrap_or("").to_string();
        return json!({ "ok": true, "deleted": deleted, "routines": list });
    }
    json!({ "ok": false, "routines": list })
}

pub fn delete_routine_entry(id_or_name: &str) -> Result<Value, String> {
    let mut list = load_routines().as_array().cloned().unwrap_or_default();
    let res = delete_routine_in_list(&mut list, id_or_name);
    if res["ok"].as_bool() == Some(true) {
        save_routines(Value::Array(list))?;
    }
    Ok(res)
}

pub fn load_activity() -> Value {
    read_json("activity.json", json!([]))
}

pub fn save_activity(activity: Value) -> Result<(), String> {
    write_json("activity.json", &activity)
}

pub fn append_activity_in_list(
    list: &mut Vec<Value>,
    kind: &str,
    title: &str,
    summary: &str,
    status: &str,
    read: bool,
    routine_id: Option<String>,
) -> Value {
    let now = chrono::Utc::now().timestamp_millis();
    let mut entry = json!({
        "id": format!("act_{now}_{}", list.len()),
        "kind": kind.trim(),
        "title": title.trim(),
        "summary": summary.trim(),
        "createdAt": now,
        "read": read,
        "status": status.trim(),
    });
    if let (Some(rid), Some(obj)) = (routine_id, entry.as_object_mut()) {
        if !rid.trim().is_empty() {
            obj.insert("routineId".to_string(), json!(rid.trim()));
        }
    }
    list.insert(0, entry);
    if list.len() > 120 {
        list.truncate(120);
    }
    Value::Array(list.clone())
}

pub fn append_activity_item(
    kind: &str,
    title: &str,
    summary: &str,
    status: &str,
    read: bool,
    routine_id: Option<String>,
) -> Result<Value, String> {
    let mut list = load_activity().as_array().cloned().unwrap_or_default();
    let next = append_activity_in_list(&mut list, kind, title, summary, status, read, routine_id);
    save_activity(next.clone())?;
    Ok(next)
}

pub fn mark_all_activity_read_in_list(list: &mut [Value]) -> Value {
    for item in list.iter_mut() {
        if let Some(obj) = item.as_object_mut() {
            obj.insert("read".to_string(), json!(true));
        }
    }
    Value::Array(list.to_vec())
}

pub fn mark_all_activity_read() -> Result<Value, String> {
    let mut list = load_activity().as_array().cloned().unwrap_or_default();
    let next = mark_all_activity_read_in_list(&mut list);
    save_activity(next.clone())?;
    Ok(next)
}

pub fn clear_activity() -> Result<(), String> {
    save_activity(json!([]))
}

pub fn load_pc_history() -> Value {
    read_json("pc_history.json", json!([]))
}

pub fn save_pc_history(history: Value) -> Result<(), String> {
    write_json("pc_history.json", &history)
}

pub fn is_volatile_telemetry_memory(content: &str) -> bool {
    let lower = content.trim().to_lowercase();
    if lower.is_empty() {
        return false;
    }
    let has_resource = regex::Regex::new(
        r"(?i)(?:디스크|드라이브|[a-z]:\\|메모리|\bram\b|\bcpu\b|\bgpu\b|\bvram\b|배터리|스토리지|저장\s*공간|용량)",
    )
    .unwrap()
    .is_match(&lower);
    let has_volatile_metric = regex::Regex::new(
        r"(?i)(?:여유|남은|남음|가용|사용률|사용량|점유율|가득|부족|0\s*gb|100\s*%|현재|지금|실시간|\d+(?:\.\d+)?\s*%)",
    )
    .unwrap()
    .is_match(&lower);
    if has_resource && has_volatile_metric {
        return true;
    }
    if regex::Regex::new(r"(?i)(?:오늘\s*날씨|현재\s*날씨|현재\s*기온|현재\s*온도|실시간\s*온도|현재\s*실행\s*중|열린\s*창\s*\d+)")
        .unwrap()
        .is_match(&lower)
    {
        return true;
    }
    false
}

pub fn load_memories() -> Value {
    let raw = read_json("memory.json", json!([]));
    if let Some(arr) = raw.as_array() {
        let filtered: Vec<Value> = arr
            .iter()
            .filter(|item| {
                let txt = item["content"].as_str().unwrap_or("");
                !is_volatile_telemetry_memory(txt)
            })
            .cloned()
            .collect();
        Value::Array(filtered)
    } else {
        json!([])
    }
}

pub fn save_memories(memories: Value) -> Result<(), String> {
    write_json("memory.json", &memories)
}

fn normalize_memory_category(category: &str) -> &'static str {
    match category.trim().to_lowercase().as_str() {
        "preference" | "pref" | "선호" => "preference",
        "skill" | "workflow" | "학습" | "습관" => "skill",
        "correction" | "fix" | "교정" => "correction",
        _ => "fact",
    }
}

pub fn upsert_memory_in_list(
    list: &mut Vec<Value>,
    category: &str,
    content: &str,
    tags: Vec<String>,
) -> Result<Value, String> {
    let clean_content = content.trim();
    if clean_content.is_empty() {
        return Err("기억할 내용이 비어 있습니다.".to_string());
    }
    if is_volatile_telemetry_memory(clean_content) {
        return Err("디스크 여유 공간, RAM/CPU 사용률, 날씨 같은 실시간 변동 수치는 장기 기억에 저장할 수 없습니다.".to_string());
    }
    let cat = normalize_memory_category(category);
    let now = chrono::Utc::now().timestamp_millis();
    let norm_content = clean_content.to_lowercase();
    let clean_tags: Vec<String> = tags
        .into_iter()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .collect();

    if let Some(pos) = list.iter().position(|entry| {
        entry["content"]
            .as_str()
            .map(|s| s.trim().to_lowercase() == norm_content)
            .unwrap_or(false)
    }) {
        let mut existing = list.remove(pos);
        if let Some(obj) = existing.as_object_mut() {
            obj.insert("category".to_string(), json!(cat));
            obj.insert("updatedAt".to_string(), json!(now));
            let hits = obj.get("hits").and_then(|v| v.as_u64()).unwrap_or(1) + 1;
            obj.insert("hits".to_string(), json!(hits));
            let mut merged_tags: Vec<String> = obj
                .get("tags")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|t| t.as_str().map(String::from))
                        .collect()
                })
                .unwrap_or_default();
            for t in clean_tags {
                if !merged_tags.iter().any(|x| x.eq_ignore_ascii_case(&t)) {
                    merged_tags.push(t);
                }
            }
            obj.insert("tags".to_string(), json!(merged_tags));
        }
        list.insert(0, existing.clone());
        return Ok(existing);
    }

    let entry = json!({
        "id": format!("mem_{now}"),
        "category": cat,
        "content": clean_content,
        "tags": clean_tags,
        "createdAt": now,
        "updatedAt": now,
        "hits": 1,
    });
    list.insert(0, entry.clone());

    if list.len() > 200 {
        list.sort_by(|a, b| {
            let ha = a["hits"].as_u64().unwrap_or(1);
            let hb = b["hits"].as_u64().unwrap_or(1);
            let ua = a["updatedAt"].as_i64().unwrap_or(0);
            let ub = b["updatedAt"].as_i64().unwrap_or(0);
            hb.cmp(&ha).then_with(|| ub.cmp(&ua))
        });
        list.truncate(200);
    }

    Ok(entry)
}

pub fn delete_memory_from_list(list: &mut Vec<Value>, id_or_query: &str) -> Value {
    let needle = id_or_query.trim();
    if needle.is_empty() {
        return json!({ "ok": false, "remaining": list.len() });
    }
    let idx = list
        .iter()
        .position(|e| e["id"].as_str() == Some(needle))
        .or_else(|| {
            let lower = needle.to_lowercase();
            list.iter().position(|e| {
                e["content"]
                    .as_str()
                    .map(|c| c.to_lowercase().contains(&lower))
                    .unwrap_or(false)
            })
        });
    if let Some(pos) = idx {
        let removed = list.remove(pos);
        let label = removed["content"].as_str().unwrap_or("").to_string();
        json!({ "ok": true, "deleted": label, "remaining": list.len() })
    } else {
        json!({ "ok": false, "remaining": list.len() })
    }
}

pub fn upsert_memory_entry(
    category: &str,
    content: &str,
    tags: Vec<String>,
) -> Result<Value, String> {
    let mut list = load_memories().as_array().cloned().unwrap_or_default();
    let saved = upsert_memory_in_list(&mut list, category, content, tags)?;
    save_memories(Value::Array(list))?;
    Ok(saved)
}

pub fn delete_memory_entry(id_or_query: &str) -> Result<Value, String> {
    let mut list = load_memories().as_array().cloned().unwrap_or_default();
    let res = delete_memory_from_list(&mut list, id_or_query);
    if res["ok"].as_bool() == Some(true) {
        save_memories(Value::Array(list))?;
    }
    Ok(res)
}

// --- Persistent Dot Action Items (Open Loops) ---

pub fn load_action_items() -> Value {
    read_json("action_items.json", json!([]))
}

pub fn save_action_items(items: Value) -> Result<(), String> {
    write_json("action_items.json", &items)
}

pub fn upsert_action_item_in_list(
    list: &mut Vec<Value>,
    mut item: Value,
) -> Result<Value, String> {
    let title = item["title"].as_str().unwrap_or("").trim().to_string();
    if title.is_empty() {
        return Err("할 일 제목이 비어 있습니다.".to_string());
    }
    let now = chrono::Utc::now().timestamp_millis();
    let explicit_id = item["id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let norm_title = title.to_lowercase();

    let existing_pos = explicit_id
        .as_deref()
        .and_then(|eid| list.iter().position(|x| x["id"].as_str() == Some(eid)))
        .or_else(|| {
            list.iter().position(|x| {
                x["status"].as_str().unwrap_or("open") == "open"
                    && x["title"]
                        .as_str()
                        .map(|t| t.trim().to_lowercase() == norm_title)
                        .unwrap_or(false)
            })
        });

    if let Some(pos) = existing_pos {
        let mut cur = list.remove(pos);
        if let (Some(dst), Some(src)) = (cur.as_object_mut(), item.as_object()) {
            dst.insert("title".to_string(), json!(title));
            if let Some(d) = src.get("detail") {
                dst.insert("detail".to_string(), d.clone());
            }
            if let Some(p) = src.get("priority") {
                dst.insert("priority".to_string(), p.clone());
            }
            if let Some(due) = src.get("dueAt") {
                dst.insert("dueAt".to_string(), due.clone());
            }
            if let Some(st) = src.get("status").and_then(|v| v.as_str()) {
                dst.insert("status".to_string(), json!(st));
                if st == "done" {
                    dst.insert("completedAt".to_string(), json!(now));
                }
            }
            if let Some(lr) = src.get("lastRemindedAt") {
                dst.insert("lastRemindedAt".to_string(), lr.clone());
            }
            dst.insert("updatedAt".to_string(), json!(now));
        }
        list.insert(0, cur);
    } else {
        let id = explicit_id.unwrap_or_else(|| format!("act_item_{now}_{}", list.len()));
        if let Some(obj) = item.as_object_mut() {
            obj.insert("id".to_string(), json!(id));
            obj.insert("title".to_string(), json!(title));
            let st = obj
                .get("status")
                .and_then(|v| v.as_str())
                .filter(|s| *s == "done" || *s == "open")
                .unwrap_or("open")
                .to_string();
            obj.insert("status".to_string(), json!(st));
            let src = obj
                .get("source")
                .and_then(|v| v.as_str())
                .filter(|s| *s == "user" || *s == "pokat")
                .unwrap_or("pokat")
                .to_string();
            obj.insert("source".to_string(), json!(src));
            if obj.get("priority").and_then(|v| v.as_str()).is_none() {
                obj.insert("priority".to_string(), json!("normal"));
            }
            obj.insert("createdAt".to_string(), json!(now));
            obj.insert("updatedAt".to_string(), json!(now));
        }
        list.insert(0, item);
    }

    if list.len() > 150 {
        list.truncate(150);
    }
    Ok(Value::Array(list.clone()))
}

pub fn toggle_action_item_in_list(
    list: &mut [Value],
    id_or_title: &str,
    status: &str,
) -> Value {
    let needle = id_or_title.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "ok": false, "items": list });
    }
    let next_status = if status.trim().eq_ignore_ascii_case("done") {
        "done"
    } else {
        "open"
    };
    let pos = list
        .iter()
        .position(|x| x["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|x| {
                x["title"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        let now = chrono::Utc::now().timestamp_millis();
        if let Some(obj) = list[idx].as_object_mut() {
            obj.insert("status".to_string(), json!(next_status));
            obj.insert("updatedAt".to_string(), json!(now));
            if next_status == "done" {
                obj.insert("completedAt".to_string(), json!(now));
            } else {
                obj.remove("completedAt");
            }
        }
        let cloned = list[idx].clone();
        return json!({ "ok": true, "item": cloned, "items": list });
    }
    json!({ "ok": false, "items": list })
}

pub fn delete_action_item_in_list(list: &mut Vec<Value>, id_or_title: &str) -> Value {
    let needle = id_or_title.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "ok": false, "items": list });
    }
    let pos = list
        .iter()
        .position(|x| x["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|x| {
                x["title"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        let removed = list.remove(idx);
        let deleted = removed["title"].as_str().unwrap_or("").to_string();
        return json!({ "ok": true, "deleted": deleted, "items": list });
    }
    json!({ "ok": false, "items": list })
}

pub fn upsert_action_item_entry(item: Value) -> Result<Value, String> {
    let mut list = load_action_items().as_array().cloned().unwrap_or_default();
    let next = upsert_action_item_in_list(&mut list, item)?;
    save_action_items(next.clone())?;
    Ok(next)
}

pub fn toggle_action_item_entry(id_or_title: &str, status: &str) -> Result<Value, String> {
    let mut list = load_action_items().as_array().cloned().unwrap_or_default();
    let res = toggle_action_item_in_list(&mut list, id_or_title, status);
    if res["ok"].as_bool() == Some(true) {
        save_action_items(Value::Array(list))?;
    }
    Ok(res)
}

pub fn delete_action_item_entry(id_or_title: &str) -> Result<Value, String> {
    let mut list = load_action_items().as_array().cloned().unwrap_or_default();
    let res = delete_action_item_in_list(&mut list, id_or_title);
    if res["ok"].as_bool() == Some(true) {
        save_action_items(Value::Array(list))?;
    }
    Ok(res)
}

// --- Persistent Dot Notes (user_note / agent_note) ---

pub fn load_notes() -> Value {
    read_json("pokat_notes.json", json!([]))
}

pub fn save_notes(notes: Value) -> Result<(), String> {
    write_json("pokat_notes.json", &notes)
}

pub fn upsert_note_in_list(list: &mut Vec<Value>, mut note: Value) -> Result<Value, String> {
    let title = note["title"].as_str().unwrap_or("").trim().to_string();
    let content = note["content"].as_str().unwrap_or("").trim().to_string();
    if title.is_empty() || content.is_empty() {
        return Err("노트 제목과 내용을 입력해야 합니다.".to_string());
    }
    let scope = match note["scope"].as_str().unwrap_or("user_note").trim() {
        "agent_note" | "agent" => "agent_note",
        _ => "user_note",
    };
    let now = chrono::Utc::now().timestamp_millis();
    let norm_title = title.to_lowercase();
    let explicit_id = note["id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    let pos = explicit_id
        .as_deref()
        .and_then(|eid| list.iter().position(|n| n["id"].as_str() == Some(eid)))
        .or_else(|| {
            list.iter().position(|n| {
                n["scope"].as_str().unwrap_or("user_note") == scope
                    && n["title"]
                        .as_str()
                        .map(|t| t.trim().to_lowercase() == norm_title)
                        .unwrap_or(false)
            })
        });

    if let Some(idx) = pos {
        let mut cur = list.remove(idx);
        if let Some(obj) = cur.as_object_mut() {
            obj.insert("scope".to_string(), json!(scope));
            obj.insert("title".to_string(), json!(title));
            obj.insert("content".to_string(), json!(content));
            if let Some(tags) = note.get("tags") {
                obj.insert("tags".to_string(), tags.clone());
            }
            obj.insert("updatedAt".to_string(), json!(now));
        }
        list.insert(0, cur);
    } else {
        let id = explicit_id.unwrap_or_else(|| format!("note_{now}_{}", list.len()));
        if let Some(obj) = note.as_object_mut() {
            obj.insert("id".to_string(), json!(id));
            obj.insert("scope".to_string(), json!(scope));
            obj.insert("title".to_string(), json!(title));
            obj.insert("content".to_string(), json!(content));
            if !obj.get("tags").map(|v| v.is_array()).unwrap_or(false) {
                obj.insert("tags".to_string(), json!([]));
            }
            obj.insert("createdAt".to_string(), json!(now));
            obj.insert("updatedAt".to_string(), json!(now));
        }
        list.insert(0, note);
    }

    if list.len() > 120 {
        list.truncate(120);
    }
    Ok(Value::Array(list.clone()))
}

pub fn delete_note_in_list(list: &mut Vec<Value>, id_or_title: &str) -> Value {
    let needle = id_or_title.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "ok": false, "notes": list });
    }
    let pos = list
        .iter()
        .position(|n| n["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|n| {
                n["title"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
                    || n["content"]
                        .as_str()
                        .map(|s| s.to_lowercase().contains(&needle))
                        .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        let removed = list.remove(idx);
        let deleted = removed["title"].as_str().unwrap_or("").to_string();
        return json!({ "ok": true, "deleted": deleted, "notes": list });
    }
    json!({ "ok": false, "notes": list })
}

pub fn upsert_note_entry(note: Value) -> Result<Value, String> {
    let mut list = load_notes().as_array().cloned().unwrap_or_default();
    let next = upsert_note_in_list(&mut list, note)?;
    save_notes(next.clone())?;
    Ok(next)
}

pub fn delete_note_entry(id_or_title: &str) -> Result<Value, String> {
    let mut list = load_notes().as_array().cloned().unwrap_or_default();
    let res = delete_note_in_list(&mut list, id_or_title);
    if res["ok"].as_bool() == Some(true) {
        save_notes(Value::Array(list))?;
    }
    Ok(res)
}

// --- Persistent Condition Watchers ---

pub fn load_watchers() -> Value {
    read_json("watchers.json", json!([]))
}

pub fn save_watchers(watchers: Value) -> Result<(), String> {
    write_json("watchers.json", &watchers)
}

pub fn upsert_watcher_in_list(
    list: &mut Vec<Value>,
    mut watcher: Value,
) -> Result<Value, String> {
    let name = watcher["name"].as_str().unwrap_or("").trim().to_string();
    let target = watcher["target"].as_str().unwrap_or("").trim().to_string();
    let prompt = watcher["prompt"].as_str().unwrap_or("").trim().to_string();
    let kind = match watcher["kind"].as_str().unwrap_or("").trim() {
        "process_exit" => "process_exit",
        "folder_change" => "folder_change",
        "web_change" => "web_change",
        _ => return Err("지원하지 않는 감시 유형입니다.".to_string()),
    };
    if name.is_empty() || target.is_empty() || prompt.is_empty() {
        return Err("감시 이름, 대상, 알림 지시가 필요합니다.".to_string());
    }
    let now = chrono::Utc::now().timestamp_millis();
    let explicit_id = watcher["id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let norm_target = target.to_lowercase();

    let pos = explicit_id
        .as_deref()
        .and_then(|eid| list.iter().position(|w| w["id"].as_str() == Some(eid)))
        .or_else(|| {
            list.iter().position(|w| {
                w["kind"].as_str() == Some(kind)
                    && w["target"]
                        .as_str()
                        .map(|t| t.trim().to_lowercase() == norm_target)
                        .unwrap_or(false)
            })
        });

    if let Some(idx) = pos {
        let mut cur = list.remove(idx);
        if let (Some(dst), Some(src)) = (cur.as_object_mut(), watcher.as_object()) {
            dst.insert("name".to_string(), json!(name));
            dst.insert("kind".to_string(), json!(kind));
            dst.insert("target".to_string(), json!(target));
            dst.insert("prompt".to_string(), json!(prompt));
            dst.insert("enabled".to_string(), json!(src.get("enabled").and_then(|v| v.as_bool()).unwrap_or(true)));
            if let Some(iv) = src.get("checkIntervalMinutes") {
                dst.insert("checkIntervalMinutes".to_string(), iv.clone());
            }
            if let Some(os) = src.get("oneShot") {
                dst.insert("oneShot".to_string(), os.clone());
            }
        }
        list.insert(0, cur);
    } else {
        let id = explicit_id.unwrap_or_else(|| format!("wt_{now}_{}", list.len()));
        if let Some(obj) = watcher.as_object_mut() {
            obj.insert("id".to_string(), json!(id));
            obj.insert("name".to_string(), json!(name));
            obj.insert("kind".to_string(), json!(kind));
            obj.insert("target".to_string(), json!(target));
            obj.insert("prompt".to_string(), json!(prompt));
            if obj.get("enabled").and_then(|v| v.as_bool()).is_none() {
                obj.insert("enabled".to_string(), json!(true));
            }
            if obj.get("oneShot").and_then(|v| v.as_bool()).is_none() {
                obj.insert("oneShot".to_string(), json!(kind == "process_exit"));
            }
            if obj.get("checkIntervalMinutes").and_then(|v| v.as_u64()).is_none() {
                obj.insert(
                    "checkIntervalMinutes".to_string(),
                    json!(if kind == "web_change" { 30 } else { 1 }),
                );
            }
            if obj.get("triggerCount").and_then(|v| v.as_u64()).is_none() {
                obj.insert("triggerCount".to_string(), json!(0));
            }
            obj.insert(
                "statusText".to_string(),
                json!(match kind {
                    "process_exit" => "실행 감시 준비 중",
                    "folder_change" => "폴더 기준선 수집 중",
                    _ => "웹 변화 추적 준비 중",
                }),
            );
            obj.insert("createdAt".to_string(), json!(now));
        }
        list.insert(0, watcher);
    }

    if list.len() > 40 {
        list.truncate(40);
    }
    Ok(Value::Array(list.clone()))
}

pub fn toggle_watcher_in_list(list: &mut [Value], id_or_name: &str, enabled: bool) -> Value {
    let needle = id_or_name.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "ok": false, "watchers": list });
    }
    let pos = list
        .iter()
        .position(|w| w["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|w| {
                w["name"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
                    || w["target"]
                        .as_str()
                        .map(|s| s.to_lowercase().contains(&needle))
                        .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        if let Some(obj) = list[idx].as_object_mut() {
            obj.insert("enabled".to_string(), json!(enabled));
        }
        let cloned = list[idx].clone();
        return json!({ "ok": true, "watcher": cloned, "watchers": list });
    }
    json!({ "ok": false, "watchers": list })
}

pub fn delete_watcher_in_list(list: &mut Vec<Value>, id_or_name: &str) -> Value {
    let needle = id_or_name.trim().to_lowercase();
    if needle.is_empty() {
        return json!({ "ok": false, "watchers": list });
    }
    let pos = list
        .iter()
        .position(|w| w["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|w| {
                w["name"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
                    || w["target"]
                        .as_str()
                        .map(|s| s.to_lowercase().contains(&needle))
                        .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        let removed = list.remove(idx);
        let deleted = removed["name"].as_str().unwrap_or("").to_string();
        return json!({ "ok": true, "deleted": deleted, "watchers": list });
    }
    json!({ "ok": false, "watchers": list })
}

pub fn upsert_watcher_entry(watcher: Value) -> Result<Value, String> {
    let mut list = load_watchers().as_array().cloned().unwrap_or_default();
    let next = upsert_watcher_in_list(&mut list, watcher)?;
    save_watchers(next.clone())?;
    Ok(next)
}

pub fn toggle_watcher_entry(id_or_name: &str, enabled: bool) -> Result<Value, String> {
    let mut list = load_watchers().as_array().cloned().unwrap_or_default();
    let res = toggle_watcher_in_list(&mut list, id_or_name, enabled);
    if res["ok"].as_bool() == Some(true) {
        save_watchers(Value::Array(list))?;
    }
    Ok(res)
}

pub fn delete_watcher_entry(id_or_name: &str) -> Result<Value, String> {
    let mut list = load_watchers().as_array().cloned().unwrap_or_default();
    let res = delete_watcher_in_list(&mut list, id_or_name);
    if res["ok"].as_bool() == Some(true) {
        save_watchers(Value::Array(list))?;
    }
    Ok(res)
}

// ============================================================
// PLUGINS, AUTOMATION RULES, CALENDAR EVENTS & RUNTIME STATE
// ============================================================

pub fn load_plugins_state() -> Value {
    let v = read_json("plugins.json", json!({}));
    if v.is_object() {
        v
    } else {
        json!({})
    }
}

pub fn save_plugins_state(state: &Value) -> Result<(), String> {
    write_json("plugins.json", state)
}

pub fn load_automation_rules() -> Value {
    read_json("automation_rules.json", json!([]))
}

pub fn save_automation_rules(rules: Value) -> Result<(), String> {
    write_json("automation_rules.json", &rules)
}

pub fn upsert_automation_rule_in_list(
    list: &mut Vec<Value>,
    rule: Value,
) -> Result<Value, String> {
    let name = rule["name"].as_str().unwrap_or("").trim().to_string();
    let trigger_source = rule["triggerSource"].as_str().unwrap_or("").trim().to_string();
    let action_prompt = rule["actionPrompt"].as_str().unwrap_or("").trim().to_string();
    if name.is_empty() || trigger_source.is_empty() || action_prompt.is_empty() {
        return Err("규칙 이름, 트리거 출처, 실행 작업은 필수입니다.".to_string());
    }
    let now_ms = chrono::Utc::now().timestamp_millis();
    let incoming_id = rule["id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    let match_idx = incoming_id
        .as_deref()
        .and_then(|id| list.iter().position(|r| r["id"].as_str() == Some(id)))
        .or_else(|| {
            let nl = name.to_lowercase();
            list.iter().position(|r| {
                r["name"].as_str().map(|s| s.to_lowercase()) == Some(nl.clone())
                    && r["triggerSource"].as_str() == Some(trigger_source.as_str())
            })
        });

    if let Some(idx) = match_idx {
        if let Some(obj) = list[idx].as_object_mut() {
            obj.insert("name".to_string(), json!(name));
            obj.insert("triggerSource".to_string(), json!(trigger_source));
            obj.insert("actionPrompt".to_string(), json!(action_prompt));
            if let Some(v) = rule.get("enabled") {
                obj.insert("enabled".to_string(), v.clone());
            }
            if let Some(v) = rule.get("autoExecute") {
                obj.insert("autoExecute".to_string(), v.clone());
            }
            if let Some(v) = rule.get("matchKeyword") {
                obj.insert("matchKeyword".to_string(), v.clone());
            }
            if let Some(v) = rule.get("matchSender") {
                obj.insert("matchSender".to_string(), v.clone());
            }
            if let Some(v) = rule.get("runCount") {
                obj.insert("runCount".to_string(), v.clone());
            }
            if let Some(v) = rule.get("lastTriggeredAt") {
                obj.insert("lastTriggeredAt".to_string(), v.clone());
            }
        }
    } else {
        let id = incoming_id.unwrap_or_else(|| format!("ar_{now_ms}_{}", list.len() + 1));
        list.insert(
            0,
            json!({
                "id": id,
                "name": name,
                "enabled": rule["enabled"].as_bool().unwrap_or(true),
                "triggerSource": trigger_source,
                "matchKeyword": rule["matchKeyword"].as_str().unwrap_or("").trim(),
                "matchSender": rule["matchSender"].as_str().unwrap_or("").trim(),
                "actionPrompt": action_prompt,
                "autoExecute": rule["autoExecute"].as_bool().unwrap_or(false),
                "runCount": 0,
                "createdAt": now_ms,
            }),
        );
    }
    if list.len() > 80 {
        list.truncate(80);
    }
    Ok(Value::Array(list.clone()))
}

pub fn toggle_automation_rule_in_list(
    list: &mut [Value],
    id_or_name: &str,
    enabled: bool,
) -> Value {
    let needle = id_or_name.trim().to_lowercase();
    let pos = list
        .iter()
        .position(|r| r["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|r| {
                r["name"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        if let Some(obj) = list[idx].as_object_mut() {
            obj.insert("enabled".to_string(), json!(enabled));
        }
        let cloned = list[idx].clone();
        return json!({ "ok": true, "rule": cloned, "rules": list });
    }
    json!({ "ok": false, "rules": list })
}

pub fn delete_automation_rule_in_list(list: &mut Vec<Value>, id_or_name: &str) -> Value {
    let needle = id_or_name.trim().to_lowercase();
    let pos = list
        .iter()
        .position(|r| r["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|r| {
                r["name"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        let removed = list.remove(idx);
        let deleted = removed["name"].as_str().unwrap_or("").to_string();
        return json!({ "ok": true, "deleted": deleted, "rules": list });
    }
    json!({ "ok": false, "rules": list })
}

pub fn upsert_automation_rule_entry(rule: Value) -> Result<Value, String> {
    let mut list = load_automation_rules().as_array().cloned().unwrap_or_default();
    let next = upsert_automation_rule_in_list(&mut list, rule)?;
    save_automation_rules(next.clone())?;
    Ok(next)
}

pub fn toggle_automation_rule_entry(id_or_name: &str, enabled: bool) -> Result<Value, String> {
    let mut list = load_automation_rules().as_array().cloned().unwrap_or_default();
    let res = toggle_automation_rule_in_list(&mut list, id_or_name, enabled);
    if res["ok"].as_bool() == Some(true) {
        save_automation_rules(Value::Array(list))?;
    }
    Ok(res)
}

pub fn delete_automation_rule_entry(id_or_name: &str) -> Result<Value, String> {
    let mut list = load_automation_rules().as_array().cloned().unwrap_or_default();
    let res = delete_automation_rule_in_list(&mut list, id_or_name);
    if res["ok"].as_bool() == Some(true) {
        save_automation_rules(Value::Array(list))?;
    }
    Ok(res)
}

pub fn load_calendar_events() -> Value {
    read_json("calendar_events.json", json!([]))
}

pub fn save_calendar_events(events: Value) -> Result<(), String> {
    write_json("calendar_events.json", &events)
}

pub fn upsert_calendar_event_in_list(
    list: &mut Vec<Value>,
    event: Value,
) -> Result<Value, String> {
    let title = event["title"].as_str().unwrap_or("").trim().to_string();
    let start_iso = event["startIso"].as_str().unwrap_or("").trim().to_string();
    if title.is_empty() || start_iso.is_empty() {
        return Err("일정 제목과 시작 시간(startIso)은 필수입니다.".to_string());
    }
    let now_ms = chrono::Utc::now().timestamp_millis();
    let incoming_id = event["id"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);
    let idx = incoming_id
        .as_deref()
        .and_then(|id| list.iter().position(|e| e["id"].as_str() == Some(id)))
        .or_else(|| {
            list.iter().position(|e| {
                e["title"].as_str().map(|s| s.to_lowercase()) == Some(title.to_lowercase())
                    && e["startIso"].as_str() == Some(start_iso.as_str())
            })
        });

    if let Some(i) = idx {
        if let Some(obj) = list[i].as_object_mut() {
            obj.insert("title".to_string(), json!(title));
            obj.insert("startIso".to_string(), json!(start_iso));
            for field in ["endIso", "allDay", "location", "description", "source"] {
                if let Some(v) = event.get(field) {
                    obj.insert(field.to_string(), v.clone());
                }
            }
        }
    } else {
        let id = incoming_id.unwrap_or_else(|| format!("ev_{now_ms}_{}", list.len() + 1));
        list.push(json!({
            "id": id,
            "title": title,
            "startIso": start_iso,
            "endIso": event.get("endIso").cloned().unwrap_or(Value::Null),
            "allDay": event["allDay"].as_bool().unwrap_or(false),
            "location": event["location"].as_str().unwrap_or(""),
            "description": event["description"].as_str().unwrap_or(""),
            "source": event["source"].as_str().unwrap_or("local"),
        }));
    }
    list.sort_by(|a, b| {
        a["startIso"]
            .as_str()
            .unwrap_or("")
            .cmp(b["startIso"].as_str().unwrap_or(""))
    });
    if list.len() > 200 {
        list.truncate(200);
    }
    Ok(Value::Array(list.clone()))
}

pub fn delete_calendar_event_in_list(list: &mut Vec<Value>, id_or_title: &str) -> Value {
    let needle = id_or_title.trim().to_lowercase();
    let pos = list
        .iter()
        .position(|e| e["id"].as_str().map(|s| s.to_lowercase() == needle).unwrap_or(false))
        .or_else(|| {
            list.iter().position(|e| {
                e["title"]
                    .as_str()
                    .map(|s| s.to_lowercase().contains(&needle))
                    .unwrap_or(false)
            })
        });
    if let Some(idx) = pos {
        let removed = list.remove(idx);
        let deleted = removed["title"].as_str().unwrap_or("").to_string();
        return json!({ "ok": true, "deleted": deleted, "events": list });
    }
    json!({ "ok": false, "events": list })
}

pub fn upsert_calendar_event_entry(event: Value) -> Result<Value, String> {
    let mut list = load_calendar_events().as_array().cloned().unwrap_or_default();
    let next = upsert_calendar_event_in_list(&mut list, event)?;
    save_calendar_events(next.clone())?;
    Ok(next)
}

pub fn delete_calendar_event_entry(id_or_title: &str) -> Result<Value, String> {
    let mut list = load_calendar_events().as_array().cloned().unwrap_or_default();
    let res = delete_calendar_event_in_list(&mut list, id_or_title);
    if res["ok"].as_bool() == Some(true) {
        save_calendar_events(Value::Array(list))?;
    }
    Ok(res)
}

pub fn load_last_active_at() -> i64 {
    read_json("runtime_state.json", json!({}))["lastActiveAt"]
        .as_i64()
        .unwrap_or(0)
}

pub fn save_last_active_at(ts: i64) {
    let mut st = read_json("runtime_state.json", json!({}));
    if let Some(obj) = st.as_object_mut() {
        obj.insert("lastActiveAt".to_string(), json!(ts));
    }
    let _ = write_json("runtime_state.json", &st);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_upsert_dedupes_and_deletes() {
        let mut list = Vec::new();
        let m1 = upsert_memory_in_list(&mut list, "preference", "유튜브는 크롬으로 열기", vec!["browser".into()]).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(m1["hits"].as_u64(), Some(1));

        let m2 = upsert_memory_in_list(&mut list, "선호", "유튜브는 크롬으로 열기", vec!["youtube".into()]).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(m2["hits"].as_u64(), Some(2));
        assert_eq!(m2["tags"].as_array().unwrap().len(), 2);

        let del = delete_memory_from_list(&mut list, "유튜브");
        assert_eq!(del["ok"].as_bool(), Some(true));
        assert_eq!(del["remaining"].as_u64(), Some(0));
    }

    #[test]
    fn activity_feed_append_and_mark_read() {
        let mut list = Vec::new();
        append_activity_in_list(&mut list, "reminder", "물 마시기", "30분 알림 완료", "ok", false, Some("rt_1".into()));
        append_activity_in_list(&mut list, "health", "메모리 높음", "RAM 94%", "info", false, None);
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["read"].as_bool(), Some(false));
        assert_eq!(list[1]["routineId"].as_str(), Some("rt_1"));

        let marked = mark_all_activity_read_in_list(&mut list);
        assert!(marked.as_array().unwrap().iter().all(|x| x["read"].as_bool() == Some(true)));
    }

    #[test]
    fn routine_upsert_toggle_delete_work() {
        let mut list = Vec::new();
        let res = upsert_routine_in_list(&mut list, json!({
            "name": "오전 브리핑",
            "prompt": "오늘 날씨와 뉴스를 정리해줘",
            "schedule": { "kind": "daily", "dailyTime": "09:00" }
        })).unwrap();
        assert_eq!(res.as_array().unwrap().len(), 1);
        assert_eq!(list[0]["enabled"].as_bool(), Some(true));

        let toggled = toggle_routine_in_list(&mut list, "브리핑", false);
        assert_eq!(toggled["ok"].as_bool(), Some(true));
        assert_eq!(list[0]["enabled"].as_bool(), Some(false));

        let deleted = delete_routine_in_list(&mut list, "브리핑");
        assert_eq!(deleted["ok"].as_bool(), Some(true));
        assert!(list.is_empty());
    }

    #[test]
    fn legacy_default_persona_is_migrated_but_custom_persona_preserved() {
        let legacy = "당신은 Pokat, 사용자의 친절하고 감각적인 Windows 로컬 AI 비서입니다.\n- 앱 실행은 open_app, capture_screen으로 0~1000 정규화 좌표";
        assert!(is_legacy_default_persona(legacy));
        let legacy_variant = "당신은 Pokat(포켓), Windows 로컬 AI 비서입니다.\n- GUI 앱 조작은 capture_screen";
        assert!(is_legacy_default_persona(legacy_variant));
        assert!(!is_legacy_default_persona(""));
        assert!(!is_legacy_default_persona("친근한 반말로 짧게 답해줘."));
        assert!(!is_legacy_default_persona("당신은 Pokat이지만 반말로 짧게만 말해줘."));
    }

    #[test]
    fn action_items_notes_and_watchers_crud_dedupe() {
        let mut items = Vec::new();
        upsert_action_item_in_list(&mut items, json!({ "title": "백업 파일 정리" })).unwrap();
        upsert_action_item_in_list(&mut items, json!({ "title": "백업 파일 정리", "priority": "high" })).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["priority"].as_str(), Some("high"));
        let tog = toggle_action_item_in_list(&mut items, "백업", "done");
        assert_eq!(tog["ok"].as_bool(), Some(true));
        assert_eq!(items[0]["status"].as_str(), Some("done"));
        let del = delete_action_item_in_list(&mut items, "백업");
        assert_eq!(del["ok"].as_bool(), Some(true));
        assert!(items.is_empty());

        let mut notes = Vec::new();
        upsert_note_in_list(&mut notes, json!({ "scope": "user_note", "title": "기본 브라우저", "content": "Chrome" })).unwrap();
        upsert_note_in_list(&mut notes, json!({ "scope": "user_note", "title": "기본 브라우저", "content": "Brave" })).unwrap();
        upsert_note_in_list(&mut notes, json!({ "scope": "agent_note", "title": "기본 브라우저", "content": "설정 확인됨" })).unwrap();
        assert_eq!(notes.len(), 2);
        let del_n = delete_note_in_list(&mut notes, "Brave");
        assert_eq!(del_n["ok"].as_bool(), Some(true));
        assert_eq!(notes.len(), 1);

        let mut watchers = Vec::new();
        upsert_watcher_in_list(&mut watchers, json!({
            "name": "렌더 감시",
            "kind": "process_exit",
            "target": "ffmpeg.exe",
            "prompt": "렌더 끝났는지 알려줘"
        })).unwrap();
        upsert_watcher_in_list(&mut watchers, json!({
            "name": "렌더 감시 갱신",
            "kind": "process_exit",
            "target": "FFMPEG.EXE",
            "prompt": "완료 보고"
        })).unwrap();
        assert_eq!(watchers.len(), 1);
        assert_eq!(watchers[0]["name"].as_str(), Some("렌더 감시 갱신"));
        assert_eq!(toggle_watcher_in_list(&mut watchers, "ffmpeg", false)["ok"].as_bool(), Some(true));
        assert_eq!(delete_watcher_in_list(&mut watchers, "렌더")["ok"].as_bool(), Some(true));
        assert!(watchers.is_empty());
    }

    #[test]
    fn automation_rules_and_calendar_events_crud() {
        let mut rules = Vec::new();
        upsert_automation_rule_in_list(&mut rules, json!({
            "name": "영수증 정리",
            "triggerSource": "email",
            "matchKeyword": "영수증",
            "actionPrompt": "노트에 금액 정리"
        })).unwrap();
        upsert_automation_rule_in_list(&mut rules, json!({
            "name": "영수증 정리",
            "triggerSource": "email",
            "matchKeyword": "결제",
            "actionPrompt": "노트 및 할 일 정리",
            "autoExecute": true
        })).unwrap();
        assert_eq!(rules.len(), 1);
        assert_eq!(rules[0]["autoExecute"].as_bool(), Some(true));
        assert_eq!(toggle_automation_rule_in_list(&mut rules, "영수증", false)["ok"].as_bool(), Some(true));
        assert_eq!(delete_automation_rule_in_list(&mut rules, "영수증")["ok"].as_bool(), Some(true));
        assert!(rules.is_empty());

        let mut events = Vec::new();
        upsert_calendar_event_in_list(&mut events, json!({
            "title": "팀 미팅",
            "startIso": "2027-01-02T14:00:00+09:00",
            "location": "회의실 A"
        })).unwrap();
        upsert_calendar_event_in_list(&mut events, json!({
            "title": "오전 체크",
            "startIso": "2027-01-02T09:00:00+09:00"
        })).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["title"].as_str(), Some("오전 체크"));
        assert_eq!(delete_calendar_event_in_list(&mut events, "미팅")["ok"].as_bool(), Some(true));
        assert_eq!(events.len(), 1);
    }

    #[test]
    fn rejects_volatile_telemetry_but_keeps_durable_memories() {
        assert!(is_volatile_telemetry_memory("C 드라이브 100% (464.63GB) 여유 공간 0GB"));
        assert!(is_volatile_telemetry_memory("현재 RAM 사용률 87% 남음 0.4GB"));
        assert!(is_volatile_telemetry_memory("오늘 날씨 맑음 3도"));
        assert!(!is_volatile_telemetry_memory("유튜브는 항상 크롬 브라우저로 열어줘"));
        assert!(!is_volatile_telemetry_memory("내 PC GPU는 RTX 5070이야"));
        assert!(!is_volatile_telemetry_memory("답변은 간결한 반말로 해줘"));
        assert!(!is_volatile_telemetry_memory("내 작업 폴더는 D:\\Projects"));

        let mut mems = Vec::new();
        assert!(upsert_memory_in_list(&mut mems, "fact", "C 드라이브 여유 공간 61GB (86.8%)", vec![]).is_err());
        assert!(upsert_memory_in_list(&mut mems, "fact", "내 PC GPU는 RTX 5070이야", vec![]).is_ok());
        assert_eq!(mems.len(), 1);
    }
}
