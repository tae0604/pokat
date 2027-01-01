use chrono::{DateTime, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};
use regex::Regex;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

use crate::{google_api, mail_proto, oauth, power, secrets, storage, win32};

#[derive(Clone, Copy)]
struct PluginMeta {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    description: &'static str,
    default_enabled: bool,
    supports_polling: bool,
    secret_fields: &'static [&'static str],
    oauth_providers: &'static [&'static str],
}

const PLUGIN_CATALOG: &[PluginMeta] = &[
    PluginMeta {
        id: "email",
        name: "Gmail",
        category: "google_workspace",
        description: "Gmail 메일을 읽고 검색하며 초안 작성 및 답장을 보냅니다.",
        default_enabled: false,
        supports_polling: true,
        secret_fields: &["appPassword"],
        oauth_providers: &["google"],
    },
    PluginMeta {
        id: "calendar",
        name: "Google Calendar",
        category: "google_workspace",
        description: "Google 캘린더 일정을 조회, 추가, 삭제하고 알림을 보냅니다.",
        default_enabled: true,
        supports_polling: true,
        secret_fields: &["googleToken"],
        oauth_providers: &["google"],
    },
    PluginMeta {
        id: "gdrive",
        name: "Google Drive",
        category: "google_workspace",
        description: "Google 드라이브 문서와 파일을 검색하고 본문을 읽어옵니다.",
        default_enabled: false,
        supports_polling: false,
        secret_fields: &[],
        oauth_providers: &["google"],
    },
    PluginMeta {
        id: "outlook",
        name: "Microsoft Outlook",
        category: "mail_other",
        description: "Microsoft Outlook 메일과 캘린더를 브라우저 로그인으로 연결합니다.",
        default_enabled: false,
        supports_polling: true,
        secret_fields: &[],
        oauth_providers: &["microsoft"],
    },
    PluginMeta {
        id: "imap_mail",
        name: "네이버 / 카카오 / 일반 메일",
        category: "mail_other",
        description: "네이버, 카카오 및 일반 IMAP/SMTP 이메일 계정을 연결합니다.",
        default_enabled: false,
        supports_polling: true,
        secret_fields: &["appPassword"],
        oauth_providers: &[],
    },
    PluginMeta {
        id: "discord",
        name: "Discord",
        category: "messaging",
        description: "Discord 웹훅 또는 봇으로 메시지를 보내고 채널 대화를 읽습니다.",
        default_enabled: false,
        supports_polling: false,
        secret_fields: &["webhookUrl", "botToken"],
        oauth_providers: &["discord"],
    },
    PluginMeta {
        id: "slack",
        name: "Slack",
        category: "messaging",
        description: "Slack 채널 목록을 조회하고 메시지 전송 및 최근 대화를 확인합니다.",
        default_enabled: false,
        supports_polling: false,
        secret_fields: &["webhookUrl", "botToken"],
        oauth_providers: &["slack"],
    },
    PluginMeta {
        id: "notion",
        name: "Notion",
        category: "messaging",
        description: "Notion 페이지와 데이터베이스를 검색하고 새 페이지를 만듭니다.",
        default_enabled: false,
        supports_polling: false,
        secret_fields: &["apiToken"],
        oauth_providers: &["notion"],
    },
    PluginMeta {
        id: "telegram",
        name: "Telegram",
        category: "messaging",
        description: "텔레그램 봇으로 알림을 보내고 외부에서 메시지를 받습니다.",
        default_enabled: false,
        supports_polling: true,
        secret_fields: &["botToken"],
        oauth_providers: &[],
    },
    PluginMeta {
        id: "github",
        name: "GitHub",
        category: "dev_auto",
        description: "알림과 이슈를 조회하고 새 이슈 생성 및 댓글을 작성합니다.",
        default_enabled: false,
        supports_polling: true,
        secret_fields: &["token"],
        oauth_providers: &["github"],
    },
    PluginMeta {
        id: "todoist",
        name: "Todoist",
        category: "dev_auto",
        description: "Todoist 할 일을 조회, 추가, 완료 처리합니다.",
        default_enabled: false,
        supports_polling: false,
        secret_fields: &["apiToken"],
        oauth_providers: &["todoist"],
    },
    PluginMeta {
        id: "obsidian",
        name: "Obsidian",
        category: "instant",
        description: "로컬 마크다운 노트를 검색하고 데일리 노트에 자동 기록합니다.",
        default_enabled: false,
        supports_polling: false,
        secret_fields: &[],
        oauth_providers: &[],
    },
    PluginMeta {
        id: "rss",
        name: "RSS / 유튜브 피드",
        category: "instant",
        description: "블로그, 뉴스, 유튜브 채널 RSS 피드의 새 글을 감지합니다.",
        default_enabled: false,
        supports_polling: true,
        secret_fields: &[],
        oauth_providers: &[],
    },
    PluginMeta {
        id: "weather",
        name: "날씨 (Open-Meteo)",
        category: "instant",
        description: "로그인 없이 현재 날씨와 주간 예보를 조회합니다.",
        default_enabled: true,
        supports_polling: false,
        secret_fields: &[],
        oauth_providers: &[],
    },
    PluginMeta {
        id: "webhook",
        name: "커스텀 웹훅",
        category: "dev_auto",
        description: "Home Assistant, n8n, Zapier 등 외부 자동화 주소를 호출합니다.",
        default_enabled: false,
        supports_polling: false,
        secret_fields: &["authHeader"],
        oauth_providers: &[],
    },
];

fn find_meta(id: &str) -> Option<&'static PluginMeta> {
    let norm = id.trim().to_lowercase();
    PLUGIN_CATALOG.iter().find(|m| m.id == norm)
}

fn secret_key(plugin_id: &str, field: &str) -> String {
    format!("{plugin_id}:{field}")
}

fn default_config(plugin_id: &str) -> Value {
    match plugin_id {
        "weather" => json!({ "city": "서울" }),
        "obsidian" => json!({ "vaultPath": "", "dailyNoteFolder": "Daily" }),
        "rss" => json!({ "feedUrls": [], "pollMinutes": 30 }),
        "calendar" => json!({ "icsUrl": "", "googleCalendarId": "primary", "remindMinutes": 15 }),
        "email" => json!({
            "preset": "gmail",
            "email": "",
            "imapHost": "imap.gmail.com",
            "imapPort": 993,
            "smtpHost": "smtp.gmail.com",
            "smtpPort": 465,
            "pollMinutes": 5,
            "vipSenders": []
        }),
        "outlook" => json!({
            "pollMinutes": 5,
            "vipSenders": []
        }),
        "imap_mail" => json!({
            "preset": "naver",
            "email": "",
            "imapHost": "imap.naver.com",
            "imapPort": 993,
            "smtpHost": "smtp.naver.com",
            "smtpPort": 465,
            "pollMinutes": 5,
            "vipSenders": []
        }),
        "discord" => json!({ "channelId": "" }),
        "slack" => json!({ "channelId": "" }),
        "telegram" => json!({ "chatId": "", "allowRemoteCommands": false, "pollMinutes": 2 }),
        "notion" => json!({ "defaultDatabaseId": "" }),
        "github" => json!({ "defaultRepo": "", "pollMinutes": 15 }),
        "todoist" => json!({ "projectId": "" }),
        "webhook" => json!({ "endpoints": [] }),
        _ => json!({}),
    }
}

fn plugin_configured(id: &str, cfg: &Value) -> bool {
    if !oauth::list_oauth_accounts(id).is_empty() {
        return true;
    }
    match id {
        "weather" => true,
        "calendar" => true,
        "gdrive" => false,
        "obsidian" => !cfg["vaultPath"].as_str().unwrap_or("").trim().is_empty(),
        "rss" => cfg["feedUrls"]
            .as_array()
            .map(|a| a.iter().any(|v| !v.as_str().unwrap_or("").trim().is_empty()))
            .unwrap_or(false),
        "email" => {
            !cfg["email"].as_str().unwrap_or("").trim().is_empty()
                && secrets::has_secret(&secret_key("email", "appPassword"))
        }
        "outlook" => false,
        "imap_mail" => {
            !cfg["email"].as_str().unwrap_or("").trim().is_empty()
                && secrets::has_secret(&secret_key("imap_mail", "appPassword"))
        }
        "discord" => {
            secrets::has_secret(&secret_key("discord", "webhookUrl"))
                || (secrets::has_secret(&secret_key("discord", "botToken"))
                    && !cfg["channelId"].as_str().unwrap_or("").trim().is_empty())
        }
        "slack" => {
            secrets::has_secret(&secret_key("slack", "webhookUrl"))
                || secrets::has_secret(&secret_key("slack", "botToken"))
        }
        "telegram" => {
            secrets::has_secret(&secret_key("telegram", "botToken"))
                && !cfg["chatId"].as_str().unwrap_or("").trim().is_empty()
        }
        "notion" => secrets::has_secret(&secret_key("notion", "apiToken")),
        "github" => secrets::has_secret(&secret_key("github", "token")),
        "todoist" => secrets::has_secret(&secret_key("todoist", "apiToken")),
        "webhook" => cfg["endpoints"]
            .as_array()
            .map(|a| !a.is_empty())
            .unwrap_or(false),
        _ => false,
    }
}

fn get_plugin_record(state: &Value, meta: &PluginMeta) -> (bool, Value, Option<i64>, Option<String>, Option<String>) {
    let rec = state.get(meta.id);
    let enabled = rec
        .and_then(|r| r.get("enabled"))
        .and_then(|v| v.as_bool())
        .unwrap_or(meta.default_enabled);
    let mut cfg = default_config(meta.id);
    if let (Some(dst), Some(src)) = (
        cfg.as_object_mut(),
        rec.and_then(|r| r.get("config")).and_then(|v| v.as_object()),
    ) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    let last_sync_at = rec.and_then(|r| r.get("lastSyncAt")).and_then(|v| v.as_i64());
    let last_status = rec
        .and_then(|r| r.get("lastStatus"))
        .and_then(|v| v.as_str())
        .map(String::from);
    let last_error = rec
        .and_then(|r| r.get("lastError"))
        .and_then(|v| v.as_str())
        .map(String::from);
    (enabled, cfg, last_sync_at, last_status, last_error)
}

pub fn list_plugins_with_status() -> Vec<Value> {
    let state = storage::load_plugins_state();
    PLUGIN_CATALOG
        .iter()
        .map(|meta| {
            let (enabled, config, last_sync_at, last_status, last_error) =
                get_plugin_record(&state, meta);
            let mut secret_status = serde_json::Map::new();
            for f in meta.secret_fields {
                secret_status.insert(
                    (*f).to_string(),
                    Value::Bool(secrets::has_secret(&secret_key(meta.id, f))),
                );
            }
            json!({
                "id": meta.id,
                "name": meta.name,
                "category": meta.category,
                "description": meta.description,
                "enabled": enabled,
                "configured": plugin_configured(meta.id, &config),
                "config": config,
                "secretStatus": Value::Object(secret_status),
                "accounts": oauth::list_oauth_accounts(meta.id),
                "oauthProviders": meta.oauth_providers,
                "lastSyncAt": last_sync_at,
                "lastStatus": last_status,
                "lastError": last_error,
                "supportsPolling": meta.supports_polling,
            })
        })
        .collect()
}

pub fn save_plugin_config(
    plugin_id: &str,
    enabled: bool,
    config: Value,
    secrets_in: Option<Value>,
    clear_secrets: Option<Vec<String>>,
) -> Result<Vec<Value>, String> {
    let meta = find_meta(plugin_id)
        .ok_or_else(|| format!("알 수 없는 플러그인입니다: {plugin_id}"))?;

    if let Some(clear_list) = clear_secrets {
        for field in clear_list {
            if meta.secret_fields.contains(&field.as_str()) {
                secrets::delete_secret(&secret_key(meta.id, &field))?;
            }
        }
    }
    if let Some(Value::Object(sec_obj)) = secrets_in {
        for (field, val) in sec_obj {
            if !meta.secret_fields.contains(&field.as_str()) {
                continue;
            }
            if let Some(s) = val.as_str() {
                if !s.trim().is_empty() {
                    secrets::set_secret(&secret_key(meta.id, &field), s.trim())?;
                }
            }
        }
    }

    let mut state = storage::load_plugins_state();
    let prev_rec = state.get(meta.id).cloned().unwrap_or_else(|| json!({}));
    let mut rec_obj = prev_rec.as_object().cloned().unwrap_or_default();
    let mut merged_cfg = default_config(meta.id);
    if let (Some(dst), Some(src)) = (merged_cfg.as_object_mut(), config.as_object()) {
        for (k, v) in src {
            dst.insert(k.clone(), v.clone());
        }
    }
    if meta.id == "email" || meta.id == "imap_mail" {
        let fallback_preset = if meta.id == "imap_mail" { "naver" } else { "gmail" };
        let preset = merged_cfg["preset"].as_str().unwrap_or(fallback_preset);
        if preset != "custom" {
            let (ih, ip, sh, sp) = mail_proto::mail_preset_defaults(preset);
            if let Some(co) = merged_cfg.as_object_mut() {
                if co.get("imapHost").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
                    co.insert("imapHost".to_string(), json!(ih));
                    co.insert("imapPort".to_string(), json!(ip));
                }
                if co.get("smtpHost").and_then(|v| v.as_str()).unwrap_or("").is_empty() {
                    co.insert("smtpHost".to_string(), json!(sh));
                    co.insert("smtpPort".to_string(), json!(sp));
                }
            }
        }
    }
    rec_obj.insert("enabled".to_string(), json!(enabled));
    rec_obj.insert("config".to_string(), merged_cfg);
    if let Some(root) = state.as_object_mut() {
        root.insert(meta.id.to_string(), Value::Object(rec_obj));
    }
    storage::save_plugins_state(&state)?;
    Ok(list_plugins_with_status())
}

fn update_plugin_sync_meta(plugin_id: &str, status: Option<&str>, error: Option<&str>, cursor: Option<Value>) {
    let mut state = storage::load_plugins_state();
    let now_ms = chrono::Utc::now().timestamp_millis();
    let mut rec = state
        .get(plugin_id)
        .and_then(|v| v.as_object())
        .cloned()
        .unwrap_or_default();
    rec.insert("lastSyncAt".to_string(), json!(now_ms));
    if let Some(s) = status {
        rec.insert("lastStatus".to_string(), json!(s));
        rec.remove("lastError");
    }
    if let Some(e) = error {
        rec.insert("lastError".to_string(), json!(e));
    }
    if let Some(c) = cursor {
        rec.insert("cursor".to_string(), c);
    }
    if let Some(root) = state.as_object_mut() {
        root.insert(plugin_id.to_string(), Value::Object(rec));
    }
    let _ = storage::save_plugins_state(&state);
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Pokat/1.8.0")
        .build()
        .map_err(|e| format!("HTTP 클라이언트 오류: {e}"))
}

fn build_mail_config_for(plugin_id: &str, cfg: &Value) -> Result<mail_proto::MailConfig, String> {
    let email = cfg["email"].as_str().unwrap_or("").trim().to_string();
    let password = secrets::get_secret(&secret_key(plugin_id, "appPassword")).unwrap_or_default();
    if email.is_empty() || password.is_empty() {
        return Err("이메일 주소와 앱 비밀번호가 설정되지 않았습니다.".to_string());
    }
    let default_preset = if plugin_id == "imap_mail" { "naver" } else { "gmail" };
    let preset = cfg["preset"].as_str().unwrap_or(default_preset);
    let (d_ih, d_ip, d_sh, d_sp) = mail_proto::mail_preset_defaults(preset);
    let imap_host = cfg["imapHost"].as_str().filter(|s| !s.trim().is_empty()).unwrap_or(d_ih).to_string();
    let imap_port = cfg["imapPort"].as_u64().unwrap_or(d_ip as u64) as u16;
    let smtp_host = cfg["smtpHost"].as_str().filter(|s| !s.trim().is_empty()).unwrap_or(d_sh).to_string();
    let smtp_port = cfg["smtpPort"].as_u64().unwrap_or(d_sp as u64) as u16;
    Ok(mail_proto::MailConfig {
        email,
        password,
        imap_host,
        imap_port,
        smtp_host,
        smtp_port,
    })
}

fn build_mail_config(cfg: &Value) -> Result<mail_proto::MailConfig, String> {
    build_mail_config_for("email", cfg)
}

pub fn wmo_weather_description(code: i64) -> &'static str {
    match code {
        0 => "맑음",
        1 | 2 => "대체로 맑음",
        3 => "흐림",
        45 | 48 => "안개",
        51..=57 => "이슬비",
        61..=67 => "비",
        71..=77 => "눈",
        80..=82 => "소나기",
        85 | 86 => "눈보라",
        95..=99 => "뇌우",
        _ => "구름 많음",
    }
}

pub fn resolve_safe_vault_path(vault_root: &str, rel_path: &str) -> Result<PathBuf, String> {
    let root_raw = vault_root.trim();
    if root_raw.is_empty() {
        return Err("Obsidian 볼트 폴더 경로가 설정되지 않았습니다.".to_string());
    }
    let root = Path::new(root_raw);
    if !root.exists() || !root.is_dir() {
        return Err("Obsidian 볼트 폴더를 찾을 수 없습니다.".to_string());
    }
    let rel = rel_path.trim().replace('/', "\\");
    let rel_p = Path::new(&rel);
    if rel_p.is_absolute() {
        return Err("볼트 내부 상대 경로만 허용됩니다.".to_string());
    }
    for comp in rel_p.components() {
        if matches!(comp, Component::ParentDir | Component::RootDir | Component::Prefix(_)) {
            return Err("상위 폴더 탈출 경로(..)는 허용되지 않습니다.".to_string());
        }
    }
    let canon_root = root.canonicalize().map_err(|e| format!("볼트 경로 확인 실패: {e}"))?;
    let candidate = canon_root.join(rel_p);
    if candidate.exists() {
        let canon_cand = candidate
            .canonicalize()
            .map_err(|e| format!("대상 경로 확인 실패: {e}"))?;
        if !canon_cand.starts_with(&canon_root) {
            return Err("볼트 외부 파일에는 접근할 수 없습니다.".to_string());
        }
        Ok(canon_cand)
    } else {
        Ok(candidate)
    }
}

pub fn unfold_ics_lines(raw: &str) -> String {
    let norm = raw.replace("\r\n", "\n");
    let mut out = String::with_capacity(norm.len());
    for line in norm.split('\n') {
        if line.starts_with(' ') || line.starts_with('\t') {
            out.push_str(&line[1..]);
        } else {
            if !out.is_empty() {
                out.push('\n');
            }
            out.push_str(line);
        }
    }
    out
}

fn parse_ics_datetime(raw: &str) -> Option<(String, bool)> {
    let v = raw.trim();
    if v.len() == 8 && v.chars().all(|c| c.is_ascii_digit()) {
        let d = NaiveDate::parse_from_str(v, "%Y%m%d").ok()?;
        return Some((d.format("%Y-%m-%d").to_string(), true));
    }
    let cleaned = v.trim_end_matches('Z');
    if cleaned.len() >= 15 {
        let dt = NaiveDateTime::parse_from_str(&cleaned[..15], "%Y%m%dT%H%M%S").ok()?;
        if v.ends_with('Z') {
            let utc = DateTime::<chrono::Utc>::from_naive_utc_and_offset(dt, chrono::Utc);
            let local = utc.with_timezone(&Local);
            return Some((local.to_rfc3339(), false));
        }
        let local = Local.from_local_datetime(&dt).single()?;
        return Some((local.to_rfc3339(), false));
    }
    None
}

pub fn parse_ics_events(raw: &str, max_events: usize) -> Vec<Value> {
    let unfolded = unfold_ics_lines(raw);
    let mut out = Vec::new();
    let mut in_event = false;
    let mut uid = String::new();
    let mut summary = String::new();
    let mut dtstart = String::new();
    let mut dtend = String::new();
    let mut location = String::new();
    let mut description = String::new();
    let mut all_day = false;

    for line in unfolded.lines() {
        let t = line.trim();
        if t.eq_ignore_ascii_case("BEGIN:VEVENT") {
            in_event = true;
            uid.clear();
            summary.clear();
            dtstart.clear();
            dtend.clear();
            location.clear();
            description.clear();
            all_day = false;
            continue;
        }
        if t.eq_ignore_ascii_case("END:VEVENT") {
            if in_event && !summary.is_empty() && !dtstart.is_empty() {
                out.push(json!({
                    "id": if uid.is_empty() { format!("ics_{}", out.len() + 1) } else { format!("ics_{uid}") },
                    "title": summary,
                    "startIso": dtstart,
                    "endIso": if dtend.is_empty() { Value::Null } else { json!(dtend) },
                    "allDay": all_day,
                    "location": location,
                    "description": description,
                    "source": "ics",
                }));
                if out.len() >= max_events {
                    break;
                }
            }
            in_event = false;
            continue;
        }
        if !in_event {
            continue;
        }
        let Some((key_part, val)) = t.split_once(':') else {
            continue;
        };
        let key_upper = key_part.split(';').next().unwrap_or("").to_uppercase();
        let val_clean = val.replace("\\n", "\n").replace("\\,", ",").replace("\\;", ";");
        match key_upper.as_str() {
            "UID" => uid = val_clean.trim().to_string(),
            "SUMMARY" => summary = val_clean.trim().to_string(),
            "LOCATION" => location = val_clean.trim().to_string(),
            "DESCRIPTION" => description = val_clean.trim().to_string(),
            "DTSTART" => {
                if let Some((iso, is_all_day)) = parse_ics_datetime(&val_clean) {
                    dtstart = iso;
                    all_day = is_all_day;
                }
            }
            "DTEND" => {
                if let Some((iso, _)) = parse_ics_datetime(&val_clean) {
                    dtend = iso;
                }
            }
            _ => {}
        }
    }
    out
}

fn xml_unescape(s: &str) -> String {
    s.replace("<![CDATA[", "")
        .replace("]]>", "")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .trim()
        .to_string()
}

pub fn parse_rss_or_atom(xml: &str, max_items: usize) -> Vec<Value> {
    let re_rss_item = Regex::new(r"(?is)<item\b[^>]*>(.*?)</item>").unwrap();
    let re_atom_entry = Regex::new(r"(?is)<entry\b[^>]*>(.*?)</entry>").unwrap();
    let re_title = Regex::new(r"(?is)<title\b[^>]*>(.*?)</title>").unwrap();
    let re_link_tag = Regex::new(r"(?is)<link\b[^>]*>(.*?)</link>").unwrap();
    let re_link_href = Regex::new(r#"(?is)<link\b[^>]*href\s*=\s*["']([^"']+)["']"#).unwrap();
    let re_pub = Regex::new(r"(?is)<(pubDate|published|updated)\b[^>]*>(.*?)</(?:pubDate|published|updated)>").unwrap();

    let mut out = Vec::new();
    for caps in re_rss_item.captures_iter(xml) {
        let block = &caps[1];
        let title = re_title
            .captures(block)
            .map(|c| xml_unescape(&c[1]))
            .unwrap_or_default();
        let link = re_link_tag
            .captures(block)
            .map(|c| xml_unescape(&c[1]))
            .filter(|s| !s.is_empty())
            .or_else(|| re_link_href.captures(block).map(|c| xml_unescape(&c[1])))
            .unwrap_or_default();
        let published = re_pub
            .captures(block)
            .map(|c| xml_unescape(&c[2]))
            .unwrap_or_default();
        if !title.is_empty() {
            out.push(json!({ "title": title, "url": link, "published": published }));
        }
        if out.len() >= max_items {
            return out;
        }
    }
    for caps in re_atom_entry.captures_iter(xml) {
        let block = &caps[1];
        let title = re_title
            .captures(block)
            .map(|c| xml_unescape(&c[1]))
            .unwrap_or_default();
        let link = re_link_href
            .captures(block)
            .map(|c| xml_unescape(&c[1]))
            .or_else(|| re_link_tag.captures(block).map(|c| xml_unescape(&c[1])))
            .unwrap_or_default();
        let published = re_pub
            .captures(block)
            .map(|c| xml_unescape(&c[2]))
            .unwrap_or_default();
        if !title.is_empty() {
            out.push(json!({ "title": title, "url": link, "published": published }));
        }
        if out.len() >= max_items {
            return out;
        }
    }
    out
}

pub fn match_automation_rules(
    rules: &[Value],
    trigger_source: &str,
    sender: &str,
    text: &str,
) -> Vec<Value> {
    let src_low = trigger_source.trim().to_lowercase();
    let sender_low = sender.to_lowercase();
    let text_low = text.to_lowercase();

    rules
        .iter()
        .filter(|r| {
            if r["enabled"].as_bool() != Some(true) {
                return false;
            }
            let r_src = r["triggerSource"].as_str().unwrap_or("").trim().to_lowercase();
            if r_src != src_low && r_src != "any" {
                return false;
            }
            let kw = r["matchKeyword"].as_str().unwrap_or("").trim().to_lowercase();
            if !kw.is_empty() && !text_low.contains(&kw) {
                return false;
            }
            let ms = r["matchSender"].as_str().unwrap_or("").trim().to_lowercase();
            if !ms.is_empty() && !sender_low.contains(&ms) {
                return false;
            }
            true
        })
        .cloned()
        .collect()
}

async fn fetch_weather(city: &str) -> Result<Value, String> {
    let client = http_client()?;
    let q = if city.trim().is_empty() { "서울" } else { city.trim() };
    let geo_url = format!(
        "https://geocoding-api.open-meteo.com/v1/search?name={}&count=1&language=ko&format=json",
        url::form_urlencoded::byte_serialize(q.as_bytes()).collect::<String>()
    );
    let geo_res = client
        .get(&geo_url)
        .send()
        .await
        .map_err(|e| format!("날씨 위치 조회 실패: {e}"))?
        .json::<Value>()
        .await
        .map_err(|e| format!("날씨 위치 파싱 실패: {e}"))?;

    let (lat, lon, resolved_name) = if let Some(first) = geo_res["results"].as_array().and_then(|a| a.first()) {
        (
            first["latitude"].as_f64().unwrap_or(37.5665),
            first["longitude"].as_f64().unwrap_or(126.9780),
            first["name"].as_str().unwrap_or(q).to_string(),
        )
    } else {
        (37.5665, 126.9780, "서울".to_string())
    };

    let fc_url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min,weather_code,precipitation_probability_max&timezone=auto&forecast_days=5"
    );
    let fc = client
        .get(&fc_url)
        .send()
        .await
        .map_err(|e| format!("날씨 예보 조회 실패: {e}"))?
        .json::<Value>()
        .await
        .map_err(|e| format!("날씨 예보 파싱 실패: {e}"))?;

    let cur_temp = fc["current"]["temperature_2m"].as_f64().unwrap_or(0.0);
    let cur_hum = fc["current"]["relative_humidity_2m"].as_i64().unwrap_or(0);
    let cur_wind = fc["current"]["wind_speed_10m"].as_f64().unwrap_or(0.0);
    let cur_code = fc["current"]["weather_code"].as_i64().unwrap_or(0);
    let desc = wmo_weather_description(cur_code);

    let mut daily = Vec::new();
    if let (Some(times), Some(maxs), Some(mins), Some(codes)) = (
        fc["daily"]["time"].as_array(),
        fc["daily"]["temperature_2m_max"].as_array(),
        fc["daily"]["temperature_2m_min"].as_array(),
        fc["daily"]["weather_code"].as_array(),
    ) {
        for i in 0..times.len().min(5) {
            daily.push(json!({
                "date": times[i].as_str().unwrap_or(""),
                "minC": mins.get(i).and_then(|v| v.as_f64()).unwrap_or(0.0),
                "maxC": maxs.get(i).and_then(|v| v.as_f64()).unwrap_or(0.0),
                "condition": wmo_weather_description(codes.get(i).and_then(|v| v.as_i64()).unwrap_or(0)),
            }));
        }
    }

    Ok(json!({
        "ok": true,
        "summary": format!("{resolved_name} 현재 {desc}, {cur_temp:.1}°C (습도 {cur_hum}%, 풍속 {cur_wind:.1} km/h)"),
        "data": {
            "city": resolved_name,
            "temperatureC": cur_temp,
            "humidityPct": cur_hum,
            "windKmh": cur_wind,
            "condition": desc,
            "daily": daily,
        }
    }))
}

async fn fetch_rss_feed(url: &str, max_items: usize) -> Result<Vec<Value>, String> {
    let client = http_client()?;
    let body = client
        .get(url.trim())
        .send()
        .await
        .map_err(|e| format!("피드 요청 실패: {e}"))?
        .text()
        .await
        .map_err(|e| format!("피드 응답 읽기 실패: {e}"))?;
    Ok(parse_rss_or_atom(&body, max_items))
}

async fn fetch_calendar_combined(cfg: &Value, days_ahead: i64) -> Result<Vec<Value>, String> {
    let mut events = storage::load_calendar_events()
        .as_array()
        .cloned()
        .unwrap_or_default();

    let ics_url = cfg["icsUrl"].as_str().unwrap_or("").trim();
    if !ics_url.is_empty() && (ics_url.starts_with("https://") || ics_url.starts_with("http://")) {
        if let Ok(client) = http_client() {
            if let Ok(res) = client.get(ics_url).send().await {
                if let Ok(raw) = res.text().await {
                    events.extend(parse_ics_events(&raw, 40));
                }
            }
        }
    }

    if oauth::get_default_oauth_account("calendar",Some("google")).is_some() {
        let (gtok,_) = oauth::get_valid_access_token("calendar",Some("google")).await?;
        let cal_id = cfg["googleCalendarId"].as_str().unwrap_or("primary");
        events.extend(google_api::gcal_list_events(&gtok,cal_id,days_ahead).await?);
    } else if let Some(gtok) = secrets::get_secret(&secret_key("calendar", "googleToken")) {
        let cal_id = cfg["googleCalendarId"].as_str().unwrap_or("primary");
        if let Ok(mut g_evs) = google_api::gcal_list_events(&gtok, cal_id, days_ahead).await {
            events.append(&mut g_evs);
        }
    }

    if let Ok((mtok, _)) = oauth::get_valid_access_token("outlook", Some("microsoft"))
        .await
        .or(oauth::get_valid_access_token("calendar", Some("microsoft")).await)
    {
        if let Ok(mut m_evs) = google_api::ms_list_calendar_events(&mtok, days_ahead).await {
            events.append(&mut m_evs);
        }
    }

    events.sort_by(|a, b| {
        a["startIso"]
            .as_str()
            .unwrap_or("")
            .cmp(b["startIso"].as_str().unwrap_or(""))
    });
    Ok(events)
}

pub async fn test_plugin(plugin_id: &str) -> Value {
    let Some(meta) = find_meta(plugin_id) else {
        return json!({ "ok": false, "message": format!("알 수 없는 플러그인: {plugin_id}") });
    };
    let state = storage::load_plugins_state();
    let (_, cfg, _, _, _) = get_plugin_record(&state, meta);

    if matches!(meta.id, "calendar" | "email" | "gdrive") && oauth::get_default_oauth_account(meta.id,Some("google")).is_some() {
        if let Err(e) = oauth::get_valid_access_token(meta.id,Some("google")).await {
            return json!({"ok":false,"message":e});
        }
    }
    let res: Result<String, String> = match meta.id {
        "weather" => {
            let city = cfg["city"].as_str().unwrap_or("서울");
            fetch_weather(city)
                .await
                .map(|v| v["summary"].as_str().unwrap_or("연결 성공").to_string())
        }
        "obsidian" => {
            let vp = cfg["vaultPath"].as_str().unwrap_or("").trim();
            if vp.is_empty() {
                Err("볼트 폴더 경로를 먼저 입력하세요.".to_string())
            } else {
                let p = Path::new(vp);
                if p.exists() && p.is_dir() {
                    let count = fs::read_dir(p)
                        .map(|rd| rd.flatten().count())
                        .unwrap_or(0);
                    Ok(format!("볼트 확인 완료 (항목 {count}개)"))
                } else {
                    Err("지정한 볼트 폴더가 존재하지 않습니다.".to_string())
                }
            }
        }
        "rss" => {
            let urls: Vec<String> = cfg["feedUrls"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).filter(|s| !s.trim().is_empty()).collect())
                .unwrap_or_default();
            if urls.is_empty() {
                Err("RSS/Atom 피드 URL을 하나 이상 입력하세요.".to_string())
            } else {
                fetch_rss_feed(&urls[0], 5)
                    .await
                    .map(|items| format!("피드 확인 성공 (최신 항목 {}건)", items.len()))
            }
        }
        "outlook" => match oauth::get_valid_access_token("outlook", Some("microsoft")).await {
            Ok((mtok, _)) => google_api::ms_test_profile(&mtok).await,
            Err(_) => Err("Microsoft 계정으로 로그인하세요.".to_string()),
        },
        "imap_mail" => match build_mail_config_for("imap_mail", &cfg) {
            Ok(mcfg) => mail_proto::imap_test_login(&mcfg).await,
            Err(e) => Err(e),
        },
        "gdrive" => {
            match oauth::get_valid_access_token("gdrive", Some("google")).await {
                Ok((tok, _)) => google_api::gdrive_test(&tok).await,
                Err(_) => Err("Google 계정으로 로그인하세요.".to_string()),
            }
        }
        "calendar" => {
            if let Ok((gtok, _)) = oauth::get_valid_access_token("calendar", Some("google")).await {
                let cal_id = cfg["googleCalendarId"].as_str().unwrap_or("primary");
                google_api::gcal_list_events(&gtok, cal_id, 7)
                    .await
                    .map(|evs| format!("Google Calendar 연결됨 (7일 일정 {}건)", evs.len()))
            } else if let Ok((mtok, _)) = oauth::get_valid_access_token("calendar", Some("microsoft")).await {
                google_api::ms_list_calendar_events(&mtok, 7)
                    .await
                    .map(|evs| format!("Outlook 캘린더 연결됨 (7일 일정 {}건)", evs.len()))
            } else {
                let ics = cfg["icsUrl"].as_str().unwrap_or("").trim();
                if !ics.is_empty() {
                    match http_client() {
                        Ok(c) => match c.get(ics).send().await {
                            Ok(r) if r.status().is_success() => {
                                let txt = r.text().await.unwrap_or_default();
                                let evs = parse_ics_events(&txt, 20);
                                Ok(format!("ICS 피드 확인 완료 (일정 {}건)", evs.len()))
                            }
                            Ok(r) => Err(format!("ICS 응답 오류 ({})", r.status())),
                            Err(e) => Err(format!("ICS 연결 실패: {e}")),
                        },
                        Err(e) => Err(e),
                    }
                } else {
                    let local_count = storage::load_calendar_events().as_array().map(|a| a.len()).unwrap_or(0);
                    Ok(format!("로컬 캘린더 사용 가능 (저장된 일정 {local_count}건)"))
                }
            }
        }
        "email" => {
            if let Ok((gtok, _)) = oauth::get_valid_access_token("email", Some("google")).await {
                google_api::gmail_get_profile(&gtok).await
            } else if let Ok((mtok, _)) = oauth::get_valid_access_token("email", Some("microsoft")).await {
                google_api::ms_test_profile(&mtok).await
            } else {
                match build_mail_config(&cfg) {
                    Ok(mcfg) => mail_proto::imap_test_login(&mcfg).await,
                    Err(e) => Err(e),
                }
            }
        }
        "discord" => {
            if let Some(wh) = secrets::get_secret(&secret_key("discord", "webhookUrl")) {
                if wh.starts_with("https://") {
                    Ok("Discord 웹훅 URL이 저장되어 있습니다.".to_string())
                } else {
                    Err("Discord 웹훅 URL은 https://로 시작해야 합니다.".to_string())
                }
            } else if let Some(tok) = secrets::get_secret(&secret_key("discord", "botToken")) {
                match http_client() {
                    Ok(c) => match c
                        .get("https://discord.com/api/v10/users/@me")
                        .header("Authorization", format!("Bot {tok}"))
                        .send()
                        .await
                    {
                        Ok(r) if r.status().is_success() => {
                            let v = r.json::<Value>().await.unwrap_or_default();
                            Ok(format!("Discord 봇 연결됨: {}", v["username"].as_str().unwrap_or("bot")))
                        }
                        Ok(r) => Err(format!("Discord 인증 실패 ({})", r.status())),
                        Err(e) => Err(format!("Discord 연결 실패: {e}")),
                    },
                    Err(e) => Err(e),
                }
            } else {
                Err("웹훅 URL 또는 봇 토큰을 입력하세요.".to_string())
            }
        }
        "slack" => {
            if let Some(tok) = secrets::get_secret(&secret_key("slack", "botToken")) {
                match http_client() {
                    Ok(c) => match c.get("https://slack.com/api/auth.test").bearer_auth(tok).send().await {
                        Ok(r) => {
                            let v = r.json::<Value>().await.unwrap_or_default();
                            if v["ok"].as_bool() == Some(true) {
                                Ok(format!("Slack 연결됨: {}", v["team"].as_str().unwrap_or("workspace")))
                            } else {
                                Err(format!("Slack 인증 실패: {}", v["error"].as_str().unwrap_or("unknown")))
                            }
                        }
                        Err(e) => Err(format!("Slack 연결 실패: {e}")),
                    },
                    Err(e) => Err(e),
                }
            } else if secrets::has_secret(&secret_key("slack", "webhookUrl")) {
                Ok("Slack 웹훅 URL이 저장되어 있습니다.".to_string())
            } else {
                Err("Slack 웹훅 URL 또는 봇 토큰을 입력하세요.".to_string())
            }
        }
        "telegram" => match secrets::get_secret(&secret_key("telegram", "botToken")) {
            Some(tok) => match http_client() {
                Ok(c) => match c.get(format!("https://api.telegram.org/bot{tok}/getMe")).send().await {
                    Ok(r) => {
                        let v = r.json::<Value>().await.unwrap_or_default();
                        if v["ok"].as_bool() == Some(true) {
                            Ok(format!("Telegram 봇 연결됨: @{}", v["result"]["username"].as_str().unwrap_or("bot")))
                        } else {
                            Err("Telegram 봇 토큰이 유효하지 않습니다.".to_string())
                        }
                    }
                    Err(e) => Err(format!("Telegram 연결 실패: {e}")),
                },
                Err(e) => Err(e),
            },
            None => Err("Telegram 봇 토큰을 입력하세요.".to_string()),
        },
        "notion" => match secrets::get_secret(&secret_key("notion", "apiToken")) {
            Some(tok) => match http_client() {
                Ok(c) => match c
                    .get("https://api.notion.com/v1/users/me")
                    .bearer_auth(tok)
                    .header("Notion-Version", "2022-06-28")
                    .send()
                    .await
                {
                    Ok(r) if r.status().is_success() => {
                        let v = r.json::<Value>().await.unwrap_or_default();
                        Ok(format!("Notion 연결됨: {}", v["name"].as_str().unwrap_or("Integration")))
                    }
                    Ok(r) => Err(format!("Notion 인증 실패 ({})", r.status())),
                    Err(e) => Err(format!("Notion 연결 실패: {e}")),
                },
                Err(e) => Err(e),
            },
            None => Err("Notion API 토큰을 입력하세요.".to_string()),
        },
        "github" => match secrets::get_secret(&secret_key("github", "token")) {
            Some(tok) => match http_client() {
                Ok(c) => match c.get("https://api.github.com/user").bearer_auth(tok).send().await {
                    Ok(r) if r.status().is_success() => {
                        let v = r.json::<Value>().await.unwrap_or_default();
                        Ok(format!("GitHub 연결됨: @{}", v["login"].as_str().unwrap_or("user")))
                    }
                    Ok(r) => Err(format!("GitHub 인증 실패 ({})", r.status())),
                    Err(e) => Err(format!("GitHub 연결 실패: {e}")),
                },
                Err(e) => Err(e),
            },
            None => Err("GitHub 개인 액세스 토큰(PAT)을 입력하세요.".to_string()),
        },
        "todoist" => match secrets::get_secret(&secret_key("todoist", "apiToken")) {
            Some(tok) => match http_client() {
                Ok(c) => match c.get("https://api.todoist.com/rest/v2/projects").bearer_auth(tok).send().await {
                    Ok(r) if r.status().is_success() => {
                        let v = r.json::<Value>().await.unwrap_or_default();
                        let count = v.as_array().map(|a| a.len()).unwrap_or(0);
                        Ok(format!("Todoist 연결됨 (프로젝트 {count}개)"))
                    }
                    Ok(r) => Err(format!("Todoist 인증 실패 ({})", r.status())),
                    Err(e) => Err(format!("Todoist 연결 실패: {e}")),
                },
                Err(e) => Err(e),
            },
            None => Err("Todoist API 토큰을 입력하세요.".to_string()),
        },
        "webhook" => {
            let eps = cfg["endpoints"].as_array().cloned().unwrap_or_default();
            if eps.is_empty() {
                Err("웹훅 엔드포인트를 하나 이상 등록하세요.".to_string())
            } else {
                Ok(format!("등록된 웹훅 엔드포인트 {}개 확인됨", eps.len()))
            }
        }
        _ => Err("지원하지 않는 플러그인입니다.".to_string()),
    };

    match res {
        Ok(msg) => {
            update_plugin_sync_meta(meta.id, Some(&msg), None, None);
            json!({ "ok": true, "message": msg })
        }
        Err(err) => {
            update_plugin_sync_meta(meta.id, None, Some(&err), None);
            json!({ "ok": false, "message": err })
        }
    }
}

pub async fn execute_plugin_action(plugin_id: &str, action: &str, params: Value) -> Value {
    match execute_plugin_action_inner(plugin_id, action, params).await {
        Ok(v) => v,
        Err(e) => json!({ "ok": false, "summary": format!("{plugin_id} 오류"), "error": e }),
    }
}

async fn execute_plugin_action_inner(
    plugin_id: &str,
    action: &str,
    params: Value,
) -> Result<Value, String> {
    let meta = find_meta(plugin_id)
        .ok_or_else(|| format!("알 수 없는 플러그인: {plugin_id}"))?;
    let state = storage::load_plugins_state();
    let (_, cfg, _, _, _) = get_plugin_record(&state, meta);
    let act = action.trim().to_lowercase();

    match (meta.id, act.as_str()) {
        ("weather", _) => {
            let city = params["city"].as_str().filter(|s| !s.trim().is_empty()).or_else(|| cfg["city"].as_str()).unwrap_or("서울");
            fetch_weather(city).await
        }
        ("obsidian", "list") => {
            let vp = cfg["vaultPath"].as_str().unwrap_or("");
            match resolve_safe_vault_path(vp, params["folder"].as_str().unwrap_or("")) {
                Ok(dir) => {
                    let mut files = Vec::new();
                    if let Ok(rd) = fs::read_dir(&dir) {
                        for e in rd.flatten().take(60) {
                            let name = e.file_name().to_string_lossy().to_string();
                            if !name.starts_with('.') {
                                files.push(name);
                            }
                        }
                    }
                    Ok(json!({ "ok": true, "summary": format!("볼트 항목 {}개 조회", files.len()), "data": files }))
                }
                Err(e) => Err(e),
            }
        }
        ("obsidian", "read") => {
            let rel = params["path"].as_str().unwrap_or("");
            match resolve_safe_vault_path(cfg["vaultPath"].as_str().unwrap_or(""), rel) {
                Ok(fp) => fs::read_to_string(&fp)
                    .map(|c| {
                        let clipped: String = c.chars().take(6000).collect();
                        json!({ "ok": true, "summary": format!("노트 읽음: {rel}"), "data": { "path": rel, "content": clipped } })
                    })
                    .map_err(|e| format!("노트 읽기 실패: {e}")),
                Err(e) => Err(e),
            }
        }
        ("obsidian", "search") => {
            let vp = cfg["vaultPath"].as_str().unwrap_or("");
            let q = params["query"].as_str().unwrap_or("").trim().to_lowercase();
            match resolve_safe_vault_path(vp, "") {
                Ok(root) => {
                    let mut hits = Vec::new();
                    fn scan(dir: &Path, root: &Path, q: &str, hits: &mut Vec<Value>) {
                        if hits.len() >= 15 { return; }
                        if let Ok(rd) = fs::read_dir(dir) {
                            for e in rd.flatten() {
                                let p = e.path();
                                let name = e.file_name().to_string_lossy().to_string();
                                if name.starts_with('.') { continue; }
                                if p.is_dir() {
                                    scan(&p, root, q, hits);
                                } else if p.extension().and_then(|s| s.to_str()) == Some("md") {
                                    let rel = p.strip_prefix(root).unwrap_or(&p).to_string_lossy().to_string();
                                    let matched_name = q.is_empty() || name.to_lowercase().contains(q);
                                    let snippet = if !matched_name {
                                        fs::read_to_string(&p).ok().and_then(|t| {
                                            t.lines().find(|l| l.to_lowercase().contains(q)).map(|l| l.chars().take(120).collect::<String>())
                                        })
                                    } else {
                                        Some(String::new())
                                    };
                                    if matched_name || snippet.is_some() {
                                        hits.push(json!({ "path": rel, "snippet": snippet.unwrap_or_default() }));
                                    }
                                }
                            }
                        }
                    }
                    scan(&root, &root, &q, &mut hits);
                    Ok(json!({ "ok": true, "summary": format!("볼트 검색 {}건", hits.len()), "data": hits }))
                }
                Err(e) => Err(e),
            }
        }
        ("obsidian", "write") => {
            let rel = params["path"].as_str().unwrap_or("");
            let content = params["content"].as_str().unwrap_or("");
            match resolve_safe_vault_path(cfg["vaultPath"].as_str().unwrap_or(""), rel) {
                Ok(fp) => {
                    if let Some(parent) = fp.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    fs::write(&fp, content)
                        .map(|_| json!({ "ok": true, "summary": format!("노트 저장됨: {rel}") }))
                        .map_err(|e| format!("노트 저장 실패: {e}"))
                }
                Err(e) => Err(e),
            }
        }
        ("obsidian", "append_daily") => {
            let folder = cfg["dailyNoteFolder"].as_str().unwrap_or("Daily");
            let date_str = Local::now().format("%Y-%m-%d").to_string();
            let rel = format!("{folder}/{date_str}.md");
            let text = params["content"].as_str().unwrap_or("").trim();
            match resolve_safe_vault_path(cfg["vaultPath"].as_str().unwrap_or(""), &rel) {
                Ok(fp) => {
                    if let Some(parent) = fp.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    let existing = fs::read_to_string(&fp).unwrap_or_else(|_| format!("# {date_str}\n"));
                    let stamp = Local::now().format("%H:%M").to_string();
                    let next = format!("{}\n- [{stamp}] {text}\n", existing.trim_end());
                    fs::write(&fp, next)
                        .map(|_| json!({ "ok": true, "summary": format!("데일리 노트에 추가됨: {rel}") }))
                        .map_err(|e| format!("데일리 노트 기록 실패: {e}"))
                }
                Err(e) => Err(e),
            }
        }
        ("rss", "list") | ("rss", "poll") => {
            let mut urls = Vec::new();
            if let Some(u) = params["url"].as_str().filter(|s| !s.trim().is_empty()) {
                urls.push(u.trim().to_string());
            } else if let Some(arr) = cfg["feedUrls"].as_array() {
                for v in arr {
                    if let Some(s) = v.as_str().filter(|x| !x.trim().is_empty()) {
                        urls.push(s.trim().to_string());
                    }
                }
            }
            if urls.is_empty() {
                Err("설정된 RSS/Atom 피드 URL이 없습니다.".to_string())
            } else {
                let mut items = Vec::new();
                for u in urls.iter().take(5) {
                    if let Ok(mut list) = fetch_rss_feed(u, 6).await {
                        items.append(&mut list);
                    }
                }
                Ok(json!({ "ok": true, "summary": format!("피드 항목 {}건 조회됨", items.len()), "data": items }))
            }
        }
        ("calendar", "list") => {
            let days = params["days"].as_i64().unwrap_or(7);
            fetch_calendar_combined(&cfg, days)
                .await
                .map(|evs| json!({ "ok": true, "summary": format!("일정 {}건 조회됨", evs.len()), "data": evs }))
        }
        ("gdrive", "list") | ("gdrive", "search") => {
            let (tok, _) = oauth::get_valid_access_token("gdrive", Some("google")).await?;
            let q = params["query"].as_str();
            let limit = params["limit"].as_u64().unwrap_or(15) as usize;
            let files = google_api::gdrive_list_or_search(&tok, q, limit).await?;
            Ok(json!({ "ok": true, "summary": format!("Google Drive 파일 {}건 조회됨", files.len()), "data": files }))
        }
        ("gdrive", "read") => {
            let (tok, _) = oauth::get_valid_access_token("gdrive", Some("google")).await?;
            let fid = params["fileId"].as_str().or_else(|| params["id"].as_str()).unwrap_or("");
            let file = google_api::gdrive_read_file(&tok, fid).await?;
            Ok(json!({ "ok": true, "summary": format!("Google Drive 파일 읽음: {}", file["name"].as_str().unwrap_or("")), "data": file }))
        }
        ("calendar", "add") => {
            let title = params["title"].as_str().unwrap_or("");
            let start_iso = params["startIso"].as_str().unwrap_or("");
            let end_iso = params["endIso"].as_str();
            let location = params["location"].as_str().unwrap_or("");
            let description = params["description"].as_str().unwrap_or("");
            if params["source"].as_str() != Some("local") {
                if let Ok((gtok, _)) = oauth::get_valid_access_token("calendar", Some("google")).await {
                    let cal_id = cfg["googleCalendarId"].as_str().unwrap_or("primary");
                    let created = google_api::gcal_create_event(&gtok, cal_id, title, start_iso, end_iso, location, description).await?;
                    return Ok(json!({ "ok": true, "summary": format!("Google Calendar에 일정 추가됨: {title}"), "data": created }));
                }
            }
            let event = json!({
                "title": title,
                "startIso": start_iso,
                "endIso": params.get("endIso").cloned().unwrap_or(Value::Null),
                "allDay": params["allDay"].as_bool().unwrap_or(false),
                "location": location,
                "description": description,
                "source": "local",
            });
            storage::upsert_calendar_event_entry(event)
                .map(|evs| json!({ "ok": true, "summary": format!("일정 추가됨: {title}"), "data": evs }))
        }
        ("calendar", "delete") => {
            let target = params["idOrTitle"].as_str().unwrap_or("");
            if target.starts_with("gc_") {
                if let Ok((gtok, _)) = oauth::get_valid_access_token("calendar", Some("google")).await {
                    let cal_id = cfg["googleCalendarId"].as_str().unwrap_or("primary");
                    google_api::gcal_delete_event(&gtok, cal_id, target).await?;
                    return Ok(json!({ "ok": true, "summary": format!("Google Calendar 일정 삭제됨: {target}") }));
                }
            }
            storage::delete_calendar_event_entry(target)
                .map(|res| json!({ "ok": res["ok"], "summary": if res["ok"].as_bool() == Some(true) { format!("일정 삭제됨: {}", res["deleted"].as_str().unwrap_or(target)) } else { "삭제할 일정을 찾지 못했습니다.".to_string() }, "data": res["events"] }))
        }
        ("outlook", "list") | ("outlook", "search") => {
            let (mtok, _) = oauth::get_valid_access_token("outlook", Some("microsoft")).await?;
            let limit = params["limit"].as_u64().unwrap_or(8) as usize;
            let unseen = params["unseenOnly"].as_bool().unwrap_or(false);
            let query = params["query"].as_str();
            google_api::ms_list_messages(&mtok, limit, unseen, query)
                .await
                .map(|list| json!({ "ok": true, "summary": format!("Outlook 메일 {}통 조회됨", list.len()), "data": list }))
        }
        ("outlook", "read") => {
            let (mtok, _) = oauth::get_valid_access_token("outlook", Some("microsoft")).await?;
            let uid = params["uid"].as_str().unwrap_or("");
            google_api::ms_read_message(&mtok, uid)
                .await
                .map(|d| json!({ "ok": true, "summary": format!("Outlook 메일 읽음: {}", d.subject), "data": d }))
        }
        ("outlook", "send") => {
            let (mtok, _) = oauth::get_valid_access_token("outlook", Some("microsoft")).await?;
            let to = params["to"].as_str().unwrap_or("");
            let subject = params["subject"].as_str().unwrap_or("");
            let body = params["body"].as_str().unwrap_or("");
            google_api::ms_send_message(&mtok, to, subject, body)
                .await
                .map(|msg| json!({ "ok": true, "summary": msg }))
        }
        ("outlook", "calendar_list") => {
            let (mtok, _) = oauth::get_valid_access_token("outlook", Some("microsoft")).await?;
            let days = params["days"].as_i64().unwrap_or(7);
            google_api::ms_list_calendar_events(&mtok, days)
                .await
                .map(|evs| json!({ "ok": true, "summary": format!("Outlook 일정 {}건 조회됨", evs.len()), "data": evs }))
        }
        ("imap_mail", "list") | ("imap_mail", "search") => {
            let mcfg = build_mail_config_for("imap_mail", &cfg)?;
            let limit = params["limit"].as_u64().unwrap_or(8) as usize;
            let unseen = params["unseenOnly"].as_bool().unwrap_or(false);
            let query = params["query"].as_str();
            mail_proto::imap_fetch_recent(&mcfg, limit, unseen, query)
                .await
                .map(|list| json!({ "ok": true, "summary": format!("메일 {}통 조회됨", list.len()), "data": list }))
        }
        ("imap_mail", "read") => {
            let mcfg = build_mail_config_for("imap_mail", &cfg)?;
            let uid = params["uid"].as_str().unwrap_or("");
            mail_proto::imap_fetch_body(&mcfg, uid)
                .await
                .map(|d| json!({ "ok": true, "summary": format!("메일 읽음: {}", d.subject), "data": d }))
        }
        ("imap_mail", "send") => {
            let mcfg = build_mail_config_for("imap_mail", &cfg)?;
            let to = params["to"].as_str().unwrap_or("");
            let subject = params["subject"].as_str().unwrap_or("");
            let body = params["body"].as_str().unwrap_or("");
            let reply_to = params["inReplyTo"].as_str();
            mail_proto::smtp_send_mail(&mcfg, to, subject, body, reply_to)
                .await
                .map(|msg| json!({ "ok": true, "summary": msg }))
        }
        ("email", "list") | ("email", "search") => {
            let limit = params["limit"].as_u64().unwrap_or(8) as usize;
            let unseen = params["unseenOnly"].as_bool().unwrap_or(false);
            let query = params["query"].as_str();
            if oauth::get_default_oauth_account("email",Some("google")).is_some() {
                let (gtok, _) = oauth::get_valid_access_token("email", Some("google")).await?;
                google_api::gmail_list_messages(&gtok, limit, unseen, query)
                    .await
                    .map(|list| json!({ "ok": true, "summary": format!("Gmail {}통 조회됨", list.len()), "data": list }))
            } else if let Ok((mtok, _)) = oauth::get_valid_access_token("outlook", Some("microsoft"))
                .await
                .or(oauth::get_valid_access_token("email", Some("microsoft")).await)
            {
                google_api::ms_list_messages(&mtok, limit, unseen, query)
                    .await
                    .map(|list| json!({ "ok": true, "summary": format!("Outlook 메일 {}통 조회됨", list.len()), "data": list }))
            } else if let Some(imap_meta) = find_meta("imap_mail") {
                let (_, imap_cfg, _, _, _) = get_plugin_record(&state, imap_meta);
                if let Ok(mcfg) = build_mail_config_for("imap_mail", &imap_cfg) {
                    mail_proto::imap_fetch_recent(&mcfg, limit, unseen, query)
                        .await
                        .map(|list| json!({ "ok": true, "summary": format!("메일 {}통 조회됨", list.len()), "data": list }))
                } else {
                    let mcfg = build_mail_config(&cfg)?;
                    mail_proto::imap_fetch_recent(&mcfg, limit, unseen, query)
                        .await
                        .map(|list| json!({ "ok": true, "summary": format!("메일 {}통 조회됨", list.len()), "data": list }))
                }
            } else {
                let mcfg = build_mail_config(&cfg)?;
                mail_proto::imap_fetch_recent(&mcfg, limit, unseen, query)
                    .await
                    .map(|list| json!({ "ok": true, "summary": format!("메일 {}통 조회됨", list.len()), "data": list }))
            }
        }
        ("email", "read") => {
            let uid = params["uid"].as_str().unwrap_or("");
            if oauth::get_default_oauth_account("email",Some("google")).is_some() {
                let (gtok, _) = oauth::get_valid_access_token("email", Some("google")).await?;
                google_api::gmail_read_message(&gtok, uid)
                    .await
                    .map(|d| json!({ "ok": true, "summary": format!("Gmail 읽음: {}", d.subject), "data": d }))
            } else if let Ok((mtok, _)) = oauth::get_valid_access_token("email", Some("microsoft")).await {
                google_api::ms_read_message(&mtok, uid)
                    .await
                    .map(|d| json!({ "ok": true, "summary": format!("Outlook 메일 읽음: {}", d.subject), "data": d }))
            } else {
                let mcfg = build_mail_config(&cfg)?;
                mail_proto::imap_fetch_body(&mcfg, uid)
                    .await
                    .map(|d| json!({ "ok": true, "summary": format!("메일 읽음: {}", d.subject), "data": d }))
            }
        }
        ("email", "draft") => {
            let to = params["to"].as_str().unwrap_or("");
            let subject = params["subject"].as_str().unwrap_or("");
            let body = params["body"].as_str().unwrap_or("");
            let reply_to = params["inReplyTo"].as_str();
            let (gtok, acct) = oauth::get_valid_access_token("email", Some("google")).await?;
            let from_email = acct["email"].as_str().unwrap_or("");
            let draft = google_api::gmail_create_draft(&gtok, from_email, to, subject, body, reply_to).await?;
            Ok(json!({ "ok": true, "summary": format!("Gmail 초안이 저장되었습니다: {subject}"), "data": draft }))
        }
        ("email", "send") => {
            let to = params["to"].as_str().unwrap_or("");
            let subject = params["subject"].as_str().unwrap_or("");
            let body = params["body"].as_str().unwrap_or("");
            let reply_to = params["inReplyTo"].as_str();
            if oauth::get_default_oauth_account("email",Some("google")).is_some() {
                let (gtok, acct) = oauth::get_valid_access_token("email", Some("google")).await?;
                let from_email = acct["email"].as_str().unwrap_or("");
                google_api::gmail_send_message(&gtok, from_email, to, subject, body, reply_to)
                    .await
                    .map(|msg| json!({ "ok": true, "summary": msg }))
            } else if let Ok((mtok, _)) = oauth::get_valid_access_token("email", Some("microsoft")).await {
                google_api::ms_send_message(&mtok, to, subject, body)
                    .await
                    .map(|msg| json!({ "ok": true, "summary": msg }))
            } else {
                let mcfg = build_mail_config(&cfg)?;
                mail_proto::smtp_send_mail(&mcfg, to, subject, body, reply_to)
                    .await
                    .map(|msg| json!({ "ok": true, "summary": msg }))
            }
        }
        ("discord", "send") => {
            let content = params["content"].as_str().or_else(|| params["message"].as_str()).unwrap_or("").trim();
            if content.is_empty() {
                Err("전송할 메시지가 비어 있습니다.".to_string())
            } else if let Some(wh) = secrets::get_secret(&secret_key("discord", "webhookUrl")) {
                let c = http_client()?;
                let r = c.post(wh).json(&json!({ "content": content })).send().await.map_err(|e| e.to_string())?;
                if r.status().is_success() {
                    Ok(json!({ "ok": true, "summary": "Discord 웹훅으로 메시지를 전송했습니다." }))
                } else {
                    Err(format!("Discord 전송 실패 ({})", r.status()))
                }
            } else if let Some(tok) = secrets::get_secret(&secret_key("discord", "botToken")) {
                let ch = params["channelId"].as_str().or_else(|| cfg["channelId"].as_str()).unwrap_or("").trim();
                let c = http_client()?;
                let r = c
                    .post(format!("https://discord.com/api/v10/channels/{ch}/messages"))
                    .header("Authorization", format!("Bot {tok}"))
                    .json(&json!({ "content": content }))
                    .send()
                    .await
                    .map_err(|e| e.to_string())?;
                if r.status().is_success() {
                    Ok(json!({ "ok": true, "summary": "Discord 채널로 메시지를 전송했습니다." }))
                } else {
                    Err(format!("Discord 전송 실패 ({})", r.status()))
                }
            } else {
                Err("Discord 웹훅 URL 또는 봇 토큰이 설정되지 않았습니다.".to_string())
            }
        }
        ("discord", "read") => {
            let tok = secrets::get_secret(&secret_key("discord", "botToken"))
                .ok_or_else(|| "채널 읽기에는 Discord 봇 토큰이 필요합니다.".to_string())?;
            let ch = params["channelId"].as_str().or_else(|| cfg["channelId"].as_str()).unwrap_or("").trim();
            let c = http_client()?;
            let r = c
                .get(format!("https://discord.com/api/v10/channels/{ch}/messages?limit=10"))
                .header("Authorization", format!("Bot {tok}"))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if !r.status().is_success() {
                return Err(format!("Discord 읽기 실패 (HTTP {})", r.status()));
            }
            let list = r.json::<Value>().await.unwrap_or_else(|_| json!([]));
            let simplified: Vec<Value> = list
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|m| json!({ "author": m["author"]["username"], "content": m["content"], "timestamp": m["timestamp"] }))
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "ok": true, "summary": format!("Discord 메시지 {}건 조회됨", simplified.len()), "data": simplified }))
        }
        ("slack", "send") => {
            let text = params["text"].as_str().or_else(|| params["message"].as_str()).unwrap_or("").trim();
            if let Some(tok) = secrets::get_secret(&secret_key("slack", "botToken")) {
                let ch = params["channelId"].as_str().or_else(|| cfg["channelId"].as_str()).unwrap_or("").trim();
                let c = http_client()?;
                let r = c
                    .post("https://slack.com/api/chat.postMessage")
                    .bearer_auth(tok)
                    .json(&json!({ "channel": ch, "text": text }))
                    .send()
                    .await
                    .map_err(|e| e.to_string())?;
                let v = r.json::<Value>().await.unwrap_or_default();
                if v["ok"].as_bool() == Some(true) {
                    Ok(json!({ "ok": true, "summary": "Slack 메시지를 전송했습니다." }))
                } else {
                    Err(format!("Slack 전송 실패: {}", v["error"].as_str().unwrap_or("unknown")))
                }
            } else if let Some(wh) = secrets::get_secret(&secret_key("slack", "webhookUrl")) {
                let c = http_client()?;
                let r = c.post(wh).json(&json!({ "text": text })).send().await.map_err(|e| e.to_string())?;
                if r.status().is_success() {
                    Ok(json!({ "ok": true, "summary": "Slack 웹훅으로 메시지를 전송했습니다." }))
                } else {
                    Err(format!("Slack 웹훅 실패 ({})", r.status()))
                }
            } else {
                Err("Slack 웹훅 또는 봇 토큰이 필요합니다.".to_string())
            }
        }
        ("slack", "list_channels") => {
            let tok = secrets::get_secret(&secret_key("slack", "botToken"))
                .ok_or_else(|| "채널 목록 조회에는 Slack 봇 토큰이 필요합니다.".to_string())?;
            let c = http_client()?;
            let v = c
                .get("https://slack.com/api/conversations.list?types=public_channel,private_channel&limit=30")
                .bearer_auth(tok)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            if v["ok"].as_bool() != Some(true) {
                Err(format!("Slack 조회 실패: {}", v["error"].as_str().unwrap_or("unknown")))
            } else {
                let chs: Vec<Value> = v["channels"]
                    .as_array()
                    .map(|a| a.iter().map(|ch| json!({ "id": ch["id"], "name": ch["name"] })).collect())
                    .unwrap_or_default();
                Ok(json!({ "ok": true, "summary": format!("Slack 채널 {}개 조회됨", chs.len()), "data": chs }))
            }
        }
        ("slack", "read") => {
            let tok = secrets::get_secret(&secret_key("slack", "botToken"))
                .ok_or_else(|| "대화 읽기에는 Slack 봇 토큰이 필요합니다.".to_string())?;
            let ch = params["channelId"].as_str().or_else(|| cfg["channelId"].as_str()).unwrap_or("").trim();
            let c = http_client()?;
            let v = c
                .get(format!("https://slack.com/api/conversations.history?channel={ch}&limit=10"))
                .bearer_auth(tok)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            if v["ok"].as_bool() != Some(true) {
                Err(format!("Slack 읽기 실패: {}", v["error"].as_str().unwrap_or("unknown")))
            } else {
                let msgs: Vec<Value> = v["messages"]
                    .as_array()
                    .map(|a| a.iter().map(|m| json!({ "user": m["user"], "text": m["text"], "ts": m["ts"] })).collect())
                    .unwrap_or_default();
                Ok(json!({ "ok": true, "summary": format!("Slack 메시지 {}건 조회됨", msgs.len()), "data": msgs }))
            }
        }
        ("telegram", "send") => {
            let tok = secrets::get_secret(&secret_key("telegram", "botToken"))
                .ok_or_else(|| "Telegram 봇 토큰이 설정되지 않았습니다.".to_string())?;
            let chat_id = params["chatId"].as_str().or_else(|| cfg["chatId"].as_str()).unwrap_or("").trim();
            let text = params["text"].as_str().or_else(|| params["message"].as_str()).unwrap_or("").trim();
            let c = http_client()?;
            let v = c
                .post(format!("https://api.telegram.org/bot{tok}/sendMessage"))
                .json(&json!({ "chat_id": chat_id, "text": text }))
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            if v["ok"].as_bool() == Some(true) {
                Ok(json!({ "ok": true, "summary": "Telegram 메시지를 전송했습니다." }))
            } else {
                Err(format!("Telegram 전송 실패: {}", v["description"].as_str().unwrap_or("unknown")))
            }
        }
        ("telegram", "updates") | ("telegram", "poll") => {
            let tok = secrets::get_secret(&secret_key("telegram", "botToken"))
                .ok_or_else(|| "Telegram 봇 토큰이 설정되지 않았습니다.".to_string())?;
            let c = http_client()?;
            let v = c
                .get(format!("https://api.telegram.org/bot{tok}/getUpdates?limit=10"))
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            let msgs: Vec<Value> = v["result"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|u| json!({
                            "updateId": u["update_id"],
                            "from": u["message"]["from"]["first_name"],
                            "text": u["message"]["text"],
                        }))
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "ok": true, "summary": format!("Telegram 메시지 {}건 조회됨", msgs.len()), "data": msgs }))
        }
        ("notion", "search") => {
            let tok = secrets::get_secret(&secret_key("notion", "apiToken"))
                .ok_or_else(|| "Notion API 토큰이 설정되지 않았습니다.".to_string())?;
            let q = params["query"].as_str().unwrap_or("");
            let c = http_client()?;
            let v = c
                .post("https://api.notion.com/v1/search")
                .bearer_auth(tok)
                .header("Notion-Version", "2022-06-28")
                .json(&json!({ "query": q, "page_size": 10 }))
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            let pages: Vec<Value> = v["results"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|r| {
                            let title = r["properties"]["title"]["title"]
                                .as_array()
                                .or_else(|| r["properties"]["Name"]["title"].as_array())
                                .or_else(|| r["title"].as_array())
                                .and_then(|t| t.first())
                                .and_then(|x| x["plain_text"].as_str())
                                .unwrap_or("(제목 없음)");
                            json!({ "id": r["id"], "object": r["object"], "title": title, "url": r["url"] })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "ok": true, "summary": format!("Notion 검색 결과 {}건", pages.len()), "data": pages }))
        }
        ("notion", "read_page") => {
            let tok = secrets::get_secret(&secret_key("notion", "apiToken"))
                .ok_or_else(|| "Notion API 토큰이 설정되지 않았습니다.".to_string())?;
            let page_id = params["pageId"].as_str().unwrap_or("").trim();
            let c = http_client()?;
            let v = c
                .get(format!("https://api.notion.com/v1/blocks/{page_id}/children?page_size=40"))
                .bearer_auth(tok)
                .header("Notion-Version", "2022-06-28")
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            let mut lines = Vec::new();
            if let Some(arr) = v["results"].as_array() {
                for b in arr {
                    let bt = b["type"].as_str().unwrap_or("");
                    if let Some(rts) = b[bt]["rich_text"].as_array() {
                        let txt: String = rts
                            .iter()
                            .filter_map(|x| x["plain_text"].as_str())
                            .collect();
                        if !txt.trim().is_empty() {
                            lines.push(txt);
                        }
                    }
                }
            }
            Ok(json!({ "ok": true, "summary": format!("Notion 페이지 {}줄 읽음", lines.len()), "data": { "text": lines.join("\n") } }))
        }
        ("notion", "create_page") => {
            let tok = secrets::get_secret(&secret_key("notion", "apiToken"))
                .ok_or_else(|| "Notion API 토큰이 설정되지 않았습니다.".to_string())?;
            let db_id = params["databaseId"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| cfg["defaultDatabaseId"].as_str())
                .unwrap_or("")
                .trim();
            if db_id.is_empty() {
                return Err("Notion 데이터베이스 ID가 필요합니다.".to_string());
            }
            let title = params["title"].as_str().unwrap_or("Pokat 메모");
            let content = params["content"].as_str().unwrap_or("");
            let c = http_client()?;
            let body = json!({
                "parent": { "database_id": db_id },
                "properties": {
                    "Name": { "title": [{ "text": { "content": title } }] }
                },
                "children": if content.is_empty() { json!([]) } else { json!([{
                    "object": "block",
                    "type": "paragraph",
                    "paragraph": { "rich_text": [{ "type": "text", "text": { "content": content } }] }
                }]) }
            });
            let r = c
                .post("https://api.notion.com/v1/pages")
                .bearer_auth(tok)
                .header("Notion-Version", "2022-06-28")
                .json(&body)
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if r.status().is_success() {
                let v = r.json::<Value>().await.unwrap_or_default();
                Ok(json!({ "ok": true, "summary": format!("Notion 페이지 생성됨: {title}"), "data": { "id": v["id"], "url": v["url"] } }))
            } else {
                Err(format!("Notion 페이지 생성 실패 ({})", r.status()))
            }
        }
        ("notion", "append_text") => {
            let tok = secrets::get_secret(&secret_key("notion", "apiToken"))
                .ok_or_else(|| "Notion API 토큰이 설정되지 않았습니다.".to_string())?;
            let page_id = params["pageId"].as_str().unwrap_or("").trim();
            let content = params["content"].as_str().unwrap_or("");
            let c = http_client()?;
            let r = c
                .patch(format!("https://api.notion.com/v1/blocks/{page_id}/children"))
                .bearer_auth(tok)
                .header("Notion-Version", "2022-06-28")
                .json(&json!({
                    "children": [{
                        "object": "block",
                        "type": "paragraph",
                        "paragraph": { "rich_text": [{ "type": "text", "text": { "content": content } }] }
                    }]
                }))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if r.status().is_success() {
                Ok(json!({ "ok": true, "summary": "Notion 페이지에 내용을 추가했습니다." }))
            } else {
                Err(format!("Notion 추가 실패 ({})", r.status()))
            }
        }
        ("github", "notifications") | ("github", "poll") => {
            let tok = secrets::get_secret(&secret_key("github", "token"))
                .ok_or_else(|| "GitHub 토큰이 설정되지 않았습니다.".to_string())?;
            let c = http_client()?;
            let v = c
                .get("https://api.github.com/notifications?per_page=10")
                .bearer_auth(tok)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            let items: Vec<Value> = v
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|n| json!({
                            "id": n["id"],
                            "repo": n["repository"]["full_name"],
                            "title": n["subject"]["title"],
                            "reason": n["reason"],
                            "updatedAt": n["updated_at"],
                        }))
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "ok": true, "summary": format!("GitHub 알림 {}건 조회됨", items.len()), "data": items }))
        }
        ("github", "list_issues") => {
            let tok = secrets::get_secret(&secret_key("github", "token"))
                .ok_or_else(|| "GitHub 토큰이 설정되지 않았습니다.".to_string())?;
            let repo = params["repo"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| cfg["defaultRepo"].as_str())
                .unwrap_or("")
                .trim();
            if repo.is_empty() {
                return Err("owner/repo 형식으로 저장소를 지정하세요.".to_string());
            }
            let c = http_client()?;
            let v = c
                .get(format!("https://api.github.com/repos/{repo}/issues?state=open&per_page=10"))
                .bearer_auth(tok)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            let items: Vec<Value> = v
                .as_array()
                .map(|a| a.iter().map(|i| json!({ "number": i["number"], "title": i["title"], "url": i["html_url"] })).collect())
                .unwrap_or_default();
            Ok(json!({ "ok": true, "summary": format!("{repo} 열린 이슈 {}건", items.len()), "data": items }))
        }
        ("github", "create_issue") => {
            let tok = secrets::get_secret(&secret_key("github", "token"))
                .ok_or_else(|| "GitHub 토큰이 설정되지 않았습니다.".to_string())?;
            let repo = params["repo"].as_str().or_else(|| cfg["defaultRepo"].as_str()).unwrap_or("").trim();
            let title = params["title"].as_str().unwrap_or("");
            let body = params["body"].as_str().unwrap_or("");
            let c = http_client()?;
            let r = c
                .post(format!("https://api.github.com/repos/{repo}/issues"))
                .bearer_auth(tok)
                .json(&json!({ "title": title, "body": body }))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if r.status().is_success() {
                let v = r.json::<Value>().await.unwrap_or_default();
                Ok(json!({ "ok": true, "summary": format!("이슈 생성됨: #{}", v["number"].as_u64().unwrap_or(0)), "data": { "url": v["html_url"] } }))
            } else {
                Err(format!("GitHub 이슈 생성 실패 ({})", r.status()))
            }
        }
        ("github", "comment_issue") => {
            let tok = secrets::get_secret(&secret_key("github", "token"))
                .ok_or_else(|| "GitHub 토큰이 설정되지 않았습니다.".to_string())?;
            let repo = params["repo"].as_str().or_else(|| cfg["defaultRepo"].as_str()).unwrap_or("").trim();
            let number = params["number"].as_u64().unwrap_or(0);
            let body = params["body"].as_str().unwrap_or("");
            let c = http_client()?;
            let r = c
                .post(format!("https://api.github.com/repos/{repo}/issues/{number}/comments"))
                .bearer_auth(tok)
                .json(&json!({ "body": body }))
                .send()
                .await
                .map_err(|e| e.to_string())?;
            if r.status().is_success() {
                Ok(json!({ "ok": true, "summary": format!("{repo}#{number} 댓글 등록됨") }))
            } else {
                Err(format!("GitHub 댓글 등록 실패 ({})", r.status()))
            }
        }
        ("todoist", "list") => {
            let tok = secrets::get_secret(&secret_key("todoist", "apiToken"))
                .ok_or_else(|| "Todoist API 토큰이 설정되지 않았습니다.".to_string())?;
            let proj = params["projectId"].as_str().or_else(|| cfg["projectId"].as_str()).unwrap_or("").trim();
            let url = if proj.is_empty() {
                "https://api.todoist.com/rest/v2/tasks".to_string()
            } else {
                format!("https://api.todoist.com/rest/v2/tasks?project_id={proj}")
            };
            let c = http_client()?;
            let v = c.get(url).bearer_auth(tok).send().await.map_err(|e| e.to_string())?.json::<Value>().await.map_err(|e| e.to_string())?;
            let items: Vec<Value> = v
                .as_array()
                .map(|a| a.iter().take(20).map(|t| json!({ "id": t["id"], "content": t["content"], "due": t["due"]["string"] })).collect())
                .unwrap_or_default();
            Ok(json!({ "ok": true, "summary": format!("Todoist 할 일 {}건 조회됨", items.len()), "data": items }))
        }
        ("todoist", "add") => {
            let tok = secrets::get_secret(&secret_key("todoist", "apiToken"))
                .ok_or_else(|| "Todoist API 토큰이 설정되지 않았습니다.".to_string())?;
            let content = params["content"].as_str().or_else(|| params["title"].as_str()).unwrap_or("").trim();
            let mut body = json!({ "content": content });
            if let Some(due) = params["dueString"].as_str().filter(|s| !s.trim().is_empty()) {
                body["due_string"] = json!(due.trim());
            }
            let proj = params["projectId"].as_str().or_else(|| cfg["projectId"].as_str()).unwrap_or("").trim();
            if !proj.is_empty() {
                body["project_id"] = json!(proj);
            }
            let c = http_client()?;
            let r = c.post("https://api.todoist.com/rest/v2/tasks").bearer_auth(tok).json(&body).send().await.map_err(|e| e.to_string())?;
            if r.status().is_success() {
                Ok(json!({ "ok": true, "summary": format!("Todoist 할 일 추가됨: {content}") }))
            } else {
                Err(format!("Todoist 추가 실패 ({})", r.status()))
            }
        }
        ("todoist", "complete") => {
            let tok = secrets::get_secret(&secret_key("todoist", "apiToken"))
                .ok_or_else(|| "Todoist API 토큰이 설정되지 않았습니다.".to_string())?;
            let task_id = params["taskId"].as_str().unwrap_or("").trim();
            let c = http_client()?;
            let r = c.post(format!("https://api.todoist.com/rest/v2/tasks/{task_id}/close")).bearer_auth(tok).send().await.map_err(|e| e.to_string())?;
            if r.status().is_success() {
                Ok(json!({ "ok": true, "summary": "Todoist 할 일을 완료 처리했습니다." }))
            } else {
                Err(format!("Todoist 완료 실패 ({})", r.status()))
            }
        }
        ("webhook", "list") => {
            let eps = cfg["endpoints"].as_array().cloned().unwrap_or_default();
            Ok(json!({ "ok": true, "summary": format!("웹훅 엔드포인트 {}개", eps.len()), "data": eps }))
        }
        ("webhook", "call") => {
            let name = params["name"].as_str().unwrap_or("").trim().to_lowercase();
            let eps = cfg["endpoints"].as_array().cloned().unwrap_or_default();
            let ep = eps
                .iter()
                .find(|e| e["name"].as_str().map(|s| s.to_lowercase() == name).unwrap_or(false))
                .or_else(|| eps.first());
            let Some(ep) = ep else {
                return Err("등록된 웹훅 엔드포인트가 없습니다.".to_string());
            };
            let url = ep["url"].as_str().unwrap_or("").trim();
            if !url.starts_with("https://") && !url.starts_with("http://") {
                return Err("유효하지 않은 웹훅 URL입니다.".to_string());
            }
            let c = http_client()?;
            let mut req = c.post(url).json(&params.get("payload").cloned().unwrap_or_else(|| json!({})));
            if let Some(ah) = secrets::get_secret(&secret_key("webhook", "authHeader")) {
                if !ah.trim().is_empty() {
                    req = req.header("Authorization", ah.trim());
                }
            }
            let r = req.send().await.map_err(|e| e.to_string())?;
            if r.status().is_success() {
                Ok(json!({ "ok": true, "summary": format!("웹훅 호출 완료: {} ({})", ep["name"].as_str().unwrap_or("webhook"), r.status()) }))
            } else {
                Err(format!("웹훅 응답 오류 ({})", r.status()))
            }
        }
        _ => Err(format!("지원하지 않는 플러그인 동작입니다: {plugin_id}.{action}")),
    }
}

fn dispatch_rule_matches(
    app: &AppHandle,
    source: &str,
    sender: &str,
    title: &str,
    detail: &str,
) {
    let settings = storage::load_settings();
    let in_game = power::should_defer_ai_now(&settings);
    let rules = storage::load_automation_rules()
        .as_array()
        .cloned()
        .unwrap_or_default();
    let hay = format!("{title} {detail}");
    let matched = match_automation_rules(&rules, source, sender, &hay);
    if matched.is_empty() {
        return;
    }
    let now_ms = chrono::Utc::now().timestamp_millis();
    for rule in matched {
        let rid = rule["id"].as_str().unwrap_or("").to_string();
        let rname = rule["name"].as_str().unwrap_or("자동화 규칙").to_string();
        let prompt = rule["actionPrompt"].as_str().unwrap_or("").to_string();
        if in_game {
            power::push_deferred_event(source, &rname, &format!("{title}: {detail}"), Some(prompt));
            continue;
        }
        let mut updated_rule = rule.clone();
        if let Some(obj) = updated_rule.as_object_mut() {
            obj.insert("lastTriggeredAt".to_string(), json!(now_ms));
            let c = obj.get("runCount").and_then(|v| v.as_u64()).unwrap_or(0) + 1;
            obj.insert("runCount".to_string(), json!(c));
        }
        if let Ok(next_rules) = storage::upsert_automation_rule_entry(updated_rule) {
            let _ = app.emit("pokat:automation-rules-updated", next_rules);
        }
        let _ = app.emit(
            "pokat:automation-trigger",
            json!({
                "ruleId": rid,
                "ruleName": rname,
                "triggerSource": source,
                "eventTitle": title,
                "eventDetail": detail,
                "actionPrompt": prompt,
            }),
        );
    }
}

async fn poll_single_plugin(app: &AppHandle, meta: &PluginMeta, is_catchup: bool) -> (usize, Vec<String>) {
    let state = storage::load_plugins_state();
    let (enabled, cfg, _, _, _) = get_plugin_record(&state, meta);
    if !enabled || !plugin_configured(meta.id, &cfg) {
        return (0, Vec::new());
    }
    let settings = storage::load_settings();
    let in_game = power::should_defer_ai_now(&settings);
    let notif_mode = settings["notificationMode"].as_str().unwrap_or("background");
    let mut findings = Vec::new();
    let mut event_count = 0usize;

    match meta.id {
        "outlook" => {
            if let Ok((mtok, _)) = oauth::get_valid_access_token("outlook", Some("microsoft")).await {
                if let Ok(mails) = google_api::ms_list_messages(&mtok, 10, true, None).await {
                    let seen_uids: HashSet<String> = state["outlook"]["cursor"]["seenUids"]
                        .as_array()
                        .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                        .unwrap_or_default();
                    let mut next_seen = seen_uids.clone();
                    let first_seed = seen_uids.is_empty() && !is_catchup;
                    for m in mails {
                        if seen_uids.contains(&m.uid) { continue; }
                        next_seen.insert(m.uid.clone());
                        if first_seed { continue; }
                        event_count += 1;
                        let line = format!("Outlook 새 메일: {} ({})", m.subject, m.from);
                        findings.push(line.clone());
                        if in_game {
                            power::push_deferred_event("outlook", &m.subject, &m.from, None);
                        } else {
                            let _ = storage::append_activity_item("turn", "Outlook 새 메일", &line, "info", false, None)
                                .map(|u| { let _ = app.emit("pokat:activity-updated", u); });
                            if notif_mode != "never" {
                                let _ = win32::send_notification("Pokat Outlook 메일", &line);
                            }
                            dispatch_rule_matches(app, "email", &m.from, &m.subject, &m.date);
                        }
                    }
                    let mut uid_vec: Vec<String> = next_seen.into_iter().collect();
                    uid_vec.sort();
                    if uid_vec.len() > 200 { uid_vec = uid_vec[uid_vec.len() - 200..].to_vec(); }
                    update_plugin_sync_meta("outlook", Some("동기화 완료"), None, Some(json!({ "seenUids": uid_vec })));
                }
            }
        }
        "imap_mail" => {
            if let Ok(mcfg) = build_mail_config_for("imap_mail", &cfg) {
                let vip: Vec<String> = cfg["vipSenders"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let seen_uids: HashSet<String> = state["imap_mail"]["cursor"]["seenUids"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                if let Ok(mails) = mail_proto::imap_fetch_recent(&mcfg, 10, true, None).await {
                    let mut next_seen = seen_uids.clone();
                    let first_seed = seen_uids.is_empty() && !is_catchup;
                    for m in mails {
                        if seen_uids.contains(&m.uid) { continue; }
                        next_seen.insert(m.uid.clone());
                        if first_seed { continue; }
                        if mail_proto::is_automated_noreply_mail(&m.from, &m.subject, &vip) { continue; }
                        event_count += 1;
                        let line = format!("새 메일: {} ({})", m.subject, m.from);
                        findings.push(line.clone());
                        if in_game {
                            power::push_deferred_event("email", &m.subject, &m.from, None);
                        } else {
                            let _ = storage::append_activity_item("turn", "새 메일 도착", &line, "info", false, None)
                                .map(|u| { let _ = app.emit("pokat:activity-updated", u); });
                            if notif_mode != "never" {
                                let _ = win32::send_notification("Pokat 새 메일", &line);
                            }
                            dispatch_rule_matches(app, "email", &m.from, &m.subject, &m.date);
                        }
                    }
                    let mut uid_vec: Vec<String> = next_seen.into_iter().collect();
                    uid_vec.sort();
                    if uid_vec.len() > 200 { uid_vec = uid_vec[uid_vec.len() - 200..].to_vec(); }
                    update_plugin_sync_meta("imap_mail", Some("동기화 완료"), None, Some(json!({ "seenUids": uid_vec })));
                }
            }
        }
        "email" => {
            let unread_mails = if let Ok((gtok, _)) = oauth::get_valid_access_token("email", Some("google")).await {
                google_api::gmail_list_messages(&gtok, 10, true, None).await.ok()
            } else if let Ok((mtok, _)) = oauth::get_valid_access_token("email", Some("microsoft")).await {
                google_api::ms_list_messages(&mtok, 10, true, None).await.ok()
            } else if let Ok(mcfg) = build_mail_config(&cfg) {
                mail_proto::imap_fetch_recent(&mcfg, 10, true, None).await.ok()
            } else {
                None
            };
            if let Some(mails) = unread_mails {
                let vip: Vec<String> = cfg["vipSenders"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let seen_uids: HashSet<String> = state["email"]["cursor"]["seenUids"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                let mut next_seen = seen_uids.clone();
                let first_seed = seen_uids.is_empty() && !is_catchup;
                for m in mails {
                    if seen_uids.contains(&m.uid) {
                        continue;
                    }
                    next_seen.insert(m.uid.clone());
                    if first_seed {
                        continue;
                    }
                    if mail_proto::is_automated_noreply_mail(&m.from, &m.subject, &vip) {
                        continue;
                    }
                    event_count += 1;
                    let line = format!("새 메일: {} ({})", m.subject, m.from);
                    findings.push(line.clone());
                    if in_game {
                        power::push_deferred_event("email", &m.subject, &m.from, None);
                    } else {
                        let _ = storage::append_activity_item("turn", "새 메일 도착", &line, "info", false, None)
                            .map(|u| { let _ = app.emit("pokat:activity-updated", u); });
                        if notif_mode != "never" {
                            let _ = win32::send_notification("Pokat 새 메일", &line);
                        }
                        dispatch_rule_matches(app, "email", &m.from, &m.subject, &m.date);
                    }
                }
                let mut uid_vec: Vec<String> = next_seen.into_iter().collect();
                uid_vec.sort();
                if uid_vec.len() > 200 {
                    uid_vec = uid_vec[uid_vec.len() - 200..].to_vec();
                }
                update_plugin_sync_meta("email", Some("동기화 완료"), None, Some(json!({ "seenUids": uid_vec })));
            }
        }
        "calendar" => {
            if let Ok(evs) = fetch_calendar_combined(&cfg, 2).await {
                let remind_min = cfg["remindMinutes"].as_i64().unwrap_or(15).clamp(1, 120);
                let now = Local::now();
                let mut reminded: HashSet<String> = state["calendar"]["cursor"]["reminded"]
                    .as_array()
                    .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                    .unwrap_or_default();
                for ev in evs {
                    let eid = ev["id"].as_str().unwrap_or("").to_string();
                    let title = ev["title"].as_str().unwrap_or("일정").to_string();
                    let start_iso = ev["startIso"].as_str().unwrap_or("");
                    if ev["allDay"].as_bool() == Some(true) || eid.is_empty() || reminded.contains(&eid) {
                        continue;
                    }
                    let parsed = DateTime::parse_from_rfc3339(start_iso)
                        .map(|dt| dt.with_timezone(&Local))
                        .ok()
                        .or_else(|| {
                            NaiveDateTime::parse_from_str(start_iso, "%Y-%m-%dT%H:%M")
                                .ok()
                                .and_then(|ndt| Local.from_local_datetime(&ndt).single())
                        })
                        .or_else(|| {
                            NaiveDate::parse_from_str(start_iso, "%Y-%m-%d")
                                .ok()
                                .and_then(|d| Local.from_local_datetime(&d.and_time(NaiveTime::from_hms_opt(9, 0, 0)?)).single())
                        });
                    if let Some(dt) = parsed {
                        let diff_min = (dt.timestamp() - now.timestamp()) / 60;
                        if diff_min >= 0 && diff_min <= remind_min {
                            reminded.insert(eid);
                            event_count += 1;
                            let line = format!("일정 임박 ({diff_min}분 뒤): {title}");
                            findings.push(line.clone());
                            if in_game {
                                power::push_deferred_event("calendar", &title, &format!("{diff_min}분 뒤 시작"), None);
                            } else {
                                let _ = storage::append_activity_item("reminder", "다가오는 일정", &line, "info", false, None)
                                    .map(|u| { let _ = app.emit("pokat:activity-updated", u); });
                                if notif_mode != "never" {
                                    let _ = win32::send_notification("Pokat 일정 알림", &line);
                                }
                                dispatch_rule_matches(app, "calendar", "", &title, &line);
                            }
                        }
                    }
                }
                let rem_vec: Vec<String> = reminded.into_iter().take(200).collect();
                update_plugin_sync_meta("calendar", Some("동기화 완료"), None, Some(json!({ "reminded": rem_vec })));
            }
        }
        "rss" => {
            let urls: Vec<String> = cfg["feedUrls"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).filter(|s| !s.trim().is_empty()).collect())
                .unwrap_or_default();
            let seen: HashSet<String> = state["rss"]["cursor"]["seenUrls"]
                .as_array()
                .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                .unwrap_or_default();
            let first_seed = seen.is_empty() && !is_catchup;
            let mut next_seen = seen.clone();
            for u in urls.iter().take(5) {
                if let Ok(items) = fetch_rss_feed(u, 5).await {
                    for it in items {
                        let key = it["url"].as_str().filter(|s| !s.is_empty()).or_else(|| it["title"].as_str()).unwrap_or("").to_string();
                        if key.is_empty() || seen.contains(&key) {
                            continue;
                        }
                        next_seen.insert(key.clone());
                        if first_seed {
                            continue;
                        }
                        let title = it["title"].as_str().unwrap_or("새 글");
                        event_count += 1;
                        let line = format!("새 피드: {title}");
                        findings.push(line.clone());
                        if in_game {
                            power::push_deferred_event("rss", title, u, None);
                        } else {
                            dispatch_rule_matches(app, "rss", u, title, &key);
                        }
                    }
                }
            }
            let seen_vec: Vec<String> = next_seen.into_iter().take(250).collect();
            update_plugin_sync_meta("rss", Some("동기화 완료"), None, Some(json!({ "seenUrls": seen_vec })));
        }
        "github" => {
            if let Some(tok) = secrets::get_secret(&secret_key("github", "token")) {
                if let Ok(c) = http_client() {
                    if let Ok(r) = c.get("https://api.github.com/notifications?per_page=10").bearer_auth(tok).send().await {
                        if let Ok(arr) = r.json::<Value>().await {
                            let seen: HashSet<String> = state["github"]["cursor"]["seenIds"]
                                .as_array()
                                .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
                                .unwrap_or_default();
                            let first_seed = seen.is_empty() && !is_catchup;
                            let mut next_seen = seen.clone();
                            for n in arr.as_array().into_iter().flatten() {
                                let nid = n["id"].as_str().unwrap_or("").to_string();
                                if nid.is_empty() || seen.contains(&nid) {
                                    continue;
                                }
                                next_seen.insert(nid);
                                if first_seed {
                                    continue;
                                }
                                let title = n["subject"]["title"].as_str().unwrap_or("GitHub 알림");
                                let repo = n["repository"]["full_name"].as_str().unwrap_or("");
                                event_count += 1;
                                let line = format!("GitHub ({repo}): {title}");
                                findings.push(line.clone());
                                if in_game {
                                    power::push_deferred_event("github", title, repo, None);
                                } else {
                                    dispatch_rule_matches(app, "github", repo, title, &line);
                                }
                            }
                            let ids: Vec<String> = next_seen.into_iter().take(200).collect();
                            update_plugin_sync_meta("github", Some("동기화 완료"), None, Some(json!({ "seenIds": ids })));
                        }
                    }
                }
            }
        }
        "telegram" => {
            if let Some(tok) = secrets::get_secret(&secret_key("telegram", "botToken")) {
                let offset = state["telegram"]["cursor"]["offset"].as_i64().unwrap_or(0);
                let url = if offset > 0 {
                    format!("https://api.telegram.org/bot{tok}/getUpdates?offset={}&limit=10", offset + 1)
                } else {
                    format!("https://api.telegram.org/bot{tok}/getUpdates?limit=5")
                };
                if let Ok(c) = http_client() {
                    if let Ok(r) = c.get(url).send().await {
                        if let Ok(v) = r.json::<Value>().await {
                            let mut max_off = offset;
                            for u in v["result"].as_array().into_iter().flatten() {
                                let uid = u["update_id"].as_i64().unwrap_or(0);
                                if uid > max_off {
                                    max_off = uid;
                                }
                                if offset == 0 && !is_catchup {
                                    continue;
                                }
                                let txt = u["message"]["text"].as_str().unwrap_or("");
                                let from = u["message"]["from"]["first_name"].as_str().unwrap_or("Telegram");
                                if txt.is_empty() {
                                    continue;
                                }
                                event_count += 1;
                                let line = format!("Telegram ({from}): {txt}");
                                findings.push(line.clone());
                                if in_game {
                                    power::push_deferred_event("telegram", from, txt, None);
                                } else {
                                    dispatch_rule_matches(app, "telegram", from, txt, &line);
                                }
                            }
                            update_plugin_sync_meta("telegram", Some("동기화 완료"), None, Some(json!({ "offset": max_off })));
                        }
                    }
                }
            }
        }
        _ => {}
    }

    (event_count, findings)
}

pub async fn sync_plugins_now(app: &AppHandle, plugin_id: Option<&str>) -> Value {
    let mut total_events = 0usize;
    let mut all_findings = Vec::new();
    for meta in PLUGIN_CATALOG {
        if let Some(target) = plugin_id {
            if meta.id != target {
                continue;
            }
        }
        if !meta.supports_polling {
            continue;
        }
        let (cnt, f) = poll_single_plugin(app, meta, false).await;
        total_events += cnt;
        all_findings.extend(f);
    }
    let _ = app.emit("pokat:plugins-updated", list_plugins_with_status());
    let summary = if total_events == 0 {
        "새 항목이 없습니다.".to_string()
    } else {
        format!("새 항목 {total_events}건을 확인했습니다.")
    };
    json!({ "ok": true, "summary": summary, "events": total_events, "findings": all_findings })
}

pub async fn run_catchup_sweep(app: &AppHandle, since_ms: i64) -> Value {
    let mut all_findings = Vec::new();
    for meta in PLUGIN_CATALOG {
        if !meta.supports_polling {
            continue;
        }
        let (_, f) = poll_single_plugin(app, meta, true).await;
        all_findings.extend(f);
    }
    let hours_away = ((chrono::Utc::now().timestamp_millis() - since_ms).max(0)) / 3_600_000;
    let label = if hours_away >= 1 {
        format!("약 {hours_away}시간 동안 놓친 항목")
    } else {
        "잠시 자리를 비운 동안 도착한 항목".to_string()
    };
    if !all_findings.is_empty() {
        let summary = format!("{label} {}건", all_findings.len());
        let message = format!(
            "{summary}\n\n{}",
            all_findings
                .iter()
                .take(8)
                .map(|f| format!("- {f}"))
                .collect::<Vec<_>>()
                .join("\n")
        );
        let _ = storage::append_activity_item("briefing", "복귀 요약 브리핑", &summary, "info", false, None)
            .map(|u| { let _ = app.emit("pokat:activity-updated", u); });
        let _ = app.emit(
            "pokat:proactive-event",
            json!({
                "kind": "catchup",
                "title": "복귀 요약 브리핑",
                "message": message,
                "findings": all_findings,
                "severity": "info",
                "createdAt": chrono::Utc::now().timestamp_millis(),
            }),
        );
    }
    let _ = app.emit("pokat:plugins-updated", list_plugins_with_status());
    json!({ "ok": true, "events": all_findings.len(), "findings": all_findings })
}

pub fn spawn_plugin_poller(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(60));
        let mut tick: u64 = 0;
        loop {
            interval.tick().await;
            tick += 1;
            let settings = storage::load_settings();
            if settings["dotPaused"].as_bool() == Some(true) {
                continue;
            }
            let state = storage::load_plugins_state();
            let mut changed = false;
            for meta in PLUGIN_CATALOG {
                if !meta.supports_polling {
                    continue;
                }
                let (enabled, cfg, _, _, _) = get_plugin_record(&state, meta);
                if !enabled || !plugin_configured(meta.id, &cfg) {
                    continue;
                }
                let every_min = cfg["pollMinutes"]
                    .as_u64()
                    .unwrap_or(match meta.id {
                        "telegram" => 2,
                        "email" => 5,
                        "calendar" => 5,
                        "github" => 15,
                        _ => 30,
                    })
                    .max(1);
                if tick % every_min == 0 {
                    let _ = poll_single_plugin(&app, meta, false).await;
                    changed = true;
                }
            }
            if changed {
                let _ = app.emit("pokat:plugins-updated", list_plugins_with_status());
            }
        }
    });
}

// ============================================================
// SMART CONNECT, LOCAL AUTO-DISCOVERY & AUTO-PICK HELPERS
// ============================================================

pub fn parse_obsidian_vaults_json(raw: &str) -> Vec<(String, String)> {
    let Ok(v) = serde_json::from_str::<Value>(raw) else {
        return Vec::new();
    };
    let Some(vaults) = v.get("vaults").and_then(|x| x.as_object()) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (_id, entry) in vaults {
        let Some(p) = entry.get("path").and_then(|x| x.as_str()).map(str::trim) else {
            continue;
        };
        if p.is_empty() {
            continue;
        }
        let name = Path::new(p)
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("Obsidian 볼트")
            .to_string();
        out.push((name, p.to_string()));
    }
    out
}

pub fn extract_feed_url_from_html(base_url: &str, html: &str) -> Option<String> {
    let lower_base = base_url.to_lowercase();
    if lower_base.contains("youtube.com") || lower_base.contains("youtu.be") {
        let re_yt = Regex::new(r#""channelId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})""#).ok()?;
        if let Some(caps) = re_yt.captures(html) {
            return Some(format!(
                "https://www.youtube.com/feeds/videos.xml?channel_id={}",
                &caps[1]
            ));
        }
        let re_yt_meta =
            Regex::new(r#"<meta[^>]+itemprop=["']channelId["'][^>]+content=["'](UC[A-Za-z0-9_-]{20,})["']"#)
                .ok()?;
        if let Some(caps) = re_yt_meta.captures(html) {
            return Some(format!(
                "https://www.youtube.com/feeds/videos.xml?channel_id={}",
                &caps[1]
            ));
        }
    }
    let re_link = Regex::new(r"(?is)<link\b([^>]+)>").ok()?;
    let re_type = Regex::new(r#"(?i)type\s*=\s*["']application/(?:rss|atom)\+xml["']"#).ok()?;
    let re_href = Regex::new(r#"(?i)href\s*=\s*["']([^"']+)["']"#).ok()?;
    let base = url::Url::parse(base_url).ok();
    for caps in re_link.captures_iter(html) {
        let attrs = &caps[1];
        if !re_type.is_match(attrs) {
            continue;
        }
        if let Some(hc) = re_href.captures(attrs) {
            let href = hc[1].trim().replace("&amp;", "&");
            if href.starts_with("http://") || href.starts_with("https://") {
                return Some(href);
            }
            if let Some(ref b) = base {
                if let Ok(joined) = b.join(&href) {
                    return Some(joined.to_string());
                }
            }
        }
    }
    None
}

pub async fn resolve_rss_feed_url(raw_url: &str) -> String {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let low = trimmed.to_lowercase();
    if low.ends_with(".xml")
        || low.ends_with(".rss")
        || low.ends_with(".atom")
        || low.contains("/feeds/videos.xml")
        || low.contains("/rss")
        || low.contains("/feed")
    {
        return trimmed.to_string();
    }
    if let Ok(re_ch) = Regex::new(r"youtube\.com/channel/(UC[A-Za-z0-9_-]{20,})") {
        if let Some(caps) = re_ch.captures(trimmed) {
            return format!(
                "https://www.youtube.com/feeds/videos.xml?channel_id={}",
                &caps[1]
            );
        }
    }
    if let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(8))
        .user_agent("Pokat/1.8.0")
        .build()
    {
        if let Ok(res) = client.get(trimmed).send().await {
            if let Ok(html) = res.text().await {
                if let Some(found) = extract_feed_url_from_html(trimmed, &html) {
                    return found;
                }
            }
        }
    }
    trimmed.to_string()
}

pub fn classify_quick_connect_input(raw: &str) -> Result<(String, String, String, bool), String> {
    let val = raw.trim();
    if val.is_empty() {
        return Err("연결할 토큰, 웹훅, 폴더 경로 또는 주소를 입력하세요.".to_string());
    }
    let low = val.to_lowercase();

    if low.starts_with("https://discord.com/api/webhooks/")
        || low.starts_with("https://discordapp.com/api/webhooks/")
        || low.starts_with("https://ptb.discord.com/api/webhooks/")
        || low.starts_with("https://canary.discord.com/api/webhooks/")
    {
        return Ok(("discord".to_string(), "webhookUrl".to_string(), val.to_string(), true));
    }
    if low.starts_with("https://hooks.slack.com/services/") {
        return Ok(("slack".to_string(), "webhookUrl".to_string(), val.to_string(), true));
    }
    if val.starts_with("xoxb-") || val.starts_with("xoxp-") {
        return Ok(("slack".to_string(), "botToken".to_string(), val.to_string(), true));
    }
    if (val.starts_with("ntn_") || val.starts_with("secret_")) && val.len() >= 20 {
        return Ok(("notion".to_string(), "apiToken".to_string(), val.to_string(), true));
    }
    if val.starts_with("ghp_") || val.starts_with("github_pat_") || val.starts_with("gho_") {
        return Ok(("github".to_string(), "token".to_string(), val.to_string(), true));
    }
    if let Ok(re_tg) = Regex::new(r"^\d{6,14}:[A-Za-z0-9_-]{25,}$") {
        if re_tg.is_match(val) {
            return Ok(("telegram".to_string(), "botToken".to_string(), val.to_string(), true));
        }
    }
    if (low.starts_with("http://") || low.starts_with("https://"))
        && (low.contains(".ics") || low.contains("/calendar/ical/"))
    {
        return Ok(("calendar".to_string(), "icsUrl".to_string(), val.to_string(), false));
    }
    let as_path = Path::new(val);
    if as_path.is_dir() && as_path.join(".obsidian").exists() {
        return Ok(("obsidian".to_string(), "vaultPath".to_string(), val.to_string(), false));
    }
    if low.starts_with("http://") || low.starts_with("https://") {
        return Ok(("rss".to_string(), "feedUrl".to_string(), val.to_string(), false));
    }

    Err("입력한 값을 자동으로 인식하지 못했습니다. 웹훅 URL, 토큰(GitHub/Notion/Slack/Telegram), ICS 주소, Obsidian 볼트 폴더, 블로그/유튜브 URL을 붙여넣어 주세요.".to_string())
}

fn read_gh_cli_token() -> Option<String> {
    let mut cmd = Command::new("gh");
    cmd.args(["auth", "token"]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let tok = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if tok.is_empty() {
        None
    } else {
        Some(tok)
    }
}

fn read_gh_cli_login() -> Option<String> {
    let mut cmd = Command::new("gh");
    cmd.args(["api", "user", "--jq", ".login"]);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let login = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if login.is_empty() {
        None
    } else {
        Some(login)
    }
}

pub fn discover_local_plugins() -> Vec<Value> {
    let state = storage::load_plugins_state();
    let mut out = Vec::new();

    // 1) Obsidian local vaults from %APPDATA%\obsidian\obsidian.json
    let existing_vault = state["obsidian"]["config"]["vaultPath"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    if let Some(cfg_dir) = dirs::config_dir() {
        let obs_json = cfg_dir.join("obsidian").join("obsidian.json");
        if let Ok(raw) = fs::read_to_string(&obs_json) {
            for (name, vp) in parse_obsidian_vaults_json(&raw) {
                let p = Path::new(&vp);
                if p.exists() && p.is_dir() && vp.to_lowercase() != existing_vault {
                    out.push(json!({
                        "id": "obsidian",
                        "key": format!("obsidian:{vp}"),
                        "label": format!("Obsidian ({name})"),
                        "detail": vp,
                        "payload": {
                            "vaultPath": vp,
                            "dailyNoteFolder": "Daily"
                        }
                    }));
                }
            }
        }
    }

    // 2) Signed-in GitHub CLI account (never exposes raw token to frontend)
    if !secrets::has_secret(&secret_key("github", "token")) {
        if read_gh_cli_token().is_some() {
            let login = read_gh_cli_login().unwrap_or_else(|| "계정 감지됨".to_string());
            let label = if login == "계정 감지됨" {
                "GitHub CLI".to_string()
            } else {
                format!("GitHub (@{login})")
            };
            out.push(json!({
                "id": "github",
                "key": "github:gh_cli",
                "label": label,
                "detail": "설치된 GitHub CLI 계정 바로 연결",
                "payload": { "importGhCli": true }
            }));
        }
    }

    out
}

pub async fn fetch_plugin_options(plugin_id: &str) -> Result<Value, String> {
    let id = plugin_id.trim().to_lowercase();
    match id.as_str() {
        "telegram" => {
            let tok = secrets::get_secret(&secret_key("telegram", "botToken"))
                .ok_or_else(|| "Telegram 봇 토큰을 먼저 입력하세요.".to_string())?;
            let c = http_client()?;
            let me = c
                .get(format!("https://api.telegram.org/bot{tok}/getMe"))
                .send()
                .await
                .map_err(|e| format!("Telegram 연결 실패: {e}"))?
                .json::<Value>()
                .await
                .map_err(|e| format!("Telegram 응답 파싱 실패: {e}"))?;
            if me["ok"].as_bool() != Some(true) {
                return Err("Telegram 봇 토큰이 유효하지 않습니다.".to_string());
            }
            let bot_username = me["result"]["username"].as_str().unwrap_or("").to_string();
            let bot_url = if bot_username.is_empty() {
                String::new()
            } else {
                format!("https://t.me/{bot_username}")
            };
            let upd = c
                .get(format!("https://api.telegram.org/bot{tok}/getUpdates?limit=20"))
                .send()
                .await
                .map_err(|e| format!("Telegram 대화 조회 실패: {e}"))?
                .json::<Value>()
                .await
                .unwrap_or_default();
            let mut seen = HashSet::new();
            let mut items = Vec::new();
            for u in upd["result"].as_array().into_iter().flatten().rev() {
                let chat = &u["message"]["chat"];
                if let Some(cid) = chat["id"].as_i64() {
                    let cid_str = cid.to_string();
                    if seen.insert(cid_str.clone()) {
                        let name = chat["title"]
                            .as_str()
                            .or_else(|| chat["first_name"].as_str())
                            .or_else(|| chat["username"].as_str())
                            .unwrap_or("대화방");
                        items.push(json!({ "id": cid_str, "label": format!("{name} ({cid})") }));
                    }
                }
            }
            Ok(json!({
                "items": items,
                "botUsername": bot_username,
                "botUrl": bot_url,
            }))
        }
        "slack" => {
            let tok = secrets::get_secret(&secret_key("slack", "botToken"))
                .ok_or_else(|| "채널 목록을 불러오려면 Slack 봇 토큰(xoxb-)이 필요합니다.".to_string())?;
            let c = http_client()?;
            let v = c
                .get("https://slack.com/api/conversations.list?types=public_channel,private_channel&limit=50")
                .bearer_auth(tok)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            if v["ok"].as_bool() != Some(true) {
                return Err(format!("Slack 조회 실패: {}", v["error"].as_str().unwrap_or("unknown")));
            }
            let items: Vec<Value> = v["channels"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|ch| {
                            json!({
                                "id": ch["id"].as_str().unwrap_or(""),
                                "label": format!("#{}", ch["name"].as_str().unwrap_or("channel")),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "items": items }))
        }
        "notion" => {
            let tok = secrets::get_secret(&secret_key("notion", "apiToken"))
                .ok_or_else(|| "Notion 토큰을 먼저 입력하세요.".to_string())?;
            let c = http_client()?;
            let v = c
                .post("https://api.notion.com/v1/search")
                .bearer_auth(tok)
                .header("Notion-Version", "2022-06-28")
                .json(&json!({
                    "filter": { "property": "object", "value": "database" },
                    "page_size": 25
                }))
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            let items: Vec<Value> = v["results"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|r| {
                            let title = r["title"]
                                .as_array()
                                .and_then(|t| t.first())
                                .and_then(|x| x["plain_text"].as_str())
                                .unwrap_or("(이름 없음)");
                            json!({ "id": r["id"].as_str().unwrap_or(""), "label": title })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "items": items }))
        }
        "todoist" => {
            let tok = secrets::get_secret(&secret_key("todoist", "apiToken"))
                .ok_or_else(|| "Todoist API 토큰을 먼저 입력하세요.".to_string())?;
            let c = http_client()?;
            let v = c
                .get("https://api.todoist.com/rest/v2/projects")
                .bearer_auth(tok)
                .send()
                .await
                .map_err(|e| e.to_string())?
                .json::<Value>()
                .await
                .map_err(|e| e.to_string())?;
            let items: Vec<Value> = v
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|p| {
                            json!({
                                "id": p["id"].as_str().unwrap_or(""),
                                "label": p["name"].as_str().unwrap_or("프로젝트"),
                            })
                        })
                        .collect()
                })
                .unwrap_or_default();
            Ok(json!({ "items": items }))
        }
        _ => Err("자동 목록 조회를 지원하지 않는 플러그인입니다.".to_string()),
    }
}

pub async fn connect_plugin_one_click(
    app: &AppHandle,
    plugin_id: &str,
    mut config: Value,
    mut secrets_in: Option<Value>,
    clear_secrets: Option<Vec<String>>,
    import_gh_cli: bool,
) -> Result<Value, String> {
    let meta = find_meta(plugin_id)
        .ok_or_else(|| format!("알 수 없는 플러그인입니다: {plugin_id}"))?;

    if meta.id == "github" && import_gh_cli {
        let tok = read_gh_cli_token()
            .ok_or_else(|| "GitHub CLI 로그인 토큰을 읽지 못했습니다.".to_string())?;
        let mut obj = secrets_in
            .as_ref()
            .and_then(|v| v.as_object())
            .cloned()
            .unwrap_or_default();
        obj.insert("token".to_string(), json!(tok));
        secrets_in = Some(Value::Object(obj));
    }

    if meta.id == "rss" {
        if let Some(arr) = config.get("feedUrls").and_then(|v| v.as_array()).cloned() {
            let mut resolved = Vec::new();
            for item in arr {
                if let Some(s) = item.as_str() {
                    let r = resolve_rss_feed_url(s).await;
                    if !r.is_empty() && !resolved.contains(&r) {
                        resolved.push(r);
                    }
                }
            }
            if let Some(obj) = config.as_object_mut() {
                obj.insert("feedUrls".to_string(), json!(resolved));
            }
        }
    }

    save_plugin_config(meta.id, true, config.clone(), secrets_in, clear_secrets)?;

    let mut extra = json!({});
    if meta.id == "telegram" {
        let state = storage::load_plugins_state();
        let (_, cur_cfg, _, _, _) = get_plugin_record(&state, meta);
        let cur_chat = cur_cfg["chatId"].as_str().unwrap_or("").trim().to_string();
        if cur_chat.is_empty() {
            if let Ok(opts) = fetch_plugin_options("telegram").await {
                if let Some(bu) = opts["botUsername"].as_str().filter(|s| !s.is_empty()) {
                    extra["botUsername"] = json!(bu);
                    extra["botUrl"] = json!(format!("https://t.me/{bu}"));
                }
                if let Some(first_id) = opts["items"]
                    .as_array()
                    .and_then(|a| a.first())
                    .and_then(|x| x["id"].as_str())
                    .filter(|s| !s.is_empty())
                {
                    let mut next_cfg = cur_cfg.clone();
                    if let Some(obj) = next_cfg.as_object_mut() {
                        obj.insert("chatId".to_string(), json!(first_id));
                    }
                    let _ = save_plugin_config("telegram", true, next_cfg, None, None);
                    extra["detectedChatId"] = json!(first_id);
                }
            }
        }
    }

    let test_res = test_plugin(meta.id).await;
    let ok = test_res["ok"].as_bool().unwrap_or(false);
    let mut message = test_res["message"]
        .as_str()
        .unwrap_or(if ok { "연결되었습니다." } else { "연결 확인에 실패했습니다." })
        .to_string();

    if meta.id == "telegram" && ok && extra.get("detectedChatId").is_none() {
        let state = storage::load_plugins_state();
        let (_, cur_cfg, _, _, _) = get_plugin_record(&state, meta);
        if cur_cfg["chatId"].as_str().unwrap_or("").trim().is_empty() {
            message = "봇 연결됨: 텔레그램에서 시작을 누른 뒤 Chat ID를 자동으로 찾으세요.".to_string();
        }
    }

    let plugins = list_plugins_with_status();
    let _ = app.emit("pokat:plugins-updated", Value::Array(plugins.clone()));

    Ok(json!({
        "ok": ok,
        "pluginId": meta.id,
        "pluginName": meta.name,
        "message": message,
        "plugins": plugins,
        "extra": extra,
    }))
}

pub async fn quick_connect_input(app: &AppHandle, raw: &str) -> Result<Value, String> {
    let (plugin_id, field, val, is_secret) = classify_quick_connect_input(raw)?;
    let meta = find_meta(&plugin_id)
        .ok_or_else(|| format!("알 수 없는 플러그인입니다: {plugin_id}"))?;
    let state = storage::load_plugins_state();
    let (_, mut cfg, _, _, _) = get_plugin_record(&state, meta);
    let mut sec_obj = None;

    if is_secret {
        let mut m = serde_json::Map::new();
        m.insert(field, json!(val));
        sec_obj = Some(Value::Object(m));
    } else if plugin_id == "rss" {
        let resolved = resolve_rss_feed_url(&val).await;
        let mut urls: Vec<String> = cfg["feedUrls"]
            .as_array()
            .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
            .unwrap_or_default();
        if !urls.iter().any(|u| u == &resolved) {
            urls.push(resolved);
        }
        if let Some(obj) = cfg.as_object_mut() {
            obj.insert("feedUrls".to_string(), json!(urls));
        }
    } else if let Some(obj) = cfg.as_object_mut() {
        obj.insert(field, json!(val));
    }

    connect_plugin_one_click(app, &plugin_id, cfg, sec_obj, None, false).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unfolds_and_parses_ics_events() {
        let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:abc-1\r\nSUMMARY:주간 디자인\r\n 회의\r\nDTSTART:20270105T060000Z\r\nLOCATION:회의실 B\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
        let events = parse_ics_events(ics, 10);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0]["title"].as_str(), Some("주간 디자인회의"));
        assert_eq!(events[0]["location"].as_str(), Some("회의실 B"));
        assert!(events[0]["startIso"].as_str().unwrap().starts_with("2027-01-05"));
    }

    #[test]
    fn parses_rss_and_atom_feeds() {
        let rss = "<rss><channel><item><title><![CDATA[새 업데이트]]></title><link>https://example.com/1</link><pubDate>Fri, 01 Jan 2027</pubDate></item></channel></rss>";
        let r_items = parse_rss_or_atom(rss, 5);
        assert_eq!(r_items.len(), 1);
        assert_eq!(r_items[0]["title"].as_str(), Some("새 업데이트"));

        let atom = r#"<feed><entry><title>영상 업로드</title><link href="https://youtube.com/watch?v=123"/><published>2027-01-01</published></entry></feed>"#;
        let a_items = parse_rss_or_atom(atom, 5);
        assert_eq!(a_items.len(), 1);
        assert_eq!(a_items[0]["url"].as_str(), Some("https://youtube.com/watch?v=123"));
    }

    #[test]
    fn blocks_obsidian_path_traversal() {
        let tmp = std::env::temp_dir();
        let res = resolve_safe_vault_path(&tmp.to_string_lossy(), "../secret.md");
        assert!(res.is_err());
        let abs = resolve_safe_vault_path(&tmp.to_string_lossy(), "C:\\Windows\\win.ini");
        assert!(abs.is_err());
    }

    #[test]
    fn matches_automation_rules_by_source_sender_and_keyword() {
        let rules = vec![
            json!({ "id": "r1", "enabled": true, "triggerSource": "email", "matchSender": "stripe.com", "matchKeyword": "영수증", "actionPrompt": "노트 기록" }),
            json!({ "id": "r2", "enabled": false, "triggerSource": "email", "matchKeyword": "영수증", "actionPrompt": "비활성" }),
            json!({ "id": "r3", "enabled": true, "triggerSource": "github", "matchKeyword": "버그", "actionPrompt": "할 일 추가" }),
        ];
        let matched = match_automation_rules(&rules, "email", "billing@stripe.com", "12월 영수증 안내");
        assert_eq!(matched.len(), 1);
        assert_eq!(matched[0]["id"].as_str(), Some("r1"));
        assert!(match_automation_rules(&rules, "email", "other@x.com", "12월 영수증 안내").is_empty());
    }

    #[test]
    fn plugin_list_never_exposes_raw_secret_values() {
        let list = list_plugins_with_status();
        assert_eq!(list.len(), 15);
        for item in list {
            assert!(item["secretStatus"].is_object());
            assert!(item["accounts"].is_array());
            assert!(item["oauthProviders"].is_array());
            assert!(item.get("secrets").is_none());
            assert!(item["config"].get("appPassword").is_none());
            assert!(item["config"].get("apiToken").is_none());
        }
    }

    #[test]
    fn maps_wmo_weather_codes_to_korean() {
        assert_eq!(wmo_weather_description(0), "맑음");
        assert_eq!(wmo_weather_description(61), "비");
        assert_eq!(wmo_weather_description(73), "눈");
        assert_eq!(wmo_weather_description(95), "뇌우");
    }

    #[test]
    fn classifies_quick_connect_tokens_and_urls() {
        assert_eq!(
            classify_quick_connect_input("https://discord.com/api/webhooks/123456/abcdef").unwrap(),
            ("discord".into(), "webhookUrl".into(), "https://discord.com/api/webhooks/123456/abcdef".into(), true)
        );
        assert_eq!(
            classify_quick_connect_input("https://hooks.slack.com/services/T1/B1/X1").unwrap().0,
            "slack"
        );
        assert_eq!(classify_quick_connect_input("xoxb-1234567890-abcdef").unwrap().1, "botToken");
        assert_eq!(
            classify_quick_connect_input("ntn_12345678901234567890").unwrap().0,
            "notion"
        );
        assert_eq!(
            classify_quick_connect_input("ghp_1234567890abcdef").unwrap().0,
            "github"
        );
        assert_eq!(
            classify_quick_connect_input("123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw").unwrap().0,
            "telegram"
        );
        assert_eq!(
            classify_quick_connect_input("https://calendar.google.com/calendar/ical/test/basic.ics").unwrap().0,
            "calendar"
        );
        assert_eq!(
            classify_quick_connect_input("https://www.youtube.com/@PokatChannel").unwrap().0,
            "rss"
        );
    }

    #[test]
    fn rejects_unknown_quick_connect_input() {
        assert!(classify_quick_connect_input("").is_err());
        assert!(classify_quick_connect_input("그냥 아무 텍스트").is_err());
    }

    #[test]
    fn extracts_rss_and_youtube_feeds_from_html() {
        let yt_html = r#"<html><script>var x = {"channelId":"UC_x5XG1OV2P6uZZ5FSM9Ttw"};</script></html>"#;
        assert_eq!(
            extract_feed_url_from_html("https://www.youtube.com/@GoogleDevelopers", yt_html).as_deref(),
            Some("https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw")
        );

        let blog_html = r#"<html><head><link rel="alternate" type="application/rss+xml" href="/rss.xml" /></head></html>"#;
        assert_eq!(
            extract_feed_url_from_html("https://blog.example.com/posts", blog_html).as_deref(),
            Some("https://blog.example.com/rss.xml")
        );
    }

    #[test]
    fn parses_obsidian_vaults_json_cleanly() {
        let raw = r#"{"vaults":{"a1":{"path":"C:\\Users\\me\\Documents\\MyVault","ts":123},"b2":{"path":""}}}"#;
        let vaults = parse_obsidian_vaults_json(raw);
        assert_eq!(vaults.len(), 1);
        assert!(vaults[0].1.ends_with("MyVault"));
    }
}
