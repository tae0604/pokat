use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::net::TcpListener;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicI64, AtomicUsize, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "windows")]
use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

use crate::hardware::detect_hardware_profile;
use crate::ollama_manager::OllamaProgressEvent;
use crate::pebble::{find_pebble_spec, PEBBLE_SPECS};
use crate::storage;

pub const DEFAULT_LOCAL_ENGINE_PORT: u16 = 11435;
pub const LOCAL_PORT_MAX: u16 = 11449;
pub const OLLAMA_DEFAULT_PORT: u16 = 11434;
const LLAMA_RELEASES_API: &str =
    "https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8";
const FALLBACK_LLAMA_TAG: &str = "b13791";
const FALLBACK_VULKAN_URL: &str =
    "https://github.com/ggml-org/llama.cpp/releases/download/b13791/llama-b13791-bin-win-vulkan-x64.zip";
const FALLBACK_CPU_URL: &str =
    "https://github.com/ggml-org/llama.cpp/releases/download/b13791/llama-b13791-bin-win-cpu-x64.zip";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static LOCAL_BOOTSTRAP_RUNNING: AtomicBool = AtomicBool::new(false);
static LOCAL_BOOTSTRAP_CANCELLED: AtomicBool = AtomicBool::new(false);
static LAST_ACTIVITY_MS: AtomicI64 = AtomicI64::new(0);
static ACTIVE_INFLIGHT: AtomicUsize = AtomicUsize::new(0);

pub fn touch_activity() {
    LAST_ACTIVITY_MS.store(chrono::Utc::now().timestamp_millis(), Ordering::SeqCst);
}

pub fn mark_llm_activity_start() {
    ACTIVE_INFLIGHT.fetch_add(1, Ordering::SeqCst);
    touch_activity();
}

pub fn mark_llm_activity_end() {
    let prev = ACTIVE_INFLIGHT.load(Ordering::SeqCst);
    if prev > 0 {
        ACTIVE_INFLIGHT.fetch_sub(1, Ordering::SeqCst);
    }
    touch_activity();
}

pub fn is_managed_server_active() -> bool {
    MANAGED_SERVER.lock().ok().and_then(|g| g.as_ref().map(|_| true)).unwrap_or(false)
}

pub fn idle_seconds() -> i64 {
    let last = LAST_ACTIVITY_MS.load(Ordering::SeqCst);
    if last <= 0 {
        return 0;
    }
    let now = chrono::Utc::now().timestamp_millis();
    ((now - last).max(0)) / 1000
}

pub fn spawn_idle_reaper(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(30));
        let mut was_in_game = false;
        loop {
            interval.tick().await;
            let settings = storage::load_settings();
            let in_game = crate::power::should_defer_ai_now(&settings);

            if is_managed_server_active() && ACTIVE_INFLIGHT.load(Ordering::SeqCst) == 0 {
                let idle_min = settings["idleUnloadMinutes"].as_u64().unwrap_or(15);
                let elapsed_ms = {
                    let last = LAST_ACTIVITY_MS.load(Ordering::SeqCst);
                    if last <= 0 {
                        0
                    } else {
                        chrono::Utc::now().timestamp_millis().saturating_sub(last)
                    }
                };
                let should_unload_idle =
                    idle_min > 0 && elapsed_ms >= (idle_min as i64) * 60_000;
                let should_unload_game = in_game && elapsed_ms >= 30_000;
                if should_unload_idle || should_unload_game {
                    let reason = if should_unload_game {
                        "game_fullscreen"
                    } else {
                        "idle"
                    };
                    stop_local_engine();
                    let _ = app.emit(
                        "pokat:local-engine-unloaded",
                        json!({
                            "reason": reason,
                            "freedAt": chrono::Utc::now().timestamp_millis(),
                        }),
                    );
                }
            }

            if was_in_game && !in_game {
                let deferred = crate::power::take_deferred_events();
                if !deferred.is_empty() {
                    let lines: Vec<String> = deferred
                        .iter()
                        .map(|d| format!("- [{}] {}: {}", d.source, d.title, d.detail))
                        .collect();
                    let summary = format!(
                        "게임 또는 전체화면 작업 중 {}건의 알림을 보류했습니다.",
                        deferred.len()
                    );
                    let message = format!("{summary}\n\n{}", lines.join("\n"));
                    let _ = storage::append_activity_item(
                        "turn",
                        "게임 중 도착한 항목 요약",
                        &summary,
                        "info",
                        false,
                        None,
                    )
                    .map(|updated| {
                        let _ = app.emit("pokat:activity-updated", updated);
                    });
                    let _ = app.emit(
                        "pokat:proactive-event",
                        json!({
                            "kind": "game_summary",
                            "title": "게임 중 도착한 항목 요약",
                            "message": message,
                            "findings": lines,
                            "severity": "info",
                            "createdAt": chrono::Utc::now().timestamp_millis(),
                        }),
                    );
                }
            }
            was_in_game = in_game;
        }
    });
}

#[derive(Debug, Clone)]
struct ManagedServer {
    pid: u32,
    port: u16,
    model_id: String,
    backend: String,
}

static MANAGED_SERVER: LazyLock<Mutex<Option<ManagedServer>>> = LazyLock::new(|| Mutex::new(None));

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalEngineStatus {
    pub running: bool,
    pub engine_installed: bool,
    pub engine_path: Option<String>,
    pub backend: String,
    pub base_url: String,
    pub port: u16,
    pub active_model: Option<String>,
    pub models_dir: String,
    pub installed_models: Vec<String>,
    pub recommended_model: String,
    pub recommended_ready: bool,
    pub bootstrapping: bool,
    pub external_ollama_running: bool,
    pub external_ollama_models: Vec<String>,
}

pub fn resolve_storage_root(custom: Option<&str>) -> PathBuf {
    if let Some(c) = custom {
        if !c.trim().is_empty() {
            return PathBuf::from(c.trim());
        }
    }
    let settings = storage::load_settings();
    if let Some(s) = settings["localStorageDir"].as_str() {
        if !s.trim().is_empty() {
            return PathBuf::from(s.trim());
        }
    }
    if let Some(s) = settings["ollamaStorageDir"].as_str() {
        if !s.trim().is_empty() {
            return PathBuf::from(s.trim());
        }
    }
    PathBuf::from(detect_hardware_profile().recommended_storage_dir)
}

fn candidate_storage_roots(primary: &Path) -> Vec<PathBuf> {
    let mut roots = vec![primary.to_path_buf()];
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
        }
    }
    if let Some(local_data) = dirs::data_local_dir() {
        let p = local_data.join("PokatAI");
        if !roots.contains(&p) {
            roots.push(p);
        }
    }
    for letter in 'D'..='Z' {
        let p = PathBuf::from(format!("{letter}:\\PokatAI"));
        if p.exists() && !roots.contains(&p) {
            roots.push(p);
        }
    }
    roots
}

fn find_exe_in_dir(dir: &Path) -> Option<PathBuf> {
    let direct = dir.join("llama-server.exe");
    if direct.exists() {
        return Some(direct);
    }
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                let nested = p.join("llama-server.exe");
                if nested.exists() {
                    return Some(nested);
                }
            }
        }
    }
    None
}

pub fn find_llama_server(storage_root: &Path) -> Option<PathBuf> {
    for root in candidate_storage_roots(storage_root) {
        let eng = root.join("engine");
        if let Some(found) = find_exe_in_dir(&eng) {
            return Some(found);
        }
    }
    None
}

fn read_engine_backend_meta(engine_exe: &Path) -> String {
    if let Some(dir) = engine_exe.parent() {
        for candidate in [dir.join("engine-meta.json"), dir.parent().unwrap_or(dir).join("engine-meta.json")] {
            if let Ok(raw) = fs::read_to_string(&candidate) {
                if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                    if let Some(b) = v["backend"].as_str() {
                        if b == "vulkan" || b == "cpu" {
                            return b.to_string();
                        }
                    }
                }
            }
        }
    }
    if has_vulkan_runtime() {
        "vulkan".to_string()
    } else {
        "cpu".to_string()
    }
}

pub fn has_vulkan_runtime() -> bool {
    Path::new(r"C:\Windows\System32\vulkan-1.dll").exists()
}

pub fn select_llama_release_asset(
    releases: &[Value],
    prefer_vulkan: bool,
) -> Option<(String, String, String)> {
    let want_substr = if prefer_vulkan {
        "bin-win-vulkan-x64.zip"
    } else {
        "bin-win-cpu-x64.zip"
    };
    let backend = if prefer_vulkan { "vulkan" } else { "cpu" };
    for rel in releases {
        let tag = rel["tag_name"].as_str().unwrap_or("").trim().to_string();
        let Some(assets) = rel["assets"].as_array() else {
            continue;
        };
        for asset in assets {
            let name = asset["name"].as_str().unwrap_or("");
            if name.ends_with(want_substr) {
                if let Some(url) = asset["browser_download_url"].as_str() {
                    if url.starts_with("https://") {
                        return Some((tag, url.to_string(), backend.to_string()));
                    }
                }
            }
        }
    }
    None
}

async fn resolve_engine_download_target(prefer_vulkan: bool) -> (String, String, String) {
    if let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(12))
        .user_agent("Pokat")
        .build()
    {
        if let Ok(res) = client.get(LLAMA_RELEASES_API).send().await {
            if res.status().is_success() {
                if let Ok(Value::Array(releases)) = res.json::<Value>().await {
                    if let Some(found) = select_llama_release_asset(&releases, prefer_vulkan) {
                        return found;
                    }
                    if prefer_vulkan {
                        if let Some(cpu) = select_llama_release_asset(&releases, false) {
                            return cpu;
                        }
                    }
                }
            }
        }
    }
    if prefer_vulkan {
        (
            FALLBACK_LLAMA_TAG.to_string(),
            FALLBACK_VULKAN_URL.to_string(),
            "vulkan".to_string(),
        )
    } else {
        (
            FALLBACK_LLAMA_TAG.to_string(),
            FALLBACK_CPU_URL.to_string(),
            "cpu".to_string(),
        )
    }
}

pub fn pick_free_local_port(preferred: u16) -> u16 {
    let start = if preferred == OLLAMA_DEFAULT_PORT || preferred < 1024 {
        DEFAULT_LOCAL_ENGINE_PORT
    } else {
        preferred
    };
    for p in start..=LOCAL_PORT_MAX {
        if p == OLLAMA_DEFAULT_PORT {
            continue;
        }
        if TcpListener::bind(("127.0.0.1", p)).is_ok() {
            return p;
        }
    }
    for p in DEFAULT_LOCAL_ENGINE_PORT..=LOCAL_PORT_MAX {
        if p == OLLAMA_DEFAULT_PORT {
            continue;
        }
        if TcpListener::bind(("127.0.0.1", p)).is_ok() {
            return p;
        }
    }
    DEFAULT_LOCAL_ENGINE_PORT
}

pub fn normalize_model_slug(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .to_lowercase()
        .trim_end_matches(":latest")
        .trim_end_matches(".gguf")
        .to_string();
    let mut out = String::with_capacity(trimmed.len());
    for ch in trimmed.chars() {
        if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
            out.push(ch);
        } else if ch.is_whitespace() || ch == '/' || ch == ':' {
            out.push('-');
        }
    }
    let clean = out.trim_matches(|c| c == '-' || c == '.' || c == '_').to_string();
    if clean.is_empty() {
        "custom-model".to_string()
    } else {
        clean
    }
}

fn filter_gguf_model_names(filenames: &[String]) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for raw in filenames {
        let lower = raw.to_lowercase();
        if !lower.ends_with(".gguf")
            || lower.ends_with(".mmproj.gguf")
            || lower.contains("mmproj")
            || lower.ends_with(".part")
        {
            continue;
        }
        let stem = Path::new(raw)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("")
            .to_lowercase();
        if !stem.is_empty() && !found.contains(&stem) {
            found.push(stem);
        }
    }
    let mut ordered: Vec<String> = Vec::new();
    for spec in PEBBLE_SPECS {
        if found.iter().any(|x| x == spec.id) {
            ordered.push(spec.id.to_string());
        }
    }
    let mut extras: Vec<String> = found
        .into_iter()
        .filter(|x| !PEBBLE_SPECS.iter().any(|s| s.id == x))
        .collect();
    extras.sort();
    ordered.extend(extras);
    ordered
}

pub fn list_installed_models(storage_root: &Path) -> Vec<String> {
    let mut filenames: Vec<String> = Vec::new();
    for root in candidate_storage_roots(storage_root) {
        let gguf_dir = root.join("gguf");
        if let Ok(entries) = fs::read_dir(&gguf_dir) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    let is_ok = entry
                        .metadata()
                        .map(|m| m.is_file() && m.len() > 1_048_576)
                        .unwrap_or(false);
                    if is_ok && !filenames.iter().any(|f| f.eq_ignore_ascii_case(name)) {
                        filenames.push(name.to_string());
                    }
                }
            }
        }
    }
    filter_gguf_model_names(&filenames)
}

pub fn resolve_model_files(storage_root: &Path, model_id: &str) -> Option<(PathBuf, Option<PathBuf>)> {
    let slug = normalize_model_slug(model_id);
    for root in candidate_storage_roots(storage_root) {
        let dir = root.join("gguf");
        let main_path = dir.join(format!("{slug}.gguf"));
        if main_path.exists() {
            let mmproj = dir.join(format!("{slug}.mmproj.gguf"));
            let mm = if mmproj.exists() { Some(mmproj) } else { None };
            return Some((main_path, mm));
        }
    }
    None
}

fn free_disk_bytes(path: &Path) -> Option<u64> {
    #[cfg(target_os = "windows")]
    {
        let mut probe = path.to_path_buf();
        while !probe.exists() {
            if !probe.pop() {
                break;
            }
        }
        let s = probe.to_string_lossy();
        let root = if s.len() >= 2 && s.as_bytes()[1] == b':' {
            format!("{}:\\", &s[..1])
        } else {
            s.to_string()
        };
        let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
        let mut avail = 0u64;
        let mut total = 0u64;
        let mut total_free = 0u64;
        let ok = unsafe {
            GetDiskFreeSpaceExW(wide.as_ptr(), &mut avail, &mut total, &mut total_free)
        };
        if ok != 0 {
            return Some(avail);
        }
    }
    None
}

fn emit_local_progress(app: Option<&AppHandle>, ev: OllamaProgressEvent) {
    if let Some(h) = app {
        let _ = h.emit("pokat:ollama-progress", ev);
    }
}

fn format_local_download_msg(
    display_label: &str,
    is_mmproj: bool,
    dl_mb: f64,
    total_mb: f64,
) -> String {
    if is_mmproj {
        if total_mb > 0.0 {
            format!("{display_label} 비전 모듈 설치 중 ({dl_mb:.0}/{total_mb:.0} MB)")
        } else {
            format!("{display_label} 비전 모듈 준비 중...")
        }
    } else if total_mb > 0.0 {
        format!("{display_label} 모델 설치 중 ({dl_mb:.0}/{total_mb:.0} MB)")
    } else {
        format!("{display_label} 모델 준비 중...")
    }
}

fn check_cancelled() -> Result<(), String> {
    if LOCAL_BOOTSTRAP_CANCELLED.load(Ordering::SeqCst) {
        return Err("CANCELLED".to_string());
    }
    Ok(())
}

pub fn cancel_bootstrap() {
    LOCAL_BOOTSTRAP_CANCELLED.store(true, Ordering::SeqCst);
}

#[allow(clippy::too_many_arguments)]
async fn download_file_resumable(
    app: Option<&AppHandle>,
    url: &str,
    dest: &Path,
    phase: &str,
    model_id: &str,
    display_label: &str,
    is_mmproj: bool,
    pct_start: f64,
    pct_end: f64,
    engine_msg_override: Option<&str>,
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("폴더 생성 실패: {e}"))?;
    }
    let part_path = PathBuf::from(format!("{}.part", dest.to_string_lossy()));
    let mut existing_len: u64 = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .user_agent("Pokat")
        .build()
        .map_err(|e| e.to_string())?;

    let mut req = client.get(url);
    if existing_len > 0 {
        req = req.header("Range", format!("bytes={existing_len}-"));
    }

    let res = req
        .send()
        .await
        .map_err(|e| format!("다운로드 연결 실패: {e}"))?;

    let status = res.status();
    if status == reqwest::StatusCode::RANGE_NOT_SATISFIABLE && existing_len > 0 {
        fs::rename(&part_path, dest).map_err(|e| format!("파일 이동 실패: {e}"))?;
        return Ok(());
    }
    if !status.is_success() {
        return Err(format!("다운로드 HTTP 오류 ({status})"));
    }

    let is_partial = status == reqwest::StatusCode::PARTIAL_CONTENT;
    let total_bytes: u64 = if is_partial {
        res.headers()
            .get("content-range")
            .and_then(|h| h.to_str().ok())
            .and_then(|s| s.split('/').nth(1))
            .and_then(|n| n.trim().parse::<u64>().ok())
            .unwrap_or_else(|| existing_len + res.content_length().unwrap_or(0))
    } else {
        existing_len = 0;
        res.content_length().unwrap_or(0)
    };

    if total_bytes > existing_len {
        let remaining = total_bytes - existing_len;
        let headroom = 200 * 1_048_576_u64;
        if let Some(avail) = free_disk_bytes(dest.parent().unwrap_or(dest)) {
            if avail < remaining.saturating_add(headroom) {
                let need_gb = (remaining + headroom) as f64 / 1_073_741_824.0;
                let avail_gb = avail as f64 / 1_073_741_824.0;
                return Err(format!(
                    "저장 공간이 부족합니다. 필요: 약 {need_gb:.1} GB, 여유: {avail_gb:.1} GB"
                ));
            }
        }
    }

    let mut file = if is_partial {
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&part_path)
            .map_err(|e| format!("임시 파일 열기 실패: {e}"))?
    } else {
        File::create(&part_path).map_err(|e| format!("임시 파일 생성 실패: {e}"))?
    };

    let mut downloaded = existing_len;
    let started = Instant::now();
    let started_bytes = existing_len;
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if let Err(e) = check_cancelled() {
            let _ = file.flush();
            return Err(e);
        }
        let chunk = chunk_res.map_err(|e| format!("다운로드 스트림 오류: {e}"))?;
        file.write_all(&chunk)
            .map_err(|e| format!("디스크 쓰기 실패: {e}"))?;
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(160) {
            last_emit = Instant::now();
            let total_mb = (total_bytes as f64 / 1_048_576.0 * 10.0).round() / 10.0;
            let dl_mb = (downloaded as f64 / 1_048_576.0 * 10.0).round() / 10.0;
            let session_dl = downloaded.saturating_sub(started_bytes) as f64 / 1_048_576.0;
            let secs = started.elapsed().as_secs_f64().max(0.1);
            let speed = (session_dl / secs * 10.0).round() / 10.0;
            let frac = if total_bytes > 0 {
                (downloaded as f64 / total_bytes as f64).clamp(0.0, 1.0)
            } else {
                0.15
            };
            let pct = pct_start + frac * (pct_end - pct_start);
            let msg = if let Some(prefix) = engine_msg_override {
                if total_mb > 0.0 {
                    format!("{prefix} ({dl_mb:.0}/{total_mb:.0} MB)")
                } else {
                    format!("{prefix}...")
                }
            } else {
                format_local_download_msg(display_label, is_mmproj, dl_mb, total_mb)
            };

            emit_local_progress(
                app,
                OllamaProgressEvent {
                    engine: "local".to_string(),
                    phase: phase.to_string(),
                    model: model_id.to_string(),
                    percent: (pct * 10.0).round() / 10.0,
                    downloaded_mb: dl_mb,
                    total_mb,
                    speed_mbps: speed,
                    message: msg,
                },
            );
        }
    }

    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&part_path, dest).map_err(|e| format!("다운로드 파일 저장 실패: {e}"))?;
    Ok(())
}

fn assemble_chunk_files(chunks: &[PathBuf], dest: &Path) -> Result<(), String> {
    if chunks.is_empty() {
        return Err("조립할 분할 파일이 없습니다.".to_string());
    }
    let tmp_path = PathBuf::from(format!("{}.part", dest.to_string_lossy()));
    let mut out = File::create(&tmp_path).map_err(|e| format!("모델 파일 생성 실패: {e}"))?;
    let mut buf = vec![0u8; 64 * 1024];
    for chunk in chunks {
        let mut inp =
            File::open(chunk).map_err(|e| format!("분할 파일 열기 실패 ({}): {e}", chunk.display()))?;
        loop {
            let n = std::io::Read::read(&mut inp, &mut buf)
                .map_err(|e| format!("분할 파일 읽기 실패: {e}"))?;
            if n == 0 {
                break;
            }
            out.write_all(&buf[..n])
                .map_err(|e| format!("모델 파일 쓰기 실패: {e}"))?;
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);

    let mut magic = [0u8; 4];
    let ok_magic = File::open(&tmp_path)
        .and_then(|mut f| std::io::Read::read_exact(&mut f, &mut magic))
        .map(|_| &magic == b"GGUF")
        .unwrap_or(false);
    if !ok_magic {
        let _ = fs::remove_file(&tmp_path);
        return Err("모델 무결성 검증에 실패했습니다.".to_string());
    }

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp_path, dest).map_err(|e| format!("모델 파일 저장 실패: {e}"))?;
    for chunk in chunks {
        let _ = fs::remove_file(chunk);
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn download_multipart_resumable(
    app: Option<&AppHandle>,
    urls: &[&str],
    dest: &Path,
    phase: &str,
    model_id: &str,
    display_label: &str,
    is_mmproj: bool,
    pct_start: f64,
    pct_end: f64,
) -> Result<(), String> {
    if urls.len() == 1 {
        return download_file_resumable(
            app,
            urls[0],
            dest,
            phase,
            model_id,
            display_label,
            is_mmproj,
            pct_start,
            pct_end,
            None,
        )
        .await;
    }

    let count = urls.len() as f64;
    let span = (pct_end - pct_start).max(1.0);
    let mut chunks = Vec::with_capacity(urls.len());
    for (idx, url) in urls.iter().enumerate() {
        let chunk_path = PathBuf::from(format!("{}.chunk{idx}", dest.to_string_lossy()));
        let c_start = pct_start + (idx as f64 / count) * span;
        let c_end = pct_start + ((idx + 1) as f64 / count) * span;
        if !chunk_path.exists() {
            download_file_resumable(
                app,
                url,
                &chunk_path,
                phase,
                model_id,
                display_label,
                is_mmproj,
                c_start,
                c_end,
                None,
            )
            .await?;
        }
        chunks.push(chunk_path);
    }

    emit_local_progress(
        app,
        OllamaProgressEvent {
            engine: "local".to_string(),
            phase: phase.to_string(),
            model: model_id.to_string(),
            percent: (pct_end * 10.0).round() / 10.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: format!("{display_label} 조립 및 무결성 확인 중..."),
        },
    );
    assemble_chunk_files(&chunks, dest)
}

async fn download_and_extract_engine(
    app: Option<&AppHandle>,
    storage_root: &Path,
    model_id: &str,
) -> Result<PathBuf, String> {
    let tmp_dir = storage_root.join("tmp");
    let eng_dir = storage_root.join("engine");
    fs::create_dir_all(&tmp_dir).map_err(|e| format!("임시 폴더 생성 실패: {e}"))?;
    fs::create_dir_all(&eng_dir).map_err(|e| format!("엔진 폴더 생성 실패: {e}"))?;

    let prefer_vulkan = has_vulkan_runtime();
    let (tag, url, backend) = resolve_engine_download_target(prefer_vulkan).await;
    let zip_path = tmp_dir.join("llama-engine-win-x64.zip");

    let label = if backend == "vulkan" {
        "Pokat 내장 AI 엔진 (GPU 가속) 다운로드 중"
    } else {
        "Pokat 내장 AI 엔진 (CPU) 다운로드 중"
    };

    download_file_resumable(
        app,
        &url,
        &zip_path,
        "downloading_engine",
        model_id,
        model_id,
        false,
        2.0,
        14.0,
        Some(label),
    )
    .await?;

    emit_local_progress(
        app,
        OllamaProgressEvent {
            engine: "local".to_string(),
            phase: "extracting_engine".to_string(),
            model: model_id.to_string(),
            percent: 15.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: "Pokat 내장 AI 엔진 압축 해제 중...".to_string(),
        },
    );

    let zip_clone = zip_path.clone();
    let dest_clone = eng_dir.clone();
    let status = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new(r"C:\Windows\System32\tar.exe");
        cmd.args([
            "-xf",
            &zip_clone.to_string_lossy(),
            "-C",
            &dest_clone.to_string_lossy(),
        ]);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.status()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("압축 해제 실행 실패: {e}"))?;

    let _ = fs::remove_file(&zip_path);
    if !status.success() {
        return Err("Pokat 내장 엔진 압축 해제(tar.exe)에 실패했습니다.".to_string());
    }

    let exe = find_exe_in_dir(&eng_dir)
        .ok_or_else(|| "압축 해제 후 llama-server.exe를 찾을 수 없습니다.".to_string())?;
    let meta = json!({ "tag": tag, "backend": backend });
    let _ = fs::write(eng_dir.join("engine-meta.json"), meta.to_string());
    Ok(exe)
}

async fn check_health(base_url: &str) -> bool {
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_millis(900))
        .build()
    else {
        return false;
    };
    let Ok(res) = client.get(format!("{base_url}/health")).send().await else {
        return false;
    };
    res.status().is_success()
}

fn kill_pid(pid: u32) {
    let mut cmd = Command::new("taskkill");
    cmd.args(["/PID", &pid.to_string(), "/T", "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.status();
}

pub fn stop_local_engine() {
    let taken = MANAGED_SERVER.lock().ok().and_then(|mut g| g.take());
    if let Some(srv) = taken {
        kill_pid(srv.pid);
    }
}

fn recommended_ctx_size() -> i64 {
    let hw = detect_hardware_profile();
    if hw.vram_mb >= 8_000 || hw.total_ram_gb >= 20.0 {
        16384
    } else if hw.total_ram_gb >= 12.0 {
        8192
    } else {
        4096
    }
}

fn tail_log_file(log_path: &Path, max_chars: usize) -> String {
    let Ok(raw) = fs::read_to_string(log_path) else {
        return String::new();
    };
    let chars: Vec<char> = raw.chars().collect();
    if chars.len() <= max_chars {
        raw
    } else {
        chars[chars.len() - max_chars..].iter().collect()
    }
}

async fn spawn_and_wait_llama_server(
    engine_exe: &Path,
    model_path: &Path,
    mmproj_path: Option<&Path>,
    model_id: &str,
    storage_root: &Path,
    port: u16,
    gpu_layers: u32,
    backend_label: &str,
) -> Result<(u32, String), String> {
    let eng_dir = engine_exe.parent().unwrap_or(storage_root);
    let log_path = eng_dir.join("llama-server.log");
    let stdout_file = File::create(&log_path).ok();
    let stderr_file = stdout_file.as_ref().and_then(|f| f.try_clone().ok());

    let ctx_size = recommended_ctx_size();
    let mut cmd = Command::new(engine_exe);
    cmd.current_dir(eng_dir)
        .arg("--model")
        .arg(model_path)
        .arg("--alias")
        .arg(model_id)
        .arg("--host")
        .arg("127.0.0.1")
        .arg("--port")
        .arg(port.to_string())
        .arg("--ctx-size")
        .arg(ctx_size.to_string())
        .arg("--flash-attn")
        .arg("auto")
        .arg("--jinja")
        .arg("--reasoning-format")
        .arg("deepseek")
        .arg("--n-gpu-layers")
        .arg(gpu_layers.to_string())
        .arg("--parallel")
        .arg("1")
        .arg("--no-webui");

    if let Some(mm) = mmproj_path {
        if mm.exists() {
            cmd.arg("--mmproj").arg(mm);
        }
    }

    if let Some(out) = stdout_file {
        cmd.stdout(Stdio::from(out));
    } else {
        cmd.stdout(Stdio::null());
    }
    if let Some(err) = stderr_file {
        cmd.stderr(Stdio::from(err));
    } else {
        cmd.stderr(Stdio::null());
    }
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Pokat 내장 AI 엔진 시작 실패: {e}"))?;
    let pid = child.id();
    let base_url = format!("http://127.0.0.1:{port}");

    for _ in 0..180 {
        if let Ok(Some(exit_status)) = child.try_wait() {
            let tail = tail_log_file(&log_path, 450);
            return Err(format!(
                "내장 엔진이 예기치 않게 종료됨 ({exit_status}, backend={backend_label}): {tail}"
            ));
        }
        if check_health(&base_url).await {
            return Ok((pid, base_url));
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }

    kill_pid(pid);
    let tail = tail_log_file(&log_path, 450);
    Err(format!("내장 엔진 응답 시간 초과 ({base_url}): {tail}"))
}

pub async fn is_model_already_loaded(model_id: &str) -> bool {
    let norm_id = normalize_model_slug(model_id);
    if let Some(existing) = MANAGED_SERVER.lock().ok().and_then(|g| g.clone()) {
        if existing.model_id == norm_id {
            let url = format!("http://127.0.0.1:{}", existing.port);
            return check_health(&url).await;
        }
    }
    false
}

pub async fn ensure_server_running_for_model(
    storage_root: &Path,
    model_id: &str,
) -> Result<String, String> {
    touch_activity();
    let norm_id = normalize_model_slug(model_id);
    if let Some(existing) = MANAGED_SERVER.lock().ok().and_then(|g| g.clone()) {
        if existing.model_id == norm_id {
            let url = format!("http://127.0.0.1:{}", existing.port);
            if check_health(&url).await {
                return Ok(url);
            }
        }
    }

    stop_local_engine();

    let engine_exe = find_llama_server(storage_root)
        .ok_or_else(|| "Pokat 내장 AI 엔진이 아직 설치되지 않았습니다. 설정의 [로컬 AI]에서 설치해주세요.".to_string())?;
    let (model_path, mmproj_path) = resolve_model_files(storage_root, &norm_id)
        .ok_or_else(|| format!("내장 모델({model_id})이 아직 설치되지 않았습니다. 설정의 [로컬 AI]에서 설치해주세요."))?;

    let backend = read_engine_backend_meta(&engine_exe);
    let preferred_port = {
        let s = storage::load_settings();
        s["providers"]["local"]["baseUrl"]
            .as_str()
            .and_then(|u| u.rsplit(':').next())
            .and_then(|p| p.trim_end_matches('/').trim_end_matches("/v1").parse::<u16>().ok())
            .unwrap_or(DEFAULT_LOCAL_ENGINE_PORT)
    };
    let port = pick_free_local_port(preferred_port);

    let prefer_gpu = backend == "vulkan";
    let (pid, base_url, actual_backend) = if prefer_gpu {
        match spawn_and_wait_llama_server(
            &engine_exe,
            &model_path,
            mmproj_path.as_deref(),
            &norm_id,
            storage_root,
            port,
            99,
            "vulkan",
        )
        .await
        {
            Ok((p, u)) => (p, u, "vulkan".to_string()),
            Err(vulkan_err) => {
                eprintln!("[local_engine] Vulkan startup failed, retrying CPU fallback: {vulkan_err}");
                let cpu_port = pick_free_local_port(port);
                let (p, u) = spawn_and_wait_llama_server(
                    &engine_exe,
                    &model_path,
                    mmproj_path.as_deref(),
                    &norm_id,
                    storage_root,
                    cpu_port,
                    0,
                    "cpu",
                )
                .await?;
                (p, u, "cpu".to_string())
            }
        }
    } else {
        let (p, u) = spawn_and_wait_llama_server(
            &engine_exe,
            &model_path,
            mmproj_path.as_deref(),
            &norm_id,
            storage_root,
            port,
            0,
            "cpu",
        )
        .await?;
        (p, u, "cpu".to_string())
    };

    if let Ok(mut g) = MANAGED_SERVER.lock() {
        *g = Some(ManagedServer {
            pid,
            port: base_url
                .rsplit(':')
                .next()
                .and_then(|s| s.parse::<u16>().ok())
                .unwrap_or(port),
            model_id: norm_id,
            backend: actual_backend,
        });
    }

    Ok(base_url)
}

pub fn spawn_startup_warmup() {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(2)).await;
        let settings = storage::load_settings();
        if settings["onboardingCompleted"].as_bool() != Some(true)
            || settings["dotPaused"].as_bool() == Some(true)
            || crate::power::should_defer_ai_now(&settings)
        {
            return;
        }
        let provider = settings["provider"].as_str().unwrap_or("local");
        if provider == "local" {
            if LOCAL_BOOTSTRAP_RUNNING.load(Ordering::SeqCst) {
                return;
            }
            let model = settings["providers"]["local"]["model"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("pebble-pro")
                .to_string();
            let storage_root = resolve_storage_root(None);
            if find_llama_server(&storage_root).is_some()
                && resolve_model_files(&storage_root, &model).is_some()
            {
                let _ = ensure_server_running_for_model(&storage_root, &model).await;
                touch_activity();
            }
        } else if provider == "ollama" {
            let model = settings["providers"]["ollama"]["model"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("pebble-pro")
                .to_string();
            let base = settings["providers"]["ollama"]["baseUrl"]
                .as_str()
                .unwrap_or("http://127.0.0.1:11434")
                .trim()
                .trim_end_matches('/')
                .trim_end_matches("/v1")
                .to_string();
            if let Ok(client) = reqwest::Client::builder()
                .timeout(Duration::from_secs(5))
                .build()
            {
                let _ = client
                    .post(format!("{base}/api/chat"))
                    .json(&json!({
                        "model": model,
                        "messages": [],
                        "keep_alive": "60m"
                    }))
                    .send()
                    .await;
            }
        }
    });
}

async fn probe_external_ollama() -> (bool, Vec<String>) {
    let settings = storage::load_settings();
    let url = settings["providers"]["ollama"]["baseUrl"]
        .as_str()
        .unwrap_or("http://127.0.0.1:11434")
        .trim()
        .trim_end_matches('/')
        .trim_end_matches("/v1")
        .to_string();
    let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_millis(1200))
        .build()
    else {
        return (false, vec![]);
    };
    let Ok(res) = client.get(format!("{url}/api/tags")).send().await else {
        return (false, vec![]);
    };
    if !res.status().is_success() {
        return (false, vec![]);
    }
    let Ok(v) = res.json::<Value>().await else {
        return (true, vec![]);
    };
    let models = v["models"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m["name"].as_str().map(String::from))
                .filter(|n| !n.to_lowercase().trim_end_matches(":latest").ends_with("-think"))
                .collect()
        })
        .unwrap_or_default();
    (true, models)
}

pub async fn get_local_engine_status() -> LocalEngineStatus {
    let hw = detect_hardware_profile();
    let storage_root = resolve_storage_root(None);
    let models_dir = storage_root.join("gguf");
    let engine_exe = find_llama_server(&storage_root);
    let installed_models = list_installed_models(&storage_root);

    let managed = MANAGED_SERVER.lock().ok().and_then(|g| g.clone());
    let (running, port, active_model, running_backend) = match managed {
        Some(srv) => {
            let url = format!("http://127.0.0.1:{}", srv.port);
            if check_health(&url).await {
                (true, srv.port, Some(srv.model_id), Some(srv.backend))
            } else {
                (false, DEFAULT_LOCAL_ENGINE_PORT, None, None)
            }
        }
        None => (false, DEFAULT_LOCAL_ENGINE_PORT, None, None),
    };

    let backend = running_backend
        .or_else(|| engine_exe.as_deref().map(read_engine_backend_meta))
        .unwrap_or_else(|| "uninstalled".to_string());

    let rec_norm = normalize_model_slug(&hw.recommended_model);
    let rec_ready = installed_models.iter().any(|m| normalize_model_slug(m) == rec_norm);
    let (ext_running, ext_models) = probe_external_ollama().await;

    LocalEngineStatus {
        running,
        engine_installed: engine_exe.is_some(),
        engine_path: engine_exe.map(|p| p.to_string_lossy().to_string()),
        backend,
        base_url: format!("http://127.0.0.1:{port}"),
        port,
        active_model,
        models_dir: models_dir.to_string_lossy().to_string(),
        installed_models,
        recommended_model: hw.recommended_model,
        recommended_ready: rec_ready,
        bootstrapping: LOCAL_BOOTSTRAP_RUNNING.load(Ordering::SeqCst),
        external_ollama_running: ext_running,
        external_ollama_models: ext_models,
    }
}

fn parse_custom_gguf_spec(raw: &str) -> Result<(String, String), String> {
    let trimmed = raw.trim();
    if trimmed.starts_with("https://") && trimmed.to_lowercase().contains(".gguf") {
        let last = trimmed
            .split('/')
            .last()
            .unwrap_or("custom-model.gguf")
            .split('?')
            .next()
            .unwrap_or("custom-model.gguf");
        return Ok((normalize_model_slug(last), trimmed.to_string()));
    }
    if let Some((repo, file)) = trimmed.split_once(':') {
        if repo.contains('/') && file.to_lowercase().ends_with(".gguf") {
            let url = format!("https://huggingface.co/{}/resolve/main/{}", repo.trim(), file.trim());
            return Ok((normalize_model_slug(file), url));
        }
    }
    Err("유효한 .gguf URL 또는 HuggingFace 'owner/repo:file.gguf' 형식이 아닙니다.".to_string())
}

fn display_label(model_id: &str) -> String {
    if let Some(spec) = find_pebble_spec(model_id) {
        spec.display_name.to_string()
    } else {
        model_id.to_string()
    }
}

pub async fn bootstrap_local_engine(
    app: Option<&AppHandle>,
    target_model: Option<String>,
    custom_storage_dir: Option<String>,
    persist_settings: bool,
) -> Result<LocalEngineStatus, String> {
    if LOCAL_BOOTSTRAP_RUNNING.swap(true, Ordering::SeqCst) {
        return Ok(get_local_engine_status().await);
    }
    LOCAL_BOOTSTRAP_CANCELLED.store(false, Ordering::SeqCst);

    let result = bootstrap_local_inner(app, target_model, custom_storage_dir, persist_settings).await;
    LOCAL_BOOTSTRAP_RUNNING.store(false, Ordering::SeqCst);

    match &result {
        Ok(st) => {
            let lbl = display_label(&st.active_model.clone().unwrap_or_else(|| st.recommended_model.clone()));
            emit_local_progress(
                app,
                OllamaProgressEvent {
                    engine: "local".to_string(),
                    phase: "ready".to_string(),
                    model: st.recommended_model.clone(),
                    percent: 100.0,
                    downloaded_mb: 0.0,
                    total_mb: 0.0,
                    speed_mbps: 0.0,
                    message: format!("{lbl} 준비 완료"),
                },
            );
        }
        Err(e) if e == "CANCELLED" => {
            emit_local_progress(
                app,
                OllamaProgressEvent {
                    engine: "local".to_string(),
                    phase: "cancelled".to_string(),
                    model: String::new(),
                    percent: 0.0,
                    downloaded_mb: 0.0,
                    total_mb: 0.0,
                    speed_mbps: 0.0,
                    message: "설치가 일시 중지되었습니다.".to_string(),
                },
            );
        }
        Err(e) => {
            emit_local_progress(
                app,
                OllamaProgressEvent {
                    engine: "local".to_string(),
                    phase: "error".to_string(),
                    model: String::new(),
                    percent: 0.0,
                    downloaded_mb: 0.0,
                    total_mb: 0.0,
                    speed_mbps: 0.0,
                    message: e.clone(),
                },
            );
        }
    }

    result
}

async fn bootstrap_local_inner(
    app: Option<&AppHandle>,
    target_model: Option<String>,
    custom_storage_dir: Option<String>,
    persist_settings: bool,
) -> Result<LocalEngineStatus, String> {
    let hw = detect_hardware_profile();
    let requested = target_model
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| hw.recommended_model.clone());
    let storage_root = resolve_storage_root(custom_storage_dir.as_deref());
    let gguf_dir = storage_root.join("gguf");
    fs::create_dir_all(&gguf_dir).map_err(|e| format!("모델 폴더 생성 실패: {e}"))?;

    emit_local_progress(
        app,
        OllamaProgressEvent {
            engine: "local".to_string(),
            phase: "checking".to_string(),
            model: requested.clone(),
            percent: 1.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: "Pokat 내장 AI 엔진 확인 중...".to_string(),
        },
    );

    // 1. Ensure llama-server binary exists
    if find_llama_server(&storage_root).is_none() {
        download_and_extract_engine(app, &storage_root, &requested).await?;
    }

    // 2. Ensure target model file(s) exist
    let final_model_id = if let Some(spec) = find_pebble_spec(&requested) {
        let model_path = gguf_dir.join(spec.gguf_filename);
        let mmproj_path = gguf_dir.join(spec.mmproj_filename);
        if resolve_model_files(&storage_root, spec.id).is_none() && !model_path.exists() {
            download_multipart_resumable(
                app,
                spec.gguf_urls,
                &model_path,
                "pulling_model",
                spec.id,
                spec.display_name,
                false,
                16.0,
                84.0,
            )
            .await?;
        }
        if !mmproj_path.exists() {
            if let Some((_, existing_mm)) = resolve_model_files(&storage_root, spec.id) {
                if existing_mm.is_none() {
                    download_file_resumable(
                        app,
                        spec.mmproj_url,
                        &mmproj_path,
                        "pulling_model",
                        spec.id,
                        spec.display_name,
                        true,
                        84.0,
                        95.0,
                        None,
                    )
                    .await?;
                }
            } else {
                download_file_resumable(
                    app,
                    spec.mmproj_url,
                    &mmproj_path,
                    "pulling_model",
                    spec.id,
                    spec.display_name,
                    true,
                    84.0,
                    95.0,
                    None,
                )
                .await?;
            }
        }
        spec.id.to_string()
    } else if resolve_model_files(&storage_root, &requested).is_some() {
        normalize_model_slug(&requested)
    } else {
        let (slug, url) = parse_custom_gguf_spec(&requested)?;
        let dest = gguf_dir.join(format!("{slug}.gguf"));
        if !dest.exists() {
            download_file_resumable(
                app,
                &url,
                &dest,
                "pulling_model",
                &slug,
                &slug,
                false,
                16.0,
                95.0,
                None,
            )
            .await?;
        }
        slug
    };

    // 3. Start managed llama-server on 127.0.0.1:11435 (never 11434)
    emit_local_progress(
        app,
        OllamaProgressEvent {
            engine: "local".to_string(),
            phase: "starting_server".to_string(),
            model: final_model_id.clone(),
            percent: 96.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: format!("{} 내장 엔진 시작 중...", display_label(&final_model_id)),
        },
    );

    let base_url = ensure_server_running_for_model(&storage_root, &final_model_id).await?;

    // 4. Persist settings only when called interactively (not CLI verification)
    if persist_settings {
        let mut settings = storage::load_settings();
        if let Some(obj) = settings.as_object_mut() {
            obj.insert("provider".to_string(), json!("local"));
            obj.insert(
                "localStorageDir".to_string(),
                json!(storage_root.to_string_lossy().to_string()),
            );
            let local_entry = obj
                .entry("providers".to_string())
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .map(|p| {
                    p.entry("local".to_string())
                        .or_insert_with(|| json!({}))
                });
            if let Some(Value::Object(lo)) = local_entry {
                lo.insert("apiKey".to_string(), json!(""));
                lo.insert("baseUrl".to_string(), json!(base_url));
                lo.insert("model".to_string(), json!(final_model_id));
            }
        }
        let _ = storage::save_settings(settings);
    }

    let mut st = get_local_engine_status().await;
    st.recommended_model = final_model_id;
    st.recommended_ready = true;
    Ok(st)
}

pub fn import_local_gguf(storage_root: &Path, src_path: &Path) -> Result<String, String> {
    let ext = src_path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();
    if ext != "gguf" {
        return Err("GGUF(.gguf) 파일만 불러올 수 있습니다.".to_string());
    }
    let meta = fs::metadata(src_path).map_err(|e| format!("파일 확인 실패: {e}"))?;
    if !meta.is_file() || meta.len() < 1_048_576 {
        return Err("유효한 GGUF 모델 파일이 아닙니다 (크기 1 MB 미만).".to_string());
    }
    let stem = src_path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("custom-model");
    let slug = normalize_model_slug(stem);
    let gguf_dir = storage_root.join("gguf");
    fs::create_dir_all(&gguf_dir).map_err(|e| format!("폴더 생성 실패: {e}"))?;
    let dest = gguf_dir.join(format!("{slug}.gguf"));
    if src_path != dest {
        if let Some(avail) = free_disk_bytes(&gguf_dir) {
            if avail < meta.len().saturating_add(100 * 1_048_576) {
                return Err("저장 공간이 부족해 GGUF 파일을 복사할 수 없습니다.".to_string());
            }
        }
        fs::copy(src_path, &dest).map_err(|e| format!("파일 복사 실패: {e}"))?;
    }
    Ok(slug)
}

pub fn delete_local_model(storage_root: &Path, model_id: &str) -> Result<(), String> {
    let slug = normalize_model_slug(model_id);
    let should_stop = MANAGED_SERVER
        .lock()
        .ok()
        .and_then(|g| g.as_ref().map(|s| s.model_id == slug))
        .unwrap_or(false);
    if should_stop {
        stop_local_engine();
    }
    let mut removed = false;
    for root in candidate_storage_roots(storage_root) {
        let dir = root.join("gguf");
        let main_file = dir.join(format!("{slug}.gguf"));
        let mm_file = dir.join(format!("{slug}.mmproj.gguf"));
        let part_main = dir.join(format!("{slug}.gguf.part"));
        let part_mm = dir.join(format!("{slug}.mmproj.gguf.part"));
        if main_file.exists() {
            fs::remove_file(&main_file).map_err(|e| format!("모델 삭제 실패: {e}"))?;
            removed = true;
        }
        let _ = fs::remove_file(&mm_file);
        let _ = fs::remove_file(&part_main);
        let _ = fs::remove_file(&part_mm);
        if let Ok(entries) = fs::read_dir(&dir) {
            let prefix = format!("{slug}.gguf.chunk");
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with(&prefix) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
    }
    if !removed {
        return Err(format!("삭제할 모델 파일({slug})을 찾을 수 없습니다."));
    }
    Ok(())
}

pub fn run_verify_local_engine_cli(model_id: &str) -> i32 {
    let storage_root = if Path::new(r"D:\").exists() {
        PathBuf::from(r"D:\PokatAI")
    } else {
        resolve_storage_root(None)
    };
    let rt = match tokio::runtime::Runtime::new() {
        Ok(r) => r,
        Err(e) => {
            eprintln!("tokio runtime init failed: {e}");
            return 1;
        }
    };

    let res = rt.block_on(async {
        eprintln!("[verify] bootstrapping {model_id} in {}", storage_root.display());
        let st = bootstrap_local_engine(
            None,
            Some(model_id.to_string()),
            Some(storage_root.to_string_lossy().to_string()),
            false,
        )
        .await?;

        eprintln!(
            "[verify] server ready at {} (backend={}, port={})",
            st.base_url, st.backend, st.port
        );

        let cfg = crate::llm::ProviderConfig {
            api_key: String::new(),
            base_url: st.base_url.clone(),
            model: model_id.to_string(),
        };

        // 1. Instant test
        let t0 = Instant::now();
        let instant_resp = crate::llm::llm_chat(
            None,
            crate::llm::LLMChatRequest {
                request_id: None,
                provider: "local".to_string(),
                config: cfg.clone(),
                system_prompt: "간결한 한국어로 답하세요.".to_string(),
                messages: vec![crate::llm::ChatMessage {
                    id: "u1".to_string(),
                    role: "user".to_string(),
                    content: "한국어로 딱 한 문장으로 인사해줘.".to_string(),
                    image_base64: None,
                    image_mime_type: None,
                    tool_calls: None,
                    tool_results: None,
                }],
                tools: vec![],
                temperature: Some(0.2),
                reasoning_effort: Some("instant".to_string()),
            },
        )
        .await?;
        let instant_ms = t0.elapsed().as_millis();

        // 2. Low thinking separation test
        let t1 = Instant::now();
        let think_resp = crate::llm::llm_chat(
            None,
            crate::llm::LLMChatRequest {
                request_id: None,
                provider: "local".to_string(),
                config: cfg.clone(),
                system_prompt: "간결하게 계산 후 답하세요.".to_string(),
                messages: vec![crate::llm::ChatMessage {
                    id: "u2".to_string(),
                    role: "user".to_string(),
                    content: "17 곱하기 23을 단계별로 계산하고 마지막에 숫자 답만 써줘.".to_string(),
                    image_base64: None,
                    image_mime_type: None,
                    tool_calls: None,
                    tool_results: None,
                }],
                tools: vec![],
                temperature: Some(0.2),
                reasoning_effort: Some("low".to_string()),
            },
        )
        .await?;
        let think_ms = t1.elapsed().as_millis();

        // 3. Tool call test
        let t2 = Instant::now();
        let tool_resp = crate::llm::llm_chat(
            None,
            crate::llm::LLMChatRequest {
                request_id: None,
                provider: "local".to_string(),
                config: cfg,
                system_prompt: "Call get_pc_hostname when asked for hostname.".to_string(),
                messages: vec![crate::llm::ChatMessage {
                    id: "u3".to_string(),
                    role: "user".to_string(),
                    content: "Use get_pc_hostname tool to check my PC hostname.".to_string(),
                    image_base64: None,
                    image_mime_type: None,
                    tool_calls: None,
                    tool_results: None,
                }],
                tools: vec![crate::llm::ToolSchema {
                    name: "get_pc_hostname".to_string(),
                    description: "Returns the Windows PC hostname.".to_string(),
                    parameters: json!({
                        "type": "object",
                        "properties": {},
                        "required": []
                    }),
                }],
                temperature: Some(0.0),
                reasoning_effort: Some("instant".to_string()),
            },
        )
        .await?;
        let tool_ms = t2.elapsed().as_millis();

        let instant_ok = !instant_resp.content.trim().is_empty() && instant_resp.thinking.is_none();
        let think_ok = !think_resp.content.trim().is_empty()
            && think_resp.thinking.as_deref().map(|t| !t.trim().is_empty()).unwrap_or(false);
        let tool_ok = !tool_resp.tool_calls.is_empty();

        stop_local_engine();

        let report = json!({
            "ok": instant_ok && think_ok && tool_ok,
            "model": model_id,
            "backend": st.backend,
            "port": st.port,
            "instant": {
                "ok": instant_ok,
                "ms": instant_ms,
                "content": instant_resp.content,
                "hadThinking": instant_resp.thinking.is_some(),
            },
            "thinkingLow": {
                "ok": think_ok,
                "ms": think_ms,
                "content": think_resp.content,
                "thinkingChars": think_resp.thinking.as_deref().map(|s| s.chars().count()).unwrap_or(0),
            },
            "toolCall": {
                "ok": tool_ok,
                "ms": tool_ms,
                "calls": tool_resp.tool_calls,
                "content": tool_resp.content,
            }
        });
        println!("POKAT_LOCAL_VERIFY {report}");
        Ok::<bool, String>(instant_ok && think_ok && tool_ok)
    });

    stop_local_engine();
    match res {
        Ok(true) => 0,
        Ok(false) => 1,
        Err(e) => {
            println!("POKAT_LOCAL_VERIFY {}", json!({ "ok": false, "error": e }));
            1
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_picks_ollama_port_11434() {
        let p = pick_free_local_port(OLLAMA_DEFAULT_PORT);
        assert_ne!(p, OLLAMA_DEFAULT_PORT);
        assert!((DEFAULT_LOCAL_ENGINE_PORT..=LOCAL_PORT_MAX).contains(&p));
    }

    #[test]
    fn selects_vulkan_and_cpu_release_assets() {
        let sample = vec![json!({
            "tag_name": "b13791",
            "assets": [
                {
                    "name": "llama-b13791-bin-win-cpu-x64.zip",
                    "browser_download_url": "https://example.com/cpu.zip"
                },
                {
                    "name": "llama-b13791-bin-win-vulkan-x64.zip",
                    "browser_download_url": "https://example.com/vulkan.zip"
                }
            ]
        })];
        let (tag_v, url_v, b_v) = select_llama_release_asset(&sample, true).unwrap();
        assert_eq!(tag_v, "b13791");
        assert_eq!(url_v, "https://example.com/vulkan.zip");
        assert_eq!(b_v, "vulkan");

        let (_, url_c, b_c) = select_llama_release_asset(&sample, false).unwrap();
        assert_eq!(url_c, "https://example.com/cpu.zip");
        assert_eq!(b_c, "cpu");
    }

    #[test]
    fn masks_base_names_in_pebble_download_progress() {
        let m1 = format_local_download_msg("Pebble 1.0 Lite", false, 320.0, 1221.0);
        assert_eq!(m1, "Pebble 1.0 Lite 모델 설치 중 (320/1221 MB)");
        for forbidden in ["qwen", "gemma", "gguf", "mmproj"] {
            assert!(!m1.to_lowercase().contains(forbidden));
        }

        let m2 = format_local_download_msg("Pebble 1.0 Ultra", true, 50.0, 167.0);
        assert_eq!(m2, "Pebble 1.0 Ultra 비전 모듈 설치 중 (50/167 MB)");
        for forbidden in ["qwen", "gemma", "gguf", "mmproj"] {
            assert!(!m2.to_lowercase().contains(forbidden));
        }
    }

    #[test]
    fn filters_mmproj_and_part_files_from_installed_list() {
        let names = vec![
            "pebble-ultra.gguf".to_string(),
            "pebble-ultra.mmproj.gguf".to_string(),
            "pebble-lite.gguf".to_string(),
            "pebble-pro.gguf.part".to_string(),
            "my-custom.gguf".to_string(),
            "readme.txt".to_string(),
        ];
        let list = filter_gguf_model_names(&names);
        assert_eq!(list, vec!["pebble-lite", "pebble-ultra", "my-custom"]);
    }

    #[test]
    fn normalizes_model_slug_cleanly() {
        assert_eq!(normalize_model_slug("Pebble-Pro:latest"), "pebble-pro");
        assert_eq!(normalize_model_slug("My Model.gguf"), "my-model");
        assert_eq!(normalize_model_slug("org/repo:test"), "org-repo-test");
    }

    #[test]
    fn assembles_multipart_gguf_and_verifies_magic() {
        let tmp = std::env::temp_dir().join(format!("pokat-chunk-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let c0 = tmp.join("model.gguf.chunk0");
        let c1 = tmp.join("model.gguf.chunk1");
        let dest = tmp.join("model.gguf");
        fs::write(&c0, b"GGUF\x03\x00").unwrap();
        fs::write(&c1, b"\x00\x00hello").unwrap();

        assemble_chunk_files(&[c0.clone(), c1.clone()], &dest).unwrap();
        assert_eq!(fs::read(&dest).unwrap(), b"GGUF\x03\x00\x00\x00hello");
        assert!(!c0.exists());
        assert!(!c1.exists());

        let bad = tmp.join("bad.gguf.chunk0");
        let bad_dest = tmp.join("bad.gguf");
        fs::write(&bad, b"NOPE1234").unwrap();
        assert!(assemble_chunk_files(&[bad], &bad_dest).is_err());
        let _ = fs::remove_dir_all(&tmp);
    }
}
