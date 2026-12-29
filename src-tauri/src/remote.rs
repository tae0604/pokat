use crate::hardware::detect_hardware_profile;
use crate::storage;
use crate::terminal;
use crate::win32;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::net::UdpSocket as StdUdpSocket;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};

pub const DEFAULT_REMOTE_PORT: u16 = 17890;
pub const DISCOVERY_PORT: u16 = 17891;
pub const DISCOVER_MAGIC: &str = "POKAT_DISCOVER_V1";
const MAX_HEADER_BYTES: usize = 32 * 1024;
const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
const MAX_PAIR_FAILURES: usize = 5;
const PAIR_WINDOW_SECS: u64 = 60;
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone)]
pub struct RemoteRuntimeConfig {
    pub enabled: bool,
    pub allow_control: bool,
    pub port: u16,
    pub pin: String,
    pub token: String,
    pub running: bool,
    pub last_error: Option<String>,
    pub failed_attempts: Vec<Instant>,
}

impl Default for RemoteRuntimeConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            allow_control: true,
            port: DEFAULT_REMOTE_PORT,
            pin: generate_pin_6(),
            token: generate_token_32(),
            running: false,
            last_error: None,
            failed_attempts: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteServerStatus {
    pub enabled: bool,
    pub allow_control: bool,
    pub running: bool,
    pub port: u16,
    pub discovery_port: u16,
    pub pin: String,
    pub hostname: String,
    pub ips: Vec<String>,
    pub urls: Vec<String>,
    pub last_error: Option<String>,
}

static STATE: LazyLock<Mutex<RemoteRuntimeConfig>> =
    LazyLock::new(|| Mutex::new(RemoteRuntimeConfig::default()));

static SERVER_STARTED: LazyLock<Mutex<bool>> = LazyLock::new(|| Mutex::new(false));

fn pseudo_random_bytes(count: usize) -> Vec<u8> {
    let mut seed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0x9e37_79b9_7f4a_7c15);
    let pid = std::process::id() as u128;
    let stack_addr = (&seed as *const u128 as usize) as u128;
    seed ^= pid.rotate_left(17) ^ stack_addr.rotate_left(31);
    let mut out = Vec::with_capacity(count);
    for i in 0..count {
        // SplitMix64-style mixing blended with SHA-256 across steps
        seed = seed.wrapping_add(0x9e37_79b9_7f4a_7c15_u128.wrapping_add(i as u128));
        let mut z = (seed ^ (seed >> 30)) as u64;
        z = z.wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^= z >> 31;
        out.push((z & 0xff) as u8);
    }
    out
}

pub fn generate_pin_6() -> String {
    let bytes = pseudo_random_bytes(8);
    let mut num: u64 = 0;
    for b in bytes {
        num = (num << 8) | (b as u64);
    }
    format!("{:06}", num % 1_000_000)
}

pub fn generate_token_32() -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(pseudo_random_bytes(32));
    hasher.update(std::process::id().to_le_bytes());
    let digest = hasher.finalize();
    digest.iter().take(16).map(|b| format!("{b:02x}")).collect()
}

pub fn detect_hostname() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "Pokat-PC".to_string())
}

pub fn detect_lan_ips() -> Vec<String> {
    let mut ips: Vec<String> = Vec::new();
    if let Ok(sock) = StdUdpSocket::bind("0.0.0.0:0") {
        if sock.connect("8.8.8.8:80").is_ok() {
            if let Ok(addr) = sock.local_addr() {
                let ip = addr.ip().to_string();
                if is_usable_lan_ipv4(&ip) {
                    ips.push(ip);
                }
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Ok(out) = std::process::Command::new("ipconfig")
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let txt = String::from_utf8_lossy(&out.stdout);
            for line in txt.lines() {
                if !line.contains("IPv4") {
                    continue;
                }
                if let Some((_, rhs)) = line.split_once(':') {
                    let candidate = rhs.trim().trim_end_matches("(Preferred)").trim();
                    if is_usable_lan_ipv4(candidate) && !ips.iter().any(|x| x == candidate) {
                        ips.push(candidate.to_string());
                    }
                }
            }
        }
    }
    ips
}

fn is_usable_lan_ipv4(ip: &str) -> bool {
    let parts: Vec<&str> = ip.split('.').collect();
    if parts.len() != 4 {
        return false;
    }
    if parts.iter().any(|p| p.parse::<u8>().is_err()) {
        return false;
    }
    !ip.starts_with("127.") && !ip.starts_with("169.254.") && ip != "0.0.0.0"
}

fn sync_from_settings(settings: &Value) {
    let enabled = settings
        .get("remoteEnabled")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let allow_control = settings
        .get("remoteAllowControl")
        .and_then(|v| v.as_bool())
        .unwrap_or(true);
    let port = settings
        .get("remotePort")
        .and_then(|v| v.as_u64())
        .map(|p| p.clamp(1024, 65535) as u16)
        .unwrap_or(DEFAULT_REMOTE_PORT);
    let pin = settings
        .get("remotePin")
        .and_then(|v| v.as_str())
        .filter(|s| s.len() == 6 && s.chars().all(|c| c.is_ascii_digit()))
        .map(|s| s.to_string())
        .unwrap_or_else(generate_pin_6);
    let token = settings
        .get("remoteToken")
        .and_then(|v| v.as_str())
        .filter(|s| s.len() >= 16)
        .map(|s| s.to_string())
        .unwrap_or_else(generate_token_32);

    if let Ok(mut guard) = STATE.lock() {
        guard.enabled = enabled;
        guard.allow_control = allow_control;
        guard.port = port;
        guard.pin = pin;
        guard.token = token;
    }
}

pub fn get_status() -> RemoteServerStatus {
    let guard = STATE.lock().unwrap().clone();
    let hostname = detect_hostname();
    let ips = detect_lan_ips();
    let urls: Vec<String> = ips
        .iter()
        .map(|ip| format!("http://{ip}:{}", guard.port))
        .collect();
    RemoteServerStatus {
        enabled: guard.enabled,
        allow_control: guard.allow_control,
        running: guard.running,
        port: guard.port,
        discovery_port: DISCOVERY_PORT,
        pin: guard.pin,
        hostname,
        ips,
        urls,
        last_error: guard.last_error,
    }
}

pub fn update_config(enabled: bool, allow_control: bool) -> Result<RemoteServerStatus, String> {
    {
        let mut guard = STATE.lock().map_err(|_| "상태 잠금 실패".to_string())?;
        guard.enabled = enabled;
        guard.allow_control = allow_control;
    }
    let mut settings = storage::load_settings();
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("remoteEnabled".to_string(), json!(enabled));
        obj.insert("remoteAllowControl".to_string(), json!(allow_control));
    }
    storage::save_settings(settings)?;
    Ok(get_status())
}

pub fn regenerate_pin() -> Result<RemoteServerStatus, String> {
    let new_pin = generate_pin_6();
    let new_token = generate_token_32();
    {
        let mut guard = STATE.lock().map_err(|_| "상태 잠금 실패".to_string())?;
        guard.pin = new_pin.clone();
        guard.token = new_token.clone();
        guard.failed_attempts.clear();
    }
    let mut settings = storage::load_settings();
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("remotePin".to_string(), json!(new_pin));
        obj.insert("remoteToken".to_string(), json!(new_token));
    }
    storage::save_settings(settings)?;
    Ok(get_status())
}

pub fn spawn_remote_server(settings: &Value) {
    sync_from_settings(settings);
    let should_start = {
        let mut started = SERVER_STARTED.lock().unwrap();
        if *started {
            false
        } else {
            *started = true;
            true
        }
    };
    if !should_start {
        return;
    }
    let port = STATE.lock().unwrap().port;
    tauri::async_runtime::spawn(async move {
        run_servers_forever(port).await;
    });
}

pub fn run_standalone_remote_server() {
    let settings = storage::load_settings();
    sync_from_settings(&settings);
    let port = STATE.lock().unwrap().port;
    let rt = tokio::runtime::Runtime::new().expect("tokio runtime init failed");
    rt.block_on(async move {
        let status = get_status();
        println!(
            "POKAT_REMOTE_READY {}",
            json!({
                "hostname": status.hostname,
                "port": status.port,
                "discoveryPort": status.discovery_port,
                "pin": status.pin,
                "ips": status.ips,
                "urls": status.urls,
                "enabled": status.enabled,
                "allowControl": status.allow_control,
            })
        );
        run_servers_forever(port).await;
    });
}

async fn run_servers_forever(port: u16) {
    let http_task = tokio::spawn(run_http_server(port));
    let udp_task = tokio::spawn(run_discovery_responder(port));
    let _ = tokio::join!(http_task, udp_task);
}

async fn run_http_server(port: u16) {
    let addr = format!("0.0.0.0:{port}");
    match TcpListener::bind(&addr).await {
        Ok(listener) => {
            if let Ok(mut g) = STATE.lock() {
                g.running = true;
                g.last_error = None;
            }
            loop {
                match listener.accept().await {
                    Ok((stream, _peer)) => {
                        tokio::spawn(async move {
                            let _ = handle_connection(stream).await;
                        });
                    }
                    Err(e) => {
                        if let Ok(mut g) = STATE.lock() {
                            g.last_error = Some(e.to_string());
                        }
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                }
            }
        }
        Err(e) => {
            if let Ok(mut g) = STATE.lock() {
                g.running = false;
                g.last_error = Some(format!("포트 {port} 바인드 실패: {e}"));
            }
        }
    }
}

async fn run_discovery_responder(http_port: u16) {
    let addr = format!("0.0.0.0:{DISCOVERY_PORT}");
    let Ok(socket) = UdpSocket::bind(&addr).await else {
        return;
    };
    let mut buf = [0u8; 512];
    loop {
        let Ok((len, peer)) = socket.recv_from(&mut buf).await else {
            tokio::time::sleep(Duration::from_millis(100)).await;
            continue;
        };
        let msg = String::from_utf8_lossy(&buf[..len]);
        if !msg.trim().starts_with(DISCOVER_MAGIC) {
            continue;
        }
        let enabled = STATE.lock().map(|g| g.enabled).unwrap_or(false);
        if !enabled {
            continue;
        }
        let payload = json!({
            "service": "pokat-remote",
            "hostname": detect_hostname(),
            "port": http_port,
            "version": env!("CARGO_PKG_VERSION"),
            "ips": detect_lan_ips(),
        })
        .to_string();
        let _ = socket.send_to(payload.as_bytes(), peer).await;
    }
}

#[derive(Debug)]
struct ParsedRequest {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn parse_http_head(raw: &str) -> Option<(String, String, HashMap<String, String>, HashMap<String, String>)> {
    let mut lines = raw.split("\r\n");
    let req_line = lines.next()?;
    let mut parts = req_line.split_whitespace();
    let method = parts.next()?.to_uppercase();
    let target = parts.next()?;
    let (path, query_str) = match target.split_once('?') {
        Some((p, q)) => (p.to_string(), q),
        None => (target.to_string(), ""),
    };
    let mut query = HashMap::new();
    for pair in query_str.split('&') {
        if pair.is_empty() {
            continue;
        }
        if let Some((k, v)) = pair.split_once('=') {
            query.insert(k.to_lowercase(), v.to_string());
        } else {
            query.insert(pair.to_lowercase(), String::new());
        }
    }
    let mut headers = HashMap::new();
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            headers.insert(k.trim().to_lowercase(), v.trim().to_string());
        }
    }
    Some((method, path, query, headers))
}

async fn read_http_request(stream: &mut TcpStream) -> Result<ParsedRequest, String> {
    let mut buf = Vec::with_capacity(4096);
    let mut temp = [0u8; 4096];
    let header_end = loop {
        let n = tokio::time::timeout(Duration::from_secs(15), stream.read(&mut temp))
            .await
            .map_err(|_| "timeout")?
            .map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("eof".to_string());
        }
        buf.extend_from_slice(&temp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if buf.len() > MAX_HEADER_BYTES {
            return Err("header_too_large".to_string());
        }
    };

    let head_str = String::from_utf8_lossy(&buf[..header_end]).to_string();
    let (method, path, query, headers) =
        parse_http_head(&head_str).ok_or_else(|| "bad_request".to_string())?;

    let content_length = headers
        .get("content-length")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_BODY_BYTES {
        return Err("body_too_large".to_string());
    }

    let mut body = buf[(header_end + 4)..].to_vec();
    while body.len() < content_length {
        let n = tokio::time::timeout(Duration::from_secs(20), stream.read(&mut temp))
            .await
            .map_err(|_| "timeout")?
            .map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        body.extend_from_slice(&temp[..n]);
        if body.len() > MAX_BODY_BYTES {
            return Err("body_too_large".to_string());
        }
    }
    body.truncate(content_length);

    Ok(ParsedRequest {
        method,
        path,
        query,
        headers,
        body,
    })
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn verify_bearer_token(auth_header: Option<&str>, expected_token: &str) -> bool {
    let Some(hdr) = auth_header else {
        return false;
    };
    let Some(provided) = hdr.strip_prefix("Bearer ").or_else(|| hdr.strip_prefix("bearer ")) else {
        return false;
    };
    let provided = provided.trim();
    !provided.is_empty() && constant_time_eq(provided, expected_token)
}

fn check_pair_pin(input_pin: &str) -> Result<String, (u16, String)> {
    let mut guard = STATE.lock().map_err(|_| (500, "내부 상태 오류".to_string()))?;
    if !guard.enabled {
        return Err((403, "PC 모바일 리모트가 꺼져 있습니다.".to_string()));
    }
    let now = Instant::now();
    guard
        .failed_attempts
        .retain(|t| now.duration_since(*t).as_secs() < PAIR_WINDOW_SECS);
    if guard.failed_attempts.len() >= MAX_PAIR_FAILURES {
        return Err((
            429,
            "PIN 입력 실패가 너무 많습니다. 1분 후 다시 시도하세요.".to_string(),
        ));
    }
    if constant_time_eq(input_pin.trim(), &guard.pin) {
        guard.failed_attempts.clear();
        Ok(guard.token.clone())
    } else {
        guard.failed_attempts.push(now);
        Err((401, "페어링 PIN이 올바르지 않습니다.".to_string()))
    }
}

async fn write_json(stream: &mut TcpStream, status: u16, reason: &str, value: &Value) {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    let header = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json; charset=utf-8\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(header.as_bytes()).await;
    let _ = stream.write_all(&body).await;
    let _ = stream.flush().await;
}

async fn handle_connection(mut stream: TcpStream) -> Result<(), String> {
    let req = read_http_request(&mut stream).await?;

    if req.method == "OPTIONS" {
        let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = stream.write_all(resp.as_bytes()).await;
        return Ok(());
    }

    let (enabled, allow_control, expected_token, port) = {
        let g = STATE.lock().map_err(|_| "lock")?;
        (g.enabled, g.allow_control, g.token.clone(), g.port)
    };

    if req.path == "/api/remote/ping" && req.method == "GET" {
        write_json(
            &mut stream,
            200,
            "OK",
            &json!({
                "ok": true,
                "service": "pokat-remote",
                "hostname": detect_hostname(),
                "version": env!("CARGO_PKG_VERSION"),
                "port": port,
                "enabled": enabled,
                "requiresPairing": true,
            }),
        )
        .await;
        return Ok(());
    }

    if !enabled {
        write_json(
            &mut stream,
            403,
            "Forbidden",
            &json!({ "ok": false, "error": "PC에서 모바일 리모트가 꺼져 있습니다." }),
        )
        .await;
        return Ok(());
    }

    if req.path == "/api/remote/pair" && req.method == "POST" {
        let body_json: Value = serde_json::from_slice(&req.body).unwrap_or(json!({}));
        let pin = body_json.get("pin").and_then(|v| v.as_str()).unwrap_or("");
        match check_pair_pin(pin) {
            Ok(token) => {
                write_json(
                    &mut stream,
                    200,
                    "OK",
                    &json!({
                        "ok": true,
                        "token": token,
                        "hostname": detect_hostname(),
                        "port": port,
                        "allowControl": allow_control,
                    }),
                )
                .await;
            }
            Err((code, msg)) => {
                let reason = match code {
                    429 => "Too Many Requests",
                    403 => "Forbidden",
                    _ => "Unauthorized",
                };
                write_json(&mut stream, code, reason, &json!({ "ok": false, "error": msg })).await;
            }
        }
        return Ok(());
    }

    // All endpoints below require Bearer token auth
    let auth_hdr = req.headers.get("authorization").map(|s| s.as_str());
    if !verify_bearer_token(auth_hdr, &expected_token) {
        write_json(
            &mut stream,
            401,
            "Unauthorized",
            &json!({ "ok": false, "error": "인증이 필요합니다. PC 페어링 PIN으로 다시 연결하세요." }),
        )
        .await;
        return Ok(());
    }

    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/api/remote/status") => {
            let hw = detect_hardware_profile();
            let (sw, sh) = win32::get_screen_metrics();
            let active_win = win32::get_foreground_window_title();
            let s = storage::load_settings();
            let active_provider = s["provider"].as_str().unwrap_or("local");
            let local_models = crate::local_engine::list_installed_models(
                &crate::local_engine::resolve_storage_root(None),
            );
            let ollama = fetch_local_ollama_models().await;
            let (use_local, active_model, models_out, reachable) =
                if active_provider == "local" || (!ollama.0 && !local_models.is_empty()) {
                    let am = s["providers"]["local"]["model"]
                        .as_str()
                        .filter(|m| !m.is_empty())
                        .unwrap_or(&hw.recommended_model)
                        .to_string();
                    (true, am, local_models, true)
                } else {
                    let am = s["providers"]["ollama"]["model"]
                        .as_str()
                        .filter(|m| !m.is_empty())
                        .unwrap_or(&hw.recommended_model)
                        .to_string();
                    (false, am, ollama.1, ollama.0)
                };
            write_json(
                &mut stream,
                200,
                "OK",
                &json!({
                    "ok": true,
                    "hostname": detect_hostname(),
                    "version": env!("CARGO_PKG_VERSION"),
                    "allowControl": allow_control,
                    "screenWidth": sw,
                    "screenHeight": sh,
                    "activeWindow": active_win,
                    "hardware": hw,
                    "engine": if use_local { "local" } else { "ollama" },
                    "activeModel": active_model,
                    "ollamaReachable": reachable,
                    "ollamaModels": models_out,
                }),
            )
            .await;
        }
        ("GET", "/api/remote/screen") => {
            let width = req
                .query
                .get("width")
                .and_then(|s| s.parse::<u32>().ok())
                .unwrap_or(1080)
                .clamp(320, 1600);
            let grid = req
                .query
                .get("grid")
                .map(|s| s == "1" || s.eq_ignore_ascii_case("true"))
                .unwrap_or(false);
            match tokio::task::spawn_blocking(move || win32::capture_screen_jpeg(width, grid)).await
            {
                Ok(Ok(cap)) => {
                    write_json(&mut stream, 200, "OK", &json!({
                        "ok": true,
                        "imageBase64": cap.image_base64,
                        "mimeType": cap.mime_type,
                        "screenWidth": cap.screen_width,
                        "screenHeight": cap.screen_height,
                        "imageWidth": cap.image_width,
                        "imageHeight": cap.image_height,
                        "cursor": cap.cursor,
                        "activeWindow": cap.active_window,
                    }))
                    .await;
                }
                Ok(Err(e)) => {
                    write_json(&mut stream, 500, "Internal Server Error", &json!({ "ok": false, "error": e })).await;
                }
                Err(e) => {
                    write_json(&mut stream, 500, "Internal Server Error", &json!({ "ok": false, "error": e.to_string() })).await;
                }
            }
        }
        ("POST", "/api/remote/computer") => {
            if !allow_control {
                write_json(
                    &mut stream,
                    403,
                    "Forbidden",
                    &json!({ "ok": false, "error": "PC 설정에서 원격 제어가 꺼져 있습니다." }),
                )
                .await;
                return Ok(());
            }
            let payload: Value = serde_json::from_slice(&req.body).unwrap_or(json!({}));
            let res = handle_computer_action(&payload).await;
            match res {
                Ok(data) => write_json(&mut stream, 200, "OK", &json!({ "ok": true, "data": data })).await,
                Err(e) => write_json(&mut stream, 400, "Bad Request", &json!({ "ok": false, "error": e })).await,
            }
        }
        ("POST", "/api/remote/command") => {
            if !allow_control {
                write_json(
                    &mut stream,
                    403,
                    "Forbidden",
                    &json!({ "ok": false, "error": "PC 설정에서 원격 터미널 실행이 꺼져 있습니다." }),
                )
                .await;
                return Ok(());
            }
            let payload: Value = serde_json::from_slice(&req.body).unwrap_or(json!({}));
            let command = payload
                .get("command")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let force = payload.get("force").and_then(|v| v.as_bool()).unwrap_or(false);
            if command.is_empty() {
                write_json(&mut stream, 400, "Bad Request", &json!({ "ok": false, "error": "명령이 비어 있습니다." })).await;
                return Ok(());
            }
            let risk = terminal::classify_command_risk(&command);
            if is_blocked_remote_command(risk, force) {
                write_json(
                    &mut stream,
                    403,
                    "Forbidden",
                    &json!({
                        "ok": false,
                        "blocked": true,
                        "risk": risk,
                        "error": "고위험 명령은 보안상 원격 기본 실행이 차단됩니다."
                    }),
                )
                .await;
                return Ok(());
            }
            let cwd = payload.get("cwd").and_then(|v| v.as_str()).map(|s| s.to_string());
            let timeout_sec = payload.get("timeoutSec").and_then(|v| v.as_u64()).unwrap_or(30);
            let run_id = format!("remote-{}", generate_token_32().chars().take(8).collect::<String>());
            let out = terminal::run_terminal_command(None, run_id, command, cwd, Some(timeout_sec)).await;
            write_json(
                &mut stream,
                200,
                "OK",
                &json!({
                    "ok": out.exit_code.unwrap_or(-1) == 0 && !out.killed,
                    "stdout": out.stdout,
                    "stderr": out.stderr,
                    "exitCode": out.exit_code,
                    "durationMs": out.duration_ms,
                    "risk": out.risk,
                    "killed": out.killed,
                }),
            )
            .await;
        }
        ("POST", "/api/remote/ollama/chat") => {
            proxy_ollama_chat(&mut stream, &req.body).await;
        }
        _ => {
            write_json(
                &mut stream,
                404,
                "Not Found",
                &json!({ "ok": false, "error": "알 수 없는 리모트 엔드포인트입니다." }),
            )
            .await;
        }
    }
    Ok(())
}

pub fn is_blocked_remote_command(risk: &str, force: bool) -> bool {
    risk == "high_risk" && !force
}

async fn handle_computer_action(payload: &Value) -> Result<Value, String> {
    win32::clear_emergency_stop();
    let action = payload
        .get("action")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_lowercase();
    let mode = payload
        .get("mode")
        .and_then(|v| v.as_str())
        .unwrap_or("normalized");
    match action.as_str() {
        "move" => {
            let x = payload.get("x").and_then(|v| v.as_f64()).unwrap_or(500.0);
            let y = payload.get("y").and_then(|v| v.as_f64()).unwrap_or(500.0);
            win32::mouse_move(x, y, mode).await
        }
        "click" => {
            let x = payload.get("x").and_then(|v| v.as_f64()).unwrap_or(500.0);
            let y = payload.get("y").and_then(|v| v.as_f64()).unwrap_or(500.0);
            let button = payload.get("button").and_then(|v| v.as_str()).unwrap_or("left");
            let dbl = payload.get("doubleClick").and_then(|v| v.as_bool()).unwrap_or(false);
            win32::mouse_click(x, y, button, dbl, mode).await
        }
        "double_click" => {
            let x = payload.get("x").and_then(|v| v.as_f64()).unwrap_or(500.0);
            let y = payload.get("y").and_then(|v| v.as_f64()).unwrap_or(500.0);
            win32::mouse_click(x, y, "left", true, mode).await
        }
        "right_click" => {
            let x = payload.get("x").and_then(|v| v.as_f64()).unwrap_or(500.0);
            let y = payload.get("y").and_then(|v| v.as_f64()).unwrap_or(500.0);
            win32::mouse_click(x, y, "right", false, mode).await
        }
        "scroll" => {
            let delta = payload.get("deltaY").and_then(|v| v.as_f64()).unwrap_or(-3.0);
            let x = payload.get("x").and_then(|v| v.as_f64());
            let y = payload.get("y").and_then(|v| v.as_f64());
            win32::mouse_scroll(delta, x, y, mode).await
        }
        "type" => {
            let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("");
            let enter = payload.get("pressEnter").and_then(|v| v.as_bool()).unwrap_or(false);
            win32::keyboard_type(text, enter).await
        }
        "hotkey" => {
            let keys: Vec<String> = payload
                .get("keys")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.to_string()))
                        .collect()
                })
                .unwrap_or_default();
            if keys.is_empty() {
                return Err("keys 배열이 비어 있습니다.".to_string());
            }
            win32::keyboard_hotkey(keys).await
        }
        "open_app" => {
            let target = payload
                .get("target")
                .or_else(|| payload.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let args = payload.get("args").and_then(|v| v.as_str());
            let msg = win32::open_app_or_url(target, args)?;
            Ok(json!({ "message": msg }))
        }
        "list_windows" => Ok(json!({ "windows": win32::list_visible_windows() })),
        "focus_window" => {
            let title = payload.get("title").and_then(|v| v.as_str()).unwrap_or("");
            Ok(win32::focus_window(title))
        }
        "system_control" => {
            let sub = payload.get("subAction").and_then(|v| v.as_str()).unwrap_or("");
            let msg = win32::system_control(sub).await?;
            Ok(json!({ "message": msg }))
        }
        "clipboard_read" => {
            let text = win32::clipboard_read()?;
            Ok(json!({ "text": text }))
        }
        "clipboard_write" => {
            let text = payload.get("text").and_then(|v| v.as_str()).unwrap_or("");
            win32::clipboard_write(text)?;
            Ok(json!({ "copied": true }))
        }
        "stop" => {
            win32::trigger_emergency_stop();
            Ok(json!({ "stopped": true }))
        }
        _ => Err(format!("지원하지 않는 원격 동작입니다: {action}")),
    }
}

fn ollama_base_url() -> String {
    let s = storage::load_settings();
    s.get("providers")
        .and_then(|p| p.get("ollama"))
        .and_then(|o| o.get("baseUrl"))
        .and_then(|u| u.as_str())
        .map(|u| u.trim().trim_end_matches('/').to_string())
        .filter(|u| !u.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:11434".to_string())
}

async fn fetch_local_ollama_models() -> (bool, Vec<String>) {
    let url = format!("{}/api/tags", ollama_base_url());
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
    else {
        return (false, Vec::new());
    };
    let Ok(resp) = client.get(&url).send().await else {
        return (false, Vec::new());
    };
    if !resp.status().is_success() {
        return (false, Vec::new());
    }
    let Ok(val) = resp.json::<Value>().await else {
        return (true, Vec::new());
    };
    let models = val
        .get("models")
        .and_then(|m| m.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|it| it.get("name").and_then(|n| n.as_str()).map(|s| s.to_string()))
                .filter(|name| !name.to_lowercase().trim_end_matches(":latest").ends_with("-think"))
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    (true, models)
}

fn translate_ollama_chat_to_openai(req_json: &Value) -> Value {
    let model = req_json["model"].as_str().unwrap_or("pebble-pro");
    let mut oai_msgs: Vec<Value> = Vec::new();
    if let Some(arr) = req_json["messages"].as_array() {
        for m in arr {
            let role = m["role"].as_str().unwrap_or("user");
            let content = m["content"].as_str().unwrap_or("");
            match role {
                "assistant" => {
                    let mut obj = json!({
                        "role": "assistant",
                        "content": if content.is_empty() { Value::Null } else { json!(content) }
                    });
                    if let Some(tcs) = m["tool_calls"].as_array() {
                        if !tcs.is_empty() {
                            let calls: Vec<Value> = tcs
                                .iter()
                                .enumerate()
                                .map(|(i, tc)| {
                                    let fn_name = tc["function"]["name"].as_str().unwrap_or("");
                                    let args_val = &tc["function"]["arguments"];
                                    let args_str = match args_val {
                                        Value::String(s) => s.clone(),
                                        Value::Null => "{}".to_string(),
                                        other => serde_json::to_string(other).unwrap_or_else(|_| "{}".to_string()),
                                    };
                                    let id = tc["id"].as_str().map(String::from).unwrap_or_else(|| format!("call_{i}"));
                                    json!({
                                        "id": id,
                                        "type": "function",
                                        "function": { "name": fn_name, "arguments": args_str }
                                    })
                                })
                                .collect();
                            obj.as_object_mut().unwrap().insert("tool_calls".to_string(), Value::Array(calls));
                        }
                    }
                    oai_msgs.push(obj);
                }
                "tool" => {
                    let call_id = m["tool_call_id"].as_str().or_else(|| m["tool_name"].as_str()).unwrap_or("call_0");
                    oai_msgs.push(json!({
                        "role": "tool",
                        "tool_call_id": call_id,
                        "content": content,
                    }));
                }
                _ => {
                    oai_msgs.push(json!({ "role": role, "content": content }));
                }
            }
        }
    }
    let think_on = req_json["think"].as_bool().unwrap_or(false);
    let num_predict = req_json["options"]["num_predict"].as_i64().unwrap_or(if think_on { 4096 } else { 2048 });
    let temp = req_json["options"]["temperature"].as_f64().unwrap_or(0.2);
    let mut out = json!({
        "model": model,
        "messages": oai_msgs,
        "stream": true,
        "temperature": temp,
        "max_tokens": num_predict,
        "chat_template_kwargs": { "enable_thinking": think_on },
        "reasoning_effort": if think_on { "medium" } else { "none" },
        "reasoning_budget_tokens": if think_on { num_predict.min(2048) } else { 0 },
    });
    if let Some(tools) = req_json["tools"].as_array() {
        if !tools.is_empty() {
            out.as_object_mut().unwrap().insert("tools".to_string(), Value::Array(tools.clone()));
        }
    }
    out
}

async fn write_chunked_ndjson(stream: &mut TcpStream, value: &Value) -> bool {
    let Ok(mut bytes) = serde_json::to_vec(value) else {
        return false;
    };
    bytes.push(b'\n');
    let prefix = format!("{:x}\r\n", bytes.len());
    if stream.write_all(prefix.as_bytes()).await.is_err() {
        return false;
    }
    if stream.write_all(&bytes).await.is_err() {
        return false;
    }
    if stream.write_all(b"\r\n").await.is_err() {
        return false;
    }
    let _ = stream.flush().await;
    true
}

async fn proxy_local_engine_as_ollama_ndjson(stream: &mut TcpStream, req_json: &Value) {
    let requested = req_json["model"].as_str().unwrap_or("pebble-pro").to_string();
    let storage_root = crate::local_engine::resolve_storage_root(None);
    let base_url = match crate::local_engine::ensure_server_running_for_model(&storage_root, &requested).await {
        Ok(u) => u,
        Err(e) => {
            write_json(stream, 502, "Bad Gateway", &json!({ "ok": false, "error": e })).await;
            return;
        }
    };
    let oai_body = translate_ollama_chat_to_openai(req_json);
    let Ok(client) = reqwest::Client::builder().connect_timeout(Duration::from_secs(5)).build() else {
        write_json(stream, 500, "Internal Server Error", &json!({ "ok": false, "error": "내장 AI 클라이언트 초기화 실패" })).await;
        return;
    };
    let resp = match client.post(format!("{base_url}/v1/chat/completions")).json(&oai_body).send().await {
        Ok(r) => r,
        Err(e) => {
            write_json(stream, 502, "Bad Gateway", &json!({ "ok": false, "error": format!("내장 AI 연결 실패: {e}") })).await;
            return;
        }
    };
    if !resp.status().is_success() {
        let code = resp.status().as_u16();
        let reason = resp.status().canonical_reason().unwrap_or("Error");
        let err_text = resp.text().await.unwrap_or_default();
        write_json(stream, code, reason, &json!({ "ok": false, "error": err_text })).await;
        return;
    }

    let head = "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson; charset=utf-8\r\nAccess-Control-Allow-Origin: *\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
    if stream.write_all(head.as_bytes()).await.is_err() {
        return;
    }

    let mut buf = String::new();
    let mut partial_calls: std::collections::BTreeMap<usize, (String, String)> = std::collections::BTreeMap::new();
    let mut byte_stream = resp.bytes_stream();
    while let Some(chunk_res) = byte_stream.next().await {
        let Ok(bytes) = chunk_res else { break };
        buf.push_str(&String::from_utf8_lossy(&bytes));
        while let Some(nl) = buf.find('\n') {
            let line = buf[..nl].trim().to_string();
            buf = buf[nl + 1..].to_string();
            let Some(data) = line.strip_prefix("data:") else { continue };
            let trimmed = data.trim();
            if trimmed.is_empty() || trimmed == "[DONE]" {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(trimmed) else { continue };
            let delta = &v["choices"][0]["delta"];
            if let Some(th) = delta["reasoning_content"].as_str().or_else(|| delta["reasoning"].as_str()) {
                if !th.is_empty() {
                    let _ = write_chunked_ndjson(stream, &json!({
                        "model": requested,
                        "message": { "role": "assistant", "content": "", "thinking": th },
                        "done": false
                    })).await;
                }
            }
            if let Some(txt) = delta["content"].as_str() {
                if !txt.is_empty() {
                    let _ = write_chunked_ndjson(stream, &json!({
                        "model": requested,
                        "message": { "role": "assistant", "content": txt },
                        "done": false
                    })).await;
                }
            }
            if let Some(tcs) = delta["tool_calls"].as_array() {
                for (pos, tc) in tcs.iter().enumerate() {
                    let idx = tc["index"].as_u64().map(|n| n as usize).unwrap_or(pos);
                    let entry = partial_calls.entry(idx).or_insert_with(|| (String::new(), String::new()));
                    if let Some(nm) = tc["function"]["name"].as_str() {
                        entry.0.push_str(nm);
                    }
                    if let Some(ag) = tc["function"]["arguments"].as_str() {
                        entry.1.push_str(ag);
                    } else if tc["function"]["arguments"].is_object() {
                        entry.1 = tc["function"]["arguments"].to_string();
                    }
                }
            }
        }
    }

    if !partial_calls.is_empty() {
        let calls: Vec<Value> = partial_calls
            .into_values()
            .filter(|(n, _)| !n.is_empty())
            .map(|(n, a)| {
                let parsed = serde_json::from_str::<Value>(&a).unwrap_or_else(|_| json!({}));
                json!({ "function": { "name": n, "arguments": parsed } })
            })
            .collect();
        if !calls.is_empty() {
            let _ = write_chunked_ndjson(stream, &json!({
                "model": requested,
                "message": { "role": "assistant", "content": "", "tool_calls": calls },
                "done": false
            })).await;
        }
    }

    let _ = write_chunked_ndjson(stream, &json!({
        "model": requested,
        "message": { "role": "assistant", "content": "" },
        "done": true
    })).await;
    let _ = stream.write_all(b"0\r\n\r\n").await;
    let _ = stream.flush().await;
}

async fn proxy_ollama_chat(stream: &mut TcpStream, body: &[u8]) {
    let s = storage::load_settings();
    let active_provider = s["provider"].as_str().unwrap_or("local");
    let req_json: Value = serde_json::from_slice(body).unwrap_or_else(|_| json!({}));
    let req_model = req_json["model"].as_str().unwrap_or("pebble-pro");
    let local_root = crate::local_engine::resolve_storage_root(None);
    let has_local_model = crate::local_engine::resolve_model_files(&local_root, req_model).is_some();

    if active_provider == "local" && has_local_model {
        proxy_local_engine_as_ollama_ndjson(stream, &req_json).await;
        return;
    }

    let url = format!("{}/api/chat", ollama_base_url());
    let Ok(client) = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(5))
        .build()
    else {
        write_json(
            stream,
            500,
            "Internal Server Error",
            &json!({ "ok": false, "error": "Ollama 클라이언트 초기화 실패" }),
        )
        .await;
        return;
    };

    let resp = match client
        .post(&url)
        .header("Content-Type", "application/json")
        .body(body.to_vec())
        .send()
        .await
    {
        Ok(r) => r,
        Err(e) => {
            if has_local_model {
                proxy_local_engine_as_ollama_ndjson(stream, &req_json).await;
                return;
            }
            write_json(
                stream,
                502,
                "Bad Gateway",
                &json!({ "ok": false, "error": format!("PC AI 엔진 연결 실패: {e}") }),
            )
            .await;
            return;
        }
    };

    let status = resp.status();
    if !status.is_success() {
        let err_text = resp.text().await.unwrap_or_default();
        write_json(
            stream,
            status.as_u16(),
            status.canonical_reason().unwrap_or("Error"),
            &json!({ "ok": false, "error": err_text }),
        )
        .await;
        return;
    }

    let head = "HTTP/1.1 200 OK\r\nContent-Type: application/x-ndjson; charset=utf-8\r\nAccess-Control-Allow-Origin: *\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
    if stream.write_all(head.as_bytes()).await.is_err() {
        return;
    }

    let mut byte_stream = resp.bytes_stream();
    while let Some(chunk_res) = byte_stream.next().await {
        match chunk_res {
            Ok(bytes) if !bytes.is_empty() => {
                let prefix = format!("{:x}\r\n", bytes.len());
                if stream.write_all(prefix.as_bytes()).await.is_err() {
                    break;
                }
                if stream.write_all(&bytes).await.is_err() {
                    break;
                }
                if stream.write_all(b"\r\n").await.is_err() {
                    break;
                }
                let _ = stream.flush().await;
            }
            Ok(_) => {}
            Err(_) => break,
        }
    }
    let _ = stream.write_all(b"0\r\n\r\n").await;
    let _ = stream.flush().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_6_digit_pin_and_hex_token() {
        let pin = generate_pin_6();
        assert_eq!(pin.len(), 6);
        assert!(pin.chars().all(|c| c.is_ascii_digit()));
        let tok = generate_token_32();
        assert_eq!(tok.len(), 32);
        assert!(tok.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn parses_http_head_and_query() {
        let raw = "GET /api/remote/screen?width=960&grid=1 HTTP/1.1\r\nHost: 127.0.0.1:17890\r\nAuthorization: Bearer abc123\r\n";
        let (method, path, query, headers) = parse_http_head(raw).unwrap();
        assert_eq!(method, "GET");
        assert_eq!(path, "/api/remote/screen");
        assert_eq!(query.get("width").map(|s| s.as_str()), Some("960"));
        assert_eq!(query.get("grid").map(|s| s.as_str()), Some("1"));
        assert_eq!(
            headers.get("authorization").map(|s| s.as_str()),
            Some("Bearer abc123")
        );
    }

    #[test]
    fn verifies_bearer_token_strictly() {
        assert!(verify_bearer_token(Some("Bearer secret1234567890"), "secret1234567890"));
        assert!(!verify_bearer_token(Some("Bearer wrong"), "secret1234567890"));
        assert!(!verify_bearer_token(Some("Basic secret1234567890"), "secret1234567890"));
        assert!(!verify_bearer_token(None, "secret1234567890"));
    }

    #[test]
    fn checks_pair_pin_and_blocks_high_risk_commands() {
        {
            let mut g = STATE.lock().unwrap();
            g.enabled = true;
            g.pin = "246810".to_string();
            g.token = "tokentest0123456789abcdef0123456".to_string();
            g.failed_attempts.clear();
        }
        assert!(check_pair_pin("000000").is_err());
        let ok = check_pair_pin("246810").unwrap();
        assert_eq!(ok, "tokentest0123456789abcdef0123456");

        assert!(is_blocked_remote_command("high_risk", false));
        assert!(!is_blocked_remote_command("high_risk", true));
        assert!(!is_blocked_remote_command("safe_read", false));
    }

    #[test]
    fn filters_loopback_and_link_local_ips() {
        assert!(is_usable_lan_ipv4("192.168.0.2"));
        assert!(is_usable_lan_ipv4("10.0.0.15"));
        assert!(!is_usable_lan_ipv4("127.0.0.1"));
        assert!(!is_usable_lan_ipv4("169.254.1.2"));
        assert!(!is_usable_lan_ipv4("not-an-ip"));
    }

    #[test]
    fn translates_ollama_chat_request_to_local_llama_payload() {
        let req = json!({
            "model": "pebble-lite",
            "think": true,
            "options": { "temperature": 0.3, "num_predict": 2048 },
            "messages": [
                { "role": "user", "content": "check hostname" },
                { "role": "assistant", "content": "", "tool_calls": [{ "function": { "name": "pc_status", "arguments": {} } }] },
                { "role": "tool", "tool_name": "pc_status", "content": "{\"ok\":true}" }
            ],
            "tools": [{ "type": "function", "function": { "name": "pc_status", "parameters": { "type": "object" } } }]
        });
        let oai = translate_ollama_chat_to_openai(&req);
        assert_eq!(oai["model"].as_str(), Some("pebble-lite"));
        assert_eq!(oai["stream"].as_bool(), Some(true));
        assert_eq!(oai["chat_template_kwargs"]["enable_thinking"].as_bool(), Some(true));
        assert_eq!(oai["messages"][2]["role"].as_str(), Some("tool"));
        assert_eq!(oai["tools"][0]["function"]["name"].as_str(), Some("pc_status"));
    }
}
