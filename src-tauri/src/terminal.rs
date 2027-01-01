use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Stdio;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, BufReader};
use tokio::process::Command;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MAX_OUTPUT_CHARS: usize = 64 * 1024;

pub fn mask_terminal_pii(raw: &str) -> String {
    if raw.is_empty() {
        return String::new();
    }
    let re_field = Regex::new(
        r"(?im)^(\s*(?:Host Name|호스트 이름|Registered Owner|등록된 소유자|Registered Organization|등록된 조직|Product ID|제품 ID)\s*:\s*)(.+)$",
    )
    .unwrap();
    let step1 = re_field.replace_all(raw, "${1}[비공개]");

    let re_host = Regex::new(r"(?i)\b(?:DESKTOP|LAPTOP|WIN)-[A-Z0-9]{5,}\b").unwrap();
    let step2 = re_host.replace_all(&step1, "[PC-HOST]");

    let re_email =
        Regex::new(r"\b([A-Za-z0-9._%+-]{1,2})[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b")
            .unwrap();
    re_email.replace_all(&step2, "${1}***@${2}").to_string()
}

static ACTIVE_PIDS: LazyLock<Mutex<HashMap<String, u32>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

static HIGH_RISK_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    vec![
        Regex::new(r"(?i)\bremove-item\b.*(-recurse|-r\b)").unwrap(),
        Regex::new(r"(?i)\brm\s+(-[a-z]*r[a-z]*|/s)").unwrap(),
        Regex::new(r"(?i)\brmdir\s+/s").unwrap(),
        Regex::new(r"(?i)\bdel\s+/[sqf]").unwrap(),
        Regex::new(r"(?i)\berase\s+/[sqf]").unwrap(),
        Regex::new(r"(?i)\bformat(\.com)?\s+[a-z]:").unwrap(),
        Regex::new(r"(?i)\bstop-computer\b").unwrap(),
        Regex::new(r"(?i)\brestart-computer\b").unwrap(),
        Regex::new(r"(?i)\bshutdown\s+/[srp]").unwrap(),
        Regex::new(r"(?i)\breg\s+delete\b").unwrap(),
        Regex::new(r"(?i)\bdiskpart\b").unwrap(),
        Regex::new(r"(?i)\bbcdedit\b").unwrap(),
        Regex::new(r"(?i)\bnet\s+user\b").unwrap(),
        Regex::new(r"(?i)\binvoke-expression\b").unwrap(),
        Regex::new(r"(?i)\biex\b").unwrap(),
        Regex::new(r"(?i)\bset-executionpolicy\b").unwrap(),
        Regex::new(r"(?i)\bclear-disk\b").unwrap(),
    ]
});

static MUTATING_PATTERNS: LazyLock<Vec<Regex>> = LazyLock::new(|| {
    vec![
        Regex::new(r">").unwrap(),
        Regex::new(r"(?i)\bremove-item\b").unwrap(),
        Regex::new(r"(?i)\bset-content\b").unwrap(),
        Regex::new(r"(?i)\badd-content\b").unwrap(),
        Regex::new(r"(?i)\bout-file\b").unwrap(),
        Regex::new(r"(?i)\bnew-item\b").unwrap(),
        Regex::new(r"(?i)\bmove-item\b").unwrap(),
        Regex::new(r"(?i)\bcopy-item\b").unwrap(),
        Regex::new(r"(?i)\brename-item\b").unwrap(),
        Regex::new(r"(?i)\bstop-process\b").unwrap(),
        Regex::new(r"(?i)\bstop-service\b").unwrap(),
        Regex::new(r"(?i)\bstart-process\b").unwrap(),
        Regex::new(r"(?i)\binvoke-webrequest\b").unwrap(),
        Regex::new(r"(?i)\bcurl\b").unwrap(),
        Regex::new(r"(?i)\bwget\b").unwrap(),
        Regex::new(r"(?i)\brm\b").unwrap(),
        Regex::new(r"(?i)\bmv\b").unwrap(),
        Regex::new(r"(?i)\bdel\b").unwrap(),
        Regex::new(r"(?i)\bmkdir\b").unwrap(),
        Regex::new(r"(?i)\breg\s+(add|delete)\b").unwrap(),
        Regex::new(r"(?i)\bnpm(\.cmd)?\s+(install|i|uninstall|run|exec)\b").unwrap(),
        Regex::new(r"(?i)\bpip\s+install\b").unwrap(),
        Regex::new(r"(?i)\bwinget\s+(install|uninstall|upgrade)\b").unwrap(),
        Regex::new(r"(?i)\b&\s").unwrap(),
    ]
});

const SAFE_READ_PREFIXES: &[&str] = &[
    "get-childitem", "gci", "dir", "ls", "get-content", "gc", "cat", "type", "pwd",
    "get-location", "gl", "whoami", "hostname", "systeminfo", "get-process", "gps",
    "get-service", "gsv", "get-computerinfo", "get-ciminstance", "get-date", "get-item",
    "get-itemproperty", "get-command", "gcm", "where", "where.exe", "ipconfig", "echo",
    "write-output", "test-path", "node -v", "node --version", "npm -v", "npm.cmd -v",
    "python --version", "py --version", "git status", "git log", "git diff", "git branch",
    "ollama list", "ollama --version", "ver", "tasklist",
    "nvidia-smi", "get-wmiobject", "gwmi", "get-disk", "get-volume", "get-psdrive",
    "get-netipaddress", "wmic", "ping", "nslookup", "rustc --version", "cargo --version",
    "dotnet --version", "select-string", "sls",
];

const SAFE_PIPE_STAGES: &[&str] = &[
    "select-object", "select", "where-object", "where", "sort-object", "sort",
    "format-table", "ft", "format-list", "fl", "out-string", "measure-object",
    "measure", "group-object", "convertto-json", "findstr",
];

fn is_safe_read_statement(stmt: &str) -> bool {
    let segments: Vec<&str> = stmt.split('|').map(|s| s.trim()).collect();
    let first = segments[0];
    let starts_safe = SAFE_READ_PREFIXES
        .iter()
        .any(|p| first == *p || first.starts_with(&format!("{p} ")) || first.starts_with(&format!("{p}\t")));
    if !starts_safe {
        return false;
    }
    for seg in segments.iter().skip(1) {
        if seg.is_empty() {
            continue;
        }
        let ok = SAFE_PIPE_STAGES
            .iter()
            .any(|p| *seg == *p || seg.starts_with(&format!("{p} ")) || seg.starts_with(&format!("{p}\t")));
        if !ok {
            return false;
        }
    }
    true
}

pub fn classify_command_risk(command: &str) -> &'static str {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return "safe_read";
    }
    for rx in HIGH_RISK_PATTERNS.iter() {
        if rx.is_match(trimmed) {
            return "high_risk";
        }
    }
    for rx in MUTATING_PATTERNS.iter() {
        if rx.is_match(trimmed) {
            return "normal_write";
        }
    }
    let lower = trimmed.to_lowercase();
    let mut saw_stmt = false;
    for stmt in lower.split(';').map(|s| s.trim()).filter(|s| !s.is_empty()) {
        saw_stmt = true;
        if !is_safe_read_statement(stmt) {
            return "normal_write";
        }
    }
    if saw_stmt {
        "safe_read"
    } else {
        "safe_read"
    }
}

fn kill_pid_tree(pid: u32) {
    let mut cmd = std::process::Command::new("taskkill");
    cmd.args(["/pid", &pid.to_string(), "/T", "/F"])
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let _ = cmd.spawn();
}

pub fn kill_terminal_run(run_id: &str) -> bool {
    let pid = ACTIVE_PIDS.lock().ok().and_then(|mut map| map.remove(run_id));
    if let Some(p) = pid {
        kill_pid_tree(p);
        true
    } else {
        false
    }
}

pub fn kill_all_terminal_runs() {
    let pids: Vec<u32> = ACTIVE_PIDS
        .lock()
        .ok()
        .map(|mut map| map.drain().map(|(_, v)| v).collect())
        .unwrap_or_default();
    for p in pids {
        kill_pid_tree(p);
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalChunkEvent {
    pub run_id: String,
    pub stream: String,
    pub chunk: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalRunResult {
    pub run_id: String,
    pub command: String,
    pub cwd: String,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
    pub killed: bool,
    pub duration_ms: u64,
    pub risk: String,
}

pub async fn run_terminal_command(
    app: Option<&AppHandle>,
    run_id: String,
    command: String,
    cwd: Option<String>,
    timeout_sec: Option<u64>,
) -> TerminalRunResult {
    let start = Instant::now();
    let trimmed = command.trim().to_string();
    let risk = classify_command_risk(&trimmed).to_string();
    let working_dir = cwd
        .filter(|d| Path::new(d).exists())
        .unwrap_or_else(|| {
            dirs::home_dir()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_else(|| "C:\\".to_string())
        });
    let timeout_ms = Duration::from_secs(timeout_sec.unwrap_or(60).clamp(2, 300));
    let script = format!(
        "[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; $OutputEncoding=[System.Text.Encoding]::UTF8; {trimmed}"
    );

    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &script])
        .current_dir(&working_dir)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("PYTHONIOENCODING", "utf-8");

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            return TerminalRunResult {
                run_id,
                command: trimmed,
                cwd: working_dir,
                stdout: String::new(),
                stderr: e.to_string(),
                exit_code: Some(-1),
                killed: false,
                duration_ms: start.elapsed().as_millis() as u64,
                risk,
            };
        }
    };

    let pid = child.id();
    if let Some(p) = pid {
        if let Ok(mut map) = ACTIVE_PIDS.lock() {
            map.insert(run_id.clone(), p);
        }
    }

    let stdout_pipe = child.stdout.take();
    let stderr_pipe = child.stderr.take();

    let app_out = app.cloned();
    let rid_out = run_id.clone();
    let out_task = tokio::spawn(async move {
        let mut acc = String::new();
        let mut pending: Vec<u8> = Vec::new();
        let emit_chunk = |text: &str, acc: &mut String| {
            if text.is_empty() {
                return;
            }
            if acc.len() < MAX_OUTPUT_CHARS {
                let remain = MAX_OUTPUT_CHARS - acc.len();
                acc.push_str(&text.chars().take(remain).collect::<String>());
            }
            if let Some(h) = &app_out {
                let _ = h.emit(
                    "pokat:term-chunk",
                    TerminalChunkEvent {
                        run_id: rid_out.clone(),
                        stream: "stdout".to_string(),
                        chunk: mask_terminal_pii(text),
                    },
                );
            }
        };
        if let Some(pipe) = stdout_pipe {
            let mut reader = BufReader::new(pipe);
            let mut buf = [0u8; 2048];
            loop {
                match reader.read(&mut buf).await {
                    Ok(0) | Err(_) => {
                        if !pending.is_empty() {
                            let tail = String::from_utf8_lossy(&pending).to_string();
                            emit_chunk(&tail, &mut acc);
                            pending.clear();
                        }
                        break;
                    }
                    Ok(n) => {
                        pending.extend_from_slice(&buf[..n]);
                        loop {
                            match std::str::from_utf8(&pending) {
                                Ok(valid) => {
                                    let text = valid.to_string();
                                    emit_chunk(&text, &mut acc);
                                    pending.clear();
                                    break;
                                }
                                Err(e) => {
                                    let valid_up_to = e.valid_up_to();
                                    if valid_up_to > 0 {
                                        let prefix =
                                            String::from_utf8_lossy(&pending[..valid_up_to]).to_string();
                                        emit_chunk(&prefix, &mut acc);
                                    }
                                    if let Some(bad_len) = e.error_len() {
                                        let bad_end = (valid_up_to + bad_len).min(pending.len());
                                        let repl = String::from_utf8_lossy(&pending[valid_up_to..bad_end])
                                            .to_string();
                                        emit_chunk(&repl, &mut acc);
                                        pending.drain(..bad_end);
                                    } else {
                                        pending.drain(..valid_up_to);
                                        break;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
        acc
    });

    let app_err = app.cloned();
    let rid_err = run_id.clone();
    let err_task = tokio::spawn(async move {
        let mut acc = String::new();
        if let Some(pipe) = stderr_pipe {
            let mut reader = BufReader::new(pipe);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line).await {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        if acc.len() < MAX_OUTPUT_CHARS {
                            let remain = MAX_OUTPUT_CHARS - acc.len();
                            acc.push_str(&line.chars().take(remain).collect::<String>());
                        }
                        if let Some(h) = &app_err {
                            let _ = h.emit(
                                "pokat:term-chunk",
                                TerminalChunkEvent {
                                    run_id: rid_err.clone(),
                                    stream: "stderr".to_string(),
                                    chunk: mask_terminal_pii(&line),
                                },
                            );
                        }
                    }
                }
            }
        }
        acc
    });

    let mut killed = false;
    let exit_code = match tokio::time::timeout(timeout_ms, child.wait()).await {
        Ok(Ok(status)) => status.code(),
        Ok(Err(_)) => Some(-1),
        Err(_) => {
            killed = true;
            if let Some(p) = pid {
                kill_pid_tree(p);
            }
            let _ = child.kill().await;
            None
        }
    };

    if let Ok(mut map) = ACTIVE_PIDS.lock() {
        map.remove(&run_id);
    }

    let stdout = mask_terminal_pii(&out_task.await.unwrap_or_default());
    let stderr = mask_terminal_pii(&err_task.await.unwrap_or_default());

    TerminalRunResult {
        run_id,
        command: trimmed,
        cwd: working_dir,
        stdout,
        stderr,
        exit_code,
        killed,
        duration_ms: start.elapsed().as_millis() as u64,
        risk,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn risk_classification_works() {
        assert_eq!(classify_command_risk("Get-ChildItem | Select-Object Name"), "safe_read");
        assert_eq!(classify_command_risk("whoami"), "safe_read");
        assert_eq!(
            classify_command_risk("Get-CimInstance Win32_Processor; Get-CimInstance Win32_VideoController"),
            "safe_read"
        );
        assert_eq!(
            classify_command_risk("Get-Process; Stop-Process -Name notepad"),
            "normal_write"
        );
        assert_eq!(classify_command_risk("echo hello > out.txt"), "normal_write");
        assert_eq!(classify_command_risk("Start-Process notepad.exe"), "normal_write");
        assert_eq!(classify_command_risk("Remove-Item -Recurse -Force C:\\temp"), "high_risk");
        assert_eq!(classify_command_risk("Invoke-Expression $x"), "high_risk");
    }

    #[tokio::test]
    async fn powershell_utf8_korean_output() {
        let res = run_terminal_command(
            None,
            "test-utf8".to_string(),
            "Write-Output '포캣 테스트 성공'".to_string(),
            None,
            Some(15),
        )
        .await;
        assert_eq!(res.exit_code, Some(0));
        assert!(res.stdout.contains("포캣 테스트 성공"), "got stdout: {}", res.stdout);
    }

    #[test]
    fn masks_hostname_owner_product_id_and_emails_in_terminal_output() {
        let sample = "Host Name:                 DESKTOP-AB12CD3\n호스트 이름:               DESKTOP-XYZ9876\nRegistered Owner:          myuser@gmail.com\nProduct ID:                00330-80000-00000-AAOEM\nCPU: AMD Ryzen 7 7800X3D\nFree: 61.0 GB\nContact: bob.smith@example.com";
        let masked = mask_terminal_pii(sample);
        assert!(!masked.contains("DESKTOP-AB12CD3"));
        assert!(!masked.contains("DESKTOP-XYZ9876"));
        assert!(!masked.contains("myuser@gmail.com"));
        assert!(!masked.contains("bob.smith@example.com"));
        assert!(!masked.contains("00330-80000-00000-AAOEM"));
        assert!(masked.contains("Host Name:"));
        assert!(masked.contains("[비공개]"));
        assert!(masked.contains("bo***@example.com"));
        assert!(masked.contains("AMD Ryzen 7 7800X3D"));
        assert!(masked.contains("61.0 GB"));
    }
}
