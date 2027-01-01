use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64URL, Engine as _};
use chrono::Utc;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::oneshot;

use crate::{secrets, storage, win32};

pub const DEFAULT_OAUTH_BROKER_URL: &str = "https://pokat-oauth-broker.taeyoung6413.workers.dev";

const TOKEN_REFRESH_MARGIN_MS: i64 = 120_000;
const LOGIN_TIMEOUT_SECS: u64 = 180;
const LOCAL_GOOGLE_CLIENT_ID_KEY: &str = "oauth:local:google_client_id";
const LOCAL_GOOGLE_CLIENT_SECRET_KEY: &str = "oauth:local:google_client_secret";

static ACTIVE_LOGIN_CANCEL: LazyLock<Mutex<Option<oneshot::Sender<()>>>> =
    LazyLock::new(|| Mutex::new(None));

#[cfg(target_os = "windows")]
#[link(name = "advapi32")]
extern "system" {
    fn SystemFunction036(random_buffer: *mut u8, random_buffer_length: u32) -> u8;
}

fn csprng_bytes(len: usize) -> Result<Vec<u8>, String> {
    let mut buf = vec![0u8; len];
    #[cfg(target_os = "windows")]
    {
        let ok = unsafe { SystemFunction036(buf.as_mut_ptr(), buf.len() as u32) };
        if ok == 0 {
            return Err("OS 난수 생성(CSPRNG)에 실패했습니다.".to_string());
        }
        return Ok(buf);
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("이 플랫폼에서는 CSPRNG가 구성되지 않았습니다.".to_string())
    }
}

pub fn generate_pkce_pair() -> Result<(String, String), String> {
    let bytes = csprng_bytes(32)?;
    let verifier = B64URL.encode(&bytes);
    let challenge = sha256_base64url(&verifier);
    Ok((verifier, challenge))
}

pub fn sha256_base64url(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    B64URL.encode(digest)
}

pub fn generate_nonce() -> Result<String, String> {
    let bytes = csprng_bytes(24)?;
    Ok(B64URL.encode(&bytes))
}

fn normalize_broker_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    let url = url::Url::parse(trimmed).ok()?;
    if !url.username().is_empty() || url.password().is_some() || url.query().is_some() || url.fragment().is_some() {
        return None;
    }
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    (url.scheme() == "https" || (url.scheme() == "http" && local)).then(|| trimmed.to_owned())
}

fn refresh_route<'a>(account: &Value, broker: Option<&'a str>, local: bool) -> Result<Option<&'a str>, String> {
    let saved = account["oauthRoute"].as_str().unwrap_or(DEFAULT_OAUTH_BROKER_URL);
    if saved == "desktop" && account["provider"] == "google" && local {
        return Ok(None);
    }
    match broker {
        Some(current) if current == saved => Ok(Some(current)),
        _ => Err("로그인 설정이 변경되었습니다. 해당 계정을 다시 연결하세요.".into()),
    }
}

pub fn active_broker_url() -> Option<String> {
    let settings = storage::load_settings();
    if let Some(custom) = settings["oauthBrokerUrl"].as_str() {
        if let Some(ok) = normalize_broker_url(custom) {
            return Some(ok);
        }
    }
    if let Some(env_url) = option_env!("POKAT_OAUTH_BROKER_URL") {
        if let Some(ok) = normalize_broker_url(env_url) {
            return Some(ok);
        }
    }
    normalize_broker_url(DEFAULT_OAUTH_BROKER_URL)
}

pub fn has_local_google_client() -> bool {
    secrets::has_secret(LOCAL_GOOGLE_CLIENT_ID_KEY)
}

pub fn save_local_oauth_config(
    broker_url: Option<String>,
    google_client_id: Option<String>,
    google_client_secret: Option<String>,
) -> Result<Value, String> {
    if let Some(id) = google_client_id.as_deref().map(str::trim) {
        if !id.is_empty() && (!id.ends_with(".apps.googleusercontent.com") || id.contains(char::is_whitespace)) {
            return Err("Google 데스크톱 앱의 Client ID를 확인하세요.".into());
        }
        if google_client_secret.is_none() && secrets::get_secret(LOCAL_GOOGLE_CLIENT_ID_KEY).as_deref() != Some(id) {
            secrets::delete_secret(LOCAL_GOOGLE_CLIENT_SECRET_KEY)?;
        }
    }
    if let Some(raw_url) = broker_url {
        let trimmed = raw_url.trim().trim_end_matches('/').to_string();
        if !trimmed.is_empty() && normalize_broker_url(&trimmed).is_none() {
            return Err("OAuth 중계 서버 주소는 https:// 또는 http://127.0.0.1로 시작해야 합니다.".to_string());
        }
        let mut settings = storage::load_settings();
        if let Some(obj) = settings.as_object_mut() {
            obj.insert("oauthBrokerUrl".to_string(), json!(trimmed));
        }
        storage::save_settings(settings)?;
    }
    if let Some(cid) = google_client_id {
        let clean = cid.trim();
        if clean.is_empty() {
            secrets::delete_secret(LOCAL_GOOGLE_CLIENT_ID_KEY)?;
        } else {
            secrets::set_secret(LOCAL_GOOGLE_CLIENT_ID_KEY, clean)?;
        }
    }
    if let Some(csec) = google_client_secret {
        let clean = csec.trim();
        if clean.is_empty() {
            secrets::delete_secret(LOCAL_GOOGLE_CLIENT_SECRET_KEY)?;
        } else {
            secrets::set_secret(LOCAL_GOOGLE_CLIENT_SECRET_KEY, clean)?;
        }
    }
    Ok(json!({
        "ok": true,
        "brokerUrl": active_broker_url().unwrap_or_default(),
        "hasLocalGoogleClient": has_local_google_client(),
    }))
}

fn access_secret_key(plugin_id: &str, account_id: &str) -> String {
    format!("oauth:{plugin_id}:{account_id}:access")
}

fn refresh_secret_key(plugin_id: &str, account_id: &str) -> String {
    format!("oauth:{plugin_id}:{account_id}:refresh")
}

fn mirrored_secret_target(plugin_id: &str, extra: Option<&Value>) -> Option<(&'static str, String)> {
    match plugin_id {
        "github" => Some(("github:token", "access".to_string())),
        "slack" => Some(("slack:botToken", "access".to_string())),
        "notion" => Some(("notion:apiToken", "access".to_string())),
        "todoist" => Some(("todoist:apiToken", "access".to_string())),
        "discord" => {
            if let Some(wh) = extra
                .and_then(|e| e.get("webhookUrl"))
                .and_then(|v| v.as_str())
                .filter(|s| !s.trim().is_empty())
            {
                Some(("discord:webhookUrl", wh.trim().to_string()))
            } else {
                None
            }
        }
        _ => None,
    }
}

pub fn list_oauth_accounts(plugin_id: &str) -> Vec<Value> {
    let state = storage::load_plugins_state();
    state[plugin_id]["accounts"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}

pub fn get_default_oauth_account(plugin_id: &str, provider_filter: Option<&str>) -> Option<Value> {
    let list = list_oauth_accounts(plugin_id);
    let matching: Vec<Value> = list
        .into_iter()
        .filter(|a| match provider_filter {
            Some(p) => a["provider"].as_str() == Some(p),
            None => true,
        })
        .collect();
    matching
        .iter()
        .find(|a| a["isDefault"].as_bool() == Some(true))
        .cloned()
        .or_else(|| matching.into_iter().next())
}

pub fn should_refresh_token(expires_at_ms: Option<i64>, now_ms: i64) -> bool {
    match expires_at_ms {
        Some(exp) => now_ms + TOKEN_REFRESH_MARGIN_MS >= exp,
        None => false,
    }
}

fn upsert_account_in_state(
    state: &mut Value,
    plugin_id: &str,
    account_meta: Value,
) -> Value {
    if !state.is_object() {
        *state = json!({});
    }
    let root = state.as_object_mut().unwrap();
    let rec = root
        .entry(plugin_id.to_string())
        .or_insert_with(|| json!({}));
    if !rec.is_object() {
        *rec = json!({});
    }
    let rec_obj = rec.as_object_mut().unwrap();
    rec_obj.insert("enabled".to_string(), json!(true));
    rec_obj.insert("lastSyncAt".to_string(), json!(Utc::now().timestamp_millis()));
    rec_obj.insert("lastStatus".to_string(), json!("OAuth 연결됨"));
    rec_obj.remove("lastError");

    let new_id = account_meta["accountId"].as_str().unwrap_or("").to_string();
    let mut accounts = rec_obj
        .get("accounts")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    for item in accounts.iter_mut() {
        if let Some(obj) = item.as_object_mut() {
            obj.insert("isDefault".to_string(), json!(false));
        }
    }

    if let Some(idx) = accounts
        .iter()
        .position(|a| a["accountId"].as_str() == Some(new_id.as_str()))
    {
        accounts[idx] = account_meta.clone();
    } else {
        accounts.insert(0, account_meta.clone());
    }
    rec_obj.insert("accounts".to_string(), Value::Array(accounts));
    account_meta
}

pub fn save_oauth_account_tokens(
    plugin_id: &str,
    provider: &str,
    account_raw: &Value,
    access_token: &str,
    refresh_token: Option<&str>,
    expires_in_sec: Option<i64>,
    scope: &str,
    route: &str,
) -> Result<Value, String> {
    if access_token.trim().is_empty() { return Err("액세스 토큰이 없습니다. 다시 연결하세요.".into()); }
    if provider == "google" && refresh_token.unwrap_or("").trim().is_empty() {
        return Err("Google 오프라인 권한을 받지 못했습니다. 계정 권한을 확인하고 다시 연결하세요.".into());
    }
    let raw_id = account_raw["id"]
        .as_str()
        .or_else(|| account_raw["email"].as_str())
        .unwrap_or("default")
        .trim();
    let safe_id: String = raw_id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let account_id = format!("{provider}_{safe_id}");

    secrets::set_secret(&access_secret_key(plugin_id, &account_id), access_token)?;
    if let Some(rt) = refresh_token.filter(|s| !s.trim().is_empty()) {
        secrets::set_secret(&refresh_secret_key(plugin_id, &account_id), rt.trim())?;
    }

    let extra = account_raw.get("extra");
    if let Some((mirror_key, val_mode)) = mirrored_secret_target(plugin_id, extra) {
        let to_store = if val_mode == "access" {
            access_token.to_string()
        } else {
            val_mode
        };
        let _ = secrets::set_secret(mirror_key, &to_store);
    }

    let now_ms = Utc::now().timestamp_millis();
    let expires_at = expires_in_sec
        .filter(|&s| s > 0)
        .map(|s| now_ms + s * 1000);
    let email = account_raw["email"].as_str().unwrap_or("").to_string();
    let display_name = account_raw["displayName"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            if !email.is_empty() {
                Some(email.as_str())
            } else {
                None
            }
        })
        .unwrap_or(provider)
        .to_string();

    let meta = json!({
        "accountId": account_id,
        "provider": provider,
        "email": email,
        "displayName": display_name,
        "avatarUrl": account_raw["avatarUrl"].as_str().unwrap_or(""),
        "workspaceName": account_raw["workspaceName"].as_str().unwrap_or(""),
        "scopes": scope,
        "oauthRoute": route,
        "connectedAt": now_ms,
        "expiresAt": expires_at,
        "isDefault": true,
    });

    let mut state = storage::load_plugins_state();
    upsert_account_in_state(&mut state, plugin_id, meta.clone());

    if plugin_id == "discord" {
        if let Some(ch) = extra
            .and_then(|e| e.get("channelId"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            if let Some(obj) = state[plugin_id]
                .as_object_mut()
                .and_then(|r| r.entry("config").or_insert_with(|| json!({})).as_object_mut())
            {
                obj.insert("channelId".to_string(), json!(ch));
            }
        }
    }
    if plugin_id == "email" && !email.is_empty() {
        if let Some(obj) = state[plugin_id]
            .as_object_mut()
            .and_then(|r| r.entry("config").or_insert_with(|| json!({})).as_object_mut())
        {
            if obj
                .get("email")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .is_empty()
            {
                obj.insert("email".to_string(), json!(email));
            }
        }
    }

    storage::save_plugins_state(&state)?;
    Ok(meta)
}

pub fn disconnect_oauth_account(plugin_id: &str, account_id: &str) -> Result<(), String> {
    let mut state = storage::load_plugins_state();
    let mut removed_provider = String::new();
    let mut remaining_same_provider = false;

    if let Some(rec) = state.get_mut(plugin_id).and_then(|v| v.as_object_mut()) {
        let mut accounts = rec
            .get("accounts")
            .and_then(|v| v.as_array())
            .cloned()
            .unwrap_or_default();
        if let Some(pos) = accounts
            .iter()
            .position(|a| a["accountId"].as_str() == Some(account_id))
        {
            removed_provider = accounts[pos]["provider"].as_str().unwrap_or("").to_string();
            accounts.remove(pos);
        }
        if !accounts.is_empty() && !accounts.iter().any(|a| a["isDefault"].as_bool() == Some(true)) {
            if let Some(first) = accounts[0].as_object_mut() {
                first.insert("isDefault".to_string(), json!(true));
            }
        }
        remaining_same_provider = accounts
            .iter()
            .any(|a| a["provider"].as_str() == Some(removed_provider.as_str()));
        rec.insert("accounts".to_string(), Value::Array(accounts));
    }

    let _ = secrets::delete_secret(&access_secret_key(plugin_id, account_id));
    let _ = secrets::delete_secret(&refresh_secret_key(plugin_id, account_id));

    if !removed_provider.is_empty() && !remaining_same_provider {
        match plugin_id {
            "github" => {
                let _ = secrets::delete_secret("github:token");
            }
            "slack" => {
                let _ = secrets::delete_secret("slack:botToken");
            }
            "notion" => {
                let _ = secrets::delete_secret("notion:apiToken");
            }
            "todoist" => {
                let _ = secrets::delete_secret("todoist:apiToken");
            }
            "discord" => {
                let _ = secrets::delete_secret("discord:webhookUrl");
            }
            _ => {}
        }
    }

    storage::save_plugins_state(&state)?;
    Ok(())
}

fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .user_agent("Pokat/1.8.0")
        .build()
        .map_err(|e| format!("HTTP 클라이언트 생성 실패: {e}"))
}

async fn refresh_token_via_broker(
    broker_url: &str,
    provider: &str,
    refresh_token: &str,
) -> Result<Value, String> {
    let client = http_client()?;
    let res = client
        .post(format!("{broker_url}/oauth/refresh"))
        .json(&json!({ "provider": provider, "refreshToken": refresh_token }))
        .send()
        .await
        .map_err(|e| format!("OAuth 토큰 갱신 요청 실패: {e}"))?;
    let v = res
        .json::<Value>()
        .await
        .map_err(|e| format!("OAuth 토큰 갱신 응답 파싱 실패: {e}"))?;
    if v["ok"].as_bool() != Some(true) {
        return Err(v["error"]
            .as_str()
            .unwrap_or("OAuth 토큰 갱신에 실패했습니다.")
            .to_string());
    }
    Ok(v)
}

async fn refresh_google_direct(refresh_token: &str) -> Result<Value, String> {
    let client_id = secrets::get_secret(LOCAL_GOOGLE_CLIENT_ID_KEY)
        .ok_or_else(|| "로컬 Google Client ID가 없습니다.".to_string())?;
    let client_secret = secrets::get_secret(LOCAL_GOOGLE_CLIENT_SECRET_KEY).unwrap_or_default();
    let mut form = vec![
        ("grant_type", "refresh_token".to_string()),
        ("client_id", client_id),
        ("refresh_token", refresh_token.to_string()),
    ];
    if !client_secret.is_empty() {
        form.push(("client_secret", client_secret));
    }
    let client = http_client()?;
    let res = client
        .post("https://oauth2.googleapis.com/token")
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Google 토큰 갱신 실패: {e}"))?;
    let v = res
        .json::<Value>()
        .await
        .map_err(|e| format!("Google 토큰 갱신 파싱 실패: {e}"))?;
    let at = v["access_token"].as_str().unwrap_or("");
    if at.is_empty() {
        return Err(v["error_description"]
            .as_str()
            .or_else(|| v["error"].as_str())
            .unwrap_or("Google 토큰 갱신 실패")
            .to_string());
    }
    Ok(json!({
        "ok": true,
        "accessToken": at,
        "refreshToken": v["refresh_token"].as_str(),
        "expiresIn": v["expires_in"].as_i64(),
        "scope": v["scope"].as_str(),
    }))
}

pub async fn get_valid_access_token(
    plugin_id: &str,
    provider_filter: Option<&str>,
) -> Result<(String, Value), String> {
    static REFRESH: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    let _guard = REFRESH.lock().await;
    let account = get_default_oauth_account(plugin_id, provider_filter)
        .ok_or_else(|| format!("{plugin_id}에 연결된 OAuth 계정이 없습니다."))?;
    let account_id = account["accountId"].as_str().unwrap_or("").to_string();
    let provider = account["provider"].as_str().unwrap_or("").to_string();
    let access_token = secrets::get_secret(&access_secret_key(plugin_id, &account_id))
        .ok_or_else(|| "저장된 액세스 토큰을 읽을 수 없습니다.".to_string())?;
    let expires_at = account["expiresAt"].as_i64();
    let now_ms = Utc::now().timestamp_millis();

    if should_refresh_token(expires_at, now_ms) {
        if let Some(rt) = secrets::get_secret(&refresh_secret_key(plugin_id, &account_id)) {
            let broker = active_broker_url();
            let refreshed = match refresh_route(&account, broker.as_deref(), has_local_google_client())? {
                Some(url) => refresh_token_via_broker(url, &provider, &rt).await,
                None => refresh_google_direct(&rt).await,
            };
            let rv = match refreshed {
                Ok(value) => value,
                Err(e) if e.contains("invalid_grant") || e.contains("revoked") || e.contains("expired") =>
                    return Err("계정 인증이 만료되었거나 취소됐습니다. 플러그인에서 다시 로그인하세요.".into()),
                Err(_) if expires_at.is_some_and(|exp| exp > now_ms + 5000) => return Ok((access_token, account)),
                Err(_) => return Err("인증 갱신 실패. 네트워크를 확인한 뒤 계정을 다시 연결하세요.".into()),
            };
            if let Some(new_at) = rv["accessToken"].as_str().filter(|s| !s.is_empty()) {
                let new_rt = rv["refreshToken"].as_str();
                let expires_in = rv["expiresIn"].as_i64();
                let new_exp = expires_in.filter(|&s| s > 0).map(|s| Utc::now().timestamp_millis() + s * 1000);
                secrets::set_secret(&access_secret_key(plugin_id, &account_id), new_at)?;
                if let Some(r) = new_rt.filter(|s| !s.is_empty()) {
                    secrets::set_secret(&refresh_secret_key(plugin_id, &account_id), r)?;
                }
                if let Some((mk, mode)) = mirrored_secret_target(plugin_id, None) {
                    if mode == "access" {
                        let _ = secrets::set_secret(mk, new_at);
                    }
                }
                let mut state = storage::load_plugins_state();
                if let Some(arr) = state[plugin_id]["accounts"].as_array_mut() {
                    if let Some(item) = arr
                        .iter_mut()
                        .find(|a| a["accountId"].as_str() == Some(account_id.as_str()))
                    {
                        if let Some(obj) = item.as_object_mut() {
                            obj.insert("expiresAt".to_string(), json!(new_exp));
                        }
                        let updated = item.clone();
                        storage::save_plugins_state(&state)?;
                        return Ok((new_at.to_string(), updated));
                    }
                }
                return Err("연결된 계정이 변경되었습니다.".into());
            }
            return Err("인증 갱신 응답에 토큰이 없습니다. 다시 로그인하세요.".into());
        }
        if expires_at.is_some_and(|exp| exp <= now_ms) {
            return Err("인증이 만료되었습니다. 플러그인에서 다시 로그인하세요.".into());
        }
    }

    Ok((access_token, account))
}

fn is_callback_request_target(http_request: &str) -> bool {
    let first_line = http_request.lines().next().unwrap_or("").trim();
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    method == "GET" && (target == "/callback" || target.starts_with("/callback?"))
}

pub fn parse_loopback_query(http_request: &str) -> Result<Vec<(String, String)>, String> {
    let first_line = http_request.lines().next().unwrap_or("").trim();
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    if method != "GET" || target.is_empty() {
        return Err("잘못된 콜백 HTTP 요청입니다.".to_string());
    }
    let full = format!("http://127.0.0.1{target}");
    let parsed = url::Url::parse(&full).map_err(|e| format!("콜백 URL 파싱 실패: {e}"))?;
    Ok(parsed
        .query_pairs()
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect())
}

fn find_param<'a>(pairs: &'a [(String, String)], key: &str) -> Option<&'a str> {
    pairs
        .iter()
        .find(|(k, _)| k == key)
        .map(|(_, v)| v.as_str())
}

fn callback_html(ok: bool, title: &str, detail: &str) -> String {
    let esc_title = title
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let esc_detail = detail
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let icon = if ok {
        r##"<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#10b981" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>"##
    } else {
        r##"<svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#ef4444" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg>"##
    };
    let body = format!(
        r#"<!doctype html><html lang="ko"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>{esc_title}</title><style>:root{{color-scheme:light dark}}body{{margin:0;min-height:100vh;display:grid;place-items:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:Canvas;color:CanvasText;padding:24px}}.card{{max-width:400px;width:100%;border:1px solid rgba(127,127,127,.26);border-radius:16px;padding:30px;text-align:center}}.icon{{margin-bottom:14px}}h1{{margin:0 0 8px;font-size:18px}}p{{margin:0;font-size:14px;line-height:1.55;opacity:.82}}</style></head><body><div class="card"><div class="icon">{icon}</div><h1>{esc_title}</h1><p>{esc_detail}</p></div></body></html>"#
    );
    format!(
        "HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nCache-Control: no-store\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        if ok { "200 OK" } else { "400 Bad Request" },
        body.len()
    )
}

async fn exchange_ticket_with_broker(
    broker_url: &str,
    ticket: &str,
    code_verifier: &str,
) -> Result<Value, String> {
    let client = http_client()?;
    let res = client
        .post(format!("{broker_url}/oauth/exchange"))
        .json(&json!({ "ticket": ticket, "code_verifier": code_verifier }))
        .send()
        .await
        .map_err(|e| format!("OAuth 토큰 교환 요청 실패: {e}"))?;
    let v = res
        .json::<Value>()
        .await
        .map_err(|e| format!("OAuth 토큰 교환 응답 파싱 실패: {e}"))?;
    if v["ok"].as_bool() != Some(true) {
        return Err(v["error"]
            .as_str()
            .unwrap_or("토큰 교환에 실패했습니다.")
            .to_string());
    }
    Ok(v)
}

fn google_scopes_for_plugin(plugin_id: &str) -> &'static str {
    match plugin_id {
        "email" => "openid email profile https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send",
        "calendar" => "openid email profile https://www.googleapis.com/auth/calendar",
        "gdrive" => "openid email profile https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
        _ => "openid email profile",
    }
}

async fn exchange_google_direct(
    code: &str,
    redirect_uri: &str,
    code_verifier: &str,
) -> Result<Value, String> {
    let client_id = secrets::get_secret(LOCAL_GOOGLE_CLIENT_ID_KEY)
        .ok_or_else(|| "로컬 Google Client ID가 없습니다.".to_string())?;
    let client_secret = secrets::get_secret(LOCAL_GOOGLE_CLIENT_SECRET_KEY).unwrap_or_default();
    let mut form = vec![
        ("grant_type", "authorization_code".to_string()),
        ("client_id", client_id),
        ("code", code.to_string()),
        ("redirect_uri", redirect_uri.to_string()),
        ("code_verifier", code_verifier.to_string()),
    ];
    if !client_secret.is_empty() {
        form.push(("client_secret", client_secret));
    }
    let client = http_client()?;
    let tok = client
        .post("https://oauth2.googleapis.com/token")
        .form(&form)
        .send()
        .await
        .map_err(|e| format!("Google 토큰 교환 실패: {e}"))?
        .json::<Value>()
        .await
        .map_err(|e| format!("Google 토큰 응답 파싱 실패: {e}"))?;
    let access_token = tok["access_token"].as_str().unwrap_or("");
    if access_token.is_empty() {
        return Err(tok["error_description"]
            .as_str()
            .or_else(|| tok["error"].as_str())
            .unwrap_or("Google 토큰 교환에 실패했습니다.")
            .to_string());
    }
    let info = client
        .get("https://www.googleapis.com/oauth2/v3/userinfo")
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|e| format!("Google 계정 정보 조회 실패: {e}"))?
        .json::<Value>()
        .await
        .unwrap_or_else(|_| json!({}));
    let email = info["email"].as_str().unwrap_or("");
    let name = info["name"].as_str().unwrap_or(email);
    Ok(json!({
        "ok": true,
        "accessToken": access_token,
        "refreshToken": tok["refresh_token"].as_str().unwrap_or(""),
        "expiresIn": tok["expires_in"].as_i64(),
        "scope": tok["scope"].as_str().unwrap_or(""),
        "account": {
            "id": info["sub"].as_str().unwrap_or(email),
            "email": email,
            "displayName": name,
            "avatarUrl": info["picture"].as_str().unwrap_or(""),
        }
    }))
}

pub fn cancel_oauth_login() {
    if let Ok(mut guard) = ACTIVE_LOGIN_CANCEL.lock() {
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
        }
    }
}

pub async fn get_oauth_broker_status() -> Value {
    let broker = active_broker_url();
    let has_local_google = has_local_google_client();
    let Some(url) = broker else {
        return json!({
            "configured": false,
            "reachable": false,
            "brokerUrl": "",
            "providers": {},
            "hasLocalGoogleClient": has_local_google,
        });
    };
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .user_agent("Pokat/1.8.0")
        .build();
    let Ok(c) = client else {
        return json!({
            "configured": true,
            "reachable": false,
            "brokerUrl": url,
            "providers": {},
            "hasLocalGoogleClient": has_local_google,
        });
    };
    match c.get(format!("{url}/oauth/providers")).send().await {
        Ok(res) if res.status().is_success() => {
            let v = res.json::<Value>().await.unwrap_or_else(|_| json!({}));
            json!({
                "configured": true,
                "reachable": true,
                "brokerUrl": url,
                "providers": v.get("providers").cloned().unwrap_or_else(|| json!({})),
                "hasLocalGoogleClient": has_local_google,
            })
        }
        _ => json!({
            "configured": true,
            "reachable": false,
            "brokerUrl": url,
            "providers": {},
            "hasLocalGoogleClient": has_local_google,
        }),
    }
}

pub async fn start_oauth_login(
    app: &AppHandle,
    plugin_id: &str,
    provider: &str,
) -> Result<Value, String> {
    cancel_oauth_login();

    let plugin = plugin_id.trim().to_lowercase();
    let prov = provider.trim().to_lowercase();
    let use_direct_google = prov == "google" && has_local_google_client();
    let broker = if use_direct_google { None } else { active_broker_url() };

    if broker.is_none() && !use_direct_google {
        return Err("OAUTH_NOT_CONFIGURED: OAuth 중계 서버가 아직 연결되지 않았습니다. Cloudflare Worker 배포 후 연결하거나 고급 설정에서 서버 주소를 입력하세요.".to_string());
    }

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| format!("로컬 인증 콜백 포트 열기 실패: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("포트 확인 실패: {e}"))?
        .port();

    let (verifier, challenge) = generate_pkce_pair()?;
    let nonce = generate_nonce()?;
    let redirect_uri_direct = format!("http://127.0.0.1:{port}/callback");

    let start_url = if let Some(ref b) = broker {
        let mut u = url::Url::parse(&format!("{b}/oauth/start"))
            .map_err(|e| format!("중계 서버 URL 오류: {e}"))?;
        u.query_pairs_mut()
            .append_pair("provider", &prov)
            .append_pair("plugin", &plugin)
            .append_pair("port", &port.to_string())
            .append_pair("nonce", &nonce)
            .append_pair("code_challenge", &challenge);
        u.to_string()
    } else {
        let cid = secrets::get_secret(LOCAL_GOOGLE_CLIENT_ID_KEY)
            .ok_or_else(|| "로컬 Google Client ID가 비어 있습니다.".to_string())?;
        let mut u = url::Url::parse("https://accounts.google.com/o/oauth2/v2/auth").unwrap();
        u.query_pairs_mut()
            .append_pair("client_id", &cid)
            .append_pair("redirect_uri", &redirect_uri_direct)
            .append_pair("response_type", "code")
            .append_pair("scope", google_scopes_for_plugin(&plugin))
            .append_pair("access_type", "offline")
            .append_pair("prompt", "consent select_account")
            .append_pair("include_granted_scopes", "true")
            .append_pair("state", &nonce)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
        u.to_string()
    };

    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
    if let Ok(mut guard) = ACTIVE_LOGIN_CANCEL.lock() {
        *guard = Some(cancel_tx);
    }

    win32::open_app_or_url(&start_url, None)?;

    let deadline = tokio::time::Instant::now() + Duration::from_secs(LOGIN_TIMEOUT_SECS);
    let accepted = loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            break Err("브라우저 로그인 대기 시간이 초과되었습니다 (3분).".to_string());
        }
        let next_sock = tokio::select! {
            res = tokio::time::timeout(remaining, listener.accept()) => {
                match res {
                    Ok(Ok((sock, _))) => Ok(sock),
                    Ok(Err(e)) => Err(format!("콜백 연결 수신 실패: {e}")),
                    Err(_) => Err("브라우저 로그인 대기 시간이 초과되었습니다 (3분).".to_string()),
                }
            }
            _ = &mut cancel_rx => Err("로그인이 취소되었습니다.".to_string()),
        };
        let mut sock = match next_sock {
            Ok(s) => s,
            Err(e) => break Err(e),
        };
        let mut buf = [0u8; 16384];
        match tokio::time::timeout(Duration::from_secs(2), sock.read(&mut buf)).await {
            Ok(Ok(n)) if n > 0 => {
                let raw_req = String::from_utf8_lossy(&buf[..n]).to_string();
                if is_callback_request_target(&raw_req) {
                    break Ok((sock, raw_req));
                }
                let _ = sock
                    .write_all(
                        b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    )
                    .await;
                let _ = sock.shutdown().await;
            }
            _ => {
                // Ignore speculative browser preconnect sockets or empty reads.
                continue;
            }
        }
    };

    if let Ok(mut guard) = ACTIVE_LOGIN_CANCEL.lock() {
        guard.take();
    }

    let (mut stream, raw_req) = accepted?;

    let result: Result<Value, String> = async {
        let pairs = parse_loopback_query(&raw_req)?;
        if let Some(err) = find_param(&pairs, "error") {
            let desc = find_param(&pairs, "error_description").unwrap_or(err);
            return Err(format!("로그인이 거부되었거나 취소되었습니다: {desc}"));
        }

        if let Some(ref b) = broker {
            let got_nonce = find_param(&pairs, "nonce").unwrap_or("");
            if got_nonce != nonce {
                return Err("보안 검증(nonce)에 실패했습니다. 다시 시도하세요.".to_string());
            }
            let ticket = find_param(&pairs, "ticket")
                .ok_or_else(|| "인증 티켓이 전달되지 않았습니다.".to_string())?;
            exchange_ticket_with_broker(b, ticket, &verifier).await
        } else {
            let got_state = find_param(&pairs, "state").unwrap_or("");
            if got_state != nonce {
                return Err("보안 검증(state)에 실패했습니다. 다시 시도하세요.".to_string());
            }
            let code = find_param(&pairs, "code")
                .ok_or_else(|| "인증 코드가 전달되지 않았습니다.".to_string())?;
            exchange_google_direct(code, &redirect_uri_direct, &verifier).await
        }
    }
    .await;

    match result {
        Ok(payload) => {
            let access_token = payload["accessToken"].as_str().unwrap_or("");
            let refresh_token = payload["refreshToken"].as_str();
            let expires_in = payload["expiresIn"].as_i64();
            let scope = payload["scope"].as_str().unwrap_or("");
            let account_raw = &payload["account"];

            let saved = save_oauth_account_tokens(
                &plugin,
                &prov,
                account_raw,
                access_token,
                refresh_token,
                expires_in,
                scope,
                broker.as_deref().unwrap_or("desktop"),
            );
            match saved {
                Ok(account_meta) => {
                    let html = callback_html(
                        true,
                        "Pokat에 연결되었습니다",
                        "이 브라우저 창을 닫고 Pokat으로 돌아가세요.",
                    );
                    let _ = stream.write_all(html.as_bytes()).await;
                    let _ = stream.shutdown().await;

                    if let Some(main_win) = app.get_webview_window("main") {
                        let _ = main_win.unminimize();
                        let _ = main_win.show();
                        let _ = main_win.set_focus();
                    }
                    let plugins = crate::plugins::list_plugins_with_status();
                    let _ = app.emit("pokat:plugins-updated", Value::Array(plugins.clone()));
                    Ok(json!({
                        "ok": true,
                        "pluginId": plugin,
                        "account": account_meta,
                        "plugins": plugins,
                    }))
                }
                Err(e) => {
                    let html = callback_html(false, "연결 저장 실패", &e);
                    let _ = stream.write_all(html.as_bytes()).await;
                    let _ = stream.shutdown().await;
                    Err(e)
                }
            }
        }
        Err(e) => {
            let html = callback_html(false, "연결하지 못했습니다", &e);
            let _ = stream.write_all(html.as_bytes()).await;
            let _ = stream.shutdown().await;
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_pair_matches_sha256_s256_spec() {
        let (verifier, challenge) = generate_pkce_pair().unwrap();
        assert_eq!(verifier.len(), 43);
        assert_eq!(sha256_base64url(&verifier), challenge);
        assert_eq!(
            sha256_base64url("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
            "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        );
    }

    #[test]
    fn matches_only_callback_get_target() {
        assert!(is_callback_request_target(
            "GET /callback?nonce=abc&ticket=xyz HTTP/1.1\r\n"
        ));
        assert!(is_callback_request_target("GET /callback HTTP/1.1\r\n"));
        assert!(!is_callback_request_target("GET /favicon.ico HTTP/1.1\r\n"));
        assert!(!is_callback_request_target(""));
    }

    #[test]
    fn parses_loopback_http_request_and_query_params() {
        let req = "GET /callback?ticket=abc.def&nonce=xyz123 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
        let pairs = parse_loopback_query(req).unwrap();
        assert_eq!(find_param(&pairs, "ticket"), Some("abc.def"));
        assert_eq!(find_param(&pairs, "nonce"), Some("xyz123"));
    }

    #[test]
    fn refresh_credentials_stay_with_original_provider() {
        let direct = json!({"provider":"google","oauthRoute":"desktop"});
        assert_eq!(refresh_route(&direct,Some(DEFAULT_OAUTH_BROKER_URL),true),Ok(None));
        assert!(refresh_route(&direct,Some(DEFAULT_OAUTH_BROKER_URL),false).is_err());
        assert!(refresh_route(&json!({}),Some("https://other.example"),true).is_err());
        assert_eq!(refresh_route(&json!({}),Some(DEFAULT_OAUTH_BROKER_URL),true),Ok(Some(DEFAULT_OAUTH_BROKER_URL)));
        assert!(normalize_broker_url("http://localhost.example").is_none());
        assert!(normalize_broker_url("http://127.0.0.1:8000").is_some());
    }

    #[test]
    fn token_expiry_window_triggers_refresh_correctly() {
        let now = 1_000_000_000_i64;
        assert!(!should_refresh_token(None, now));
        assert!(!should_refresh_token(Some(now + 300_000), now));
        assert!(should_refresh_token(Some(now + 60_000), now));
        assert!(should_refresh_token(Some(now - 1_000), now));
    }

    #[tokio::test]
    async fn full_loopback_broker_oauth_roundtrip_with_local_mock_server() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let broker_url = format!("http://127.0.0.1:{port}");
        let (verifier, challenge) = generate_pkce_pair().unwrap();
        let expected_challenge = challenge.clone();

        let server = tokio::spawn(async move {
            for idx in 0..2 {
                let (mut sock, _) = listener.accept().await.unwrap();
                let mut buf = [0u8; 4096];
                let n = sock.read(&mut buf).await.unwrap();
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                let body_part = req.split("\r\n\r\n").nth(1).unwrap_or("");
                let parsed: Value = serde_json::from_str(body_part).unwrap_or_else(|_| json!({}));

                let resp_json = if idx == 0 {
                    assert_eq!(parsed["ticket"].as_str(), Some("mock_ticket_1"));
                    let v = parsed["code_verifier"].as_str().unwrap_or("");
                    assert_eq!(sha256_base64url(v), expected_challenge);
                    json!({
                        "ok": true,
                        "accessToken": "acc_1",
                        "refreshToken": "ref_1",
                        "expiresIn": 3600,
                        "scope": "openid email",
                        "account": { "id": "u1", "email": "me@gmail.com", "displayName": "Me" }
                    })
                } else {
                    assert_eq!(parsed["provider"].as_str(), Some("google"));
                    assert_eq!(parsed["refreshToken"].as_str(), Some("ref_1"));
                    json!({
                        "ok": true,
                        "accessToken": "acc_2",
                        "expiresIn": 3600
                    })
                };
                let b = resp_json.to_string();
                let http = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}",
                    b.len()
                );
                sock.write_all(http.as_bytes()).await.unwrap();
            }
        });

        let ex = exchange_ticket_with_broker(&broker_url, "mock_ticket_1", &verifier)
            .await
            .unwrap();
        assert_eq!(ex["accessToken"].as_str(), Some("acc_1"));
        assert_eq!(ex["account"]["email"].as_str(), Some("me@gmail.com"));

        // Verify DPAPI roundtrip on the exchanged token & in-memory state upsert
        let enc = secrets::protect_string(ex["accessToken"].as_str().unwrap()).unwrap();
        assert_eq!(secrets::unprotect_string(&enc).unwrap(), "acc_1");

        let mut mem_state = json!({});
        upsert_account_in_state(
            &mut mem_state,
            "email",
            json!({
                "accountId": "google_u1",
                "provider": "google",
                "email": "me@gmail.com",
                "isDefault": true,
            }),
        );
        assert_eq!(mem_state["email"]["enabled"].as_bool(), Some(true));
        assert_eq!(
            mem_state["email"]["accounts"][0]["email"].as_str(),
            Some("me@gmail.com")
        );

        let rf = refresh_token_via_broker(&broker_url, "google", "ref_1")
            .await
            .unwrap();
        assert_eq!(rf["accessToken"].as_str(), Some("acc_2"));

        server.await.unwrap();
    }
}
