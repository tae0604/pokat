use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::hardware::detect_hardware_profile;
use crate::storage;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const OLLAMA_WINDOWS_ZIP_URL: &str =
    "https://github.com/ollama/ollama/releases/latest/download/ollama-windows-amd64.zip";

static BOOTSTRAP_RUNNING: AtomicBool = AtomicBool::new(false);
static BOOTSTRAP_CANCELLED: AtomicBool = AtomicBool::new(false);
static SPAWNED_OLLAMA: Mutex<Option<(u32, PathBuf)>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaStatus {
    pub running: bool,
    pub installed: bool,
    pub binary_path: Option<String>,
    pub base_url: String,
    pub models_dir: String,
    pub installed_models: Vec<String>,
    pub recommended_model: String,
    pub recommended_ready: bool,
    pub bootstrapping: bool,
}

fn default_ollama_engine() -> String {
    "ollama".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OllamaProgressEvent {
    #[serde(default = "default_ollama_engine")]
    pub engine: String,
    pub phase: String, // "checking" | "downloading_engine" | "extracting_engine" | "starting_server" | "pulling_model" | "ready" | "cancelled" | "error"
    pub model: String,
    pub percent: f64,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub speed_mbps: f64,
    pub message: String,
}

fn clean_ollama_base(base_url: &str) -> String {
    let trimmed = base_url.trim();
    let raw = if trimmed.is_empty() {
        "http://127.0.0.1:11434"
    } else {
        trimmed
    };
    raw.trim_end_matches('/').trim_end_matches("/v1").to_string()
}

fn is_local_url(base_url: &str) -> bool {
    let lower = base_url.to_lowercase();
    lower.contains("127.0.0.1") || lower.contains("localhost") || lower.contains("0.0.0.0")
}

pub fn resolve_storage_root(custom: Option<&str>) -> PathBuf {
    if let Some(c) = custom {
        if !c.trim().is_empty() {
            return PathBuf::from(c.trim());
        }
    }
    let settings = storage::load_settings();
    if let Some(s) = settings["ollamaStorageDir"].as_str() {
        if !s.trim().is_empty() {
            return PathBuf::from(s.trim());
        }
    }
    PathBuf::from(detect_hardware_profile().recommended_storage_dir)
}

pub fn find_ollama_binary(storage_root: &Path) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = vec![storage_root.join("ollama").join("ollama.exe")];

    if let Some(local_data) = dirs::data_local_dir() {
        candidates.push(local_data.join("PokatAI").join("ollama").join("ollama.exe"));
    }
    for letter in 'D'..='Z' {
        candidates.push(
            PathBuf::from(format!("{letter}:\\PokatAI"))
                .join("ollama")
                .join("ollama.exe"),
        );
    }
    if let Some(local_data) = dirs::data_local_dir() {
        candidates.push(local_data.join("Programs").join("Ollama").join("ollama.exe"));
    }

    for c in candidates {
        if c.exists() {
            return Some(c);
        }
    }
    if let Ok(out) = Command::new("where.exe")
        .arg("ollama")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
    {
        if out.status.success() {
            let text = String::from_utf8_lossy(&out.stdout);
            if let Some(first) = text.lines().next() {
                let p = PathBuf::from(first.trim());
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

async fn fetch_installed_models(base_url: &str) -> Option<Vec<String>> {
    let clean = clean_ollama_base(base_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(2400))
        .build()
        .ok()?;
    let res = client.get(format!("{clean}/api/tags")).send().await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let json: Value = res.json().await.ok()?;
    let list = json["models"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(|m| m["name"].as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();
    Some(list)
}

fn model_matches(installed: &[String], target: &str) -> bool {
    let t = target.trim().to_lowercase();
    installed.iter().any(|m| {
        let ml = m.to_lowercase();
        ml == t || ml == format!("{t}:latest") || ml.trim_end_matches(":latest") == t
    })
}

pub async fn get_ollama_status(base_url_opt: Option<String>) -> OllamaStatus {
    let settings = storage::load_settings();
    let base_url = clean_ollama_base(
        base_url_opt
            .as_deref()
            .or_else(|| settings["providers"]["ollama"]["baseUrl"].as_str())
            .unwrap_or("http://127.0.0.1:11434"),
    );
    let hw = detect_hardware_profile();
    let storage_root = resolve_storage_root(None);
    let models_dir = storage_root.join("models");
    let binary = find_ollama_binary(&storage_root);

    let (running, installed_models) = match fetch_installed_models(&base_url).await {
        Some(models) => (true, models),
        None => (false, vec![]),
    };

    let rec_ready = model_matches(&installed_models, &hw.recommended_model);

    OllamaStatus {
        running,
        installed: running || binary.is_some(),
        binary_path: binary.map(|p| p.to_string_lossy().to_string()),
        base_url,
        models_dir: models_dir.to_string_lossy().to_string(),
        installed_models,
        recommended_model: hw.recommended_model,
        recommended_ready: rec_ready,
        bootstrapping: BOOTSTRAP_RUNNING.load(Ordering::SeqCst),
    }
}

pub fn cancel_bootstrap() {
    BOOTSTRAP_CANCELLED.store(true, Ordering::SeqCst);
}

fn check_cancelled() -> Result<(), String> {
    if BOOTSTRAP_CANCELLED.load(Ordering::SeqCst) {
        return Err("CANCELLED".to_string());
    }
    Ok(())
}

fn emit_progress(app: &AppHandle, ev: OllamaProgressEvent) {
    let _ = app.emit("pokat:ollama-progress", ev);
}

async fn start_local_ollama_daemon(
    binary: &Path,
    models_dir: &Path,
    base_url: &str,
) -> Result<(), String> {
    let _ = fs::create_dir_all(models_dir);
    let host_part = base_url
        .trim_start_matches("http://")
        .trim_start_matches("https://");

    let mut cmd = Command::new(binary);
    cmd.arg("serve")
        .env("OLLAMA_MODELS", models_dir)
        .env("OLLAMA_HOST", host_part)
        .env("OLLAMA_KEEP_ALIVE", "30m")
        .env("OLLAMA_CONTEXT_LENGTH", "16384")
        .env("OLLAMA_FLASH_ATTENTION", "1")
        .env("OLLAMA_KV_CACHE_TYPE", "q8_0")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);

    let child = cmd
        .spawn()
        .map_err(|e| format!("Ollama 서버 시작 실패: {e}"))?;

    if let Ok(mut guard) = SPAWNED_OLLAMA.lock() {
        *guard = Some((child.id(), models_dir.to_path_buf()));
    }

    for _ in 0..24 {
        check_cancelled()?;
        tokio::time::sleep(Duration::from_millis(450)).await;
        if fetch_installed_models(base_url).await.is_some() {
            return Ok(());
        }
    }
    Err("Ollama 서버가 시작되었지만 응답하지 않습니다 (11434 포트 확인 필요).".to_string())
}

async fn download_and_extract_ollama(
    app: &AppHandle,
    storage_root: &Path,
    model_label: &str,
) -> Result<PathBuf, String> {
    let tmp_dir = storage_root.join("tmp");
    let dest_dir = storage_root.join("ollama");
    fs::create_dir_all(&tmp_dir).map_err(|e| format!("저장 폴더 생성 실패: {e}"))?;
    fs::create_dir_all(&dest_dir).map_err(|e| format!("설치 폴더 생성 실패: {e}"))?;

    let zip_path = tmp_dir.join("ollama-windows-amd64.zip");

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    let res = client
        .get(OLLAMA_WINDOWS_ZIP_URL)
        .send()
        .await
        .map_err(|e| format!("Ollama 엔진 다운로드 연결 실패: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("Ollama 다운로드 HTTP 오류 ({})", res.status()));
    }

    let total_bytes = res.content_length().unwrap_or(1_812_000_000);
    let total_mb = (total_bytes as f64 / 1_048_576.0 * 10.0).round() / 10.0;

    let mut file = File::create(&zip_path).map_err(|e| format!("임시 파일 생성 실패: {e}"))?;
    let mut downloaded: u64 = 0;
    let started = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if let Err(e) = check_cancelled() {
            drop(file);
            let _ = fs::remove_file(&zip_path);
            return Err(e);
        }
        let chunk = chunk_res.map_err(|e| format!("다운로드 스트림 오류: {e}"))?;
        file.write_all(&chunk).map_err(|e| format!("디스크 쓰기 실패: {e}"))?;
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(160) {
            last_emit = Instant::now();
            let dl_mb = (downloaded as f64 / 1_048_576.0 * 10.0).round() / 10.0;
            let secs = started.elapsed().as_secs_f64().max(0.1);
            let speed = ((downloaded as f64 / 1_048_576.0) / secs * 10.0).round() / 10.0;
            let pct = ((downloaded as f64 / total_bytes.max(1) as f64) * 100.0).clamp(0.0, 99.5);

            emit_progress(
                app,
                OllamaProgressEvent {
                    engine: default_ollama_engine(),
                    phase: "downloading_engine".to_string(),
                    model: model_label.to_string(),
                    percent: (pct * 10.0).round() / 10.0,
                    downloaded_mb: dl_mb,
                    total_mb,
                    speed_mbps: speed,
                    message: format!("로컬 AI 엔진(GPU 가속) 다운로드 중 ({dl_mb:.0}/{total_mb:.0} MB)"),
                },
            );
        }
    }
    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    emit_progress(
        app,
        OllamaProgressEvent {
            engine: default_ollama_engine(),
            phase: "extracting_engine".to_string(),
            model: model_label.to_string(),
            percent: 100.0,
            downloaded_mb: total_mb,
            total_mb,
            speed_mbps: 0.0,
            message: "로컬 AI 엔진 압축 해제 중...".to_string(),
        },
    );

    let zip_clone = zip_path.clone();
    let dest_clone = dest_dir.clone();
    let status = tokio::task::spawn_blocking(move || {
        Command::new(r"C:\Windows\System32\tar.exe")
            .args([
                "-xf",
                &zip_clone.to_string_lossy(),
                "-C",
                &dest_clone.to_string_lossy(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .status()
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| format!("압축 해제 실행 실패: {e}"))?;

    let _ = fs::remove_file(&zip_path);
    if !status.success() {
        return Err("Ollama 엔진 압축 해제(tar.exe)에 실패했습니다.".to_string());
    }

    let exe = dest_dir.join("ollama.exe");
    if !exe.exists() {
        return Err("압축 해제 후 ollama.exe를 찾을 수 없습니다.".to_string());
    }
    Ok(exe)
}

pub async fn create_pebble_model(
    app: &AppHandle,
    base_url: &str,
    spec: &crate::pebble::PebbleSpec,
) -> Result<(), String> {
    let clean = clean_ollama_base(base_url);
    emit_progress(
        app,
        OllamaProgressEvent {
            engine: default_ollama_engine(),
            phase: "pulling_model".to_string(),
            model: spec.id.to_string(),
            percent: 96.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: format!("{} 마무리 구성 중...", spec.display_name),
        },
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|e| e.to_string())?;

    let payload = json!({
        "model": spec.id,
        "from": spec.base_model,
        "system": crate::pebble::build_pebble_system_prompt(spec),
        "parameters": {
            "temperature": spec.temperature,
            "top_p": spec.top_p,
            "repeat_penalty": spec.repeat_penalty,
            "num_ctx": spec.num_ctx,
        },
        "stream": false,
    });

    let res = client
        .post(format!("{clean}/api/create"))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("{} 생성 요청 실패: {e}", spec.display_name))?;

    let status = res.status();
    let raw = res.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(format!("{} 생성 오류 ({status}): {raw}", spec.display_name));
    }
    if let Ok(v) = serde_json::from_str::<Value>(&raw) {
        if let Some(err) = v["error"].as_str() {
            return Err(format!("{} 생성 오류: {err}", spec.display_name));
        }
    }
    Ok(())
}

async fn create_pebble_think_companion(
    base_url: &str,
    think_id: &str,
    base_model: &str,
) -> Result<(), String> {
    let clean = clean_ollama_base(base_url);
    let pro_spec = crate::pebble::find_pebble_spec("pebble-pro")
        .ok_or_else(|| "pebble-pro spec missing".to_string())?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())?;
    let payload = json!({
        "model": think_id,
        "from": base_model,
        "system": crate::pebble::build_pebble_system_prompt(pro_spec),
        "parameters": {
            "temperature": 0.25,
            "top_p": 0.95,
            "repeat_penalty": 1.02,
            "num_ctx": 16384,
        },
        "stream": false,
    });
    let res = client
        .post(format!("{clean}/api/create"))
        .json(&payload)
        .send()
        .await
        .map_err(|e| format!("{think_id} 생성 요청 실패: {e}"))?;
    if !res.status().is_success() {
        let raw = res.text().await.unwrap_or_default();
        return Err(format!("{think_id} 생성 오류: {raw}"));
    }
    Ok(())
}

fn display_label_for_model(model: &str) -> String {
    if let Some(spec) = crate::pebble::find_pebble_spec(model) {
        spec.display_name.to_string()
    } else {
        model.to_string()
    }
}

fn localize_pull_status(raw: &str) -> &'static str {
    let lower = raw.trim().to_lowercase();
    if lower.contains("pulling manifest") {
        "매니페스트 확인 중"
    } else if lower.contains("verifying sha256") {
        "무결성 확인 중"
    } else if lower.contains("writing manifest") {
        "구성 파일 기록 중"
    } else if lower.contains("removing any unused") {
        "정리 중"
    } else if lower == "success" {
        "다운로드 완료"
    } else {
        "다운로드 준비 중"
    }
}

fn format_pull_progress_message(
    display_label: &str,
    sum_done: u64,
    sum_total: u64,
    status_txt: &str,
) -> String {
    if sum_total > 0 {
        let total_mb = (sum_total as f64 / 1_048_576.0 * 10.0).round() / 10.0;
        let dl_mb = (sum_done as f64 / 1_048_576.0 * 10.0).round() / 10.0;
        format!("{display_label} 모델 설치 중 ({dl_mb:.0}/{total_mb:.0} MB)")
    } else {
        format!("{display_label} 준비 중 ({})...", localize_pull_status(status_txt))
    }
}

pub async fn pull_model_streaming(
    app: &AppHandle,
    base_url: &str,
    pull_tag: &str,
    event_model_id: &str,
    display_label: &str,
    max_percent: f64,
) -> Result<(), String> {
    let clean = clean_ollama_base(base_url);
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    let res = client
        .post(format!("{clean}/api/pull"))
        .json(&json!({ "model": pull_tag, "stream": true }))
        .send()
        .await
        .map_err(|e| format!("모델 다운로드 요청 실패: {e}"))?;

    if !res.status().is_success() {
        let txt = res.text().await.unwrap_or_default();
        return Err(format!("모델 다운로드 오류: {txt}"));
    }

    let mut layer_totals: HashMap<String, u64> = HashMap::new();
    let mut layer_done: HashMap<String, u64> = HashMap::new();
    let mut buffer = String::new();
    let started = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        check_cancelled()?;
        let chunk = chunk_res.map_err(|e| format!("모델 스트림 오류: {e}"))?;
        buffer.push_str(&String::from_utf8_lossy(&chunk));

        while let Some(nl) = buffer.find('\n') {
            let line = buffer[..nl].trim().to_string();
            buffer = buffer[nl + 1..].to_string();
            if line.is_empty() {
                continue;
            }
            if let Ok(v) = serde_json::from_str::<Value>(&line) {
                if let Some(err) = v["error"].as_str() {
                    return Err(format!("Ollama 모델 오류: {err}"));
                }
                let status_txt = v["status"].as_str().unwrap_or("다운로드 중");
                if let Some(digest) = v["digest"].as_str() {
                    if let Some(tot) = v["total"].as_u64() {
                        layer_totals.insert(digest.to_string(), tot);
                    }
                    if let Some(comp) = v["completed"].as_u64() {
                        layer_done.insert(digest.to_string(), comp);
                    }
                }

                if last_emit.elapsed() >= Duration::from_millis(150) || status_txt == "success" {
                    last_emit = Instant::now();
                    let sum_total: u64 = layer_totals.values().sum();
                    let sum_done: u64 = layer_done.values().sum();
                    let total_mb = (sum_total as f64 / 1_048_576.0 * 10.0).round() / 10.0;
                    let dl_mb = (sum_done as f64 / 1_048_576.0 * 10.0).round() / 10.0;
                    let pct = if sum_total > 0 {
                        ((sum_done as f64 / sum_total as f64) * max_percent).clamp(0.0, max_percent)
                    } else {
                        2.0_f64.min(max_percent)
                    };
                    let secs = started.elapsed().as_secs_f64().max(0.1);
                    let speed = ((sum_done as f64 / 1_048_576.0) / secs * 10.0).round() / 10.0;
                    let msg = format_pull_progress_message(display_label, sum_done, sum_total, status_txt);

                    emit_progress(
                        app,
                        OllamaProgressEvent {
                            engine: default_ollama_engine(),
                            phase: "pulling_model".to_string(),
                            model: event_model_id.to_string(),
                            percent: (pct * 10.0).round() / 10.0,
                            downloaded_mb: dl_mb,
                            total_mb,
                            speed_mbps: speed,
                            message: msg,
                        },
                    );
                }
            }
        }
    }

    Ok(())
}

pub async fn bootstrap_local_ai(
    app: AppHandle,
    target_model: Option<String>,
    custom_storage_dir: Option<String>,
    custom_base_url: Option<String>,
) -> Result<OllamaStatus, String> {
    if BOOTSTRAP_RUNNING.swap(true, Ordering::SeqCst) {
        return Ok(get_ollama_status(custom_base_url).await);
    }
    BOOTSTRAP_CANCELLED.store(false, Ordering::SeqCst);

    let result = bootstrap_inner(&app, target_model, custom_storage_dir, custom_base_url).await;
    BOOTSTRAP_RUNNING.store(false, Ordering::SeqCst);

    match &result {
        Ok(st) => {
            emit_progress(
                &app,
                OllamaProgressEvent {
                    engine: default_ollama_engine(),
                    phase: "ready".to_string(),
                    model: st.recommended_model.clone(),
                    percent: 100.0,
                    downloaded_mb: 0.0,
                    total_mb: 0.0,
                    speed_mbps: 0.0,
                    message: format!("{} 준비 완료", display_label_for_model(&st.recommended_model)),
                },
            );
        }
        Err(e) if e == "CANCELLED" => {
            emit_progress(
                &app,
                OllamaProgressEvent {
                    engine: default_ollama_engine(),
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
            emit_progress(
                &app,
                OllamaProgressEvent {
                    engine: default_ollama_engine(),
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

async fn bootstrap_inner(
    app: &AppHandle,
    target_model: Option<String>,
    custom_storage_dir: Option<String>,
    custom_base_url: Option<String>,
) -> Result<OllamaStatus, String> {
    let hw = detect_hardware_profile();
    let mut settings = storage::load_settings();

    let model = target_model
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| hw.recommended_model.clone());

    let base_url = clean_ollama_base(
        custom_base_url
            .as_deref()
            .or_else(|| settings["providers"]["ollama"]["baseUrl"].as_str())
            .unwrap_or("http://127.0.0.1:11434"),
    );

    let storage_root = resolve_storage_root(custom_storage_dir.as_deref());
    let models_dir = storage_root.join("models");

    emit_progress(
        app,
        OllamaProgressEvent {
            engine: default_ollama_engine(),
            phase: "checking".to_string(),
            model: model.clone(),
            percent: 2.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: "로컬 Ollama 엔진 확인 중...".to_string(),
        },
    );

    // 1. Restart Pokat-spawned daemon if target models_dir changed
    if is_local_url(&base_url) {
        let kill_pid = {
            if let Ok(mut guard) = SPAWNED_OLLAMA.lock() {
                if let Some((pid, ref prev_dir)) = *guard {
                    if prev_dir != &models_dir {
                        *guard = None;
                        Some(pid)
                    } else {
                        None
                    }
                } else {
                    None
                }
            } else {
                None
            }
        };
        if let Some(pid) = kill_pid {
            let _ = Command::new("taskkill")
                .args(["/PID", &pid.to_string(), "/T", "/F"])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
            tokio::time::sleep(Duration::from_millis(350)).await;
        }
    }

    // 2. Ensure Ollama server is running
    if fetch_installed_models(&base_url).await.is_none() {
        if !is_local_url(&base_url) {
            return Err(format!("외부 Ollama 서버({base_url})에 연결할 수 없습니다."));
        }
        let binary = match find_ollama_binary(&storage_root) {
            Some(b) => b,
            None => download_and_extract_ollama(app, &storage_root, &model).await?,
        };

        emit_progress(
            app,
            OllamaProgressEvent {
                engine: default_ollama_engine(),
                phase: "starting_server".to_string(),
                model: model.clone(),
                percent: 5.0,
                downloaded_mb: 0.0,
                total_mb: 0.0,
                speed_mbps: 0.0,
                message: "Ollama 로컬 서버 시작 중...".to_string(),
            },
        );
        start_local_ollama_daemon(&binary, &models_dir, &base_url).await?;
    }

    // 3. Ensure target model (or Pebble custom model + base) is ready
    let installed = fetch_installed_models(&base_url).await.unwrap_or_default();
    if let Some(spec) = crate::pebble::find_pebble_spec(&model) {
        if !model_matches(&installed, spec.id) {
            if !model_matches(&installed, spec.base_model) {
                pull_model_streaming(app, &base_url, spec.base_model, spec.id, spec.display_name, 95.0).await?;
            }
            create_pebble_model(app, &base_url, spec).await?;
        }
        if let Some((think_id, think_base)) = crate::pebble::thinking_companion_model(spec.id) {
            if !model_matches(&installed, think_id) && model_matches(&installed, think_base) {
                let _ = create_pebble_think_companion(&base_url, think_id, think_base).await;
            }
        }
    } else if !model_matches(&installed, &model) {
        pull_model_streaming(app, &base_url, &model, &model, &model, 100.0).await?;
    }

    // 4. Activate Ollama & chosen model in settings
    if let Some(obj) = settings.as_object_mut() {
        obj.insert("provider".to_string(), json!("ollama"));
        obj.insert(
            "ollamaStorageDir".to_string(),
            json!(storage_root.to_string_lossy().to_string()),
        );
        if let Some(ol) = obj
            .get_mut("providers")
            .and_then(|p| p.get_mut("ollama"))
            .and_then(|o| o.as_object_mut())
        {
            ol.insert("model".to_string(), json!(model));
            ol.insert("baseUrl".to_string(), json!(base_url));
        }
    }
    let _ = storage::save_settings(settings);

    let mut st = get_ollama_status(Some(base_url)).await;
    st.recommended_model = model;
    st.recommended_ready = true;
    Ok(st)
}

pub async fn delete_ollama_model(base_url: &str, model: &str) -> Result<(), String> {
    let clean = clean_ollama_base(base_url);
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;
    let res = client
        .delete(format!("{clean}/api/delete"))
        .json(&json!({ "model": model }))
        .send()
        .await
        .map_err(|e| format!("모델 삭제 실패: {e}"))?;
    if !res.status().is_success() {
        let txt = res.text().await.unwrap_or_default();
        return Err(format!("모델 삭제 오류: {txt}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_pebble_display_labels_without_leaking_base_names() {
        assert_eq!(display_label_for_model("pebble-mini"), "Pebble 1.0 Mini");
        assert_eq!(display_label_for_model("pebble-lite"), "Pebble 1.0 Lite");
        assert_eq!(display_label_for_model("pebble-pro"), "Pebble 1.0 Pro");
        assert_eq!(display_label_for_model("pebble-ultra:latest"), "Pebble 1.0 Ultra");
        assert_eq!(display_label_for_model("gemma4:12b"), "gemma4:12b");
        assert_eq!(display_label_for_model("qwen3.5:4b"), "qwen3.5:4b");
    }

    #[test]
    fn formats_pebble_pull_progress_in_korean() {
        let msg_dl = format_pull_progress_message(
            "Pebble 1.0 Ultra",
            687 * 1_048_576,
            7206 * 1_048_576,
            "pulling",
        );
        assert_eq!(msg_dl, "Pebble 1.0 Ultra 모델 설치 중 (687/7206 MB)");
        assert!(!msg_dl.to_lowercase().contains("gemma"));
        assert!(!msg_dl.to_lowercase().contains("qwen"));

        let msg_verify = format_pull_progress_message(
            "Pebble 1.0 Pro",
            0,
            0,
            "verifying sha256 digest",
        );
        assert_eq!(msg_verify, "Pebble 1.0 Pro 준비 중 (무결성 확인 중)...");
        assert!(!msg_verify.to_lowercase().contains("gemma"));
        assert!(!msg_verify.to_lowercase().contains("qwen"));
    }
}
