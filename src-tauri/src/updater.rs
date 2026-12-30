use futures_util::StreamExt;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

use crate::{overlay, storage, terminal};

/// Default update feed URL (GitHub Releases API `/releases/latest` or `latest.json` URL).
/// Set this before publishing a public release, or override at runtime via `settings.updateFeedUrl`.
pub const DEFAULT_UPDATE_FEED_URL: &str =
    "https://api.github.com/repos/tae0604/pokat/releases/latest";

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

static UPDATE_RUNNING: AtomicBool = AtomicBool::new(false);
static UPDATE_CANCELLED: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub update_available: bool,
    pub release_notes: String,
    pub published_at: String,
    pub download_url: String,
    pub asset_name: String,
    pub sha256: Option<String>,
    pub file_size_bytes: Option<u64>,
    pub feed_configured: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub phase: String, // "checking" | "downloading" | "verifying" | "installing" | "ready" | "cancelled" | "error"
    pub percent: f64,
    pub downloaded_mb: f64,
    pub total_mb: f64,
    pub speed_mbps: f64,
    pub message: String,
}

fn parse_semver(raw: &str) -> Option<([u64; 3], Option<String>)> {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    if cleaned.is_empty() {
        return None;
    }
    let without_build = cleaned.split('+').next().unwrap_or(cleaned);
    let (core_str, pre) = match without_build.split_once('-') {
        Some((c, p)) => (c, Some(p.trim().to_string())),
        None => (without_build, None),
    };
    let mut parts = core_str.split('.').map(|s| s.trim().parse::<u64>().ok());
    let major = parts.next()??;
    let minor = parts.next().unwrap_or(Some(0))?;
    let patch = parts.next().unwrap_or(Some(0))?;
    Some(([major, minor, patch], pre))
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    let (Some((cur_core, cur_pre)), Some((cand_core, cand_pre))) =
        (parse_semver(current), parse_semver(candidate))
    else {
        return false;
    };
    if cand_core != cur_core {
        return cand_core > cur_core;
    }
    match (cur_pre, cand_pre) {
        (Some(_), None) => true,  // stable release beats prerelease
        (None, Some(_)) => false, // prerelease does not beat stable
        (None, None) => false,
        (Some(a), Some(b)) => b > a,
    }
}

pub fn is_allowed_update_url(url: &str) -> bool {
    let lower = url.trim().to_lowercase();
    if lower.starts_with("https://") {
        return true;
    }
    lower.starts_with("http://127.0.0.1:")
        || lower.starts_with("http://127.0.0.1/")
        || lower.starts_with("http://localhost:")
        || lower.starts_with("http://localhost/")
}

fn sanitize_asset_name(name: &str) -> String {
    let base = Path::new(name)
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "pokat-update.exe".to_string());
    let cleaned: String = base
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_') {
                c
            } else {
                '_'
            }
        })
        .collect();
    if cleaned.is_empty() || cleaned == "." || cleaned == ".." {
        "pokat-update.exe".to_string()
    } else {
        cleaned
    }
}

fn asset_name_from_url(url: &str) -> String {
    let without_query = url.split('?').next().unwrap_or(url);
    let last = without_query.rsplit('/').next().unwrap_or("pokat-update.exe");
    sanitize_asset_name(last)
}

fn extract_sha256_from_notes(notes: &str) -> Option<String> {
    let re = Regex::new(r"(?i)sha-?256\s*[:=]\s*([0-9a-f]{64})").ok()?;
    re.captures(notes)
        .map(|c| c[1].to_lowercase())
}

fn pick_github_windows_asset(assets: &[Value]) -> Option<(String, String, Option<u64>)> {
    let mut best: Option<(u8, String, String, Option<u64>)> = None;
    for a in assets {
        let name = a["name"].as_str().unwrap_or("").trim();
        let url = a["browser_download_url"].as_str().unwrap_or("").trim();
        if name.is_empty() || url.is_empty() {
            continue;
        }
        let lower = name.to_lowercase();
        if lower.ends_with(".sig") || lower.ends_with(".sha256") || lower.ends_with(".txt") || lower.ends_with(".zip") {
            continue;
        }
        let priority = if lower.ends_with(".exe") && (lower.contains("setup") || lower.contains("installer")) {
            3u8
        } else if lower.ends_with(".msi") {
            2u8
        } else if lower.ends_with(".exe") {
            1u8
        } else {
            0u8
        };
        if priority == 0 {
            continue;
        }
        let size = a["size"].as_u64();
        if best.as_ref().map(|b| priority > b.0).unwrap_or(true) {
            best = Some((priority, url.to_string(), name.to_string(), size));
        }
    }
    best.map(|(_, url, name, size)| (url, name, size))
}

pub fn parse_update_manifest(current_version: &str, raw_json: &str) -> Result<UpdateCheckResult, String> {
    let v: Value = serde_json::from_str(raw_json)
        .map_err(|e| format!("업데이트 정보 JSON 파싱 실패: {e}"))?;

    // Format B: GitHub Releases API (`/releases/latest`)
    if v.get("tag_name").is_some() {
        let latest_raw = v["tag_name"].as_str().unwrap_or("").trim();
        let latest_version = latest_raw.trim_start_matches(['v', 'V']).to_string();
        let release_notes = v["body"].as_str().unwrap_or("").trim().to_string();
        let published_at = v["published_at"].as_str().unwrap_or("").trim().to_string();
        let sha256 = extract_sha256_from_notes(&release_notes);
        let (download_url, asset_name, file_size_bytes) = v["assets"]
            .as_array()
            .and_then(|arr| pick_github_windows_asset(arr))
            .unwrap_or_else(|| (String::new(), String::new(), None));
        let update_available = !latest_version.is_empty()
            && !download_url.is_empty()
            && is_newer_version(current_version, &latest_version);

        return Ok(UpdateCheckResult {
            current_version: current_version.to_string(),
            latest_version,
            update_available,
            release_notes,
            published_at,
            download_url,
            asset_name,
            sha256,
            file_size_bytes,
            feed_configured: true,
        });
    }

    // Format A: Standard / Tauri `latest.json`
    let latest_raw = v["version"].as_str().unwrap_or("").trim();
    if latest_raw.is_empty() {
        return Err("업데이트 정보에 version 필드가 없습니다.".to_string());
    }
    let latest_version = latest_raw.trim_start_matches(['v', 'V']).to_string();
    let release_notes = v["notes"].as_str().unwrap_or("").trim().to_string();
    let published_at = v["pub_date"]
        .as_str()
        .or_else(|| v["publishedAt"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let win_entry = v
        .get("platforms")
        .and_then(|p| p.get("windows-x86_64"));

    let download_url = win_entry
        .and_then(|w| w["url"].as_str())
        .or_else(|| v["url"].as_str())
        .unwrap_or("")
        .trim()
        .to_string();

    let sha256 = win_entry
        .and_then(|w| w["sha256"].as_str())
        .or_else(|| v["sha256"].as_str())
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()));

    let file_size_bytes = win_entry
        .and_then(|w| w["size"].as_u64())
        .or_else(|| v["size"].as_u64());

    let asset_name = if download_url.is_empty() {
        String::new()
    } else {
        asset_name_from_url(&download_url)
    };

    let update_available =
        !download_url.is_empty() && is_newer_version(current_version, &latest_version);

    Ok(UpdateCheckResult {
        current_version: current_version.to_string(),
        latest_version,
        update_available,
        release_notes,
        published_at,
        download_url,
        asset_name,
        sha256,
        file_size_bytes,
        feed_configured: true,
    })
}

fn resolve_feed_url(override_url: Option<String>) -> String {
    if let Some(u) = override_url {
        let t = u.trim();
        if !t.is_empty() {
            return t.to_string();
        }
    }
    let settings = storage::load_settings();
    if let Some(u) = settings["updateFeedUrl"].as_str() {
        let t = u.trim();
        if !t.is_empty() {
            return t.to_string();
        }
    }
    DEFAULT_UPDATE_FEED_URL.trim().to_string()
}

pub async fn check_for_updates(feed_url_override: Option<String>) -> Result<UpdateCheckResult, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let feed_url = resolve_feed_url(feed_url_override);
    if feed_url.is_empty() {
        return Ok(UpdateCheckResult {
            current_version: current_version.clone(),
            latest_version: current_version,
            update_available: false,
            release_notes: String::new(),
            published_at: String::new(),
            download_url: String::new(),
            asset_name: String::new(),
            sha256: None,
            file_size_bytes: None,
            feed_configured: false,
        });
    }
    if !is_allowed_update_url(&feed_url) {
        return Err("보안상 업데이트 주소는 https://만 허용됩니다.".to_string());
    }

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .user_agent(format!("Pokat-Updater/{current_version}"))
        .build()
        .map_err(|e| format!("HTTP 클라이언트 오류: {e}"))?;

    let res = client
        .get(&feed_url)
        .header("Accept", "application/json, application/vnd.github+json")
        .send()
        .await
        .map_err(|e| format!("업데이트 서버 연결 실패: {e}"))?;

    if res.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateCheckResult {
            current_version: current_version.clone(),
            latest_version: current_version,
            update_available: false,
            release_notes: String::new(),
            published_at: String::new(),
            download_url: String::new(),
            asset_name: String::new(),
            sha256: None,
            file_size_bytes: None,
            feed_configured: true,
        });
    }
    if !res.status().is_success() {
        return Err(format!("업데이트 서버 응답 오류 ({})", res.status()));
    }
    let body = res
        .text()
        .await
        .map_err(|e| format!("업데이트 응답 읽기 실패: {e}"))?;
    parse_update_manifest(&current_version, &body)
}

pub fn cancel_update() {
    UPDATE_CANCELLED.store(true, Ordering::SeqCst);
}

fn emit_progress(app: Option<&AppHandle>, ev: UpdateProgressEvent) {
    if let Some(h) = app {
        let _ = h.emit("pokat:update-progress", ev);
    }
}

fn sha256_bytes_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub async fn download_verified_update(
    app: Option<&AppHandle>,
    download_url: &str,
    asset_name: &str,
    expected_sha256: Option<&str>,
    dest_dir: &Path,
) -> Result<PathBuf, String> {
    if !is_allowed_update_url(download_url) {
        return Err("보안상 https:// 다운로드 주소만 허용됩니다.".to_string());
    }
    if UPDATE_RUNNING.swap(true, Ordering::SeqCst) {
        return Err("이미 업데이트 다운로드가 진행 중입니다.".to_string());
    }
    UPDATE_CANCELLED.store(false, Ordering::SeqCst);

    let outcome = download_verified_inner(app, download_url, asset_name, expected_sha256, dest_dir).await;
    UPDATE_RUNNING.store(false, Ordering::SeqCst);
    outcome
}

async fn download_verified_inner(
    app: Option<&AppHandle>,
    download_url: &str,
    asset_name: &str,
    expected_sha256: Option<&str>,
    dest_dir: &Path,
) -> Result<PathBuf, String> {
    fs::create_dir_all(dest_dir).map_err(|e| format!("업데이트 폴더 생성 실패: {e}"))?;
    let safe_name = sanitize_asset_name(asset_name);
    let dest_path = dest_dir.join(&safe_name);

    emit_progress(
        app,
        UpdateProgressEvent {
            phase: "downloading".to_string(),
            percent: 0.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: "업데이트 파일 다운로드를 시작합니다.".to_string(),
        },
    );

    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .user_agent(format!("Pokat-Updater/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| format!("HTTP 클라이언트 오류: {e}"))?;

    let res = client
        .get(download_url)
        .send()
        .await
        .map_err(|e| format!("다운로드 연결 실패: {e}"))?;

    if !res.status().is_success() {
        return Err(format!("다운로드 HTTP 오류 ({})", res.status()));
    }

    let total_bytes = res.content_length().unwrap_or(0);
    let total_mb = (total_bytes as f64 / 1_048_576.0 * 10.0).round() / 10.0;

    let mut file = File::create(&dest_path).map_err(|e| format!("임시 파일 생성 실패: {e}"))?;
    let mut hasher = Sha256::new();
    let mut downloaded: u64 = 0;
    let started = Instant::now();
    let mut last_emit = Instant::now() - Duration::from_secs(1);

    let mut stream = res.bytes_stream();
    while let Some(chunk_res) = stream.next().await {
        if UPDATE_CANCELLED.load(Ordering::SeqCst) {
            drop(file);
            let _ = fs::remove_file(&dest_path);
            emit_progress(
                app,
                UpdateProgressEvent {
                    phase: "cancelled".to_string(),
                    percent: 0.0,
                    downloaded_mb: 0.0,
                    total_mb,
                    speed_mbps: 0.0,
                    message: "업데이트가 취소되었습니다.".to_string(),
                },
            );
            return Err("CANCELLED".to_string());
        }
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&dest_path);
                return Err(format!("다운로드 스트림 오류: {e}"));
            }
        };
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&dest_path);
            return Err(format!("파일 쓰기 실패: {e}"));
        }
        hasher.update(&chunk);
        downloaded += chunk.len() as u64;

        if last_emit.elapsed() >= Duration::from_millis(150) {
            last_emit = Instant::now();
            let dl_mb = (downloaded as f64 / 1_048_576.0 * 10.0).round() / 10.0;
            let secs = started.elapsed().as_secs_f64().max(0.1);
            let speed = ((downloaded as f64 / 1_048_576.0) / secs * 10.0).round() / 10.0;
            let pct = if total_bytes > 0 {
                ((downloaded as f64 / total_bytes as f64) * 100.0).clamp(0.0, 99.0)
            } else {
                25.0
            };
            emit_progress(
                app,
                UpdateProgressEvent {
                    phase: "downloading".to_string(),
                    percent: (pct * 10.0).round() / 10.0,
                    downloaded_mb: dl_mb,
                    total_mb,
                    speed_mbps: speed,
                    message: if total_bytes > 0 {
                        format!("다운로드 중 ({dl_mb:.1}/{total_mb:.1} MB)")
                    } else {
                        format!("다운로드 중 ({dl_mb:.1} MB)")
                    },
                },
            );
        }
    }

    file.flush().map_err(|e| e.to_string())?;
    drop(file);

    emit_progress(
        app,
        UpdateProgressEvent {
            phase: "verifying".to_string(),
            percent: 99.0,
            downloaded_mb: (downloaded as f64 / 1_048_576.0 * 10.0).round() / 10.0,
            total_mb,
            speed_mbps: 0.0,
            message: "파일 무결성(SHA-256) 확인 중...".to_string(),
        },
    );

    if let Some(expected_raw) = expected_sha256 {
        let expected = expected_raw.trim().to_lowercase();
        if !expected.is_empty() {
            let actual = sha256_bytes_hex(&hasher.finalize());
            if actual != expected {
                let _ = fs::remove_file(&dest_path);
                let msg = "다운로드 파일 무결성(SHA-256) 검증에 실패했습니다.".to_string();
                emit_progress(
                    app,
                    UpdateProgressEvent {
                        phase: "error".to_string(),
                        percent: 0.0,
                        downloaded_mb: 0.0,
                        total_mb,
                        speed_mbps: 0.0,
                        message: msg.clone(),
                    },
                );
                return Err(msg);
            }
        }
    }

    Ok(dest_path)
}

fn setup_installer_args() -> &'static [&'static str] {
    &["/UPDATE"]
}

fn spawn_windows_installer_or_self_swap(file_path: &Path) -> Result<(), String> {
    let lower = file_path
        .file_name()
        .map(|s| s.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    if lower.ends_with(".msi") {
        Command::new("msiexec.exe")
            .args(["/i", &file_path.to_string_lossy(), "/passive"])
            .spawn()
            .map_err(|e| format!("MSI 설치 프로그램 실행 실패: {e}"))?;
        return Ok(());
    }

    if lower.ends_with(".exe") && (lower.contains("setup") || lower.contains("installer")) {
        Command::new(file_path)
            .args(setup_installer_args())
            .spawn()
            .map_err(|e| format!("설치 프로그램 실행 실패: {e}"))?;
        return Ok(());
    }

    // Standalone executable swap via temporary hidden cmd helper
    let current_exe = std::env::current_exe().map_err(|e| format!("현재 실행 파일 경로 확인 실패: {e}"))?;
    let pid = std::process::id();
    let backup_exe = current_exe.with_extension("exe.bak");
    let script_path = std::env::temp_dir().join("pokat-self-update.cmd");

    let script = format!(
        "@echo off\r\n\
         setlocal\r\n\
         set \"PID={pid}\"\r\n\
         set \"SRC={}\"\r\n\
         set \"DST={}\"\r\n\
         set \"BAK={}\"\r\n\
         for /L %%I in (1,1,30) do (\r\n\
           tasklist /FI \"PID eq %PID%\" 2>NUL | find \"%PID%\" >NUL\r\n\
           if errorlevel 1 goto SWAP\r\n\
           ping 127.0.0.1 -n 2 >NUL\r\n\
         )\r\n\
         :SWAP\r\n\
         if exist \"%BAK%\" del /F /Q \"%BAK%\" >NUL 2>&1\r\n\
         if exist \"%DST%\" move /Y \"%DST%\" \"%BAK%\" >NUL 2>&1\r\n\
         move /Y \"%SRC%\" \"%DST%\" >NUL 2>&1\r\n\
         if errorlevel 1 (\r\n\
           if exist \"%BAK%\" move /Y \"%BAK%\" \"%DST%\" >NUL 2>&1\r\n\
           exit /b 1\r\n\
         )\r\n\
         start \"\" \"%DST%\"\r\n\
         del /F /Q \"%~f0\" >NUL 2>&1\r\n",
        file_path.to_string_lossy(),
        current_exe.to_string_lossy(),
        backup_exe.to_string_lossy(),
    );

    fs::write(&script_path, script).map_err(|e| format!("업데이트 스크립트 생성 실패: {e}"))?;
    Command::new("cmd.exe")
        .args(["/C", &script_path.to_string_lossy()])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("업데이트 적용기 실행 실패: {e}"))?;
    Ok(())
}

pub async fn download_and_install_update(
    app: AppHandle,
    download_url: String,
    asset_name: String,
    expected_sha256: Option<String>,
) -> Result<(), String> {
    let dest_dir = dirs::data_local_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("Pokat")
        .join("updates");

    let file_path = match download_verified_update(
        Some(&app),
        &download_url,
        &asset_name,
        expected_sha256.as_deref(),
        &dest_dir,
    )
    .await
    {
        Ok(p) => p,
        Err(e) => {
            if e != "CANCELLED" {
                emit_progress(
                    Some(&app),
                    UpdateProgressEvent {
                        phase: "error".to_string(),
                        percent: 0.0,
                        downloaded_mb: 0.0,
                        total_mb: 0.0,
                        speed_mbps: 0.0,
                        message: e.clone(),
                    },
                );
            }
            return Err(e);
        }
    };

    emit_progress(
        Some(&app),
        UpdateProgressEvent {
            phase: "installing".to_string(),
            percent: 100.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: "업데이트를 적용하고 Pokat을 다시 시작합니다.".to_string(),
        },
    );

    crate::local_engine::stop_local_engine();
    overlay::shutdown();
    terminal::kill_all_terminal_runs();
    spawn_windows_installer_or_self_swap(&file_path)?;

    emit_progress(
        Some(&app),
        UpdateProgressEvent {
            phase: "ready".to_string(),
            percent: 100.0,
            downloaded_mb: 0.0,
            total_mb: 0.0,
            speed_mbps: 0.0,
            message: "곧 다시 시작됩니다.".to_string(),
        },
    );
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::net::TcpListener;

    #[test]
    fn semver_comparison_works() {
        assert!(is_newer_version("1.0.0", "1.0.1"));
        assert!(is_newer_version("1.0.0", "v1.1.0"));
        assert!(is_newer_version("1.2.0", "1.10.0"));
        assert!(is_newer_version("1.0.0-beta.1", "1.0.0"));
        assert!(!is_newer_version("1.0.0", "1.0.0"));
        assert!(!is_newer_version("1.0.0", "1.0.0-beta.1"));
        assert!(!is_newer_version("2.0.0", "1.9.9"));
    }

    #[test]
    fn rejects_insecure_remote_http_urls() {
        assert!(is_allowed_update_url("https://github.com/org/pokat/releases/latest"));
        assert!(is_allowed_update_url("http://127.0.0.1:8080/latest.json"));
        assert!(is_allowed_update_url("http://localhost:3000/pokat.exe"));
        assert!(!is_allowed_update_url("http://example.com/pokat.exe"));
        assert!(!is_allowed_update_url("file:///C:/pokat.exe"));
    }

    #[test]
    fn parses_tauri_and_github_manifests() {
        let tauri_json = r#"{
            "version": "1.2.0",
            "notes": "성능 개선",
            "pub_date": "2026-12-30T00:00:00Z",
            "platforms": {
                "windows-x86_64": {
                    "url": "https://cdn.example.com/Pokat_1.2.0_x64-setup.exe",
                    "sha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                    "size": 12345
                }
            }
        }"#;
        let r1 = parse_update_manifest("1.0.0", tauri_json).unwrap();
        assert!(r1.update_available);
        assert_eq!(r1.latest_version, "1.2.0");
        assert_eq!(r1.asset_name, "Pokat_1.2.0_x64-setup.exe");
        assert_eq!(r1.file_size_bytes, Some(12345));
        assert!(r1.sha256.is_some());

        let gh_json = r#"{
            "tag_name": "v1.0.5",
            "body": "버그 수정\nSHA256: abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
            "published_at": "2026-12-30T02:00:00Z",
            "assets": [
                { "name": "pokat.exe", "browser_download_url": "https://example.com/pokat.exe", "size": 9000 },
                { "name": "Pokat_1.0.5_x64-setup.exe", "browser_download_url": "https://example.com/Pokat_1.0.5_x64-setup.exe", "size": 11000 },
                { "name": "Pokat_1.0.5.sig", "browser_download_url": "https://example.com/Pokat_1.0.5.sig", "size": 128 }
            ]
        }"#;
        let r2 = parse_update_manifest("1.0.0", gh_json).unwrap();
        assert!(r2.update_available);
        assert_eq!(r2.latest_version, "1.0.5");
        assert_eq!(r2.asset_name, "Pokat_1.0.5_x64-setup.exe");
        assert_eq!(r2.file_size_bytes, Some(11000));
        assert_eq!(
            r2.sha256.as_deref(),
            Some("abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789")
        );
    }

    #[tokio::test]
    async fn downloads_and_verifies_sha256_from_local_server() {
        let payload: Vec<u8> = b"Pokat fake installer payload for sha256 verification".to_vec();
        let expected_hash = sha256_bytes_hex(&Sha256::digest(&payload));

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let payload_srv = payload.clone();

        let server = std::thread::spawn(move || {
            for _ in 0..2 {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut req_buf = [0u8; 512];
                    let _ = stream.read(&mut req_buf);
                    let hdr = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        payload_srv.len()
                    );
                    let _ = stream.write_all(hdr.as_bytes());
                    let _ = stream.write_all(&payload_srv);
                }
            }
        });

        let url = format!("http://{addr}/pokat-test.exe");
        let tmp_dir = std::env::temp_dir().join(format!("pokat_upd_test_{}", std::process::id()));

        let ok_path = download_verified_update(
            None,
            &url,
            "pokat-test.exe",
            Some(&expected_hash),
            &tmp_dir,
        )
        .await
        .expect("valid sha256 should succeed");
        assert!(ok_path.exists());
        assert_eq!(fs::read(&ok_path).unwrap(), payload);

        let bad_res = download_verified_update(
            None,
            &url,
            "pokat-bad.exe",
            Some("0000000000000000000000000000000000000000000000000000000000000000"),
            &tmp_dir,
        )
        .await;
        assert!(bad_res.is_err());
        assert!(!tmp_dir.join("pokat-bad.exe").exists(), "corrupted file must be deleted");

        let _ = fs::remove_dir_all(&tmp_dir);
        let _ = server.join();
    }

    #[test]
    fn setup_installer_uses_update_flag() {
        assert!(setup_installer_args().contains(&"/UPDATE"));
    }
}
